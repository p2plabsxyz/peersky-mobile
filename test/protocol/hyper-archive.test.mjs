import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  MAX_HYPER_ARCHIVE_ENTRIES,
  MAX_HYPER_ARCHIVE_QUERY_LENGTH,
  listHyperArchiveItems,
  normalizeHyperArchiveQuery,
  parseHyperArchive,
  recordHyperArchiveItem,
  removeHyperArchiveItems,
  serializeHyperArchive
} from '../../backend/hyper/archive-core.mjs'
import {
  clearHyperArchive,
  listHyperArchive,
  recordHyperArchive,
  removeHyperArchive
} from '../../backend/hyper/archive.mjs'

const DRIVE_A = `hyper://${'a'.repeat(64)}/`
const DRIVE_B = `hyper://${'b'.repeat(64)}/`

test('keeps general Hyper browsing out of the P2P app archive', async () => {
  const fetchSource = await readFile(
    new URL('../../backend/hyper/fetch.mjs', import.meta.url),
    'utf8'
  )

  assert.doesNotMatch(fetchSource, /recordHyperArchive/)
})

test('normalizes, deduplicates, and preserves published ownership', () => {
  let items = recordHyperArchiveItem([], {
    url: `${DRIVE_A}notes.md?secret=value#section`,
    name: 'Notes',
    source: 'published',
    appId: 'hyperdrive'
  }, 10)

  items = recordHyperArchiveItem(items, {
    url: `${DRIVE_A}notes.md`,
    name: 'Remote notes',
    source: 'fetched'
  }, 20)

  assert.deepEqual(items, [{
    url: `${DRIVE_A}notes.md`,
    driveUrl: DRIVE_A,
    name: 'Notes',
    source: 'published',
    appId: 'hyperdrive',
    updatedAt: 20
  }])
})

test('preserves encoded filename characters in archived Hyper URLs', () => {
  const items = [
    ['report%232%3F.pdf', 'report%232%3F.pdf'],
    ['space%20name.txt', 'space%20name.txt'],
    ['caf%C3%A9.txt', 'caf%C3%A9.txt']
  ].map(([input, expected], index) => {
    const [item] = recordHyperArchiveItem([], {
      url: `${DRIVE_A}${input}`,
      source: 'fetched'
    }, index + 1)
    assert.equal(item.url, `${DRIVE_A}${expected}`)
    return item
  })

  assert.deepEqual(items.map((item) => item.name), [
    'report#2?.pdf',
    'space name.txt',
    'café.txt'
  ])
})

test('rejects malformed entries and bounds archive growth', () => {
  assert.deepEqual(parseHyperArchive(JSON.stringify({
    items: [
      { url: 'https://example.com/', source: 'fetched' },
      { url: DRIVE_A, source: 'unknown' },
      { url: DRIVE_B, name: 'bad\u007fname', source: 'fetched', updatedAt: 1 }
    ]
  })), [{
    url: DRIVE_B,
    driveUrl: DRIVE_B,
    name: 'badname',
    source: 'fetched',
    appId: undefined,
    updatedAt: 1
  }])

  let items = []
  for (let index = 0; index < MAX_HYPER_ARCHIVE_ENTRIES + 20; index += 1) {
    items = recordHyperArchiveItem(items, {
      url: `${DRIVE_A}file-${index}.txt`,
      source: 'fetched'
    }, index + 1)
  }
  assert.equal(items.length, MAX_HYPER_ARCHIVE_ENTRIES)
  assert.equal(items[0].name, `file-${MAX_HYPER_ARCHIVE_ENTRIES + 19}.txt`)
})

