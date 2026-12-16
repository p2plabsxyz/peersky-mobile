// One person on several devices, and the people they message. A chat begun on
// one device showed on that device alone until the others met it, messaging
// someone's other device sent them a second request, and each made a second
// chat with the same person, empty on one side. PeerChat on the desktop has
// the same tests in test/dm-devices.test.js.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { PeerChatService } from '../../backend/peerchat/service.mjs'
import {
  checkDmTicket,
  createLink,
  dmTicket,
  makeTransfer,
  normalizeTransfer,
  PEERCHAT_INCOMING_FILE
} from '../../backend/peerchat/device-link.mjs'
import { mergedDirectChats } from '../../backend/peerchat/person-chat.mjs'
import { makePersonProof, personKey } from '../../backend/peerchat/person-proof.mjs'
import { derivePeerChatTopic, encryptPeerChatMessage } from '../../backend/peerchat/protocol.mjs'

const CHAT = 'a1'.repeat(32)
const PHONE_CHAT = 'a2'.repeat(32)
const SECOND_CHAT = 'a3'.repeat(32)
const BOB = createLink('desktop')
const BOB_PERSON = personKey(BOB)
// How a room is named on the wire: by its topic, never its key.
const wire = (roomKey) => derivePeerChatTopic(roomKey).toString('hex')

test('a ticket is the same bytes PeerChat on the desktop makes, and names one chat', () => {
  // The same vector is in PeerChat's test/dm-devices.test.js.
  const link = { key: '0f'.repeat(32), origin: 'desktop', labels: ['mobile'] }
  const ticket = dmTicket(link, 'ab'.repeat(32))
  assert.equal(ticket, 'cba545deaf2702418db7741547a3ff4bd78e9caebd45ff7f17505b3f4f61a02a')
  assert.equal(checkDmTicket(link, 'AB'.repeat(32), ticket), true)
  // Another chat, another person, or no ticket at all.
  assert.equal(checkDmTicket(link, 'ac'.repeat(32), ticket), false)
  assert.equal(checkDmTicket({ key: '0e'.repeat(32) }, 'ab'.repeat(32), ticket), false)
  assert.equal(checkDmTicket(link, 'ab'.repeat(32), ''), false)
  assert.equal(checkDmTicket(link, 'ab'.repeat(32), { ticket }), false)
  assert.equal(dmTicket(null, 'ab'.repeat(32)), '')
  assert.equal(dmTicket(link, 'not a key'), '')
})

test('chats with one person show as one, wherever each began', () => {
  const chat = (roomKey, ids, extra = {}) => ({ roomKey, accepted: true, active: true, ids, ...extra })
  // Two of this person's devices each messaged Bob's desktop, and a request
  // went to Bob's phone, which proved it is Bob. Somebody else stays apart.
  const merged = mergedDirectChats([
    chat('c1', ['key:k1', 'person:p1']),
    chat('a1', ['key:k1']),
    chat('b1', ['key:k2', 'person:p1'], { accepted: false }),
    chat('z9', ['key:k9', 'person:p9'])
  ])
  assert.deepEqual(Object.fromEntries(merged), { c1: 'a1', b1: 'a1' })
  // The lowest key among the chats they are still in, so every device of both
  // people shows the same one.
  assert.deepEqual(Object.fromEntries(mergedDirectChats([
    chat('a1', ['key:k1'], { active: false }),
    chat('c1', ['key:k1'])
  ])), { a1: 'c1' })
  assert.deepEqual(Object.fromEntries(mergedDirectChats([
    chat('c1', ['key:k1'], { active: false }),
    chat('a1', ['key:k1'], { active: false })
  ])), { c1: 'a1' })
  // Asked again after they left: the request shows, with what was said before.
  // An open chat always comes first.
  assert.deepEqual(Object.fromEntries(mergedDirectChats([
    chat('a1', ['key:k1'], { active: false }),
    chat('c1', ['key:k1'], { accepted: false, asked: true })
  ])), { a1: 'c1' })
  assert.deepEqual(Object.fromEntries(mergedDirectChats([
    chat('c1', ['key:k1']),
    chat('a1', ['key:k1'], { accepted: false, asked: true })
  ])), { a1: 'c1' })
  // Declined or blocked never takes the others in.
  assert.equal(mergedDirectChats([
    chat('a1', ['key:k1'], { accepted: false }),
    chat('c1', ['key:k1'], { accepted: false })
  ]).size, 0)
  assert.equal(mergedDirectChats([chat('a1', ['key:k1']), chat('c1', ['key:k2'])]).size, 0)
  assert.equal(mergedDirectChats([chat('a1', ['', null]), chat('c1', [''])]).size, 0)
  assert.equal(mergedDirectChats(null).size, 0)
})

