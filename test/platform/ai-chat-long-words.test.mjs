import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'
import { normalizeAgent } from '@p2plabs/peer-llm'
import { agentEmojiEntries, emojiName, findAgentEmoji } from '../../app/ai/agent-emoji.mjs'
import { createPeerChatEmojiEntries } from '../../app/peerchat/emoji-search.mjs'

// Long words in AI Chat and agent chats: Read more on a long message of the
// person's, the message box full screen, and the emoji picker for an
// agent's picture. As PeerSky Desktop has them (ai-chat msg-actions.js,
// emoji-picker.js).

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
    assert.match(screen, /<MessageActions\n\s+busy=\{answering\}\n\s+colors=\{colors\}\n\s+text=\{item\.content\}\n(?:\s+[a-zA-Z]+=\{[^\n]+\}\n)*\s+onEdit=/)
    assert.match(chat, /<MessageActions busy=\{busy\} colors=\{colors\} text=\{content\} onEdit=/)
    for (const key of ['Read more', 'Show less']) assert.ok(strings.includes(key), key)
  })

  // His words: "Expand input box option when i edit the ai-chat message.. both on desktop and phone!"
  test('the message box offers Full screen while a message is edited and once its words fill it, in both chats', async () => {
    const actions = await read('app/ai/MessageActions.tsx')
    assert.match(actions, /export const TALL_WORDS = 64/)
    assert.match(actions, /setTall\(event\.nativeEvent\.contentSize\.height > TALL_WORDS\)/)
    // Full screen and back, with Send, and the edit's own Cancel there too.
    assert.match(actions, /accessibilityLabel=\{t\('Full screen'\)\}/)
    assert.match(actions, /accessibilityLabel=\{t\('Exit full screen'\)\}/)
    assert.match(actions, /onRequestClose=\{onClose\}/)
    assert.match(actions, /\{editing !== null && <EditingBar colors=\{colors\} text=\{editing\} onCancel=\{onCancelEdit\} \/>\}/)
    assert.match(actions, /autoFocus\n\s+importantForAutofill='no'\n\s+maxLength=\{maxLength\}\n\s+multiline/)
    for (const name of ['AIChatScreen', 'AgentChat']) {
      const code = await read(`app/ai/${name}.tsx`)
      assert.match(code, /const offerFullScreen = tallWords\.tall \|\| editing !== null/, name)
      assert.match(code, /onContentSizeChange=\{tallWords\.onContentSizeChange\}/, name)
      assert.match(code, /\{offerFullScreen && <FullScreenButton colors=\{colors\} onPress=\{\(\) => setFullScreen\(true\)\} \/>\}/, name)
      // The same words as the small box: one draft, one send.
      assert.match(code, /<FullScreenEditor\n\s+visible=\{fullScreen\}\n\s+colors=\{colors\}\n\s+value=\{composer\}\n\s+placeholder=\{placeholder\}/, name)
      assert.match(code, /onSend=\{\(\) => \{\n\s+setFullScreen\(false\)\n\s+void send\(\)\n\s+\}\}/, name)
      assert.match(code, /onCancelEdit=\{\(\) => \{\n\s+setFullScreen\(false\)\n\s+endEdit\(\)\n\s+\}\}/, name)
      assert.match(code, /\n {2}composerInputRoomy: \{ paddingRight: 36 \},\n/, name)
    }
    // What the keyboard puts back just after a send is not kept, in either box.
    const screen = await read('app/ai/AIChatScreen.tsx')
    assert.equal((screen.match(/onChangeText=\{typeInBox\}/g) || []).length, 2)
    for (const key of ['Full screen', 'Exit full screen', 'Send', 'Message']) assert.ok(strings.includes(key), key)
  })

  // His words: "In agent, type emoji is just showing text, it should give emoji popup right?"
  test('the agent editor\'s emoji field has a picker with every emoji PeerChat has, found by its words', async () => {
    const raw = JSON.parse(await read('assets/peerchat/emojilib-emoji-en-US.json'))
    let reads = 0
    const entries = agentEmojiEntries(() => { reads++; return raw })
    assert.equal(agentEmojiEntries(() => { reads++; return raw }), entries)
    assert.equal(reads, 1)
    assert.ok(entries.length > 1800)
    // Each one is a picture an agent may have.
    for (const { emoji } of entries) assert.equal(normalizeAgent({ name: 'A', picture: emoji, instructions: 'x' }).picture, emoji, emoji)
    // A word a name starts with comes first: the cats before "education".
    const cats = findAgentEmoji(entries, 'cat').slice(0, 9).map((entry) => entry.emoji)
    assert.deepEqual(cats, ['😺', '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾'])
    assert.equal(findAgentEmoji(entries, ''), entries)
    assert.deepEqual(findAgentEmoji(entries, 'zzzzzz'), [])
    const few = createPeerChatEmojiEntries({ '🎓': ['graduation_cap', 'education'], '🐈': ['cat'] })
    assert.deepEqual(findAgentEmoji(few, ' CAT ').map((entry) => entry.emoji), ['🐈', '🎓'])
    assert.equal(emojiName({ emoji: '😺', keywords: ['grinning_cat'] }), 'grinning cat')
    assert.equal(emojiName({ emoji: '😺', keywords: [] }), '😺')

    const editor = await read('app/ai/AgentEditor.tsx')
    assert.match(editor, /accessibilityLabel=\{t\('Choose emoji'\)\}/)
    assert.match(editor, /setEmojiQuery\(''\)\n\s+setPicker\('emoji'\)/)
    assert.match(editor, /agentEmojiEntries\(\(\) => require\('\.\.\/\.\.\/assets\/peerchat\/emojilib-emoji-en-US\.json'\)\)/)
    // A pick is the picture, as if typed; typing still sets it as before.
    assert.match(editor, /function pickEmoji \(value: string\) \{\n\s+setEmoji\(value\)\n\s+change\(\{ picture: value \}\)\n\s+setPicker\(''\)\n\s+\}/)
    assert.match(editor, /if \(value\.trim\(\)\) change\(\{ picture: value\.trim\(\) \}\)/)
    assert.match(editor, /onRequestClose=\{\(\) => \(picker \? setPicker\(''\) :/)
    // Its search is typed in over the keyboard, not under it.
    assert.match(editor, /\{picker === 'emoji' && \(\n\s+<KeyboardAvoidingView behavior='padding' style=\{styles\.overlay\}>/)
    assert.match(editor, /\n {2}emojiSheet: \{ flexShrink: 1, height: '75%' \},\n/)
    for (const key of ['Choose emoji', 'Search emoji, e.g. cat', 'No emoji found', 'Close', 'Or type an emoji']) assert.ok(strings.includes(key), key)
  })
})
