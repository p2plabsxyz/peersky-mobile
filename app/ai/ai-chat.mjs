// The AI app's conversation as plain logic: what a chat sends, and how each
// long poll moves an answer on. Kept apart from the screen so it can be
// tested. The history lives in memory only, for as long as the app runs.
import { msg, t, tKey, tp } from '../i18n/i18n.mjs'
import { aiAnswerModelName, aiNoRouteReason, aiRouteModelName, cleanCode, cleanText, isAIStopCode, shapeAIRecovered } from '../settings/ai-state.mjs'

// The longest a read waits for more of an answer. The backend caps it here.
export const AI_READ_WAIT_MS = 10000
// A long question or a pasted page fits; a whole book does not.
export const AI_MAX_PROMPT_CHARS = 32000
// What one chat request carries of the conversation: the newest messages
// that fit, so a long chat keeps going instead of failing. The phone does not
// know the model's context, so this stays near what a small one takes
// (about 4000 tokens of English), with room left for the answer.
export const AI_MAX_REQUEST_MESSAGES = 40
export const AI_MAX_REQUEST_CHARS = 16000
// The backend sends a chat on in one frame of at most 256 KiB of JSON
// (backend/ai/README.md), counted in UTF-8 with escapes, so the history is
// held to less than that in bytes too.
export const AI_MAX_REQUEST_BYTES = 200 * 1024
// {"role":"assistant","content":""}, and the comma after it.
const MESSAGE_BYTES = 40
// What a conversation keeps on screen, and how much of one answer.
const MAX_KEPT_MESSAGES = 200
const MAX_ANSWER_CHARS = 200000
const MAX_CONVERSATIONS = 8

let lastId = 0

function createId () {
  lastId += 1
  return `${Date.now().toString(36)}-${lastId}`
}

export function createAIUserMessage (content) {
  return {
    id: createId(),
    role: 'user',
    content: String(content || ''),
    reasoning: '',
    status: 'done',
    route: null,
    model: '',
    recovered: [],
    error: '',
    reason: '',
    finish: '',
    search: null
  }
}

// An answer on its way: 'waiting' until the first words, 'streaming' while
// they come, then 'done' (with how it ended: 'stop', or 'length' at the
// model's limit), 'stopped' or 'error' (with the backend's code, and its
// reason when there was no route). `model` is the name of the model that
// answers, and `recovered` each device that carried it on after the one
// running it stopped. `search` is the web search before it, when there was
// one (shapeAISearch).
export function createAIAnswerMessage () {
  return {
    id: createId(),
    role: 'assistant',
    content: '',
    reasoning: '',
    status: 'waiting',
    route: null,
    model: '',
    recovered: [],
    error: '',
    reason: '',
    finish: '',
    search: null
  }
}

export function isAIAnswerOpen (message) {
  return message?.role === 'assistant' && (message.status === 'waiting' || message.status === 'streaming')
}

/** UTF-8 bytes of the text inside a JSON string, the way the backend counts. */
export function jsonByteLength (text) {
  let bytes = 0
  for (const character of String(text)) {
    const code = character.codePointAt(0)
    // A quote, a backslash, a tab or a line break is escaped in two.
    if (code === 0x22 || code === 0x5c || code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d) bytes += 2
    // Other control characters and lone surrogates become \uXXXX.
    else if (code < 0x20 || (code >= 0xd800 && code <= 0xdfff)) bytes += 6
    else if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code < 0x10000) bytes += 3
    else bytes += 4
  }
  return bytes
}

/**
 * The messages a chat sends, in order. Answers that never came are left
 * out, and with them the question left without one: a model's template
 * wants a question and an answer in turn, and the person asked again after
 * it anyway. The newest messages that fit go; the oldest go first. The
 * question being asked always goes.
 */
