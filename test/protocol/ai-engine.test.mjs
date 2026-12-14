import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { after, before, describe, it } from 'node:test'
import createTestnet from 'hyperdht/testnet.js'
import { DEFAULT_LAYERS, MemoryStorage, memoryNeed, Mesh } from '@p2plabs/peer-llm'
import { cleanDeviceState, createAppEngineHost, lendingState, modelBudget, PHONE_RUN, PhoneEngine, phoneNeed, phonePlan as planForPhone, SHORT_MEMORY_MS } from '../../backend/ai/engine.mjs'
import { createAIMeshClient } from '../../backend/ai/mesh.mjs'
import { llamaParams } from '../../app/ai/llama-params.mjs'

// The phone's engine (backend/ai/engine.mjs): llama.cpp runs in the app,
// and the backend asks it to over the app's IPC. Here the app is a fake that
// streams scripted words, and a computer's Mesh on a local hyperdht testnet
// uses the phone's model the way PeerSky Desktop would.

const PORT = 25501
const GiB = 1024 ** 3
const MiB = 1024 ** 2
const MODEL_ID = 'a1'.repeat(32)

function phoneModel () {
  return { id: MODEL_ID, name: 'Qwen3.5 0.8B', quant: 'Q4_K_M', bytes: 300 * MiB, arch: 'qwen35', layers: 8, ctx: 8192, kv: 8 * 1024, params: 752393024 }
}

function phonePlan () {
  const layers = 8
  return {
    arch: 'qwen35',
    name: 'Qwen3.5 0.8B',
    quant: 'Q4_K_M',
    parameters: 752393024,
    contextLength: 8192,
    embeddingLength: 1024,
    vocabSize: 1000,
    blockCount: layers,
    layerBytes: new Array(layers).fill(32 * MiB),
    inputBytes: 16 * MiB,
    outputBytes: 16 * MiB,
    otherBytes: 0,
    totalBytes: 300 * MiB,
    kvBytesPerToken: new Array(layers).fill(1024),
    complete: true,
    splitCount: 1,
    chatTemplate: true
  }
}

// The model store as the mesh uses it (models.mjs), with one model in it.
class FakeStore extends EventEmitter {
  constructor (entries = [phoneModel()]) {
    super()
    this.entries = entries
  }

  async ready () {}
  async loadPlans () {}
  list () { return this.entries }
  has (id) { return this.entries.some((entry) => entry.id === id) }
  path (id) { return this.has(id) ? `/models/${id}/model.gguf` : null }
  plan (id) { return this.has(id) ? phonePlan() : null }
  downloads () { return [] }
  cancel () { return false }
  async remove () { return false }
  async close () {}
}

// The app's side of RPC_APP_AI_ENGINE (app/ai/ai-engine-host.ts), scripted:
// each run gives its words over two reads. loadMs: the app loads the model
// first, for this long, and says so when the run starts (loads). shortAfter:
// after this many words the system runs short of memory and the app stops
// the model, as on a memory warning. thinking: what llama.rn sends as
// reasoning with the first words. opens: the model's prompt leaves a
// reasoning block open, as DeepSeek R1's does.
function fakeApp ({ available = true, words = ['Hello ', 'from the phone'], loadMs = 0, shortAfter = null, thinking = 'Thinking.', opens = false } = {}) {
  const calls = []
  const runs = new Map()
  const host = {
    async info () {
      return available ? { available: true, build: 10256 } : { available: false }
    },
    async call (payload) {
      calls.push(payload)
      switch (payload.op) {
        case 'run':
          runs.set(payload.id, { payload, sent: 0, stopped: false, loadedAt: loadMs > 0 ? Date.now() + loadMs : 0 })
          return loadMs > 0 ? { ok: true, loads: true } : { ok: true }
        case 'read': {
          const run = runs.get(payload.id)
          if (!run) return { ok: false, code: 'ERR_NOT_FOUND', error: 'No such run' }
          if (run.stopped) return { ok: true, next: payload.from, done: true, error: { code: 'ERR_ABORTED', message: 'Stopped' } }
          if (shortAfter !== null && run.sent >= shortAfter) {
            return { ok: true, started: true, loaded: { model: run.payload.model.id, bytes: run.payload.model.bytes }, content: '', reasoning: '', next: payload.from, done: true, error: { code: 'ERR_ENGINE', message: 'The phone ran short of memory', why: 'memory' } }
          }
          // A read waits while the model loads, as the app's does until the
          // run starts.
          if (run.loadedAt > Date.now()) await new Promise((resolve) => setTimeout(resolve, run.loadedAt - Date.now()))
          await new Promise((resolve) => setTimeout(resolve, 10))
          const word = words[run.sent] || ''
          run.sent++
          const done = run.sent >= words.length
          return {
            ok: true,
            started: true,
            loaded: { model: run.payload.model.id, bytes: run.payload.model.bytes },
            content: word,
            reasoning: run.sent === 1 ? thinking : '',
            next: payload.from + word.length + (run.sent === 1 ? thinking.length : 0),
            done,
            ...(opens ? { opens: true } : {}),
            ...(done ? { result: { finish_reason: 'stop', usage: { prompt_tokens: 5, completion_tokens: words.length, total_tokens: 5 + words.length } } } : {})
          }
        }
        case 'stop': {
          const run = runs.get(payload.id)
          if (run) run.stopped = true
          return { ok: true }
        }
        case 'release':
          return { ok: true }
        default:
          return { ok: false, code: 'ERR_BAD_REQUEST' }
      }
    }
  }
  return { host, calls, runs }
}

async function collect (iterator) {
  const deltas = []
  for (;;) {
    const { value, done } = await iterator.next()
    if (done) return { deltas, final: value }
    deltas.push(value.delta)
  }
}

async function until (check, { timeout = 20000, every = 25, what = 'condition' } = {}) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, every))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

