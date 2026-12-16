import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { encodeMessagePayload } from '../../backend/peerchat/link-preview.mjs'
import { checkPeerChatContent } from '../../backend/peerchat/moderation.mjs'
import { encryptPeerChatMessage } from '../../backend/peerchat/protocol.mjs'
import { PeerChatService } from '../../backend/peerchat/service.mjs'

// A direct message is two people, either of whom can block the other, so the
// group filters stay out of it: threats, the word list and adult domain links
// all pass. Groups keep the filters their creator left on. The spam limit
// holds in both.

const TEXT = 'please stfu you bastard, see pornhub.com'
const DM_KEY = 'd2'.repeat(32)

test('the content filters pass a direct message and hold in a group', () => {
  const direct = { abuseFilter: true, nsfwFilter: true, spamRateLimit: 10, directMessage: true }
  assert.deepEqual(checkPeerChatContent(TEXT, direct), { flagged: false, reason: '' })
  assert.equal(checkPeerChatContent('please stfu', null).flagged, true)
  assert.equal(checkPeerChatContent('you bastard', null).flagged, true)
  assert.equal(checkPeerChatContent('see pornhub.com', null).flagged, true)
  // Turning the other two off leaves the adult domain list on.
  assert.equal(checkPeerChatContent('see pornhub.com', { abuseFilter: false, nsfwFilter: false }).flagged, true)
})

// The sender's phone let it go because the group allows it, so this one takes
// it too, though it would refuse that link in a group of its own.
test('a group whose creator turned adult links off sends and takes them, and still filters the rest', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-filters-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  t.after(() => service.close())
  service.setProfile({ username: 'Sam', bio: '' })

  const open = await service.createRoom({ name: 'Open', username: 'Sam', moderation: { adultDomainFilter: false } })
  assert.equal(service.listRooms().find((room) => room.roomKey === open.roomKey).moderation.adultDomainFilter, false)
  await service.sendMessage({ roomKey: open.roomKey, message: 'see pornhub.com' })
  await assert.rejects(service.sendMessage({ roomKey: open.roomKey, message: 'please stfu' }), /Message blocked/)

  const peer = createFakePeer('ab12cd34', 'Alice', [open.roomKey])
  service.peers.set(peer.connection, peer)
  await service.handlePeerMessage(peer, { id: 'link-in', roomKey: open.roomKey, sn: 'Alice', ...encryptPeerChatMessage('also pornhub.com', open.roomKey), ts: Date.now() })
  await service.handlePeerMessage(peer, { id: 'slur-in', roomKey: open.roomKey, sn: 'Alice', ...encryptPeerChatMessage('you bastard', open.roomKey), ts: Date.now() })
  const room = await service.getSnapshot({ roomKey: open.roomKey, version: -1 })
  assert.deepEqual(room.messages.filter((message) => !message.system).map((message) => message.message), ['see pornhub.com', 'also pornhub.com'])
  assert.equal(room.messages.filter((message) => message.system).length, 1)
})

test('a direct message sends what a group refuses, and takes it in', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-filters-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  t.after(() => service.close())
  service.setProfile({ username: 'Sam', bio: '' })

  const group = await service.createRoom({ name: 'Group', username: 'Sam' })
  await assert.rejects(service.sendMessage({ roomKey: group.roomKey, message: TEXT }), /Message blocked/)

  const peer = createFakePeer('ab12cd34', 'Alice', [group.roomKey, DM_KEY])
  service.peers.set(peer.connection, peer)
  service.rooms.set(DM_KEY, service.createDirectRoom({ roomKey: DM_KEY, peerId: peer.id, username: 'Alice', pendingAcceptance: false }))

  await service.sendMessage({ roomKey: DM_KEY, message: TEXT })
  await service.handlePeerMessage(peer, { id: 'dm-in', roomKey: DM_KEY, sn: 'Alice', ...encryptPeerChatMessage(TEXT, DM_KEY), ts: Date.now() })
  const dm = await service.getSnapshot({ roomKey: DM_KEY, version: -1 })
  assert.deepEqual(dm.messages.filter((message) => !message.system).map((message) => message.message), [TEXT, TEXT])

  await service.handlePeerMessage(peer, { id: 'group-in', roomKey: group.roomKey, sn: 'Alice', ...encryptPeerChatMessage(TEXT, group.roomKey), ts: Date.now() })
  const room = await service.getSnapshot({ roomKey: group.roomKey, version: -1 })
  assert.equal(room.messages.some((message) => message.message === TEXT), false)
  assert.equal(room.messages.filter((message) => message.system).length, 1)
})

