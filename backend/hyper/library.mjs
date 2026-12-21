import b4a from 'b4a'
import { createReadStream, statSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import {
  adoptLinkedPrivateDriveIfReadable,
  getKeyedPrivateHyperdrive,
  getPrivateDriveWarningForDriveId,
  getHyperStoragePath,
  getPrivateHyperStoragePath,
  getSyncedPrivateHyperdrive,
  getSyncedPrivateHyperStoragePath,
  nudgeDeviceSync,
  getSyncedPrivateHyperdriveForId,
  isDeviceOnlyHyperdriveAddress,
  isPrivateHyperAddress,
  isSyncedPrivateHyperdriveAddress,
  rememberDeviceOnlyHyperdrive,
  rememberSyncedPrivateHyperdrive,
  withHyperRuntimeForAddress,
  withHyperRuntimeOperation,
  withPrivateHyperRuntimeOperation,
  withSyncedPrivateHyperRuntimeOperation
} from './runtime.mjs'
import { isHeicName, PREVIEW_FOLDER, previewPathFor } from './heic-preview.mjs'
import { normalizePickedLocalFile } from './local-file.mjs'
import { isUnreadableDriveError, PRIVATE_DRIVE_ERROR } from './linked-private-drives.mjs'
import { normalizeDriveAddressId } from './runtime-routing.mjs'
import { createHyperUrl, getHyperFetchPath, parseHyperUrl } from './url.mjs'
import { recordHyperArchive, removeHyperArchive } from './archive.mjs'
import { deleteDrivePaths, reclaimStoreSpace } from './space.mjs'
import { getExistingNamedDrive, resolveHyperdriveUploadTarget } from './storage-core.mjs'
import { refreshHyperRuntimeNetwork } from './network-refresh.mjs'
import { isAwaitingFirstPeer, NO_PEERS_CODE, NO_PEERS_ERROR, PEER_WAIT_MS, waitForDrivePeer } from './peer-wait.mjs'

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const MAX_UPLOAD_BASE64_LENGTH = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4
const MAX_LIST_ITEMS = 100
const MAX_SCANNED_ENTRIES = 500
const MAX_LIST_TIME_MS = 5000
const DIRECTORY_DISCOVERY_RETRY_DELAYS_MS = [500, 1000, 1500]
let uploadTransition = Promise.resolve()

export async function listHyperdriveLocation ({ url } = {}, options = {}) {
  const target = parseHyperUrl(url)
  if (target.error || target.driveAddress === 'default') {
    return { ok: false, error: target.error || 'A Hyperdrive address is required.' }
  }

  try {
    return await runWithRuntime(options, async (runtime) => {
      const drive = await resolveDriveForAddress(runtime, target.driveAddress, options)
      // Someone else's drive this phone has never heard from: wait for the
      // first peer as the viewer does. With nobody there it said "Nothing here
      // yet", and Keep offline on that empty drive then waited for good.
      if (isAwaitingFirstPeer(drive)) {
        const reached = await waitForDrivePeer(drive, runtime, {
          timeoutMs: resolvePeerWaitMs(options.peerWaitMs),
          refreshNetwork: options.refreshRuntime || refreshHyperRuntimeNetwork
        })
        if (!reached) return { ok: false, code: NO_PEERS_CODE, error: NO_PEERS_ERROR }
      }
      const divergenceWarning = warningForPrivateDrive(drive)
      const explicitDirectory = target.pathname === '/' || target.pathname.endsWith('/')
      let refreshed = false
      const refreshDrive = async () => {
        if (refreshed) return
        refreshed = true
        await (options.refreshRuntime || refreshHyperRuntimeNetwork)(runtime)
        if (typeof drive.update === 'function') {
          try {
            await drive.update({ wait: false })
          } catch {}
        }
      }
      let entry = explicitDirectory
        ? null
        : await drive.entry(target.pathname, { timeout: MAX_LIST_TIME_MS })

      if (!explicitDirectory && !entry) {
        await refreshDrive()
        entry = await drive.entry(target.pathname, { timeout: MAX_LIST_TIME_MS })
      }

      // A file with ? or # in its name, uploaded from the desktop or a page, is
      // stored under the name the browser reads. A scanned link to one said
      // "No file or directory was found" here and opened on the desktop.
      const fetchPath = getHyperFetchPath(target.pathname)
      let pathname = target.pathname
      if (!explicitDirectory && !entry && fetchPath !== pathname) {
        entry = await drive.entry(fetchPath, { timeout: MAX_LIST_TIME_MS })
        if (entry) pathname = fetchPath
      }

      if (entry?.value?.blob) {
        const response = {
          ok: true,
          location: createFileItem(target.driveAddress, pathname, entry.value),
          ...(divergenceWarning ? { warning: divergenceWarning } : {})
        }
        await (options.recordArchive || recordHyperArchive)({
          url: response.location.url,
          name: response.location.name,
          source: 'fetched'
        })
        return response
      }

      let directory = normalizeDirectoryPath(target.pathname)
      let { items, truncated, timedOut } = await listDirectoryWithDiscoveryRetry(
        drive,
        target.driveAddress,
        directory,
        resolveListTimeMs(options.listTimeMs),
        options.directoryRetryDelaysMs,
        refreshDrive
      )
      // The same for a folder.
      if (items.length === 0 && !timedOut && fetchPath !== target.pathname) {
        const fetchDirectory = normalizeDirectoryPath(fetchPath)
        const listed = await listDirectory(drive, target.driveAddress, fetchDirectory, resolveListTimeMs(options.listTimeMs))
        if (listed.items.length > 0 || listed.timedOut) {
          directory = fetchDirectory
          items = listed.items
          truncated = listed.truncated
          timedOut = listed.timedOut
        }
      }
      if (directory !== '/' && items.length === 0 && !timedOut) {
        return { ok: false, error: 'No file or directory was found at this Hyper URL.' }
      }
      const response = {
        ok: true,
        location: {
          type: 'directory',
          name: directory === '/' ? shortDriveName(target.driveAddress) : basename(directory),
          url: createHyperUrl(target.driveAddress, directory),
          path: directory,
          driveKey: drive.id
        },
        items,
        truncated,
        ...(divergenceWarning ? { warning: divergenceWarning } : {})
      }
      await (options.recordArchive || recordHyperArchive)({
        url: response.location.url,
        name: response.location.name,
        source: 'fetched'
      })
      return response
    }, { address: target.driveAddress })
  } catch (error) {
    // Encrypted, and read without its key: someone's private drive. A scanned
    // link said "Decoding error: unknown wire type 7". This phone's own
    // private keys are tried first, as the browser does, so a linked device's
    // newer private drive opens here too; anyone else is told what it is.
    if (isUnreadableDriveError(error)) {
      const opensHere = options.opensAsPrivate || opensAsPrivate
      if (!options.retriedAsPrivate && await opensHere(target.driveAddress)) {
        return listHyperdriveLocation({ url }, { ...options, retriedAsPrivate: true })
      }
      return { ok: false, error: PRIVATE_DRIVE_ERROR }
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

async function opensAsPrivate (driveAddress) {
  return await isPrivateHyperAddress(driveAddress) || await adoptLinkedPrivateDriveIfReadable(driveAddress)
}

async function listDirectoryWithDiscoveryRetry (
  drive,
  driveAddress,
  directory,
  maxListTimeMs,
  retryDelays = DIRECTORY_DISCOVERY_RETRY_DELAYS_MS,
  refreshDrive
) {
  const startedAt = Date.now()
  const delays = Array.isArray(retryDelays)
    ? retryDelays.filter((delay) => Number.isSafeInteger(delay) && delay >= 0).slice(0, 3)
    : DIRECTORY_DISCOVERY_RETRY_DELAYS_MS
  let attempts = 0
  let result

  while (true) {
    attempts += 1
    result = await listDirectory(
      drive,
      driveAddress,
      directory,
      Math.max(1, maxListTimeMs - (Date.now() - startedAt))
    )
    if (result.items.length > 0 || result.timedOut) break

    if (attempts === 1 && refreshDrive) {
      await refreshDrive()
      continue
    }

    if (!isAwaitingInitialMetadata(drive)) break

    const delay = delays[attempts - 1]
    const remainingTime = maxListTimeMs - (Date.now() - startedAt)
    if (delay === undefined || delay >= remainingTime) break
    await wait(delay)
  }

  return result
}

function isAwaitingInitialMetadata (drive) {
  const core = drive?.core || drive?.db?.core || null
  return core?.length === 0
}

function wait (delay) {
  return new Promise((resolve) => setTimeout(resolve, delay))
}

export async function uploadHyperdriveFile ({
  name,
  folder,
  contentBase64,
  fileUri,
  byteLength,
  visibility,
  previewUri,
  previewByteLength
} = {}, options = {}) {
  const filename = normalizeFilename(name)
  if (!filename) return { ok: false, error: 'Invalid file name.' }
  const folderPath = normalizeFolderPath(folder)
  if (folderPath === null) return { ok: false, error: 'Invalid folder name.' }
  const uploadTarget = resolveHyperdriveUploadTarget(visibility)
  if (!uploadTarget) return { ok: false, error: 'Choose public or private upload visibility.' }
  const localFile = normalizePickedLocalFile(fileUri, byteLength)
  if (!localFile && (typeof contentBase64 !== 'string' || !contentBase64)) {
    return { ok: false, error: 'Missing file content.' }
  }
  if (!localFile && contentBase64.length > MAX_UPLOAD_BASE64_LENGTH) {
    return { ok: false, error: 'File size must be between 1 byte and 10 MB.' }
  }
  if (!localFile && !isValidBase64(contentBase64)) {
    return { ok: false, error: 'Invalid file content encoding.' }
  }

  const bytes = localFile ? null : decodeInlineUpload(contentBase64)
  if (!localFile && !bytes) return { ok: false, error: 'Invalid file content encoding.' }
  if (!localFile && (bytes.byteLength < 1 || bytes.byteLength > MAX_UPLOAD_BYTES)) {
    return { ok: false, error: 'File size must be between 1 byte and 10 MB.' }
  }

  return withUploadTransition(() => runWithRuntime(options, async (runtime) => {
    let drive
    if (visibility === 'private') {
      drive = await getSyncedPrivateDrive(options)
      rememberSyncedPrivateHyperdrive(drive)
    } else {
      drive = await runtime.getDrive(uploadTarget.driveName, {
        autoJoin: uploadTarget.autoJoin
      })
      if (visibility === 'device') rememberDeviceOnlyHyperdrive(drive)
    }
    const pathname = await uniquePath(drive, `${folderPath ? `/${folderPath}` : ''}/${filename}`)
    if (localFile) {
      await writeLocalUpload(drive, pathname, localFile, options)
    } else {
      await drive.put(pathname, bytes)
    }
    const storedEntry = await drive.entry(pathname)
    const expectedByteLength = localFile?.byteLength || bytes.byteLength
    if (
      !storedEntry?.value?.blob ||
      storedEntry.value.blob.byteLength !== expectedByteLength
    ) {
      throw new Error('The uploaded file could not be verified in Hyperdrive.')
    }
    if (isHeicName(filename)) await writePreview(drive, pathname, previewUri, previewByteLength, options)

    const item = createFileItem(`hyper://${drive.id}/`, pathname, {
      blob: { byteLength: expectedByteLength }
    })
    await (options.recordArchive || recordHyperArchive)({
      url: item.url,
      name: item.name,
      source: 'published',
      appId: 'hyperdrive'
    })

    // Your other devices fetch it from here: with none connected, they are
    // looked for now rather than at the swarm's next turn.
    if (visibility === 'private') (options.nudgeDeviceSync || nudgeDeviceSync)()

    return {
      ok: true,
      driveUrl: `hyper://${drive.id}/`,
      // The folder a file from a picked folder went into, to link to it.
      ...(folderPath && { folderUrl: createHyperUrl(`hyper://${drive.id}/`, `/${folderPath.split('/')[0]}/`) }),
      item: {
        ...item,
        visibility
      }
    }
  }, { address: undefined, privateRuntime: visibility === 'device', syncedPrivate: visibility === 'private' }))
}

// Delete on an upload in Hyperdrive's Recent: removes it, with a HEIC photo's
// JPEG copy, from this phone's drive and frees the space. A private one goes
// from linked devices too.
export async function deleteHyperdriveUpload ({ url } = {}, options = {}) {
  const target = parseHyperUrl(url)
  if (target.error || target.driveAddress === 'default' || target.pathname === '/') return { ok: false, error: 'Invalid Hyper URL.' }
  const { pathname } = target
  const visibility = isDeviceOnlyHyperdriveAddress(target.driveAddress)
    ? 'device'
    : isSyncedPrivateHyperdriveAddress(target.driveAddress) ? 'private' : 'public'

  return withUploadTransition(() => runWithRuntime(options, async (runtime) => {
    const drive = visibility === 'private'
      ? await resolveDriveForAddress(runtime, target.driveAddress, options)
      : await getExistingNamedDrive(runtime, resolveHyperdriveUploadTarget(visibility))
    if (drive) await drive.ready()
    if (!drive?.key || !drive.writable || normalizeDriveAddressId(target.driveAddress) !== b4a.toString(drive.key, 'hex')) {
      return { ok: false, error: 'This is not one of your uploads.' }
    }
    // With the JPEG copies of HEIC photos made at upload.
    const previews = pathname.endsWith('/') ? `${PREVIEW_FOLDER}${pathname}` : previewPathFor(pathname)
    const deleted = await deleteDrivePaths(drive, [pathname, previews])
    const driveAddress = `hyper://${drive.id}/`
    const paths = new Set([pathname, ...deleted.paths.filter((path) => !path.startsWith(`${PREVIEW_FOLDER}/`))])
    const urls = [...paths].map((path) => createHyperUrl(driveAddress, path))
    await (options.removeArchive || removeHyperArchive)({ urls }).catch(() => {})
    if (deleted.files > 0) {
      const reclaim = (options.reclaimStoreSpace || reclaimStoreSpace)(drive.corestore, options.storagePath || storagePathFor(visibility))
      if (options.waitForReclaim) await reclaim
      if (visibility === 'private') (options.nudgeDeviceSync || nudgeDeviceSync)()
    }
    return { ok: true, files: deleted.files, bytes: deleted.bytes }
  }, { privateRuntime: visibility === 'device', syncedPrivate: visibility === 'private' }))
}

function storagePathFor (visibility) {
  if (visibility === 'private') return getSyncedPrivateHyperStoragePath()
  if (visibility === 'device') return getPrivateHyperStoragePath()
  return getHyperStoragePath()
}

// The JPEG copy of a HEIC photo, next to it in the drive. The photo is stored
// already, so a copy that cannot be read or written leaves it as it is.
async function writePreview (drive, pathname, previewUri, previewByteLength, options) {
  try {
    const localFile = normalizePickedLocalFile(previewUri, previewByteLength)
    if (!localFile) return
    await writeLocalUpload(drive, previewPathFor(pathname), localFile, options)
  } catch {}
}

function decodeInlineUpload (contentBase64) {
  try {
    const bytes = b4a.from(contentBase64, 'base64')
    const paddingLength = contentBase64.endsWith('==') ? 2 : contentBase64.endsWith('=') ? 1 : 0
    const expectedByteLength = (contentBase64.length / 4) * 3 - paddingLength
    return bytes.byteLength === expectedByteLength ? bytes : null
  } catch {
    return null
  }
}

async function writeLocalUpload (drive, pathname, localFile, options) {
  if (options.uploadLocalFile) {
    await options.uploadLocalFile({ drive, pathname, ...localFile })
    return
  }

  const stat = statSync(localFile.path)
  if (!stat.isFile() || stat.size !== localFile.byteLength) {
    throw new Error('The selected file changed before it could be uploaded.')
  }

  await pipeline(
    createReadStream(localFile.path),
    drive.createWriteStream(pathname)
  )
}

async function listDirectory (drive, driveAddress, directory, maxListTimeMs) {
  const prefix = directory === '/' ? '/' : `${directory.replace(/\/$/, '')}/`
  const children = new Map()
  const startedAt = Date.now()
  let scanned = 0
  let truncated = false
  let timedOut = false
  const iterator = drive.list(prefix)[Symbol.asyncIterator]()

  try {
    while (true) {
      const remainingTime = maxListTimeMs - (Date.now() - startedAt)
      if (remainingTime <= 0 || scanned >= MAX_SCANNED_ENTRIES) {
        truncated = true
        break
      }

      let result
      try {
        result = await nextEntry(iterator, remainingTime)
      } catch (error) {
        if (!(error instanceof HyperdriveListTimeoutError)) throw error
        truncated = true
        timedOut = true
        break
      }
      const { done, value: entry } = result
      if (done) break
      scanned += 1
      if (!entry?.key || !entry.value) continue

      const relative = entry.key.slice(prefix.length)
      if (!relative) continue
      const [childName, ...rest] = relative.split('/')
      if (!childName || children.has(childName)) continue

      const childPath = `${prefix}${childName}`
      children.set(childName, rest.length > 0
        ? {
            type: 'directory',
            name: childName,
            path: `${childPath}/`,
            url: createHyperUrl(driveAddress, `${childPath}/`)
          }
        : createFileItem(driveAddress, childPath, entry.value))

      if (children.size >= MAX_LIST_ITEMS) {
        truncated = true
        break
      }
    }
  } finally {
    if (typeof iterator.return === 'function') await iterator.return()
  }

  return {
    items: Array.from(children.values()).sort((left, right) => {
      if (left.type !== right.type) return left.type === 'directory' ? -1 : 1
      return left.name.localeCompare(right.name)
    }),
    truncated,
    timedOut
  }
}

class HyperdriveListTimeoutError extends Error {}

function nextEntry (iterator, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new HyperdriveListTimeoutError('Hyperdrive listing timed out.')), timeoutMs)
    iterator.next().then(
      (result) => {
        clearTimeout(timeout)
        resolve(result)
      },
      (error) => {
        clearTimeout(timeout)
        reject(error)
      }
    )
  })
}

