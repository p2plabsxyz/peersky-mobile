import {
  BROWSER_HOME_URL,
  boundBrowserHistory,
  isWebUrl,
  MAX_BROWSER_HISTORY_ENTRIES,
  MAX_BROWSER_URL_LENGTH
} from './browser-shell.mjs'
import { t } from './i18n/i18n.mjs'
import { getRuntimeAppFromUrl, getRuntimeAppTitle, getRuntimeAppUrl, isLegacyAppUrl } from './internal-apps-registry.mjs'
import { parsePeerChatDirectInvite, parsePeerChatInvite } from './peerchat/peerchat-invite.mjs'

export const MAX_BROWSER_TABS = 50
// Tabs whose page stays loaded behind the one in front. Each is a page held in
// memory, and on a phone that is what gets an app closed in the background.
export const MAX_LIVE_BROWSER_WEBVIEWS = 3
export const MAX_BROWSER_TITLE_LENGTH = 256
export const BROWSER_PAGE_ZOOMS = [80, 90, 100, 110, 125, 150]
export const DEFAULT_BROWSER_PAGE_ZOOM = 100
export const DEFAULT_BROWSER_TAB_VIEW_MODE = 'grid'
// A tab not looked at for two weeks is inactive, as Firefox counts it, and the
// tab screen keeps those apart from the rest.
export const INACTIVE_BROWSER_TAB_AFTER_MS = 14 * 24 * 60 * 60 * 1000
export const MAX_RECENTLY_CLOSED_TABS = 25
const RECENTLY_CLOSED_VERSION = 1
const SESSION_VERSION = 1
// An incognito tab keeps no history, no preview and no cookies past its own
// session, and is never written into the saved session.
export function createBrowserTab (id, title = t('New tab'), { incognito = false, now = Date.now() } = {}) {
  return {
    id,
    title,
    desktopView: false,
    history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }],
    historyIndex: 0,
    // When it was last on screen, which is what makes a tab inactive.
    lastOpenedAt: now,
    pageZoom: DEFAULT_BROWSER_PAGE_ZOOM,
    webCanGoBack: false,
    webCanGoForward: false,
    ...(incognito ? { incognito: true } : {})
  }
}

export function createBrowserTabsState () {
  return {
    tabs: [createBrowserTab('tab-1')],
    activeTabId: 'tab-1',
    nextTabIndex: 2,
    viewMode: DEFAULT_BROWSER_TAB_VIEW_MODE
  }
}

export function getActiveBrowserTab (state) {
  return state.tabs.find((tab) => tab.id === state.activeTabId) || state.tabs[0] || null
}

export function isCurrentBrowserTabEntry (state, tabId, entry) {
  const tab = state.tabs.find((item) => item.id === tabId)
  const currentEntry = tab?.history[tab.historyIndex]
  if (currentEntry === entry) return true

  // Native WebView callbacks may arrive after its web entry was synchronized.
  return currentEntry?.source.kind === 'web' && entry?.source.kind === 'web'
}

export function addBrowserTabState (state, { incognito = false } = {}) {
  if (state.tabs.length >= MAX_BROWSER_TABS) return state

  const id = `tab-${state.nextTabIndex}`
  const tab = createBrowserTab(id, t('New tab'), { incognito })

  return {
    ...state,
    tabs: [...state.tabs, tab],
    activeTabId: id,
    nextTabIndex: state.nextTabIndex + 1
  }
}

// A tab opened for a link starts on that link, blank while it loads, with the
// address bar saying so. It started on the home page, and a hyper:// site
// takes a moment to fetch, so the home page showed before the site.
export function addOpeningBrowserTabState (state, url, { incognito = false } = {}) {
  const nextState = addBrowserTabState(state, { incognito })
  if (nextState === state) return state

  const normalizedUrl = normalizeBrowserTabUrl(url)
  if (normalizedUrl === BROWSER_HOME_URL) return nextState
  return updateBrowserTabState(nextState, nextState.activeTabId, {
    history: [{ url: normalizedUrl, source: { kind: 'restore', url: normalizedUrl, opening: true } }],
    historyIndex: 0
  })
}

export function addBackgroundBrowserTabState (state, url, title = t('New tab'), { incognito = false } = {}) {
  const previousActiveTabId = state.activeTabId
  const nextState = addBrowserTabState(state, { incognito })
  if (nextState === state) return state

  const normalizedUrl = normalizeBrowserTabUrl(url)
  const tabId = nextState.activeTabId
  return {
    ...updateBrowserTabState(nextState, tabId, {
      title,
      history: [{
        url: normalizedUrl,
        source: normalizedUrl === BROWSER_HOME_URL
          ? { kind: 'home' }
          : { kind: 'restore', url: normalizedUrl }
      }],
      historyIndex: 0
    }),
    activeTabId: previousActiveTabId
  }
}

