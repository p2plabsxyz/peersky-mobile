import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import {
  MAX_ATTACHMENTS,
  MAX_REMOTE_BYTES,
  MAX_THUMB_CHARS,
  budgetFor,
  cleanAttached,
  decodeText,
  fileKind,
  messageContent,
  pictureRefusal,
  planFiles,
  scaledSize,
  sizeText,
  typeText,
  withThumbsWithin
} from '../../app/ai/attachments.mjs'
import {
  aiChatTitle,
  MAX_THUMBS_CHARS,
  parseAIChats,
  restoreAIMessages,
  saveAIChat,
  savedAIMessage,
  serializeAIChats
} from '../../app/ai/ai-chats.mjs'
import { createAIUserMessage } from '../../app/ai/ai-chat.mjs'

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

describe('previews of the files in AI Chat on the phone', () => {
  const thumb = (n = 40) => 'data:image/jpeg;base64,' + 'A'.repeat(n)

  test('says a file\'s kind and size in a word or two', () => {
    assert.deepEqual([typeText('paper.pdf', 'text'), typeText('Notes.Docx', 'text'), typeText('Dockerfile', 'text'), typeText('photo', 'image')], ['PDF', 'DOCX', 'File', 'Picture'])
    assert.deepEqual([sizeText(0), sizeText(300), sizeText(12 * 1024), sizeText(3.4 * 1024 ** 2), sizeText(1.5 * 1024 ** 3)], ['', '1 KB', '12 KB', '3 MB', '1.5 GB'])
  })

  test('keeps a file\'s name, kind, size, pages and a small copy made on the phone, nothing more', () => {
    const files = cleanAttached([
      { id: 'att-1', name: 'cat.jpg', kind: 'image', size: 2048, thumb: thumb(), dataUrl: 'data:image/jpeg;base64,BBBB', width: 1568, height: 1176 },
      { name: 'paper.pdf', kind: 'text', size: 9000, pages: 12, text: 'the whole paper' },
      { name: 'far.png', kind: 'image', thumb: 'https://example.com/pixel.png' },
      { name: 'big.jpg', kind: 'image', thumb: thumb(MAX_THUMB_CHARS) },
      { name: 'line\nbreak.txt', kind: 'odd', size: -1 },
      { kind: 'text' },
      null
    ])
    assert.deepEqual(files, [
      { name: 'cat.jpg', kind: 'image', size: 2048, thumb: thumb() },
      { name: 'paper.pdf', kind: 'text', size: 9000, pages: 12 },
      { name: 'far.png', kind: 'image' },
      { name: 'big.jpg', kind: 'image' },
      { name: 'line break.txt', kind: 'text' }
    ])
    assert.equal(cleanAttached(Array.from({ length: 40 }, (_, i) => ({ name: `f${i}`, kind: 'text' }))).length, MAX_ATTACHMENTS)
  })

  test('a saved chat keeps its files and their small copies, the newest within their room, and opens with them', () => {
    const asked = { ...createAIUserMessage(''), files: [{ name: 'cat.jpg', kind: 'image', size: 2048, thumb: thumb(), dataUrl: 'data:image/jpeg;base64,BBBB' }] }
    // A question of files alone is kept now, with what the chat shows of them.
    assert.deepEqual(savedAIMessage(asked), { role: 'user', content: '', files: [{ name: 'cat.jpg', kind: 'image', size: 2048, thumb: thumb() }] })
    assert.equal(savedAIMessage(createAIUserMessage('')), null)
    const [chat] = parseAIChats(serializeAIChats(saveAIChat([], { id: 'files-1', messages: [asked] })))
    assert.equal(chat.title, 'cat.jpg')
    assert.equal(aiChatTitle([{ role: 'user', content: '', files: [{ name: 'a.pdf' }] }, { role: 'user', content: 'and this?' }]), 'and this?')
    const [restored] = restoreAIMessages(chat.messages)
    assert.deepEqual(restored.files, [{ name: 'cat.jpg', kind: 'image', size: 2048, thumb: thumb() }])
    assert.equal(restored.role, 'user')
    // Past their room, the older pictures keep their name and size.
    const big = thumb(60000)
    assert.ok(big.length * 5 < MAX_THUMBS_CHARS && big.length * 6 > MAX_THUMBS_CHARS)
    const many = [1, 2, 3, 4, 5, 6].map((n) => ({ ...createAIUserMessage(`q${n}`), files: [{ name: `p${n}.jpg`, kind: 'image', size: n, thumb: big }] }))
    const older = saveAIChat([], { id: 'old-1', messages: many.slice(0, 1) }, 1)
    const chats = parseAIChats(serializeAIChats(saveAIChat(older, { id: 'new-1', messages: many.slice(1) }, 2)))
    assert.deepEqual(chats.map((c) => c.messages.map((m) => !!m.files[0].thumb)), [[true, true, true, true, true], [false]])
    assert.deepEqual(chats[1].messages[0].files[0], { name: 'p1.jpg', kind: 'image', size: 1 })
  })

  test('small copies within a room: the same messages when all fit, the newest first when not', () => {
    const messages = [{ files: [{ name: 'a', thumb: thumb(60) }] }, { files: [{ name: 'b', thumb: thumb(60) }] }]
    const all = withThumbsWithin(messages, 1000)
    assert.equal(all.messages, messages)
    assert.equal(all.used, 2 * thumb(60).length)
    const some = withThumbsWithin(messages, 100)
    assert.deepEqual(some.messages.map((m) => !!m.files[0].thumb), [false, true])
    assert.equal(some.used, 100)
  })

  test('each file is a preview button that opens it bigger, a picture fit to the screen and text as text', async () => {
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /files: cleanAttached\(files\)/)
    assert.match(chat, /<FilePreview key=\{file\.id\} colors=\{colors\} file=\{shownAttachment\(file\)\} onOpen=\{setOpenedFile\} onRemove=\{\(\) => removeAttachment\(file\.id\)\} \/>/)
    assert.match(chat, /read: filesRef\.current\.get\(item\.id\)\?\.\[index\]/)
    const files = await read('app/ai/AIFiles.tsx')
    assert.match(files, /accessibilityLabel=\{t\('Open \{name\}', \{ name: file\.name \}\)\}\n\s+accessibilityRole='button'/)
    // Back on Android, a tap beside the picture, a swipe down and Close shut it.
    assert.match(files, /onRequestClose=\{onClose\}/)
    assert.match(files, /<Pressable accessible=\{false\} onPress=\{onClose\} style=\{styles\.viewerBackdrop\}/)
    assert.match(files, /if \(g\.dy > 120 \|\| g\.vy > 1\.2\) onClose\(\)/)
    // Text shows as text, and nothing else of a file is opened.
    assert.match(files, /<Text selectable style=\{\[styles\.sheetText, \{ color: colors\.text \}\]\}>\{text\.slice\(0, MAX_VIEW_TEXT\)\}<\/Text>/)
    assert.doesNotMatch(files, /WebView|Linking|openURL/)
    // The small copy is made on the phone, and its file goes once read.
    const reader = await read('app/ai/attachments-read.ts')
    assert.match(reader, /const thumb = await thumbOf\(picture\.uri, picture\.width, picture\.height\)/)
    assert.match(reader, /\} finally \{\n\s+if \(saved\) forget\(saved\.uri\)/)
  })
})
