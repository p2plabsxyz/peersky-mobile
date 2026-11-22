import { faviconUrl, imageDataUrl, MAX_ICON_BYTES } from '@p2plabs/peer-llm/web'

// The small icons beside AI Chat's sources, as PeerSky Desktop shows them:
// each site's icon from DuckDuckGo's icon service (the SDK's faviconUrl),
// fetched here rather than by the screen, with the checked fetcher
// (search.mjs makeAssetFetch): no cookies, public addresses only. A raster
// picture of at most 32 KB whose bytes say so too (the SDK's imageDataUrl),
// never SVG, kept per site so a site's icon is asked for once.

export { MAX_ICON_BYTES }
export const MAX_ICON_HOSTS = 12
// Found icons are kept a day, sites without one an hour, the newest 300.
const KEEP_MS = 24 * 60 * 60 * 1000
const KEEP_MISSING_MS = 60 * 60 * 1000
const MAX_KEPT = 300
const ICON_TIMEOUT_MS = 6000
const AT_ONCE = 4
const HOST = /^(?=.{1,253}$)[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/

/** A site as the app names it: lower case, no www, no trailing dot. */
export function iconHost (value) {
  const host = String(value ?? '').trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
  return HOST.test(host) && !/^[\d.]+$/.test(host) ? host : ''
}

/** Whether a type may be read as an icon: a picture, never SVG. */
export function isIconType (type) {
  const value = String(type || '').toLowerCase()
  return value.startsWith('image/') && !value.includes('svg')
}

/**
 * Icons for sites, as data: addresses, null for a site without one.
 * fetchAsset is makeAssetFetch's fetch for pictures of at most
 * MAX_ICON_BYTES.
 */
export function createIconCache ({ fetchAsset, now = Date.now, logger = console } = {}) {
  const kept = new Map()
  const asking = new Map()

  function remember (host, data) {
    kept.delete(host)
    kept.set(host, { at: now(), data })
    while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value)
  }

  function cached (host) {
    const entry = kept.get(host)
    if (!entry) return undefined
    if (now() - entry.at > (entry.data ? KEEP_MS : KEEP_MISSING_MS)) {
      kept.delete(host)
      return undefined
    }
    return entry.data
  }

  async function fetchIcon (host) {
    const url = faviconUrl(host)
    if (!url) return null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('timeout')), ICON_TIMEOUT_MS)
    try {
      const reply = await fetchAsset(url, { signal: controller.signal })
      if (reply.status !== 200 || !reply.bytes) return null
      return imageDataUrl(reply.type, reply.bytes) || null
    } catch (error) {
      if (error?.code !== 'ERR_TOO_LARGE' && error?.code !== 'ERR_TYPE') logger.warn?.('[AI icons]', host, error?.code || error?.message || error)
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  function icon (host) {
    const known = cached(host)
    if (known !== undefined) return Promise.resolve(known)
    let task = asking.get(host)
    if (!task) {
      task = fetchIcon(host).then((data) => {
        remember(host, data)
        return data
      }).finally(() => asking.delete(host))
      asking.set(host, task)
    }
    return task
  }

  /** { [host]: data address | null } for up to MAX_ICON_HOSTS sites. */
  async function icons (hosts) {
    const list = [...new Set((Array.isArray(hosts) ? hosts : []).map(iconHost).filter(Boolean))].slice(0, MAX_ICON_HOSTS)
    const out = {}
    let next = 0
    const worker = async () => {
      while (next < list.length) {
        const host = list[next++]
        out[host] = await icon(host)
      }
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, worker))
    return out
  }

  return { icons, icon, get size () { return kept.size } }
}
