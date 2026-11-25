// The home screen lays its app shortcuts out four to a row. Each label gets a
// quarter of the grid minus its own padding, which on a 13 mini leaves about
// 73pt, and "Hyperdrive" at a fixed 14pt needs more than that. It wrapped onto
// a second line and left the row uneven, so the type follows the width.

export const BROWSER_SHORTCUTS_PER_ROW = 4
export const BROWSER_HOME_HORIZONTAL_PADDING = 18
export const BROWSER_SHORTCUT_HORIZONTAL_PADDING = 4

// Bold system type runs about this fraction of its point size per character.
// Measured against the real thing rather than guessed: at 12pt in a 72.75pt
// column, "Hyperdriv" fitted and "Hyperdrive" did not, which puts the average
// for this word above 0.606. Rounded up so the estimate errs toward fitting.
export const AVERAGE_BOLD_GLYPH_RATIO = 0.68
const MIN_TITLE_FONT_SIZE = 11
const MAX_TITLE_FONT_SIZE = 14

/**
 * The size the home wallpaper is drawn at, from the size it had and a new
 * layout of the home screen. While a field has the keyboard, the bar at the
 * bottom goes and the space grows (iOS), or the screen above the keyboard
 * shrinks (Android), and the photo, sized to cover that space, zoomed with
 * every keyboard. Nothing that happens while typing changes it now; only a
 * new width (the phone turned) does.
 *
 * With nothing typed it keeps the tallest size seen at this width: as the
 * home screen first shows, the bars around it come a moment after it, and
 * following them would draw the photo twice. A size taken while typing (the
 * home screen opened with the keyboard up) gives way to the first one after.
 *
 * @param {{ width: number, height: number, typing?: boolean } | null} current
 * @param {{ width: number, height: number }} layout
 * @param {boolean} typing
 */
export function nextWallpaperFrame (current, layout, typing = false) {
  const width = Number(layout?.width)
  const height = Number(layout?.height)
  if (!(width > 0) || !(height > 0)) return current ?? null
  if (!current || current.width !== width) return { height, width, typing }
  if (typing) return current
  if (current.typing || height > current.height) return { height, width, typing: false }
  return current
}

/** Width a single shortcut label has to itself, in points. */
export function getBrowserShortcutLabelWidth (windowWidth) {
  const gridWidth = Math.max(0, Number(windowWidth) || 0) - BROWSER_HOME_HORIZONTAL_PADDING * 2
  const columnWidth = gridWidth / BROWSER_SHORTCUTS_PER_ROW
  return Math.max(0, columnWidth - BROWSER_SHORTCUT_HORIZONTAL_PADDING * 2)
}

/**
 * Largest size at which the longest shortcut name still fits on one line,
 * clamped so it stays legible on a small phone and does not balloon on a large
 * one.
 *
 * @param {number} windowWidth
 * @param {number} longestTitleLength Characters in the longest shortcut name.
 */
export function getBrowserShortcutTitleFontSize (windowWidth, longestTitleLength = 10) {
  const characters = Math.max(1, Math.round(longestTitleLength) || 1)
  const available = getBrowserShortcutLabelWidth(windowWidth)
  const fits = Math.floor(available / (characters * AVERAGE_BOLD_GLYPH_RATIO))
  return Math.min(MAX_TITLE_FONT_SIZE, Math.max(MIN_TITLE_FONT_SIZE, fits))
}
