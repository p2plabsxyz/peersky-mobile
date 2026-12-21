// The AI app's conversation as plain logic: what a chat sends, and how each
// long poll moves an answer on. Kept apart from the screen so it can be
// tested. The history lives in memory only, for as long as the app runs.
import { msg, t, tKey, tp } from '../i18n/i18n.mjs'
import { splitThink } from './thinking.mjs'
import { textTokens } from './attachments.mjs'
import { repeatCut } from './repeat.mjs'
import { SITE_RULES, asksForSite } from './site.mjs'
import { asksNearby } from '../../backend/ai/nearby.mjs'
import { aiAnswerModelName, aiNoRouteReason, aiRouteModelName, cleanCode, cleanText, describeAIWait, isAIStopCode, shapeAIRecovered, shapeAISplit, shapeAIWaiting } from '../settings/ai-state.mjs'

// The longest a read waits for more of an answer. The backend caps it here.
export const AI_READ_WAIT_MS = 10000
// An answer on its way is read again this long after a read that brought
// words: about 30 times a second. Read as fast as the phone can, every few
// words were a read, a redraw of the screen and a layout of the answer,
// more than a hundred a second, which kept a processor core busy for as
// long as the answer came. The words wait in the backend meanwhile.
export const AI_READ_PACE_MS = 33
// After a read that brought nothing though it returned (a step of the web
// search, a wait told of): not again at once.
export const AI_READ_IDLE_MS = 250

/** How long the screen waits before it reads an answer again, after a read. */
export function aiReadPause ({ progressed = false, done = false } = {}) {
  if (done) return 0
  return progressed ? AI_READ_PACE_MS : AI_READ_IDLE_MS
}
// A long question or a pasted page fits; a whole book does not.
export const AI_MAX_PROMPT_CHARS = 32000
// What one chat request carries of the conversation: the newest messages
// that fit, so a long chat keeps going instead of failing. The phone does not
// know the model's context, so this stays near what a small one takes
// (about 4000 tokens of English), with room left for the answer. Tokens are
// counted from UTF-8 bytes as the desktop counts them (attachments.mjs): a
// chat in Marathi, Chinese or emoji takes more tokens than its characters
// say, and 16,000 of them were more than the model reads at once.
export const AI_MAX_REQUEST_MESSAGES = 40
export const AI_MAX_REQUEST_CHARS = 16000
export const AI_MAX_REQUEST_TOKENS = 4600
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
// they come, then 'done' (with how it ended: 'stop', 'length' at the
// model's limit, or 'repeat' when it was stopped for writing the same thing
// over and over), 'stopped' or 'error' (with the backend's code, and its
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

// A picture AI Chat made, in its chat's turns and in memory, as PeerSky
// Desktop keeps it: "Picture: a cat in the snow".
export const AI_PICTURE_WORDS = 'Picture: '

/**
 * An answer's words as the chat's turns and memory have them. A picture AI
 * Chat made has none on screen: it is the words it was made from, so a
 * model knows of it ("what did you just draw?").
 */
export function aiAnswerWords (message) {
  const content = typeof message?.content === 'string' ? message.content : ''
  const prompt = message?.role === 'assistant' && typeof message.picture?.prompt === 'string' ? message.picture.prompt.trim() : ''
  return !content.trim() && prompt ? AI_PICTURE_WORDS + prompt : content
}

// What the next answer answers: the person's messages since the last answer
// with words. A question whose answer never came is asked with the next one.
export function aiQuestionOf (history) {
  const list = Array.isArray(history) ? history : []
  const asked = []
  for (let i = list.length - 1; i >= 0; i--) {
    const message = list[i]
    if (message?.role === 'assistant' && aiAnswerWords(message).trim()) break
    if (message?.role === 'user' && typeof message.content === 'string' && message.content.trim()) asked.unshift(message.content)
  }
  return asked.join('\n\n')
}

// A chat's exchanges as memory keeps them: each answer with words, its index
// (at), what it answered (aiQuestionOf) and its model.
export function aiExchanges (messages) {
  const list = Array.isArray(messages) ? messages : []
  const out = []
  list.forEach((message, at) => {
    if (message?.role !== 'assistant' || message.status !== 'done' || list[at - 1]?.role !== 'user') return
    const answer = aiAnswerWords(message)
    const prompt = aiQuestionOf(list.slice(0, at))
    const model = message.picture ? message.picture.model : message.model
    if (answer.trim() && prompt) out.push({ at, prompt, answer, model: typeof model === 'string' ? model : '' })
  })
  return out
}

// The messages a chat sends. Answers that never came are left out and their
// questions join the next one, as templates want turns to alternate. The newest
// that fit go, the question asked always, and pictures as their words.
export function buildAIChatMessages (messages, {
  maxMessages = AI_MAX_REQUEST_MESSAGES,
  maxChars = AI_MAX_REQUEST_CHARS,
  maxTokens = AI_MAX_REQUEST_TOKENS,
  maxBytes = AI_MAX_REQUEST_BYTES,
  answerTokens = 0
} = {}) {
  // An answer longer than most (a site's) takes its extra room from the chat.
  const room = maxTokens - Math.max(0, answerTokens - 2048)
  const turns = []
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'user' && message?.role !== 'assistant') continue
    const content = aiAnswerWords(message)
    if (!content.trim()) continue
    const last = turns[turns.length - 1]
    // Two questions in a row: the first had no answer, and is asked with
    // the second.
    if (last?.role === 'user' && message.role === 'user') turns[turns.length - 1] = { role: 'user', content: `${last.content}\n\n${content}` }
    else if (last?.role === message.role) turns[turns.length - 1] = { role: message.role, content }
    else turns.push({ role: message.role, content })
  }

  const out = []
  let chars = 0
  let tokens = 0
  let bytes = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    if (out.length >= maxMessages) break
    const size = turns[i].content.length
    const need = textTokens(turns[i].content)
    const weight = jsonByteLength(turns[i].content) + MESSAGE_BYTES
    if (out.length > 0 && (chars + size > maxChars || tokens + need > room || bytes + weight > maxBytes)) break
    out.push(turns[i])
    chars += size
    tokens += need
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
 * `left`: the person left PeerSky while it came, so an answer cut off for
 * that is stopped, as Stop leaves it, not failed (isAIStopCode).
 */
