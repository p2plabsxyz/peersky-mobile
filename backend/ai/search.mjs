import b4a from 'b4a'
import { askedForPlace, askedToMake, isPublicAddress, isPublicHttpUrl, mayBeOutOfDate, messageText, smallModel, webNeed, webSearch, withToday } from '@p2plabs/peer-llm/web'
import { asksNearby, nearbySearch } from './nearby.mjs'

// Whether a question asks for a picture or audio to be made: the SDK's
// words for it, for AI Chat to answer that a text model cannot. And whether
// it is about a place, which gets a map and so the web. And whether a model
// is a small one, which searches any question with the globe on. And
// today's date for a chat, in the SDK's words.
export { askedForPlace, askedToMake, smallModel, withToday }

// Web search for AI Chat: the network side, as PeerSky Desktop's
// src/llm/search.js has it. The model and the steps are the SDK's
// (@p2plabs/peer-llm/web); this fetches what they ask for.
//
// A page is read as a stranger would see it: no cookies go out and none are
// kept. Only public web pages are opened (no local network, no other ports).
// The name is looked up here and the connection goes to the addresses that
// were checked, so a name cannot point somewhere else between the check and
// the connect. Every redirect is checked the same way before it is followed,
// and a page is read up to 1.5 MB, text only.

export const MAX_PAGE_BYTES = 1536 * 1024
export const MAX_REDIRECTS = 3

const ACCEPT = 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1'
const TEXT_TYPE = /^(text\/|application\/xhtml\+xml)/i
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
// Headers the SDK may set. Anything else it asks for is left out, a cookie
// above all. GitHub's API asks for its version.
const PASSED_HEADERS = new Set(['content-type', 'x-github-api-version'])
// A file read whole, a PDF a link points to: at most this much.
export const MAX_WHOLE_BYTES = 10 * 1024 * 1024
const ACCEPT_VALUE = /^[\w.+*/=;, -]{1,300}$/
// Single-byte charsets Bare can read without TextDecoder, which it lacks.
const LATIN1 = new Set(['iso-8859-1', 'latin1', 'windows-1252', 'us-ascii', 'ascii', 'cp1252'])

export class SearchFetchError extends Error {
  constructor (message, code) {
    super(message)
    this.name = 'SearchFetchError'
    this.code = code
  }
}

// Why it stopped: the search's own reason (its time ran out), else a stop.
function stopped (signal) {
  const reason = signal?.reason
  return reason instanceof Error && typeof reason.code === 'string' ? reason : new SearchFetchError('Stopped', 'ERR_ABORTED')
}

// The network modules: Node's own under tests, Bare's on the phone.
async function loadNetwork () {
  const builtin = globalThis.process?.getBuiltinModule
  if (typeof builtin === 'function') {
    const http = builtin('http')
    const https = builtin('https')
    const dns = builtin('dns')
    if (http && https && dns) return { http, https, dns }
  }
  const [http, https, dns] = await Promise.all([import('bare-http1'), import('bare-https'), import('bare-dns')])
  return { http: http.default || http, https: https.default || https, dns: dns.default || dns }
}

function dnsLookup (dns) {
  return (host) => new Promise((resolve, reject) => {
    dns.lookup(host, { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses))
  })
}

// The addresses a host name resolves to, when every one of them is public;
// null when any is not, or when it does not resolve. An address in the URL
// itself is checked as it is.
export async function publicAddresses (hostname, { lookup, signal } = {}) {
  const host = String(hostname).replace(/^\[|\]$/g, '')
  if (/^[\d.]+$/.test(host) || host.includes(':')) {
    return isPublicAddress(host) ? [{ address: host, family: host.includes(':') ? 6 : 4 }] : null
  }
  let addresses
  try {
    addresses = await whileOpen(lookup(host), signal)
  } catch (error) {
    if (signal?.aborted) throw stopped(signal)
    return null
  }
  if (!Array.isArray(addresses) || addresses.length === 0) return null
  const out = []
  for (const entry of addresses) {
    const address = typeof entry === 'string' ? entry : entry?.address
    if (typeof address !== 'string') return null
    // A mobile network with no IPv4 of its own answers for a site that has
    // only IPv4 with that address inside 64:ff9b::/96 (NAT64, RFC 6052). It
    // is as public as the IPv4 address in it.
    const inside = nat64Address(address)
    if (!isPublicAddress(inside || address)) return null
    out.push({ address, family: address.includes(':') ? 6 : 4 })
  }
  return out
}

