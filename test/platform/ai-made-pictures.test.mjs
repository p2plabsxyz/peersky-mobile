import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import { AI_PICTURE_WORDS, aiAnswerWords, buildAIChatMessages, createAIUserMessage } from '../../app/ai/ai-chat.mjs'
import {
  AI_CHAT_PICTURES_FILE,
  AI_MADE_PICTURES_FILE,
  aiChatMatches,
  createAIChatHistory,
  keepMadePicture,
  MAX_SAVED_CHATS,
  parseAIChats,
  parseKeptPictures,
  restoreAIMessages,
  saveAIChat,
  serializeAIChats
} from '../../app/ai/ai-chats.mjs'
import {
  addAIMemory,
  aiAsksMemory,
  aiAsksPictures,
  aiMemoryContextWith,
  aiMemoryWithDevices,
  aiPicturesToShow,
  createAIMemory,
  PICTURES_LISTED,
  serializeAIMemory
} from '../../app/ai/ai-memory.mjs'
import { KEPT_SIDE, MAX_KEPT_CHARS } from '../../app/ai/attachments.mjs'
import { RPC_PRIVATE_APP_FILE_READ, RPC_PRIVATE_APP_FILE_WRITE } from '../../backend/rpc/commands.mjs'
import { PRIVATE_APP_FILES } from '../../backend/hyper/private-app-files.mjs'
import { P2P_IDENTITY_ENTRIES } from '../../backend/hyper/p2p-reset.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const jpeg = (n = 40) => 'data:image/jpeg;base64,' + 'A'.repeat(n)
// A picture as the screen holds it once shown (pictures.ts MadePicture).
const made = (id, prompt, over = {}) => ({ id, uri: 'data:image/png;base64,iVBORw0KGgo=', width: 512, height: 512, model: 'SDXS 512', device: 'Studio', ms: 2100, prompt, ...over })
const answer = (picture) => ({ id: `a-${picture.id}`, role: 'assistant', content: '', reasoning: '', status: 'done', model: 'SDXS 512 · On Studio', picture })
const asked = (question, picture) => [createAIUserMessage(question), answer(picture)]

// The app's private files, kept in a map.
function privateFiles () {
  const files = new Map()
  const call = async (command, payload) => {
    if (command === RPC_PRIVATE_APP_FILE_READ) return { ok: true, text: files.get(payload.name) ?? null }
    if (command === RPC_PRIVATE_APP_FILE_WRITE) {
      files.set(payload.name, payload.text)
      return { ok: true }
    }
    return { ok: false }
  }
  return { files, call }
}

// Memory as AI Chat writes it: a lighthouse in one chat, a question with
// no picture in another, and a boat in a third.
function memory () {
  let entries = []
  entries = addAIMemory(entries, { appId: 'ai-chat', sessionId: 'chat-a', prompt: 'draw a lighthouse at dawn', answer: 'Picture: a lighthouse at dawn', model: 'SDXS 512' }, new Date('2026-12-10T10:00:00Z'))
  entries = addAIMemory(entries, { appId: 'ai-chat', sessionId: 'chat-b', prompt: 'What is the capital of France?', answer: 'Paris.' }, new Date('2026-12-11T10:00:00Z'))
  entries = addAIMemory(entries, { appId: 'ai-chat', sessionId: 'chat-c', prompt: 'make a picture of a red boat', answer: 'Picture: a red boat on a lake', model: 'SDXS 512' }, new Date('2026-12-12T09:30:00Z'))
  return entries
}

