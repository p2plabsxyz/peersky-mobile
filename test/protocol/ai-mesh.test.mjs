import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import b4a from 'b4a'
import createTestnet from 'hyperdht/testnet.js'
import { decodeInvite, encodeInvite, MemoryStorage, Mesh } from '@p2plabs/peer-llm'
import { todayLine } from '@p2plabs/peer-llm/web'
import {
  BACKGROUND_GRACE_MS,
  cancelAIChat,
  closeAIMesh,
  createAIMeshClient,
  followAIMeshNetwork,
  getAIMeshStatus,
  MAX_LIVE_STREAMS,
  MAX_MESHES,
  meshLog,
  readAIChat,
  setAIMeshInBackground
} from '../../backend/ai/mesh.mjs'
import { MAX_CHAT_BYTES, REQUEST_ROOM } from '../../backend/ai/chat.mjs'
import { MeshLAN } from '../../backend/ai/lan.mjs'
import { AI_MESH_FILES, createSealedMeshStorage } from '../../backend/ai/storage.mjs'
import { setLocalSealKey } from '../../backend/hyper/sealed-file.mjs'

// The phone's AI mesh client, as the RPC handlers run it, against a real core
// Mesh: a desktop on a local hyperdht testnet with an engine that streams
// scripted tokens instead of running a model.

const PORT = 25201
const GiB = 1024 ** 3
const MiB = 1024 ** 2
const HI = [{ role: 'user', content: 'Hi' }]

function fakeModel (name, quant = 'Q4_0', layers = 8) {
  const id = createHash('sha256').update(`${name}/${quant}`).digest('hex')
  const layerBytes = 32 * MiB
  const plan = {
    arch: 'llama',
    name,
    quant,
    parameters: 0,
    contextLength: 8192,
    embeddingLength: 1024,
    vocabSize: 1000,
    blockCount: layers,
    layerBytes: new Array(layers).fill(layerBytes),
    inputBytes: 16 * MiB,
    outputBytes: 16 * MiB,
    otherBytes: 0,
    totalBytes: layers * layerBytes + 32 * MiB,
    kvBytesPerToken: new Array(layers).fill(512),
    complete: true,
    splitCount: 1,
    chatTemplate: true
  }
  return { id, name, bytes: plan.totalBytes, layers, arch: 'llama', quant, ctx: 8192, kv: 512 * layers, plan }
}

function stopped () {
  return Object.assign(new Error('Stopped'), { code: 'ERR_ABORTED' })
}

// The engine interface a desktop's Mesh calls (lib/node/llama/engine.js in
// the SDK): its runs stream deltas and return the final event.
class DesktopEngine extends EventEmitter {
  constructor (models) {
    super()
    this.list = models
    this.runs = []
    this.gate = null
    this.steps = [
      { reasoning_content: 'Think' },
      { reasoning_content: 'ing.' },
      { content: 'Hello' },
      { content: ', ' },
      { content: 'phone' }
    ]
  }

  info () {
    return { name: 'llama.cpp', build: 12063, rpc: '8.0.1' }
  }

  async capabilities () {
    return {
      platform: 'darwin-arm64',
      memory: { total: 16 * GiB, free: 12 * GiB, usable: 12 * GiB, unified: true },
      devices: [{ kind: 'gpu', api: 'metal', name: 'Apple M5', memory: 16 * GiB, free: 12 * GiB }],
      compute: 150,
      load: { utilization: 0, active: 0, queued: 0 }
    }
  }

  models () {
    return this.list.map(({ plan, ...model }) => ({ ...model }))
  }

  modelPlan (id) {
    return this.list.find((model) => model.id === id)?.plan || null
  }

  // Runs wait between tokens until open().
  hold () {
    let open
    const promise = new Promise((resolve) => { open = resolve })
    this.gate = { promise, open }
  }

  open () {
    const gate = this.gate
    this.gate = null
    gate?.open()
  }

  async * run (modelId, { body }, { signal } = {}) {
    const run = { modelId, body, tokens: 0, aborted: false, done: false }
    this.runs.push(run)
    signal?.addEventListener('abort', () => { run.aborted = true }, { once: true })
    this.emit('run', run)
    yield { delta: { role: 'assistant' } }
    for (const delta of this.steps) {
      if (this.gate) await untilOpen(this.gate.promise, signal)
      if (signal?.aborted) throw stopped()
      yield { delta }
      run.tokens++
    }
    run.done = true
    return {
      done: true,
      finish_reason: 'stop',
      usage: { prompt_tokens: 3, completion_tokens: run.tokens },
      timings: { predicted_n: run.tokens, predicted_ms: 10, predicted_per_second: 100 }
    }
  }

  release () {}
}

function untilOpen (gate, signal) {
  return new Promise((resolve, reject) => {
    const onabort = () => reject(stopped())
    if (signal?.aborted) return onabort()
    signal?.addEventListener('abort', onabort, { once: true })
    gate.then(() => {
      signal?.removeEventListener('abort', onabort)
      resolve()
    })
  })
}

// The backend's own client: off until the app turns AI on, and nothing to
// close or refresh before that. Nothing here starts it, since it would write
// under this folder.
it('the backend starts with AI off and nothing running', async () => {
  assert.deepEqual(await getAIMeshStatus({}), { ok: true, enabled: false, running: false, meshes: [], peers: [], models: [], streams: 0 })
  assert.equal((await readAIChat({ streamId: 'a'.repeat(32), from: 0 })).code, 'ERR_AI_DISABLED')
  assert.deepEqual(await cancelAIChat({ streamId: 'a'.repeat(32) }), { ok: true, found: false })
  await followAIMeshNetwork()
  // The app going behind another one and coming back starts nothing either.
  setAIMeshInBackground(true)
  setAIMeshInBackground(false)
  await closeAIMesh()
  assert.equal((await getAIMeshStatus({})).enabled, false)
  // Less than the 15 seconds iOS gives the backend once the app has gone.
  assert.equal(BACKGROUND_GRACE_MS, 10000)
})

it('locks a file written while the phone had no key once it has one', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'peersky-ai-mesh-'))
  t.after(async () => {
    setLocalSealKey('')
    await rm(root, { recursive: true, force: true })
  })
  const folder = join(root, 'ai-mesh')
  const keys = { private: 'a1'.repeat(32), public: 'b2'.repeat(32) }
  const storage = createSealedMeshStorage(folder)

  // A phone whose system gave no key writes it plain, as every file there.
  setLocalSealKey('')
  await storage.put('identity', keys)
  assert.deepEqual(JSON.parse(await readFile(join(folder, 'identity.json'), 'utf8')), keys)

  setLocalSealKey('5e'.repeat(32))
  assert.deepEqual(await storage.get('identity'), keys)
  const text = await readFile(join(folder, 'identity.json'), 'utf8')
  assert.equal(JSON.parse(text)['peersky-sealed'], 1)
  assert.equal(text.includes(keys.private), false)
  assert.deepEqual(await storage.get('identity'), keys)
  assert.equal(await storage.get('meshes'), null)
})

it('starts over for a file that is not JSON, never for one this phone cannot open', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'peersky-ai-mesh-'))
  t.after(async () => {
    setLocalSealKey('')
    await rm(root, { recursive: true, force: true })
  })
  const folder = join(root, 'ai-mesh')
  const meshes = [{ secret: 'ab'.repeat(32), name: 'Home', joinedAt: 1 }]
  setLocalSealKey('5e'.repeat(32))
  const storage = createSealedMeshStorage(folder)
  await storage.put('meshes', meshes)
  // Damaged on disk: the mesh makes new keys, as on a first start.
  await writeFile(join(folder, 'identity.json'), '{"private": "a1')
  assert.equal(await storage.get('identity'), null)
  assert.deepEqual(await storage.get('meshes'), meshes)

  // Locked with a key this phone does not give now: the start stops, so the
  // meshes are not written over.
  setLocalSealKey('7f'.repeat(32))
  await assert.rejects(storage.get('meshes'), { code: 'SEALED_FILE_LOCKED' })
})

async function until (check, { timeout = 20000, every = 25, what = 'condition' } = {}) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, every))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

