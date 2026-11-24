import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { orderMentionCandidates } from '../../backend/peerchat/mentions.mjs'
import { PeerChatService } from '../../backend/peerchat/service.mjs'

// @ offered people by the alphabet after whoever was online, and desktop in
// the order the room met them, so the person you were talking to could sit
// below people long gone. Both offer whoever is online or away first, the
// newest in the room first, and the alphabet only when that ties. A closer
// match to what was typed still comes first. Desktop keeps the same order
// (PeerChat lib/mentions.js and test/mention-order.test.js, same cases).

const ROOM_KEY = 'ab'.repeat(32)
const read = (file) => readFile(new URL(`../../${file}`, import.meta.url), 'utf8')
const names = (people, query) => orderMentionCandidates(people, query).map((person) => person.username)

const ROOM = [
  { username: 'Test Ana', online: true, joinedAt: 1000 },
  { username: 'Test Bea', online: true, joinedAt: 2000 },
  { username: 'Test Cal', online: false, joinedAt: 3000 },
  { username: 'Test Dan', online: true, joinedAt: 4000 },
  { username: 'Test Eve', online: false, joinedAt: 5000 },
  { username: 'Test Fay', online: true, joinedAt: 6000 }
]

test('@ puts whoever is online or away first, the newest in the room first', () => {
  assert.deepEqual(names(ROOM, ''), ['Test Fay', 'Test Dan', 'Test Bea', 'Test Ana', 'Test Eve', 'Test Cal'])
})

test('@ goes by the alphabet when the join times tie or are not known', () => {
  const people = [
    { username: 'zed', online: true, joinedAt: 500 },
    { username: 'Bo', online: true, joinedAt: 500 },
    { username: 'amy', online: true },
    { username: 'Cy', online: false },
    { username: 'al', online: false }
  ]
  assert.deepEqual(names(people, ''), ['Bo', 'zed', 'amy', 'al', 'Cy'])
})

test('@ still puts a closer match to what was typed first, and a word inside a name last', () => {
  const people = [
    { username: 'Test Ana', online: true, joinedAt: 9000 },
    { username: 'Ana', online: false, joinedAt: 1000 },
    { username: 'Anabel Test', online: true, joinedAt: 2000 },
    { username: 'Diana', online: true, joinedAt: 9500 }
  ]
  assert.deepEqual(names(people, 'ana'), ['Anabel Test', 'Ana', 'Test Ana', 'Diana'])
  assert.deepEqual(names(people, 'ANA'), ['Anabel Test', 'Ana', 'Test Ana', 'Diana'])
})

test('@ leaves out anything that is not a person and does not change the list it was given', () => {
  const people = [null, { username: 'Ann', online: true, joinedAt: 1 }, { online: true }]
  assert.deepEqual(names(people, ''), ['Ann'])
  assert.deepEqual(orderMentionCandidates(undefined), [])
  assert.equal(people.length, 3)
})

test('the chat screen offers people in that order, someone only seen writing as offline, and no notices', async () => {
  const screen = await read('app/peerchat/PeerChatScreen.tsx')
  const suggest = screen.slice(screen.indexOf('function getMentionCandidates ('), screen.indexOf('function insertMention ('))
  assert.match(suggest, /orderMentionCandidates\(\s+\[\.\.\.candidates\.values\(\)\]\.filter\(\(member\) => member\.username\.toLocaleLowerCase\(\)\.includes\(normalizedQuery\)\),\s+query\s+\) as PeerChatMember\[\]\)\.slice\(0, 5\)/)
  assert.match(suggest, /self: false,\s+online: false\s+\}\)/)
  // A notice like "Ana joined" was offered as @PeerChat.
  assert.match(suggest, /if \(isDM\) break\s+\/\/ [^\n]+\s+if \(message\.system \|\| !message\.sender\) continue/)
  assert.match(screen, /joinedAt\?: number/)
})

test('a member list says when each person joined, from their own join only', async (t) => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-mention-order-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: createFakeSdk(), storagePath }).start()
  t.after(() => service.close())
  service.setProfile({ username: 'Alice', bio: '' })
  await service.joinRoom({ roomKey: ROOM_KEY })
  service.shareRoom = () => {}
  service.sendRoomMeta = () => {}
  service.syncHistoryToPeerOnce = async () => {}

  const bob = connect(service, 'bb00bb00', 'Bob')
  const cai = connect(service, 'cc00cc00', 'Cai')
  const joinedAt = (id) => service.listRoomMembers(ROOM_KEY).find((member) => member.id === id)?.joinedAt

  // A profile alone says who they are, not when they joined.
  await service.handlePeerMessage(cai, { type: 'profile', roomKey: ROOM_KEY, username: 'Cai', bio: '' })
  assert.equal(joinedAt('cc00cc00'), undefined)

  const at = Date.now() - 60_000
  await service.handlePeerMessage(bob, { type: 'join', roomKey: ROOM_KEY, peerId: 'bb00bb00', username: 'Bob', ts: at, id: 'join-bob' })
  assert.equal(joinedAt('bb00bb00'), at)
  // Saying later that they joined just now does not move them up.
  await service.handlePeerMessage(bob, { type: 'join', roomKey: ROOM_KEY, peerId: 'bb00bb00', username: 'Bob', ts: Date.now(), id: 'join-bob-2' })
  assert.equal(joinedAt('bb00bb00'), at)
  // Nor does a time still to come: it is taken as the moment it was heard.
  const before = Date.now()
  await service.handlePeerMessage(cai, { type: 'join', roomKey: ROOM_KEY, peerId: 'cc00cc00', username: 'Cai', ts: Date.now() + 86_400_000, id: 'join-cai' })
  assert.ok(joinedAt('cc00cc00') >= before && joinedAt('cc00cc00') <= Date.now())

  // Gone offline, they keep it.
  service.peers.delete(bob.connection)
  service.presence.clear()
  const offline = service.listRoomMembers(ROOM_KEY).find((member) => member.id === 'bb00bb00')
  assert.equal(offline.online, false)
  assert.equal(offline.joinedAt, at)
})

// A connection that proved the room.
function connect (service, id, username) {
  const peer = createFakePeer(id, username)
  service.peers.set(peer.connection, peer)
  return peer
}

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

function createFakePeer (id, username, frames = []) {
  const connection = { destroyed: false, handshakeHash: Buffer.alloc(64, 9), publicKey: Buffer.alloc(32, 7), on () {} }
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
