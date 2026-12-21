// A phone no desktop linked sends a desktop its own key, then looks for it
// under that key, every start included, and is linked once the desktop proves
// it holds the key. The real runtime, with the desktop's side in this process.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import NoiseSecretStream from '@hyperswarm/secret-stream'
import HyperDHT from 'hyperdht'

import {
  closeHyperRuntime,
  ensureDeviceSync,
  getDeviceSyncSnapshot,
  withSyncedPrivateHyperRuntimeOperation
} from '../../backend/hyper/runtime.mjs'
import { attachDeviceSync } from '../../backend/hyper/device-sync.mjs'
import { linkedPrivateDriveKey, ownPrivateDriveKey } from '../../backend/hyper/private-keys.mjs'
import { profileIdFor, rememberSentOwnKey, SENT_OWN_FILE } from '../../backend/hyper/device-link.mjs'
import { P2P_IDENTITY_ENTRIES } from '../../backend/hyper/p2p-reset.mjs'
import { collectDesktopSync } from '../../backend/backup/desktop-sync.mjs'

const dir = await mkdtemp(path.join(tmpdir(), 'peersky-device-sync-own-key-'))
const synced = path.join(dir, 'hyper-sdk-synced-private')
// Set only once everything is loaded: some packages take a Bare global to
// mean they are running in Bare.
globalThis.Bare = { argv: [path.join(dir, 'hyper-storage')] }

const CLOSE_WAIT_MS = 60_000
const desktops = []

function within (promise, ms, what) {
  let timer
  return Promise.race([
    promise,
    new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} still waiting after ${ms / 1000}s`)), ms)
    })
  ]).finally(() => clearTimeout(timer))
}

async function until (check, what, timeout = 20_000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

// A desktop's device sync, on a network of its own that this test connects.
function desktopHolding (key, name) {
  const swarm = new EventEmitter()
  swarm.keyPair = HyperDHT.keyPair()
  swarm.connections = new Set()
  const runtime = { swarm, join: () => ({ refresh: async () => {}, flushed: async () => true, destroy: async () => {} }) }
  const sync = attachDeviceSync(runtime, {
    identityKey: key,
    stateDirectory: path.join(dir, name),
    device: 'desktop',
    openDrive: async () => null,
    logger: { warn () {} }
  })
  desktops.push(sync)
  return { swarm, sync, id: Buffer.from(swarm.keyPair.publicKey).toString('hex') }
}

async function connect (phoneRuntime, desktop) {
  const left = new NoiseSecretStream(true, null, { keyPair: HyperDHT.keyPair() })
  const right = new NoiseSecretStream(false, null, { keyPair: desktop.swarm.keyPair })
  left.rawStream.pipe(right.rawStream).pipe(left.rawStream)
  left.on('error', () => {})
  right.on('error', () => {})
  await Promise.all([left.opened, right.opened])
  phoneRuntime.swarm.emit('connection', left, {})
  desktop.swarm.emit('connection', right, {})
  return [left, right]
}

test.after(async () => {
  for (const sync of desktops) await sync.close().catch(() => {})
  const closed = await within(closeHyperRuntime(), CLOSE_WAIT_MS, 'closing the stores').then(() => true, () => false)
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  if (!closed) setTimeout(() => process.exit(1), 500)
})

test('a phone that sends a desktop its key looks for it, and is linked once the desktop proves it holds the key', { timeout: 120_000 }, async () => {
  assert.equal(await ensureDeviceSync(), false)

  // A send to a desktop opens the private store first, which makes the key.
  const runtime = await within(withSyncedPrivateHyperRuntimeOperation((opened) => opened), 20_000, 'opening the private store')
  const key = ownPrivateDriveKey(synced)
  assert.ok(key)
  assert.equal(collectDesktopSync({ storagePath: dir, syncedPrivatePath: synced }).sharedKey, key.toString('hex'))
  // Not sent yet, so no device can hold the key, and the phone doesn't look.
  assert.equal(getDeviceSyncSnapshot().running, false)
  assert.equal(await ensureDeviceSync(), false)

  rememberSentOwnKey(dir)
  assert.ok(P2P_IDENTITY_ENTRIES.includes(SENT_OWN_FILE), 'a reset forgets the send')
  assert.equal(await within(ensureDeviceSync(), 20_000, 'starting the sync'), true)
  let snapshot = getDeviceSyncSnapshot()
  assert.equal(snapshot.running, true)
  assert.equal(snapshot.linked, false)

  // A desktop that did not take the key proves nothing, and links nothing.
  const other = desktopHolding(randomBytes(32), 'other')
  const [strangerSide] = await connect(runtime, other)
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal(other.sync.online.size, 0)
  assert.equal(getDeviceSyncSnapshot().linked, false)
  assert.equal(existsSync(path.join(dir, 'private-drive-key.json')), false)
  strangerSide.destroy()

  // The desktop that took it.
  const desktop = desktopHolding(key, 'desktop')
  await connect(runtime, desktop)
  await until(() => getDeviceSyncSnapshot().devices.some((device) => device.id === desktop.id && device.online), 'the desktop to be listed')
  snapshot = getDeviceSyncSnapshot()
  assert.equal(snapshot.linked, true)
  assert.deepEqual(snapshot.devices.map(({ type, files }) => ({ type, files })), [{ type: 'desktop', files: true }])
  await until(() => desktop.sync.online.size === 1, 'the desktop to meet the phone')

  // Linked as a desktop's send links a phone: private uploads and the next
  // send go by this key, and the profile id every such desktop took is kept.
  assert.ok(linkedPrivateDriveKey(dir).equals(key))
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'peersky-identity.json'), 'utf8')).identityId, profileIdFor(key))

  await within(closeHyperRuntime(), CLOSE_WAIT_MS, 'closing the stores')
  assert.equal(getDeviceSyncSnapshot().running, false)
})

test('after a restart the phone meets its devices again under the same key', { timeout: 120_000 }, async () => {
  assert.equal(await within(ensureDeviceSync(), 20_000, 'starting the sync'), true)
  const snapshot = getDeviceSyncSnapshot()
  assert.equal(snapshot.linked, true)
  assert.equal(snapshot.running, true)
  assert.ok(linkedPrivateDriveKey(dir).equals(ownPrivateDriveKey(synced)))
  await within(closeHyperRuntime(), CLOSE_WAIT_MS, 'closing the stores')
})