test('a transfer keeps who a direct chat is with, and only well formed', () => {
  const link = createLink('desktop')
  const dm = { roomKey: CHAT, name: 'bob', isDM: true, dmWith: '0b0b0b0b' }
  const take = (extra) => normalizeTransfer({ version: 1, label: 'mobile', link, profile: { username: 'ada', at: 5 }, rooms: [{ ...dm, ...extra }] }).rooms[0]
  const kept = take({ dmWithKey: '0b0b0b0b'.repeat(8), dmPerson: BOB_PERSON, partnerTicket: 'cd'.repeat(32) })
  assert.equal(kept.dmWithKey, '0b0b0b0b'.repeat(8))
  assert.equal(kept.dmPerson, BOB_PERSON)
  assert.equal(kept.partnerTicket, 'cd'.repeat(32))
  // A key for some other id, and anything that is no key, is dropped.
  const dropped = take({ dmWithKey: '0c'.repeat(32), dmPerson: 'bob', partnerTicket: 12 })
  assert.equal('dmWithKey' in dropped, false)
  assert.equal('dmPerson' in dropped, false)
  assert.equal('partnerTicket' in dropped, false)
})

test('messaging another device of someone you chat with opens that chat and asks the device in', async (t) => {
  const { alice } = await startService(t)
  const { chat, phone, toDesktop, toPhone } = await openChatWithBob(alice)
  assert.equal(alice.rooms.get(chat).dmPerson, BOB_PERSON)
  assert.equal(alice.rooms.get(chat).partnerTicket, dmTicket(BOB, chat))

  // Bob's phone comes online: the chat goes to it with Bob's own ticket, which
  // opens it there with its history and no request. Once a connection.
  await proveBob(alice, phone)
  const offered = toPhone.filter((frame) => frame.type === 'dm-invite')
  assert.equal(offered.length, 1)
  assert.equal(offered[0].roomKey, chat)
  assert.equal(offered[0].toId, phone.id)
  assert.equal(offered[0].open, true)
  assert.equal(offered[0].yourTicket, dmTicket(BOB, chat))
  assert.equal(offered[0].createdAt, alice.rooms.get(chat).joinedAt)
  await proveBob(alice, phone)
  assert.equal(toPhone.filter((frame) => frame.type === 'dm-invite').length, 1)

  // Message pressed on Bob's phone: the chat with Bob, not a second request.
  toPhone.length = 0
  const { room } = await alice.createDirectMessage({ peerId: phone.id, username: 'bob@mobile' })
  assert.equal(room.roomKey, chat)
  assert.equal(toPhone.find((frame) => frame.type === 'dm-invite')?.roomKey, chat)
  assert.equal(alice.listRooms().filter((entry) => entry.isDM).length, 1)
  assert.equal(toDesktop.filter((frame) => frame.type === 'dm-invite').length, 1, 'the desktop was asked once')
  await alice.close()
})