describe('how much a phone gives a model', () => {
  it('takes under half of the memory, less what iOS says the app may still take', () => {
    // 45% of an iPhone, half of an Android phone.
    assert.equal(modelBudget({ platform: 'ios-arm64', total: 8 * GiB }), Math.floor(8 * GiB * 0.45))
    assert.equal(modelBudget({ platform: 'android-arm64', total: 8 * GiB }), 4 * GiB)
    // What iOS lets the app take still, less room for the rest of the app,
    // with the model loaded now counted as room for itself.
    assert.equal(modelBudget({ platform: 'ios-arm64', total: 8 * GiB, available: 2 * GiB }), 2 * GiB - 512 * MiB)
    assert.equal(modelBudget({ platform: 'ios-arm64', total: 8 * GiB, available: 1 * GiB, loaded: 1 * GiB }), 2 * GiB - 512 * MiB)
    assert.equal(modelBudget({ platform: 'ios-arm64', total: 8 * GiB, available: 256 * MiB }), 0)
    // The simulator says nothing of what is left: the share alone.
    assert.equal(modelBudget({ platform: 'ios-x64-simulator', total: 16 * GiB, available: 0 }), Math.floor(16 * GiB * 0.45))
    assert.equal(modelBudget({}), 0)
  })

  it('never falls below what the model in memory needs to run', () => {
    // A 4 GB Android phone with Qwen3.5 0.8B loaded: its context and buffers
    // left the system 760 MB free, so the budget came to 756 MB and the next
    // question to the same model was refused for memory.
    const loaded = { platform: 'android-arm64', total: 3.87 * GiB, available: 760 * MiB, loaded: 508 * MiB }
    assert.equal(modelBudget(loaded), 756 * MiB)
    assert.equal(modelBudget({ ...loaded, holds: 971 * MiB }), 971 * MiB)
    // More free memory still counts as it did; the share still caps it.
    assert.equal(modelBudget({ ...loaded, available: 2 * GiB, holds: 971 * MiB }), Math.floor(3.87 * GiB * 0.5))
    assert.equal(modelBudget({ platform: 'android-arm64', total: 1 * GiB, available: 100 * MiB, holds: 971 * MiB }), 512 * MiB)
    assert.equal(modelBudget({ platform: 'ios-x64-simulator', total: 0, available: 0, holds: 971 * MiB }), 971 * MiB)
    assert.equal(modelBudget({ ...loaded, holds: -1 }), 756 * MiB)
  })
})

describe('when a phone lends its model', () => {
  const on = { lend: true, onlyCharging: true }
  const ready = { engine: true, models: 1, foreground: true }
  it('lends only with the engine, a model, the app open, not hot, not in Low Power Mode, and charging', () => {
    assert.deepEqual(lendingState({ settings: on, device: { charging: true, thermal: 'nominal' }, ...ready }), { lending: true, reason: '' })
    assert.equal(lendingState({ settings: { lend: false }, device: { charging: true }, ...ready }).reason, 'off')
    assert.equal(lendingState({ settings: on, device: { charging: true }, ...ready, engine: false }).reason, 'no-engine')
    assert.equal(lendingState({ settings: on, device: { charging: true }, ...ready, models: 0 }).reason, 'no-model')
    assert.equal(lendingState({ settings: on, device: { charging: true }, ...ready, foreground: false }).reason, 'background')
    assert.equal(lendingState({ settings: on, device: { charging: true, thermal: 'serious' }, ...ready }).reason, 'hot')
    assert.equal(lendingState({ settings: on, device: { charging: true, thermal: 'critical' }, ...ready }).reason, 'hot')
    assert.equal(lendingState({ settings: on, device: { charging: true, lowPower: true }, ...ready }).reason, 'low-power')
    assert.equal(lendingState({ settings: on, device: { charging: false }, ...ready }).reason, 'battery')
    // Unknown charging counts as on battery.
    assert.equal(lendingState({ settings: on, device: {}, ...ready }).reason, 'battery')
    // On battery too, when the person said so.
    assert.equal(lendingState({ settings: { lend: true, onlyCharging: false }, device: { charging: false }, ...ready }).lending, true)
  })

  it('holds what the app says about the phone to known values', () => {
    assert.deepEqual(cleanDeviceState({ charging: 'yes', lowPower: true, thermal: 'melting', available: -5, total: 6 * GiB }), {
      charging: null, lowPower: true, thermal: 'nominal', available: 0, total: 6 * GiB
    })
    const before = cleanDeviceState({ charging: true, thermal: 'fair', available: GiB })
    assert.deepEqual(cleanDeviceState({ available: 2.5 }, before), { charging: true, lowPower: false, thermal: 'fair', available: 2, total: 0 })
  })

  it('asks the app whether llama.cpp is in this build', async () => {
    const asked = []
    const host = createAppEngineHost(async (command, payload, options) => {
      asked.push([command, payload, options])
      return { ok: true, available: true, build: '10256' }
    }, 104)
    assert.deepEqual(await host.info(), { available: true, build: 10256 })
    assert.deepEqual(asked[0], [104, { op: 'info' }, { timeoutMs: 5000 }])
    const none = createAppEngineHost(async () => ({ ok: true, available: false }), 104)
    assert.deepEqual(await none.info(), { available: false })
  })
})