// After a restart, and in a new chat, AI Chat on the phone knew nothing of
// the pictures it made: a chat opened again showed an empty answer, memory
// never had them, and "show me the lighthouse picture again" got nothing.
describe('pictures AI Chat made, after a restart and in other chats', () => {
  test('a saved chat keeps what its picture showed, never the picture, and shows its kept copy again', () => {
    const [saved] = parseAIChats(serializeAIChats(saveAIChat([], { id: 'chat-a', messages: asked('draw a lighthouse at dawn', made('pic-1', 'a lighthouse at dawn')) })))
    assert.deepEqual(saved.messages[1], {
      role: 'assistant',
      content: '',
      status: 'done',
      model: 'SDXS 512 · On Studio',
      picture: { id: 'pic-1', width: 512, height: 512, prompt: 'a lighthouse at dawn', model: 'SDXS 512', device: 'Studio', ms: 2100 }
    })
    assert.doesNotMatch(serializeAIChats([saved]), /base64/)
    // Opened again: its copy, or nothing to show once the copy is gone.
    const shown = restoreAIMessages(saved.messages, new Map([['pic-1', { url: jpeg() }]]))
    assert.equal(shown[1].picture.uri, jpeg())
    assert.equal(shown[1].picture.prompt, 'a lighthouse at dawn')
    assert.equal(restoreAIMessages(saved.messages)[1].picture.uri, '')
    // A picture with no id or no real size is not kept.
    for (const bad of [{ id: 'Bad Id' }, { id: '' }, { width: 0 }, { height: 99999 }, { width: 1.5 }]) {
      const [kept] = parseAIChats(serializeAIChats(saveAIChat([], { id: 'chat-b', messages: asked('draw it', made('pic-2', 'it', bad)) })))
      assert.equal('picture' in kept.messages[1], false, JSON.stringify(bad))
    }
    // Searching the past chats finds it by its words.
    assert.equal(aiChatMatches(saved, 'dawn'), true)
    assert.equal(aiChatMatches(saved, 'boat'), false)
  })

  test('a picture goes to the model and to memory as its words, as on the desktop', () => {
    const picture = answer(made('pic-1', 'a lighthouse at dawn'))
    assert.equal(AI_PICTURE_WORDS, 'Picture: ')
    assert.equal(aiAnswerWords(picture), 'Picture: a lighthouse at dawn')
    assert.equal(aiAnswerWords({ ...picture, content: 'Here it is again: a lighthouse at dawn' }), 'Here it is again: a lighthouse at dawn')
    assert.equal(aiAnswerWords(createAIUserMessage('hi')), 'hi')
    // It was left out, so a model never knew it had drawn anything.
    const turns = buildAIChatMessages([...asked('draw a lighthouse at dawn', made('pic-1', 'a lighthouse at dawn')), createAIUserMessage('what did you just draw?')])
    assert.deepEqual(turns.map((turn) => turn.content), ['draw a lighthouse at dawn', 'Picture: a lighthouse at dawn', 'what did you just draw?'])
  })

  test('a question about pictures made before is memory\'s, and gets those pictures', () => {
    for (const question of ['what pictures did you make for me?', 'show me the lighthouse picture again', 'do you remember the dragon image?', 'can I see the boat image you made earlier?']) {
      assert.equal(aiAsksPictures(question), true, question)
      assert.equal(aiAsksMemory(question), true, question)
    }
    for (const question of ['draw a lighthouse at dawn', 'how do I take a good photo?', 'what is a picture element?']) {
      assert.equal(aiAsksPictures(question), false, question)
    }
    const entries = memory()
    const listed = aiMemoryContextWith(entries, 'what pictures did you make for me?', { chatId: 'chat-new' })
    assert.match(listed.text, /\n- 2026-12-10 10:00: "a lighthouse at dawn", made with SDXS 512\n- 2026-12-12 09:30: "a red boat on a lake", made with SDXS 512\n/)
    assert.match(listed.text, /Each picture is in the chat it was made in, in the chat list/)
    assert.doesNotMatch(listed.text, /Paris/)
    // The one it names, when it names one.
    assert.doesNotMatch(aiMemoryContextWith(entries, 'do you remember the boat picture?', { chatId: 'chat-new' }).text, /lighthouse/)
    // The chat being answered has its own in its turns.
    assert.doesNotMatch(aiMemoryContextWith(entries, 'what pictures did you make before?', { chatId: 'chat-a' }).text, /lighthouse/)
    // None made: said so, so a model does not make one up.
    assert.match(aiMemoryContextWith(entries.slice(2, 4), 'what pictures did you make for me?').text, /you made no pictures for the person/)
    // Another device's, marked with it and quoted.
    const both = aiMemoryWithDevices(entries, [{ text: 'Picture: a cat in the snow', role: 'assistant', app: 'ai-chat', at: Date.parse('2026-12-12T12:00:00Z'), device: { id: 'abc', name: 'Studio' } }])
    const withStudio = aiMemoryContextWith(both, 'what pictures did you make for me?')
    assert.match(withStudio.text, /\n- 2026-12-12 12:00 on Studio: "a cat in the snow"\n/)
    assert.deepEqual(withStudio.devices, ['Studio'])
    // At most eight, the newest.
    let many = []
    for (let n = 0; n < 12; n++) many = addAIMemory(many, { appId: 'ai-chat', sessionId: `chat-${n}`, prompt: `draw tree ${n}`, answer: `Picture: tree number ${n}` }, new Date(Date.UTC(2026, 11, 1 + n)))
    const eight = aiMemoryContextWith(many, 'what pictures did you make?').text
    assert.equal(eight.match(/^- /gm).length, PICTURES_LISTED)
    assert.match(eight, /"tree number 11"/)
    assert.doesNotMatch(eight, /"tree number 3"/)
  })

  test('"show me the lighthouse picture again" finds the one it names, made on this phone', async () => {
    const entries = memory()
    assert.deepEqual(aiPicturesToShow(entries, 'show me the lighthouse picture again'), [{ sessionId: 'chat-a', words: 'a lighthouse at dawn', ts: '2026-12-10T10:00:00.000Z' }])
    // Naming none, the newest.
    assert.deepEqual(aiPicturesToShow(entries, 'can I see the picture again?').map((p) => p.sessionId), ['chat-c'])
    // A list is the model's to give; a new ask is no such ask.
    assert.equal(aiPicturesToShow(entries, 'show me the pictures you made'), null)
    assert.equal(aiPicturesToShow(entries, 'what pictures did you make for me?'), null)
    assert.equal(aiPicturesToShow(entries, 'show me a lighthouse'), null)
    // Another device's picture is not kept here.
    const both = aiMemoryWithDevices(entries, [{ text: 'Picture: a cat in the snow', role: 'assistant', app: 'ai-chat', at: 1, device: { id: 'abc', name: 'Studio' } }])
    assert.deepEqual(aiPicturesToShow(both, 'show me the cat picture again'), [])
    // The store reads memory's file for it.
    const { files, call } = privateFiles()
    files.set('ai-memory.json', serializeAIMemory(entries))
    assert.deepEqual((await createAIMemory(call).picturesToShow('show me the boat picture again')).map((p) => p.words), ['a red boat on a lake'])
  })

  test('an ask to change the picture is for a new one, not the one made before', () => {
    const entries = memory()
    for (const ask of ['show me the lighthouse picture again but at night', 'give me the boat picture again, but make it a canoe', 'show me the boat picture again in black and white', 'show me the lighthouse picture you made before, with a moon']) {
      assert.equal(aiPicturesToShow(entries, ask), null, ask)
    }
    // Words that only say which picture, or where it was made, change nothing.
    assert.deepEqual(aiPicturesToShow(entries, 'show me the picture of the lighthouse at dawn again').map((p) => p.sessionId), ['chat-a'])
    assert.deepEqual(aiPicturesToShow(entries, 'show me the boat picture you made in the other chat').map((p) => p.sessionId), ['chat-c'])
  })

  test('a copy is kept for a kept chat only, a JPEG, the newest first', () => {
    let list = keepMadePicture([], 'chat-a', { id: 'pic-1', url: jpeg(), width: 512, height: 512 }, 1)
    list = keepMadePicture(list, 'chat-b', { id: 'pic-2', url: jpeg(), width: 2048, height: 512 }, 2)
    assert.deepEqual(list.map((p) => [p.id, p.chat, p.width]), [['pic-2', 'chat-b', KEPT_SIDE], ['pic-1', 'chat-a', 512]])
    for (const bad of [{ id: 'pic-x', url: 'data:image/png;base64,AAAA' }, { id: 'pic-y', url: 'https://example.com/a.jpg' }, { id: 'Bad Id', url: jpeg() }, { id: 'pic-z', url: jpeg(MAX_KEPT_CHARS) }]) {
      assert.equal(keepMadePicture(list, 'chat-c', bad), list, bad.id)
    }
    assert.equal(keepMadePicture(list, 'incognito-x', { id: 'pic-4', url: jpeg() }), list)
  })

  test('the copies go with their chat, in a file of their own, after a restart too', async () => {
    const { files, call } = privateFiles()
    const history = createAIChatHistory(call)
    await history.save({ id: 'chat-a', messages: asked('draw a lighthouse at dawn', made('pic-1', 'a lighthouse at dawn')) })
    await history.keepMadePicture('chat-a', { id: 'pic-1', url: jpeg(), width: 512, height: 512 })
    // The app started again: read back from the files.
    const again = createAIChatHistory(call)
    assert.equal((await again.madePictures('chat-a')).get('pic-1').url, jpeg())
    assert.deepEqual(await again.madePicture('chat-a', 'A lighthouse  at dawn'), { id: 'pic-1', width: 512, height: 512, prompt: 'a lighthouse at dawn', model: 'SDXS 512', device: 'Studio', ms: 2100, uri: jpeg() })
    assert.equal(await again.madePicture('chat-a', 'a red boat'), null)
    assert.equal(await again.madePicture('chat-x', 'a lighthouse at dawn'), null)
    // Not among the pictures sent, which follow-ups send again.
    assert.equal(files.has(AI_CHAT_PICTURES_FILE), false)
    assert.equal((await again.pictures('chat-a')).size, 0)
    // Deleted, a chat takes its own.
    await history.save({ id: 'chat-b', messages: asked('draw a red boat', made('pic-2', 'a red boat')) })
    await history.keepMadePicture('chat-b', { id: 'pic-2', url: jpeg(), width: 512, height: 512 })
    await history.remove('chat-a')
    assert.deepEqual(parseKeptPictures(files.get(AI_MADE_PICTURES_FILE)).map((p) => p.id), ['pic-2'])
    // Let go for newer chats, it takes them too, and Clear AI memory all.
    for (let n = 0; n < MAX_SAVED_CHATS; n++) await history.save({ id: `chat-n${n}`, messages: [createAIUserMessage(`hello ${n}`)] })
    assert.equal((await history.madePictures('chat-b')).size, 0)
    await history.keepMadePicture('chat-n1', { id: 'pic-3', url: jpeg(), width: 512, height: 512 })
    await history.clear()
    assert.deepEqual(parseKeptPictures(files.get(AI_MADE_PICTURES_FILE)), [])
  })

  test('kept like the chats: locked with the chat key, kept by Clear all P2P data, never backed up', async () => {
    assert.ok(PRIVATE_APP_FILES.includes(AI_MADE_PICTURES_FILE))
    assert.equal(P2P_IDENTITY_ENTRIES.includes(AI_MADE_PICTURES_FILE), false)
    assert.doesNotMatch(await read('backend/backup/phone-backup.mjs'), /ai-made-pictures/)
  })
})