export function applyAIChatRead (message, reply, from = 0, { left = false } = {}) {
  const failed = reply?.ok === false
  const text = !failed && typeof reply?.text === 'string' ? reply.text : ''
  const reasoning = !failed && typeof reply?.reasoning === 'string' ? reply.reasoning : ''
  const next = !failed && Number.isSafeInteger(reply?.next) && reply.next >= from ? reply.next : from
  const errorCode = failed
    ? cleanCode(reply?.code) || 'FAILED'
    : reply?.error && typeof reply.error === 'object' ? answerErrorCode(reply.error.code) : ''
  const done = failed || errorCode !== '' || reply?.done === true

  let content = (message.content + text).slice(0, MAX_ANSWER_CHARS)
  let thought = (message.reasoning + reasoning).slice(0, MAX_ANSWER_CHARS)
  // The mesh sends thinking apart. A device on an older PeerSky may send it
  // inside the answer, with no opening tag when the model's prompt opened
  // the block (DeepSeek R1). The answer that is kept, shown and read aloud
  // once it is over has none of it: it goes with the thinking.
  if (done && /<\/?think>/i.test(content)) {
    const parts = splitThink(content)
    content = parts.answer
    thought = [thought, parts.thought].filter(Boolean).join('\n').slice(0, MAX_ANSWER_CHARS)
  }
  const route = reply?.route && typeof reply.route === 'object' && !failed ? reply.route : message.route
  // Automatic says in the route which model it picked.
  const model = aiRouteModelName(route) || message.model || ''
  const recovered = !failed && Array.isArray(reply?.recovered) ? shapeAIRecovered(reply.recovered) : (message.recovered || [])
  // A split: the layers each device ran, kept with the chat.
  const routed = shapeAISplit(route)
  const split = routed.length > 0 ? routed : (message.split || [])
  const search = (!failed && shapeAISearch(reply?.search)) || message.search || null
  const searchMoved = (search?.version || 0) !== (message.search?.version || 0)

  let status = message.status
  let error = ''
  let reason = ''
  let finish = ''
  // Why it waits before it starts, while it does: which device, and why.
  let waiting = null
  // The devices a wait ended on, and why: short of memory, say.
  let detail = null
  if (done && errorCode) {
    status = isAIStopCode(errorCode, { left }) ? 'stopped' : 'error'
    error = status === 'error' ? errorCode : ''
    reason = status === 'error' && failed ? cleanReason(aiNoRouteReason(reply)) : ''
    const ended = !failed && reply?.error && typeof reply.error === 'object' ? reply.error : null
    const why = cleanReason(ended?.why)
    const device = (Array.isArray(ended?.devices) ? ended.devices : []).slice(0, 8).map((name) => cleanText(name, 64)).filter(Boolean).join(t(', '))
    if (status === 'error' && why && device) detail = { why, device }
  } else if (done) {
    status = 'done'
    finish = cleanReason(reply?.finish)
  } else if (content || thought) {
    status = 'streaming'
    // A device gone quiet in the middle of an answer: its words stay, and
    // the line under them says it is still trying.
    const quiet = shapeAIWaiting(reply?.waiting)
    if (quiet?.reason === 'silent') waiting = quiet
  } else {
    waiting = shapeAIWaiting(reply?.waiting)
  }

  return {
    message: { ...message, content, reasoning: thought, route, model, recovered, split, status, error, reason, finish, search, waiting, ...detail },
    next,
    done,
    // Nothing new and not over: the long poll ran out, or the backend
    // answered at once. The loop waits a little before the next read.
    progressed: done || next !== from || text !== '' || reasoning !== '' || searchMoved
  }
}

// How much more of an answer comes before it is looked at again for a loop.
export const AI_REPEAT_CHECK_CHARS = 24

/**
 * An answer that keeps writing the same thing over and over (repeat.mjs),
 * stopped after the first copy: its words cut there, or its thinking while
 * it has no words yet, and done with finish 'repeat', which says so under
 * it. Once words have come, only they are looked at. null while it does
 * not loop.
 */
export function stopAIRepeat (message) {
  const content = typeof message?.content === 'string' ? message.content : ''
  const reasoning = typeof message?.reasoning === 'string' ? message.reasoning : ''
  const inAnswer = repeatCut(content)
  const inThought = !inAnswer && !content ? repeatCut(reasoning) : null
  if (!inAnswer && !inThought) return null
  let kept = inAnswer ? content.slice(0, inAnswer.at).trimEnd() : content
  let thought = inThought ? reasoning.slice(0, inThought.at).trimEnd() : reasoning
  // Thinking sent inside the answer (an older PeerSky) goes with the
  // thinking, as at the end of any answer.
  if (/<\/?think>/i.test(kept)) {
    const parts = splitThink(kept)
    kept = parts.answer
    thought = [thought, parts.thought].filter(Boolean).join('\n').slice(0, MAX_ANSWER_CHARS)
  }
  return { ...message, content: kept, reasoning: thought, status: 'done', finish: 'repeat', waiting: null }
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
    version: Number.isSafeInteger(raw.version) && raw.version > 0 ? raw.version : 0,
    // Not searched with the globe off, though the answer may be out of date.
    ...(raw.stale === true && raw.searched !== true ? { stale: true } : {}),
    // Searched for places around the person, who has not said where they are.
    ...(raw.where === true && raw.searched === true ? { where: true } : {})
  }
}

/**
 * The line an answer shows while the web search runs, or '': the search
 * words being written, the words searched for, then the site of the first
 * page read and how many more.
 */
export function describeAISearchStep (search) {
  switch (search?.step) {
    case 'queries':
      return t('Deciding what to search for')
    case 'searching':
    case 'searched': {
      const query = aiStatusWords(search.queries?.[0])
      return query ? t('Searching the web for “{query}”', { query }) : t('Searching the web')
    }
    case 'reading': {
      const sources = Array.isArray(search.sources) ? search.sources : []
      const site = sources[0]?.host || ''
      if (!site) return t('Reading the pages')
      const more = sources.length - 1
      return more > 0
        ? tp({ one: 'Reading {site} and {count} more page', other: 'Reading {site} and {count} more pages' }, more, { site })
        : t('Reading {site}', { site })
    }
    default:
      return ''
  }
}

// The most of the person's own words a status line shows.
const STATUS_CHARS = 24
// And of a file's name, which keeps its end.
const FILE_CHARS = 28

/**
 * A short piece of what the person typed or said, for a status line: its
 * first line or sentence, cut at a word to at most max characters, with "…"
 * where it was cut, and without quote marks of its own, since the line puts
 * it in quotes. Nothing but those words: never a file, a page or memory.
 */
