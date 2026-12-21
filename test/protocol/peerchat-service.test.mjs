import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { roomLogName } from '../../backend/peerchat/room-log.mjs'
import {
  MAX_PEERCHAT_ROOM_STORAGE_BYTES,
  PeerChatService
} from '../../backend/peerchat/service.mjs'
import crypto from 'hypercore-crypto'
import {
  derivePeerChatTopic,
  encryptPeerChatMessage,
  MAX_PEERCHAT_FRAME_BYTES
} from '../../backend/peerchat/protocol.mjs'
import { signMessage } from '../../backend/peerchat/message-signature.mjs'
import { checkRoomProof, roomProof } from '../../backend/peerchat/room-proof.mjs'
import { PRE_JOINED_PEERCHAT_ROOM_KEY } from '../../backend/peerchat/rooms.mjs'

const ROOM_KEY = 'ab'.repeat(32)

// How a room is named on the wire: by its topic, never its key.
const wireRoom = (roomKey) => derivePeerChatTopic(roomKey).toString('hex')

// A frame from one service as it reaches another: through the wire, where a
// room named by topic only comes back as a key the receiver holds.
async function deliver (service, peer, frame) {
  service.handlePeerPayload(peer, `${JSON.stringify(frame)}\n`)
  await peer.processing
}
// The shape resizeImage produces: 369px JPEG, about 27 KB as a data url.
const CAROL_AVATAR = `data:image/jpeg;base64,${'A'.repeat(27_000)}`

test('PeerChat onboarding prejoins the welcome room before saving a unique profile', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-onboarding-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const sdk = createFakeSdk()
  const service = await new PeerChatService({ sdk, storagePath }).start()

  const result = await service.completeOnboarding({ username: 'Alice Mobile', bio: 'Hello' })

  assert.equal(result.profile.username, 'Alice Mobile')
  assert.equal(result.profile.bio, 'Hello')
  assert.equal(result.rooms.length, 1)
  assert.equal(result.rooms[0].roomKey, PRE_JOINED_PEERCHAT_ROOM_KEY)
  // Named from the start, offline too, not the start of its key.
  assert.equal(result.rooms[0].name, 'Peer-to-Peer Republic')
  assert.equal(result.rooms[0].lastMessage, null)
  assert.deepEqual(sdk.joined, [derivePeerChatTopic(PRE_JOINED_PEERCHAT_ROOM_KEY).toString('hex')])
  await service.close()
})

test('PeerChat onboarding rejects a username already known in the welcome room', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-onboarding-name-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const peer = createFakePeer('desktop', 'Alice')
  peer.rooms = [PRE_JOINED_PEERCHAT_ROOM_KEY]
  service.peers.set(peer.connection, peer)

  await assert.rejects(
    service.completeOnboarding({ username: 'alice' }),
    /Username is already taken/
  )
  assert.equal(service.getProfile().username, '')
  assert.equal(service.listRooms()[0].roomKey, PRE_JOINED_PEERCHAT_ROOM_KEY)
  await service.close()
})

test('PeerChat persists basic rooms and returns version-aware message snapshots', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))

  const feeds = new Map()
  const firstSdk = createFakeSdk(feeds)
  const service = await new PeerChatService({ sdk: firstSdk, storagePath }).start()
  const room = await service.createRoom({ name: 'Mobile Room', username: 'Alice Mobile' })
  const replyTo = {
    id: 'desktop-message',
    sender: 'desktop-peer',
    sn: 'Desktop',
    text: 'Original message'
  }
  const sent = await service.sendMessage({ roomKey: room.roomKey, message: 'Hello desktop', replyTo })
  const snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })

  assert.equal(firstSdk.joined.length, 1)
  assert.equal(firstSdk.joined[0], derivePeerChatTopic(room.roomKey).toString('hex'))
  assert.notEqual(firstSdk.joined[0], room.roomKey)
  // The profile is not in it: the screen reads it once, and with its picture
  // it weighed on every read.
  assert.equal('profile' in snapshot, false)
  assert.equal(service.getProfile().username, 'Alice Mobile')
  assert.equal(snapshot.room.name, 'Mobile Room')
  assert.equal(snapshot.messages.length, 1)
  assert.equal(snapshot.messages[0].id, sent.id)
  assert.equal(snapshot.messages[0].message, 'Hello desktop')
  assert.equal(snapshot.messages[0].self, true)
  assert.deepEqual(snapshot.messages[0].replyTo, replyTo)

  const unchanged = await service.getSnapshot({
    roomKey: room.roomKey,
    version: snapshot.version
  })
  // Nothing changed since that version, so nothing comes back.
  assert.deepEqual(unchanged, { version: snapshot.version })

  await service.close()
  const persisted = JSON.parse(await readFile(path.join(storagePath, 'peerchat-mobile.json'), 'utf8'))
  assert.equal(persisted.profile.username, 'Alice Mobile')
  assert.equal(persisted.rooms.length, 1)

  const secondSdk = createFakeSdk(cloneFeeds(feeds))
  const restarted = await new PeerChatService({ sdk: secondSdk, storagePath }).start()
  const restoredRooms = restarted.listRooms()
  const restored = await restarted.getSnapshot({ roomKey: room.roomKey, version: -1 })

  assert.equal(secondSdk.joined.length, 1)
  assert.equal(restoredRooms[0].name, 'Mobile Room')
  assert.equal(restored.messages[0].message, 'Hello desktop')
  assert.deepEqual(restored.messages[0].replyTo, replyTo)
  await restarted.close()
})

test('PeerChat rejects invalid identities, rooms, and empty messages', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-limits-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()

  assert.throws(() => service.setProfile({ username: 'invalid_name' }), /letters, numbers/)
  await assert.rejects(
    service.joinRoom({ roomKey: 'short', username: 'Alice' }),
    /64-character/
  )
  const room = await service.createRoom({ name: 'Room', username: 'Alice' })
  await assert.rejects(
    service.sendMessage({ roomKey: room.roomKey, message: '   ' }),
    /Enter a message/
  )
  await assert.rejects(
    service.sendMessage({ roomKey: room.roomKey, message: '😀'.repeat(32 * 1024) }),
    /UTF-8 bytes/
  )
  assert.equal(service.feeds.get(room.roomKey).length, 0)
  await service.close()
})

test('PeerChat preserves sanitized reply metadata from desktop peers', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-reply-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })
  const peer = {
    id: 'desktop-peer',
    username: 'Desktop',
    rooms: [ROOM_KEY],
    initialSyncCount: 0,
    liveRate: { count: 0, resetsAt: Date.now() + 60_000 }
  }

  await service.handlePeerMessage(peer, {
    id: 'desktop-message',
    roomKey: ROOM_KEY,
    sender: 'ignored-live-sender',
    sn: 'Desktop',
    ...encryptPeerChatMessage('Reply from desktop', ROOM_KEY),
    replyTo: {
      id: 'mobile-message',
      sender: 'mobile-peer\u202E',
      sn: 'Alice',
      text: 'Original mobile message'
    },
    ts: Date.now()
  })

  const snapshot = await service.getSnapshot({ roomKey: ROOM_KEY, version: -1 })
  assert.deepEqual(snapshot.messages[0].replyTo, {
    id: 'mobile-message',
    sender: 'mobile-peer',
    sn: 'Alice',
    text: 'Original mobile message'
  })
  await service.close()
})

test('PeerChat stores, toggles, and history-syncs desktop-compatible reactions', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-reactions-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Reaction Room', username: 'Alice' })
  const sent = await service.sendMessage({ roomKey: room.roomKey, message: 'React here' })

  await service.reactToMessage({ roomKey: room.roomKey, msgId: sent.id, emoji: '👍' })
  let snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.deepEqual(snapshot.messages[0].reactions, [
    { emoji: '👍', count: 1, self: true, people: [{ id: service.localId, name: 'Alice', self: true }] }
  ])

  const syncTo = async (peerId, joinedAt) => {
    const frames = []
    const stored = service.rooms.get(room.roomKey)
    service.rememberRoomMember(stored, { id: peerId, username: peerId }, joinedAt)
    await service.syncHistoryToPeer({
      id: peerId,
      connection: { destroyed: false },
      rooms: [room.roomKey],
      transport: {
        send: (frame) => frames.push(JSON.parse(frame)) || true,
        close () {}
      }
    }, room.roomKey)
    return frames.map((frame) => frame.type)
  }

  // A member who was already here gets everything they missed.
  assert.deepEqual(await syncTo('aaaaaaaa', 1), ['sync', 'sync-reaction', 'sync-done'])

  // Someone joining after the message starts with an empty room instead of
  // inheriting a backlog they were never part of. Let the clock move on first:
  // a join time in the same millisecond as the message counts as having been
  // there for it, and a future one is clamped back to now.
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(await syncTo('bbbbbbbb', Date.now()), ['sync-done'])

  // And a peer who has not said when they joined gets nothing either, not even
  // the end of a sync: their join, when it comes, sends what they missed.
  const unknownFrames = []
  await service.syncHistoryToPeer({
    id: 'cccccccc',
    connection: { destroyed: false },
    rooms: [room.roomKey],
    transport: {
      send: (frame) => unknownFrames.push(JSON.parse(frame)) || true,
      close () {}
    }
  }, room.roomKey)
  assert.deepEqual(unknownFrames.map((frame) => frame.type), [])

  await service.reactToMessage({ roomKey: room.roomKey, msgId: sent.id, emoji: '' })
  snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.deepEqual(snapshot.messages[0].reactions, [])
  await service.close()
})

test('PeerChat preserves desktop-compatible Hyperdrive attachment metadata', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-attachment-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Files', username: 'Alice' })
  const url = `hyper://${'a'.repeat(52)}/shared/report.pdf`

  const sent = await service.sendMessage({
    roomKey: room.roomKey,
    message: url,
    fileName: 'report.pdf',
    fileSize: 2048,
    fileEnc: true
  })
  assert.equal(sent.fileName, 'report.pdf')
  assert.equal(sent.fileSize, 2048)
  assert.equal(sent.fileEnc, true)

  const snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.equal(snapshot.messages[0].message, url)
  assert.equal(snapshot.messages[0].fileName, 'report.pdf')
  assert.equal(snapshot.messages[0].fileSize, 2048)
  assert.equal(snapshot.messages[0].fileEnc, true)
  await service.close()
})

test('PeerChat preserves sanitized desktop-compatible link previews', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-preview-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Links', username: 'Alice' })

  const sent = await service.sendMessage({
    roomKey: room.roomKey,
    message: 'Read https://example.com/article',
    preview: {
      url: 'https://example.com/article',
      host: 'EXAMPLE.COM',
      title: 'Example article',
      description: 'A safe preview'
    }
  })
  assert.deepEqual(sent.preview, {
    url: 'https://example.com/article',
    host: 'example.com',
    title: 'Example article',
    description: 'A safe preview'
  })

  const snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.deepEqual(snapshot.messages[0].preview, sent.preview)

  const unsafe = await service.sendMessage({
    roomKey: room.roomKey,
    message: 'Do not preview this',
    preview: { url: 'http://127.0.0.1/private', title: 'Private service' }
  })
  assert.equal(unsafe.preview, undefined)

  const fullMessage = 'x'.repeat(64 * 1024)
  const bounded = await service.sendMessage({
    roomKey: room.roomKey,
    message: fullMessage,
    preview: { url: 'https://example.com/', title: 'Dropped to preserve the message limit' }
  })
  assert.equal(bounded.message, fullMessage)
  assert.equal(bounded.preview, undefined)
  await service.close()
})

test('PeerChat applies only the newest reaction event from a desktop peer', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-remote-reactions-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Remote Reactions', username: 'Alice' })
  const sent = await service.sendMessage({ roomKey: room.roomKey, message: 'React here' })
  const now = Date.now()
  const peer = {
    id: 'desktop-peer',
    username: 'Desktop',
    rooms: [room.roomKey],
    initialSyncCount: 0,
    liveRate: { count: 0, resetsAt: now + 60_000 }
  }

  await service.handlePeerMessage(peer, {
    type: 'sync-reaction',
    id: 'new-reaction',
    roomKey: room.roomKey,
    msgId: sent.id,
    emoji: '🔥',
    sender: 'desktop-peer',
    sn: 'Desktop',
    ts: now
  })
  await service.handlePeerMessage(peer, {
    type: 'sync-reaction',
    id: 'stale-reaction',
    roomKey: room.roomKey,
    msgId: sent.id,
    emoji: '😢',
    sender: 'desktop-peer',
    sn: 'Desktop',
    ts: now - 1000
  })

  const snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.deepEqual(snapshot.messages[0].reactions, [
    { emoji: '🔥', count: 1, self: false, people: [{ id: 'desktop-peer', name: 'Desktop' }] }
  ])
  await service.close()
})

// In a busy group every reaction used to count and notify. Now only one to
// a message of yours does, after a restart too; the rest only show in the chat.
test('PeerChat counts and lists a reaction only when it is to one of your messages', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-reaction-news-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const feeds = new Map()
  const service = await new PeerChatService({ sdk: createFakeSdk(feeds), storagePath }).start()
  const room = await service.createRoom({ name: 'Reaction News', username: 'Alice' })
  const mine = await service.sendMessage({ roomKey: room.roomKey, message: 'Mine' })
  const now = Date.now()
  const peer = (id, username) => ({
    id,
    username,
    rooms: [room.roomKey],
    initialSyncCount: 0,
    liveRate: { count: 0, resetsAt: now + 60_000 }
  })
  const desktop = peer('desktop-peer', 'Desktop')
  const other = peer('other-peer', 'Other')
  await service.handlePeerMessage(desktop, {
    id: 'theirs',
    roomKey: room.roomKey,
    sn: 'Desktop',
    ...encryptPeerChatMessage('Theirs', room.roomKey),
    ts: now + 1_000
  })
  const listed = () => service.listRooms().find((entry) => entry.roomKey === room.roomKey)
  assert.equal(listed().unreadCount, 1)
  assert.equal(listed().lastMessage.message, 'Theirs')

  const react = (from, msgId, emoji, id, ts) => service.handlePeerMessage(from, {
    type: 'reaction', id, roomKey: room.roomKey, msgId, emoji, sender: from.id, sn: from.username, ts
  })
  await react(other, 'theirs', '🔥', 'to-theirs', now + 2_000)
  assert.equal(listed().unreadCount, 1)
  assert.equal(listed().lastMessage.message, 'Theirs')

  await react(other, mine.id, '👍', 'to-mine', now + 3_000)
  assert.equal(listed().unreadCount, 2)
  assert.equal(listed().lastMessage.message, 'reacted 👍')
  assert.equal(listed().lastMessage.senderName, 'Other')

  // Taking one back is not news either.
  await react(other, mine.id, '', 'took-back', now + 4_000)
  assert.equal(listed().unreadCount, 2)
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(cloneFeeds(feeds)), storagePath }).start()
  const restartedListed = () => restarted.listRooms().find((entry) => entry.roomKey === room.roomKey)
  const before = restartedListed().unreadCount
  await restarted.handlePeerMessage(peer('desktop-peer', 'Desktop'), {
    type: 'reaction', id: 'after-restart', roomKey: room.roomKey, msgId: mine.id, emoji: '😂', sender: 'desktop-peer', sn: 'Desktop', ts: now + 5_000
  })
  await restarted.handlePeerMessage(peer('other-peer', 'Other'), {
    type: 'reaction', id: 'after-restart-theirs', roomKey: room.roomKey, msgId: 'theirs', emoji: '😮', sender: 'other-peer', sn: 'Other', ts: now + 6_000
  })
  assert.equal(restartedListed().unreadCount, before + 1)
  assert.equal(restartedListed().lastMessage.message, 'reacted 😂')
  await restarted.close()
})

