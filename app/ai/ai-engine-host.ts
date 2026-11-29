import { AppState, Platform } from 'react-native'

import { RPC_APP_AI_ENGINE } from '../../backend/rpc/commands.mjs'
import { getIdentityStoragePath, onBackendCall } from '../backend'
import { continuation, continuationPrompt, createContinuationTracker, createDeltaTracker, isModelPath, leavesThinkingOpen, llamaParams, llamaResult } from './llama-params.mjs'

// llama.cpp on this phone, through llama.rn (MIT). The mesh runs in the
// backend and asks for an answer here (RPC_APP_AI_ENGINE), then reads it
// back piece by piece, as backend/ai/engine.mjs describes. One model is in
// memory at a time and one answer runs at a time; the others wait their turn.
// Nothing runs behind another app: iOS lets no app use the GPU there, so
// every answer stops and the model is let go the moment PeerSky leaves.

type LlamaModule = typeof import('llama.rn')
type LlamaContext = import('llama.rn').LlamaContext

type Piece = { kind: 'content' | 'reasoning', text: string }
// why 'memory': the system ran short of memory, so the backend stops
// offering this model's size for a while (backend/ai/engine.mjs).
type EngineError = { code: string, message: string, why?: 'memory' }
type Run = {
  id: string
  model: string
  path: string
  bytes: number
  kind: 'chat' | 'completion'
  body: Record<string, unknown>
  contextLength: number
  pieces: Piece[]
  // The prompt leaves a reasoning block open (DeepSeek R1): the backend
  // holds the answer's first text until it knows what it is.
  opens: boolean
  started: boolean
  done: boolean
  stopping: boolean
  result: object | null
  error: EngineError | null
  touched: number
  waiters: Set<() => void>
}

const MODELS_FOLDER = 'ai-models'
// A model nobody asked for in this long is let go, for the rest of the app.
const IDLE_RELEASE_MS = 5 * 60 * 1000
const MAX_WAIT_MS = 10000
// Answers waiting for their turn, past the one running.
const MAX_WAITING = 4
// A finished answer is kept this long for the backend to read the end.
const KEEP_DONE_MS = 60 * 1000
// One nobody read in this long is stopped: the backend that asked is gone.
const UNREAD_MS = 2 * 60 * 1000
const RUN_ID = /^[0-9a-f]{32}$/
const MODEL_ID = /^[0-9a-f]{64}$/

let llama: LlamaModule | null | undefined
let installed = false
let context: LlamaContext | null = null
let loadedModel: { id: string, bytes: number } | null = null
let loading: Promise<LlamaContext> | null = null
let current: Run | null = null
// The answer llama.cpp is working on, until it has let go of the model, and
// the model on its way out of memory (unload).
let inUse: Promise<void> | null = null
let letting: Promise<void> | null = null
let working = false
let idleTimer: ReturnType<typeof setTimeout> | null = null
// Holds on the model (holdAIEngine): while any is on, it is not let go for
// being idle.
let holds = 0
const runs = new Map<string, Run>()
const queue: Run[] = []

// llama.rn is in every build from this one on. A build without it, such as
// an older dev client, answers that it has no engine.
function loadLlama (): LlamaModule | null {
  if (llama !== undefined) return llama
  try {
    llama = require('llama.rn') as LlamaModule
  } catch (error) {
    console.warn('[AI engine] llama.rn is not in this build:', error instanceof Error ? error.message : error)
    llama = null
  }
  return llama
}

function modelsFolder () {
  return `${getIdentityStoragePath()}/${MODELS_FOLDER}`
}

/** Answers the backend's engine calls from now on. Once per run of the app. */
export function installAIEngineHost () {
  if (installed) return
  installed = true
  onBackendCall(RPC_APP_AI_ENGINE, handle)
  AppState.addEventListener('change', (state) => {
    if (state === 'background') void stopEverything('ERR_CLOSED', 'PeerSky went to the background')
  })
  // The system is short of memory: the model goes first. ERR_ENGINE, so a
  // device that asked carries the answer on elsewhere.
  AppState.addEventListener('memoryWarning', () => {
    void stopEverything('ERR_ENGINE', 'The phone ran short of memory', 'memory')
  })
}

