import { createHmac } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSealedJson } from './sealed-file.mjs'
import { readDeviceSyncLink, tookMark } from './device-sync-protocol.mjs'
import { linkedPrivateDriveKey, ownPrivateDriveKey, shareOwnPrivateDriveKey } from './private-keys.mjs'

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
const IDENTITY_FILE = 'peersky-identity.json'
export const SENT_OWN_FILE = 'link-device-sent-own.json'
const PROFILE_ID_LABEL = 'peersky-identity/1 id'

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

// What this phone meets its other devices with: the key a desktop sent, the
// device link sent in its place, or its own key (own), which a desktop it sends
// to takes when it has none in use (backup/desktop-sync.mjs). Null with none.
export function deviceSyncCredentials (identityStoragePath, syncedPrivatePath) {
  const linked = linkedPrivateDriveKey(identityStoragePath)
  if (linked) return { identityKey: linked, link: null, own: false }
  const link = readDeviceLink(identityStoragePath)
  if (link) return { identityKey: null, link, own: false }
  const own = ownPrivateDriveKey(syncedPrivatePath)
  return own ? { identityKey: own, link: null, own: true } : null
}

// As deviceSyncCredentials, with the phone's own key only once it was sent to
// a desktop: until then no device can hold it, so the phone doesn't look.
export function meetingCredentials (identityStoragePath, syncedPrivatePath) {
  const credentials = deviceSyncCredentials(identityStoragePath, syncedPrivatePath)
  return credentials?.own && !existsSync(join(identityStoragePath, SENT_OWN_FILE)) ? null : credentials
}

export function rememberSentOwnKey (identityStoragePath) {
  writeFileSync(join(identityStoragePath, SENT_OWN_FILE), JSON.stringify({ version: 1, at: Date.now() }))
}

// The profile id a phone no desktop linked sends with its own key: every
// desktop that takes the key takes this id with it (backup/desktop-sync.mjs).
export function profileIdFor (key) {
  return createHmac('sha256', key).update(PROFILE_ID_LABEL).digest('hex')
}

// Links this phone under its own key once a device proved it holds it: the key
// and the profile id made from it become this phone's, as a desktop's send
// leaves them, never over files already there. True when the keys match.
export function linkOwnKey (identityStoragePath, key) {
  if (!shareOwnPrivateDriveKey(identityStoragePath, key)) return false
  try {
    writeFileSync(join(identityStoragePath, IDENTITY_FILE), JSON.stringify({
      version: 1,
      identityId: profileIdFor(key),
      createdAt: new Date().toISOString()
    }, null, 2), { flag: 'wx' })
  } catch {}
  return true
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
