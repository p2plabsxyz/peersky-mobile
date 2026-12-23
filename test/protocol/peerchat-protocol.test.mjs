import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import b4a from 'b4a'

import {
  decryptPeerChatMessage,
  derivePeerChatTopic,
  encryptPeerChatMessage,
  getSharedPeerChatRooms,
  isPeerChatReactionEmoji,
  MAX_PEERCHAT_MESSAGE_BYTES,
  normalizePeerChatAvatar,
  normalizePeerChatAttachment,
  normalizePeerChatBio,
  normalizePeerChatLink,
  normalizePeerChatMessage,
  normalizePeerChatProfileName,
  normalizePeerChatReaction,
  normalizePeerChatReply,
  normalizePeerChatRoomKey,
  normalizePeerChatRoomName,
  normalizePeerChatTimestamp,
  peerChatTopicHex,
  PEERCHAT_PROTOCOL
} from '../../backend/peerchat/protocol.mjs'

const ROOM_KEY = 'ab'.repeat(32)

test('PeerChat uses the desktop transport protocol and validates public inputs', () => {
  // Version 2 proves rooms instead of handing over their keys; the desktop
  // speaks the same, and a build on version 1 never opens a channel with it.
  assert.equal(PEERCHAT_PROTOCOL, 'peersky-chat/2')
  assert.equal(normalizePeerChatRoomKey(ROOM_KEY.toUpperCase()), ROOM_KEY)
  assert.equal(normalizePeerChatRoomKey('not-a-room'), '')
  assert.equal(normalizePeerChatProfileName('  Alice   Mobile  '), 'Alice Mobile')
  assert.equal(normalizePeerChatProfileName('Alice_'), '')
  assert.equal(normalizePeerChatMessage('  hello  '), 'hello')
  assert.equal(normalizePeerChatMessage('a'.repeat(MAX_PEERCHAT_MESSAGE_BYTES)).length, MAX_PEERCHAT_MESSAGE_BYTES)
  assert.equal(normalizePeerChatMessage('😀'.repeat(MAX_PEERCHAT_MESSAGE_BYTES / 2)), '')
  assert.equal(normalizePeerChatRoomName('Safe\u0000\u202E Room'), 'Safe Room')
  assert.equal(normalizePeerChatTimestamp(Number.MAX_VALUE, 1000), 1000)
})

test('PeerChat bounds and sanitizes desktop-compatible reply metadata', () => {
  assert.deepEqual(normalizePeerChatReply({
    id: ` ${'a'.repeat(70)} `,
    sender: 'desktop\u202E-peer',
    sn: 'Alice Desktop',
    text: ` ${'😀'.repeat(205)} `
  }), {
    id: 'a'.repeat(64),
    sender: 'desktop-peer',
    sn: 'Alice Desktop',
    text: '😀'.repeat(200)
  })
  assert.equal(normalizePeerChatReply({ id: '', sender: 'desktop', text: 'hello' }), null)
  assert.equal(normalizePeerChatReply('not-an-object'), null)
})

test('PeerChat bounds desktop-compatible reaction events and preserves removals', () => {
  assert.deepEqual(normalizePeerChatReaction({
    id: 'reaction-id',
    msgId: ` ${'m'.repeat(70)} `,
    emoji: '🔥',
    sender: 'desktop\u202E-peer',
    sn: 'Desktop',
    ts: 1000
  }), {
    type: 'reaction',
    id: 'reaction-id',
    msgId: 'm'.repeat(64),
    emoji: '🔥',
    sender: 'desktop-peer',
    sn: 'Desktop',
    ts: 1000
  })
  assert.equal(normalizePeerChatReaction({
    id: 'remove-id',
    msgId: 'message-id',
    emoji: '',
    sender: 'desktop',
    ts: 1000
  })?.emoji, '')
  assert.equal(normalizePeerChatReaction({
    id: 'bad-id',
    msgId: '',
    emoji: '👍',
    sender: 'desktop'
  }), null)
})

test('a reaction is exactly one emoji, as on the desktop', () => {
  const react = (emoji) => normalizePeerChatReaction({ id: 'r', msgId: 'm', emoji, sender: 'desktop', ts: 1000 })?.emoji
  // Skin tones, joined people, flags, keycaps, tag flags and the newest.
  for (const emoji of ['👍', '❤️', '👍🏽', '🏳️‍🌈', '🇮🇳', '1️⃣', '👨‍👩‍👧‍👦', '🏴󠁧󠁢󠁳󠁣󠁴󠁿', '👩🏻‍❤️‍💋‍👨🏼', '🫟', '🙂‍↔️']) {
    assert.equal(react(emoji), emoji, emoji)
    assert.equal(isPeerChatReactionEmoji(emoji), true, emoji)
  }
  // Two, text, emoji with text, half a flag, a bare heart without its
  // emoji form, and something longer than any emoji.
  for (const value of ['🔥'.repeat(12), '👍👍', 'a', 'ok', '😀a', ' 👍', '🇦', '#', '❤', '<b>', 'x'.repeat(40), null, 5]) {
    assert.equal(react(value), undefined, String(value))
    assert.equal(isPeerChatReactionEmoji(value), false, String(value))
  }
})