test('filters, paginates, clamps stale pages, and removes matching entries', () => {
  const items = parseHyperArchive(serializeHyperArchive([
    { url: `${DRIVE_A}one`, name: 'One', source: 'fetched', updatedAt: 3 },
    { url: `${DRIVE_A}two`, name: 'Two', source: 'published', appId: 'p2pmd', updatedAt: 2 },
    { url: `${DRIVE_B}three`, name: 'Three', source: 'fetched', updatedAt: 1 }
  ]))

  const fetched = listHyperArchiveItems(items, { page: 99, pageSize: 1, source: 'fetched' })
  assert.equal(fetched.page, 2)
  assert.equal(fetched.totalPages, 2)
  assert.equal(fetched.items[0].name, 'Three')
  assert.deepEqual(removeHyperArchiveItems(items, { appId: 'p2pmd' }).map((item) => item.name), ['One', 'Three'])
  assert.deepEqual(removeHyperArchiveItems(items, { source: 'fetched' }).map((item) => item.name), ['Two'])
  // The files of a deleted upload go in one write.
  assert.deepEqual(removeHyperArchiveItems(items, { urls: [`${DRIVE_A}one`, `${DRIVE_B}three`, 'not a url'] }).map((item) => item.name), ['Two'])

  const combined = parseHyperArchive(serializeHyperArchive([
    { url: `${DRIVE_A}published`, name: 'P2PMD published', source: 'published', appId: 'p2pmd', updatedAt: 3 },
    { url: `${DRIVE_A}fetched`, name: 'P2PMD fetched', source: 'fetched', appId: 'p2pmd', updatedAt: 2 },
    { url: `${DRIVE_B}fetched`, name: 'Hyperdrive fetched', source: 'fetched', appId: 'hyperdrive', updatedAt: 1 }
  ]))
  assert.deepEqual(
    removeHyperArchiveItems(combined, { appId: 'p2pmd', source: 'fetched' }).map((item) => item.name),
    ['P2PMD published', 'Hyperdrive fetched']
  )
  assert.deepEqual(removeHyperArchiveItems(combined), combined)
})

