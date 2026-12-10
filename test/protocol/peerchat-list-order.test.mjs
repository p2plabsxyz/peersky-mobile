import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import crypto from 'hypercore-crypto'

import { PeerChatService } from '../../backend/peerchat/service.mjs'
import { derivePeerChatTopic, encryptPeerChatMessage } from '../../backend/peerchat/protocol.mjs'
import { signMessage } from '../../backend/peerchat/message-signature.mjs'

// The chat list puts the chat with the newest message on top and shows that
// message under it. Your chat with yourself ("You") dropped down the list
// after you wrote in it: your desktop's messages from while the phone was
// away came in after yours, older, and each one took the line and the place.
// A sender's clock running ahead held its chat above newer ones too.

const YOU = 'c3'.repeat(32)
const ROOM = 'a1'.repeat(32)
const PHONE = crypto.keyPair(Buffer.alloc(32, 5))
const DESKTOP = crypto.keyPair(Buffer.alloc(32, 6))
const FRIEND = crypto.keyPair(Buffer.alloc(32, 7))
const idOf = (pair) => pair.publicKey.toString('hex').slice(0, 8)

function written (pair, roomKey, text, { id, ts }) {
  const sealed = encryptPeerChatMessage(text, roomKey)
  const sn = pair === DESKTOP ? 'Test Ada' : 'Test Friend'
  return {
    id,
    sender: idOf(pair),
    sn,
    ...sealed,
    ts,
    ...signMessage({ topic: derivePeerChatTopic(roomKey).toString('hex'), id, ts, sn }, sealed, pair)
  }
}

// A phone with your chat with yourself, shared with your desktop, and a room
// with a friend in it.
async function startService (t) {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-list-order-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  t.after(() => service.close())
  await service.loadSigningKeys()
  service.setProfile({ username: 'Test Ada', bio: '' })
  service.profile.linkPreview = false
  service.siblings.add(idOf(DESKTOP))
  const startedAt = Date.now() - 600_000
  service.rooms.set(YOU, service.createDirectRoom({ roomKey: YOU, peerId: idOf(DESKTOP), username: 'Test Ada', createdAt: startedAt, pendingAcceptance: false }))
  await service.joinRoomNetwork(YOU)
  await service.joinRoom({ roomKey: ROOM })
  service.rooms.get(ROOM).joinedAt = startedAt
  return service
}

const top = (service) => service.listRooms()[0]

test('your message keeps "You" on top when the desktop\'s older messages come in after it', async (t) => {
  const service = await startService(t)
  const now = Date.now()
  const desktop = connect(service, idOf(DESKTOP), [YOU])
  const friend = connect(service, idOf(FRIEND), [ROOM])

  await service.handlePeerMessage(friend, { ...written(FRIEND, ROOM, 'are you coming?', { id: 'friend-1', ts: now - 60_000 }), type: 'message', roomKey: ROOM })
  assert.equal(top(service).roomKey, ROOM)

  await service.sendMessage({ roomKey: YOU, message: 'note to self from the phone' })
  assert.equal(top(service).roomKey, YOU)
  assert.equal(top(service).name, 'You')

  // The desktop wrote these while the phone was away. They come with its
  // history, after the phone's own message, and are older than it.
  await service.handlePeerMessage(desktop, { ...written(DESKTOP, YOU, 'from the desktop, earlier', { id: 'desk-1', ts: now - 120_000 }), type: 'sync', roomKey: YOU })
  await service.handlePeerMessage(desktop, { ...written(DESKTOP, YOU, 'from the desktop, a bit later', { id: 'desk-2', ts: now - 90_000 }), type: 'sync', roomKey: YOU })

  assert.equal(top(service).roomKey, YOU)
  assert.equal(top(service).lastMessage.message, 'note to self from the phone')
  // They are in the chat all the same.
  const snapshot = await service.getSnapshot({ roomKey: YOU, version: -1 })
  const lines = snapshot.messages.filter((message) => !message.system).map((message) => message.message)
  assert.ok(lines.includes('from the desktop, earlier'))
  assert.ok(lines.includes('from the desktop, a bit later'))

  // Something newer from the desktop still takes the line.
  await service.handlePeerMessage(desktop, { ...written(DESKTOP, YOU, 'new from the desktop', { id: 'desk-3', ts: Date.now() }), type: 'message', roomKey: YOU })
  assert.equal(top(service).lastMessage.message, 'new from the desktop')
})