describe('the phone engine', () => {
  async function engineWith (options = {}) {
    const app = fakeApp(options)
    const engine = new PhoneEngine({
      store: new FakeStore(),
      host: app.host,
      platform: () => 'ios-arm64',
      memory: () => ({ total: 6 * GiB, free: 2 * GiB }),
      logger: { warn () {} }
    })
    await engine.open()
    return { engine, app }
  }

  it('runs a chat in the app and streams its thinking and words', async () => {
    const { engine, app } = await engineWith()
    const instances = []
    engine.on('instance', (event) => instances.push(event))
    const { deltas, final } = await collect(engine.run(MODEL_ID, { kind: 'chat', body: { messages: [{ role: 'user', content: 'Hi' }] } }))
    assert.deepEqual(deltas, [{ reasoning_content: 'Thinking.' }, { content: 'Hello ' }, { content: 'from the phone' }])
    assert.equal(final.done, true)
    assert.equal(final.finish_reason, 'stop')
    assert.equal(final.usage.completion_tokens, 2)
    const run = app.calls.find((call) => call.op === 'run')
    assert.deepEqual(run.model, { id: MODEL_ID, path: `/models/${MODEL_ID}/model.gguf`, bytes: 300 * MiB })
    assert.equal(run.contextLength, 8192)
    // Loaded now: the mesh hears it, and tells the person's devices.
    assert.deepEqual(instances, [{ model: MODEL_ID, key: 'local', state: 'ready' }])
    assert.deepEqual(engine.running(), [{ model: MODEL_ID, key: 'local', state: 'ready', active: 0 }])
    await engine.release()
    assert.deepEqual(engine.running(), [])
    assert.equal(instances.at(-1).state, 'stopped')
  })

  // DeepSeek R1 and its distills think in a block their prompt opened, and
  // write no opening tag. What llama.rn then sends as answer text is held
  // until its closing tag says it was thinking.
  it('keeps thinking that came as answer text apart, for a model whose prompt opens the block', async () => {
    const chat = { kind: 'chat', body: { messages: [{ role: 'user', content: 'hola' }] } }
    const words = ['Alright, the user ', 'said hola.\n</th', 'ink>\n\n', 'Hello', '!']
    const open = await collect((await engineWith({ words, thinking: '', opens: true })).engine.run(MODEL_ID, chat))
    // A delta with no words first: the run goes on while its text is held.
    assert.deepEqual(open.deltas, [{}, { reasoning_content: 'Alright, the user said hola.\n' }, { content: 'Hello' }, { content: '!' }])
    assert.equal(open.final.finish_reason, 'stop')
    // An answer with no thinking at all is held, then given whole.
    const plain = await collect((await engineWith({ thinking: '', opens: true })).engine.run(MODEL_ID, chat))
    assert.deepEqual(plain.deltas, [{}, { content: 'Hello from the phone' }])
    // Thinking llama.rn sent as reasoning: nothing is held.
    const thought = await collect((await engineWith({ opens: true })).engine.run(MODEL_ID, chat))
    assert.deepEqual(thought.deltas, [{ reasoning_content: 'Thinking.' }, { content: 'Hello ' }, { content: 'from the phone' }])
    // A model that does not think first: its words go out as they come,
    // and a closing tag after them stays in the text.
    const other = await collect((await engineWith({ words, thinking: '' })).engine.run(MODEL_ID, chat))
    assert.deepEqual(other.deltas.slice(0, 1), [{ content: 'Alright, the user ' }])
    assert.equal(other.deltas.map((delta) => delta.content).join(''), 'Alright, the user said hola.\n</think>\n\nHello!')
    // Thinking between its tags goes to its field with any model.
    const tagged = await collect((await engineWith({ words: ['<thi', 'nk>plan</think>', '\n\nHello!'], thinking: '' })).engine.run(MODEL_ID, chat))
    assert.deepEqual(tagged.deltas, [{}, { reasoning_content: 'plan' }, { content: 'Hello!' }])
    // A long thought that was held goes out in pieces another device takes
    // whole (a delta past 64 KiB of text is cut on the way), nothing lost.
    const pondered = 'Hm. '.repeat(10000)
    const long = await collect((await engineWith({ words: [pondered, '\n</think>\n\n', 'Hello!'], thinking: '', opens: true })).engine.run(MODEL_ID, chat))
    assert.equal(long.deltas.map((delta) => delta.reasoning_content || '').join(''), pondered + '\n')
    assert.equal(long.deltas.map((delta) => delta.content || '').join(''), 'Hello!')
    assert.ok(long.deltas.length > 3)
    assert.ok(long.deltas.every((delta) => (delta.reasoning_content || delta.content || '').length <= 16 * 1024))
    // A completion is text as it is.
    const raw = await collect((await engineWith({ words: ['plan\n</think>\n', 'Hello!'], thinking: '', opens: true })).engine.run(MODEL_ID, { kind: 'completion', body: { prompt: 'x' } }))
    assert.deepEqual(raw.deltas, [{ content: 'plan\n</think>\n' }, { content: 'Hello!' }])
  })

  it('says the app loads the model until the run starts, then streams the words', async () => {
    const { engine } = await engineWith({ loadMs: 300 })
    const events = []
    const iterator = engine.run(MODEL_ID, { kind: 'chat', body: { messages: [{ role: 'user', content: 'Hi' }] } })
    for (;;) {
      const { value, done } = await iterator.next()
      if (done) break
      events.push(value)
    }
    // First, before any words, and over once they come: the SDK's words for
    // a model that loads, with no device named.
    assert.deepEqual(events.slice(0, 2), [{ waiting: { reason: 'busy', ahead: 0, why: 'loading' } }, { waiting: false }])
    assert.deepEqual(events.slice(2).map((event) => event.delta), [{ reasoning_content: 'Thinking.' }, { content: 'Hello ' }, { content: 'from the phone' }])
    // A model that is loaded already says nothing of it.
    const { deltas } = await collect((await engineWith()).engine.run(MODEL_ID, { kind: 'chat', body: { messages: [{ role: 'user', content: 'Hi' }] } }))
    assert.ok(deltas.every(Boolean))
  })

  // Qwen3.5 0.8B, asked to explain in Marathi, wrote the same line until it
  // was stopped (backend/ai/sampling.mjs).
  it('runs Qwen3.5 as its model card says, where the request names nothing', async () => {
    const SAMPLING = ['temperature', 'top_p', 'top_k', 'min_p', 'presence_penalty']
    const sampling = (body) => Object.fromEntries(SAMPLING.filter((key) => key in body).map((key) => [key, body[key]]))
    async function sent (store, body) {
      const app = fakeApp()
      const engine = new PhoneEngine({ store, host: app.host, platform: () => 'ios-arm64', memory: () => ({ total: 6 * GiB, free: 2 * GiB }), logger: { warn () {} } })
      await engine.open()
      await collect(engine.run(MODEL_ID, { kind: 'chat', body: { messages: [{ role: 'user', content: 'Explain in Marathi' }], ...body } }))
      await engine.release()
      return app.calls.find((call) => call.op === 'run').body
    }
    const qwen = () => new FakeStore()
    assert.deepEqual(sampling(await sent(qwen(), { chat_template_kwargs: { enable_thinking: false } })), { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.5 })
    assert.deepEqual(sampling(await sent(qwen(), { chat_template_kwargs: { enable_thinking: true } })), { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 1.5 })
    // What a request names stays: P2PMD at 0.6. One at 0, as the web
    // search's queries are, wants the likeliest words: nothing is put in.
    assert.deepEqual(sampling(await sent(qwen(), { temperature: 0.6, top_k: 40, presence_penalty: 0 })), { temperature: 0.6, top_p: 0.8, top_k: 40, min_p: 0, presence_penalty: 0 })
    assert.deepEqual(sampling(await sent(qwen(), { temperature: 0, max_tokens: 64 })), { temperature: 0 })
    // Known by its name when the header was not read; other models run as
    // llama.cpp runs them.
    const { arch, ...named } = phoneModel()
    assert.equal((await sent(new FakeStore([named]), {})).presence_penalty, 1.5)
    assert.deepEqual(sampling(await sent(new FakeStore([{ ...phoneModel(), name: 'Gemma 3 1B', arch: 'gemma3' }]), {})), {})
  })

  it('stops the run in the app when the mesh stops it', async () => {
    const { engine, app } = await engineWith({ words: ['a', 'b', 'c', 'd', 'e', 'f'] })
    const controller = new AbortController()
    const iterator = engine.run(MODEL_ID, { kind: 'chat', body: { messages: [{ role: 'user', content: 'Hi' }] } }, { signal: controller.signal })
    await iterator.next()
    controller.abort()
    await assert.rejects(collect(iterator), { code: 'ERR_ABORTED' })
    await until(() => app.calls.some((call) => call.op === 'stop'), { what: 'the stop' })
  })

  it('runs whole models only, and nothing without the engine, the app in front or a cool phone', async () => {
    const { engine } = await engineWith()
    await assert.rejects(collect(engine.run(MODEL_ID, { kind: 'chat', body: {} }, { layout: { stages: [] } })), { code: 'ERR_BAD_LAYOUT' })
    await assert.rejects(collect(engine.run('f'.repeat(64), { kind: 'chat', body: {} })), { code: 'ERR_NO_MODEL' })
    engine.setForeground(false)
    assert.equal(engine.info(), null)
    await assert.rejects(collect(engine.run(MODEL_ID, { kind: 'chat', body: {} })), { code: 'ERR_NO_ENGINE' })
    engine.setForeground(true)
    engine.setDevice({ thermal: 'critical' })
    assert.equal(engine.info(), null)
    assert.equal(engine.memoryPressure(), 'critical')
    engine.setDevice({ thermal: 'serious' })
    assert.equal(engine.memoryPressure(), 'warn')
    engine.setDevice({ thermal: 'nominal' })
    assert.deepEqual(engine.info(), { name: 'llama.cpp', build: 10256, rpc: null })

    const { engine: none } = await engineWith({ available: false })
    assert.equal(none.info(), null)
    assert.deepEqual(none.models(), [])
    assert.deepEqual((await none.capabilities()).devices, [])
  })

  it('says what it has and what it lends, as the mesh asks', async () => {
    const { engine } = await engineWith()
    engine.setDevice({ total: 8 * GiB, available: 3 * GiB })
    const caps = await engine.capabilities()
    assert.equal(caps.platform, 'ios-arm64')
    assert.equal(caps.memory.total, 8 * GiB)
    // What it may give a model, and the reserve the SDK keeps beyond the
    // phone's (phonePlan).
    assert.equal(caps.memory.usable, 3 * GiB - 512 * MiB + 128 * MiB)
    assert.equal(caps.memory.lend, caps.memory.usable)
    assert.equal(caps.compute, 30)
    assert.deepEqual(engine.models().map((model) => [model.id, model.layers, model.params]), [[MODEL_ID, 8, 752393024]])
  })
})