test('PeerChat says who put each reaction on a message, first first', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-reactors-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Reactors', username: 'Alice' })
  const sent = await service.sendMessage({ roomKey: room.roomKey, message: 'React here' })
  const now = Date.now()
  const react = (id, username, emoji, ts) => service.handlePeerMessage({
    id,
    username,
    rooms: [room.roomKey],
    initialSyncCount: 0,
    liveRate: { count: 0, resetsAt: now + 60_000 }
  }, { type: 'reaction', id: `${id}-reaction`, roomKey: room.roomKey, msgId: sent.id, emoji, sender: id, sn: username, ts })

  await react('second-peer', 'Test Second', '👍', now - 2_000)
  await react('first-peer', 'Test First', '👍', now - 3_000)
  await react('heart-peer', 'Test Heart', '❤️', now - 1_000)
  await service.reactToMessage({ roomKey: room.roomKey, msgId: sent.id, emoji: '👍' })
  let snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.deepEqual(snapshot.messages[0].reactions, [
    {
      emoji: '👍',
      count: 3,
      self: true,
      people: [
        { id: 'first-peer', name: 'Test First' },
        { id: 'second-peer', name: 'Test Second' },
        { id: service.localId, name: 'Alice', self: true }
      ]
    },
    { emoji: '❤️', count: 1, self: false, people: [{ id: 'heart-peer', name: 'Test Heart' }] }
  ])

  // A crowd is counted whole, and the first hundred named.
  for (let index = 0; index < 105; index += 1) {
    await react(`crowd-${String(index).padStart(3, '0')}`, `Test Crowd ${index}`, '🔥', now - 10_000 + index)
  }
  snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  const crowd = snapshot.messages[0].reactions.find((reaction) => reaction.emoji === '🔥')
  assert.equal(crowd.count, 105)
  assert.equal(crowd.people.length, 100)
  assert.equal(crowd.people[0].name, 'Test Crowd 0')
  await service.close()
})

test('a muted chat keeps its count on its row, but the app\'s icon counts only its mentions', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-muted-badge-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice' })
  await service.joinRoom({ roomKey: ROOM_KEY })
  const room = service.rooms.get(ROOM_KEY)
  room.unreadCount = 5
  room.unreadMentions = 0
  assert.equal(service.getUnreadTotal(), 5)
  service.setRoomMuted({ roomKey: ROOM_KEY, muted: true })
  assert.equal(service.listRooms()[0].unreadCount, 5)
  assert.equal(service.getUnreadTotal(), 0)
  // A mention still notifies in a muted chat, so it still counts.
  room.unreadMentions = 2
  assert.equal(service.getUnreadTotal(), 2)
  await service.close()
})

test('PeerChat persists bounded unread and mention counts and clears them for active rooms', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-unread-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const feeds = new Map()
  const service = await new PeerChatService({ sdk: createFakeSdk(feeds), storagePath }).start()
  const room = await service.createRoom({ name: 'Unread Room', username: 'Alice Mobile' })
  const peer = {
    id: 'desktop-peer',
    username: 'Desktop',
    rooms: [room.roomKey],
    initialSyncCount: 0,
    liveRate: { count: 0, resetsAt: Date.now() + 60_000 }
  }

  await service.handlePeerMessage(peer, {
    id: 'desktop-mention',
    roomKey: room.roomKey,
    sn: 'Desktop',
    ...encryptPeerChatMessage('Hello @alice mobile', room.roomKey),
    ts: Date.now() + 1_000
  })
  let listed = service.listRooms()[0]
  assert.equal(listed.unreadCount, 1)
  assert.equal(listed.unreadMentions, 1)
  assert.equal(service.getUnreadTotal(), 1)
  assert.equal(Number.isSafeInteger(listed.lastReadTs), true)
  const previousLastReadTs = listed.lastReadTs

  const active = service.setActiveRoom({ roomKey: room.roomKey })
  assert.equal(active.rooms[0].unreadCount, 0)
  assert.equal(service.getUnreadTotal(), 0)
  assert.equal(active.rooms[0].lastReadTs >= previousLastReadTs, true)
  await service.handlePeerMessage(peer, {
    id: 'desktop-active-message',
    roomKey: room.roomKey,
    sn: 'Desktop',
    ...encryptPeerChatMessage('Visible now', room.roomKey),
    ts: Date.now() + 2_000
  })
  assert.equal(service.listRooms()[0].unreadCount, 0)

  service.setActiveRoom({ roomKey: null })
  await service.handlePeerMessage(peer, {
    id: 'desktop-unread-message',
    roomKey: room.roomKey,
    sn: 'Desktop',
    ...encryptPeerChatMessage('Read later', room.roomKey),
    ts: Date.now() + 3_000
  })
  assert.equal(service.listRooms()[0].unreadCount, 1)
  assert.equal(service.getUnreadTotal(), 1)
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(cloneFeeds(feeds)), storagePath }).start()
  listed = restarted.listRooms()[0]
  assert.equal(listed.unreadCount, 1)
  assert.equal(listed.unreadMentions, 0)
  assert.equal(Number.isSafeInteger(listed.lastReadTs), true)
  await restarted.close()
})

// After a restart PeerChat waited for the network before anything showed:
// every room, one after another, each until the DHT took its announcement.
// With the internet down that is seconds a room, and the app sat loading.
test('PeerChat starts without waiting for the network to take its rooms', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-start-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const feeds = new Map()
  const first = await new PeerChatService({ sdk: createFakeSdk(feeds), storagePath }).start()
  const rooms = []
  for (const name of ['One', 'Two', 'Three']) rooms.push(await first.createRoom({ name, username: 'Ada' }))
  await first.close()

  // A network that never answers.
  const sdk = createFakeSdk(cloneFeeds(feeds))
  let flushes = 0
  sdk.swarm.flush = () => { flushes += 1; return new Promise(() => {}) }
  const started = await Promise.race([
    new PeerChatService({ sdk, storagePath }).start(),
    new Promise((resolve) => setTimeout(() => resolve(null), 1000))
  ])
  assert.ok(started, 'start waited on the network')
  for (const room of rooms) assert.ok(sdk.joined.includes(derivePeerChatTopic(room.roomKey).toString('hex')))
  assert.equal(flushes, 1)
  assert.equal(started.listRooms().length, 3)
  await started.close()
})

test('PeerChat counts a mention of any of your devices, and not of a longer name', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-mention-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(new Map()), storagePath }).start()
  const room = await service.createRoom({ name: 'Mentions', username: 'Ada' })
  const stored = service.rooms.get(room.roomKey)
  stored.members = [...(stored.members || []), { id: 'a1b2c3d4', username: 'Ada Lovelace', bio: '', avatar: null }]
  const peer = {
    id: 'desktop-peer',
    username: 'Sam',
    rooms: [room.roomKey],
    initialSyncCount: 0,
    liveRate: { count: 0, resetsAt: Date.now() + 60_000 }
  }
  const send = (id, text, at) => service.handlePeerMessage(peer, {
    id,
    roomKey: room.roomKey,
    sn: 'Sam',
    ...encryptPeerChatMessage(text, room.roomKey),
    ts: Date.now() + at
  })

  await send('other-device', '@Ada@desktop1 look at this', 1_000)
  assert.equal(service.listRooms()[0].unreadMentions, 1)
  await send('longer-name', '@Ada Lovelace look at this', 2_000)
  await send('address', 'mail ada@Ada.example', 3_000)
  assert.equal(service.listRooms()[0].unreadCount, 3)
  assert.equal(service.listRooms()[0].unreadMentions, 1)
  await service.close()
})

test('PeerChat exposes participant profiles from desktop profile and join frames', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-members-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Members', username: 'Alice Mobile' })
  const peer = createFakePeer('deadbeef', '')
  peer.rooms = [room.roomKey]
  service.peers.set(peer.connection, peer)

  const avatar = 'data:image/png;base64,YQ=='
  await service.handlePeerMessage(peer, {
    type: 'join',
    roomKey: room.roomKey,
    username: 'Desktop User',
    bio: 'Desktop bio',
    avatar
  })
  assert.deepEqual(listedMembers(service), [
    { id: service.localId, username: 'Alice Mobile', bio: '', avatar: null, self: true, online: true },
    { id: 'deadbeef', username: 'Desktop User', bio: 'Desktop bio', avatar, self: false, online: true }
  ])

  await service.handlePeerMessage(peer, { type: 'profile', username: '<invalid>', bio: '', avatar: null })
  assert.equal(listedMembers(service)[1].username, 'Desktop User')
  assert.equal(listedMembers(service)[1].avatar, null)
  service.peers.delete(peer.connection)
  assert.equal(listedMembers(service)[1].online, false)
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  assert.deepEqual(listedMembers(restarted).map(({ id, username, online }) => ({ id, username, online })), [
    { id: restarted.localId, username: 'Alice Mobile', online: true },
    { id: 'deadbeef', username: 'Desktop User', online: false }
  ])
  await restarted.close()
})

test('PeerChat accepts valid room history from before the local join time', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-prejoin-history-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Mobile' })
  const peer = createFakePeer('desktop-peer', 'Desktop')

  await service.handlePeerMessage(peer, {
    type: 'sync',
    id: 'message-before-mobile-joined',
    roomKey: ROOM_KEY,
    sender: 'desktop-peer',
    sn: 'Desktop',
    ...encryptPeerChatMessage('Earlier room history', ROOM_KEY),
    ts: Date.now() - 60_000
  })

  const snapshot = await service.getSnapshot({ roomKey: ROOM_KEY, version: -1 })
  assert.equal(snapshot.messages.length, 1)
  assert.equal(snapshot.messages[0].message, 'Earlier room history')
  await service.close()
})

// A join was written into the room and never shown: only moderation notices
// came back with the history, so a phone never said who had turned up.
test('PeerChat shows who joined a room, once', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-join-line-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Joins', username: 'Alice' })
  const peer = createFakePeer('deadbeef', '')
  peer.rooms = [room.roomKey]
  service.peers.set(peer.connection, peer)

  const joinedAt = Date.now() - 1000
  const join = {
    type: 'join',
    roomKey: room.roomKey,
    username: 'Bob',
    id: `${wireRoom(room.roomKey)}-deadbeef-join-${joinedAt}`,
    ts: joinedAt
  }
  await service.handlePeerMessage(peer, join)
  // Every new connection announces the same join again.
  await service.handlePeerMessage(peer, join)

  const snapshot = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.deepEqual(
    snapshot.messages.map(({ message, system, timestamp }) => ({ message, system, timestamp })),
    [{ message: 'Bob joined', system: true, timestamp: joinedAt }]
  )
  service.peers.delete(peer.connection)
  await service.close()
})

test('PeerChat persists profile metadata and lets only hosts update room metadata', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-metadata-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const feeds = new Map()
  const service = await new PeerChatService({ sdk: createFakeSdk(feeds), storagePath }).start()
  service.setProfile({ username: 'Alice', bio: 'Mobile profile', linkPreview: false })
  const room = await service.createRoom({ name: 'Original', bio: 'First bio' })
  assert.equal(room.createdBy, service.localId)
  assert.equal(room.createdByName, 'Alice')
  assert.equal(Number.isSafeInteger(room.createdAt), true)

  const updated = service.updateRoom({
    roomKey: room.roomKey,
    name: 'Renamed',
    bio: 'Room details',
    link: 'https://example.com/chat'
  })
  assert.equal(updated.room.name, 'Renamed')
  assert.equal(updated.room.bio, 'Room details')
  assert.equal(updated.room.link, 'https://example.com/chat')
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(cloneFeeds(feeds)), storagePath }).start()
  assert.equal(restarted.getProfile().bio, 'Mobile profile')
  assert.equal(restarted.getProfile().linkPreview, false)
  assert.equal(restarted.listRooms()[0].name, 'Renamed')
  assert.equal(restarted.listRooms()[0].bio, 'Room details')
  await restarted.close()

  const clientPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-client-metadata-'))
  t.after(() => rm(clientPath, { recursive: true, force: true }))
  const client = await new PeerChatService({ sdk: createFakeSdk(), storagePath: clientPath }).start()
  await client.joinRoom({ roomKey: ROOM_KEY, username: 'Client' })
  assert.throws(
    () => client.updateRoom({ roomKey: ROOM_KEY, name: 'Spoofed' }),
    /Only the person who made this room/
  )
  await client.close()
})

test('PeerChat persists and synchronizes host-owned room moderation settings', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-moderation-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const frames = []
  const feeds = new Map()
  const service = await new PeerChatService({ sdk: createFakeSdk(feeds), storagePath }).start()
  const room = await service.createRoom({
    name: 'Moderated room',
    username: 'Host',
    moderation: { abuseFilter: false, nsfwFilter: true, spamRateLimit: 15 }
  })
  assert.deepEqual(room.moderation, {
    abuseFilter: false,
    nsfwFilter: true,
    spamRateLimit: 15,
    adultDomainFilter: true,
    explicitMediaFilter: true,
    graphicMediaFilter: true
  })

  const peer = createFakePeer('desktop-peer', 'Desktop', frames)
  peer.rooms = [room.roomKey]
  service.sendRoomMeta(peer, room.roomKey)
  assert.deepEqual(frames.at(-1).moderation, room.moderation)
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(cloneFeeds(feeds)), storagePath }).start()
  assert.deepEqual(restarted.listRooms()[0].moderation, room.moderation)
  await restarted.close()

  const clientPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-client-moderation-'))
  t.after(() => rm(clientPath, { recursive: true, force: true }))
  const client = await new PeerChatService({ sdk: createFakeSdk(), storagePath: clientPath }).start()
  await client.joinRoom({ roomKey: room.roomKey, username: 'Client' })
  // Unsigned settings, as an older build sends them, count only from the
  // creator's own connection. Signed ones come from anyone: see
  // peerchat-room-details-flow.test.mjs.
  const stranger = createFakePeer('0c0c0c0c', 'Stranger')
  stranger.rooms = [room.roomKey]
  await client.handlePeerMessage(stranger, {
    type: 'room-meta',
    roomKey: room.roomKey,
    moderation: { abuseFilter: false, nsfwFilter: false, spamRateLimit: 50, adultDomainFilter: false }
  })
  assert.deepEqual(client.listRooms()[0].moderation, {
    abuseFilter: true, nsfwFilter: true, spamRateLimit: 10, adultDomainFilter: true, explicitMediaFilter: true, graphicMediaFilter: true
  })
  const hostPeer = createFakePeer('07070707', 'Host')
  hostPeer.rooms = [room.roomKey]
  await client.handlePeerMessage(hostPeer, {
    type: 'room-meta',
    roomKey: room.roomKey,
    createdBy: '07070707',
    creatorKey: '07'.repeat(32),
    moderation: room.moderation
  })
  assert.deepEqual(client.listRooms()[0].moderation, room.moderation)
  await client.close()
})

test('PeerChat blocks outgoing content before it reaches the encrypted feed', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-outgoing-moderation-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Room', username: 'Alice' })

  await assert.rejects(
    service.sendMessage({ roomKey: room.roomKey, message: 'please stfu' }),
    /Message blocked/
  )
  assert.equal(service.feeds.get(room.roomKey).length, 0)
  await service.close()
})

