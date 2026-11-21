// What AI Chat and P2PMD remember, when memory is on in Settings > AI: the
// prompts and answers, as PeerSky Desktop keeps them in its llm.json, and
// the newest of them, from both apps, as context for the next question. The
// file is one of the app's private files, locked with the chat key
// (backend/hyper/private-app-files.mjs), so a locked phone shows none of it.
// With memory off nothing is written, and what was kept stays until it is
// cleared, as on the desktop.

import { RPC_PRIVATE_APP_FILE_READ, RPC_PRIVATE_APP_FILE_WRITE } from '../../backend/rpc/commands.mjs'

export const AI_MEMORY_FILE = 'ai-memory.json'
export const AI_MEMORY_APPS = Object.freeze(['ai-chat', 'p2pmd'])
export const MAX_MEMORY_ENTRIES = 500
export const MAX_MEMORY_CHARS = 8000
// The backend takes a private file of up to 2 MiB; the JSON stays well under.
const MAX_MEMORY_JSON = 1536 * 1024
// As the desktop: the 50 newest entries from every app, 300 characters each.
export const CONTEXT_ENTRIES = 50
export const CONTEXT_CHARS = 300
const ROLES = new Set(['user', 'assistant'])
const SESSION = /^[0-9a-z-]{1,64}$/i

/** The entries in a memory file's text, each one checked, oldest first. */
export function parseAIMemory (text) {
  let raw = null
  try {
    raw = typeof text === 'string' && text ? JSON.parse(text) : null
  } catch {}
  const entries = Array.isArray(raw?.entries) ? raw.entries : []
  return entries.map(cleanEntry).filter(Boolean).slice(-MAX_MEMORY_ENTRIES)
}

function cleanEntry (entry) {
  if (!entry || typeof entry !== 'object') return null
  if (!AI_MEMORY_APPS.includes(entry.appId) || !ROLES.has(entry.role)) return null
  if (typeof entry.content !== 'string' || !entry.content.trim()) return null
  const ts = typeof entry.ts === 'string' && !Number.isNaN(Date.parse(entry.ts)) ? entry.ts : ''
  if (!ts) return null
  return {
    appId: entry.appId,
    sessionId: typeof entry.sessionId === 'string' && SESSION.test(entry.sessionId) ? entry.sessionId : '',
    role: entry.role,
    content: entry.content.slice(0, MAX_MEMORY_CHARS),
    model: typeof entry.model === 'string' ? entry.model.slice(0, 128) : '',
    ts
  }
}

/** The entries with a prompt and its answer added, the oldest let go. */
export function addAIMemory (entries, { appId, sessionId = '', prompt, answer, model = '' }, now = new Date()) {
  const ts = now.toISOString()
  const added = [
    cleanEntry({ appId, sessionId, role: 'user', content: prompt, model: '', ts }),
    cleanEntry({ appId, sessionId, role: 'assistant', content: answer, model, ts })
  ]
  if (added.some((entry) => !entry)) return entries
  return [...entries, ...added].slice(-MAX_MEMORY_ENTRIES)
}

/** The file's text, the oldest entries let go until it fits. */
export function serializeAIMemory (entries) {
  let kept = entries.slice(-MAX_MEMORY_ENTRIES)
  let text = JSON.stringify({ version: 1, entries: kept })
  while (text.length > MAX_MEMORY_JSON && kept.length > 0) {
    kept = kept.slice(Math.ceil(kept.length / 10))
    text = JSON.stringify({ version: 1, entries: kept })
  }
  return text
}

/**
 * The newest entries as context for a system prompt, in the desktop's words,
 * or '' when there are none.
 */
export function aiMemoryContext (entries) {
  const recent = entries.slice(-CONTEXT_ENTRIES)
  if (recent.length === 0) return ''
  const lines = recent.map((entry) => `[${entry.appId} ${entry.ts.slice(0, 16)}] ${entry.role}: ${entry.content.slice(0, CONTEXT_CHARS)}`)
  return "\n\nThe user's recent activity across PeerSky apps (use as context when relevant):\n" + lines.join('\n')
}

