import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isP2pmdLandscapeTypingLayout } from '../../app/p2pmd-editor.mjs'
import { isPhoneSideways } from '../../app/phone-sideways.mjs'

// An iPhone 17 Pro Max, an iPhone 17e and a small Android phone on their
// sides; then the same upright, and iPads and an Android tablet either way.
const PHONES_SIDEWAYS = [{ width: 874, height: 402 }, { width: 844, height: 390 }, { width: 800, height: 360 }]
const OTHERS = [
  { width: 402, height: 874 },
  { width: 390, height: 844 },
  { width: 1180, height: 820 },
  { width: 820, height: 1180 },
  { width: 1366, height: 1024 },
  { width: 1280, height: 800 }
]

test('a phone on its side is sideways; upright, or a tablet either way, is not', () => {
  for (const size of PHONES_SIDEWAYS) assert.equal(isPhoneSideways(size), true, JSON.stringify(size))
  for (const size of OTHERS) assert.equal(isPhoneSideways(size), false, JSON.stringify(size))
  for (const size of [undefined, {}, { width: 874 }, { width: NaN, height: 402 }, { width: '874', height: '402' }]) {
    assert.equal(isPhoneSideways(size), false)
  }
})

// P2PMD's note rows and the AI chats' headers step aside on the same phones.
test('P2PMD\'s typing layout is a phone held sideways with the keyboard up', () => {
  for (const size of [...PHONES_SIDEWAYS, ...OTHERS]) {
    assert.equal(isP2pmdLandscapeTypingLayout({ keyboardVisible: true, ...size }), isPhoneSideways(size))
    assert.equal(isP2pmdLandscapeTypingLayout({ keyboardVisible: false, ...size }), false)
  }
})
