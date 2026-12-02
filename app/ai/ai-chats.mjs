// AI Chat's past chats, so they can be opened again, carried on and
// deleted, as PeerSky Desktop lists them beside its chats. They are kept
// while memory is on in Settings > Local AI, as the desktop lists its
// history only then, and never for an incognito chat. The file is one of
// the app's private files, locked with the chat key (backend/hyper/
// private-app-files.mjs), so a locked phone shows none of it, and Clear all
// P2P data and Clear AI memory take it with them.

import { RPC_PRIVATE_APP_FILE_READ, RPC_PRIVATE_APP_FILE_WRITE } from '../../backend/rpc/commands.mjs'
import { aiSourceUrl, createAIAnswerMessage, createAIUserMessage, savedAIMap } from './ai-chat.mjs'
import { cleanAttached, withThumbsWithin } from './attachments.mjs'
import { cleanAISplit } from '../settings/ai-state.mjs'
import { siteRecord } from './site.mjs'

export const AI_CHATS_FILE = 'ai-chats.json'
export const MAX_SAVED_CHATS = 50
// A chat keeps its newest messages, and each message this much of itself.
export const MAX_SAVED_MESSAGES = 120
export const MAX_SAVED_CHARS = 24000
const MAX_TITLE = 80
const MAX_SOURCES = 12
// The backend takes a private file of up to 2 MiB; the JSON stays well under.
const MAX_CHATS_JSON = 1536 * 1024
// An incognito chat's id starts with this, and nothing keyed by it is kept.
export const INCOGNITO_CHAT = 'incognito-'
const CHAT_ID = /^[0-9a-z-]{1,64}$/i
const STATUSES = new Set(['done', 'stopped', 'error'])

let lastId = 0