test('a request from another device of someone you talk to opens into that chat', async (t) => {
  const { alice } = await startService(t)
  const { chat, phone, toPhone } = await openChatWithBob(alice)
  await proveBob(alice, phone)

  // Bob's phone had not met his desktop, and asked on its own.
  await alice.handlePeerMessage(phone, {
    type: 'dm-invite', roomKey: PHONE_CHAT, toId: alice.localId, fromUsername: 'bob@mobile', ticket: dmTicket(BOB, PHONE_CHAT)
  })
  await until(() => toPhone.some((frame) => frame.type === 'dm-accept' && frame.room === wire(PHONE_CHAT)), 'the answer')
  assert.equal(alice.rooms.get(PHONE_CHAT).pendingAcceptance, false)
  assert.equal(alice.listPendingDirectMessages().length, 0, 'no request to answer')
  // One chat with Bob, with what was said in both.
  await until(() => alice.listRooms().filter((entry) => entry.isDM).length === 1, 'one chat')
  phone.rooms = [PHONE_CHAT]
  await alice.handlePeerMessage(phone, message(PHONE_CHAT, phone, 'from my phone'))
  // Shown in the lowest key of the two, as on every device of both people.
  const shown = [chat, PHONE_CHAT].sort()[0]
  assert.equal(alice.listRooms().find((entry) => entry.isDM).roomKey, shown)
  const texts = (await alice.getSnapshot({ roomKey: shown, version: -1 })).messages.map((entry) => entry.message)
  assert.ok(texts.includes('from my desktop'))
  assert.ok(texts.includes('from my phone'))
  // Anything written in either goes to the one shown.
  const before = alice.feeds.get(shown).length
  await alice.sendMessage({ roomKey: [chat, PHONE_CHAT].sort()[1], message: 'hi bob' })
  assert.equal(alice.feeds.get(shown).length, before + 1)

  // Somebody this person does not talk to still asks.
  const carol = fakePeer('0e0e0e0e', 'carol')
  alice.peers.set(carol.connection, carol)
  await alice.handlePeerMessage(carol, { type: 'dm-invite', roomKey: SECOND_CHAT, toId: alice.localId, fromUsername: 'carol' })
  await sleep(50)
  assert.equal(alice.rooms.has(SECOND_CHAT), false)
  assert.equal(alice.listPendingDirectMessages()[0].roomKey, SECOND_CHAT)
  await alice.close()
})

test('a device that was away opens the chat another of yours began, through the other person', async (t) => {
  const storagePath = await tempDir(t)
  const incomingPath = path.join(storagePath, PEERCHAT_INCOMING_FILE)
  const link = createLink('desktop')
  await writeFile(incomingPath, JSON.stringify(makeTransfer({
    link, label: 'mobile', profile: { username: 'ada', bio: '', avatar: null, at: 100 }, rooms: []
  })))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath, incomingPath }).start()
  service.leftRooms.set(SECOND_CHAT, Date.now() - 60_000)
  const desktop = fakePeer('0b0b0b0b', 'bob')
  service.peers.set(desktop.connection, desktop)
  await proveBob(service, desktop)

  // Not this person's ticket for that chat: a request, as before.
  await service.handlePeerMessage(desktop, {
    type: 'dm-invite', roomKey: PHONE_CHAT, toId: service.localId, fromUsername: 'bob', open: true, createdAt: 1000, yourTicket: dmTicket(createLink('desktop'), PHONE_CHAT)
  })
  // Nor one this device left.
  await service.handlePeerMessage(desktop, {
    type: 'dm-invite', roomKey: SECOND_CHAT, toId: service.localId, fromUsername: 'bob', open: true, createdAt: 1000, yourTicket: dmTicket(link, SECOND_CHAT)
  })
  assert.deepEqual(service.listPendingDirectMessages().map((entry) => entry.roomKey).sort(), [PHONE_CHAT, SECOND_CHAT])
  assert.equal(service.rooms.has(SECOND_CHAT), false)

  // This person's ticket for it: open, with its history since it began.
  const began = Date.now() - 3_600_000
  await service.handlePeerMessage(desktop, {
    type: 'dm-invite', roomKey: CHAT, toId: service.localId, fromUsername: 'bob', open: true, createdAt: began, yourTicket: dmTicket(link, CHAT), ticket: dmTicket(BOB, CHAT)
  })
  const room = service.rooms.get(CHAT)
  assert.equal(room.pendingAcceptance, false)
  assert.equal(room.joinedAt, began)
  assert.equal(room.dmWithKey, desktop.key)
  assert.equal(room.dmPerson, BOB_PERSON)
  assert.equal(room.partnerTicket, dmTicket(BOB, CHAT))
  // And the requests Bob's devices left here open into it.
  await until(() => service.listPendingDirectMessages().length === 0, 'the requests opened')
  await until(() => service.listRooms().filter((entry) => entry.isDM).length === 1, 'one chat')
  await service.close()
})

