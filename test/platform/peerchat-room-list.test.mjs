import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

// The pin sat left of the time, which is wider on some rows ("10:42 AM") than
// on others ("02 Oct"), so pins wandered across the list instead of lining up.
test('chat list rows put the pin last, on a line of its own under the time', () => {
  const meta = screen.slice(screen.indexOf('<View style={styles.roomMeta}>'), screen.indexOf('{formatRoomConnection(item, true)}'))
  const time = meta.indexOf('formatRoomTime(item)')
  const state = meta.indexOf('<View style={styles.roomStateRow}>')
  assert.ok(time !== -1 && state > time, 'the time comes first, on its own line')

  const row = meta.slice(state, meta.indexOf('styles.roomPeerCount'))
  const badge = row.indexOf('styles.unreadBadge')
  const mute = row.indexOf('<MuteIcon')
  const pin = row.indexOf('<PinIcon')
  assert.ok(badge !== -1 && badge < mute && mute < pin, 'unread count, then mute, then pin')
})

// One bubble read "@ 2" for a mention and two messages. They are two now, the
// mention first, and a muted chat greys its count but still shows a mention.
test('mentions and messages have bubbles of their own, and a muted chat greys its count', () => {
  const row = screen.slice(screen.indexOf('<View style={styles.roomStateRow}>'), screen.indexOf('<MuteIcon'))
  const mention = row.indexOf('{item.unreadMentions} @')
  const count = row.indexOf('>{item.unreadCount}<')
  assert.ok(mention !== -1 && count > mention, 'the mention bubble, then the count')
  assert.match(row, /backgroundColor: item\.isMuted \? colors\.muted : colors\.accent/)
  assert.doesNotMatch(row, /'@ ' : ''/)
})

test('a row keeps the same height with or without a pin or unread count', () => {
  assert.match(screen, /roomStateRow: \{[^}]*minHeight: 18/)
  assert.match(screen, /roomTime: \{[^}]*minHeight: ROOM_STATE_ICON_SIZE/)
})

// A room with no messages used to show the start of its room key as its
// preview, which in an older room is the room's secret. The desktop says
// "No messages yet", and now the phone does too.
test('a room with no messages yet says so instead of showing its key', () => {
  assert.match(screen, /\? t\('\{name\}: \{message\}', \{ name: item\.lastMessage\.senderName, message: item\.lastMessage\.message \}\)\s+: t\('No messages yet'\)/)
  assert.doesNotMatch(screen, /item\.roomKey\.slice\(0, 10\)/)
})

// A chat with words typed and not sent looked like any other in the list, so
// they were easy to forget. It says "Draft:" now, as other chat apps do.
test('a chat with an unsent draft shows it in place of its last message', () => {
  const row = screen.slice(screen.indexOf('  function renderRoomRow ('), screen.indexOf('  function renderSearchResult ('))
  // The chat opened last has its words in the message box, the rest in the
  // drafts kept for each chat.
  assert.match(row, /const draft = peerChatDraftPreview\(item\.roomKey === composerRoomKeyRef\.current \? composer : draftsRef\.current\[item\.roomKey\]\)/)
  // "Draft:" where each language puts it, in the accent colour.
  assert.match(row, /const \[draftBefore, draftAfter\] = textAround\(t\('Draft: \{message\}'\), '\{message\}'\)/)
  assert.match(row, /<Text style=\{\{ color: colors\.accent \}\}>\{draftBefore\}<\/Text>\s+\{draft\}\s+<Text style=\{\{ color: colors\.accent \}\}>\{draftAfter\}<\/Text>/)
  assert.ok(row.indexOf('{draft\n') < row.indexOf('item.lastMessage\n'), 'the draft comes before the last message')
  // Mentions and unread counts still show, and a draft is not one of them.
  assert.match(row, /item\.unreadMentions > 0 &&/)
  assert.match(row, /item\.unreadCount > 0 &&/)
  assert.doesNotMatch(row, /draft[^\n]*unread|unread[^\n]*draft/i)
})
