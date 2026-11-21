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
// Mirror of note-title.js in p2pmd. Keep them in step.

import { createP2pmdAiText } from '../backend/p2pmd/ai-text.mjs'
import { msg, t, tKey } from './i18n/i18n.mjs'

const { withoutChatter } = createP2pmdAiText()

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

// Long enough to tell two notes apart, short enough for one line on a phone.
const MAX_TITLE_LENGTH = 48
// A name made from a note's words, not its heading, says this many at most.
const MAX_TITLE_WORDS = 8
// Things listed in a name made from a list.
const MAX_TITLE_ITEMS = 3
// Headings that only say what kind of thing a note is, or nothing about it.
const GENERIC = /^(?:(?:my |new |untitled )?(?:notes?|untitled|title|heading|header|introduction|intro|overview|summary|abstract|contents|table of contents|draft|document|template|todo|to-?do|to do|list|details|info|information|misc|miscellaneous)|(?:section|chapter|part|page|slide|step) \d+)$/i

function stripMarkdown (value) {
  return String(value || '')
    // Link and image text is what a reader sees; the target is noise here.
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]+/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// A name written in capitals reads as one in a list: "INVOICE" is "Invoice".
// Short words and ones with digits stay, as they are likely names.
function calmCapitals (text) {
  if (!/[A-Z]/.test(text) || /[a-z]/.test(text)) return text
  return text.replace(/[A-Z][A-Z'’]+/g, (word) => (word.length <= 2 ? word : word[0] + word.slice(1).toLowerCase()))
}

// The note as blocks a name can be made from: headings with their level, the
// items of lists, table rows and lines of words. Not code, comments or front
// matter, and not what a model said around the note.
function blocksOf (content) {
  let text = String(content || '').replace(/\r\n?/g, '\n')
  text = text.replace(/^---\n(?:[\w-]+:.*\n)+---\n/, '')
  text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  const lines = withoutChatter(text).split('\n')
  const blocks = []
  let fence = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = null
      continue
    }
    if (mark) {
      fence = mark[1]
      continue
    }
    if (!line.trim()) {
      blocks.push({ type: 'gap' })
      continue
    }
    const atx = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line)
    if (atx) {
      blocks.push({ type: 'heading', level: atx[1].length, text: atx[2] })
      continue
    }
    // A line of words with === or --- right under it is a heading too.
    const under = lines[i + 1] || ''
    if (!/^\s*(?:[-*+>|]|\d{1,9}[.)])/.test(line) && /^ {0,3}(?:=+|-+)\s*$/.test(under)) {
      blocks.push({ type: 'heading', level: under.trim()[0] === '=' ? 1 : 2, text: line })
      i++
      continue
    }
    // A line that is all bold reads as a heading, below a real one.
    const bold = /^\s*(\*\*|__)(?![*_])(.+?)\1\s*:?\s*$/.exec(line)
    if (bold) {
      blocks.push({ type: 'heading', level: 7, text: bold[2] })
      continue
    }
    const item = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line)
    if (item) {
      blocks.push({ type: 'item', text: item[1] })
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(line)) blocks.push({ type: 'row', cells: line.split('|').map(stripMarkdown).filter(Boolean) })
      continue
    }
    blocks.push({ type: 'text', text: line })
  }
  return blocks
}

function words (text, max) {
  const all = stripMarkdown(text).split(' ').filter(Boolean)
  return all.length > max ? `${all.slice(0, max).join(' ')}...` : all.join(' ')
}

// What the first thing in these blocks is about, in a few words: the first
// items of a list ("Bread, Milk, Eggs..."), a table's column names, or the
// start of the first sentence.
function summaryOf (blocks) {
  const at = blocks.findIndex((b) => b.type === 'item' || b.type === 'row' || b.type === 'text')
  if (at === -1) return ''
  const first = blocks[at]
  const run = []
  for (let i = at; i < blocks.length && blocks[i].type === first.type; i++) run.push(blocks[i])
  if (first.type === 'row') return first.cells.slice(0, 4).join(', ')
  // Short lines one under another read as a list too.
  const listed = first.type === 'item' || (run.length > 1 && run.every((b) => stripMarkdown(b.text).split(' ').length <= 5))
  if (listed) {
    const names = run.map((b) => {
      const plain = stripMarkdown(b.text)
      // "Date: [Insert date]" is a list of dates and more.
      const label = /^([^:]{1,40}):\s/.exec(plain)
      // What it is, without what is said of it in brackets.
      const name = (label ? label[1] : plain).replace(/\s*[([][^)\]]*[)\]]/g, '').trim() || plain
      return words(name, 4).replace(/\.\.\.$/, '')
    }).filter(Boolean)
    const shown = names.slice(0, MAX_TITLE_ITEMS).join(', ')
    return names.length > MAX_TITLE_ITEMS ? `${shown}...` : shown
  }
  const sentence = stripMarkdown(run.map((b) => b.text).join(' ')).split(/(?<=[.!?])\s|:\s/)[0]
  return words(sentence.replace(/[.!?]+$/, ''), MAX_TITLE_WORDS)
}

export function p2pmdNoteTitle (content) {
  const blocks = blocksOf(content)
  const headings = blocks.filter((b) => b.type === 'heading' && stripMarkdown(b.text))
  let candidate = ''
  if (headings.length) {
    // A heading is what the writer chose to call it: the first of the
    // highest level.
    const top = Math.min(...headings.map((h) => h.level))
    const main = headings.find((h) => h.level === top)
    candidate = stripMarkdown(main.text)
    // "Notes" says what it is, not what about: the next heading, or the
    // start of what comes after, says that.
    if (GENERIC.test(candidate)) {
      const after = blocks.slice(blocks.indexOf(main) + 1)
      const next = after.find((b) => b.type === 'heading' && stripMarkdown(b.text) && !GENERIC.test(stripMarkdown(b.text)))
      const about = next ? stripMarkdown(next.text) : summaryOf(after)
      if (about) candidate = `${candidate}: ${about}`
    }
  } else {
    candidate = summaryOf(blocks)
  }
  candidate = calmCapitals(stripMarkdown(candidate)).replace(/[\s:;,-]+$/, '')
  if (!candidate) return ''
  return candidate.length > MAX_TITLE_LENGTH
    ? `${candidate.slice(0, MAX_TITLE_LENGTH).trimEnd()}...`
    : candidate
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
