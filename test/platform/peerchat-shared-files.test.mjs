import assert from 'node:assert/strict'
import test from 'node:test'

import {
  cleanSharedFileName,
  describeSharedLeftOut,
  isShareInboxUrl,
  isSharedPicture,
  isSharedVideo,
  MAX_SHARED_BATCH_BYTES,
  MAX_SHARED_FILE_BYTES,
  MAX_SHARED_FILES,
  MAX_SHARED_NAME_LENGTH,
  mergeSharedBatches,
  sharedMediaChecks,
  normalizeSharedBatch,
  sendSharedFiles,
  sharedSendDelay,
  shareTargets
} from '../../app/peerchat/shared-files.mjs'
import { MAX_UPLOAD_BATCH } from '../../app/media/media-moderation.mjs'
import { normalizePickedLocalFile } from '../../backend/hyper/local-file.mjs'

// Files another app shared to PeerSky, checked on their way to PeerChat's
// send screen, and how they are sent from it.

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const OTHER_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
const IOS = `file:///var/mobile/Containers/Data/Application/X/Library/Caches/peersky-share/${ID}`
const ANDROID = `file:///data/user/0/xyz.p2plabs.peersky/cache/peersky-share/${ID}`
const char = (point) => String.fromCodePoint(point)

test('only the link the share extension and the share activity open counts', () => {
  assert.equal(isShareInboxUrl('peersky://share-inbox'), true)
  assert.equal(isShareInboxUrl('peersky://share-inbox/'), true)
  assert.equal(isShareInboxUrl('PEERSKY://share-inbox'), true)
  assert.equal(isShareInboxUrl('peersky://share-inbox?file=/etc/passwd'), false)
  assert.equal(isShareInboxUrl('peersky://p2p/peerchat/'), false)
  assert.equal(isShareInboxUrl(null), false)
})

test('a shared name keeps only its last part, with nothing hidden in it', () => {
  assert.equal(cleanSharedFileName('../../etc/passwd'), 'passwd')
  assert.equal(cleanSharedFileName('C:\\Users\\sam\\photo.jpg'), 'photo.jpg')
  assert.equal(cleanSharedFileName('folder/report.pdf/'), 'report.pdf')
  assert.equal(cleanSharedFileName('..'), '')
  assert.equal(cleanSharedFileName('.hidden'), 'hidden')
  assert.equal(cleanSharedFileName('  Trip \t notes.pdf  '), 'Trip notes.pdf')
  assert.equal(cleanSharedFileName('a:b?.pdf'), 'a_b_.pdf')
  assert.equal(cleanSharedFileName(`a${char(0)}b${char(7)}.txt`), 'ab.txt')
  // Text turned around makes "invoice[RLO]fdp.exe" read as "invoiceexe.pdf".
  assert.equal(cleanSharedFileName(`invoice${char(0x202e)}fdp.exe`), 'invoicefdp.exe')
  assert.equal(cleanSharedFileName(`x${char(0x200b)}y${char(0x2066)}z${char(0xfeff)}.png`), 'xyz.png')
  assert.equal(cleanSharedFileName(42), '')
  assert.equal(cleanSharedFileName(undefined), '')
  // Composed as one, so a name reads the same whichever way it came.
  assert.equal(cleanSharedFileName('Cafe' + char(0x301) + '.jpg'), 'Caf' + char(0xe9) + '.jpg')
})

test('a long name is cut short and keeps its extension', () => {
  const long = cleanSharedFileName('a'.repeat(300) + '.pdf')
  assert.equal(Array.from(long).length, MAX_SHARED_NAME_LENGTH)
  assert.ok(long.endsWith('.pdf'))
  const strange = cleanSharedFileName('b'.repeat(300) + '.' + 'c'.repeat(40))
  assert.equal(Array.from(strange).length, MAX_SHARED_NAME_LENGTH)
  // Characters are not cut in half.
  const emoji = cleanSharedFileName(char(0x1f600).repeat(200) + '.png')
  assert.equal(Array.from(emoji).length, MAX_SHARED_NAME_LENGTH)
  assert.ok(emoji.endsWith('.png'))
})

