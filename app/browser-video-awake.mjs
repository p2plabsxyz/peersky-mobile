// The screen stays on while the tab in front plays a video with sound, on
// iOS as on Android (docs/browser-shell.md, Video and the screen).
//
// WebKit keeps the screen on for such a video itself, but not for one that
// loops: YouTube Shorts loop, so the phone slept in the middle of one. The
// page tells the app what really plays, through a script that reads each
// video with the browser's own getters, taken before any of the page's
// scripts ran, and sends through the bridge's sealed sender with the tab's
// token. The app holds the screen with a keep-awake tag of its own, only for
// the tab in front, only while PeerSky is on the screen, and lets go when the
// video pauses, ends, is muted, or the page, the tab or the app goes away.

export const BROWSER_VIDEO_MESSAGE_TYPE = 'peersky-browser-video'
export const BROWSER_VIDEO_KEEP_AWAKE_TAG = 'browser-video'
// While a video plays the page says so again this often, and a tab that has
// not said so for longer than the stale time no longer holds the screen: a
// page that crashed or froze never sends its last word.
export const BROWSER_VIDEO_HEARTBEAT_MS = 10 * 1000
export const BROWSER_VIDEO_STALE_MS = 25 * 1000
// How often the page looks while something plays, and the least a video's
// box must show of itself on screen to count as one a person is watching.
export const BROWSER_VIDEO_CHECK_MS = 2000
export const BROWSER_VIDEO_MIN_SIDE = 64
const MAX_MESSAGE_LENGTH = 512

/** The message from the page, or null when it is not one, or not this tab's. */
export function parseBrowserVideoMessage (message, expectedToken = '') {
  if (typeof message !== 'string' || message.length > MAX_MESSAGE_LENGTH) return null
  try {
    const parsed = JSON.parse(message)
    if (parsed?.type !== BROWSER_VIDEO_MESSAGE_TYPE) return null
    if (typeof expectedToken !== 'string' || expectedToken.length < 16 || parsed.token !== expectedToken) return null
    if (typeof parsed.playing !== 'boolean') return null
    return { playing: parsed.playing }
  } catch {
    return null
  }
}

/**
 * The script for the page, run before the page's own (iOS only: Android's
 * WebView keeps the screen on by itself). It says playing: true while a
 * video plays with sound: not paused or ended, not muted, its volume above
 * nothing, with a sound track, its time moving on, and on screen (at least
 * BROWSER_VIDEO_MIN_SIDE points each way inside the window, in full screen
 * or in Picture in Picture) on a page that is showing. Everything is read
 * with getters taken at the start, so a page that replaces them later cannot
 * make a still or silent video look like one that plays.
 */
