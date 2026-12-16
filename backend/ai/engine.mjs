import { EventEmitter } from 'events'
import { randomBytes } from 'node:crypto'
import b4a from 'b4a'
import { ThinkingStream, deltaPieces } from '@p2plabs/peer-llm/think'
import { aiError } from './chat.mjs'
import { withModelSampling } from './sampling.mjs'

// The phone's engine, as the SDK's Mesh asks for one (README.md here).
// llama.cpp runs in the app, through llama.rn, and this side asks it to run
// a model and reads the answer back over the app's IPC (RPC_APP_AI_ENGINE).
// The phone runs a whole model or nothing: it never leads a split and never
// holds a part of one.

const MiB = 1024 ** 2
// The context a model runs with, as on the desktop.
export const PHONE_CONTEXT = 8192
// How the app runs a model with llama.rn (app/ai/ai-engine-host.ts): one
// chat at a time, 8192 tokens of context, prompts read 128 tokens at a time,
// and 256 MiB for llama.cpp's own buffers. The rest of the app has its room
// in MEMORY_MARGIN.
export const PHONE_RUN = Object.freeze({ contextLength: PHONE_CONTEXT, ubatch: 128, sequences: 1, reserve: 256 * MiB })
// How the SDK plans every device's run (its DEFAULT_LAYERS): as llama-server
// runs on a computer, 4 chats at once and prompts read 512 tokens at a time.
const SDK_LAYERS = Object.freeze({ contextLength: 8192, reserve: 384 * MiB, ubatch: 512, sequences: 4 })
// The most of its memory a phone gives a model. iOS has no swap and stops an
// app that takes much more, and on Android the other apps need the rest.
const MEMORY_SHARE = { ios: 0.45, android: 0.5 }
// Room left for the rest of the app when iOS says how much more it may take.
const MEMORY_MARGIN = 512 * MiB
// While an answer's first text is held, to see whether it is thinking, a
// delta with no words goes out this often, so the device that asked sees the
// run is still going (as the SDK's own engine does).
const HOLD_PING = 5000
// A phone answers slower than a computer with the same model. Below a
// desktop CPU's 40, so a computer that has the model is picked first.
const PHONE_COMPUTE = 30
// A read waits this long for more of an answer before it asks again.
const READ_WAIT_MS = 5000
const THERMAL = new Set(['nominal', 'fair', 'serious', 'critical'])
// The app lets a model go after this long without a question
// (app/ai/ai-engine-host.ts, IDLE_RELEASE_MS), and when PeerSky leaves the
// screen; after that it holds nothing for it.
const APP_IDLE_RELEASE_MS = 5 * 60 * 1000
// A model the app stopped because the system said memory was short: for this
// long the phone lends less than that model needs, so the mesh runs that
// size on another device instead of here again. A smaller one still runs.
export const SHORT_MEMORY_MS = 10 * 60 * 1000

/**
 * The bytes a phone may give a model now. iOS says how much more memory the
 * app may take before it is stopped, and Android how much the system has
 * free (`available`, 0 where there is no such limit, as on the simulator).
 * The model loaded now is part of what the app holds, so its file counts as
 * room for itself. holds: what the model in memory needs to run. It has that
 * already, so the budget never falls below it: on Android its context and
 * buffers left the system less free memory than the model needs, and the
 * next question to the same model was refused for memory.
 */
export function modelBudget ({ platform = '', total = 0, available = 0, loaded = 0, holds = 0 } = {}) {
  const share = String(platform).startsWith('ios') ? MEMORY_SHARE.ios : MEMORY_SHARE.android
  const ceiling = total > 0 ? Math.floor(total * share) : 0
  const own = Number.isFinite(holds) && holds > 0 ? Math.floor(ceiling > 0 ? Math.min(ceiling, holds) : holds) : 0
  if (!(available > 0)) return Math.max(ceiling, own)
  const room = Math.max(0, Math.floor(available + Math.max(0, loaded) - MEMORY_MARGIN))
  return Math.max(own, ceiling > 0 ? Math.min(ceiling, room) : room)
}

/**
 * A model's layer plan as the SDK should count it for this phone. The SDK
 * plans each run as a computer makes it (SDK_LAYERS): its logits buffer
 * alone, vocabulary x 512 floats, is 485 MiB for Qwen3.5's 248,320 words,
 * which takes 121 MiB here. So the plan given to the mesh is the one that
 * comes to the phone's real need under the SDK's numbers:
 * - logits for a batch of 128, not 512 (vocabSize scaled),
 * - a sliding-window block keeps its window for one chat, not 4,
 * - tied embeddings count once: on one device llama.cpp maps the same bytes
 *   of the file for the input and the output layer (tiedBytes, models.mjs).
 * The reserve, smaller here, is added to the memory the phone says it has
 * (capabilities), the same for every model.
 */
