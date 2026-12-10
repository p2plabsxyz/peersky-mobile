import b4a from 'b4a'
import { askedForPlace, imageDataUrl, inTurns, mapsSearch, mapTiles, nominatimRequest, NOMINATIM_INTERVAL, oneAtATime, parseNominatim, placeFits, TILES_AT_ONCE } from '@p2plabs/peer-llm/web'

// The small map AI Chat shows for a question about a place, as PeerSky
// Desktop shows it, with the SDK's map helpers: the place in the question
// (askedForPlace), found with OpenStreetMap's Nominatim, and at most six of
// OpenStreetMap's tiles around it. Fetched here with the checked fetcher
// (search.mjs makeAssetFetch): no cookies, public addresses only, an
// identifying User-Agent as both ask. Nominatim is asked at most once a
// second (oneAtATime), and places and tiles are kept, so the same map is
// fetched once. Places are named in the language PeerSky shows, English
// when OpenStreetMap has no name in it: with no language asked for,
// Nominatim named them in their own script (渋谷区 for Shibuya).

export const MAP_WIDTH = 400
export const MAP_HEIGHT = 200
export const MAX_TILE_BYTES = 256 * 1024
export const MAX_PLACE_BYTES = 64 * 1024
const KEEP_MS = 24 * 60 * 60 * 1000
const KEEP_MISSING_MS = 60 * 60 * 1000
const MAX_PLACES = 100
const MAX_TILES = 60
const FETCH_TIMEOUT_MS = 8000
// A place that could not be asked for, apart from one that is not there.
const FAILED = Symbol('failed')
// A language as the app names it (getLanguage): en, pt-BR, zh-Hans.
const LANGUAGE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/

/**
 * Nominatim's accept-language for the app's language: the language, its
 * base language for a regional one, then English. English alone for none.
 */
export function placeLanguages (locale) {
  const code = typeof locale === 'string' && LANGUAGE.test(locale) ? locale : ''
  const base = code.split('-')[0]
  return [...new Set([code, base, 'en'].filter(Boolean))].join(',')
}

function withTimeout (signal) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('timeout')), FETCH_TIMEOUT_MS)
  const onabort = () => controller.abort(signal.reason)
  if (signal?.aborted) onabort()
  else signal?.addEventListener?.('abort', onabort, { once: true })
  return {
    signal: controller.signal,
    done () {
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onabort)
    }
  }
}

/**
 * Maps for questions about places. fetchJson(url, { signal }) and
 * fetchTile(url, { signal }) are makeAssetFetch's fetches: JSON of at most
 * MAX_PLACE_BYTES, PNG of at most MAX_TILE_BYTES.
 */
