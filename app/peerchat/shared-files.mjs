import { tp } from '../i18n/i18n.mjs'
import { MAX_UPLOAD_BATCH, mediaChecksFor } from '../media/media-moderation.mjs'

// Files another app shared to PeerSky, on their way to PeerChat. The share
// extension on iOS (targets/share) and the share activity on Android
// (plugins/templates/ShareToOpenActivity.kt.template) hand them over, and
// modules/peersky-share-inbox copies them into the app's cache. What arrives
// here is checked once more as if anyone could have written it, since every
// name and size started out in another app.

// The link the share extension and the share activity open the app with.
export const SHARE_INBOX_URL = 'peersky://share-inbox'

// The same as PeerChat takes in one send, and as the native sides keep.
export const MAX_SHARED_FILES = MAX_UPLOAD_BATCH
export const MAX_SHARED_FILE_BYTES = 4 * 1024 * 1024 * 1024
export const MAX_SHARED_BATCH_BYTES = 8 * 1024 * 1024 * 1024
export const MAX_SHARED_NAME_LENGTH = 120
const MAX_EXTENSION_LENGTH = 16
const MAX_SHARED_URI_LENGTH = 4096
const MAX_COUNT = 1000

const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MIME_TYPE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i
const RESERVED = new Set([':', '*', '?', '"', '<', '>', '|'])

export function isShareInboxUrl (url) {
  return typeof url === 'string' && url.trim().replace(/\/+$/, '').toLowerCase() === SHARE_INBOX_URL
}

export function isSharedBatchId (id) {
  return typeof id === 'string' && BATCH_ID.test(id)
}

// Characters that are never part of a name: controls, and the invisible ones
// that turn text around or hide in it, which could make "gpj.exe" read as
// "exe.jpg". By code point, so none of them has to be written in this file.
function isHiddenCharacter (point) {
  return point < 0x20 ||
    (point >= 0x7f && point <= 0x9f) ||
    (point >= 0x200b && point <= 0x200f) ||
    (point >= 0x202a && point <= 0x202e) ||
    (point >= 0x2066 && point <= 0x2069) ||
    point === 0xfeff
}

/**
 * The name a shared file goes by: only the last part of a path, with no
 * hidden characters, no leading or trailing dots, runs of spaces made one,
 * and no longer than MAX_SHARED_NAME_LENGTH with its extension kept. Empty
 * when nothing is left. The native sides clean names the same way.
 */
export function cleanSharedFileName (raw) {
  const parts = String(typeof raw === 'string' ? raw : '').split(/[/\\]/).filter(Boolean)
  const last = (parts[parts.length - 1] || '').normalize('NFC')
  let kept = ''
  for (const character of last) {
    const point = character.codePointAt(0)
    if (isHiddenCharacter(point)) continue
    kept += RESERVED.has(character) ? '_' : character
  }
  let name = kept.split(/\s+/u).filter(Boolean).join(' ').replace(/^[. ]+|[. ]+$/g, '')
  const characters = Array.from(name)
  if (characters.length > MAX_SHARED_NAME_LENGTH) {
    const dot = name.lastIndexOf('.')
    const extension = dot > 0 ? name.slice(dot + 1) : ''
    const keep = extension && Array.from(extension).length <= MAX_EXTENSION_LENGTH ? `.${extension}` : ''
    name = characters.slice(0, MAX_SHARED_NAME_LENGTH - Array.from(keep).length).join('').replace(/[. ]+$/, '') + keep
  }
  return name
}

function count (value) {
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, MAX_COUNT) : 0
}

// A copy the inbox module made: a plain file:// uri inside this batch's own
// folder in peersky-share, which is all the backend will read anyway
// (backend/hyper/local-file.mjs).
function isStagedUri (uri, id) {
  if (typeof uri !== 'string' || uri.length > MAX_SHARED_URI_LENGTH) return false
  try {
    const parsed = new URL(uri)
    if (parsed.protocol !== 'file:' || parsed.hostname || parsed.search || parsed.hash) return false
    const path = decodeURIComponent(parsed.pathname)
    if (path.includes('\0') || path.split('/').some((segment) => segment === '..' || segment === '.')) return false
    const at = path.indexOf(`/peersky-share/${id}/`)
    if (at < 0 || !/\/(?:cache|caches)\/peersky-share\//i.test(path)) return false
    const rest = path.slice(at + `/peersky-share/${id}/`.length)
    return rest.length > 0 && !rest.includes('/')
  } catch {
    return false
  }
}

/**
 * One batch as the inbox module hands it over, checked: null for anything
 * that is not a batch at all. Files past the limits are counted, not kept.
 *
 * @returns {{ ids: string[], files: Array<{ uri: string, name: string, size: number, mimeType: string }>,
 *   skipped: number, tooBig: number, failed: number } | null}
 */
export function normalizeSharedBatch (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !isSharedBatchId(raw.id)) return null
  const listed = Array.isArray(raw.files) ? raw.files : []
  const files = []
  let skipped = count(raw.skipped) + Math.max(0, listed.length - MAX_SHARED_FILES * 2)
  let tooBig = count(raw.tooBig)
  let failed = count(raw.failed)
  let total = 0
  for (const file of listed.slice(0, MAX_SHARED_FILES * 2)) {
    if (files.length >= MAX_SHARED_FILES) {
      skipped += 1
      continue
    }
    if (!file || typeof file !== 'object' || !isStagedUri(file.uri, raw.id)) {
      failed += 1
      continue
    }
    const size = file.size
    if (!Number.isSafeInteger(size) || size < 1) {
      failed += 1
      continue
    }
    if (size > MAX_SHARED_FILE_BYTES || total + size > MAX_SHARED_BATCH_BYTES) {
      tooBig += 1
      continue
    }
    total += size
    files.push({
      uri: file.uri,
      name: cleanSharedFileName(file.name) || 'file',
      size,
      mimeType: typeof file.mimeType === 'string' && MIME_TYPE.test(file.mimeType) ? file.mimeType.toLowerCase() : ''
    })
  }
  return { ids: [raw.id], files, skipped: Math.min(skipped, MAX_COUNT), tooBig, failed }
}

