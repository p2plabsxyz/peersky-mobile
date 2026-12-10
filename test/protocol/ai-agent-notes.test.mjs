import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import b4a from 'b4a'
import * as Y from 'yjs'
import { createAgentNotes, foldNoteName, newPrivateNoteKey, noteNameHash } from '../../backend/ai/agent-notes.mjs'
import { p2pmdNoteHeading, p2pmdNoteTitle } from '../../backend/p2pmd/note-title.mjs'
import { p2pmdNoteTitle as appTitle } from '../../app/p2pmd-note-title.mjs'
import { appendDocumentText, getDocumentState, getEncodedDocumentState, resetDocumentState, subscribeToDocumentUpdates, updateDocumentState } from '../../backend/p2pmd/document.mjs'

// The person's P2PMD notes as an agent reaches them: which notes, what each
// is called, and where a write goes. The notes here are copies in memory,
// kept the way p2pmd/snapshots.mjs keeps them.

class AgentError extends Error {
  constructor (message, code) {
    super(message)
    this.code = code
  }
}

const key = (letter) => `hs://s000${letter.repeat(64)}`

function yjsOf (content) {
  const doc = new Y.Doc()
  doc.getText('content').insert(0, content)
  const state = b4a.toString(Y.encodeStateAsUpdate(doc), 'base64')
  doc.destroy()
  return state
}

function textOf (yjsState) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, b4a.from(yjsState, 'base64'))
  const text = doc.getText('content').toString()
  doc.destroy()
  return text
}

// A phone with these notes: { key: { content, role?, lastOpenedAt?, lines? } }.
function phone (notes = {}, { open = null, live = null, request = null } = {}) {
  const copies = new Map()
  const recent = []
  let at = 1000
  for (const [noteKey, note] of Object.entries(notes)) {
    at += 1000
    recent.push({ key: noteKey, role: note.role || 'host', lastOpenedAt: note.lastOpenedAt ?? at, label: '', ...(note.shared ? { shared: true } : {}) })
    if (note.copy !== false) {
      copies.set(noteKey, { content: note.content, lineAttributions: note.lines || {}, updatedAt: note.updatedAt ?? 0, yjsState: yjsOf(note.content) })
    }
  }
  const given = {}
  const made = []
  let tasks = 0
  const api = createAgentNotes({
    history: () => recent,
    snapshots: {
      load: (noteKey) => (copies.has(noteKey) ? { ...copies.get(noteKey) } : null),
      save: (noteKey, note) => {
        if (api.failSaves) return false
        copies.set(noteKey, { ...note })
        return true
      }
    },
    room: {
      steady: async (task) => {
        tasks++
        return task(open)
      }
    },
    live: live || { text: () => '', append: () => ({ ok: false }), replace: () => ({ ok: false }) },
    request: request || (async () => { throw new Error('no room') }),
    names: {
      noteNames: async () => ({ ...given }),
      nameNote: async (hash, name) => { given[hash] = name },
      noteMade: async (noteKey, name) => { made.push({ key: noteKey, name, at: Date.now() }) },
      madeNotes: async () => made.map((note) => ({ ...note }))
    },
    AgentError
  })
  return { notes: api, copies, recent, given, made, tasks: () => tasks }
}