describe('a phone short of memory', () => {
  it('stops the model, says so as an engine failure, and offers less than that model needs for a while', async () => {
    const store = new FakeStore([{ ...phoneModel(), bytes: 508 * MiB }])
    store.plan = (id) => (store.has(id) ? qwenSmallPlan() : null)
    let clock = 1000
    const app = fakeApp({ words: ['Hello ', 'from ', 'the phone'], shortAfter: 1 })
    const engine = new PhoneEngine({ store, host: app.host, platform: () => 'ios-arm64', memory: () => ({ total: 3.66 * GiB, free: GiB }), layers: DEFAULT_LAYERS, memoryNeed, now: () => clock, logger: { warn () {} } })
    await engine.open()
    engine.setDevice({ total: 3.66 * GiB, available: 1.75 * GiB })
    const need = memoryNeed(engine.modelPlan(MODEL_ID), { contextLength: 8192 }).total
    assert.ok(need <= (await engine.capabilities()).memory.usable)
    const instances = []
    engine.on('instance', (event) => instances.push(event))
    const deltas = []
    await assert.rejects(async () => {
      for await (const part of engine.run(MODEL_ID, { kind: 'chat', body: { messages: [{ role: 'user', content: 'Hi' }] } })) deltas.push(part.delta)
    }, (error) => {
      // What the SDK carries on elsewhere, not the request's own failure.
      assert.equal(error.code, 'ERR_ENGINE')
      assert.equal(error.message, 'The phone ran short of memory')
      return true
    })
    assert.deepEqual(deltas.filter((d) => d?.content).map((d) => d.content), ['Hello '])
    // The model is gone, and the mesh hears so.
    assert.deepEqual(engine.running(), [])
    assert.deepEqual(instances.at(-1), { model: MODEL_ID, key: 'local', state: 'stopped' })
    // The scheduler counts the phone too small for it now, though iOS says
    // the memory is back.
    engine.setDevice({ total: 3.66 * GiB, available: 1.75 * GiB })
    assert.ok((await engine.capabilities()).memory.usable < need)
    clock += SHORT_MEMORY_MS - 1
    assert.ok((await engine.capabilities()).memory.usable < need)
    // After a while it offers it again.
    clock += 2
    assert.ok(need <= (await engine.capabilities()).memory.usable)
  })
})

