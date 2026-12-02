import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

// Long words in AI Chat and agent chats: Read more on a long message of the
// person's, as PeerSky Desktop has it (ai-chat msg-actions.js).

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const strings = JSON.parse(await read('app/i18n/strings.json')).strings

describe('AI Chat long words', () => {
  // His words: "Read more for longer length message in ai-chat on both desktop and mobile is needed."
  test('a long message of the person\'s folds with Read more by PeerChat\'s rule, in both chats, and an answer never does', async () => {
    const actions = await read('app/ai/MessageActions.tsx')
    const screen = await read('app/ai/AIChatScreen.tsx')
    const chat = await read('app/ai/AgentChat.tsx')
    assert.match(actions, /import \{ createOpenedMessages, isLongMessage \} from '\.\.\/peerchat\/read-more\.mjs'/)
    assert.match(actions, /^const openedQuestions = createOpenedMessages\(\)$/m)
    assert.match(actions, /const long = isLongMessage\(text\)/)
    assert.match(actions, /<View style=\{long && !opened \? styles\.folded : null\}>/)
    assert.match(actions, /\{opened \? t\('Show less'\) : t\('Read more'\)\}/)
    assert.match(actions, /onPress=\{\(\) => setOpened\(openedQuestions\.toggle\(id\)\)\}/)
    assert.match(actions, /accessibilityState=\{\{ expanded: opened \}\}/)
    assert.match(actions, /\n {2}folded: \{ maxHeight: 190, overflow: 'hidden' \},\n/)
    // Its words keep the room under their last line (text-room.mjs).
    assert.match(actions, /\n {2}questionText: \{ fontSize: 15, lineHeight: 21, paddingBottom: AI_TEXT_ROOM \},\n/)
    // The person's own, by its id; an agent chat's by the chat and its place.
    assert.match(screen, /<QuestionText id=\{item\.id\} text=\{item\.content\} colors=\{colors\} \/>/)
    assert.match(chat, /<QuestionText id=\{`\$\{chatId \|\| ''\}:\$\{at\}`\} text=\{content\} colors=\{colors\} \/>/)
    // Answers are drawn by AIMarkdown, never by QuestionText.
    assert.equal((screen.match(/<QuestionText /g) || []).length, 1)
    assert.equal((chat.match(/<QuestionText /g) || []).length, 1)
    // Copy and Edit take the whole message.
    assert.match(screen, /<MessageActions busy=\{answering\} colors=\{colors\} text=\{item\.content\} onEdit=/)
    assert.match(chat, /<MessageActions busy=\{busy\} colors=\{colors\} text=\{content\} onEdit=/)
    for (const key of ['Read more', 'Show less']) assert.ok(strings.includes(key), key)
  })
})