test('a batch is taken only as the inbox module hands it over', () => {
  const batch = normalizeSharedBatch({
    id: ID,
    files: [
      { uri: `${IOS}/0-Report.pdf`, name: 'Report.pdf', size: 1200, mimeType: 'application/pdf' },
      { uri: `${ANDROID}/1-IMG_0001.jpg`, name: '../IMG_0001.jpg', size: 50, mimeType: 'IMAGE/JPEG' },
      { uri: `${IOS}/2-x`, name: '', size: 1, mimeType: 'text/html; charset=utf-8' }
    ],
    skipped: 2,
    tooBig: 1,
    failed: 0
  })
  assert.deepEqual(batch, {
    ids: [ID],
    files: [
      { uri: `${IOS}/0-Report.pdf`, name: 'Report.pdf', size: 1200, mimeType: 'application/pdf' },
      { uri: `${ANDROID}/1-IMG_0001.jpg`, name: 'IMG_0001.jpg', size: 50, mimeType: 'image/jpeg' },
      { uri: `${IOS}/2-x`, name: 'file', size: 1, mimeType: '' }
    ],
    skipped: 2,
    tooBig: 1,
    failed: 0
  })
  // And the backend reads those copies.
  for (const file of batch.files) assert.ok(normalizePickedLocalFile(file.uri, file.size), file.uri)
})

test('a file outside the batch\'s own folder is never taken', () => {
  const refused = [
    'content://com.android.providers.media.documents/document/image%3A1',
    `file:///data/user/0/xyz.p2plabs.peersky/files/${ID}/keys.json`,
    `${ANDROID}/../../files/keys.json`,
    `${ANDROID}/%2E%2E/keys.json`,
    `${ANDROID}/sub/0-a.pdf`,
    `${ANDROID}/`,
    `file:///data/user/0/xyz.p2plabs.peersky/cache/peersky-share/${OTHER_ID}/0-a.pdf`,
    `file:///data/user/0/xyz.p2plabs.peersky/cache/peersky-upload/${ID}/0-a.pdf`,
    `file://host/cache/peersky-share/${ID}/0-a.pdf`,
    `${ANDROID}/0-a.pdf?x=1`,
    `${ANDROID}/0-a.pdf#x`,
    `${ANDROID}/0-a%00.pdf`,
    `${ANDROID}/${'a'.repeat(5000)}.pdf`,
    42
  ]
  const batch = normalizeSharedBatch({ id: ID, files: refused.map((uri) => ({ uri, name: 'a.pdf', size: 10 })) })
  assert.deepEqual(batch.files, [])
  assert.equal(batch.failed, refused.length)
})

test('sizes and counts come from the copies, within the limits', () => {
  const file = (index, size) => ({ uri: `${ANDROID}/${index}-f.bin`, name: 'f.bin', size })
  const bad = normalizeSharedBatch({ id: ID, files: [file(0, 0), file(1, -5), file(2, 1.5), file(3, '10'), file(4, MAX_SHARED_FILE_BYTES + 1)] })
  assert.equal(bad.files.length, 0)
  assert.equal(bad.failed, 4)
  assert.equal(bad.tooBig, 1)

  const big = normalizeSharedBatch({ id: ID, files: [file(0, MAX_SHARED_FILE_BYTES), file(1, MAX_SHARED_FILE_BYTES), file(2, 1)] })
  assert.equal(big.files.length, 2)
  assert.equal(big.tooBig, 1)
  assert.ok(big.files.reduce((total, item) => total + item.size, 0) <= MAX_SHARED_BATCH_BYTES)

  const many = normalizeSharedBatch({ id: ID, files: Array.from({ length: 25 }, (_, index) => file(index, 1)) })
  assert.equal(MAX_SHARED_FILES, MAX_UPLOAD_BATCH)
  assert.equal(many.files.length, MAX_SHARED_FILES)
  assert.equal(many.skipped, 15)

  const counts = normalizeSharedBatch({ id: ID, files: [], skipped: -3, tooBig: 1e9, failed: 'x' })
  assert.deepEqual([counts.skipped, counts.tooBig, counts.failed], [0, 1000, 0])
})

