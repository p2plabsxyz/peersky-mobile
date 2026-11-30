import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// PeerChat's send screen for files another app shared to PeerSky, and how the
// browser brings it up. The checks and the sending are in
// peerchat-shared-files.test.mjs.

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

test('the send screen waits for the rules and a name, and cleans up after itself', async () => {
  const screen = await read('app/peerchat/PeerChatScreen.tsx')
  assert.match(screen, /sharedFiles && isIntroReady && !showIntro && isInitialized && profile\?\.username \? sharedFiles : null/)
  // Shown after the welcome and the name form, before a chat or the list.
  const intro = screen.indexOf('  if (showIntro) {')
  const onboarding = screen.indexOf('  if (isInitialized && !profile?.username) {')
  const share = screen.indexOf('  if (shownShare) {')
  const chat = screen.indexOf('  if (activeRoom) {\n    return (')
  assert.ok(intro > 0 && onboarding > intro && share > onboarding && chat > share)
  // The same gate, the same clean copies and the same sending as a pick.
  assert.match(screen, /const checks = sharedMediaChecks\(targets\)\n\s*if \(checks\) \{[\s\S]*?assets = await screenUploads\(assets, checks\)/)
  assert.match(screen, /await prepareChatPictures\(assets, 'library'\)/)
  assert.match(screen, /send: \(asset: UploadAsset, target: PeerChatListedRoom\) => sendAttachmentTo\(target\.roomKey, asset\)/)
  assert.match(screen, /gapFor: \(target: PeerChatListedRoom\) => forwardGapMs\(target\.moderation\?\.spamRateLimit\)/)
  assert.match(screen, /\} finally \{\n {8}deleteChatPictureCopies\(copies\)\n {8}discardSharedFiles\(batch\)/)
  assert.match(screen, /function cancelShare \(\) \{[\s\S]*?onSharedFilesTaken\?\.\(sharedFiles\)\n {4}discardSharedFiles\(sharedFiles\)/)
  // Back cancels it, before it leaves a chat.
  assert.match(screen, /const leaveActiveRoom = useCallback\(\(\) => \{\n[^\n]*\n[^\n]*\n {4}if \(cancelShareRef\.current\?\.\(\)\) return true/)
})

test('the browser takes shared files when woken by their link or brought to the front', async () => {
  const app = await read('app/index.tsx')
  const listener = app.indexOf('useEffect(() => subscribeToIncomingUrls((url) => {')
  assert.ok(listener > 0)
  const body = app.slice(listener, listener + 400)
  assert.match(body, /if \(isShareInboxUrl\(url\)\) \{\n {6}settleIncomingUrl\(url\)\n {6}checkSharedFiles\(\)\n {6}return\n {4}\}/)
  assert.match(app, /if \(nextState === 'active'\) checkSharedFiles\(\)/)
  // A newer share takes the place of one not sent, whose copies go.
  assert.match(app, /if \(peerChatShareRef\.current\) discardSharedFiles\(peerChatShareRef\.current\)/)
  assert.match(app, /setPendingIncomingUrl\('peersky:\/\/p2p\/peerchat\/'\)/)
  assert.match(app, /sharedFiles=\{peerChatShare\}\n {18}onSharedFilesTaken=\{takePeerChatShare\}/)
  const inbox = await read('app/share-inbox.ts')
  // What an earlier run left is cleared once, before the first take.
  assert.match(inbox, /if \(!leftoversCleared\) \{\n {6}leftoversCleared = true\n {6}try \{\n {8}inbox\.clearStaged\(\)/)
  assert.match(inbox, /mergeSharedBatches\(\(Array\.isArray\(raw\) \? raw : \[\]\)\.map\(normalizeSharedBatch\)\)/)
})
