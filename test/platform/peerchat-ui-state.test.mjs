import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

import {
  parsePeerChatUiState,
  PEERCHAT_MAX_DRAFTS,
  PEERCHAT_MAX_TAB_ROOMS,
  PEERCHAT_RECENT_EMOJI_MAX,
  peerChatRoomForTab,
  recordRecentEmoji,
  PEERCHAT_DRAFT_MAX_CHARACTERS,
  PEERCHAT_DRAFT_PREVIEW_CHARACTERS,
  peerChatDraftPreview,
  PEERCHAT_UI_STATE_MAX_BYTES,
  serializePeerChatUiState,
  setPeerChatDraft,
  setPeerChatReply,
  setPeerChatTabRoom,
  PEERCHAT_MAX_REPLIES,
  PEERCHAT_REPLY_LIMITS
} from '../../app/peerchat/ui-state.mjs'
import {
  MAX_PEERCHAT_PROFILE_NAME_LENGTH,
  MAX_PEERCHAT_REPLY_ID_LENGTH,
  MAX_PEERCHAT_REPLY_SENDER_LENGTH,
  MAX_PEERCHAT_REPLY_TEXT_LENGTH
} from '../../backend/peerchat/protocol.mjs'

const ROOM_A = 'ab'.repeat(32)
const ROOM_B = 'cd'.repeat(32)

test('PeerChat UI state restores an active room and its draft', () => {
  const restored = parsePeerChatUiState(serializePeerChatUiState({
    activeRoomKey: ROOM_A,
    drafts: { [ROOM_A]: 'Unsent message' }
  }))

  assert.deepEqual(restored, {
    activeRoomKey: ROOM_A,
    drafts: { [ROOM_A]: 'Unsent message' },
    recentEmojis: [],
    tabRooms: {},
    replies: {}
  })
})

// There was one draft for the whole app, so opening another chat threw away
// what you had typed in the last one.
test('every chat keeps its own draft until it is sent', () => {
  let drafts = setPeerChatDraft({}, ROOM_A, 'for A')
  drafts = setPeerChatDraft(drafts, ROOM_B, 'for B')
  assert.deepEqual(drafts, { [ROOM_B]: 'for B', [ROOM_A]: 'for A' })
  // Newest first, so a full file drops the oldest.
  assert.deepEqual(Object.keys(setPeerChatDraft(drafts, ROOM_A, 'for A again')), [ROOM_A, ROOM_B])
  // Sending empties the composer, and that removes the draft.
  assert.deepEqual(setPeerChatDraft(drafts, ROOM_B, ''), { [ROOM_A]: 'for A' })
  assert.deepEqual(setPeerChatDraft(drafts, 'not a room', 'x'), drafts)

  const restored = parsePeerChatUiState(serializePeerChatUiState({ activeRoomKey: null, drafts }))
  assert.deepEqual(restored.drafts, drafts)
})

test('the drafts are bounded in number and in size', () => {
  let drafts = {}
  for (let index = 0; index < PEERCHAT_MAX_DRAFTS + 5; index += 1) {
    drafts = setPeerChatDraft(drafts, index.toString(16).padStart(64, '0'), `draft ${index}`)
  }
  assert.equal(Object.keys(drafts).length, PEERCHAT_MAX_DRAFTS)
  assert.equal(drafts[(PEERCHAT_MAX_DRAFTS + 4).toString(16).padStart(64, '0')], `draft ${PEERCHAT_MAX_DRAFTS + 4}`)

  const big = 'x'.repeat(PEERCHAT_DRAFT_MAX_CHARACTERS)
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [index.toString(16).padStart(64, 'a'), big]))
  const serialized = serializePeerChatUiState({ activeRoomKey: null, drafts: many })
  assert.ok(serialized.length <= PEERCHAT_UI_STATE_MAX_BYTES)
  // The newest are the ones kept.
  assert.ok(Object.keys(JSON.parse(serialized).drafts)[0] === Object.keys(many)[0])
})

