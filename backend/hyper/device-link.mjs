import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSealedJson } from './sealed-file.mjs'
import { readDeviceSyncLink, tookMark } from './device-sync-protocol.mjs'

// What a desktop sends a phone in place of the private drive key when it
// sends no private files (src/backup/private-drive-export.js in PeerSky
// Desktop): the topic and the proof key the person's devices meet with. With
// it the phone meets the desktop and lists it as linked, and opens none of
// its private drives. Kept beside the identity, where the transfer puts it,
// and locked at start like the key (sealPrivateFilesAtRest).
export const DEVICE_LINK_FILE = 'device-link.json'

// The send this phone took last, said in its hello to the person's other
// devices for a while after, so the desktop that sent it knows it is in
// place (tookMark). Only a mark made from the send's channel: nothing in it
// is a key.
export const TOOK_FILE = 'link-device-took.json'
export const TOOK_SAY_MS = 30 * 60 * 1000

const HEX_32 = /^[0-9a-f]{64}$/

/** The device link a desktop sent, or null when this phone has none. */
export function readDeviceLink (identityStoragePath) {
  if (!identityStoragePath) return null
  try {
    const read = readSealedJson(join(identityStoragePath, DEVICE_LINK_FILE))
    return read ? readDeviceSyncLink(read.value) : null
  } catch {
    return null
  }
}

/** A desktop's send was put in place: its mark, kept for the hellos. */
export function rememberTook (identityStoragePath, channel, now = Date.now()) {
  const mark = tookMark(channel)
  if (!identityStoragePath || !mark) return ''
  try {
    writeFileSync(join(identityStoragePath, TOOK_FILE), JSON.stringify({ version: 1, mark, at: now }))
  } catch {
    return ''
  }
  return mark
}

/** The mark of a send taken in the last half hour, or ''. */
export function recentTook (identityStoragePath, now = Date.now()) {
  if (!identityStoragePath) return ''
  try {
    const parsed = JSON.parse(readFileSync(join(identityStoragePath, TOOK_FILE), 'utf8'))
    const age = now - parsed?.at
    if (typeof parsed?.mark === 'string' && HEX_32.test(parsed.mark) && Number.isFinite(age) && age >= 0 && age < TOOK_SAY_MS) {
      return parsed.mark
    }
  } catch {}
  return ''
}
