// A long message shows its first lines, with Read more to open the rest, so
// one long paste does not push the whole chat out of view. The rule is
// PeerSky Desktop's (src/pages/p2p/peerchat/lib/read-more.js): read from the
// text, so a long chat needs no layout pass to know.
export const READ_MORE_CHARS = 600
export const READ_MORE_LINES = 12

export function isLongMessage (text) {
  const value = typeof text === 'string' ? text : ''
  if (value.length > READ_MORE_CHARS) return true
  let lines = 1
  for (let at = value.indexOf('\n'); at !== -1; at = value.indexOf('\n', at + 1)) {
    if (++lines > READ_MORE_LINES) return true
  }
  return false
}

/**
 * The long messages opened with Read more, by id, for as long as the app
 * runs, so they stay open when the chat is drawn again.
 */
export function createOpenedMessages () {
  const opened = new Set()
  return {
    has: (id) => typeof id === 'string' && opened.has(id),
    toggle (id) {
      if (typeof id !== 'string' || !id) return false
      if (opened.has(id)) {
        opened.delete(id)
        return false
      }
      opened.add(id)
      return true
    }
  }
}