describe('what a note is called for an agent', () => {
  it('uses the title P2PMD shows, and the app shows the same one', () => {
    for (const text of ['# Reading\n\n- a', 'Bread\nMilk\nEggs', '# Notes\n\n## Garden\ntext', '']) {
      assert.equal(p2pmdNoteTitle(text), appTitle(text))
    }
  })

  it('goes by a note\'s own heading: the first of the highest level, without Markdown', () => {
    assert.equal(p2pmdNoteHeading('# Reading\n\n- a'), 'Reading')
    assert.equal(p2pmdNoteHeading('intro\n\n## Sub\n\n# **Main** _one_\n\n# Second'), 'Main one')
    // As written: P2PMD's list would say "Notes: Garden" and "Shopping List".
    assert.equal(p2pmdNoteHeading('# Notes\n\n## Garden'), 'Notes')
    assert.equal(p2pmdNoteHeading('# SHOPPING LIST'), 'SHOPPING LIST')
    // A line that is all bold titles a note but is not its heading, as on
    // the desktop, so both find the same notes by name.
    assert.equal(p2pmdNoteHeading('**Groceries**\n- milk'), '')
    assert.equal(p2pmdNoteHeading('__Plan__:\ntext'), '')
    assert.equal(p2pmdNoteHeading('**Groceries**\n\n## Fruit'), 'Fruit')
    assert.equal(p2pmdNoteHeading('Reading\n=======\ntext'), 'Reading')
    for (const none of ['', 'just words', '- a\n- b', '```\n# in code\n```']) assert.equal(p2pmdNoteHeading(none), '')
  })

  it('lists the notes this phone has a copy of, the one used last first', async () => {
    const { notes } = phone({
      [key('a')]: { content: '# Reading\n\n- Dune' },
      [key('b')]: { content: '# Groceries\n\n- Milk' },
      // Joined on someone else's device: no copy here.
      [key('c')]: { content: '# Theirs', role: 'client', copy: false },
      // A copy the phone never hosted (a note only joined) is not one either.
      [key('d')]: { content: '# Joined', role: 'client' },
      // No heading: it goes by the title P2PMD's list gives it.
      [key('e')]: { content: 'Bread\nMilk\nEggs' },
      // Nothing in it yet: no name to go by.
      [key('f')]: { content: '' }
    })
    assert.deepEqual(await notes.list(), [{ name: 'Bread, Milk, Eggs' }, { name: 'Groceries' }, { name: 'Reading' }])
  })

  it('finds a note by its whole name only, whatever its capitals and spaces', async () => {
    const { notes } = phone({ [key('a')]: { content: '# Reading list\n\n- Dune' }, [key('b')]: { content: '# Reading\n\nBooks' } })
    assert.equal((await notes.read('reading list')).name, 'Reading list')
    assert.equal((await notes.read('  READING   LIST ')).name, 'Reading list')
    assert.equal((await notes.read('Reading')).text, '# Reading\n\nBooks')
    // Never a part of a name, in either direction.
    for (const name of ['Read', 'Reading l', 'list', 'Reading list 2', '', '   ']) assert.equal(await notes.read(name), null, name)
    assert.equal(foldNoteName(' A  b '), 'a b')
  })

  it('with two notes of one name, reads the one used last and refuses to write', async () => {
    const { notes, copies } = phone({
      [key('a')]: { content: '# Plan\n\nold', lastOpenedAt: 5000 },
      [key('b')]: { content: '# plan\n\nnew', lastOpenedAt: 9000 }
    })
    assert.equal((await notes.read('Plan')).text, '# plan\n\nnew')
    assert.deepEqual(await notes.list(), [{ name: 'plan' }])
    await assert.rejects(notes.append('Plan', 'x'), { code: 'ERR_NOTE_NAME', message: /There are 2 notes named "plan"/ })
    await assert.rejects(notes.write('Plan', 'x'), { code: 'ERR_NOTE_NAME' })
    assert.deepEqual([copies.get(key('a')).content, copies.get(key('b')).content, copies.size], ['# Plan\n\nold', '# plan\n\nnew', 2])
    assert.equal(await notes.made('Plan'), false)
  })
})

describe('a note an agent makes', () => {
  it('is private and starts with its name as a heading, so P2PMD lists it by that name', async () => {
    const { notes, copies, given, made } = phone()
    const result = await notes.write('Reading', '- Dune\n- Hyperion')
    assert.equal(result.made, true)
    assert.match(result.key, /^hs:\/\/s000[0-9a-f]{64}$/)
    const copy = copies.get(result.key)
    assert.equal(copy.content, '# Reading\n\n- Dune\n- Hyperion')
    // What P2PMD's Recent notes will call it.
    assert.equal(p2pmdNoteTitle(copy.content), 'Reading')
    // Its Yjs history gives back the same text, so P2PMD opens it as it is.
    assert.equal(textOf(copy.yjsState), copy.content)
    assert.deepEqual(await notes.read('reading'), { name: 'Reading', text: '# Reading\n\n- Dune\n- Hyperion' })
    // Known as an agent's own by a hash of its key, and handed to Recent notes.
    assert.equal(given[noteNameHash(result.key)], 'Reading')
    assert.deepEqual(made.map((note) => [note.key, note.name]), [[result.key, 'Reading']])
    assert.equal(await notes.made('Reading'), true)
    assert.notEqual(newPrivateNoteKey(), newPrivateNoteKey())
  })

  it('keeps the name it was given where P2PMD\'s list would say something else', async () => {
    // P2PMD's list calls a note headed "Notes" by what follows, and one
    // headed in capitals by calmer words. The name an agent gave still
    // finds it, as its heading.
    const { notes, copies } = phone()
    for (const name of ['Notes', 'Todo', 'SHOPPING LIST']) {
      const { key: noteKey } = await notes.write(name, '- Milk\n- Bread')
      assert.equal(copies.get(noteKey).content, `# ${name}\n\n- Milk\n- Bread`)
      assert.deepEqual(await notes.read(name.toLowerCase()), { name, text: `# ${name}\n\n- Milk\n- Bread` })
    }
    assert.deepEqual((await notes.list()).map((note) => note.name).sort(), ['Notes', 'SHOPPING LIST', 'Todo'])
  })

  it('adds on a new line at the end, and makes the note when there is none', async () => {
    const { notes, copies } = phone()
    const first = await notes.append('Reading', '- one')
    assert.equal(first.made, true)
    const second = await notes.append('reading', '- two')
    assert.deepEqual([second.made, second.key, second.name], [false, first.key, 'Reading'])
    await notes.append('Reading', '- three\n')
    await notes.append('Reading', '- four')
    assert.equal(copies.get(first.key).content, '# Reading\n\n- one\n- two\n- three\n- four')
    assert.equal(textOf(copies.get(first.key).yjsState), copies.get(first.key).content)
    assert.equal(copies.size, 1)
  })

  it('a replace keeps the heading that is its name, so the next write finds the same note', async () => {
    const { notes, copies } = phone()
    const { key: noteKey } = await notes.write('Reading', 'old')
    await notes.write('Reading', 'new text')
    assert.equal(copies.get(noteKey).content, '# Reading\n\nnew text')
    // Text that brings the heading itself is not given a second one.
    await notes.write('reading', '# Reading\n\nwhole note')
    assert.equal(copies.get(noteKey).content, '# Reading\n\nwhole note')
    // Another heading goes under the name.
    await notes.write('Reading', '# Books to read\n\nDune')
    assert.equal(copies.get(noteKey).content, '# Reading\n\n# Books to read\n\nDune')
    assert.deepEqual(await notes.list(), [{ name: 'Reading' }])
    // A new note whose text opens with its own name has it once.
    const made = await notes.write('Films', '# Films\n\nAlien')
    assert.equal(copies.get(made.key).content, '# Films\n\nAlien')
    assert.equal(copies.size, 2)
  })

  it('says so when the copy cannot be saved, and names nothing', async () => {
    const { notes, given, made } = phone()
    notes.failSaves = true
    await assert.rejects(notes.write('Reading', 'x'), { code: 'ERR_NOTE' })
    assert.deepEqual([Object.keys(given).length, made.length], [0, 0])
  })
})

