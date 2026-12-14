// Adapted from PeerSky Desktop's MIT-licensed PeerChat link-preview module.
// Keep the encrypted payload format compatible so recipients never fetch the link.
import b4a from 'b4a'
import { decodeText, makeSearchFetch } from '../ai/search.mjs'

// A page can put most of a megabyte of inline script before its title: a big
// video site's title comes about 900 KB in. Reading stops where the head ends,
// so most pages are read far less than this.
export const MAX_PREVIEW_BYTES = 2 * 1024 * 1024
export const PREVIEW_TIMEOUT_MS = 3000

const MAX_REDIRECTS = 3

// dns.lookup ignores AbortController; without this the DNS phase escapes
// timeoutMs entirely on hanging resolvers (e.g. offline LAN).
function withDeadline (promise, deadline, fallback) {
  const remaining = deadline - Date.now()
  if (remaining <= 0) return Promise.resolve(fallback)
  let timer
  return Promise.race([
    promise,
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), remaining) })
  ]).finally(() => clearTimeout(timer))
}
const MAX_TITLE_LEN = 120
const MAX_DESC_LEN = 300
const MAX_HOST_LEN = 128
const MAX_URL_LEN = 2048
const PREVIEW_UA = 'PeerChat-link-preview/1.0'

const HTTP_URL_RE = /https?:\/\/[^\s<>"'`]+/gi
// Where a <meta> or a <title> begins. Each tag is then read to its end once
// (tagEnd), so a head is read in one pass, whatever shape a page gives it.
const META_START_RE = /<meta\b/gi
const TITLE_START_RE = /<title(?=[\s>])/gi
const TITLE_END_RE = /<\/title>/gi
// One attribute: its name, then a value in double quotes, single quotes or none.
const ATTRIBUTE_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
// More of a title or description than a preview keeps once tags, entities
// and spaces are gone (sanitizePreview), and little enough to clean at once.
const MAX_TEXT_SOURCE = 8 * 1024
// Where the head ends, and what to skip on the way: inside a script, a style
// or a comment a tag is only text.
const HEAD_MARK_RE = /<(?:!--|script\b|style\b|\/head\b|body\b)/gi
const SKIP_TO = { '<!--': /-->/g, '<script': /<\/script/gi, '<style': /<\/style/gi }
const SKIPPED_RE = /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1|$)/gi

const NODE_DNS = globalThis.process?.getBuiltinModule?.('dns') || null

// Bare has no process.getBuiltinModule, and the check used to be skipped
// there, which is where the phone runs it.
async function loadDns () {
  if (NODE_DNS) return NODE_DNS
  const module = await import('bare-dns')
  return module.default || module
}

// A hostname can be public-looking yet resolve to an internal address
// (169.254.169.254, 127.0.0.1, ...). Literal host checks can't see that, so
// this validates the list of addresses a name resolves to as well. It is not
// a full DNS-rebinding defense: the connect may still re-resolve the name, and
// closing that gap would require pinning the resolved address onto the socket.
function makeLookup (options) {
  if (typeof options.lookupFn === 'function') return options.lookupFn
  // An injected fetchFn already stands in for the network layer, so resolving
  // against real DNS would only make unit tests flaky.
  if (options.fetchFn !== undefined) return null
  return async (hostname) => {
    const dns = await loadDns()
    return new Promise((resolve) => {
      dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
        resolve(err || !Array.isArray(addresses) ? [] : addresses.map((a) => a.address))
      })
    })
  }
}

async function hostResolvesPublic (url, lookupFn) {
  if (typeof lookupFn !== 'function') return true
  const host = hostOf(url)
  if (!host || isPrivateHost(host)) return false
  let addresses
  try {
    addresses = await lookupFn(host)
  } catch {
    return false
  }
  if (!Array.isArray(addresses) || addresses.length === 0) return false
  return addresses.every((a) => typeof a === 'string' && !isPrivateHost(a))
}

export function extractFirstHttpUrl (text) {
  if (typeof text !== 'string' || !text) return null
  HTTP_URL_RE.lastIndex = 0
  const match = HTTP_URL_RE.exec(text)
  if (!match) return null
  const trimmed = match[0].replace(/[)\]},.;:"'!?]+$/g, '')
  return trimmed || null
}

