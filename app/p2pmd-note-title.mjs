// Turns a note's own text into something a person can recognise in a list.
//
// Purely cosmetic. A note is still addressed by its key everywhere that
// matters; this only decides what the key is displayed as.
//
// The name sums up the note from its own words, here on the phone: its main
// heading, made clearer by the next one when it only says "Notes"; or, with
// no heading, the first few things it lists or the start of what it says.
// Never its first line as it is, which was often a model talking ("Here is
// a short shopping list..."). No model is asked: it runs on every save,
// offline, and a model in the AI mesh may be on another device, which would
// send the note there.
//
// The title itself is backend/p2pmd/note-title.mjs, a mirror of note-title.js
// in p2pmd. Keep them in step.

import { p2pmdNoteTitle } from '../backend/p2pmd/note-title.mjs'
import { msg, t, tKey } from './i18n/i18n.mjs'

// The title itself is made in the backend's file, which an agent's notes use
// too (backend/ai/agent-notes.mjs).
export { p2pmdNoteTitle }

// The same rule the editor uses to decide where one slide ends and the next
// begins, so a deck is called a deck for exactly the reason it renders as one.
const SLIDE_BREAK = /(?:\r?\n\r?\n---\r?\n\r?\n|^---\r?\n\r?\n|\r?\n\r?\n---$|^<!-- slide -->$)/m
const IEEE_MARKER = /^\s*<!--\s*ieee\s*-->/i

export const P2PMD_NOTE_KIND_LABELS = {
  note: msg('Note'),
  paper: msg('Research paper'),
  slides: msg('Slides'),
  technical: msg('Technical document')
}

export function p2pmdNoteKind (content, { slides = false } = {}) {
  const text = String(content || '')
  if (IEEE_MARKER.test(text)) return 'paper'
  // The editor already knows whether it split the note into slides. Trusting
  // that beats re-deriving it from a copy of the text that may be truncated.
  if (slides || SLIDE_BREAK.test(text)) return 'slides'
  // The technical template leads with this heading. Once someone rewrites it
  // the note is theirs, and their own heading is the better label anyway.
  if (/^technical documentation\b/i.test(p2pmdNoteTitle(text))) return 'technical'
  return 'note'
}

/**
 * Returns { kind, title, label }. The label is what goes in a list, in the
 * language shown when it was made: the list keeps it as it is.
 */
export function describeP2pmdNote (content, hint) {
  const kind = p2pmdNoteKind(content, hint)
  const title = p2pmdNoteTitle(content)
  const kindLabel = tKey(P2PMD_NOTE_KIND_LABELS[kind])
  return {
    kind,
    title,
    label: title ? t('{kind} - {title}', { kind: kindLabel, title }) : kindLabel
  }
}