describe('a write to a note the person made', () => {
  it('goes into this phone\'s copy with its Yjs history', async () => {
    const { notes, copies } = phone({ [key('a')]: { content: '# Groceries\n\n- Milk', lines: { 1: { color: '#fff', name: 'Me', clientId: 'x' } } } })
    const before = copies.get(key('a')).yjsState
    await notes.append('Groceries', '- Bread')
    const copy = copies.get(key('a'))
    assert.equal(copy.content, '# Groceries\n\n- Milk\n- Bread')
    // An editor that still has the old history merges with it: the new
    // state holds the old one.
    const doc = new Y.Doc()
    Y.applyUpdate(doc, b4a.from(before, 'base64'))
    Y.applyUpdate(doc, b4a.from(copy.yjsState, 'base64'))
    assert.equal(doc.getText('content').toString(), copy.content)
    // Who wrote the lines above stays for an add, and goes with a replace.
    assert.deepEqual(Object.keys(copy.lineAttributions), ['1'])
    await notes.write('Groceries', 'all new')
    assert.equal(copies.get(key('a')).content, '# Groceries\n\nall new')
    assert.deepEqual(copies.get(key('a')).lineAttributions, {})
    // Not one an agent made.
    assert.equal(await notes.made('Groceries'), false)
  })

  // Closed, the other device's copy may be the newer one: a change written
  // into this phone's copy would be lost there.
  it('is refused for a note that is also on another device, until P2PMD has it open', async (t) => {
    const { notes, copies } = phone({ [key('a')]: { content: '# Shared\n\n- one', shared: true } })
    assert.equal((await notes.read('Shared')).text, '# Shared\n\n- one')
    await assert.rejects(notes.append('Shared', '- two'), { code: 'ERR_NOTE_CLOSED', message: /open it in P2PMD/ })
    await assert.rejects(notes.write('Shared', 'x'), { code: 'ERR_NOTE_CLOSED' })
    assert.equal(copies.get(key('a')).content, '# Shared\n\n- one')
    // Open on this phone, the change goes through the open note.
    resetDocumentState()
    t.after(() => resetDocumentState())
    updateDocumentState('# Shared\n\n- one')
    const open = phone({ [key('a')]: { content: '# Shared\n\n- one', shared: true } }, {
      open: { key: key('a'), role: 'host', port: 1, token: 't' },
      live: { text: () => getDocumentState().content, append: (text) => appendDocumentText(text), replace: (content) => updateDocumentState(content, {}) }
    })
    await open.notes.append('Shared', '- two')
    assert.equal(getDocumentState().content, '# Shared\n\n- one\n- two')
  })

  it('never reads or writes outside the room\'s own turn', async () => {
    const { notes, tasks } = phone({ [key('a')]: { content: '# A' } })
    await notes.list()
    await notes.read('A')
    await notes.append('A', 'x')
    await notes.write('A', 'y')
    await notes.made('A')
    assert.equal(tasks(), 5)
  })
})