// Qwen3.5 0.8B Q4_K_M as its header reads: 24 blocks, 6 of them with a
// context cache, 248,320 words, and the embeddings tied to the output.
function qwenSmallPlan () {
  return {
    arch: 'qwen35',
    vocabSize: 248320,
    blockCount: 24,
    layerBytes: new Array(24).fill(Math.round(298 * MiB / 24)),
    kvBytesPerToken: Array.from({ length: 24 }, (_, i) => (i % 4 === 3 ? 2048 : 0)),
    inputBytes: 199 * MiB,
    outputBytes: 199 * MiB + 4096,
    otherBytes: 0,
    tiedBytes: 199 * MiB
  }
}

describe('how the mesh plans a model on the phone', () => {
  it('counts what llama.rn takes here, not what a computer would', () => {
    const plan = qwenSmallPlan()
    // As a computer runs it: what Settings planned before, and a 4 GB iPhone
    // was offered nothing.
    assert.equal(Math.ceil(memoryNeed(plan, { contextLength: 8192 }).total / MiB), 1662)
    // As the phone runs it: batches of 128, one chat, the embeddings once.
    assert.equal(Math.ceil(phoneNeed(plan, memoryNeed) / MiB), 971)
    // The plan the mesh gets comes to the same under the SDK's numbers, with
    // the reserve the phone adds to what it says it has.
    const sdk = memoryNeed(planForPhone(plan, DEFAULT_LAYERS), { contextLength: 8192 }).total
    const extra = DEFAULT_LAYERS.reserve - PHONE_RUN.reserve
    assert.ok(Math.abs(sdk - extra - phoneNeed(plan, memoryNeed)) < 4096)
  })

  it('keeps a sliding window for one chat, as the phone runs it', () => {
    const plan = { ...qwenSmallPlan(), tiedBytes: 0, kvWindow: Array.from({ length: 24 }, (_, i) => (i % 4 === 3 ? null : 512)), kvBytesPerToken: new Array(24).fill(4096) }
    const sdk = memoryNeed(planForPhone(plan, DEFAULT_LAYERS), { contextLength: 8192 })
    const phone = memoryNeed(plan, PHONE_RUN)
    assert.ok(Math.abs(sdk.kv - phone.kv) < 1)
    // Without it the SDK keeps the window for 4 chats.
    assert.ok(memoryNeed(plan, { contextLength: 8192 }).kv > phone.kv)
    assert.equal(planForPhone(null), null)
  })

  it('runs Qwen3.5 0.8B on a 4 GB iPhone: the mesh finds room for it', async () => {
    const store = new FakeStore()
    store.plan = (id) => (store.has(id) ? qwenSmallPlan() : null)
    const engine = new PhoneEngine({
      store,
      host: fakeApp().host,
      platform: () => 'ios-arm64',
      memory: () => ({ total: 3.66 * GiB, free: GiB }),
      layers: DEFAULT_LAYERS,
      logger: { warn () {} }
    })
    await engine.open()
    // About what a 4 GB iPhone says: 1.75 GiB more the app may take.
    engine.setDevice({ total: 3.66 * GiB, available: 1.75 * GiB })
    assert.equal(engine.budget(), 1.25 * GiB)
    const caps = await engine.capabilities()
    // What the scheduler compares (the SDK's scheduler.js).
    const need = memoryNeed(engine.modelPlan(MODEL_ID), { contextLength: 8192 }).total
    assert.ok(need <= caps.memory.usable)
    assert.ok(memoryNeed(qwenSmallPlan(), { contextLength: 8192 }).total > caps.memory.usable)
  })

  // On Android PeerSky closed when it went to the home screen while an
  // answer was still thinking: the app stopped the answer and let the model
  // go at once, and llama.cpp freed the model under the answer, which ends
  // only once the part of the prompt it is reading is read (SIGABRT in
  // llama_context's destructor). The model is let go once the answer that
  // uses it has ended, whatever asked for it: the home screen, AI turned
  // off, a model removed, a memory warning.
  it('lets a model go only once the answer using it has ended', async () => {
    const source = await readFile(new URL('../../app/ai/ai-engine-host.ts', import.meta.url), 'utf8')
    const unload = source.slice(source.indexOf('async function unload ()'), source.indexOf('function startIdleTimer ()'))
    // The model in memory is taken out of use first, so no new answer starts on it.
    assert.match(unload, /const ctx = context\n\s+context = null\n\s+loadedModel = null\n\s+if \(!ctx\) return/)
    // Then the answer in llama.cpp is waited for, and only then is it let go.
    assert.match(unload, /const using = inUse\n\s+const task = \(async \(\) => \{\n\s+if \(using\) await using\n\s+try \{\n\s+await ctx\.release\(\)/)
    assert.equal(unload.match(/ctx\.release\(\)/g).length, 1)
    assert.ok(unload.indexOf('if (using) await using') < unload.indexOf('await ctx.release()'))
    // One on its way out is gone before another is let go or loaded.
    assert.match(unload, /if \(letting\) await letting\n\s+const ctx = context/)
    assert.match(unload, /letting = task\n\s+try \{\n\s+await task\n\s+\} finally \{\n\s+if \(letting === task\) letting = null/)
    // An answer is in use from before llama.cpp gets it until it gives it back, stopped or failed too.
    const execute = source.slice(source.indexOf('async function execute (run: Run)'), source.indexOf('// Whether this model\'s template leaves a reasoning block open'))
    assert.match(execute, /const using = new Promise<void>\(\(resolve\) => \{ free = resolve \}\)\n\s+inUse = using\n\s+try \{/)
    assert.match(execute, /\} finally \{\n\s+if \(current === run\) current = null\n\s+if \(inUse === using\) inUse = null\n\s+free\(\)\n\s+\}/)
    assert.ok(execute.indexOf('inUse = using') < execute.indexOf('ctx.completion('))
    // Every way the model is let go goes through it.
    assert.equal(source.match(/\.release\(\)/g).length, 1)
  })

  it('hears from the app which model it holds, under the name it reads', async () => {
    // The app's read reply (app/ai/ai-engine-host.ts) said { id, bytes }
    // and this side reads { model, bytes }: the loaded model was never seen.
    const source = await readFile(new URL('../../app/ai/ai-engine-host.ts', import.meta.url), 'utf8')
    assert.match(source, /loaded: \{ model: loadedModel\.id, bytes: loadedModel\.bytes \}/)
    assert.doesNotMatch(source, /\{ loaded: loadedModel \}/)
    const engine = new PhoneEngine({ store: new FakeStore(), host: fakeApp().host, logger: { warn () {} } })
    engine._sawLoaded({ model: MODEL_ID, bytes: 5 })
    assert.deepEqual(engine.running(), [{ model: MODEL_ID, key: 'local', state: 'ready', active: 0 }])
  })

  it('keeps room for the model it holds, until the app lets it go', async () => {
    const store = new FakeStore([{ ...phoneModel(), bytes: 508 * MiB }])
    store.plan = (id) => (store.has(id) ? qwenSmallPlan() : null)
    let clock = 1000
    const app = fakeApp()
    const engine = new PhoneEngine({
      store,
      host: app.host,
      platform: () => 'android-arm64',
      memory: () => ({ total: 3.87 * GiB, free: GiB }),
      layers: DEFAULT_LAYERS,
      memoryNeed,
      now: () => clock,
      logger: { warn () {} }
    })
    await engine.open()
    engine.setDevice({ total: 3.87 * GiB, available: 1.7 * GiB })
    const need = memoryNeed(engine.modelPlan(MODEL_ID), { contextLength: 8192 }).total
    assert.ok(need <= (await engine.capabilities()).memory.usable)
    // One answer loads the model; its context and buffers leave Android
    // 760 MB free.
    for await (const part of engine.run(MODEL_ID, { body: { messages: [{ role: 'user', content: 'Hi' }] } })) assert.ok(part)
    engine.setDevice({ total: 3.87 * GiB, available: 760 * MiB })
    // The scheduler still finds room for the model in memory.
    assert.ok(need <= (await engine.capabilities()).memory.usable)
    assert.equal(engine.loadedNeed(), Math.ceil(need - (DEFAULT_LAYERS.reserve - PHONE_RUN.reserve)))
    // Five minutes unused, the app has let it go: free memory counts alone.
    clock += 5 * 60 * 1000
    assert.equal(engine.loadedNeed(), 0)
    assert.equal(engine.budget(), 756 * MiB)
    // Asked again, it is loaded again.
    for await (const part of engine.run(MODEL_ID, { body: { messages: [{ role: 'user', content: 'Hi' }] } })) assert.ok(part)
    assert.ok(engine.loadedNeed() > 0)
    // Behind another app the app lets it go at once.
    const stopped = []
    engine.on('instance', (event) => stopped.push(event))
    engine.setForeground(false)
    assert.equal(engine.loadedNeed(), 0)
    assert.deepEqual(stopped, [{ model: MODEL_ID, key: 'local', state: 'stopped' }])
    assert.deepEqual(engine.running(), [])
  })
})

describe('a computer using the phone\'s model', () => {
  let testnet = null
  let computer = null
  let code = ''
  const phones = []

  before(async () => {
    testnet = await createTestnet(8, { host: '127.0.0.1', port: PORT })
    // PeerSky Desktop with no model of its own.
    computer = new Mesh({ storage: new MemoryStorage(), name: 'Test Laptop', app: 'peersky-desktop', bootstrap: testnet.bootstrap })
    await computer.ready()
    code = (await computer.create('Home')).code
    await computer.private.swarm.flush()
  })

  after(async () => {
    for (const phone of phones) await phone.client.close().catch(() => {})
    await computer?.close()
    await testnet?.destroy()
  })

  async function phone (device) {
    const app = fakeApp()
    const client = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: testnet.bootstrap,
      memory: () => ({ total: 6 * GiB, free: 2 * GiB }),
      platform: () => 'ios-arm64',
      models: () => new FakeStore(),
      engineHost: () => app.host,
      changeDelayMs: 50,
      logger: { warn () {} }
    })
    phones.push({ client })
    assert.equal((await client.enable({ enabled: true, name: 'Test iPhone' })).ok, true)
    assert.equal((await client.configure({ device })).ok, true)
    assert.equal((await client.join({ code })).ok, true)
    return { client, app }
  }

  it('runs the computer\'s chat on the phone while it is charging', async () => {
    const { client, app } = await phone({ charging: true, thermal: 'nominal' })
    const status = await client.status({})
    assert.deepEqual([status.local.engine, status.local.lending, status.local.reason], [true, true, ''])
    const peer = await until(() => computer.peers().find((entry) => entry.name === 'Test iPhone' && entry.roles?.delegate && entry.models.length > 0), { what: 'the phone lending its model' })
    await until(() => Number.isFinite(computer.peers().find((entry) => entry.id === peer.id)?.rtt), { what: 'a round trip to the phone' })

    let text = ''
    let route = null
    const events = computer.chat({ model: { id: MODEL_ID }, body: { messages: [{ role: 'user', content: 'Hi' }] } })
    for (;;) {
      const { value, done } = await events.next()
      if (done) {
        route = value.route
        break
      }
      if (typeof value?.delta?.content === 'string') text += value.delta.content
    }
    assert.equal(text, 'Hello from the phone')
    assert.equal(route.mode, 'delegate')
    assert.equal(route.executor, peer.id)
    // As Qwen3.5's model card says, the computer having named nothing.
    const run = app.calls.find((call) => call.op === 'run')
    assert.deepEqual([run.body.temperature, run.body.top_k, run.body.presence_penalty], [0.7, 20, 1.5])
    assert.equal(llamaParams(run.kind, run.body).penalty_present, 1.5)

    // P2PMD's edits name no presence penalty, and llama.rn runs them so.
    const edit = computer.chat({ model: { id: MODEL_ID }, body: { messages: [{ role: 'user', content: 'Hi' }], temperature: 0.6, presence_penalty: 0 } })
    for (let step = await edit.next(); !step.done; step = await edit.next());
    const edited = app.calls.filter((call) => call.op === 'run').at(-1)
    assert.notEqual(edited, run)
    assert.deepEqual([edited.body.temperature, edited.body.top_k, edited.body.presence_penalty], [0.6, 20, 0])
    assert.equal(llamaParams(edited.kind, edited.body).penalty_present, 0)
  })

  it('answers on a 4 GB iPhone with Qwen3.5 0.8B, which a computer\'s plan would not fit', async () => {
    const app = fakeApp()
    const store = new FakeStore()
    store.plan = (id) => (store.has(id) ? qwenSmallPlan() : null)
    const client = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: testnet.bootstrap,
      memory: () => ({ total: 3.66 * GiB, free: GiB }),
      platform: () => 'ios-arm64',
      models: () => store,
      engineHost: () => app.host,
      changeDelayMs: 50,
      logger: { warn () {} }
    })
    phones.push({ client })
    // What the app says first: memory in all, and how much more iOS lets it take.
    assert.equal((await client.configure({ device: { total: 3.66 * GiB, available: 1.75 * GiB, charging: true } })).ok, true)
    assert.equal((await client.enable({ enabled: true, name: 'Small iPhone' })).ok, true)
    assert.equal((await client.status({})).local.budget, 1.25 * GiB)
    const started = await client.chatStart({ messages: [{ role: 'user', content: 'Hi' }] })
    assert.equal(started.ok, true, started.error)
    let text = ''
    for (let from = 0; ;) {
      const read = await client.chatRead({ streamId: started.streamId, from, waitMs: 5000 })
      assert.equal(read.ok, true, read.error)
      text += read.text
      from = read.next
      if (read.done) break
    }
    assert.equal(text, 'Hello from the phone')
  })

  it('tells AI Chat the phone loads its own model, naming no device, until the answer starts', async () => {
    const app = fakeApp({ loadMs: 1500 })
    const client = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: testnet.bootstrap,
      memory: () => ({ total: 8 * GiB, free: 4 * GiB }),
      platform: () => 'ios-arm64',
      models: () => new FakeStore(),
      engineHost: () => app.host,
      changeDelayMs: 50,
      logger: { warn () {} }
    })
    phones.push({ client })
    assert.equal((await client.configure({ device: { total: 8 * GiB, available: 4 * GiB, charging: true } })).ok, true)
    assert.equal((await client.enable({ enabled: true, name: 'Loading iPhone' })).ok, true)
    const started = await client.chatStart({ messages: [{ role: 'user', content: 'Hi' }] })
    assert.equal(started.ok, true, started.error)
    const waits = []
    let text = ''
    for (let from = 0; ;) {
      const read = await client.chatRead({ streamId: started.streamId, from, waitMs: 5000 })
      assert.equal(read.ok, true, read.error)
      if (read.waiting) waits.push(read.waiting)
      text += read.text
      from = read.next
      if (read.done) break
    }
    assert.deepEqual(waits[0], { reason: 'busy', ahead: 0, why: 'loading' })
    assert.equal(text, 'Hello from the phone')
  })

  it('lends on battery unless the person asks for only while charging, nor when lending is off, and tells the desktop why', async () => {
    const { client } = await phone({ charging: false })
    let status = await client.status({})
    assert.deepEqual([status.local.lending, status.local.reason], [true, ''])
    const me = status.id
    await until(() => computer.peers().find((entry) => entry.id === me)?.roles?.delegate === true, { what: 'the phone lending on battery to start with' })

    const charging = await client.configure({ settings: { onlyCharging: true } })
    assert.deepEqual([charging.lending, charging.reason], [false, 'battery'])
    await until(() => computer.peers().find((entry) => entry.id === me)?.roles?.delegate === false, { what: 'the phone to stop lending on battery' })
    // The desktop can say "Not lending: on battery".
    await until(() => computer.peers().find((entry) => entry.id === me)?.why === 'battery', { what: 'the desktop to hear the phone is on battery' })

    assert.deepEqual((await client.configure({ settings: { onlyCharging: false } })).lending, true)
    await until(() => computer.peers().find((entry) => entry.id === me)?.roles?.delegate === true, { what: 'the phone lending on battery' })
    assert.equal(computer.peers().find((entry) => entry.id === me).why, null)

    const saving = await client.configure({ device: { charging: false, lowPower: true } })
    assert.deepEqual([saving.lending, saving.reason], [false, 'low-power'])
    await until(() => computer.peers().find((entry) => entry.id === me)?.why === 'low-power', { what: 'the desktop to hear about Low Power Mode' })

    const off = await client.configure({ settings: { lend: false } })
    assert.deepEqual([off.lending, off.reason], [false, 'off'])
    await until(() => computer.peers().find((entry) => entry.id === me)?.roles?.delegate === false, { what: 'the phone to stop lending' })
    await until(() => computer.peers().find((entry) => entry.id === me)?.why === 'off', { what: 'the desktop to hear lending is off' })
    status = await client.status({})
    assert.equal(status.local.settings.publicServe, false)
  })
})

