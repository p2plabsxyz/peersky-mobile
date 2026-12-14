// Direct chats with someone whose devices are on an older PeerChat, which
// keeps each chat with one person apart. This side shows them as one, and
// still has to reach whichever of their devices is online, and take their
// answers as that older PeerChat meant them. PeerChat on the desktop has the
// same tests in test/dm-older-devices.test.js.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { PeerChatService } from '../../backend/peerchat/service.mjs'
import { createLink, dmTicket } from '../../backend/peerchat/device-link.mjs'
import { makeRotatingRoomKey, newKeyChain } from '../../backend/peerchat/key-chain.mjs'
import { makePersonProof, personKey } from '../../backend/peerchat/person-proof.mjs'
import { derivePeerChatTopic, encryptPeerChatMessage } from '../../backend/peerchat/protocol.mjs'

// Two chats with Bob, kept apart by his older PeerChat: one with his desktop,
// whose keys rotate, shown here as the one chat for its lower key, and one his
// phone began.
const FROM_PHONE = 'd2'.repeat(32)
const SHOWN = (() => {
  for (;;) {
    const key = makeRotatingRoomKey()
    if (key < FROM_PHONE) return key
  }
})()
const BOB = createLink('desktop')
const BOB_PERSON = personKey(BOB)
// How a room is named on the wire: by its topic, never its key.
const wire = (roomKey) => derivePeerChatTopic(roomKey).toString('hex')

test('a reply goes into the chat their device online is in, and a reaction where its message is', async (t) => {
  const storagePath = await tempDir(t)
  const dm = (roomKey, dmWith) => ({
    roomKey, name: 'bob', isDM: true, dmWith, dmWithKey: dmWith.repeat(8), dmPerson: BOB_PERSON, pendingAcceptance: false, createdAt: 1000, joinedAt: 1000
  })
  await writeFile(path.join(storagePath, 'peerchat-mobile.json'), JSON.stringify({
    version: 1,
    profile: { username: 'ada', at: 100 },
    rooms: [{ ...dm(SHOWN, '0b0b0b0b'), chain: newKeyChain() }, dm(FROM_PHONE, '0c0c0c0c')]
  }))
  const alice = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  assert.deepEqual(alice.listRooms().filter((entry) => entry.isDM).map((entry) => entry.roomKey), [SHOWN])

  // Only his phone is online, in the chat it began.
  const toPhone = []
  const phone = fakePeer('0c0c0c0c', 'bob@mobile', toPhone)
  alice.peers.set(phone.connection, phone)
  phone.rooms = [FROM_PHONE]
  await proveBob(alice, phone)
  await alice.handlePeerMessage(phone, message(FROM_PHONE, phone, 'from my phone'))
  const fromPhone = alice.feeds.get(FROM_PHONE)
  const shown = alice.feeds.get(SHOWN)

  const sent = await alice.sendMessage({ roomKey: SHOWN, message: 'hi bob' })
  assert.equal(fromPhone.length, 2)
  assert.equal(shown.length, 0)
  assert.equal(toPhone.find((frame) => frame.id === sent.id)?.room, wire(FROM_PHONE))

  // A file with a key of its own goes along, with its key.
  const own = 'ab'.repeat(32)
  const file = await alice.sendMessage({
    roomKey: SHOWN, message: `hyper://${'ef'.repeat(32)}/a.png`, fileName: 'a.png', fileSize: 5, fileEnc: true, fileKey: own
  })
  assert.equal(file.fileKey, own)
  const kept = (await alice.getSnapshot({ roomKey: SHOWN, version: -1 })).messages.find((entry) => entry.id === file.id)
  assert.equal(kept.roomKey, FROM_PHONE)
  assert.equal(kept.fileKey, own)
  // One sealed with the chat's own key stays in it: that key goes in no other chat.
  const sealed = await alice.sendMessage({
    roomKey: SHOWN, message: `hyper://${'ef'.repeat(32)}/b.png`, fileName: 'b.png', fileSize: 5, fileEnc: true
  })
  assert.equal(sealed.fileKey, undefined)
  assert.equal(shown.length, 1)
  assert.equal((await shown.get(0)).id, sealed.id)

  await alice.reactToMessage({ roomKey: SHOWN, msgId: `${phone.id}-frommyphone`, emoji: '👍' })
  assert.equal(toPhone.find((frame) => frame.type === 'reaction')?.room, wire(FROM_PHONE))
  assert.equal(shown.length, 1)

  // His desktop, in the chat shown, comes online: that one again.
  const desktop = fakePeer('0b0b0b0b', 'bob', [])
  alice.peers.set(desktop.connection, desktop)
  desktop.rooms = [SHOWN]
  await proveBob(alice, desktop)
  const later = await alice.sendMessage({ roomKey: SHOWN, message: 'both of you' })
  assert.equal((await shown.get(shown.length - 1)).id, later.id)
  assert.equal(alice.listRooms().filter((entry) => entry.isDM).length, 1)
  await alice.close()
})

test('a device of theirs that turned the chat down is not offered it again', async (t) => {
  const { alice, storagePath } = await startService(t)
  const { chat, phone, toPhone } = await openChatWithBob(alice)
  await proveBob(alice, phone)
  assert.equal(toPhone.filter((frame) => frame.type === 'dm-invite' && frame.roomKey === chat).length, 1)
  // His phone, on an older PeerChat, shows it as a request, and he declines it.
  await alice.handlePeerMessage(phone, { type: 'dm-reject', roomKey: chat, dmWith: alice.localId })
  assert.equal(alice.rooms.get(chat).rejected, false, 'still open')

  // Back on another connection.
  alice.peers.delete(phone.connection)
  const toAgain = []
  const again = fakePeer(phone.id, 'bob@mobile', toAgain)
  alice.peers.set(again.connection, again)
  await proveBob(alice, again)
  assert.equal(toAgain.some((frame) => frame.type === 'dm-invite'), false, 'not offered again')
  await alice.close()

  // Nor after a restart.
  const restarted = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  const toLater = []
  const later = fakePeer(phone.id, 'bob@mobile', toLater)
  restarted.peers.set(later.connection, later)
  await proveBob(restarted, later)
  assert.equal(toLater.some((frame) => frame.type === 'dm-invite'), false, 'not offered after a restart')
  assert.equal(restarted.rooms.get(chat).rejected, false)
  await restarted.close()
})

test('a decline left on one of their devices never closes a chat they took', async (t) => {
  const { alice } = await startService(t)
  const { chat, desktop } = await openChatWithBob(alice)
  // His desktop, which the chat is bound to, turns down a request an older
  // PeerChat kept there after he took it on another device.
  await alice.handlePeerMessage(desktop, { type: 'dm-reject', roomKey: chat, fromId: desktop.id, fromUsername: 'bob' })
  assert.equal(alice.rooms.get(chat).rejected, false)
  await alice.sendMessage({ roomKey: chat, message: 'still here' })

  // A request still waiting is declined, as before.
  const carol = fakePeer('0e0e0e0e', 'carol')
  alice.peers.set(carol.connection, carol)
  const { room } = await alice.createDirectMessage({ peerId: carol.id, username: 'carol' })
  await alice.handlePeerMessage(carol, { type: 'dm-reject', roomKey: room.roomKey, fromId: carol.id, fromUsername: 'carol' })
  assert.equal(alice.rooms.get(room.roomKey).rejected, true)
  await alice.close()
})

// Alice's chat with Bob's desktop, which proved it is Bob, took it and gave
// his ticket, and his phone connected with no chat yet.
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
  const dir = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-dm-older-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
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