describe('a write to the note P2PMD has open', () => {
  it('goes through the open document on a phone that hosts it, as one Yjs change', async (t) => {
    resetDocumentState()
    t.after(() => resetDocumentState())
    updateDocumentState('# Reading\n\n- Dune')
    const updates = []
    const stop = subscribeToDocumentUpdates((event) => updates.push(event))
    t.after(stop)
    // An editor that has the note open, with what it typed and not yet sent.
    const editor = new Y.Doc()
    Y.applyUpdate(editor, b4a.from(getEncodedDocumentState(), 'base64'))
    editor.getText('content').insert(editor.getText('content').length, ' (read twice)')

    const { notes, copies } = phone({ [key('a')]: { content: 'stale copy' } }, {
      open: { key: key('a'), role: 'host', port: 1, token: 't' },
      live: {
        text: () => getDocumentState().content,
        append: (text) => appendDocumentText(text),
        replace: (content) => updateDocumentState(content, {})
      }
    })
    // Read from the open document, not the copy from before it opened.
    assert.equal((await notes.read('Reading')).text, '# Reading\n\n- Dune')
    await notes.append('Reading', '- Hyperion')
    assert.equal(getDocumentState().content, '# Reading\n\n- Dune\n- Hyperion')
    // The copy on disk is the room's to save, as with any edit.
    assert.equal(copies.get(key('a')).content, 'stale copy')
    // The editors hear of it as an edit, and what was typed there stays.
    assert.equal(updates.length, 1)
    Y.applyUpdate(editor, b4a.from(updates[0].update, 'base64'))
    const merged = editor.getText('content').toString()
    assert.ok(merged.includes('- Hyperion') && merged.includes('(read twice)'), merged)
  })

  it('goes to the host through the tunnel on a phone that joined it', async () => {
    const host = new Y.Doc()
    host.getText('content').insert(0, '# Reading\n\n- Dune')
    const calls = []
    const request = async (open, method, path, body) => {
      calls.push([open.port, method, path])
      if (method === 'GET' && path === '/doc') return { content: host.getText('content').toString() }
      if (method === 'GET' && path === '/doc/yjsstate') return { yjsState: b4a.toString(Y.encodeStateAsUpdate(host), 'base64') }
      if (method === 'POST' && path === '/doc/update') {
        Y.applyUpdate(host, b4a.from(body.update, 'base64'))
        return { ok: true }
      }
      throw new Error('unexpected')
    }
    const { notes, copies } = phone({ [key('a')]: { content: '# Reading\n\nold copy' } }, { open: { key: key('a'), role: 'client', port: 4321, token: 't' }, request })
    assert.equal((await notes.read('Reading')).text, '# Reading\n\n- Dune')
    await notes.append('Reading', '- Hyperion')
    assert.equal(host.getText('content').toString(), '# Reading\n\n- Dune\n- Hyperion')
    assert.equal(copies.get(key('a')).content, '# Reading\n\nold copy')
    assert.ok(calls.every(([port]) => port === 4321))
  })

  it('changes nothing, and says why, when the host is away', async () => {
    const { notes, copies } = phone({ [key('a')]: { content: '# Reading\n\n- Dune' } }, {
      open: { key: key('a'), role: 'client', port: 4321, token: 't' },
      request: async () => { throw new Error('gone') }
    })
    await assert.rejects(notes.append('Reading', '- x'), { code: 'ERR_NOTE_AWAY' })
    await assert.rejects(notes.write('Reading', 'x'), { code: 'ERR_NOTE_AWAY' })
    assert.equal(copies.get(key('a')).content, '# Reading\n\n- Dune')
  })

  it('leaves another note that is open alone', async () => {
    const { notes, copies } = phone({ [key('a')]: { content: '# Reading\n\n- Dune' } }, {
      open: { key: key('z'), role: 'host', port: 1, token: 't' },
      live: { text: () => 'the other note', append: () => { throw new Error('wrong note') }, replace: () => { throw new Error('wrong note') } }
    })
    await notes.append('Reading', '- Hyperion')
    assert.equal(copies.get(key('a')).content, '# Reading\n\n- Dune\n- Hyperion')
  })
})

describe('adding to the open note', () => {
  it('adds at the end and refuses what is not text or too long', (t) => {
    resetDocumentState()
    t.after(() => resetDocumentState())
    updateDocumentState('one')
    assert.equal(appendDocumentText('\ntwo').ok, true)
    assert.equal(getDocumentState().content, 'one\ntwo')
    assert.equal(appendDocumentText('').document.content, 'one\ntwo')
    assert.equal(appendDocumentText(5).ok, false)
    assert.equal(appendDocumentText('x'.repeat(10 * 1024 * 1024)).ok, false)
    assert.equal(getDocumentState().content, 'one\ntwo')
  })
})