export function aiStatusWords (text, max = STATUS_CHARS) {
  let value = cleanText(String(text ?? '').split('\n').find((line) => line.trim()) || '', 400)
  value = value.replace(/["“”„«»「」『』]/g, '').replace(/\s+/g, ' ').trim()
  // The first sentence, when there are more.
  const end = value.search(/[.!?;。！？](?:\s|$)/u)
  if (end > 0) value = value.slice(0, end)
  value = value.replace(/^[\s'‘’,:-]+|[\s'‘’,:-]+$/g, '')
  const characters = Array.from(value)
  if (characters.length <= max) return value
  // Cut where a word ends: at max when the next character starts no word.
  const head = characters.slice(0, max).join('')
  const space = /[\s,;:)]/.test(characters[max]) ? head.length : head.lastIndexOf(' ')
  return (space > max / 2 ? head.slice(0, space) : head).replace(/[\s,;:-]+$/, '') + '…'
}

/**
 * What an answer is doing before its words come, as AIChatScreen notes it
 * on the answer at each step of its way (ask): { kind, topic, ... }, the
 * topic being aiStatusWords of the question.
 *   devices: asking the person's other devices what they remember
 *   remember: reading memory for a question about the past (about: the
 *     words it is about, from ai-memory.mjs aiMemoryAbout)
 *   pictures / files: the model reading what came with the question
 *   think: the model working on the question
 */
export function describeAIStep (step) {
  switch (step?.kind) {
    case 'devices':
      return t('Asking your other devices what they remember')
    case 'remember': {
      const about = (Array.isArray(step.about) ? step.about : []).map((word) => cleanText(word, 30)).filter(Boolean).slice(0, 2)
      if (about.length === 0) return t('Remembering what you said')
      const topic = about.length === 2 ? t('{first} and {second}', { first: about[0], second: about[1] }) : about[0]
      return t('Remembering what you said about {topic}', { topic })
    }
    case 'pictures':
      return step.count > 1 ? tp({ one: 'Looking at your {count} picture', other: 'Looking at your {count} pictures' }, step.count) : t('Looking at your picture')
    case 'files':
      return step.count > 1 || !step.name ? tp({ one: 'Reading your {count} file', other: 'Reading your {count} files' }, Math.max(1, step.count || 0)) : t('Reading {name}', { name: step.name })
    case 'link':
      // The first link of the question, as aiLinkLabel shows it.
      return t('Reading {name}', { name: cleanText(step.name, 60) })
    default:
      return aiThinkingLabel(step?.topic, { live: true })
  }
}

// --- Links in a question ---
//
// "Summarize https://..." is answered from that page: the backend reads it
// on this phone (backend/ai/links.mjs), a PDF with the phone's own reader,
// and the answer comes from what it says, with the page as its source, in
// place of a web search for the question's words. As on PeerSky Desktop.

export const AI_MAX_LINKS = 3
const LINK_ENDINGS = 'com|org|net|io|dev|app|ai|co|xyz|edu|gov|info|me|tv|uk|de|fr|jp|in|ca|au|nl|es|it|ru|br|ch|se|no|news|blog|shop|site|online|tech|wiki|so|sh|gg|eu|us'
const LINK = new RegExp(String.raw`(?<![\p{L}\p{N}@/.-])(?:[a-z][a-z0-9+.-]{1,15}:\/\/[^\s<>"'\x60]+|www\.[^\s<>"'\x60]+|[a-z0-9][a-z0-9-]{0,62}(?:\.[a-z0-9-]{1,63})*\.(?:${LINK_ENDINGS})\/[^\s<>"'\x60]*)`, 'giu')

function trimLinkEnd (raw) {
  let s = raw
  for (;;) {
    const last = s.at(-1)
    if (!last) return s
    if ('.,;:!?\'"»”’…'.includes(last)) { s = s.slice(0, -1); continue }
    const open = { ')': '(', ']': '[', '}': '{', '>': '<' }[last]
    if (open && s.split(open).length < s.split(last).length) { s = s.slice(0, -1); continue }
    return s
  }
}

/**
 * The links in a message as written, at most AI_MAX_LINKS: an address with
 * a scheme, one that starts with www., or a site and a path. The backend
 * finds them again and decides which are read.
 */
export function aiLinksIn (text) {
  const out = []
  for (const match of String(text ?? '').slice(0, 8000).matchAll(LINK)) {
    const raw = trimLinkEnd(match[0])
    if (!raw || out.includes(raw)) continue
    out.push(raw)
    if (out.length === AI_MAX_LINKS) break
  }
  return out
}

/** A link as a person reads it: the site and its path, cut to max. */
export function aiLinkLabel (value, max = 40) {
  const text = String(value ?? '')
  let url
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text)
  } catch {
    return cleanText(text, max)
  }
  let path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')
  try { path = decodeURIComponent(path) } catch {}
  const site = /^https?:$/.test(url.protocol) ? url.hostname.replace(/^www\./i, '') : `${url.protocol}//${url.hostname}`
  const label = cleanText(site + path, 400)
  return label.length > max ? label.slice(0, max - 1) + '…' : label
}

/** Why a link was not read, in a few words. */
export function describeAILinkProblem (why) {
  switch (why) {
    case 'not-found': return t('the page was not found')
    case 'refused':
    case 'busy':
    case 'status': return t('the site answered with an error')
    case 'too-big': return t('it is too big to read')
    case 'not-text':
    case 'empty':
    case 'pdf-scan': return t('it has no text AI Chat can read')
    case 'blocked': return t('AI Chat opens only public web pages')
    case 'scheme': return t('AI Chat reads only http and https links')
    case 'pdf':
    case 'pdf-locked': return t('the PDF could not be read')
    default: return t('the site could not be reached')
  }
}

/**
 * The links of a question that could not be read, one line each: AI
 * Chat's own answer when none could be, so nothing is made up about a page
 * no model saw, and a note under the answer when some could.
 */
export function describeAIUnreadLinks (unread) {
  return (Array.isArray(unread) ? unread : []).slice(0, AI_MAX_LINKS)
    .filter((item) => typeof item?.url === 'string')
    .map((item) => t("Couldn't read {link}: {why}.", { link: aiLinkLabel(item.url), why: describeAILinkProblem(item.why) }))
    .join('\n')
}

/**
 * What the backend's read of the links gives, held to what the app uses:
 * { url, ok, kind: 'text', title, text } | { url, ok, kind: 'pdf', title,
 * file } | { url, ok: false, why }.
 */
export function shapeAILinkReads (raw) {
  const out = []
  for (const item of Array.isArray(raw) ? raw.slice(0, AI_MAX_LINKS) : []) {
    const url = aiSourceUrl(item?.url)
    if (!url) {
      if (typeof item?.url === 'string' && item.ok === false) out.push({ url: item.url.slice(0, 2048), ok: false, why: typeof item.why === 'string' ? item.why.slice(0, 20) : '' })
      continue
    }
    const title = cleanText(item.title, 300)
    if (item.ok !== true) out.push({ url, ok: false, why: typeof item.why === 'string' ? item.why.slice(0, 20) : '' })
    else if (item.kind === 'pdf' && typeof item.file === 'string' && /^[0-9a-f]{32}\.pdf$/.test(item.file)) out.push({ url, ok: true, kind: 'pdf', title, file: item.file })
    else if (item.kind === 'text' && typeof item.text === 'string' && item.text.trim()) out.push({ url, ok: true, kind: 'text', title, text: item.text.slice(0, 24000) })
    else out.push({ url, ok: false, why: 'empty' })
  }
  return out
}

