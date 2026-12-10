import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import b4a from 'b4a'
import { CHAT_SEAL, readSealedJson, waitForChatSealKey, writeSealedJson } from '../hyper/sealed-file.mjs'
import { AGENT_CHATS_FILE, AGENT_DROPPED_FILE, AGENT_MEMORY_FILE, AGENT_RUNS_FILE, AGENTS_FILE } from './agent-files.mjs'
import { siteRecord } from './site-rules.mjs'

// What AI Chat's agents keep on this phone (agent-files.mjs names the
// files): the agents, their chats as the screen shows them, where each run
// got to, what each agent remembers, and the text of files dropped on one.
// Every file is locked with the chat key, bounded, and read back through the
// same checks it was written with: an agent through the SDK's
// normalizeAgent, ids by their patterns, text cut to its limit. The backend
// is the only one that reads or writes them.

export const MAX_AGENTS = 64
export const MAX_AGENT_CHATS = 60
export const MAX_CHAT_MESSAGES = 80
export const MAX_MESSAGE_CHARS = 24000
export const MAX_CHAT_STEPS = 32
// The runs kept to go on from, the newest first, and the most one may be.
export const MAX_SAVED_RUNS = 8
export const MAX_RUN_BYTES = 384 * 1024
export const MAX_MEMORY_LINES = 40
export const MAX_MEMORY_LINE = 300
// Files dropped on one agent, and the most of one that is kept.
export const MAX_DROPPED_FILES = 8
export const MAX_DROPPED_CHARS = 100_000
// Notes an agent made that Recent notes has not taken yet.
const MAX_MADE_NOTES = 60
const MAX_NOTE_NAMES = 400
const MAX_TITLE = 80

export const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/
export const AGENT_CHAT_ID = /^[0-9a-z-]{1,64}$/
const NOTE_KEY = /^hs:\/\/[a-z0-9]{32,256}$/i
const NOTE_HASH = /^[0-9a-f]{64}$/
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/
const STEP_KINDS = new Set(['search', 'page', 'notes', 'note', 'file', 'append', 'write', 'tab', 'tool'])
const STEP_STATUS = new Set(['asking', 'running', 'done', 'failed', 'denied', 'refused'])
const NOTE_MODES = new Set(['create', 'replace', 'append'])
const ANSWER_STATUS = new Set(['done', 'stopped', 'error'])
const FINISH = new Set(['stop', 'length', 'steps'])

