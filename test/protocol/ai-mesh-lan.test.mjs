import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { describe, it } from 'node:test'
import HyperDHTmDNS from '@p2plabs/hyperdht-mdns'
import createTestnet from 'hyperdht/testnet.js'
import { MemoryStorage, Mesh } from '@p2plabs/peer-llm'
import { MeshLAN } from '../../backend/ai/lan.mjs'
import { createAIMeshClient } from '../../backend/ai/mesh.mjs'

// The AI mesh's LAN discovery, against stand-ins for hyperdht-mdns: what the
// Mesh sees stays one object while the instance under it is made again on
// each network.

class FakeLAN extends EventEmitter {
  constructor ({ host, port, failure = null }) {
    super()
    this.host = host
    this.port = port
    this.failure = failure
    this.joined = new Map()
    this.destroyed = false
  }

  async ready () {
    if (this.failure) throw this.failure
  }

  join (topic, opts) {
    if (this.destroyed) throw new Error('Swarm destroyed')
    this.joined.set(topic.toString('hex'), opts)
    return { flushed: async () => {} }
  }

  async leave (topic) {
    this.joined.delete(topic.toString('hex'))
  }

  async destroy () {
    this.destroyed = true
  }
}

function network ({ host = '192.168.1.20', failures = [] } = {}) {
  const made = []
  const warnings = []
  const where = { host }
  let port = 49811
  const relay = new MeshLAN({
    createLAN: (options) => {
      const lan = new FakeLAN({ ...options, failure: failures.shift() || null })
      made.push(lan)
      return lan
    },
    localHost: () => where.host,
    pickPort: () => port++,
    logger: { warn: (message) => warnings.push(message) }
  })
  return { relay, made, where, warnings }
}

const topic = (n) => Buffer.alloc(32, n)
const hex = (n) => topic(n).toString('hex')

async function started (relay) {
  for (let i = 0; i < 100 && relay.starting; i++) await relay.starting
}

