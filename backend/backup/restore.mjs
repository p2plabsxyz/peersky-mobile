import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PEERCHAT_INCOMING_FILE } from '../peerchat/device-link.mjs'
import { P2PMD_INCOMING_FILE } from '../p2pmd/constants.mjs'
import { DEVICE_LINK_FILE } from '../hyper/device-link.mjs'
import {
  convertDesktopBookmarks,
  convertDesktopTabs,
  INCOMING_BOOKMARKS_FILE,
  INCOMING_TABS_FILE
} from './browser-import.mjs'

export const RESTORE_STAGING_DIR = '.peersky-restore-staging'
export const RESTORE_PREVIOUS_DIR = '.peersky-restore-previous'
export const RESTORE_TRASH_DIR = '.peersky-restore-trash'
const RESTORE_JOURNAL = 'journal.json'
// In the staging folder, so it goes with it: the person confirmed what is
// staged there. See readConfirmedRestore.
const RESTORE_CONFIRMED = '.confirmed.json'
const MAX_CONFIRMED_NAMES = 256

// What the phone keeps from a desktop identity transfer: the identity record,
// the private drives, which private-drive-import adopts after the swap, or
// the device link sent in place of their key (device-link.mjs), the person's
// PeerChat, which PeerChat takes on its next start, and their recent P2PMD
// notes, which the app takes once the backend is up.
const KEPT_FILES = new Set([
  'peersky-identity.json',
  'privateHyperdrives.json',
  'private-drive-key.json',
  DEVICE_LINK_FILE,
  PEERCHAT_INCOMING_FILE,
  P2PMD_INCOMING_FILE
])
const KEPT_DIRECTORIES = ['hyper-private']

// The desktop sends these, and nothing on the phone reads them. hyper/ is the
// desktop's own corestore: it can run to gigabytes, and it used to be written
// into the phone's storage where nothing ever opened it.
const IGNORED_FILES = new Set([
  'lastOpened.json',
  'peersky-ports.json',
  'peersky-chat-rooms.json',
  'browser-tabs.json',
  'ensCache.json',
  'ipfsCache.json',
  'hyperCache.json'
])
const IGNORED_DIRECTORIES = ['hyper']

// Read, turned into something the phone understands, and handed to the app
// to merge on its next start. See browser-import.mjs.
const CONVERTED_FILES = new Map([
  ['tabs.json', { name: INCOMING_TABS_FILE, convert: convertDesktopTabs }],
  ['bookmarks.json', { name: INCOMING_BOOKMARKS_FILE, convert: convertDesktopBookmarks }]
])

export function desktopConversionFor (name) {
  return CONVERTED_FILES.get(name) || null
}

export function classifyDesktopEntry (name) {
  const top = name.split('/')[0]
  if (name === 'device-key.json') return 'refuse'
  if (KEPT_FILES.has(name)) return 'keep'
  if (KEPT_DIRECTORIES.includes(top)) return 'keep'
  if (CONVERTED_FILES.has(name)) return 'convert'
  if (IGNORED_FILES.has(name) || IGNORED_DIRECTORIES.includes(top)) return 'ignore'
  return 'unknown'
}

/**
 * Says the restore staged here was confirmed, with what putting it in place
 * needs. Written before the stores close for it, so a phone closed from then
 * on finishes it as it starts again rather than throwing it away.
 */
export function markRestoreConfirmed (stagingPath, { kind, names, replace = [], channel = null }) {
  writeFileSync(join(stagingPath, RESTORE_CONFIRMED), JSON.stringify({ kind, names, replace, channel }))
}

export function unmarkRestoreConfirmed (stagingPath) {
  rmSync(join(stagingPath, RESTORE_CONFIRMED), { force: true })
}

/**
 * The confirmed restore staged here, when every entry it names is there, or
 * null. One never confirmed, or no longer whole, is not put in place.
 */
export function readConfirmedRestore (stagingPath) {
  try {
    const { kind, names, replace, channel } = JSON.parse(readFileSync(join(stagingPath, RESTORE_CONFIRMED), 'utf8')) || {}
    if (typeof kind !== 'string' || !Array.isArray(names) || !Array.isArray(replace)) return null
    if (names.length === 0 || names.length + replace.length > MAX_CONFIRMED_NAMES) return null
    if (![...names, ...replace].every((name) => typeof name === 'string' && assertTopLevelName(name))) return null
    if (!names.every((name) => existsSync(join(stagingPath, name)))) return null
    return { kind, names, replace, channel: typeof channel === 'string' ? channel : null }
  } catch {
    return null
  }
}

/**
 * Puts the confirmed restore staged here in place, after an interrupted swap
 * has gone back to staging (recoverInterruptedRestore). Returns what it was,
 * or null when nothing confirmed and whole is staged.
 */
export function commitConfirmedRestore (storagePath) {
  const stagingPath = join(storagePath, RESTORE_STAGING_DIR)
  const confirmed = readConfirmedRestore(stagingPath)
  if (!confirmed) return null
  commitStagedRestore({ storagePath, stagingPath, names: confirmed.names, replace: confirmed.replace })
  return confirmed
}