test('a file from before drafts were per chat keeps its one draft', () => {
  assert.deepEqual(parsePeerChatUiState(JSON.stringify({
    version: 1,
    activeRoomKey: ROOM_A,
    draftRoomKey: ROOM_B,
    draft: 'Unsent'
  })), {
    activeRoomKey: ROOM_A,
    drafts: { [ROOM_B]: 'Unsent' },
    recentEmojis: [],
    tabRooms: null,
    replies: {}
  })
})

test('PeerChat UI state rejects malformed room keys and stale draft metadata', () => {
  assert.deepEqual(parsePeerChatUiState(JSON.stringify({
    version: 2,
    activeRoomKey: 'invalid',
    drafts: { [ROOM_B]: '', invalid: 'x' }
  })), {
    activeRoomKey: null,
    drafts: {},
    recentEmojis: [],
    tabRooms: null,
    replies: {}
  })
  assert.equal(parsePeerChatUiState('{invalid').activeRoomKey, null)
  assert.deepEqual(parsePeerChatUiState('x'.repeat(PEERCHAT_UI_STATE_MAX_BYTES + 1)).drafts, {})
})

test('PeerChat UI state bounds persisted Unicode drafts without splitting characters', () => {
  const oversized = '😀'.repeat(PEERCHAT_DRAFT_MAX_CHARACTERS + 1)
  const restored = parsePeerChatUiState(serializePeerChatUiState({
    activeRoomKey: ROOM_A,
    drafts: { [ROOM_A]: oversized }
  }))

  assert.equal(Array.from(restored.drafts[ROOM_A]).length, PEERCHAT_DRAFT_MAX_CHARACTERS)
  assert.equal(restored.drafts[ROOM_A].endsWith('😀'), true)
})

// The chat list shows a draft after "Draft:", in one line like a last message.
test('the chat list shows a draft by its first line with words in it', () => {
  assert.equal(peerChatDraftPreview('See you at 5'), 'See you at 5')
  assert.equal(peerChatDraftPreview('\n\n   first words  \nsecond line'), 'first words')
  assert.equal(peerChatDraftPreview('one\r\ntwo'), 'one')
  assert.equal(peerChatDraftPreview('one\u2028two'), 'one')
  // Only spaces or nothing is no draft.
  for (const empty of ['', '   ', '\n \t\n', null, undefined, 42, {}]) assert.equal(peerChatDraftPreview(empty), '')
  // A long one is cut like a last message, never through a character.
  const long = peerChatDraftPreview('😀'.repeat(PEERCHAT_DRAFT_MAX_CHARACTERS))
  assert.equal(Array.from(long).length, PEERCHAT_DRAFT_PREVIEW_CHARACTERS)
  assert.equal(long, '😀'.repeat(PEERCHAT_DRAFT_PREVIEW_CHARACTERS))
  assert.equal(peerChatDraftPreview('x'.repeat(5000)).length, PEERCHAT_DRAFT_PREVIEW_CHARACTERS)
})

test('the screen puts back a chat\'s draft when it opens', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  assert.match(screen, /if \(composerRoomKeyRef\.current !== room\.roomKey\) setComposer\(draftsRef\.current\[room\.roomKey\] \|\| ''\)/)
  assert.match(screen, /draftsRef\.current = setPeerChatDraft\(draftsRef\.current, composerRoomKeyRef\.current, composer\)/)
  // Leaving a chat for good takes its draft with it.
  assert.match(screen, /draftsRef\.current = setPeerChatDraft\(draftsRef\.current, room\.roomKey, ''\)/)
})

