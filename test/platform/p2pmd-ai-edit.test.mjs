import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import { createP2pmdAiEdit } from '../../backend/p2pmd/ai-edit.mjs'
import { createP2pmdAiText } from '../../backend/p2pmd/ai-text.mjs'

// An edit asked of Local AI ("change the date to...", "add a row
// for...") made the model write the whole note again, and the note was
// replaced with it. As on the desktop (p2pmd's ai-edit.js and its tests),
// the edit is kept to the part it is about and only the lines that differ
// go in.

const ai = createP2pmdAiText()
const {
  editScope,
  sectionsOf,
  editMessages,
  cleanRewrite,
  diffHunks,
  planEdit,
  hunksFor,
  applyHunk,
  placeHunk,
  undoHunks,
  editSummary,
  asksForLess,
  editTokens,
  MAX_HUNKS
} = createP2pmdAiEdit(ai)

const NOTE = `# Trip to Lisbon

## Plan

We arrive on Friday and stay for four nigths. The hotel is near the river.

## Budget

| Item | Cost |
| --- | --- |
| Flights | 220 EUR |
| Hotel | 480 EUR |

## Packing list

- Passport
- Charger
- Umbrella
- Sunscreen

## Notes

The tram 28 is crowded in the afternoon, so we go early in the morning.
`

const partFor = (ask, selection) => {
  const scope = editScope(NOTE, ask, selection)
  return { scope, part: NOTE.slice(scope.start, scope.end) }
}

// The whole edit, as the editor does it: plan, then each change at its place.
function edit (note, ask, output, { then = (text) => text } = {}) {
  const scope = editScope(note, ask)
  const part = note.slice(scope.start, scope.end)
  const plan = planEdit(part, output, { note, kind: scope.kind, keepTail: !asksForLess(ask) })
  let text = note
  let shift = 0
  const applied = []
  let missed = 0
  for (const hunk of hunksFor(part, scope, plan.hunks || [], note.slice(Math.max(0, scope.start - 40), scope.start))) {
    text = then(text)
    const done = applyHunk(text, hunk, shift)
    if (!done) {
      missed++
      continue
    }
    shift = done.start - hunk.at + hunk.after.length - hunk.before.length
    applied.push({ start: done.start, before: hunk.before, after: hunk.after, lead: hunk.lead })
    text = done.text
  }
  return { text, applied, missed, plan, scope }
}

describe('the part of the note an edit is about', () => {
  test('is the section the instruction names, or holds what it is about', () => {
    assert.equal(partFor('Fix the typo in the Plan section.').part, '## Plan\n\nWe arrive on Friday and stay for four nigths. The hotel is near the river.')
    assert.equal(partFor('Rename the heading "Notes" to "Tips".').scope.label, 'the “Notes” section')
    assert.ok(partFor('Add a row to the table: Food, 150 EUR.').part.startsWith('## Budget'))
    assert.ok(partFor('Delete Umbrella from the packing list.').part.startsWith('## Packing list'))
  })

  test('is the whole note when nothing says where, or two sections fit as well', () => {
    assert.equal(editScope(NOTE, 'Make it shorter.').kind, 'note')
    assert.equal(editScope(NOTE, 'Make it shorter.').end, NOTE.length - 1)
    assert.equal(editScope(NOTE, 'Rename Plan to Schedule everywhere.').kind, 'note')
    const two = '# A\n\n## Costs in May\n\nRent.\n\n## Costs in June\n\nRent.\n'
    assert.equal(editScope(two, 'Add food to the costs.').kind, 'note')
    assert.equal(editScope(two, 'Add food to the costs in June.').label, 'the “Costs in June” section')
  })

  test('is the section named as one, though the instruction says another heading\'s word', () => {
    const plan = '# Garden app\n\n## Ideas\n\n- A map of gardens\n\n## Budget\n\n2000 EUR.\n\n## Risks\n\nFew people sign up in winter.\n'
    assert.equal(editScope(plan, 'Add two ideas to fix the risks in the Risks section.').label, 'the “Risks” section')
    assert.equal(editScope(plan, 'Under Risks, add two ideas to fix them.').label, 'the “Risks” section')
    assert.equal(editScope(plan, 'Add two ideas to the risks.').kind, 'note')
  })

  test('is the heading\'s own line for a title with sections under it, and the selection by whole lines', () => {
    const { scope, part } = partFor('Change the title to Trip to Porto')
    assert.equal(part, '# Trip to Lisbon')
    assert.equal(scope.kind, 'heading')
    assert.deepEqual(planEdit(part, 'Trip to Porto', { note: NOTE, kind: 'heading' }).hunks, [{ start: 10, end: 16, text: 'Porto' }])
    const from = NOTE.indexOf('Charger')
    const selected = partFor('Make these two one line.', { selStart: from + 2, selEnd: NOTE.indexOf('Umbrella') + 3 })
    assert.equal(selected.scope.kind, 'selection')
    assert.equal(selected.part, '- Charger\n- Umbrella')
    const nested = '# Doc\n\n## Setup\n\nIntro.\n\n### Linux\n\napt.\n\n### Mac\n\nbrew.\n\n## Usage\n\nRun it.\n'
    assert.equal(nested.slice(sectionsOf(nested)[1].start, sectionsOf(nested)[1].end), '## Setup\n\nIntro.\n\n### Linux\n\napt.\n\n### Mac\n\nbrew.')
  })

  test('goes to the model alone, with room for it and a good deal more', () => {
    const { part } = partFor('Fix the typo in the Plan section.')
    const [system, user] = editMessages('Fix the typo in the Plan section.', part)
    assert.match(system.content, /Return ONLY the complete updated part/)
    assert.ok(user.content.includes('four nigths'))
    assert.ok(!user.content.includes('Packing list'))
    assert.equal(editTokens(part), 742)
    assert.equal(editTokens('x'.repeat(20000)), 4096)
  })
})

