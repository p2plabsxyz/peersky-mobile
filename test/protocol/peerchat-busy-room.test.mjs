import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { PeerChatService } from '../../backend/peerchat/service.mjs'
import { messageKeyAt, roomRotates } from '../../backend/peerchat/key-chain.mjs'
import { PRE_JOINED_PEERCHAT_ROOM_KEY } from '../../backend/peerchat/rooms.mjs'

// What a phone does in a room with thousands of people, many of them online:
// each change asks for a snapshot of the open room, and every chat list asks
// for the rooms. None of that may grow with the room.

class Feed extends EventEmitter {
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

  async get (index) {
    this.gets = (this.gets || 0) + 1
    return structuredClone(this.entries[index])
  }

  async close () {}
}

function fakeSdk () {
  const feeds = new Map()
  const swarm = new EventEmitter()
  swarm.flush = async () => {}
  return {
    publicKey: Buffer.alloc(32, 7),
    swarm,
    localSwarm: new EventEmitter(),
    corestore: {
      get ({ name }) {
        if (!feeds.has(name)) feeds.set(name, new Feed())
        return feeds.get(name)
      }
    },
    join () {},
    async leave () {}
  }
}

function picture (seed) {
  return `data:image/jpeg;base64,${Buffer.alloc(6000, seed).toString('base64')}`
}

// A room as a phone has it after a while in a big one: people heard of from
// others' lists, some with pictures, and live connections to some of them.
async function bigRoom (t, { members = 2000, pictures = 50, connected = 100 } = {}) {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-busy-'))
  t.after(() => rm(storagePath, { recursive: true, force: true }))
  const service = await new PeerChatService({ sdk: fakeSdk(), storagePath }).start()
  t.after(() => service.close())
  const room = await service.createRoom({ name: 'Busy', username: 'Ada Phone' })
  const stored = service.rooms.get(room.roomKey)
  stored.members ||= []
  for (let i = 0; i < members; i++) {
    stored.members.push({ id: randomBytes(4).toString('hex'), username: `Member ${i}`, bio: '', avatar: i < pictures ? picture(i) : null })
  }
  for (let i = 0; i < connected; i++) {
    const id = stored.members[i].id
    const connection = { destroyed: false, handshakeHash: Buffer.alloc(64, 9), publicKey: Buffer.alloc(32, 7) }
    service.peers.set(connection, {
      active: true,
      connection,
      id,
      key: id.repeat(8),
      rooms: [room.roomKey],
      username: `Member ${i}`,
      bio: '',
      avatar: stored.members[i].avatar,
      transport: { send: () => true }
    })
  }
  return { service, roomKey: room.roomKey }
}

test('a room in a list comes without its people, the open room and one asked for with them', async (t) => {
  const { service, roomKey } = await bigRoom(t, { members: 300 })

  for (const room of service.listRooms()) assert.equal('members' in room, false)
  assert.equal(service.publicRoom(service.rooms.get(roomKey)).members.length, 301)
  const asked = service.listRooms({ withMembers: roomKey }).find((room) => room.roomKey === roomKey)
  assert.equal(asked.members.length, 301)
  // Another key, or junk, lists no one.
  assert.equal(service.listRooms({ withMembers: PRE_JOINED_PEERCHAT_ROOM_KEY }).some((room) => room.members), false)
  assert.equal(service.listRooms({ withMembers: { roomKey } }).some((room) => room.members), false)

  const { rooms } = await service.getSnapshot({ roomKey, version: -1 })
  for (const room of rooms) assert.equal('members' in room, false)
})