test('PeerChat accepts only bounded Hyperdrive attachment metadata', () => {
  const url = `hyper://${'a'.repeat(52)}/shared/report.pdf`
  assert.deepEqual(normalizePeerChatAttachment({
    message: url,
    fileName: 'report.pdf',
    fileSize: 1024,
    fileEnc: true
  }), {
    fileName: 'report.pdf',
    fileSize: 1024,
    fileEnc: true
  })
  assert.equal(normalizePeerChatAttachment({
    message: 'https://example.com/report.pdf',
    fileName: 'report.pdf',
    fileSize: 1024
  }), null)
  assert.equal(normalizePeerChatAttachment({
    message: url,
    fileName: '',
    fileSize: 1024
  }), null)
  assert.deepEqual(normalizePeerChatAttachment({
    message: url,
    fileName: `safe\u202E${'x'.repeat(220)}`,
    fileSize: -1,
    fileEnc: false
  }), {
    fileName: `safe${'x'.repeat(196)}`
  })
})

test('PeerChat sanitizes bounded profile and room metadata', () => {
  assert.equal(normalizePeerChatBio(` About\u202E me ${'x'.repeat(400)}`).length, 300)
  assert.equal(normalizePeerChatLink(' https://example.com/about '), 'https://example.com/about')
  assert.equal(normalizePeerChatLink('javascript:alert(1)'), '')
  assert.equal(normalizePeerChatLink('https://user:secret@example.com/'), '')
  assert.equal(normalizePeerChatAvatar('data:image/png;base64,YQ=='), 'data:image/png;base64,YQ==')
  assert.equal(normalizePeerChatAvatar('data:text/html;base64,YQ=='), null)
})

// A direct-message key used to be sha256 of the two peer ids. Those are public,
// so anybody who knew both could derive it and read the conversation. There is
// no derivation left: a key is minted and handed over on the connection.
test('PeerChat has no way to compute a direct-message key from public ids', async () => {
  const protocol = await import('../../backend/peerchat/protocol.mjs')
  assert.equal(protocol.derivePeerChatDirectRoomKey, undefined)

  const source = await readFile(new URL('../../backend/peerchat/protocol.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /:dm:/)
})

test('PeerChat AES-GCM payloads use the separated desktop message-key derivation', () => {
  const encrypted = encryptPeerChatMessage('hello desktop', ROOM_KEY)
  const derivedKey = createHash('sha256').update(`peersky-chat:key:${ROOM_KEY}`).digest()
  const decipher = createDecipheriv(
    'aes-256-gcm',
    derivedKey,
    b4a.from(encrypted.iv, 'hex')
  )
  decipher.setAuthTag(b4a.from(encrypted.tag, 'hex'))
  const independentlyDecrypted = decipher.update(encrypted.ct, 'hex', 'utf8') + decipher.final('utf8')

  assert.equal(independentlyDecrypted, 'hello desktop')
  assert.equal(decryptPeerChatMessage(encrypted, ROOM_KEY), 'hello desktop')
})

test('PeerChat rejects tampered encrypted messages', () => {
  const encrypted = encryptPeerChatMessage('untampered message', ROOM_KEY)
  const replacement = encrypted.ct[0] === '0' ? '1' : '0'

  assert.throws(
    () => decryptPeerChatMessage({ ...encrypted, ct: `${replacement}${encrypted.ct.slice(1)}` }, ROOM_KEY),
    /authenticate data/
  )
})

test('PeerChat room keys cannot decrypt messages from another room', () => {
  const encrypted = encryptPeerChatMessage('room A message', ROOM_KEY)

  assert.throws(
    () => decryptPeerChatMessage(encrypted, 'cd'.repeat(32)),
    /authenticate data/
  )
})

test('PeerChat decrypts history written with the legacy message key', () => {
  const legacyKey = createHash('sha256').update(`peersky-chat:${ROOM_KEY}`).digest()
  const iv = Buffer.alloc(12, 7)
  const cipher = createCipheriv('aes-256-gcm', legacyKey, iv)
  const ct = cipher.update('legacy history', 'utf8', 'hex') + cipher.final('hex')

  assert.equal(decryptPeerChatMessage({
    ct,
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex')
  }, ROOM_KEY), 'legacy history')
})

test('PeerChat routes connections only through locally joined room topics', () => {
  const otherRoom = 'cd'.repeat(32)
  const roomTopic = derivePeerChatTopic(ROOM_KEY)
  const otherTopic = derivePeerChatTopic(otherRoom)
  const roomTopicHex = peerChatTopicHex(roomTopic)
  const discoveryKeys = new Map([
    [roomTopicHex, ROOM_KEY]
  ])

  assert.equal(
    roomTopicHex,
    createHash('sha256').update(`peersky-chat:topic:${ROOM_KEY}`).digest('hex')
  )
  assert.notEqual(roomTopicHex, ROOM_KEY)
  assert.deepEqual(
    getSharedPeerChatRooms([
      roomTopic,
      otherTopic,
      roomTopic
    ], discoveryKeys),
    [ROOM_KEY]
  )
})