// Node compresses an IPv4-mapped address like ::ffff:127.0.0.1 into its hex
// form ::ffff:7f00:1, so decode the trailing groups back to a decimal IPv4.
function decodeMappedIpv4 (h) {
  const suffix = h.replace(/^::ffff:/i, '')
  if (/^\d+\.\d+\.\d+\.\d+$/.test(suffix)) return suffix
  const groups = suffix.split(':').filter(Boolean)
  const bytes = []
  for (const g of groups) {
    const n = parseInt(g, 16)
    if (Number.isNaN(n)) return null
    bytes.push((n >> 8) & 0xff, n & 0xff)
  }
  if (bytes.length !== 4) return null
  return bytes.join('.')
}

function isPrivateHost (hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (h.endsWith('.local') || h.endsWith('.internal')) return true
  if (h === '::1' || h === '::' || h === '0:0:0:0:0:0:0:1') return true

  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const a = Number(ipv4[1])
    const b = Number(ipv4[2])
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a >= 224) return true
    return false
  }

  if (/^::ffff:/i.test(h)) {
    const mappedIpv4 = decodeMappedIpv4(h)
    if (!mappedIpv4) return true
    return isPrivateHost(mappedIpv4)
  }
  if (/^fe[89ab][0-9a-f]:/i.test(h)) return true
  if (/^f[cd][0-9a-f]{2}:/i.test(h)) return true
  return false
}

export function validateHttpUrl (input) {
  if (typeof input !== 'string' || !input || input.length > MAX_URL_LEN) return ''
  let u
  try {
    u = new URL(input)
  } catch {
    return ''
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
  if (u.username || u.password) return ''
  if (isPrivateHost(u.hostname)) return ''
  return u.href
}

function hostOf (url) {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function sanitizePreview (input) {
  if (!input || typeof input !== 'object') return null
  const url = validateHttpUrl(input.url)
  if (!url) return null
  const out = { url }
  const host = hostOf(url)
  if (host) out.host = host.slice(0, MAX_HOST_LEN)
  const title = sanitizePreviewText(input.title, MAX_TITLE_LEN)
  if (title) out.title = title
  const description = sanitizePreviewText(input.description, MAX_DESC_LEN)
  if (description) out.description = description
  return out
}

// A file in a room whose keys rotate is sealed with a key of its own, carried
// here inside the sealed message, so only someone who can read the message can
// open the file. See key-chain.mjs.
const FILE_KEY_RE = /^[0-9a-f]{64}$/

// In a room whose keys rotate, a reply and a file's name and size travel inside
// the sealed body. Everywhere else they sit next to it, where an older build
// looks for them.
function sealedDetails (details) {
  if (!details || typeof details !== 'object') return {}
  const { replyTo, fileName, fileSize, fileEnc } = details
  return {
    ...(replyTo && typeof replyTo === 'object' && { replyTo }),
    ...(typeof fileName === 'string' && fileName && { fileName }),
    ...(typeof fileName === 'string' && fileName && Number.isSafeInteger(fileSize) && fileSize >= 0 && { fileSize }),
    ...(typeof fileName === 'string' && fileName && fileEnc === true && { fileEnc: true })
  }
}

export function encodeMessagePayload (message, preview, fileKey = '', details = null) {
  const clean = sanitizePreview(preview)
  const key = typeof fileKey === 'string' && FILE_KEY_RE.test(fileKey) ? fileKey : ''
  const sealed = sealedDetails(details)
  if (!clean && !key && !Object.keys(sealed).length) return typeof message === 'string' ? message : ''
  return JSON.stringify({ v: 2, text: String(message), ...(clean && { preview: clean }), ...(key && { fileKey: key }), ...sealed })
}

export function decodeMessagePayload (raw) {
  if (typeof raw !== 'string' || raw === '') return { text: '', preview: null }
  if (raw.charCodeAt(0) !== 0x7b) return { text: raw, preview: null }
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && parsed.v === 2 && typeof parsed.text === 'string') {
      const preview = sanitizePreview(parsed.preview)
      const fileKey = typeof parsed.fileKey === 'string' && FILE_KEY_RE.test(parsed.fileKey) ? parsed.fileKey : ''
      return { text: parsed.text, preview, ...(fileKey && { fileKey }), ...sealedDetails(parsed) }
    }
  } catch {
  }
  return { text: raw, preview: null }
}

function resolveRelativeLocation (base, location) {
  if (typeof location !== 'string' || !location) return null
  let resolved
  try {
    resolved = new URL(location, base)
  } catch {
    return null
  }
  return validateHttpUrl(resolved.href)
}