// A computer that has the phone's model too, slower than the phone by its
// advert: words a token at a time, going on from an answer the chat ends
// with, as llama.cpp's assistant prefill does.
class DeskEngine extends EventEmitter {
  constructor (words) {
    super()
    this.words = words
    this.calls = []
  }

  info () { return { name: 'llama.cpp', build: 10256, rpc: null } }
  async capabilities () {
    return { platform: 'test-desk', memory: { total: 16 * GiB, free: 8 * GiB, usable: 8 * GiB, unified: true }, devices: [{ kind: 'cpu', api: 'cpu', name: 'Desk CPU', memory: 16 * GiB, free: 8 * GiB }], compute: 5, load: { utilization: 0, active: 0, queued: 0 } }
  }

  models () { return [phoneModel()] }
  modelPlan () { return phonePlan() }
  running () { return [] }
  async memoryPressure () { return 'normal' }
  async release () {}
  async close () {}
  async * run (modelId, { body }) {
    this.calls.push(body)
    const last = body.messages.at(-1)
    const said = last.role === 'assistant' ? last.content : ''
    let text = ''
    let from = 0
    for (let i = 0; i < this.words.length; i++) {
      text += this.words[i]
      if (said.endsWith(text)) from = i + 1
    }
    yield { delta: { role: 'assistant' } }
    for (const word of this.words.slice(from)) yield { delta: { content: word } }
    return { done: true, finish_reason: 'stop', usage: { prompt_tokens: 5, completion_tokens: this.words.length - from, total_tokens: 5 } }
  }
}