test('a sender\'s clock ahead of the phone\'s does not hold a chat above a newer one', async (t) => {
  const service = await startService(t)
  const friend = connect(service, idOf(FRIEND), [ROOM])

  // Three minutes ahead, which the phone takes from a sender's clock.
  const ahead = Date.now() + 180_000
  await service.handlePeerMessage(friend, { ...written(FRIEND, ROOM, 'my clock is fast', { id: 'friend-ahead', ts: ahead }), type: 'message', roomKey: ROOM })
  assert.ok(service.rooms.get(ROOM).lastMessage.timestamp <= Date.now())

  await new Promise((resolve) => setTimeout(resolve, 5))
  await service.sendMessage({ roomKey: YOU, message: 'written after it' })
  assert.equal(top(service).roomKey, YOU)

  // And the friend's next message moves their room up again.
  await new Promise((resolve) => setTimeout(resolve, 5))
  await service.handlePeerMessage(friend, { ...written(FRIEND, ROOM, 'sorry, fixed it', { id: 'friend-next', ts: Date.now() }), type: 'message', roomKey: ROOM })
  assert.equal(top(service).roomKey, ROOM)
  assert.equal(top(service).lastMessage.message, 'sorry, fixed it')
})

test('blocking someone still takes their line off the list for the one before it', async (t) => {
  const service = await startService(t)
  const desktop = connect(service, idOf(DESKTOP), [ROOM])
  const friend = connect(service, idOf(FRIEND), [ROOM])
  const now = Date.now()

  await service.handlePeerMessage(desktop, { ...written(DESKTOP, ROOM, 'before them', { id: 'desk-room', ts: now - 30_000 }), type: 'message', roomKey: ROOM })
  await service.handlePeerMessage(friend, { ...written(FRIEND, ROOM, 'something unkind', { id: 'friend-unkind', ts: now - 10_000 }), type: 'message', roomKey: ROOM })
  assert.equal(service.rooms.get(ROOM).lastMessage.message, 'something unkind')

  await service.blockPeer({ peerId: idOf(FRIEND) })
  assert.equal(service.rooms.get(ROOM).lastMessage.message, 'before them')
})

function connect (service, id, rooms) {
  const peer = {
    active: true,
    sibling: service.siblings.has(id),
    connection: { destroyed: false, handshakeHash: Buffer.alloc(64, 9), publicKey: PHONE.publicKey },
    id,
    key: id === idOf(DESKTOP) ? DESKTOP.publicKey.toString('hex') : FRIEND.publicKey.toString('hex'),
    buffer: '',
    pendingMessages: 0,
    processing: Promise.resolve(),
    lastReceivedAt: Date.now(),
    username: id,
    bio: '',
    avatar: null,
    rooms: [...rooms],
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

function createFakeSdk () {
  const feeds = new Map()
  const swarm = new EventEmitter()
  swarm.flush = async () => {}
  return {
    publicKey: PHONE.publicKey,
    swarm,
    localSwarm: new EventEmitter(),
    corestore: {
      get ({ name }) {
        if (!feeds.has(name)) feeds.set(name, new FakeFeed())
        return feeds.get(name)
      },
      async createKeyPair (name) {
        return name === 'noise' ? PHONE : crypto.keyPair()
      }
    },
    join () {},
    async leave () {}
  }
}

class FakeFeed extends EventEmitter {
  constructor () {
    super()
    this.entries = []
  }

  get length () {
    return this.entries.length
  }

  get byteLength () {
    return Buffer.byteLength(JSON.stringify(this.entries))
  }

  async ready () {}

  async append (entry) {
    this.entries.push(structuredClone(entry))
    this.emit('append')
  }

  async get (index) {
    return structuredClone(this.entries[index])
  }

  async close () {}
}