describe('the phone in an AI mesh', () => {
  let testnet = null
  let desktop = null
  let engine = null
  let code = ''
  let meshId = ''
  const model = fakeModel('Qwen3.5-0.8B', 'Q4_0', 8)
  const phones = []

  before(async () => {
    testnet = await createTestnet(8, { host: '127.0.0.1', port: PORT })
    engine = new DesktopEngine([model])
    desktop = new Mesh({
      storage: new MemoryStorage(),
      name: 'Studio Mac',
      app: 'peersky-desktop',
      engine,
      bootstrap: testnet.bootstrap,
      // Room for every reply the phone may run at once.
      limits: { maxConcurrent: 8 }
    })
    await desktop.ready()
    const created = await desktop.create('Home')
    code = created.code
    meshId = created.id
    // The desktop announces before a phone looks it up.
    await desktop.private.swarm.flush()
  })

  after(async () => {
    for (const phone of phones) await phone.client.close().catch(() => {})
    await desktop?.close()
    await testnet?.destroy()
  })

  function phone (options = {}) {
    const changes = []
    const client = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: testnet.bootstrap,
      memory: () => ({ total: 6 * GiB, free: 2 * GiB }),
      platform: () => 'ios-arm64',
      notify: () => changes.push(Date.now()),
      changeDelayMs: 50,
      logger: { warn () {} },
      ...options
    })
    const entry = { client, changes }
    phones.push(entry)
    return entry
  }

  // Enabled, in the desktop's mesh, with its model in view.
  async function joined (options = {}) {
    const entry = phone(options)
    assert.equal((await entry.client.enable({ enabled: true, name: 'Test iPhone' })).ok, true)
    assert.equal((await entry.client.join({ code })).ok, true)
    await until(async () => (await entry.client.status({})).models.length > 0, { what: 'the desktop\'s model' })
    return entry
  }

  async function readAll (client, streamId) {
    let from = 0
    let text = ''
    let reasoning = ''
    for (;;) {
      const read = await client.chatRead({ streamId, from, waitMs: 5000 })
      assert.equal(read.ok, true, read.error)
      text += read.text
      reasoning += read.reasoning
      from = read.next
      if (read.done) return { ...read, text, reasoning }
    }
  }

  it('turns everything but the status away while AI is off', async () => {
    const { client } = phone()
    assert.deepEqual(await client.status({}), { ok: true, enabled: false, running: false, meshes: [], peers: [], models: [], streams: 0 })
    for (const [method, payload] of [['join', { code }], ['leave', { id: meshId }], ['chatStart', { messages: HI }]]) {
      const reply = await client[method](payload)
      assert.equal(reply.ok, false, method)
      assert.equal(reply.code, 'ERR_AI_DISABLED', method)
      assert.equal(typeof reply.error, 'string')
    }
    assert.equal((await client.chatRead({ streamId: 'a'.repeat(32), from: 0 })).code, 'ERR_AI_DISABLED')
    assert.equal((await client.enable({})).code, 'ERR_BAD_REQUEST')
    assert.equal((await client.enable({ enabled: 'yes' })).code, 'ERR_BAD_REQUEST')
    assert.equal(client.mesh, null)
  })

  it('joins with the code a desktop shows and lists the desktop with its models', async () => {
    const { client, changes } = phone()
    const on = await client.enable({ enabled: true, name: 'Test iPhone', version: '1.0.1' })
    assert.equal(on.ok, true)
    assert.equal(on.enabled, true)
    assert.equal(on.name, 'Test iPhone')
    assert.match(on.id, /^[0-9a-f]{64}$/)

    const typo = code.slice(0, -1) + (code.endsWith('y') ? 'b' : 'y')
    for (const bad of ['', '   ', 'hello', 'aimesh1', code.slice(0, -3), typo, 42, null, 'aimesh1' + 'y'.repeat(600)]) {
      const reply = await client.join({ code: bad })
      assert.equal(reply.code, 'ERR_BAD_CODE', String(bad))
    }
    assert.deepEqual((await client.status({})).meshes, [])

    // Pasted from a chat: spaces, a line break and capitals do not matter.
    const reply = await client.join({ code: ` ${code.toUpperCase()}\n` })
    assert.deepEqual(reply, { ok: true, id: meshId, name: '' })

    const status = await until(async () => {
      const current = await client.status({})
      return current.peers.some((peer) => peer.id === desktop.id && peer.models.length) && current.models.length ? current : null
    }, { what: 'the desktop and its model' })
    assert.equal(status.ok, true)
    assert.equal(status.running, true)
    assert.equal(status.name, 'Test iPhone')
    assert.deepEqual(status.meshes.map(({ id }) => id), [meshId])
    const [peer] = status.peers
    assert.equal(peer.name, 'Studio Mac')
    assert.equal(peer.app, 'peersky-desktop')
    assert.equal(peer.lan, false)
    assert.equal(peer.roles.delegate, true)
    assert.deepEqual(peer.models.map(({ id }) => id), [model.id])
    assert.equal(peer.memory.total, 16 * GiB)
    assert.equal(status.models.length, 1)
    assert.equal(status.models[0].id, model.id)
    assert.equal(status.models[0].name, 'Qwen3.5-0.8B')
    assert.equal(status.models[0].alias, 'qwen3.5-0.8b:q4_0')
    assert.equal(status.models[0].local, false)
    assert.deepEqual(status.models[0].peers, [{ id: desktop.id, name: 'Studio Mac', scope: 'private' }])

    // The desktop sees a phone that runs nothing and lends nothing, with its
    // memory for the desktop to show.
    const seen = await until(() => desktop.peers().find((p) => p.id === status.id && p.memory), { what: 'the desktop to see the phone' })
    assert.equal(seen.name, 'Test iPhone')
    assert.equal(seen.app, 'peersky-mobile/1.0.1')
    assert.deepEqual(seen.roles, { delegate: false, stage: false })
    assert.equal(seen.engine, null)
    assert.deepEqual(seen.models, [])
    // No RAM for a model's experts either: the phone runs no model.
    assert.deepEqual(seen.memory, { total: 6 * GiB, free: 2 * GiB, budget: 0, unified: true, ram: 0 })
    const advert = desktop.private.manager.peers.get(status.id).advert
    assert.equal(advert.platform, 'ios-arm64')
    assert.equal(advert.storage.free, 0)
    assert.equal(desktop.models().every((m) => m.peers.length === 0), true)

    // The app heard, and not for every advert.
    await until(() => changes.length >= 1, { what: 'a change for the app' })

    // Joined again: still one mesh.
    assert.equal((await client.join({ code })).id, meshId)
    assert.equal((await client.status({})).meshes.length, 1)

    assert.equal((await client.leave({ id: 'f'.repeat(64) })).code, 'ERR_NOT_FOUND')
    assert.equal((await client.leave({ id: 'nope' })).code, 'ERR_BAD_REQUEST')
    const before = changes.length
    assert.deepEqual(await client.leave({ id: meshId }), { ok: true })
    const left = await until(async () => {
      const current = await client.status({})
      return current.peers.length === 0 && current.models.length === 0 ? current : null
    }, { what: 'the desktop to go' })
    assert.deepEqual(left.meshes, [])
    await until(() => changes.length > before, { what: 'a change for the app after leaving' })
    await until(() => !desktop.peers().some((p) => p.id === status.id), { what: 'the desktop to drop the phone' })
  })

  // The SDK says how each of the person's devices is reached: directly, on
  // the LAN, or relayed via which of their computers when two cannot reach
  // each other (peer-llm's relay). The phone's log gets it, by name, never by
  // key.
  it('logs how it reaches each of your devices, by name, never by key', async () => {
    const lines = []
    const { client } = await joined({ logger: { warn () {}, info: (...args) => lines.push(args.join(' ')) } })
    await until(() => lines.includes('[AI mesh] Studio Mac is reached directly'), { what: 'the line for the desktop' })
    for (const line of lines) {
      assert.match(line, /^\[AI mesh\] /, line)
      assert.doesNotMatch(line, /[0-9a-f]{16}/i, line)
      for (const key of [desktop.id, client.mesh.id]) assert.ok(!line.includes(key.slice(0, 8)), line)
    }

    // To the logger's info, or its log, and to nothing when it has neither.
    const said = []
    meshLog({ info: (...args) => said.push(['info', ...args]), log: () => said.push(['log']) })('mesh: Laptop is relayed via Studio')
    meshLog({ log: (...args) => said.push(['log', ...args]) })('mesh: Laptop is reached directly on the LAN')
    meshLog({ warn () {} })('mesh: Laptop is reached directly')
    meshLog(null)('mesh: Laptop is reached directly')
    assert.deepEqual(said, [
      ['info', '[AI mesh]', 'Laptop is relayed via Studio'],
      ['log', '[AI mesh]', 'Laptop is reached directly on the LAN']
    ])
  })

  // The desktop made the mesh as Home: a phone that joins with the code
  // learns the name, names it for itself, leaves it with nothing lost, joins
  // it again in one step and forgets it for good.
  it('learns the mesh\'s name, renames it, leaves, rejoins with no code and forgets', async () => {
    const { client } = await joined()
    await until(async () => (await client.status({})).meshes[0]?.name === 'Home', { what: 'the desktop\'s name for the mesh' })
    // Which mesh each device shares.
    assert.deepEqual((await client.status({})).peers.find((p) => p.id === desktop.id).meshes, [meshId])

    assert.deepEqual(await client.configure({ rename: { id: meshId, name: '  Family\u202e ' } }), { ok: true, id: meshId, name: 'Family' })
    assert.equal((await client.status({})).meshes[0].name, 'Family')
    assert.equal(desktop.meshes()[0].name, 'Home')
    for (const rename of [null, 'x', { id: 'nope', name: 'x' }, { id: meshId, name: 7 }]) {
      assert.equal((await client.configure({ rename })).code, 'ERR_BAD_REQUEST', JSON.stringify(rename))
    }
    assert.equal((await client.configure({ rename: { id: 'f'.repeat(64), name: 'x' } })).code, 'ERR_NO_MESH')

    // Left, and kept: no topic, no desktop, and under left with its name.
    assert.deepEqual(await client.leave({ id: meshId }), { ok: true })
    const away = await until(async () => {
      const current = await client.status({})
      return current.peers.length === 0 ? current : null
    }, { what: 'the desktop to go' })
    assert.deepEqual(away.meshes, [])
    assert.deepEqual(away.left.map((m) => [m.id, m.name]), [[meshId, 'Family']])
    assert.equal(client.mesh.private, null)

    // Back with no code: the desktop again.
    assert.equal((await client.join({ id: 'f'.repeat(64) })).code, 'ERR_NOT_FOUND')
    assert.equal((await client.join({ id: 'nope' })).code, 'ERR_BAD_REQUEST')
    assert.deepEqual(await client.join({ id: meshId }), { ok: true, id: meshId, name: 'Family' })
    await until(async () => (await client.status({})).models.length > 0, { what: 'the desktop after rejoining' })
    assert.deepEqual((await client.status({})).left, [])

    // Forgotten: off the list, secret and all.
    await client.leave({ id: meshId })
    assert.deepEqual(await client.leave({ id: meshId, forget: true }), { ok: true, forgotten: true })
    assert.deepEqual((await client.status({})).left, [])
    assert.equal((await client.join({ id: meshId })).code, 'ERR_NOT_FOUND')
  })

  // Asked on a Thursday about a plan for that Saturday, a model that was
  // never told the date said the plan was in the future. AI Chat and P2PMD
  // ask for it (today: true); a page's own chat goes as the page sent it.
  it('tells the model today\'s date when AI Chat or P2PMD asks, once, in the SDK\'s words', async () => {
    const { client } = await joined()
    const line = todayLine()
    const sentWith = async (payload) => {
      const started = await client.chatStart(payload)
      assert.equal(started.ok, true, started.error)
      await readAll(client, started.streamId)
      return engine.runs.at(-1).body.messages
    }
    const brief = [{ role: 'system', content: 'Be brief.' }, ...HI]
    assert.deepEqual(await sentWith({ messages: brief, today: true }), [{ role: 'system', content: `Be brief.\n\n${line}` }, ...HI])
    assert.deepEqual(await sentWith({ messages: HI, today: true, private: true }), [{ role: 'system', content: line }, ...HI])
    // Never twice.
    const told = [{ role: 'system', content: `Be brief.\n\n${line}` }, ...HI]
    assert.deepEqual(await sentWith({ messages: told, today: true }), told)
    // Asked for in so many words, or not at all.
    assert.deepEqual(await sentWith({ messages: brief, today: 'yes' }), brief)
    assert.deepEqual(await sentWith({ messages: brief }), brief)
  })

  // P2PMD's edits run with no presence penalty (backend/p2pmd/ai-edit.mjs).
  it('asks for the presence penalty the app names, from -2 to 2, and for none otherwise', async () => {
    const { client } = await joined()
    const penalty = async (payload) => {
      const started = await client.chatStart({ messages: HI, ...payload })
      assert.equal(started.ok, true, started.error)
      await readAll(client, started.streamId)
      return engine.runs.at(-1).body.presence_penalty
    }
    for (const value of [0, -2, 2, 1.5]) assert.equal(await penalty({ presencePenalty: value }), value)
    // AI Chat names none: the device that runs it puts in its model's own.
    for (const value of [undefined, '0', NaN, Infinity, -2.5, 3, { value: 0 }]) assert.equal(await penalty({ presencePenalty: value }), undefined, String(value))
  })

  it('streams a reply by offset: reasoning, text, where it ran and how it ended', async () => {
    const { client } = await joined()
    const started = await client.chatStart({ messages: [{ role: 'system', content: 'Be brief.' }, ...HI] })
    assert.equal(started.ok, true)
    assert.match(started.streamId, /^[0-9a-f]{32}$/)
    // With its size, which tells the web search a small model.
    assert.deepEqual(started.model, { id: model.id, name: 'Qwen3.5-0.8B', alias: 'qwen3.5-0.8b:q4_0', bytes: model.bytes })

    let from = 0
    let text = ''
    let reasoning = ''
    let last = null
    for (;;) {
      const read = await client.chatRead({ streamId: started.streamId, from, waitMs: 5000 })
      assert.equal(read.ok, true)
      // A read sent again from the same place gets the same reply so far.
      const again = await client.chatRead({ streamId: started.streamId, from })
      assert.equal(again.text.startsWith(read.text), true)
      assert.equal(again.reasoning.startsWith(read.reasoning), true)
      text += read.text
      reasoning += read.reasoning
      from = read.next
      if (read.done) {
        last = read
        break
      }
    }
    assert.equal(text, 'Hello, phone')
    assert.equal(reasoning, 'Thinking.')
    assert.equal(last.error, null)
    assert.equal(last.finish, 'stop')
    assert.equal(last.usage.completion_tokens, 5)
    assert.equal(last.route.mode, 'delegate')
    assert.equal(last.route.executor, desktop.id)
    assert.equal(last.route.executorName, 'Studio Mac')
    assert.equal(last.route.local, false)

    // From the start it is the whole reply; past the end it is no place.
    const whole = await client.chatRead({ streamId: started.streamId, from: 0 })
    assert.deepEqual([whole.text, whole.reasoning, whole.next, whole.done], ['Hello, phone', 'Thinking.', from, true])
    assert.equal((await client.chatRead({ streamId: started.streamId, from: from + 1 })).code, 'ERR_BAD_REQUEST')
    assert.equal((await client.chatRead({ streamId: started.streamId, from: -1 })).code, 'ERR_BAD_REQUEST')
    assert.equal((await client.chatRead({ streamId: started.streamId, from: 1.5 })).code, 'ERR_BAD_REQUEST')
    assert.equal((await client.chatRead({ streamId: 'c'.repeat(32), from: 0 })).code, 'ERR_NOT_FOUND')
    assert.equal((await client.chatRead({ streamId: 'nope', from: 0 })).code, 'ERR_BAD_REQUEST')

    // The desktop got the chat as it was sent, with thinking off.
    const run = engine.runs.at(-1)
    assert.deepEqual(run.body.messages, [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }])
    assert.deepEqual(run.body.chat_template_kwargs, { enable_thinking: false })
    assert.equal(run.modelId, model.id)

    // Asked for, a model may think first.
    const runsBefore = engine.runs.length
    const thinking = await client.chatStart({ messages: HI, think: true })
    await until(() => engine.runs.length > runsBefore, { what: 'the run that may think' })
    assert.deepEqual(engine.runs.at(-1).body.chat_template_kwargs, { enable_thinking: true })
    await client.chatRead({ streamId: thinking.streamId, from: 0, waitMs: 5000 })

    // A model asked for by its alias.
    const byAlias = await client.chatStart({ messages: HI, model: 'qwen3.5-0.8b:q4_0' })
    assert.equal(byAlias.ok, true)
    assert.equal((await readAll(client, byAlias.streamId)).text, 'Hello, phone')
  })

  // The desktop says what it runs before the first round trip to it comes
  // back, and the mesh plans no reply to a device without one. Sent at that
  // moment, a chat was refused as if the desktop lacked the memory.
  it('answers a chat sent the moment the desktop\'s model shows', async () => {
    const { client } = phone()
    await client.enable({ enabled: true })
    await client.join({ code })
    while (client.mesh.models().length === 0) await new Promise((resolve) => setImmediate(resolve))
    const started = await client.chatStart({ messages: HI })
    assert.equal(started.ok, true, JSON.stringify(started))
    assert.equal((await readAll(client, started.streamId)).text, 'Hello, phone')
  })

  // AI Chat's web search (backend/ai/search.mjs): the model writes the
  // queries, the phone reads the pages, and the answer is asked for with
  // them. The network here is a table, not the internet.
  describe('with the web searched first', () => {
    const RESULTS = [
      ['https://animals.example.com/fastest', 'Fastest animals', 'The cheetah runs 100 km/h.'],
      ['https://birds.example.org/falcon', 'Peregrine falcon', 'Dives at 389 km/h']
    ].map(([href, title, snippet]) => `<div class="result results_links web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="${href}">${title}</a></h2><a class="result__snippet" href="${href}">${snippet}</a></div>`).join('\n')

    // lite: DuckDuckGo's lite page answers with these results.
    function webTable ({ blocked = false, hang = false, lite = null } = {}) {
      const asked = []
      const locales = []
      const signals = []
      const searchFetch = ({ locale }) => {
        locales.push(locale)
        return async (url, { method = 'GET', signal } = {}) => {
          asked.push({ url, method })
          signals.push(signal)
          if (hang) {
            await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
          }
          if (url === 'https://html.duckduckgo.com/html/') {
            return { status: blocked ? 202 : 200, url, type: 'text/html', text: blocked ? '<div class="anomaly-modal__title">x</div>' : RESULTS }
          }
          if (url === 'https://lite.duckduckgo.com/lite/') {
            return lite ? { status: 200, url, type: 'text/html', text: lite } : { status: 202, url, type: 'text/html', text: '<div class="anomaly-modal__title">x</div>' }
          }
          return { status: 200, url, type: 'text/html; charset=utf-8', text: `<html><head><title>About ${url}</title></head><body><p>What ${url} says.</p></body></html>` }
        }
      }
      return { searchFetch, asked, locales, signals }
    }

    it('reads the pages first and answers with them, numbered, with each step told', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const runs = engine.runs.length
      const started = await client.chatStart({ messages: [{ role: 'user', content: 'Which animal is fastest?' }], search: true, locale: 'pt-BR' })
      assert.equal(started.ok, true, started.error)

      const steps = []
      let from = 0
      let seen = 0
      let text = ''
      let last = null
      for (;;) {
        const read = await client.chatRead({ streamId: started.streamId, from, waitMs: 5000, searchVersion: seen })
        assert.equal(read.ok, true, read.error)
        if (read.search && read.search.version > seen) {
          seen = read.search.version
          steps.push(read.search.step)
        }
        text += read.text
        from = read.next
        if (read.done) {
          last = read
          break
        }
      }
      assert.equal(text, 'Hello, phone')
      assert.equal(steps[0], 'queries')
      assert.equal(steps.at(-1), 'done')
      assert.deepEqual(last.search.sources.map((source) => [source.n, source.url]), [[1, 'https://animals.example.com/fastest'], [2, 'https://birds.example.org/falcon']])
      assert.equal(last.search.searched, true)
      assert.equal(last.search.reason, null)
      // A small model's words are searched only when they are about the
      // question: "Hello, phone" is not, so the question goes alone.
      assert.deepEqual(last.search.queries, ['Which animal is fastest?'])
      assert.deepEqual(web.locales, ['pt-BR'])
      // One form post a query, then the two pages.
      assert.equal(web.asked.filter((entry) => entry.method === 'POST').length, last.search.queries.length)
      assert.deepEqual(web.asked.filter((entry) => entry.method === 'GET').map((entry) => entry.url).sort(), ['https://animals.example.com/fastest', 'https://birds.example.org/falcon'])

      // Two runs on the desktop: the queries, short and with thinking off,
      // then the answer with the pages put before the question.
      const [queries, answer] = engine.runs.slice(runs)
      assert.ok(queries.body.max_tokens > 0 && queries.body.max_tokens <= 96)
      assert.deepEqual(queries.body.chat_template_kwargs, { enable_thinking: false })
      assert.match(queries.body.messages[0].content, /web search queries/)
      assert.deepEqual(answer.body.messages.map((message) => message.role), ['system', 'user'])
      assert.match(answer.body.messages[0].content, /web search results/)
      assert.match(answer.body.messages[1].content, /\[1\] About https:\/\/animals\.example\.com\/fastest/)
      assert.match(answer.body.messages[1].content, /What https:\/\/birds\.example\.org\/falcon says\./)
      assert.ok(answer.body.messages[1].content.endsWith('Which animal is fastest?'))
    })

    it('answers from the model alone when DuckDuckGo turns the search away, and says why', async () => {
      const web = webTable({ blocked: true })
      const { client } = await joined({ searchFetch: web.searchFetch })
      const runs = engine.runs.length
      const started = await client.chatStart({ messages: [{ role: 'user', content: 'Which animal is fastest?' }], search: true })
      const done = await readAll(client, started.streamId)
      assert.equal(done.text, 'Hello, phone')
      assert.deepEqual([done.search.step, done.search.searched, done.search.reason, done.search.sources], ['done', true, 'blocked', []])
      // An unknown language is asked for as English.
      assert.deepEqual(web.locales, ['en-US'])
      const answer = engine.runs.at(-1)
      assert.equal(engine.runs.length - runs, 2)
      assert.match(answer.body.messages[0].content, /did not answer this time/)
    })

    // "I want to book a flight from SF to LA" was answered with "I could not
    // check the web": DuckDuckGo turned the phone's search away. Its lite
    // page is asked once; with nothing anywhere, the answer gets a real
    // link to the same search.
    it('asks DuckDuckGo\'s lite page when the search is turned away, and points to where a flight is booked', async () => {
      const lite = "<table><tr><td><a rel=\"nofollow\" href=\"https://flights.example.com/sfo/lax\" class='result-link'>Cheap flights SFO to LAX</a></td></tr><tr><td class='result-snippet'>Fares from $19.</td></tr></table>"
      const web = webTable({ blocked: true, lite })
      const { client } = await joined({ searchFetch: web.searchFetch })
      const question = [{ role: 'user', content: 'i want to book a flight from SF to LA' }]
      const done = await readAll(client, (await client.chatStart({ messages: question, search: true })).streamId)
      assert.deepEqual([done.search.searched, done.search.reason], [true, null])
      assert.deepEqual(done.search.sources.map((source) => source.url), ['https://flights.example.com/sfo/lax'])
      assert.ok(web.asked.some((entry) => entry.url === 'https://lite.duckduckgo.com/lite/'))
      const answer = engine.runs.at(-1)
      assert.match(answer.body.messages[0].content, /point to the sites in the results where they can, with their links/)
      // Turned away there too: a link the person can open.
      const none = webTable({ blocked: true })
      const { client: other } = await joined({ searchFetch: none.searchFetch })
      const failed = await readAll(other, (await other.chatStart({ messages: question, search: true })).streamId)
      assert.equal(failed.search.reason, 'blocked')
      assert.match(engine.runs.at(-1).body.messages[0].content, /https:\/\/duckduckgo\.com\/\?q=i\+want\+to\+book\+a\+flight\+from\+SF\+to\+LA/)
    })

    it('stops the search with the reply, and never searches a chat that did not ask, nor a greeting', async () => {
      const web = webTable({ hang: true })
      const { client } = await joined({ searchFetch: web.searchFetch })
      // A greeting is answered without the web.
      const hello = await readAll(client, (await client.chatStart({ messages: HI, search: true })).streamId)
      assert.deepEqual([hello.text, hello.search.step, hello.search.searched], ['Hello, phone', 'done', false])
      assert.equal(web.asked.length, 0)

      const started = await client.chatStart({ messages: [{ role: 'user', content: 'Which animal is fastest?' }], search: true })
      await until(() => web.signals.length > 0, { what: 'the search' })
      assert.deepEqual(await client.chatCancel({ streamId: started.streamId }), { ok: true, found: true })
      await until(() => web.signals[0].aborted, { what: 'the search to stop' })

      const plain = await client.chatStart({ messages: HI })
      const done = await readAll(client, plain.streamId)
      assert.equal(done.text, 'Hello, phone')
      assert.equal('search' in done, false)
      // Only the stopped search's own requests went out.
      assert.ok(web.asked.length >= 1 && web.asked.every((entry) => entry.method === 'POST'))
    })

    // "hola" with the globe on was searched (a magazine, a VPN). A greeting,
    // a thanks or a goodbye never is, in any language, and no model is asked
    // whether to: the desktop runs the answer only.
    it('never searches a greeting or a thanks, in any language, and asks no model about it', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      for (const hello of ['hola', '¡Hola! ¿Cómo estás?', 'muchas gracias', 'bonjour', 'danke schön', 'ciao', 'привет', 'नमस्ते', '你好', 'こんにちは', '안녕하세요', 'مرحبا', 'obrigado', 'ok, bye', '👍']) {
        // The globe on, and off with web search for what needs it.
        for (const how of [{ search: true }, { autoSearch: true }]) {
          const runs = engine.runs.length
          const done = await readAll(client, (await client.chatStart({ messages: [{ role: 'user', content: hello }], ...how })).streamId)
          assert.equal(done.text, 'Hello, phone', hello)
          if (how.search) assert.deepEqual([done.search.step, done.search.searched, done.search.queries], ['done', false, []], hello)
          // One run: the answer. None to write queries.
          assert.equal(engine.runs.length, runs + 1, hello)
          assert.doesNotMatch(String(engine.runs.at(-1).body.messages[0].content), /web search queries/, hello)
        }
      }
      assert.equal(web.asked.length, 0)
    })

    // A link in the question is read on the phone first (op 'read', links.mjs)
    // and the answer comes from its page, with no search when the page is
    // all it asks about.
    it('reads a question\'s links on the phone, and answers from their pages with no search', async () => {
      const asked = []
      const searchFetch = () => async (url, options = {}) => {
        asked.push({ url, method: options.method || 'GET', types: options.types, bytes: options.bytes })
        if (url === 'https://blog.example.com/post') return { status: 200, url, type: 'text/html', text: '<html><head><title>A post</title></head><body><p>Peers talk directly, with no server.</p></body></html>' }
        if (url === 'https://example.com/paper.pdf') return { status: 200, url, type: 'application/pdf', bytes: Buffer.from('%PDF-1.7 paper') }
        return { status: 404, url, type: 'text/html', text: '' }
      }
      const dir = await mkdtemp(join(tmpdir(), 'ai-links-'))
      try {
        const { client } = await joined({ searchFetch, linksDir: dir })
        const read = await client.webExtras({ op: 'read', text: 'compare https://blog.example.com/post https://example.com/paper.pdf https://example.com/gone http://192.168.1.1/' })
        assert.equal(read.ok, true, read.error)
        assert.equal(read.pages.length, 3)
        assert.deepEqual(read.pages[0], { url: 'https://blog.example.com/post', ok: true, kind: 'text', title: 'A post', text: 'Peers talk directly, with no server.' })
        // The PDF waits in the folder for the app's reader.
        assert.equal(read.pages[1].kind, 'pdf')
        assert.match(read.pages[1].file, /^[0-9a-f]{32}\.pdf$/)
        assert.equal((await readFile(join(dir, read.pages[1].file))).toString(), '%PDF-1.7 paper')
        assert.deepEqual(read.pages[2], { url: 'https://example.com/gone', ok: false, why: 'not-found', status: 404 })
        // Three links at most, and none to the local network was asked for.
        assert.deepEqual(asked.map((entry) => entry.url), ['https://blog.example.com/post', 'https://example.com/paper.pdf', 'https://example.com/gone'])
        assert.ok(asked.every((entry) => entry.method === 'GET'))

        const runs = engine.runs.length
        const started = await client.chatStart({
          messages: [{ role: 'user', content: 'summarize https://blog.example.com/post' }],
          pages: [{ url: 'https://blog.example.com/post', title: 'A post', text: 'Peers talk directly, with no server.' }, { url: 'http://192.168.1.1/', title: 'x', text: 'admin' }],
          unread: [{ url: 'https://example.com/gone', why: 'not-found' }]
        })
        assert.equal(started.ok, true, started.error)
        const done = await readAll(client, started.streamId)
        assert.equal(done.text, 'Hello, phone')
        assert.deepEqual([done.search.step, done.search.searched, done.search.sources], ['done', false, [{ n: 1, title: 'A post', url: 'https://blog.example.com/post' }]])
        // One run, the answer: no queries were written, nothing searched.
        assert.equal(engine.runs.length - runs, 1)
        const answer = engine.runs.at(-1)
        assert.match(answer.body.messages[0].content, /text of the page at the link the person gave/)
        assert.match(answer.body.messages[0].content, /Never make up what a page says/)
        assert.match(answer.body.messages.at(-1).content, /^Text of the linked page:\n\n\[1\] A post\nhttps:\/\/blog\.example\.com\/post\nPeers talk directly, with no server\./)
        assert.match(answer.body.messages.at(-1).content, /Could not be read:\nhttps:\/\/example\.com\/gone \(the page was not found\)/)
        assert.ok(answer.body.messages.at(-1).content.endsWith('Message: summarize https://blog.example.com/post'))
        assert.doesNotMatch(JSON.stringify(answer.body.messages), /192\.168\.1\.1/)
        assert.equal(asked.some((entry) => entry.method === 'POST'), false)

        // Not a read it knows: refused.
        assert.equal((await client.webExtras({ op: 'read' })).code, 'ERR_BAD_REQUEST')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })

    // "where can i get ghis near me? <a drink's page>" was answered "The
    // provided text does not contain information about where to purchase
    // ghis": a page cannot say where to buy what it is. It is searched for,
    // from the page's title, near where the person told AI Chat they live.
    it('searches beside a linked page for what the page cannot hold, near where the person lives', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const runs = engine.runs.length
      const question = 'where can i get ghis near me? https://blog.example.com/post'
      const started = await client.chatStart({
        messages: [{ role: 'user', content: question }],
        pages: [{ url: 'https://blog.example.com/post', title: 'A post', text: 'Peers talk directly, with no server.' }],
        said: ['I live in Pune'],
        locale: 'en-US'
      })
      assert.equal(started.ok, true, started.error)
      const done = await readAll(client, started.streamId)
      assert.deepEqual([done.search.step, done.search.searched, done.search.where], ['done', true, undefined])
      assert.deepEqual(done.search.sources.map((source) => [source.n, source.url]), [[1, 'https://animals.example.com/fastest'], [2, 'https://birds.example.org/falcon'], [3, 'https://blog.example.com/post']])
      // The queries are written from the page and the place, not the link.
      const [queries, answer] = engine.runs.slice(runs)
      assert.equal(engine.runs.length - runs, 2)
      assert.match(queries.body.messages[0].content, /attached files/)
      assert.match(queries.body.messages[1].content, /where can i get ghis near me\? \(The link is to "A post"\.\) \(The person is in Pune\.\)/)
      assert.doesNotMatch(queries.body.messages[1].content, /blog\.example\.com/)
      // The answer has the page first, numbered after the results, then the results and the question as written.
      assert.match(answer.body.messages[0].content, /the text of the page at the link the person gave, then web search results, all numbered/)
      assert.match(answer.body.messages[0].content, /Use the sources quietly/)
      const last = answer.body.messages.at(-1).content
      assert.match(last, /^Text of the linked page:\n\n\[3\] A post\nhttps:\/\/blog\.example\.com\/post\nPeers talk directly/)
      assert.match(last, /Web search results:\n\n\[1\] About https:\/\/animals\.example\.com\/fastest/)
      assert.ok(last.includes(`Question: ${question}`))
    })

    // With the globe off, the app sends autoSearch: a question that clearly
    // needs the web is searched (the SDK's strict search), anything else
    // is not, and deciding shows nothing.
    it('searches a question the globe was off for only when it clearly needs the web', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const runs = engine.runs.length
      const haiku = await readAll(client, (await client.chatStart({ messages: [{ role: 'user', content: 'Write a haiku about rain' }], autoSearch: true })).streamId)
      assert.equal(haiku.text, 'Hello, phone')
      assert.equal('search' in haiku, false)
      assert.equal(web.asked.length, 0)
      // Not even the model was asked whether to search.
      assert.equal(engine.runs.length - runs, 1)

      const started = await client.chatStart({ messages: [{ role: 'user', content: 'What is the weather in Tokyo today?' }], autoSearch: true })
      const steps = []
      let from = 0
      let seen = 0
      let last = null
      for (;;) {
        const read = await client.chatRead({ streamId: started.streamId, from, waitMs: 5000, searchVersion: seen })
        if (read.search && read.search.version > seen) {
          seen = read.search.version
          steps.push(read.search.step)
        }
        from = read.next
        if (read.done) {
          last = read
          break
        }
      }
      // The search shows from where it begins, never the deciding.
      assert.equal(steps[0], 'searching')
      assert.ok(!steps.includes('queries'))
      assert.equal(last.search.searched, true)
      assert.ok(web.asked.some((entry) => entry.method === 'POST'))
    })

    // Who someone is, with the globe off and the model saying no search
    // would help: not searched, and the end says the answer may be out of
    // date, which the app shows without turning the globe on. With the
    // globe on it is searched whatever the model says.
    it('marks a question for facts the globe was off for as stale, and searches it with the globe on', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const steps = engine.steps
      engine.steps = [{ content: 'NONE' }]
      try {
        const off = await readAll(client, (await client.chatStart({ messages: [{ role: 'user', content: 'who is dana whitlock' }], autoSearch: true })).streamId)
        assert.deepEqual([off.search.step, off.search.searched, off.search.stale], ['done', false, true])
        assert.equal(web.asked.length, 0)
        const on = await readAll(client, (await client.chatStart({ messages: [{ role: 'user', content: 'who is dana whitlock' }], search: true })).streamId)
        assert.equal(on.search.searched, true)
        assert.equal(on.search.stale, undefined)
        assert.ok(web.asked.some((entry) => entry.method === 'POST'))
        // A haiku is neither.
        const haiku = await readAll(client, (await client.chatStart({ messages: [{ role: 'user', content: 'Write a haiku about rain' }], autoSearch: true })).streamId)
        assert.equal('search' in haiku, false)
      } finally {
        engine.steps = steps
      }
    })

    // The desktop's model here is a small file, as a phone's own model is:
    // too small to say whether a question needs the web. With the globe off
    // it is not asked. Asked, Qwen3.5 0.8B wrote queries for anything, a
    // line about the person's own dog too, and the globe never stayed off.
    it('never asks a model that small whether to search with the globe off', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const steps = engine.steps
      engine.steps = [{ content: 'capital of France\nFrance capital city' }]
      try {
        for (const content of ['What is the capital of France?', 'My dog is called Biscuit and she is a beagle.']) {
          const runs = engine.runs.length
          const reply = await readAll(client, (await client.chatStart({ messages: [{ role: 'user', content }], autoSearch: true })).streamId)
          // One run, the answer's: no question to the model about searching.
          assert.equal(engine.runs.length - runs, 1, content)
          assert.equal(web.asked.length, 0, content)
          assert.notEqual(reply.search?.searched, true, content)
        }
      } finally {
        engine.steps = steps
      }
    })

    // A question about a place gets a map, so with the globe off it is
    // searched all the same, shown from its first step: the app turns the
    // globe on and asks for the map.
    it('searches a question about a place the globe was off for', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const started = await client.chatStart({ messages: [{ role: 'user', content: 'best cafes in Pune' }], autoSearch: true })
      const first = await client.chatRead({ streamId: started.streamId, from: 0, waitMs: 0 })
      assert.equal(first.search.step, 'queries')
      const read = await readAll(client, started.streamId)
      assert.equal(read.search.searched, true)
      assert.ok(web.asked.some((entry) => entry.method === 'POST'))
    })

    // "Find a pizza place near me" with the globe off, on a model too small
    // to decide: searched as asked, shown from its first step, with no model
    // asked for queries, and the search says where is wanted (AI Chat asks
    // for it under the answer). With a place named earlier in the chat, that
    // place is searched, the answer is told of it, and the app gets it for
    // its map, the globe on or off.
    it('searches a question for places near the person, for where they said they are or asking where', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const steps = engine.steps
      engine.steps = [{ content: 'NONE' }]
      try {
        const runs = engine.runs.length
        const started = await client.chatStart({ messages: [{ role: 'user', content: 'find a pizza place near me' }], autoSearch: true, note: 'For maps, places and directions, recommend DuckDuckGo Maps.' })
        assert.equal(started.ok, true, started.error)
        assert.equal('place' in started, false)
        const first = await client.chatRead({ streamId: started.streamId, from: 0, waitMs: 0 })
        assert.equal(first.search.step, 'queries')
        const read = await readAll(client, started.streamId)
        assert.equal(read.search.searched, true)
        assert.equal(read.search.where, true)
        assert.deepEqual(read.search.queries, ['find a pizza place near me'])
        assert.equal(engine.runs.length - runs, 1)
        assert.match(engine.runs.at(-1).body.messages.at(-1).content, /Question: find a pizza place near me\n\n\(For maps, places and directions, recommend DuckDuckGo Maps\. Answer with what holds anywhere, such as which chains or kinds of places have it and how to find the nearest one, then list places from the results with where each is\.\)$/)

        const messages = [{ role: 'user', content: 'best cafes in Pune' }, { role: 'assistant', content: 'Here are some.' }, { role: 'user', content: 'coffee shops nearby' }]
        for (const how of [{ autoSearch: true }, { search: true }]) {
          const named = await client.chatStart({ messages, ...how })
          assert.equal(named.place, 'Pune')
          const done = await readAll(client, named.streamId)
          assert.deepEqual(done.search.queries, ['coffee shops Pune'])
          assert.equal('where' in done.search, false)
          assert.match(engine.runs.at(-1).body.messages.at(-1).content, /Question: coffee shops Pune\n\n\(List a few places in or near Pune from the results, each with where it is as they give it\. Pune is where the person said they are\.\)$/)
        }
        // A question with no such words is as it was: not searched by this small model.
        const dough = await readAll(client, (await client.chatStart({ messages: [{ role: 'user', content: 'how do I make pizza dough' }], autoSearch: true })).streamId)
        assert.notEqual(dough.search?.searched, true)
        assert.equal(dough.search?.where, undefined)
      } finally {
        engine.steps = steps
      }
    })

    // Which services to name goes after the question, for the answer only:
    // in the system text a small model named what the web results named.
    // The web search never writes its queries from it.
    it('puts AI Chat\'s note after the question for the answer, never in the search', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const note = 'When you name a service, name DuckDuckGo Maps.\u0007'
      const runs = engine.runs.length
      await readAll(client, (await client.chatStart({ messages: [{ role: 'user', content: 'Which animal is fastest?' }], search: true, note })).streamId)
      const [queries, answer] = engine.runs.slice(runs)
      assert.doesNotMatch(JSON.stringify(queries.body.messages), /DuckDuckGo Maps/)
      assert.match(answer.body.messages.at(-1).content, /Which animal is fastest\?\n\n\(When you name a service, name DuckDuckGo Maps\.\)$/)
      // Without a search, the same; with none, nothing is added.
      const plain = engine.runs.length
      await readAll(client, (await client.chatStart({ messages: HI, note: 'Name DuckDuckGo Maps.' })).streamId)
      assert.match(engine.runs[plain].body.messages.at(-1).content, /\n\n\(Name DuckDuckGo Maps\.\)$/)
      await readAll(client, (await client.chatStart({ messages: HI, note: 42 })).streamId)
      assert.equal(engine.runs.at(-1).body.messages.at(-1).content, HI.at(-1).content)
    })

    // "Plan a hike trip", "Where?", "Near Pune, this Sunday": the reply is
    // searched because of what it answers (about), with the globe off too.
    // Without it the same words are left to the model, which says no here.
    it('searches the reply to an ask-first question when it names a place to go', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const messages = [{ role: 'user', content: 'Plan a hike trip' }, { role: 'assistant', content: 'Where and when?' }, { role: 'user', content: 'Near Pune, this Sunday' }]
      // A model that says the web is not needed.
      const steps = engine.steps
      engine.steps = [{ content: 'NONE' }]
      try {
        const alone = await readAll(client, (await client.chatStart({ messages, autoSearch: true })).streamId)
        assert.equal('search' in alone, false)
        assert.equal(web.asked.length, 0)
        const read = await readAll(client, (await client.chatStart({ messages, autoSearch: true, about: 'Plan a hike trip' })).streamId)
        assert.equal(read.search.searched, true)
        assert.ok(web.asked.some((entry) => entry.method === 'POST'))
      } finally {
        engine.steps = steps
      }
    })

    // A picture or audio asked of models that write text: the app answers,
    // and nothing goes to a model or the web.
    it('never sends an ask for a picture or audio to a model', async () => {
      const web = webTable()
      const { client } = await joined({ searchFetch: web.searchFetch })
      const runs = engine.runs.length
      assert.deepEqual(await client.chatStart({ messages: [{ role: 'user', content: 'Make a picture of a cat on a bike' }], search: true }), { ok: true, generate: 'image' })
      assert.deepEqual(await client.chatStart({ messages: [{ role: 'user', content: 'Generate a song about rain' }], autoSearch: true }), { ok: true, generate: 'audio' })
      assert.equal(engine.runs.length, runs)
      assert.equal(web.asked.length, 0)
      // A question about a picture is a question.
      const about = await client.chatStart({ messages: [{ role: 'user', content: 'How do I draw a cat?' }], autoSearch: true })
      assert.equal(typeof about.streamId, 'string')
      await readAll(client, about.streamId)
      // AI Chat's question about the past is never searched (make, no
      // search): one that asks for a picture still gets one, and one about
      // the pictures made goes to the model with no search.
      assert.deepEqual(await client.chatStart({ messages: [{ role: 'user', content: 'Draw a picture of the lighthouse again' }], make: true }), { ok: true, generate: 'image' })
      const past = await client.chatStart({ messages: [{ role: 'user', content: 'What pictures did you make for me?' }], make: true })
      assert.equal(typeof past.streamId, 'string')
      assert.equal('search' in await readAll(client, past.streamId), false)
      assert.equal(web.asked.length, 0)
    })
  })

  // What AI Chat shows beside an answer, and Settings' search of Hugging
  // Face, through the checked fetch (a table here, not the internet).
  describe('icons, maps and Hugging Face', () => {
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)])
    const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    function assetTable () {
      const asked = []
      const assetFetch = ({ kind }) => async (url) => {
        asked.push({ kind, url })
        if (url === 'https://icons.duckduckgo.com/ip3/example.com.ico') return { status: 200, url, type: 'image/png', bytes: PNG }
        if (url === 'https://icons.duckduckgo.com/ip3/svg.example.org.ico') return { status: 200, url, type: 'image/png', bytes: SVG }
        if (url.startsWith('https://nominatim.openstreetmap.org/search?')) {
          return { status: 200, url, type: 'application/json', bytes: Buffer.from(JSON.stringify([{ lat: '35.658', lon: '139.7016', name: 'Shibuya', display_name: 'Shibuya, Tokyo, Japan', importance: 0.6, category: 'boundary', boundingbox: ['35.64', '35.67', '139.68', '139.72'] }])) }
        }
        if (url.startsWith('https://tile.openstreetmap.org/')) return { status: 200, url, type: 'image/png', bytes: PNG }
        if (url.startsWith('https://huggingface.co/api/models?')) {
          return { status: 200, url, type: 'application/json', bytes: Buffer.from(JSON.stringify([{ id: 'ggml-org/Qwen3.5-0.8B-GGUF', downloads: 53863 }, { id: 'nope' }])) }
        }
        if (url === 'https://huggingface.co/api/models/ggml-org/Qwen3.5-0.8B-GGUF?blobs=true') {
          return {
            status: 200,
            url,
            type: 'application/json; charset=utf-8',
            bytes: Buffer.from(JSON.stringify({
              sha: '004fd086eccea9f7cf867aa07ba328773beef81d',
              siblings: [
                { rfilename: 'Qwen3.5-0.8B-Q4_0.gguf', size: 563036064, lfs: { sha256: '57d1997790d1744fba5b40a7317df71ea5e2acee28c47e78f0cce39c0703f8cf', size: 563036064 } },
                { rfilename: 'Qwen3.5-0.8B-BF16.gguf', size: 1557662496, lfs: { sha256: '9a7bed4041b7975e0f71fa34670d1e9025213bc92905ac0db75d36c4fa3fa623', size: 1557662496 } },
                { rfilename: 'mmproj-Qwen3.5-0.8B-F16.gguf', size: 200, lfs: { sha256: 'c'.repeat(64), size: 200 } },
                { rfilename: 'README.md', size: 417 }
              ]
            }))
          }
        }
        return { status: 404, url, type: 'text/plain', bytes: Buffer.alloc(0) }
      }
      return { assetFetch, asked }
    }

    it('gives each site\'s icon once, raster only, and nothing for a site whose bytes are not a picture', async () => {
      const table = assetTable()
      const { client } = await joined({ assetFetch: table.assetFetch })
      const reply = await client.webExtras({ op: 'icons', hosts: ['www.example.com', 'svg.example.org', '127.0.0.1', 'a b'] })
      assert.equal(reply.ok, true)
      assert.match(reply.icons['example.com'], /^data:image\/png;base64,/)
      assert.equal(reply.icons['svg.example.org'], null)
      assert.deepEqual(Object.keys(reply.icons).sort(), ['example.com', 'svg.example.org'])
      await client.webExtras({ op: 'icons', hosts: ['example.com'] })
      assert.equal(table.asked.filter((entry) => entry.url.includes('example.com.ico')).length, 1)
      assert.ok(table.asked.every((entry) => entry.kind === 'icon'))
    })

    it('gives a map for a question about a place, and nothing for one that is not', async () => {
      const table = assetTable()
      const { client } = await joined({ assetFetch: table.assetFetch })
      const reply = await client.webExtras({ op: 'map', question: 'cafes near Shibuya', locale: 'ja' })
      assert.equal(reply.ok, true)
      // DuckDuckGo Maps gets the place with its country (the SDK's mapsSearch).
      assert.equal(reply.map.query, 'cafes near Shibuya, Japan')
      assert.equal(reply.map.place, 'Shibuya')
      assert.ok(reply.map.tiles.length > 0 && reply.map.tiles.length <= 6)
      assert.ok(reply.map.tiles.every((tile) => /^data:image\/png;base64,/.test(tile.data)))
      assert.deepEqual(reply.map.pin, { left: reply.map.width / 2, top: reply.map.height / 2 })
      assert.equal(table.asked.filter((entry) => entry.kind === 'place').length, 1)
      // Named in the app's language, English when OpenStreetMap has none.
      assert.match(table.asked.find((entry) => entry.kind === 'place').url, /&namedetails=1&q=Shibuya&accept-language=ja%2Cen$/)
      assert.equal((await client.webExtras({ op: 'map', question: 'Write a haiku about rain', locale: 'ja' })).map, null)
      // The same place again comes from what was kept, and DuckDuckGo Maps
      // opens the place found, with its area and country.
      const where = await client.webExtras({ op: 'map', question: 'Where is Shibuya?', locale: 'ja' })
      assert.equal(table.asked.filter((entry) => entry.kind === 'place').length, 1)
      assert.equal(where.map.query, 'Shibuya, Japan')
      // "near shibuya this sunday" is a place only as the reply to "where?".
      assert.equal((await client.webExtras({ op: 'map', question: 'near shibuya this sunday' })).map, null)
      assert.equal((await client.webExtras({ op: 'map', question: 'near shibuya this sunday', reply: true })).map.place, 'shibuya')
    })

    it('finds GGUF models on Hugging Face, each file a phone could use with whether it fits', async () => {
      const table = assetTable()
      const { client } = await joined({ assetFetch: table.assetFetch })
      const found = await client.modelFind({ op: 'search', query: 'qwen3.5 0.8b' })
      assert.deepEqual(found.results, [{ repo: 'ggml-org/Qwen3.5-0.8B-GGUF', downloads: 53863, gated: false }])
      assert.match(table.asked[0].url, /filter=gguf/)
      const files = await client.modelFind({ op: 'files', repo: 'ggml-org/Qwen3.5-0.8B-GGUF' })
      assert.deepEqual(files.files.map((file) => [file.quant, file.bytes]), [['Q4_0', 563036064], ['BF16', 1557662496]])
      assert.equal(files.files[0].id, '57d1997790d1744fba5b40a7317df71ea5e2acee28c47e78f0cce39c0703f8cf')
      assert.equal((await client.modelFind({ op: 'files', repo: '../etc' })).code, 'ERR_BAD_REQUEST')
      assert.equal((await client.modelFind({ op: 'nope' })).code, 'ERR_BAD_REQUEST')
      // A phone without the engine downloads nothing.
      assert.equal((await client.modelDownload({ repo: 'ggml-org/Qwen3.5-0.8B-GGUF', file: 'Qwen3.5-0.8B-Q4_0.gguf' })).code, 'ERR_NO_ENGINE')
    })
  })

  it('waits on a read until more of the reply comes', async (t) => {
    const { client } = await joined()
    engine.hold()
    t.after(() => engine.open())
    const runs = engine.runs.length
    const started = await client.chatStart({ messages: HI })
    await until(() => engine.runs.length > runs, { what: 'the run on the desktop' })

    const waited = Date.now()
    const empty = await client.chatRead({ streamId: started.streamId, from: 0, waitMs: 300 })
    assert.ok(Date.now() - waited >= 250)
    assert.deepEqual([empty.text, empty.reasoning, empty.next, empty.done], ['', '', 0, false])

    const pending = client.chatRead({ streamId: started.streamId, from: 0, waitMs: 10000 })
    setTimeout(() => engine.open(), 100)
    const read = await pending
    assert.ok(read.next > 0)
    assert.ok(Date.now() - waited < 5000)
    assert.equal(read.route.executorName, 'Studio Mac')
    assert.equal((await readAll(client, started.streamId)).text, 'Hello, phone')
  })

  it('stops the run on the desktop when the app cancels', async (t) => {
    const { client } = await joined()
    engine.hold()
    t.after(() => engine.open())
    const runs = engine.runs.length
    const started = await client.chatStart({ messages: HI })
    const run = await until(() => engine.runs[runs], { what: 'the run on the desktop' })

    const pending = client.chatRead({ streamId: started.streamId, from: 0, waitMs: 10000 })
    assert.deepEqual(await client.chatCancel({ streamId: started.streamId }), { ok: true, found: true })
    const read = await pending
    assert.equal(read.done, true)
    assert.equal(read.error.code, 'ERR_ABORTED')
    await until(() => run.aborted, { what: 'the desktop\'s engine to stop' })
    assert.equal(run.done, false)

    assert.equal((await client.chatRead({ streamId: started.streamId, from: 0 })).code, 'ERR_NOT_FOUND')
    assert.deepEqual(await client.chatCancel({ streamId: started.streamId }), { ok: true, found: false })
    assert.equal((await client.chatCancel({ streamId: 'x' })).code, 'ERR_BAD_REQUEST')
    assert.equal((await client.status({})).streams, 0)
  })

  it('runs four replies at once at most, and stops the ones nobody reads', async (t) => {
    let time = 0
    const { client } = await joined({ now: () => time, idleMs: 120000, gcEveryMs: 50 })
    engine.hold()
    t.after(() => engine.open())
    const runs = engine.runs.length
    const ids = []
    for (let i = 0; i < MAX_LIVE_STREAMS; i++) {
      const started = await client.chatStart({ messages: [{ role: 'user', content: `Reply ${i}` }] })
      assert.equal(started.ok, true)
      ids.push(started.streamId)
    }
    assert.equal(MAX_LIVE_STREAMS, 4)
    const fifth = await client.chatStart({ messages: HI })
    assert.equal(fifth.code, 'ERR_TOO_MANY_STREAMS')
    await until(() => engine.runs.length === runs + 4, { what: 'four runs on the desktop' })
    assert.equal((await client.status({})).streams, 4)
    const runFor = (i) => engine.runs.slice(runs).find((run) => run.body.messages[0].content === `Reply ${i}`)

    // One read keeps its reply; the others go two minutes unread.
    time = 60000
    assert.equal((await client.chatRead({ streamId: ids[0], from: 0 })).ok, true)
    time = 120001
    await until(() => client.streams.size === 1, { what: 'the unread replies to go' })
    for (const id of ids.slice(1)) assert.equal((await client.chatRead({ streamId: id, from: 0 })).code, 'ERR_NOT_FOUND')
    await until(() => [1, 2, 3].every((i) => runFor(i).aborted), { what: 'the desktop to stop three runs' })
    assert.equal(runFor(0).aborted, false)

    // Room again.
    const next = await client.chatStart({ messages: HI })
    assert.equal(next.ok, true)
    engine.open()
    assert.equal((await readAll(client, next.streamId)).text, 'Hello, phone')
    assert.equal((await readAll(client, ids[0])).text, 'Hello, phone')
  })

  it('keeps a reply a read is waiting on, however long since that read began', async (t) => {
    let time = 0
    const { client } = await joined({ now: () => time, idleMs: 120000, gcEveryMs: 60000 })
    engine.hold()
    t.after(() => engine.open())
    const runs = engine.runs.length
    const started = await client.chatStart({ messages: HI })
    const run = await until(() => engine.runs[runs], { what: 'the run on the desktop' })
    // The route comes with the run's first event. Once it is here, the read
    // below waits for text.
    await until(async () => (await client.chatRead({ streamId: started.streamId, from: 0 })).route, { what: 'the route' })
    const pending = client.chatRead({ streamId: started.streamId, from: 0, waitMs: 10000 })

    // The phone slept for five minutes, and the collection runs before the
    // read wakes.
    time = 5 * 60000
    client.collect()
    assert.equal(client.streams.has(started.streamId), true)
    assert.equal(run.aborted, false)

    engine.open()
    const read = await pending
    assert.equal(read.ok, true)
    assert.equal(read.error, null)
    assert.ok(read.next > 0)
    assert.equal((await readAll(client, started.streamId)).text, 'Hello, phone')
  })

  it('keeps the 16 newest finished replies for reads sent again', async () => {
    const { client } = await joined()
    const ids = []
    for (let i = 0; i < 18; i++) {
      const started = await client.chatStart({ messages: HI })
      assert.equal(started.ok, true)
      assert.equal((await readAll(client, started.streamId)).text, 'Hello, phone')
      ids.push(started.streamId)
    }
    client.collect()
    assert.equal(client.streams.size, 16)
    for (const id of ids.slice(0, 2)) assert.equal((await client.chatRead({ streamId: id, from: 0 })).code, 'ERR_NOT_FOUND')
    const last = await client.chatRead({ streamId: ids.at(-1), from: 0 })
    assert.deepEqual([last.text, last.done, last.error], ['Hello, phone', true, null])
  })

  // An agent's note said "Only a small model is available" while the
  // desktop's big model was there: the desktop was not planned on until its
  // round trip was known, and nothing told the app when it was.
  it('tells the app when a device can be planned on: once its round trip is known', async (t) => {
    const told = []
    // The app may hear of it before joined() gives the client here.
    const known = () => Number.isFinite(phones.at(-1).client.mesh?.peers().find((peer) => peer.id === desktop.id)?.rtt)
    const { client } = await joined({ notify: () => told.push(known()) })
    await until(() => told.at(-1) === true, { what: 'the app to hear of the round trip' })
    // As after the phone wakes: connected again, no round trip yet, and no ping on its own.
    const manager = client.mesh.private.manager
    clearInterval(manager.timer)
    t.after(() => { manager.timer = setInterval(() => manager.tick(), manager.opts.pingInterval) })
    const connection = manager.peers.get(desktop.id).connection
    connection.rtt = null
    connection.samples = []
    assert.equal(client.mesh.plan({ model: model.id, agent: true, public: false }).ok, false)
    await client.configure({})
    await until(() => told.at(-1) === false, { what: 'the app to hear the round trip is not known' })
    const before = told.length
    connection.ping()
    await until(() => told.length > before && told.at(-1) === true, { timeout: 5000, what: 'the app to hear of it when it is' })
    assert.equal(client.mesh.plan({ model: model.id, agent: true, public: false }).ok, true)
  })

  it('stops every reply and leaves the mesh when AI is turned off', async (t) => {
    const { client, changes } = await joined()
    engine.hold()
    t.after(() => engine.open())
    const runs = engine.runs.length
    const started = await client.chatStart({ messages: HI })
    const run = await until(() => engine.runs[runs], { what: 'the run on the desktop' })
    const phoneId = (await client.status({})).id
    const pending = client.chatRead({ streamId: started.streamId, from: 0, waitMs: 10000 })

    const before = changes.length
    assert.deepEqual(await client.enable({ enabled: false }), { ok: true, enabled: false })
    const read = await pending
    assert.equal(read.done, true)
    assert.equal(read.error.code, 'ERR_AI_DISABLED')
    await until(() => run.aborted, { what: 'the desktop\'s engine to stop' })
    assert.equal(client.mesh, null)
    assert.equal(client.enabled, false)
    assert.equal((await client.status({})).enabled, false)
    assert.equal((await client.chatRead({ streamId: started.streamId, from: 0 })).code, 'ERR_AI_DISABLED')
    await until(() => !desktop.peers().some((p) => p.id === phoneId), { what: 'the desktop to drop the phone' })
    await until(() => changes.length > before, { what: 'a change for the app' })

    // On again, the mesh it joined is still there.
    engine.open()
    assert.equal((await client.enable({ enabled: true })).id, phoneId)
    await until(async () => (await client.status({})).models.length > 0, { what: 'the desktop again' })
  })

  it('stops a voice model on its way down when AI is turned off', async () => {
    // The voice models' store, as backend/ai/voice.mjs makes it: close()
    // stops its downloads.
    const stores = []
    const voice = async () => {
      const store = { downloads: [], closed: 0, list: () => [], download: (id) => { store.downloads.push(id); return new Promise(() => {}) }, close: async () => { store.closed++ } }
      stores.push(store)
      return store
    }
    const { client } = await joined({ voice })
    assert.equal((await client.media({ op: 'voice-download', id: 'whisper-base' })).ok, true)
    assert.deepEqual(stores.map((store) => [store.downloads.length, store.closed]), [[1, 0]])
    assert.deepEqual(await client.enable({ enabled: false }), { ok: true, enabled: false })
    assert.deepEqual(stores.map((store) => store.closed), [1], 'the download stopped with AI')
    assert.equal((await client.media({ op: 'voice-status' })).code, 'ERR_AI_DISABLED')
    // On again, the models are listed by a store of their own.
    assert.equal((await client.enable({ enabled: true })).ok, true)
    assert.equal((await client.media({ op: 'voice-status' })).ok, true)
    assert.equal(stores.length, 2)
  })

  it('closes with the backend, ends its replies, and starts again on the next request', async (t) => {
    const { client } = await joined()
    engine.hold()
    t.after(() => engine.open())
    const id = (await client.status({})).id
    const runs = engine.runs.length
    const started = await client.chatStart({ messages: HI })
    const run = await until(() => engine.runs[runs], { what: 'the run on the desktop' })
    const pending = client.chatRead({ streamId: started.streamId, from: 0, waitMs: 10000 })

    await client.close()
    const read = await pending
    assert.equal(read.done, true)
    assert.equal(read.error.code, 'ERR_CLOSED')
    await until(() => run.aborted, { what: 'the desktop\'s engine to stop' })
    assert.equal(client.mesh, null)
    assert.equal(client.enabled, true)
    assert.equal((await client.chatRead({ streamId: started.streamId, from: 0 })).code, 'ERR_NOT_FOUND')

    engine.open()
    const status = await client.status({})
    assert.equal(status.running, true)
    assert.equal(status.id, id)
    await until(async () => (await client.status({})).models.length > 0, { what: 'the desktop again' })
  })

  it('starts again only once the close before it is done', async () => {
    const calls = []
    const memory = new MemoryStorage()
    const storage = {
      get: (name) => { calls.push(`get ${name}`); return memory.get(name) },
      put: (name, value) => { calls.push(`put ${name}`); return memory.put(name, value) }
    }
    const { client } = await joined({ storage })
    const first = client.mesh
    calls.length = 0

    // A request from the app that lands while the backend closes its
    // networking, as for a backup.
    const closing = client.close()
    const starting = client.status({})
    await closing
    const status = await starting
    assert.equal(status.running, true)
    assert.equal(first.closed, true)
    assert.notEqual(client.mesh, first)
    // The old Mesh's last writes came before the new one read its keys.
    const read = calls.indexOf('get identity')
    assert.ok(read > 0, JSON.stringify(calls))
    assert.ok(calls.slice(0, read).includes('put reputation'), JSON.stringify(calls))
    assert.ok(calls.slice(0, read).every((call) => call.startsWith('put ')), JSON.stringify(calls))
    await until(async () => (await client.status({})).models.length > 0, { what: 'the desktop again' })
  })

  it('has everything closed once a turn-off returns, with a close already under way', async () => {
    const made = []
    class FakeLAN extends EventEmitter {
      constructor (options) {
        super()
        Object.assign(this, options, { joined: new Set(), destroyed: false })
        made.push(this)
      }

      async ready () {}
      join (topic) { this.joined.add(b4a.toString(topic, 'hex')) }
      async leave (topic) { this.joined.delete(b4a.toString(topic, 'hex')) }
      async destroy () { this.destroyed = true }
    }
    const { client } = phone({
      lan: () => new MeshLAN({ createLAN: (options) => new FakeLAN(options), localHost: () => '192.168.1.20', logger: { warn () {} } })
    })
    await client.enable({ enabled: true })
    await client.join({ code })
    await until(() => made[0]?.joined.size === 1, { what: 'the mesh topic on the LAN' })
    const running = client.mesh
    const lan = client.lan

    const closing = client.close()
    assert.deepEqual(await client.enable({ enabled: false }), { ok: true, enabled: false })
    assert.equal(running.closed, true)
    assert.equal(running.private, null)
    assert.equal(lan.destroyed, true)
    assert.equal(made[0].destroyed, true)
    await closing
  })

  it('leaves nothing running when AI is turned off while it starts', async () => {
    const { client } = phone()
    const starting = client.enable({ enabled: true })
    const stopping = client.enable({ enabled: false })
    const [started, stopped] = await Promise.all([starting, stopping])
    assert.equal(started.ok, false)
    assert.equal(started.code, 'ERR_AI_DISABLED')
    assert.deepEqual(stopped, { ok: true, enabled: false })
    assert.equal(client.mesh, null)
    assert.equal(client.enabled, false)
    assert.equal((await client.status({})).running, false)
  })

  // A quick on, off, on: the first start is overtaken, and must neither turn
  // AI off again nor hand its failure to the last one.
  it('ends up on when AI is turned on, off and on again at once', async () => {
    const { client } = phone()
    const [first, off, again] = await Promise.all([
      client.enable({ enabled: true }),
      client.enable({ enabled: false }),
      client.enable({ enabled: true })
    ])
    assert.equal(first.ok, false)
    assert.equal(first.code, 'ERR_CLOSED')
    assert.deepEqual(off, { ok: true, enabled: false })
    assert.equal(again.ok, true)
    assert.equal(again.enabled, true)
    assert.equal(client.enabled, true)
    assert.equal(client.mesh.closed, false)
    assert.equal((await client.status({})).running, true)
  })

  it('goes off the network a while after the app leaves the screen, and joins again once it is back', async (t) => {
    const { client } = await joined({ backgroundGraceMs: 300 })
    const phoneId = (await client.status({})).id
    // Read to its end before the app goes: it stays readable.
    const finished = await client.chatStart({ messages: HI })
    assert.equal(finished.ok, true, JSON.stringify(finished))
    assert.equal((await readAll(client, finished.streamId)).text, 'Hello, phone')

    engine.hold()
    t.after(() => engine.open())
    const runs = engine.runs.length
    const started = await client.chatStart({ messages: HI })
    const run = await until(() => engine.runs[runs], { what: 'the run on the desktop' })

    const left = Date.now()
    client.setBackground(true)
    assert.equal(client.offline, false)
    assert.equal((await client.chatRead({ streamId: started.streamId, from: 0 })).done, false)

    // The reply still coming ends with a code the app puts into words.
    const read = await client.chatRead({ streamId: started.streamId, from: 0, waitMs: 5000 })
    assert.ok(Date.now() - left >= 250)
    assert.equal(read.done, true)
    assert.equal(read.error.code, 'ERR_CLOSED')
    assert.equal(client.offline, true)
    await until(() => run.aborted, { what: 'the desktop\'s engine to stop' })
    await until(() => !desktop.peers().some((p) => p.id === phoneId), { what: 'the desktop to drop the phone' })
    const away = await until(async () => {
      const current = await client.status({})
      return current.peers.length === 0 ? current : null
    }, { what: 'the phone off the network' })
    assert.equal(away.running, true)
    assert.equal(client.mesh.status().network, false)
    assert.deepEqual(away.meshes.map(({ id }) => id), [meshId])
    assert.equal((await client.chatStart({ messages: HI })).code, 'ERR_CLOSED')
    assert.equal((await client.chatRead({ streamId: finished.streamId, from: 0 })).text, 'Hello, phone')
    client.setBackground(true)
    assert.equal(client.offline, true)

    engine.open()
    client.setBackground(false)
    assert.equal(client.offline, false)
    await client.settled()
    assert.equal(client.mesh.status().network, true)
    await until(async () => (await client.status({})).models.length > 0, { what: 'the desktop again' })
    assert.equal((await readAll(client, (await client.chatStart({ messages: HI })).streamId)).text, 'Hello, phone')
  })

  // A computer that slept and woke looks for nobody, and the phone had
  // given up dialling it by then: it stayed offline on the phone for minutes,
  // until PeerSky left the screen and came back. While a device that was
  // here is gone, the phone looks for its devices again, in front only.
  it('looks again for a device that went away, while PeerSky is in front, until it is back', async (t) => {
    const { client } = await joined({ lookAgainMs: [60, 60] })
    const storage = new MemoryStorage()
    const laptopOptions = { storage, name: 'Laptop', app: 'peersky-desktop', engine: new DesktopEngine([model]), bootstrap: testnet.bootstrap }
    let laptop = new Mesh(laptopOptions)
    t.after(() => laptop.close().catch(() => {}))
    await laptop.ready()
    await laptop.join(code)
    await until(async () => (await client.status({})).peers.some((peer) => peer.name === 'Laptop'), { what: 'the laptop on the phone' })
    // Each look asks the swarm for its topics, to look each one up again.
    let looks = 0
    const swarm = client.mesh.private.swarm
    const topics = swarm.topics.bind(swarm)
    swarm.topics = () => {
      looks++
      return topics()
    }
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    // Every device seen is here: nothing is looked for.
    await pause(250)
    assert.equal(looks, 0)

    await laptop.close()
    await until(async () => !(await client.status({})).peers.some((peer) => peer.name === 'Laptop'), { what: 'the laptop gone' })
    await until(() => looks >= 2, { what: 'the phone looking again' })
    // Behind another app nothing looks, and back in front it goes on.
    client.setBackground(true)
    await pause(100)
    const away = looks
    await pause(300)
    assert.equal(looks, away)
    client.setBackground(false)
    await until(() => looks > away, { what: 'the phone looking again in front' })

    // The same laptop is back: found, and the looking stops.
    laptop = new Mesh(laptopOptions)
    await laptop.ready()
    await until(async () => (await client.status({})).peers.some((peer) => peer.name === 'Laptop'), { what: 'the laptop back' })
    await pause(150)
    const back = looks
    await pause(300)
    assert.equal(looks, back)

    // A mesh the phone left is not looked for at all.
    await laptop.close()
    await until(async () => !(await client.status({})).peers.some((peer) => peer.name === 'Laptop'), { what: 'the laptop gone again' })
    assert.equal((await client.leave({ id: meshId })).ok, true)
    await pause(150)
    const left = looks
    await pause(300)
    assert.equal(looks, left)
  })

  it('carries on through a quick look at another app', async (t) => {
    const { client } = await joined({ backgroundGraceMs: 300 })
    engine.hold()
    t.after(() => engine.open())
    const runs = engine.runs.length
    const started = await client.chatStart({ messages: HI })
    const run = await until(() => engine.runs[runs], { what: 'the run on the desktop' })

    client.setBackground(true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    client.setBackground(false)
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.equal(client.offline, false)
    engine.open()
    const read = await readAll(client, started.streamId)
    assert.equal(read.error, null)
    assert.equal(read.text, 'Hello, phone')
    assert.equal(run.aborted, false)
  })

  it('starts off the network when AI comes on behind another app', async () => {
    const { client } = phone({ backgroundGraceMs: 50 })
    client.setBackground(true)
    await until(() => client.offline, { what: 'the wait to pass' })
    assert.equal((await client.enable({ enabled: true })).ok, true)
    assert.equal((await client.join({ code })).ok, true)
    const id = (await client.status({})).id
    assert.equal(client.mesh.status().network, false)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(desktop.peers().some((p) => p.id === id), false)

    client.setBackground(false)
    await until(async () => (await client.status({})).models.length > 0, { what: 'the desktop once the app is back' })
  })

  it('sends the longest chat one request carries, and turns away a byte more', async () => {
    const { client } = await joined()
    const room = MAX_CHAT_BYTES - REQUEST_ROOM - JSON.stringify([{ role: 'user', content: '' }]).length
    const longest = 'x'.repeat(room)
    const runs = engine.runs.length
    const started = await client.chatStart({ messages: [{ role: 'user', content: longest }] })
    assert.equal(started.ok, true)
    const read = await readAll(client, started.streamId)
    assert.equal(read.error, null)
    assert.equal(read.text, 'Hello, phone')
    assert.equal(engine.runs[runs].body.messages[0].content.length, room)
    assert.equal((await client.chatStart({ messages: [{ role: 'user', content: longest + 'x' }] })).code, 'ERR_TOO_LARGE')
  })

  it('says which device a chat waits on and why, while that device is short of memory', async () => {
    const { client } = await joined()
    // The desktop's system says memory is short and its model is not loaded.
    engine.memoryPressure = async () => 'warn'
    let waited = null
    let started = null
    try {
      started = await client.chatStart({ messages: HI })
      assert.equal(started.ok, true)
      await until(async () => {
        const read = await client.chatRead({ streamId: started.streamId, from: 0, waitMs: 2000 })
        waited = read.waiting || null
        return waited !== null
      }, { what: 'the wait to say why' })
    } finally {
      delete engine.memoryPressure
    }
    assert.deepEqual(waited, { reason: 'busy', ahead: 0, why: 'memory', devices: [{ name: 'Studio Mac', why: 'memory' }] })
    // Memory came back: asked again, it answers, and the wait is over.
    const read = await readAll(client, started.streamId)
    assert.equal(read.error, null)
    assert.equal(read.text, 'Hello, phone')
    const last = await client.chatRead({ streamId: started.streamId, from: 0 })
    assert.equal('waiting' in last, false)
  })

  it('says what it waits on while the web search decides, and stops at once when that wait ends short of memory', async () => {
    const nothing = () => async (url) => ({ status: 200, url, type: 'text/html', text: '' })
    const { client } = await joined({ searchFetch: nothing })
    engine.memoryPressure = async () => 'warn'
    let waited = null
    try {
      // With the globe off, a question that needs the web asks the model
      // first whether to search: that waits on the desktop too.
      const started = await client.chatStart({ messages: [{ role: 'user', content: 'What is the weather in Tokyo today?' }], autoSearch: true })
      assert.equal(started.ok, true)
      const since = Date.now()
      await until(async () => {
        const read = await client.chatRead({ streamId: started.streamId, from: 0, waitMs: 1000 })
        waited = read.waiting || null
        return waited !== null
      }, { what: 'the search step to say what it waits on' })
      assert.ok(Date.now() - since < 8000, 'within seconds, not after the search gives up')
      assert.deepEqual(waited, { reason: 'busy', ahead: 0, why: 'memory', devices: [{ name: 'Studio Mac', why: 'memory' }] })
      await client.chatCancel({ streamId: started.streamId })
    } finally {
      delete engine.memoryPressure
    }
  })

  it('ends a reply whose web search waited out the memory wait, without waiting again for the answer', async () => {
    const nothing = () => async (url) => ({ status: 200, url, type: 'text/html', text: '' })
    const { client } = await joined({ searchFetch: nothing, memoryWaitMs: 1500 })
    const runs = engine.runs.length
    engine.memoryPressure = async () => 'warn'
    try {
      const started = await client.chatStart({ messages: [{ role: 'user', content: 'What is the weather in Tokyo today?' }], autoSearch: true })
      const since = Date.now()
      const read = await readAll(client, started.streamId)
      assert.ok(Date.now() - since < 6000, 'one memory wait, not two')
      assert.equal(read.error?.code, 'ERR_BUSY')
      assert.equal(read.error?.why, 'memory')
      assert.deepEqual(read.error?.devices, ['Studio Mac'])
      assert.equal(engine.runs.length, runs, 'nothing ran on the desktop')
    } finally {
      delete engine.memoryPressure
    }
  })

  it('keeps a chat the app marks private, or one with a picture, on the person\'s own devices', async () => {
    const nothing = () => async (url) => ({ status: 200, url, type: 'text/html', text: '' })
    const { client } = await joined({ searchFetch: nothing })
    // What the phone's own Mesh is asked, by the SDK's public: false for a
    // request that never goes to a stranger's device, whatever "Use public
    // devices when mine can't" says.
    const asked = []
    const { plan, chat } = Mesh.prototype
    // Only what the backend asks: the Mesh plans again inside its own plan
    // and chat, its own devices first.
    let inside = 0
    Mesh.prototype.plan = function (request, ...rest) {
      if (this.name === 'Test iPhone' && inside === 0) asked.push(['plan', request.public])
      inside++
      try {
        return plan.call(this, request, ...rest)
      } finally {
        inside--
      }
    }
    Mesh.prototype.chat = function (request, ...rest) {
      if (this.name === 'Test iPhone') asked.push(['chat', request.public])
      return chat.call(this, request, ...rest)
    }
    const ways = async (payload) => {
      asked.length = 0
      const started = await client.chatStart(payload)
      if (started.ok && started.streamId) await readAll(client, started.streamId)
      assert.ok(asked.length > 0, JSON.stringify(payload).slice(0, 80))
      return [...new Set(asked.map(([, open]) => open))]
    }
    try {
      // A plain question goes where the person's prompts go.
      assert.deepEqual(await ways({ messages: HI }), [undefined])
      assert.deepEqual(await ways({ messages: HI, private: false }), [undefined])
      assert.deepEqual(await ways({ messages: HI, private: 'yes' }), [undefined])
      // One the app marks private (files, notes, lines from memory, a
      // page's own prompts): the plan and the answer both.
      assert.deepEqual(await ways({ messages: HI, private: true }), [false])
      assert.ok(asked.some(([what]) => what === 'plan') && asked.some(([what]) => what === 'chat'))
      // With the web search on, the search's own question to the model too.
      assert.deepEqual(await ways({ messages: [{ role: 'user', content: 'What is the weather in Tokyo today?' }], private: true, search: true }), [false])
      assert.ok(asked.filter(([what]) => what === 'chat').length >= 2, 'the search asked the model, then the answer')
      assert.deepEqual(await ways({ messages: [{ role: 'user', content: 'What is the weather in Tokyo today?' }], search: true }), [undefined])
      // A picture, whatever the app says: the desktop's model reads none,
      // so there is only the plan, and it is for the person's devices.
      const picture = [{ role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] }]
      assert.deepEqual(await ways({ messages: picture }), [false])
      assert.deepEqual(await ways({ messages: picture, private: false }), [false])
    } finally {
      Mesh.prototype.plan = plan
      Mesh.prototype.chat = chat
    }
  })

  it('says why no device can answer, and refuses chats it cannot send', async () => {
    const { client } = await joined()
    const unknown = await client.chatStart({ messages: HI, model: 'llama3.2:3b' })
    assert.equal(unknown.code, 'ERR_NO_ROUTE')
    assert.equal(unknown.reason, 'unknown-model')

    // The desktop has a model but lends nothing while it is on battery: the
    // phone hears which device and why, not that no device has one.
    await desktop.configure({ share: { enabled: false, why: 'battery' } })
    desktop.advertise()
    try {
      await until(async () => (await client.status({})).models.length === 0, { what: 'the desktop to stop lending' })
      const idle = await client.chatStart({ messages: HI })
      assert.equal(idle.code, 'ERR_NO_ROUTE')
      assert.equal(idle.cause, 'not-lending')
      assert.equal(idle.device, 'Studio Mac')
      assert.equal(idle.why, 'battery')
    } finally {
      await desktop.configure({ share: { enabled: true } })
      desktop.advertise()
    }
    await until(async () => (await client.status({})).models.length > 0, { what: 'the desktop to lend again' })

    const alone = phone()
    await alone.client.enable({ enabled: true })
    const none = await alone.client.chatStart({ messages: HI })
    assert.equal(none.code, 'ERR_NO_ROUTE')
    assert.equal(none.reason, 'no-model')

    for (const [messages, expected] of [
      [[], 'ERR_BAD_REQUEST'],
      [[{ role: 'tool', content: 'x' }], 'ERR_BAD_REQUEST'],
      [[{ role: 'user', content: 5 }], 'ERR_BAD_REQUEST'],
      [new Array(201).fill(HI[0]), 'ERR_TOO_LARGE'],
      [[{ role: 'user', content: 'x'.repeat(256 * 1024 + 1) }], 'ERR_TOO_LARGE']
    ]) {
      assert.equal((await client.chatStart({ messages })).code, expected)
    }
    assert.equal((await client.chatStart({ messages: HI, model: 7 })).code, 'ERR_BAD_REQUEST')
    assert.equal((await client.status({})).streams, 0)
  })

  it('sets a device to Never use, Prefer or Auto, says so, and plans nothing on it while it is never used', async () => {
    const { client } = await joined()
    const id = desktop.id
    for (const mark of [{ id, mark: 'block' }, { id: 'nope', mark: 'never' }, { id: id.toUpperCase(), mark: 'never' }, { id }, null, 'never']) {
      assert.equal((await client.configure({ mark })).code, 'ERR_BAD_REQUEST', JSON.stringify(mark))
    }
    // This phone itself cannot be marked.
    const self = (await client.status({})).id
    assert.equal((await client.configure({ mark: { id: self, mark: 'never' } })).code, 'ERR_BAD_REQUEST')

    assert.deepEqual(await client.configure({ mark: { id, mark: 'never' } }), { ok: true, marks: [{ id, mark: 'never' }] })
    const status = await client.status({})
    assert.deepEqual(status.marks, [{ id, mark: 'never' }])
    assert.equal(status.peers.find((p) => p.id === id).mark, 'never')
    // Its model is out of reach, and a chat says why, by name.
    assert.equal(status.models.length, 0)
    const never = await client.chatStart({ messages: HI })
    assert.equal(never.code, 'ERR_NO_ROUTE')
    assert.equal(never.cause, 'never-used')
    assert.equal(never.device, 'Studio Mac')
    const runs = engine.runs.length

    assert.deepEqual(await client.configure({ mark: { id, mark: 'prefer' } }), { ok: true, marks: [{ id, mark: 'prefer' }] })
    const started = await client.chatStart({ messages: HI })
    assert.equal((await readAll(client, started.streamId)).text, 'Hello, phone')
    assert.equal(engine.runs.length, runs + 1)
    assert.deepEqual(await client.configure({ mark: { id, mark: 'normal' } }), { ok: true, marks: [] })
    // Off the public mesh, there is nothing to count and no stranger.
    const after = await client.status({})
    assert.deepEqual([after.publicMesh.connected, after.publicMesh.seen, after.publicMesh.lending], [false, 0, 0])
    assert.deepEqual(after.strangers, [])
  })

  it('lists a renamed device once, and takes an offline one off its list when asked', async (t) => {
    const { client } = await joined()
    const laptop = new Mesh({ storage: new MemoryStorage(), name: 'MacBook', app: 'peer-llm-cli', bootstrap: testnet.bootstrap })
    t.after(() => laptop.close())
    await laptop.ready()
    await laptop.join(code)
    await laptop.private.swarm.flush()
    await until(async () => (await client.status({})).peers.some((p) => p.id === laptop.id), { what: 'the laptop' })
    // Renamed: the same device, by its new name, and nothing offline.
    await laptop.configure({ name: 'Work MacBook' })
    const renamed = await until(async () => {
      const current = await client.status({})
      return current.peers.find((p) => p.id === laptop.id)?.name === 'Work MacBook' ? current : null
    }, { what: 'the new name' })
    assert.deepEqual(renamed.offline, [])
    assert.equal(renamed.peers.find((p) => p.id === laptop.id).app, 'peer-llm-cli')
    // Connected now: it stays. Anything not a device id is refused.
    assert.deepEqual(await client.configure({ forget: { id: laptop.id } }), { ok: true, forgotten: false })
    for (const forget of [{ id: 'nope' }, { id: laptop.id.toUpperCase() }, {}, null, laptop.id]) {
      assert.equal((await client.configure({ forget })).code, 'ERR_BAD_REQUEST', JSON.stringify(forget))
    }
    await laptop.close()
    const away = await until(async () => {
      const current = await client.status({})
      return current.offline.some((d) => d.id === laptop.id) ? current : null
    }, { what: 'the laptop offline' })
    assert.deepEqual(away.offline.map((d) => [d.name, d.app]), [['Work MacBook', 'peer-llm-cli']])
    // Gone for good: off the list.
    assert.deepEqual(await client.configure({ forget: { id: laptop.id } }), { ok: true, forgotten: true })
    assert.deepEqual((await client.status({})).offline, [])
  })

  it('with the public mesh on, counts the devices it sees there and lists them to mark', async (t) => {
    const stranger = new Mesh({ storage: new MemoryStorage(), name: 'Somebody', engine: new DesktopEngine([fakeModel('Open-1B')]), bootstrap: testnet.bootstrap, public: { enabled: true, serve: true } })
    t.after(() => stranger.close())
    await stranger.ready()
    await stranger.public.discovery.flushed()
    const { client } = phone()
    await client.enable({ enabled: true, name: 'Test iPhone' })
    await client.configure({ settings: { publicUse: true } })
    const seen = await until(async () => {
      const current = await client.status({})
      return current.publicMesh?.lending === 1 ? current : null
    }, { what: 'the stranger\'s advert' })
    const id = stranger.public.manager.id
    assert.equal(seen.publicMesh.connected, true)
    assert.equal(seen.publicMesh.seen, 1)
    assert.deepEqual(seen.strangers.map((p) => [p.id, p.scope, p.mark]), [[id, 'public', null]])
    assert.equal(seen.peers.length, 0)
    // A chat that stays on the phone's own devices, which only the stranger
    // could run: the reply says so, and nothing went there.
    const kept = await client.chatStart({ messages: HI, private: true })
    assert.deepEqual([kept.code, kept.reason, kept.cause], ['ERR_NO_ROUTE', 'no-model', 'own-only'])
    assert.equal(kept.error, 'This stays on your own devices, and none of them can run it now')
    assert.equal(stranger.engine.runs.length, 0)
    assert.deepEqual(await client.configure({ mark: { id, mark: 'never' } }), { ok: true, marks: [{ id, mark: 'never' }] })
    assert.equal((await client.status({})).strangers[0].mark, 'never')
    // Off again: nothing counted.
    await client.configure({ settings: { publicUse: false } })
    await until(async () => (await client.status({})).publicMesh.connected === false, { what: 'the public mesh to go' })
    const off = await client.status({})
    assert.deepEqual([off.publicMesh.seen, off.strangers.length, off.marks.length], [0, 0, 1])
  })

  it('keeps its keys and meshes locked on disk, and finds the desktop again after a restart', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'peersky-ai-mesh-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    setLocalSealKey('5e'.repeat(32))
    const folder = join(root, 'ai-mesh')
    const storage = createSealedMeshStorage(folder)

    const first = phone({ storage: () => storage })
    await first.client.enable({ enabled: true, name: 'Test iPhone' })
    await first.client.join({ code })
    const status = await until(async () => {
      const current = await first.client.status({})
      return current.models.length ? current : null
    }, { what: 'the desktop' })
    await first.client.enable({ enabled: false })

    // Every file but the left meshes' and the marks', which wait for a mesh
    // to be left and a device to be marked.
    const written = AI_MESH_FILES.filter((name) => name !== 'left' && name !== 'marks')
    assert.deepEqual((await readdir(folder)).sort(), written.map((name) => `${name}.json`).sort())
    const secret = b4a.toString(decodeInvite(code), 'hex')
    for (const name of written) {
      const text = await readFile(join(folder, `${name}.json`), 'utf8')
      assert.equal(JSON.parse(text)['peersky-sealed'], 1, name)
      assert.equal(text.includes(secret), false, name)
    }
    assert.equal((await storage.get('meshes'))[0].secret, secret)
    await storage.put('other', { a: 1 })
    assert.equal(await storage.get('other'), null)
    assert.equal((await readdir(folder)).length, written.length)

    const second = phone({ storage: () => createSealedMeshStorage(folder) })
    const on = await second.client.enable({ enabled: true })
    assert.equal(on.id, status.id)
    const again = await until(async () => {
      const current = await second.client.status({})
      return current.models.length ? current : null
    }, { what: 'the desktop after a restart' })
    assert.deepEqual(again.meshes.map(({ id }) => id), [meshId])
    assert.equal((await readAll(second.client, (await second.client.chatStart({ messages: HI })).streamId)).text, 'Hello, phone')

    // A file this phone's key cannot open stops the start, and says why.
    await second.client.enable({ enabled: false })
    setLocalSealKey('7f'.repeat(32))
    const third = phone({ storage: () => createSealedMeshStorage(folder) })
    const locked = await third.client.enable({ enabled: true })
    assert.equal(locked.ok, false)
    assert.equal(locked.code, 'SEALED_FILE_LOCKED')
    assert.equal(third.client.enabled, false)
    setLocalSealKey('5e'.repeat(32))
  })

  it('finds devices on the local network through a discovery the network can replace', async () => {
    const made = []
    const where = { host: '192.168.1.20' }
    class FakeLAN extends EventEmitter {
      constructor (options) {
        super()
        Object.assign(this, options, { joined: new Set(), destroyed: false })
      }

      async ready () {}
      join (topic) { this.joined.add(b4a.toString(topic, 'hex')) }
      async leave (topic) { this.joined.delete(b4a.toString(topic, 'hex')) }
      async destroy () { this.destroyed = true }
    }
    const { client } = phone({
      lan: () => new MeshLAN({
        createLAN: (options) => {
          const lan = new FakeLAN(options)
          made.push(lan)
          return lan
        },
        localHost: () => where.host,
        logger: { warn () {} }
      }),
      backgroundGraceMs: 50
    })
    await client.enable({ enabled: true })
    assert.equal(made.length, 0)
    await client.join({ code })
    await until(() => made[0]?.joined.size === 1, { what: 'the mesh topic on the LAN' })
    const topic = [...made[0].joined][0]

    where.host = '10.0.0.7'
    await client.followNetwork()
    assert.equal(made.length, 2)
    assert.equal(made[0].destroyed, true)
    assert.equal(made[1].host, '10.0.0.7')
    assert.deepEqual([...made[1].joined], [topic])

    // Behind another app for a while: off the local network too, and on it
    // again once the app is back.
    client.setBackground(true)
    await until(() => client.offline, { what: 'the wait to pass' })
    await client.settled()
    assert.equal(made[1].destroyed, true)
    assert.equal(client.lan.available, false)
    client.setBackground(false)
    await client.settled()
    await until(() => made[2]?.joined.size === 1, { what: 'the mesh topic on the LAN again' })
    assert.deepEqual([...made[2].joined], [topic])

    // In no mesh, the phone is off the local network.
    await client.leave({ id: meshId })
    assert.equal(made[2].destroyed, true)
    assert.equal(client.lan.available, false)
    await client.enable({ enabled: false })
    assert.equal(client.lan, null)
    assert.equal(made.length, 3)
  })

  it('joins as many meshes as a hello can prove, and one it is in again at the limit', async () => {
    assert.equal(MAX_MESHES, 16)
    const { client } = phone({ maxMeshes: 2 })
    await client.enable({ enabled: true })
    const other = encodeInvite(randomBytes(32))
    assert.equal((await client.join({ code })).id, meshId)
    assert.equal((await client.join({ code: other })).ok, true)
    assert.equal((await client.join({ code: encodeInvite(randomBytes(32)) })).code, 'ERR_TOO_MANY_MESHES')
    const again = await client.join({ code: ` ${other.toUpperCase()}\n` })
    assert.equal(again.ok, true)
    assert.equal(again.id, (await client.status({})).meshes[1].id)
    assert.equal((await client.status({})).meshes.length, 2)
  })
})
