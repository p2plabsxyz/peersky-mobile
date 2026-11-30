// He linked a phone to a desktop, and after he opened PeerSky again his
// PeerChat was not there. Confirming a restore closes every store before the
// swap, and the screen already said to close PeerSky. iOS stops the backend
// the moment PeerSky leaves the screen, so closed then, the next start threw
// the staged restore away. A
// confirmed desktop restore is now put in place on the next start instead;
// one never confirmed is still thrown away, and a swap cut short is never
// left half done.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stageDesktopTransferFile } from '../../backend/backup/desktop-transfer.mjs'
import { getOrCreatePairingNonce, PAIRING_NONCE_FILE } from '../../backend/backup/pairing-nonce.mjs'
import {
  commitConfirmedRestore,
  markRestoreConfirmed,
  readConfirmedRestore,
  recoverInterruptedRestore,
  RESTORE_PREVIOUS_DIR,
  RESTORE_STAGING_DIR
} from '../../backend/backup/restore.mjs'
import { createDesktopTransfer, createDeviceKeys } from '../fixtures/desktop-transfer.mjs'

const root = await mkdtemp(join(tmpdir(), 'peersky-confirmed-restore-'))

// What the backend does with the identity folder as it starts, in the order
// recoverLinkDeviceStorage does it (checked below), up to the staging that
// is left, which it then removes.
function startAgain () {
  recoverInterruptedRestore(root)
  const confirmed = commitConfirmedRestore(root)
  rmSync(join(root, RESTORE_STAGING_DIR), { recursive: true, force: true })
  return confirmed
}

const OLD_IDENTITY = JSON.stringify({ identityId: 'cleared-phone' })
const NEW_IDENTITY = JSON.stringify({ identityId: 'desktop' })
const CHAT = JSON.stringify({ version: 1, rooms: [{ roomKey: 'ab'.repeat(32), name: 'Family' }] })

function list (path) {
  return readdirSync(path).sort()
}

// A phone just cleared, holding a desktop's transfer staged and checked, as
// receiveTransfer leaves it for the person to compare the code.
async function phoneWithStagedTransfer (t) {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  t.after(() => rm(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'peersky-identity.json'), OLD_IDENTITY)
  writeFileSync(join(root, 'browser-tabs.json'), 'the phone\'s own tabs')

  const keys = createDeviceKeys()
  const nonce = getOrCreatePairingNonce(root)
  const { bytes, manifest } = createDesktopTransfer({
    files: [
      { name: 'peersky-identity.json', data: NEW_IDENTITY },
      { name: 'peerchat-incoming.json', data: CHAT },
      { name: 'tabs.json', data: JSON.stringify({ main: { tabs: [{ url: 'https://example.com/', title: 'Example' }] } }) }
    ],
    targetEncryptionPublicKey: keys.encryption.publicKey.toString('hex'),
    nonce
  })
  const filePath = join(root, 'incoming.transfer')
  writeFileSync(filePath, bytes)
  const stagingPath = join(root, RESTORE_STAGING_DIR)
  const staged = await stageDesktopTransferFile({ filePath, stagingPath, deviceKeys: keys, expectedNonce: nonce })
  rmSync(filePath)
  return {
    stagingPath,
    pending: { kind: 'desktop', stagingPath, names: staged.names, replace: [], channel: staged.channel },
    channel: manifest.identityTransfer.channel
  }
}

function assertFinished (confirmed, channel) {
  assert.equal(readFileSync(join(root, 'peersky-identity.json'), 'utf8'), NEW_IDENTITY)
  assert.equal(readFileSync(join(root, 'peerchat-incoming.json'), 'utf8'), CHAT)
  assert.ok(existsSync(join(root, 'incoming-tabs.json')))
  assert.equal(readFileSync(join(root, 'browser-tabs.json'), 'utf8'), 'the phone\'s own tabs')
  assert.deepEqual(list(root), ['browser-tabs.json', 'incoming-tabs.json', PAIRING_NONCE_FILE, 'peerchat-incoming.json', 'peersky-identity.json'].sort())
  // What finishRestore needs to adopt drives and tell the desktop.
  assert.deepEqual(confirmed, { kind: 'desktop', names: ['incoming-tabs.json', 'peerchat-incoming.json', 'peersky-identity.json'], replace: [], channel })
}

function assertUntouched () {
  assert.equal(readFileSync(join(root, 'peersky-identity.json'), 'utf8'), OLD_IDENTITY)
  assert.equal(readFileSync(join(root, 'browser-tabs.json'), 'utf8'), 'the phone\'s own tabs')
  assert.deepEqual(list(root), ['browser-tabs.json', PAIRING_NONCE_FILE, 'peersky-identity.json'].sort())
}