describe('the AI mesh on the local network', () => {
  it('starts nothing until a mesh is joined, then joins every topic on the phone\'s address', async () => {
    const { relay, made } = network()
    assert.equal(made.length, 0)
    assert.equal(relay.available, false)
    assert.equal(relay.host, null)
    // It carries the mesh alone: the Mesh may close its sockets.
    assert.equal(relay.closeSockets, true)

    relay.join(topic(1), { server: true, client: true })
    relay.join(topic(1), { server: true, client: true })
    await started(relay)
    assert.equal(made.length, 1)
    assert.equal(relay.available, true)
    assert.equal(relay.host, '192.168.1.20')
    assert.equal(made[0].port, 49811)
    assert.deepEqual([...made[0].joined], [[hex(1), { server: true, client: true }]])

    relay.join(topic(2), { server: true, client: true })
    assert.deepEqual([...made[0].joined.keys()], [hex(1), hex(2)])
    await relay.destroy()
  })

  it('hands on every connection, and warnings and errors as warnings', async () => {
    const { relay, made } = network()
    const connections = []
    const warnings = []
    relay.on('connection', (socket, info) => connections.push([socket, info]))
    relay.on('warning', (error) => warnings.push(error.message))
    relay.join(topic(1))
    await started(relay)

    const socket = { id: 'socket' }
    made[0].emit('connection', socket, { lan: true, ephemeral: true })
    assert.deepEqual(connections, [[socket, { lan: true, ephemeral: true }]])
    made[0].emit('warning', new Error('mDNS hiccup'))
    made[0].emit('error', new Error('ERR_LAN_INTERFACE_CHANGED'))
    assert.deepEqual(warnings, ['mDNS hiccup', 'ERR_LAN_INTERFACE_CHANGED'])
    await relay.destroy()
  })

  it('moves to the new address after a network change and joins every topic there again', async () => {
    const { relay, made, where } = network()
    const connections = []
    relay.on('connection', (socket) => connections.push(socket))
    relay.join(topic(1), { server: true, client: true })
    relay.join(topic(2), { server: true, client: true })
    await started(relay)

    // The same address: nothing to do.
    await relay.follow()
    assert.equal(made.length, 1)

    where.host = '10.0.0.7'
    await relay.follow()
    assert.equal(made.length, 2)
    assert.equal(made[0].destroyed, true)
    assert.equal(made[1].host, '10.0.0.7')
    assert.equal(relay.host, '10.0.0.7')
    assert.deepEqual([...made[1].joined.keys()], [hex(1), hex(2)])
    // The old instance is not heard from again.
    made[0].emit('connection', { id: 'old' })
    made[1].emit('connection', { id: 'new' })
    assert.deepEqual(connections, [{ id: 'new' }])

    // No address at all, as in airplane mode: it stays as it is.
    where.host = null
    await relay.follow()
    assert.equal(made.length, 2)
    assert.equal(made[1].destroyed, false)
    await relay.destroy()
    assert.equal(made[1].destroyed, true)
  })

  it('leaves a topic for good, and the local network with the last one', async () => {
    const { relay, made, where } = network()
    relay.join(topic(1))
    relay.join(topic(2))
    await started(relay)
    await relay.leave(topic(1))
    assert.deepEqual([...made[0].joined.keys()], [hex(2)])
    where.host = '10.0.0.8'
    await relay.follow()
    assert.deepEqual([...made[1].joined.keys()], [hex(2)])

    // With every topic left the phone is off the local network, and there
    // is nothing to follow.
    await relay.leave(topic(2))
    assert.equal(made[1].destroyed, true)
    assert.equal(relay.available, false)
    where.host = '10.0.0.9'
    await relay.follow()
    assert.equal(made.length, 2)

    // The next mesh joined starts it again.
    relay.join(topic(3))
    await started(relay)
    assert.equal(made.length, 3)
    assert.equal(made[2].host, '10.0.0.9')
    assert.deepEqual([...made[2].joined.keys()], [hex(3)])
    await relay.destroy()
  })

  it('tries another port when one is taken, and gives up on anything else', async () => {
    const taken = network({ failures: [new Error('LAN DHT port 49811 is already in use. Choose a different fixed port.')] })
    taken.relay.join(topic(1))
    await started(taken.relay)
    assert.equal(taken.made.length, 2)
    assert.equal(taken.made[0].destroyed, true)
    assert.equal(taken.made[1].port, 49812)
    assert.equal(taken.relay.available, true)
    await taken.relay.destroy()

    const refused = network({ failures: [new Error('Operation not permitted')] })
    refused.relay.join(topic(1))
    await started(refused.relay)
    assert.equal(refused.made.length, 1)
    assert.equal(refused.relay.available, false)
    assert.match(refused.warnings.join('\n'), /Local discovery unavailable: Operation not permitted/)
    // The next network refresh tries again.
    await refused.relay.follow()
    assert.equal(refused.made.length, 2)
    assert.equal(refused.relay.available, true)
    assert.deepEqual([...refused.made[1].joined.keys()], [hex(1)])
    await refused.relay.destroy()
  })

  it('waits for a network, and starts once there is one', async () => {
    const { relay, made, where } = network({ host: null })
    relay.join(topic(1))
    await started(relay)
    assert.equal(made.length, 0)
    where.host = '192.168.1.5'
    await relay.follow()
    assert.equal(made.length, 1)
    assert.deepEqual([...made[0].joined.keys()], [hex(1)])
    await relay.destroy()
  })

  it('closes for good, even while it is starting', async () => {
    const { relay, made } = network()
    relay.join(topic(1))
    const destroying = relay.destroy()
    await destroying
    assert.equal(made.length, 1)
    assert.equal(made[0].destroyed, true)
    assert.equal(relay.available, false)
    relay.join(topic(2))
    await relay.follow()
    assert.equal(made.length, 1)
    assert.equal(relay.topics.size, 0)
  })
})

// mDNS inside one process: every adapter hears what the others advertise,
// from 127.0.0.1, as multicast would carry it on a real network.
function memoryMDNS () {
  const records = new Set()
  const browsers = new Set()
  const service = (record) => ({
    name: record.name,
    port: record.port,
    txt: record.txt,
    addresses: [record.address],
    referer: { address: record.address, port: 5353 }
  })
  return () => ({
    async advertise (record) {
      records.add(record)
      for (const handlers of browsers) handlers.onService(service(record))
      return {
        async stop () {
          records.delete(record)
          for (const handlers of browsers) handlers.onServiceDown?.(service(record))
        }
      }
    },
    async browse (query, handlers) {
      browsers.add(handlers)
      for (const record of records) handlers.onService(service(record))
      return {
        query () {
          for (const record of records) handlers.onService(service(record))
        },
        async stop () {
          browsers.delete(handlers)
        }
      }
    }
  })
}

const GiB = 1024 ** 3

