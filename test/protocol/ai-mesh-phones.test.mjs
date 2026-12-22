import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { after, before, describe, it } from 'node:test'
import createTestnet from 'hyperdht/testnet.js'
import { decodeInvite, encodeInvite, MemoryStorage, Mesh } from '@p2plabs/peer-llm'
import { createAIMeshClient } from '../../backend/ai/mesh.mjs'

// A mesh made on a phone (RPC_AI_CREATE, RPC_AI_INVITE): phones with no
// computer, one running a small model for the others, and a computer that
// joins with the phone's code, as PeerSky Desktop or the peer-llm command
// does. A local hyperdht testnet, and an app that streams scripted words
// instead of running llama.cpp.

const PORT = 25701
const GiB = 1024 ** 3
const MiB = 1024 ** 2
const MODEL_ID = 'c3'.repeat(32)
const HI = [{ role: 'user', content: 'Hi' }]

function phoneModel () {
  return { id: MODEL_ID, name: 'Gemma 3 270M', quant: 'Q4_K_M', bytes: 241 * MiB, arch: 'gemma3', layers: 8, ctx: 8192, kv: 8 * 1024, params: 268098176 }
}

function phonePlan () {
  const layers = 8
  return {
    arch: 'gemma3',
    name: 'Gemma 3 270M',
    quant: 'Q4_K_M',
    parameters: 268098176,
    contextLength: 8192,
    embeddingLength: 640,
    vocabSize: 1000,
    blockCount: layers,
    layerBytes: new Array(layers).fill(26 * MiB),
    inputBytes: 16 * MiB,
    outputBytes: 16 * MiB,
    otherBytes: 0,
    totalBytes: 241 * MiB,
    kvBytesPerToken: new Array(layers).fill(1024),
    complete: true,
    splitCount: 1,
    chatTemplate: true
  }
}

// The phone's model store (models.mjs) with one model downloaded.
class FakeStore extends EventEmitter {
  async ready () {}
  async loadPlans () {}
  list () { return [phoneModel()] }
  has (id) { return id === MODEL_ID }
  path (id) { return this.has(id) ? `/models/${id}/model.gguf` : null }
  plan (id) { return this.has(id) ? phonePlan() : null }
  downloads () { return [] }
  cancel () { return false }
  async remove () { return false }
  async close () {}
}