/**
 * The one line an answer shows while it waits for its first words, for the
 * step it is on: a wait on a device (describeAIWait), the web search, or
 * what it does itself (describeAIStep). The same line in voice mode.
 */
export function describeAIStatus (message) {
  const waiting = describeAIWait(message?.waiting, { model: message?.model })
  if (waiting) return waiting
  const searching = describeAISearchStep(message?.search)
  if (searching) return searching
  return describeAIStep(message?.step)
}

/**
 * Voice mode's line while an answer is on its way, or '' once there is
 * nothing to say past its own state: the step while it waits, the thinking
 * while the model thinks aloud, and Writing the answer once the words come,
 * until they are said.
 */
export function describeAIVoiceStatus (message) {
  if (message?.status === 'waiting') return describeAIStatus(message)
  if (message?.status !== 'streaming') return ''
  if (message.content) return t('Writing the answer')
  return aiThinkingLabel(message.step?.topic, { live: true })
}

/**
 * A file name for a status line: on one line, cut to 28 characters, keeping
 * its end ("report-2026…final.pdf" is still a PDF).
 */
export function aiStatusFileName (name) {
  const value = Array.from(cleanText(String(name ?? ''), 200))
  if (value.length <= FILE_CHARS) return value.join('')
  return value.slice(0, 16).join('') + '…' + value.slice(-11).join('')
}

/**
 * The line under an answer: why it has no sources, when the search found
 * none, or for places around the person, the ask for where they are. Or ''.
 */