test('PeerChat filters synced history without escalating the relaying peer', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-sync-moderation-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Mobile' })
  const peer = createFakePeer('desktop-peer', 'Desktop')
  peer.initialSyncCount = 0

  // Somebody else's history counts only signed by its author.
  const author = crypto.keyPair(Buffer.alloc(32, 3))
  const authorId = author.publicKey.toString('hex').slice(0, 8)
  const topic = derivePeerChatTopic(ROOM_KEY).toString('hex')
  for (let index = 0; index < 3; index += 1) {
    const id = `blocked-sync-${index}`
    const ts = Date.now() + index
    const sealed = encryptPeerChatMessage('stfu', ROOM_KEY)
    await service.handlePeerMessage(peer, {
      type: 'sync',
      id,
      roomKey: ROOM_KEY,
      sender: authorId,
      sn: 'History author',
      ...sealed,
      ts,
      ...signMessage({ topic, id, ts, sn: 'History author' }, sealed, author)
    })
  }
  await service.handlePeerMessage(peer, {
    id: 'safe-live-message',
    roomKey: ROOM_KEY,
    sn: 'Desktop',
    ...encryptPeerChatMessage('Safe live message', ROOM_KEY),
    ts: Date.now() + 4
  })

  const snapshot = await service.getSnapshot({ roomKey: ROOM_KEY, version: -1 })
  assert.equal(snapshot.messages.filter((message) => message.system).length, 3)
  assert.equal(snapshot.messages.at(-1).message, 'Safe live message')
  await service.close()
})

test('PeerChat escalates repeated live violations and drops a kicked peer', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-live-moderation-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Mobile' })
  const peer = createFakePeer('desktop-peer', 'Desktop')
  peer.initialSyncCount = 0

  for (let index = 0; index < 3; index += 1) {
    await service.handlePeerMessage(peer, {
      id: `blocked-live-${index}`,
      roomKey: ROOM_KEY,
      sn: 'Desktop',
      ...encryptPeerChatMessage('stfu', ROOM_KEY),
      ts: Date.now() + index
    })
  }
  await service.handlePeerMessage(peer, {
    id: 'dropped-after-kick',
    roomKey: ROOM_KEY,
    sn: 'Desktop',
    ...encryptPeerChatMessage('Safe but blocked during cooldown', ROOM_KEY),
    ts: Date.now() + 4
  })

  const snapshot = await service.getSnapshot({ roomKey: ROOM_KEY, version: -1 })
  assert.equal(snapshot.messages.length, 3)
  assert.match(snapshot.messages.at(-1).message, /temporarily removed/)
  await service.close()
})

test('PeerChat verifies and completes desktop-compatible direct-message invitations', async (t) => {
  const senderPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-sender-'))
  const receiverPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-receiver-'))
  t.after(() => rm(senderPath, { recursive: true, force: true }))
  t.after(() => rm(receiverPath, { recursive: true, force: true }))

  const sender = await new PeerChatService({ sdk: createFakeSdk(new Map(), 7), storagePath: senderPath }).start()
  const receiver = await new PeerChatService({ sdk: createFakeSdk(new Map(), 8), storagePath: receiverPath }).start()
  sender.setProfile({ username: 'Alice', bio: 'Sender' })
  receiver.setProfile({ username: 'Bob', bio: 'Receiver' })

  const inviteFrames = []
  const senderViewOfReceiver = createFakePeer(receiver.localId, 'Bob', inviteFrames)
  sender.peers.set(senderViewOfReceiver.connection, senderViewOfReceiver)
  const outgoing = await sender.createDirectMessage({ peerId: receiver.localId, username: 'Bob' })
  assert.equal(outgoing.room.isDM, true)
  assert.equal(outgoing.room.pendingAcceptance, true)

  const senderPeer = createFakePeer(sender.localId, 'Alice')
  receiver.peers.set(senderPeer.connection, senderPeer)

  // A key this device already holds as something other than a conversation
  // with them is not theirs to name.
  const ownRoom = await receiver.createRoom({ name: 'Bob only', username: 'Bob' })
  await receiver.handlePeerMessage(senderPeer, {
    ...inviteFrames[inviteFrames.length - 1],
    roomKey: ownRoom.roomKey
  })
  assert.equal(receiver.listPendingDirectMessages().length, 0)

  // A key they minted is theirs to name. The handshake already proved who they
  // are, and the key is a secret rather than something anybody could work out
  // from two public peer ids.
  await receiver.handlePeerMessage(senderPeer, inviteFrames.pop())
  assert.equal(receiver.listPendingDirectMessages()[0].fromUsername, 'Alice')

  await receiver.close()
  const restartedReceiver = await new PeerChatService({
    sdk: createFakeSdk(new Map(), 8),
    storagePath: receiverPath
  }).start()
  assert.equal(restartedReceiver.listPendingDirectMessages()[0].roomKey, outgoing.room.roomKey)

  const restartedSenderPeer = createFakePeer(sender.localId, 'Alice')
  restartedReceiver.peers.set(restartedSenderPeer.connection, restartedSenderPeer)

  const acceptFrames = []
  restartedSenderPeer.transport = {
    send: (frame) => acceptFrames.push(JSON.parse(frame)) || true,
    close () {}
  }
  const accepted = await restartedReceiver.acceptDirectMessage({ roomKey: outgoing.room.roomKey })
  assert.equal(accepted.room.pendingAcceptance, false)
  assert.equal(restartedReceiver.listPendingDirectMessages().length, 0)

  await deliver(sender, senderViewOfReceiver, acceptFrames.pop())
  assert.equal(sender.listRooms()[0].pendingAcceptance, false)
  const sent = await sender.sendMessage({ roomKey: outgoing.room.roomKey, message: 'Private hello' })
  assert.equal(sent.message, 'Private hello')

  sender.rooms.get(outgoing.room.roomKey).rejected = true
  await assert.rejects(
    sender.sendMessage({ roomKey: outgoing.room.roomKey, message: 'Blocked message' }),
    /declined/
  )
  const retried = await sender.createDirectMessage({ peerId: receiver.localId, username: 'Bob' })
  assert.equal(retried.room.rejected, false)
  assert.equal(retried.room.pendingAcceptance, true)

  await sender.close()
  await restartedReceiver.close()
})

test('PeerChat lists everyone who has spoken in a room, not just the connected peers', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-members-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice' })
  await service.joinRoom({ roomKey: ROOM_KEY })

  const peer = createFakePeer('bb00bb00', 'Bob')
  service.peers.set(peer.connection, peer)
  await service.handlePeerMessage(peer, {
    id: 'from-bob',
    roomKey: ROOM_KEY,
    sn: 'Bob',
    ...encryptPeerChatMessage('Hello from Bob', ROOM_KEY),
    ts: Date.now()
  })

  // Bob walks away. Desktop still shows him in the room, so mobile has to too.
  service.peers.delete(peer.connection)
  const snapshot = await service.getSnapshot({ roomKey: ROOM_KEY, version: -1 })
  const bob = snapshot.room.members.find((member) => member.username === 'Bob')
  assert.equal(bob?.online, false)
  assert.equal(snapshot.room.members[0].self, true)

  // Remembering him must not hand him the whole room the next time he connects.
  assert.equal(service.peerJoinedAt(ROOM_KEY, peer.id), null)

  await service.close()
  const restarted = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  assert.equal(listedMembers(restarted).some((member) => member.username === 'Bob'), true)
  assert.equal(restarted.peerJoinedAt(ROOM_KEY, peer.id), null)
  await restarted.close()
})

test('a peer cannot grow a room\'s member list without end with made-up people', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-members-flood-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice' })
  await service.joinRoom({ roomKey: ROOM_KEY })
  const peer = createFakePeer('bb00bb00', 'Bob', [])
  const people = (from, count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [
    (from + index).toString(16).padStart(8, '0'),
    { username: `Made Up ${from + index}`, bio: '' }
  ]))
  const stored = () => service.rooms.get(ROOM_KEY).members.length

  // A real peer shares at most 100 people, so one list adds no more than that.
  await service.handlePeerMessage(peer, { type: 'members-list', roomKey: ROOM_KEY, members: people(0x10000, 5000) })
  assert.equal(stored(), 100)

  // And the list a phone keeps stops at 10,000 names, however many lists come.
  service.rooms.get(ROOM_KEY).members = Object.entries(people(0x20000, 9990))
    .map(([id, member]) => ({ id, ...member, avatar: null }))
  service.mergeMembersList(ROOM_KEY, people(0x30000, 100))
  assert.equal(stored(), 10000)
  service.mergeMembersList(ROOM_KEY, people(0x40000, 100))
  assert.equal(stored(), 10000)

  // A list already grown past that by an older version is cut back on load.
  service.rooms.get(ROOM_KEY).members = Object.entries(people(0x50000, 10500))
    .map(([id, member]) => ({ id, ...member, avatar: null }))
  await service.close()
  const restarted = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  assert.equal(restarted.rooms.get(ROOM_KEY).members.length, 10000)
  await restarted.close()
})

test('PeerChat exchanges room member lists with peers the desktop way', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-members-list-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice' })
  await service.joinRoom({ roomKey: ROOM_KEY })

  const frames = []
  const peer = createFakePeer('bb00bb00', 'Bob', frames)

  // Desktop keys members by peer id, so the wire shape has to match.
  await service.handlePeerMessage(peer, {
    type: 'members-list',
    roomKey: ROOM_KEY,
    members: {
      cc00cc00: { username: 'Carol', bio: 'Third', avatar: CAROL_AVATAR, joinedAt: 1 },
      dd00dd00: { username: 'Dave', bio: '' },
      '': { username: 'Nobody' },
      ee00ee00: { username: '' }
    }
  })

  const names = listedMembers(service).map((member) => member.username).sort()
  assert.deepEqual(names, ['Alice', 'Carol', 'Dave'])

  // A third party does not get to set a join time: that decides which history
  // the peer is sent, and only they can announce it.
  assert.equal(service.peerJoinedAt(ROOM_KEY, 'cc00cc00'), null)

  // Pictures ride along, so an offline member is not a grey circle.
  assert.equal(listedMembers(service).find((m) => m.id === 'cc00cc00').avatar, CAROL_AVATAR)

  // Someone already lifted out of the feed has a name and nothing else. A peer
  // that knows them fills in the rest rather than being ignored as a duplicate.
  service.rooms.get(ROOM_KEY).members.push({ id: '11002200', username: 'Eve', bio: '', avatar: null })
  await service.handlePeerMessage(peer, {
    type: 'members-list',
    roomKey: ROOM_KEY,
    members: { 11002200: { username: 'Eve', bio: 'Back again', avatar: CAROL_AVATAR } }
  })
  const eve = listedMembers(service).find((m) => m.id === '11002200')
  assert.equal(eve.avatar, CAROL_AVATAR)
  assert.equal(eve.bio, 'Back again')

  // What we have seen from that person directly always wins.
  await service.handlePeerMessage(peer, {
    type: 'members-list',
    roomKey: ROOM_KEY,
    members: { 11002200: { username: 'Eve', bio: 'Stale', avatar: null } }
  })
  assert.equal(listedMembers(service).find((m) => m.id === '11002200').bio, 'Back again')

  // And we hand ours back the same way.
  service.shareMembers(peer, ROOM_KEY)
  const shared = frames.find((frame) => frame.type === 'members-list')
  assert.equal(shared.room, wireRoom(ROOM_KEY))
  assert.equal(shared.roomKey, undefined)
  assert.equal(shared.members.cc00cc00.username, 'Carol')
  assert.equal(shared.members.cc00cc00.avatar, CAROL_AVATAR)

  // A crowded room is split so no single line is refused on the other side.
  const crowded = []
  service.rooms.get(ROOM_KEY).members = Array.from({ length: 64 }, (_, index) => ({
    id: index.toString(16).padStart(8, '0'),
    username: `Member ${index}`,
    bio: '',
    avatar: CAROL_AVATAR
  }))
  const many = createFakePeer('ff00ff00', 'Watcher', crowded)
  service.shareMembers(many, ROOM_KEY)
  const lists = crowded.filter((frame) => frame.type === 'members-list')
  assert.ok(lists.length > 1, 'a crowded room has to be split')
  const seen = new Set()
  for (const frame of lists) {
    assert.ok(
      Buffer.byteLength(JSON.stringify(frame)) < MAX_PEERCHAT_FRAME_BYTES,
      'an oversized line is dropped whole by the receiver'
    )
    for (const [id, member] of Object.entries(frame.members)) {
      seen.add(id)
      assert.equal(member.avatar, CAROL_AVATAR, 'splitting is not an excuse to drop the picture')
    }
  }
  assert.equal(seen.size, 64)
  await service.close()
})

// No limit on who is in a room, as on desktop. A phone that kept 99 had
// someone who came later as plain text in "@name" and missing from People.
test('PeerChat keeps everyone who has been in a room, with no limit, after a restart too', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-no-member-limit-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice' })
  await service.joinRoom({ roomKey: ROOM_KEY })

  const room = service.rooms.get(ROOM_KEY)
  room.members = Array.from({ length: 250 }, (_, index) => ({
    id: index.toString(16).padStart(8, '0'),
    username: `Ghost ${index}`,
    bio: '',
    avatar: null
  }))

  const joinTs = Date.now()
  const peer = createFakePeer('aa00aa00', 'Live Peer')
  assert.equal(service.rememberRoomMember(room, peer, joinTs), true)
  assert.equal(service.peerJoinedAt(ROOM_KEY, peer.id), joinTs)
  assert.equal(room.members.length, 251)
  assert.ok(room.members.some((member) => member.username === 'Ghost 0'), 'nobody gave up a place')

  // Someone who came later, from another member's list.
  const frames = []
  await service.handlePeerMessage(createFakePeer('bb00bb00', 'Bob', frames), {
    type: 'members-list',
    roomKey: ROOM_KEY,
    members: { cc00cc00: { username: 'JustSomeGuy', bio: '' } }
  })
  const listed = listedMembers(service)
  assert.equal(listed.length, 253, 'Alice, 250 ghosts, the live peer and the newcomer')
  assert.ok(listed.some((member) => member.username === 'JustSomeGuy'))
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const again = listedMembers(restarted)
  assert.equal(again.length, 253)
  assert.ok(again.some((member) => member.username === 'JustSomeGuy'))
  await restarted.close()
})

test('PeerChat sends each connection the newest 100 people, as desktop does', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-share-newest-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice' })
  await service.joinRoom({ roomKey: ROOM_KEY })
  service.rooms.get(ROOM_KEY).members = Array.from({ length: 150 }, (_, index) => ({
    id: index.toString(16).padStart(8, '0'),
    username: `Member ${index}`,
    bio: '',
    avatar: null,
    joinedAt: 1000 + index
  }))

  const frames = []
  service.shareMembers(createFakePeer('ff00ff00', 'Watcher', frames), ROOM_KEY)
  const shared = new Set(frames.filter((frame) => frame.type === 'members-list').flatMap((frame) => Object.keys(frame.members)))
  assert.equal(shared.size, 100)
  assert.ok(shared.has((149).toString(16).padStart(8, '0')), 'the newest is sent')
  assert.ok(!shared.has((0).toString(16).padStart(8, '0')), 'the oldest waits for someone else to send them')
  await service.close()
})