// Every PeerChat tab used to show whichever chat the screen last had open, so
// a tab on one chat and a tab on another always showed the same one.
test('each tab keeps its own chat', () => {
  let tabRooms = setPeerChatTabRoom({}, 'tab-1', ROOM_A)
  tabRooms = setPeerChatTabRoom(tabRooms, 'tab-2', ROOM_B)
  assert.deepEqual(tabRooms, { 'tab-2': ROOM_B, 'tab-1': ROOM_A })
  // Back on the list, the tab has no chat to come back to.
  assert.deepEqual(setPeerChatTabRoom(tabRooms, 'tab-2', null), { 'tab-1': ROOM_A })
  assert.deepEqual(setPeerChatTabRoom(tabRooms, '../tab', ROOM_A), tabRooms)
  assert.deepEqual(setPeerChatTabRoom(tabRooms, 'tab-3', 'not a room'), tabRooms)

  const restored = parsePeerChatUiState(serializePeerChatUiState({ activeRoomKey: ROOM_B, drafts: {}, tabRooms }))
  assert.equal(peerChatRoomForTab(restored, 'tab-1'), ROOM_A)
  assert.equal(peerChatRoomForTab(restored, 'tab-2'), ROOM_B)
  // A tab that never opened a chat starts on the list, whatever was open last.
  assert.equal(peerChatRoomForTab(restored, 'tab-3'), null)
  assert.equal(peerChatRoomForTab(restored, null), null)

  // Saved before tabs had chats of their own: the last chat is all there is.
  const older = parsePeerChatUiState(JSON.stringify({ version: 2, activeRoomKey: ROOM_A, drafts: {} }))
  assert.equal(older.tabRooms, null)
  assert.equal(peerChatRoomForTab(older, 'tab-3'), ROOM_A)
})

test('the one PeerChat screen follows the tab it is shown in', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const shell = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')

  // The browser says which tab is showing, and the open chat names that tab.
  assert.match(shell, /tabId=\{browserTabsState\.activeTabId\}\s+onRoomTitleChange=\{showPeerChatRoomTitle\}/)
  // Switching tabs moves the screen to that tab's chat, or to the list.
  assert.match(screen, /const roomKey = peerChatRoomForTab\(uiStateRef\.current, tabId\)/)
  assert.match(screen, /if \(room\) \{\s+if \(activeRoomRef\.current\?\.roomKey !== room\.roomKey\) openRoom\(room\)\s+\} else \{\s+leaveActiveRoom\(\)/)
  // Whatever it opens is remembered for the tab it is showing.
  assert.match(screen, /tabRooms: setPeerChatTabRoom\(uiStateRef\.current\.tabRooms, shownTabIdRef\.current, activeRoom\?\.roomKey \|\| null\)/)
  // An invite opened into a new tab wins over that tab's empty list, so the
  // tab switch is handled before it.
  assert.ok(screen.indexOf('const roomKey = peerChatRoomForTab(uiStateRef.current, tabId)') <
    screen.indexOf('if (!requestedRoomKey || !isInitialized || !profile?.username) return'))
  assert.match(screen, /const savedRoomKey = requestedRoomKey \? null : peerChatRoomForTab\(restoredUiState, tabId\)/)
  // A room that moved to a new key carries on under it, in every tab.
  assert.match(screen, /const restoredRoomKey = savedRoomKey \? shownKey\(savedRoomKey\) : null/)
  assert.match(screen, /const shown = roomKey \? movedRoomsRef\.current\[roomKey\] \|\| roomKey : null/)

  // An invite is read once and kept out of the tab's address, where its room
  // key showed and opened the invite again after a restart.
  // A shared PeerTunes playlist is left out of the address too, so a restart
  // opens the page where it was, not the playlist again.
  assert.match(shell, /const appUrl = `\$\{getRuntimeAppUrl\(app\)\}\$\{invitedRoom \|\| invitedPeer \|\| app === 'peertunes' \? '' : launchSuffix\}`/)
  assert.match(shell, /setPeertunesLaunchSuffix\(launchSuffix\)/)
})