/**
 * Batches taken together, as one send: shared twice before PeerSky came to the
 * front, both are there, up to the limits. Null when there is no batch.
 */
export function mergeSharedBatches (batches) {
  const valid = (batches || []).filter(Boolean)
  if (!valid.length) return null
  const merged = { ids: [], files: [], skipped: 0, tooBig: 0, failed: 0 }
  let total = 0
  for (const batch of valid) {
    merged.ids.push(...batch.ids)
    merged.skipped += batch.skipped
    merged.tooBig += batch.tooBig
    merged.failed += batch.failed
    for (const file of batch.files) {
      if (merged.files.length >= MAX_SHARED_FILES) {
        merged.skipped += 1
      } else if (total + file.size > MAX_SHARED_BATCH_BYTES) {
        merged.tooBig += 1
      } else {
        total += file.size
        merged.files.push(file)
      }
    }
  }
  return merged
}

/** What was left out of a share, in a line each. */
export function describeSharedLeftOut (batch) {
  if (!batch) return []
  const lines = []
  if (batch.skipped > 0) {
    lines.push(tp({
      one: '{count} file was left out. PeerChat sends up to {max} at a time.',
      other: '{count} files were left out. PeerChat sends up to {max} at a time.'
    }, batch.skipped, { max: MAX_SHARED_FILES }))
  }
  if (batch.tooBig > 0) {
    lines.push(tp({
      one: '{count} file is too big to send. A file can be up to 4 GB.',
      other: '{count} files are too big to send. A file can be up to 4 GB.'
    }, batch.tooBig))
  }
  if (batch.failed > 0) {
    lines.push(tp({
      one: '{count} file could not be read.',
      other: '{count} files could not be read.'
    }, batch.failed))
  }
  return lines
}

/**
 * The chats a share can go to, in the chat list's order: not a request still
 * waiting or turned down, not a direct message either side closed, not a room
 * that removed you. The same chats whose message box is open.
 */
export function shareTargets (rooms, blockedPeerIds = []) {
  const blocked = new Set(blockedPeerIds)
  return (rooms || []).filter((room) => room &&
    !room.pendingAcceptance &&
    !room.rejected &&
    room.removedByCreator !== true &&
    !(room.isDM && (room.blockedByPeer || room.leftByPeer || (room.dmWith && blocked.has(room.dmWith)))))
}

/**
 * Pictures and videos are screened before they go to a group, which shows
 * them to everyone at once, as one picked on this phone is: each check that
 * any group among the chats keeps on. A direct message reaches one person,
 * who can block the sender. Null when nothing is to be checked.
 */
export function sharedMediaChecks (targets) {
  let explicit = false
  let graphic = false
  for (const target of targets || []) {
    const checks = target ? mediaChecksFor(target) : null
    if (checks?.explicit) explicit = true
    if (checks?.graphic) graphic = true
  }
  return explicit || graphic ? { explicit, graphic } : null
}

/** A picture, for a thumbnail on the send screen. */
export function isSharedPicture (file) {
  const type = String(file?.mimeType || '')
  if (type) return type.startsWith('image/') && type !== 'image/svg+xml'
  return /\.(?:avif|gif|heic|heif|jpe?g|png|webp)$/i.test(String(file?.name || ''))
}

export function isSharedVideo (file) {
  const type = String(file?.mimeType || '')
  if (type) return type.startsWith('video/')
  return /\.(?:3gp|avi|m4v|mkv|mov|mp4|webm)$/i.test(String(file?.name || ''))
}

/** How long to wait before the next message to a chat, under its spam limit. */
export function sharedSendDelay (lastSentAt, now, gap) {
  if (!Number.isFinite(lastSentAt) || !Number.isFinite(gap) || gap <= 0) return 0
  return Math.max(0, Math.ceil(lastSentAt + gap - now))
}

/**
 * Sends every file into every chat picked, one message each, as a file
 * picked in that chat goes. File by file, each to every chat, so no chat
 * gets two in a row faster than its spam limit lets it. A chat that refuses
 * one gets no more, so what it has arrives in order; the others go on.
 *
 * @param {{
 *   files: any[], targets: any[],
 *   send: (file: any, target: any) => Promise<void>,
 *   gapFor: (target: any) => number,
 *   sleep: (ms: number) => Promise<void>,
 *   now: () => number,
 *   onProgress?: (progress: { file: any, target: any, number: number, total: number }) => void,
 *   isCancelled?: () => boolean
 * }} options
 */
export async function sendSharedFiles ({ files, targets, send, gapFor, sleep, now, onProgress, isCancelled }) {
  const lastSentAt = new Map()
  const failed = new Map()
  const total = files.length * targets.length
  let number = 0
  let sent = 0
  for (const file of files) {
    for (const target of targets) {
      if (isCancelled?.()) return { sent, failed, cancelled: true }
      number += 1
      if (failed.has(target.roomKey)) continue
      const wait = sharedSendDelay(lastSentAt.get(target.roomKey), now(), gapFor(target))
      if (wait > 0) await sleep(wait)
      if (isCancelled?.()) return { sent, failed, cancelled: true }
      onProgress?.({ file, target, number, total })
      try {
        await send(file, target)
        lastSentAt.set(target.roomKey, now())
        sent += 1
      } catch (error) {
        failed.set(target.roomKey, error)
      }
    }
  }
  return { sent, failed, cancelled: false }
}
