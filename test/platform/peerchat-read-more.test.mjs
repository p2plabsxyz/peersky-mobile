import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'
import { createOpenedMessages, isLongMessage, READ_MORE_CHARS, READ_MORE_LINES } from '../../app/peerchat/read-more.mjs'

// Long messages open with Read more, on the phone as on the desktop
// (src/pages/p2p/peerchat/lib/read-more.js there).

const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

describe('PeerChat long messages', () => {
  it('counts a message long past 600 characters or 12 lines, as the desktop does', () => {
    assert.equal(READ_MORE_CHARS, 600)
    assert.equal(READ_MORE_LINES, 12)
    assert.equal(isLongMessage('x'.repeat(READ_MORE_CHARS)), false)
    assert.equal(isLongMessage('x'.repeat(READ_MORE_CHARS + 1)), true)
    assert.equal(isLongMessage(Array(READ_MORE_LINES).fill('line').join('\n')), false)
    assert.equal(isLongMessage(Array(READ_MORE_LINES + 1).fill('line').join('\n')), true)
    assert.equal(isLongMessage(''), false)
    assert.equal(isLongMessage(null), false)
    assert.equal(isLongMessage({ length: 10000 }), false)
  })

  it('keeps a message open once it was opened, until Show less', () => {
    const opened = createOpenedMessages()
    assert.equal(opened.has('m1'), false)
    assert.equal(opened.toggle('m1'), true)
    assert.equal(opened.has('m1'), true)
    assert.equal(opened.toggle('m1'), false)
    assert.equal(opened.has('m1'), false)
    assert.equal(opened.toggle(''), false)
    assert.equal(opened.has(undefined), false)
  })

  it('cuts a long text with Read more, and never a file, a picture or a system line', () => {
    assert.match(screen, /const long = !item\.fileName && !item\.system && isLongMessage\(item\.message\)/)
    assert.match(screen, /\{opened \? t\('Show less'\) : t\('Read more'\)\}/)
    assert.match(screen, /<View style=\{long && !opened \? styles\.messageCollapsed : null\}>/)
    // Kept outside the screen, so a chat drawn again or opened again keeps it.
    assert.match(screen, /^const openedLongMessages = createOpenedMessages\(\)$/m)
  })
})