/** The IPv4 address inside a NAT64 address (64:ff9b::/96), or ''. */
export function nat64Address (address) {
  const match = /^64:ff9b::(?:(\d{1,3}(?:\.\d{1,3}){3})|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(String(address))
  if (!match) return ''
  if (match[1]) return match[1].split('.').every((part) => Number(part) <= 255) ? match[1] : ''
  const high = parseInt(match[2], 16)
  const low = parseInt(match[3], 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

// A lookup for the connection that answers with the addresses checked, and
// never asks DNS again. In the form Bare's tcp and Node's net both call.
export function pinnedLookup (addresses) {
  return (host, options, callback) => {
    if (typeof options === 'function') {
      callback = options
      options = {}
    }
    const family = options?.family === 4 || options?.family === 6 ? options.family : 0
    const list = family ? addresses.filter((entry) => entry.family === family) : addresses
    if (list.length === 0) {
      const error = new Error(`No address found for host "${host}"`)
      error.code = 'ENOTFOUND'
      return callback(error)
    }
    if (options?.all) return callback(null, list.map((entry) => ({ ...entry })))
    callback(null, list[0].address, list[0].family)
  }
}

// A DNS lookup cannot be stopped, so a stop leaves it behind.
function whileOpen (promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(stopped(signal))
  return new Promise((resolve, reject) => {
    const onabort = () => reject(stopped(signal))
    signal.addEventListener('abort', onabort, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', onabort); resolve(value) },
      (error) => { signal.removeEventListener('abort', onabort); reject(error) }
    )
  })
}

function header (headers, name) {
  const value = headers?.[name]
  return Array.isArray(value) ? String(value[0] ?? '') : (typeof value === 'string' ? value : '')
}

function charsetOf (type) {
  const match = /charset\s*=\s*"?([\w.:-]{1,40})/i.exec(type || '')
  return match ? match[1].toLowerCase() : 'utf-8'
}

export function decodeText (bytes, type) {
  const charset = charsetOf(type)
  if (typeof globalThis.TextDecoder === 'function') {
    try {
      return new globalThis.TextDecoder(charset).decode(bytes)
    } catch {}
  }
  return b4a.toString(bytes, LATIN1.has(charset) ? 'latin1' : 'utf8')
}

/**
 * fetchText for the SDK's webSearch and readLink: resolves with { status,
 * url, type, text }. network ({ http, https }) and lookup are for tests.
 * The SDK may also pass types (a pattern for the Content-Types read in
 * place of text pages), bytes (a pattern for the types read whole, as
 * bytes: a PDF a link points to, at most wholeBytes, then { status, url,
 * type, bytes }), maxBytes and accept. until, given each piece of a text
 * page as it comes, stops the reading where it returns true (a link
 * preview reads a page only to the end of its head).
 */
export function makeSearchFetch ({
  network = null,
  lookup = null,
  locale = 'en-US',
  userAgent = 'PeerSky',
  maxBytes = MAX_PAGE_BYTES
} = {}) {
  const language = typeof locale === 'string' && LOCALE.test(locale) ? locale : 'en-US'
  let loaded = null
  const modules = () => {
    if (!loaded) {
      loaded = (network ? Promise.resolve(network) : loadNetwork()).catch((error) => {
        loaded = null
        throw error
      })
    }
    return loaded
  }

  return async function fetchText (url, { method = 'GET', headers = {}, body, signal, types = null, bytes = null, maxBytes: pageBytes = maxBytes, wholeBytes = MAX_WHOLE_BYTES, accept: acceptHeader = ACCEPT, until = null } = {}) {
    const readable = (type) => (types instanceof RegExp ? types.test(type) : isTextType(type)) || (bytes instanceof RegExp && bytes.test(type))
    const whole = (type) => bytes instanceof RegExp && bytes.test(type)
    let current = String(url)
    let verb = method === 'POST' ? 'POST' : 'GET'
    let payload = verb === 'POST' && body !== undefined ? b4a.from(String(body)) : null
    const extra = {}
    for (const [name, value] of Object.entries(headers || {})) {
      if (PASSED_HEADERS.has(name.toLowerCase())) extra[name.toLowerCase()] = String(value)
    }
    const net = await modules()
    const resolve = lookup || dnsLookup(net.dns)
    for (let hops = 0; ; hops++) {
      if (signal?.aborted) throw stopped(signal)
      if (!isPublicHttpUrl(current)) throw new SearchFetchError('Not a public web page', 'ERR_NOT_PUBLIC')
      const target = new URL(current)
      const addresses = await publicAddresses(target.hostname, { lookup: resolve, signal })
      if (!addresses) throw new SearchFetchError('Not a public web page', 'ERR_NOT_PUBLIC')
      const reply = await request(net, target, {
        method: verb,
        headers: {
          host: target.host,
          accept: typeof acceptHeader === 'string' && ACCEPT_VALUE.test(acceptHeader) ? acceptHeader : ACCEPT,
          'accept-language': `${language},en;q=0.8`,
          // Read as it comes: nothing here unpacks gzip.
          'accept-encoding': 'identity',
          'user-agent': userAgent,
          ...(extra['x-github-api-version'] ? { 'x-github-api-version': extra['x-github-api-version'] } : {}),
          ...(payload ? { ...extra, 'content-length': String(payload.byteLength) } : {})
        },
        body: payload,
        addresses,
        signal,
        maxBytes: Math.min(Number(pageBytes) > 0 ? pageBytes : maxBytes, maxBytes),
        accept: readable,
        decode: true,
        wholeFor: whole,
        wholeBytes: Math.min(Number(wholeBytes) > 0 ? wholeBytes : MAX_WHOLE_BYTES, MAX_WHOLE_BYTES),
        until: typeof until === 'function' ? until : null
      })
      if (!reply.redirect) return reply.bytes ? { status: reply.status, url: current, type: reply.type, bytes: reply.bytes } : { status: reply.status, url: current, type: reply.type, text: reply.text }
      if (hops + 1 > MAX_REDIRECTS) throw new SearchFetchError('Too many redirects', 'ERR_TOO_MANY_REDIRECTS')
      let next
      try {
        next = new URL(reply.redirect, current).href
      } catch {
        throw new SearchFetchError('Bad redirect', 'ERR_NOT_PUBLIC')
      }
      // A form sent on is asked for as a page, as browsers do, except
      // where the status says to send it again.
      if (reply.status !== 307 && reply.status !== 308) {
        verb = 'GET'
        payload = null
      }
      current = next
    }
  }
}

/**
 * A fetch for what AI Chat shows beside an answer: a site's icon, a map's
 * place and its tiles. The same rules as the pages a search reads: public
 * addresses only, checked and pinned, every redirect checked, no cookies
 * either way. Only a body of a type accept(type) allows is read, whole and
 * at most maxBytes, else it fails. Resolves { status, url, type, bytes }.
 */
export function makeAssetFetch ({
  network = null,
  lookup = null,
  userAgent = 'PeerSky',
  accept,
  maxBytes,
  acceptHeader = '*/*'
} = {}) {
  if (typeof accept !== 'function') throw new TypeError('makeAssetFetch needs accept')
  if (!(maxBytes > 0)) throw new TypeError('makeAssetFetch needs maxBytes')
  let loaded = null
  const modules = () => {
    if (!loaded) {
      loaded = (network ? Promise.resolve(network) : loadNetwork()).catch((error) => {
        loaded = null
        throw error
      })
    }
    return loaded
  }
  return async function fetchAsset (url, { signal } = {}) {
    let current = String(url)
    const net = await modules()
    const resolve = lookup || dnsLookup(net.dns)
    for (let hops = 0; ; hops++) {
      if (signal?.aborted) throw stopped(signal)
      if (!isPublicHttpUrl(current) || !current.startsWith('https:')) throw new SearchFetchError('Not a public web address', 'ERR_NOT_PUBLIC')
      const target = new URL(current)
      const addresses = await publicAddresses(target.hostname, { lookup: resolve, signal })
      if (!addresses) throw new SearchFetchError('Not a public web address', 'ERR_NOT_PUBLIC')
      const reply = await request(net, target, {
        method: 'GET',
        headers: {
          host: target.host,
          accept: acceptHeader,
          'accept-encoding': 'identity',
          'user-agent': userAgent
        },
        addresses,
        signal,
        maxBytes,
        accept,
        whole: true
      })
      if (!reply.redirect) {
        if (!reply.bytes) throw new SearchFetchError('Not what was asked for', 'ERR_TYPE')
        return { status: reply.status, url: current, type: reply.type, bytes: reply.bytes }
      }
      if (hops + 1 > MAX_REDIRECTS) throw new SearchFetchError('Too many redirects', 'ERR_TOO_MANY_REDIRECTS')
      try {
        current = new URL(reply.redirect, current).href
      } catch {
        throw new SearchFetchError('Bad redirect', 'ERR_NOT_PUBLIC')
      }
    }
  }
}

function isTextType (type) {
  return TEXT_TYPE.test(type)
}

// One request, to the addresses checked. Resolves { status, type, text }
// (decode) or { status, type, bytes }, or { status, redirect } for a
// redirect, which is not followed here. accept(type) says whether a body of
// that type is read; one that is not ends unread, with no text or bytes.
// With whole, a body past maxBytes fails with ERR_TOO_LARGE rather than
// being cut there. wholeFor(type) says a body of that type is read whole
// and as bytes, up to wholeBytes, though the others are text.
function request (net, target, { method, headers, body, addresses, signal, maxBytes, accept, decode = false, whole = false, wholeFor = null, wholeBytes = 0, until = null }) {
  const transport = target.protocol === 'https:' ? net.https : net.http
  return new Promise((resolve, reject) => {
    let settled = false
    let req = null
    const chunks = []
    let size = 0
    let response = null
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      signal?.removeEventListener?.('abort', onabort)
      fn(value)
    }
    const end = () => {
      try { req?.destroy() } catch {}
    }
    const fail = (error) => {
      finish(reject, error)
      end()
    }
    const done = () => {
      const type = header(response.headers, 'content-type')
      const bytes = b4a.concat(chunks, size)
      finish(resolve, decode ? { status: response.statusCode, type, text: decodeText(bytes, type) } : { status: response.statusCode, type, bytes })
      end()
    }
    // Set once the type is known: a body read whole, as bytes.
    let limit = maxBytes
    const onabort = () => fail(stopped(signal))
    signal?.addEventListener?.('abort', onabort, { once: true })

    try {
      req = transport.request({
        method,
        host: target.hostname.replace(/^\[|\]$/g, ''),
        port: target.port ? Number(target.port) : (target.protocol === 'https:' ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        headers,
        // A connection of its own, never one kept from another request, to
        // the addresses checked above.
        agent: false,
        lookup: pinnedLookup(addresses)
      }, (res) => {
        response = res
        const status = res.statusCode || 0
        const location = header(res.headers, 'location')
        if (status >= 300 && status < 400 && location) {
          finish(resolve, { status, redirect: location })
          end()
          return
        }
        const type = header(res.headers, 'content-type')
        const encoding = header(res.headers, 'content-encoding').toLowerCase()
        // Only what was asked for is read, and only as it was sent: anything
        // else ends here, unread.
        if (!accept(type) || (encoding && encoding !== 'identity')) {
          finish(resolve, decode ? { status, type, text: '' } : { status, type, bytes: null })
          end()
          return
        }
        if (typeof wholeFor === 'function' && wholeFor(type)) {
          whole = true
          decode = false
          limit = wholeBytes
        }
        const length = Number(header(res.headers, 'content-length'))
        if (whole && Number.isFinite(length) && length > limit) {
          fail(new SearchFetchError('Too large', 'ERR_TOO_LARGE'))
          return
        }
        res.on('data', (chunk) => {
          if (settled) return
          if (whole && size + chunk.byteLength > limit) {
            fail(new SearchFetchError('Too large', 'ERR_TOO_LARGE'))
            return
          }
          const room = limit - size
          const piece = chunk.byteLength > room ? chunk.subarray(0, room) : chunk
          chunks.push(piece)
          size += piece.byteLength
          if (size >= limit || (!whole && until?.(piece))) done()
        })
        res.on('end', () => { if (!settled) done() })
        // A page that stops partway still gives what came of it.
        res.on('close', () => { if (!settled) done() })
        res.on('error', (error) => { if (!settled && size > 0) done(); else fail(error) })
      })
      req.on('error', (error) => {
        if (response && size > 0) done()
        else fail(error)
      })
      if (body) req.write(body)
      req.end()
    } catch (error) {
      fail(error)
    }
  })
}

// What AI Chat hears of a step: the step, the queries, and each source's
// number, title and address. Nothing else from a page.
export function shownStep (step) {
  const out = { step: String(step?.step || '').slice(0, 20) }
  if (Array.isArray(step?.queries)) out.queries = step.queries.slice(0, 5).map((query) => String(query).slice(0, 200))
  if (Array.isArray(step?.sources)) {
    out.sources = step.sources.slice(0, 12).map((source) => ({
      n: Number.isSafeInteger(source?.n) ? source.n : 0,
      title: String(source?.title || '').slice(0, 300),
      url: isPublicHttpUrl(source?.url) ? String(source.url).slice(0, 2048) : ''
    })).filter((source) => source.n > 0 && source.url)
  }
  if (typeof step?.query === 'string') out.query = step.query.slice(0, 200)
  if (Number.isSafeInteger(step?.count)) out.count = step.count
  return out
}

// A model up to this size cannot say whether a question needs the web. Asked
// with the globe off, Qwen3.5 0.8B wrote search queries for "What is the
// capital of France?" and for "My dog is called Biscuit", searched for
// "NO" when it meant no, and each search turned the globe back on, so it
// never stayed off. Qwen3.5 4B said NONE to every one of them. 2.5 billion
// parameters is where the mesh's smallest models end; with no count, a
// file of that many at four bits a weight.
export const UNSURE_MODEL_PARAMS = 2.5e9
const UNSURE_MODEL_BYTES = 1.75 * 1024 ** 3

/**
 * Whether a model can be asked if a question needs the web, from what a
 * plan or a model list says of it: { params } or, with none, { bytes }.
 * One of unknown size is asked, as before.
 */
export function decidesSearch (model) {
  const params = Number(model?.params)
  if (Number.isFinite(params) && params > 0) return params > UNSURE_MODEL_PARAMS
  const bytes = Number(model?.bytes)
  if (Number.isFinite(bytes) && bytes > 0) return bytes > UNSURE_MODEL_BYTES
  return true
}

// The person's turns a place they named still counts for: a few back.
const PLACE_TURNS = 6
// "I live in Pune", "we're in Goa": where the person says they are.
const SAYS_WHERE = /^(?:(?:and|also|ok|okay|well|so|btw)[, ]+)*(?:i|we)(?:'m| am|'re| are)? (?:in|at|near|live in|living in|stay in|staying in|based in|located in)(?![\p{L}\p{N}])/iu
// The reply to "Which city or area are you in?": a few words, no question.
const MAX_REPLY_WORDS = 8

function replies (text) {
  return !/[?？؟]/u.test(text) && text.trim().split(/\s+/).length <= MAX_REPLY_WORDS
}

// The place as the person put it, with its town: "Koregaon Park, Pune",
// where the SDK finds "Koregaon Park".
function placeAsSaid (text, place) {
  const at = text.indexOf(place)
  const said = at < 0 ? place : text.slice(at).replace(/[\s.!]+$/u, '')
  return (/^[^,]+(?:, ?\p{Lu}[\p{L}\p{M} .'-]*){1,2}$/u.test(said) ? said : place).slice(0, 100)
}

/**
 * A question for places around the person ("a pizza place near me", "the
 * closest pharmacy", nearby.mjs), as the last turn of a chat, or the reply
 * naming where they are to the answer that asked: { place, search }, or
 * null for anything else. place: where they said they are, the last few
 * turns back ('' when they have not said: AI Chat then asks for it). search:
 * what is searched for, its words with that place for "near me". A
 * question that names its own place is not one: it is a place, and the SDK
 * searches it as one.
 * @param {object[]} messages
 * @returns {{ place: string, search: string } | null}
 */
export function nearbyAsk (messages) {
  const asked = (Array.isArray(messages) ? messages : []).filter((message) => message?.role === 'user').slice(-PLACE_TURNS).map((message) => messageText(message).slice(0, 2000).trim())
  let place = ''
  // The ask the last answer asked where for, when it had no place.
  let ask = ''
  for (const [i, text] of asked.entries()) {
    const last = i === asked.length - 1
    const named = askedForPlace(text)
    if (named?.sure) {
      if (last) return null
      place = named.place
      ask = ''
      continue
    }
    // Writing, small talk or code with such words ("a poem about the park
    // near me") needs no web.
    const nearby = asksNearby(text) && webNeed(text) !== 'no'
    const where = (ask && !nearby && replies(text)) || SAYS_WHERE.test(text.replace(/[‘’]/g, "'")) ? askedForPlace(text, { reply: true }) : null
    if (where) place = placeAsSaid(text, String(where.place))
    if (last) {
      if (nearby) return { place, search: nearbySearch(text, place) }
      return where && ask ? { place, search: nearbySearch(ask, place) } : null
    }
    ask = nearby && !place ? text : ''
  }
  return null
}

/**
 * What the answer to such an ask is told, after the question (parts.mjs
 * withAnswerNote): to list places with where each is, in or near the place
 * the person named. With none, AI Chat asks for their city or area under
 * the answer (the search's where), not the model: told to ask, Qwen3.5 0.8B
 * seldom did; told the person had not said where they are, it said it could
 * not answer; told to say nothing of it, it wrote about the rule instead.
 * @param {string} place
 */
export function nearbyNote (place) {
  return place
    ? `List a few places in or near ${place} from the results, each with its address or area. ${place} is where the person said they are.`
    : 'List a few places from the results, each with where it is.'
}

// The chat with its last question in other words, the words it is
// searched and answered for.
function askedAs (messages, text) {
  const list = Array.isArray(messages) ? messages.slice() : []
  let last = list.length - 1
  while (last >= 0 && list[last]?.role !== 'user') last--
  if (last < 0 || typeof list[last].content !== 'string' || list[last].content === text) return list
  list[last] = { ...list[last], content: text }
  return list
}

/**
 * The web search before an answer: resolves with the SDK's { searched,
 * queries, sources, messages, reason, stale? }. strict: the person's globe is
 * off. small: the model is a small one (the SDK's smallModel), which knows
 * too little to say no search would help. decides: false for a model that
 * cannot say whether a question needs the web (decidesSearch): with the
 * globe off it is not asked, and the question's own words decide.
 * nearby: nearbyAsk's { search }, for a question for places around the
 * person, searched as that and answered for it, whatever the globe.
 * chatOnce(messages, { maxTokens, temperature, signal }) gives a whole short
 * reply's text. onStep hears each step, as shownStep has it.
 */
export function searchTheWeb ({ messages, chatOnce, fetchText, signal, onStep, strict = false, small = false, decides = true, about = '', nearby = null, date = new Date() }) {
  // Not left to the SDK's English words, which left "the closest pharmacy"
  // unsearched with the globe off on a small model, nor to the model's
  // queries: its words, with the place, are the query, and the answer
  // starts one model run sooner.
  if (typeof nearby?.search === 'string' && nearby.search) {
    const search = nearby.search.slice(0, 2000)
    return webSearch({ messages: askedAs(messages, search), chat: async () => search, fetchText, signal, date, small: small === true, onStep: (step) => onStep?.(shownStep(step)) })
  }
  if (strict && decides === false) {
    const list = Array.isArray(messages) ? messages : []
    const question = messageText([...list].reverse().find((message) => message?.role === 'user')).trim()
    // Only words that clearly need the web ("the weather in Tokyo today")
    // search with the globe off. Anything else is answered as it is, with
    // a line under it when the answer may be out of date.
    if (webNeed(question, { date, about }) !== 'yes') {
      return Promise.resolve({ searched: false, queries: [], sources: [], messages: list, reason: null, ...(mayBeOutOfDate(question, { date }) ? { stale: true } : {}) })
    }
  }
  return webSearch({
    messages,
    chat: chatOnce,
    fetchText,
    signal,
    date,
    // A question the person did not send as a search: searched only when
    // it needs the web (the SDK's webNeed, then the model).
    strict,
    small: small === true,
    // The ask this turn answers a question about ("Plan a hike trip", then
    // "Near Pune"): a reply that names a place for going out needs the web.
    ...(about ? { about } : {}),
    onStep: (step) => onStep?.(shownStep(step))
  })
}