export function phonePlan (plan, layers = SDK_LAYERS) {
  if (!plan || typeof plan !== 'object') return plan || null
  const out = { ...plan }
  if (Number.isFinite(plan.vocabSize) && plan.vocabSize > 0) {
    out.vocabSize = Math.ceil(plan.vocabSize * PHONE_RUN.ubatch / layers.ubatch)
  }
  if (Array.isArray(plan.kvWindow)) {
    out.kvWindow = plan.kvWindow.map((window) => (Number.isInteger(window) && window > 0 ? sdkWindow(window, layers) : window))
  }
  const tied = Number.isFinite(plan.tiedBytes) && plan.tiedBytes > 0 ? plan.tiedBytes : 0
  if (tied > 0) out.inputBytes = Math.max(0, (Number.isFinite(plan.inputBytes) ? plan.inputBytes : 0) - tied)
  return out
}

// The window that makes the SDK keep as many tokens as the phone does:
// llama.cpp keeps the window for each chat plus one batch, in 256s.
function sdkWindow (window, layers) {
  const phone = Math.ceil((window * PHONE_RUN.sequences + PHONE_RUN.ubatch) / 256) * 256
  return Math.max(1, Math.floor((phone - layers.ubatch) / layers.sequences))
}

/** The memory a model needs on this phone, from its plan and the SDK's memoryNeed. */
export function phoneNeed (plan, memoryNeed) {
  const tied = Number.isFinite(plan?.tiedBytes) && plan.tiedBytes > 0 ? plan.tiedBytes : 0
  return memoryNeed(plan, PHONE_RUN).total - tied
}

/**
 * Whether this phone lends its model to the person's other devices now, and
 * if not, why: 'off' (the person turned it off), 'no-engine', 'no-model',
 * 'background', 'hot', 'low-power' or 'battery'.
 */
export function lendingState ({ settings = {}, device = {}, foreground = true, engine = false, models = 0 } = {}) {
  if (settings.lend === false) return { lending: false, reason: 'off' }
  if (!engine) return { lending: false, reason: 'no-engine' }
  if (!(models > 0)) return { lending: false, reason: 'no-model' }
  if (!foreground) return { lending: false, reason: 'background' }
  if (device.thermal === 'serious' || device.thermal === 'critical') return { lending: false, reason: 'hot' }
  if (device.lowPower === true) return { lending: false, reason: 'low-power' }
  if (settings.onlyCharging !== false && device.charging !== true) return { lending: false, reason: 'battery' }
  return { lending: true, reason: '' }
}

/** What the app says about the phone, held to known values. */
export function cleanDeviceState (raw = {}, previous = {}) {
  const bytes = (value, fallback) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback)
  return {
    charging: typeof raw.charging === 'boolean' ? raw.charging : (previous.charging ?? null),
    lowPower: typeof raw.lowPower === 'boolean' ? raw.lowPower : (previous.lowPower ?? false),
    thermal: THERMAL.has(raw.thermal) ? raw.thermal : (previous.thermal ?? 'nominal'),
    available: bytes(raw.available, previous.available ?? 0),
    total: bytes(raw.total, previous.total ?? 0)
  }
}

/**
 * The app side of the engine: RPC_APP_AI_ENGINE calls, each { op, ... }.
 * callApp(command, payload, { timeoutMs }) sends one and gives the reply.
 */
export function createAppEngineHost (callApp, command) {
  return {
    async info () {
      const reply = await callApp(command, { op: 'info' }, { timeoutMs: 5000 })
      if (!reply?.ok || reply.available !== true) return { available: false }
      const build = Number.parseInt(reply.build, 10)
      return { available: true, build: Number.isSafeInteger(build) && build > 0 ? build : 1 }
    },
    call (payload, { timeoutMs = 15000 } = {}) {
      return callApp(command, payload, { timeoutMs })
    }
  }
}