export function createMapCache ({ fetchJson, fetchTile, interval = NOMINATIM_INTERVAL, now = Date.now, logger = console } = {}) {
  const places = new Map()
  const tiles = new Map()

  function keep (map, key, value, max) {
    map.delete(key)
    map.set(key, { at: now(), value })
    while (map.size > max) map.delete(map.keys().next().value)
  }

  function fresh (map, key, ttl) {
    const entry = map.get(key)
    if (!entry) return undefined
    if (now() - entry.at > ttl(entry.value)) {
      map.delete(key)
      return undefined
    }
    return entry.value
  }

  // Every Nominatim request waits its turn, a second apart. Any answer but
  // 200 (403 for a blocked app, 429 for too many asks, a server down) is a
  // place that could not be asked for, not one OpenStreetMap does not know:
  // taken as none, the map was gone for an hour with nothing said.
  const askNominatim = oneAtATime(async (url, { signal }) => {
    const timed = withTimeout(signal)
    try {
      const reply = await fetchJson(url, { signal: timed.signal })
      if (reply.status !== 200) throw new Error(`Nominatim answered ${reply.status}`)
      return parseNominatim(b4a.toString(reply.bytes, 'utf8'))
    } finally {
      timed.done()
    }
  }, { interval })

  // The place by name: what Nominatim found, null when it knows no such
  // place, and FAILED when it could not be asked, which is not kept.
  async function place (name, signal, languages) {
    const key = `${languages}\0${name.toLowerCase()}`
    const known = fresh(places, key, (value) => (value ? KEEP_MS : KEEP_MISSING_MS))
    if (known !== undefined) return known
    let found = null
    try {
      found = await askNominatim(`${nominatimRequest(name).url}&accept-language=${encodeURIComponent(languages)}`, { signal })
    } catch (error) {
      logger.warn?.('[AI maps] Could not find the place:', error?.code || error?.message || error)
      return FAILED
    }
    keep(places, key, found, MAX_PLACES)
    return found
  }

  async function tile (url, signal) {
    const known = fresh(tiles, url, () => KEEP_MS)
    if (known !== undefined) return known
    const timed = withTimeout(signal)
    try {
      const reply = await fetchTile(url, { signal: timed.signal })
      const data = reply.status === 200 ? imageDataUrl(reply.type, reply.bytes, { types: ['image/png'], maxBytes: MAX_TILE_BYTES }) : null
      if (data) keep(tiles, url, data, MAX_TILES)
      return data || null
    } catch (error) {
      logger.warn?.('[AI maps] Could not fetch a tile:', error?.code || error?.message || error)
      return null
    } finally {
      timed.done()
    }
  }

  /**
   * A map for a question, when it is about a place, named in locale, the
   * app's language: { query (what DuckDuckGo
   * Maps opens: the place as Nominatim found it, with its area and country,
   * or the words asked for places around one, the SDK's mapsSearch), place,
   * name, lat, lon and zoom (where a maps app on the phone opens it), width,
   * height, pin: { left, top }, tiles: [{ left, top, data }] }, or null
   * when it is not about a place or OpenStreetMap knows no such place, or
   * none known well enough. A place that could not be looked up,
   * or whose tiles did not come, is not dropped: it comes back with no
   * tiles and failed: 'place' or 'tiles', so the app still shows the place
   * and opens it with a tap, and says the map did not load.
   */
  async function map (question, { signal, reply = false, locale = '' } = {}) {
    // reply: the words answer "where?", so "near Pune this Sunday" or just
    // "Pune" is a place (the SDK's askedForPlace with reply).
    const asked = askedForPlace(String(question ?? '').slice(0, 2000), reply ? { reply: true } : undefined)
    if (!asked) return null
    const found = await place(asked.place, signal, placeLanguages(locale))
    // Could not be asked: shown as its place only when the words alone say
    // it is one (asked.sure). A guess that OpenStreetMap did not confirm is
    // no place.
    if (found === FAILED) return asked.sure ? { query: asked.search, place: asked.place, name: '', width: MAP_WIDTH, height: MAP_HEIGHT, pin: null, tiles: [], failed: 'place' } : null
    // Not there, or not known well enough for what was asked (placeFits:
    // "what to see in Kyoto" wants a place people know, not any street).
    if (!found || !placeFits(asked, found)) return null
    const layout = mapTiles(found, { width: MAP_WIDTH, height: MAP_HEIGHT })
    // Two at a time, as OpenStreetMap asks, and as PeerSky Desktop does.
    const images = await inTurns(layout.tiles, TILES_AT_ONCE, (spec) => tile(spec.url, signal))
    const placed = layout.tiles.map((spec, index) => ({ left: spec.left, top: spec.top, data: images[index] })).filter((entry) => entry.data)
    const where = { lat: found.lat, lon: found.lon, zoom: layout.zoom }
    if (placed.length === 0) {
      return { query: mapsSearch(asked, found) || asked.search, place: asked.place, name: found.label || found.name, ...where, width: layout.width, height: layout.height, pin: null, tiles: [], failed: 'tiles' }
    }
    return {
      query: mapsSearch(asked, found) || asked.search,
      place: asked.place,
      name: found.label || found.name,
      ...where,
      width: layout.width,
      height: layout.height,
      pin: layout.pin,
      tiles: placed
    }
  }

  return { map, get places () { return places.size }, get tiles () { return tiles.size } }
}