test('PeerChat keeps pictures from other people\'s lists for up to 100 people a room, and every name', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-listed-pictures-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice' })
  await service.joinRoom({ roomKey: ROOM_KEY })

  const peer = createFakePeer('bb00bb00', 'Bob')
  for (let batch = 0; batch < 3; batch++) {
    const members = {}
    for (let index = 0; index < 60; index++) {
      const n = batch * 60 + index
      members[(0x10000000 + n).toString(16)] = { username: `Person ${n}`, bio: 'hi', avatar: CAROL_AVATAR }
    }
    await service.handlePeerMessage(peer, { type: 'members-list', roomKey: ROOM_KEY, members })
  }

  const kept = service.rooms.get(ROOM_KEY).members
  assert.equal(kept.length, 180, 'every name is kept')
  assert.equal(kept.filter((member) => member.avatar).length, 100, 'pictures stop at 100')
  assert.ok(kept.every((member) => member.bio === 'hi'))
  await service.close()
})

test('PeerChat refuses a rename that collides with someone already in a room', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-rename-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice', bio: 'First' })
  await service.joinRoom({ roomKey: ROOM_KEY })

  const peer = createFakePeer('cc00cc00', 'Bob')
  service.peers.set(peer.connection, peer)

  assert.throws(() => service.setProfile({ username: 'bob' }), /already taken/)
  assert.throws(() => service.setProfile({ username: 'Bob' }), /already taken/)

  // Keeping the same name while editing the rest of the profile is not a rename.
  assert.equal(service.setProfile({ username: 'Alice', bio: 'Second' }).bio, 'Second')
  assert.equal(service.setProfile({ username: 'Carol' }).username, 'Carol')

  // An offline member counts too, the same as a connected one.
  service.peers.delete(peer.connection)
  service.rooms.get(ROOM_KEY).members = [{ id: 'cc00cc00', username: 'Bob', bio: '', avatar: null }]
  assert.throws(() => service.setProfile({ username: 'Bob' }), /already taken/)
  await service.close()
})

test('PeerChat opens a direct room for an offline peer and invites them on reconnect', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-offline-dm-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Alice' })
  await service.joinRoom({ roomKey: ROOM_KEY })

  // Bob was here once, then left. His name is all we have.
  const bobId = 'bb00bb00'
  service.rooms.get(ROOM_KEY).members = [{ id: bobId, username: 'Bob', bio: 'Away', avatar: null }]

  const outgoing = await service.createDirectMessage({ peerId: bobId })
  assert.equal(outgoing.room.isDM, true)
  assert.equal(outgoing.room.pendingAcceptance, true)
  assert.equal(outgoing.room.name, 'Bob', 'falls back to the name we last saw')

  const frames = []
  const bob = createFakePeer(bobId, 'Bob', frames)
  bob.active = false
  bob.rooms = [outgoing.room.roomKey]
  service.pendingPeers.set(bob.connection, bob)
  service.activatePeer(bob)

  const invite = frames.find((frame) => frame.type === 'dm-invite')
  assert.equal(invite?.roomKey, outgoing.room.roomKey)
  await service.close()
})

// Blocked on one device, the person's other device sent the request straight
// back. A block covers every device that proves it is that person's.
test('PeerChat blocks every device of the person, and keeps that across a restart', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-block-person-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const person = 'ab'.repeat(32)
  const service = await new PeerChatService({ sdk: createFakeSdk(new Map(), 31), storagePath }).start()
  service.setProfile({ username: 'Test Cai', bio: '' })

  const laptop = createFakePeer('a1a1a1a1', 'Test Ana')
  laptop.person = person
  service.peers.set(laptop.connection, laptop)
  const desktop = createFakePeer('a2a2a2a2', 'Test Ana@desktop')
  desktop.connection = { ...desktop.connection }
  desktop.person = person
  service.peers.set(desktop.connection, desktop)
  const stranger = createFakePeer('b3b3b3b3', 'Test Ben')
  stranger.connection = { ...stranger.connection }
  service.peers.set(stranger.connection, stranger)
  service.pendingDirectMessages.set('cd'.repeat(32), { roomKey: 'cd'.repeat(32), fromId: 'a2a2a2a2', fromUsername: 'Test Ana@desktop', receivedAt: Date.now() })

  const blocked = await service.blockPeer({ peerId: 'a1a1a1a1', username: 'Test Ana' })
  assert.equal(blocked.blockedPeers[0].person, person)
  assert.equal(service.isPeerBlocked('a1a1a1a1'), true)
  assert.equal(service.isPeerBlocked('a2a2a2a2'), true, 'their other device')
  assert.equal(service.isPeerBlocked('b3b3b3b3'), false, 'somebody else')
  assert.equal(service.pendingDirectMessages.size, 0, 'the request from their other device goes')
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(new Map(), 31), storagePath }).start()
  t.after(() => restarted.close())
  const back = createFakePeer('a2a2a2a2', 'Test Ana@desktop')
  back.person = person
  restarted.peers.set(back.connection, back)
  assert.equal(restarted.isPeerBlocked('a2a2a2a2'), true)
  await restarted.unblockPeer({ peerId: 'a1a1a1a1' })
  assert.equal(restarted.isPeerBlocked('a2a2a2a2'), false)
})

test('PeerChat blocking stops direct messages both ways, hides them, and survives a restart', async (t) => {
  const senderPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-block-sender-'))
  const receiverPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-block-receiver-'))
  t.after(() => rm(senderPath, { recursive: true, force: true }))
  t.after(() => rm(receiverPath, { recursive: true, force: true }))

  const sender = await new PeerChatService({ sdk: createFakeSdk(new Map(), 11), storagePath: senderPath }).start()
  const receiver = await new PeerChatService({ sdk: createFakeSdk(new Map(), 12), storagePath: receiverPath }).start()
  sender.setProfile({ username: 'Alice', bio: 'Sender' })
  receiver.setProfile({ username: 'Bob', bio: 'Receiver' })

  const inviteFrames = []
  const senderViewOfReceiver = createFakePeer(receiver.localId, 'Bob', inviteFrames)
  sender.peers.set(senderViewOfReceiver.connection, senderViewOfReceiver)
  const outgoing = await sender.createDirectMessage({ peerId: receiver.localId, username: 'Bob' })

  const blockedFrames = []
  const senderPeer = createFakePeer(sender.localId, 'Alice', blockedFrames)
  receiver.peers.set(senderPeer.connection, senderPeer)

  const blocked = await receiver.blockPeer({ peerId: sender.localId, username: 'Alice' })
  assert.equal(blocked.blockedPeers.length, 1)
  assert.equal(blocked.blockedPeers[0].username, 'Alice')
  assert.equal(receiver.isPeerBlocked(sender.localId), true)

  // The invite arrives after the block, so it never becomes a request.
  await receiver.handlePeerMessage(senderPeer, inviteFrames.pop())
  assert.equal(receiver.listPendingDirectMessages().length, 0)

  const notice = blockedFrames.pop()
  assert.equal(notice.type, 'dm-blocked')
  await deliver(sender, senderViewOfReceiver, notice)
  const senderSide = sender.listRooms().find((room) => room.roomKey === outgoing.room.roomKey)
  assert.equal(senderSide.blockedByPeer, true)
  // A block is not a decline: it reads differently and cannot be retried.
  assert.equal(senderSide.rejected, false)
  await assert.rejects(
    sender.sendMessage({ roomKey: outgoing.room.roomKey, message: 'Still trying' }),
    /blocked your direct messages/
  )

  // Asking again clears the flag and re-sends, otherwise an unblock on Bob's
  // side would leave Alice permanently locked out with no way back.
  const retried = await sender.createDirectMessage({ peerId: receiver.localId, username: 'Bob' })
  assert.equal(retried.room.blockedByPeer, false)
  assert.equal(retried.room.pendingAcceptance, true)
  assert.equal(inviteFrames.at(-1)?.type, 'dm-invite', 'the retry goes back out')

  // Still blocked, so the same answer comes back.
  await receiver.handlePeerMessage(senderPeer, inviteFrames.pop())
  await deliver(sender, senderViewOfReceiver, blockedFrames.pop())
  assert.equal(sender.listRooms().find((room) => room.roomKey === outgoing.room.roomKey).blockedByPeer, true)

  // Blocking is one way. Alice can still open the room, Bob cannot start one.
  await assert.rejects(
    receiver.createDirectMessage({ peerId: sender.localId, username: 'Alice' }),
    /Unblock/
  )

  // An accepted direct room goes quiet too. Unblocked first as the control, so
  // the assertion below cannot pass just because the room was never wired up.
  const directRoom = await receiver.joinRoom({ roomKey: outgoing.room.roomKey })
  Object.assign(receiver.rooms.get(directRoom.roomKey), { isDM: true, dmWith: sender.localId })
  senderPeer.rooms.push(directRoom.roomKey)

  await receiver.unblockPeer({ peerId: sender.localId })
  await receiver.handlePeerMessage(senderPeer, {
    id: 'allowed-dm-message',
    roomKey: directRoom.roomKey,
    sn: 'Alice',
    ...encryptPeerChatMessage('Before the block', directRoom.roomKey),
    ts: Date.now()
  })
  assert.equal((await receiver.getSnapshot({ roomKey: directRoom.roomKey, version: -1 })).messages.length, 1)

  await receiver.blockPeer({ peerId: sender.localId, username: 'Alice' })
  await receiver.handlePeerMessage(senderPeer, {
    id: 'blocked-dm-message',
    roomKey: directRoom.roomKey,
    sn: 'Alice',
    ...encryptPeerChatMessage('After the block', directRoom.roomKey),
    ts: Date.now() + 1
  })
  // Everything they sent is hidden, including what came before the block.
  assert.equal((await receiver.getSnapshot({ roomKey: directRoom.roomKey, version: -1 })).messages.length, 0)
  // Unblocking brings back what was kept. What arrived while blocked never was.
  await receiver.unblockPeer({ peerId: sender.localId })
  const dmMessages = (await receiver.getSnapshot({ roomKey: directRoom.roomKey, version: -1 })).messages
  assert.deepEqual(dmMessages.map((message) => message.message), ['Before the block'])
  await receiver.blockPeer({ peerId: sender.localId, username: 'Alice' })

  await receiver.close()
  const restarted = await new PeerChatService({
    sdk: createFakeSdk(new Map(), 12),
    storagePath: receiverPath
  }).start()
  assert.equal(restarted.isPeerBlocked(sender.localId), true)
  assert.equal(restarted.listBlockedPeers()[0].username, 'Alice')

  const unblocked = await restarted.unblockPeer({ peerId: sender.localId })
  assert.deepEqual(unblocked.blockedPeers, [])
  assert.equal(restarted.isPeerBlocked(sender.localId), false)
  await assert.rejects(restarted.unblockPeer({ peerId: sender.localId }), /not blocked/)
  await assert.rejects(restarted.blockPeer({ peerId: restarted.localId }), /cannot block yourself/)

  await sender.close()
  await restarted.close()
})

// A direct chat left on one side used to tell the other side nothing, so they
// went on writing into a chat nobody read.
async function openDirectChat (t, prefix) {
  const alicePath = await mkdtemp(path.join(tmpdir(), `peersky-peerchat-${prefix}-alice-`))
  const bobPath = await mkdtemp(path.join(tmpdir(), `peersky-peerchat-${prefix}-bob-`))
  t.after(() => rm(alicePath, { recursive: true, force: true }))
  t.after(() => rm(bobPath, { recursive: true, force: true }))
  const alice = await new PeerChatService({ sdk: createFakeSdk(new Map(), 21), storagePath: alicePath }).start()
  const bob = await new PeerChatService({ sdk: createFakeSdk(new Map(), 22), storagePath: bobPath }).start()
  alice.setProfile({ username: 'Alice' })
  bob.setProfile({ username: 'Bob' })

  const toBob = []
  const bobAtAlice = createFakePeer(bob.localId, 'Bob', toBob)
  alice.peers.set(bobAtAlice.connection, bobAtAlice)
  const { room } = await alice.createDirectMessage({ peerId: bob.localId, username: 'Bob' })

  const toAlice = []
  const aliceAtBob = createFakePeer(alice.localId, 'Alice', toAlice)
  bob.peers.set(aliceAtBob.connection, aliceAtBob)
  await bob.handlePeerMessage(aliceAtBob, toBob.pop())
  await bob.acceptDirectMessage({ roomKey: room.roomKey })
  await deliver(alice, bobAtAlice, toAlice.pop())
  bobAtAlice.rooms = [room.roomKey]
  aliceAtBob.rooms = [room.roomKey]
  // Accepted a minute ago, as far as Alice knows.
  alice.rooms.get(room.roomKey).backAt = Date.now() - 60_000
  return { alice, bob, alicePath, roomKey: room.roomKey, bobAtAlice, aliceAtBob, toAlice, toBob }
}

test('PeerChat tells the other person in a direct chat that you left, and closes it for them', async (t) => {
  const { alice, bob, alicePath, roomKey, bobAtAlice, toAlice } = await openDirectChat(t, 'dm-left')
  assert.equal(alice.listRooms().find((room) => room.roomKey === roomKey).leftByPeer, false)

  await bob.leaveRoom({ roomKey })
  const leave = toAlice.find((frame) => frame.type === 'leave')
  assert.ok(leave, 'the leave goes to the other person')
  await deliver(alice, bobAtAlice, leave)

  const room = alice.listRooms().find((entry) => entry.roomKey === roomKey)
  assert.equal(room.leftByPeer, true)
  assert.equal(room.leftByName, 'Bob')
  const snapshot = await alice.getSnapshot({ roomKey, version: -1 })
  assert.deepEqual(snapshot.messages.filter((message) => message.system).map((message) => message.message), ['Bob left'])
  await assert.rejects(alice.sendMessage({ roomKey, message: 'Still there?' }), /left the chat/)

  // The same leave again, as each new connection sends it, says it once.
  await deliver(alice, bobAtAlice, leave)
  const again = await alice.getSnapshot({ roomKey, version: -1 })
  assert.equal(again.messages.filter((message) => message.system).length, 1)

  await alice.close()
  const restarted = await new PeerChatService({ sdk: createFakeSdk(new Map(), 21), storagePath: alicePath }).start()
  assert.equal(restarted.listRooms().find((entry) => entry.roomKey === roomKey).leftByPeer, true)
  await restarted.close()
  await bob.close()
})

test('PeerChat sends the leave to the other person when they come online later', async (t) => {
  const { alice, bob, roomKey } = await openDirectChat(t, 'dm-farewell')
  // Alice is offline when Bob leaves.
  for (const peer of [...bob.peers.values()]) bob.peers.delete(peer.connection)
  await bob.leaveRoom({ roomKey })
  assert.equal(bob.rooms.has(roomKey), false)
  assert.equal(bob.discoveryKeys.get(wireRoom(roomKey)), roomKey, 'its topic stays joined')

  // Alice comes online and proves she holds the chat's key.
  const frames = []
  const aliceAtBob = createFakePeer(alice.localId, 'Alice', frames)
  aliceAtBob.rooms = []
  bob.peers.set(aliceAtBob.connection, aliceAtBob)
  await bob.handlePeerMessage(aliceAtBob, {
    type: 'topics',
    rooms: [{ topic: wireRoom(roomKey), proof: roomProof(roomKey, aliceAtBob.connection.handshakeHash, aliceAtBob.key) }]
  })
  const topics = frames.findIndex((frame) => frame.type === 'topics')
  const leave = frames.findIndex((frame) => frame.type === 'leave')
  assert.ok(topics >= 0 && leave > topics, 'our proof first, then the leave')
  assert.equal(frames[leave].room, wireRoom(roomKey))

  // Somebody who only knows the topic hears nothing.
  const strangerFrames = []
  const stranger = createFakePeer('aabbccdd', 'Eve', strangerFrames)
  stranger.rooms = []
  bob.peers.set(stranger.connection, stranger)
  await bob.handlePeerMessage(stranger, { type: 'topics', rooms: [{ topic: wireRoom(roomKey), proof: '00'.repeat(32) }] })
  assert.equal(strangerFrames.some((frame) => frame.type === 'leave'), false)

  // After 14 days the topic is left.
  bob.endOldFarewells(Date.now() + 15 * 24 * 60 * 60_000)
  assert.equal(bob.farewells.has(roomKey), false)
  assert.equal(bob.discoveryKeys.has(wireRoom(roomKey)), false)
  await alice.close()
  await bob.close()
})

