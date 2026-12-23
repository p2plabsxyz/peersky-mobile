import { getFreeBytes } from '../storage-space.mjs'
import { measureP2pStorage } from './storage-summary.mjs'

// Deleting from a Hyper store only marks blocks gone. Their space comes back
// when the store rewrites its files, which needs room for a copy, so on a full
// disk only the files with nothing in use are dropped.

// rocksdb-native's constants: bottommostLevelCompaction.FORCE, and
// garbageCollectionPolicy.FORCE at any age (backend/peerchat/room-log.mjs).
const REWRITE = {
  bottommostLevelCompaction: 2,
  blobGarbageCollectionPolicy: 1,
  blobGarbageCollectionAgeCutoff: 1
}

// By the store's storage, which every session and namespace of it shares.
const reclaiming = new Map()

// Gives back the space of a store's deleted blocks. One rewrite runs per store,
// and a call during one runs it once more after.
export function reclaimStoreSpace (store, directory, { logger = console } = {}) {
  const storage = store?.storage
  if (typeof storage?.compact !== 'function') return Promise.resolve(false)
  const running = reclaiming.get(storage)
  if (running) {
    running.again = true
    return running.done
  }
  const state = { again: false, done: null }
  state.done = (async () => {
    try {
      do {
        state.again = false
        await storage.compact(await hasRoomToRewrite(directory) ? REWRITE : {})
      } while (state.again)
      return true
    } catch (error) {
      logger.warn?.('[hyper] Could not give back the space of deleted data:', error?.message || error)
      return false
    } finally {
      reclaiming.delete(storage)
    }
  })()
  reclaiming.set(storage, state)
  return state.done
}

async function hasRoomToRewrite (directory) {
  if (!directory) return false
  const free = getFreeBytes(directory)
  if (free === null) return false
  try {
    const { total } = await measureP2pStorage([{ id: 'store', paths: [directory] }])
    return free > total
  } catch {
    return false
  }
}

// Deletes files ('/name') or folders ('/name/') from a writable drive. The
// entries go first in one write, then their blocks, so no listed file lacks them.
export async function deleteDrivePaths (drive, targets) {
  await drive.ready()
  if (!drive.writable) throw new Error('This drive is not one this device writes.')
  const gone = new Map()
  for (const target of targets) {
    if (target === '/') continue
    if (target.endsWith('/')) {
      for await (const entry of drive.list(target, { wait: false })) gone.set(entry.key, entry)
    } else {
      const file = await drive.entry(target, { wait: false })
      if (file) gone.set(file.key, file)
    }
  }
  if (gone.size === 0) return { files: 0, bytes: 0, paths: [] }

  const batch = drive.batch()
  for (const key of gone.keys()) await batch.del(key)
  await batch.flush()

  const blobs = [...gone.values()].map((entry) => entry.value?.blob).filter(Boolean)
  await clearUnusedBlobs(drive, blobs)
  return {
    files: gone.size,
    bytes: blobs.reduce((sum, blob) => sum + (Number(blob.byteLength) || 0), 0),
    paths: [...gone.keys()]
  }
}

// A copy of a file in the same drive points at the same blocks, which stay
// while any entry still points at them.
async function clearUnusedBlobs (drive, blobs) {
  if (blobs.length === 0) return
  const inUse = new Set()
  for await (const entry of drive.list('/', { wait: false })) {
    if (entry.value?.blob) inUse.add(entry.value.blob.blockOffset)
  }
  const store = await drive.getBlobs()
  for (const blob of blobs) {
    if (blob.blockLength > 0 && !inUse.has(blob.blockOffset)) await store.clear(blob)
  }
}
