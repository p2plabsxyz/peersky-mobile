import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { test } from 'node:test'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

// Desktop pops when you react and when someone reacts in the chat you have
// open. The phone was silent for both. In a busy group a pop for every
// reaction was too much, so other people's pop only on your own messages.
test('a reaction pops, yours and other people\'s to your messages', async () => {
  const screen = await read('app/peerchat/PeerChatScreen.tsx')
  assert.ok((await stat(new URL('../../assets/sounds/peerchat/pop.mp3', import.meta.url))).size > 1000)

  // Adding or changing yours, not taking it back.
  const react = screen.slice(screen.indexOf('function sendReaction'), screen.indexOf('function sendMessageActionReaction'))
  assert.match(react, /if \(soundsEnabled && currentEmoji !== emoji\) \{\s+playPeerChatSound\('pop'/)

  // Someone else's: the count without your own goes up on one of your
  // messages already on screen. A new message plays its own sound instead.
  assert.match(screen, /function countOthersReactions \(message: \{ reactions\?: PeerChatReactionSummary\[\] \}\) \{\s+return \(message\.reactions \|\| \[\]\)\.reduce\(\(total, reaction\) => total \+ reaction\.count - \(reaction\.self \? 1 : 0\), 0\)/)
  assert.match(screen, /message\.self && \(previousReactions\.get\(message\.id\) \?\? Infinity\) < countOthersReactions\(message\)/)
  assert.match(screen, /\} else if \(hasNewReaction\) \{\s+playPeerChatSound\('pop'/)

  // Android plays PeerChat's sounds from its own pool, which needs the file.
  const plugin = await read('plugins/with-peerchat-background.js')
  assert.match(plugin, /\['pop\.mp3', 'peerchat_pop\.mp3'\]/)
  const module = await read('plugins/templates/PeerChatBackgroundModule.kt.template')
  assert.match(module, /soundIds\["pop"\] = pool\.load\(reactApplicationContext, R\.raw\.peerchat_pop, 1\)/)
})

// A picture fills its bubble and claims the touch, so only the bubble's thin
// edge answered a long press. One still coming in answers it too.
test('holding a picture, video or file opens the message actions', async () => {
  const screen = await read('app/peerchat/PeerChatScreen.tsx')
  const attachment = screen.slice(screen.indexOf('function PeerChatAttachment ('), screen.indexOf('function PeerChatVideo ('))
  assert.equal((attachment.match(/onLongPress=\{onShowActions\}/g) || []).length, 5)
  assert.match(screen, /const holdMessage = \(\) => \{\s+tapFeedback\(\)\s+showMessageActions\(item\)\s+\}/)
  assert.match(screen, /onShowActions=\{holdMessage\}/)
})

// The quick reactions end in a plus that opens every emoji, and one picked
// there is sent as a reaction and kept with the recent ones.
test('any emoji can be a reaction, picked from every one there is', async () => {
  const screen = await read('app/peerchat/PeerChatScreen.tsx')
  const sheet = screen.slice(screen.indexOf('{messageActionTarget && isReactionPickerOpen && ('), screen.indexOf("accessibilityLabel={t('More reactions')}") + 200)
  assert.match(sheet, /<EmojiPicker[\s\S]+onPick=\{\(emoji\) => sendPickedReaction\(messageActionTarget\.id, emoji\)\}/)
  assert.match(sheet, /onPress=\{\(\) => setIsReactionPickerOpen\(true\)\}/)
  assert.match(screen, /function sendPickedReaction \(messageId: string, emoji: string\) \{\s+setRecentEmojis\(\(current\) => recordRecentEmoji\(current, emoji\)\)\s+sendMessageActionReaction\(messageId, emoji\)/)
  // Opening the actions again starts at the actions, not the picker.
  assert.match(screen, /function showMessageActions \(message: PeerChatMessage\) \{\s+setIsMessageInfoVisible\(false\)\s+setIsReactionPickerOpen\(false\)/)
})

// Holding a reaction, or a screen reader's action on it, lists who put it there.
test('holding a reaction shows who reacted', async () => {
  const screen = await read('app/peerchat/PeerChatScreen.tsx')
  const chip = screen.slice(screen.indexOf('{item.reactions.map((reaction) => ('), screen.indexOf('onPress={() => sendReaction(item.id, reaction.emoji)}'))
  assert.match(chip, /accessibilityActions=\{\[\{ name: Platform\.OS === 'ios' \? whoReacted : 'longpress', label: whoReacted \}\]\}/)
  assert.match(chip, /onAccessibilityAction=\{\(\) => setReactorsTarget\(\{ messageId: item\.id, emoji: reaction\.emoji \}\)\}/)
  assert.match(chip, /onLongPress=\{\(\) => \{\s+tapFeedback\(\)\s+setReactorsTarget\(\{ messageId: item\.id, emoji: reaction\.emoji \}\)/)
  // Read from the message as it is now, so someone reacting meanwhile shows.
  assert.match(screen, /const reactors = reactorsTarget\s+\? messages\.find\(\(message\) => message\.id === reactorsTarget\.messageId\)\?\.reactions\?\.find\(\(reaction\) => reaction\.emoji === reactorsTarget\.emoji\)/)
  const sheet = screen.slice(screen.indexOf('visible={reactors !== null}'))
  assert.match(sheet, /\(reactors\.people \|\| \[\]\)\.map\(\(person\) =>/)
  assert.match(sheet, /person\.self \? t\('You'\)/)
})

// The chat's own picture sits beside its name at the top, as in the list.
test('a chat shows its picture beside its name', async () => {
  const screen = await read('app/peerchat/PeerChatScreen.tsx')
  const start = screen.indexOf('onPress={openHeaderDetails}')
  const header = screen.slice(start, screen.indexOf('{formatRoomConnection(activeRoom)}', start))
  assert.match(header, /activeRoom\.avatar\s+\? <Image source=\{\{ uri: activeRoom\.avatar \}\} style=\{styles\.headerAvatar\} \/>/)
  assert.match(header, /getRoomInitials\(activeRoom\.name\)/)
})

// A chat moved up a little went back down whenever anything in it grew: older
// messages drawn as it moved, a picture coming in, a reaction. Only a new
// message moves it now, from near the newest and not from under a finger.
test('the chat stays where it was moved to', async () => {
  const screen = await read('app/peerchat/PeerChatScreen.tsx')
  const start = screen.indexOf('ref={messageListRef}')
  const list = screen.slice(start, screen.indexOf('onScrollToIndexFailed', start))
  assert.doesNotMatch(list, /onContentSizeChange/)
  assert.match(list, /maintainVisibleContentPosition=\{showScrollToLatest && !isSearching \? KEEP_MESSAGES_PLACE : undefined\}/)
  assert.match(list, /onScrollBeginDrag=\{\(\) => \{ isHoldingMessagesRef\.current = true \}\}/)
  assert.match(screen, /const newestMessageId = displayedMessages\[0\]\?\.id\s+useEffect\(\(\) => \{\s+if \(!newestMessageId \|\| !isNearMessageBottomRef\.current\) return\s+if \(isHoldingMessagesRef\.current \|\| Date\.now\(\) - messagesMovedAtRef\.current < MESSAGES_SETTLE_MS\) return/)
})