function resolvePeerWaitMs (value) {
  return Number.isSafeInteger(value) && value > 0 && value <= PEER_WAIT_MS
    ? value
    : PEER_WAIT_MS
}

function resolveListTimeMs (value) {
  return Number.isSafeInteger(value) && value > 0 && value <= MAX_LIST_TIME_MS
    ? value
    : MAX_LIST_TIME_MS
}

function createFileItem (driveAddress, pathname, value) {
  return {
    type: 'file',
    name: basename(pathname),
    path: pathname,
    url: createHyperUrl(driveAddress, pathname),
    byteLength: Number.isSafeInteger(value?.blob?.byteLength)
      ? value.blob.byteLength
      : 0
  }
}

async function uniquePath (drive, pathname) {
  if (!await drive.exists(pathname)) return pathname

  // The file's own extension, not a dot in a folder above it.
  const dot = pathname.lastIndexOf('.') > pathname.lastIndexOf('/') + 1 ? pathname.lastIndexOf('.') : -1
  const stem = dot > 0 ? pathname.slice(0, dot) : pathname
  const extension = dot > 0 ? pathname.slice(dot) : ''
  for (let suffix = 1; suffix <= 1000; suffix++) {
    const candidate = `${stem} (${suffix})${extension}`
    if (!await drive.exists(candidate)) return candidate
  }
  throw new Error('Unable to create a unique file name.')
}

