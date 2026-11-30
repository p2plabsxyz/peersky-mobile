import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Corestore from 'corestore'
import crypto from 'hypercore-crypto'

import { signMessage } from '../../backend/peerchat/message-signature.mjs'
import { derivePeerChatTopic, encryptPeerChatMessage } from '../../backend/peerchat/protocol.mjs'
import { MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM as CAP, PeerChatService } from '../../backend/peerchat/service.mjs'

// A room keeps up to 5000 entries on the phone, and what others send, their
// reactions and who joined are all entries. A busy public room used to reach
// that and stop: nothing new was stored or passed on, and sending failed with
// "PeerChat storage limit reached". Now its oldest tenth is cleared and the
// room goes on. These run on a real Corestore, as the phone stores rooms.

const ROOM = 'c3'.repeat(32)
const PHONE = crypto.keyPair(Buffer.alloc(32, 7))
const WRITER = crypto.keyPair(Buffer.alloc(32, 8))
const wireRoom = derivePeerChatTopic(ROOM).toString('hex')
const TENTH = CAP / 10

function written (text, { id, ts }) {
  const sealed = encryptPeerChatMessage(text, ROOM)
  return {
    id,
    sender: WRITER.publicKey.toString('hex').slice(0, 8),
    sn: 'Writer',
    ...sealed,
    ts,
    ...signMessage({ topic: wireRoom, id, ts, sn: 'Writer' }, sealed, WRITER)
  }
}

// A phone that starts, and starts again, on the same storage.
async function phone (t) {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-full-room-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const running = {}
  running.start = async () => {
    running.store = new Corestore(path.join(storagePath, 'store'))
    const swarm = new EventEmitter()
    swarm.flush = async () => {}
    const sdk = {
      publicKey: PHONE.publicKey,
      swarm,
      localSwarm: new EventEmitter(),
      corestore: {
        get: (options) => running.store.get(options),
        createKeyPair: async (name) => (name === 'noise' ? PHONE : crypto.keyPair())
      },
      join () {},
      async leave () {}
    }
    running.service = await new PeerChatService({ sdk, storagePath, identityGate: null }).start()
    await running.service.loadSigningKeys()
    return running.service
  }
  running.stop = async () => {
    const { service, store } = running
    running.service = null
    await service?.close()
    await store?.close()
  }
  t.after(() => running.stop())
  return running
}

// A room this build filled to the cap, with the oldest entry a message.
async function fullRoom (t) {
  const running = await phone(t)
  const service = await running.start()
  service.setProfile({ username: 'Ada', bio: '' })
  await service.joinRoom({ roomKey: ROOM })
  service.rooms.get(ROOM).joinedAt = Date.now() - 86_400_000
  const now = Date.now()
  const entries = [written('the oldest', { id: 'oldest', ts: now - 3_600_000 })]
  for (let index = 1; index < CAP; index += 1) {
    entries.push({ id: `${wireRoom}-p${index}-join`, type: 'system', message: `Person ${index} joined`, ts: now - 3_600_000 + index })
  }
  await service.feeds.get(ROOM).append(entries)
  await running.stop()
  return running
}

function relay (service) {
  const peer = {
    active: true,
    connection: { destroyed: false, handshakeHash: Buffer.alloc(64, 9), publicKey: PHONE.publicKey },
    id: 'aa00aa00',
    key: 'aa00aa00'.repeat(8),
    buffer: '',
    pendingMessages: 0,
    processing: Promise.resolve(),
    lastReceivedAt: Date.now(),
    username: 'Relay',
    bio: '',
    avatar: null,
    rooms: [ROOM],
    passes: true,
    initialSyncCount: 0,
    controlRate: { count: 0, resetsAt: Date.now() + 60_000 },
    liveRate: { count: 0, resetsAt: Date.now() + 60_000 },
    passRate: { count: 0, resetsAt: Date.now() + 60_000 },
    transport: { send: () => true }
  }
  service.peers.set(peer.connection, peer)
  return peer
}

