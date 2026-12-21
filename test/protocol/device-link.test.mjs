import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  DEVICE_LINK_FILE,
  deviceSyncCredentials,
  linkOwnKey,
  profileIdFor,
  readDeviceLink,
  recentTook,
  rememberTook,
  TOOK_FILE,
  TOOK_SAY_MS
} from '../../backend/hyper/device-link.mjs'
import { deviceSyncLink, tookMark } from '../../backend/hyper/device-sync-protocol.mjs'
import { linkedPrivateDriveKey, shareOwnPrivateDriveKey } from '../../backend/hyper/private-keys.mjs'
import { extractTransferredPrivateDrives } from '../../backend/backup/private-drive-import.mjs'
import { isAnotherProfile } from '../../backend/backup/profile-guard.mjs'
import { classifyDesktopEntry } from '../../backend/backup/restore.mjs'
import { PHONE_BACKUP_FILES } from '../../backend/backup/phone-backup.mjs'
import { parsePairingCode } from '../../backend/backup/pairing-code.mjs'
import { classifyLinkDeviceCode, createMobilePairingCode } from '../../app/settings/identity-pairing.mjs'

async function folder (t) {
  const dir = await mkdtemp(join(tmpdir(), 'peersky-device-link-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('a device link the desktop sent is read, and anything off in it is no link', async (t) => {
  const dir = await folder(t)
  assert.equal(readDeviceLink(dir), null)
  const made = deviceSyncLink('5a'.repeat(32))
  await writeFile(join(dir, DEVICE_LINK_FILE), JSON.stringify({ version: 1, topic: made.topic.toString('hex'), proofKey: made.proofKey.toString('hex'), source: 'desktop' }))
  const link = readDeviceLink(dir)
  assert.equal(link.topic.toString('hex'), made.topic.toString('hex'))
  assert.equal(link.proofKey.toString('hex'), made.proofKey.toString('hex'))
  await writeFile(join(dir, DEVICE_LINK_FILE), JSON.stringify({ version: 1, topic: 'nope' }))
  assert.equal(readDeviceLink(dir), null)
  await writeFile(join(dir, DEVICE_LINK_FILE), 'not json')
  assert.equal(readDeviceLink(dir), null)
})

test('a send taken is said for half an hour, then not', async (t) => {
  const dir = await folder(t)
  assert.equal(recentTook(dir), '')
  const channel = '0c'.repeat(32)
  assert.equal(rememberTook(dir, channel, 1000), tookMark(channel))
  assert.equal(recentTook(dir, 1000 + 60 * 1000), tookMark(channel))
  assert.equal(recentTook(dir, 1000 + TOOK_SAY_MS), '')
  // A clock set back says nothing either.
  assert.equal(recentTook(dir, 500), '')
  assert.equal(rememberTook(dir, 'nope'), '')
  await writeFile(join(dir, TOOK_FILE), JSON.stringify({ mark: 'zz', at: 1000 }))
  assert.equal(recentTook(dir, 2000), '')
})

test('the link travels: kept from a desktop send, in a backup, and asked for in the code', () => {
  assert.equal(classifyDesktopEntry(DEVICE_LINK_FILE), 'keep')
  assert.ok(PHONE_BACKUP_FILES.includes(DEVICE_LINK_FILE))
  const code = createMobilePairingCode('aa'.repeat(32), 'bb'.repeat(16))
  assert.equal(parsePairingCode(code).link, true)
  assert.equal(parsePairingCode(`peersky-identity:${'aa'.repeat(32)}?nonce=${'bb'.repeat(16)}&deviceType=mobile`).link, false)
})

// He mailed a phone's code to himself: the mail showed "&notes=1" as "¬es=1",
// and a send read from it asked for no PeerChat and no notes.
test('a code that came through a mail app reads as the device made it', () => {
  const made = createMobilePairingCode('aa'.repeat(32), 'bb'.repeat(16))
  const mailed = made.replace('&notes', '¬es').replace('&deviceType', '\n&deviceType').replace('&link', ' &link')
  assert.notEqual(new URLSearchParams(mailed.split('?')[1]).get('chat'), '1')
  assert.deepEqual(parsePairingCode(mailed), parsePairingCode(made))
  assert.equal(parsePairingCode(mailed).chat, true)
  assert.equal(parsePairingCode(mailed).notes, true)
  assert.equal(classifyLinkDeviceCode(mailed).kind, 'pairing')
})

// A phone no desktop has linked: what it sends a desktop as the key to share.
async function phoneWithOwnKey (t) {
  const dir = await folder(t)
  const synced = join(dir, 'hyper-sdk-synced-private')
  mkdirSync(synced, { recursive: true })
  await writeFile(join(synced, 'private-drive-key.json'), JSON.stringify({ version: 2, key: 'a1'.repeat(32), driveId: 'e'.repeat(64) }))
  return { dir, synced, own: Buffer.from('a1'.repeat(32), 'hex') }
}

test('a phone meets its devices under the key a desktop sent, else its link, else its own key', async (t) => {
  const { dir, synced, own } = await phoneWithOwnKey(t)
  assert.equal(deviceSyncCredentials(dir, join(dir, 'none')), null)

  const ownOnly = deviceSyncCredentials(dir, synced)
  assert.equal(ownOnly.own, true)
  assert.equal(ownOnly.link, null)
  assert.ok(ownOnly.identityKey.equals(own))

  const made = deviceSyncLink('5a'.repeat(32))
  await writeFile(join(dir, DEVICE_LINK_FILE), JSON.stringify({ version: 1, topic: made.topic.toString('hex'), proofKey: made.proofKey.toString('hex'), source: 'desktop' }))
  const linkOnly = deviceSyncCredentials(dir, synced)
  assert.equal(linkOnly.own, false)
  assert.equal(linkOnly.identityKey, null)
  assert.equal(linkOnly.link.topic.toString('hex'), made.topic.toString('hex'))

  await writeFile(join(dir, 'private-drive-key.json'), JSON.stringify({ version: 3, key: 'd'.repeat(64), encrypted: true, source: 'desktop', entries: [] }))
  const sent = deviceSyncCredentials(dir, synced)
  assert.equal(sent.own, false)
  assert.equal(sent.identityKey.toString('hex'), 'd'.repeat(64))
})

test('a phone is linked under its own key once, never over a key a desktop sent', async (t) => {
  const { dir, own } = await phoneWithOwnKey(t)
  assert.equal(linkOwnKey(dir, own), true)
  assert.ok(linkedPrivateDriveKey(dir).equals(own))
  const identity = JSON.parse(await readFile(join(dir, 'peersky-identity.json'), 'utf8'))
  assert.equal(identity.identityId, profileIdFor(own))
  assert.match(identity.identityId, /^[0-9a-f]{64}$/)
  // A restore later finds no drive to adopt in it.
  assert.deepEqual(extractTransferredPrivateDrives(dir), [])

  // Again, as on every start and every device met: nothing changes.
  const before = await readFile(join(dir, 'private-drive-key.json'), 'utf8')
  assert.equal(linkOwnKey(dir, own), true)
  assert.equal(await readFile(join(dir, 'private-drive-key.json'), 'utf8'), before)

  // Another key, as from a sync started before a desktop's send was put in place.
  assert.equal(shareOwnPrivateDriveKey(dir, Buffer.alloc(32, 7)), false)
  assert.equal(linkOwnKey(dir, Buffer.alloc(32, 7)), false)
  assert.ok(linkedPrivateDriveKey(dir).equals(own))
  assert.equal(shareOwnPrivateDriveKey(dir, Buffer.alloc(16)), false)
  assert.equal(shareOwnPrivateDriveKey(null, own), false)
})

test('a phone linked under its own key keeps a profile id it had, and refuses another profile\'s send', async (t) => {
  const { dir, own } = await phoneWithOwnKey(t)
  await writeFile(join(dir, 'peersky-identity.json'), JSON.stringify({ version: 1, identityId: 'c'.repeat(64) }))
  assert.equal(linkOwnKey(dir, own), true)
  assert.equal(JSON.parse(await readFile(join(dir, 'peersky-identity.json'), 'utf8')).identityId, 'c'.repeat(64))

  const fresh = await phoneWithOwnKey(t)
  linkOwnKey(fresh.dir, fresh.own)
  const staging = await folder(t)
  await writeFile(join(staging, 'peersky-identity.json'), JSON.stringify({ version: 1, identityId: 'b'.repeat(64) }))
  assert.equal(isAnotherProfile(fresh.dir, staging), true)
  await writeFile(join(staging, 'peersky-identity.json'), JSON.stringify({ version: 1, identityId: profileIdFor(fresh.own) }))
  assert.equal(isAnotherProfile(fresh.dir, staging), false)
})
