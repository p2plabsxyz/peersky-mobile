import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Corestore from 'corestore'
import Hyperdrive from 'hyperdrive'

import { deleteHyperdriveUpload } from '../../backend/hyper/library.mjs'
import { rememberDeviceOnlyHyperdrive, rememberSyncedPrivateHyperdrive } from '../../backend/hyper/runtime.mjs'
import { deleteDrivePaths, reclaimStoreSpace } from '../../backend/hyper/space.mjs'
import { measureP2pStorage } from '../../backend/hyper/storage-summary.mjs'

const MB = 1024 * 1024

async function sizeOf (directory) {
  return (await measureP2pStorage([{ id: 'store', paths: [directory] }])).total
}

async function openStore (t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'peersky-delete-upload-'))
  const store = new Corestore(directory)
  t.after(async () => {
    await store.close().catch(() => {})
    await rm(directory, { recursive: true, force: true })
  })
  return { directory, store }
}

async function writeFiles (drive, names, size) {
  for (const name of names) await drive.put(name, randomBytes(size))
}

test('a deleted upload leaves the drive and the archive, and its space comes back', async (t) => {
  const { directory, store } = await openStore(t)
  const drive = new Hyperdrive(store.namespace('hyperdrive-public'))
  await drive.ready()
  await writeFiles(drive, ['/keep.bin'], 2 * MB)
  await writeFiles(drive, ['/trip/1.bin', '/trip/2.bin', '/trip/3.bin', '/trip/4.bin', '/trip/5.bin'], 4 * MB)
  await writeFiles(drive, ['/IMG_1.heic', '/.peersky/previews/IMG_1.heic.jpg', '/.peersky/previews/trip/6.heic.jpg'], MB)
  // A file named as the folder is, which deleting the folder leaves.
  await drive.put('/trip', Buffer.from('a file'))
  const before = await sizeOf(directory)

  const removed = []
  const options = {
    runtime: { getExistingDrive: async (name) => name === 'hyperdrive-public' ? drive : null },
    removeArchive: async (filter) => { removed.push(filter) },
    storagePath: directory,
    waitForReclaim: true
  }
  const folder = await deleteHyperdriveUpload({ url: `hyper://${drive.id}/trip/` }, options)
  assert.deepEqual(folder, { ok: true, files: 6, bytes: 20 * MB + MB })
  const photo = await deleteHyperdriveUpload({ url: `hyper://${drive.id}/IMG_1.heic` }, options)
  assert.deepEqual(photo, { ok: true, files: 2, bytes: 2 * MB })

  const left = []
  for await (const entry of drive.list('/')) left.push(entry.key)
  assert.deepEqual(left.sort(), ['/keep.bin', '/trip'])
  assert.equal((await drive.get('/keep.bin')).byteLength, 2 * MB)
  assert.deepEqual(removed[0].urls.sort(), [
    `hyper://${drive.id}/trip/`,
    ...['1', '2', '3', '4', '5'].map((name) => `hyper://${drive.id}/trip/${name}.bin`)
  ].sort())
  assert.deepEqual(removed[1].urls, [`hyper://${drive.id}/IMG_1.heic`])

  const after = await sizeOf(directory)
  assert.ok(before - after > 18 * MB, `freed ${before - after} bytes of ${before}`)

  // The drive still takes new files.
  await drive.put('/new.txt', Buffer.from('after'))
  assert.equal(String(await drive.get('/new.txt')), 'after')
})