export function serializeBrowserTabsState (state) {
  const kept = state.tabs.filter((tab) => !tab.incognito)
  const tabs = kept.length > 0 ? kept : [createBrowserTab(`tab-${state.nextTabIndex}`)]
  const activeTabId = tabs.some((tab) => tab.id === state.activeTabId)
    ? state.activeTabId
    : tabs[tabs.length - 1].id
  return JSON.stringify({
    version: SESSION_VERSION,
    activeTabId,
    nextTabIndex: state.nextTabIndex + (kept.length > 0 ? 0 : 1),
    viewMode: normalizeBrowserTabViewMode(state.viewMode),
    tabs: tabs.map(persistBrowserTab)
  })
}

// A tab in the form a saved session keeps it, which is also what reopening a
// closed tab starts from.
function persistBrowserTab (tab) {
  const retainedHistory = boundBrowserHistory(tab.history)
  const history = retainedHistory.map((entry) => {
    const url = normalizeBrowserTabUrl(entry?.url)
    return {
      url,
      source: getPersistedSource({ ...entry, url })
    }
  })
  const currentEntry = tab.history[tab.historyIndex]
  const retainedIndex = retainedHistory.indexOf(currentEntry)
  const historyIndex = retainedIndex >= 0 ? retainedIndex : history.length - 1
  const entry = history[historyIndex]
  const persistedHistory = history.length > 0
    ? history
    : [{
        url: BROWSER_HOME_URL,
        source: { kind: 'home' }
      }]

  return {
    id: tab.id,
    desktopView: tab.desktopView === true,
    pageZoom: normalizeBrowserPageZoom(tab.pageZoom),
    title: savedTabTitle(tab.title, entry),
    history: persistedHistory,
    historyIndex: history.length > 0 ? historyIndex : 0,
    ...(Number.isSafeInteger(tab.lastOpenedAt) && { lastOpenedAt: tab.lastOpenedAt }),
    // Keep the current entry for compatibility with older app versions.
    entry: entry || {
      url: BROWSER_HOME_URL,
      source: { kind: 'home' }
    }
  }
}

// An AI Chat tab is named after its chat while the app runs (AIChatScreen),
// and saved under the app's own name: the tab opens on a new chat after a
// restart, and a chat's words stay out of this plain file, as the chats are
// kept locked with the chat key (app/ai/ai-chats.mjs).
function savedTabTitle (title, entry) {
  return entry?.source?.kind === 'app' && entry.source.app === 'ai' ? getRuntimeAppTitle('ai') : normalizeBrowserTabTitle(title)
}

export function restoreBrowserTabsState (serialized) {
  let value

  try {
    value = typeof serialized === 'string' ? JSON.parse(serialized) : serialized
  } catch {
    return createBrowserTabsState()
  }

  if (!value || value.version !== SESSION_VERSION || !Array.isArray(value.tabs)) {
    return createBrowserTabsState()
  }

  const seenTabIds = new Set()
  const tabs = value.tabs
    .slice(0, MAX_BROWSER_TABS)
    .map(restoreBrowserTab)
    .filter((tab) => {
      if (!tab || seenTabIds.has(tab.id)) return false
      seenTabIds.add(tab.id)
      return true
    })

  if (tabs.length === 0) return createBrowserTabsState()

  const activeTabId = tabs.some((tab) => tab.id === value.activeTabId)
    ? value.activeTabId
    : tabs[0].id
  const highestTabIndex = tabs.reduce((highest, tab) => {
    const match = /^tab-(\d+)$/.exec(tab.id)
    const index = match ? Number(match[1]) : 0
    return Number.isSafeInteger(index) ? Math.max(highest, index) : highest
  }, 0)
  const requestedNextTabIndex = Number.isSafeInteger(value.nextTabIndex) && value.nextTabIndex > 0
    ? value.nextTabIndex
    : 1
  const nextTabIndex = Math.max(requestedNextTabIndex, highestTabIndex + 1)

  return {
    tabs,
    activeTabId,
    nextTabIndex,
    viewMode: normalizeBrowserTabViewMode(value.viewMode)
  }
}

