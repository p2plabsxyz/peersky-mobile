import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import Corestore from 'corestore'
import { clearDownloadedP2pCores } from '../../backend/hyper/storage-core.mjs'
import { runP2pCacheClear } from '../../backend/hyper/storage-lifecycle.mjs'
import { reclaimStoreSpace } from '../../backend/hyper/space.mjs'
import { measureP2pStorage } from '../../backend/hyper/storage-summary.mjs'

const MB = 1024 * 1024

async function sizeOf (directory) {
  return (await measureP2pStorage([{ id: 'store', paths: [directory] }])).total
}

async function folder (t, name) {
  const directory = await mkdtemp(path.join(tmpdir(), `peersky-${name}-`))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

// A closed store with 16 MB downloaded from another device and 1 MB of its own.
async function storeWithDownload (t) {
  const sharer = new Corestore(await folder(t, 'cache-sharer'))
  t.after(() => sharer.close())
  const shared = sharer.get({ name: 'shared' })
  await shared.ready()
  for (let i = 0; i < 64; i++) await shared.append(randomBytes(MB / 4))

  const directory = await folder(t, 'cache-reader')
  const reader = new Corestore(directory)
  const own = reader.get({ name: 'own' })
  await own.ready()
  await own.append(randomBytes(MB))
  const left = sharer.replicate(true)
  const right = reader.replicate(false)
  left.pipe(right).pipe(left)
  const copy = reader.get({ key: shared.key })
  await copy.ready()
  await copy.download({ start: 0, end: shared.length }).done()
  left.destroy()
  right.destroy()
  await reader.close()
  return directory
}

test('clearing the P2P cache gives back the space of what it deleted', async (t) => {
  const directory = await storeWithDownload(t)
  const before = await sizeOf(directory)

  const result = await runP2pCacheClear({
    getRuntime: async () => {},
    storagePath: directory,
    stopAssetServer: async () => {},
    closeRuntime: async () => {},
    resetFetch: () => {},
    createStore: (where) => new Corestore(where),
    clearStore: clearDownloadedP2pCores,
    reclaimStore: (store) => reclaimStoreSpace(store, directory)
  })

  assert.equal(result.ok, true)
  assert.equal(result.clearedCores, 1)
  const after = await sizeOf(directory)
  assert.ok(before - after > 12 * MB, `${before} -> ${after}`)

  const store = new Corestore(directory)
  t.after(() => store.close())
  const own = store.get({ name: 'own' })
  await own.ready()
  assert.equal((await own.get(0)).length, MB)
})
