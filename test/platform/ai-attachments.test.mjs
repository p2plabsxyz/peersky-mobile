import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import {
  MAX_REMOTE_BYTES,
  budgetFor,
  decodeText,
  fileKind,
  messageContent,
  pictureRefusal,
  planFiles,
  scaledSize
} from '../../app/ai/attachments.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const bytes = (text) => new TextEncoder().encode(text)

describe('files in AI Chat on the phone', () => {
  test('knows a file by its first bytes, whatever its name', () => {
    assert.deepEqual(fileKind({ name: 'a.txt', size: 10 }, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0])), { kind: 'image' })
    assert.deepEqual(fileKind({ name: 'paper', size: 10 }, bytes('%PDF-1.7\n')), { kind: 'pdf' })
    assert.deepEqual(fileKind({ name: 'main.rs', size: 10 }, bytes('fn main() {}\n')), { kind: 'text' })
    assert.deepEqual(fileKind({ name: 'song.mp3', size: 10 }, new Uint8Array([0x49, 0x44, 0x33, 4, 0])), { kind: 'unsupported' })
    assert.deepEqual(fileKind({ name: 'big.txt', size: 65 * 1024 * 1024 }, bytes('x')), { kind: 'unsupported', reason: 'too-big' })
  })

  test('reads UTF-8 strictly, and older Windows text only for a file named as text', () => {
    assert.equal(decodeText(bytes('héllo wörld')), 'héllo wörld')
    assert.equal(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), null)
    assert.equal(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), { known: true }), 'café')
    assert.equal(decodeText(new Uint8Array([0, 1, 2, 3])), null)
  })

  test('files go with the question as the desktop sends them, within what the model reads', () => {
    const text = { name: 'notes.md', kind: 'text', text: 'Buy milk' }
    const picture = { name: 'cat.jpg', kind: 'image', dataUrl: 'data:image/jpeg;base64,AAAA', width: 800, height: 600 }
    const { take, left } = planFiles([text, picture], budgetFor({ contextTokens: 8192 }))
    assert.equal(take.length, 2)
    assert.deepEqual(left, [])
    const content = messageContent('What is this?', take)
    assert.equal(content[0].type, 'text')
    assert.match(content[0].text, /--- File: notes\.md ---\nBuy milk\n--- End of notes\.md ---/)
    assert.match(content[0].text, /Pictures, in the order they come: cat\.jpg/)
    assert.deepEqual(content[1], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } })
    // Text alone stays text.
    assert.equal(typeof messageContent('Sum it up', [text]), 'string')
    // A file too long for the model goes in part, marked so.
    const long = { name: 'long.txt', kind: 'text', text: 'word '.repeat(40000) }
    const cut = planFiles([long], budgetFor({ contextTokens: 4096 }))
    assert.equal(cut.take[0].cut, true)
    assert.ok(cut.take[0].text.length < long.text.length)
    assert.equal(budgetFor().bytes, MAX_REMOTE_BYTES)
    assert.deepEqual(scaledSize(4000, 3000, 1568), { width: 1568, height: 1176 })
  })

  test('a picture is refused plainly for a model that reads text only, or when none reads pictures', () => {
    assert.equal(pictureRefusal([{ id: 'vision-1' }], 'text-1'), 'model')
    assert.equal(pictureRefusal([{ id: 'vision-1' }], 'vision-1'), '')
    assert.equal(pictureRefusal([], ''), 'none')
    assert.equal(pictureRefusal([{ id: 'vision-1' }], ''), '')
  })

  test('the chat sends files only to its model, and says so', async () => {
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /const why = pictureRefusal\(vision, selectedModel\?\.id \|\| ''\)/)
    assert.match(chat, /t\('Files go only to the model this chat uses\.'\)/)
    assert.match(chat, /messageContent\(question, planned\.take\)/)
    // The pickers' own copies go once a file is read.
    const reader = await read('app/ai/attachments-read.ts')
    assert.match(reader, /\} finally \{\n\s+forget\(asset\.uri\)/)
  })
})
