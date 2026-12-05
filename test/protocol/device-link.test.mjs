import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEVICE_LINK_FILE, readDeviceLink, recentTook, rememberTook, TOOK_FILE, TOOK_SAY_MS } from '../../backend/hyper/device-link.mjs'
import { deviceSyncLink, tookMark } from '../../backend/hyper/device-sync-protocol.mjs'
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
