import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'
import { BROWSER_PALETTES } from '../../app/browser-appearance.mjs'

// PeerChat is drawn like AI Chat: the same colors, the same round buttons
// around the message box, the same bar at the top, and a sender's name over
// the bubble the way AI Chat names the model over an answer.
const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
const screen = await read('../../app/peerchat/PeerChatScreen.tsx')
const aiChat = await read('../../app/ai/AIChatScreen.tsx')
const aiColors = await read('../../app/ai/ai-colors.ts')

const SHARED = ['background', 'surface', 'input', 'border', 'text', 'muted', 'accent', 'accentSoft', 'danger', 'selfBubble', 'peerBubble', 'code']

function palette (name) {
  const start = aiColors.indexOf(`export const ${name}: AIChatColors = {`)
  assert.ok(start !== -1, name)
  const body = aiColors.slice(start, aiColors.indexOf('\n}', start))
  return Object.fromEntries([...body.matchAll(/^ {2}(\w+): '(#[0-9a-f]{6})'/gm)].map((match) => match.slice(1)))
}

test('PeerChat and AI Chat take their colors from one place', () => {
  for (const name of ['AI_CHAT_DARK', 'AI_CHAT_LIGHT']) {
    assert.deepEqual(Object.keys(palette(name)).sort(), [...SHARED].sort(), name)
  }
  assert.match(aiChat, /import \{ AI_CHAT_DARK, AI_CHAT_LIGHT, type AIChatColors \} from '\.\/ai-colors'/)
  assert.match(aiChat, /const colors = isDark \? AI_CHAT_DARK : AI_CHAT_LIGHT/)
  assert.match(screen, /import \{ AI_CHAT_DARK, AI_CHAT_LIGHT \} from '\.\.\/ai\/ai-colors'/)
  assert.match(screen, /const darkColors = \{\s+\.\.\.AI_CHAT_DARK,/)
  assert.match(screen, /const lightColors = \{\s+\.\.\.AI_CHAT_LIGHT,/)

  // Neither screen keeps a copy of its own that could drift.
  for (const [name, code] of [['PeerChat', screen], ['AI Chat', aiChat]]) {
    for (const key of SHARED) {
      assert.doesNotMatch(code, new RegExp(`^ {2}${key}: '#`, 'm'), `${name} sets ${key} itself`)
    }
  }
})

// Two greys a few values apart showed as a band across the bottom of the
// screen, where the shell paints the safe area behind the home indicator.
test('the shared colors still match the browser shell around them', () => {
  assert.equal(palette('AI_CHAT_DARK').background, BROWSER_PALETTES.dark.shell)
  assert.equal(palette('AI_CHAT_LIGHT').background, BROWSER_PALETTES.light.shell)
})

test('only who is online has colors of PeerChat\'s own', () => {
  for (const name of ['darkColors', 'lightColors']) {
    const start = screen.indexOf(`const ${name} = {`)
    const body = screen.slice(start, screen.indexOf('\n}', start))
    const own = [...body.matchAll(/^ {2}(\w+): '#/gm)].map((match) => match[1])
    assert.deepEqual(own, ['success', 'idle', 'idleText'], name)
  }
})

// The end of the JSX opening tag that starts at `from`, past strings, braces
// and comments.
function openingTag (source, from) {
  let depth = 0
  let quote = null
  for (let i = from + 1; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === '/' && source[i + 1] === '/') {
      i = source.indexOf('\n', i)
      continue
    }
    if (c === '/' && source[i + 1] === '*') {
      i = source.indexOf('*/', i) + 1
      continue
    }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return { end: i + 1, selfClosing: source[i - 1] === '/' }
  }
  throw new Error(`The tag at ${from} never ends`)
}

// Every <Pressable>, with its opening tag and what it holds itself, leaving
// out any Pressable inside it.
function pressables (source) {
  const open = /<Pressable\b/g
  const close = '</Pressable>'
  const found = []
  for (const match of source.matchAll(open)) {
    const tag = openingTag(source, match.index)
    let body = ''
    if (!tag.selfClosing) {
      let depth = 1
      let at = tag.end
      let from = tag.end
      while (depth > 0) {
        const nextClose = source.indexOf(close, at)
        assert.ok(nextClose !== -1, `the Pressable at ${match.index} is never closed`)
        const nextOpen = new RegExp(open.source, 'g')
        nextOpen.lastIndex = at
        const inner = nextOpen.exec(source)
        if (inner && inner.index < nextClose) {
          const innerTag = openingTag(source, inner.index)
          if (depth === 1) body += source.slice(from, inner.index)
          if (!innerTag.selfClosing) depth++
          at = innerTag.end
          if (depth === 1) from = at
        } else {
          if (depth === 1) body += source.slice(from, nextClose)
          depth--
          at = nextClose + close.length
          from = at
        }
      }
    }
    found.push({ line: source.slice(0, match.index).split('\n').length, tag: source.slice(match.index, tag.end), body })
  }
  return found
}

// A screen reader says nothing useful for a button that is only a picture.
test('every button that is only an icon says what it does', () => {
  for (const [name, code] of [['PeerChat', screen], ['AI Chat', aiChat]]) {
    const buttons = pressables(code)
    assert.equal(buttons.length, (code.match(/<Pressable\b/g) || []).length, `${name} has every button found`)
    const iconOnly = buttons.filter(({ body }) => {
      const parts = [...body.matchAll(/<([A-Z]\w*)\b/g)].map((match) => match[1])
      return parts.some((part) => /Icon$/.test(part)) &&
        parts.every((part) => /Icon$/.test(part) || part === 'View' || part === 'Image' || part === 'ActivityIndicator')
    })
    assert.ok(iconOnly.length >= 8, `${name} has icon buttons`)
    for (const button of iconOnly) {
      assert.match(button.tag, /accessibilityLabel=/, `${name} line ${button.line} has an icon button with no label`)
    }
  }
})

test('the scanner finds a button with no label', () => {
  const [button] = pressables("<Pressable\n  // a 'comment' > here\n  onPress={() => go(a > b)}\n>\n  <BackIcon />\n</Pressable>")
  assert.doesNotMatch(button.tag, /accessibilityLabel=/)
  assert.match(button.body, /<BackIcon \/>/)
})

test('the message box has AI Chat\'s round buttons, each with its name', () => {
  const box = screen.slice(screen.indexOf("accessibilityLabel={t('Choose emoji')}"), screen.indexOf("placeholder={t('Message')}"))
  // The emoji button was the text ":)" and attach a "+".
  assert.match(box, /<SmileIcon width=\{20\} height=\{20\} color=\{showComposerEmoji \? colors\.accent : colors\.muted\} \/>/)
  assert.match(box, /accessibilityLabel=\{t\('Attach file'\)\}[\s\S]+<PaperclipIcon /)
  assert.doesNotMatch(box, />:\)</)
  assert.doesNotMatch(box, />\+</)
  assert.match(box, /accessibilityState=\{\{ disabled: !canWrite, expanded: showComposerEmoji \}\}/)
  assert.match(screen, /composerButton: \{ alignItems: 'center', borderRadius: 21, borderWidth: 1, height: 42, justifyContent: 'center', width: 42 \}/)

  const send = screen.slice(screen.indexOf("accessibilityLabel={t('Send')}"), screen.indexOf('<SendIcon width={20}'))
  assert.match(send, /disabled=\{!canSend\}/)
  assert.match(send, /onPress=\{sendMessage\}/)
  assert.match(screen, /const canSend = canWrite && !!composer\.trim\(\)/)
  // The buttons stay level with the middle of a growing box (173b009b).
  assert.match(screen, /composer: \{ alignItems: 'center', borderTopWidth: 1, flexDirection: 'row'/)
})

test('a sender\'s name sits over the bubble, not inside it', () => {
  const row = screen.slice(screen.indexOf('renderItem={({ item, index }) => {'), screen.indexOf('ListEmptyComponent={('))
  const name = row.indexOf('{!item.self && !item.system && !place?.grouped && (')
  const bubble = row.indexOf('<PressPop')
  assert.ok(name !== -1 && bubble > name, 'the name comes before the bubble')
  assert.equal(row.indexOf('openMessageSenderProfile(item)', bubble), -1)
  // While picking messages to forward, a tap on the name picks its message.
  assert.match(row.slice(name, bubble), /if \(selectedMessageIds\) toggleSelectedMessage\(item\)\s+else openMessageSenderProfile\(item\)/)
  // A notice such as who joined is plain grey text, not a bubble.
  assert.match(row, /backgroundColor: item\.system \? 'transparent'/)
  assert.match(row, /\{item\.system\s+\? <Text style=\{\[styles\.systemMessageText, \{ color: colors\.muted \}\]\}>\{item\.message\}<\/Text>/)
})

// Holding a link's card opened the page, as a Pressable with no long press
// of its own takes a long press as a tap.
test('a long press anywhere in a bubble opens the message\'s actions', () => {
  const row = screen.slice(screen.indexOf('renderItem={({ item, index }) => {'), screen.indexOf('ListEmptyComponent={('))
  const bubble = row.slice(row.indexOf('<PressPop'), row.indexOf('</PressPop>'))
  const inner = pressables(bubble.slice(bubble.indexOf('>') + 1))
  assert.ok(inner.length >= 2, 'the quote and Read more')
  for (const button of inner) {
    assert.match(button.tag, /onLongPress=\{holdMessage\}/, button.tag.split('\n')[0])
  }
  for (const part of ['PeerChatAttachment', 'PeerChatLinkCard']) {
    const at = bubble.indexOf(`<${part}`)
    assert.ok(at !== -1, part)
    assert.match(bubble.slice(at, openingTag(bubble, at).end), /onShowActions=\{holdMessage\}/, part)
  }
  const card = screen.slice(screen.indexOf('function PeerChatLinkCard ('), screen.indexOf('function PeerChatAttachment ('))
  assert.match(card, /onLongPress=\{onShowActions\}\s+onPress=\{\(\) => onOpenUrl\(preview\.url \|\| ''\)\}/)
})

test('PeerChat goes back to the newest message with AI Chat\'s button', () => {
  assert.match(screen, /import \{ ToLatest \} from '\.\.\/ai\/ListFollow'/)
  assert.match(screen, /\{showScrollToLatest && !isSearching && \(\s+<ToLatest\s+colors=\{colors\}/)
  assert.doesNotMatch(screen, /scrollToLatest:/)
})

test('the chat\'s bar reads as AI Chat\'s: back, title on the left, round buttons', () => {
  const bar = screen.slice(screen.indexOf('  if (activeRoom) {'), screen.indexOf('<Modal', screen.indexOf('  if (activeRoom) {')))
  assert.match(bar, /accessibilityLabel=\{t\('Back'\)\}[\s\S]{0,200}onPress=\{leaveActiveRoom\}/)
  // How the room is doing is grey words after a dot, not green words.
  assert.match(bar, /\{headerDot && <View style=\{\[styles\.connectionDot, \{ backgroundColor: headerDot \}\]\} \/>\}/)
  assert.match(bar, /<Text numberOfLines=\{1\} style=\{\[styles\.connectionText, \{ color: colors\.muted \}\]\}>/)
  assert.doesNotMatch(bar, /colors\.success/)
  assert.match(screen, /headerAction: \{ alignItems: 'center', borderRadius: 22, justifyContent: 'center', minHeight: 44, minWidth: 44 \}/)
})

// The two bars share one layout, and Android reuses a view from one for the
// other with its old label: on an emulator the room's title read "Find
// people" and the list's "Back". A button named outright keeps its own.
test('every button in the list\'s bar and the room\'s bar has its own name', () => {
  const room = screen.indexOf('  if (activeRoom) {')
  const roomAt = screen.indexOf('<View style={[styles.chatHeader', room)
  const roomBar = screen.slice(roomAt, screen.indexOf('<Modal', roomAt))
  const listAt = screen.indexOf('<View style={[styles.chatHeader', roomAt + 1)
  const listBar = screen.slice(listAt, screen.indexOf('<FlatList', listAt))
  for (const [name, bar, count] of [['room', roomBar, 4], ['list', listBar, 3]]) {
    const buttons = pressables(bar)
    assert.equal(buttons.length, count, `${name} bar buttons`)
    for (const button of buttons) assert.match(button.tag, /accessibilityLabel=/, `${name} bar, line ${button.line}`)
  }
  assert.match(roomBar, /accessibilityLabel=\{`\$\{activeRoom\.name\}, \$\{formatRoomConnection\(activeRoom\)\}`\}/)
  assert.match(listBar, /accessibilityLabel=\{`PeerChat, \$\{profileLine\}`\}/)
  assert.match(listBar, /style=\{\[styles\.connectionText, \{ color: colors\.muted \}\]\}>\{profileLine\}<\/Text>/)
})

test('the chat list is quieter: grey presence after a dot, rows with no lines', () => {
  const row = screen.slice(screen.indexOf('  function renderRoomRow ('), screen.indexOf('  function renderSearchResult ('))
  assert.match(row, /const dot = roomDotColor\(item, colors\)/)
  assert.match(row, /<Text style=\{\[styles\.roomPeerCount, \{ color: colors\.muted \}\]\}>/)
  assert.doesNotMatch(row, /colors\.success|borderBottomColor/)
  assert.doesNotMatch(screen, /roomRow: \{[^}]*borderBottomWidth/)
  assert.match(screen, /function roomDotColor \(room: PeerChatListedRoom, colors: typeof lightColors\) \{\s+if \(!isRoomOnline\(room\)\) return null\s+return isRoomIdle\(room\) \? colors\.idle : colors\.success/)
})

// As on the desktop: in the chat list only Create group and Join group have
// an outline, not the bar or the search box, and a pressed row's grey stops
// short of the search box.
test('the chat list has outlines only on its two buttons, and room under the search box', () => {
  // The list's bar is the one drawn after the list's rows.
  const listAt = screen.indexOf('<View style={[styles.chatHeader', screen.indexOf('  function renderRoomRow ('))
  assert.ok(listAt > 0)
  assert.equal(screen.slice(listAt, screen.indexOf('>', listAt) + 1), '<View style={[styles.chatHeader, styles.listBar]}>')
  assert.match(screen, /\n {2}listBar: \{ borderBottomWidth: 0 \},/)
  assert.match(screen, /style=\{\[styles\.roomSearchInput, \{ backgroundColor: colors\.input, color: colors\.text \}\]\}/)
  assert.doesNotMatch(screen, /roomSearchInput: \{[^}]*border(?:Width|Color)/)
  assert.match(screen, /landingHeader: \{ gap: 12, paddingBottom: 8, paddingHorizontal: 16, paddingTop: 14 \},/)
  // The two buttons keep theirs.
  assert.match(screen, /quickAction: \{[^}]*borderWidth: 1,/)
  assert.match(screen, /: \{ backgroundColor: colors\.surface, borderColor: colors\.border \},/)
})

// The help AI Chat answers from names the buttons as they look, and the
// screen draws them that way.
test('PeerChat\'s help names the buttons by how they look', async () => {
  const help = await read('../../app/ai/peersky-help.mjs')
  assert.match(help, /Tap the paperclip \("Attach file"\) left of the message box/)
  assert.doesNotMatch(help, /Tap "\+" \("Attach file"\)/)
  assert.match(help, /the magnifier at the top \("Find people"\)/)
  assert.match(help, /the gear button \("PeerChat settings"\)/)
  assert.match(help, /the share button at the top right \("Share room"\)/)

  const iconFor = (label) => {
    const at = screen.indexOf(`accessibilityLabel={t('${label}')}`)
    assert.ok(at !== -1, label)
    const button = screen.slice(at, screen.indexOf('</Pressable>', at))
    return button.match(/<(\w+Icon) /)?.[1]
  }
  assert.equal(iconFor('Attach file'), 'PaperclipIcon')
  assert.equal(iconFor('Find people'), 'SearchIcon')
  assert.equal(iconFor('PeerChat settings'), 'GearIcon')
  assert.equal(iconFor('Share room'), 'ShareIcon')
})

// Every button or field the help puts in quotes is still on a PeerChat
// screen, so a renamed one never leaves the AI with steps that do not match.
test('every name PeerChat\'s help quotes is still on PeerChat\'s screens', async () => {
  const { PEERSKY_HELP } = await import('../../app/ai/peersky-help.mjs')
  const parts = PEERSKY_HELP.split(/^## /m).filter((part) => part.startsWith('PeerChat'))
  const names = new Set(parts.flatMap((part) => [...part.matchAll(/"([^"]+)"/g)].map((match) => match[1])))
  assert.ok(names.size > 30, `only ${names.size} names`)

  const dir = new URL('../../app/peerchat/', import.meta.url)
  const files = (await readdir(dir)).filter((name) => /\.(?:tsx?|mjs)$/.test(name))
  const source = (await Promise.all(files.map((name) => readFile(new URL(name, dir), 'utf8')))).join('\n')
  for (const name of names) {
    // "Requests" reads "Requests (2)" on screen.
    const shown = source.includes(`'${name}'`) || source.includes(`'${name} (`)
    assert.ok(shown, `the help names "${name}", which no PeerChat screen shows`)
  }
})
