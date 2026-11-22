import { DEFAULT_ADDRESS_BAR_BUTTON, normalizeAddressBarButton } from '../address-bar-button.mjs'
import { DEFAULT_APP_LOGO_COLOR, normalizeAppLogoColor } from '../app-logo-colors.mjs'
import { EXTERNAL_LINK_BEHAVIORS } from '../browser-permissions.mjs'
import { isBridgeSiteId, normalizeCustomSearchUrl } from '../browser-shell.mjs'
import { DEFAULT_TOOLBAR_BUTTON, normalizeToolbarButton } from '../toolbar-button.mjs'
import { msg } from '../i18n/i18n.mjs'
import { SYSTEM_LANGUAGE, isLanguageCode } from '../i18n/languages.mjs'

export const DEFAULT_BROWSER_PREFERENCES = {
  addressBarButton: DEFAULT_ADDRESS_BAR_BUTTON,
  addressBarPosition: 'top',
  appLogoColor: DEFAULT_APP_LOGO_COLOR,
  contentBlockingEnabled: true,
  customSearchUrl: '',
  downloadOnlyOnWifi: false,
  enforceManualPageZoom: false,
  externalLinkBehavior: 'ask',
  forceDarkWebsites: false,
  // The Hyperdrive viewer empties what it keeps whenever this changes: on
  // Burn, Clear all P2P data, Remove my data and a restore. 0 is none yet.
  hyperdriveViewerEpoch: 0,
  // 'system' follows the phone's language; otherwise a code from LANGUAGES.
  language: SYSTEM_LANGUAGE,
  publishingSites: {},
  searchEngine: 'duckduckgo',
  // What the search engine was last set for, AI on or off
  // (searchEngineForAI).
  searchEngineAI: '',
  searchSuggestionsEnabled: true,
  showFullAddress: false,
  theme: 'system',
  toolbarButton: DEFAULT_TOOLBAR_BUTTON,
  websiteTextScale: 100,
  youtubeAdBlockingEnabled: true
}

export const ADDRESS_BAR_POSITIONS = ['top', 'bottom']
export const AI_SEARCH_STATES = ['', 'on', 'off', 'moved']
export const PUBLISHING_DECISIONS = ['allow', 'block']
export const MAX_PUBLISHING_SITES = 200
export const BROWSER_THEMES = ['system', 'light', 'dark']
export const WEBSITE_TEXT_SCALES = [80, 100, 120, 150]

// Whatever shows these titles passes them through tKey(). Brand names stay
// as they are in every language.
export const SEARCH_ENGINES = /** @type {const} */ ([
  { id: 'duckduckgo', title: 'DuckDuckGo' },
  { id: 'duckduckgo-noai', title: msg('DuckDuckGo (no AI)') },
  { id: 'startpage', title: 'Startpage' },
  { id: 'ecosia', title: 'Ecosia' },
  { id: 'kagi', title: 'Kagi' },
  { id: 'custom', title: msg('Custom') }
])

