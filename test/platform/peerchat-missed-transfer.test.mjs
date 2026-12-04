import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
const router = await readFile(new URL('../../backend/rpc/router.mjs', import.meta.url), 'utf8')

// A restore promised the desktop's chats. When they did not come, PeerChat's
// first screens say so, where the person looks for them, rather than leave a
// name screen that looks like PeerChat never had one.
test('PeerChat\'s first screens say when the desktop\'s PeerChat did not come', () => {
  const init = router.slice(router.indexOf('req.command === RPC_PEERCHAT_INIT'), router.indexOf('req.command === RPC_PEERCHAT_PROFILE_SET'))
  assert.match(init, /missedTransfer: peerChat\.hasMissedTransfer\(\)/)
  const rooms = router.slice(router.indexOf('req.command === RPC_PEERCHAT_ROOMS'), router.indexOf('req.command === RPC_PEERCHAT_BLOCK'))
  assert.match(rooms, /missedTransfer: peerChat\.hasMissedTransfer\(\)/)
  assert.equal((screen.match(/setMissedTransfer\(response\.missedTransfer === true\)/g) || []).length, 2)

  const note = screen.slice(screen.indexOf('const missedTransferNote = '), screen.indexOf('if (showIntro) {'))
  assert.match(note, /missedTransfer && !profile\?\.username/)
  assert.match(note, /t\('PeerChat did not come over from the desktop\. Send it again from the desktop\.'\)/)
  const intro = screen.slice(screen.indexOf('if (showIntro) {'), screen.indexOf('if (isInitialized && !profile?.username) {'))
  assert.match(intro, /\{missedTransferNote\}/)
  const name = screen.slice(screen.indexOf('if (isInitialized && !profile?.username) {'), screen.indexOf('if (shownShare) {'))
  assert.match(name, /\{missedTransferNote\}/)
})