// A file's name shows in the chat list, a search and a notification, so in a
// group it goes through the same filters as words. A direct message skips them.
test('a file\'s name goes through a group\'s filters as words do, and a direct message skips them', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-filters-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  t.after(() => service.close())
  service.setProfile({ username: 'Sam', bio: '' })

  const group = await service.createRoom({ name: 'Group', username: 'Sam' })
  const peer = createFakePeer('ab12cd34', 'Alice', [group.roomKey, DM_KEY])
  service.peers.set(peer.connection, peer)
  service.rooms.set(DM_KEY, service.createDirectRoom({ roomKey: DM_KEY, peerId: peer.id, username: 'Alice', pendingAcceptance: false }))
  const address = `hyper://${'a'.repeat(52)}/1700000000000-0123456789abcdef.bin`
  const NAME = 'you bastard.png'

  // Sending one: refused in a group, as words would be, and fine in a DM.
  await assert.rejects(service.sendMessage({ roomKey: group.roomKey, message: address, fileName: NAME, fileSize: 10 }), /Message blocked: .* in the file name/)
  await service.sendMessage({ roomKey: DM_KEY, message: address, fileName: NAME, fileSize: 10 })

  // Taking one in. In a room whose keys rotate the name is inside the body,
  // and in an older room beside it; both are read.
  const sealed = (roomKey, outside) => outside
    ? { ...encryptPeerChatMessage(address, roomKey), fileName: NAME, fileSize: 10 }
    : encryptPeerChatMessage(encodeMessagePayload(address, null, '', { fileName: NAME, fileSize: 10 }), roomKey)
  await service.handlePeerMessage(peer, { id: 'file-in-group', roomKey: group.roomKey, sn: 'Alice', ...sealed(group.roomKey, false), ts: Date.now() })
  const room = await service.getSnapshot({ roomKey: group.roomKey, version: -1 })
  assert.equal(room.messages.some((message) => message.fileName === NAME), false)
  assert.equal(room.messages.filter((message) => message.system).length, 1)
  assert.equal(service.rooms.get(group.roomKey).lastMessage?.message?.includes('bastard') || false, false)

  await service.handlePeerMessage(peer, { id: 'file-in-dm', roomKey: DM_KEY, sn: 'Alice', ...sealed(DM_KEY, true), ts: Date.now() })
  const dm = await service.getSnapshot({ roomKey: DM_KEY, version: -1 })
  assert.deepEqual(dm.messages.filter((message) => !message.system).map((message) => message.fileName), [NAME, NAME])

  // A name that passes is shown as ever.
  await service.handlePeerMessage(peer, { id: 'fine-in-group', roomKey: group.roomKey, sn: 'Alice', ...encryptPeerChatMessage(encodeMessagePayload(address, null, '', { fileName: 'holiday.jpg', fileSize: 10 }), group.roomKey), ts: Date.now() })
  const after = await service.getSnapshot({ roomKey: group.roomKey, version: -1 })
  assert.ok(after.messages.some((message) => message.fileName === 'holiday.jpg'))
})

// Child safety holds in every group, even one whose creator turned the other
// filters off, and in what arrives from a build that checks nothing before it
// sends: the words are not kept, and a notice says the message was filtered.
// A direct message is not checked.
test('child safety holds in a group with its filters off, on what arrives too, and not in a direct message', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-filters-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  t.after(() => service.close())
  service.setProfile({ username: 'Sam', bio: '' })
  const CHILD_TEXT = '14 yo nude'

  const open = await service.createRoom({
    name: 'Open',
    username: 'Sam',
    moderation: { abuseFilter: false, nsfwFilter: false, adultDomainFilter: false }
  })
  await assert.rejects(service.sendMessage({ roomKey: open.roomKey, message: CHILD_TEXT }), /Message blocked: child safety/)

  const peer = createFakePeer('ab12cd34', 'Alice', [open.roomKey, DM_KEY])
  service.peers.set(peer.connection, peer)
  service.rooms.set(DM_KEY, service.createDirectRoom({ roomKey: DM_KEY, peerId: peer.id, username: 'Alice', pendingAcceptance: false }))

  await service.handlePeerMessage(peer, { id: 'child-in', roomKey: open.roomKey, sn: 'Alice', ...encryptPeerChatMessage(CHILD_TEXT, open.roomKey), ts: Date.now() })
  const room = await service.getSnapshot({ roomKey: open.roomKey, version: -1 })
  assert.equal(room.messages.some((message) => message.message.includes(CHILD_TEXT)), false)
  assert.deepEqual(room.messages.filter((message) => message.system).map((message) => message.message), ['Alice: message filtered (child safety)'])
  assert.equal(service.rooms.get(open.roomKey).lastMessage?.message?.includes(CHILD_TEXT) || false, false)
  assert.equal(JSON.stringify(service.feeds.get(open.roomKey).entries).includes(CHILD_TEXT), false)

  await service.sendMessage({ roomKey: DM_KEY, message: CHILD_TEXT })
  const dm = await service.getSnapshot({ roomKey: DM_KEY, version: -1 })
  assert.deepEqual(dm.messages.filter((message) => !message.system).map((message) => message.message), [CHILD_TEXT])
})

function createFakeSdk () {
  const swarm = new EventEmitter()
  swarm.flush = async () => {}
  const feeds = new Map()
  return {
    publicKey: Buffer.alloc(32, 7),
    swarm,
    localSwarm: new EventEmitter(),
    corestore: {
      get ({ name }) {
        if (!feeds.has(name)) feeds.set(name, new FakeFeed())
        return feeds.get(name)
      }
    },
    join () {},
    async leave () {}
  }
}

function createFakePeer (id, username, rooms) {
  const connection = { destroyed: false, handshakeHash: Buffer.alloc(64, 9), publicKey: Buffer.alloc(32, 8) }
  return {
    active: true,
    connection,
    id,
    key: id.repeat(8),
    buffer: '',
    pendingMessages: 0,
    processing: Promise.resolve(),
    lastReceivedAt: Date.now(),
    initialSyncCount: 0,
    username,
    bio: '',
    avatar: null,
    rooms,
    controlRate: { count: 0, resetsAt: Date.now() + 60_000 },
    liveRate: { count: 0, resetsAt: Date.now() + 60_000 },
    transport: { send: () => true }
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