// What AI Chat gives a question of memory: only the past prompts and
// answers that bear on it, at most this many and this long. Every recent
// entry went with every question before, which a small model took for the
// subject: "Help me pick a gift" got P2PMD and PeerChat back, a hiking
// checklist became a P2PMD release checklist, and the long prompt was slow
// to read on a phone.
export const RELEVANT_EXCHANGES = 4
export const RELEVANT_CHARS = 2400
// Words that say what is asked for, not what it is about.
const ASK_WORDS = new Set('help pick choose give show tell list lists create build find explain describe idea ideas short simple quick easy best kind sort type please could would make write plan plans start'.split(' '))
// A question that points back at what was said before.
const POINTS_BACK = /\b(?:remember|recall|earlier|last time|previous(?:ly)?|you (?:said|told|wrote|suggested|gave)|i (?:said|told you|asked|wrote|mentioned)|we (?:talked|discussed|spoke)|what did (?:i|you|we))\b/i

// The words of a question or an exchange that can say what it is about.
function topicWords (text) {
  const out = new Map()
  for (const [word, info] of words(text)) {
    if (ASK_WORDS.has(word)) continue
    const stem = word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word
    // A name: capitalized inside a sentence, or with a digit in it (P2PMD).
    const name = info.raw !== word || /\d/.test(word)
    if (!out.has(stem) || name) out.set(stem, { name })
  }
  return out
}

/**
 * The memory that bears on a question, as context for its system prompt,
 * or '' when none does. An exchange counts when it shares two words that
 * say what it is about with the question, or one name ("Kyoto", "P2PMD"),
 * or one word when the question points back ("what did I say about...").
 * A question that points back with no such words gets the newest exchange.
 */
export function aiMemoryContextFor (entries, question) {
  if (!Array.isArray(entries) || entries.length === 0) return ''
  const asked = topicWords(String(question || '').slice(0, 4000))
  const back = POINTS_BACK.test(String(question || ''))
  if (asked.size === 0 && !back) return ''
  // A prompt and its answer, as one: they share their time.
  const groups = new Map()
  entries.forEach((entry, index) => {
    const key = `${entry.appId}\0${entry.sessionId}\0${entry.ts}`
    const group = groups.get(key) || { entries: [], index, text: '' }
    group.entries.push(entry)
    group.text += '\n' + entry.content
    groups.set(key, group)
  })
  const picked = []
  for (const group of groups.values()) {
    let shared = 0
    let name = false
    for (const word of topicWords(group.text).keys()) {
      if (!asked.has(word)) continue
      shared++
      if (asked.get(word).name) name = true
    }
    if (shared >= 2 || name || (back && shared >= 1)) picked.push({ group, shared })
  }
  if (picked.length === 0 && back) {
    const newest = [...groups.values()].pop()
    if (newest) picked.push({ group: newest, shared: 0 })
  }
  if (picked.length === 0) return ''
  // The closest first, then the newest; shown oldest first.
  const kept = picked
    .sort((a, b) => b.shared - a.shared || b.group.index - a.group.index)
    .slice(0, RELEVANT_EXCHANGES)
    .sort((a, b) => a.group.index - b.group.index)
  const lines = []
  let used = 0
  for (const { group } of kept) {
    for (const entry of group.entries) {
      const line = `[${entry.appId} ${entry.ts.slice(0, 16)}] ${entry.role}: ${entry.content.slice(0, CONTEXT_CHARS)}`
      if (used + line.length > RELEVANT_CHARS) break
      lines.push(line)
      used += line.length + 1
    }
  }
  if (lines.length === 0) return ''
  return "\n\nFrom the person's earlier chats in PeerSky, picked for this question. Use them only if the question needs them:\n" + lines.join('\n')
}