describe('the changes that go into the note', () => {
  test('are the words that differ, for a typo or a new date', () => {
    const { text, applied } = edit(NOTE, 'Fix the typo in the Plan section.', '## Plan\n\nWe arrive on Friday and stay for four nights. The hotel is near the river.')
    assert.equal(text, NOTE.replace('nigths', 'nights'))
    assert.deepEqual(applied.map((c) => [c.before, c.after]), [['nigths.', 'nights.']])
    const dated = edit(NOTE, 'Change the date in the plan to Saturday.', '## Plan\n\nWe arrive on Saturday and stay for four nigths. The hotel is near the river.')
    assert.equal(dated.text, NOTE.replace('on Friday', 'on Saturday'))
    assert.equal(dated.applied.length, 1)
  })

  test('are the new row alone, whatever the model did with the rule and the heading', () => {
    const { text, applied } = edit(NOTE, 'Add a row to the table: Food, 150 EUR.', '| Item | Cost |\n| :--- | :--- |\n| Flights | 220 EUR |\n| Hotel | 480 EUR |\n| Food | 150 EUR |')
    assert.equal(text, NOTE.replace('| Hotel | 480 EUR |\n', '| Hotel | 480 EUR |\n| Food | 150 EUR |\n'))
    assert.deepEqual(applied.map((c) => [c.before, c.after]), [['', '\n| Food | 150 EUR |']])
  })

  test('leave what the model says around its part out', () => {
    const { text, applied } = edit(NOTE, 'Add a row to the table: Food, 150 EUR.',
      'Here is the updated section with the new row:\n\n```markdown\n## Budget\n\n| Item | Cost |\n| --- | --- |\n| Flights | 220 EUR |\n| Hotel | 480 EUR |\n| Food | 150 EUR |\n```\n\nLet me know if you\'d like any other changes!')
    assert.equal(applied.length, 1)
    assert.equal(text, NOTE.replace('| Hotel | 480 EUR |\n', '| Hotel | 480 EUR |\n| Food | 150 EUR |\n'))
    assert.equal(cleanRewrite('## A\n\nold', 'Sure! Here\'s the revised part:\n\n## A\n\nnew'), '## A\n\nnew')
    assert.equal(planEdit('# Trip to Lisbon', 'Here\'s the new heading:\n\n# Trip to Porto', { note: NOTE, kind: 'heading' }).text, '# Trip to Porto')
  })

  test('are none when the model wrote the part again as it was, and one when there are too many', () => {
    const { part } = partFor('Fix the typo in the Plan section.')
    assert.deepEqual(planEdit(part, part + '\n', { note: NOTE, kind: 'section' }).hunks, [])
    const before = Array.from({ length: 120 }, (_, i) => `line ${i}`).join('\n')
    const after = before.split('\n').map((l, i) => (i % 2 ? l : l + '!')).join('\n')
    assert.equal(planEdit(before, after).hunks.length, 1)
    assert.ok(diffHunks(before, after).length > MAX_HUNKS)
  })

  test('are turned away when the model wrote past its part, and keep the end when it stopped short', () => {
    const { part } = partFor('Fix the typo in the Plan section.')
    assert.deepEqual(planEdit(part, NOTE.replace('nigths', 'nights'), { note: NOTE, kind: 'section' }), { reject: 'strayed' })
    const log = '## Log\n\nOne.\n\nTwo.\n\nThree.\n\nFour.'
    const cut = planEdit(log, '## Log\n\nOne!\n\nTwo.', { kind: 'section', keepTail: true })
    assert.equal(cut.cut, true)
    assert.deepEqual(cut.hunks.map((h) => h.text), ['One!'])
  })

  test('go where their text is by then, keep what someone else wrote, and count what is gone', () => {
    const theirs = (text) => (text.includes('PEER') ? text : text.replace('# Trip to Lisbon\n', '# Trip to Lisbon\n\nPEER wrote this line meanwhile.\n'))
    const kept = edit(NOTE, 'Fix the typo in the Plan section.', '## Plan\n\nWe arrive on Friday and stay for four nights. The hotel is near the river.', { then: theirs })
    assert.equal(kept.missed, 0)
    assert.ok(kept.text.includes('PEER wrote this line') && kept.text.includes('four nights.'))
    const gone = edit(NOTE, 'Fix the typo in the Plan section.', '## Plan\n\nWe arrive on Friday and stay for four nights. The hotel is near the river.', { then: (text) => text.replace('four nigths.', 'five nights!') })
    assert.equal(gone.missed, 1)
    assert.deepEqual(placeHunk('- milk\n- eggs\n\nLater:\n\n- milk\n', { before: '- milk' }, 25), { start: 23, end: 29 })
  })

  test('are taken back by Undo, the AI\'s alone', () => {
    const { text, applied } = edit(NOTE, 'Add a row to the table: Food, 150 EUR.', '## Budget\n\n| Item | Cost |\n| --- | --- |\n| Flights | 250 EUR |\n| Hotel | 480 EUR |\n| Food | 150 EUR |')
    assert.equal(applied.length, 2)
    assert.deepEqual(undoHunks(text, applied), { text: NOTE, missed: 0 })
    const later = text.replace('- Passport', '- Passport and visa')
    assert.equal(undoHunks(later, applied).text, NOTE.replace('- Passport', '- Passport and visa'))
  })

  test('are said when done', () => {
    assert.equal(editSummary(1, 'the “Plan” section'), 'Changed 1 place in the “Plan” section.')
    assert.equal(editSummary(2, 'the note'), 'Changed 2 places in the note.')
    assert.equal(editSummary(0, 'the note'), 'Nothing in the note was changed.')
  })
})