export function parseBrowserPreferences (serialized) {
  let value

  try {
    value = typeof serialized === 'string' ? JSON.parse(serialized) : serialized
  } catch {
    return { ...DEFAULT_BROWSER_PREFERENCES }
  }

  return {
    addressBarButton: normalizeAddressBarButton(value?.addressBarButton),
    addressBarPosition: ADDRESS_BAR_POSITIONS.includes(value?.addressBarPosition)
      ? value.addressBarPosition
      : DEFAULT_BROWSER_PREFERENCES.addressBarPosition,
    appLogoColor: normalizeAppLogoColor(value?.appLogoColor),
    contentBlockingEnabled: typeof value?.contentBlockingEnabled === 'boolean'
      ? value.contentBlockingEnabled
      : DEFAULT_BROWSER_PREFERENCES.contentBlockingEnabled,
    customSearchUrl: normalizeCustomSearchUrl(value?.customSearchUrl) || '',
    downloadOnlyOnWifi: typeof value?.downloadOnlyOnWifi === 'boolean'
      ? value.downloadOnlyOnWifi
      : DEFAULT_BROWSER_PREFERENCES.downloadOnlyOnWifi,
    enforceManualPageZoom: typeof value?.enforceManualPageZoom === 'boolean'
      ? value.enforceManualPageZoom
      : DEFAULT_BROWSER_PREFERENCES.enforceManualPageZoom,
    externalLinkBehavior: EXTERNAL_LINK_BEHAVIORS.includes(value?.externalLinkBehavior)
      ? value.externalLinkBehavior
      : DEFAULT_BROWSER_PREFERENCES.externalLinkBehavior,
    forceDarkWebsites: typeof value?.forceDarkWebsites === 'boolean'
      ? value.forceDarkWebsites
      : DEFAULT_BROWSER_PREFERENCES.forceDarkWebsites,
    hyperdriveViewerEpoch: Number.isSafeInteger(value?.hyperdriveViewerEpoch) && value.hyperdriveViewerEpoch > 0
      ? value.hyperdriveViewerEpoch
      : DEFAULT_BROWSER_PREFERENCES.hyperdriveViewerEpoch,
    language: isLanguageCode(value?.language) ? value.language : SYSTEM_LANGUAGE,
    publishingSites: normalizePublishingSites(value?.publishingSites),
    searchEngine: SEARCH_ENGINES.some((engine) => engine.id === value?.searchEngine)
      ? value.searchEngine
      : DEFAULT_BROWSER_PREFERENCES.searchEngine,
    searchEngineAI: AI_SEARCH_STATES.includes(value?.searchEngineAI)
      ? value.searchEngineAI
      : DEFAULT_BROWSER_PREFERENCES.searchEngineAI,
    searchSuggestionsEnabled: typeof value?.searchSuggestionsEnabled === 'boolean'
      ? value.searchSuggestionsEnabled
      : DEFAULT_BROWSER_PREFERENCES.searchSuggestionsEnabled,
    showFullAddress: typeof value?.showFullAddress === 'boolean'
      ? value.showFullAddress
      : DEFAULT_BROWSER_PREFERENCES.showFullAddress,
    theme: BROWSER_THEMES.includes(value?.theme)
      ? value.theme
      : DEFAULT_BROWSER_PREFERENCES.theme,
    toolbarButton: normalizeToolbarButton(value?.toolbarButton),
    websiteTextScale: WEBSITE_TEXT_SCALES.includes(value?.websiteTextScale)
      ? value.websiteTextScale
      : DEFAULT_BROWSER_PREFERENCES.websiteTextScale,
    youtubeAdBlockingEnabled: typeof value?.youtubeAdBlockingEnabled === 'boolean'
      ? value.youtubeAdBlockingEnabled
      : DEFAULT_BROWSER_PREFERENCES.youtubeAdBlockingEnabled
  }
}

/**
 * With AI off, DuckDuckGo's AI answers go too: DuckDuckGo moves to its search
 * without AI, and back when AI is on again, if it was AI off that moved it.
 * AI is off until it is turned on, so a new phone searches without AI. An
 * engine the person picks is left as it is: picking one sets searchEngineAI
 * to whether AI is on then. searchEngineAI says what the engine was last set
 * for: '' never, 'on', 'off', or 'moved' (off, and moved from DuckDuckGo).
 * Returns the preferences to change, {} for none.
 */
export function searchEngineForAI ({ searchEngine, searchEngineAI } = {}, on) {
  const state = AI_SEARCH_STATES.includes(searchEngineAI) ? searchEngineAI : ''
  if (on) {
    if (state === 'on') return {}
    if (state === 'moved' && searchEngine === 'duckduckgo-noai') return { searchEngine: 'duckduckgo', searchEngineAI: 'on' }
    return { searchEngineAI: 'on' }
  }
  if (state === 'off' || state === 'moved') return {}
  if (searchEngine === 'duckduckgo') return { searchEngine: 'duckduckgo-noai', searchEngineAI: 'moved' }
  return { searchEngineAI: 'off' }
}

/**
 * Which sites may publish from this phone, a hyper:// site by the host in its
 * address and an https:// one by its origin, as the person answered when each
 * one first asked.
 */
export function normalizePublishingSites (value) {
  const sites = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return sites
  for (const [siteId, decision] of Object.entries(value)) {
    if (Object.keys(sites).length >= MAX_PUBLISHING_SITES) break
    if (isBridgeSiteId(siteId) && PUBLISHING_DECISIONS.includes(decision)) sites[siteId] = decision
  }
  return sites
}

/**
 * The Hyperdrive viewer's next cache epoch. The time it changed, and never
 * one the phone had before, so a value a restore brings back from another
 * phone, or from this one earlier, is not taken for the one the viewer last
 * saw.
 */
export function nextHyperdriveViewerEpoch (current, now = Date.now()) {
  const previous = Number.isSafeInteger(current) && current > 0 ? current : 0
  return Math.max(Math.floor(now), previous + 1)
}

export function serializeBrowserPreferences (preferences) {
  return JSON.stringify(parseBrowserPreferences(preferences))
}
