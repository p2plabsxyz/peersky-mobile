import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Corestore from 'corestore'

import { encryptPeerChatMessage } from '../../backend/peerchat/protocol.mjs'
import { roomLogName } from '../../backend/peerchat/room-log.mjs'
import { PeerChatService } from '../../backend/peerchat/service.mjs'

// A second phone with this one's store, as a backup restored there makes,
// writes the same room log. hypercore closes every session of a log it finds
// two versions of, and the room showed nothing and kept nothing until PeerSky
// started again.

const ROOM_KEY = 'ab'.repeat(32)

async function startChat (t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'peersky-peerchat-reopen-'))
  const store = new Corestore(path.join(dir, 'store'))
  const sdk = {
    publicKey: Buffer.alloc(32, 5),
    swarm: Object.assign(new EventEmitter(), { flush: async () => {} }),
    localSwarm: new EventEmitter(),
    corestore: store,
    join () {},
    async leave () {}
  }
  const service = await new PeerChatService({ sdk, storagePath: dir }).start()
  const cleanup = []
  t.after(async () => {
    await service.close()
    for (const step of cleanup) await step()
    await store.close()
    await rm(dir, { recursive: true, force: true })
  })
  service.setProfile({ username: 'Test Ada' })
  await service.joinRoom({ roomKey: ROOM_KEY })
  return { dir, store, service, cleanup }
}

const bee = () => ({
  id: 'bee-phone',
  username: 'Test Bee',
  rooms: [ROOM_KEY],
  initialSyncCount: 0,
  liveRate: { count: 0, resetsAt: Date.now() + 60_000 }
})

const fromBee = (id, text) => ({ id, roomKey: ROOM_KEY, sn: 'Test Bee', ...encryptPeerChatMessage(text, ROOM_KEY), ts: Date.now() })

async function texts (service) {
  const { messages } = await service.readMessages(ROOM_KEY)
  return messages.filter((message) => !message.type).map((message) => message.message)
}

test('PeerChat shows and keeps a room again after its log closes', async (t) => {
  const { dir, store, service, cleanup } = await startChat(t)
  await service.sendMessage({ roomKey: ROOM_KEY, message: 'first' })
  await service.sendMessage({ roomKey: ROOM_KEY, message: 'second' })

  const log = store.get({ name: roomLogName(ROOM_KEY) })
  await log.ready()
  const closed = new Promise((resolve) => log.once('close', resolve))
  const twin = new Corestore(path.join(dir, 'twin'), { primaryKey: store.primaryKey, unsafe: true })
  const copy = twin.get({ name: roomLogName(ROOM_KEY) })
  await copy.ready()
  for (let index = 0; index <= log.length; index += 1) await copy.append(Buffer.from(`from the copy ${index}`))
  const ours = store.replicate(true)
  const theirs = twin.replicate(false)
  cleanup.push(async () => {
    ours.destroy()
    theirs.destroy()
    await twin.close()
  })
  for (const stream of [ours, theirs]) stream.on('error', () => {})
  ours.pipe(theirs).pipe(ours)
  await closed

  assert.deepEqual(await texts(service), ['first', 'second'])
  await service.sendMessage({ roomKey: ROOM_KEY, message: 'third' })
  await service.handlePeerMessage(bee(), fromBee('bee-1', 'fourth'))
  assert.deepEqual(await texts(service), ['first', 'second', 'third', 'fourth'])
})

test('PeerChat takes a message it could not keep when it comes again', async (t) => {
  const { service } = await startChat(t)
  const feed = service.feeds.get(ROOM_KEY)
  feed.append = async () => {
    delete feed.append
    throw new Error('No space left')
  }

  const message = fromBee('bee-2', 'Kept the second time')
  await assert.rejects(service.handlePeerMessage(bee(), message), /No space left/)
  await service.handlePeerMessage(bee(), message)
  assert.deepEqual(await texts(service), ['Kept the second time'])
})
