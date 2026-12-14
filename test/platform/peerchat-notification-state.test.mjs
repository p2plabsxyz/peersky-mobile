import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { registerCatalogs, setLanguage } from '../../app/i18n/i18n.mjs'
import {
  collectPeerChatNotificationCandidates,
  collectSeenPeerChatNotifications,
  DEFAULT_PEERCHAT_NOTIFICATION_PREFERENCES,
  formatPeerChatSentTime,
  MAX_PEERCHAT_NOTIFICATIONS_PER_POLL,
  parsePeerChatNotificationPreferences,
  serializePeerChatNotificationPreferences,
  shouldAskForPeerChatNotifications,
  shouldClearSeenPeerChatNotifications,
  shouldEnablePeerChatBackground,
  shouldHandlePeerChatNotificationInApp
} from '../../app/peerchat/notification-state.mjs'

test('PeerChat notification preferences round-trip and fail safely', () => {
  assert.deepEqual(
    parsePeerChatNotificationPreferences(serializePeerChatNotificationPreferences({ notifications: false, sounds: false })),
    { notifications: false, sounds: false }
  )
  assert.deepEqual(parsePeerChatNotificationPreferences('{broken'), DEFAULT_PEERCHAT_NOTIFICATION_PREFERENCES)
  assert.deepEqual(parsePeerChatNotificationPreferences('x'.repeat(300)), DEFAULT_PEERCHAT_NOTIFICATION_PREFERENCES)
  assert.deepEqual(parsePeerChatNotificationPreferences('{"version":1}'), {
    notifications: false,
    sounds: true
  })
})

test('PeerChat notifications default on while preserving explicit saved choices', () => {
  assert.deepEqual(DEFAULT_PEERCHAT_NOTIFICATION_PREFERENCES, {
    notifications: true,
    sounds: true
  })
  assert.deepEqual(
    parsePeerChatNotificationPreferences(serializePeerChatNotificationPreferences({ notifications: false, sounds: true })),
    { notifications: false, sounds: true }
  )
})

test('PeerChat emits bounded notifications only for new unread unmuted messages', () => {
  const previous = Array.from({ length: 5 }, (_, index) => ({ roomKey: `room-${index}`, unreadCount: 0 }))
  const next = previous.map((room, index) => ({
    ...room,
    name: `Room ${index}`,
    unreadCount: 1,
    isMuted: index === 0,
    lastMessage: { sender: 'peer', senderName: 'Alice', message: `Message ${index}`, timestamp: index }
  }))
  const candidates = collectPeerChatNotificationCandidates(previous, next)

  assert.equal(candidates.length, MAX_PEERCHAT_NOTIFICATIONS_PER_POLL)
  assert.deepEqual(candidates.map((candidate) => candidate.roomKey), ['room-2', 'room-3', 'room-4'])
  assert.equal(collectPeerChatNotificationCandidates([], next).length, 0)
  assert.equal(collectPeerChatNotificationCandidates(previous, previous).length, 0)
})

// A muted chat says nothing about new messages, but a mention still comes
// through, as in most apps.
test('a muted chat notifies only for a new mention', () => {
  const room = { roomKey: 'quiet', name: 'Quiet', isMuted: true, lastMessage: { sender: 'peer', senderName: 'Alice', message: 'hi', timestamp: 1 } }
  const before = [{ roomKey: 'quiet', unreadCount: 1, unreadMentions: 0 }]
  assert.equal(collectPeerChatNotificationCandidates(before, [{ ...room, unreadCount: 2, unreadMentions: 0 }]).length, 0)
  assert.deepEqual(
    collectPeerChatNotificationCandidates(before, [{ ...room, unreadCount: 2, unreadMentions: 1 }]).map((candidate) => candidate.roomKey),
    ['quiet']
  )
})

test('PeerChat notification text is sanitized and bounded', () => {
  const [candidate] = collectPeerChatNotificationCandidates(
    [{ roomKey: 'room', unreadCount: 0 }],
    [{
      roomKey: 'room',
      name: `Room\u0000${'x'.repeat(100)}`,
      unreadCount: 1,
      lastMessage: { sender: 'peer', senderName: 'Alice', message: 'y'.repeat(300), timestamp: 1 }
    }],
    1
  )

  assert.equal(Array.from(candidate.title).length, 80)
  assert.equal(Array.from(candidate.body).length, 180)
  assert.equal(candidate.title.includes('\u0000'), false)
})

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 13, 12)

