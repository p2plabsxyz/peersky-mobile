import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { test } from 'node:test'

import {
  refreshHyperRuntimeNetwork,
  restartHyperRuntimeNetwork,
  watchHyperRuntimeWake
} from '../../backend/hyper/network-refresh.mjs'
import { followNetworkChange, resetLANDiscovery, startLANDiscovery } from '../../backend/hyper/lan-discovery.mjs'

// After an iPhone slept with PeerChat open, every peer showed as offline until
// PeerSky was restarted. iOS stops an app a little while after it leaves the
// screen and can take its sockets back meanwhile. Coming back, the app only
// asked the swarm to resume, which does nothing to a swarm that was never
// suspended, and to look its topics up again over sockets that could no
// longer send or hear anything. Now the DHT saying it slept starts the
// network over on new sockets.

const require = createRequire(import.meta.url)
const read = (file) => readFile(new URL(`../../${file}`, import.meta.url), 'utf8')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function fakeSwarm (events, name, { hang = false, failResume = null } = {}) {
  return {
    destroyed: false,
    suspend: () => {
      events.push(`${name} suspend`)
      return hang ? new Promise(() => {}) : Promise.resolve()
    },
    resume: async () => {
      events.push(`${name} resume`)
      if (failResume) throw failResume
    }
  }
}

test('a restart suspends the internet and local network swarms, then resumes them', async () => {
  const events = []
  const runtime = { swarm: fakeSwarm(events, 'internet'), localSwarm: fakeSwarm(events, 'lan') }
  const result = await restartHyperRuntimeNetwork(runtime)
  assert.deepEqual(result, { restarted: 2, timedOut: false })
  assert.deepEqual(events, ['internet suspend', 'lan suspend', 'internet resume', 'lan resume'])
})

test('a restart is not held up by a suspend that never ends, nor stopped by a resume that fails', async (t) => {
  const events = []
  const warn = t.mock.method(console, 'warn', () => {})
  const runtime = {
    swarm: fakeSwarm(events, 'internet', { hang: true }),
    localSwarm: fakeSwarm(events, 'lan', { failResume: new Error('The LAN interface changed') })
  }
  const result = await restartHyperRuntimeNetwork(runtime, { timeoutMs: 20 })
  assert.deepEqual(result, { restarted: 1, timedOut: true })
  assert.deepEqual(events, ['internet suspend', 'lan suspend', 'internet resume', 'lan resume'])
  assert.equal(warn.mock.callCount(), 1)
})

test('a restart leaves alone a swarm that is gone, and a runtime without one', async () => {
  const events = []
  const gone = { ...fakeSwarm(events, 'internet'), destroyed: true }
  assert.deepEqual(await restartHyperRuntimeNetwork({ swarm: gone }), { restarted: 0, timedOut: false })
  assert.deepEqual(await restartHyperRuntimeNetwork(null), { restarted: 0, timedOut: false })
  assert.deepEqual(events, [])
})

test('the DHT saying it slept restarts the network once at a time, until told to stop', async () => {
  const dht = new EventEmitter()
  const runtime = { swarm: { dht, destroyed: false } }
  let restarts = 0
  let release
  const stop = watchHyperRuntimeWake(runtime, () => {
    restarts++
    return new Promise((resolve) => { release = resolve })
  })
  dht.emit('wakeup')
  dht.emit('wakeup')
  await wait(0)
  assert.equal(restarts, 1)
  release()
  await wait(0)
  dht.emit('wakeup')
  await wait(0)
  assert.equal(restarts, 2)
  release()
  await wait(0)
  stop()
  dht.emit('wakeup')
  await wait(0)
  assert.equal(restarts, 2)
  assert.equal(dht.listenerCount('wakeup'), 0)
  // Nothing to listen to, nothing done.
  assert.equal(typeof watchHyperRuntimeWake({}, () => {}), 'function')
})

test('a local network instance that stayed suspended is made again', async (t) => {
  resetLANDiscovery()
  t.after(() => resetLANDiscovery())
  const made = []
  const options = {
    host: '192.168.1.25',
    createLAN: () => {
      const lan = new FakeLAN('192.168.1.25')
      made.push(lan)
      return lan
    },
    attach: async (_runtime, { lan }) => lan
  }
  const runtime = { swarm: { keyPair: {} } }
  await startLANDiscovery(runtime, options)
  await followNetworkChange(runtime, options)
  assert.equal(made.length, 1, 'same address, still running: nothing to do')
  made[0].suspended = true
  await followNetworkChange(runtime, options)
  assert.equal(made.length, 2)
  assert.equal(made[0].destroyed, true)
})