export function listStagedNames (stagingPath) {
  try {
    return readdirSync(stagingPath).filter((name) => !name.startsWith('.')).sort()
  } catch {
    return []
  }
}

/**
 * Moves each staged top-level entry into storage, replacing what was there.
 * Entries in `replace` are cleared even when the restore has none of its own,
 * for data that only makes sense beside something being restored. Nothing
 * else is touched: storage is also the app's documents, with bookmarks,
 * history, settings and downloads.
 *
 * All or nothing. A failed move puts back the ones already made, and a journal
 * written before the first move lets the next start undo a killed restore
 * (recoverInterruptedRestore). Renaming the old copies to a trash folder marks
 * it finished, so a crash while deleting them is not undone as a restore.
 */
export function commitStagedRestore ({ storagePath, stagingPath, names, replace = [] }) {
  if (!storagePath || !stagingPath || !Array.isArray(names) || !existsSync(stagingPath)) {
    throw new Error('Identity restore paths are invalid')
  }

  const incoming = new Set(names.map(assertTopLevelName))
  const targets = [...new Set([...incoming, ...replace.map(assertTopLevelName)])]
  const previousPath = join(storagePath, RESTORE_PREVIOUS_DIR)
  const trashPath = join(storagePath, RESTORE_TRASH_DIR)
  const moved = []
  const placed = []

  recoverInterruptedRestore(storagePath)
  mkdirSync(previousPath, { recursive: true })
  writeFileSync(join(previousPath, RESTORE_JOURNAL), JSON.stringify({
    incoming: [...incoming],
    existing: targets.filter((name) => existsSync(join(storagePath, name)))
  }))

  try {
    for (const name of targets) {
      const current = join(storagePath, name)
      if (existsSync(current)) {
        renameSync(current, join(previousPath, name))
        moved.push(name)
      }
      if (incoming.has(name)) {
        renameSync(join(stagingPath, name), current)
        placed.push(name)
      }
    }
  } catch (error) {
    for (const name of placed.reverse()) {
      try { renameSync(join(storagePath, name), join(stagingPath, name)) } catch {}
    }
    for (const name of moved.reverse()) {
      try { renameSync(join(previousPath, name), join(storagePath, name)) } catch {}
    }
    // Only once everything is back. Anything that could not be moved back
    // stays, and the next start puts it back.
    if (readdirSync(previousPath).every((name) => name === RESTORE_JOURNAL)) {
      rmSync(previousPath, { recursive: true, force: true })
    }
    throw error
  }

  renameSync(previousPath, trashPath)
  rmSync(trashPath, { recursive: true, force: true })
  rmSync(stagingPath, { recursive: true, force: true })

  return {
    restored: placed,
    removed: moved.filter((name) => !incoming.has(name))
  }
}

/**
 * Puts storage back the way it was before a restore the app was killed in
 * the middle of. Anything the restore had placed goes back to staging, whole
 * again for a confirmed restore to be put in place from the start, and every
 * old entry comes back. Run before the stores are opened.
 */
export function recoverInterruptedRestore (storagePath) {
  // The restore finished; only deleting the old copies was cut short.
  rmSync(join(storagePath, RESTORE_TRASH_DIR), { recursive: true, force: true })

  const previousPath = join(storagePath, RESTORE_PREVIOUS_DIR)
  if (!existsSync(previousPath)) return { recovered: false }

  let journal = null
  try {
    journal = JSON.parse(readFileSync(join(previousPath, RESTORE_JOURNAL), 'utf8'))
  } catch {}
  const existing = new Set(Array.isArray(journal?.existing) ? journal.existing : [])
  const incoming = Array.isArray(journal?.incoming) ? journal.incoming : []
  const stagingPath = join(storagePath, RESTORE_STAGING_DIR)
  const staged = existsSync(stagingPath)

  // Placed by the restore: nothing stood there before it, or what did was
  // moved aside first.
  for (const name of incoming) {
    const current = join(storagePath, assertTopLevelName(name))
    if (!existsSync(current) || (existing.has(name) && !existsSync(join(previousPath, name)))) continue
    if (staged && !existsSync(join(stagingPath, name))) renameSync(current, join(stagingPath, name))
    else rmSync(current, { recursive: true, force: true })
  }

  for (const name of readdirSync(previousPath)) {
    if (name === RESTORE_JOURNAL) continue
    const current = join(storagePath, assertTopLevelName(name))
    rmSync(current, { recursive: true, force: true })
    renameSync(join(previousPath, name), current)
  }

  rmSync(previousPath, { recursive: true, force: true })
  return { recovered: true }
}

function assertTopLevelName (name) {
  const value = String(name || '')
  if (!value || value === '.' || value === '..' || /[/\\\0]/.test(value) || value.startsWith('.peersky-restore')) {
    throw new Error(`Refusing to restore ${value || 'an unnamed entry'}`)
  }
  return value
}
