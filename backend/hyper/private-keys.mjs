import { existsSync, mkdirSync } from 'node:fs'
import b4a from 'b4a'
import { randomBytes } from 'hypercore-crypto'
import { readSealedJson, writeSealedJson } from './sealed-file.mjs'

export const PRIVATE_DRIVE_KEY_FILE = 'private-drive-key.json'
export const PRIVATE_DRIVE_KEY_BYTES = 32
export const PRIVATE_DRIVE_ID_BYTES = 32
const PRIVATE_DRIVE_ID_HEX_LENGTH = PRIVATE_DRIVE_ID_BYTES * 2

let cachedEntry = null

export function getPrivateDriveKeyRecord (storagePath) {
  if (!storagePath) return { ok: false }
  const filePath = getPrivateDriveKeyFile(storagePath)

  // Locked with the phone's secure storage (sealed-file.mjs). One that cannot
  // be opened says so, and is never taken for no key at all.
  try {
    const read = readSealedJson(filePath)
    if (!read) return { ok: false }
    return normalizePrivateDriveKeyRecord(read.value)
  } catch (error) {
    return error?.code === 'SEALED_FILE_LOCKED' ? { ok: false, locked: true } : { ok: false }
  }
}

// linkedKey: the key a desktop sent with its identity, if this phone has had
// one. A phone that has no key of its own yet takes that one instead of
// making its own, so the desktop can open this phone's private files too.
// A key already made is never swapped: the files under it would be lost.
export function getPrivateDriveKey (storagePath, { linkedKey = null } = {}) {
  if (!storagePath) return null
  if (cachedEntry && cachedEntry.path === storagePath) return cachedEntry.key

  const record = getPrivateDriveKeyRecord(storagePath)
  if (record.locked) throw new Error('The private drive key is locked with this phone\'s secure storage and could not be opened.')
  const key = record.ok ? record.key : loadOrCreatePrivateDriveKey(storagePath, linkedKey)
  cachedEntry = { path: storagePath, key }
  return key
}

/**
 * The private drive key a desktop sent with its identity, or null when this
 * phone has not had one. A desktop transfer leaves it at the top of storage
 * (restore.mjs keeps private-drive-key.json), apart from the phone's own key,
 * which lives in the synced private store.
 */
export function linkedPrivateDriveKey (identityStoragePath) {
  if (!identityStoragePath) return null
  const record = getPrivateDriveKeyRecord(identityStoragePath)
  return record.ok && record.key && record.encrypted ? record.key : null
}

/** This phone's own private key, from the synced private store, or null. */
export function ownPrivateDriveKey (syncedPrivatePath) {
  const record = getPrivateDriveKeyRecord(syncedPrivatePath)
  return record.ok && record.encrypted && record.key ? record.key : null
}

// Keeps this phone's own key as the one its devices share, in the shape a
// desktop's send leaves it, never over a key file already there. True when the
// phone's shared key is this key.
export function shareOwnPrivateDriveKey (identityStoragePath, key) {
  if (!identityStoragePath || key?.byteLength !== PRIVATE_DRIVE_KEY_BYTES) return false
  const current = linkedPrivateDriveKey(identityStoragePath)
  if (current) return b4a.equals(current, key)
  try {
    writeSealedJson(getPrivateDriveKeyFile(identityStoragePath), {
      version: 3,
      createdAt: new Date().toISOString(),
      key: b4a.toString(key, 'hex'),
      encrypted: true,
      announce: true,
      source: 'mobile',
      entries: []
    }, { flag: 'wx' })
    return true
  } catch {
    const now = linkedPrivateDriveKey(identityStoragePath)
    return Boolean(now && b4a.equals(now, key))
  }
}

export function resetPrivateDriveKeyCache () {
  cachedEntry = null
}

export function getPrivateDriveKeyFile (storagePath) {
  const normalized = String(storagePath || '').replace(/[/\\]+$/, '')
  // NOTE: this file lives INSIDE the corestore directory. hypercore-storage's
  // tmpFixStorage moves unknown files from a directory that has no CORESTORE
  // marker into db/, so this must never be written before the store is
  // opened (the app always opens the runtime first, which creates the marker).
  // If we ever write the key before the store exists it will silently vanish
  // into db/; that is why loadOrCreatePrivateDriveKey writes with {flag:'wx'}
  // and re-checks after a race.
  return `${normalized}/${PRIVATE_DRIVE_KEY_FILE}`
}

export function hasPrivateDriveKey (storagePath) {
  if (!storagePath) return false
  return getPrivateDriveKeyRecord(storagePath).ok
}

export function getPrivateDriveId (storagePath) {
  if (!storagePath) return null
  return getPrivateDriveKeyRecord(storagePath).driveId || null
}

export function rememberPrivateDriveId (storagePath, driveId) {
  if (!storagePath || !isValidPrivateDriveId(driveId) || !hasPrivateDriveKey(storagePath)) return false

  const filePath = getPrivateDriveKeyFile(storagePath)
  try {
    const record = getPrivateDriveKeyRecord(storagePath)
    if (!record.ok) return false
    const parsed = readSealedJson(filePath)?.value
    if (!parsed || typeof parsed !== 'object') return false
    const createdAt = typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString()

    if (record.version === 3) {
      writeSealedJson(filePath, {
        version: 3,
        createdAt,
        key: record.key ? b4a.toString(record.key, 'hex') : null,
        driveId: String(driveId).toLowerCase(),
        encrypted: !!record.encrypted,
        ...(record.announce !== undefined ? { announce: record.announce } : {}),
        ...(record.source ? { source: record.source } : {})
      })
      resetPrivateDriveKeyCache()
      return true
    }

    if (!normalizePrivateDriveKey(parsed.key)) return false
    parsed.version = 2
    parsed.driveId = String(driveId).toLowerCase()
    writeSealedJson(filePath, parsed)
    resetPrivateDriveKeyCache()
    return true
  } catch {
    return false
  }
}