test('the app restarts the network when its DHT wakes, and a refresh meanwhile waits for it', async () => {
  const runtime = await read('backend/hyper/runtime.mjs')
  assert.match(runtime, /stopWakeWatch = watchHyperRuntimeWake\(runtime, \(\) => restartHyperNetworking\(runtime\)\)\s+sdk = runtime/)
  assert.match(runtime, /export async function closeHyperRuntime \(\) \{\s+stopWakeWatch\?\.\(\)\s+stopWakeWatch = null/)
  assert.match(runtime, /export function refreshHyperNetworking \(\) \{\s+\/\/ A restart refreshes everything as well\.\s+if \(networkRestart\) return networkRestart/)
  const restart = runtime.slice(runtime.indexOf('export function restartHyperNetworking ('), runtime.indexOf('export { getLANDiscoveryStatus }'))
  assert.match(restart, /if \(!woken \|\| sdk !== woken\) return \{ restarted: 0 \}/)
  assert.match(restart, /const restart = await restartHyperRuntimeNetwork\(runtime\)\s+[\s\S]*await followNetworkChange\(runtime\)[\s\S]*refreshHyperRuntimeNetwork\(runtime\)/)
  // No timer of its own: dht-rpc's tick is what notices.
  const refresh = await read('backend/hyper/network-refresh.mjs')
  const watch = refresh.slice(refresh.indexOf('export function watchHyperRuntimeWake ('), refresh.indexOf('function getDiscoveries ('))
  assert.doesNotMatch(watch, /setInterval|setTimeout/)
})

// The real swarm: one whose DHT sockets went dead under it, as iOS can leave
// a stopped app's sockets, finds nobody with the refresh the app did on coming
// back. Woken, it finds its peer again in about a second.
test('a swarm whose sockets died finds its peer again only once restarted', { timeout: 60_000 }, async (t) => {
  const Hyperswarm = require('hyperswarm')
  const createTestnet = require('hyperdht/testnet')
  const crypto = require('hypercore-crypto')
  const testnet = await createTestnet(8, { host: '127.0.0.1' })
  const topic = crypto.randomBytes(32)
  const desk = new Hyperswarm({ bootstrap: testnet.bootstrap })
  const phone = new Hyperswarm({ bootstrap: testnet.bootstrap })
  t.after(async () => {
    await desk.destroy()
    await phone.destroy()
    await testnet.destroy()
  })
  for (const swarm of [desk, phone]) swarm.on('connection', (connection) => connection.on('error', () => {}))
  desk.join(topic)
  await desk.flush()
  phone.join(topic)
  await phone.flush()
  await until(() => phone.connections.size === 1 && desk.connections.size === 1)

  // Asleep long enough that both ends let the connection go, and the phone's
  // sockets with it.
  for (const socket of [phone.dht.io.serverSocket, phone.dht.io.clientSocket]) {
    socket.removeAllListeners('message')
    socket.send = async () => false
    socket.trySend = () => {}
  }
  for (const connection of [...desk.connections, ...phone.connections]) connection.destroy()
  await until(() => phone.connections.size === 0 && desk.connections.size === 0)

  const runtime = { swarm: phone }
  await refreshHyperRuntimeNetwork(runtime)
  await wait(2000)
  assert.equal(phone.connections.size, 0, 'what the app did before finds nobody')

  const dead = phone.dht.io.serverSocket
  const restarted = []
  const stop = watchHyperRuntimeWake(runtime, () => restartHyperRuntimeNetwork(runtime).then((result) => restarted.push(result)))
  t.after(stop)
  phone.dht.emit('wakeup')
  await until(() => phone.connections.size === 1 && desk.connections.size === 1, 15_000)
  assert.deepEqual(restarted, [{ restarted: 1, timedOut: false }])
  assert.notEqual(phone.dht.io.serverSocket, dead, 'on new sockets')
})

async function until (check, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await wait(50)
  }
}

class FakeLAN extends EventEmitter {
  constructor (host) {
    super()
    this.host = host
    this.port = 49799
    this.destroyed = false
    this.suspended = false
  }

  async ready () {}

  async destroy () {
    this.destroyed = true
  }
}