export function buildAIChatMessages (messages, {
  maxMessages = AI_MAX_REQUEST_MESSAGES,
  maxChars = AI_MAX_REQUEST_CHARS,
  maxBytes = AI_MAX_REQUEST_BYTES
} = {}) {
  const turns = []
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'user' && message?.role !== 'assistant') continue
    const content = typeof message.content === 'string' ? message.content : ''
    if (!content.trim()) continue
    const last = turns[turns.length - 1]
    // Two questions in a row: the first had no answer.
    if (last && last.role === message.role) turns[turns.length - 1] = { role: message.role, content }
    else turns.push({ role: message.role, content })
  }

  const out = []
  let chars = 0
  let bytes = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    if (out.length >= maxMessages) break
    const size = turns[i].content.length
    const weight = jsonByteLength(turns[i].content) + MESSAGE_BYTES
    if (out.length > 0 && (chars + size > maxChars || bytes + weight > maxBytes)) break
    out.push(turns[i])
    chars += size
    bytes += weight
  }
  out.reverse()
  // A chat starts with a question, never with an answer whose question was
  // dropped to make room.
  while (out.length > 0 && out[0].role !== 'user') out.shift()
  return out
}

/**
 * One RPC_AI_CHAT_READ reply applied to the answer it is for. `text` and
 * `reasoning` are what came after `from`, and `next` is where the following
 * read starts, so a read sent again after a lost reply adds nothing twice.
 */
export function applyAIChatRead (message, reply, from = 0) {
  const failed = reply?.ok === false
  const text = !failed && typeof reply?.text === 'string' ? reply.text : ''
  const reasoning = !failed && typeof reply?.reasoning === 'string' ? reply.reasoning : ''
  const next = !failed && Number.isSafeInteger(reply?.next) && reply.next >= from ? reply.next : from
  const errorCode = failed
    ? cleanCode(reply?.code) || 'FAILED'
    : reply?.error && typeof reply.error === 'object' ? answerErrorCode(reply.error.code) : ''
  const done = failed || errorCode !== '' || reply?.done === true

  const content = (message.content + text).slice(0, MAX_ANSWER_CHARS)
  const thought = (message.reasoning + reasoning).slice(0, MAX_ANSWER_CHARS)
  const route = reply?.route && typeof reply.route === 'object' && !failed ? reply.route : message.route
  // Automatic says in the route which model it picked.
  const model = aiRouteModelName(route) || message.model || ''
  const recovered = !failed && Array.isArray(reply?.recovered) ? shapeAIRecovered(reply.recovered) : (message.recovered || [])
  const search = (!failed && shapeAISearch(reply?.search)) || message.search || null
  const searchMoved = (search?.version || 0) !== (message.search?.version || 0)

  let status = message.status
  let error = ''
  let reason = ''
  let finish = ''
  if (done && errorCode) {
    status = isAIStopCode(errorCode) ? 'stopped' : 'error'
    error = status === 'error' ? errorCode : ''
    reason = status === 'error' && failed ? cleanReason(aiNoRouteReason(reply)) : ''
  } else if (done) {
    status = 'done'
    finish = cleanReason(reply?.finish)
  } else if (content || thought) {
    status = 'streaming'
  }

  return {
    message: { ...message, content, reasoning: thought, route, model, recovered, status, error, reason, finish, search },
    next,
    done,
    // Nothing new and not over: the long poll ran out, or the backend
    // answered at once. The loop waits a little before the next read.
    progressed: done || next !== from || text !== '' || reasoning !== '' || searchMoved
  }
}

const SEARCH_STEPS = new Set(['queries', 'searching', 'searched', 'reading', 'answering', 'done'])
const SEARCH_REASONS = new Set(['blocked', 'offline', 'no-results'])
const MAX_SOURCES = 12

/** A web address a source may open: http or https, else ''. */
export function aiSourceUrl (value) {
  if (typeof value !== 'string' || value.length > 2048) return ''
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname ? url.href : ''
  } catch {
    return ''
  }
}