test('the tabs remembered are bounded like the tabs themselves', () => {
  let tabRooms = {}
  for (let index = 0; index < PEERCHAT_MAX_TAB_ROOMS + 5; index += 1) {
    tabRooms = setPeerChatTabRoom(tabRooms, `tab-${index}`, ROOM_A)
  }
  assert.equal(Object.keys(tabRooms).length, PEERCHAT_MAX_TAB_ROOMS)
  assert.equal(Object.keys(tabRooms)[0], `tab-${PEERCHAT_MAX_TAB_ROOMS + 4}`)
  assert.deepEqual(parsePeerChatUiState(JSON.stringify({ version: 2, drafts: {}, tabRooms: { 'tab-1': 'x', 'a b': ROOM_A } })).tabRooms, {})
})

// Desktop keeps a Recent row at the top of its emoji panel. The phone had no
// memory of what you had picked, so every choice started from the full list.
test('PeerChat recent emojis keep the newest first without repeats', () => {
  let recents = []
  for (const emoji of ['\u{1F600}', '\u2764\uFE0F', '\u{1F600}', '\u{1F389}']) {
    recents = recordRecentEmoji(recents, emoji)
  }

  assert.deepEqual(recents, ['\u{1F389}', '\u{1F600}', '\u2764\uFE0F'])
})

test('PeerChat recent emojis stop at the cap', () => {
  let recents = []
  for (let index = 0; index < PEERCHAT_RECENT_EMOJI_MAX + 8; index += 1) {
    recents = recordRecentEmoji(recents, String.fromCodePoint(0x1f600 + index))
  }

  assert.equal(recents.length, PEERCHAT_RECENT_EMOJI_MAX)
  assert.equal(recents[0], String.fromCodePoint(0x1f600 + PEERCHAT_RECENT_EMOJI_MAX + 7))
})

test('PeerChat recent emojis refuse anything that is not one', () => {
  assert.deepEqual(recordRecentEmoji([], ''), [])
  assert.deepEqual(recordRecentEmoji([], '   '), [])
  assert.deepEqual(recordRecentEmoji([], 'not an emoji'), [])
  assert.deepEqual(recordRecentEmoji([], 'x'.repeat(40)), [])
  assert.deepEqual(recordRecentEmoji([], null), [])
})

test('PeerChat recent emojis survive a round trip', () => {
  const recents = recordRecentEmoji([], '\u{1F389}')
  const restored = parsePeerChatUiState(serializePeerChatUiState({
    activeRoomKey: null,
    drafts: {},
    recentEmojis: recents
  }))

  assert.deepEqual(restored.recentEmojis, recents)
})

test('PeerChat recent emojis survive a file written before they existed', () => {
  const restored = parsePeerChatUiState(JSON.stringify({
    version: 1,
    activeRoomKey: null,
    draftRoomKey: null,
    draft: ''
  }))

  assert.deepEqual(restored.recentEmojis, [])
})

// A long press on a chat offers what that chat can actually do. A room key is
// the way into a room, so it belongs to rooms; a direct message has no way in
// to hand out, and what it needs instead are the two answers to somebody
// behaving badly.
test('a long press offers a room its key and a direct message its answers', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  const sheet = screen.slice(
    screen.indexOf('visible={roomActionTarget !== null}'),
    screen.indexOf('// The preview, plus a plain warning')
  )
  assert.ok(sheet.length > 0)

  // The two arms of the same branch: direct message first, room second.
  const dm = sheet.slice(sheet.indexOf('roomActionTarget.isDM'), sheet.indexOf('Copy room key'))
  assert.match(dm, /t\('Report'\)\}</)
  assert.match(dm, /confirmBlockPeer\(peer\)/)
  assert.match(dm, /isMemberBlocked\(directMessagePeer\(roomActionTarget\)\) \? t\('Unblock'\) : t\('Block'\)/)
  // Neither of these means anything for a conversation with one person.
  assert.doesNotMatch(dm, /Copy room key/)
  assert.doesNotMatch(dm, /Copy invite link/)

  const room = sheet.slice(sheet.indexOf('Copy room key'))
  assert.match(room, /Copy room key/)
  assert.match(room, /Copy invite link/)

  // The report names the conversation it came from, which is the direct
  // message itself when there is no room open behind it.
  assert.match(screen, /function reportMember \(\s+member: PeerChatMember,\s+from: PeerChatListedRoom \| null = activeRoom,/)
  assert.match(screen, /reportMember\(peer, from\)/)
})