test('PeerChat takes a leave only about the device it came from, and opens the chat again when they are back', async (t) => {
  const { alice, bob, roomKey, bobAtAlice } = await openDirectChat(t, 'dm-left-checks')
  const now = Date.now() - 10_000

  // Someone naming Bob is not Bob.
  const other = createFakePeer('aabbccdd', 'Eve')
  other.rooms = [roomKey]
  alice.peers.set(other.connection, other)
  await alice.handlePeerMessage(other, { type: 'leave', roomKey, peerId: bob.localId, username: 'Bob', ts: now })
  assert.equal(alice.listRooms().find((entry) => entry.roomKey === roomKey).leftByPeer, false)

  await alice.handlePeerMessage(bobAtAlice, { type: 'leave', roomKey, peerId: bob.localId, username: 'Bob', id: `${wireRoom(roomKey)}-${bob.localId}-left-${now}`, ts: now })
  assert.equal(alice.listRooms().find((entry) => entry.roomKey === roomKey).leftByPeer, true)

  // A leave takes the chat off the connection; coming back proves it again.
  bobAtAlice.rooms = [roomKey]
  // A join from before the leave is a device that never left.
  await alice.handlePeerMessage(bobAtAlice, { type: 'join', roomKey, peerId: bob.localId, username: 'Bob', ts: now - 60_000 })
  assert.equal(alice.listRooms().find((entry) => entry.roomKey === roomKey).leftByPeer, true)
  // One after it is Bob back.
  await alice.handlePeerMessage(bobAtAlice, { type: 'join', roomKey, peerId: bob.localId, username: 'Bob', ts: Date.now() })
  assert.equal(alice.listRooms().find((entry) => entry.roomKey === roomKey).leftByPeer, false)
  await alice.close()
  await bob.close()
})

test('PeerChat leaves a direct chat on this device when another of your devices left it', async (t) => {
  const { alice, bob, roomKey } = await openDirectChat(t, 'dm-left-sibling')
  alice.rooms.get(roomKey).joinedAt = Date.now() - 60_000
  const twinId = 'abcdef01'
  alice.siblings.add(twinId)
  const twin = createFakePeer(twinId, 'Alice')
  twin.rooms = [roomKey]
  alice.peers.set(twin.connection, twin)

  // A leave from before this device joined the chat is not for this device.
  await alice.handlePeerMessage(twin, { type: 'leave', roomKey, peerId: twinId, username: 'Alice', ts: 1 })
  assert.equal(alice.rooms.has(roomKey), true)
  twin.rooms = [roomKey]

  await alice.handlePeerMessage(twin, { type: 'leave', roomKey, peerId: twinId, username: 'Alice', ts: Date.now() })
  assert.equal(alice.rooms.has(roomKey), false)
  assert.equal(alice.farewells.has(roomKey), true, 'and tells Bob too')
  // A screen that had it open is told it is gone, and goes back to the list.
  const snapshot = await alice.getSnapshot({ roomKey, version: -1 })
  assert.equal(snapshot.room, null)
  assert.equal(snapshot.rooms.some((room) => room.roomKey === roomKey), false)
  await alice.close()
  await bob.close()
})

test('PeerChat keeps a direct chat open to a leave from before you asked again or they came back', async (t) => {
  const { alice, bob, roomKey, bobAtAlice } = await openDirectChat(t, 'dm-left-old')
  const leftAt = Date.now() - 10_000
  const leave = { type: 'leave', roomKey, peerId: bob.localId, username: 'Bob', id: `${wireRoom(roomKey)}-${bob.localId}-left-${leftAt}`, ts: leftAt }
  await alice.handlePeerMessage(bobAtAlice, leave)
  assert.equal(alice.listRooms().find((entry) => entry.roomKey === roomKey).leftByPeer, true)

  // Alice asks again. One of Bob's devices that left with him sends the same
  // leave when it meets her, and the request stays a request.
  await alice.createDirectMessage({ peerId: bob.localId, username: 'Bob' })
  bobAtAlice.rooms = [roomKey]
  await alice.handlePeerMessage(bobAtAlice, leave)
  let room = alice.listRooms().find((entry) => entry.roomKey === roomKey)
  assert.equal(room.leftByPeer, false)
  assert.equal(room.pendingAcceptance, true)

  // Back in it, and a leave from before that changes nothing either.
  await alice.handlePeerMessage(bobAtAlice, { type: 'dm-accept', roomKey, fromUsername: 'Bob' })
  bobAtAlice.rooms = [roomKey]
  await alice.handlePeerMessage(bobAtAlice, { ...leave, id: `${leave.id}-2`, ts: leftAt + 5000 })
  room = alice.listRooms().find((entry) => entry.roomKey === roomKey)
  assert.equal(room.leftByPeer, false)
  await alice.sendMessage({ roomKey, message: 'Welcome back' })

  // A leave after it closes the chat again.
  bobAtAlice.rooms = [roomKey]
  await alice.handlePeerMessage(bobAtAlice, { ...leave, id: `${leave.id}-3`, ts: Date.now() + 1 })
  assert.equal(alice.listRooms().find((entry) => entry.roomKey === roomKey).leftByPeer, true)
  await alice.close()
  await bob.close()
})

// Bob left a chat with Alice and later pressed Message on her, which starts a
// new one. Alice still has the old one and offers it back.
test('PeerChat opens the direct chat you left when they offer it back, not a second one', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-ask-again-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Akhilesh' })

  const frames = []
  const peer = createFakePeer('aabbccdd', 'Bob', frames)
  service.peers.set(peer.connection, peer)
  // It sorts after any new key, so going by the keys ours would stand.
  const left = 'ff'.repeat(32)
  service.markRoomLeft(left)
  const { room } = await service.createDirectMessage({ peerId: 'aabbccdd', username: 'Bob' })
  frames.length = 0

  await service.handlePeerMessage(peer, {
    type: 'dm-invite', roomKey: left, fromId: 'aabbccdd', fromUsername: 'Bob', toId: service.localId
  })
  assert.equal(service.rooms.has(room.roomKey), false, 'the new one, with nothing in it, gives way')
  assert.equal(service.listPendingDirectMessages()[0].roomKey, left)
  assert.equal(frames.some((frame) => frame.type === 'dm-invite'), false, 'and is not offered back')
  await service.close()
})

// App Review asks that a block take the person's content out of view at once.
// It used to stop direct messages only, and a blocked person kept talking in
// every shared room.
test('PeerChat blocking hides a person in shared rooms too, and unblocking brings them back', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-block-room-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(new Map(), 21), storagePath }).start()
  service.setProfile({ username: 'Bob', bio: '' })
  const room = await service.joinRoom({ roomKey: ROOM_KEY })

  const mallory = createFakePeer('ab12ab12', 'Mallory')
  const carol = createFakePeer('cd34cd34', 'Carol')
  for (const peer of [mallory, carol]) {
    peer.rooms.push(room.roomKey)
    service.peers.set(peer.connection, peer)
  }
  const say = (peer, id, text, ts) => service.handlePeerMessage(peer, {
    id,
    roomKey: room.roomKey,
    sn: peer.username,
    ...encryptPeerChatMessage(text, room.roomKey),
    ts
  })
  const now = Date.now()
  await say(carol, 'carol-1', 'Hello all', now)
  await say(mallory, 'mallory-1', 'Something nasty', now + 1)

  const before = (await service.getSnapshot({ roomKey: room.roomKey, version: -1 })).messages
  assert.deepEqual(before.map((message) => message.message), ['Hello all', 'Something nasty'])

  await service.blockPeer({ peerId: mallory.id, username: 'Mallory' })
  const hidden = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.deepEqual(hidden.messages.map((message) => message.message), ['Hello all'])
  // The chat list stops quoting them as well.
  assert.equal(hidden.room.lastMessage.message, 'Hello all')

  // Nothing new from them shows, counts as unread, or would notify.
  const unreadBefore = service.rooms.get(room.roomKey).unreadCount
  await say(mallory, 'mallory-2', 'Still here', now + 2)
  assert.equal(service.rooms.get(room.roomKey).unreadCount, unreadBefore)
  assert.equal(service.publicRoom(service.rooms.get(room.roomKey)).lastMessage.message, 'Hello all')
  assert.deepEqual(
    (await service.getSnapshot({ roomKey: room.roomKey, version: -1 })).messages.map((message) => message.message),
    ['Hello all']
  )

  await service.unblockPeer({ peerId: mallory.id })
  const back = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  assert.deepEqual(back.messages.map((message) => message.message), ['Hello all', 'Something nasty', 'Still here'])
  assert.equal(back.room.lastMessage.message, 'Still here')
  await service.close()
})

// A send onto a full buffer is queued, not lost. Treating it as a broken
// connection dropped the socket and the queued message with it, which is how
// the first message after connecting went missing.
test('PeerChat keeps a connection whose buffer is only full', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-backpressure-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Bob', bio: '' })
  await service.joinRoom({ roomKey: ROOM_KEY })

  const queued = []
  const peer = createFakePeer('ab12ab12', 'Alice')
  peer.transport = { closed: false, send: (frame) => { queued.push(frame); return false } }
  service.peers.set(peer.connection, peer)
  let dropped = 0
  service.disconnectPeer = () => { dropped += 1 }

  await service.sendMessage({ roomKey: ROOM_KEY, message: 'First message' })
  assert.equal(queued.length, 1)
  assert.equal(dropped, 0)
  assert.equal(service.checkPeerLiveness(peer), true)
  assert.equal(dropped, 0)

  // A connection that is really gone is still let go.
  peer.transport.closed = true
  await service.sendMessage({ roomKey: ROOM_KEY, message: 'Second message' })
  assert.equal(dropped, 1)
  await service.close()
})

test('PeerChat reads room proofs even after a burst of other control frames', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-proof-budget-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const otherRoomKey = 'cd'.repeat(32)
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })
  await service.joinRoom({ roomKey: otherRoomKey, username: 'Alice' })

  const peer = createFakePeer('de'.repeat(4), 'Desktop')
  peer.rooms = [ROOM_KEY]
  service.peers.set(peer.connection, peer)
  // The control budget is spent, the way a desktop in many rooms spends it
  // on connecting.
  peer.controlRate = { count: 10_000, resetsAt: Date.now() + 60_000 }
  service.shareRoom = () => {}

  await service.handlePeerMessage(peer, {
    type: 'topics',
    rooms: [{ topic: wireRoom(otherRoomKey), proof: roomProof(otherRoomKey, peer.connection.handshakeHash, peer.key) }]
  })
  assert.deepEqual(peer.rooms, [ROOM_KEY, otherRoomKey])
  await service.close()
})

// Sending our history to someone who just joined waits on their side. Their
// own frames kept arriving meanwhile and were not read, so a live message
// behind a long history was dropped when the queue filled.
test('PeerChat keeps reading a peer while its history goes out to them', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-sync-stall-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  service.setProfile({ username: 'Bob', bio: '' })
  const room = await service.joinRoom({ roomKey: ROOM_KEY })
  await service.sendMessage({ roomKey: ROOM_KEY, message: 'Old message' })

  const peer = createFakePeer('ab12ab12', 'Alice')
  peer.rooms.push(room.roomKey)
  service.peers.set(peer.connection, peer)
  // Every send lands on a full buffer that never drains.
  peer.connection.once = () => {}
  peer.connection.off = () => {}
  peer.transport = { closed: false, send: () => false }

  const started = Date.now()
  await service.handlePeerMessage(peer, { type: 'join', roomKey: ROOM_KEY, username: 'Alice', ts: 1 })
  // The join is done with long before the history could drain (5 s).
  assert.ok(Date.now() - started < 2000)
  await service.handlePeerMessage(peer, {
    id: 'live-after-join',
    roomKey: ROOM_KEY,
    sn: 'Alice',
    ...encryptPeerChatMessage('Hello while you sync', ROOM_KEY),
    ts: Date.now()
  })
  const messages = (await service.getSnapshot({ roomKey: ROOM_KEY, version: -1 })).messages.map((message) => message.message)
  assert.ok(messages.includes('Hello while you sync'))
  await service.close()
})

test('PeerChat restores malformed direct-message state as a regular room', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-invalid-dm-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  await writeFile(path.join(storagePath, 'peerchat-mobile.json'), JSON.stringify({
    rooms: [{
      roomKey: ROOM_KEY,
      name: 'Invalid direct room',
      isDM: true,
      dmWith: 'invalid'
    }]
  }))

  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  assert.equal(service.listRooms()[0].isDM, false)
  assert.equal(service.listRooms()[0].dmWith, null)
  await service.close()
})

test('PeerChat persists pinned rooms and sorts them before newer chats', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-pins-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const feeds = new Map()
  const service = await new PeerChatService({ sdk: createFakeSdk(feeds), storagePath }).start()
  const pinned = await service.createRoom({ name: 'Pinned', username: 'Alice' })
  const newer = await service.createRoom({ name: 'Newer', username: 'Alice' })

  const result = service.setRoomPinned({ roomKey: pinned.roomKey, pinned: true })
  assert.equal(result.rooms[0].roomKey, pinned.roomKey)
  assert.equal(result.rooms[0].isPinned, true)
  assert.equal(result.rooms[1].roomKey, newer.roomKey)
  assert.throws(
    () => service.setRoomPinned({ roomKey: pinned.roomKey, pinned: 'yes' }),
    /Invalid PeerChat pin state/
  )
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(cloneFeeds(feeds)), storagePath }).start()
  assert.equal(restarted.listRooms()[0].roomKey, pinned.roomKey)
  assert.equal(restarted.listRooms()[0].isPinned, true)
  await restarted.close()
})

test('PeerChat persists local room mute preferences', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-mute-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const feeds = new Map()
  const service = await new PeerChatService({ sdk: createFakeSdk(feeds), storagePath }).start()
  const room = await service.createRoom({ name: 'Quiet Room', username: 'Alice' })

  const result = service.setRoomMuted({ roomKey: room.roomKey, muted: true })
  assert.equal(result.room.isMuted, true)
  assert.throws(
    () => service.setRoomMuted({ roomKey: room.roomKey, muted: 'yes' }),
    /Invalid PeerChat mute state/
  )
  await service.close()

  const restarted = await new PeerChatService({ sdk: createFakeSdk(cloneFeeds(feeds)), storagePath }).start()
  assert.equal(restarted.listRooms()[0].isMuted, true)
  await restarted.close()
})