function sourceHost (url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * AI Chat's web search as the backend tells it (backend/ai/search.mjs), held
 * to what the screen shows: the step, the queries, the sources it read, and
 * why there were none. null for none.
 */
export function shapeAISearch (raw) {
  if (!raw || typeof raw !== 'object' || !SEARCH_STEPS.has(raw.step)) return null
  const queries = Array.isArray(raw.queries)
    ? raw.queries.map((query) => cleanText(query, 200)).filter(Boolean).slice(0, 5)
    : []
  const sources = []
  const seen = new Set()
  for (const source of Array.isArray(raw.sources) ? raw.sources : []) {
    if (sources.length >= MAX_SOURCES) break
    const n = source?.n
    const url = aiSourceUrl(source?.url)
    if (!Number.isSafeInteger(n) || n < 1 || n > 99 || seen.has(n) || !url) continue
    seen.add(n)
    const host = sourceHost(url)
    sources.push({ n, url, host, title: cleanText(source.title, 300) || host })
  }
  return {
    step: raw.step,
    queries,
    sources,
    searched: raw.searched === true,
    reason: SEARCH_REASONS.has(raw.reason) ? raw.reason : '',
    version: Number.isSafeInteger(raw.version) && raw.version > 0 ? raw.version : 0
  }
}

/** The line an answer shows while the web search runs, or ''. */
export function describeAISearchStep (search) {
  switch (search?.step) {
    case 'queries':
      return t('Searching the web')
    case 'searching':
    case 'searched':
      return search.queries.length > 0
        ? t('Searching the web: {queries}', { queries: search.queries.join(t(', ')) })
        : t('Searching the web')
    case 'reading':
      return tp({ one: 'Reading {count} page', other: 'Reading {count} pages' }, search.sources.length)
    default:
      return ''
  }
}

/** Why an answer has no sources, when the search found none, or ''. */
export function describeAISearchNote (search) {
  if (!search || search.sources.length > 0 || (search.step !== 'answering' && search.step !== 'done')) return ''
  switch (search.reason) {
    case 'blocked': return t('The web search was blocked this time, so this answer is from the model alone.')
    case 'offline': return t('The web could not be reached, so this answer is from the model alone.')
    case 'no-results': return t('The web search found nothing, so this answer is from the model alone.')
    default: return ''
  }
}

// [1], [2, 3] or [1][2] after what a source supports, as the SDK asks the
// model to write them.
const CITATION = /\[(\d{1,2}(?:\s*,\s*\d{1,2}){0,9})\]/g

/**
 * An answer's text in runs, with each [n] that names a source as a run of
 * its own: { text } or { text, n, url }. A number with no source stays text.
 */
export function splitAICitations (text, sources) {
  const value = typeof text === 'string' ? text : ''
  const urls = new Map((Array.isArray(sources) ? sources : []).map((source) => [source.n, source.url]))
  if (!value || urls.size === 0) return [{ text: value }]
  const parts = []
  const push = (part) => {
    const last = parts[parts.length - 1]
    if (!part.url && last && !last.url) last.text += part.text
    else parts.push(part)
  }
  let cursor = 0
  for (const match of value.matchAll(CITATION)) {
    const numbers = match[1].split(',').map((item) => Number(item.trim()))
    if (!numbers.every((n) => urls.has(n))) continue
    if (match.index > cursor) push({ text: value.slice(cursor, match.index) })
    push({ text: '[' })
    numbers.forEach((n, index) => {
      if (index > 0) push({ text: ', ' })
      push({ text: String(n), n, url: urls.get(n) })
    })
    push({ text: ']' })
    cursor = match.index + match[0].length
  }
  if (cursor < value.length) push({ text: value.slice(cursor) })
  return parts.length > 0 ? parts : [{ text: value }]
}

// Why an answer the backend was reading failed. The backend stops one that
// grows past what it keeps with ERR_TOO_LARGE (backend/ai/chat.mjs): here
// that is the answer that got too long, not the question.
function answerErrorCode (code) {
  const value = cleanCode(code) || 'FAILED'
  return value === 'ERR_TOO_LARGE' ? 'ERR_TOO_LONG' : value
}

/** An answer still coming, closed where it got to. */
export function stopAIAnswer (messages, id) {
  return messages.map((message) => message.id === id && isAIAnswerOpen(message)
    ? { ...message, status: 'stopped' }
    : message)
}

/** The model the backend planned an answer on, by name, until the route says. */
export function setAIAnswerModel (messages, id, model) {
  const name = aiAnswerModelName(model)
  if (!name) return messages
  return messages.map((message) => message.id === id && !message.model ? { ...message, model: name } : message)
}

/** An answer that failed before it was asked for, with the backend's code. */
export function failAIAnswer (messages, id, code, reason) {
  return messages.map((message) => message.id === id
    ? { ...message, status: 'error', error: cleanCode(code) || 'FAILED', reason: cleanReason(reason) }
    : message)
}

// A word the backend names something by: 'not-enough-memory', 'length'.
function cleanReason (reason) {
  return typeof reason === 'string' && /^[a-z][a-z_-]{0,31}$/.test(reason) ? reason : ''
}

// Automatic, as a model id: the app names no model, and the mesh picks one
// for each question (backend/ai/mesh.mjs).
export const AI_AUTOMATIC = ''

/**
 * The model to use: the one picked if the mesh still has it, or else
 * Automatic.
 */
export function pickAIModel (models, wanted) {
  const list = Array.isArray(models) ? models : []
  if (wanted && list.some((model) => model.id === wanted)) return wanted
  return AI_AUTOMATIC
}

/**
 * Each tab's conversation, in memory, so leaving the app's screen and
 * coming back finds it again: its messages, its model, the id it is saved
 * under in the past chats (ai-chats.mjs) and whether it is incognito. The
 * least recently used go once there are more than a few.
 *
 * @typedef {{ messages: any[], modelId: string, chatId: string, incognito: boolean }} AIConversation
 */
export function createAIChatStore ({ maxConversations = MAX_CONVERSATIONS } = {}) {
  /** @type {Map<string, AIConversation>} */
  const conversations = new Map()
  return {
    /** @param {string} key @returns {AIConversation | null} */
    read (key) {
      const saved = conversations.get(key)
      return saved ? { ...saved } : null
    },
    /** @param {string} key @param {Partial<AIConversation>} [conversation] */
    write (key, { messages = [], modelId = '', chatId = '', incognito = false } = {}) {
      conversations.delete(key)
      if (messages.length === 0 && !modelId && !incognito) return
      conversations.set(key, { messages: messages.slice(-MAX_KEPT_MESSAGES), modelId, chatId, incognito })
      while (conversations.size > maxConversations) conversations.delete(conversations.keys().next().value)
    },
    clear () {
      conversations.clear()
    }
  }
}

// A hue for a site's letter, the same for the same site every time, as on
// the desktop.
export function aiSourceHue (host) {
  let hue = 0
  for (const character of String(host || '')) hue = (hue * 31 + character.codePointAt(0)) >>> 0
  return hue % 360
}

/** The sites among the sources whose icons have not been asked for yet. */
export function aiIconHosts (sources, known) {
  const out = []
  for (const source of Array.isArray(sources) ? sources : []) {
    const host = typeof source?.host === 'string' ? source.host : ''
    if (host && !known.has(host) && !out.includes(host)) out.push(host)
  }
  return out
}

/** DuckDuckGo Maps for a place, where a tap on a map opens it. */
export function aiMapLink (query) {
  const place = String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  return `https://duckduckgo.com/?q=${encodeURIComponent(place)}&iaxm=maps`
}

// Where on the earth a map is, as the backend found it with Nominatim, or
// null: a map saved before it said, or a place that could not be looked up.
function mapSpot (raw) {
  const lat = raw?.lat
  const lon = raw?.lon
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon, zoom: Number.isInteger(raw.zoom) && raw.zoom >= 1 && raw.zoom <= 19 ? raw.zoom : 14 }
}

