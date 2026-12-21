// AI Chat's past chats, so they can be opened again, carried on and
// deleted, as PeerSky Desktop lists them beside its chats. They are kept
// while memory is on in Settings > Local AI, as the desktop lists its
// history only then, and never for an incognito chat. The file is one of
// the app's private files, locked with the chat key (backend/hyper/
// private-app-files.mjs), so a locked phone shows none of it. Clear AI
// memory and Remove my data from this phone take it; Clear all P2P data
// leaves it, as AI chats are not P2P data.
//
// The pictures sent in them are kept beside them the same way, a copy of
// each at the size models read (attachments.mjs KEPT_SIDE), so a follow-up
// sends them again after the app starts again: a chat keeps the ones a
// follow-up sends (EARLIER_PICTURES), the newest within one file's room,
// and they go with their chat. So are the pictures AI Chat made, in a file
// of their own: opened again, a chat shows them, and "show me the
// lighthouse picture again" finds one in another chat (AIChatScreen.tsx).

import { RPC_PRIVATE_APP_FILE_READ, RPC_PRIVATE_APP_FILE_WRITE } from '../../backend/rpc/commands.mjs'
import { aiAnswerWords, aiSourceUrl, createAIAnswerMessage, createAIUserMessage, savedAIMap } from './ai-chat.mjs'
import { EARLIER_PICTURES, KEPT_SIDE, MAX_KEPT_CHARS, PICTURE_ID, THUMB_URL, cleanAttached, withThumbsWithin } from './attachments.mjs'
import { cleanAISplit, savedAIRoute } from '../settings/ai-state.mjs'
import { MAX_VERSIONS } from './question-versions.mjs'
import { siteRecord } from './site.mjs'

export const AI_CHATS_FILE = 'ai-chats.json'
export const AI_CHAT_PICTURES_FILE = 'ai-sent-pictures.json'
export const AI_MADE_PICTURES_FILE = 'ai-made-pictures.json'
// Under the backend's 2 MiB for one of the app's private files.
const MAX_PICTURES_JSON = 1800 * 1024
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
// A picture AI Chat made keeps this much of the words it was made from, as
// PeerSky Desktop keeps them, and is at most this many pixels a side.
export const MAX_PICTURE_WORDS = 500
const MAX_PICTURE_SIDE = 4096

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
 * was read of them), the model that answered and where it ran, how it ended,
 * the sources of a web search, its map, and for a split the layers each
 * device ran (device names and numbers only, never their keys), and an
 * edited question's versions. Thinking and errors in words are not kept.
 */
export function savedAIMessage (message) {
  return savedMessage(message, { left: MAX_SAVED_MESSAGES })
}

function savedMessage (message, room) {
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
  const versions = message.role === 'user' ? savedVersions(message, content, room) : null
  if (versions) Object.assign(out, versions)
  if (message.role === 'assistant') {
    out.status = status
    const model = cleanString(message.model, 128)
    if (model) out.model = model
    const route = savedAIRoute(message.route)
    if (route) out.route = route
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
    const picture = savedPicture(message.picture)
    if (picture) out.picture = picture
  }
  return out
}

// An edited question's versions as a saved chat keeps them: the newest
// MAX_VERSIONS with what came after each, hidden ones capped at room.left
// messages and saved without map pictures or file thumbnails.
function savedVersions (message, content, room) {
  const list = Array.isArray(message.versions) ? message.versions : []
  const from = Math.max(0, list.length - MAX_VERSIONS)
  const at = Number.isSafeInteger(message.version) ? message.version - from : -1
  if (list.length - from < 2 || at < 0 || at >= list.length - from) return null
  const versions = list.slice(from).map((version, i) => {
    if (i === at) return { content, after: [] }
    const after = []
    for (const next of Array.isArray(version?.after) ? version.after : []) {
      if (room.left <= 0) break
      const saved = savedMessage(next, room)
      if (!saved) continue
      room.left -= 1
      after.push(leanMessage(saved))
    }
    return { content: cleanString(version?.content, MAX_SAVED_CHARS), after }
  })
  return { versions, version: at }
}

function leanMessage (message) {
  const out = { ...message }
  if (out.files) out.files = out.files.map(({ thumb, ...file }) => file)
  if (out.map?.tiles) out.map = { query: out.map.query, place: out.map.place, name: out.map.name, ...(Number.isFinite(out.map.lat) ? { lat: out.map.lat, lon: out.map.lon, zoom: out.map.zoom } : {}) }
  return out
}