// Finds where a page's head ends as the page comes in: the index of its
// </head> or <body>, or -1 until then. Call it with the page so far, each time
// longer; it goes on from where it stopped.
function createHeadEndFinder () {
  let pos = 0
  let skipTo = null
  let end = -1
  return (html) => {
    while (end === -1 && pos < html.length) {
      const re = skipTo || HEAD_MARK_RE
      re.lastIndex = pos
      const match = re.exec(html)
      if (!match) {
        // A mark cut in two between pieces is found the next time.
        pos = Math.max(pos, html.length - 8)
        return -1
      }
      pos = match.index + match[0].length
      if (skipTo) {
        skipTo = null
        continue
      }
      const mark = match[0].toLowerCase()
      if (mark === '</head' || mark === '<body') end = match.index
      else skipTo = SKIP_TO[mark]
    }
    return end
  }
}

// Tells, piece by piece, when a page's head has ended. The bytes are read as
// Latin-1 here, one character a byte, so the marks are found in any charset
// that writes them as ASCII, and a character cut in two between pieces does
// no harm. The page itself is decoded once, in its own charset.
function headEndsIn () {
  const headEnd = createHeadEndFinder()
  let seen = ''
  return (piece) => {
    seen += b4a.toString(piece, 'latin1')
    return headEnd(seen) !== -1
  }
}

// Reads a page as it comes in until its head ends, where its title and
// description are, or until maxBytes.
async function readHtmlHead (res, maxBytes, contentType, signal) {
  if (!res.body || typeof res.body.getReader !== 'function') return ''
  const headEnds = headEndsIn()
  const chunks = []
  let totalBytes = 0
  let reader = null
  try {
    reader = res.body.getReader()
    while (totalBytes < maxBytes) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      const piece = value.byteLength > maxBytes - totalBytes ? value.subarray(0, maxBytes - totalBytes) : value
      totalBytes += piece.byteLength
      chunks.push(piece)
      if (headEnds(piece)) break
    }
  } catch {
    // Out of time means no preview; a page that breaks off partway still
    // gives what came of it.
    if (signal?.aborted) return ''
  } finally {
    try { await reader?.cancel() } catch {}
  }
  return decodeText(b4a.concat(chunks, totalBytes), contentType)
}

async function fetchHtmlWithFetch (fetchFn, href, timeoutMs, maxBytes, lookupFn, AbortControllerImpl) {
  const deadline = Date.now() + timeoutMs
  const controller = new AbortControllerImpl()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let current = href
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      if (!(await withDeadline(hostResolvesPublic(current, lookupFn), deadline, false))) return null
      const res = await fetchFn(current, {
        credentials: 'omit',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'user-agent': PREVIEW_UA, accept: 'text/html' }
      })
      if (!res) return null
      if (res.status >= 300 && res.status < 400) {
        if (hops >= MAX_REDIRECTS) return null
        const location = (res.headers && res.headers.get ? res.headers.get('location') : '') || ''
        const next = resolveRelativeLocation(current, location)
        if (!next) return null
        current = next
        continue
      }
      if (!res.ok) return null
      const contentType = (res.headers && res.headers.get ? res.headers.get('content-type') : '') || ''
      if (contentType && !/text\/html|application\/xhtml\+xml/i.test(contentType)) return null
      const body = await readHtmlHead(res, maxBytes, contentType, controller.signal)
      if (!body) return null
      return { body, url: current }
    }
    return null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// The page as the phone's own fetcher reads it (backend/ai/search.mjs):
