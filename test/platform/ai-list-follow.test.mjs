import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AT_END, FOLLOW_SLACK, followAfterListScroll, listGap, mayScrollToEnd } from '../../app/ai/list-follow.mjs'

describe('AI Chat: the list follows an answer only while it is at its end', () => {
  test('a scroll up by the person lets go at once, even a few points from the end', () => {
    // A slow drag from the end: each step is small, and the answer keeps
    // growing. It used to count as at the end within 48 points, so the
    // next words pulled the list back down.
    assert.equal(followAfterListScroll(true, { y: 999, lastY: 1000, gap: 1.5, touching: true }), false)
    assert.equal(followAfterListScroll(true, { y: 980, lastY: 1000, gap: 20, touching: true }), false)
    assert.equal(followAfterListScroll(false, { y: 900, lastY: 980, gap: 300, touching: true }), false)
  })

  test('nothing moves the list while the finger is on it or it glides', () => {
    assert.equal(mayScrollToEnd({ follow: true, touching: true }), false)
    assert.equal(mayScrollToEnd({ follow: true, touching: false }), true)
    assert.equal(mayScrollToEnd({ follow: false, touching: false }), false)
  })

  test('back at the very end by the person, it follows again; short of it, it does not', () => {
    assert.equal(followAfterListScroll(false, { y: 1000, lastY: 960, gap: 2, touching: true }), true)
    // A bounce past the end on the way back.
    assert.equal(followAfterListScroll(false, { y: 1010, lastY: 1000, gap: -8, touching: true }), true)
    assert.equal(followAfterListScroll(false, { y: 970, lastY: 960, gap: 30, touching: true }), false)
    assert.ok(AT_END < FOLLOW_SLACK)
  })

  test('the answer growing or the list getting shorter is not a scroll up', () => {
    // Moved to its end, or clamped there: it follows.
    assert.equal(followAfterListScroll(true, { y: 1400, lastY: 1000, gap: 0, touching: false }), true)
    assert.equal(followAfterListScroll(true, { y: 900, lastY: 1000, gap: 0, touching: false }), true)
    // The bounce back to the end after a swipe down is not a scroll up.
    assert.equal(followAfterListScroll(true, { y: 1000, lastY: 1010, gap: 0, touching: true }), true)
    // Left up there, nothing but the person brings it back.
    assert.equal(followAfterListScroll(false, { y: 500, lastY: 500, gap: 400, touching: false }), false)
  })

  test('the gap below what shows', () => {
    assert.equal(listGap({ contentOffset: { y: 300 }, contentSize: { height: 1000 }, layoutMeasurement: { height: 600 } }), 100)
    assert.equal(listGap({}), 0)
  })
})
