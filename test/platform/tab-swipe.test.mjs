import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getActiveTabScrollRow, getTabDropIndex, isHorizontalSwipe, shouldCloseOnRelease, TAB_CARD_GAP } from '../../app/tabs/tab-swipe.mjs'

// Closing a tab by swiping took two or three attempts on a 13 mini: the card
// wanted 10pt of travel and strictly more across than down before it would
// claim the gesture, and a thumb arc is never that straight.

test('a thumb arc that drifts downward still starts a swipe', () => {
  assert.equal(isHorizontalSwipe({ dx: -18, dy: 12 }), true)
})

test('a short deliberate sideways move starts a swipe', () => {
  assert.equal(isHorizontalSwipe({ dx: 8, dy: 1 }), true)
})

test('scrolling the list does not start a swipe', () => {
  assert.equal(isHorizontalSwipe({ dx: 4, dy: 40 }), false)
  assert.equal(isHorizontalSwipe({ dx: 14, dy: 30 }), false)
})

test('a tap does not start a swipe', () => {
  assert.equal(isHorizontalSwipe({ dx: 0, dy: 0 }), false)
  assert.equal(isHorizontalSwipe({ dx: 2, dy: 1 }), false)
})

test('a swipe past the card edge closes it', () => {
  assert.equal(shouldCloseOnRelease({ dx: -80, vx: 0.1 }), true)
})

test('a quick flick closes it without crossing the whole card', () => {
  assert.equal(shouldCloseOnRelease({ dx: -26, vx: -0.6 }), true)
})

test('a slow nudge springs back instead of closing', () => {
  assert.equal(shouldCloseOnRelease({ dx: -18, vx: 0.05 }), false)
})

test('both directions close', () => {
  assert.equal(shouldCloseOnRelease({ dx: 80, vx: 0 }), true)
  assert.equal(shouldCloseOnRelease({ dx: -80, vx: 0 }), true)
})

test('a dragged tab card lands where it was let go, in the grid and in the list', () => {
  const card = { width: 170, height: 190, count: 7 }
  const across = card.width + TAB_CARD_GAP
  const down = card.height + TAB_CARD_GAP
  // Grid: one row down and one across from the first card is the fourth.
  assert.equal(getTabDropIndex({ ...card, from: 0, dx: across, dy: down, columns: 2 }), 3)
  // Less than half a card is no move at all.
  assert.equal(getTabDropIndex({ ...card, from: 2, dx: across * 0.4, dy: -down * 0.4, columns: 2 }), 2)
  // Kept inside the list both ways.
  assert.equal(getTabDropIndex({ ...card, from: 1, dx: 0, dy: -down * 5, columns: 2 }), 0)
  assert.equal(getTabDropIndex({ ...card, from: 5, dx: 0, dy: down * 5, columns: 2 }), 6)
  // List: only rows count.
  assert.equal(getTabDropIndex({ width: 360, height: 112, count: 4, from: 3, dx: 300, dy: -2 * (112 + TAB_CARD_GAP), columns: 1 }), 1)
})

// The tab screen opens on the tab you are on. A tab far down is not drawn yet,
// so the list tried again a moment later with the row it first asked for. By
// then the list could be shorter, and on Android asking for a row it does not
// have closed the app: "requested index 2 is out of 0 to 1".
const tabs = (count, active) => Array.from({ length: count }, (_, i) => ({ id: `tab-${i}`, isActive: i === active }))

test('the row of the tab you are on, two tabs a row in the grid and one in the list', () => {
  assert.equal(getActiveTabScrollRow({ items: tabs(6, 4), columns: 2 }), 2)
  assert.equal(getActiveTabScrollRow({ items: tabs(6, 5), columns: 2 }), 2)
  assert.equal(getActiveTabScrollRow({ items: tabs(6, 4), columns: 1 }), 4)
})

test('no scroll when the tab is in the first row or not in the list', () => {
  assert.equal(getActiveTabScrollRow({ items: tabs(4, 1), columns: 2 }), -1)
  assert.equal(getActiveTabScrollRow({ items: tabs(4, 0), columns: 1 }), -1)
  assert.equal(getActiveTabScrollRow({ items: tabs(4, -1), columns: 2 }), -1)
  assert.equal(getActiveTabScrollRow({ items: [], columns: 2 }), -1)
  assert.equal(getActiveTabScrollRow({ items: null, columns: 2 }), -1)
})

test('a retry after the list got shorter asks only for a row the list has', () => {
  // Five tabs in the grid, the fifth open: row 2 of 0 to 2.
  assert.equal(getActiveTabScrollRow({ items: tabs(5, 4), columns: 2 }), 2)
  // A moment later the list has four, rows 0 to 1. Every answer has to fit.
  for (let active = -1; active < 4; active++) {
    const row = getActiveTabScrollRow({ items: tabs(4, active), columns: 2 })
    assert.ok(row < 2, `tab ${active} asked for row ${row}`)
  }
  // The list view had the third tab on row 2; the grid has it on row 1.
  assert.equal(getActiveTabScrollRow({ items: tabs(4, 2), columns: 1 }), 2)
  assert.equal(getActiveTabScrollRow({ items: tabs(4, 2), columns: 2 }), 1)
})

test('every row it asks for is one the list has', () => {
  for (const columns of [1, 2, 3]) {
    for (let count = 0; count <= 12; count++) {
      const rows = Math.ceil(count / columns)
      for (let active = -1; active <= count; active++) {
        const row = getActiveTabScrollRow({ items: tabs(count, active), columns })
        assert.ok(row === -1 || (row > 0 && row < rows), `${count} tabs, ${columns} a row, tab ${active}: row ${row}`)
      }
    }
  }
})
