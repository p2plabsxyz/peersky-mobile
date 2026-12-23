import { t } from './i18n/i18n.mjs'

export const EXTERNAL_LINK_BEHAVIORS = ['ask', 'allow', 'block']
export const MAX_EXTERNAL_LINK_LENGTH = 2048
export const EXTERNAL_LINK_LAUNCH_COOLDOWN_MS = 3000

const EXTERNAL_APP_SCHEMES = new Set(['geo:', 'mailto:', 'sms:', 'tel:'])

export function parseExternalAppLink (url) {
  if (typeof url !== 'string' || url.length < 1 || url.length > MAX_EXTERNAL_LINK_LENGTH) return null

  try {
    const parsed = new URL(url)
    const protocol = parsed.protocol.toLowerCase()
    if (!EXTERNAL_APP_SCHEMES.has(protocol)) return null

    return {
      scheme: protocol.slice(0, -1),
      url: parsed.toString()
    }
  } catch {
    return null
  }
}

// The browser's own schemes, and ones that name a file or a document on the
// phone, which a page never hands to another app.
const NOT_APP_SCHEMES = new Set([
  'about:', 'agregore:', 'android-app:', 'blob:', 'browser:', 'chrome:', 'content:',
  'data:', 'file:', 'filesystem:', 'hs:', 'http:', 'https:', 'hyper:', 'ipfs:',
  'ipns:', 'javascript:', 'peersky:', 'ws:', 'wss:'
])
const APP_LINK_SCHEME = /^([a-z][a-z0-9+.-]*):/i

/**
 * A link to another app: mail, phone, messages and maps (parseExternalAppLink),
 * or an app's own scheme, as App Store (itms-apps:), WhatsApp, Spotify, Maps and
 * Play Store (market:) links are, and Android's intent:// links. Null for the
 * browser's own schemes and anything that is not a link.
 */
export function parseAppLink (url) {
  const known = parseExternalAppLink(url)
  if (known) return known
  if (typeof url !== 'string' || url.length < 1 || url.length > MAX_EXTERNAL_LINK_LENGTH) return null
  // No link an app is handed has a space or a control character in it.
  for (let index = 0; index < url.length; index++) {
    const code = url.charCodeAt(index)
    if (code <= 32 || code === 127) return null
  }
  const match = APP_LINK_SCHEME.exec(url)
  if (!match) return null
  const scheme = match[1].toLowerCase()
  if (NOT_APP_SCHEMES.has(`${scheme}:`)) return null
  if (scheme === 'intent' && opensPeerSky(url)) return null
  return { scheme, url }
}

// An intent:// link names the address it opens, in its scheme= field or
// after intent: itself, and Android opens a peersky:// one in PeerSky as a
// link from another app, its shortcuts included. A page cannot open a
// peersky:// address in its tab, so not this way either.
function opensPeerSky (url) {
  const hash = url.lastIndexOf('#')
  if (/^peersky:/i.test(url.slice('intent:'.length, hash < 0 ? url.length : hash))) return true
  return url.slice(hash + 1).split(';').some((field) => {
    if (!/^scheme=/i.test(field)) return false
    try {
      return decodeURIComponent(field.slice('scheme='.length)).trim().toLowerCase() === 'peersky'
    } catch {
      return true
    }
  })
}

const APP_STORE_HOSTS = new Set(['apps.apple.com', 'itunes.apple.com'])
const APP_STORE_SCHEMES = new Set(['http:', 'https:', 'itms-apps:', 'itms-appss:'])
// An app's own page, with a country first or not: /us/app/peersky/id6819919591
// or /app/id6819919591. Not the store's other pages, as a story or a chart.
const APP_STORE_APP_PATH = /^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id\d{1,15}\/?$/i

/**
 * An App Store app page as the App Store app's own link (itms-apps:), or null.
 * Safari sends these to the App Store, a page's own redirect to one included,
 * as the install page does for an iPhone. A WebView shows the store's web page
 * instead, which is no way to install anything.
 */
export function getAppStoreAppLink (url) {
  if (typeof url !== 'string' || url.length < 1 || url.length > MAX_EXTERNAL_LINK_LENGTH) return null
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (!APP_STORE_SCHEMES.has(parsed.protocol.toLowerCase())) return null
  if (parsed.username || parsed.password || parsed.port) return null
  const host = parsed.hostname.toLowerCase()
  if (!APP_STORE_HOSTS.has(host) || !APP_STORE_APP_PATH.test(parsed.pathname)) return null
  return `itms-apps://${host}${parsed.pathname}${parsed.search}`
}

// The pass is in the link itself, signed by whoever issued it (a JSON Web
// Token).
const WALLET_SAVE_PATH = /^\/gp\/v\/save\/[\w-]+\.[\w-]+\.[\w-]+\/?$/

/**
 * Whether a link adds a pass to an Android phone's wallet app, which claims
 * these links and shows what the pass is, with its own button to add it. The
 * web page one opens otherwise asks the person to sign in.
 */
export function isWalletSaveLink (url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port &&
    WALLET_SAVE_PATH.test(parsed.pathname)
}

/**
 * The web page an Android intent:// link says to open when no app is there to
 * take it (S.browser_fallback_url), if it names an http:// or https:// one.
 */
export function getIntentFallbackUrl (url) {
  const value = String(url || '')
  if (!/^intent:/i.test(value)) return null
  const start = value.indexOf('#Intent;')
  if (start < 0) return null
  const field = value.slice(start + '#Intent;'.length).split(';')
    .find((part) => part.startsWith('S.browser_fallback_url='))
  if (!field) return null
  try {
    const fallback = new URL(decodeURIComponent(field.slice('S.browser_fallback_url='.length)))
    return fallback.protocol === 'https:' || fallback.protocol === 'http:' ? fallback.href : null
  } catch {
    return null
  }
}

export function getExternalAppName (scheme) {
  if (scheme === 'mailto') return t('your email app')
  if (scheme === 'tel') return t('your phone app')
  if (scheme === 'sms') return t('your messaging app')
  if (scheme === 'geo') return t('your maps app')
  if (scheme === 'itms-apps' || scheme === 'itms-appss') return t('the App Store')
  return t('another app')
}

// What a link is actually addressed to, for when no app can open it. A mailto:
// carries a subject and a body in its query; the part worth showing, and worth
// copying, is the address on its own.
export function getExternalLinkTarget (url) {
  const link = parseExternalAppLink(url)
  if (!link) return null

  const target = link.url.slice(link.scheme.length + 1).split('?')[0]
  try {
    return decodeURIComponent(target).trim() || null
  } catch {
    return target.trim() || null
  }
}

export function canPromptExternalLink (lastPromptAt, now = Date.now()) {
  if (!Number.isFinite(lastPromptAt) || !Number.isFinite(now)) return false
  return now - lastPromptAt >= EXTERNAL_LINK_LAUNCH_COOLDOWN_MS
}

export function getExternalLinkBehaviorAction (behavior) {
  if (behavior === 'block') return 'block'
  if (behavior === 'allow') return 'open'
  return 'prompt'
}

export function formatExternalLinkForPrompt (url, maxLength = 160) {
  const limit = Number.isInteger(maxLength) && maxLength >= 4
    ? Math.min(maxLength, 512)
    : 160
  const normalized = Array.from(String(url || ''))
    .filter((character) => {
      const code = character.charCodeAt(0)
      return code >= 32 && code !== 127
    })
  if (normalized.length <= limit) return normalized.join('')
  return `${normalized.slice(0, limit - 3).join('')}...`
}
