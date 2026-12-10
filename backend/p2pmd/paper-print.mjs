// The rules a paper's pages for Export PDF are laid out by
// (ieee-browser-entry.js), the way PeerSky Desktop's Chromium prints a paper
// (p2pmd's pdf-export-ipc.js), so a phone's PDF has the same pages. Kept apart
// from the page code so they can be checked without a browser.

// The text box in CSS px, as Chromium lays it out: A4 in whole px (794 by
// 1123), less .625in at each side, .75in at the top and the paper's own 1in
// at the foot.
export const PRINT_WIDTH = 674
export const PRINT_HEIGHT = 955
export const PRINT_COLUMN_GAP = 24
// A page with something wider than the text box is laid out as wide as it
// reaches, up to half as wide again, and printed that much smaller.
export const PRINT_MAX_WIDEN = 1.5
// At least two lines of a paragraph go on each side of a break.
export const PRINT_ORPHANS = 2
export const PRINT_WIDOWS = 2

// Browsers lay out in 64ths of a px.
export function toLayoutUnit (px) {
  return Math.floor(px * 64) / 64
}

// The page a paper is laid out on when something on it reaches reach px
// across: as wide as that (a whole number of px, from about a third of a px
// over), as much taller (to the nearest px), and printed smaller by just what
// it reaches, as Chromium does it.
export function printedPage (reach) {
  const widest = Math.min(Number(reach) || PRINT_WIDTH, PRINT_WIDTH * PRINT_MAX_WIDEN)
  if (!(widest > PRINT_WIDTH + 1 / 64)) return { width: PRINT_WIDTH, height: PRINT_HEIGHT, scale: 1 }
  return {
    width: Math.floor(widest + 0.7),
    height: Math.round(PRINT_HEIGHT * widest / PRINT_WIDTH),
    scale: PRINT_WIDTH / widest
  }
}

// A column's width shared among a table's columns as Chromium shares it: each
// gets its narrowest, and what is left goes to each as far as it has more to
// show, up to its widest, then on in step with its widest. least and most are
// each column's narrowest and widest.
export function shareColumns (width, least, most) {
  const sum = (list) => list.reduce((total, size) => total + size, 0)
  const low = sum(least)
  const high = sum(most)
  if (width >= high) return most.map((size) => size + (high > 0 ? (width - high) * size / high : 0))
  if (width > low) return least.map((size, index) => size + (most[index] - size) * (width - low) / (high - low))
  return least.slice()
}

// How many of a paragraph's lines stay in a column: as many as fit, two at
// least, and two left for the next column when that still leaves two behind;
// when it cannot, Chromium keeps the two and lets one go on alone. 0 moves the
// paragraph on whole. first: nothing is above it in its column, so something
// has to stay.
export function linesToKeep ({ fits, lines, first }) {
  let count = fits
  if (lines - count < PRINT_WIDOWS && lines - PRINT_WIDOWS >= PRINT_ORPHANS) count = lines - PRINT_WIDOWS
  if (count < PRINT_ORPHANS) count = first ? fits : 0
  return Math.max(0, count)
}

// Chromium kerns a space with the capital after it in Times; WebKit shapes
// each word on its own. Such a space goes in a span of its own, narrowed by
// the class's letter spacing in the paper's styles.
export const KERNED_SPACE = /[ \t\n](?=[ATVWY])/g
export function kernClass (letter) {
  return `ieee-kern-${String(letter).toLowerCase()}`
}