async function handle (payload: Record<string, unknown>): Promise<object> {
  sweep()
  switch (payload.op) {
    case 'info': return info()
    case 'run': return start(payload)
    case 'read': return read(payload)
    case 'stop': return stop(payload)
    case 'release': return release(payload)
    default: return { ok: false, code: 'ERR_BAD_REQUEST', error: 'Not an engine call' }
  }
}

function info () {
  const lib = loadLlama()
  return { ok: true, available: !!lib, build: lib?.BuildInfo?.number || '' }
}

function foreground () {
  return AppState.currentState !== 'background'
}

function start (payload: Record<string, unknown>) {
  const id = payload.id
  const model = payload.model as { id?: unknown, path?: unknown, bytes?: unknown } | undefined
  if (typeof id !== 'string' || !RUN_ID.test(id) || runs.has(id)) return failed('ERR_BAD_REQUEST', 'Not a run')
  if (!model || typeof model.id !== 'string' || !MODEL_ID.test(model.id)) return failed('ERR_BAD_REQUEST', 'Not a model')
  // Only a model the backend downloaded and checked: never another file.
  if (!isModelPath(model.path, modelsFolder())) return failed('ERR_NO_MODEL', 'That model is not on this phone')
  if (!loadLlama()) return failed('ERR_NO_ENGINE', 'This build of PeerSky cannot run models')
  if (!foreground()) return failed('ERR_CLOSED', 'PeerSky is in the background')
  if (queue.length >= MAX_WAITING) return failed('ERR_BUSY', 'This phone is busy with other answers')
  const body = payload.body && typeof payload.body === 'object' ? payload.body as Record<string, unknown> : {}
  const contextLength = Number.isInteger(payload.contextLength) && (payload.contextLength as number) >= 512
    ? Math.min(payload.contextLength as number, 32768)
    : 8192
  const run: Run = {
    id,
    model: model.id,
    path: model.path as string,
    bytes: Number.isSafeInteger(model.bytes) ? model.bytes as number : 0,
    kind: payload.kind === 'completion' ? 'completion' : 'chat',
    body,
    contextLength,
    pieces: [],
    opens: false,
    started: false,
    done: false,
    stopping: false,
    result: null,
    error: null,
    touched: Date.now(),
    waiters: new Set()
  }
  // Whether it loads the model before it starts, for the backend to say so.
  const loads = !(context && loadedModel?.id === run.model)
  runs.set(id, run)
  queue.push(run)
  void pump()
  return { ok: true, loads }
}

async function read (payload: Record<string, unknown>) {
  const found = typeof payload.id === 'string' ? runs.get(payload.id) : undefined
  if (!found) return failed('ERR_NOT_FOUND', 'That answer is gone')
  const run: Run = found
  const from = Number.isSafeInteger(payload.from) ? payload.from as number : 0
  if (from < 0 || from > run.pieces.length) return failed('ERR_BAD_REQUEST', 'Not a place in that answer')
  run.touched = Date.now()
  const waitMs = Number.isFinite(payload.waitMs) ? Math.min(Math.max(0, payload.waitMs as number), MAX_WAIT_MS) : 0
  if (run.pieces.length === from && !run.done && waitMs > 0) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, waitMs)
      function done () {
        clearTimeout(timer)
        run.waiters.delete(done)
        resolve()
      }
      run.waiters.add(done)
    })
  }
  run.touched = Date.now()
  let content = ''
  let reasoning = ''
  for (const piece of run.pieces.slice(from)) {
    if (piece.kind === 'content') content += piece.text
    else reasoning += piece.text
  }
  return {
    ok: true,
    content,
    reasoning,
    next: run.pieces.length,
    started: run.started,
    done: run.done,
    ...(run.opens ? { opens: true } : {}),
    ...(run.done && run.result ? { result: run.result } : {}),
    ...(run.done && run.error ? { error: run.error } : {}),
    // As the backend reads it (backend/ai/engine.mjs, _sawLoaded): the model
    // under `model`. Sent under `id`, it was never seen, so the model in
    // memory never counted as room for itself.
    ...(loadedModel ? { loaded: { model: loadedModel.id, bytes: loadedModel.bytes } } : {})
  }
}

