import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { AI_TEXT_ROOM } from '../../app/ai/text-room.mjs'

// A text of an answer lost its last words on an iPhone, with an empty line
// in their place: "... simple device riv" for "... device river bridge.".
// The box Yoga gave it was 0.0002 of a point lower than the text was
// measured, and iOS leaves out a last line that has no room. These are
// Yoga's own steps (PixelGrid.cpp), in the single precision it keeps a
// box's edges in.
const single = Math.fround
const near = (a, b) => Math.abs(a - b) < 0.0001

function toPixelGrid (value, scale, up, down) {
  let scaled = value * scale
  let part = scaled % 1
  if (part < 0) part++
  if (near(part, 0)) scaled -= part
  else if (near(part, 1)) scaled = scaled - part + 1
  else if (up) scaled = scaled - part + 1
  else if (down) scaled -= part
  else scaled = scaled - part + (part > 0.5 || near(part, 0.5) ? 1 : 0)
  return single(scaled / scale)
}

// The height of a text's box whose upper edge is `top` points down the
// chat: its lower edge less its upper edge, each on the pixel grid. A text
// is never rounded down: up when it is not a whole number of pixels high.
function boxHeight (top, height, scale) {
  const pixels = single(height) * scale
  const whole = near(Math.round(pixels), pixels)
  return single(toPixelGrid(top + single(height), scale, !whole, whole) - toPixelGrid(top, scale, false, true))
}

// What is left for the text's lines once the padding under it is taken off.
function roomForLines (top, measured, scale, room) {
  return boxHeight(top, measured + room, scale) - single(room)
}

test('a text across a power of two down a long chat came out lower than its lines', () => {
  // Twelve lines of 21 points, 4 points above the 4096th, a third of a point
  // off (a code block's hairline border above is enough), three pixels a point.
  const top = (4096 * 3 - 10) / 3
  assert.equal(top % 1 !== 0, true)
  const height = roomForLines(top, 252, 3, 0)
  assert.equal(height < 252, true)
  assert.equal(252 - height < 0.001, true)
  // Not across one, the same text has its height.
  assert.equal(roomForLines(top - 400, 252, 3, 0), 252)
  // And never on whole points, or where a point is two pixels.
  assert.equal(roomForLines(4000, 252, 3, 0), 252)
  assert.equal(roomForLines((4096 * 2 - 7) / 2, 252, 2, 0), 252)
})

test('the room under a text is less than a pixel on every screen, so its box is rounded up', () => {
  assert.equal(AI_TEXT_ROOM > 0, true)
  for (const scale of [1, 1.5, 2, 2.625, 2.75, 3, 3.5, 4]) {
    const pixels = AI_TEXT_ROOM * scale
    // Not a whole number of pixels, and not taken for one.
    assert.equal(pixels > 0.0001 && pixels < 0.9999, true, `scale ${scale}`)
  }
})

test('with the room no text loses its last line, wherever it is in the chat', () => {
  let least = Infinity
  for (const scale of [1, 1.5, 2, 2.625, 2.75, 3, 3.5, 4]) {
    for (let power = 8; power <= 18; power++) {
      const line = 2 ** power
      for (const lineHeight of [18, 19, 21, 22, 24]) {
        for (const lines of [1, 2, 3, 12, 40]) {
          // A measured text is a whole number of pixels high.
          const measured = Math.ceil(lineHeight * lines * scale) / scale
          // Upper edges on every pixel around the line, so that the box is
          // across it, just above it and just under it.
          for (let pixel = -8; pixel <= 8; pixel++) {
            for (const back of [0, measured / 2, measured]) {
              const top = (Math.round((line - back) * scale) + pixel) / scale
              const room = roomForLines(top, measured, scale, AI_TEXT_ROOM) - measured
              least = Math.min(least, room)
              assert.equal(room > 0, true, `scale ${scale}, ${lines} lines of ${lineHeight} at ${top}: ${room}`)
            }
          }
        }
      }
    }
  }
  // Far more than single precision can be off by, 262144 points down.
  assert.equal(least > 0.05, true, String(least))
})

test('every text of an answer that is a box of its own has the room', async () => {
  const markdown = await readFile(new URL('../../app/ai/AIMarkdown.tsx', import.meta.url), 'utf8')
  const blocks = markdown.slice(markdown.indexOf('const BlockView = memo('), markdown.indexOf('// A link\'s words, as plain text.'))
  const texts = blocks.match(/<Text\b[\s\S]*?>/g) || []
  // Heading, code, math, list marker, table cell, paragraph (a quote's and a
  // list item's blocks are these again).
  assert.equal(texts.length, 6)
  for (const text of texts) assert.match(text, /styles\.room\b|styles\.cell\b/, text)
  assert.match(markdown, /\n {2}room: \{ paddingBottom: AI_TEXT_ROOM \},\n/)
  assert.match(markdown, /\n {2}cell: \{ fontSize: 14, lineHeight: 19, paddingBottom: 6 \+ AI_TEXT_ROOM, paddingHorizontal: 8, paddingTop: 6 \},\n/)
  // The question, the thinking and the notes of a chat row too.
  const chat = await readFile(new URL('../../app/ai/AIChatScreen.tsx', import.meta.url), 'utf8')
  const actions = await readFile(new URL('../../app/ai/MessageActions.tsx', import.meta.url), 'utf8')
  assert.match(actions, /\n {2}questionText: \{ fontSize: 15, lineHeight: 21, paddingBottom: AI_TEXT_ROOM \},\n/)
  assert.match(chat, /\n {2}reasoningText: \{[^}\n]*paddingBottom: AI_TEXT_ROOM,[^}\n]*\},\n/)
  assert.match(chat, /\n {2}note: \{ fontSize: 13, lineHeight: 18, paddingBottom: AI_TEXT_ROOM \},\n/)
})