describe('a restore the person confirmed, with PeerSky closed before it was in place', () => {
  it('is put in place whole on the next start, PeerChat with it', async (t) => {
    const { pending, channel } = await phoneWithStagedTransfer(t)
    markRestoreConfirmed(pending.stagingPath, pending)
    // Killed while the stores were closing: nothing was swapped yet.
    assertFinished(startAgain(), channel)
  })

  it('cut short part way through the swap, is put in place whole, never half', async (t) => {
    const { stagingPath, pending, channel } = await phoneWithStagedTransfer(t)
    markRestoreConfirmed(stagingPath, pending)
    // What commitStagedRestore leaves when killed after its first move.
    const previousPath = join(root, RESTORE_PREVIOUS_DIR)
    mkdirSync(previousPath)
    writeFileSync(join(previousPath, 'journal.json'), JSON.stringify({ incoming: pending.names, existing: ['peersky-identity.json'] }))
    renameSync(join(root, 'peersky-identity.json'), join(previousPath, 'peersky-identity.json'))
    renameSync(join(stagingPath, 'peersky-identity.json'), join(root, 'peersky-identity.json'))
    renameSync(join(stagingPath, 'incoming-tabs.json'), join(root, 'incoming-tabs.json'))

    assertFinished(startAgain(), channel)
  })

  it('never confirmed, is thrown away and the phone is as it was', async (t) => {
    await phoneWithStagedTransfer(t)
    assert.equal(startAgain(), null)
    assertUntouched()
  })

  it('never confirmed and cut short part way, is put back as it was', async (t) => {
    const { stagingPath, pending } = await phoneWithStagedTransfer(t)
    const previousPath = join(root, RESTORE_PREVIOUS_DIR)
    mkdirSync(previousPath)
    writeFileSync(join(previousPath, 'journal.json'), JSON.stringify({ incoming: pending.names, existing: ['peersky-identity.json'] }))
    renameSync(join(root, 'peersky-identity.json'), join(previousPath, 'peersky-identity.json'))
    renameSync(join(stagingPath, 'peersky-identity.json'), join(root, 'peersky-identity.json'))
    renameSync(join(stagingPath, 'peerchat-incoming.json'), join(root, 'peerchat-incoming.json'))

    assert.equal(startAgain(), null)
    assertUntouched()
  })

  it('missing a part of what it staged, is thrown away rather than put in place half', async (t) => {
    const { stagingPath, pending } = await phoneWithStagedTransfer(t)
    markRestoreConfirmed(stagingPath, pending)
    rmSync(join(stagingPath, 'peerchat-incoming.json'))
    assert.equal(startAgain(), null)
    assertUntouched()
  })

  it('takes only names inside the identity folder from the mark', async (t) => {
    const { stagingPath, pending } = await phoneWithStagedTransfer(t)
    for (const names of [['../outside'], ['.peersky-restore-previous'], [42], []]) {
      markRestoreConfirmed(stagingPath, { ...pending, names })
      assert.equal(readConfirmedRestore(stagingPath), null, JSON.stringify(names))
    }
    writeFileSync(join(stagingPath, '.confirmed.json'), '{"kind":"desktop","names":["peersky-ident')
    assert.equal(readConfirmedRestore(stagingPath), null)
  })

  it('is marked before anything closes, and unmarked when the person is told it failed', async () => {
    const source = await readFile(new URL('../../backend/backup/link-device.mjs', import.meta.url), 'utf8')
    const confirm = source.slice(source.indexOf('export function confirmRestore'), source.indexOf('function finishRestore'))
    const mark = confirm.indexOf("if (pending.kind === 'desktop') markRestoreConfirmed(pending.stagingPath, pending)")
    assert.ok(mark > -1)
    assert.ok(mark < confirm.indexOf('await stopOutgoingTransfer()'))
    assert.ok(mark < confirm.indexOf('withStoresClosed('))
    assert.match(confirm, /\} finally \{[\s\S]*?if \(!result\?\.ok\) unmarkRestoreConfirmed\(pending\.stagingPath\)/)
    // Put in place the same way at once and on the next start.
    assert.match(confirm, /const adoption = finishRestore\(storagePath, pending\)/)
    const recover = source.slice(source.indexOf('export function recoverLinkDeviceStorage'), source.indexOf('export function clearOrphanedTransfer'))
    assert.ok(recover.indexOf('recoverInterruptedRestore(storagePath)') < recover.indexOf('commitConfirmedRestore(storagePath)'))
    assert.match(recover, /const confirmed = commitConfirmedRestore\(storagePath\)\s*if \(confirmed\) finishRestore\(storagePath, confirmed\)/)
    assert.ok(recover.indexOf('finishRestore(storagePath, confirmed)') < recover.indexOf('rmSync(join(storagePath, name)'))
  })
})