export class PhoneEngine extends EventEmitter {
  constructor ({ store, host, platform = () => 'unknown', memory = () => ({ total: 0, free: 0 }), contextLength = PHONE_CONTEXT, layers = SDK_LAYERS, memoryNeed = null, now = Date.now, logger = console } = {}) {
    super()
    // The SDK's planning numbers, which phonePlan counts against.
    this.layers = layers || SDK_LAYERS
    // The SDK's memoryNeed, as its scheduler counts a plan.
    this.memoryNeed = typeof memoryNeed === 'function' ? memoryNeed : null
    this.now = now
    this.store = store
    this.host = host
    this.platform = platform
    this.memory = memory
    this.contextLength = contextLength
    this.logger = logger
    this.hostInfo = { available: false }
    this.foreground = true
    this.device = cleanDeviceState()
    // { model, bytes, seen } once the app said it loaded one; null before.
    this.loaded = null
    // { below, until } after the system ran short of memory for a model:
    // the budget stays under `below` bytes until then.
    this.short = null
    this.runs = new Map()
    this.closed = false
  }

  /** Asks the app whether llama.cpp is in this build. Never throws. */
  async open () {
    try {
      this.hostInfo = (await this.host?.info()) || { available: false }
    } catch (error) {
      this.logger.warn('[AI engine] The app did not answer:', error?.message || error)
      this.hostInfo = { available: false }
    }
    return this.hostInfo.available
  }

  get available () {
    return this.hostInfo.available === true && !this.closed
  }

  setForeground (foreground) {
    this.foreground = foreground !== false
    // Behind another app the app lets the model go (ai-engine-host.ts).
    if (!this.foreground && this.loaded) {
      const loaded = this.loaded
      this.loaded = null
      this.emit('instance', { model: loaded.model, key: 'local', state: 'stopped' })
    }
  }

  setDevice (device) {
    this.device = cleanDeviceState(device, this.device)
  }

  // Runs nothing behind another app, where iOS lets no app use the GPU, nor
  // when the phone is too hot to go on.
  info () {
    if (!this.available || !this.foreground || this.device.thermal === 'critical') return null
    return { name: 'llama.cpp', build: this.hostInfo.build, rpc: null }
  }

  /** The bytes this phone may give a model now. */
  budget () {
    const { total } = this.memory()
    const budget = modelBudget({
      platform: this.platform(),
      total: this.device.total > 0 ? this.device.total : total,
      available: this.device.available,
      loaded: this.loaded?.bytes || 0,
      holds: this.loadedNeed()
    })
    if (this.short && this.now() < this.short.until) return Math.max(0, Math.min(budget, this.short.below - 1))
    this.short = null
    return budget
  }

  /**
   * The app stopped a model because the system ran short of memory: it is
   * let go, and for SHORT_MEMORY_MS this phone offers less than that model
   * needs, as the mesh counts it against what the phone says it has.
   */
  ranShort (modelId) {
    const plan = this.memoryNeed ? this.modelPlan(modelId) : null
    let need = 0
    if (plan) {
      try {
        need = this.memoryNeed(plan, { contextLength: this.contextLength }).total - Math.max(0, this.layers.reserve - PHONE_RUN.reserve)
      } catch {}
    }
    if (!(Number.isFinite(need) && need > 0)) {
      const model = this.store?.list?.().find((entry) => entry.id === modelId)
      need = Number.isFinite(model?.bytes) && model.bytes > 0 ? model.bytes : 0
    }
    if (need > 0) {
      const below = Math.ceil(need)
      this.short = { below: this.short && this.now() < this.short.until ? Math.min(this.short.below, below) : below, until: this.now() + SHORT_MEMORY_MS }
    }
    if (this.loaded) {
      const loaded = this.loaded
      this.loaded = null
      this.emit('instance', { model: loaded.model, key: 'local', state: 'stopped' })
    }
  }

  /**
   * What the model in memory needs to run, as the SDK's scheduler counts it
   * against capabilities (usable is the budget and the reserve difference),
   * else the least memory it was offered with. 0 with none loaded.
   */
  loadedNeed () {
    const id = this.loaded?.model
    if (!id || !(this.now() - this.loaded.seen < APP_IDLE_RELEASE_MS)) return 0
    const plan = this.memoryNeed ? this.modelPlan(id) : null
    if (plan) {
      try {
        const need = this.memoryNeed(plan, { contextLength: this.contextLength }).total
        const extra = Math.max(0, this.layers.reserve - PHONE_RUN.reserve)
        if (Number.isFinite(need) && need > 0) return Math.ceil(Math.max(0, need - extra))
      } catch {}
    }
    const model = typeof this.store?.model === 'function' ? this.store.model(id) : null
    return Number.isFinite(model?.minMemory) && model.minMemory > 0 ? model.minMemory : 0
  }

