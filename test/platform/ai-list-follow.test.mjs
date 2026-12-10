import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import { AT_END, FOLLOW_SLACK, RELEASE_MS, SETTLE_MS, WRITING_LEAD, createListFollow, followAfterListScroll, listGap, mayScrollToEnd } from '../../app/ai/list-follow.mjs'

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

// A list as the FlatList drives it: its events by hand, its scroll to the
// end counted, and the release timer run when the test says.
function driven ({ height = 600 } = {}) {
  const seen = { ends: 0, tos: [], away: [] }
  let timer = null
  let waited = 0
  let content = 2000
  let y = 0
  const list = createListFollow({
    scrollToEnd: () => {
      seen.ends++
      y = content - height
      list.props.onScroll(at())
    },
    scrollTo: (to) => {
      seen.tos.push(to)
      y = to
      list.props.onScroll(at())
    },
    onAway: (away) => seen.away.push(away),
    later: (fn, ms) => { timer = fn; waited = ms; return 1 },
    cancel: () => { timer = null }
  })
  const at = () => ({ nativeEvent: { contentOffset: { y }, contentSize: { height: content }, layoutMeasurement: { height } } })
  // Laid out: at its end.
  list.props.onContentSizeChange(390, content)
  list.props.onLayout({ nativeEvent: { layout: { height } } })
  return {
    list,
    seen,
    get y () { return y },
    // Words, a step or a status arriving make the list taller.
    grow (by) {
      content += by
      list.props.onContentSizeChange(390, content)
    },
    // The person's finger moves the list to a place.
    drag (to) {
      y = to
      list.props.onScroll(at())
    },
    release () {
      const fn = timer
      timer = null
      fn?.()
    },
    get end () { return content - height },
    get waited () { return waited },
    get waiting () { return timer !== null }
  }
}

describe('AI Chat and agent chats: one way to follow an answer down', () => {
  test('an answer growing is followed, and a finger scrolling up is never pulled back down', () => {
    const chat = driven()
    chat.grow(40)
    assert.equal(chat.y, chat.end)
    const ends = chat.seen.ends
    // The finger goes on the list and scrolls up while steps and words come.
    chat.list.props.onScrollBeginDrag()
    chat.drag(chat.y - 3)
    for (let i = 0; i < 30; i++) chat.grow(21)
    chat.list.props.onScrollEndDrag()
    chat.release()
    assert.equal(chat.seen.ends, ends)
    assert.ok(chat.y < chat.end - 600)
    assert.deepEqual(chat.seen.away, [true])
    // More words: it stays where the person left it.
    chat.grow(200)
    assert.equal(chat.seen.ends, ends)
  })

  test('back at the very end by the finger, or with Go to the latest, it follows again', () => {
    const chat = driven()
    chat.list.props.onScrollBeginDrag()
    chat.drag(500)
    chat.list.props.onScrollEndDrag()
    chat.release()
    chat.list.props.onScrollBeginDrag()
    chat.drag(chat.end)
    chat.list.props.onScrollEndDrag()
    chat.release()
    assert.deepEqual(chat.seen.away, [true, false])
    chat.grow(60)
    assert.equal(chat.y, chat.end)
    chat.list.props.onScrollBeginDrag()
    chat.drag(100)
    chat.list.props.onMomentumScrollBegin()
    chat.list.props.onScrollEndDrag()
    // A glide holds the list until it ends, whatever the timer says.
    chat.release()
    chat.list.props.onMomentumScrollEnd()
    chat.grow(60)
    assert.equal(chat.y, 100)
    chat.list.toEnd()
    assert.equal(chat.y, chat.end)
    assert.deepEqual(chat.seen.away, [true, false, true, false])
  })

  // His words: "On phone, when the ai is giving response, the bottom status
  // background flickers.. it should be smooth."
  test('while an answer is written it follows a little short of its end, so each new line is drawn out of sight first', () => {
    const chat = driven()
    chat.list.setLead(WRITING_LEAD)
    // The room under the answer's last line: its bubble's 9, its row's 12, the list's 8.
    assert.equal(WRITING_LEAD, 9 + 12 + 8)
    assert.equal(chat.y, chat.end - WRITING_LEAD)
    for (let i = 0; i < 5; i++) {
      chat.grow(21)
      assert.equal(chat.y, chat.end - WRITING_LEAD)
    }
    // That is still its end for the person: nothing lets go, and Go to the latest is not offered.
    assert.deepEqual(chat.seen.away, [])
    // Scrolled up meanwhile, it stays; Go to the latest goes back to the same place.
    chat.list.props.onScrollBeginDrag()
    chat.drag(300)
    chat.list.props.onScrollEndDrag()
    chat.release()
    chat.grow(21)
    assert.equal(chat.y, 300)
    chat.list.toEnd()
    assert.equal(chat.y, chat.end - WRITING_LEAD)
    // Written: on to the very end, where Copy and Try again are, and once
    // more a moment later, when Android has laid that row out.
    const ends = chat.seen.ends
    chat.list.setLead(0)
    assert.equal(chat.seen.ends, ends + 1)
    assert.equal(chat.y, chat.end)
    assert.deepEqual(chat.seen.away, [true, false])
    assert.equal(chat.waited, SETTLE_MS)
    chat.grow(40)
    chat.release()
    assert.equal(chat.y, chat.end)
    // Gone from the screen first: nothing is left waiting.
    const gone = driven()
    gone.list.setLead(WRITING_LEAD)
    gone.list.setLead(0)
    assert.equal(gone.waiting, true)
    gone.list.stop()
    assert.equal(gone.waiting, false)
    // A list shorter than the screen has no end to fall short of.
    const short = driven()
    short.grow(-1600)
    short.list.setLead(WRITING_LEAD)
    assert.deepEqual(short.seen.tos, [])
  })

  test('both chats follow an answer on its way short of its end, and the list moves without animation', async () => {
    const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
    const hook = await read('app/ai/ListFollow.tsx')
    assert.match(hook, /useEffect\(\(\) => list\.setLead\(writing \? WRITING_LEAD : 0\), \[list, writing\]\)/)
    assert.match(hook, /scroll\.scrollTo\(\{ y, animated: false \}\)/)
    assert.match(await read('app/ai/AIChatScreen.tsx'), /useListFollow<AIMessage>\(answering\)/)
    assert.match(await read('app/ai/AgentChat.tsx'), /useListFollow<Row>\(live !== null\)/)
  })

  test('its own scroll to the end is never answered with another one', () => {
    const chat = driven()
    chat.grow(40)
    const ends = chat.seen.ends
    chat.list.props.onMomentumScrollEnd()
    assert.equal(chat.seen.ends, ends)
    assert.equal(RELEASE_MS, 120)
  })

  test('a new question follows from the end again without a scroll of its own', () => {
    const chat = driven()
    chat.list.props.onScrollBeginDrag()
    chat.drag(10)
    chat.list.props.onScrollEndDrag()
    chat.release()
    const ends = chat.seen.ends
    chat.list.follow()
    assert.equal(chat.seen.ends, ends)
    chat.grow(80)
    assert.equal(chat.y, chat.end)
  })
})
