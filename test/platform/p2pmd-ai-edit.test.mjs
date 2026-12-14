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
  asksAboutTitle,
  newTitleIn,
  titleLine,
  asksToAddOnly,
  addsAtStart,
  changedWords,
  appliedWords,
  editProgress,
  MAX_HUNKS,
  EDIT_PRESENCE_PENALTY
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
  const plan = planEdit(part, scope.title ? titleLine(scope, part) : output, { note, kind: scope.kind, keepTail: !asksForLess(ask), addOnly: asksToAddOnly(ask), atStart: addsAtStart(ask) })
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
    // A heading named for a new name is its own line, and the new name goes in as it is.
    assert.equal(partFor('Rename the heading "Notes" to "Tips".').scope.label, 'the heading “Notes”')
    assert.equal(partFor('Rename the heading "Notes" to "Tips".').scope.title, 'Tips')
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

  // Qwen3.5's model card asks for a presence penalty of 1.5, which the phone
  // puts in where a request names none (backend/ai/sampling.mjs). It pushed
  // Qwen3.5 0.8B off the words it was to write again: it pasted today's date
  // and the ask into notes. As on the desktop, an edit names none.
  test('runs with no presence penalty, whichever part of the note it is about', async () => {
    assert.equal(EDIT_PRESENCE_PENALTY, 0)
    const untitled = 'Call the plumber today, it is urgent.\nThe kitchen tap has been leaking since Monday.\n'
    const line = NOTE.indexOf('We arrive on Friday')
    const asks = [
      [untitled, 'Add a title.', {}, 'title'],
      [NOTE, 'Write the title in capital letters.', {}, 'heading'],
      [NOTE, 'Fix the typo in the Plan section.', {}, 'section'],
      [NOTE, 'Make it bold.', { selStart: line, selEnd: line + 19 }, 'selection'],
      [NOTE, 'Add a cat emoji after the second sentence.', {}, 'note']
    ]
    for (const [note, ask, selection, kind] of asks) {
      assert.equal(ai.chooseMode(ask, note), 'edit', ask)
      assert.equal(editScope(note, ask, selection).kind, kind, ask)
    }
    // Each goes with the one request the editor sends for an edit.
    const server = await readFile(new URL('../../backend/p2pmd/server.mjs', import.meta.url), 'utf8')
    const start = server.slice(server.indexOf("const started = await callNativeBridge('ai-start', {"), server.indexOf('if (started.error) throw'))
    assert.match(start, /\n\s+\.\.\.\(mode === 'edit' \? \{ presencePenalty: aiEdit\.EDIT_PRESENCE_PENALTY \} : \{\}\)\n/)
  })
})

describe('the changes that go into the note', () => {
  test('are the words that differ, for a typo or a new date', () => {
    const { text, applied } = edit(NOTE, 'Fix the typo in the Plan section.', '## Plan\n\nWe arrive on Friday and stay for four nights. The hotel is near the river.')
    assert.equal(text, NOTE.replace('nigths', 'nights'))
    assert.deepEqual(applied.map((c) => [c.before, c.after]), [['nigths', 'nights']])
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
    assert.deepEqual(cut.hunks.map((h) => h.text), ['!'])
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
    const { text, applied } = edit(NOTE, 'Update the table: flights cost 250 EUR now, and add Food, 150 EUR.', '## Budget\n\n| Item | Cost |\n| --- | --- |\n| Flights | 250 EUR |\n| Hotel | 480 EUR |\n| Food | 150 EUR |')
    assert.equal(applied.length, 2)
    assert.deepEqual(undoHunks(text, applied), { text: NOTE, missed: 0 })
    const later = text.replace('- Passport', '- Passport and visa')
    assert.equal(undoHunks(later, applied).text, NOTE.replace('- Passport', '- Passport and visa'))
  })

  // By the words changed: one emoji put in read as "500 words".
  test('are said when done, by the words they changed', () => {
    assert.equal(editSummary(1, 'the “Plan” section', 1), 'Changed 1 word in the “Plan” section.')
    assert.equal(editSummary(12, 'the note', 3), 'Changed 12 words in the note.')
    assert.equal(editSummary(0, 'the note', 2), 'Changed 2 places in the note.')
    assert.equal(editSummary(0, 'the note'), 'Nothing in the note was changed.')
  })
})