/**
 * The maps apps built on OpenStreetMap that a tap on a map tries, in turn,
 * before DuckDuckGo Maps: links to the place in CoMaps, Organic Maps and
 * OsmAnd, as each one's own code reads them. CoMaps and Organic Maps share
 * one API (map?ll=lat,lon&n=name, ll before n); OsmAnd takes
 * osmandmaps://?lat=&lon=&z=&title= on iOS and an osmand.geo: geo URI on
 * Android. None for a map with no coordinates. os: Platform.OS.
 */
export function aiMapApps (map, os = 'ios') {
  const spot = mapSpot(map)
  if (!spot) return []
  const lat = spot.lat.toFixed(6)
  const lon = spot.lon.toFixed(6)
  const z = spot.zoom
  // The place as OpenStreetMap names it ("Hampi" of "Hampi, Hosapete
  // taluk, ..."), with no brackets: a geo URI's name sits in them. Any
  // other character goes encoded.
  const title = (String(map.name || '').split(',')[0].trim() || String(map.place || '')).replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  const name = encodeURIComponent(title)
  const api = `map?v=1&ll=${lat},${lon}${name ? `&n=${name}` : ''}&z=${z}`
  return [
    `cm://${api}`,
    `om://${api}`,
    os === 'android'
      ? `osmand.geo:${lat},${lon}?z=${z}${name ? `&q=${lat},${lon}(${name})` : ''}`
      : `osmandmaps://?lat=${lat}&lon=${lon}&z=${z}${name ? `&title=${name}` : ''}`
  ]
}

