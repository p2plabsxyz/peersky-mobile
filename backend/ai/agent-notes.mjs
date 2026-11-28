import { createHash, randomBytes } from 'node:crypto'
import b4a from 'b4a'
import * as Y from 'yjs'
import { p2pmdNoteHeading, p2pmdNoteTitle } from '../p2pmd/note-title.mjs'

// The person's P2PMD notes, as an agent's tools reach them (the SDK's
// agentTools `notes`): list, read, write and add to. The rules are the ones
// PeerSky Desktop keeps, so a note means the same on both.
//
// Which notes: the ones this phone keeps a copy of, that is the notes in
// P2PMD's Recent notes that it hosts (its own, and those a linked device sent
// with their text). A note only joined on someone else's device has no copy
// here and is not one of them.
//
// What a note is called:
// 1. Its own heading: the first heading of the highest level, without
//    Markdown (p2pmd/note-title.mjs). A note with no heading goes by the
//    title P2PMD's list gives it. A note with neither has no name and is
//    left out.
// 2. A name finds a note only when it is the same, but for capitals and
//    extra spaces. Never a part of a name.
// 3. Two notes with one name: a read takes the one used last, and a write is
//    refused, so it never lands in the wrong one.
// 4. A note an agent makes is private and starts with "# name", an empty
//    line, then the text. A replace keeps a note's heading, so its name
//    holds.
//
// Where a write goes: into the note P2PMD has open, when it is that one, as
// one Yjs change through the room, so the editor shows it and nothing typed
// meanwhile is lost. Otherwise into this phone's copy, with its Yjs history,
// which is what P2PMD opens the note from next time. A note that is also on
// another of the person's devices is written only while it is open: closed,
// the other device's copy may be the newer one, and the change would be
// lost there.

const NOTE_KEY = /^hs:\/\/[a-z0-9]{32,256}$/i
const MAX_NOTE_NAME = 120
// A note is at most this long, as P2PMD has it (p2pmd/document.mjs).
const MAX_NOTE_CHARS = 10 * 1024 * 1024
const NAME_CONTEXT = 'peersky-agent-note:'

/** A new private note's address: hs://s000 and 32 random bytes in hex. */
export function newPrivateNoteKey () {
  return `hs://s000${b4a.toString(randomBytes(32), 'hex')}`
}

/** What a note's name is kept under: a hash of its key, never the key. */
export function noteNameHash (key) {
  return createHash('sha256').update(NAME_CONTEXT + String(key).trim()).digest('hex')
}

// A name as it is compared: capitals and extra spaces do not matter.
export function foldNoteName (name) {
  return String(name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
}

function cleanName (name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE_NAME)
}

// The heading a note made by an agent starts with.
function headingFor (name) {
  return `# ${name}`
}

// Whether a text opens with this name as its heading already.
function opensWith (text, name) {
  const first = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*(?:\n|$)/.exec(text)
  return !!first && foldNoteName(p2pmdNoteHeading(`# ${first[1]}`)) === foldNoteName(name)
}

// A note's text under its name as a heading, so the name holds.
function under (name, text) {
  if (opensWith(text, name)) return text
  return text ? `${headingFor(name)}\n\n${text}` : headingFor(name)
}

// A copy's Yjs document, with its history when the saved state gives back
// the text it was saved with, else a new one of the text.
function docOf (snapshot) {
  if (typeof snapshot.yjsState === 'string' && snapshot.yjsState) {
    const doc = new Y.Doc()
    try {
      Y.applyUpdate(doc, b4a.from(snapshot.yjsState, 'base64'))
      if (doc.getText('content').toString() === snapshot.content) return doc
    } catch {}
    doc.destroy()
  }
  const fresh = new Y.Doc()
  if (snapshot.content) fresh.getText('content').insert(0, snapshot.content)
  return fresh
}

/**
 * @param {object} options
 * @param {Function} options.history () -> the recent notes, [{ key, role,
 *   lastOpenedAt, shared }], as P2PMD keeps them.
 * @param {{ load: Function, save: Function }} options.snapshots This
 *   phone's copies (p2pmd/snapshots.mjs).
 * @param {{ steady: Function }} options.room steady(task) runs task(room)
 *   while no note is opening or closing; room is the open one ({ key, role,
 *   port, token }) or null.
 * @param {{ text: Function, append: Function, replace: Function }}
 *   options.live The open note's document when this phone hosts it.
 * @param {Function} options.request (room, method, path, body) -> the JSON
 *   an open note's local port answers, for one this phone joined.
 * @param {object} options.names The store's noteNames, nameNote, noteMade
 *   and madeNotes.
 * @param {Function} options.AgentError The SDK's, for what the model is told.
 */