test('a snapshot sends only what changed since what the screen holds', async (t) => {
  const { service, roomKey } = await bigRoom(t)
  await service.sendMessage({ roomKey, message: 'Hello room' })

  const first = await service.getSnapshot({ roomKey, version: -1 })
  assert.equal(first.messages.length, 1)
  assert.match(first.messagesTag, /^[0-9a-f]{32}$/)
  // The people come without their pictures, which come once, by id.
  assert.equal(first.room.members.length, 2001)
  assert.ok(first.room.members.every((member) => member.avatar === null))
  assert.equal(Object.keys(first.pictures).length, 50)
  const stored = service.rooms.get(roomKey).members
  assert.equal(first.pictures[stored[7].id], stored[7].avatar)

  // The same version: nothing at all.
  assert.deepEqual(await service.getSnapshot({ roomKey, version: first.version, messagesTag: first.messagesTag, picturesTag: first.picturesTag }), { version: first.version })

  // Someone going away changes the room, not its messages or pictures.
  const peer = [...service.peers.values()][3]
  service.idlePeerIds.add(peer.id)
  service.bumpVersion()
  const away = await service.getSnapshot({ roomKey, version: first.version, messagesTag: first.messagesTag, picturesTag: first.picturesTag })
  assert.equal(away.room.members.find((member) => member.id === peer.id).idle, true)
  assert.equal(away.messages, null)
  assert.equal('pictures' in away, false)
  const awaySize = JSON.stringify(away).length
  assert.ok(awaySize < JSON.stringify(first).length / 2, `${awaySize} bytes for a change of one dot`)

  // A new message, and a new picture, each come when they do.
  await service.sendMessage({ roomKey, message: 'Second' })
  stored[150].avatar = picture(150)
  const next = await service.getSnapshot({ roomKey, version: away.version, messagesTag: first.messagesTag, picturesTag: first.picturesTag })
  assert.deepEqual(next.messages.map((message) => message.message), ['Hello room', 'Second'])
  assert.notEqual(next.messagesTag, first.messagesTag)
  assert.equal(Object.keys(next.pictures).length, 51)
  assert.notEqual(next.picturesTag, first.picturesTag)

  // Asked for further back, the messages come again even with the same tag.
  const further = await service.getSnapshot({ roomKey, version: -1, limit: 400, messagesTag: next.messagesTag })
  assert.ok(Array.isArray(further.messages))
})

test('reading the open room again reads and opens only what is new', async (t) => {
  const { service, roomKey } = await bigRoom(t, { members: 10, connected: 0 })
  for (let i = 0; i < 30; i++) await service.sendMessage({ roomKey, message: `Line ${i}` })
  const feed = service.feeds.get(roomKey)
  const first = await service.getSnapshot({ roomKey, version: -1 })
  assert.equal(first.messages.length, 30)

  feed.gets = 0
  await service.sendMessage({ roomKey, message: 'One more' })
  const next = await service.getSnapshot({ roomKey, version: first.version })
  assert.deepEqual(next.messages.slice(-2).map((message) => message.message), ['Line 29', 'One more'])
  // The new entry, and the newest one the chat list's preview looks at.
  assert.ok(feed.gets <= 2, `${feed.gets} entries read again`)
})

test('a joined room\'s new state reaches a screen that holds the version from before', async (t) => {
  const { service, roomKey } = await bigRoom(t, { members: 10, connected: 0 })
  const before = service.version
  await service.joinRoomNetwork(roomKey)
  assert.ok(service.version > before)
  // And a PeerChat made again starts past any version the last one gave out.
  assert.ok(service.version >= Date.now() - 60_000)
})

test('a big room lists its people without asking about each one who is online', async (t) => {
  const { service, roomKey } = await bigRoom(t, { members: 3000, connected: 120 })
  let asked = 0
  const isPeerOnline = service.isPeerOnline.bind(service)
  service.isPeerOnline = (id) => { asked++; return isPeerOnline(id) }

  const members = service.listRoomMembers(roomKey)
  assert.equal(members.length, 3001)
  assert.equal(members.filter((member) => member.online).length, 121)
  // Held for a moment after a dropped connection still counts.
  const dropped = members.find((member) => !member.online && !member.self)
  service.presence.markAbsent(roomKey, dropped.id)
  assert.equal(service.listRoomMembers(roomKey).find((member) => member.id === dropped.id).online, true)
  assert.equal(asked, 0)
})

test('reading a room works out each room\'s mark and each hour\'s key once', () => {
  const chain = { first: 490000, secret: 'cd'.repeat(32) }
  const key = messageKeyAt(chain, 490002)
  assert.equal(messageKeyAt(chain, 490002), key)
  assert.notEqual(messageKeyAt(chain, 490003), key)
  assert.equal(messageKeyAt(chain, 490002).toString('hex'), key.toString('hex'))
  assert.equal(roomRotates(PRE_JOINED_PEERCHAT_ROOM_KEY), false)
  assert.equal(roomRotates(PRE_JOINED_PEERCHAT_ROOM_KEY), false)
})

test('a chat file that is slow to write is written less often, and at once going to the background', async (t) => {
  const { service } = await bigRoom(t, { members: 10, connected: 0 })
  assert.ok(service.persistNow())
  // A write the room's setup asked for, out of the way.
  clearTimeout(service.persistTimer)
  service.persistTimer = null
  const file = service.stateFilePath
  await rm(file)
  // As long as a big room's file takes on a slow phone.
  service.persistCostMs = 300
  service.schedulePersist()
  await new Promise((resolve) => setTimeout(resolve, 900))
  assert.equal(existsSync(file), false)

  service.setIdle(true)
  assert.equal(existsSync(file), true)
  assert.equal(service.persistTimer, null)
})