describe('an answer on a phone that runs short of memory', () => {
  let testnet = null
  let computer = null
  let desk = null
  let client = null

  before(async () => {
    testnet = await createTestnet(8, { host: '127.0.0.1', port: PORT + 10 })
  })

  after(async () => {
    await client?.close().catch(() => {})
    await desk?.close()
    await computer?.close()
    await testnet?.destroy()
  })

  it('goes on on another device from where it stopped, and the phone offers that model\'s size no more for a while', async () => {
    const words = ['One, ', 'two, ', 'three, ', 'four.']
    computer = new Mesh({ storage: new MemoryStorage(), name: 'Pi', bootstrap: testnet.bootstrap })
    await computer.ready()
    const { code } = await computer.create('Home')
    await computer.private.swarm.flush()
    desk = new Mesh({ storage: new MemoryStorage(), name: 'Mac mini', bootstrap: testnet.bootstrap, engine: new DeskEngine(words) })
    await desk.ready()
    await desk.join(code)
    await desk.private.swarm.flush()
    const app = fakeApp({ words, shortAfter: 2 })
    const store = new FakeStore()
    client = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: testnet.bootstrap,
      memory: () => ({ total: 6 * GiB, free: 2 * GiB }),
      platform: () => 'ios-arm64',
      models: () => store,
      engineHost: () => app.host,
      changeDelayMs: 50,
      logger: { warn () {} }
    })
    assert.equal((await client.enable({ enabled: true, name: 'iPhone' })).ok, true)
    assert.equal((await client.configure({ device: { charging: true, total: 6 * GiB, available: 3 * GiB } })).ok, true)
    assert.equal((await client.join({ code })).ok, true)
    const me = (await client.status({})).id
    await until(() => computer.plan({ model: { id: MODEL_ID } }).executor === me && computer.peers().some((p) => p.id === desk.id && p.roles.delegate), { what: 'the phone to be picked first' })

    const events = []
    const run = computer.chat({ model: { id: MODEL_ID }, body: { messages: [{ role: 'user', content: 'Count to four.' }] } })
    let final = null
    for (;;) {
      const { value, done } = await run.next()
      if (done) {
        final = value
        break
      }
      events.push(value)
    }
    assert.equal(events.map((e) => e.delta?.content || '').join(''), 'One, two, three, four.')
    const moves = events.filter((e) => e.recovered).map((e) => e.recovered)
    // Its thinking and two words.
    assert.deepEqual(moves.map((m) => [m.fromName, m.toName, m.code, m.afterTokens]), [['iPhone', 'Mac mini', 'ERR_ENGINE', 3]])
    assert.equal(final.route.executor, desk.id)
    assert.deepEqual(desk.engine.calls.at(-1).messages.at(-1), { role: 'assistant', content: 'One, two, ', reasoning_content: 'Thinking.' })
    // Even once the computer forgets that the phone failed, the phone's
    // advert keeps it from being picked for that model for a while: it
    // offers less memory than the model needs.
    await until(() => {
      computer.cooldowns.clear()
      const plan = computer.plan({ model: { id: MODEL_ID } })
      return plan.executor === desk.id && plan.reasons.some((r) => r.id === me && r.reason === 'memory')
    }, { what: 'the phone to offer less than the model needs' })
  })
})