export function createAgentNotes ({ history, snapshots, room, live, request, names, AgentError, now = Date.now }) {
  const fail = (message, code = 'ERR_NOTE') => new AgentError(message, code)

  // Every note this phone has a copy of, the one used last first, each with
  // its name. open: the room, when P2PMD has that note open now.
  async function all (open) {
    const given = await names.noteNames()
    const made = await names.madeNotes()
    const seen = new Set()
    const notes = []
    const kept = await history()
    const recent = [
      ...(Array.isArray(kept) ? kept : []),
      ...made.map((note) => ({ key: note.key, role: 'host', lastOpenedAt: note.at }))
    ]
    for (const entry of recent) {
      const key = typeof entry?.key === 'string' ? entry.key.trim() : ''
      if (!NOTE_KEY.test(key) || entry.role !== 'host' || seen.has(key)) continue
      seen.add(key)
      const isOpen = open?.key === key
      const copy = snapshots.load(key)
      if (!copy && !isOpen) continue
      let content = copy ? copy.content : ''
      if (isOpen && open.role === 'host') content = live.text()
      const heading = p2pmdNoteHeading(content)
      const name = cleanName(heading || p2pmdNoteTitle(content))
      // A note with no heading and no words yet has no name to go by.
      if (!name) continue
      const used = Math.max(Number(entry.lastOpenedAt) || 0, Number(copy?.updatedAt) || 0)
      notes.push({ key, name, heading, made: given[noteNameHash(key)] !== undefined, shared: entry.shared === true, content, copy, used, open: isOpen ? open.role : '' })
    }
    return notes.sort((a, b) => b.used - a.used)
  }

  function named (notes, name) {
    const wanted = foldNoteName(name)
    return wanted ? notes.filter((note) => foldNoteName(note.name) === wanted) : []
  }

  // The note a read means: the one used last.
  function find (notes, name) {
    return named(notes, name)[0] || null
  }

  // The note a write means, null for none yet. Two of one name are refused,
  // and so is one whose newest copy may be on another device.
  function target (notes, name) {
    const found = named(notes, name)
    if (found.length > 1) throw fail(`There are ${found.length} notes named "${found[0].name}". Ask the person to rename one of them in P2PMD first. Nothing was changed`, 'ERR_NOTE_NAME')
    const note = found[0] || null
    if (note && note.shared && !note.open) {
      throw fail(`The note "${note.name}" is also on another of the person's devices. Ask the person to open it in P2PMD on this phone first, then try again. Nothing was changed`, 'ERR_NOTE_CLOSED')
    }
    return note
  }

  // The text of a note as it is now. One open from another device is read
  // there, where the newest of it is.
  async function textOf (note, open) {
    if (note.open === 'client') {
      const reply = await request(open, 'GET', '/doc').catch(() => null)
      if (typeof reply?.content !== 'string') throw fail(`The note "${note.name}" is open from another device that cannot be reached now`, 'ERR_NOTE_AWAY')
      return reply.content
    }
    return note.content
  }

  // The whole note, from the text an agent writes in its place: its
  // heading stays on top, so its name holds.
  function whole (note, text) {
    return note.heading ? under(note.heading, text) : text
  }

  // One change to a note, wherever the note is now. change(ytext) makes it.
  async function apply (note, open, { append = '', replace = null }) {
    if (note.open === 'host') {
      const done = replace === null ? live.append(append) : live.replace(replace)
      if (!done?.ok) throw fail(done?.error || `The note "${note.name}" could not be changed`)
      return
    }
    if (note.open === 'client') {
      const state = await request(open, 'GET', '/doc/yjsstate').catch(() => null)
      if (typeof state?.yjsState !== 'string') throw fail(`The note "${note.name}" is open from another device that cannot be reached now. Nothing was changed`, 'ERR_NOTE_AWAY')
      const doc = new Y.Doc()
      try {
        Y.applyUpdate(doc, b4a.from(state.yjsState, 'base64'))
        const before = Y.encodeStateVector(doc)
        change(doc, { append, replace })
        const update = b4a.toString(Y.encodeStateAsUpdate(doc, before), 'base64')
        const reply = await request(open, 'POST', '/doc/update', { update }).catch(() => null)
        if (reply?.ok !== true) throw fail(`The note "${note.name}" is open from another device that did not take the change. Nothing was changed`, 'ERR_NOTE_AWAY')
      } finally {
        doc.destroy()
      }
      return
    }
    const doc = docOf(note.copy)
    try {
      change(doc, { append, replace })
      const saved = snapshots.save(note.key, {
        content: doc.getText('content').toString(),
        // Who wrote which line no longer holds once the text is replaced.
        lineAttributions: replace === null ? note.copy.lineAttributions : {},
        updatedAt: now(),
        yjsState: b4a.toString(Y.encodeStateAsUpdate(doc), 'base64')
      })
      if (!saved) throw fail(`The note "${note.name}" could not be saved`)
    } finally {
      doc.destroy()
    }
  }

  function change (doc, { append, replace }) {
    const text = doc.getText('content')
    doc.transact(() => {
      if (replace !== null) {
        if (text.length > 0) text.delete(0, text.length)
        if (replace) text.insert(0, replace)
        const authors = doc.getMap('lineAttributions')
        for (const key of [...authors.keys()]) authors.delete(key)
      } else if (append) {
        text.insert(text.length, append)
      }
    }, 'agent')
    if (text.length > MAX_NOTE_CHARS) throw fail('The note would be too long')
  }

  // A new private note, named: a copy on this phone that P2PMD opens and
  // hosts like any other of its notes.
  async function make (name, text) {
    const key = newPrivateNoteKey()
    const content = under(name, text)
    if (content.length > MAX_NOTE_CHARS) throw fail('The note would be too long')
    const doc = new Y.Doc()
    try {
      doc.getText('content').insert(0, content)
      const saved = snapshots.save(key, { content, lineAttributions: {}, updatedAt: now(), yjsState: b4a.toString(Y.encodeStateAsUpdate(doc), 'base64') })
      if (!saved) throw fail(`The note "${name}" could not be saved`)
    } finally {
      doc.destroy()
    }
    await names.nameNote(noteNameHash(key), name)
    await names.noteMade(key, name)
    return key
  }

  return {
    /** [{ name }], the note used last first, each name once. */
    list () {
      return room.steady(async (open) => {
        const seen = new Set()
        const out = []
        for (const note of await all(open)) {
          const folded = foldNoteName(note.name)
          if (seen.has(folded)) continue
          seen.add(folded)
          out.push({ name: note.name })
        }
        return out
      })
    },

    /** { name, text } with the note's own name, or null for no such note. */
    read (name) {
      return room.steady(async (open) => {
        const note = find(await all(open), name)
        if (!note) return null
        return { name: note.name, text: await textOf(note, open) }
      })
    },

    /** Whether the one note of this name is one an agent made. */
    made (name) {
      return room.steady(async (open) => {
        const found = named(await all(open), name)
        return found.length === 1 && found[0].made === true
      })
    },

    /** Makes the note, or replaces all of its text. */
    write (name, text) {
      return room.steady(async (open) => {
        const clean = cleanName(name)
        if (!clean) throw fail('A note needs a name', 'ERR_BAD_ARGUMENTS')
        const note = target(await all(open), clean)
        if (!note) return { name: clean, key: await make(clean, String(text ?? '')), made: true }
        await apply(note, open, { replace: whole(note, String(text ?? '')) })
        return { name: note.name, key: note.key, made: false }
      })
    },

    /** Adds text on a new line at the end, or makes the note with it. */
    append (name, text) {
      return room.steady(async (open) => {
        const clean = cleanName(name)
        if (!clean) throw fail('A note needs a name', 'ERR_BAD_ARGUMENTS')
        const added = String(text ?? '')
        const note = target(await all(open), clean)
        if (!note) return { name: clean, key: await make(clean, added), made: true }
        if (!added) return { name: note.name, key: note.key, made: false }
        const content = await textOf(note, open)
        const gap = content === '' || content.endsWith('\n') ? '' : '\n'
        await apply(note, open, { append: gap + added })
        return { name: note.name, key: note.key, made: false }
      })
    }
  }
}