/**
 * A tap on a map: the place in the first of those apps that is on the
 * phone, else DuckDuckGo Maps. openApp(link) rejects when no app takes the
 * link (React Native's Linking.openURL: iOS opens it or says it could not,
 * Android starts it or finds no app), so no app needs to be listed ahead
 * and nothing asks first. Resolves with the link that opened.
 */
export async function openAIMap (map, { os = 'ios', openApp, openWeb }) {
  for (const link of aiMapApps(map, os)) {
    try {
      await openApp(link)
      return link
    } catch {}
  }
  const web = aiMapLink(map?.query)
  openWeb(web)
  return web
}

const DATA_PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]{16,400000}$/
const MAX_MAP_TILES = 6

/**
 * A map from the backend (backend/ai/maps.mjs), checked, or null. One whose
 * place could not be looked up or whose tiles did not come (failed) has no
 * tiles: the screen shows the place, which still opens with a tap, and
 * says the map did not load.
 */
export function shapeAIMap (raw) {
  if (!raw || typeof raw !== 'object') return null
  const query = cleanText(raw.query, 200)
  if (!query) return null
  const place = cleanText(raw.place, 200) || query
  const name = cleanText(raw.name, 300)
  const width = raw.width
  const height = raw.height
  const sized = Number.isInteger(width) && Number.isInteger(height) && width >= 64 && width <= 512 && height >= 64 && height <= 256
  const tiles = []
  for (const tile of sized && Array.isArray(raw.tiles) ? raw.tiles.slice(0, MAX_MAP_TILES) : []) {
    if (!tile || typeof tile.data !== 'string' || !DATA_PNG.test(tile.data)) continue
    if (!Number.isInteger(tile.left) || !Number.isInteger(tile.top) || Math.abs(tile.left) > 1024 || Math.abs(tile.top) > 1024) continue
    tiles.push({ left: tile.left, top: tile.top, data: tile.data })
  }
  const left = Number(raw.pin?.left)
  const top = Number(raw.pin?.top)
  const pinned = Number.isFinite(left) && Number.isFinite(top) && left >= 0 && top >= 0 && left <= width && top <= height
  // Where a maps app opens it, when the backend found the place.
  const spot = mapSpot(raw) || {}
  if (tiles.length === 0 || !pinned) {
    // Only what the backend said failed: anything else malformed is no map.
    if (raw.failed !== 'place' && raw.failed !== 'tiles') return null
    return { query, place, name, ...spot, width: 400, height: 200, pin: { left: 200, top: 100 }, tiles: [], failed: true }
  }
  return { query, place, name, ...spot, width, height, pin: { left, top }, tiles, failed: false }
}

/**
 * A map as a saved chat keeps it and gives it back (ai-chats.mjs): whole,
 * with its pictures, so a chat opened again shows it without asking
 * OpenStreetMap again; or, with place: true or when its pictures are gone,
 * its place alone, which still opens with a tap. null for none.
 */
export function savedAIMap (saved, { place = false } = {}) {
  const query = cleanText(saved?.query, 200)
  if (!query) return null
  const whole = place ? null : shapeAIMap(saved)
  if (whole && whole.tiles.length > 0) return whole
  return { query, place: cleanText(saved.place, 200) || query, name: cleanText(saved.name, 300), ...(mapSpot(saved) || {}), width: 400, height: 200, pin: { left: 200, top: 100 }, tiles: [], failed: false }
}