test('PeerChat serializes concurrent room joins and removes feed listeners', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-joins-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const feeds = new Map()
  const sdk = createFakeSdk(feeds)
  const service = await new PeerChatService({ sdk, storagePath }).start()

  const [firstRoom, secondRoom] = await Promise.all([
    service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' }),
    service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })
  ])
  const feed = feeds.get(roomLogName(ROOM_KEY))

  assert.equal(firstRoom.roomKey, ROOM_KEY)
  assert.equal(secondRoom.roomKey, ROOM_KEY)
  assert.equal(sdk.coreGets, 1)
  assert.equal(feed.listenerCount('append'), 1)

  await service.leaveRoom({ roomKey: ROOM_KEY })
  assert.equal(feed.listenerCount('append'), 0)
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })
  assert.equal(feed.listenerCount('append'), 1)
  await service.close()
  assert.equal(feed.listenerCount('append'), 0)
})

test('PeerChat synchronizes history only once for repeated join frames', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-sync-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })

  let syncCount = 0
  service.syncHistoryToPeer = async () => {
    syncCount += 1
    return true
  }
  const peer = {
    connection: { destroyed: false },
    controlRate: { count: 0, resetsAt: Date.now() + 60_000 },
    id: 'desktop',
    rooms: [ROOM_KEY],
    syncedRooms: new Set(),
    syncingRooms: new Map(),
    transport: { send: () => true }
  }

  await service.handlePeerMessage(peer, { type: 'join', roomKey: ROOM_KEY, username: 'Desktop' })
  await service.handlePeerMessage(peer, { type: 'join', roomKey: ROOM_KEY, username: 'Desktop' })
  assert.equal(syncCount, 1)
  await service.close()
})

test('PeerChat proves its rooms and opens only those a peer proves too', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-topics-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const otherRoomKey = 'cd'.repeat(32)
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })
  await service.joinRoom({ roomKey: otherRoomKey, username: 'Alice' })

  const frames = []
  const peer = createFakePeer('de'.repeat(4), 'Desktop', frames)
  peer.rooms = [ROOM_KEY]
  service.peers.set(peer.connection, peer)
  service.shareTopics(peer)

  // Each room by topic, with a proof made for this connection. Never a key.
  const topicsFrame = frames.shift()
  assert.equal(topicsFrame.type, 'topics')
  assert.deepEqual(
    new Set(topicsFrame.rooms.map((entry) => entry.topic)),
    new Set([wireRoom(ROOM_KEY), wireRoom(otherRoomKey)])
  )
  for (const entry of topicsFrame.rooms) {
    const roomKey = entry.topic === wireRoom(ROOM_KEY) ? ROOM_KEY : otherRoomKey
    assert.equal(checkRoomProof(roomKey, peer.connection.handshakeHash, peer.connection.publicKey, entry.proof), true)
  }
  assert.equal(JSON.stringify(topicsFrame).includes(ROOM_KEY), false)
  assert.equal(JSON.stringify(topicsFrame).includes(otherRoomKey), false)

  const sharedRooms = []
  service.shareRoom = (_peer, roomKey) => sharedRooms.push(roomKey)
  const theirs = (roomKey) => ({ topic: wireRoom(roomKey), proof: roomProof(roomKey, peer.connection.handshakeHash, peer.key) })
  await service.handlePeerMessage(peer, {
    type: 'topics',
    rooms: [theirs(ROOM_KEY), theirs(otherRoomKey), { topic: 'ef'.repeat(32), proof: '00'.repeat(32) }]
  })

  assert.equal(peer.handshake, true)
  assert.deepEqual(peer.rooms, [ROOM_KEY, otherRoomKey])
  assert.deepEqual(sharedRooms, [otherRoomKey])
  await service.close()
})

// Anyone watching the DHT knows a room's topic. That has to get them nothing.
test('PeerChat opens nothing for a topic alone, or for a proof made elsewhere or bounced back', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-topic-only-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })

  const frames = []
  const eve = createFakePeer('ee00ee00', 'Eve', frames)
  eve.rooms = []
  service.peers.set(eve.connection, eve)
  const sharedRooms = []
  service.shareRoom = (_peer, roomKey) => sharedRooms.push(roomKey)

  // The topic alone, the way a build before proofs said it.
  await deliver(service, eve, { type: 'topics', topics: [wireRoom(ROOM_KEY)] })
  // A proof made for some other connection, and this phone's own sent back.
  const elsewhere = roomProof(ROOM_KEY, Buffer.alloc(64, 1), eve.key)
  const bounced = roomProof(ROOM_KEY, eve.connection.handshakeHash, eve.connection.publicKey)
  await deliver(service, eve, {
    type: 'topics',
    rooms: [{ topic: wireRoom(ROOM_KEY), proof: elsewhere }, { topic: wireRoom(ROOM_KEY), proof: bounced }]
  })
  // And a join naming the room as if already in.
  await deliver(service, eve, { type: 'join', room: wireRoom(ROOM_KEY), peerId: eve.id, username: 'Eve', ts: 1 })

  assert.deepEqual(eve.rooms, [])
  assert.deepEqual(sharedRooms, [])
  assert.equal(frames.some((frame) => frame.room === wireRoom(ROOM_KEY)), false)
  assert.equal(JSON.stringify(frames).includes(ROOM_KEY), false)
  await service.close()
})

test('PeerChat names rooms by topic in everything it sends, never by key', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-no-keys-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const { roomKey } = await service.createRoom({ name: 'Launch crew', username: 'Alice' })

  const frames = []
  const bob = createFakePeer('bb00bb00', 'Bob', frames)
  bob.rooms = [roomKey]
  service.peers.set(bob.connection, bob)
  service.shareRoom(bob, roomKey)
  service.sendProfile(bob)
  await service.sendMessage({ roomKey, message: 'hello' })
  await service.leaveRoom({ roomKey })

  const types = new Set(frames.map((frame) => frame.type || 'message'))
  for (const type of ['room-meta', 'join', 'profile', 'message', 'leave']) assert.ok(types.has(type), `no ${type} frame`)
  assert.ok(frames.filter((frame) => frame.type !== 'profile').every((frame) => frame.room === wireRoom(roomKey)))
  assert.deepEqual(frames.find((frame) => frame.type === 'profile').rooms, [wireRoom(roomKey)])
  assert.equal(JSON.stringify(frames).includes(roomKey), false)
  await service.close()
})

// A short id is 32 bits, so a key can be ground to match somebody's. An invite
// carries the conversation's key, so it never goes to a short id alone.
test('PeerChat sends an invite to one key only, and holds it while two keys share a short id', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-key-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Alice' })

  const frames = []
  const bob = createFakePeer('aabbccdd', 'Bob', frames)
  const impostor = createFakePeer('aabbccdd', 'Bob', frames)
  impostor.key = `aabbccdd${'ee'.repeat(28)}`
  service.peers.set(bob.connection, bob)
  service.peers.set(impostor.connection, impostor)

  const { room } = await service.createDirectMessage({ peerId: 'aabbccdd', username: 'Bob' })
  assert.equal(frames.some((frame) => frame.type === 'dm-invite'), false, 'two keys behind one short id get nothing')
  assert.equal(service.rooms.get(room.roomKey).dmWithKey, undefined)

  // The impostor goes. Bob reconnects alone and gets it, and from then on the
  // conversation is his key's.
  service.peers.delete(impostor.connection)
  service.peers.delete(bob.connection)
  bob.active = false
  service.pendingPeers.set(bob.connection, bob)
  service.activatePeer(bob)
  const invite = frames.find((frame) => frame.type === 'dm-invite')
  assert.equal(invite?.roomKey, room.roomKey)
  assert.equal(service.rooms.get(room.roomKey).dmWithKey, bob.key)

  // Bound, so an impostor that connects later gets no invite and is not
  // believed when it answers.
  frames.length = 0
  impostor.active = false
  service.pendingPeers.set(impostor.connection, impostor)
  service.activatePeer(impostor)
  assert.equal(frames.some((frame) => frame.type === 'dm-invite'), false)
  await deliver(service, impostor, { type: 'dm-accept', room: wireRoom(room.roomKey), fromId: 'aabbccdd', fromUsername: 'Mallory' })
  assert.equal(service.rooms.get(room.roomKey).pendingAcceptance, true)
  await deliver(service, bob, { type: 'dm-accept', room: wireRoom(room.roomKey), fromId: 'aabbccdd', fromUsername: 'Bob' })
  assert.equal(service.rooms.get(room.roomKey).pendingAcceptance, false)
  await service.close()
})

// A personal link carries the whole key, so its request goes to that key while
// another shares the short id, and it never opens someone else's conversation.
test('PeerChat sends a request from a link to the key the link names', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-link-key-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Alice' })
  // Your own link is made from your whole key, which your id starts.
  assert.equal(service.getProfile().key, service.localKey)
  assert.equal(service.getProfile().key.slice(0, 8), service.getProfile().id)

  const bobFrames = []
  const impostorFrames = []
  const bob = createFakePeer('aabbccdd', 'Bob', bobFrames)
  const impostor = createFakePeer('aabbccdd', 'Bob', impostorFrames)
  impostor.key = `aabbccdd${'ee'.repeat(28)}`
  service.peers.set(bob.connection, bob)
  service.peers.set(impostor.connection, impostor)

  const { room } = await service.createDirectMessage({ peerKey: bob.key.toUpperCase(), username: 'Bob' })
  assert.equal(room.dmWith, 'aabbccdd')
  assert.equal(room.dmWithKey, bob.key)
  assert.equal(bobFrames.filter((frame) => frame.type === 'dm-invite').length, 1)
  assert.equal(impostorFrames.some((frame) => frame.type === 'dm-invite'), false)

  // The impostor's link names its own key, and the conversation is Bob's.
  await assert.rejects(service.createDirectMessage({ peerKey: impostor.key }), /someone else with this id/)
  assert.equal(impostorFrames.some((frame) => frame.type === 'dm-invite'), false)
  assert.equal(service.rooms.get(room.roomKey).dmWithKey, bob.key)
  // Bob's link again is the same conversation.
  assert.equal((await service.createDirectMessage({ peerKey: bob.key })).room.roomKey, room.roomKey)
  // Your own link asks nobody.
  await assert.rejects(service.createDirectMessage({ peerKey: service.localKey }), /Choose another peer/)
  await service.close()
})

test('PeerChat sends a request still waiting on a shared short id to the key a link names', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-link-bind-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Alice' })

  const bobFrames = []
  const impostorFrames = []
  const bob = createFakePeer('aabbccdd', 'Bob', bobFrames)
  const impostor = createFakePeer('aabbccdd', 'Bob', impostorFrames)
  impostor.key = `aabbccdd${'ee'.repeat(28)}`
  service.peers.set(bob.connection, bob)
  service.peers.set(impostor.connection, impostor)

  // Picked from a list by short id, so it waits on the two keys.
  const { room } = await service.createDirectMessage({ peerId: 'aabbccdd', username: 'Bob' })
  assert.equal(bobFrames.some((frame) => frame.type === 'dm-invite'), false)
  assert.equal(room.dmWithKey, null)

  // Bob's link settles it.
  const linked = await service.createDirectMessage({ peerKey: bob.key })
  assert.equal(linked.room.roomKey, room.roomKey)
  assert.equal(linked.room.dmWithKey, bob.key)
  assert.equal(bobFrames.filter((frame) => frame.type === 'dm-invite').length, 1)
  assert.equal(impostorFrames.some((frame) => frame.type === 'dm-invite'), false)
  await service.close()
})

test('PeerChat answers a request at the key it came from, and keeps that key across a restart', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-from-key-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Alice' })

  const frames = []
  const bob = createFakePeer('aabbccdd', 'Bob', frames)
  service.peers.set(bob.connection, bob)
  const dmKey = 'c4'.repeat(32)
  await deliver(service, bob, { type: 'dm-invite', roomKey: dmKey, fromId: 'aabbccdd', fromUsername: 'Bob', toId: service.localId })
  assert.equal(service.listPendingDirectMessages()[0].fromKey, bob.key)

  await service.close()
  const restarted = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  assert.equal(restarted.listPendingDirectMessages()[0].fromKey, bob.key)

  // The impostor shares the short id and is connected too. The answer goes to
  // the key the request came from.
  const impostorFrames = []
  const impostor = createFakePeer('aabbccdd', 'Bob', impostorFrames)
  impostor.key = `aabbccdd${'ee'.repeat(28)}`
  const bobAgain = createFakePeer('aabbccdd', 'Bob', frames)
  frames.length = 0
  restarted.peers.set(impostor.connection, impostor)
  restarted.peers.set(bobAgain.connection, bobAgain)
  await restarted.acceptDirectMessage({ roomKey: dmKey })
  const accept = frames.find((frame) => frame.type === 'dm-accept')
  assert.equal(accept?.room, wireRoom(dmKey))
  assert.equal(accept?.roomKey, undefined)
  assert.equal(impostorFrames.some((frame) => frame.type === 'dm-accept'), false)
  assert.equal(restarted.rooms.get(dmKey).dmWithKey, bob.key)

  await restarted.close()
  const again = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  assert.equal(again.rooms.get(dmKey).dmWithKey, bob.key)
  await again.close()
})

// On a real network the flush after joining takes seconds. The proof used to go
// out before it and the feed open after, so a message sent straight back was
// marked seen without being kept, and history could not bring it again.
test('PeerChat keeps the first message of a conversation, sent the moment it is accepted', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-first-dm-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const sdk = createFakeSdk()
  const service = await new PeerChatService({ sdk, storagePath }).start()
  await service.completeOnboarding({ username: 'Alice' })

  const frames = []
  const bob = createFakePeer('aabbccdd', 'Bob', frames)
  bob.rooms = []
  service.peers.set(bob.connection, bob)
  const dmKey = 'c6'.repeat(32)
  await deliver(service, bob, { type: 'dm-invite', roomKey: dmKey, fromId: 'aabbccdd', fromUsername: 'Bob', toId: service.localId })

  let release = () => {}
  sdk.swarm.flush = () => new Promise((resolve) => { release = resolve })
  const accepting = service.acceptDirectMessage({ roomKey: dmKey })
  const proved = () => frames.some((frame) =>
    frame.type === 'topics' && frame.rooms.some((entry) => entry.topic === wireRoom(dmKey)))
  for (let i = 0; i < 100 && !proved(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(proved(), true)

  // Bob proves it back and says hello at once, and history brings it again.
  await deliver(service, bob, {
    type: 'topics',
    rooms: [{ topic: wireRoom(dmKey), proof: roomProof(dmKey, bob.connection.handshakeHash, bob.key) }]
  })
  const hello = { room: wireRoom(dmKey), id: 'first-from-bob', sender: 'aabbccdd', sn: 'Bob', ...encryptPeerChatMessage('Hi!', dmKey), ts: Date.now() }
  await deliver(service, bob, hello)
  await deliver(service, bob, { ...hello, type: 'sync' })

  // And the chat opens without waiting for the room to be announced, which
  // held Accept for seconds: Bob hears of it on the connection he has.
  const opened = await Promise.race([accepting.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 1000))])
  assert.equal(opened, true)
  release()
  await accepting
  const kept = service.feeds.get(dmKey).entries.filter((entry) => entry.id === 'first-from-bob')
  assert.equal(kept.length, 1)
  await service.close()
})

