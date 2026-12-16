// What one person's devices tell each other about what they have read. A chat
// read on the desktop is read on the phone too, what came after stays
// unread, and nobody but the person's own devices hears of it. PeerChat on
// the desktop runs the same with real connections in
// src/pages/p2p/peerchat/test/read-sync.test.js, with the frame pinned below.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { PeerChatService } from '../../backend/peerchat/service.mjs'
import { derivePeerChatTopic, encryptPeerChatMessage } from '../../backend/peerchat/protocol.mjs'
import { createLink, makeProfileProof, makeTransfer, PEERCHAT_INCOMING_FILE } from '../../backend/peerchat/device-link.mjs'
import {
  LINK_READ_TYPE,
  MAX_READS_PER_FRAME,
  MAX_READ_FRAMES_PER_WINDOW,
  READ_AHEAD_MS,
  READ_SEND_DELAY_MS,
  laterRead,
  newestIn,
  readAlready,
  readFrames,
  readTime,
  takeReadFrame
} from '../../backend/peerchat/read-sync.mjs'

const TOPIC = 'ab'.repeat(32)
const NOW = 1_765_843_200_000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const wire = (roomKey) => derivePeerChatTopic(roomKey).toString('hex')

test('a read is the same frame on every device, and names no room', () => {
  const [frame] = readFrames([[TOPIC, NOW]])
  // The desktop makes these same bytes.
  assert.equal(JSON.stringify(frame), `{"type":"link-read","reads":[["${TOPIC}",${NOW}]]}`)
  assert.equal(frame.type, LINK_READ_TYPE)
  // A build from before drops a frame with no room, as it drops anything it
  // does not know.
  assert.equal('room' in frame, false)
  assert.equal('roomKey' in frame, false)
})

test('reads go a hundred chats to a frame, and only chats they can name', () => {
  const reads = Array.from({ length: 250 }, (_, i) => [i.toString(16).padStart(64, '0'), NOW + i])
  const frames = readFrames([...reads, ['short', NOW], [TOPIC.toUpperCase(), NOW], [TOPIC, 0], [TOPIC, 1.5], [TOPIC, -1], 'junk'])
  assert.deepEqual(frames.map((frame) => frame.reads.length), [MAX_READS_PER_FRAME, MAX_READS_PER_FRAME, 50])
  assert.deepEqual(frames.flatMap((frame) => frame.reads), reads)
  assert.deepEqual(readFrames([]), [])
  assert.deepEqual(readFrames(null), [])
})

test('a read frame is taken checked: each chat once at its latest, never far ahead', () => {
  assert.deepEqual(takeReadFrame({ type: LINK_READ_TYPE, reads: [[TOPIC, NOW], [TOPIC, NOW + 5], [TOPIC, NOW - 5]] }, NOW), [[TOPIC, NOW + 5]])
  assert.deepEqual(takeReadFrame({ type: LINK_READ_TYPE, reads: [[TOPIC.toUpperCase(), NOW]] }, NOW), [[TOPIC, NOW]])
  for (const bad of [['xyz', NOW], [TOPIC, 0], [TOPIC, -3], [TOPIC, 2.5], [TOPIC, '1'], [TOPIC], [TOPIC, NOW, 1], {}, null, 7]) {
    assert.deepEqual(takeReadFrame({ type: LINK_READ_TYPE, reads: [bad] }, NOW), [], JSON.stringify(bad))
  }
  assert.deepEqual(takeReadFrame({ type: 'link-rooms', reads: [[TOPIC, NOW]] }, NOW), [])
  assert.deepEqual(takeReadFrame({ type: LINK_READ_TYPE, reads: 'no' }, NOW), [])
  assert.deepEqual(takeReadFrame(null, NOW), [])
  assert.deepEqual(takeReadFrame({ type: LINK_READ_TYPE, reads: [[TOPIC, NOW * 2]] }, NOW), [[TOPIC, NOW + READ_AHEAD_MS]])
  const many = Array.from({ length: MAX_READS_PER_FRAME + 20 }, (_, i) => [i.toString(16).padStart(64, '0'), NOW])
  assert.equal(takeReadFrame({ type: LINK_READ_TYPE, reads: many }, NOW).length, MAX_READS_PER_FRAME)
})