const WATER = `# The Water Cycle

Water moves between the sea, the air and the land all the time.

## Evaporation

The sun warms the surface of oceans, lakes and rivers. Some of the water turns into vapour and rises into the air. Plants also give off water through their leaves.

## Changes in the cycle

A warmer climate speeds the cycle up.

## Key words

- Evaporation
- Condensation
`

describe("the note's title, asked for by name", () => {
  test("is the main heading's line, with the title given going in as it is, the rest untouched", () => {
    const ask = 'change the title of doc to "ABC"'
    assert.deepEqual(editScope(WATER, ask), { kind: 'heading', start: 0, end: 17, label: 'the title', title: 'ABC' })
    const { text, applied } = edit(WATER, ask, 'ABC')
    assert.equal(text, WATER.replace('# The Water Cycle', '# ABC'))
    assert.equal(applied.length, 1)
    // Said in other ways.
    for (const [said, title] of [['rename this note to Porto plan.', 'Porto plan'], ['Call this note "ABC"', 'ABC'], ['the title should be ABC', 'ABC'], ['change the name of the doc to ABC', 'ABC'], ['Change the title to Trip to Porto', 'Trip to Porto'], ['set the title: Rain and Snow', 'Rain and Snow']]) {
      assert.equal(editScope(WATER, said).title, title, said)
      assert.equal(editScope(WATER, said).label, 'the title', said)
    }
    assert.equal(newTitleIn('change the title "Go to Rome" to "Go to Paris"'), 'Go to Paris')
  })

  test('goes to the model when the ask says what the title should be like', () => {
    for (const said of ['make the title shorter', 'put an emoji in the title', 'add an emoji to the title', 'change the title to something catchier', 'translate the title to Spanish', "set the title to today's date", 'Change the title to be more catchy', 'Make the title bold']) {
      const scope = editScope(WATER, said)
      assert.equal(scope.label, 'the title', said)
      assert.equal(scope.title, undefined, said)
    }
  })

  test('is not the title for what goes near it, other titles, or more than the title', () => {
    assert.equal(asksAboutTitle('add a paragraph under the title'), false)
    assert.equal(asksAboutTitle('add an emoji after the title'), true)
    assert.equal(asksAboutTitle('make all section titles bold'), false)
    assert.equal(asksAboutTitle('use title case for the headings'), false)
    assert.equal(asksAboutTitle('give the table a title'), false)
    assert.equal(asksAboutTitle('add a title to the table'), false)
    assert.equal(asksAboutTitle('change the title to ABC and add a summary'), false)
    assert.notEqual(editScope(WATER, 'add a paragraph under the title').label, 'the title')
    // 'the' and 'change' are not the 'Changes in the cycle' heading's.
    assert.equal(editScope(WATER, 'change the title to ABC and add a summary').kind, 'note')
  })

  test('is a new heading on top of a note with none', () => {
    const plain = 'Water moves between the sea and the air.\n\nIt matters.\n'
    const scope = editScope(plain, 'change the title of doc to "ABC"')
    assert.deepEqual(scope, { kind: 'title', start: 0, end: 0, label: 'the title', title: 'ABC' })
    assert.equal(edit(plain, 'change the title of doc to "ABC"', '').text, '# ABC\n\n' + plain)
    // Without a title given, the model writes one from the note.
    const [system, user] = editMessages('add a title', '', '', { titleOf: plain })
    assert.match(system.content, /Return ONLY the title/)
    assert.ok(user.content.includes('Water moves'))
    assert.deepEqual(planEdit('', 'Title: The Water Cycle\n\nMore words.', { kind: 'title' }).hunks, [{ start: 0, end: 0, text: '# Title: The Water Cycle\n\n' }])
    assert.deepEqual(planEdit('', '## Sea and Air', { kind: 'title' }).hunks, [{ start: 0, end: 0, text: '# Sea and Air\n\n' }])
    // Under front matter.
    assert.equal(editScope('---\ntags: a\n---\n\nText.\n', 'rename this note to X').start, 17)
  })

  test("is another section's heading when the ask names that section", () => {
    const scope = editScope(WATER, 'change the title of the Evaporation section to "Vapour"')
    assert.equal(scope.label, 'the heading “Evaporation”')
    assert.equal(scope.title, 'Vapour')
    assert.equal(edit(WATER, 'change the title of the Evaporation section to "Vapour"', '').text, WATER.replace('## Evaporation', '## Vapour'))
  })
})