/** One app's past prompts, newest first, each with its answer. */
export function aiMemoryHistory (entries, appId, limit = 50) {
  const out = []
  for (let i = entries.length - 1; i >= 0 && out.length < limit; i--) {
    const entry = entries[i]
    if (entry.appId !== appId || entry.role !== 'user') continue
    const answer = entries[i + 1]
    if (!answer || answer.role !== 'assistant' || answer.appId !== appId || answer.ts !== entry.ts) continue
    out.push({ prompt: entry.content, answer: answer.content, ts: entry.ts, index: i })
  }
  return out
}

/** The newest entry's time, '' when there is none. */
export function aiMemoryNewest (entries) {
  let newest = ''
  for (const entry of entries) if (entry.ts > newest) newest = entry.ts
  return newest
}

/** The entries without the prompts and answers of one chat. */
export function removeAIMemorySession (entries, appId, sessionId) {
  if (!sessionId) return entries
  return entries.filter((entry) => !(entry.appId === appId && entry.sessionId === sessionId))
}

// Words too common to say what a note is about. English only: in other
// languages the length rule and the rarity across memory do the work.
const COMMON_WORDS = new Set(('about above after again against also among another because been before being below between both cannot could does doing down during each every from further have having here hers herself himself into itself just like more most much must myself never only other ought ours over same shall should some such than that their theirs them themselves then there these they this those through under until upon very want were what when where which while whom will with within without would your yours yourself note notes please thanks thank write make made using used want need know think good great well also really still even just maybe sure okay answer question today tomorrow yesterday time thing things something anything everything nothing people person ').split(' ').filter(Boolean))
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu
const MIN_WORD = 4
// What a note and the new memory must share to call it news: this many
// distinctive words. Once memory holds enough to tell, a word most of it
// says is not distinctive.
const MIN_SHARED = 2
const RARE_FROM = 8
const MAX_SHARE = 0.5
const MAX_NEWS_CHARS = 120000