export function importPrivateDriveKey (storagePath, { key, driveId, source, announce, preserve } = {}) {
  if (!storagePath) throw new Error('Private drive key requires a storage path.')
  const keyBytes = typeof key === 'string' ? normalizePrivateDriveKey(key) : null
  if (key !== null && key !== undefined && !keyBytes) throw new Error('Invalid private drive key.')
  if (driveId !== undefined && driveId !== null && !isValidPrivateDriveId(driveId)) {
    throw new Error('Invalid private drive identity.')
  }

  mkdirSync(storagePath, { recursive: true })

  // Policy decision (desktop side mirrors this): an incoming record WITH a key
  // wins. That is what makes linking actually sync both devices against one
  // encrypted drive ("link my phone"). preserve only guards the case where the
  // incoming record has NO key (desktop's device-only export): it must never
  // clobber a phone-held encryption key with a plaintext identity. Re-encrypting
  // the phone's existing local files into the incoming-keyed drive is handled at
  // the adoption layer when desktop ships a real key.
  if (preserve && !keyBytes && getPrivateDriveKeyRecord(storagePath).ok) {
    const existing = getPrivateDriveKeyRecord(storagePath)
    return existing.key
  }

  if (!keyBytes) {
    if (!isValidPrivateDriveId(driveId)) {
      throw new Error('Adopting an unencrypted drive requires a drive identity.')
    }
    writeSealedJson(getPrivateDriveKeyFile(storagePath), {
      version: 3,
      createdAt: new Date().toISOString(),
      key: null,
      driveId: String(driveId).toLowerCase(),
      encrypted: false,
      ...(announce !== undefined ? { announce } : { announce: false }),
      ...(source ? { source } : {})
    })
    resetPrivateDriveKeyCache()
    return null
  }

  const serialized = {
    version: 2,
    createdAt: new Date().toISOString(),
    key: b4a.toString(keyBytes, 'hex'),
    ...(isValidPrivateDriveId(driveId) ? { driveId: String(driveId).toLowerCase() } : {}),
    ...(announce !== undefined ? { announce } : {})
  }

  writeSealedJson(getPrivateDriveKeyFile(storagePath), serialized)
  resetPrivateDriveKeyCache()
  return keyBytes
}

export function normalizePrivateDriveKey (key) {
  if (!key || typeof key !== 'string' || !/^[0-9a-f]+$/i.test(key) || key.length !== PRIVATE_DRIVE_KEY_BYTES * 2) {
    return null
  }
  return b4a.from(key, 'hex')
}

export function isValidPrivateDriveId (driveId) {
  return typeof driveId === 'string' && /^[0-9a-f]+$/i.test(driveId) && driveId.length === PRIVATE_DRIVE_ID_HEX_LENGTH
}

function normalizePrivateDriveKeyRecord (parsed) {
  if (!parsed || typeof parsed !== 'object') return { ok: false }

  const keyBytes = normalizePrivateDriveKey(parsed.key)
  const driveId = isValidPrivateDriveId(parsed.driveId) ? String(parsed.driveId).toLowerCase() : null

  if (parsed.version === 3) {
    if (!keyBytes && !driveId) return { ok: false }
    return {
      ok: true,
      key: keyBytes,
      driveId,
      encrypted: keyBytes !== null && parsed.encrypted !== false,
      announce: keyBytes !== null && parsed.announce !== false,
      source: typeof parsed.source === 'string' ? parsed.source : (keyBytes ? 'mobile' : 'desktop'),
      version: 3
    }
  }

  if (!keyBytes) return { ok: false }
  return {
    ok: true,
    key: keyBytes,
    driveId,
    encrypted: true,
    announce: true,
    source: 'mobile',
    version: 2
  }
}

function loadOrCreatePrivateDriveKey (storagePath, linkedKey = null) {
  const filePath = getPrivateDriveKeyFile(storagePath)

  try {
    const read = readSealedJson(filePath)
    if (read) {
      const record = normalizePrivateDriveKeyRecord(read.value)
      if (record.ok) return record.key
    }
  } catch {
  }

  const key = linkedKey && linkedKey.byteLength === PRIVATE_DRIVE_KEY_BYTES
    ? b4a.from(linkedKey)
    : randomBytes(PRIVATE_DRIVE_KEY_BYTES)
  const serialized = {
    version: 2,
    createdAt: new Date().toISOString(),
    key: b4a.toString(key, 'hex')
  }

  // Written only where there is no file: one that is there and cannot be
  // read, locked or damaged, still holds the key the private files need.
  try {
    mkdirSync(storagePath, { recursive: true })
    writeSealedJson(filePath, serialized, { flag: 'wx' })
  } catch (error) {
    if (!existsSync(filePath)) throw error
    try {
      const record = normalizePrivateDriveKeyRecord(readSealedJson(filePath)?.value)
      if (record.ok) return record.key
    } catch {}
    throw error
  }

  return key
}