describe('AI Chat keeps and shows its pictures again', () => {
  test('a picture shown is kept with its chat and in memory as its words, while memory is on', async () => {
    const screen = await read('app/ai/AIChatScreen.tsx')
    assert.match(screen, /await askForPicture\(run, question, keep \? chatId : ''\)/)
    assert.match(screen, /if \(keepIn && question\.trim\(\)\) \{\n\s+void keepPicture\(keepIn, outcome\.picture\)\n\s+void getAIMemory\(\)\.add\(\{ appId: 'ai-chat', sessionId: keepIn, prompt: question, answer: AI_PICTURE_WORDS \+ outcome\.picture\.prompt, model: outcome\.picture\.model \}\)/)
    assert.match(screen, /async function keepPicture \(chatId: string, picture: MadePicture\) \{\n\s+const url = await pictureCopy\(picture\)\n\s+if \(url\) await getAIChatHistory\(\)\.keepMadePicture\(chatId, \{ id: picture\.id, url, \.\.\.scaledSize\(picture\.width, picture\.height, KEPT_SIDE\) \}\)/)
    // Try again takes its words out of memory, as an answer's (aiExchanges).
    assert.match(screen, /const words = aiExchanges\(messagesRef\.current\)\n\s+\.filter\(\(exchange: \{ at: number \}\) => exchange\.at > from\)/)
  })

  test('opened again, a chat shows the copies kept of its pictures', async () => {
    const screen = await read('app/ai/AIChatScreen.tsx')
    assert.match(screen, /const made = chat \? await getAIChatHistory\(\)\.madePictures\(chat\.id\) : null/)
    assert.match(screen, /restoreAIMessages\(chat\.messages, made\)/)
    // One whose copy is gone says what it showed.
    assert.match(screen, /\{picture && !picture\.uri && \(\n\s+<View style=\{styles\.picture\}>\n\s+\{picture\.prompt !== '' && <Text[^\n]+\{picture\.prompt\}<\/Text>\}\n\s+<Text[^\n]+\{t\('Only its name is kept with the chat\.'\)\}<\/Text>/)
    assert.match(screen, /\{picture && picture\.uri !== '' && \(/)
  })

  test('"show me ... again" shows the kept copy before anything goes to a model, and a picture ask about the past still makes one', async () => {
    const screen = await read('app/ai/AIChatScreen.tsx')
    assert.match(screen, /try \{\n(?:\s+\/\/[^\n]*\n)+\s+if \(fromMemory && await showPictureAgain\(run, question, chatId\)\) return\n\s+\/\/ Links in the question/)
    const again = screen.slice(screen.indexOf('async function showPictureAgain'), screen.indexOf('// An answer that could not go on'))
    assert.match(again, /for \(const made of await getAIMemory\(\)\.picturesToShow\(question\) \|\| \[\]\) \{/)
    assert.match(again, /const kept = await getAIChatHistory\(\)\.madePicture\(made\.sessionId, made\.words\)/)
    assert.match(again, /const content = t\('Here it is again: \{prompt\}', \{ prompt: picture\.prompt \|\| made\.words \}\)/)
    // This chat keeps a copy of its own, under a new id.
    assert.match(again, /const picture: MadePicture = \{ \.\.\.kept, id: newPictureId\(\) \}/)
    assert.match(again, /void getAIChatHistory\(\)\.keepMadePicture\(chatId, \{ id: picture\.id, url: picture\.uri,/)
    // Never searched, and the backend still says when it asks for a picture.
    assert.match(screen, /: withFiles \|\| askMode === 'first' \|\| fromMemory \|\| help \? \{\} :[^\n]+\n\s+\.\.\.\(said\.length > 0 \? \{ said \} : \{\}\),\n(?:\s+\/\/[^\n]*\n)+\s+\.\.\.\(fromMemory && !linked \? \{ make: true \} : \{\}\),/)
  })

  test('a picture is named for the words it was made from, and saves as what it is', async () => {
    const pictures = await read('app/ai/pictures.ts')
    assert.match(pictures, /const words = typeof start\.prompt === 'string' && start\.prompt\.trim\(\) \? start\.prompt\.trim\(\)\.slice\(0, MAX_PICTURE_WORDS\) : question/)
    assert.match(pictures, /return await checkAndKeep\(picture, words\)/)
    assert.match(pictures, /id: newPictureId\(\),\n\s+uri: `data:image\/png;base64,\$\{picture\.png\}`/)
    // The copy kept is a JPEG at the size kept for follow-ups.
    assert.match(pictures, /copyOf\(picture\.uri, picture\.width, picture\.height, KEPT_SIDE, MAX_KEPT_CHARS, \[0\.8, 0\.6, 0\.4\]\)/)
    // Saved, a PNG as made, or the JPEG copy.
    assert.match(pictures, /const type = \/\^data:image\\\/\(png\|jpeg\);base64,\/\.exec\(picture\.uri\)/)
    assert.match(pictures, /const extension = type\?\.\[1\] === 'jpeg' \? 'jpg' : 'png'/)
  })
})
