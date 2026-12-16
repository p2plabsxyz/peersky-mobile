import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  MAX_HYPER_OFFLINE_ENTRIES,
  MAX_HYPER_OFFLINE_REMOVED,
  parseHyperOfflineManifest,
  parseRemovedHyperOfflineItems,
  recordRemovedHyperOfflineItem,
  recordWantedHyperOfflineItem,
  removeWantedHyperOfflineItem,
  serializeHyperOfflineManifest
} from '../../backend/hyper/offline-core.mjs'
import {
  addWantedHyperOfflineItem,
  clearWantedHyperOfflineItems,
  listRemovedHyperOfflineItems,
  listWantedHyperOfflineItems,
  removeWantedHyperOfflineItem as removePersistedHyperOfflineItem
} from '../../backend/hyper/offline-manifest.mjs'

const DRIVE_A = 'a'.repeat(64)
const DRIVE_B = 'b'.repeat(64)

test('normalizes and deduplicates wanted offline folders', () => {
  let items = recordWantedHyperOfflineItem([], {
    driveKey: DRIVE_A.toUpperCase(),
    path: '/docs'
  }, 10)

  items = recordWantedHyperOfflineItem(items, {
    driveKey: DRIVE_A,
    path: '/docs/'
  }, 20)

  assert.deepEqual(items, [{
    driveKey: DRIVE_A,
    path: '/docs/',
    wantedAt: 20
  }])
})

test('rejects malformed keys and unsafe paths', () => {
  const parsed = parseHyperOfflineManifest(JSON.stringify({
    items: [
      { driveKey: 'invalid', path: '/', wantedAt: 1 },
      { driveKey: DRIVE_A, path: '/../private/', wantedAt: 2 },
      { driveKey: DRIVE_A, path: '/docs/?query=yes', wantedAt: 3 },
      { driveKey: DRIVE_B, path: '/safe/./folder', wantedAt: 4 }
    ]
  }))

  assert.deepEqual(parsed, [{
    driveKey: DRIVE_B,
    path: '/safe/folder/',
    wantedAt: 4
  }])
})

test('bounds manifest growth and removes one exact folder', () => {
  let items = []
  for (let index = 0; index < MAX_HYPER_OFFLINE_ENTRIES + 20; index += 1) {
    items = recordWantedHyperOfflineItem(items, {
      driveKey: DRIVE_A,
      path: `/folder-${index}/`
    }, index + 1)
  }

  assert.equal(items.length, MAX_HYPER_OFFLINE_ENTRIES)
  assert.equal(items[0].path, `/folder-${MAX_HYPER_OFFLINE_ENTRIES + 19}/`)
  assert.equal(
    removeWantedHyperOfflineItem(items, {
      driveKey: DRIVE_A,
      path: items[0].path
    }).length,
    MAX_HYPER_OFFLINE_ENTRIES - 1
  )
})

test('round trips a normalized manifest', () => {
  const serialized = serializeHyperOfflineManifest([
    { driveKey: DRIVE_A, path: '/', wantedAt: 1 },
    { driveKey: DRIVE_A, path: '/', wantedAt: 2 },
    { driveKey: DRIVE_B, path: '/media', wantedAt: 3 }
  ])

  assert.deepEqual(parseHyperOfflineManifest(serialized), [
    { driveKey: DRIVE_A, path: '/', wantedAt: 1 },
    { driveKey: DRIVE_B, path: '/media/', wantedAt: 3 }
  ])
})

