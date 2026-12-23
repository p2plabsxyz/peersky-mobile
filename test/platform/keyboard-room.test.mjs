import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'

const app = new URL('../../app/', import.meta.url)
const read = (name) => readFile(new URL(name, app), 'utf8')

// Android reports a keyboard that has gone away a little above the bottom, and
// a plain KeyboardAvoidingView keeps that much room: a gap under a sheet, and a
// strip beside a box where a tap did nothing.
test('there is room for the keyboard only while it is up', async () => {
  const room = await read('KeyboardRoom.tsx')
  assert.match(room, /const keyboardVisible = useKeyboardVisible\(\)/)
  assert.match(room, /<KeyboardAvoidingView \{\.\.\.props\} behavior='padding' enabled=\{Platform\.OS === 'ios' \|\| keyboardVisible\} \/>/)
})

test('every sheet and box makes room for the keyboard the same way', async () => {
  const files = (await readdir(app, { recursive: true })).filter((name) => name.endsWith('.tsx') && name !== 'KeyboardRoom.tsx')
  assert.ok(files.length > 50, String(files.length))
  let rooms = 0
  for (const name of files) {
    const source = await read(name)
    rooms += source.split('<KeyboardRoom').length - 1
    for (const modal of source.matchAll(/<Modal\n[\s\S]*?<\/Modal>/g)) {
      assert.ok(!modal[0].includes('<KeyboardAvoidingView'), `${name}: a sheet uses KeyboardAvoidingView, use KeyboardRoom`)
    }
  }
  assert.ok(rooms >= 12, String(rooms))
})

// It sets its own paddingBottom, so a gap for the home bar given to it is lost.
test('no sheet gives its own bottom gap to the room for the keyboard', async () => {
  const files = (await readdir(app, { recursive: true })).filter((name) => name.endsWith('.tsx'))
  for (const name of files) {
    for (const tag of (await read(name)).matchAll(/<KeyboardRoom [^>]*>/g)) assert.ok(!tag[0].includes('paddingBottom'), `${name}: ${tag[0]}`)
  }
})

// PeerChat's first screen opens with the keyboard up. Sized by height, it ran
// on under the keyboard on Android, with Continue out of sight and no way to
// scroll to it.
test('the button of PeerChat\'s first screen stays above the keyboard', async () => {
  const chat = await read('peerchat/PeerChatScreen.tsx')
  const screen = chat.slice(chat.indexOf('if (isInitialized && !profile?.username) {'), chat.indexOf('if (shownShare) {'))
  assert.match(screen, /<KeyboardRoom style=\{\[styles\.onboardingScreen,/)
  assert.ok(screen.indexOf("t('Continue')") < screen.indexOf('</KeyboardRoom>'))
  assert.ok(!chat.includes('KeyboardAvoidingView'))
})
