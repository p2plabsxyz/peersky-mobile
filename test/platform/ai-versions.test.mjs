import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'
import { aiExchanges, buildAIChatMessages, createAIAnswerMessage, createAIUserMessage } from '../../app/ai/ai-chat.mjs'
import { MAX_SAVED_MESSAGES, parseAIChats, restoreAIMessages, saveAIChat, savedAIMessage, serializeAIChats } from '../../app/ai/ai-chats.mjs'
import { addAIMemory, showAIMemoryWords } from '../../app/ai/ai-memory.mjs'
import { editQuestion, MAX_VERSIONS, questionVersion, showVersion } from '../../app/ai/question-versions.mjs'

// An edited question in AI Chat keeps each version, as ChatGPT and Claude
// keep them: "‹ 2/3 ›" under it, and each version with what came after it.

const user = (content) => createAIUserMessage(content)
const answer = (content, status = 'done') => ({ ...createAIAnswerMessage(), content, status })
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const words = (messages) => messages.map((message) => message.content)

// A chat edited at its second question, then answered.
function edited () {
  const chat = [user('hi'), answer('Hello!'), user('capital of australia?'), answer('Canberra.'), user('how far from sydney'), answer('About 280 km.')]
  const next = editQuestion(chat, 2, 'capital of new zealand?')
  return { chat, next: [...next, answer('Wellington.')] }
}

describe('an edited question\'s versions', () => {
  test('keep the words before and what came after them, and the chat goes on from the one on screen', () => {
    const { chat, next } = edited()
    assert.deepEqual(words(next), ['hi', 'Hello!', 'capital of new zealand?', 'Wellington.'])
    assert.deepEqual(questionVersion(next[2]), { at: 2, of: 2 })
    assert.equal(next[2].id, chat[2].id)
    // What came after the first version is kept with it, as it was.
    assert.deepEqual(next[2].versions[0].after, chat.slice(3))
    // The model is sent what is on screen, and nothing of the others.
    assert.deepEqual(buildAIChatMessages(next).map((message) => message.content), ['hi', 'Hello!', 'capital of new zealand?', 'Wellington.'])
    // Never edited: no switch.
    assert.equal(questionVersion(chat[2]), null)
    assert.equal(questionVersion(next[1]), null)
    assert.equal(editQuestion(chat, 1, 'x'), null)
  })

  test('switch back and forth, each with what followed it, and an edit adds one more', () => {
    const { chat, next } = edited()
    const first = showVersion(next, 2, 0)
    assert.deepEqual(words(first), words(chat))
    assert.deepEqual(first.slice(3), chat.slice(3))
    assert.deepEqual(questionVersion(first[2]), { at: 1, of: 2 })
    const second = showVersion(first, 2, 1)
    assert.deepEqual(words(second), words(next))
    assert.equal(second[3].id, next[3].id)
    // No such version, or the one on screen: nothing changes.
    for (const to of [-1, 2, 1.5, 1]) assert.equal(showVersion(second, 2, to), second, String(to))
    assert.equal(showVersion(second, 3, 0), second)
    // An edit of the first version comes after the others.
    const third = editQuestion(first, 2, 'capital of fiji?')
    assert.deepEqual(questionVersion(third[2]), { at: 3, of: 3 })
    assert.deepEqual(words(showVersion([...third, answer('Suva.')], 2, 1)), words(next))
  })

  test('nest: a later question edited inside one version stays with that version', () => {
    const { next } = edited()
    const asked = [...next, user('and its population?'), answer('About 215,000.')]
    const inner = [...editQuestion(asked, 4, 'and its weather?'), answer('Windy.')]
    const back = showVersion(inner, 2, 0)
    assert.deepEqual(words(back).slice(2), ['capital of australia?', 'Canberra.', 'how far from sydney', 'About 280 km.'])
    const again = showVersion(back, 2, 1)
    assert.deepEqual(words(again).slice(2), ['capital of new zealand?', 'Wellington.', 'and its weather?', 'Windy.'])
    assert.deepEqual(questionVersion(again[4]), { at: 2, of: 2 })
    assert.deepEqual(words(showVersion(again, 4, 0)).slice(4), ['and its population?', 'About 215,000.'])
  })

  test('keep the newest ten, and the one edited from', () => {
    let chat = [user('v0'), answer('a0')]
    for (let i = 1; i <= MAX_VERSIONS + 3; i++) chat = [...editQuestion(chat, 0, `v${i}`), answer(`a${i}`)]
    assert.equal(MAX_VERSIONS, 10)
    assert.deepEqual(questionVersion(chat[0]), { at: MAX_VERSIONS, of: MAX_VERSIONS })
    assert.deepEqual(words(showVersion(chat, 0, 0)), ['v4', 'a4'])
    // Edited from the oldest one kept: it stays, and the next oldest goes.
    const again = [...editQuestion(showVersion(chat, 0, 0), 0, 'v14'), answer('a14')]
    assert.deepEqual(again[0].versions.map((version) => version.content), ['v4', 'v6', 'v7', 'v8', 'v9', 'v10', 'v11', 'v12', 'v13', 'v14'])
    assert.deepEqual(words(showVersion(again, 0, 0)), ['v4', 'a4'])
  })
})