test('anything that is not a batch is nothing', () => {
  assert.equal(normalizeSharedBatch(null), null)
  assert.equal(normalizeSharedBatch([]), null)
  assert.equal(normalizeSharedBatch({ id: '../x', files: [] }), null)
  assert.equal(normalizeSharedBatch({ id: ID.toUpperCase(), files: [] }), null)
  assert.deepEqual(normalizeSharedBatch({ id: ID }), { ids: [ID], files: [], skipped: 0, tooBig: 0, failed: 0 })
})

test('two shares before PeerSky came to the front go as one, up to the limits', () => {
  const file = (id, index) => ({ uri: `file:///c/cache/peersky-share/${id}/${index}-f`, name: `f${index}`, size: 1, mimeType: '' })
  const first = normalizeSharedBatch({ id: ID, files: Array.from({ length: 6 }, (_, index) => file(ID, index)), failed: 1 })
  const second = normalizeSharedBatch({ id: OTHER_ID, files: Array.from({ length: 6 }, (_, index) => file(OTHER_ID, index)), tooBig: 1 })
  const merged = mergeSharedBatches([first, null, second])
  assert.deepEqual(merged.ids, [ID, OTHER_ID])
  assert.equal(merged.files.length, MAX_SHARED_FILES)
  assert.deepEqual([merged.skipped, merged.tooBig, merged.failed], [2, 1, 1])
  assert.equal(mergeSharedBatches([]), null)
  assert.equal(mergeSharedBatches([null]), null)
})

test('what was left out of a share is said', () => {
  assert.deepEqual(describeSharedLeftOut({ skipped: 0, tooBig: 0, failed: 0 }), [])
  assert.deepEqual(describeSharedLeftOut({ skipped: 3, tooBig: 1, failed: 2 }), [
    '3 files were left out. PeerChat sends up to 10 at a time.',
    '1 file is too big to send. A file can be up to 4 GB.',
    '2 files could not be read.'
  ])
  assert.deepEqual(describeSharedLeftOut(null), [])
})

test('a share goes to the chats whose message box is open', () => {
  const rooms = [
    { roomKey: 'a', name: 'Room', isDM: false },
    { roomKey: 'b', name: 'Waiting', isDM: true, pendingAcceptance: true },
    { roomKey: 'c', name: 'Declined', isDM: true, rejected: true },
    { roomKey: 'd', name: 'Removed', isDM: false, removedByCreator: true },
    { roomKey: 'e', name: 'Blocked me', isDM: true, blockedByPeer: true },
    { roomKey: 'f', name: 'Left', isDM: true, leftByPeer: true },
    { roomKey: 'g', name: 'I blocked', isDM: true, dmWith: 'peer-g' },
    { roomKey: 'h', name: 'Friend', isDM: true, dmWith: 'peer-h' },
    null
  ]
  assert.deepEqual(shareTargets(rooms, ['peer-g']).map((room) => room.roomKey), ['a', 'h'])
  assert.deepEqual(shareTargets(null), [])
})

test('pictures are screened when a group is among the chats, as a picked one is', () => {
  const both = { explicit: true, graphic: true }
  assert.equal(sharedMediaChecks([{ isDM: true }, { isDM: true }]), null)
  assert.deepEqual(sharedMediaChecks([{ isDM: true }, { isDM: false }]), both)
  assert.equal(sharedMediaChecks([]), null)
  assert.equal(sharedMediaChecks([null]), null)
})

test('a share runs each picture check any group among the chats keeps on', () => {
  const group = (moderation) => ({ isDM: false, moderation })
  const noExplicit = group({ explicitMediaFilter: false })
  const noGraphic = group({ graphicMediaFilter: false })
  const neither = group({ explicitMediaFilter: false, graphicMediaFilter: false })
  assert.deepEqual(sharedMediaChecks([noExplicit]), { explicit: false, graphic: true })
  assert.deepEqual(sharedMediaChecks([noExplicit, noGraphic]), { explicit: true, graphic: true })
  assert.equal(sharedMediaChecks([neither, { isDM: true }]), null)
  assert.deepEqual(sharedMediaChecks([neither, noGraphic]), { explicit: true, graphic: false })
})