  async capabilities () {
    const { total: osTotal, free } = this.memory()
    const total = this.device.total > 0 ? this.device.total : osTotal
    // What the SDK keeps free beyond what the phone does: the same for every
    // model, so it goes here and not in each plan (phonePlan).
    const budget = this.available ? this.budget() : 0
    const usable = budget > 0 ? budget + Math.max(0, this.layers.reserve - PHONE_RUN.reserve) : 0
    let active = 0
    let queued = 0
    for (const run of this.runs.values()) {
      if (run.started) active++
      else queued++
    }
    return {
      platform: this.platform(),
      memory: { total, free, usable, lend: usable, unified: true, ram: 0 },
      // A phone without an engine says only how much memory it has.
      devices: this.available ? [{ kind: 'cpu', api: 'cpu', name: 'Phone', memory: total, free }] : [],
      compute: this.available ? PHONE_COMPUTE : 0,
      storage: { free: 0, read: 0 },
      load: { utilization: active > 0 ? 1 : 0, active, queued }
    }
  }

  // Only asked before taking part of a split, which a phone never does.
  memoryPressure () {
    if (this.device.thermal === 'critical') return 'critical'
    return this.device.thermal === 'serious' ? 'warn' : 'normal'
  }

  models () {
    if (!this.available) return []
    return this.store.list().map((model) => {
      const out = { id: model.id, name: model.name, quant: model.quant, bytes: model.bytes }
      for (const key of ['arch', 'layers', 'ctx', 'kv', 'active', 'params']) if (model[key] !== undefined) out[key] = model[key]
      return out
    })
  }

  modelPlan (id) {
    return phonePlan(this.store.plan(id), this.layers)
  }

  running () {
    const active = this.runs.size
    if (!this.loaded) return []
    return [{ model: this.loaded.model, key: 'local', state: 'ready', active }]
  }

  /**
   * A chat or a completion on this phone. Yields { delta } and returns
   * { done, finish_reason, usage, timings }, as the desktop's engine does,
   * and { waiting } while the app loads the model, then { waiting: false }.
   */
  async * run (modelId, request = {}, { signal = null, layout = null } = {}) {
    if (layout) throw aiError('ERR_BAD_LAYOUT', 'This phone does not run split models')
    if (!this.info()) throw aiError('ERR_NO_ENGINE', 'This phone cannot run a model now')
    const path = this.store.path(modelId)
    const model = this.store.list().find((entry) => entry.id === modelId)
    if (!path || !model) throw aiError('ERR_NO_MODEL', 'This phone does not have that model')
    if (signal?.aborted) throw stopReason(signal)
    const id = b4a.toString(randomBytes(16), 'hex')
    const kind = request?.kind === 'completion' ? 'completion' : 'chat'
    // With what the model's makers say to run it with, where it names none.
    const body = withModelSampling(request?.body && typeof request.body === 'object' ? request.body : {}, model)
    const run = { model: modelId, started: false }
    this.runs.set(id, run)
    let finished = false
    const stop = () => {
      this.host.call({ op: 'stop', id }, { timeoutMs: 5000 }).catch(() => {})
    }
    signal?.addEventListener('abort', stop, { once: true })
    try {
      const started = await this.host.call({
        op: 'run',
        id,
        model: { id: modelId, path, bytes: model.bytes },
        kind,
        body,
        contextLength: this.contextLength
      })
      if (!started?.ok) throw appError(started)
      // The app has to load the model first: the person hears so until it
      // starts, as the SDK says it of a device that loads one.
      let loading = started.loads === true
      if (loading) yield { waiting: { reason: 'busy', ahead: 0, why: 'loading' } }
      let from = 0
      // A chat's thinking goes out in its own field, whichever way the
      // model wrote it: a model whose prompt opens the reasoning block
      // (DeepSeek R1) writes no opening tag, and what llama.rn then sends as
      // answer text is held until its closing tag says it was thinking
      // (the SDK's lib/think.js). The app says whether the prompt does.
      let thinking = null
      let told = 0
      for (;;) {
        if (signal?.aborted) throw stopReason(signal)
        const read = await whileRunning(this.host.call({ op: 'read', id, from, waitMs: READ_WAIT_MS }, { timeoutMs: READ_WAIT_MS + 10000 }), signal)
        if (!read?.ok) throw appError(read)
        this._sawLoaded(read.loaded)
        if (read.started) run.started = true
        if (loading && (read.started || read.done)) {
          loading = false
          yield { waiting: false }
        }
        const said = {}
        if (typeof read.reasoning === 'string' && read.reasoning) said.reasoning_content = read.reasoning
        if (typeof read.content === 'string' && read.content) said.content = read.content
        if (kind !== 'chat') {
          // A completion is text as it is.
          if (said.reasoning_content) yield { delta: { reasoning_content: said.reasoning_content } }
          if (said.content) yield { delta: { content: said.content } }
        } else if (said.reasoning_content || said.content) {
          thinking ||= new ThinkingStream({ open: read.opens === true })
          const delta = thinking.push(said)
          if (delta) {
            told = Date.now()
            yield * textDeltas(delta)
          } else if (Date.now() - told >= HOLD_PING) {
            told = Date.now()
            yield { delta: {} }
          }
        }
        if (!Number.isSafeInteger(read.next) || read.next < from) throw aiError('ERR_ENGINE', 'The app sent a bad answer')
        from = read.next
        if (!read.done) continue
        finished = true
        if (read.error) {
          // The device that asked carries the answer on elsewhere (an
          // engine failure, as the SDK reads it), and this phone stops
          // offering that size for a while.
          if (read.error.why === 'memory') this.ranShort(modelId)
          throw appError({ code: read.error.code, error: read.error.message })
        }
        const result = read.result && typeof read.result === 'object' ? read.result : {}
        // What was held of an answer that is now over.
        const held = thinking?.end(result.finish_reason || 'stop')
        if (held) yield * textDeltas(held)
        if (Array.isArray(result.tool_calls) && result.tool_calls.length > 0) {
          yield { delta: { tool_calls: result.tool_calls.map((call, index) => ({ index, ...call })) } }
        }
        return {
          done: true,
          finish_reason: result.finish_reason || 'stop',
          usage: result.usage || null,
          timings: result.timings || null
        }
      }
    } finally {
      signal?.removeEventListener('abort', stop)
      this.runs.delete(id)
      if (!finished) stop()
    }
  }