function plain (value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function line (value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function time (value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

export function newAgentId () {
  return `a-${b4a.toString(randomBytes(8), 'hex')}`
}

export function newAgentChatId (now = Date.now()) {
  return `${now.toString(36)}-${b4a.toString(randomBytes(5), 'hex')}`
}

/**
 * A step as a chat keeps and shows it: what kind it was, how it ended and
 * the few words of it (a query, a host, a note's name and line count).
 * Never a note's text, a page's text or a tool's result.
 */
export function cleanStepView (step) {
  if (!plain(step) || !STEP_KINDS.has(step.kind) || !STEP_STATUS.has(step.status)) return null
  const out = { n: Number.isSafeInteger(step.n) && step.n > 0 && step.n < 1000 ? step.n : 0, kind: step.kind, status: step.status }
  for (const [key, max] of [['query', 200], ['url', 2048], ['host', 255], ['name', 120], ['drive', 120], ['path', 200]]) {
    const value = line(step[key], max)
    if (value) out[key] = value
  }
  if (Number.isSafeInteger(step.lines) && step.lines >= 0) out.lines = Math.min(step.lines, 1_000_000)
  if (step.exists === true) out.exists = true
  if (step.unasked === true) out.unasked = true
  if (step.again === true) out.again = true
  if (NOTE_MODES.has(step.mode)) out.mode = step.mode
  if (typeof step.code === 'string' && CODE.test(step.code)) out.code = step.code
  return out
}

function cleanMessage (message) {
  if (!plain(message)) return null
  if (message.role === 'user') {
    const content = typeof message.content === 'string' ? message.content.slice(0, MAX_MESSAGE_CHARS) : ''
    return content.trim() ? { role: 'user', content } : null
  }
  if (message.role !== 'assistant') return null
  const out = {
    role: 'assistant',
    content: typeof message.content === 'string' ? message.content.slice(0, MAX_MESSAGE_CHARS) : '',
    status: ANSWER_STATUS.has(message.status) ? message.status : 'stopped',
    steps: (Array.isArray(message.steps) ? message.steps : []).slice(0, MAX_CHAT_STEPS).map(cleanStepView).filter(Boolean)
  }
  const model = line(message.model, 128)
  if (model) out.model = model
  const device = line(message.device, 64)
  if (device) out.device = device
  // It ran on this phone's own model.
  if (message.local === true) out.local = true
  // The other devices whose memory the answer was given.
  const from = (Array.isArray(message.memoryFrom) ? message.memoryFrom : []).slice(0, 4).map((name) => line(name, 40)).filter(Boolean)
  if (from.length) out.memoryFrom = from
  if (FINISH.has(message.finish)) out.finish = message.finish
  if (Number.isSafeInteger(message.limit) && message.limit > 0 && message.limit <= 64) out.limit = message.limit
  if (out.status === 'error' && typeof message.error === 'string' && CODE.test(message.error)) out.error = message.error
  // Cut off, as when the app was closed, not stopped by the person.
  if (out.status === 'stopped' && message.cut === true) out.cut = true
  // The links a site in it was published to.
  const site = siteRecord(message.site)
  if (site) out.site = site
  return out
}

function chatTitle (messages) {
  const first = messages.find((message) => message.role === 'user')
  const text = first ? first.content.replace(/\s+/g, ' ').trim() : ''
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1).trimEnd()}…` : text
}

function cleanChat (chat) {
  if (!plain(chat) || typeof chat.id !== 'string' || !AGENT_CHAT_ID.test(chat.id)) return null
  if (typeof chat.agentId !== 'string' || !AGENT_ID.test(chat.agentId)) return null
  const messages = (Array.isArray(chat.messages) ? chat.messages : []).map(cleanMessage).filter(Boolean).slice(-MAX_CHAT_MESSAGES)
  if (!messages.some((message) => message.role === 'user')) return null
  return { id: chat.id, agentId: chat.agentId, title: line(chat.title, MAX_TITLE) || chatTitle(messages), updatedAt: time(chat.updatedAt), messages }
}

/**
 * The store. dir: the Documents folder. sdk: the loaded SDK, for
 * normalizeAgent and the agents PeerSky comes with.
 */
export function createAgentStore ({ dir, sdk, now = Date.now, logger = console } = {}) {
  const { normalizeAgent, DEFAULT_AGENTS } = sdk
  // Each file's value once read, until reset(): the backend alone writes
  // them, so what is here is what is on disk.
  const cache = new Map()

  async function read (name) {
    if (cache.has(name)) return cache.get(name)
    await waitForChatSealKey()
    let value = null
    try {
      value = readSealedJson(join(dir, name))?.value ?? null
    } catch (error) {
      // Not JSON at all is read as missing. One this phone cannot open is
      // an error: nothing is written over it.
      if (!(error instanceof SyntaxError)) throw error
    }
    cache.set(name, value)
    return value
  }

  async function write (name, value) {
    await waitForChatSealKey()
    writeSealedJson(join(dir, name), value, { seal: CHAT_SEAL })
    cache.set(name, value)
  }

  // An agent from a file or the app, or null when it is not one.
  function checked (input) {
    try {
      const agent = normalizeAgent(input)
      return agent.id ? agent : null
    } catch {
      return null
    }
  }

  // ai-agents.json: { v, seeded, agents: [{ agent, at, stock }], names, made }
  async function book () {
    const raw = await read(AGENTS_FILE)
    const records = []
    const seen = new Set()
    for (const record of Array.isArray(raw?.agents) ? raw.agents : []) {
      const agent = checked(record?.agent)
      if (!agent || seen.has(agent.id) || records.length >= MAX_AGENTS) continue
      seen.add(agent.id)
      records.push({ agent, at: time(record.at), ...(typeof record.stock === 'string' && AGENT_ID.test(record.stock) ? { stock: record.stock } : {}) })
    }
    const names = {}
    if (plain(raw?.names)) {
      for (const [hash, name] of Object.entries(raw.names).slice(0, MAX_NOTE_NAMES)) {
        const clean = line(name, 120)
        if (NOTE_HASH.test(hash) && clean) names[hash] = clean
      }
    }
    const made = []
    for (const note of Array.isArray(raw?.made) ? raw.made.slice(0, MAX_MADE_NOTES) : []) {
      const name = line(note?.name, 120)
      if (typeof note?.key === 'string' && NOTE_KEY.test(note.key) && name) made.push({ key: note.key, name, at: time(note.at) })
    }
    return { seeded: raw?.seeded === true, records, names, made }
  }

  function saveBook (next) {
    return write(AGENTS_FILE, { v: 1, seeded: next.seeded, agents: next.records, names: next.names, made: next.made })
  }

  // The two agents PeerSky comes with, the first time the list is read.
  // words: their name, instructions and starters in the app's language, by
  // id. The switches are the SDK's. Deleted, they stay deleted.
  async function seeded (words = null) {
    const current = await book()
    if (current.seeded) return current
    const records = [...current.records]
    for (const stock of DEFAULT_AGENTS) {
      if (records.some((record) => record.agent.id === stock.id) || records.length >= MAX_AGENTS) continue
      const said = plain(words?.[stock.id]) ? words[stock.id] : {}
      let agent = null
      try {
        agent = normalizeAgent({
          ...stock,
          name: typeof said.name === 'string' && said.name.trim() ? said.name : stock.name,
          instructions: typeof said.instructions === 'string' && said.instructions.trim() ? said.instructions : stock.instructions,
          starters: Array.isArray(said.starters) && said.starters.length ? said.starters : stock.starters
        }, { cut: true })
      } catch {
        agent = normalizeAgent(stock)
      }
      records.push({ agent, at: now(), stock: stock.id })
    }
    const next = { ...current, seeded: true, records }
    await saveBook(next)
    return next
  }

  async function chats () {
    const raw = await read(AGENT_CHATS_FILE)
    const seen = new Set()
    const list = []
    for (const chat of Array.isArray(raw?.chats) ? raw.chats : []) {
      const clean = cleanChat(chat)
      if (!clean || seen.has(clean.id)) continue
      seen.add(clean.id)
      list.push(clean)
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_AGENT_CHATS)
  }

  function saveChats (list) {
    return write(AGENT_CHATS_FILE, { v: 1, chats: list.slice(0, MAX_AGENT_CHATS) })
  }

  async function runs () {
    const raw = await read(AGENT_RUNS_FILE)
    const list = []
    for (const run of Array.isArray(raw?.runs) ? raw.runs : []) {
      if (!plain(run) || typeof run.chatId !== 'string' || !AGENT_CHAT_ID.test(run.chatId)) continue
      if (typeof run.agentId !== 'string' || !AGENT_ID.test(run.agentId) || !plain(run.state)) continue
      if (list.some((kept) => kept.chatId === run.chatId)) continue
      list.push({ chatId: run.chatId, agentId: run.agentId, at: time(run.at), done: run.done === true, state: run.state })
    }
    return list.slice(0, MAX_SAVED_RUNS)
  }

  async function memory () {
    const raw = await read(AGENT_MEMORY_FILE)
    const out = {}
    if (!plain(raw?.agents)) return out
    for (const [id, lines] of Object.entries(raw.agents).slice(0, MAX_AGENTS)) {
      if (!AGENT_ID.test(id) || !Array.isArray(lines)) continue
      const kept = []
      for (const entry of lines.slice(-MAX_MEMORY_LINES)) {
        const text = line(entry?.text, MAX_MEMORY_LINE)
        if (text) kept.push({ at: time(entry.at), text })
      }
      if (kept.length) out[id] = kept
    }
    return out
  }

  async function dropped () {
    const raw = await read(AGENT_DROPPED_FILE)
    const out = {}
    if (!plain(raw?.agents)) return out
    for (const [id, files] of Object.entries(raw.agents).slice(0, MAX_AGENTS)) {
      if (!AGENT_ID.test(id) || !Array.isArray(files)) continue
      const kept = []
      for (const file of files.slice(0, MAX_DROPPED_FILES)) {
        const name = line(file?.name, 120)
        if (typeof file?.id !== 'string' || !AGENT_ID.test(file.id) || !name || typeof file.text !== 'string') continue
        kept.push({ id: file.id, name, text: file.text.slice(0, MAX_DROPPED_CHARS) })
      }
      if (kept.length) out[id] = kept
    }
    return out
  }

  return {
    /** The agents, as the list shows them, the newest first. */
    async list (words = null) {
      const { records } = await seeded(words)
      return records.map((record) => ({ agent: record.agent, at: record.at, stock: record.stock || '' }))
    },

    async get (id) {
      if (typeof id !== 'string' || !AGENT_ID.test(id)) return null
      const { records } = await seeded()
      return records.find((record) => record.agent.id === id)?.agent || null
    },

    /**
     * Saves an agent: a new one gets an id. files: the text of files just
     * dropped on it, [{ name, text }], each kept under the id its `knows`
     * item gets here. The text of a file no longer in `knows` is deleted.
     * Throws the SDK's ERR_BAD_AGENT for a field that is wrong.
     */
    async save (input, { files = [] } = {}) {
      const current = await seeded()
      const given = plain(input) ? input : {}
      const id = typeof given.id === 'string' && AGENT_ID.test(given.id) ? given.id : newAgentId()
      const existing = current.records.find((record) => record.agent.id === id) || null
      if (!existing && current.records.length >= MAX_AGENTS) {
        throw Object.assign(new Error('This phone has as many agents as it keeps'), { code: 'ERR_TOO_MANY_AGENTS' })
      }
      const texts = new Map()
      for (const file of Array.isArray(files) ? files.slice(0, MAX_DROPPED_FILES) : []) {
        const name = line(file?.name, 120)
        if (name && typeof file.text === 'string' && file.text.trim()) texts.set(name, file.text.slice(0, MAX_DROPPED_CHARS))
      }
      const kept = (await dropped())[id] || []
      // Each dropped file gets an id here, and is kept only with its text.
      const knows = []
      const nextFiles = []
      for (const item of Array.isArray(given.knows) ? given.knows : []) {
        if (!plain(item) || item.kind !== 'file') {
          knows.push(item)
          continue
        }
        const name = line(item.name, 120)
        const had = kept.find((file) => file.id === item.id) || null
        const text = texts.has(name) ? texts.get(name) : had ? had.text : null
        if (!name || text === null || nextFiles.length >= MAX_DROPPED_FILES) continue
        const fileId = had ? had.id : `f-${b4a.toString(randomBytes(6), 'hex')}`
        nextFiles.push({ id: fileId, name, text })
        knows.push({ kind: 'file', id: fileId, name })
      }
      // The notes it made are the store's to keep, not the editor's. A
      // screen that leaves out "Use what PeerSky remembers about me" keeps
      // what the agent had, so one from an invite is never given the
      // person's memory by an omission.
      const aboutMe = typeof given.aboutMe === 'boolean' ? given.aboutMe : existing ? existing.agent.aboutMe : undefined
      const agent = normalizeAgent({ ...given, id, knows, aboutMe, ownNotes: existing ? existing.agent.ownNotes : [] })
      const record = { agent, at: existing ? existing.at : now() }
      const records = existing
        ? current.records.map((old) => (old.agent.id === id ? record : old))
        : [record, ...current.records]
      await saveBook({ ...current, records })
      const all = await dropped()
      if (nextFiles.length) all[id] = nextFiles
      else delete all[id]
      if (nextFiles.length || kept.length) await write(AGENT_DROPPED_FILE, { v: 1, agents: all })
      return agent
    },

    /** The agent with everything of its own: chats, runs, memory, files. */
    async remove (id) {
      if (typeof id !== 'string' || !AGENT_ID.test(id)) return false
      const current = await seeded()
      if (!current.records.some((record) => record.agent.id === id)) return false
      await saveBook({ ...current, records: current.records.filter((record) => record.agent.id !== id) })
      await saveChats((await chats()).filter((chat) => chat.agentId !== id))
      await write(AGENT_RUNS_FILE, { v: 1, runs: (await runs()).filter((run) => run.agentId !== id) })
      const lines = await memory()
      delete lines[id]
      await write(AGENT_MEMORY_FILE, { v: 1, agents: lines })
      const files = await dropped()
      delete files[id]
      await write(AGENT_DROPPED_FILE, { v: 1, agents: files })
      return true
    },

    /** A note the agent made, for "Don't ask for notes it made". */
    async ownNote (id, name) {
      const current = await seeded()
      const record = current.records.find((entry) => entry.agent.id === id)
      const clean = line(name, 120)
      if (!record || !clean || record.agent.ownNotes.includes(clean)) return
      let agent
      try {
        agent = normalizeAgent({ ...record.agent, ownNotes: [...record.agent.ownNotes, clean].slice(-200) })
      } catch {
        return
      }
      await saveBook({ ...current, records: current.records.map((old) => (old === record ? { ...old, agent } : old)) })
    },

    // The names agents gave the notes they made, by a hash of the note's key.
    async noteNames () {
      return { ...(await book()).names }
    },

    async nameNote (hash, name) {
      const clean = line(name, 120)
      if (!NOTE_HASH.test(hash) || !clean) return
      const current = await book()
      if (current.names[hash] === clean) return
      const names = { ...current.names, [hash]: clean }
      const keys = Object.keys(names)
      for (const old of keys.slice(0, Math.max(0, keys.length - MAX_NOTE_NAMES))) delete names[old]
      await saveBook({ ...current, names })
    },

    // Notes made that P2PMD's Recent notes has not taken yet.
    async madeNotes () {
      return (await book()).made.map((note) => ({ ...note }))
    },

    async noteMade (key, name) {
      const clean = line(name, 120)
      if (typeof key !== 'string' || !NOTE_KEY.test(key) || !clean) return
      const current = await book()
      if (current.made.some((note) => note.key === key)) return
      await saveBook({ ...current, made: [...current.made, { key, name: clean, at: now() }].slice(-MAX_MADE_NOTES) })
    },

    async notesTaken (keys) {
      const taken = new Set(Array.isArray(keys) ? keys.filter((key) => typeof key === 'string') : [])
      const current = await book()
      const made = current.made.filter((note) => !taken.has(note.key))
      if (made.length !== current.made.length) await saveBook({ ...current, made })
    },

    /** Each chat without its messages, the newest first. */
    async chats () {
      return (await chats()).map((chat) => ({ id: chat.id, agentId: chat.agentId, title: chat.title, updatedAt: chat.updatedAt, count: chat.messages.length }))
    },

    async chat (agentId, chatId) {
      return (await chats()).find((chat) => chat.id === chatId && chat.agentId === agentId) || null
    },

    async saveChat (chat) {
      const clean = cleanChat({ ...chat, updatedAt: now() })
      if (!clean) return null
      await saveChats([clean, ...(await chats()).filter((old) => old.id !== clean.id)])
      return clean
    },

    async removeChat (agentId, chatId) {
      const list = await chats()
      const next = list.filter((chat) => !(chat.id === chatId && chat.agentId === agentId))
      if (next.length === list.length) return false
      await saveChats(next)
      await write(AGENT_RUNS_FILE, { v: 1, runs: (await runs()).filter((run) => run.chatId !== chatId) })
      return true
    },

    async run (chatId) {
      return (await runs()).find((run) => run.chatId === chatId) || null
    },

    /**
     * Where a chat's run is, to go on from: written before the loop goes
     * on. One over the size kept is left out, with any older one of the
     * chat, so a run never goes on from a state that is behind.
     */
    async saveRun (chatId, agentId, state, done = false) {
      const rest = (await runs()).filter((run) => run.chatId !== chatId)
      let fits = false
      try {
        fits = b4a.byteLength(JSON.stringify(state)) <= MAX_RUN_BYTES
      } catch {}
      const next = fits ? [{ chatId, agentId, at: now(), done: done === true, state }, ...rest].slice(0, MAX_SAVED_RUNS) : rest
      await write(AGENT_RUNS_FILE, { v: 1, runs: next })
      return fits
    },

    async dropRun (chatId) {
      const list = await runs()
      const next = list.filter((run) => run.chatId !== chatId)
      if (next.length !== list.length) await write(AGENT_RUNS_FILE, { v: 1, runs: next })
    },

    /** What an agent keeps from earlier chats, the newest first. */
    async memory (id) {
      return ((await memory())[id] || []).map((entry) => entry.text).reverse()
    },

    async remember (id, text) {
      const clean = line(text, MAX_MEMORY_LINE)
      if (typeof id !== 'string' || !AGENT_ID.test(id) || !clean) return
      const all = await memory()
      all[id] = [...(all[id] || []), { at: now(), text: clean }].slice(-MAX_MEMORY_LINES)
      await write(AGENT_MEMORY_FILE, { v: 1, agents: all })
    },

    /** Takes out an agent's lines that read as one of `texts` after their date ("2026-11-30"). */
    async forgetLines (id, texts) {
      const all = await memory()
      const gone = new Set(texts.map((text) => line(text, MAX_MEMORY_LINE).slice(10)))
      const left = (all[id] || []).filter((entry) => !gone.has(entry.text.slice(10)))
      if (!all[id] || left.length === all[id].length) return 0
      const dropped = all[id].length - left.length
      all[id] = left
      await write(AGENT_MEMORY_FILE, { v: 1, agents: all })
      return dropped
    },

    async forget (id) {
      const all = await memory()
      if (!all[id]) return false
      delete all[id]
      await write(AGENT_MEMORY_FILE, { v: 1, agents: all })
      return true
    },

    /** The files dropped on an agent: their names and sizes, never the text. */
    async files (id) {
      return ((await dropped())[id] || []).map((file) => ({ id: file.id, name: file.name, chars: file.text.length }))
    },

    async fileText (id, file) {
      const kept = (await dropped())[id] || []
      const found = kept.find((entry) => entry.id === file?.id) || kept.find((entry) => entry.name === file?.name)
      return found ? found.text : null
    },

    /**
     * Clear AI memory: what every agent remembers, their chats and the runs
     * saved to go on from. The agents themselves stay.
     */
    async clearMemory () {
      await write(AGENT_MEMORY_FILE, { v: 1, agents: {} })
      await write(AGENT_CHATS_FILE, { v: 1, chats: [] })
      await write(AGENT_RUNS_FILE, { v: 1, runs: [] })
    },

    /** Read from disk again the next time: the files may have been cleared. */
    reset () {
      cache.clear()
    },

    logger
  }
}