// A picture AI Chat made, as a saved answer keeps it: what it showed and how
// it was made, never the picture, whose copy is kept beside the chats
// (keepMadePicture).
function savedPicture (picture) {
  if (!picture || typeof picture !== 'object' || typeof picture.id !== 'string' || !PICTURE_ID.test(picture.id)) return null
  const side = (n) => (Number.isSafeInteger(n) && n > 0 && n <= MAX_PICTURE_SIDE ? n : 0)
  if (!side(picture.width) || !side(picture.height)) return null
  return {
    id: picture.id,
    width: picture.width,
    height: picture.height,
    prompt: cleanString(picture.prompt, MAX_PICTURE_WORDS),
    model: cleanString(picture.model, 128),
    device: cleanString(picture.device, 64),
    ms: Number.isSafeInteger(picture.ms) && picture.ms > 0 ? picture.ms : 0
  }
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
  // Versions not on screen share one budget, the newest first.
  const room = { left: MAX_SAVED_MESSAGES }
  const messages = (Array.isArray(chat.messages) ? chat.messages : []).slice().reverse().map((message) => savedMessage(message, room)).filter(Boolean).slice(0, MAX_SAVED_MESSAGES).reverse()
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
 * A web search's sources come back as a finished search, and a picture AI
 * Chat made as its copy kept in `made` (history.madePictures), or with no
 * picture to show (uri '') once that is gone.
 */
export function restoreAIMessages (saved, made = new Map()) {
  return (Array.isArray(saved) ? saved : []).map(savedAIMessage).filter(Boolean).map((message) => {
    if (message.role === 'user') {
      return {
        ...createAIUserMessage(message.content),
        ...(message.files ? { files: message.files } : {}),
        ...(message.versions ? { versions: message.versions.map((version) => ({ content: version.content, after: restoreAIMessages(version.after, made) })), version: message.version } : {})
      }
    }
    const answer = createAIAnswerMessage()
    return {
      ...answer,
      content: message.content,
      status: message.status,
      model: message.model || '',
      ...(message.route ? { route: message.route } : {}),
      ...(message.split ? { split: message.split } : {}),
      error: message.error || (message.status === 'error' ? 'FAILED' : ''),
      ...(message.map ? { map: savedAIMap(message.map) } : {}),
      ...(message.site ? { site: message.site } : {}),
      ...(message.own ? { own: true } : {}),
      ...(message.picture ? { picture: { ...message.picture, uri: made.get(message.picture.id)?.url || '' } } : {}),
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

/** Whether a past chat has every word of a search in its title or messages, a picture's words too. '' matches all. */
export function aiChatMatches (chat, query) {
  const words = searchWords(query)
  if (words.length === 0) return true
  const text = [chat?.title, ...(Array.isArray(chat?.messages) ? chat.messages.map(aiAnswerWords) : [])]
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

function cleanKeptPicture (p) {
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !PICTURE_ID.test(p.id)) return null
  if (typeof p.chat !== 'string' || !CHAT_ID.test(p.chat) || isIncognitoChat(p.chat)) return null
  if (typeof p.url !== 'string' || p.url.length > MAX_KEPT_CHARS || !THUMB_URL.test(p.url)) return null
  const side = (n) => (Number.isSafeInteger(n) && n > 0 && n <= KEPT_SIDE ? n : KEPT_SIDE)
  return { id: p.id, chat: p.chat, at: Number.isSafeInteger(p.at) && p.at > 0 ? p.at : 0, url: p.url, width: side(p.width), height: side(p.height) }
}

/** The kept pictures in a file's text, each one checked, newest first. */
export function parseKeptPictures (text) {
  let raw = null
  try {
    raw = typeof text === 'string' && text ? JSON.parse(text) : null
  } catch {}
  return (Array.isArray(raw?.pictures) ? raw.pictures : []).map(cleanKeptPicture).filter(Boolean).sort((a, b) => b.at - a.at)
}

/** The file's text, the oldest pictures let go until it fits. */
export function serializeKeptPictures (list) {
  let kept = list
  let text = JSON.stringify({ version: 1, pictures: kept })
  while (text.length > MAX_PICTURES_JSON && kept.length > 0) {
    kept = kept.slice(0, -1)
    text = JSON.stringify({ version: 1, pictures: kept })
  }
  return text
}

/**
 * The kept copies with the one of a picture AI Chat made ({ id, url, width,
 * height }) added for its chat, newest first. The file lets the oldest go
 * when they no longer fit (serializeKeptPictures).
 */
export function keepMadePicture (list, chat, picture, now = Date.now()) {
  const added = cleanKeptPicture({ ...picture, chat, at: now })
  return added ? [added, ...list.filter((p) => p.id !== added.id)] : list
}

// Words as memory keeps a picture's and a saved answer its prompt: the
// first MAX_PICTURE_WORDS, on one line, whatever the case.
function sameWords (text) {
  return String(text || '').slice(0, MAX_PICTURE_WORDS).replace(/\s+/g, ' ').trim().toLowerCase()
}

/** The newest picture a saved chat made from these words, as its answer keeps it, or null. */
export function aiChatPictureOf (chat, words) {
  const want = sameWords(words)
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  if (!want) return null
  for (let i = messages.length - 1; i >= 0; i--) {
    const picture = messages[i]?.picture
    if (picture && sameWords(picture.prompt) === want) return picture
  }
  return null
}

/**
 * The kept pictures with a question's own kept for its chat ({ id, url,
 * width, height }), the ones a follow-up sends again (attachments.mjs
 * picturesAgain): the question's first, then the chat's newest.
 */
export function keepChatPictures (list, chat, pictures, now = Date.now()) {
  const added = pictures.map((p) => cleanKeptPicture({ ...p, chat, at: now })).filter(Boolean).slice(0, EARLIER_PICTURES)
  const ids = new Set(added.map((p) => p.id))
  const own = [...added, ...list.filter((p) => p.chat === chat && !ids.has(p.id))].slice(0, EARLIER_PICTURES)
  return [...own, ...list.filter((p) => p.chat !== chat)].sort((a, b) => b.at - a.at)
}

/**
 * The past chats over the backend's private file calls. call(command,
 * payload) is the app's RPC. Writes go one after another; a read is kept
 * after the first.
 */
export function createAIChatHistory (call) {
  let chats = null
  let task = Promise.resolve()

  // A file of kept copies: of the pictures sent, or of those AI Chat made.
  function keptFile (name) {
    let list = null
    return {
      async load () {
        if (list) return list
        const reply = await call(RPC_PRIVATE_APP_FILE_READ, { name })
        if (!reply?.ok) throw new Error(reply?.error || 'Could not read the pictures')
        list = parseKeptPictures(reply.text)
        return list
      },
      save (next) {
        list = next
        task = task.then(async () => {
          const reply = await call(RPC_PRIVATE_APP_FILE_WRITE, { name, text: serializeKeptPictures(next) })
          if (!reply?.ok) throw new Error(reply?.error || 'Could not save the pictures')
        }).catch((error) => {
          list = null
          console.warn('[AI chats]', error?.message || error)
        })
        return task
      }
    }
  }
  const sent = keptFile(AI_CHAT_PICTURES_FILE)
  const made = keptFile(AI_MADE_PICTURES_FILE)

  // The pictures of chats that are gone go with them.
  async function dropPictures (ids) {
    for (const file of [sent, made]) {
      try {
        const list = await file.load()
        const next = list.filter((p) => !ids.includes(p.chat))
        if (next.length !== list.length) await file.save(next)
      } catch {}
    }
  }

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
        const before = await load()
        const next = saveAIChat(before, chat)
        chats = next
        await save(next)
        // A chat let go for the newest takes its pictures along.
        const gone = before.filter((old) => !next.some((kept) => kept.id === old.id)).map((old) => old.id)
        if (gone.length > 0) await dropPictures(gone)
      } catch {}
    },
    async remove (id) {
      try {
        const next = removeAIChat(await load(), id)
        chats = next
        await save(next)
        await dropPictures([id])
      } catch {}
    },
    async clear () {
      chats = []
      await save([])
      await sent.save([])
      await made.save([])
    },
    /** The copies kept of a chat's pictures, by picture id. */
    async pictures (id) {
      try {
        return new Map((await sent.load()).filter((p) => p.chat === id).map((p) => [p.id, p]))
      } catch {
        return new Map()
      }
    },
    /** Keeps the copies of a question's pictures with its chat. */
    async keepPictures (id, list) {
      try {
        await sent.save(keepChatPictures(await sent.load(), id, list))
      } catch {}
    },
    /** The copies kept of the pictures AI Chat made in a chat, by picture id. */
    async madePictures (id) {
      try {
        return new Map((await made.load()).filter((p) => p.chat === id).map((p) => [p.id, p]))
      } catch {
        return new Map()
      }
    },
    /** Keeps the copy of a picture AI Chat made ({ id, url, width, height }) with its chat. */
    async keepMadePicture (id, picture) {
      try {
        await made.save(keepMadePicture(await made.load(), id, picture))
      } catch {}
    },
    /**
     * A picture made in a saved chat from these words, as memory names it
     * (ai-memory.mjs aiPicturesToShow): its answer's record with its kept
     * copy as uri, or null when the chat, the picture or the copy is gone.
     */
    async madePicture (id, words) {
      try {
        const picture = aiChatPictureOf((await load()).find((chat) => chat.id === id), words)
        const kept = picture ? (await made.load()).find((p) => p.id === picture.id && p.chat === id) : null
        return kept ? { ...picture, uri: kept.url } : null
      } catch {
        return null
      }
    }
  }
}