test('PeerChat evicts stale sockets so the swarm can reconnect after a network change', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-liveness-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const peer = createFakePeer('de'.repeat(4), 'Desktop')
  let transportClosed = false
  let connectionDestroyed = false
  peer.lastReceivedAt = 1_000
  peer.transport.close = () => { transportClosed = true }
  peer.connection.destroy = () => {
    connectionDestroyed = true
    peer.connection.destroyed = true
  }
  service.peers.set(peer.connection, peer)

  assert.equal(service.checkPeerLiveness(peer, 61_000), false)
  assert.equal(service.peers.has(peer.connection), false)
  assert.equal(transportClosed, true)
  assert.equal(connectionDestroyed, true)
  await service.close()
})

test('PeerChat finishes sync state for a connection that drops during history replay', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-interrupted-sync-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Replay Room', username: 'Alice' })
  await service.sendMessage({ roomKey: room.roomKey, message: 'Saved while offline' })
  const peer = createFakePeer('de'.repeat(4), 'Desktop')
  peer.rooms = [room.roomKey]
  peer.syncedRooms = new Set()
  peer.syncingRooms = new Map()
  service.rooms.get(room.roomKey).members = [{ id: peer.id, username: 'Desktop', bio: '', avatar: null, joinedAt: 1 }]
  peer.transport.send = (frame) => {
    if (JSON.parse(frame).type !== 'sync-done') return true
    peer.connection.destroyed = true
    return false
  }

  assert.equal(await service.syncHistoryToPeerOnce(peer, room.roomKey), false)
  assert.equal(peer.syncedRooms.has(room.roomKey), true)
  await service.close()
})

test('PeerChat reports syncing only while an empty room receives its first history', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-sync-state-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })
  const peer = createFakePeer('de'.repeat(4), 'Desktop')
  peer.rooms = [ROOM_KEY]
  peer.syncedRooms = new Set()
  peer.syncingRooms = new Map()
  peer.syncingRooms.set(ROOM_KEY, Promise.resolve(true))
  service.peers.set(peer.connection, peer)

  assert.equal(service.listRooms()[0].connectionState, 'syncing')
  await service.sendMessage({ roomKey: ROOM_KEY, message: 'Local history exists' })
  assert.equal(service.listRooms()[0].connectionState, 'connected')

  await service.close()
})

test('PeerChat retries an incomplete history sync and reports room connection state', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-retry-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })

  let syncCount = 0
  service.syncHistoryToPeer = async () => {
    syncCount += 1
    return syncCount > 1
  }
  const peer = {
    active: true,
    connection: { destroyed: false },
    controlRate: { count: 0, resetsAt: Date.now() + 60_000 },
    id: 'desktop',
    rooms: [ROOM_KEY],
    syncedRooms: new Set(),
    syncingRooms: new Map(),
    transport: { send: () => true }
  }
  service.peers.set(peer.connection, peer)

  assert.equal(service.listRooms()[0].connectionState, 'connected')
  await service.handlePeerMessage(peer, { type: 'join', roomKey: ROOM_KEY, username: 'Desktop' })
  assert.equal(peer.syncedRooms.has(ROOM_KEY), false)
  await service.handlePeerMessage(peer, { type: 'join', roomKey: ROOM_KEY, username: 'Desktop' })
  assert.equal(syncCount, 2)
  assert.equal(peer.syncedRooms.has(ROOM_KEY), true)

  service.peers.delete(peer.connection)
  assert.equal(service.listRooms()[0].connectionState, 'waiting')
  await service.close()
})

test('PeerChat bounds restored deduplication scans and stored room bytes', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-storage-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  await writeFile(path.join(storagePath, 'peerchat-mobile.json'), JSON.stringify({
    profile: { username: 'Alice' },
    rooms: [{ roomKey: ROOM_KEY, name: 'Restored Room', isHost: false }]
  }))

  const restoredFeed = new FakeFeed(Array.from({ length: 350 }, (_, index) => ({ id: `message-${index}` })))
  const feeds = new Map([[roomLogName(ROOM_KEY), restoredFeed]])
  const service = await new PeerChatService({ sdk: createFakeSdk(feeds), storagePath }).start()
  assert.equal(restoredFeed.getCalls, 200)
  await service.close()

  const quotaPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-quota-'))
  t.after(() => rm(quotaPath, { recursive: true, force: true }))
  const fullFeed = new FakeFeed([], MAX_PEERCHAT_ROOM_STORAGE_BYTES)
  const quotaService = await new PeerChatService({
    sdk: createFakeSdk(new Map([[roomLogName(ROOM_KEY), fullFeed]])),
    storagePath: quotaPath
  }).start()
  await quotaService.joinRoom({ roomKey: ROOM_KEY, username: 'Alice' })
  await assert.rejects(
    quotaService.sendMessage({ roomKey: ROOM_KEY, message: 'No room left' }),
    /storage limit/
  )
  assert.equal(fullFeed.length, 0)
  await quotaService.close()
})

test('PeerChat rejects a duplicate message replayed after restart', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-restored-dedup-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const timestamp = Date.now()
  const duplicate = {
    id: 'desktop-message-before-restart',
    roomKey: ROOM_KEY,
    sender: 'desktop-peer',
    sn: 'Desktop',
    ...encryptPeerChatMessage('Already stored', ROOM_KEY),
    ts: timestamp
  }
  await writeFile(path.join(storagePath, 'peerchat-mobile.json'), JSON.stringify({
    profile: { username: 'Alice' },
    rooms: [{
      roomKey: ROOM_KEY,
      name: 'Restored Room',
      isHost: false,
      joinedAt: timestamp - 1000,
      unreadCount: 1
    }]
  }))

  const restoredFeed = new FakeFeed([duplicate])
  const service = await new PeerChatService({
    sdk: createFakeSdk(new Map([[roomLogName(ROOM_KEY), restoredFeed]])),
    storagePath
  }).start()
  const peer = createFakePeer('de'.repeat(4), 'Desktop')
  peer.initialSyncCount = 0

  await service.handlePeerMessage(peer, { ...duplicate, type: 'sync' })

  assert.equal(restoredFeed.length, 1)
  assert.equal(service.listRooms()[0].unreadCount, 1)
  await service.close()
})

// Removing somebody has to be a fact the room keeps, not one delete. The first
// attempt deleted the stored entry and the member came straight back, because
// the list is rebuilt from what peers relay.
async function createRoomWithMember (t, prefix) {
  const storagePath = await mkdtemp(path.join(tmpdir(), prefix))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Akhilesh' })

  const room = await service.createRoom({ name: 'Test Room', username: 'Akhilesh' })
  const stored = service.rooms.get(room.roomKey)
  stored.members = [{ id: 'aabbccdd', username: 'Bob', bio: '', avatar: null, joinedAt: Date.now() }]

  const frames = []
  const peer = createFakePeer('aabbccdd', 'Bob', frames)
  peer.key = ''
  peer.rooms = [room.roomKey]
  peer.connection.destroy = function () { this.destroyed = true }
  service.peers.set(peer.connection, peer)

  return { service, roomKey: room.roomKey, peer, frames }
}

test('removing somebody takes them out of the member list and keeps them out', async (t) => {
  const { service, roomKey } = await createRoomWithMember(t, 'peersky-peerchat-remove-')

  assert.equal(service.isRoomCreator(roomKey), true)
  assert.deepEqual(service.listRoomMembers(roomKey).map((m) => m.username), ['Akhilesh', 'Bob'])

  await service.removeRoomMember({ roomKey, peerId: 'aabbccdd' })

  assert.deepEqual(service.listRoomMembers(roomKey).map((m) => m.username), ['Akhilesh'])

  // And they stay out when the room hears about them again, which is what
  // used to bring them back.
  service.rooms.get(roomKey).members.push({
    id: 'aabbccdd', username: 'Bob', bio: '', avatar: null, joinedAt: Date.now()
  })
  assert.deepEqual(service.listRoomMembers(roomKey).map((m) => m.username), ['Akhilesh'])

  const snapshot = service.publicRoom(service.rooms.get(roomKey))
  assert.deepEqual(snapshot.members.map((m) => m.username), ['Akhilesh'])
  assert.equal(snapshot.bans.length, 1)
  await service.close()
})

test('the person being removed is told, and keeps the rooms they are still in', async (t) => {
  const { service, roomKey, peer, frames } = await createRoomWithMember(t, 'peersky-peerchat-notify-')

  await service.removeRoomMember({ roomKey, peerId: 'aabbccdd' })

  // Dropping them first destroyed the connection with this still queued on it,
  // so the one person who most needed to hear it was the one who never did.
  // It also took them offline in every other room the two of us share.
  const bans = frames.filter((frame) => frame.type === 'room-bans')
  assert.equal(bans.length, 1)
  assert.equal(bans[0].room, wireRoom(roomKey))
  assert.deepEqual(bans[0].bans.map((ban) => ban.id), ['aabbccdd'])
  // And they keep the connection: it carries every room the two of you share,
  // so taking it down over one room took them offline in all of them.
  assert.notEqual(peer.connection.destroyed, true)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  assert.notEqual(peer.connection.destroyed, true)
  await service.close()
})

test('removing somebody says so in the room', async (t) => {
  const { service, roomKey } = await createRoomWithMember(t, 'peersky-peerchat-remove-notice-')

  await service.removeRoomMember({ roomKey, peerId: 'aabbccdd' })

  const notices = service.feeds.get(roomKey).entries
    .filter((entry) => entry.type === 'system')
    .map((entry) => entry.message)
  assert.deepEqual(notices, ['Bob was removed from the room by Akhilesh'])
  await service.close()
})

test('nothing a removed person sends is read, live or relayed', async (t) => {
  const { service, roomKey, peer } = await createRoomWithMember(t, 'peersky-peerchat-remove-quiet-')
  await service.removeRoomMember({ roomKey, peerId: 'aabbccdd' })

  const before = service.feeds.get(roomKey).entries.length
  const encrypted = encryptPeerChatMessage('hello anyway', roomKey)

  // Straight from them.
  await service.handlePeerMessage(peer, {
    type: 'message', roomKey, id: 'live-1', ts: Date.now(), ...encrypted
  })

  // And the same message passed along by somebody else's history sync, which
  // is how their messages kept turning up after a removal.
  const relay = createFakePeer('99887766', 'Carol')
  relay.key = ''
  relay.rooms = [roomKey]
  service.peers.set(relay.connection, relay)
  await service.handlePeerMessage(relay, {
    type: 'sync', roomKey, id: 'sync-1', sender: 'aabbccdd', ts: Date.now(), ...encrypted
  })

  assert.equal(service.feeds.get(roomKey).entries.length, before)
  await service.close()
})

test('letting somebody back in puts them back in the list', async (t) => {
  const { service, roomKey } = await createRoomWithMember(t, 'peersky-peerchat-restore-')
  await service.removeRoomMember({ roomKey, peerId: 'aabbccdd' })
  assert.deepEqual(service.listRoomMembers(roomKey).map((m) => m.username), ['Akhilesh'])

  await service.restoreRoomMember({ roomKey, peerId: 'aabbccdd' })
  service.rooms.get(roomKey).members.push({
    id: 'aabbccdd', username: 'Bob', bio: '', avatar: null, joinedAt: Date.now()
  })
  assert.deepEqual(service.listRoomMembers(roomKey).map((m) => m.username), ['Akhilesh', 'Bob'])
  await service.close()
})

test('the same person on two devices is one row, not two', async (t) => {
  const { service, roomKey, peer } = await createRoomWithMember(t, 'peersky-peerchat-collapse-')

  // A peer id comes from a device key, so a reinstall or a second device joins
  // under the same name. The room remembers both. This is what the member list
  // and the people search are both built from, so it has to collapse here.
  service.rooms.get(roomKey).members.push({
    id: '11223344', username: 'Bob', bio: '', avatar: null, joinedAt: Date.now()
  })

  const members = service.listRoomMembers(roomKey)
  assert.deepEqual(members.map((member) => member.username), ['Akhilesh', 'Bob'])
  // The one that is here now is the one worth showing: it is the one that can
  // be messaged.
  assert.equal(members.find((member) => member.username === 'Bob').id, peer.id)
  assert.equal(members.find((member) => member.username === 'Bob').online, true)
  await service.close()
})

// A direct-message key used to be sha256 of the two peer ids. Both are public,
// they are in every member list and on every personal QR code, so anybody who
// knew them could derive the key, join the topic and read the conversation and
// its media. The key is a secret now, minted and handed over on the connection.
test('a direct message gets a minted key, not one anybody can work out', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dmkey-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Akhilesh' })

  const { room } = await service.createDirectMessage({ peerId: 'aabbccdd', username: 'Bob' })
  const derivable = createHash('sha256')
    .update([service.localId, 'aabbccdd'].sort().join(':dm:'))
    .digest('hex')

  assert.match(room.roomKey, /^[a-f0-9]{64}$/)
  assert.notEqual(room.roomKey, derivable)

  // And two of them in a row are two different secrets, not one function of
  // the same public inputs.
  const other = await service.createDirectMessage({ peerId: '11223344', username: 'Eve' })
  assert.notEqual(other.room.roomKey, room.roomKey)
  await service.close()
})

test('asking the same person again reuses the conversation', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dmsame-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Akhilesh' })

  const first = await service.createDirectMessage({ peerId: 'aabbccdd', username: 'Bob' })
  const again = await service.createDirectMessage({ peerId: 'aabbccdd', username: 'Bob' })

  assert.equal(again.room.roomKey, first.room.roomKey)
  assert.equal(service.listRooms().filter((room) => room.isDM).length, 1)
  await service.close()
})

// Both sides press Message before either invite lands, so there are two keys
// for one conversation. Keys are random, so the lower one is an answer both
// reach alone.
test('two conversations opened at once converge on one', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dmrace-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Akhilesh' })

  const frames = []
  const peer = createFakePeer('aabbccdd', 'Bob', frames)
  service.peers.set(peer.connection, peer)
  const { room } = await service.createDirectMessage({ peerId: 'aabbccdd', username: 'Bob' })

  // Theirs sorts lower, so ours goes and theirs is what we answer.
  const lower = '00'.repeat(32)
  await service.handlePeerMessage(peer, {
    type: 'dm-invite', roomKey: lower, fromId: 'aabbccdd', fromUsername: 'Bob', toId: service.localId
  })
  assert.equal(service.rooms.has(room.roomKey), false, 'the higher key is given up')
  assert.equal(service.listPendingDirectMessages()[0].roomKey, lower)

  // And the other way round: theirs sorts higher, so ours stands and we offer
  // it again rather than keeping two.
  const second = await service.createDirectMessage({ peerId: '11223344', username: 'Eve' })
  const eve = createFakePeer('11223344', 'Eve', frames)
  service.peers.set(eve.connection, eve)
  frames.length = 0
  await service.handlePeerMessage(eve, {
    type: 'dm-invite', roomKey: 'ff'.repeat(32), fromId: '11223344', fromUsername: 'Eve', toId: service.localId
  })
  assert.equal(service.rooms.has(second.room.roomKey), true)
  assert.equal(service.listPendingDirectMessages().some((dm) => dm.fromId === '11223344'), false)
  assert.equal(frames.at(-1)?.type, 'dm-invite')
  assert.equal(frames.at(-1)?.roomKey, second.room.roomKey)
  await service.close()
})