async function stop (payload: Record<string, unknown>) {
  const run = typeof payload.id === 'string' ? runs.get(payload.id) : undefined
  if (!run) return { ok: true, found: false }
  await stopRun(run, 'ERR_ABORTED', 'Stopped')
  return { ok: true, found: true }
}

async function release (payload: Record<string, unknown>) {
  const model = typeof payload.model === 'string' ? payload.model : null
  if (model && loadedModel?.id !== model) return { ok: true }
  for (const run of [...runs.values()]) {
    if (!run.done && (!model || run.model === model)) await stopRun(run, 'ERR_ENGINE', 'The model was let go')
  }
  await unload()
  return { ok: true }
}

function failed (code: string, error: string) {
  return { ok: false, code, error }
}

function append (run: Run, kind: Piece['kind'], text: string) {
  if (!text) return
  // Each piece stays its own: a read counts them, and one in flight must
  // find them where it left them.
  run.pieces.push({ kind, text })
  wake(run)
}

function wake (run: Run) {
  for (const waiter of [...run.waiters]) waiter()
}

function finish (run: Run, { result = null, error = null }: { result?: object | null, error?: EngineError | null }) {
  if (run.done) return
  run.done = true
  run.result = result
  run.error = error
  run.touched = Date.now()
  const index = queue.indexOf(run)
  if (index >= 0) queue.splice(index, 1)
  wake(run)
}

async function stopRun (run: Run, code: string, message: string, why?: EngineError['why']) {
  if (run.done) return
  run.stopping = true
  if (current === run && context) {
    // The run ends once llama.cpp sees the stop, with what it had.
    try {
      await context.stopCompletion()
    } catch {}
  }
  finish(run, { error: { code, message, ...(why ? { why } : {}) } })
}

async function stopEverything (code: string, message: string, why?: EngineError['why']) {
  for (const run of [...runs.values()]) await stopRun(run, code, message, why)
  await unload()
}

async function pump () {
  if (working) return
  working = true
  clearIdleTimer()
  try {
    while (queue.length > 0) {
      const run = queue.shift() as Run
      if (run.done) continue
      await execute(run)
    }
  } finally {
    working = false
    startIdleTimer()
  }
}

async function execute (run: Run) {
  if (!foreground()) {
    finish(run, { error: { code: 'ERR_CLOSED', message: 'PeerSky is in the background' } })
    return
  }
  let ctx: LlamaContext
  try {
    ctx = await ensureContext(run)
  } catch (error) {
    finish(run, { error: { code: 'ERR_ENGINE_START', message: messageOf(error, 'The model could not load') } })
    return
  }
  if (run.done) return
  current = run
  run.started = true
  wake(run)
  // Until llama.cpp is done with the model for this answer, stopped or not.
  let free: () => void = () => {}
  const using = new Promise<void>((resolve) => { free = resolve })
  inUse = using
  try {
    const params = llamaParams(run.kind, run.body, { contextLength: run.contextLength })
    // An answer another device began goes on from where it stopped.
    const carried = await continueFrom(ctx, run, params)
    if (!carried && run.kind === 'chat') run.opens = await opensThinking(ctx, params)
    const tracker = carried ? createContinuationTracker(carried) : createDeltaTracker()
    const result = await ctx.completion((carried ? carried.params : params) as Parameters<LlamaContext['completion']>[0], (data) => {
      if (run.done) return
      const delta = tracker.push(data)
      append(run, 'reasoning', delta.reasoning)
      append(run, 'content', delta.content)
    })
    if (run.done) return
    const tail = tracker.finish(result)
    append(run, 'reasoning', tail.reasoning)
    append(run, 'content', tail.content)
    if (result.interrupted && run.stopping) {
      finish(run, { error: { code: 'ERR_ABORTED', message: 'Stopped' } })
      return
    }
    finish(run, { result: llamaResult(result) })
  } catch (error) {
    const code = (error as { code?: unknown })?.code
    const message = messageOf(error, 'llama.cpp failed')
    finish(run, {
      error: {
        code: typeof code === 'string' && /^ERR_[A-Z_]+$/.test(code)
          ? code
          : /context|too long|exceeds/i.test(message) ? 'ERR_CONTEXT' : 'ERR_ENGINE',
        message
      }
    })
  } finally {
    if (current === run) current = null
    if (inUse === using) inUse = null
    free()
  }
}