// Each word once, lower case, with the note's own spelling of it and where
// it first comes. A capital only at the start of a line or a sentence is
// not the word's own ("Cheese or crackers" is about cheese), one in the
// middle of a sentence is ("Kyoto").
function words (text) {
  const out = new Map()
  const value = String(text || '').slice(0, MAX_NEWS_CHARS)
  for (const match of value.matchAll(WORD)) {
    const raw = match[0].replace(/['’-]+$/, '')
    const word = raw.toLowerCase()
    if (word.length < MIN_WORD || COMMON_WORDS.has(word) || /^\d+$/.test(word)) continue
    const before = value.slice(Math.max(0, value.lastIndexOf('\n', match.index - 1) + 1), match.index)
    const opening = /^\s*(?:[-*+#>]+\s*|\d+[.)]\s*)*$/.test(before) || /[.!?:]\s*$/.test(before)
    const spelled = raw === word || opening ? word : raw
    const known = out.get(word)
    if (!known) out.set(word, { raw: spelled, at: match.index })
    else if (spelled !== word && known.raw === word) known.raw = spelled
  }
  return out
}

// A prompt and its answer, as one: they share their time.
function exchanges (entries) {
  const out = new Map()
  for (const entry of entries) {
    const key = `${entry.appId}\0${entry.sessionId}\0${entry.ts}`
    out.set(key, `${out.get(key) || ''}\n${entry.content}`)
  }
  return [...out.values()]
}

/**
 * Whether memory has something new about a note: prompts and answers newer
 * than \`since\` that share distinctive words with it. Local and cheap, no
 * model: a word counts when the note and something new both have it, it is
 * not a common word, and, once memory holds enough to tell, most of memory
 * does not say it. Gives { topic, count } (the note's own spelling of the
 * one or two words it shares most, in the note's order, and how many new
 * exchanges share them) or null.
 */
export function aiMemoryNews (entries, { since = '', text = '' } = {}) {
  if (!since || !Array.isArray(entries) || entries.length === 0) return null
  const newer = exchanges(entries.filter((entry) => entry.ts > since)).map(words)
  if (newer.length === 0) return null
  const noteWords = words(text)
  if (noteWords.size === 0) return null
  const all = exchanges(entries).map(words)
  const seenIn = new Map()
  for (const list of all) for (const word of list.keys()) seenIn.set(word, (seenIn.get(word) || 0) + 1)
  const common = all.length >= RARE_FROM ? Math.floor(all.length * MAX_SHARE) : Infinity
  const shared = new Map()
  for (const list of newer) {
    for (const word of list.keys()) {
      if (!noteWords.has(word) || (seenIn.get(word) || 0) > common) continue
      shared.set(word, (shared.get(word) || 0) + 1)
    }
  }
  if (shared.size < MIN_SHARED) return null
  // Said by the most new exchanges, then the rarest in memory.
  const top = [...shared.keys()]
    .sort((a, b) => (shared.get(b) - shared.get(a)) || (seenIn.get(a) - seenIn.get(b)) || (noteWords.get(a).at - noteWords.get(b).at))
    .slice(0, 2)
    .sort((a, b) => noteWords.get(a).at - noteWords.get(b).at)
  const count = newer.filter((list) => top.some((word) => list.has(word))).length
  return { topic: top.map((word) => noteWords.get(word).raw).join(' and '), count }
}

/**
 * Memory over the backend's private file calls. call(command, payload) is the
 * app's RPC. Writes go one after another; a read is kept after the first.
 */
export function createAIMemory (call) {
  let entries = null
  let task = Promise.resolve()

  async function load () {
    if (entries) return entries
    const reply = await call(RPC_PRIVATE_APP_FILE_READ, { name: AI_MEMORY_FILE })
    if (!reply?.ok) throw new Error(reply?.error || 'Could not read the AI memory')
    entries = parseAIMemory(reply.text)
    return entries
  }

  function save (next) {
    task = task.then(async () => {
      const reply = await call(RPC_PRIVATE_APP_FILE_WRITE, { name: AI_MEMORY_FILE, text: serializeAIMemory(next) })
      if (!reply?.ok) throw new Error(reply?.error || 'Could not save the AI memory')
    }).catch((error) => {
      // What is in memory now may not be on disk: read it again next time.
      entries = null
      console.warn('[AI memory]', error?.message || error)
    })
    return task
  }

  return {
    // AI Chat's: only what bears on the question (aiMemoryContextFor).
    async context (question) {
      try {
        return aiMemoryContextFor(await load(), question)
      } catch {
        return ''
      }
    },
    // The context, and the time of the newest entry in it.
    async contextWithTime () {
      try {
        const all = await load()
        return { text: aiMemoryContext(all), at: aiMemoryNewest(all) }
      } catch {
        return { text: '', at: '' }
      }
    },
    async newest () {
      try {
        return aiMemoryNewest(await load())
      } catch {
        return ''
      }
    },
    async news (options) {
      try {
        return aiMemoryNews(await load(), options)
      } catch {
        return null
      }
    },
    async history (appId, limit) {
      try {
        return aiMemoryHistory(await load(), appId, limit)
      } catch {
        return []
      }
    },
    async add (record) {
      try {
        const next = addAIMemory(await load(), record)
        entries = next
        await save(next)
      } catch {}
    },
    async remove (appId, index) {
      try {
        const all = await load()
        const entry = all[index]
        if (!entry || entry.appId !== appId) return
        const next = all.filter((_, i) => i !== index && !(i === index + 1 && all[i].ts === entry.ts && all[i].role === 'assistant'))
        entries = next
        await save(next)
      } catch {}
    },
    // One chat's prompts and answers, as a deleted chat takes them.
    async removeSession (appId, sessionId) {
      try {
        const all = await load()
        const next = removeAIMemorySession(all, appId, sessionId)
        if (next.length === all.length) return
        entries = next
        await save(next)
      } catch {}
    },
    async clear () {
      entries = []
      await save([])
    }
  }
}
