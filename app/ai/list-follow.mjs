// How AI Chat's message list follows an answer down as it is written
// (AIChatScreen.tsx), apart from React Native so tests run it as it is.
// The list follows only while it is at its end. The person's own scrolling
// up lets go at once, however little, and nothing moves the list while
// their finger is on it or it still glides from their swipe: a scroll to
// the end then undid theirs, so they could not scroll up while an answer
// grew, or while a chat opened from the history was still being laid out.
// Scrolled back to the very end, or with Go to the latest, it follows again.

// How near its end the list counts as at the end when nobody is scrolling
// it (the message box growing, the list getting shorter).
export const FOLLOW_SLACK = 48
// How near its end the person's own scrolling has to bring it.
export const AT_END = 4

// While an answer is written, the list follows it to this many points short
// of its end: the room under the answer's last line (its bubble's padding,
// its row's and the list's). A new line is drawn there, out of sight under
// the message box, and shows once the list has moved to it. Followed to the
// very end, each new line first grew the bubble over that room for a frame
// before the list moved, so the strip above the message box blinked between
// the bubble's colour and the page's with every line.
export const WRITING_LEAD = 29

// Once the answer is written, the list goes to its very end again this much
// later too: Android can take the scroll before it has laid out the answer's
// last row (Copy, Try again), and the list stopped short of it.
export const SETTLE_MS = 150

/** How much of the list is below what shows, from a scroll event. */
export function listGap ({ contentOffset, contentSize, layoutMeasurement } = {}) {
  const y = Number(contentOffset?.y) || 0
  return (Number(contentSize?.height) || 0) - (Number(layoutMeasurement?.height) || 0) - y
}

/**
 * Whether the list keeps following after a scroll.
 * @param {boolean} follow Whether it followed before.
 * @param {{ y: number, lastY: number, gap: number, touching: boolean }} scroll
 *   Where the list is now and was, how much is below, and whether the
 *   person's finger is on it or it glides from their swipe.
 */
export function followAfterListScroll (follow, { y, lastY, gap, touching }) {
  if (touching) {
    // Moved up by the person: let go, even right at the end.
    if (y < lastY - 0.5 && gap > 1) return false
    return gap <= AT_END ? true : follow
  }
  // Not the person's scrolling: the list moved to its end, or got shorter.
  return gap < FOLLOW_SLACK ? true : follow
}

/** Whether the list may be moved to its end now. */
export function mayScrollToEnd ({ follow, touching }) {
  return follow === true && touching !== true
}

// After a drag that stops without a glide, the finger counts as on the
// list this much longer: a glide that follows starts within it.
export const RELEASE_MS = 120

/**
 * A list that follows an answer down by the rules above. AI Chat's own
 * chats and agent chats both use it (useListFollow in ListFollow.tsx), so they scroll alike.
 * Only the person's own scrolling leaves the end, and nothing moves the list
 * under their finger or while it glides from their swipe: a map, the
 * sources or a step arriving make the answer taller at once, and that is no
 * scroll up. A scroll made in code ends with onMomentumScrollEnd too, and
 * is never answered with another scroll: a list that never rests takes
 * every tap meant for the buttons in it.
 * @param {{ scrollToEnd: () => void, scrollTo: (y: number) => void,
 *   onAway: (away: boolean) => void, later?: typeof setTimeout,
 *   cancel?: typeof clearTimeout }} io
 *   onAway: the list let go of its end, or took hold again.
 */
export function createListFollow ({ scrollToEnd, scrollTo, onAway, later = setTimeout, cancel = clearTimeout }) {
  let follow = true
  let touching = false
  let lastY = 0
  let release = null
  let settle = null
  // How far short of its end it follows (WRITING_LEAD while an answer is
  // written), and the sizes that tell where that is.
  let lead = 0
  let contentHeight = 0
  let viewHeight = 0
  const stopRelease = () => {
    if (release) cancel(release)
    release = null
  }
  const toEnd = () => {
    const y = contentHeight - viewHeight - lead
    if (lead > 0 && viewHeight > 0 && y > 0) scrollTo(y)
    else scrollToEnd()
  }
  const keepAtEnd = () => { if (mayScrollToEnd({ follow, touching })) toEnd() }
  const setFollow = (on) => {
    if (follow === on) return
    follow = on
    onAway(!on)
  }
  const touch = () => {
    stopRelease()
    touching = true
  }
  // The finger is off and the list has stopped: settled on the very end if
  // it follows, so the last line is never left under the message box.
  const letGo = () => {
    stopRelease()
    touching = false
    keepAtEnd()
  }
  return {
    // For the FlatList, as they are.
    props: Object.freeze({
      scrollEventThrottle: 32,
      onContentSizeChange: (width, height) => {
        contentHeight = Number(height) || 0
        keepAtEnd()
      },
      onLayout: (event) => {
        viewHeight = Number(event?.nativeEvent?.layout?.height) || 0
        keepAtEnd()
      },
      onScrollBeginDrag: touch,
      onScrollEndDrag: () => {
        stopRelease()
        release = later(letGo, RELEASE_MS)
      },
      onMomentumScrollBegin: touch,
      onMomentumScrollEnd: () => { if (touching) letGo() },
      onScroll: (event) => {
        const scroll = event?.nativeEvent
        const y = Number(scroll?.contentOffset?.y) || 0
        setFollow(followAfterListScroll(follow, { y, lastY, gap: listGap(scroll), touching }))
        lastY = y
      }
    }),
    // Follows from now on: a new question, a chat opened.
    follow: () => setFollow(true),
    // Go to the latest.
    toEnd: () => {
      setFollow(true)
      toEnd()
    },
    // An answer is being written (WRITING_LEAD), or not (0): once it is
    // done, the list goes on to its very end, if it follows.
    setLead: (points) => {
      const was = lead
      lead = Math.max(0, Number(points) || 0)
      if (lead === was) return
      keepAtEnd()
      if (settle) cancel(settle)
      settle = lead === 0 ? later(() => { settle = null; keepAtEnd() }, SETTLE_MS) : null
    },
    stop: () => {
      stopRelease()
      if (settle) cancel(settle)
      settle = null
    }
  }
}