// The message list is inverted, and an inverted list lays each row's children
// out bottom to top. Handed over as a fragment, the date divider and the
// message were two children, so the divider landed under the first message of
// its day. One View keeps them in reading order.
test('the date divider sits above the first message of its day', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  const start = screen.indexOf('data={displayedMessages}')
  const list = screen.slice(start, screen.indexOf('ListEmptyComponent=', start))
  assert.ok(start > -1 && list.length > 0)
  assert.match(list, /\n\s*inverted\n/)

  const row = list.slice(list.indexOf('renderItem='))
  assert.match(row, /return \(\s*<View>\s*\{!!dateLabel && dateLabel !== previousDateLabel && \(/)
  assert.doesNotMatch(row, /return \(\s*<>/)
})

// Only the host's editor showed the room's picture, so everyone else opened
// the details and never saw it. Desktop shows it to everyone, and now the
// details are the same for everyone, the host too.
test('room details show the room picture to everyone, not only the host', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const details = screen.slice(screen.indexOf('visible={showRoomInfo}'), screen.indexOf('{!activeRoom.isDM && (\n              <View style={styles.roomProvenance}>'))
  assert.doesNotMatch(details, /isHost/)
  assert.match(details, /accessibilityLabel=\{t\('Picture of \{name\}', \{ name: activeRoom\.name \}\)\}/)
  assert.match(details, /<Image source=\{\{ uri: activeRoom\.avatar \}\} style=\{styles\.roomInfoAvatar\} \/>/)
  assert.match(details, /getRoomInitials\(activeRoom\.name\)/)
})

// A room's picture only ever showed small, with no way to see it full size as
// desktop allows. Tapping it now opens the viewer.
test('tapping a room picture shows it full size', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const view = screen.slice(screen.indexOf('function viewRoomPicture'), screen.indexOf('function openHeaderDetails'))
  // Room info is a modal of its own, so it closes before the viewer opens.
  assert.match(view, /replaceModal\(\s+\(\) => setShowRoomInfo\(false\),\s+\(\) => setMediaTarget\(\{ kind: 'image', label: name, uri: picture \}\)/)

  const details = screen.slice(screen.indexOf('visible={showRoomInfo}'), screen.indexOf('{!activeRoom.isDM && (\n              <View style={styles.roomProvenance}>'))
  assert.match(details, /onPress=\{\(\) => viewRoomPicture\(activeRoom\.name, activeRoom\.avatar\)\}/)
})

// A new room went to the very top of the list, then moved below the pinned
// rooms on the next refresh, right where a finger was reaching for it.
test('a created or joined room takes its place in the list at once', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const router = await readFile(new URL('../../backend/rpc/router.mjs', import.meta.url), 'utf8')
  assert.match(router, /const room = await peerChat\.createRoom\(parseJsonMessage\(req\.data\)\)[\s\S]{0,200}replyJson\(req, \{ ok: true, room, rooms: peerChat\.listRooms\(\) \}\)/)
  assert.match(router, /const room = await peerChat\.joinRoom\(parseJsonMessage\(req\.data\)\)\s+replyJson\(req, \{ ok: true, room, rooms: peerChat\.listRooms\(\) \}\)/)
  assert.match(screen, /setRooms\(\(current\) => response\.rooms \|\| \[response\.room as PeerChatRoom, \.\.\.current\]\)/)
  assert.equal((screen.match(/setRooms\(\(current\) => response\.rooms \|\| \[\n/g) || []).length, 2)
})

// Find had nowhere to scan someone's code, though that is where people go
// looking for someone to add.
test('Find people scans a code from beside its search', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  assert.match(screen, /onPress=\{\(\) => replaceModal\(\(\) => setIsDiscoverOpen\(false\), \(\) => \{ void openInviteScanner\(\) \}\)\}/)
  assert.match(screen, /<QrScanIcon width=\{20\} height=\{20\} color=\{colors\.accent\} \/>/)
})

// On Android the keyboard stayed up over the chat list after the chat's back
// arrow: the message box it was typing into was gone, so nothing let go of it.
test('going back to the chat list puts the keyboard away first', async () => {
  const { readFile } = await import('node:fs/promises')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  assert.match(screen, /const showChatList = useCallback\(\(\) => \{\s+Keyboard\.dismiss\(\)\s+setActiveRoom\(null\)/)
  // Every way back to the list goes through it.
  assert.equal(screen.match(/setActiveRoom\(null\)/g).length, 1)
  assert.match(screen, /setSearchQuery\(''\)\s+showChatList\(\)\s+return true\s+\}, \[showChatList\]\)/)
})

// A reply in progress went when you opened another chat, and only the words
// came back. It is kept with the draft now, in the same locked file.
const REPLY_1 = { id: 'a8d69a45df7c74c2a1e14715ad4cae57', sender: 'peer-1', sn: 'Ada', text: 'Hello from Room A' }
const REPLY_2 = { id: '0f9f2b7ffa827b3cb87743aa64fc42c5', sender: 'peer-2', sn: 'Bo', text: 'Hello from Room B' }

test('every chat keeps what its draft replies to until it is sent or cancelled', () => {
  let replies = setPeerChatReply({}, ROOM_A, REPLY_1)
  replies = setPeerChatReply(replies, ROOM_B, REPLY_2)
  assert.deepEqual(replies, { [ROOM_B]: REPLY_2, [ROOM_A]: REPLY_1 })
  assert.deepEqual(Object.keys(setPeerChatReply(replies, ROOM_A, REPLY_2)), [ROOM_A, ROOM_B])
  // Sending or cancelling clears that chat's reply only.
  assert.deepEqual(setPeerChatReply(replies, ROOM_B, null), { [ROOM_A]: REPLY_1 })
  assert.deepEqual(setPeerChatReply(replies, 'not a room', REPLY_1), replies)

  const restored = parsePeerChatUiState(serializePeerChatUiState({
    activeRoomKey: ROOM_A,
    drafts: { [ROOM_A]: 'my answer' },
    replies
  }))
  assert.deepEqual(restored.replies, replies)
  assert.equal(restored.drafts[ROOM_A], 'my answer')
})

test('a reply is kept as the backend would send it, and nothing else', () => {
  assert.deepEqual(PEERCHAT_REPLY_LIMITS, {
    id: MAX_PEERCHAT_REPLY_ID_LENGTH,
    sender: MAX_PEERCHAT_REPLY_SENDER_LENGTH,
    sn: MAX_PEERCHAT_PROFILE_NAME_LENGTH,
    text: MAX_PEERCHAT_REPLY_TEXT_LENGTH
  })
  const long = setPeerChatReply({}, ROOM_A, { ...REPLY_1, sn: '', text: ` ${'😀'.repeat(300)} `, extra: 'dropped' })
  assert.deepEqual(Object.keys(long[ROOM_A]), ['id', 'sender', 'sn', 'text'])
  assert.equal(long[ROOM_A].sn, REPLY_1.sender)
  assert.equal(Array.from(long[ROOM_A].text).length, PEERCHAT_REPLY_LIMITS.text)
  assert.equal(Array.from(long[ROOM_A].text)[0], '😀')
  for (const bad of [null, 'text', [], { ...REPLY_1, id: '' }, { ...REPLY_1, sender: 5 }, { ...REPLY_1, text: '  ' }]) {
    assert.deepEqual(setPeerChatReply({}, ROOM_A, bad), {})
  }
  assert.deepEqual(parsePeerChatUiState(JSON.stringify({
    version: 2,
    drafts: {},
    replies: { [ROOM_A]: REPLY_1, invalid: REPLY_2, [ROOM_B]: 'x' }
  })).replies, { [ROOM_A]: REPLY_1 })
  // A file from before replies were kept has none.
  assert.deepEqual(parsePeerChatUiState(JSON.stringify({ version: 2, drafts: {} })).replies, {})
})

test('the replies are bounded, and go with their drafts when the file is full', () => {
  let replies = {}
  for (let index = 0; index < PEERCHAT_MAX_REPLIES + 5; index += 1) {
    replies = setPeerChatReply(replies, index.toString(16).padStart(64, '0'), REPLY_1)
  }
  assert.equal(Object.keys(replies).length, PEERCHAT_MAX_REPLIES)

  const big = 'x'.repeat(PEERCHAT_DRAFT_MAX_CHARACTERS)
  const keys = Array.from({ length: 10 }, (_, index) => index.toString(16).padStart(64, 'a'))
  const serialized = serializePeerChatUiState({
    activeRoomKey: null,
    drafts: Object.fromEntries(keys.map((key) => [key, big])),
    replies: Object.fromEntries(keys.map((key) => [key, REPLY_1]))
  })
  assert.ok(serialized.length <= PEERCHAT_UI_STATE_MAX_BYTES)
  const kept = JSON.parse(serialized)
  assert.deepEqual(Object.keys(kept.replies), Object.keys(kept.drafts))
})

test('the chat screen shows the reply of the chat it opens, and clears it only when sent or cancelled', () => {
  const screen = readFileSync(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const openRoom = screen.slice(screen.indexOf('  function openRoom (room: PeerChatListedRoom) {'), screen.indexOf('    setActiveRoom({ members: [], ...room })\n', screen.indexOf('  function openRoom (room: PeerChatListedRoom) {')))
  assert.match(openRoom, /composerRoomKeyRef\.current = room\.roomKey\n\s*\/\/ And what it replies to\.\n\s*setReplyTarget\(repliesRef\.current\[room\.roomKey\] \|\| null\)/)
  assert.doesNotMatch(openRoom, /setReplyTarget\(null\)/)
  assert.match(screen, /function setRoomReply \(roomKey: string, reply: PeerChatReply \| null\) \{\n\s*repliesRef\.current = setPeerChatReply\(repliesRef\.current, roomKey, reply\)/)
  assert.match(screen, /setRoomReply\(roomKey, \{\n\s*id: message\.id,/)
  // Sent: the reply goes with the message, from the chat it was typed in.
  assert.match(screen, /const replyKey = composerRoomKeyRef\.current/)
  assert.match(screen, /setComposer\(''\)\n\s*if \(replyKey\) setRoomReply\(replyKey, null\)/)
  // Cancelled with its x.
  assert.match(screen, /onPress=\{\(\) => \{ if \(composerRoomKeyRef\.current\) setRoomReply\(composerRoomKeyRef\.current, null\) \}\}/)
  // Reacting to a message leaves the reply alone.
  const react = screen.slice(screen.indexOf('  function sendMessageActionReaction ('), screen.indexOf('\n  }\n', screen.indexOf('  function sendMessageActionReaction (')))
  assert.doesNotMatch(react, /setReplyTarget/)
  // Saved with the drafts, and back after a restart.
  assert.match(screen, /replies: repliesRef\.current\n\s*\}\n\s*uiStateRef\.current = nextState/)
  assert.match(screen, /\}, \[activeRoom\?\.roomKey, composer, recentEmojis, replyTarget\]\)/)
  assert.match(screen, /setReplyTarget\(restoredRoom \? replies\[restoredRoom\.roomKey\] \|\| null : null\)/)
})