test('a read only moves on, a minute past the clock at most, and one still ahead hides nothing', () => {
  assert.equal(READ_AHEAD_MS, 60_000)
  assert.equal(laterRead(0, NOW, NOW), NOW)
  assert.equal(laterRead(NOW, NOW - 1, NOW), NOW)
  assert.equal(laterRead(NOW, NOW + 1, NOW), NOW + 1)
  assert.equal(laterRead(NOW, NOW * 2, NOW), NOW + READ_AHEAD_MS)
  assert.equal(laterRead('junk', NOW, NOW), NOW)
  assert.equal(readTime(-1), 0)
  assert.equal(readTime(1.5), 0)
  assert.equal(readTime('5'), 0)
  assert.equal(readAlready(NOW - 1, NOW, NOW), true)
  assert.equal(readAlready(NOW, NOW, NOW), true)
  assert.equal(readAlready(NOW + 1, NOW, NOW), false)
  // Read as far as a clock running ahead: what comes meanwhile is new.
  assert.equal(readAlready(NOW - 1, NOW + 1, NOW), false)
  assert.equal(readAlready(NOW, 0, NOW), false)
  assert.equal(newestIn({ newestAt: NOW + 5, lastMessage: { timestamp: NOW } }), NOW + 5)
  assert.equal(newestIn({ lastMessage: { timestamp: NOW } }), NOW)
  assert.equal(newestIn(null), 0)
})

test('a chat read on the desktop is read here, and what came after stays unread', async (t) => {
  const { service, desktop, grace, roomKey, base } = await readyPhone(t)
  await say(service, grace, roomKey, 'First', base + 1)
  await say(service, grace, roomKey, 'Hi @ada', base + 2)
  await say(service, grace, roomKey, 'Third', base + 3)
  assert.equal(unread(service, roomKey), 3)
  assert.equal(mentions(service, roomKey), 1)

  // A chat this phone does not have is passed over.
  await deliver(service, desktop, { type: LINK_READ_TYPE, reads: [['ef'.repeat(32), Date.now()]] })
  assert.equal(unread(service, roomKey), 3)

  // Read on the desktop as far as the first: the mention after it is still
  // unread.
  await deliver(service, desktop, { type: LINK_READ_TYPE, reads: [[wire(roomKey), base + 1]] })
  assert.equal(unread(service, roomKey), 2)
  assert.equal(mentions(service, roomKey), 1)
  await deliver(service, desktop, { type: LINK_READ_TYPE, reads: [[wire(roomKey), base + 3]] })
  assert.equal(unread(service, roomKey), 0)
  assert.equal(mentions(service, roomKey), 0)
  const room = service.rooms.get(roomKey)
  assert.equal(room.readUpTo, base + 3)
  assert.ok(room.lastReadTs >= base + 3)

  // An older read changes nothing, and never makes anything unread.
  await deliver(service, desktop, { type: LINK_READ_TYPE, reads: [[wire(roomKey), base + 1]] })
  assert.equal(unread(service, roomKey), 0)
  assert.equal(room.readUpTo, base + 3)

  // What comes after is news.
  await say(service, grace, roomKey, 'Fourth', Date.now())
  assert.equal(unread(service, roomKey), 1)
  // And history from before the read, coming late, is not.
  await say(service, grace, roomKey, 'Late but read', base + 2)
  assert.equal(unread(service, roomKey), 1)
  await service.close()
})

test('a chat read here goes to the desktop a moment later, as far as its newest message', async (t) => {
  const { service, desktop, desktopFrames, grace, roomKey } = await readyPhone(t)
  // A sender's clock a little ahead: the preview holds it back to now, the
  // read goes as far as the message.
  const ahead = Date.now() + 20_000
  await say(service, grace, roomKey, 'From a clock ahead', ahead)
  assert.ok(service.rooms.get(roomKey).lastMessage.timestamp < ahead)
  desktopFrames.length = 0
  service.setActiveRoom({ roomKey })
  assert.deepEqual(reads(desktopFrames), [], 'sent at once')
  await sleep(READ_SEND_DELAY_MS + 200)
  assert.deepEqual(reads(desktopFrames), [[wire(roomKey), ahead]])

  // Messages read as they come in, many in a moment, go in one frame.
  desktopFrames.length = 0
  for (let i = 1; i <= 5; i++) await say(service, grace, roomKey, `On screen ${i}`, ahead + i)
  await sleep(READ_SEND_DELAY_MS + 200)
  assert.equal(desktopFrames.filter((frame) => frame.type === LINK_READ_TYPE).length, 1)
  assert.deepEqual(reads(desktopFrames), [[wire(roomKey), ahead + 5]])
  service.setActiveRoom({ roomKey: null })

  // A message from someone else after this, by a clock that is right, is new
  // here though the read went past it.
  await say(service, grace, roomKey, 'Sent just now', Date.now())
  assert.equal(unread(service, roomKey), 1)
  assert.equal(desktop.sibling, true)
  await service.close()
})