// A file picked from a folder keeps its place in it: the picked folder's own
// name and any folders under it ("Test Album/Trip 2026"), so a website
// uploaded from the phone keeps its links. It used to land loose at the top of
// the drive. Each part is cleaned as a file name is. '' for none, null for one
// that cannot be used.
const MAX_FOLDER_PARTS = 8

function normalizeFolderPath (value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') return null
  const parts = value.split('/').filter((part) => part !== '')
  if (!parts.length || parts.length > MAX_FOLDER_PARTS) return null
  const cleaned = parts.map(normalizeFilename)
  return cleaned.every(Boolean) ? cleaned.join('/') : null
}

function normalizeFilename (value) {
  if (typeof value !== 'string') return null
  const sanitized = Array.from(value.trim())
    .filter((character) => {
      const code = character.charCodeAt(0)
      return code >= 32 && (code < 127 || code > 159)
    })
    .join('')
    .replace(/[/\\?#]/g, '-')
    .replace(/^[. -]+|[. ]+$/g, '')
  const filename = Array.from(sanitized).slice(0, 160).join('')
  return filename && filename !== '.' && filename !== '..' ? filename : null
}

function isValidBase64 (value) {
  if (value.length % 4 !== 0) return false

  const paddingLength = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  const contentLength = value.length - paddingLength
  for (let index = 0; index < contentLength; index++) {
    const code = value.charCodeAt(index)
    const isAlphaNumeric =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122)
    if (!isAlphaNumeric && code !== 43 && code !== 47) return false
  }

  for (let index = contentLength; index < value.length; index++) {
    if (value.charCodeAt(index) !== 61) return false
  }
  return true
}

function normalizeDirectoryPath (pathname) {
  return pathname === '/' ? '/' : `${pathname.replace(/\/$/, '')}/`
}

function basename (pathname) {
  const normalized = pathname.replace(/\/$/, '')
  return normalized.slice(normalized.lastIndexOf('/') + 1) || 'Hyperdrive'
}

function shortDriveName (driveAddress) {
  const key = driveAddress.slice('hyper://'.length, -1)
  return `${key.slice(0, 8)}...${key.slice(-6)}`
}

async function getSyncedPrivateDrive (options) {
  if (typeof options.getSyncedPrivateDrive === 'function') {
    return options.getSyncedPrivateDrive()
  }
  return getSyncedPrivateHyperdrive()
}

function warningForPrivateDrive (drive) {
  const key = drive?.core?.key
  if (!key) return null
  return getPrivateDriveWarningForDriveId(b4a.toString(key, 'hex').toLowerCase())
}

async function resolveDriveForAddress (runtime, driveAddress, options) {
  if (isSyncedPrivateHyperdriveAddress(driveAddress)) {
    const primary = await getSyncedPrivateDrive(options)
    const addressId = normalizeDriveAddressId(driveAddress)
    if (addressId && primary && b4a.toString(primary.key, 'hex') !== addressId) {
      // A drive a linked device still writes reads from its live copy before
      // the one adopted at transfer, as the browser does.
      const keyed = await (options.getKeyedPrivateDrive || getKeyedPrivateHyperdrive)(addressId)
      if (keyed) return keyed
      const adopted = await getSyncedPrivateHyperdriveForId(addressId, runtime)
      if (adopted) return adopted
    }
    return primary
  }
  return runtime.getDrive(driveAddress)
}

function runWithRuntime (options, operation, { address, privateRuntime = false, syncedPrivate = false } = {}) {
  if (syncedPrivate && options.syncedPrivateRuntime) {
    return operation(options.syncedPrivateRuntime)
  }
  if (privateRuntime && options.privateRuntime) return operation(options.privateRuntime)
  if (options.runtime) return operation(options.runtime)
  if (syncedPrivate) return withSyncedPrivateHyperRuntimeOperation(operation)
  if (privateRuntime) return withPrivateHyperRuntimeOperation(operation)
  if (address) return withHyperRuntimeForAddress(address, operation)
  return withHyperRuntimeOperation(operation)
}

async function withUploadTransition (operation) {
  const previous = uploadTransition
  let release
  uploadTransition = new Promise((resolve) => { release = resolve })
  await previous
  try {
    return await operation()
  } finally {
    release()
  }
}
