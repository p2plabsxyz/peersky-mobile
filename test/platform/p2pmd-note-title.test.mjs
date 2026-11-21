// A list of keys tells you nothing about which note is which. These names are
// cosmetic, so the bar is that they are recognisable and never wrong in a way
// that matters: the key is still what opens the note.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  describeP2pmdNote,
  p2pmdNoteKind,
  p2pmdNoteTitle
} from '../../app/p2pmd-note-title.mjs'

test('P2PMD names a note after its own heading', () => {
  assert.equal(p2pmdNoteTitle('# Quarterly plan\n\nbody text'), 'Quarterly plan')
  assert.equal(p2pmdNoteTitle('### Deep heading'), 'Deep heading')
  // Setext and trailing hashes are still headings to a reader.
  assert.equal(p2pmdNoteTitle('## Closing thoughts ##'), 'Closing thoughts')
})

test('P2PMD falls back to the first line someone actually typed', () => {
  assert.equal(p2pmdNoteTitle('\n\n   \nsecond line is the first real one'), 'second line is the first real one')
  assert.equal(p2pmdNoteTitle(''), '')
  assert.equal(p2pmdNoteTitle('   \n  \n'), '')
  assert.equal(p2pmdNoteTitle(null), '')
})

// The list showed a note's first line, which was often a model talking:
// "Note - Here is a short shopping list for a...". The same cases as the
// desktop's note-title.test.js.
test('P2PMD sums a note up from its words when it has no heading', () => {
  assert.equal(p2pmdNoteTitle('Here is a short shopping list for a week:\n\n- Bread\n- Milk\n- Eggs\n- Rice'), 'Bread, Milk, Eggs...')
  assert.equal(p2pmdNoteTitle('milk\neggs\nbread'), 'milk, eggs, bread')
  // Seen on this phone: a list a model wrote, with what each thing is in brackets.
  assert.equal(p2pmdNoteTitle('Here is a short shopping list for a quick lunch:\n\n*   Bread (whole or crustless)\n*   Fruit (apples, bananas, or berries)\n*   Cheese or crackers\n*   Pickles'), 'Bread, Fruit, Cheese or crackers...')
  assert.equal(p2pmdNoteTitle('- **Date**: [Insert date]\n- **Client**: Acme'), 'Date, Client')
  assert.equal(p2pmdNoteTitle('| Date | Task | Hours |\n| --- | --- | --- |\n| Mon | Plan | 2 |'), 'Date, Task, Hours')
  assert.equal(p2pmdNoteTitle('We met with the design team today to go over the launch plan and next steps.'), 'We met with the design team today to...')
  assert.equal(p2pmdNoteTitle('```\n# not a heading\n```\n\nReal text here.'), 'Real text here')
})

test('P2PMD makes a heading that only says what kind of note it is say what about', () => {
  assert.equal(p2pmdNoteTitle('# Notes\n\nCall with Dana about the budget. She wants numbers by Friday.'), 'Notes: Call with Dana about the budget')
  assert.equal(p2pmdNoteTitle('## Notes\n\n## Q3 planning call\n\nText'), 'Notes: Q3 planning call')
  assert.equal(p2pmdNoteTitle('# Invoice Template\n\n| **Invoice Number** | **Date** |'), 'Invoice Template')
})

test('P2PMD finds the heading a model or a person wrote any way', () => {
  assert.equal(p2pmdNoteTitle("Sure! Here's your invoice:\n\n---\n\n# INVOICE\n\n**Bill to:** Acme"), 'Invoice')
  assert.equal(p2pmdNoteTitle('**Weekly Plan**\n\n- Mon: gym'), 'Weekly Plan')
  assert.equal(p2pmdNoteTitle('Trip plan\n=========\n\nDay one'), 'Trip plan')
  assert.equal(p2pmdNoteTitle('<!-- ieee -->\n\n## A Sample Research Paper'), 'A Sample Research Paper')
})

test('P2PMD shows the words, not the markdown around them', () => {
  assert.equal(p2pmdNoteTitle('# **Bold** and [a link](http://example.com) here'), 'Bold and a link here')
  assert.equal(p2pmdNoteTitle('# `code` and ~~strike~~'), 'code and strike')
  assert.equal(p2pmdNoteTitle('# <span>markup</span> too'), 'markup too')
})

test('P2PMD cuts a long heading down to one line', () => {
  const title = p2pmdNoteTitle(`# ${'word '.repeat(60)}`)
  assert.ok(title.length <= 51, title)
  assert.match(title, /\.\.\.$/)
})

test('P2PMD tells the four kinds of note apart', () => {
  assert.equal(p2pmdNoteKind('<!-- ieee -->\n\n## A Sample Research Paper'), 'paper')
  assert.equal(p2pmdNoteKind('# Welcome\n\nfirst slide\n\n---\n\n# Slide 2'), 'slides')
  assert.equal(p2pmdNoteKind('## Technical Documentation: Sync Service'), 'technical')
  assert.equal(p2pmdNoteKind('just some notes'), 'note')
  assert.equal(p2pmdNoteKind(''), 'note')
})

test('P2PMD trusts the editor when it says the note is a deck', () => {
  // Only the top of the document is sent, so a slide break further down would
  // otherwise be missed. The editor already knows, so it says so.
  assert.equal(p2pmdNoteKind('# My deck\n\none line only'), 'note')
  assert.equal(p2pmdNoteKind('# My deck\n\none line only', { slides: true }), 'slides')
})

test('P2PMD does not mistake a table for a slide break', () => {
  // A table's separator row is dashes too. Splitting on it would call every
  // note with a table a presentation.
  const table = '# Results\n\n| Model | Score |\n| --- | ---: |\n| Baseline | 78% |\n'
  assert.equal(p2pmdNoteKind(table), 'note')
})

test('P2PMD builds a label from the kind and the name', () => {
  assert.equal(
    describeP2pmdNote('<!-- ieee -->\n\n## Lorem Ipsum').label,
    'Research paper - Lorem Ipsum'
  )
  assert.equal(describeP2pmdNote('# Welcome\n\na\n\n---\n\nb').label, 'Slides - Welcome')
  assert.equal(describeP2pmdNote('plain text').label, 'Note - plain text')
  // Nothing typed yet is still worth naming as something.
  assert.equal(describeP2pmdNote('').label, 'Note')
})