// Whether this model's template leaves a reasoning block open at the end of
// the prompt, with the chat's own thinking setting: llama.rn writes the
// prompt of a one-line chat, never the person's own.
async function opensThinking (ctx: LlamaContext, chat: object) {
  const params = chat as Record<string, unknown>
  try {
    const formatted = await ctx.getFormattedChat([{ role: 'user', content: 'Hi' }] as Parameters<LlamaContext['getFormattedChat']>[0], null, {
      jinja: true,
      add_generation_prompt: true,
      ...(typeof params.enable_thinking === 'boolean' ? { enable_thinking: params.enable_thinking } : {}),
      ...(params.chat_template_kwargs ? { chat_template_kwargs: params.chat_template_kwargs as Record<string, boolean> } : {})
    }) as Record<string, unknown>
    return leavesThinkingOpen(formatted)
  } catch {
    return false
  }
}

// A chat that ends with the assistant's message (the mesh carrying an answer
// on): llama.rn has no assistant prefill of its own, so the prompt is the
// chat before it as the template writes it, then the answer so far, and
// the run reads raw tokens. null runs the chat as it is, as for one under a
// grammar, which a raw prompt would not keep to.
const RAW_PARAMS = ['n_predict', 'temperature', 'top_p', 'top_k', 'min_p', 'penalty_present', 'penalty_freq', 'penalty_repeat', 'seed']

async function continueFrom (ctx: LlamaContext, run: Run, chat: object) {
  const params = chat as Record<string, unknown>
  const carry = continuation(run.kind, run.body)
  if (!carry || !Array.isArray(params.messages) || params.response_format) return null
  const before = (params.messages as unknown[]).slice(0, -1)
  const formatted = await ctx.getFormattedChat(before as Parameters<LlamaContext['getFormattedChat']>[0], null, {
    jinja: true,
    reasoning_format: 'none',
    add_generation_prompt: true,
    ...(typeof params.enable_thinking === 'boolean' ? { enable_thinking: params.enable_thinking } : {}),
    ...(params.chat_template_kwargs ? { chat_template_kwargs: params.chat_template_kwargs as Record<string, boolean> } : {})
  }) as Record<string, unknown>
  const built = continuationPrompt(formatted, carry)
  if (!built) return null
  const raw: Record<string, unknown> = { prompt: built.prompt }
  for (const key of RAW_PARAMS) if (params[key] !== undefined) raw[key] = params[key]
  const stops = [...(Array.isArray(params.stop) ? params.stop : []), ...(Array.isArray(formatted.additional_stops) ? formatted.additional_stops : [])]
    .filter((stop): stop is string => typeof stop === 'string' && stop.length > 0)
  if (stops.length > 0) raw.stop = stops.slice(0, 16)
  return {
    params: raw,
    thinking: built.thinking,
    end: typeof formatted.thinking_end_tag === 'string' ? formatted.thinking_end_tag : ''
  }
}