function getPersistedSource (entry) {
  const { source } = entry

  if (source.kind === 'home' || source.kind === 'p2p' || source.kind === 'app') {
    return source
  }

  if (source.kind === 'web' && isWebUrl(entry.url)) {
    return { kind: 'web', uri: entry.url }
  }

  return { kind: 'restore', url: entry.url }
}

function restoreBrowserTab (tab) {
  if (
    !tab ||
    typeof tab.id !== 'string' ||
    tab.id.length < 1 ||
    tab.id.length > 64
  ) {
    return null
  }

  const persistedHistory = Array.isArray(tab.history) && tab.history.length > 0
    ? tab.history.slice(-MAX_BROWSER_HISTORY_ENTRIES)
    : [tab.entry]
  const history = persistedHistory
    .map(restorePersistedEntry)
    .filter(Boolean)

  if (history.length === 0) return null

  const historyIndex = Number.isInteger(tab.historyIndex)
    ? Math.min(Math.max(tab.historyIndex, 0), history.length - 1)
    : history.length - 1
  const currentEntry = history[historyIndex]

  return {
    id: tab.id,
    desktopView: tab.desktopView === true,
    pageZoom: normalizeBrowserPageZoom(tab.pageZoom),
    title: normalizeBrowserTabTitle(tab.title || currentEntry.url),
    history,
    historyIndex,
    // A session saved before tabs kept this starts every tab from now, so
    // none of them turns inactive the moment the app updates.
    lastOpenedAt: Number.isSafeInteger(tab.lastOpenedAt) && tab.lastOpenedAt > 0 ? tab.lastOpenedAt : Date.now(),
    webCanGoBack: false,
    webCanGoForward: false
  }
}

function restorePersistedEntry (entry) {
  if (
    typeof entry?.url !== 'string' ||
    entry.url.length < 1 ||
    entry.url.length > MAX_BROWSER_URL_LENGTH
  ) {
    return null
  }

  const source = restorePersistedSource(entry.source, entry.url)
  return { url: withAppAddressNow(withoutPeerChatInvite(entry.url, source), source), source }
}

// A tab saved while its app had another address (AI Chat was
// peersky://p2p/ai/) shows the address the app has now.
function withAppAddressNow (url, source) {
  return source.kind === 'app' && isLegacyAppUrl(url) ? getRuntimeAppUrl(source.app) : url
}

// A PeerChat invite used to stay in the tab's address once it was opened, room
// key and all, whichever chat the tab moved on to. It is read once now, so a
// tab saved before that keeps PeerChat's own address and nothing after it.
function withoutPeerChatInvite (url, source) {
  if (source.kind !== 'app' || source.app !== 'peerchat') return url
  return parsePeerChatInvite(url) || parsePeerChatDirectInvite(url) ? getRuntimeAppUrl('peerchat') : url
}

function restorePersistedSource (source, url) {
  if (!source || typeof source.kind !== 'string') {
    return { kind: 'restore', url }
  }

  if (source.kind === 'home' && url === BROWSER_HOME_URL) return { kind: 'home' }

  // Ask the registry rather than keeping a second copy of the app list here.
  // The old map had to be updated by hand for every new app, and compared exact
  // strings, so a shared link carrying a #playlist suffix never matched.
  if (source.kind === 'app' && getRuntimeAppFromUrl(url) === source.app) {
    return { kind: 'app', app: source.app }
  }

  if (source.kind === 'web' && source.uri === url && isWebUrl(url)) {
    return { kind: 'web', uri: url }
  }

  return { kind: 'restore', url }
}

/**
 * Adds tabs that came from another device, after the ones already open. A
 * page that is already open is not opened twice, the tab limit holds, and the
 * tab on screen stays the one on screen: these load when they are chosen.
 */
export function appendIncomingBrowserTabs (state, incoming) {
  const list = Array.isArray(incoming?.tabs) ? incoming.tabs : []
  if (list.length === 0) return state

  const openUrls = new Set(state.tabs.map((tab) => tab.history[tab.historyIndex]?.url).filter(Boolean))
  const usedIds = new Set(state.tabs.map((tab) => tab.id))
  const tabs = [...state.tabs]
  let nextTabIndex = state.nextTabIndex

  for (const item of list) {
    if (tabs.length >= MAX_BROWSER_TABS) break
    const url = typeof item?.url === 'string' ? item.url : ''
    if (!/^(?:https?|hyper):\/\/\S+$/i.test(url) || openUrls.has(url)) continue

    while (usedIds.has(`tab-${nextTabIndex}`)) nextTabIndex += 1
    const tab = restoreBrowserTab({
      id: `tab-${nextTabIndex}`,
      title: typeof item.title === 'string' && item.title ? item.title : url,
      historyIndex: 0,
      history: [{ url, source: isWebUrl(url) ? { kind: 'web', uri: url } : { kind: 'restore', url } }]
    })
    if (!tab) continue

    usedIds.add(tab.id)
    openUrls.add(url)
    nextTabIndex += 1
    tabs.push(tab)
  }

  if (tabs.length === state.tabs.length) return state
  return { ...state, tabs, nextTabIndex }
}