// iOS dates a notification when it is made, so a message that waited, as
// one does for a phone that was away, showed as "now". Its title says when
// it was sent.
test('PeerChat says when a message that came late was sent', () => {
  assert.equal(formatPeerChatSentTime(NOW - 30_000, NOW), '')
  assert.equal(formatPeerChatSentTime(NOW + HOUR, NOW), '', 'a clock ahead of this one is now')
  assert.equal(formatPeerChatSentTime(0, NOW), '')
  assert.equal(formatPeerChatSentTime('soon', NOW), '')
  assert.equal(formatPeerChatSentTime(NOW - 5 * MINUTE, NOW), '5 min ago')
  assert.equal(formatPeerChatSentTime(NOW - HOUR, NOW), '1 hour ago')
  assert.equal(formatPeerChatSentTime(NOW - 2 * HOUR - 5 * MINUTE, NOW), '2 hours ago')
  assert.equal(formatPeerChatSentTime(NOW - 30 * HOUR, NOW), 'Yesterday')
  assert.equal(formatPeerChatSentTime(NOW - 3 * DAY, NOW), '3 days ago')
  assert.equal(formatPeerChatSentTime(NOW - 65 * DAY, NOW), '2 months ago')
  assert.equal(formatPeerChatSentTime(NOW - 364 * DAY, NOW), '11 months ago')
  assert.equal(formatPeerChatSentTime(NOW - 800 * DAY, NOW), '2 years ago')

  const room = { roomKey: 'room', name: 'Family', unreadCount: 1 }
  const [late] = collectPeerChatNotificationCandidates([{ roomKey: 'room', unreadCount: 0 }], [{
    ...room,
    lastMessage: { sender: 'peer', senderName: 'Ada', message: 'Dinner at 7?', timestamp: NOW - 2 * HOUR }
  }], NOW)
  assert.equal(late.title, 'Family · 2 hours ago')
  assert.equal(late.body, 'Ada: Dinner at 7?')
  const [fresh] = collectPeerChatNotificationCandidates([{ roomKey: 'room', unreadCount: 0 }], [{
    ...room,
    lastMessage: { sender: 'peer', senderName: 'Ada', message: 'Dinner at 7?', timestamp: NOW - 2000 }
  }], NOW)
  assert.equal(fresh.title, 'Family')
})

test('PeerChat says when a message was sent in the language picked', async () => {
  const load = async (code) => JSON.parse(await readFile(new URL(`../../app/i18n/locales/${code}.json`, import.meta.url), 'utf8'))
  const catalogs = { es: await load('es'), ru: await load('ru'), ja: await load('ja') }
  registerCatalogs({ es: () => catalogs.es, ru: () => catalogs.ru, ja: () => catalogs.ja })
  try {
    setLanguage('es')
    assert.equal(formatPeerChatSentTime(NOW - 2 * HOUR, NOW), 'Hace 2 horas')
    assert.equal(formatPeerChatSentTime(NOW - 30 * HOUR, NOW), 'Ayer')
    setLanguage('ru')
    assert.equal(formatPeerChatSentTime(NOW - 5 * 30 * DAY, NOW), '5 месяцев назад')
    assert.equal(formatPeerChatSentTime(NOW - 3 * DAY, NOW), '3 дня назад')
    setLanguage('ja')
    assert.equal(formatPeerChatSentTime(NOW - 400 * DAY, NOW), '1年前')
  } finally {
    setLanguage('en')
  }
})

// A message that comes late and older, as history from a device that was
// away, adds to the unread count, and the chat's newest message stays what
// it was. That one was notified already, or was there when PeerChat
// started, and showed again each time PeerSky opened.
test('PeerChat never notifies a chat\'s newest message twice', () => {
  const newest = { sender: 'peer', senderName: 'Ada', message: 'See you', timestamp: NOW - HOUR }
  const before = [{ roomKey: 'room', name: 'Family', unreadCount: 1, lastMessage: newest }]
  const caughtUp = [{ roomKey: 'room', name: 'Family', unreadCount: 4, lastMessage: { ...newest } }]
  assert.equal(collectPeerChatNotificationCandidates(before, caughtUp, NOW).length, 0)

  // The newest taken away leaves an older one, which is no news either.
  const older = { sender: 'peer', senderName: 'Ada', message: 'Hi', timestamp: NOW - 2 * HOUR }
  assert.equal(collectPeerChatNotificationCandidates(before, [{ ...caughtUp[0], lastMessage: older }], NOW).length, 0)

  // A new message is, and so is another sent in the same millisecond.
  const next = { sender: 'peer', senderName: 'Ada', message: 'On my way', timestamp: NOW - 1000 }
  assert.deepEqual(collectPeerChatNotificationCandidates(before, [{ ...caughtUp[0], lastMessage: next }], NOW)
    .map((candidate) => candidate.body), ['Ada: On my way'])
  const sameTime = { ...newest, sender: 'other', senderName: 'Bo', message: 'Me too' }
  assert.equal(collectPeerChatNotificationCandidates(before, [{ ...caughtUp[0], lastMessage: sameTime }], NOW).length, 1)
})