test('a read from one desktop goes on to the others, not back to it', async (t) => {
  const { service, link, desktop, desktopFrames, grace, roomKey, base } = await readyPhone(t)
  const otherFrames = []
  const other = createFakePeer('0d0d0d0d', 'ada', otherFrames)
  await prove(service, other, link)
  await say(service, grace, roomKey, 'Hello', base + 1)
  desktopFrames.length = 0
  otherFrames.length = 0
  await deliver(service, desktop, { type: LINK_READ_TYPE, reads: [[wire(roomKey), base + 1]] })
  assert.equal(unread(service, roomKey), 0)
  await sleep(READ_SEND_DELAY_MS + 200)
  assert.deepEqual(reads(desktopFrames), [])
  assert.deepEqual(reads(otherFrames), [[wire(roomKey), base + 1]])
  await service.close()
})

test('a read from anyone but the person\'s own devices, or past its budget, is not taken', async (t) => {
  const { service, desktop, grace, roomKey, base } = await readyPhone(t)
  for (let i = 1; i <= 3; i++) await say(service, grace, roomKey, `Message ${i}`, base + i)
  assert.equal(unread(service, roomKey), 3)

  // Someone else in the chat.
  await deliver(service, grace, { type: LINK_READ_TYPE, reads: [[wire(roomKey), Date.now()]] })
  assert.equal(unread(service, roomKey), 3)
  assert.equal(readTime(service.rooms.get(roomKey).readUpTo), 0)

  // The person's desktop, on its own budget: after MAX_READ_FRAMES_PER_WINDOW
  // in a minute the rest wait.
  for (let i = 1; i <= MAX_READ_FRAMES_PER_WINDOW; i++) {
    await deliver(service, desktop, { type: LINK_READ_TYPE, reads: [[wire(roomKey), base - 100 + i]] })
  }
  // Read as far as before every message: nothing was read, nothing changes.
  assert.equal(service.rooms.get(roomKey).readUpTo, base - 100 + MAX_READ_FRAMES_PER_WINDOW)
  assert.equal(unread(service, roomKey), 3)
  await deliver(service, desktop, { type: LINK_READ_TYPE, reads: [[wire(roomKey), Date.now()]] })
  assert.equal(unread(service, roomKey), 3)
  await service.close()
})

test('a read far ahead is held to a minute past the clock and hides nothing sent meanwhile', async (t) => {
  const { service, desktop, grace, roomKey } = await readyPhone(t)
  const before = Date.now()
  await deliver(service, desktop, { type: LINK_READ_TYPE, reads: [[wire(roomKey), before + 3_600_000]] })
  const room = service.rooms.get(roomKey)
  assert.ok(room.readUpTo <= Date.now() + READ_AHEAD_MS)
  assert.ok(room.lastReadTs <= Date.now())
  // A moment later, by a clock that is right.
  await sleep(10)
  await say(service, grace, roomKey, 'Right after', Date.now())
  assert.equal(unread(service, roomKey), 1)
  await service.close()
})

test('every chat\'s read goes to a device once it proves it is the person\'s, and is kept across a restart', async (t) => {
  const { service, link, grace, roomKey } = await readyPhone(t)
  const at = Date.now() - 2000
  await say(service, grace, roomKey, 'Read me', at)
  service.setActiveRoom({ roomKey })
  service.setActiveRoom({ roomKey: null })
  assert.equal(service.rooms.get(roomKey).readUpTo, at)

  const frames = []
  const late = createFakePeer('0e0e0e0e', 'ada', frames)
  await prove(service, late, link)
  // Only chats read somewhere: the one from the transfer was never opened.
  assert.deepEqual(reads(frames), [[wire(roomKey), at]])

  service.persistNow()
  await service.close()
  const restarted = await new PeerChatService({ sdk: createFakeSdk(), storagePath: service.storagePath }).start()
  assert.equal(restarted.rooms.get(roomKey).readUpTo, at)
  assert.ok(restarted.rooms.get(roomKey).newestAt >= at)
  await restarted.close()
})

