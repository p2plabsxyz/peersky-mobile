import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import b4a from 'b4a'
import {
  forgetRemovedHyperOfflineItem,
  normalizeWantedHyperOfflineItem,
  parseHyperOfflineManifest,
  parseRemovedHyperOfflineItems,
  recordRemovedHyperOfflineItem,
  recordWantedHyperOfflineItem,
  removeWantedHyperOfflineItem as removeWantedHyperOfflineItemFromList,
  serializeHyperOfflineManifest
} from './offline-core.mjs'
import { getHyperStoragePath } from './runtime.mjs'

const OFFLINE_FILE_SUFFIX = '-offline.json'
const OFFLINE_TEMP_SUFFIX = '.temporary'
const MAX_OFFLINE_FILE_BYTES = 64 * 1024
let manifestTransition = Promise.resolve()

export function listWantedHyperOfflineItems (storagePath = getHyperStoragePath()) {
  return withManifestTransition(() => readManifest(storagePath))
}

/** Folders the person took off the device, newest first. */
export function listRemovedHyperOfflineItems (storagePath = getHyperStoragePath()) {
  return withManifestTransition(() => readManifestState(storagePath).removed)
}

export function addWantedHyperOfflineItem (
  candidate,
  storagePath = getHyperStoragePath()
) {
  return withManifestTransition(() => {
    if (!storagePath) return false
    if (!normalizeWantedHyperOfflineItem(candidate)) return false
    const { items, removed } = readManifestState(storagePath)
    return writeManifest(
      storagePath,
      recordWantedHyperOfflineItem(items, candidate),
      forgetRemovedHyperOfflineItem(removed, candidate)
    )
  })
}

// Remembered as removed, so PeerTunes can tell a folder the person took off
// the device from one it only does not see listed.
export function removeWantedHyperOfflineItem (
  candidate,
  storagePath = getHyperStoragePath()
) {
  return withManifestTransition(() => {
    if (!storagePath) return false
    const { items, removed } = readManifestState(storagePath)
    return writeManifest(
      storagePath,
      removeWantedHyperOfflineItemFromList(items, candidate),
      recordRemovedHyperOfflineItem(removed, candidate)
    )
  })
}

export function clearWantedHyperOfflineItems (storagePath = getHyperStoragePath()) {
  return withManifestTransition(() => {
    if (!storagePath) return false
    removeFile(getManifestFile(storagePath))
    removeFile(getManifestFile(storagePath) + OFFLINE_TEMP_SUFFIX)
    return true
  })
}

function readManifest (storagePath) {
  return readManifestState(storagePath).items
}

function readManifestState (storagePath) {
  const empty = { items: [], removed: [] }
  if (!storagePath) return empty
  const file = getManifestFile(storagePath)
  if (!existsSync(file)) return empty

  try {
    if (statSync(file).size > MAX_OFFLINE_FILE_BYTES) return empty
    const text = String(readFileSync(file, 'utf8'))
    return { items: parseHyperOfflineManifest(text), removed: parseRemovedHyperOfflineItems(text) }
  } catch {
    return empty
  }
}

// The folders kept always fit. What was removed is a courtesy to PeerTunes,
// and the oldest of it goes first when the file would be too big.
function writeManifest (storagePath, items, removed = []) {
  let kept = removed
  let serialized = serializeHyperOfflineManifest(items, kept)
  while (b4a.byteLength(serialized) > MAX_OFFLINE_FILE_BYTES && kept.length) {
    kept = kept.slice(0, Math.floor(kept.length / 2))
    serialized = serializeHyperOfflineManifest(items, kept)
  }
  if (b4a.byteLength(serialized) > MAX_OFFLINE_FILE_BYTES) return false

  const file = getManifestFile(storagePath)
  const temporary = file + OFFLINE_TEMP_SUFFIX
  mkdirSync(getDirName(file), { recursive: true })
  writeFileSync(temporary, serialized)
  renameSync(temporary, file)
  return true
}

function getManifestFile (storagePath) {
  return `${String(storagePath).replace(/[/\\]+$/, '')}${OFFLINE_FILE_SUFFIX}`
}

function getDirName (filepath) {
  const separatorIndex = Math.max(filepath.lastIndexOf('/'), filepath.lastIndexOf('\\'))
  return separatorIndex === -1 ? '.' : filepath.slice(0, separatorIndex) || '.'
}

function removeFile (filepath) {
  try {
    unlinkSync(filepath)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}

function withManifestTransition (task) {
  const next = manifestTransition.then(task, task)
  manifestTransition = next.catch(() => {})
  return next
}
