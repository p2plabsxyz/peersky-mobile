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