test('a chat with someone this device left comes back only as a request', async (t) => {
  const storagePath = await tempDir(t)
  const incomingPath = path.join(storagePath, PEERCHAT_INCOMING_FILE)
  const link = createLink('desktop')
  await writeFile(incomingPath, JSON.stringify(makeTransfer({
    link, label: 'mobile', profile: { username: 'ada', bio: '', avatar: null, at: 100 }, rooms: []
  })))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath, incomingPath }).start()
  const { phone, toPhone } = await openChatWithBob(service)
  await proveBob(service, phone)
  service.leftRooms.set(PHONE_CHAT, Date.now() - 60_000)
  service.leftRooms.set(SECOND_CHAT, Date.now() - 60_000)

  await service.handlePeerMessage(phone, {
    type: 'dm-invite', roomKey: PHONE_CHAT, toId: service.localId, fromUsername: 'bob@mobile', ticket: dmTicket(BOB, PHONE_CHAT)
  })
  // And as a chat another of this person's devices has with him.
  await service.handlePeerMessage(phone, {
    type: 'dm-invite', roomKey: SECOND_CHAT, toId: service.localId, fromUsername: 'bob@mobile', open: true, createdAt: Date.now() - 3_600_000, yourTicket: dmTicket(link, SECOND_CHAT), ticket: dmTicket(BOB, SECOND_CHAT)
  })
  await sleep(50)
  assert.equal(service.rooms.has(PHONE_CHAT), false)
  assert.equal(service.rooms.has(SECOND_CHAT), false)
  assert.deepEqual(service.listPendingDirectMessages().map((entry) => entry.roomKey).sort(), [PHONE_CHAT, SECOND_CHAT])
  assert.equal(toPhone.some((frame) => frame.type === 'dm-accept'), false)
  assert.equal(service.listRooms().filter((entry) => entry.isDM).length, 1)
  await service.close()
})

test('chats an earlier PeerChat kept apart show as one after the update, every start', async (t) => {
  const storagePath = await tempDir(t)
  await writeSplitChats(storagePath)

  for (let start = 0; start < 2; start++) {
    const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
    const shown = service.listRooms().filter((entry) => entry.isDM)
    assert.equal(shown.length, 1, `one chat with Bob, start ${start + 1}`)
    assert.equal(shown[0].roomKey, CHAT)
    // Bob on all his devices, not his phone.
    assert.equal(shown[0].name, 'bob')
    assert.equal(shown[0].unreadCount, 6)
    assert.equal(service.getUnreadTotal(), 6)
    await service.close()
  }
})

test('leaving the chat with someone leaves every chat with them shown in it', async (t) => {
  const storagePath = await tempDir(t)
  await writeSplitChats(storagePath)
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  await service.leaveRoom({ roomKey: CHAT })
  assert.equal(service.listRooms().filter((entry) => entry.isDM).length, 0)
  for (const roomKey of [CHAT, PHONE_CHAT, SECOND_CHAT]) {
    assert.equal(service.rooms.has(roomKey), false)
    assert.ok(service.leftRooms.has(roomKey))
  }
  await service.close()
  const again = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  assert.equal(again.listRooms().filter((entry) => entry.isDM).length, 0, 'still left on the next start')
  await again.close()
})