// A phone that took a desktop's PeerChat, with a chat it made, the desktop
// proven as one of the person's, and Grace in the chat.
async function readyPhone (t) {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-read-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const link = createLink('desktop')
  await writeFile(path.join(storagePath, PEERCHAT_INCOMING_FILE), JSON.stringify(makeTransfer({
    link,
    label: 'mobile',
    profile: { username: 'ada', bio: '', avatar: null, at: 100 },
    rooms: [{ roomKey: 'cc'.repeat(32), name: 'Desktop room', createdAt: 10 }]
  })))
  const service = await new PeerChatService({
    sdk: createFakeSdk(),
    storagePath,
    incomingPath: path.join(storagePath, PEERCHAT_INCOMING_FILE)
  }).start()
  const { roomKey } = await service.createRoom({ name: 'Test book club', username: 'ada' })
  // Messages from before a chat was made are not unread. These tests send
  // theirs after it, and before now.
  const base = service.rooms.get(roomKey).lastReadTs
  await sleep(30)
  const desktopFrames = []
  const desktop = createFakePeer('0b0b0b0b', 'ada', desktopFrames)
  await prove(service, desktop, link)
  const grace = createFakePeer('0c0c0c0c', 'Test Grace')
  grace.rooms = [roomKey]
  service.peers.set(grace.connection, grace)
  return { service, link, desktop, desktopFrames, grace, roomKey, base }
}

async function prove (service, peer, link) {
  service.peers.set(peer.connection, peer)
  await service.handlePeerMessage(peer, {
    type: 'profile',
    username: 'ada',
    link: makeProfileProof(link, { username: 'ada', at: 100 }, peer.key)
  })
  assert.equal(peer.sibling, true)
}

// A frame as it comes over the wire.
async function deliver (service, peer, frame) {
  service.handlePeerPayload(peer, `${JSON.stringify(frame)}\n`)
  await peer.processing
}

let said = 0
function say (service, peer, roomKey, text, ts) {
  said += 1
  return service.handlePeerMessage(peer, {
    id: `read-sync-${said}`,
    roomKey,
    sn: peer.username,
    ...encryptPeerChatMessage(text, roomKey),
    ts
  })
}

const unread = (service, roomKey) => service.listRooms().find((room) => room.roomKey === roomKey).unreadCount
const mentions = (service, roomKey) => service.listRooms().find((room) => room.roomKey === roomKey).unreadMentions
const reads = (frames) => frames.filter((frame) => frame.type === LINK_READ_TYPE).flatMap((frame) => frame.reads)

function createFakeSdk () {
  const feeds = new Map()
  const swarm = new EventEmitter()
  swarm.flush = async () => {}
  return {
    publicKey: Buffer.alloc(32, 7),
    swarm,
    localSwarm: new EventEmitter(),
    joined: [],
    corestore: {
      get ({ name }) {
        if (!feeds.has(name)) feeds.set(name, new FakeFeed())
        return feeds.get(name)
      }
    },
    join (topic) {
      this.joined.push(Buffer.from(topic).toString('hex'))
    },
    async leave () {}
  }
}

function createFakePeer (id, username, frames = []) {
  return {
    active: true,
    connection: { destroyed: false, handshakeHash: Buffer.alloc(64, 9), publicKey: Buffer.alloc(32, 7) },
    id,
    key: id.repeat(8),
    username,
    bio: '',
    avatar: null,
    rooms: [],
    initialSyncCount: 0,
    buffer: '',
    pendingMessages: 0,
    processing: Promise.resolve(),
    controlRate: { count: 0, resetsAt: Date.now() + 60_000 },
    liveRate: { count: 0, resetsAt: Date.now() + 60_000 },
    transport: { send: (frame) => frames.push(JSON.parse(frame)) || true }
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