describe('a small edit stays small', () => {
  test('changes only the words that differ, though the model wrote a whole paragraph again', () => {
    const ask = 'Fix the spelling in the Evaporation section.'
    const output = WATER.slice(WATER.indexOf('## Evaporation'), WATER.indexOf('\n\n## Changes')).replace('warms', 'heats').replace('vapour', 'vapor')
    const { text, applied } = edit(WATER, ask, output)
    assert.equal(text, WATER.replace('warms', 'heats').replace('vapour', 'vapor'))
    assert.deepEqual(applied.map((c) => [c.before, c.after]), [['warms', 'heats'], ['vapour', 'vapor']])
    assert.equal(appliedWords(applied), 2)
  })

  test('keeps all that was there for an ask to add, when the model gave back the addition alone', () => {
    const ask = 'put an emoji next to the evaporation part'
    assert.equal(asksToAddOnly(ask), true)
    const { text, applied } = edit(WATER, ask, '☁️')
    assert.equal(text, WATER.replace('through their leaves.', 'through their leaves. ☁️'))
    assert.equal(appliedWords(applied), 1)
    // Or when it left a paragraph out and added nothing.
    const whole = edit(WATER, 'add an emoji at the end of the first sentence', WATER.replace('Water moves between the sea, the air and the land all the time.\n\n', ''))
    assert.equal(whole.text, WATER)
    assert.equal(whole.applied.length, 0)
    // And for the title.
    assert.equal(edit(WATER, 'add an emoji to the title', '💧').text, WATER.replace('# The Water Cycle', '# The Water Cycle 💧'))
    assert.equal(edit(WATER, 'put an emoji before the title', '💧').text, WATER.replace('# The Water Cycle', '# 💧 The Water Cycle'))
  })

  // What the 0.8B model gave back, asked for an emoji next to Evaporation.
  test('puts an emoji where the model wrote it, and keeps the rest', () => {
    const ask = 'put an emoji next to the evaporation part'
    const section = WATER.slice(WATER.indexOf('## Evaporation'), WATER.indexOf('\n\n## Condensation'))
    // The heading without its marks, and nothing after it.
    assert.equal(edit(WATER, ask, '☁️ Evaporation').text, WATER.replace('## Evaporation', '## ☁️ Evaporation'))
    // The heading alone: the emoji goes after it, not into the paragraph.
    assert.equal(edit(WATER, ask, '## Evaporation ☁️').text, WATER.replace('## Evaporation', '## Evaporation ☁️'))
    // Two emojis in the paragraph, and the rest of it cut off.
    const cut = section.replace('The sun', '☀️ The sun').replace('rivers. Some', 'rivers. 🌬️ Some').slice(0, 140)
    const two = edit(WATER, ask, cut)
    assert.equal(two.text, WATER.replace('The sun', '☀️ The sun').replace('rivers. Some', 'rivers. 🌬️ Some'))
    assert.equal(appliedWords(two.applied), 2)
    // Before a full stop, and in place of a word, which stays.
    const first = 'add an emoji at the end of the first sentence'
    assert.equal(edit(WATER, first, WATER.replace('all the time.', 'all the time 🌊.')).text, WATER.replace('all the time.', 'all the time 🌊.'))
    assert.equal(edit(WATER, first, WATER.replace('the sea,', 'the 🌊,')).text, WATER.replace('the sea,', 'the sea 🌊,'))
  })

  test('puts in what was added and nothing the model wrote another way', () => {
    const part = WATER.slice(WATER.indexOf('## Key words'), WATER.trimEnd().length)
    const output = '## Key words\n\n- Evaporating\n- Condensation\n- Precipitation'
    const { text } = edit(WATER, 'Add precipitation to the key words list.', output)
    assert.equal(text, WATER.replace(part, part + '\n- Precipitation'))
    // An ask that also changes is not one only to add.
    assert.equal(asksToAddOnly('Add a row and fix the typo'), false)
    assert.equal(asksToAddOnly('Shorten it and add a line'), false)
    assert.equal(asksToAddOnly('Put the list in order'), false)
  })

  // Each change found its place by the text before it in the note as it
  // was, though the changes before it had gone in by then: an emoji after a
  // changed word was left out, and Undo missed a change.
  test('puts in every change after another, and Undo takes them all out', () => {
    const cat = String.fromCodePoint(0x1F431)
    for (const [note, output] of [
      ['I like cats.\n\nMore text here.\n', `I love cats ${cat}.\n\nMore text here.\n`],
      ['I like cats.\nMore here.\n', 'I love cats\nMore here.\n']
    ]) {
      const { text, applied, missed } = edit(note, 'Change like to love.', output)
      assert.equal(missed, 0)
      assert.equal(text, output)
      assert.equal(applied.length, 2)
      assert.deepEqual(undoHunks(text, applied), { text: note, missed: 0 })
    }
  })

  test('puts small changes where they go, a few hundred times over', () => {
    let seed = 11
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed / 0x7fffffff
    }
    const pick = (list) => list[Math.floor(random() * list.length)]
    const words = 'the water cycle moves water between land sea and sky rain falls from clouds sun heats the sea'.split(' ')
    const marks = ['\u{1F327}', '\u2600\uFE0F', '\u{1F44D}\u{1F3FD}', '\u{1F30A}', '!', ',']
    const sentence = () => Array.from({ length: 4 + Math.floor(random() * 8) }, () => pick(words)).join(' ') + '.'
    let edits = 0
    let missed = 0
    let wrong = 0
    let undone = 0
    for (let k = 0; k < 300; k++) {
      const part = '# Notes\n\n' + Array.from({ length: 1 + Math.floor(random() * 4) }, () => sentence() + ' ' + sentence()).join('\n\n') + '\n'
      // One word changed, and an emoji or a mark added just after it.
      const said = part.split(' ')
      const i = 3 + Math.floor(random() * (said.length - 4))
      said[i] = pick(words) === said[i] ? said[i] + 's' : pick(words)
      const j = Math.min(said.length - 1, i + 1 + Math.floor(random() * 2))
      said[j] += ' ' + pick(marks)
      const plan = planEdit(part, said.join(' '), { kind: 'note', note: part })
      if (plan.reject) continue
      edits++
      let text = part
      let shift = 0
      let gone = 0
      const applied = []
      for (const hunk of hunksFor(part, { start: 0, end: part.length }, plan.hunks)) {
        const done = applyHunk(text, hunk, shift)
        if (!done) {
          gone++
          continue
        }
        shift = done.start - hunk.at + hunk.after.length - hunk.before.length
        applied.push({ start: done.start, before: hunk.before, after: hunk.after, lead: hunk.lead })
        text = done.text
      }
      if (gone) missed++
      else if (text !== plan.text) wrong++
      const back = undoHunks(text, applied)
      if (!gone && (back.missed || back.text !== part)) undone++
    }
    assert.ok(edits > 250, `only ${edits} edits`)
    assert.deepEqual({ missed, wrong, undone }, { missed: 0, wrong: 0, undone: 0 })
  })

  test('says how far along it is as a share of the part, never a count of words', () => {
    assert.equal(editProgress('', 'abcd'), '1%')
    assert.equal(editProgress('ab', 'abcd'), '50%')
    assert.equal(editProgress('abcdefgh', 'abcd'), '99%')
    assert.equal(editProgress('ab', ''), '')
    assert.equal(changedWords('vapour', 'vapor'), 1)
    assert.equal(changedWords('', ' 💧'), 1)
    assert.equal(changedWords(',', ''), 0)
    assert.equal(changedWords('the hotel', 'a new motel'), 3)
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

  // One emoji put in read "Editing the note... 500 words", "Changed 1 place",
  // and the note jumped up and down as it was brought to each change.
  test('says how far an edit has come and the words it changed, and brings the note to the first change only', async () => {
    const server = await readFile(new URL('../../backend/p2pmd/server.mjs', import.meta.url), 'utf8')
    const progress = server.slice(server.indexOf('function showAiProgress('), server.indexOf('let aiFromNews = false'))
    assert.match(progress, /const progress = aiEdit\.editProgress\(answer, job\.meta\.part \|\| ''\)/)
    assert.doesNotMatch(progress, /'Editing ' \+ job\.meta\.scope\.label \+ '\.\.\. ' \+ words/)
    assert.match(server, /aiEdit\.editSummary\(result\.words \?\? aiEdit\.appliedWords\(result\.applied\), scope\.label, result\.count\)/)
    assert.match(server, /aiEdit\.planEdit\(part, raw, \{ note: input\.value, kind: scope\.kind, keepTail, addOnly: addOnly === true, atStart: atStart === true \}\)/)
    assert.match(server, /meta\.addOnly = aiEdit\.asksToAddOnly\(prompt\)/)
    const apply = server.slice(server.indexOf('async function applyAiEdit('), server.indexOf('function undoAiEdit('))
    assert.match(apply, /if \(!shown && !document\.hidden\) revealAiPlace\(place\.start\)\n\s+shown = true/)
    // No pause while the note is out of sight, where each took a second or more.
    assert.match(apply, /const wait = \(\) => \(document\.hidden \? null : aiSleep\(pause\)\)/)
    assert.doesNotMatch(apply, /aiSleep\(pause\)\n/)
  })

  test('keeps what is in sight where it is when a change goes in above it', async () => {
    const server = await readFile(new URL('../../backend/p2pmd/server.mjs', import.meta.url), 'utf8')
    const code = server.slice(server.indexOf('function applyAiChange('), server.indexOf('// The editor scrolled to a place in the note'))
    const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n')
    const input = {
      value: lines(50),
      selectionStart: 0,
      selectionEnd: 0,
      scrollTop: 400,
      get scrollHeight () { return this.value.split('\n').length * 20 },
      setSelectionRange (start, end) { this.selectionStart = start; this.selectionEnd = end },
      dispatchEvent () {}
    }
    // eslint-disable-next-line no-new-func
    const applyAiChange = new Function('input', 'preview', 'renderPreview', 'Event', 'getComputedStyle', 'newline', `${code}; return applyAiChange`)(
      input, { hidden: true }, () => {}, class { constructor (type) { this.type = type } }, () => ({ lineHeight: '20px' }), '\n'
    )
    // Three lines in at line 2, above line 20 at the top: line 20 stays at the top.
    const at = input.value.indexOf('line 2\n')
    applyAiChange(at, at, 'new 1\nnew 2\nnew 3\n')
    assert.equal(input.scrollTop, 460)
    // Below what is in sight: nothing moves.
    const below = input.value.indexOf('line 45')
    applyAiChange(below, below, 'more\n')
    assert.equal(input.scrollTop, 460)
  })

  test('puts a title given word for word in with no model, and a title written by the model is said by its words', async () => {
    const server = await readFile(new URL('../../backend/p2pmd/server.mjs', import.meta.url), 'utf8')
    assert.match(server, /if \(scope\.title\) \{\n\s+await applyAiTitle\(prompt, scope, part\)\n\s+return\n\s+\}/)
    const title = server.slice(server.indexOf('async function applyAiTitle('), server.indexOf('async function followAiJob('))
    assert.match(title, /aiEdit\.planEdit\(part, aiEdit\.titleLine\(scope, part\), \{ kind: scope\.kind \}\)/)
    assert.match(title, /setAiStatus\('Done\. The title is now “' \+ scope\.title \+ '”\.'\)/)
    assert.match(title, /setAiStatus\('The title is already “' \+ scope\.title \+ '”\.'\)/)
    assert.doesNotMatch(title, /ai-start/)
    assert.match(server, /titleOf: scope\.kind === 'title' \? draft : ''/)
    assert.match(server, /'Done\. The title is now “' \+ plan\.text\.replace\(/)
  })
})
