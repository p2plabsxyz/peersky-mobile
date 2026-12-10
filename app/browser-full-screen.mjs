// Full screen, for a page on a phone turned on its side. In landscape the
// address bar and the bar of buttons below left a strip of page between them,
// with no way to give the page the rest. Full screen hides both, and the
// status bar, until the person asks for them back.

// A website, a hyper:// site or a drive's own views: pages, not the home
// screen, one of the built-in apps or an error.
const FULL_SCREEN_PAGES = new Set(['web', 'hyper', 'viewer'])

/** Whether full screen is offered: the phone is on its side and a page is open. */
export function canUseBrowserFullScreen ({ width, height, sourceKind }) {
  const across = Number(width)
  const down = Number(height)
  if (!Number.isFinite(across) || !Number.isFinite(down)) return false
  return across > down && FULL_SCREEN_PAGES.has(sourceKind)
}

/**
 * Whether full screen goes on. It ends for good, not just for a while, once the
 * phone is upright again, the tab shows something other than a page, another
 * screen covers the page, or another tab is picked.
 */
export function keepsBrowserFullScreen ({ width, height, sourceKind, covered = false, tabChanged = false }) {
  return canUseBrowserFullScreen({ width, height, sourceKind }) && !covered && !tabChanged
}

// A tap brings the way out back. A scroll, a pinch or a hold on a link does
// not: it would cover the page each time it was read.
export const FULL_SCREEN_TAP_SLOP = 10
export const FULL_SCREEN_TAP_MS = 350
// How long the way out stays up after it shows.
export const FULL_SCREEN_CONTROL_MS = 3000

/**
 * Whether a touch on the page was a tap.
 *
 * @param {{ x: number, y: number, at: number } | null} start
 * @param {{ x: number, y: number, at: number, touches?: number }} end
 */
export function isFullScreenTap (start, end) {
  if (!start || !end) return false
  const values = [start.x, start.y, start.at, end.x, end.y, end.at].map(Number)
  if (!values.every(Number.isFinite)) return false
  const [x0, y0, t0, x1, y1, t1] = values
  if ((Number(end.touches) || 0) > 0) return false
  const held = t1 - t0
  return held >= 0 && held <= FULL_SCREEN_TAP_MS &&
    Math.hypot(x1 - x0, y1 - y0) <= FULL_SCREEN_TAP_SLOP
}