// An ask that depends on the person ("plan a hike trip", "recommend a
// laptop") gets one short question first, then an answer for what they
// said. AI Chat decides by the words, not the model, so a simple question
// is never met with a question, whatever the model's size: told always, a
// small model asked about a haiku too. The words and the line are PeerSky
// Desktop's (its AI Chat's start.js, asksFirst and ASK_FIRST). English
// only: in other words nothing is added.
const PERSONAL = new RegExp('^(?:(?:hey|hi|hello|ok|okay|please|pls|can you|could you|would you|i want you to|i need you to)[\\s,]+)*(?:' + [
  'plan (?:a|an|my|our|me a|us a|the) (?:[\\p{L}-]+ ){0,3}(?:trip|trips|hike|hikes|trek|vacation|holiday|holidays|weekend|day|night|evening|party|wedding|date|visit|workout|workouts|diet|meals?|menu|budget|route|journey|getaway|tour|honeymoon|picnic|outing|event|dinner|lunch|birthday|move|garden|schedule|routine)\\b',
  '(?:recommend|suggest)(?: me| us)? (?:a|an|some|a few|the best|good) (?!.*\\b(?:names?|titles?|ideas?|words?)\\b)',
  'help (?:me|us) (?:to )?(?:plan|pick|choose|decide|find|buy|get|pack|prepare|start)\\b',
  'what should (?:i|we) (?:cook|eat|make|wear|buy|read|watch|do|get|visit|see|learn|pack|bring|play|listen to|name)\\b',
  'where should (?:i|we) (?:go|eat|stay|travel|live|move|start)\\b',
  'which (?:[\\p{L}-]+ ){1,3}should (?:i|we)\\b',
  '(?:make|create|build|give|write)(?: me| us) an? (?:[\\p{L}-]+ )?(?:plan|schedule|routine|itinerary|budget|workout|diet|meal plan|reading list|packing list)\\b',
  '(?:find|pick|choose|book|order) (?:me|us) (?:a|an|some)\\b',
  '(?:plan|pick|choose|recommend|suggest|find|book|order|buy)\\b.{1,60} for (?:me|us)$'
].join('|') + ')', 'u')

/**
 * Whether a question is the person's own plan or choice with too little
 * said to answer it well, so the model asks one short question first.
 * Short asks only: one that already gives details ("... for two beginners
 * near Pune on Sunday") is answered, and so is one that names a place.
 */