// each name looked up and checked, the connection made to the addresses
// that passed, and every redirect checked the same way before it is
// followed. bare-fetch follows redirects by itself, past any check made
// here, so a link that redirected to the local network was fetched.
async function fetchHtmlSafely (href, timeoutMs, maxBytes, { network = null, lookup = null, AbortControllerImpl }) {
  const fetchText = makeSearchFetch({ network, lookup, userAgent: PREVIEW_UA, maxBytes })
  const controller = new AbortControllerImpl()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchText(href, { method: 'GET', signal: controller.signal, until: headEndsIn() })
    if (!res || res.status < 200 || res.status >= 300) return null
    if (!/text\/html|application\/xhtml\+xml/i.test(res.type || '')) return null
    return res.text ? { body: res.text, url: res.url } : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function resolveLinkPreview (url, options = {}) {
  const canonical = typeof url === 'string' ? validateHttpUrl(url) : ''
  if (!canonical) return null

  const AbortControllerImpl = options.AbortController || globalThis.AbortController ||
    (await import('bare-abort-controller')).default
  const timeoutMs = options.timeoutMs || PREVIEW_TIMEOUT_MS
  const maxBytes = options.maxBytes || MAX_PREVIEW_BYTES

  // A fetch given in (tests) is used as it is; otherwise the safe fetcher.
  const htmlResult = typeof options.fetchFn === 'function'
    ? await fetchHtmlWithFetch(options.fetchFn, canonical, timeoutMs, maxBytes, makeLookup(options), AbortControllerImpl)
    : await fetchHtmlSafely(canonical, timeoutMs, maxBytes, { network: options.network, lookup: options.lookup, AbortControllerImpl })
  if (!htmlResult?.body) return null
  const finalUrl = htmlResult.url || canonical

  const { title, description } = parseLinkMetadata(htmlResult.body)
  return sanitizePreview({
    url: finalUrl,
    host: hostOf(finalUrl),
    title,
    description
  })
}

function decodeHtmlEntities (s) {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, d) => {
      try { return String.fromCodePoint(Number(d)) } catch { return '' }
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)) } catch { return '' }
    })
}

function cleanHtmlText (s) {
  return decodeHtmlEntities(s.slice(0, MAX_TEXT_SOURCE).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

// The title and description of a page, from its head, leaving out what is
// inside scripts, styles and comments.
function parseLinkMetadata (html) {
  if (typeof html !== 'string' || !html) return { title: '', description: '' }
  const end = createHeadEndFinder()(html)
  const head = (end === -1 ? html : html.slice(0, end)).replace(SKIPPED_RE, ' ')
  const meta = metaContents(head, ['og:title', 'description', 'og:description'])
  return {
    title: meta.get('og:title') || titleText(head),
    description: meta.get('description') || meta.get('og:description') || ''
  }
}

// Where a tag ends, just past its ">", read from `from`, or -1 when it never
// does. A quote opens a value only after "=", as in a browser, and a ">"
// inside it is part of the value.
function tagEnd (html, from) {
  let quote = ''
  let value = false
  for (let i = from; i < html.length; i++) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '>') {
      return i + 1
    } else if (ch === '=') {
      value = true
    } else if (value && (ch === '"' || ch === "'")) {
      quote = ch
      value = false
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r' && ch !== '\f') {
      value = false
    }
  }
  return -1
}

// The text of the first <title>, or ''.
function titleText (head) {
  TITLE_START_RE.lastIndex = 0
  if (!TITLE_START_RE.exec(head)) return ''
  const from = tagEnd(head, TITLE_START_RE.lastIndex)
  if (from === -1) return ''
  TITLE_END_RE.lastIndex = from
  const close = TITLE_END_RE.exec(head)
  return close ? cleanHtmlText(head.slice(from, close.index)) : ''
}

// The content of the first <meta> of each of these names that has one.
function metaContents (head, names) {
  const found = new Map()
  META_START_RE.lastIndex = 0
  let start
  while (found.size < names.length && (start = META_START_RE.exec(head)) !== null) {
    const end = tagEnd(head, META_START_RE.lastIndex)
    // A tag that never ends has the rest of the head in it.
    if (end === -1) break
    META_START_RE.lastIndex = end
    const attributes = attributesOf(head.slice(start.index, end))
    const name = (attributes.get('property') || attributes.get('name') || '').toLowerCase()
    if (!names.includes(name) || found.has(name)) continue
    const content = cleanHtmlText(attributes.get('content') || '')
    if (content) found.set(name, content)
  }
  return found
}

function attributesOf (tag) {
  const attributes = new Map()
  ATTRIBUTE_RE.lastIndex = '<meta'.length
  let match
  while ((match = ATTRIBUTE_RE.exec(tag)) !== null) {
    const name = match[1].toLowerCase()
    if (!attributes.has(name)) attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attributes
}

function sanitizePreviewText (value, maxLength) {
  if (typeof value !== 'string') return ''
  const clean = Array.from(value).map((character) => {
    const codePoint = character.codePointAt(0)
    if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) return ' '
    if (
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069)
    ) return ''
    return character
  }).join('').trim().replace(/\s+/g, ' ')
  return Array.from(clean).slice(0, maxLength).join('')
}