test('pictures get a thumbnail and videos a mark of their own', () => {
  assert.equal(isSharedPicture({ name: 'a.heic', mimeType: 'image/heic' }), true)
  assert.equal(isSharedPicture({ name: 'a.svg', mimeType: 'image/svg+xml' }), false)
  assert.equal(isSharedPicture({ name: 'a.PNG', mimeType: '' }), true)
  assert.equal(isSharedPicture({ name: 'a.pdf', mimeType: 'application/pdf' }), false)
  assert.equal(isSharedVideo({ name: 'a.mov', mimeType: 'video/quicktime' }), true)
  assert.equal(isSharedVideo({ name: 'a.mp4', mimeType: '' }), true)
  assert.equal(isSharedVideo({ name: 'a.mp3', mimeType: 'audio/mpeg' }), false)
})

test('a chat waits out its spam limit between files', () => {
  assert.equal(sharedSendDelay(undefined, 1000, 1250), 0)
  assert.equal(sharedSendDelay(1000, 1000, 1250), 1250)
  assert.equal(sharedSendDelay(1000, 1900, 1250), 350)
  assert.equal(sharedSendDelay(1000, 5000, 1250), 0)
  assert.equal(sharedSendDelay(1000, 1000, 0), 0)
})

function fakeClock () {
  let time = 0
  const waits = []
  return {
    now: () => time,
    sleep: async (ms) => {
      waits.push(ms)
      time += ms
    },
    pass: (ms) => { time += ms },
    waits
  }
}

test('every file goes to every chat, file by file, a moment apart in each chat', async () => {
  const clock = fakeClock()
  const sent = []
  const progress = []
  const result = await sendSharedFiles({
    files: [{ name: 'a' }, { name: 'b' }],
    targets: [{ roomKey: 'r1' }, { roomKey: 'r2' }],
    send: async (file, target) => {
      sent.push(`${file.name}>${target.roomKey}@${clock.now()}`)
      clock.pass(100)
    },
    gapFor: () => 1250,
    sleep: clock.sleep,
    now: clock.now,
    onProgress: ({ number, total }) => progress.push(`${number}/${total}`)
  })
  assert.deepEqual(sent, ['a>r1@0', 'a>r2@100', 'b>r1@1350', 'b>r2@1450'])
  // b to r1 waited for a to r1 to be 1250 ms behind it, and r2 had by then.
  assert.deepEqual(clock.waits, [1150])
  assert.deepEqual(progress, ['1/4', '2/4', '3/4', '4/4'])
  assert.deepEqual({ sent: result.sent, failed: [...result.failed.keys()], cancelled: result.cancelled }, { sent: 4, failed: [], cancelled: false })
})

test('a chat that refuses a file gets no more, and the others go on', async () => {
  const clock = fakeClock()
  const sent = []
  const refusal = new Error('Message blocked: too fast')
  const result = await sendSharedFiles({
    files: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
    targets: [{ roomKey: 'r1' }, { roomKey: 'r2' }],
    send: async (file, target) => {
      if (file.name === 'b' && target.roomKey === 'r1') throw refusal
      sent.push(`${file.name}>${target.roomKey}`)
    },
    gapFor: () => 0,
    sleep: clock.sleep,
    now: clock.now
  })
  assert.deepEqual(sent, ['a>r1', 'a>r2', 'b>r2', 'c>r2'])
  assert.equal(result.sent, 4)
  assert.equal(result.failed.get('r1'), refusal)
})

test('cancel stops after the file going, and nothing more is sent', async () => {
  const clock = fakeClock()
  const sent = []
  let stop = false
  const result = await sendSharedFiles({
    files: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
    targets: [{ roomKey: 'r1' }],
    send: async (file) => {
      sent.push(file.name)
      if (file.name === 'a') stop = true
    },
    gapFor: () => 1000,
    sleep: clock.sleep,
    now: clock.now,
    isCancelled: () => stop
  })
  assert.deepEqual(sent, ['a'])
  assert.equal(result.cancelled, true)
  assert.equal(result.sent, 1)
})