// The app's side of RPC_APP_AI_ENGINE (app/ai/ai-engine-host.ts): each run
// gives its words one read at a time. background(): PeerSky left the screen,
// and the app stops every run, as its host does.
function fakeApp (words = ['Hello ', 'from the phone'], wordMs = 10) {
  const calls = []
  const runs = new Map()
  const host = {
    async info () {
      return { available: true, build: 10256 }
    },
    async call (payload) {
      calls.push(payload)
      switch (payload.op) {
        case 'run':
          runs.set(payload.id, { sent: 0, model: payload.model })
          return { ok: true }
        case 'read': {
          const run = runs.get(payload.id)
          if (!run) return { ok: false, code: 'ERR_NOT_FOUND', error: 'No such run' }
          await new Promise((resolve) => setTimeout(resolve, wordMs))
          if (run.closed) return { ok: true, next: payload.from, done: true, error: { code: 'ERR_CLOSED', message: 'PeerSky went to the background' } }
          const word = words[run.sent] || ''
          run.sent++
          const done = run.sent >= words.length
          return {
            ok: true,
            started: true,
            loaded: { model: run.model.id, bytes: run.model.bytes },
            content: word,
            reasoning: '',
            next: payload.from + word.length,
            done,
            ...(done ? { result: { finish_reason: 'stop', usage: { prompt_tokens: 5, completion_tokens: words.length, total_tokens: 5 + words.length } } } : {})
          }
        }
        case 'stop':
        case 'release':
          return { ok: true }
        default:
          return { ok: false, code: 'ERR_BAD_REQUEST' }
      }
    }
  }
  return {
    host,
    calls,
    background () {
      for (const run of runs.values()) run.closed = true
    }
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

// A question from AI Chat, read to its end.
async function ask (client) {
  const started = await client.chatStart({ messages: HI })
  assert.equal(started.ok, true, started.error)
  let from = 0
  let text = ''
  for (;;) {
    const read = await client.chatRead({ streamId: started.streamId, from, waitMs: 5000 })
    assert.equal(read.ok, true, read.error)
    text += read.text
    from = read.next
    if (read.done) return { ...read, text }
  }
}

describe('a mesh made on a phone', () => {
  let testnet = null
  const clients = []
  const computers = []

  before(async () => {
    testnet = await createTestnet(8, { host: '127.0.0.1', port: PORT })
  })

  after(async () => {
    for (const client of clients) await client.close().catch(() => {})
    for (const computer of computers) await computer.close().catch(() => {})
    await testnet?.destroy()
  })

  // A phone, with a small model downloaded or none, as most phones are.
  function phone ({ model = false, platform = 'ios-arm64', words, wordMs, ...options } = {}) {
    const app = fakeApp(words, wordMs)
    const client = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: testnet.bootstrap,
      memory: () => ({ total: 6 * GiB, free: 2 * GiB }),
      platform: () => platform,
      ...(model && { models: () => new FakeStore(), engineHost: () => app.host }),
      changeDelayMs: 50,
      logger: { warn () {} },
      ...options
    })
    clients.push(client)
    return { client, app }
  }

  // Lending its model: AI on, on the screen, cool and charging, so nothing
  // holds it back.
  async function lender (name, options = {}) {
    const entry = phone({ model: true, ...options })
    const enabled = await entry.client.enable({ enabled: true, name })
    assert.equal(enabled.ok, true, enabled.error)
    assert.equal((await entry.client.configure({ device: { charging: true, thermal: 'nominal' } })).ok, true)
    assert.equal((await entry.client.status({})).local.lending, true)
    return { ...entry, id: enabled.id }
  }

  it('makes a mesh and shows its code only while AI is on', async () => {
    const { client } = phone()
    for (const [method, payload] of [['create', { name: 'Pocket' }], ['invite', { id: 'a'.repeat(64) }]]) {
      const reply = await client[method](payload)
      assert.equal(reply.ok, false, method)
      assert.equal(reply.code, 'ERR_AI_DISABLED', method)
    }
    assert.equal(client.mesh, null)
  })

  it('makes a mesh under a clean name, and gives its code again for Add a device', async () => {
    const { client } = phone()
    assert.equal((await client.enable({ enabled: true, name: 'Test iPhone' })).ok, true)
    const made = await client.create({ name: '  Pocket\u202e  mesh ' })
    assert.equal(made.ok, true, made.error)
    assert.equal(made.name, 'Pocket mesh')
    // The code goes as invite: a reply that failed says its error in code.
    assert.equal(made.code, undefined)
    assert.match(made.invite, /^aimesh1[a-z0-9]+$/)
    assert.equal(decodeInvite(made.invite).byteLength, 32)
    assert.deepEqual((await client.status({})).meshes.map((mesh) => [mesh.id, mesh.name]), [[made.id, 'Pocket mesh']])

    assert.deepEqual(await client.invite({ id: made.id }), { ok: true, invite: made.invite })
    assert.equal((await client.invite({})).code, 'ERR_BAD_REQUEST')
    assert.equal((await client.invite({ id: 'not a mesh' })).code, 'ERR_BAD_REQUEST')
    assert.equal((await client.invite({ id: 'b'.repeat(64) })).code, 'ERR_NOT_FOUND')
    // Another mesh gets a code of its own.
    const other = await client.create({ name: 'Work' })
    assert.notEqual(other.id, made.id)
    assert.notEqual(other.invite, made.invite)
  })

  it('makes no more meshes than the phone can be in', async () => {
    const { client } = phone({ maxMeshes: 2 })
    await client.enable({ enabled: true })
    assert.equal((await client.create({ name: 'One' })).ok, true)
    assert.equal((await client.join({ code: encodeInvite(randomBytes(32)) })).ok, true)
    const third = await client.create({ name: 'Three' })
    assert.equal(third.ok, false)
    assert.equal(third.code, 'ERR_TOO_MANY_MESHES')
    assert.equal(third.invite, undefined)
    assert.equal((await client.status({})).meshes.length, 2)
  })

  it('renames, leaves and joins again a mesh it made, with no code for it while out', async () => {
    const { client } = phone()
    await client.enable({ enabled: true })
    const made = await client.create({ name: 'Pocket' })
    assert.equal((await client.configure({ rename: { id: made.id, name: 'Travel' } })).ok, true)
    assert.equal((await client.status({})).meshes[0].name, 'Travel')
    assert.equal((await client.leave({ id: made.id })).ok, true)
    const status = await client.status({})
    assert.deepEqual([status.meshes.length, status.left.map((mesh) => mesh.id)], [0, [made.id]])
    assert.equal((await client.invite({ id: made.id })).code, 'ERR_NOT_FOUND')
    assert.equal((await client.join({ id: made.id })).ok, true)
    assert.deepEqual(await client.invite({ id: made.id }), { ok: true, invite: made.invite })
  })

  it('answers a phone\'s chat on the model of the phone that made the mesh, with no computer', async () => {
    const a = await lender('Test iPhone')
    const made = await a.client.create({ name: 'Pocket' })
    assert.equal(made.ok, true, made.error)
    await a.client.mesh.private.swarm.flush()

    const b = phone({ platform: 'android-arm64' })
    assert.equal((await b.client.enable({ enabled: true, name: 'Test Pixel' })).ok, true)
    // As Paste code or a scan hands it over: the code alone.
    const joined = await b.client.join({ code: made.invite })
    assert.equal(joined.ok, true, joined.error)
    assert.equal(joined.id, made.id)
    // The name given on the phone that made it reaches the one that joined.
    await until(async () => (await b.client.status({})).meshes[0]?.name === 'Pocket', { what: 'the mesh\'s name' })
    // B lists A as a phone that lends its model.
    const peer = await until(async () => (await b.client.status({})).peers.find((entry) => (
      entry.id === a.id && entry.app === 'peersky-mobile' && entry.roles?.delegate && entry.models.some((model) => model.id === MODEL_ID) && Number.isFinite(entry.rtt)
    )), { what: 'the other phone lending its model' })
    assert.equal(peer.name, 'Test iPhone')
    assert.deepEqual((await b.client.status({})).models.map((model) => model.id), [MODEL_ID])

    const answer = await ask(b.client)
    assert.equal(answer.text, 'Hello from the phone')
    assert.equal(answer.route.mode, 'delegate')
    assert.equal(answer.route.executor, a.id)
    assert.equal(a.app.calls.filter((call) => call.op === 'run').length, 1)
    // And A lists B under the mesh it made.
    await until(async () => (await a.client.status({})).peers.some((entry) => entry.name === 'Test Pixel'), { what: 'the phone that joined' })

    // AI off and on again on the phone that made it: still in its mesh, and
    // B finds it again.
    assert.equal((await a.client.enable({ enabled: false })).ok, true)
    await until(async () => !(await b.client.status({})).peers.some((entry) => entry.id === a.id), { what: 'the phone to go' })
    assert.equal((await a.client.enable({ enabled: true, name: 'Test iPhone' })).ok, true)
    assert.deepEqual((await a.client.status({})).meshes.map((mesh) => [mesh.id, mesh.name]), [[made.id, 'Pocket']])
    await until(async () => (await b.client.status({})).peers.some((entry) => entry.id === a.id && entry.roles?.delegate && Number.isFinite(entry.rtt)), { what: 'the phone back' })
    assert.equal((await ask(b.client)).route.executor, a.id)

    // B leaves: A lists it no more, and keeps its mesh.
    assert.equal((await b.client.leave({ id: made.id })).ok, true)
    await until(async () => !(await a.client.status({})).peers.some((entry) => entry.name === 'Test Pixel'), { what: 'the phone that left to go' })
    assert.deepEqual((await a.client.status({})).meshes.map((mesh) => mesh.id), [made.id])
  })

  it('tells the other phone when the one running its answer leaves the screen', async () => {
    const a = await lender('Away iPhone', { words: new Array(40).fill('word '), wordMs: 50 })
    const made = await a.client.create({ name: 'Away' })
    await a.client.mesh.private.swarm.flush()
    const b = phone({ platform: 'android-arm64' })
    assert.equal((await b.client.enable({ enabled: true, name: 'Waiting Pixel' })).ok, true)
    assert.equal((await b.client.join({ code: made.invite })).ok, true)
    await until(async () => (await b.client.status({})).peers.some((entry) => entry.id === a.id && entry.roles?.delegate && Number.isFinite(entry.rtt)), { what: 'the phone lending' })

    const started = await b.client.chatStart({ messages: HI })
    assert.equal(started.ok, true, started.error)
    let from = 0
    for (;;) {
      const read = await b.client.chatRead({ streamId: started.streamId, from, waitMs: 5000 })
      from = read.next
      if (from > 0) break
    }
    // PeerSky leaves the screen on A: lending stops at once, and the app
    // stops the answer it was running.
    a.client.setBackground(true)
    a.app.background()
    let read
    do {
      read = await b.client.chatRead({ streamId: started.streamId, from, waitMs: 5000 })
      from = read.next
    } while (!read.done)
    assert.equal(read.error?.code, 'ERR_CLOSED')
    // B lists A as not lending, at once, with its model: its row says "Not
    // lending its models right now" until it goes offline.
    const away = await until(async () => (await b.client.status({})).peers.find((entry) => entry.id === a.id && !entry.roles?.delegate), { what: 'the phone to stop lending' })
    assert.deepEqual(away.models.map((model) => model.id), [MODEL_ID])
    a.client.setBackground(false)
    await until(async () => (await b.client.status({})).peers.some((entry) => entry.id === a.id && entry.roles?.delegate), { what: 'the phone lending again' })
  })

  it('pools what two phones remember, with no computer', async () => {
    const note = { text: 'Packed the tent and two sleeping bags for Goa', role: 'user', app: 'ai-chat', at: Date.UTC(2026, 11, 20, 9, 30) }
    const a = phone({ memorySearch: async () => [note] })
    const b = phone({ platform: 'android-arm64', memorySearch: async () => [] })
    assert.equal((await a.client.enable({ enabled: true, name: 'Memory iPhone' })).ok, true)
    assert.equal((await b.client.enable({ enabled: true, name: 'Memory Pixel' })).ok, true)
    const made = await a.client.create({ name: 'Notes' })
    await a.client.mesh.private.swarm.flush()
    assert.equal((await b.client.join({ code: made.invite })).ok, true)
    // Share memory with my meshes, on both.
    for (const { client } of [a, b]) assert.equal((await client.configure({ settings: { shareMemory: true } })).ok, true)
    await until(async () => (await b.client.status({})).peers.some((entry) => entry.name === 'Memory iPhone' && entry.meshMemory === true), { what: 'the other phone in the pool' })
    const reply = await b.client.meshMemory({ question: 'What did I pack for Goa?' })
    assert.equal(reply.ok, true, reply.error)
    assert.deepEqual(reply.items.map((item) => [item.text, item.device.name]), [[note.text, 'Memory iPhone']])
  })

  it('takes in a computer with the phone\'s code, as PeerSky Desktop or peer-llm joins', async () => {
    const a = await lender('Test iPad')
    const made = await a.client.create({ name: 'Travel kit' })
    assert.equal(made.ok, true, made.error)
    await a.client.mesh.private.swarm.flush()

    const computer = new Mesh({ storage: new MemoryStorage(), name: 'Test Laptop', app: 'peer-llm', bootstrap: testnet.bootstrap })
    computers.push(computer)
    await computer.ready()
    assert.equal((await computer.join(made.invite)).id, made.id)
    await until(() => computer.meshes()[0]?.name === 'Travel kit', { what: 'the mesh\'s name on the computer' })
    const peer = await until(() => computer.peers().find((entry) => (
      entry.id === a.id && entry.roles?.delegate && entry.models.length > 0 && Number.isFinite(entry.rtt)
    )), { what: 'the phone lending its model to the computer' })

    let text = ''
    let route = null
    const events = computer.chat({ model: { id: MODEL_ID }, body: { messages: HI } })
    for (;;) {
      const { value, done } = await events.next()
      if (done) {
        route = value.route
        break
      }
      if (typeof value?.delta?.content === 'string') text += value.delta.content
    }
    assert.equal(text, 'Hello from the phone')
    assert.equal(route.executor, peer.id)
    await until(async () => (await a.client.status({})).peers.some((entry) => entry.name === 'Test Laptop' && entry.app === 'peer-llm'), { what: 'the computer on the phone' })
  })

  // A phone behind a second router can reach the computer, and the computer
  // cannot reach the phone. With the code taken after the Mesh's own first
  // looks, the phone said No other device yet for 10 minutes.
  it('finds a computer that took its code and cannot reach the phone', async () => {
    const { client } = phone({ lookAgainMs: [60] })
    assert.equal((await client.enable({ enabled: true, name: 'Test Pixel' })).ok, true)
    client.mesh.lookAgain = []
    const made = await client.create({ name: 'Kitchen' })
    assert.equal(made.ok, true, made.error)
    await client.mesh.private.swarm.flush()

    const computer = new Mesh({ storage: new MemoryStorage(), name: 'Test Desktop', app: 'peer-llm', bootstrap: testnet.bootstrap })
    computers.push(computer)
    await computer.ready()
    // In a mesh of its own, so it is on the network, and it dials nobody.
    await computer.create('Office')
    computer.private.swarm.maxClientConnections = 0
    await computer.join(made.invite)
    await until(async () => (await client.status({})).peers.some((entry) => entry.name === 'Test Desktop'), { what: 'the computer on the phone' })
    await until(() => computer.meshes().some((mesh) => mesh.name === 'Kitchen'), { what: 'the mesh\'s name on the computer' })
  })

  it('looks for a new device for a while after its code was shown, while PeerSky is in front', async () => {
    const { client } = phone({ lookAgainMs: [40], newDeviceMs: 600 })
    assert.equal((await client.enable({ enabled: true, name: 'Test iPhone' })).ok, true)
    const made = await client.create({ name: 'Garden' })
    // Each look asks the swarm for its topics, to look each one up again.
    let looks = 0
    const swarm = client.mesh.private.swarm
    const topics = swarm.topics.bind(swarm)
    swarm.topics = () => {
      looks++
      return topics()
    }
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const quiet = async (what) => {
      await pause(120)
      const before = looks
      await pause(250)
      assert.equal(looks, before, what)
    }
    await until(() => looks >= 2, { what: 'the phone looking' })
    client.setBackground(true)
    await quiet('behind another app')
    client.setBackground(false)
    await pause(700)
    await quiet('once the while is over')

    const over = looks
    assert.equal((await client.invite({ id: made.id })).ok, true)
    await until(() => looks > over, { what: 'the phone looking again for Add a device' })
    assert.equal((await client.leave({ id: made.id })).ok, true)
    await quiet('out of the mesh')
  })
})