describe('an edited question\'s versions, saved with the chat', () => {
  test('come back as they were, each with what came after it', () => {
    const { next } = edited()
    const [saved] = parseAIChats(serializeAIChats(saveAIChat([], { id: 'chat-1', messages: next })))
    assert.deepEqual(saved.messages[2].versions.map((version) => [version.content, words(version.after)]), [
      ['capital of australia?', ['Canberra.', 'how far from sydney', 'About 280 km.']],
      ['capital of new zealand?', []]
    ])
    assert.equal(saved.messages[2].version, 1)
    const restored = restoreAIMessages(saved.messages)
    assert.deepEqual(words(restored), words(next))
    assert.deepEqual(words(showVersion(restored, 2, 0)), ['hi', 'Hello!', 'capital of australia?', 'Canberra.', 'how far from sydney', 'About 280 km.'])
    // As the old ones load: a chat saved before has none, and opens as it was.
    const old = { version: 1, chats: [{ id: 'old-1', title: 'Old', updatedAt: 1, messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a', status: 'done' }] }] }
    const [plain] = parseAIChats(JSON.stringify(old))
    assert.deepEqual(plain.messages, old.chats[0].messages)
    assert.equal(restoreAIMessages(plain.messages)[0].versions, undefined)
  })

  test('take nothing that is not one, and keep the ones not on screen lean', () => {
    const { next } = edited()
    const asked = next[2]
    for (const bad of [{ version: 5 }, { version: -1 }, { version: '1' }, { versions: 'x' }, { versions: [{ content: 'only' }], version: 0 }]) {
      assert.equal(savedAIMessage({ ...asked, ...bad }).versions, undefined, JSON.stringify(bad))
    }
    // A hidden version's follow-ups keep their names, not their pictures' small copies, and a map its place.
    const thumb = 'data:image/jpeg;base64,' + 'A'.repeat(100)
    const tiles = [{ x: 0, y: 0, data: thumb }]
    const hidden = { ...asked, version: 1, versions: [{ content: 'q', after: [{ ...user('look'), files: [{ name: 'a.jpg', kind: 'image', thumb }] }, { ...answer('Here.'), map: { query: 'Pune', place: 'Pune', name: 'Pune', lat: 18.5, lon: 73.8, zoom: 12, width: 300, height: 200, pin: { x: 1, y: 1 }, tiles } }] }, { content: asked.content, after: [] }] }
    const out = savedAIMessage(hidden)
    assert.deepEqual(out.versions[0].after[0].files, [{ name: 'a.jpg', kind: 'image' }])
    assert.equal(out.versions[0].after[1].map.tiles, undefined)
    assert.equal(out.versions[0].after[1].map.place, 'Pune')
    // The words on screen are the question's own.
    assert.equal(out.versions[1].content, asked.content)
  })

  test('keep at most as many messages again as a chat keeps, in all the versions not on screen', () => {
    const long = []
    for (let i = 0; i < 200; i++) long.push(user(`q${i}`), answer(`a${i}`))
    let chat = [user('first'), ...long]
    chat = [...editQuestion(chat, 0, 'second'), answer('ok')]
    chat = [...editQuestion(showVersion(chat, 0, 0), 0, 'third'), answer('ok')]
    const out = savedAIMessage(chat[0])
    const hidden = out.versions.reduce((sum, version) => sum + version.after.length, 0)
    assert.equal(hidden, MAX_SAVED_MESSAGES)
    assert.equal(out.versions[0].after.length, MAX_SAVED_MESSAGES)
    // A chat's versions share one budget, the newest question's first.
    const more = [...chat, user('again'), answer('a')]
    const twice = [...editQuestion(more, more.length - 2, 'once more'), answer('b')]
    const [saved] = parseAIChats(serializeAIChats(saveAIChat([], { id: 'chat-2', messages: twice })))
    const all = saved.messages.flatMap((message) => message.versions || []).reduce((sum, version) => sum + version.after.length, 0)
    assert.equal(all, MAX_SAVED_MESSAGES)
    assert.deepEqual(saved.messages.map((message) => message.content), ['third', 'ok', 'once more', 'b'])
    assert.deepEqual(saved.messages[2].versions.map((version) => version.after.length), [1, 0])
    assert.equal(saved.messages[0].versions[0].after.length, MAX_SAVED_MESSAGES - 1)
  })
})

describe('an edited question\'s versions, in memory', () => {
  const SESSION = 'chat-1'
  test('memory keeps the exchanges on screen only, in the format it always had', () => {
    const { chat, next } = edited()
    let entries = []
    for (const { prompt, answer: said } of aiExchanges(chat)) entries = addAIMemory(entries, { appId: 'ai-chat', sessionId: SESSION, prompt, answer: said })
    // The edit took what it replaced out (forgetFrom), and kept its own answer.
    const kept = entries.filter((entry) => !['capital of australia?', 'Canberra.', 'how far from sydney', 'About 280 km.'].includes(entry.content))
    entries = addAIMemory(kept, { appId: 'ai-chat', sessionId: SESSION, prompt: 'capital of new zealand?', answer: 'Wellington.', model: 'Qwen3.5 4B' })
    // Back to the first version: its exchanges are kept again, the other's go.
    const back = showVersion(next, 2, 0)
    const after = (messages) => aiExchanges(messages).filter((exchange) => exchange.at > 2)
    const gone = after(next).flatMap(({ prompt, answer: said }) => [{ role: 'user', content: prompt }, { role: 'assistant', content: said }])
    const shown = showAIMemoryWords(entries, SESSION, gone, after(back), new Date(Date.UTC(2026, 11, 20)))
    assert.deepEqual(shown.map((entry) => entry.content), ['hi', 'Hello!', 'capital of australia?', 'Canberra.', 'how far from sydney', 'About 280 km.'])
    assert.deepEqual(Object.keys(shown.at(-1)).sort(), ['appId', 'content', 'model', 'role', 'sessionId', 'ts'])
    // Each exchange its own moment, a question and its answer the same.
    assert.deepEqual(shown.slice(2).map((entry) => entry.ts), ['2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.001Z', '2026-12-20T00:00:00.001Z'])
    // Shown again: each once.
    assert.equal(showAIMemoryWords(shown, SESSION, [], after(back)), shown)
    // Another chat's, or what is not a chat: left as it is.
    assert.equal(showAIMemoryWords(entries, 'bad id!', gone, after(back)), entries)
  })
})

describe('the chat screen and an edited question\'s versions', () => {
  test('shows "‹ 2/3 ›" under an edited question, named for a screen reader, and only AI Chat\'s own', async () => {
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /version=\{questionVersion\(item\)\}\n\s+onVersion=\{editing \? undefined : \(step\) => rowActionsRef\.current\.pickVersion\(item\.id, step\)\}/)
    assert.match(chat, /const edited = editQuestion\(messagesRef\.current, index, question\) as AIMessage\[\] \| null/)
    // Memory keeps the one on screen, and the chat is saved as it shows.
    const pick = chat.slice(chat.indexOf('function pickVersion'), chat.indexOf('function endEdit'))
    assert.match(pick, /if \(runRef\.current \|\| editingRef\.current\) return/)
    assert.match(pick, /void getAIMemory\(\)\.showWords\(chatIdRef\.current, gone, after\(next\)\)/)
    assert.match(pick, /saveChat\(\)/)
    const actions = await read('app/ai/MessageActions.tsx')
    assert.match(actions, /accessibilityLabel=\{t\('Version \{n\} of \{count\}', \{ n: at, count: of \}\)\}/)
    assert.match(actions, /step\(-1, t\('Previous version'\), ChevronLeftIcon\)/)
    assert.match(actions, /step\(1, t\('Next version'\), ChevronRightIcon\)/)
    assert.match(actions, /onStep=\{busy \? undefined : onVersion\}/)
    // An agent's chats keep none.
    assert.doesNotMatch(await read('app/ai/AgentChat.tsx'), /questionVersion|onVersion/)
  })
})