// Everything the room keeps, as a chat opened at a far-back message reads it.
async function readAll (service) {
  let timer
  const snapshot = await Promise.race([
    service.getSnapshot({ roomKey: ROOM, version: -1, limit: CAP }),
    new Promise((resolve) => { timer = setTimeout(resolve, 5000, null) })
  ])
  clearTimeout(timer)
  assert.ok(snapshot, 'still reading the room after 5 s')
  return { ids: snapshot.messages.filter((message) => !message.system).map((message) => message.id), hasOlder: snapshot.hasOlder }
}

test('a full room takes what comes and what is sent, and clears its oldest tenth', async (t) => {
  const running = await fullRoom(t)
  const service = await running.start()
  assert.deepEqual((await readAll(service)).ids, ['oldest'])
  const feed = service.feeds.get(ROOM)
  assert.equal(feed.length, CAP)

  const fresh = written('after the cap', { id: 'fresh', ts: Date.now() - 1000 })
  await service.handlePeerMessage(relay(service), { ...fresh, type: 'sync', roomKey: ROOM })
  const { id: mine } = await service.sendMessage({ roomKey: ROOM, message: 'mine after the cap' })

  assert.equal(feed.length, CAP + 2)
  assert.equal(await feed.has(0), false)
  assert.equal(await feed.has(TENTH - 1), false)
  assert.equal(await feed.has(TENTH), true)
  assert.ok(service.roomStorageBytes.get(ROOM) < feed.byteLength)
  const read = await readAll(service)
  assert.deepEqual(read.ids, ['fresh', mine])
  assert.equal(read.hasOlder, false)

  // Started again, it finds where the log starts and goes on from there.
  await running.stop()
  const again = await running.start()
  assert.deepEqual((await readAll(again)).ids, ['fresh', mine])
  const { id: later } = await again.sendMessage({ roomKey: ROOM, message: 'after starting again' })
  assert.deepEqual((await readAll(again)).ids, ['fresh', mine, later])
  assert.equal(again.feeds.get(ROOM).length - again.feedStart(again.feeds.get(ROOM)), CAP - TENTH + 3)
})

test('a read of the whole room still finishes when a clear lands in what it reads', async (t) => {
  const running = await fullRoom(t)
  const service = await running.start()
  const feed = service.feeds.get(ROOM)
  const get = feed.get.bind(feed)
  let resume
  const paused = new Promise((resolve) => { resume = resolve })
  let first = true
  feed.get = async (index, options) => {
    if (first) {
      first = false
      await paused
    }
    return get(index, options)
  }

  // The read starts at the oldest entry and waits there while a message
  // clears the oldest tenth, then reads on through what went.
  const read = readAll(service)
  await new Promise((resolve) => setImmediate(resolve))
  await service.handlePeerMessage(relay(service), { ...written('during the read', { id: 'during', ts: Date.now() - 1000 }), type: 'sync', roomKey: ROOM })
  assert.equal(await feed.has(0), false)
  resume()
  assert.deepEqual((await read).ids, ['during'])
})

test('messages stored at the same moment count their bytes once', async (t) => {
  const running = await phone(t)
  const service = await running.start()
  service.setProfile({ username: 'Ada', bio: '' })
  await service.joinRoom({ roomKey: ROOM })
  const peer = relay(service)
  await Promise.all([
    service.sendMessage({ roomKey: ROOM, message: 'one' }),
    service.handlePeerMessage(peer, { ...written('two', { id: 'two', ts: Date.now() - 1000 }), type: 'sync', roomKey: ROOM }),
    service.sendMessage({ roomKey: ROOM, message: 'three' })
  ])
  const rooms = [...service.roomStorageBytes.values()].reduce((sum, bytes) => sum + bytes, 0)
  assert.equal(service.totalStoredBytes, rooms)
  assert.equal(service.roomStorageBytes.get(ROOM), service.storedBytes(service.feeds.get(ROOM)))
})