export function describeAISearchNote (search) {
  if (!search || (search.step !== 'answering' && search.step !== 'done')) return ''
  // "A pizza place near me": the phone does not know where the person is,
  // and a small model seldom asks. The reply that names a place is searched
  // for it (backend/ai/search.mjs nearbyAsk).
  if (search.where === true && search.searched === true) return t('Say which city or area you are in to see places near you.')
  if (search.sources.length > 0) return ''
  // Who someone is, what something is, how it stands now: with the globe off
  // the model answers alone, from what it learned.
  if (search.stale === true && search.searched !== true) return t('This answer is from the model alone, so it may be out of date. Turn on the globe to search the web for questions like this.')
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

/**
 * An answer that failed before it was asked for, with the backend's code,
 * and the device that has a model but lends nothing now, when that is why.
 * @param {any[]} messages
 * @param {string} id
 * @param {unknown} code
 * @param {unknown} [reason]
 * @param {Record<string, any> | null} [detail]
 */
export function failAIAnswer (messages, id, code, reason, detail = null) {
  // A device that has a model but lends nothing now, and why: from the reply.
  const device = typeof detail?.device === 'string' ? detail.device.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 64) : '' // eslint-disable-line no-control-regex
  const why = cleanReason(detail?.why)
  return messages.map((message) => message.id === id
    ? { ...message, status: 'error', error: cleanCode(code) || 'FAILED', reason: cleanReason(reason), ...(device && { device }), ...(why && { why }) }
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
    // A tab that closed.
    /** @param {string} key */
    forget (key) {
      conversations.delete(key)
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

// Maps that open a place privately, which a link in an answer may keep.
const OPEN_MAPS = /(?:^|\.)(?:duckduckgo\.com|openstreetmap\.org|osm\.org)$/i
// The place in a maps link: in its query, or in its path as /place/NAME,
// /search/NAME or /dir/FROM/TO. Coordinates alone are no place to search.
const MAPS_QUERY_KEYS = ['q', 'query', 'destination', 'daddr', 'address', 'where1', 'text']
function mapsPlace (url) {
  const clean = (value) => {
    let text = String(value || '')
    try { text = decodeURIComponent(text.replace(/\+/g, ' ')) } catch {}
    text = text.replace(/\s+/g, ' ').trim().slice(0, 200)
    return /^[@\d\s.,+-]*$/.test(text) ? '' : text
  }
  for (const key of MAPS_QUERY_KEYS) {
    const value = clean(url.searchParams.get(key))
    if (value) {
      const from = key === 'daddr' ? clean(url.searchParams.get('saddr')) : ''
      return from ? `${from} to ${value}` : value
    }
  }
  const parts = url.pathname.split('/').filter(Boolean)
  const at = parts.findIndex((part) => /^(?:place|search|dir)$/i.test(part))
  if (at < 0) return ''
  const names = parts.slice(at + 1).map(clean).filter((part) => part && !part.startsWith('@') && !/^data=/.test(part))
  if (/^dir$/i.test(parts[at])) return names.length >= 2 ? `${names[0]} to ${names[1]}` : names[0] || ''
  return names[0] || ''
}

/**
 * A link in an answer to a maps service other than DuckDuckGo Maps or
 * OpenStreetMap, as DuckDuckGo Maps for the same place: { href, maps }, or
 * null for any other link. Told by the address alone: a host that starts
 * with "maps.", or a path that starts with /maps and names a place. label:
 * the link's own words, a place when the address names none.
 */
export function aiPrivateMapLink (href, label = '') {
  let url
  try {
    url = new URL(String(href || ''))
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase()
  if (OPEN_MAPS.test(host)) return null
  const mapsHost = host.startsWith('maps.')
  if (!mapsHost && !/^\/maps(?:\/|$)/i.test(url.pathname)) return null
  const words = String(label || '').replace(/\s+/g, ' ').trim()
  const named = words && !/^https?:/i.test(words) && !/\bmaps?\b/i.test(words) ? words.slice(0, 200) : ''
  // A path with /maps that names no place may be a site's own map page.
  const place = mapsPlace(url) || (mapsHost ? named : '')
  if (!place && !mapsHost) return null
  return { href: aiMapLink(place || 'map'), maps: true }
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
 * near Pune on Sunday") is answered, and so is one that names a place, or
 * asks for places around the person ("find me a cafe near me"): that is
 * searched at once, and its answer asks where they are when the chat has
 * not said (backend/ai/nearby.mjs).
 */
export function aiNeedsDetails (question) {
  const text = String(question ?? '').normalize('NFKC').toLowerCase().replace(/[‘’`´]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '')
  if (!text || text.length > 120 || asksNearby(text)) return false
  // Details given: numbers, a price, or many words.
  if (/\d|[$€£₹¥]/.test(text) || text.split(' ').length > 10) return false
  // A place named: answered (with a map and the web), not asked about.
  // (Whole words are ruled out: "to go" is no place, "to Goa" is one.)
  if (/\b(?:in|near|around|to) (?!(?:start|get|be|do|go|make|learn|buy|eat|cook|read|watch|lose|gain|run|the|a|an|my|me|us|our)\b)[\p{L}]{3,}/u.test(text)) return false
  return PERSONAL.test(text)
}

// How AI Chat answers, first in its system message, word for word as PeerSky
// Desktop has it: no hedged openers or restated questions, typos read as meant.
export const AI_ANSWER_RULES = Object.freeze([
  'People type fast: read typos, missing words and slang as what they meant, and answer that without correcting or commenting on how they wrote it.',
  'Answer every message they sent since your last answer.',
  'Start with the answer itself, in a full sentence, with no preamble.',
  'Be direct and confident where the facts support it. Never open with a hedge such as "I\'m not sure", "It seems" or "I think".',
  'When something is really uncertain, say exactly what, in a few words, after the answer.',
  'Ask a short question instead of answering only when the message could mean two things that need different answers. Otherwise never end with a question or an offer.',
  'Fit the length to the question: brief for a simple one, steps or detail when it needs them.',
  'Never make up facts, links or numbers.'
])
const AI_ABOUT = "You are PeerSky's AI assistant, in PeerSky, a local-first, peer-to-peer browser made by P2P Labs. Never help with harmful, illegal or privacy-violating activities."
const asList = (rules) => rules.map((rule) => `- ${rule}`).join('\n')
export const AI_PRINCIPLES = `${AI_ABOUT}\n\n${asList(AI_ANSWER_RULES)}`
// Asking first (AI_ASK_FIRST), only how to read the message: the rest is
// for an answer.
export const AI_READ_FOR_MEANING = `${AI_ABOUT}\n\n${asList(AI_ANSWER_RULES.slice(0, 1))}`

// What the model is told for such an ask (the desktop's words), and for the
// turn after it, so it answers and does not ask again.
export const AI_ASK_FIRST = 'The person has not said what you need to know to answer this well. Reply with one short, friendly question asking for it (for example where they are, when, how many people, their budget, or their level or taste), and nothing else. Do not answer yet.'
export const AI_ANSWER_NOW = 'The person has answered your question. Give the answer for exactly those details now. Do not ask anything more.'

// What the model is told for a question asked in voice mode, where the
// answer is read aloud as it comes, and how long that answer may be: a
// spoken reply is a few sentences, and a long one kept the phone busy and
// the person waiting. PeerSky Desktop's words. Links are allowed: told
// none, a model asked for a link said it could not find one. A link shows
// on the voice screen to tap, and is never read out (speech-text.mjs).
export const AI_VOICE = 'The person is talking with you out loud, and your answer is read to them by a voice. Answer in one to three short sentences of plain speech. No lists, headings, tables or code.'
export const AI_VOICE_MAX_TOKENS = 256

// The services an answer points to (PeerSky's rule, in PeerSky Desktop's
// words too): private, open ones and PeerSky's own apps, never big tech's.
// Said after the question, as a note on the answer (aiAnswerNote): in the
// system text Qwen3.5 0.8B named what the web results named, and a long
// system text made it answer a searched question with "[1]" alone. Only
// what to name: told what not to name, it named exactly that.
export const AI_MAPS_NOTE = 'For maps, places and directions, recommend DuckDuckGo Maps.'
export const AI_SERVICES_NOTE = "Recommend private, open services: DuckDuckGo for search, DuckDuckGo Maps for maps, and PeerSky's own apps where they fit (P2PMD for notes, PeerChat for chat, Hyperdrive for files, PeerTunes for music)."

// What is true about privacy, for a question about it, as PRIVACY.md
// says it. A small model said it shares nothing "without your consent", as
// if there were something to share. Only what is true: told what not to
// say, it said it.
export const AI_PRIVACY = "Facts for questions about privacy and security: P2P Labs, who make PeerSky, have no accounts, no analytics and no servers of their own, so nothing is collected and there is nothing to share or sell. Chats, memory, notes and models stay on the person's own devices, and the AI runs on them: this phone, or their other devices in their AI mesh, connected directly and encrypted. When two of their devices can't reach each other directly, a computer of theirs passes the chat along, still encrypted, and can't read it. With web search on, the question and its search words go to DuckDuckGo, the pages it finds are opened, and a place name goes to OpenStreetMap for a map. A VPN app hides the person's IP address from them."
export const AI_PRIVACY_PUBLIC = 'The public mesh is on, so when their own devices cannot answer, a question may go to other people\'s devices. A question with their files, pictures, notes or memory stays on their own devices.'

// What the model is told when asked to do something in the browser ("open
// P2PMD"): it can't, says so, and gives the steps with links that open the
// app in PeerSky (internal-apps-registry.mjs). Settings has no address on
// the phone, so its steps are words.
export const AI_ACTIONS = "You can't press buttons, open apps or change settings. When asked to, say so in one short sentence, then give the steps with the app's link: [P2PMD](peersky://p2p/p2pmd/), [PeerChat](peersky://p2p/peerchat/), [Hyperdrive](peersky://p2p/hyperdrive/), [PeerTunes](peersky://p2p/peertunes/) or [AI Chat](peersky://p2p/ai-chat/). For settings, the steps are: tap the menu button at the bottom of the screen, then Settings."
// The voice note for such an ask: steps, each with its app's link.
export const AI_VOICE_ACTIONS = 'The person is talking with you out loud, and your answer is read to them by a voice. Answer in plain speech, with no headings, tables or code.'

// Questions where an answer names a service: maps, places and directions,
// and asks for an app, a site or a tool. A small model follows the note
// whatever was asked, so each is told apart from the same words in another
// sense: "distance from the Sun" once put DuckDuckGo Maps in a table of
// planets, and "what tools did Stone Age people use?" got PeerSky's apps.
// A place missed costs little: a link to another maps service still opens
// DuckDuckGo Maps (aiPrivateMapLink).
const GOES = '(?:get|go|travel|drive|walk|cycle|bike|fly|commute)'
const SOMEWHERE = '(?:to|from|there|home|around|across)'
const MAPS_ASK = new RegExp('\\b(?:' + [
  // A map to look at.
  'maps? (?:of|for|to|from|around|near)',
  '(?:on|in) (?:a|the) map',
  '(?:street|road|trail|city|town|world|country|offline|transit|subway|metro|bus|train|hiking|bike|tourist|satellite|terrain) maps?',
  // The way somewhere.
  'directions (?:to|from)',
  '(?:driving|walking|cycling|transit|bus|train|get|need|give me) directions',
  'routes? (?:to|from|between)',
  '(?:best|fastest|quickest|shortest|cheapest|easiest|safest|scenic) route',
  'navigat(?:e|ion) (?:me )?(?:to|from|home)',
  `how (?:do|can|should|would|could) (?:i|we|you) ${GOES} ${SOMEWHERE}`,
  `how to ${GOES} ${SOMEWHERE}`,
  `${GOES} from \\S.{0,60}? to \\S`,
  `way (?:to ${GOES} ${SOMEWHERE}|from \\S.{0,60}? to \\S)`,
  '(?:how (?:do|can|should) (?:i|we)|how to|way to) reach (?!my\\b|your\\b|our\\b|out\\b|an?\\b|more\\b|people\\b|customers?\\b|someone\\b|them\\b|goals?\\b)',
  'how far (?:is|are|away)',
  'distance (?:from|between|to)',
  // What is around.
  'near (?:me|here|us|my (?:home|house|place|hotel|office))',
  'nearby',
  'nearest (?!\\d|ten|tens|hundred|thousand|whole|integer|dollar|cent|minute|hour|second|percent|tenth|hundredth|multiple|neighbou?r)'
].join('|') + ')\\b', 'i')
// The same words about code, maths, space or a screen: no place at all.
const NOT_A_PLACE = /\b(?:code|coding|program(?:ming|s)?|functions?|python|javascript|typescript|kotlin|rust|css|html|sql|regex|apis?|endpoints?|servers?|routers?|flask|django|react|vue|angular|arrays?|hash ?maps?|dictionar(?:y|ies)|strings?|vectors?|matri(?:x|ces)|integers?|(?:two|the|these|both|data) points|nodes?|graphs?|algorithms?|packets?|sun|moon|earth|planets?|mercury|venus|mars|jupiter|saturn|uranus|neptune|pluto|galax(?:y|ies)|orbits?|light[- ]years?|atoms?|electrons?|mind ?maps?|site ?maps?|heat ?maps?|concept maps?|vim|emacs|excel|spreadsheets?|git)\b/i
// Not going anywhere: "how do I get to sleep", "how do I get to know them",
// and "get from being a junior to a senior" (a town has a capital letter:
// Beijing, Reading).
const NOT_GOING = /\b(?:get|go) to (?:know|sleep|bed|work on|grips|the (?:point|bottom|top|next level))\b/i
const NOT_FROM = /\bfrom (?:[a-z]+ing|(?:an? |the )?(?:idea|concept|beginner|novice|junior|amateur|draft|sketch|prototype|theory|start|good|bad|poor|rags|zero|scratch|nothing|a to b|point a))\b/

// An app, a site or a tool to use. Words with another sense (a tool is a
// hammer too, a site a ruin, a service a church's) count only with what
// they are for.
const USES = '(?:search\\w*|notes?|chat\\w*|messag\\w*|files?|shar\\w*|music|maps?|e-?mails?|photos?|videos?|calls?|back(?:ing)? ?ups?|sync\\w*|brows\\w*|stor(?:e|ing|age)|passwords?|writing|privacy)'
const SERVICE_THING = '(?:' + [
  'apps?', 'software', 'websites?', 'search engines?', 'browsers?', 'vpns?', 'messengers?', 'password managers?', 'cloud storage', 'extensions?', 'add-ons?',
  'e-?mail (?:services?|providers?|clients?)',
  `${USES} (?:services?|tools?|sites?|platforms?|players?)`,
  '(?:online|web|private|secure|open[- ]source) (?:services?|tools?|sites?|platforms?)',
  `(?:services?|tools?|sites?|platforms?) (?:for|to) ${USES}`
].join('|') + ')'
// What people do with one.
const SERVICE_USE = '(?:' + [
  'share (?:my |our |some |a |the )?(?:big |large )?(?:files?|photos?|videos?|documents?)',
  'send (?:my |our |some |a |the )?(?:big |large )?(?:files?|photos?|videos?|documents?)',
  'back ?up (?:my |our |the )?(?:files?|photos?|phone|data|notes|documents?|videos?|contacts)',
  'store (?:my |our )?(?:files?|photos?|passwords?|documents?)',
  'take notes', 'listen to music', 'search the web', '(?:make|have) (?:a )?video calls?'
].join('|') + ')'
const SERVICE_ASK = new RegExp('\\b(?:' + [
  // "Suggest a search engine", "an alternative to that app".
  `(?:recommend\\w*|suggest\\w*)\\b.{0,80}?\\b(?:${SERVICE_THING}|${SERVICE_USE})`,
  'alternatives? (?:to|for)\\b',
  // "What's a good app for maps?", "the best VPN".
  `(?:best|good|better|great|safest|top|private|secure|free)\\b(?: [\\w-]+){0,3}? ${SERVICE_THING}`,
  // "Which email app should I use?", "what should I use for notes?".
  `(?:which|what) (?:[\\w-]+ ){0,3}?${SERVICE_THING}\\b.{0,60}?\\b(?:should|can|could|do|would) (?:i|we)\\b`,
  `(?:should|can|could|do|would) (?:i|we) use\\b.{0,40}?\\b(?:for|to) ${USES}`,
  // "How do I back up my photos?", "a good way to share files".
  `how (?:do|can|should|could) (?:i|we) ${SERVICE_USE}`,
  `ways? to ${SERVICE_USE}`
].join('|') + ')\\b', 'i')
const PRIVACY_WORDS = /\b(?:secure|security|privacy|private|tracks?|tracking|tracked|spy|spying|encrypt(?:s|ed|ion)?|leaks?|leaked|data|information|info)\b|\b(?:share|sell|collect|store|keep|record|save|listen|send)s?\b.{0,40}\b(?:chats?|messages|conversations|questions|prompts|voice|words|what i say|everything)\b|\bdo you (?:share|sell|collect|store|keep|record|save|listen|send)\b/i
const ABOUT_US = /\b(?:you|your|yours|peersky|p2p labs|this app|ai chat|my|me|our)\b/i
const ACTION_WORDS = /\b(?:open|launch|start|go to|take me to|bring up|switch to|turn on|turn off|switch on|switch off|enable|disable|close|change|set|clear|delete|bookmark|download)\b/i
const BROWSER_THINGS = /\b(?:p2p\s?md|peer\s?chat|hyper\s?drive|peer\s?tunes|ai chat|settings?|tabs?|bookmarks?|history|downloads?|dark mode|light mode|theme|search engine|home ?page|incognito|vpn|app|apps)\b/i

/** Whether a question asks about privacy or security, of PeerSky or the person's data. */
export function aiAsksPrivacy (question) {
  const text = String(question ?? '').slice(0, 2000)
  return PRIVACY_WORDS.test(text) && ABOUT_US.test(text)
}

/**
 * The note that goes after a question for its answer alone: which services
 * to name, for a question about maps and directions or one that asks for
 * an app, a site or a tool; '' for any other.
 */
export function aiAnswerNote (question) {
  const text = String(question ?? '').slice(0, 2000)
  if (MAPS_ASK.test(text) && !NOT_A_PLACE.test(text) && !NOT_GOING.test(text) && !NOT_FROM.test(text)) return AI_MAPS_NOTE
  if (SERVICE_ASK.test(text)) return AI_SERVICES_NOTE
  return ''
}

// A question about how private AI Chat itself is ("How secure are you?",
// "Does PeerSky sell my data?"), not about another service.
const ABOUT_AI_CHAT = /\b(?:you|your|yours|peersky|p2p labs|this app|ai chat|this chat|here)\b/i
const OWN_DATA = /^\s*(?:is|are) (?:my|our) (?:data|chats?|information|info|messages|privacy|notes) (?:safe|secure|private)\b/i
const OUR_NAMES = new Set(['PeerSky', 'P2P', 'Labs', 'AI', 'Chat', 'I', 'DuckDuckGo', 'OpenStreetMap'])

/**
 * PeerSky's own answer to a question about how private AI Chat is, in
 * place of the model's: Qwen3.5 0.8B said it was a model made by someone
 * else, or that it shares nothing without consent, whatever it was told.
 * '' for any other question, and for one that names another service.
 * tablet: an iPad or an Android tablet says this device, not this phone.
 */
export function aiPrivacyAnswer (question, { publicMesh = false, tablet = false } = {}) {
  const text = String(question ?? '').trim()
  if (!text || text.length > 160 || !aiAsksPrivacy(text)) return ''
  if (!ABOUT_AI_CHAT.test(text) && !OWN_DATA.test(text)) return ''
  // "Is my data safe with Dropbox?": about another service.
  const names = text.split(/\s+/).slice(1).map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter((word) => /^\p{Lu}/u.test(word))
  if (names.some((name) => !OUR_NAMES.has(name))) return ''
  const answer = tablet
    ? t('Nothing is collected. P2P Labs, who make PeerSky, have no accounts, no analytics and no servers of their own, so there is nothing to share or sell. Your chats, memory, notes and models stay on your own devices, and the AI runs on them: this device, or your other devices in your AI mesh, connected directly and encrypted. When two of your devices can\'t reach each other directly, a computer of yours passes the chat along, still encrypted, and can\'t read it. With web search on, your question and its search words go to DuckDuckGo, the pages it finds are opened, and a place name goes to OpenStreetMap for a map. A VPN app hides your IP address from them.')
    : t('Nothing is collected. P2P Labs, who make PeerSky, have no accounts, no analytics and no servers of their own, so there is nothing to share or sell. Your chats, memory, notes and models stay on your own devices, and the AI runs on them: this phone, or your other devices in your AI mesh, connected directly and encrypted. When two of your devices can\'t reach each other directly, a computer of yours passes the chat along, still encrypted, and can\'t read it. With web search on, your question and its search words go to DuckDuckGo, the pages it finds are opened, and a place name goes to OpenStreetMap for a map. A VPN app hides your IP address from them.')
  return publicMesh === true ? `${answer} ${t('The public mesh is on, so when your own devices can\'t answer, a question may go to other people\'s devices.')}` : answer
}

// A model up to this size is not asked "what do you know about me?": given
// the one line a person had said of themselves, Qwen3.5 0.8B answered that
// it is a model with no dog, four times in six. The size the backend goes
// by for a model too small to say what needs the web (backend/ai/search.mjs
// UNSURE_MODEL_BYTES).
export const AI_SMALL_MODEL_BYTES = 1.75 * 1024 ** 3

/**
 * Whether the model a question goes to is that small. model: the one
 * picked, or null for Automatic, which gives a simple question to the
 * smallest model there is. One of unknown size is not.
 */
export function aiAnswerModelIsSmall (model, models = []) {
  const sizes = (model ? [model] : Array.isArray(models) ? models : []).map((entry) => Number(entry?.bytes)).filter((bytes) => Number.isFinite(bytes) && bytes > 0)
  return sizes.length > 0 && Math.min(...sizes) <= AI_SMALL_MODEL_BYTES
}

/**
 * PeerSky's own answer to "what do you know about me?": what the person
 * said of themselves, in their own words (ai-memory.mjs aiSaidOfSelf), as
 * a list. '' with nothing said. Marks in their words show as they typed
 * them, never as bold or code.
 */
export function aiAboutMeAnswer (lines) {
  const said = (Array.isArray(lines) ? lines : []).filter((line) => typeof line === 'string' && line.trim())
  if (said.length === 0) return ''
  return t('Here is what you told me about yourself in earlier chats:') + '\n\n' + said.map((line) => '- ' + line.replace(/\s+/g, ' ').trim().replace(/[\\*_`~]/g, '\\$&')).join('\n')
}

// The apps voice mode can point to, by what speech to text writes for
// them, with their addresses (internal-apps-registry.mjs).
const SPOKEN_APPS = [
  { name: 'P2PMD', url: 'peersky://p2p/p2pmd/', said: /^(?:p2p ?md|p 2 p m d|p two p m d|ptpmd|p2p markdown)$/ },
  { name: 'PeerChat', url: 'peersky://p2p/peerchat/', said: /^peer ?chat$/ },
  { name: 'Hyperdrive', url: 'peersky://p2p/hyperdrive/', said: /^hyper ?drive$/ },
  { name: 'PeerTunes', url: 'peersky://p2p/peertunes/', said: /^peer ?tunes$/ },
  { name: 'AI Chat', url: 'peersky://p2p/ai-chat/', said: /^ai ?chat$/ }
]
const SPOKEN_ASK = /^(?:(?:hey|ok|okay) )?(?:please )?(?:can|could|would|will) you (?:please )?|^please /
const SPOKEN_OPEN = /^(?:open|launch|start|go to|take me to|show me|bring up|switch to|show)(?: up)?(?: the| my)? (.+?)(?: app)?(?: for me)?(?: please)?$/

/**
 * Voice mode's own answer to "open P2PMD" or "go to settings": it cannot,
 * and here are the steps, with a link that opens the app. Qwen3.5 0.8B
 * told it so would say "Open PeerChat for me." back. '' for anything else.
 */
export function aiVoiceActionAnswer (question) {
  const text = String(question ?? '').toLowerCase().replace(/[.!?,]+/g, ' ').replace(/\s+/g, ' ').trim().replace(SPOKEN_ASK, '')
  const asked = SPOKEN_OPEN.exec(text)?.[1]
  if (!asked) return ''
  if (/^(?:(?:local )?ai )?settings$/.test(asked)) {
    return t('As a voice assistant, I can\'t change settings or press buttons. Here are the steps: tap the menu button at the bottom of the screen, then {settings}.', { settings: t('Settings') })
  }
  const app = SPOKEN_APPS.find((item) => item.said.test(asked))
  return app ? t('As a voice assistant, I can\'t open apps or press buttons. Here are the steps: tap {app} to open it.', { app: `[${app.name}](${app.url})` }) : ''
}

/** Whether a question asks AI Chat to do something in the browser: "open P2PMD", "go to settings". */
export function aiAsksAction (question) {
  const text = String(question ?? '').slice(0, 2000)
  return ACTION_WORDS.test(text) && BROWSER_THINGS.test(text)
}

/**
 * Whether a chat stays on the person's own devices whatever the public
 * mesh's switch says: it carries a file or picture, or lines from memory.
 * A chat that went with files or memory before stays too: its answers are
 * about them ("your dog is Biscuit"), and they go along with each question
 * after. The backend then never plans it on a stranger's device (chatStart).
 * @param {{ files?: number, memory?: string, history?: Array<{ role?: string, files?: unknown[], own?: boolean }> }} carries
 */
export function aiChatStaysOwn ({ files = 0, memory = '', history = [] } = {}) {
  return files > 0 || keptOwn(history) || (typeof memory === 'string' && memory.trim() !== '')
}

// A question with files, or an answer that stayed on the person's own
// devices (own) or was given another device's memory.
function keptOwn (history) {
  return Array.isArray(history) && history.some((message) => (message?.role === 'user' && Array.isArray(message.files) && message.files.length > 0) ||
    (message?.role === 'assistant' && (message.own === true || (Array.isArray(message.memoryFrom) && message.memoryFrom.length > 0))))
}

/**
 * Whether a chat that found none of the person's own devices to answer it
 * is sent again without what memory keeps: only with "Use public devices
 * when mine can't" on, only when memory was all that kept it to their
 * devices (no files), and not for a question about the past, which only
 * memory answers.
 * @param {{ ok?: boolean, code?: string }} reply The first start's reply.
 * @param {{ files?: number, memory?: string, fromMemory?: boolean, publicMesh?: boolean, history?: Array<{ role?: string, files?: unknown[] }> }} [chat]
 */
export function aiRetryWithoutMemory (reply, { files = 0, memory = '', fromMemory = false, publicMesh = false, history = [] } = {}) {
  if (reply?.ok !== false || String(reply.code || '').replace(/^ERR_/, '') !== 'NO_ROUTE') return false
  return publicMesh === true && files === 0 && !keptOwn(history) && fromMemory !== true && typeof memory === 'string' && memory.trim() !== ''
}

// A chat's one system message: how AI Chat answers (or only how to read a
// message when it asks first), notes by voice, question and ask, what memory
// keeps, and PeerSky's own help for questions about it (aiPeerskyHelp).
export function aiSystemText ({ ask = '', memory = '', voice = false, question = '', publicMesh = false, help = '' } = {}) {
  const note = ask === 'first' ? AI_ASK_FIRST : ask === 'answer' ? AI_ANSWER_NOW : ''
  const action = aiAsksAction(question)
  const privacy = aiAsksPrivacy(question) ? [AI_PRIVACY, publicMesh === true ? AI_PRIVACY_PUBLIC : ''].filter(Boolean).join(' ') : ''
  return [
    ask === 'first' ? AI_READ_FOR_MEANING : AI_PRINCIPLES,
    voice === true ? (action ? AI_VOICE_ACTIONS : AI_VOICE) : '',
    privacy,
    // The steps from PeerSky's own help say what to tap, so the general
    // "you can't press buttons" note stays out of their way.
    action && !help ? AI_ACTIONS : '',
    // An ask for a site: how to write one, which AI Chat then shows (site.mjs).
    voice !== true && asksForSite(question) ? SITE_RULES : '',
    note,
    String(memory || '').trim(),
    // PeerSky's own help for a question about it (peersky-help.mjs).
    String(help || '').trim()
  ].filter(Boolean).join('\n\n')
}

/**
 * The Thinking line: what it thinks about, in the person's own words
 * (aiStatusWords), while it does (live), and plain Thinking after. The model
 * that answers is named above the answer, not here.
 */
export function aiThinkingLabel (topic, { live = false } = {}) {
  const words = typeof topic === 'string' ? topic.trim() : ''
  if (!live) return t('Thinking')
  return words ? t('Thinking about “{topic}”', { topic: words }) : t('Thinking…')
}

/**
 * What PeerSky answers when a text model is asked to make a picture or
 * audio, in place of sending it to the model, which would only pretend.
 * tablet: an iPad or an Android tablet says this device, not this phone.
 */
export function describeAIGenerate ({ tablet = false } = {}) {
  return tablet
    ? t('This model writes text. It can\'t make pictures or audio. Settings > Local AI lists the models this device can run.')
    : t('This model writes text. It can\'t make pictures or audio. Settings > Local AI lists the models this phone can run.')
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
  // Shows the site it makes under the answer (site.mjs), in every language.
  { title: msg('Make a website'), prompt: msg('Make a simple one-page website for a neighborhood bake sale.') },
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
 * Where chats go, in a line or two, true for how AI Chat is set up now,
 * and that a VPN app hides the phone's IP address: with web search on,
 * from DuckDuckGo and the pages it reads, and otherwise from the sites
 * and devices the phone reaches.
 */
export function aiTrustLine ({ incognito = false, web = false, publicMesh = false } = {}) {
  const lines = [incognito ? t('Nothing in this chat is saved, and memory is neither read nor written.') : t('Chats stay on your devices.')]
  if (publicMesh) lines.push(t('The public mesh is on, so questions may go to other people\'s devices.'))
  lines.push(web ? t('Web search asks DuckDuckGo and reads the pages it finds. A VPN app hides your IP address from them.') : t('A VPN app hides your IP address from the sites and devices you reach.'))
  return lines.join(' ')
}

/**
 * Whether an answer's row shows the same as when it was last drawn: every
 * prop it is drawn from is the very same, its buttons' functions aside
 * (the screen makes new ones at every render, and they go through a ref to
 * what the screen does now). The chat screen draws a row again only when
 * this says no: a word arriving in the answer at the end draws that answer,
 * not every answer in the chat.
 */
export function sameAIAnswerRow (before, after) {
  const keys = Object.keys(after)
  if (keys.length !== Object.keys(before).length) return false
  return keys.every((key) => (typeof before[key] === 'function' && typeof after[key] === 'function') || Object.is(before[key], after[key]))
}