test('PeerChat handles notifications in-app only while its screen is foreground-active', () => {
  assert.equal(shouldHandlePeerChatNotificationInApp(true, 'active'), true)
  assert.equal(shouldHandlePeerChatNotificationInApp(true, 'background'), false)
  assert.equal(shouldHandlePeerChatNotificationInApp(true, 'inactive'), false)
  assert.equal(shouldHandlePeerChatNotificationInApp(false, 'active'), false)
})

test('PeerChat background service runs only for enabled runtimes with joined rooms', () => {
  assert.equal(shouldEnablePeerChatBackground({ isRuntimeReady: true, notificationsEnabled: true, roomCount: 1 }), true)
  assert.equal(shouldEnablePeerChatBackground({ isRuntimeReady: true, notificationsEnabled: true, roomCount: 0 }), false)
  assert.equal(shouldEnablePeerChatBackground({ isRuntimeReady: true, notificationsEnabled: false, roomCount: 1 }), false)
  assert.equal(shouldEnablePeerChatBackground({ isRuntimeReady: false, notificationsEnabled: true, roomCount: 1 }), false)
})

// PeerChat from Link Device or a restore never went through onboarding, which
// is where the system is asked. Notifications showed as on, Android had never
// been asked, and nothing arrived: the Play copy of a phone linked to its
// desktop got no banners at all.
test('PeerChat asks about notifications once when its profile came from another device', async () => {
  const ready = { asked: false, isPeerChatVisible: true, isReady: true, isRuntimeReady: true, notificationsEnabled: true, roomCount: 2 }
  assert.equal(shouldAskForPeerChatNotifications(ready), true)
  assert.equal(shouldAskForPeerChatNotifications({ ...ready, asked: true }), false)
  assert.equal(shouldAskForPeerChatNotifications({ ...ready, isPeerChatVisible: false }), false)
  assert.equal(shouldAskForPeerChatNotifications({ ...ready, roomCount: 0 }), false)
  // Turned off, or refused before: left alone.
  assert.equal(shouldAskForPeerChatNotifications({ ...ready, notificationsEnabled: false }), false)
  assert.equal(shouldAskForPeerChatNotifications({ ...ready, isRuntimeReady: false }), false)

  const hook = await readFile(new URL('../../app/peerchat/usePeerChatNotifications.ts', import.meta.url), 'utf8')
  assert.match(hook, /canAskForPeerChatNotifications\(\)\s+\.then\(\(canAsk\) => \(canAsk \? setNotificationsEnabled\(true\) : undefined\)\)/)
  const source = await readFile(new URL('../../app/peerchat/notifications.ts', import.meta.url), 'utf8')
  const canAsk = source.slice(source.indexOf('export async function canAskForPeerChatNotifications'), source.indexOf('// One prompt at a time.'))
  // Android 13 and newer call a permission never asked for denied.
  assert.match(canAsk, /permission\.canAskAgain !== false/)
  assert.doesNotMatch(canAsk, /UNDETERMINED|undetermined/)
  // One prompt, whoever asks.
  assert.match(source, /if \(!permissionAsking\) \{\s+permissionAsking = askForPeerChatNotificationPermission\(\)/)
})

test('PeerChat leaves a declined notification prompt alone and deep links to the app page', async () => {
  const source = await readFile(new URL('../../app/peerchat/notifications.ts', import.meta.url), 'utf8')
  const request = source.slice(
    source.indexOf('export async function requestPeerChatNotificationPermission'),
    source.indexOf('export async function isPeerChatNotificationBlocked')
  )

  // Declining is an answer. Pushing the user into Settings right after they said
  // no is what this guards against.
  assert.equal(request.includes('openSettings'), false)
  assert.equal(request.includes('Linking.'), false)

  // UIApplication.openNotificationSettingsURLString, iOS 15.4 and newer.
  assert.match(source, /Linking[.]openURL[(]'app-settings:notifications'[)]/)
  const openSettings = source.slice(source.indexOf('export async function openPeerChatNotificationSettings'))
  assert.match(openSettings, /await Linking[.]openSettings[(][)]/)
})

test('PeerChat only offers notification settings once the system stops asking', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const change = screen.slice(
    screen.indexOf('function changeNotifications ()'),
    screen.indexOf('function changeNotificationSounds ()')
  )

  assert.match(change, /if \(!await isPeerChatNotificationBlocked\(\)\)/)
  assert.match(change, /openPeerChatNotificationSettings\(\)/)
  assert.match(change, /Alert[.]alert\(/)
})

test('PeerChat keeps its swarm announce fresh while the app sits in the background', async () => {
  const hook = await readFile(new URL('../../app/peerchat/notifier.ts', import.meta.url), 'utf8')
  const tick = hook.slice(
    hook.indexOf('const backgroundTickSubscription'),
    hook.indexOf('void preparePeerChatNotifications()')
  )

  assert.match(tick, /RPC_HYPER_REFRESH/)
  // Only while backgrounded. Foregrounding already refreshes from app/index.tsx.
  assert.match(tick, /AppState[.]currentState === 'active'/)

  const interval = hook.match(/BACKGROUND_REFRESH_INTERVAL_MS = ([^\n]+)/)
  assert.ok(interval, 'refresh interval not found')
  // eslint-disable-next-line no-new-func
  const value = Function(`return (${interval[1]})`)()
  assert.ok(value >= 5 * 60 * 1000, 'refreshing this often would drain the battery')
})

// The count on the app icon went blank every time PeerSky opened, because the
// runtime starting up set it to 0, and stayed blank if you left before the
// first check. The messages were still unread. It stays until their room is
// opened, and the PeerChat shortcut starts from it rather than from nothing.
test('the unread count stays on the app icon until the chat is opened', async () => {
  const hook = await readFile(new URL('../../app/peerchat/notifier.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(hook, /setPeerChatBadgeCount\(0\)/)
  assert.doesNotMatch(hook, /unreadTotal: 0 \}/)
  // Starting, or starting again after a clear, the count is left as it was
  // until the first check says otherwise.
  const starting = hook.slice(hook.indexOf('export function startPeerChatNotifier'), hook.indexOf('const schedule = () => {'))
  assert.match(starting, /badgeCount = -1/)
  const stopping = hook.slice(hook.indexOf('export function stopPeerChatNotifier'), hook.indexOf('export function reportPeerChatOffline'))
  assert.match(stopping, /badgeCount = -1/)
  assert.match(hook, /void getPeerChatBadgeCount\(\)\.then\(\(count\) => \{\s+if \(badgeCount === -1 && count > 0\) setState\(\{ unreadTotal: count \}\)/)

  // A room's count only clears when that room is opened, and it is saved.
  const service = await readFile(new URL('../../backend/peerchat/service.mjs', import.meta.url), 'utf8')
  const open = service.slice(service.indexOf('  setActiveRoom ({ roomKey } = {}) {'), service.indexOf('  async getSnapshot ('))
  assert.match(open, /room\.unreadCount = 0[\s\S]*this\.schedulePersist\(\)/)
})

test('a chat\'s notifications go once nothing in it is unread', () => {
  const read = 'a'.repeat(64)
  const unread = 'b'.repeat(64)
  const left = 'c'.repeat(64)
  const rooms = [
    { roomKey: read, unreadCount: 0 },
    { roomKey: unread, unreadCount: 2 }
  ]
  const presented = [
    { identifier: 'n1', roomKey: read },
    { identifier: 'n2', roomKey: unread },
    { identifier: 'n3', roomKey: left },
    { identifier: 'n4', roomKey: read.toUpperCase() },
    { identifier: 'n5' },
    { identifier: 'n6', roomKey: 'not a room' },
    { identifier: '', roomKey: read }
  ]
  assert.deepEqual(collectSeenPeerChatNotifications(presented, rooms), ['n1', 'n3', 'n4'])
  assert.deepEqual(collectSeenPeerChatNotifications([], rooms), [])
  assert.deepEqual(collectSeenPeerChatNotifications(null, rooms), [])

  // Looked at on the first check, and when a chat with unread messages has
  // none, or is gone. Not on every check.
  assert.equal(shouldClearSeenPeerChatNotifications(null, rooms), true)
  assert.equal(shouldClearSeenPeerChatNotifications(rooms, rooms), false)
  assert.equal(shouldClearSeenPeerChatNotifications(rooms, [
    { roomKey: read, unreadCount: 1 },
    { roomKey: unread, unreadCount: 3 }
  ]), false)
  assert.equal(shouldClearSeenPeerChatNotifications(rooms, [
    { roomKey: read, unreadCount: 0 },
    { roomKey: unread, unreadCount: 0 }
  ]), true)
  assert.equal(shouldClearSeenPeerChatNotifications(rooms, [{ roomKey: read, unreadCount: 0 }]), true)
})

test('read chats lose their notifications after a check and the moment they are opened', async () => {
  const hook = await readFile(new URL('../../app/peerchat/notifier.ts', import.meta.url), 'utf8')
  const check = hook.slice(hook.indexOf('previousRooms = nextRooms'), hook.indexOf('if (!previous) return'))
  assert.match(check, /shouldClearSeenPeerChatNotifications\(previous, nextRooms\)[\s\S]*dismissPeerChatNotifications\(collectSeenPeerChatNotifications\(\s*await getPresentedPeerChatNotifications\(\),\s*nextRooms/)

  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const opens = screen.match(/RPC_PEERCHAT_SET_ACTIVE, \{ roomKey \}\)[\s\S]{0,400}?dismissPeerChatRoomNotifications\(roomKey\)/g) || []
  assert.equal(opens.length, 2, 'opening a chat and coming back to an open chat both clear it')

  const notifications = await readFile(new URL('../../app/peerchat/notifications.ts', import.meta.url), 'utf8')
  assert.match(notifications, /data: \{ roomKey \}/)
  assert.match(notifications, /Notifications\.dismissNotificationAsync\(identifier\)/)
})

test('PeerChat offers the Android battery exemption after notifications are turned on', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const offer = screen.slice(
    screen.indexOf('async function offerBatteryExemption'),
    screen.indexOf('function changeNotificationSounds')
  )

  assert.match(offer, /Platform[.]OS !== 'android'/)
  assert.match(offer, /isPeerChatBatteryUnrestricted\(\)/)
  assert.match(offer, /openPeerChatBatterySettings\(\)/)
  // Samsung puts its sleeping-apps list somewhere else, so that sentence is
  // wrong on a Pixel and only shows on a Samsung.
  assert.match(offer, /Platform[.]constants\?[.]Manufacturer/)
  assert.match(offer, /const samsungHint = isSamsung/)
  assert.match(offer, /Sleeping apps/)
})

test('PeerChat answers the questions a first-time user actually asks', async () => {
  const { PEERCHAT_QUESTIONS, PEERCHAT_USAGE_QUESTIONS, PEERCHAT_WELCOME_QUESTIONS } = await import('../../app/peerchat/questions.mjs')
  const answer = (pattern) => PEERCHAT_QUESTIONS.find(({ q }) => pattern.test(q))?.a || ''

  // Asked the way a person asks: a question, in plain words.
  for (const { q, a } of PEERCHAT_QUESTIONS) {
    assert.match(q, /\?$/)
    assert.ok(a.length > 0)
    assert.doesNotMatch(`${q} ${a}`, /—|honestly/i)
  }
  assert.deepEqual(PEERCHAT_QUESTIONS, [...PEERCHAT_WELCOME_QUESTIONS, ...PEERCHAT_USAGE_QUESTIONS])

  // Before using it: what it is, how it compares, how friends find you, what
  // peer to peer means, how it works offline, on desktop and on several
  // devices, and what it costs. Nothing about blocking people or deleting
  // things yet.
  for (const pattern of [/What is PeerChat/, /compare with WhatsApp, Telegram or Signal/, /phone number or email/, /friends find me/, /peer to peer mean/, /How does it work without internet/, /How private/, /Who can see my IP address/, /What does it cost/, /big files/, /available on desktop/, /phone and my computer/, /Who makes PeerChat/]) {
    assert.ok(PEERCHAT_WELCOME_QUESTIONS.some(({ q }) => pattern.test(q)), String(pattern))
  }
  for (const pattern of [/bothering me/, /delete my account/, /unsend/]) {
    assert.ok(!PEERCHAT_WELCOME_QUESTIONS.some(({ q }) => pattern.test(q)), String(pattern))
  }
  // In PeerChat's own words, not another chat app's FAQ word for word. "Is it
  // on iPhone and Android?" was one, and someone reading it inside the app has
  // the answer in their hand, so it asks about desktop instead.
  for (const pattern of [/iPhone and Android/, /Who owns/, /phone number to use/, /share large files/, /different from/, /really free/, /why does it matter/, /any ads or subscriptions/i, /multiple devices/]) {
    assert.ok(!PEERCHAT_QUESTIONS.some(({ q }) => pattern.test(q)), String(pattern))
  }
  // Offline is explained once, with the welcome questions.
  assert.equal(PEERCHAT_QUESTIONS.filter(({ q }) => /without internet/.test(q)).length, 1)

  // Straight about addresses: peers see it, as servers do in other apps, and a
  // VPN is what keeps it from all of them.
  assert.match(answer(/IP address/), /people you chat with/)
  assert.match(answer(/IP address/), /even Signal’s servers see your IP address/)
  assert.match(answer(/IP address/), /turn on a VPN/)

  // What PeerChat is, said outright: no accounts, no servers, works without
  // internet, end to end encrypted.
  assert.match(answer(/phone number or email/), /Pick a name and you.re in/)
  assert.match(answer(/compare with/), /end to end encrypted/)
  assert.match(answer(/without internet/), /Any local network will do/)
  assert.match(answer(/without internet/), /find each other and talk directly/)
  assert.match(answer(/without internet/), /Some public Wi-Fi keeps devices apart/)
  assert.match(answer(/What does it cost/), /no ads, no subscriptions/)
  assert.match(answer(/Who makes PeerChat/), /P2P Labs/)
  assert.match(answer(/big files/), /any size your phone has room for/)

  // Knowing where a room is on the network gets nobody in.
  assert.match(answer(/stranger on the network/), /prove it holds the room.s key/)
  assert.match(answer(/stranger on the network/), /never goes over the wire/)

  // The awkward ones get a straight answer rather than a dodge.
  assert.match(answer(/unsend/), /their device is theirs/)
  assert.match(answer(/delete my account/), /Delete PeerChat profile/)
  assert.match(answer(/delete my account/), /stays with the people you sent it to/)
  assert.match(answer(/How private/), /no tracking, no analytics/)

  // "How private is it" names what it does not hide, and a one to one chat
  // says how it is locked.
  assert.match(answer(/How private/), /can see your network address/)
  assert.match(answer(/How private/), /a room key never expires/)
  assert.match(answer(/one to one/), /made fresh for that conversation/)
  assert.match(answer(/one to one/), /can.t be worked out from your name or your code/)

  // The peer to peer facts a normal person trips over.
  assert.match(answer(/message arrive/), /both of you need to be online/)
  assert.match(answer(/older messages/), /start fresh from the moment you join/)

  // On desktop too, and several devices at once, each with its label.
  assert.match(answer(/available on desktop/), /Mac, Windows and Linux/)
  assert.match(answer(/phone and my computer/), /as many computers as you like, all at the same time/)
  assert.match(answer(/phone and my computer/), /ada@mobile or ada@desktop1/)

  // Blocking and reporting say what they do, and the room key stays out of it.
  assert.match(answer(/bothering me/), /Everything they send disappears for you, in every chat/)
  assert.match(answer(/bothering me/), /with the message you reported/)
  assert.doesNotMatch(answer(/bothering me/), /key/)
  // A report does not let us into a chat, and we remove people only in P2P Republic.
  assert.match(answer(/bothering me/), /The email doesn’t let us into your chats, and we can’t delete anything/)
  assert.match(answer(/bothering me/), /We can remove people only from P2P Republic, the room we run. In any other group, only whoever made it can do that/)

  // What the filters catch, never what they miss: a list of gaps is a guide
  // for whoever wants to get something past them.
  for (const { a } of PEERCHAT_QUESTIONS) {
    assert.doesNotMatch(a, /(aren|isn).t detected|not detected|can.t (detect|tell)|undetected/i)
  }
  assert.match(answer(/send anything they like/), /pictures with nudity, violence or gore are refused before they’re sent, links to adult sites are blocked/)
  assert.match(answer(/send anything they like/), /Profile and group pictures are always checked/)
  assert.match(answer(/send anything they like/), /A picture that looks explicit, violent or graphic when it arrives is hidden behind a warning, in every chat/)
  // Each group's maker chooses its checks, P2P Republic keeps them all, and
  // they run on the phone.
  assert.match(answer(/send anything they like/), /Whoever made a group chooses which of those checks it keeps\. P2P Republic, the room everyone joins first, keeps every one of them on\./)
  assert.match(answer(/send anything they like/), /All of this happens on your phone, and nothing about it is sent to us/)
})

test('PeerChat shows the questions folded, on the welcome screen and in About', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  // One list for both places.
  assert.match(screen, /import \{ PEERCHAT_QUESTIONS, PEERCHAT_WELCOME_QUESTIONS \} from '\.\/questions\.mjs'/)
  assert.doesNotMatch(screen, /const PEERCHAT_ABOUT = \[/)

  // On the welcome screen, under the four points, and the button comes after
  // them inside the scroll, so whoever agrees has gone past every question.
  const intro = screen.slice(screen.indexOf('if (showIntro) {'), screen.indexOf('if (isInitialized && !profile?.username)'))
  assert.match(intro, /<PeerChatQuestions colors=\{colors\} questions=\{PEERCHAT_WELCOME_QUESTIONS\} \/>/)
  assert.ok(intro.indexOf('PEERCHAT_INTRO_POINTS.map') < intro.indexOf('<PeerChatQuestions'))
  assert.ok(intro.indexOf('<PeerChatQuestions') < intro.indexOf("{t('I understand')}"))
  assert.ok(intro.indexOf("{t('I understand')}") < intro.indexOf('</ScrollView>'))

  const about = screen.slice(screen.indexOf('function PeerChatAboutPage'), screen.indexOf('function PeerChatMediaViewer'))
  assert.match(about, /<PeerChatQuestions colors=\{colors\} \/>/)
  assert.match(about, /No accounts, no servers, works\s+without internet, and every message is end to end encrypted/)

  // Folded: only the open question shows its answer, and a screen reader hears
  // whether it is open.
  const questions = screen.slice(screen.indexOf('function PeerChatQuestions'), screen.indexOf('function PeerChatAboutPage'))
  assert.match(questions, /accessibilityState=\{\{ expanded \}\}/)
  assert.match(questions, /\{expanded && <Text/)

  // Source code stays in settings, not buried in About.
  assert.doesNotMatch(about, /PEERCHAT_SOURCE_URL/)
  assert.match(screen, /setSettingsPage\('about'\)[\s\S]{0,900}PEERCHAT_SOURCE_URL/)

  // Opened as its own page inside the sheet. A second modal over the settings
  // sheet is what crashed iOS.
  assert.match(screen, /settingsPage === 'about' && \(\s*<PeerChatAboutPage/)
  assert.doesNotMatch(about, /<Modal/)
})

// A direct message is named after the one person who can be in it, so a body
// of "Akhilesh: Hi" under a title of "Akhilesh" said the name twice.
test('a direct message notification does not repeat the sender', () => {
  const previous = [{ roomKey: 'a'.repeat(64), unreadCount: 0 }]
  const next = [{
    roomKey: 'a'.repeat(64),
    name: 'Akhilesh',
    isDM: true,
    unreadCount: 1,
    lastMessage: { sender: 'peer', senderName: 'Akhilesh', message: 'Hi', timestamp: 2 }
  }]

  assert.deepEqual(collectPeerChatNotificationCandidates(previous, next, 2), [{
    roomKey: 'a'.repeat(64),
    title: 'Akhilesh',
    body: 'Hi'
  }])
})

test('a room notification still says who sent it', () => {
  const previous = [{ roomKey: 'b'.repeat(64), unreadCount: 0 }]
  const next = [{
    roomKey: 'b'.repeat(64),
    name: 'Peer-to-Peer Republic',
    unreadCount: 1,
    lastMessage: { sender: 'peer', senderName: 'Bob', message: 'Hi', timestamp: 2 }
  }]

  assert.deepEqual(collectPeerChatNotificationCandidates(previous, next, 2), [{
    roomKey: 'b'.repeat(64),
    title: 'Peer-to-Peer Republic',
    body: 'Bob: Hi'
  }])
})
