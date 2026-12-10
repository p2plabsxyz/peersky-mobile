// A note's title from its own words: its main heading, made clearer by the
// next one when it only says "Notes"; or, with no heading, the first few
// things it lists or the start of what it says. No model is asked, and
// nothing here needs the app: P2PMD's list names a note with it
// (app/p2pmd-note-title.mjs), and an agent finds a note by it
// (ai/agent-notes.mjs), so both always call a note the same.

import { createP2pmdAiText } from './ai-text.mjs'

const { withoutChatter } = createP2pmdAiText()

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

/**
 * A note's own heading: the first of its highest level, without Markdown,
 * as the writer wrote it. '' for a note with none: a line that is all bold
 * names a title, never a note. An agent finds a note by this
 * (ai/agent-notes.mjs), as PeerSky Desktop does.
 */
export function p2pmdNoteHeading (content) {
  const headings = blocksOf(content).filter((b) => b.type === 'heading' && b.level <= 6 && stripMarkdown(b.text))
  if (!headings.length) return ''
  const top = Math.min(...headings.map((h) => h.level))
  return stripMarkdown(headings.find((h) => h.level === top).text)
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
