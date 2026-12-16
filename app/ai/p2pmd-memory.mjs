// Which P2PMD notes AI wrote or changed with memory as context, and how new
// that memory was, so the note can say quietly when memory has something
// newer about it (p2pmd-ai.ts, ai-memory.mjs aiMemoryNews). Never
// automatic: the person chooses Update or Dismiss. Nothing is kept or shown
// while memory is off.
//
// Notes go by a hash of their key, never the key itself, in one of the app's
// private files, locked with the chat key (backend/hyper/private-app-files.mjs).

import { RPC_PRIVATE_APP_FILE_READ, RPC_PRIVATE_APP_FILE_WRITE } from '../../backend/rpc/commands.mjs'

export const P2PMD_AI_NOTES_FILE = 'p2pmd-ai-notes.json'
export const MAX_AI_NOTES = 200
const NOTE = /^[0-9a-f]{64}$/
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/

function cleanTime (value) {
  return typeof value === 'string' && TIME.test(value) ? value : ''
}

/** The notes in a file's text: { [note]: { used, since, at } }, checked. */
export function parseP2pmdAINotes (text) {
  let raw = null
  try {
    raw = typeof text === 'string' && text ? JSON.parse(text) : null
  } catch {}
  const out = new Map()
  for (const [note, entry] of Object.entries(raw?.notes && typeof raw.notes === 'object' ? raw.notes : {})) {
    if (!NOTE.test(note) || !entry || typeof entry !== 'object') continue
    const since = cleanTime(entry.since)
    if (!since) continue
    out.set(note, { used: cleanTime(entry.used), since, at: Number.isSafeInteger(entry.at) ? entry.at : 0 })
  }
  return trim(out)
}

// The most recently written notes, at most MAX_AI_NOTES.
function trim (notes) {
  if (notes.size <= MAX_AI_NOTES) return notes
  return new Map([...notes].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_AI_NOTES))
}

export function serializeP2pmdAINotes (notes) {
  return JSON.stringify({ version: 1, notes: Object.fromEntries(trim(notes)) })
}

/**
 * A note AI just wrote with memory: `used` the newest memory it was given,
 * `since` the newest memory once its own prompt and answer were kept, so
 * only what comes after counts as new. A note written or edited without
 * memory is not one: an emoji put in made the note offer an update from
 * memory.
 */
export function noteWrittenWithMemory (notes, note, { used, since }, now = Date.now()) {
  if (!NOTE.test(note) || !cleanTime(used) || !cleanTime(since)) return notes
  const next = new Map(notes)
  next.set(note, { used: cleanTime(used), since, at: now })
  return trim(next)
}

/** The person dismissed what was new: only what comes after it counts now. */
export function noteNewsDismissed (notes, note, since, now = Date.now()) {
  const entry = notes.get(note)
  if (!entry || !cleanTime(since)) return notes
  const next = new Map(notes)
  next.set(note, { ...entry, since, at: now })
  return next
}

/** Over the backend's private file calls, as ai-memory.mjs. */
export function createP2pmdAINotes (call) {
  let notes = null
  let task = Promise.resolve()

  async function load () {
    if (notes) return notes
    const reply = await call(RPC_PRIVATE_APP_FILE_READ, { name: P2PMD_AI_NOTES_FILE })
    if (!reply?.ok) throw new Error(reply?.error || 'Could not read the notes AI wrote')
    notes = parseP2pmdAINotes(reply.text)
    return notes
  }

  function save (next) {
    notes = next
    task = task.then(async () => {
      const reply = await call(RPC_PRIVATE_APP_FILE_WRITE, { name: P2PMD_AI_NOTES_FILE, text: serializeP2pmdAINotes(next) })
      if (!reply?.ok) throw new Error(reply?.error || 'Could not save the notes AI wrote')
    }).catch((error) => {
      notes = null
      console.warn('[P2PMD AI]', error?.message || error)
    })
    return task
  }

  return {
    async get (note) {
      try {
        return (await load()).get(note) || null
      } catch {
        return null
      }
    },
    async written (note, times) {
      try {
        await save(noteWrittenWithMemory(await load(), note, times))
      } catch {}
    },
    async dismissed (note, since) {
      try {
        await save(noteNewsDismissed(await load(), note, since))
      } catch {}
    }
  }
}