export function createBrowserVideoScript ({ token = '' } = {}) {
  return `(() => {
  if (window.__peerskyVideoAwake) return true;
  Object.defineProperty(window, '__peerskyVideoAwake', { value: true });
  const post = window.__peerskyPostNative;
  if (typeof post !== 'function') return true;
  const TYPE = ${JSON.stringify(BROWSER_VIDEO_MESSAGE_TYPE)};
  const TOKEN = ${JSON.stringify(String(token || ''))};
  const CHECK_MS = ${BROWSER_VIDEO_CHECK_MS};
  const HEARTBEAT_MS = ${BROWSER_VIDEO_HEARTBEAT_MS};
  const MIN_SIDE = ${BROWSER_VIDEO_MIN_SIDE};
  const apply = Reflect.apply;
  const getter = (proto, name) => {
    const found = proto && Object.getOwnPropertyDescriptor(proto, name);
    return found && typeof found.get === 'function' ? found.get : null;
  };
  const media = HTMLMediaElement.prototype;
  const video = HTMLVideoElement.prototype;
  const paused = getter(media, 'paused');
  const ended = getter(media, 'ended');
  const muted = getter(media, 'muted');
  const volume = getter(media, 'volume');
  const readyState = getter(media, 'readyState');
  const currentTime = getter(media, 'currentTime');
  const audioTracks = getter(media, 'audioTracks');
  const fullscreen = getter(video, 'webkitDisplayingFullscreen');
  const presentation = getter(video, 'webkitPresentationMode');
  const visibility = getter(Document.prototype, 'visibilityState');
  const rectOf = Element.prototype.getBoundingClientRect;
  const byTag = Document.prototype.getElementsByTagName;
  const width = getter(Element.prototype, 'clientWidth');
  const height = getter(Element.prototype, 'clientHeight');
  const addListener = EventTarget.prototype.addEventListener;
  const rect = (name) => getter(typeof DOMRectReadOnly === 'function' ? DOMRectReadOnly.prototype : null, name);
  const left = rect('left');
  const right = rect('right');
  const top = rect('top');
  const bottom = rect('bottom');
  const trackCount = getter(typeof AudioTrackList === 'function' ? AudioTrackList.prototype : null, 'length');
  const min = Math.min;
  const max = Math.max;
  const seenGet = WeakMap.prototype.get;
  const seenSet = WeakMap.prototype.set;
  const seenDelete = WeakMap.prototype.delete;
  const later = setTimeout;
  const every = setInterval;
  const stopEvery = clearInterval;
  const now = Date.now;
  if (!paused || !ended || !muted || !volume || !readyState || !currentTime || !byTag || !rectOf || !left || !right || !top || !bottom) return true;
  const root = document;
  const seen = new WeakMap();
  let playing = false;
  let sentAt = 0;
  let timer = null;
  let soon = null;

  const read = (get, element) => {
    try { return get ? apply(get, element, []) : undefined; } catch (_) { return undefined; }
  };

  const onScreen = (element) => {
    const mode = read(presentation, element);
    if (read(fullscreen, element) === true || mode === 'fullscreen' || mode === 'picture-in-picture') return true;
    let box;
    try { box = apply(rectOf, element, []); } catch (_) { return false; }
    const page = root.documentElement;
    const w = max(0, min(read(right, box), read(width, page) || 0) - max(read(left, box), 0));
    const h = max(0, min(read(bottom, box), read(height, page) || 0) - max(read(top, box), 0));
    return w >= MIN_SIDE && h >= MIN_SIDE;
  };

  const withSound = (element) => {
    if (read(paused, element) !== false || read(ended, element) !== false) return false;
    if (read(muted, element) !== false || !(read(volume, element) > 0)) return false;
    if (!(read(readyState, element) >= 3)) return false;
    const tracks = read(audioTracks, element);
    if (tracks && trackCount && read(trackCount, tracks) === 0) return false;
    return onScreen(element);
  };

  // Its time moved on since the last look: a video that says it plays but
  // stands still is not playing.
  const moving = (element) => {
    const time = read(currentTime, element);
    const before = apply(seenGet, seen, [element]);
    apply(seenSet, seen, [element, time]);
    return typeof time === 'number' && before !== undefined && time !== before;
  };

  const send = (value) => {
    playing = value;
    sentAt = now();
    try { post({ type: TYPE, token: TOKEN, playing: value }); } catch (_) {}
  };

  const check = () => {
    soon = null;
    let any = false;
    let candidate = false;
    if (read(visibility, root) === 'visible') {
      const videos = apply(byTag, root, ['video']);
      for (let index = 0; index < videos.length; index += 1) {
        const element = videos[index];
        if (!withSound(element)) {
          apply(seenDelete, seen, [element]);
          continue;
        }
        candidate = true;
        if (moving(element)) any = true;
      }
    }
    if (any !== playing || (any && now() - sentAt >= HEARTBEAT_MS)) send(any);
    if (candidate || any) {
      if (timer === null) timer = every(check, CHECK_MS);
    } else if (timer !== null) {
      stopEvery(timer);
      timer = null;
    }
  };

  const checkSoon = () => {
    if (soon === null) soon = later(check, 250);
  };

  for (const name of ['play', 'playing', 'pause', 'ended', 'volumechange', 'emptied', 'abort', 'waiting', 'seeked', 'webkitpresentationmodechanged', 'webkitbeginfullscreen', 'webkitendfullscreen']) {
    apply(addListener, root, [name, checkSoon, true]);
  }
  apply(addListener, root, ['visibilitychange', checkSoon, true]);
  apply(addListener, root, ['fullscreenchange', checkSoon, true]);
  apply(addListener, root, ['webkitfullscreenchange', checkSoon, true]);
  apply(addListener, window, ['pagehide', () => { if (playing) send(false); }, true]);
  return true;
})(); true;`
}

/**
 * The app's side: which tab says it plays, and whether the screen is held.
 * Pure, with the keep-awake calls handed in, so it is tested without a
 * phone. The screen is held while PeerSky is active, the tab in front shows
 * a web page, and that tab said it plays within the stale time.
 */
export function createBrowserVideoAwake ({
  activate = () => {},
  deactivate = () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  staleMs = BROWSER_VIDEO_STALE_MS
} = {}) {
  const playing = new Map()
  let front = { tabId: '', web: false }
  let active = true
  let held = false
  let timer = null

  const fresh = (tabId) => {
    const at = playing.get(tabId)
    return typeof at === 'number' && now() - at < staleMs
  }

  const update = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
    const hold = active && front.web && Boolean(front.tabId) && fresh(front.tabId)
    if (hold && !held) {
      held = true
      activate()
    } else if (!hold && held) {
      held = false
      deactivate()
    }
    // Looked at again once the tab in front would go stale.
    if (hold) timer = setTimer(update, Math.max(0, staleMs - (now() - playing.get(front.tabId))) + 50)
  }

  return {
    // What a tab's page said.
    report (tabId, isPlaying) {
      if (typeof tabId !== 'string' || !tabId) return
      if (isPlaying === true) playing.set(tabId, now())
      else playing.delete(tabId)
      update()
    },
    // The page in a tab went away: navigation, a reload, a crash, a close.
    forgetTab (tabId) {
      if (!playing.delete(tabId)) return
      update()
    },
    // Tabs burned or gone: everything they said.
    keepTabs (tabIds) {
      const keep = new Set(tabIds)
      let changed = false
      for (const tabId of [...playing.keys()]) {
        if (!keep.has(tabId)) {
          playing.delete(tabId)
          changed = true
        }
      }
      if (changed) update()
    },
    setFront (tabId, web) {
      front = { tabId: typeof tabId === 'string' ? tabId : '', web: web === true }
      update()
    },
    setActive (isActive) {
      active = isActive === true
      update()
    },
    isHeld () {
      return held
    },
    close () {
      playing.clear()
      update()
    }
  }
}