export function aiNeedsDetails (question) {
  const text = String(question ?? '').normalize('NFKC').toLowerCase().replace(/[‘’`´]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '')
  if (!text || text.length > 120) return false
  // Details given: numbers, a price, or many words.
  if (/\d|[$€£₹¥]/.test(text) || text.split(' ').length > 10) return false
  // A place named: answered (with a map and the web), not asked about.
  // (Whole words are ruled out: "to go" is no place, "to Goa" is one.)
  if (/\b(?:in|near|around|to) (?!(?:start|get|be|do|go|make|learn|buy|eat|cook|read|watch|lose|gain|run|the|a|an|my|me|us|our)\b)[\p{L}]{3,}/u.test(text)) return false
  return PERSONAL.test(text)
}

// What the model is told for such an ask (the desktop's words), and for the
// turn after it, so it answers and does not ask again.
export const AI_ASK_FIRST = 'The person has not said what you need to know to answer this well. Reply with one short, friendly question asking for it (for example where they are, when, how many people, their budget, or their level or taste), and nothing else. Do not answer yet.'
export const AI_ANSWER_NOW = 'The person has answered your question. Give the answer for exactly those details now. Do not ask anything more.'

// What the model is told for a question asked in voice mode, where the
// answer is read aloud as it comes, and how long that answer may be: a
// spoken reply is a few sentences, and a long one kept the phone busy and
// the person waiting.
export const AI_VOICE = 'The person is talking with you out loud, and your answer is read to them by a voice. Answer in one to three short sentences of plain speech. No lists, headings, tables, code or links.'
export const AI_VOICE_MAX_TOKENS = 256

/**
 * What goes before a chat as its one system message: the note for voice
 * mode (voice), the note for a personal ask (ask: 'first' or 'answer'),
 * then what memory keeps. '' for none.
 */
export function aiSystemText ({ ask = '', memory = '', voice = false } = {}) {
  const note = ask === 'first' ? AI_ASK_FIRST : ask === 'answer' ? AI_ANSWER_NOW : ''
  return [voice === true ? AI_VOICE : '', note, String(memory || '').trim()].filter(Boolean).join('\n\n')
}

/**
 * The Thinking line, with the model that answers by name once it is
 * known: never Automatic, which is a way of picking one, not a model.
 */
export function aiThinkingLabel (model, { live = false } = {}) {
  const name = typeof model === 'string' ? model.trim() : ''
  if (!name) return live ? t('Thinking…') : t('Thinking')
  return live ? t('Thinking… · {model}', { model: name }) : t('Thinking · {model}', { model: name })
}

/**
 * What PeerSky answers when a text model is asked to make a picture or
 * audio, in place of sending it to the model, which would only pretend.
 */
export function describeAIGenerate () {
  return t('This model writes text. It can\'t make pictures or audio. Settings > Local AI lists the models this phone can run.')
}

// What a new chat offers to ask, four at a time, as the desktop's start
// screen does. Things anyone might ask, answered by a small model too.
export const AI_SUGGESTIONS = Object.freeze([
  { title: msg('Explain it simply'), prompt: msg('Explain how public-key encryption works, in simple words.') },
  { title: msg('Peer to peer, explained'), prompt: msg('What is peer-to-peer networking, and how is it different from using a server?') },
  { title: msg('Write an email'), prompt: msg('Help me write a short, friendly email asking to move a meeting to next week.') },
  { title: msg('Plan dinners'), prompt: msg('Plan five simple vegetarian dinners for a week, with one shopping list.') },
  { title: msg('Make a study plan'), prompt: msg('Make a two-week study plan to learn the basics of Python.') },
  { title: msg('Name ideas'), prompt: msg('Suggest ten names for a small community library.') },
  { title: msg('Translate a phrase'), prompt: msg('Translate "Where is the train station?" into Spanish, French and Japanese.') },
  { title: msg('Pack for a hike'), prompt: msg('Make a packing checklist for a three-day hiking trip.') },
  { title: msg('Write a haiku'), prompt: msg('Write a haiku about the first snow of winter.') },
  { title: msg('Turn notes into a table'), prompt: msg('Turn this into a table: Alice 30 Paris, Bob 25 Berlin, Chen 35 Tokyo.') },
  { title: msg('Kinder words'), prompt: msg('Rewrite this to sound kinder: "You missed the deadline again."') },
  { title: msg('Write a function'), prompt: msg('Write a JavaScript function that removes duplicate items from an array, and explain it.') },
  // Personal asks: the model asks what it needs first (ask), in any language.
  { title: msg('Plan a trip'), prompt: msg('Plan a weekend trip for me.'), ask: true },
  { title: msg('Pick a gift'), prompt: msg('Help me pick a gift.'), ask: true },
  { title: msg('Start working out'), prompt: msg('Make me a workout plan.'), ask: true }
])

/** count different suggestions at random, in the language picked. */
export function pickAISuggestions (count = 4, random = Math.random, pool = AI_SUGGESTIONS) {
  const list = pool.slice()
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const swap = list[i]
    list[i] = list[j]
    list[j] = swap
  }
  return list.slice(0, count).map((item) => ({ title: tKey(item.title), prompt: tKey(item.prompt), ask: item.ask === true }))
}

/** The new chat's title: what it is for, as on the desktop. */
export function aiStartTitle ({ incognito = false, web = false } = {}) {
  if (incognito) return t('Incognito chat')
  return web ? t('Search or chat') : t('Ask anything')
}

/**
 * Where chats go, in a line or two, true for how AI Chat is set up now.
 * With web search on, it says what goes to DuckDuckGo, and that a VPN app
 * hides the phone's IP address.
 */
export function aiTrustLine ({ incognito = false, web = false, publicMesh = false } = {}) {
  const lines = [incognito ? t('Nothing in this chat is saved, and memory is neither read nor written.') : t('Chats stay on your devices.')]
  if (publicMesh) lines.push(t('The public mesh is on, so questions may go to other people\'s devices.'))
  if (web) lines.push(t('Web search asks DuckDuckGo and reads the pages it finds. A VPN app hides your IP address from them.'))
  return lines.join(' ')
}