function desktopEngine () {
  const layers = 4
  const layerBytes = 16 * 1024 * 1024
  const id = createHash('sha256').update('lan-model').digest('hex')
  const plan = {
    arch: 'llama',
    name: 'Lan-1B',
    quant: 'Q4_0',
    parameters: 0,
    contextLength: 4096,
    embeddingLength: 512,
    vocabSize: 1000,
    blockCount: layers,
    layerBytes: new Array(layers).fill(layerBytes),
    inputBytes: 0,
    outputBytes: 0,
    otherBytes: 0,
    totalBytes: layers * layerBytes,
    kvBytesPerToken: new Array(layers).fill(128),
    complete: true,
    splitCount: 1,
    chatTemplate: true
  }
  return {
    info: () => ({ name: 'llama.cpp', build: 12063, rpc: '8.0.1' }),
    capabilities: async () => ({
      platform: 'darwin-arm64',
      memory: { total: 8 * GiB, free: 6 * GiB, usable: 6 * GiB, unified: true },
      devices: [{ kind: 'gpu', api: 'metal', name: 'Apple M5', memory: 8 * GiB, free: 6 * GiB }],
      compute: 150,
      load: { utilization: 0, active: 0, queued: 0 }
    }),
    models: () => [{ id, name: 'Lan-1B', bytes: plan.totalBytes, layers, arch: 'llama', quant: 'Q4_0', ctx: 4096, kv: 512 }],
    modelPlan: () => plan,
    async * run () {
      yield { delta: { content: 'Over ' } }
      yield { delta: { content: 'Wi-Fi' } }
      return { done: true, finish_reason: 'stop', usage: { prompt_tokens: 2, completion_tokens: 2 } }
    },
    release () {}
  }
}

async function until (check, { timeout = 30000, every = 50, what = 'condition' } = {}) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, every))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

describe('the AI mesh on a real LAN DHT', () => {
  it('finds the desktop over the local network alone, and chats with it there', { timeout: 90000 }, async (t) => {
    // Two separate internets: the phone and the desktop can only meet on
    // the LAN.
    const internetA = await createTestnet(8, { host: '127.0.0.1', port: 25301 })
    const internetB = await createTestnet(8, { host: '127.0.0.1', port: 25302 })
    const mdns = memoryMDNS()
    const closers = []
    t.after(async () => {
      for (const close of closers.reverse()) await close().catch(() => {})
      await internetA.destroy()
      await internetB.destroy()
    })

    const desktop = new Mesh({
      storage: new MemoryStorage(),
      name: 'Studio Mac',
      app: 'peersky-desktop',
      engine: desktopEngine(),
      bootstrap: internetA.bootstrap,
      lan: { host: '127.0.0.1', port: 25311, allowLoopback: true, adapter: mdns() }
    })
    closers.push(() => desktop.close())
    await desktop.ready()
    const { code } = await desktop.create('Home')

    const lans = []
    const phone = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: internetB.bootstrap,
      lan: () => new MeshLAN({
        createLAN: (options) => {
          const lan = new HyperDHTmDNS({ ...options, allowLoopback: true, adapter: mdns() })
          lans.push(lan)
          return lan
        },
        localHost: () => '127.0.0.1',
        pickPort: () => 25312,
        logger: { warn () {} }
      }),
      memory: () => ({ total: 4 * GiB, free: GiB }),
      platform: () => 'android-arm64',
      logger: { warn () {} }
    })
    closers.push(() => phone.close())
    assert.equal((await phone.enable({ enabled: true, name: 'Test Pixel' })).ok, true)
    assert.equal(lans.length, 0)
    assert.equal((await phone.join({ code })).ok, true)

    const status = await until(async () => {
      const current = await phone.status({})
      return current.models.length > 0 ? current : null
    }, { what: 'the desktop over the LAN' })
    const [peer] = status.peers
    assert.equal(peer.name, 'Studio Mac')
    assert.equal(peer.lan, true)
    assert.equal(lans.length, 1)
    assert.equal(lans[0].port, 25312)
    await until(() => desktop.peers().find((p) => p.id === status.id)?.lan === true, { what: 'the desktop to see the phone on the LAN' })

    const started = await phone.chatStart({ messages: [{ role: 'user', content: 'Hi' }] })
    assert.equal(started.ok, true)
    let from = 0
    let text = ''
    let read
    do {
      read = await phone.chatRead({ streamId: started.streamId, from, waitMs: 5000 })
      assert.equal(read.ok, true)
      text += read.text
      from = read.next
    } while (!read.done)
    assert.equal(read.error, null)
    assert.equal(text, 'Over Wi-Fi')
    assert.equal(read.route.executorName, 'Studio Mac')

    // The same address after a refresh: the LAN instance stays.
    await phone.followNetwork()
    assert.equal(lans.length, 1)
    assert.equal(lans[0].destroyed, false)

    // AI off: the phone's LAN instance goes with the mesh.
    await phone.enable({ enabled: false })
    assert.equal(lans[0].destroyed, true)
    await until(() => !desktop.peers().some((p) => p.id === status.id), { what: 'the desktop to drop the phone' })
  })
})