test('delete goes to the drive the upload went to, for each visibility', async (t) => {
  const { directory, store } = await openStore(t)
  const publicDrive = new Hyperdrive(store.namespace('hyperdrive-public'))
  const deviceDrive = new Hyperdrive(store.namespace('hyperdrive-device'))
  const privateDrive = new Hyperdrive(store.namespace('hyperdrive-private'))
  for (const drive of [publicDrive, deviceDrive, privateDrive]) {
    await drive.ready()
    await drive.put('/a.txt', Buffer.from('a'))
  }
  rememberDeviceOnlyHyperdrive(deviceDrive)
  rememberSyncedPrivateHyperdrive(privateDrive)

  const asked = []
  let nudged = 0
  const runtime = { getExistingDrive: async (name) => { asked.push(name); return name === 'hyperdrive-public' ? publicDrive : name === 'hyperdrive-device' ? deviceDrive : null } }
  const options = {
    runtime,
    getSyncedPrivateDrive: async () => privateDrive,
    removeArchive: async () => {},
    reclaimStoreSpace: () => Promise.resolve(true),
    nudgeDeviceSync: () => { nudged++ },
    storagePath: directory
  }

  assert.equal((await deleteHyperdriveUpload({ url: `hyper://${deviceDrive.id}/a.txt` }, options)).files, 1)
  assert.equal(nudged, 0)
  assert.equal((await deleteHyperdriveUpload({ url: `hyper://${privateDrive.id}/a.txt` }, options)).files, 1)
  assert.equal(nudged, 1)
  assert.equal((await deleteHyperdriveUpload({ url: `hyper://${publicDrive.id}/a.txt` }, options)).files, 1)
  assert.deepEqual(asked, ['hyperdrive-device', 'hyperdrive-public'])
  for (const drive of [publicDrive, deviceDrive, privateDrive]) assert.equal(await drive.entry('/a.txt'), null)
})

test('delete refuses what is not one of the phone\'s own uploads', async (t) => {
  const { directory, store } = await openStore(t)
  const own = new Hyperdrive(store.namespace('hyperdrive-public'))
  await own.ready()
  await own.put('/a.txt', Buffer.from('a'))
  const other = new Hyperdrive(store.namespace('someone-else'))
  await other.ready()
  await other.put('/a.txt', Buffer.from('theirs'))
  const options = {
    runtime: { getExistingDrive: async () => own },
    removeArchive: async () => { throw new Error('Nothing is removed') },
    storagePath: directory
  }

  assert.deepEqual(await deleteHyperdriveUpload({ url: `hyper://${other.id}/a.txt` }, options), { ok: false, error: 'This is not one of your uploads.' })
  assert.deepEqual(await deleteHyperdriveUpload({ url: `hyper://${own.id}/` }, options), { ok: false, error: 'Invalid Hyper URL.' })
  assert.deepEqual(await deleteHyperdriveUpload({ url: 'hyper://localhost/a.txt' }, options), { ok: false, error: 'This is not one of your uploads.' })
  assert.deepEqual(await deleteHyperdriveUpload({ url: `hyper://${own.id}/../a.txt` }, options), { ok: false, error: 'Invalid Hyper URL.' })
  assert.equal((await deleteHyperdriveUpload({}, options)).ok, false)
  assert.equal(String(await other.get('/a.txt')), 'theirs')
  assert.equal(String(await own.get('/a.txt')), 'a')

  // A drive this phone only reads.
  const reader = await openStore(t)
  const copy = new Hyperdrive(reader.store, own.key)
  await copy.ready()
  await assert.rejects(deleteDrivePaths(copy, ['/a.txt']), /not one this device writes/)
})

test('a copy of a file in the same drive keeps its blocks', async (t) => {
  const { store } = await openStore(t)
  const drive = new Hyperdrive(store.namespace('hyperdrive-public'))
  await drive.ready()
  await drive.put('/a.bin', randomBytes(MB))
  const { value } = await drive.entry('/a.bin')
  await drive.putEntry('/b.bin', { blob: value.blob })

  assert.deepEqual(await deleteDrivePaths(drive, ['/a.bin']), { files: 1, bytes: MB, paths: ['/a.bin'] })
  assert.equal((await drive.get('/b.bin')).byteLength, MB)
})

test('space is given back once per store at a time', async (t) => {
  const calls = []
  let release
  const storage = {
    compact: (options) => {
      calls.push(options)
      return calls.length === 1 ? new Promise((resolve) => { release = resolve }) : Promise.resolve()
    }
  }
  const store = { storage }
  const first = reclaimStoreSpace(store, null)
  const second = reclaimStoreSpace(store, null)
  const third = reclaimStoreSpace(store, null)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls.length, 1)
  release()
  assert.deepEqual(await Promise.all([first, second, third]), [true, true, true])
  // No room to rewrite (no folder to measure): only what holds nothing in use goes.
  assert.deepEqual(calls, [{}, {}])
  assert.equal(await reclaimStoreSpace({}, null), false)
})
