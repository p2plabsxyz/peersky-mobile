// Quick actions on the app icon (plugins/with-home-shortcuts.js) and taps on
// the home screen widgets (targets/widgets). Each arrives as a
// peersky://shortcut/ link, which the app follows like any other link it is
// opened with.
export const HOME_SHORTCUTS = Object.freeze(['paste', 'new-tab', 'incognito', 'app-icon'])

// "search" puts the cursor in the address bar. "local-ai" is the Local AI
// widget: AI Chat with its message box ready, or Settings > Local AI while
// AI is off. "open" carries an address in its url parameter: an app from the
// widget's row, a bookmark, PeerTunes, the P2P sites. The rest are the lock
// screen buttons, each done straight away:
// "private-search" is search in a new incognito tab, "burn" burns the tabs,
// "bookmarks" opens them, and "clear-p2p-data" clears all P2P data without
// asking first.
const WIDGET_SHORTCUTS = Object.freeze(['search', 'local-ai', 'open', 'private-search', 'burn', 'bookmarks', 'clear-p2p-data'])

// Burn and Clear all P2P data cannot be undone, and any app or web page can
// open a peersky:// link. So their lock screen buttons add a key of this
// install's own, which the widgets make and keep in the App Group, where only
// PeerSky and its widgets can read it (targets/widgets). Without that key the
// link does nothing. A question instead would be one any app or page could
// put in front of the person, and Burn in the menu and Clear all P2P data in
// Settings are still there.
export const KEYED_SHORTCUTS = Object.freeze(['burn', 'clear-p2p-data'])
const LOCK_SCREEN_KEY = /^[0-9a-f]{64}$/

const MAX_TARGET_LENGTH = 4096
const OPENABLE_TARGET = /^(https?|hyper|peersky):\/\//i

/**
 * The action a peersky://shortcut/ link stands for, as { name, target }, or
 * null for any other link. Only "open" has a target. Burn and Clear all P2P
 * data come with the key their buttons add, as { name, key }.
 */
export function parseHomeShortcut (url) {
  const match = /^peersky:\/\/shortcut\/([a-z0-9-]+)\/?(?:\?([^#]*))?$/i.exec(String(url || '').trim())
  if (!match) return null
  const name = match[1].toLowerCase()
  const query = match[2]

  if (name !== 'open') {
    if (!HOME_SHORTCUTS.includes(name) && !WIDGET_SHORTCUTS.includes(name)) return null
    if (query === undefined) return { name }
    const key = KEYED_SHORTCUTS.includes(name) ? /^key=([0-9a-f]{64})$/.exec(query) : null
    return key ? { name, key: key[1] } : null
  }

  const target = readQueryValue(query, 'url')
  if (
    !target ||
    target.length > MAX_TARGET_LENGTH ||
    !OPENABLE_TARGET.test(target) ||
    /^peersky:\/\/shortcut\//i.test(target)
  ) {
    return null
  }
  return { name, target }
}

/**
 * Whether the app does what a shortcut asks. Burn and Clear all P2P data
 * only with the key their lock screen buttons add, the one the App Group
 * holds (lockScreenKey: null where there is none, as on Android). Every other
 * shortcut as it comes.
 */
export function canRunShortcut (shortcut, lockScreenKey) {
  if (!shortcut) return false
  if (!KEYED_SHORTCUTS.includes(shortcut.name)) return true
  return LOCK_SCREEN_KEY.test(String(lockScreenKey || '')) && shortcut.key === lockScreenKey
}

const PEERTUNES_APP_URL = /^peersky:\/\/p2p\/peertunes\/?$/i
const WIDGET_SONG_ID = /^[A-Za-z0-9]{0,64}$/

/**
 * A tap on the PeerTunes widget while it shows a song, as { song }: PeerTunes
 * opens Now Playing with that song. Null for any other link, the widget with
 * nothing on it included. The song comes in a parameter of its own, beside
 * the address, so the PeerTunes tab keeps its plain address and a restart
 * does not ask for that song again.
 */
export function parsePeerTunesWidgetTap (url) {
  const shortcut = parseHomeShortcut(url)
  if (shortcut?.name !== 'open' || !PEERTUNES_APP_URL.test(shortcut.target)) return null
  const query = /\?([^#]*)$/.exec(String(url).trim())
  const song = readQueryValue(query ? query[1] : '', 'song')
  if (song === null || !WIDGET_SONG_ID.test(song)) return null
  return { song }
}

// URLSearchParams in React Native does not read a query string, so this does
// it by hand.
function readQueryValue (query, key) {
  for (const pair of String(query || '').split('&')) {
    const separator = pair.indexOf('=')
    if (separator < 0 || pair.slice(0, separator) !== key) continue
    try {
      return decodeURIComponent(pair.slice(separator + 1)).trim()
    } catch {
      return null
    }
  }
  return null
}