// The tab left and the tab shown were both on screen just now.
export function switchBrowserTabState (state, tabId, now = Date.now()) {
  if (!state.tabs.some((tab) => tab.id === tabId)) return state

  return {
    ...state,
    activeTabId: tabId,
    tabs: state.tabs.map((tab) => (
      tab.id === tabId || tab.id === state.activeTabId ? { ...tab, lastOpenedAt: now } : tab
    ))
  }
}

export function isInactiveBrowserTab (tab, activeTabId, now = Date.now()) {
  return Boolean(
    tab &&
    tab.id !== activeTabId &&
    !tab.incognito &&
    Number.isSafeInteger(tab.lastOpenedAt) &&
    now - tab.lastOpenedAt >= INACTIVE_BROWSER_TAB_AFTER_MS
  )
}

// Moves a tab to another place in the order, as dragging it there does.
export function moveBrowserTabState (state, tabId, toIndex) {
  const from = state.tabs.findIndex((tab) => tab.id === tabId)
  if (from < 0 || !Number.isInteger(toIndex)) return state
  const target = Math.max(0, Math.min(state.tabs.length - 1, toIndex))
  if (target === from) return state

  const tabs = [...state.tabs]
  const [tab] = tabs.splice(from, 1)
  tabs.splice(target, 0, tab)
  return { ...state, tabs }
}

/**
 * The addresses of these tabs, in tab order, to copy or share them all at
 * once. The home page is left out: there is nothing there to pass on.
 */
export function getBrowserTabUrls (state, tabIds) {
  const wanted = new Set(tabIds)
  return state.tabs
    .filter((tab) => wanted.has(tab.id))
    .map((tab) => tab.history[tab.historyIndex]?.url)
    .filter((url) => typeof url === 'string' && url && url !== BROWSER_HOME_URL)
}

export function closeBrowserTabsState (state, tabIds) {
  return tabIds.reduce((next, tabId) => closeBrowserTabState(next, tabId), state)
}

/**
 * What reopening a closed tab needs: its pages, kept the way a saved session
 * keeps them. A private tab is never kept, and nor is one that only ever
 * showed the home page.
 *
 * @param {any} tab
 * @param {number} [closedAt]
 * @param {{ index?: number, wasActive?: boolean }} [options]
 */
export function snapshotClosedBrowserTab (tab, closedAt = Date.now(), { index, wasActive = false } = {}) {
  if (!tab || tab.incognito) return null
  const persisted = persistBrowserTab(tab)
  const entry = persisted.history[persisted.historyIndex]
  if (!entry || (persisted.history.length === 1 && entry.url === BROWSER_HOME_URL)) return null
  return {
    key: `${tab.id}-${closedAt}`,
    closedAt,
    title: persisted.title || entry.url,
    url: entry.url,
    history: persisted.history,
    historyIndex: persisted.historyIndex,
    desktopView: persisted.desktopView,
    pageZoom: persisted.pageZoom,
    // Where it was, for Undo straight after closing it. Not saved.
    ...(Number.isInteger(index) && { index }),
    ...(wasActive && { wasActive: true })
  }
}

// Newest first, one line per address, up to the limit. Tabs closed together
// go in with the last of them first.
export function rememberClosedBrowserTabs (list, snapshots) {
  const added = snapshots.filter(Boolean).reverse()
  if (added.length === 0) return list
  const urls = new Set(added.map((item) => item.url))
  return [...added, ...list.filter((item) => !urls.has(item.url))].slice(0, MAX_RECENTLY_CLOSED_TABS)
}

export function forgetClosedBrowserTab (list, key) {
  return list.filter((item) => item.key !== key)
}

/**
 * A tab that has only ever shown the home page, with nothing of the person's
 * in it, so a link or an undone close can take it over.
 *
 * @param {any} tab
 */
export function isUntouchedHomeTab (tab) {
  return Boolean(tab) && !tab.incognito && tab.history?.length === 1 && tab.history[0]?.url === BROWSER_HOME_URL
}