  _sawLoaded (loaded) {
    if (!loaded || typeof loaded !== 'object' || typeof loaded.model !== 'string') return
    if (this.loaded?.model === loaded.model) {
      this.loaded.seen = this.now()
      return
    }
    this.loaded = { model: loaded.model, bytes: Number.isSafeInteger(loaded.bytes) ? loaded.bytes : 0, seen: this.now() }
    this.emit('instance', { model: loaded.model, key: 'local', state: 'ready' })
  }

  /** Lets go of the model in memory, now or once its answers are done. */
  async release (modelId = null) {
    const loaded = this.loaded
    if (modelId && loaded?.model !== modelId) return
    this.loaded = null
    await this.host?.call({ op: 'release', ...(modelId ? { model: modelId } : {}) }, { timeoutMs: 10000 }).catch(() => {})
    if (loaded) this.emit('instance', { model: loaded.model, key: 'local', state: 'stopped' })
  }

  async close () {
    if (this.closed) return
    this.closed = true
    await this.release()
  }
}

// The thinking first, as the app shows them. Text that was held goes out at
// once, so in pieces another device takes whole (the SDK cuts a delta that
// carries more than 64 KiB of text).
function * textDeltas (delta) {
  for (const field of ['reasoning_content', 'content']) {
    if (!delta[field]) continue
    for (const piece of deltaPieces({ [field]: delta[field] })) yield { delta: piece }
  }
}

function stopReason (signal) {
  const reason = signal?.reason
  if (reason instanceof Error && typeof reason.code === 'string') return reason
  return aiError('ERR_ABORTED', 'Stopped')
}

// The app's read, or the stop that came first.
function whileRunning (promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(stopReason(signal))
  return new Promise((resolve, reject) => {
    const onabort = () => reject(stopReason(signal))
    signal.addEventListener('abort', onabort, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', onabort); resolve(value) },
      (error) => { signal.removeEventListener('abort', onabort); reject(error) }
    )
  })
}

// A failure the app reported: its code when it is one of ours, else
// ERR_ENGINE, which lets the mesh carry the answer on elsewhere.
function appError (reply) {
  const code = typeof reply?.code === 'string' && /^ERR_[A-Z0-9_]{1,60}$/.test(reply.code) ? reply.code : 'ERR_ENGINE'
  const message = typeof reply?.error === 'string' && reply.error ? reply.error.slice(0, 300) : 'llama.cpp on this phone failed'
  return aiError(code, message)
}
