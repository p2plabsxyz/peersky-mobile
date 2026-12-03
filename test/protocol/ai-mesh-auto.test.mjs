import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { after, before, describe, it } from 'node:test'
import createTestnet from 'hyperdht/testnet.js'
import { MemoryStorage, Mesh } from '@p2plabs/peer-llm'
import { AUTO_MODEL, createAIMeshClient } from '../../backend/ai/mesh.mjs'

// Model 'auto' and answers carried on by another device, as the phone runs
// them: the backend's own client against two real desktop Meshes on a local
// hyperdht testnet, with engines that stream scripted tokens instead of
// running a model.

const PORT = 25401
const GiB = 1024 ** 3
const MiB = 1024 ** 2
const HI = [{ role: 'user', content: 'Hi' }]
const HARD = [{ role: 'user', content: 'Prove that there are infinitely many primes, step by step.' }]
// What every run says, a token at a time.
const ANSWER = ['Hello', ', ', 'phone', '.']

function fakeModel (name, quant, layers, layerBytes) {
  const id = createHash('sha256').update(`${name}/${quant}`).digest('hex')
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

// About 0.5, 7 and 14 billion parameters by their size: the first three of
// the SDK's tiers.
const SMALL = fakeModel('Qwen3.5-0.8B', 'Q4_0', 8, 32 * MiB)
const LARGE = fakeModel('Qwen3-8B', 'Q4_K_M', 16, 256 * MiB)
const LARGER = fakeModel('Qwen3-14B', 'Q4_K_M', 32, 256 * MiB)

function stopped () {
  return Object.assign(new Error('Stopped'), { code: 'ERR_ABORTED' })
}

// A desktop's engine. A run whose chat ends with the assistant's answer so
// far goes on from there, as llama.cpp's assistant prefill does. failAfter
// makes the next run crash after that many tokens, the way llama-server
// does when it dies.
class Engine extends EventEmitter {
  constructor (models, { compute }) {
    super()
    this.list = models
    this.compute = compute
    this.runs = []
    this.failAfter = null
  }

  info () {
    return { name: 'llama.cpp', build: 12063, rpc: '8.0.1' }
  }

  async capabilities () {
    const memory = this.compute >= 500 ? 32 * GiB : 16 * GiB
    return {
      platform: 'darwin-arm64',
      memory: { total: memory, free: memory - 4 * GiB, usable: memory - 4 * GiB, unified: true },
      devices: [{ kind: 'gpu', api: 'metal', name: 'Apple M5', memory, free: memory - 4 * GiB }],
      compute: this.compute,
      load: { utilization: 0, active: 0, queued: 0 }
    }
  }

  models () {
    return this.list.map(({ plan, ...model }) => ({ ...model }))
  }

  modelPlan (id) {
    return this.list.find((model) => model.id === id)?.plan || null
  }

  async * run (modelId, { body }, { signal } = {}) {
    const run = { modelId, body, crashed: false }
    this.runs.push(run)
    const failAfter = this.failAfter
    this.failAfter = null
    const last = body.messages?.at(-1)
    const prefix = last?.role === 'assistant' && typeof last.content === 'string' ? last.content : ''
    let from = 0
    while (from < ANSWER.length && ANSWER.slice(0, from).join('') !== prefix) from++
    const tokens = ANSWER.slice(from)
    yield { delta: { role: 'assistant' } }
    for (const [n, content] of tokens.entries()) {
      if (failAfter === n) {
        run.crashed = true
        throw Object.assign(new Error('llama-server stopped'), { code: 'ERR_ENGINE_CRASHED' })
      }
      if (signal?.aborted) throw stopped()
      yield { delta: { content } }
    }
    return {
      done: true,
      finish_reason: 'stop',
      usage: { prompt_tokens: 3, completion_tokens: tokens.length },
      timings: { predicted_n: tokens.length, predicted_ms: 10, predicted_per_second: 100 }
    }
  }

  release () {}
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

describe('the phone with model auto and two desktops', () => {
  let testnet = null
  let code = ''
  const desktops = []
  let studio = null
  let laptop = null
  let client = null

  before(async () => {
    testnet = await createTestnet(8, { host: '127.0.0.1', port: PORT })
    // Studio is the faster of the two, so a small model runs there first.
    for (const [name, models, compute] of [['Studio Mac', [SMALL, LARGE], 300], ['Laptop', [SMALL], 100]]) {
      const engine = new Engine(models, { compute })
      const mesh = new Mesh({ storage: new MemoryStorage(), name, app: 'peersky-desktop', engine, bootstrap: testnet.bootstrap, limits: { maxConcurrent: 8 } })
      await mesh.ready()
      desktops.push({ name, mesh, engine })
    }
    ;[studio, laptop] = desktops
    code = (await studio.mesh.create('Home')).code
    await laptop.mesh.join(code)
    // The desktops announce before the phone looks them up.
    for (const { mesh } of desktops) await mesh.private.swarm.flush()
    client = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: testnet.bootstrap,
      memory: () => ({ total: 6 * GiB, free: 2 * GiB }),
      platform: () => 'ios-arm64',
      changeDelayMs: 50,
      logger: { warn () {} }
    })
    assert.equal((await client.enable({ enabled: true, name: 'Test iPhone' })).ok, true)
    assert.equal((await client.join({ code })).ok, true)
    await until(async () => {
      const status = await client.status({})
      return status.models.length === 2 && status.models.find((m) => m.id === SMALL.id)?.peers.length === 2
    }, { what: 'both desktops and their models' })
  })

  after(async () => {
    await client?.close().catch(() => {})
    for (const { mesh } of desktops) await mesh.close()
    await testnet?.destroy()
  })

  async function readAll (streamId) {
    let from = 0
    let text = ''
    for (;;) {
      const read = await client.chatRead({ streamId, from, waitMs: 5000 })
      assert.equal(read.ok, true, read.error)
      text += read.text
      from = read.next
      if (read.done) return { ...read, text }
    }
  }

  it('asks the mesh for model auto when the app names none, which picks a model by the question', async () => {
    assert.equal(AUTO_MODEL, 'auto')
    const runs = () => desktops.flatMap(({ engine }) => engine.runs)
    const before = runs().length

    // A greeting: the small model, on the faster desktop.
    const easy = await client.chatStart({ messages: HI })
    assert.equal(easy.ok, true, JSON.stringify(easy))
    // With its size, which tells the web search a small model.
    assert.deepEqual(easy.model, { id: SMALL.id, name: 'Qwen3.5-0.8B', alias: 'qwen3.5-0.8b:q4_0', bytes: SMALL.bytes })
    const easyRead = await readAll(easy.streamId)
    assert.equal(easyRead.text, 'Hello, phone.')
    assert.equal(easyRead.route.executor, studio.mesh.id)
    assert.equal(easyRead.route.choice.model.id, SMALL.id)
    assert.equal(easyRead.route.choice.level, 1)
    assert.equal('recovered' in easyRead, false)

    // A proof: the largest model the mesh has, since none is as large as it asks.
    const hard = await client.chatStart({ messages: HARD })
    assert.equal(hard.ok, true, JSON.stringify(hard))
    assert.equal(hard.model.id, LARGE.id)
    const hardRead = await readAll(hard.streamId)
    assert.equal(hardRead.text, 'Hello, phone.')
    assert.equal(hardRead.route.choice.model.id, LARGE.id)
    assert.equal(hardRead.route.choice.model.name, 'Qwen3-8B')
    assert.equal(hardRead.route.choice.level, 4)
    assert.ok(hardRead.route.choice.reasons.includes('proof'), hardRead.route.choice.reasons.join(', '))

    // The same as 'auto' named outright, and a model named keeps its meaning.
    const named = await client.chatStart({ messages: HARD, model: 'Auto' })
    assert.equal(named.model.id, LARGE.id)
    await readAll(named.streamId)
    const small = await client.chatStart({ messages: HARD, model: 'qwen3.5-0.8b:q4_0' })
    assert.equal(small.model.id, SMALL.id)
    assert.equal('choice' in (await readAll(small.streamId)).route, false)

    assert.deepEqual(runs().slice(before).map((run) => run.modelId), [SMALL.id, LARGE.id, LARGE.id, SMALL.id])
  })

  // A desktop says what it runs before the first round trip to it is
  // measured, and no plan goes to a device without one. A model 'auto' plan
  // made in that moment would pass over the model it brings, though another
  // model can run the question.
  it('waits a moment for a desktop that just came, whose model may suit the question better', async (t) => {
    const engine = new Engine([LARGER], { compute: 500 })
    const mesh = new Mesh({ storage: new MemoryStorage(), name: 'Workstation', app: 'peersky-desktop', engine, bootstrap: testnet.bootstrap })
    await mesh.ready()
    desktops.push({ name: 'Workstation', mesh, engine })
    await mesh.join(code)
    await mesh.private.swarm.flush()
    await until(() => client.mesh.models().some((model) => model.id === LARGER.id), { what: 'the new desktop\'s model' })
    // On 127.0.0.1 the first pong comes back before the advert, so the
    // connection is made to look as it does over the internet in that moment:
    // nothing measured yet, and the measure in 300 ms.
    const connection = client.mesh.private.manager.peers.get(mesh.id)?.connection
    if (!connection || !Array.isArray(connection.samples)) {
      t.skip('the SDK keeps its round trips some other way')
      return
    }
    const measured = { rtt: connection.rtt, samples: connection.samples }
    connection.rtt = null
    connection.samples = []
    const pong = setTimeout(() => Object.assign(connection, measured), 300)
    t.after(() => clearTimeout(pong))
    assert.equal(client.mesh.plan({ model: AUTO_MODEL, messages: HARD }).model.id, LARGE.id)
    const started = await client.chatStart({ messages: HARD })
    assert.equal(started.ok, true, JSON.stringify(started))
    assert.equal(started.model.id, LARGER.id)
    const read = await readAll(started.streamId)
    assert.equal(read.route.executor, mesh.id)
    assert.equal(read.route.choice.model.id, LARGER.id)
    await mesh.leave(mesh.meshes()[0].id)
  })

  it('reads one whole answer when the desktop running it fails partway, and says where it went on', async () => {
    const studioRuns = studio.engine.runs.length
    const laptopRuns = laptop.engine.runs.length
    // The phone picks the desktop for the small model by the speed it saw
    // from each one: a run's time on the clock over its tokens. The greeting
    // in the first test ran on Studio, so Studio's speed is however busy this
    // computer was then, and the Laptop, which ran nothing, is rated by its
    // compute, about 3 ms a token. In the whole suite those four tokens often
    // took longer than that, the plan picked the Laptop, the answer finished
    // there with nothing broken, and recovered was missing. Both speeds are
    // set, Studio well ahead, so Studio is picked every time, in any order
    // and on any machine.
    assert.ok(client.mesh.observed instanceof Map, 'the SDK keeps the speeds it saw in mesh.observed')
    client.mesh.observed.set(`${studio.mesh.id}:${SMALL.id}`, 1)
    client.mesh.observed.set(`${laptop.mesh.id}:${SMALL.id}`, 50)
    assert.equal(client.mesh.plan({ model: AUTO_MODEL, messages: HI }).executor, studio.mesh.id)
    // Studio's llama-server dies after the first token.
    studio.engine.failAfter = 1
    const started = await client.chatStart({ messages: HI })
    assert.equal(started.ok, true, JSON.stringify(started))
    const read = await readAll(started.streamId)
    assert.equal(read.error, null)
    // Every token once, in order.
    assert.equal(read.text, 'Hello, phone.')
    assert.deepEqual(read.recovered, [{
      from: studio.mesh.id,
      fromName: 'Studio Mac',
      to: laptop.mesh.id,
      toName: 'Laptop',
      afterTokens: 1,
      code: 'ERR_ENGINE_CRASHED'
    }])
    // The route at the end is the device that finished, with the move and the pick.
    assert.equal(read.route.executor, laptop.mesh.id)
    assert.equal(read.route.recovered.length, 1)
    assert.equal(read.route.choice.model.id, SMALL.id)
    assert.equal(read.usage.completion_tokens, 4)

    const failed = studio.engine.runs.slice(studioRuns)
    assert.equal(failed.length, 1)
    assert.equal(failed[0].crashed, true)
    // The Laptop got the chat with the answer so far at its end, and what is
    // left of the length.
    const [carried] = laptop.engine.runs.slice(laptopRuns)
    assert.deepEqual(carried.body.messages, [...HI, { role: 'assistant', content: 'Hello' }])
    assert.equal(carried.body.max_tokens, failed[0].body.max_tokens - 1)
    assert.equal(carried.modelId, SMALL.id)
  })
})