/**
 * The closed tab back in a tab of its own, after the others and on screen.
 * Undo puts it back where it was instead, on screen only if it was before.
 * Undo after closing every tab takes the place of the empty tab the close
 * left, named by replacing, while that tab is still untouched and alone.
 *
 * @param {any} state
 * @param {any} snapshot
 * @param {number} [now]
 * @param {{ restorePlace?: boolean, replacing?: string }} [options]
 */
export function reopenClosedBrowserTabState (state, snapshot, now = Date.now(), { restorePlace = false, replacing } = {}) {
  if (!snapshot || state.tabs.length >= MAX_BROWSER_TABS) return state
  const usedIds = new Set(state.tabs.map((tab) => tab.id))
  let nextTabIndex = state.nextTabIndex
  while (usedIds.has(`tab-${nextTabIndex}`)) nextTabIndex += 1
  const tab = restoreBrowserTab({
    id: `tab-${nextTabIndex}`,
    title: snapshot.title,
    history: snapshot.history,
    historyIndex: snapshot.historyIndex,
    desktopView: snapshot.desktopView,
    pageZoom: snapshot.pageZoom,
    lastOpenedAt: now
  })
  if (!tab) return state
  const replaced = Boolean(replacing) && state.tabs.length === 1 &&
    state.tabs[0].id === replacing && isUntouchedHomeTab(state.tabs[0])
  const tabs = replaced ? [] : [...state.tabs]
  if (restorePlace && Number.isInteger(snapshot.index)) {
    tabs.splice(Math.max(0, Math.min(tabs.length, snapshot.index)), 0, tab)
    return {
      ...state,
      tabs,
      activeTabId: snapshot.wasActive || replaced ? tab.id : state.activeTabId,
      nextTabIndex: nextTabIndex + 1
    }
  }
  return {
    ...state,
    tabs: [...tabs, tab],
    activeTabId: tab.id,
    nextTabIndex: nextTabIndex + 1
  }
}

export function serializeRecentlyClosedBrowserTabs (list) {
  return JSON.stringify({
    version: RECENTLY_CLOSED_VERSION,
    tabs: list.slice(0, MAX_RECENTLY_CLOSED_TABS)
  })
}

export function parseRecentlyClosedBrowserTabs (serialized) {
  let value
  try {
    value = typeof serialized === 'string' ? JSON.parse(serialized) : serialized
  } catch {
    return []
  }
  if (!value || value.version !== RECENTLY_CLOSED_VERSION || !Array.isArray(value.tabs)) return []

  const seen = new Set()
  const list = []
  for (const item of value.tabs.slice(0, MAX_RECENTLY_CLOSED_TABS)) {
    const key = typeof item?.key === 'string' && item.key.length <= 128 ? item.key : ''
    const closedAt = Number(item?.closedAt)
    if (!key || seen.has(key) || !Number.isSafeInteger(closedAt) || closedAt < 0) continue
    const tab = restoreBrowserTab({ ...item, id: 'closed' })
    if (!tab) continue
    seen.add(key)
    const entry = tab.history[tab.historyIndex]
    list.push({
      key,
      closedAt,
      title: tab.title || entry.url,
      url: entry.url,
      history: tab.history.map(({ url, source }) => ({ url, source: getPersistedSource({ url, source }) })),
      historyIndex: tab.historyIndex,
      desktopView: tab.desktopView,
      pageZoom: tab.pageZoom
    })
  }
  return list
}

export function setBrowserTabViewModeState (state, viewMode) {
  const normalizedViewMode = normalizeBrowserTabViewMode(viewMode)
  return normalizedViewMode === state.viewMode
    ? state
    : { ...state, viewMode: normalizedViewMode }
}

export function normalizeBrowserTabViewMode (viewMode) {
  return viewMode === 'list' ? 'list' : DEFAULT_BROWSER_TAB_VIEW_MODE
}

export function updateBrowserTabState (state, tabId, patch) {
  const normalizedPatch = {
    ...patch,
    ...(Object.hasOwn(patch, 'title')
      ? { title: normalizeBrowserTabTitle(patch.title) }
      : {}),
    ...(Object.hasOwn(patch, 'pageZoom')
      ? { pageZoom: normalizeBrowserPageZoom(patch.pageZoom) }
      : {}),
    ...(Object.hasOwn(patch, 'desktopView')
      ? { desktopView: patch.desktopView === true }
      : {})
  }

  return {
    ...state,
    tabs: state.tabs.map((tab) => tab.id === tabId ? { ...tab, ...normalizedPatch } : tab)
  }
}

