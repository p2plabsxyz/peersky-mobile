import { join } from 'node:path'
import { readSealedJson } from './sealed-file.mjs'
import { readDeviceSyncLink } from './device-sync-protocol.mjs'

// What a desktop sends a phone in place of the private drive key when it
// sends no private files (src/backup/private-drive-export.js in PeerSky
// Desktop): the topic and the proof key the person's devices meet with. With
// it the phone meets the desktop and lists it as linked, and opens none of
// its private drives. Kept beside the identity, where the transfer puts it,
// and locked at start like the key (sealPrivateFilesAtRest).
export const DEVICE_LINK_FILE = 'device-link.json'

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