test('persists wanted folders atomically and clears them', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'peersky-hyper-offline-'))
  const storagePath = join(directory, 'hyper-sdk')

  try {
    assert.equal(await addWantedHyperOfflineItem({
      driveKey: 'invalid',
      path: '/docs/'
    }, storagePath), false)
    assert.equal(await addWantedHyperOfflineItem({
      driveKey: DRIVE_A,
      path: '/docs/'
    }, storagePath), true)
    assert.equal(await addWantedHyperOfflineItem({
      driveKey: DRIVE_B,
      path: '/media/'
    }, storagePath), true)

    assert.deepEqual(
      (await listWantedHyperOfflineItems(storagePath)).map((item) => item.path),
      ['/media/', '/docs/']
    )

    assert.equal(await removePersistedHyperOfflineItem({
      driveKey: DRIVE_A,
      path: '/docs/'
    }, storagePath), true)
    assert.deepEqual(
      (await listWantedHyperOfflineItems(storagePath)).map((item) => item.path),
      ['/media/']
    )

    assert.equal(await clearWantedHyperOfflineItems(storagePath), true)
    assert.deepEqual(await listWantedHyperOfflineItems(storagePath), [])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

// PeerTunes dropped every song of a kept folder the phone did not list as it
// opened, so a library emptied after a restart. It now drops the songs of a
// folder only when the person removed it, which is remembered here.
test('remembers the folders removed on purpose until they are kept again', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'peersky-hyper-offline-'))
  const storagePath = join(directory, 'hyper-sdk')
  const docs = { driveKey: DRIVE_A, path: '/just again/' }
  const media = { driveKey: DRIVE_B, path: '/media/' }

  try {
    assert.deepEqual(await listRemovedHyperOfflineItems(storagePath), [])
    await addWantedHyperOfflineItem(docs, storagePath)
    await addWantedHyperOfflineItem(media, storagePath)
    // A file from before this kept only what was wanted, and still reads.
    assert.deepEqual(Object.keys(JSON.parse(await readFile(`${storagePath}-offline.json`, 'utf8'))), ['items'])

    assert.equal(await removePersistedHyperOfflineItem(docs, storagePath), true)
    const removed = await listRemovedHyperOfflineItems(storagePath)
    assert.deepEqual(removed.map(({ driveKey, path }) => ({ driveKey, path })), [docs])
    assert.ok(removed[0].removedAt > 0)
    assert.deepEqual((await listWantedHyperOfflineItems(storagePath)).map((item) => item.path), ['/media/'])

    // Kept again, it is no longer a removed folder.
    await addWantedHyperOfflineItem({ ...docs, path: '/just again' }, storagePath)
    assert.deepEqual(await listRemovedHyperOfflineItems(storagePath), [])

    assert.equal(await clearWantedHyperOfflineItems(storagePath), true)
    assert.deepEqual(await listRemovedHyperOfflineItems(storagePath), [])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('keeps the removed list bounded and never at the cost of a kept folder', async () => {
  let removed = []
  for (let index = 0; index < MAX_HYPER_OFFLINE_REMOVED + 20; index += 1) {
    removed = recordRemovedHyperOfflineItem(removed, { driveKey: DRIVE_A, path: `/f${index}/` }, index + 1)
  }
  assert.equal(removed.length, MAX_HYPER_OFFLINE_REMOVED)
  assert.equal(removed[0].path, `/f${MAX_HYPER_OFFLINE_REMOVED + 19}/`)
  assert.deepEqual(parseRemovedHyperOfflineItems(serializeHyperOfflineManifest([], removed)), removed)
  assert.deepEqual(parseRemovedHyperOfflineItems('{"removed":[{"driveKey":"bad","path":"/"}]}'), [])
  assert.deepEqual(parseRemovedHyperOfflineItems('not json'), [])

  // A file near its size limit drops the oldest removals to fit a new keep.
  const directory = await mkdtemp(join(tmpdir(), 'peersky-hyper-offline-'))
  const storagePath = join(directory, 'hyper-sdk')
  try {
    const long = (index) => `/${String(index).padStart(3, '0')}${'x'.repeat(500)}/`
    const items = []
    const gone = []
    const newest = { driveKey: DRIVE_B, path: `/${'n'.repeat(1500)}/` }
    // As full as it gets while the newest keep would still not fit.
    while (serializeHyperOfflineManifest(items, gone).length + 1600 < 64 * 1024) {
      items.push({ driveKey: DRIVE_A, path: long(items.length), wantedAt: 1 })
      gone.push({ driveKey: DRIVE_B, path: long(gone.length), removedAt: 1 })
    }
    await writeFile(`${storagePath}-offline.json`, serializeHyperOfflineManifest(items, gone))
    assert.equal((await listRemovedHyperOfflineItems(storagePath)).length, gone.length)
    assert.equal(await addWantedHyperOfflineItem(newest, storagePath), true)
    assert.equal((await listWantedHyperOfflineItems(storagePath)).length, items.length + 1)
    const left = await listRemovedHyperOfflineItems(storagePath)
    assert.ok(left.length < gone.length && left.length > 0, `${left.length} of ${gone.length} left`)
    assert.equal(left[0].path, gone[0].path)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