// Three chats with Bob an earlier PeerChat kept apart.
async function writeSplitChats (storagePath) {
  const desktopKey = '0b0b0b0b'.repeat(8)
  const phoneKey = '0c0c0c0c'.repeat(8)
  const dm = (roomKey, dmWith, extra) => ({
    roomKey, name: 'bob', isDM: true, dmWith, pendingAcceptance: false, createdAt: 1000, joinedAt: 1000, ...extra
  })
  await writeFile(path.join(storagePath, 'peerchat-mobile.json'), JSON.stringify({
    version: 1,
    profile: { username: 'ada', at: 100 },
    rooms: [
      // With Bob's desktop, whose person it proved.
      dm(PHONE_CHAT, '0b0b0b0b', { dmWithKey: desktopKey, unreadCount: 2, members: [{ id: '0b0b0b0b', username: 'bob', key: desktopKey, person: BOB_PERSON }] }),
      // The one another device of this person began with his desktop.
      dm(SECOND_CHAT, '0b0b0b0b', { dmWithKey: desktopKey, unreadCount: 1 }),
      // And the request sent to his phone, which he took there.
      dm(CHAT, '0c0c0c0c', { name: 'bob@mobile', unreadCount: 3, members: [{ id: '0c0c0c0c', username: 'bob@mobile', key: phoneKey, person: BOB_PERSON }] })
    ]
  }))
}

// Alice's chat with Bob's desktop, which proved it is Bob, and his phone
// connected with no chat yet. The desktop wrote one message in it.
async function openChatWithBob (alice) {
  const toDesktop = []
  const toPhone = []
  const desktop = fakePeer('0b0b0b0b', 'bob', toDesktop)
  const phone = fakePeer('0c0c0c0c', 'bob@mobile', toPhone)
  alice.peers.set(desktop.connection, desktop)
  alice.peers.set(phone.connection, phone)
  await proveBob(alice, desktop)

  const { room } = await alice.createDirectMessage({ peerId: desktop.id, username: 'bob' })
  const chat = room.roomKey
  await alice.handlePeerMessage(desktop, {
    type: 'dm-accept', roomKey: chat, fromId: desktop.id, fromUsername: 'bob', ticket: dmTicket(BOB, chat)
  })
  assert.equal(alice.rooms.get(chat).pendingAcceptance, false)
  desktop.rooms = [chat]
  await alice.handlePeerMessage(desktop, message(chat, desktop, 'from my desktop'))
  return { chat, desktop, phone, toDesktop, toPhone }
}

async function proveBob (service, peer) {
  await service.handlePeerMessage(peer, { type: 'profile', username: peer.username, person: makePersonProof(BOB, peer.key) })
}

function message (roomKey, peer, text) {
  return { id: `${peer.id}-${text.replace(/\W/g, '')}`, roomKey, sender: peer.id, sn: peer.username, ...encryptPeerChatMessage(text, roomKey), ts: Date.now() }
}

async function startService (t) {
  const storagePath = await tempDir(t)
  const alice = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  alice.setProfile({ username: 'ada' })
  return { alice, storagePath }
}

async function tempDir (t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-devices-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until (check, label) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await sleep(10)
  }
  throw new Error(`timed out waiting for ${label}`)
}

function createFakeSdk () {
  const feeds = new Map()
  const swarm = new EventEmitter()
  swarm.flush = async () => {}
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

function fakePeer (id, username, frames = []) {
  return {
    active: true,
    connection: { destroyed: false, handshakeHash: Buffer.alloc(64, 9), publicKey: Buffer.alloc(32, 7) },
    id,
    // The whole network key the connection was made with.
    key: id.repeat(8),
    buffer: '',
    pendingMessages: 0,
    processing: Promise.resolve(),
    lastReceivedAt: Date.now(),
    username,
    bio: '',
    avatar: null,
    rooms: [],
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

  get length () { return this.entries.length }
  get byteLength () { return Buffer.byteLength(JSON.stringify(this.entries)) }
  async ready () {}
  async append (entry) {
    this.entries.push(structuredClone(entry))
    this.emit('append')
  }

  async get (index) { return structuredClone(this.entries[index]) }
  async close () {}
}