// The bug that hid nobody. A removal records the peer's whole key whenever they
// are connected to take it from, and the member list has nothing but short ids
// to ask about. Asking with an id against a ban that carried a key answered
// "not removed", so everybody removed stayed in the list, kept being re-added
// by relayed lists, and could leave and rejoin as if nothing had happened.
test('somebody removed while connected leaves the list and stays out', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-keyban-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Akhilesh' })

  const room = await service.createRoom({ name: 'Test Room', username: 'Akhilesh' })
  const roomKey = room.roomKey
  service.rooms.get(roomKey).members = [
    { id: 'aabbccdd', username: 'Bob', bio: '', avatar: null, joinedAt: Date.now() }
  ]

  // Connected, so the removal catches their key and not merely their first
  // eight characters.
  const peer = createFakePeer('aabbccdd', 'Bob', [])
  peer.key = 'aabbccdd' + 'ee'.repeat(28)
  peer.rooms = [roomKey]
  service.peers.set(peer.connection, peer)

  await service.removeRoomMember({ roomKey, peerId: 'aabbccdd' })

  assert.equal(service.rooms.get(roomKey).bans[0].key, 'aabbccdd' + 'ee'.repeat(28))
  assert.equal(service.isPeerIdRemovedFromRoom(roomKey, 'aabbccdd'), true)
  assert.deepEqual(service.listRoomMembers(roomKey).map((member) => member.username), ['Akhilesh'])

  // A member list relayed by somebody who has not heard yet does not put them
  // back, and neither does their own join announcement.
  service.mergeMembersList(roomKey, { aabbccdd: { username: 'Bob' } })
  service.rememberRoomMember(service.rooms.get(roomKey), peer)
  assert.deepEqual(service.listRoomMembers(roomKey).map((member) => member.username), ['Akhilesh'])

  // And the room is still shut to them, by key and by id alike.
  assert.equal(service.isPeerRemovedFromRoom(roomKey, peer), true)
  await service.close()
})

// Desktop has always written this; mobile wrote nothing, so a room on a phone
// never said who had turned up.
test('somebody arriving is said out loud, by name', async (t) => {
  const { service, roomKey } = await createRoomWithMember(t, 'peersky-peerchat-join-')
  const frames = []
  const newcomer = createFakePeer('11223344', 'Eve', frames)
  newcomer.rooms = [roomKey]
  service.peers.set(newcomer.connection, newcomer)

  const notices = () => service.feeds.get(roomKey).entries
    .filter((entry) => entry.type === 'system')
    .map((entry) => entry.message)

  await service.handlePeerMessage(newcomer, {
    type: 'join', roomKey, peerId: '11223344', username: 'Eve', ts: Date.now()
  })
  assert.deepEqual(notices(), ['Eve joined'])

  // Reconnecting is not arriving: the room already counts them as a member.
  await service.handlePeerMessage(newcomer, {
    type: 'join', roomKey, peerId: '11223344', username: 'Eve', ts: Date.now()
  })
  assert.deepEqual(notices(), ['Eve joined'])
  await service.close()
})

// A room opens by proof, and the profile goes out with it, ahead of the join.
// The arrival still has to be said, once.
test('somebody arriving is said once when their profile comes before their join', async (t) => {
  const { service, roomKey } = await createRoomWithMember(t, 'peersky-peerchat-join-profile-')
  const newcomer = createFakePeer('11223344', 'Eve')
  newcomer.rooms = [roomKey]
  service.peers.set(newcomer.connection, newcomer)

  const notices = () => service.feeds.get(roomKey).entries
    .filter((entry) => entry.type === 'system')
    .map((entry) => entry.message)

  await service.handlePeerMessage(newcomer, { type: 'profile', username: 'Eve', bio: '', avatar: null, rooms: [roomKey] })
  await service.handlePeerMessage(newcomer, {
    type: 'join', roomKey, peerId: '11223344', username: 'Eve', ts: Date.now()
  })
  assert.deepEqual(notices(), ['Eve joined'])
  await service.close()
})

test('an arrival with no name given keeps the one we already have', async (t) => {
  const { service, roomKey } = await createRoomWithMember(t, 'peersky-peerchat-joinname-')
  const peer = createFakePeer('11223344', 'Eve', [])
  peer.rooms = [roomKey]
  service.peers.set(peer.connection, peer)

  // Eight characters of a public key mean nothing to anybody reading the room.
  await service.handlePeerMessage(peer, {
    type: 'join', roomKey, peerId: '11223344', ts: Date.now()
  })

  const notice = service.feeds.get(roomKey).entries.find((entry) => entry.type === 'system')
  assert.equal(notice.message, 'Eve joined')
  await service.close()
})

// Removed from a room, left it, joined it again: the creator only sends the
// removal list on a new connection, so until a restart the room looked open
// and whatever was sent in it reached nobody.
test('a room this phone was removed from and left is still removed when joined again', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-rejoin-removed-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const creatorKey = 'cd'.repeat(32)
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Sam' })
  // What the creator's removal leaves on this phone.
  const room = service.rooms.get(ROOM_KEY)
  room.creatorKey = creatorKey
  room.createdByName = 'Alice'
  room.bans = [{ id: service.localId, key: service.localKey, name: 'Sam' }]
  const shown = (svc) => svc.listRooms().find((entry) => entry.roomKey === ROOM_KEY)
  assert.equal(shown(service).removedByCreator, true)

  await service.leaveRoom({ roomKey: ROOM_KEY })
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Sam' })
  assert.equal(shown(service).removedByCreator, true)
  assert.equal(shown(service).createdByName, 'Alice')

  // Left again, across a restart.
  await service.leaveRoom({ roomKey: ROOM_KEY })
  await service.close()
  const restarted = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await restarted.joinRoom({ roomKey: ROOM_KEY, username: 'Sam' })
  assert.equal(shown(restarted).removedByCreator, true)

  // Until the creator lets them back in.
  restarted.receiveRoomBans(ROOM_KEY, { key: creatorKey }, [])
  assert.equal(shown(restarted).removedByCreator, false)
  assert.equal(restarted.removedRooms.has(ROOM_KEY), false)
  await restarted.close()
})

// A newcomer gets the creator's whole removal list the first time they meet.
// Every entry in it became a "was removed" line, so the first thing a new
// member of P2P Republic saw was the names of everyone ever removed from it.
test('a newcomer sees no removals from before they joined, and does see later ones', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-old-removals-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const creatorKey = 'cd'.repeat(32)
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Sam' })
  const room = service.rooms.get(ROOM_KEY)
  room.creatorKey = creatorKey
  room.createdByName = 'Alice'
  const notices = () => service.feeds.get(ROOM_KEY).entries.filter((entry) => entry.moderationNotice)

  // Removed long before Sam came, one of them before removals had a time.
  const old = [
    { id: '11111111', name: 'Adele', at: room.joinedAt - 86_400_000 },
    { id: '22222222', name: 'ada' }
  ]
  service.receiveRoomBans(ROOM_KEY, { key: creatorKey }, old)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(notices(), [])
  // The removals still hold: they only go unannounced.
  assert.deepEqual(service.rooms.get(ROOM_KEY).bans.map((ban) => ban.id).sort(), ['11111111', '22222222'])

  // Removed while Sam is in the room.
  const at = room.joinedAt + 60_000
  service.receiveRoomBans(ROOM_KEY, { key: creatorKey }, [...old, { id: '33333333', name: 'Eve', at }])
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(notices().map((entry) => [entry.message, entry.ts]), [['Eve was removed from the room by Alice', at]])
  await service.close()
})

test('leaving a room this phone was never removed from remembers no removal', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-leave-plain-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Sam' })
  await service.leaveRoom({ roomKey: ROOM_KEY })
  assert.equal(service.removedRooms.size, 0)
  await service.joinRoom({ roomKey: ROOM_KEY, username: 'Sam' })
  assert.equal(service.listRooms().find((entry) => entry.roomKey === ROOM_KEY).removedByCreator, false)
  await service.close()
})

// Clear all P2P data closes PeerChat, then removes its folder. A request still
// on its way finished after that and saved what it held, folder and all, so
// the profile and rooms came back once PeerSky started again.
test('PeerChat writes nothing once it has closed, so a cleared folder stays gone', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-closed-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storagePath = path.join(root, 'hyper-sdk')
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.completeOnboarding({ username: 'Ada' })
  await service.close()
  // The one save as it closes still happens.
  assert.match(await readFile(path.join(storagePath, 'peerchat-mobile.json'), 'utf8'), /"username":"Ada"/)

  await rm(storagePath, { recursive: true, force: true })
  service.persistNow()
  service.setProfile({ username: 'Ada again' })
  await assert.rejects(readFile(path.join(storagePath, 'peerchat-mobile.json'), 'utf8'), { code: 'ENOENT' })
})

// The people of the first room a list shows, as that room has them open.
// Lists carry no people (listRooms).
function listedMembers (service) {
  return service.publicRoom(service.rooms.get(service.listRooms()[0].roomKey)).members
}

function createFakeSdk (feeds = new Map(), publicKeyByte = 7) {
  const swarm = new EventEmitter()
  swarm.flush = async () => {}
  const localSwarm = new EventEmitter()
  const joined = []

  const sdk = {
    publicKey: Buffer.alloc(32, publicKeyByte),
    swarm,
    localSwarm,
    joined,
    coreGets: 0,
    corestore: {
      get ({ name }) {
        sdk.coreGets += 1
        if (!feeds.has(name)) feeds.set(name, new FakeFeed())
        return feeds.get(name)
      }
    },
    join (topic) {
      joined.push(Buffer.from(topic).toString('hex'))
    },
    async leave () {}
  }
  return sdk
}

function createFakePeer (id, username, frames = []) {
  // Our side of a pretend connection: a handshake both ends share and the key
  // this service proves its rooms with. Theirs starts with their short id, the
  // way a real key does.
  const connection = { destroyed: false, handshakeHash: Buffer.alloc(64, 9), publicKey: Buffer.alloc(32, 7) }
  return {
    active: true,
    connection,
    id,
    key: id.repeat(8),
    buffer: '',
    pendingMessages: 0,
    processing: Promise.resolve(),
    lastReceivedAt: Date.now(),
    username,
    bio: '',
    avatar: null,
    rooms: [ROOM_KEY],
    controlRate: { count: 0, resetsAt: Date.now() + 60_000 },
    liveRate: { count: 0, resetsAt: Date.now() + 60_000 },
    transport: { send: (frame) => frames.push(JSON.parse(frame)) || true }
  }
}

class FakeFeed extends EventEmitter {
  constructor (entries = [], initialByteLength = 0) {
    super()
    this.entries = entries
    this.initialByteLength = initialByteLength
    this.getCalls = 0
  }

  get length () {
    return this.entries.length
  }

  get byteLength () {
    return this.initialByteLength + Buffer.byteLength(JSON.stringify(this.entries))
  }

  async ready () {}

  async append (entry) {
    this.entries.push(structuredClone(entry))
    this.emit('append')
  }

  async get (index) {
    this.getCalls += 1
    return structuredClone(this.entries[index])
  }

  async close () {}
}

function cloneFeeds (feeds) {
  return new Map([...feeds].map(([name, feed]) => [name, new FakeFeed(structuredClone(feed.entries))]))
}

// The other person's room-meta for a direct chat describes it as they see it,
// named and pictured after us. Taking a missing picture or bio from it put our
// own on the chat of anyone who had none, until their next profile put it back.
test('PeerChat keeps a direct chat\'s picture and bio the other person\'s, whatever their room-meta says', async (t) => {
  const senderPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-meta-sender-'))
  const receiverPath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-meta-receiver-'))
  t.after(() => rm(senderPath, { recursive: true, force: true }))
  t.after(() => rm(receiverPath, { recursive: true, force: true }))

  const sender = await new PeerChatService({ sdk: createFakeSdk(new Map(), 21), storagePath: senderPath }).start()
  const receiver = await new PeerChatService({ sdk: createFakeSdk(new Map(), 22), storagePath: receiverPath }).start()
  sender.setProfile({ username: 'PeerChat', bio: '' })
  receiver.setProfile({ username: 'Akhilesh', bio: 'Captain', avatar: CAROL_AVATAR })

  const inviteFrames = []
  const senderViewOfReceiver = createFakePeer(receiver.localId, 'Akhilesh', inviteFrames)
  sender.peers.set(senderViewOfReceiver.connection, senderViewOfReceiver)
  const outgoing = await sender.createDirectMessage({
    peerId: receiver.localId,
    username: 'Akhilesh',
    bio: 'Captain',
    avatar: CAROL_AVATAR
  })

  const senderPeer = createFakePeer(sender.localId, 'PeerChat')
  senderPeer.transport = { send: () => true, close () {} }
  receiver.peers.set(senderPeer.connection, senderPeer)
  await receiver.handlePeerMessage(senderPeer, inviteFrames.find((frame) => frame.type === 'dm-invite'))
  await receiver.acceptDirectMessage({ roomKey: outgoing.room.roomKey })
  senderPeer.rooms = [outgoing.room.roomKey]

  // Their side of the room is named and pictured after us.
  const metaFrames = []
  const viewer = createFakePeer(receiver.localId, 'Akhilesh', metaFrames)
  viewer.rooms = [outgoing.room.roomKey]
  sender.sendRoomMeta(viewer, outgoing.room.roomKey)
  const meta = metaFrames.find((frame) => frame.type === 'room-meta')
  assert.equal(meta?.avatar, CAROL_AVATAR)
  await deliver(receiver, senderPeer, meta)

  const chat = receiver.listRooms().find((room) => room.roomKey === outgoing.room.roomKey)
  assert.equal(chat.isDM, true)
  assert.equal(chat.name, 'PeerChat')
  assert.equal(chat.avatar, null, 'our own picture never becomes theirs')
  assert.equal(chat.bio, '', 'nor our bio')

  await sender.close()
  await receiver.close()
})

// Forwarding: a message sent on from another chat carries fwd, from the phone
// as from the desktop, so either side shows it as forwarded.
test('PeerChat marks a forwarded message on the way out, keeps the mark from a peer, and shows it', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-forward-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const frames = []
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const room = await service.createRoom({ name: 'Team', username: 'Alice' })
  const peer = createFakePeer('desktop-peer', 'Desktop', frames)
  peer.rooms = [room.roomKey]
  service.peers.set(peer.connection, peer)

  const sent = await service.sendMessage({ roomKey: room.roomKey, message: 'Worth reading', forwarded: true })
  assert.equal(sent.forwarded, true)
  assert.equal(frames.find((frame) => frame.id === sent.id)?.fwd, true)
  const typed = await service.sendMessage({ roomKey: room.roomKey, message: 'Typed here' })
  assert.equal(typed.forwarded, undefined)
  assert.equal(frames.find((frame) => frame.id === typed.id)?.fwd, undefined)

  // A desktop's forwarded message arrives marked, and nothing else does.
  await service.handlePeerMessage(peer, {
    id: 'from-desktop-forwarded',
    roomKey: room.roomKey,
    sn: 'Desktop',
    ...encryptPeerChatMessage('Passed along', room.roomKey),
    fwd: true,
    ts: Date.now() + 1
  })
  await service.handlePeerMessage(peer, {
    id: 'from-desktop-typed',
    roomKey: room.roomKey,
    sn: 'Desktop',
    ...encryptPeerChatMessage('Said here', room.roomKey),
    fwd: 'yes',
    ts: Date.now() + 2
  })
  const { messages } = await service.getSnapshot({ roomKey: room.roomKey, version: -1 })
  const byId = (id) => messages.find((message) => message.id === id)
  assert.equal(byId('from-desktop-forwarded')?.forwarded, true)
  assert.equal(byId('from-desktop-typed')?.forwarded, undefined, 'only true counts')
  assert.equal(byId(sent.id)?.forwarded, true)
  assert.equal(byId(typed.id)?.forwarded, undefined)
  await service.close()
})