/** A new chat's id, which memory keeps its prompts under too. */
export function createAIChatId ({ incognito = false, now = Date.now } = {}) {
  lastId += 1
  const id = `${now().toString(36)}-${lastId.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  return incognito ? `${INCOGNITO_CHAT}${id}` : id
}

export function isIncognitoChat (id) {
  return typeof id === 'string' && id.startsWith(INCOGNITO_CHAT)
}

function cleanString (value, max) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

// A source as a saved answer keeps it: its number, title and address.
function cleanSource (source) {
  const n = source?.n
  const url = aiSourceUrl(source?.url)
  if (!Number.isSafeInteger(n) || n < 1 || n > 99 || !url) return null
  let host = ''
  try {
    host = new URL(url).hostname.replace(/^www\./, '')
  } catch {}
  return { n, url, host, title: cleanString(source.title, 300) || host }
}

/**
 * A message as a saved chat keeps it: what was asked and answered, the files
 * a question went with (names, sizes and pictures' small copies, never what
 * was read of them), the model that answered, how it ended, the sources of a
 * web search, its map, and for a split the layers each device ran (device
 * names and numbers only). Thinking, routes and errors in words are not kept.
 */
export function savedAIMessage (message) {
  if (!message || (message.role !== 'user' && message.role !== 'assistant')) return null
  const content = cleanString(message.content, MAX_SAVED_CHARS)
  // On screen they are the search's; saved, the message's own.
  const listed = Array.isArray(message.search?.sources) ? message.search.sources : message.sources
  const sources = message.role === 'assistant' && Array.isArray(listed)
    ? listed.map(cleanSource).filter(Boolean).slice(0, MAX_SOURCES)
    : []
  const status = STATUSES.has(message.status) ? message.status : 'stopped'
  const files = message.role === 'user' ? cleanAttached(message.files) : []
  if (!content.trim() && message.role === 'user' && files.length === 0) return null
  const out = { role: message.role, content }
  if (files.length > 0) out.files = files
  if (message.role === 'assistant') {
    out.status = status
    const model = cleanString(message.model, 128)
    if (model) out.model = model
    if (sources.length > 0) out.sources = sources
    const split = cleanAISplit(message.split)
    if (split.length > 0) out.split = split
    // A map with its pictures, so it shows again without asking for it
    // again; one that did not load, its place. Both keep where it is, for
    // a maps app to open.
    const map = savedAIMap(message.map)
    if (map) {
      const where = Number.isFinite(map.lat) ? { lat: map.lat, lon: map.lon, zoom: map.zoom } : {}
      out.map = map.tiles.length > 0
        ? { query: map.query, place: map.place, name: map.name, ...where, width: map.width, height: map.height, pin: map.pin, tiles: map.tiles }
        : { query: map.query, place: map.place, name: map.name, ...where }
    }
    if (status === 'error' && typeof message.error === 'string' && /^[A-Z0-9_]{1,64}$/.test(message.error)) out.error = message.error
    // The links a site in it was published to (site.mjs).
    const site = siteRecord(message.site)
    if (site) out.site = site
    // It stayed on the person's own devices (ai-chat.mjs aiChatStaysOwn).
    if (message.own === true) out.own = true
  }
  return out
}

/** A chat's title: its first question, on one line, or the first file asked about. */
export function aiChatTitle (messages) {
  const asked = (Array.isArray(messages) ? messages : []).filter((message) => message?.role === 'user')
  const first = asked.find((message) => typeof message.content === 'string' && message.content.trim())
  const file = asked.find((message) => Array.isArray(message.files) && typeof message.files[0]?.name === 'string')
  const line = first ? first.content.replace(/\s+/g, ' ').trim() : file ? file.files[0].name : ''
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line
}

function cleanChat (chat) {
  if (!chat || typeof chat !== 'object' || typeof chat.id !== 'string' || !CHAT_ID.test(chat.id) || isIncognitoChat(chat.id)) return null
  const messages = (Array.isArray(chat.messages) ? chat.messages : []).map(savedAIMessage).filter(Boolean).slice(-MAX_SAVED_MESSAGES)
  if (!messages.some((message) => message.role === 'user')) return null
  const updatedAt = Number.isSafeInteger(chat.updatedAt) && chat.updatedAt > 0 ? chat.updatedAt : 0
  return {
    id: chat.id,
    title: cleanString(chat.title, MAX_TITLE) || aiChatTitle(messages),
    updatedAt,
    model: typeof chat.model === 'string' && /^[0-9a-f]{64}$/.test(chat.model) ? chat.model : '',
    messages
  }
}

/** The chats in a file's text, each one checked, newest first. */
export function parseAIChats (text) {
  let raw = null
  try {
    raw = typeof text === 'string' && text ? JSON.parse(text) : null
  } catch {}
  const seen = new Set()
  const chats = []
  for (const chat of Array.isArray(raw?.chats) ? raw.chats : []) {
    const clean = cleanChat(chat)
    if (!clean || seen.has(clean.id)) continue
    seen.add(clean.id)
    chats.push(clean)
  }
  return chats.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_SAVED_CHATS)
}

// Maps are pictures, far larger than the words: the newest keep theirs up
// to this many characters in all, and older ones keep their place, which
// still opens with a tap. No chat is let go to make room for a map.
export const MAX_MAP_CHARS = 640 * 1024

function withMapsWithin (chats, max = MAX_MAP_CHARS) {
  let used = 0
  return chats.map((chat) => {
    const messages = chat.messages.slice()
    for (let i = messages.length - 1; i >= 0; i--) {
      const map = messages[i].map
      if (!map?.tiles) continue
      const size = map.tiles.reduce((sum, tile) => sum + tile.data.length, 0)
      if (used + size <= max) used += size
      else messages[i] = { ...messages[i], map: { query: map.query, place: map.place, name: map.name, ...(Number.isFinite(map.lat) ? { lat: map.lat, lon: map.lon, zoom: map.zoom } : {}) } }
    }
    return { ...chat, messages }
  })
}

// Pictures' small copies, the newest kept up to this many characters in
// all; older ones keep their name and size.
export const MAX_THUMBS_CHARS = 320 * 1024

function withThumbs (chats, max = MAX_THUMBS_CHARS) {
  let left = max
  return chats.map((chat) => {
    const { messages, used } = withThumbsWithin(chat.messages, left)
    left -= used
    return messages === chat.messages ? chat : { ...chat, messages }
  })
}

/** The file's text, the oldest chats let go until it fits. */
export function serializeAIChats (chats) {
  let kept = withThumbs(withMapsWithin(chats.slice(0, MAX_SAVED_CHATS)))
  let text = JSON.stringify({ version: 1, chats: kept })
  while (text.length > MAX_CHATS_JSON && kept.length > 1) {
    kept = kept.slice(0, Math.max(1, kept.length - Math.ceil(kept.length / 10)))
    text = JSON.stringify({ version: 1, chats: kept })
  }
  return text
}

/**
 * The chats with this one saved first, as it is now. An incognito chat, or
 * one with nothing asked yet, changes nothing.
 */
export function saveAIChat (chats, { id, messages, model = '' }, now = Date.now()) {
  const clean = cleanChat({ id, messages, model, updatedAt: now })
  if (!clean) return chats
  return [clean, ...chats.filter((chat) => chat.id !== id)].slice(0, MAX_SAVED_CHATS)
}

export function removeAIChat (chats, id) {
  return chats.filter((chat) => chat.id !== id)
}

/**
 * A saved chat's messages as the screen holds them again, to read on from.
 * A web search's sources come back as a finished search.
 */
export function restoreAIMessages (saved) {
  return (Array.isArray(saved) ? saved : []).map(savedAIMessage).filter(Boolean).map((message) => {
    if (message.role === 'user') return { ...createAIUserMessage(message.content), ...(message.files ? { files: message.files } : {}) }
    const answer = createAIAnswerMessage()
    return {
      ...answer,
      content: message.content,
      status: message.status,
      model: message.model || '',
      ...(message.split ? { split: message.split } : {}),
      error: message.error || (message.status === 'error' ? 'FAILED' : ''),
      ...(message.map ? { map: savedAIMap(message.map) } : {}),
      ...(message.site ? { site: message.site } : {}),
      ...(message.own ? { own: true } : {}),
      search: message.sources
        ? { step: 'done', queries: [], sources: message.sources, searched: true, reason: '', version: 0 }
        : null
    }
  })
}

// The words of a search, at most eight: a chat matches when its title or
// its messages have every one of them, in any order, whatever the case.
function searchWords (query) {
  return String(query ?? '').slice(0, 200).toLocaleLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)
}

/** Whether a past chat has every word of a search in its title or messages. '' matches all. */
export function aiChatMatches (chat, query) {
  const words = searchWords(query)
  if (words.length === 0) return true
  const text = [chat?.title, ...(Array.isArray(chat?.messages) ? chat.messages.map((message) => message?.content) : [])]
    .filter((part) => typeof part === 'string').join('\n').toLocaleLowerCase()
  return words.every((word) => text.includes(word))
}

/**
 * What the list of past chats shows of each: no messages, only counts.
 * query: only the chats a search finds (aiChatMatches).
 */
export function aiChatSummaries (chats, query = '') {
  return chats.filter((chat) => aiChatMatches(chat, query)).map((chat) => ({
    id: chat.id,
    title: chat.title,
    updatedAt: chat.updatedAt,
    count: chat.messages.length
  }))
}

/**
 * The past chats over the backend's private file calls. call(command,
 * payload) is the app's RPC. Writes go one after another; a read is kept
 * after the first.
 */
export function createAIChatHistory (call) {
  let chats = null
  let task = Promise.resolve()

  async function load () {
    if (chats) return chats
    const reply = await call(RPC_PRIVATE_APP_FILE_READ, { name: AI_CHATS_FILE })
    if (!reply?.ok) throw new Error(reply?.error || 'Could not read the chats')
    chats = parseAIChats(reply.text)
    return chats
  }

  function save (next) {
    task = task.then(async () => {
      const reply = await call(RPC_PRIVATE_APP_FILE_WRITE, { name: AI_CHATS_FILE, text: serializeAIChats(next) })
      if (!reply?.ok) throw new Error(reply?.error || 'Could not save the chats')
    }).catch((error) => {
      // What is in memory now may not be on disk: read it again next time.
      chats = null
      console.warn('[AI chats]', error?.message || error)
    })
    return task
  }

  return {
    async list (query = '') {
      try {
        return aiChatSummaries(await load(), query)
      } catch {
        return null
      }
    },
    async get (id) {
      try {
        return (await load()).find((chat) => chat.id === id) || null
      } catch {
        return null
      }
    },
    async save (chat) {
      try {
        const next = saveAIChat(await load(), chat)
        chats = next
        await save(next)
      } catch {}
    },
    async remove (id) {
      try {
        const next = removeAIChat(await load(), id)
        chats = next
        await save(next)
      } catch {}
    },
    async clear () {
      chats = []
      await save([])
    }
  }
}