async function ensureContext (run: Run): Promise<LlamaContext> {
  if (context && loadedModel?.id === run.model) return context
  if (loading) await loading.catch(() => {})
  if (context && loadedModel?.id === run.model) return context
  await unload()
  const lib = loadLlama()
  if (!lib) throw new Error('This build of PeerSky cannot run models')
  const task = (async () => {
    const params = {
      model: run.path,
      n_ctx: run.contextLength,
      // Prompts are read 128 tokens at a time. llama.cpp keeps logits for a
      // whole batch: 485 MiB at 512 with Qwen3.5's 248,320 words, 121 MiB
      // at 128. The mesh plans with these numbers (backend/ai/engine.mjs,
      // PHONE_RUN), so change both together.
      n_batch: 512,
      n_ubatch: 128,
      // One answer at a time, with the whole context for it.
      n_parallel: 1,
      // The file is mapped, not copied: the weights stay file pages iOS can
      // drop and read again, and tied embeddings are one set of bytes.
      use_mmap: true,
      // Metal where the phone has it; llama.rn keeps to the CPU otherwise,
      // as on the simulator.
      n_gpu_layers: Platform.OS === 'ios' ? 99 : 0,
      use_mlock: false,
      flash_attn_type: 'auto' as const
    }
    try {
      return await lib.initLlama(params)
    } catch (error) {
      if (params.n_gpu_layers === 0) throw error
      // Some GPUs cannot run this model's kernels: the CPU can.
      return await lib.initLlama({ ...params, n_gpu_layers: 0, no_gpu_devices: true })
    }
  })()
  loading = task
  try {
    context = await task
    loadedModel = { id: run.model, bytes: run.bytes }
    return context
  } finally {
    if (loading === task) loading = null
  }
}

async function unload () {
  clearIdleTimer()
  if (loading) await loading.catch(() => {})
  // One on its way out is gone before the next is let go, or loaded.
  if (letting) await letting
  const ctx = context
  context = null
  loadedModel = null
  if (!ctx) return
  // A stop only asks: llama.cpp ends an answer once the part of the prompt
  // it is reading is read. Let go of before that, the model was freed under
  // the answer still using it, and PeerSky closed: on Android, by going to
  // the home screen while an answer was still thinking. So the model is
  // let go once the answer has ended.
  const using = inUse
  const task = (async () => {
    if (using) await using
    try {
      await ctx.release()
    } catch (error) {
      console.warn('[AI engine] Could not let the model go:', messageOf(error, ''))
    }
  })()
  letting = task
  try {
    await task
  } finally {
    if (letting === task) letting = null
  }
}

/**
 * Keeps the model in memory between answers, however long nobody asks:
 * voice mode holds it while it is open, so an answer after a long pause
 * never waits for the model to load again. Short of memory, or behind
 * another app, it still goes. Returns the function that lets go of the hold.
 */
export function holdAIEngine () {
  holds += 1
  clearIdleTimer()
  let on = true
  return () => {
    if (!on) return
    on = false
    holds = Math.max(0, holds - 1)
    if (!working && queue.length === 0) startIdleTimer()
  }
}

function startIdleTimer () {
  clearIdleTimer()
  if (!context || holds > 0) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (!working && queue.length === 0) void unload()
  }, IDLE_RELEASE_MS)
}

function clearIdleTimer () {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
}

// Answers done a while ago, and ones nobody reads any more.
function sweep () {
  const now = Date.now()
  for (const [id, run] of runs) {
    if (run.done && now - run.touched > KEEP_DONE_MS) {
      runs.delete(id)
    } else if (!run.done && run.waiters.size === 0 && now - run.touched > UNREAD_MS) {
      void stopRun(run, 'ERR_ABORTED', 'Nobody read the answer')
    }
  }
}

function messageOf (error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message.slice(0, 300) : fallback
}