test('persists archive changes atomically and clears its metadata file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'peersky-hyper-archive-'))
  const storagePath = join(directory, 'hyper-sdk')

  try {
    assert.equal(await recordHyperArchive({ url: DRIVE_A, name: 'First', source: 'fetched' }, storagePath), true)
    assert.equal(await recordHyperArchive({ url: DRIVE_B, name: 'Second', source: 'published' }, storagePath), true)

    const listed = await listHyperArchive({ page: 1, pageSize: 10 }, storagePath)
    assert.deepEqual(listed.items.map((item) => item.name), ['Second', 'First'])

    await removeHyperArchive({ source: 'fetched' }, storagePath)
    assert.deepEqual((await listHyperArchive({}, storagePath)).items.map((item) => item.name), ['Second'])

    await clearHyperArchive(storagePath)
    assert.deepEqual((await listHyperArchive({}, storagePath)).items, [])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('prunes the oldest archive metadata until the snapshot fits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'peersky-hyper-archive-prune-'))
  const storagePath = join(directory, 'hyper-sdk')
  const longPath = 'a'.repeat(270 * 1024)

  try {
    assert.equal(await recordHyperArchive({
      url: `${DRIVE_A}${longPath}`,
      name: 'Old',
      source: 'fetched'
    }, storagePath), true)
    assert.equal(await recordHyperArchive({
      url: `${DRIVE_B}${longPath}`,
      name: 'New',
      source: 'published'
    }, storagePath), true)

    const listed = await listHyperArchive({ pageSize: 10 }, storagePath)
    assert.equal(listed.total, 1)
    assert.equal(listed.items[0].name, 'New')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('warns and preserves the archive when one entry exceeds the size limit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'peersky-hyper-archive-oversized-'))
  const storagePath = join(directory, 'hyper-sdk')
  const warnings = []
  const originalWarn = console.warn
  console.warn = (...values) => warnings.push(values.join(' '))

  try {
    assert.equal(await recordHyperArchive({
      url: `${DRIVE_B}kept.txt`,
      name: 'Kept',
      source: 'published'
    }, storagePath), true)
    assert.equal(await recordHyperArchive({
      url: `${DRIVE_A}${'a'.repeat(520 * 1024)}`,
      name: 'Too large',
      source: 'fetched'
    }, storagePath), false)
    assert.match(warnings.join('\n'), /metadata size limit/)
    const listed = await listHyperArchive({}, storagePath)
    assert.equal(listed.total, 1)
    assert.equal(listed.items[0].name, 'Kept')
  } finally {
    console.warn = originalWarn
    await rm(directory, { recursive: true, force: true })
  }
})

// Paging alone stops being useful once the archive is long: what you are
// looking for is on a page you would have to walk to.
const searchable = [
  { url: `hyper://${'a'.repeat(52)}/`, name: 'Holiday photos', source: 'published', updatedAt: 3 },
  { url: `hyper://${'b'.repeat(52)}/`, name: 'Notes', source: 'fetched', updatedAt: 2 },
  { url: `hyper://${'c'.repeat(52)}/`, name: 'holiday plan.md', source: 'fetched', updatedAt: 1 }
]

test('search matches a name whatever the case', () => {
  const found = listHyperArchiveItems(searchable, { query: 'HOLIDAY', pageSize: 10 })
  assert.deepEqual(found.items.map((item) => item.name), ['Holiday photos', 'holiday plan.md'])
  assert.equal(found.total, 2)
  assert.equal(found.query, 'holiday')
})

test('search matches an address, which is what gets pasted in', () => {
  const found = listHyperArchiveItems(searchable, { query: 'b'.repeat(52), pageSize: 10 })
  assert.deepEqual(found.items.map((item) => item.name), ['Notes'])
})

test('search runs before paging, so a match on the last page is still found', () => {
  const found = listHyperArchiveItems(searchable, { query: 'holiday', page: 1, pageSize: 1 })
  assert.deepEqual(found.items.map((item) => item.name), ['Holiday photos'])
  assert.equal(found.totalPages, 2)
  assert.equal(found.total, 2)
})

test('search and the source filter narrow together', () => {
  const found = listHyperArchiveItems(searchable, { query: 'holiday', source: 'fetched', pageSize: 10 })
  assert.deepEqual(found.items.map((item) => item.name), ['holiday plan.md'])
})

test('no search leaves the list alone', () => {
  const all = listHyperArchiveItems(searchable, { pageSize: 10 })
  assert.equal(all.total, searchable.length)
  assert.equal(all.query, '')
})

test('a search that matches nothing is an empty page, not page one of everything', () => {
  const none = listHyperArchiveItems(searchable, { query: 'nothing here', pageSize: 10 })
  assert.deepEqual(none.items, [])
  assert.equal(none.total, 0)
  assert.equal(none.totalPages, 1)
})

test('a pasted wall of text is bounded before it is used', () => {
  const long = 'x'.repeat(MAX_HYPER_ARCHIVE_QUERY_LENGTH + 50)
  assert.equal(normalizeHyperArchiveQuery(long).length, MAX_HYPER_ARCHIVE_QUERY_LENGTH)
  assert.equal(normalizeHyperArchiveQuery('  Mixed Case  '), 'mixed case')
  assert.equal(normalizeHyperArchiveQuery(null), '')
})

// Settings, P2P Data could only clear the archive by app or source. Each entry
// now has its own remove button, which takes that one address off.
test('removes one entry by its address, and nothing for an address it does not hold', async () => {
  const items = parseHyperArchive(serializeHyperArchive([
    { url: `${DRIVE_A}one`, name: 'One', source: 'fetched', updatedAt: 3 },
    { url: `${DRIVE_A}two%20words`, name: 'Two', source: 'published', appId: 'p2pmd', updatedAt: 2 },
    { url: `${DRIVE_B}three`, name: 'Three', source: 'fetched', updatedAt: 1 }
  ]))
  assert.deepEqual(removeHyperArchiveItems(items, { url: `${DRIVE_A}two%20words` }).map((item) => item.name), ['One', 'Three'])
  assert.deepEqual(removeHyperArchiveItems(items, { url: `${DRIVE_B}missing` }), items)
  // Not an address at all removes nothing, rather than everything.
  for (const url of ['', 'https://example.com/', 'hyper://', null]) {
    assert.deepEqual(removeHyperArchiveItems(items, { url }), items, String(url))
  }

  const directory = await mkdtemp(join(tmpdir(), 'peersky-hyper-archive-one-'))
  const storagePath = join(directory, 'hyper-sdk')
  try {
    await recordHyperArchive({ url: `${DRIVE_A}keep.txt`, name: 'Keep', source: 'published' }, storagePath)
    await recordHyperArchive({ url: `${DRIVE_B}go.txt`, name: 'Go', source: 'fetched' }, storagePath)
    assert.equal(await removeHyperArchive({ url: `${DRIVE_B}go.txt` }, storagePath), true)
    assert.deepEqual((await listHyperArchive({}, storagePath)).items.map((item) => item.name), ['Keep'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