describe('the editor', () => {
  test('runs this very code, and puts an edit in change by change with the AI caret', async () => {
    const server = await readFile(new URL('../../backend/p2pmd/server.mjs', import.meta.url), 'utf8')
    assert.match(server, /const embeddedAiEdit = createP2pmdAiEdit\.toString\(\)/)
    assert.match(server, /const aiEdit = \(\$\{embeddedAiEdit\}\)\(aiText\)/)
    // An edit goes to the model as its part, never as the whole note to write again.
    assert.match(server, /aiEdit\.editScope\(draft, prompt, \{ \.\.\.freshAiSelection\(\), wholeNote: makeOver \}\)/)
    assert.match(server, /aiEdit\.editMessages\(prompt, part, '', \{ heading: scope\.kind === 'heading'/)
    // Without memory, as on the desktop, unless Update came from news in memory.
    assert.match(server, /memory: \(mode !== 'edit' && !fitted\) \|\| fromNews,/)
    assert.match(server, /aiFromNews = true\n\s+runAi\(\)/)
    const apply = server.slice(server.indexOf('async function applyAiEdit('), server.indexOf('function undoAiEdit('))
    assert.match(apply, /aiEdit\.placeHunk\(input\.value, hunk, hunk\.at \+ shift\)/)
    assert.match(apply, /setAiCaret\(/)
    assert.doesNotMatch(apply, /replaceNoteWithAi/)
    // Said when done, and the box is empty for the next one.
    assert.match(server, /'Done\. ' \+ aiEdit\.editSummary\(/)
    assert.match(server, /function clearAiPrompt\(\)/)
  })
})
