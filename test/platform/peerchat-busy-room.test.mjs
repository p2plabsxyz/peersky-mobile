import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// In a room with thousands of people, many online, PeerChat changes many
// times a second. What the app does for each change has to stay small: see
// test/protocol/peerchat-busy-room.test.mjs for the backend's side.
const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
const notifier = await readFile(new URL('../../app/peerchat/notifier.ts', import.meta.url), 'utf8')

test('a change in PeerChat does not draw the whole browser again', () => {
  // The root kept a revision for PeerChat and passed it down, so every change
  // drew the app's root and everything under it.
  assert.doesNotMatch(app, /peerChatRevision/)
  assert.doesNotMatch(app, /RPC_APP_PEERCHAT_CHANGED/)
  assert.doesNotMatch(screen, /revision: number/)
  // The screen hears of it itself.
  assert.match(screen, /onBackendRequest\(\(request\) => \{\s+if \(request\.command !== RPC_APP_PEERCHAT_CHANGED \|\| changeTimerRef\.current\) return/)
})

test('changes are read at most once a quarter second, without reading everything again', () => {
  const listen = screen.slice(screen.indexOf('const stop = onBackendRequest('), screen.indexOf('// A message to show: scrolled to'))
  assert.match(screen, /const CHANGE_READ_GAP_MS = 250/)
  assert.match(listen, /Math\.max\(0, lastChangeReadRef\.current \+ CHANGE_READ_GAP_MS - Date\.now\(\)\)/)
  // Not forced: the version the screen holds goes with it.
  assert.match(listen, /void refreshRoomRef\.current\(\)/)
  assert.doesNotMatch(listen, /refreshRoom(Ref\.current)?\(true\)/)
  // And it stops with the screen.
  assert.match(listen, /stop\(\)\s+if \(changeTimerRef\.current\) clearTimeout\(changeTimerRef\.current\)/)
})

test('a read says what the screen holds, and takes the people\'s pictures back by id', () => {
  const refresh = screen.slice(screen.indexOf('const refreshRoom = useCallback'), screen.indexOf('const refreshRoomRef = useRef(refreshRoom)'))
  assert.match(refresh, /\.\.\.\(!force && messagesTagRef\.current && \{ messagesTag: messagesTagRef\.current \}\)/)
  assert.match(refresh, /\.\.\.\(held && \{ picturesTag: held\.tag \}\)/)
  assert.match(refresh, /picturesRef\.current = \{ roomKey: room\.roomKey, tag: response\.picturesTag, pictures: response\.pictures \}/)
  assert.match(refresh, /pictures\[member\.id\] \? \{ \.\.\.member, avatar: pictures\[member\.id\] \} : member/)
  // The messages' tag only with messages that were taken, never a stale read's.
  assert.ok(refresh.indexOf("messagesTagRef.current = response.messagesTag || ''") > refresh.indexOf('if (Array.isArray(response.messages) && !stale)'))
})

test('the chat list and the notifier ask with their version and keep what they have', () => {
  assert.match(screen, /callRpc\(RPC_PEERCHAT_ROOMS, \{ version: versionRef\.current \}\)/)
  assert.match(screen, /if \(!response\.rooms\) return\s+if \(response\.profile\)/)
  assert.match(notifier, /callRpc\(RPC_PEERCHAT_ROOMS, \{ version: roomsVersion \}\)/)
  assert.match(notifier, /if \(!response\.rooms && previousRooms\) \{\s+updateBackgroundService\(\)\s+return/)
  // Started again, it asks for everything.
  assert.equal((notifier.match(/^ {2}roomsVersion = -1$/gm) || []).length, 2)
})

test('the notifier tells the app only when what it shows changed', () => {
  const set = notifier.slice(notifier.indexOf('function setState ('), notifier.indexOf('export function getPeerChatNotifierState'))
  assert.match(set, /if \(Object\.entries\(next\)\.every\(\(\[key, value\]\) => Object\.is\(state\[key as keyof PeerChatNotifierState\], value\)\)\) return\s+state = \{ \.\.\.state, \.\.\.next \}/)
})

test('each message finds its sender by id, not by searching every member', () => {
  const row = screen.slice(screen.indexOf('renderItem={({ item, index }) => {'), screen.indexOf('const place = messagePlaces.get(item.id)'))
  assert.match(row, /membersById\.get\(item\.sender\)/)
  assert.doesNotMatch(row, /members\.find/)
  assert.match(screen, /new Map\(\(activeRoom\?\.members \|\| \[\]\)\.map\(\(member\) => \[member\.id, member\]\)\)/)
})

test('a room opened from the list has no people until its first read', () => {
  assert.match(screen, /setActiveRoom\(\{ members: \[\], \.\.\.room \}\)/)
  assert.match(screen, /setActiveRoom\(\{ members: \[\], \.\.\.restoredRoom \}\)/)
})