export function touchLiveBrowserTabIds (tabIds, tabId) {
  return [...tabIds.filter((id) => id !== tabId), tabId]
    .slice(-MAX_LIVE_BROWSER_WEBVIEWS)
}

// Run in a tab as another comes to the front. The tab stays loaded behind it,
// where nothing else stops its media, so this does what the browser does with
// a tab it hides. Chrome pauses a hidden tab's video and plays its sound on,
// so a song or a podcast keeps going: on Android a video with a picture is
// paused, and an audio element, or a video element that only carries sound,
// is not. Safari keeps everything with sound playing in a tab behind and
// pauses only a video that makes none, muted or without a sound track, which
// is what iOS does. Both used to pause everything.
export function createPauseTabMediaScript (platform) {
  const keepsPlaying = platform === 'ios'
    ? '!(video.muted || video.volume === 0 || (video.readyState >= 1 && video.audioTracks && video.audioTracks.length === 0))'
    : '(video.readyState >= 1 && !video.videoWidth)'
  return `(function () {
  try {
    document.querySelectorAll('video').forEach(function (video) {
      if (video.paused || ${keepsPlaying}) return;
      video.pause();
    });
  } catch (_) {}
})();
true;`
}

export function suspendInactiveBrowserTabsState (state, liveTabIds) {
  const liveIds = new Set(liveTabIds)
  let changed = false
  const tabs = state.tabs.map((tab) => {
    if (tab.id === state.activeTabId || liveIds.has(tab.id)) return tab

    let tabChanged = false
    const history = tab.history.map((entry) => {
      if (entry.source.kind !== 'hyper' && entry.source.kind !== 'error') return entry

      changed = true
      tabChanged = true
      return {
        url: entry.url,
        source: { kind: 'restore', url: entry.url }
      }
    })

    return tabChanged ? { ...tab, history } : tab
  })

  return changed ? { ...state, tabs } : state
}

/**
 * Whether any open tab has this built-in app in its history. PeerTunes keeps
 * playing from a player out of sight while one does, and stops when none does:
 * kept for the whole session, it played on after its tab was closed.
 */
export function isAppInBrowserTabs (state, app) {
  return state.tabs.some((tab) => tab.history.some((entry) => (
    entry?.source?.kind === 'app' && entry.source.app === app
  )))
}

/**
 * The tab a built-in app is open in now, or null. Tapping the app on a home
 * screen widget goes back to it rather than opening it a second time. An
 * incognito tab is left alone, and a tab restored from last time counts by
 * the address it will load.
 */
export function findBrowserTabShowingApp (state, app) {
  return state.tabs.find((tab) => {
    if (tab.incognito) return false
    const entry = tab.history[tab.historyIndex]
    if (entry?.source?.kind === 'app') return entry.source.app === app
    return entry?.source?.kind === 'restore' && getRuntimeAppFromUrl(entry.url) === app
  }) || null
}

// Closing the tab on screen shows its neighbour, or returnTo, the tab that
// opened it, while that is still open.
export function closeBrowserTabState (state, tabId, returnTo) {
  const tabIndex = state.tabs.findIndex((tab) => tab.id === tabId)
  if (tabIndex < 0) return state

  if (state.tabs.length === 1) {
    const id = `tab-${state.nextTabIndex}`
    return {
      tabs: [createBrowserTab(id)],
      activeTabId: id,
      nextTabIndex: state.nextTabIndex + 1,
      viewMode: normalizeBrowserTabViewMode(state.viewMode)
    }
  }

  const tabs = state.tabs.filter((tab) => tab.id !== tabId)
  const opener = tabs.find((tab) => tab.id === returnTo)
  const activeTabId = state.activeTabId === tabId
    ? (opener || tabs[Math.max(0, tabIndex - 1)]).id
    : state.activeTabId

  return {
    ...state,
    tabs,
    activeTabId
  }
}

export function normalizeBrowserTabTitle (title) {
  return String(title || '').slice(0, MAX_BROWSER_TITLE_LENGTH)
}

export function normalizeBrowserPageZoom (pageZoom) {
  return BROWSER_PAGE_ZOOMS.includes(pageZoom) ? pageZoom : DEFAULT_BROWSER_PAGE_ZOOM
}

function normalizeBrowserTabUrl (url) {
  const value = String(url || '')
  return value && value.length <= MAX_BROWSER_URL_LENGTH ? value : BROWSER_HOME_URL
}
