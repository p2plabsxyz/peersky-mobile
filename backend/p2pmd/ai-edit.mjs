// An edit to a note by Local AI, kept to the part it is about, as
// PeerSky Desktop's P2PMD does it (src/pages/p2p/p2pmd/ai-edit.js there; keep
// the two alike). The model used to write the whole note again for any edit,
// and the note was replaced with it. Now:
//
//   1. PeerSky works out which part the instruction is about, without a
//      model: the selected text, or the section whose heading and words the
//      instruction names. Nothing clear means the whole note.
//   2. The model gets that part alone and writes it again. Even a very small
//      model does this well, where it cannot follow a find-and-replace format.
//   3. Only the lines that differ go into the note, one change at a time, at
//      the place they belong in the note as it is by then. Lines the model
//      wrote again the same are never touched, and what someone else in the
//      room changed meanwhile stays.
//
// One function, so the editor page runs this very code (server.mjs embeds it
// with toString) and the tests run it in Node. It takes the chatter rules of
// ai-text.mjs, so what the model says around its part never goes in, and its
// paper mark.
export function createP2pmdAiEdit ({ withoutChatter = (text) => String(text ?? ''), hasPaperMark = () => false } = {}) {
  // Above this many separate changes the part goes in as one.
  const MAX_HUNKS = 40
  // Lines either side of this many are compared at most, cell by cell.
  const MAX_DIFF_CELLS = 4000000
  const MAX_HEADING_CHARS = 200
  const MAX_HEADINGS = 2000

  // Words of an instruction that say what to do, not where.
  const PLAIN = new Set(`
the and for with from into onto that this these those then than them they their there here have has had was were are not but you your our its
add adds added insert put write make makes create fix fixes correct change changes rename renames replace remove removes delete deletes drop
translate rewrite rephrase shorten expand update edit move turn give keep use one two new more less after before under above below between
section sections part parts heading headings title paragraph paragraphs line lines sentence sentences word words text note row rows column columns
item items entry entries about called named name each all every please also only just end start top bottom first last next
`.split(/\s+/).filter(Boolean))

  // Words that ask for the whole note.
  const WHOLE = /\b(everywhere|whole|entire|throughout|all (?:the )?(?:sections|headings|paragraphs|typos|lines)|every (?:section|heading|paragraph|line)|each (?:section|heading|paragraph))\b/i

  // A heading's words as the preview shows them (the desktop's outline.js).
  function plainHeading (text) {
    return String(text || '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/`+([^`]*)`+/g, '$1')
      .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
      .replace(/(^|[^\w*])[*_](\S(?:.*?\S)?)[*_](?![\w*])/g, '$1$2')
      .replace(/\$+([^$]*)\$+/g, '$1')
      .replace(/\\([\\`*_{}[\]()#+\-.!|$])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_HEADING_CHARS)
  }

  // Every ATX heading up to `maxLevel`, as { level, text, line, offset }. Not
  // in a code block, an indented code line or an HTML comment.
  function headingsOf (markdown, maxLevel = 6) {
    const out = []
    const text = String(markdown ?? '')
    let fence = null
    let inComment = false
    let offset = 0
    const lines = text.split('\n')
    for (let line = 0; line < lines.length; line++) {
      const value = lines[line]
      const start = offset
      offset += value.length + 1
      if (inComment) {
        if (value.includes('-->')) inComment = false
        continue
      }
      const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(value)
      if (fence) {
        if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null
        continue
      }
      if (mark) {
        if (mark[1][0] !== '`' || !mark[2].includes('`')) {
          fence = mark[1]
          continue
        }
      }
      const opened = value.lastIndexOf('<!--')
      if (opened !== -1 && !value.includes('-->', opened + 4)) {
        inComment = true
        if (/^\s*<!--/.test(value)) continue
      }
      const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(value)
      if (!atx) continue
      const level = atx[1].length
      if (level > maxLevel) continue
      const words = plainHeading(atx[2] || '')
      if (!words) continue
      out.push({ level, text: words, line, offset: start })
      if (out.length >= MAX_HEADINGS) break
    }
    return out
  }

  function wordsIn (text) {
    return (String(text || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [])
  }

  // What a word is compared as: a plural is its singular.
  function root (word) {
    return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word
  }

  // The note's sections: each heading with everything under it, down to the
  // next heading of its level or higher, as { level, heading, start, end }.
  function sectionsOf (note) {
    const text = String(note ?? '')
    const headings = headingsOf(text, 6)
    return headings.map((h, i) => {
      let end = text.length
      for (let j = i + 1; j < headings.length; j++) {
        if (headings[j].level <= h.level) {
          end = headings[j].offset
          break
        }
      }
      // Without the blank lines before the next section.
      while (end > h.offset && /\s/.test(text[end - 1])) end--
      return { level: h.level, heading: h.text, start: h.offset, end }
    })
  }

  function hasTable (text) {
    return /^\s*\|.*\|\s*$/m.test(text) && /^\s*\|?\s*:?-{3,}/m.test(text)
  }

  function hasList (text) {
    return /^\s*(?:[-*+]|\d{1,9}[.)])\s+\S/m.test(text)
  }

  function hasCode (text) {
    return /^ {0,3}(```|~~~)/m.test(text)
  }

  // The part of the note an instruction is about, as { kind, start, end,
  // label }: "selection" for text selected in the note, "section" for the
  // one section the instruction names, "heading" for a heading's own line,
  // "note" when nothing says. `wholeNote`: the ask is about the note as a
  // whole, such as slides asked of a note that is no deck yet. A deck made
  // of one section left the rest of the note on its first slide.
  function editScope (note, instruction, { selStart = 0, selEnd = 0, wholeNote = false } = {}) {
    const text = String(note ?? '')
    // Without the blank lines at its end, which no model writes back.
    const whole = { kind: 'note', start: 0, end: text.trimEnd().length, label: 'the note' }
    if (selEnd > selStart && selEnd <= text.length && text.slice(selStart, selEnd).trim()) {
      // Whole lines, so the model sees what the words belong to.
      let start = text.lastIndexOf('\n', selStart - 1) + 1
      let end = text.indexOf('\n', selEnd)
      if (end === -1) end = text.length
      while (start < end && /\s/.test(text[start])) start++
      while (end > start && /\s/.test(text[end - 1])) end--
      return { kind: 'selection', start, end, label: 'the selected text' }
    }
    const asked = String(instruction || '')
    if (wholeNote || WHOLE.test(asked)) return whole
    const sections = sectionsOf(text)
    if (sections.length < 2) return whole

    const askedLower = asked.toLowerCase()
    const askedWords = [...new Set(wordsIn(asked).map(root))]
    const telling = askedWords.filter((w) => !PLAIN.has(w) && w.length > 2)
    const quoted = [...asked.matchAll(/["“‘'`]([^"”’'`\n]{2,80})["”’'`]/g)].map((m) => m[1].toLowerCase())
    const bodies = sections.map((s) => text.slice(s.start, s.end).toLowerCase())
    const bodyWords = bodies.map((b) => new Set(wordsIn(b).map(root)))
    // In how many sections each word comes: one in most of them tells nothing.
    const spread = (word) => bodyWords.filter((set) => set.has(word)).length

    const scores = sections.map((section, i) => {
      let score = 0
      const heading = section.heading.toLowerCase()
      const headingWords = wordsIn(heading).map(root)
      for (const word of askedWords) {
        if (headingWords.includes(word) && (word.length > 2 || /\d/.test(word))) score += 4
      }
      // The heading itself, said in the instruction, and more so as a
      // section's name: "two ideas for the risks in the Risks section" is
      // about Risks, not Ideas.
      const name = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (heading.length > 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${name}($|[^\\p{L}\\p{N}])`, 'u').test(askedLower)) score += 10
      if (heading.length > 2 && new RegExp(`(^|[^\\p{L}\\p{N}])(${name}["”']? (section|part|heading)|(under|below) (the )?["“']?${name})($|[^\\p{L}\\p{N}])`, 'u').test(askedLower)) score += 8
      for (const word of telling) {
        if (!headingWords.includes(word) && bodyWords[i].has(word) && spread(word) <= Math.max(1, sections.length / 3)) score += 1
      }
      for (const q of quoted) {
        if (bodies[i].includes(q) && bodies.filter((b) => b.includes(q)).length <= 2) score += 6
      }
      const body = text.slice(section.start, section.end)
      if (/\btable|\brow\b|\bcolumn/i.test(asked) && hasTable(body)) score += 3
      if (/\blist\b|\bbullet|\bitem\b|\bcheckbox/i.test(asked) && hasList(body)) score += 2
      if (/\bcode\b|\bsnippet|\bscript\b/i.test(asked) && hasCode(body)) score += 3
      return score
    })

    // The smallest section with the best score: a section inside another
    // shares its words, and the inner one is what was meant.
    let best = -1
    for (let i = 0; i < sections.length; i++) {
      if (scores[i] < 3) continue
      if (best === -1 || scores[i] > scores[best] || (scores[i] === scores[best] && sections[i].end - sections[i].start < sections[best].end - sections[best].start)) best = i
    }
    if (best === -1) return whole
    const inside = (a, b) => sections[a].start >= sections[b].start && sections[a].end <= sections[b].end
    for (let i = 0; i < sections.length; i++) {
      if (i === best || inside(i, best) || inside(best, i)) continue
      // Another section the instruction fits nearly as well: not clear enough.
      if (scores[i] * 1.5 > scores[best]) return whole
    }
    const section = sections[best]
    // A heading with sections under it, when the heading is what is asked
    // about ("change the title to ..."): the heading's own line.
    const hasInner = sections.some((s, i) => i !== best && inside(i, best))
    if (hasInner && /\b(title|heading|headline)\b/i.test(asked)) {
      let end = text.indexOf('\n', section.start)
      if (end === -1) end = text.length
      return { kind: 'heading', start: section.start, end, label: `the heading “${section.heading.slice(0, 60)}”` }
    }
    if (section.start === 0 && section.end >= text.trimEnd().length) return whole
    return { kind: 'section', start: section.start, end: section.end, label: `the “${section.heading.slice(0, 60)}” section` }
  }

  // What the model is told for an edit: the part, and to write that part
  // again. With the whole note it is "document" all through, as before.
  function editMessages (prompt, part, memCtx = '', { whole = false, heading = false, slides = '' } = {}) {
    if (heading) {
      return [
        { role: 'system', content: 'You are a document editor. Apply the user\'s edit instruction to the heading below, which is a heading of a note. Return ONLY the new heading line. Do not add explanations.' + memCtx },
        { role: 'user', content: `Edit instruction: ${prompt}\n\nHeading:\n${part}` }
      ]
    }
    const system = whole
      ? 'You are a document editor. Apply the user\'s edit instruction to the draft below. Return ONLY the complete updated document. Do not add explanations, commentary, or any text outside the document.'
      : 'You are a document editor. Apply the user\'s edit instruction to the part of a note below. Return ONLY the complete updated part. Do not add explanations, commentary, or any text outside it.'
    return [
      { role: 'system', content: system + (slides ? '\n\n' + slides : '') + memCtx },
      { role: 'user', content: whole ? `Edit instruction: ${prompt}\n\nDocument:\n${part}` : `Edit instruction: ${prompt}\n\nPart of the note:\n${part}` }
    ]
  }

  function isHeading (line) {
    return /^ {0,3}#{1,6}(\s|$)/.test(line || '')
  }

  function isTableRule (line) {
    return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('-') && line.includes('|')
  }

  // What a line is compared as. A model writes a table's rule its own way
  // and drops spaces at a line's end: neither is a change anyone asked for.
  function lineKey (line) {
    if (isTableRule(line)) return `|rule ${line.split('|').filter((cell) => cell.includes('-')).length}`
    return line.trimEnd()
  }

  // The model's words as the part's new text: without what it says around
  // them and the code fence it may wrap them in, and with the part's
  // heading back when it left only that out. A paper's mark comes before its
  // own title: a note made over into a paper kept its old heading above the
  // mark, and showed as no paper.
  function cleanRewrite (part, output) {
    let text = withoutChatter(String(output ?? '').replace(/\r\n?/g, '\n'), { original: part })
    const fenced = /^\s*```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/.exec(text)
    if (fenced && !/^\s*```/.test(part)) text = fenced[1]
    text = text.replace(/^\n+/, '').trimEnd()
    const lines = String(part ?? '').split('\n')
    const first = text.split('\n').find((line) => line.trim()) || ''
    if (isHeading(lines[0]) && text && !isHeading(first) && !hasPaperMark(text)) {
      // The heading, and the blank lines under it, as they were.
      let body = 1
      while (body < lines.length && !lines[body].trim()) body++
      text = lines.slice(0, body).join('\n') + '\n' + text
    }
    return text
  }

  // One line changed into another: only the words between what the two
  // start and end with alike.
  function wordHunk (offset, before, after) {
    let head = 0
    while (head < before.length && head < after.length && before[head] === after[head]) head++
    let tail = 0
    while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
    // Out to whole words.
    while (head > 0 && /\S/.test(before[head - 1])) head--
    while (tail > 0 && /\S/.test(before[before.length - tail])) tail--
    return { start: offset + head, end: offset + before.length - tail, text: after.slice(head, after.length - tail) }
  }

  // The changes that turn `before` into `after`, as [{ start, end, text }]:
  // replace before[start, end) with text. By whole lines, and for one line
  // changed into one, by the words that differ in it.
  function diffHunks (before, after) {
    const a = String(before ?? '').split('\n')
    const b = String(after ?? '').split('\n')
    const ka = a.map(lineKey)
    const kb = b.map(lineKey)
    let head = 0
    while (head < a.length && head < b.length && ka[head] === kb[head]) head++
    let tail = 0
    while (tail < a.length - head && tail < b.length - head && ka[a.length - 1 - tail] === kb[b.length - 1 - tail]) tail++
    const n = a.length - head - tail
    const m = b.length - head - tail

    // Runs of lines that differ, as [aFrom, aTo, bFrom, bTo].
    const runs = []
    if (n * m > MAX_DIFF_CELLS) {
      runs.push([head, head + n, head, head + m])
    } else if (n || m) {
      const width = m + 1
      const table = new Uint32Array((n + 1) * width)
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          table[i * width + j] = ka[head + i] === kb[head + j]
            ? table[(i + 1) * width + j + 1] + 1
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
        }
      }
      let i = 0
      let j = 0
      let run = null
      const close = () => {
        if (run) runs.push([head + run[0], head + i, head + run[1], head + j])
        run = null
      }
      while (i < n || j < m) {
        if (i < n && j < m && ka[head + i] === kb[head + j]) {
          close()
          i++
          j++
        } else {
          if (!run) run = [i, j]
          if (j < m && (i === n || table[i * width + j + 1] >= table[(i + 1) * width + j])) j++
          else i++
        }
      }
      close()
    }

    const starts = [0]
    for (let i = 0; i < a.length; i++) starts.push(starts[i] + a[i].length + 1)
    const total = String(before ?? '').length
    return runs.map(([aFrom, aTo, bFrom, bTo]) => {
      const lines = b.slice(bFrom, bTo)
      if (aTo - aFrom === 1 && lines.length === 1) return wordHunk(starts[aFrom], a[aFrom], lines[0])
      if (aTo < a.length) return { start: starts[aFrom], end: starts[aTo], text: lines.map((l) => l + '\n').join('') }
      // To the end of the text, which has no line break after it.
      if (aFrom === 0) return { start: 0, end: total, text: lines.join('\n') }
      return { start: starts[aFrom] - 1, end: total, text: lines.map((l) => '\n' + l).join('') }
    }).filter((h) => h.start !== h.end || h.text)
  }

  // What the model wrote, as changes to the part: { text, hunks } with hunks
  // relative to the part, or { reject } with why it cannot go in.
  function planEdit (part, output, { note = '', kind = 'note', keepTail = false } = {}) {
    const before = String(part ?? '')
    const raw = withoutChatter(String(output ?? ''), { original: before }).trim()
    if (!raw) return { reject: 'empty' }
    if (kind !== 'note' && /^\W*DELETED?\W*$/i.test(raw)) return { text: '', hunks: [{ start: 0, end: before.length, text: '' }] }
    if (kind === 'heading') {
      // One line, with the heading's own marks when the model left them out.
      let line = raw.split('\n').find((l) => l.trim()) || ''
      if (!isHeading(line)) line = `${/^ {0,3}#{1,6}/.exec(before)?.[0] || '#'} ${line.replace(/^[#\s]+/, '').trim()}`
      return { text: line, hunks: diffHunks(before, line) }
    }
    const text = cleanRewrite(before, output)
    if (kind !== 'note') {
      const outside = new Set(headingsOf(String(note), 6).map((h) => h.text))
      for (const h of headingsOf(before, 6)) outside.delete(h.text)
      const strayed = headingsOf(text, 6).filter((h) => outside.has(h.text)).length
      if (strayed >= 2) return { reject: 'strayed' }
    }
    let hunks = diffHunks(before, text)
    // An answer that ran out of room stops part way. Unless the instruction
    // asked for less, the end of the part stays.
    const last = hunks[hunks.length - 1]
    if (keepTail && last && !last.text.trim() && last.end >= before.trimEnd().length && before.slice(last.start, last.end).trim().split('\n').length > 2) {
      hunks = hunks.slice(0, -1)
      return { text: text + before.slice(last.start), hunks, cut: true }
    }
    if (hunks.length > MAX_HUNKS) hunks = [{ start: 0, end: before.length, text }]
    return { text, hunks }
  }

  function nearest (text, needle, at) {
    const after = text.indexOf(needle, Math.max(0, at))
    const before = text.lastIndexOf(needle, Math.max(0, at))
    if (after === -1) return before
    if (before === -1) return after
    return at - before <= after - at ? before : after
  }

  // Where a change goes in the note as it is now: at `expected` when the
  // text it replaces is still there, or at the nearest place that text is.
  // Null when it is gone. A change that only adds goes by the text before it.
  function placeHunk (note, { before, lead = '' }, expected) {
    const text = String(note ?? '')
    const at = Math.max(0, Math.min(expected, text.length))
    if (before) {
      if (text.startsWith(before, at)) return { start: at, end: at + before.length }
      const near = nearest(text, before, at)
      return near === -1 ? null : { start: near, end: near + before.length }
    }
    if (!lead) return { start: at, end: at }
    const tails = [lead, lead.slice(-20), lead.slice(-8)].filter((tail, i, all) => tail && all.indexOf(tail) === i)
    for (const tail of tails) {
      if (text.slice(Math.max(0, at - tail.length), at) === tail) return { start: at, end: at }
    }
    for (const tail of tails) {
      const near = nearest(text, tail, at - tail.length)
      if (near !== -1) return { start: near + tail.length, end: near + tail.length }
    }
    return null
  }

  // The changes ready to go into the note: each with the text it replaces,
  // a little of what comes before it, and where it was in the note when the
  // run began. `lead` is the note's text just before the part, which is all
  // of the note outside the part a change needs to find its place again.
  function hunksFor (part, scope, hunks, lead = '') {
    const before = String(lead ?? '') + String(part ?? '')
    const offset = before.length - String(part ?? '').length
    return hunks.map((h) => ({
      at: scope.start + h.start,
      before: String(part ?? '').slice(h.start, h.end),
      after: h.text,
      lead: before.slice(Math.max(0, offset + h.start - 40), offset + h.start)
    }))
  }

  // One change made in a text: { text, start, end }, or null when its place
  // is gone. `shift` is how far the changes before it moved what follows.
  function applyHunk (note, hunk, shift = 0) {
    const place = placeHunk(note, hunk, hunk.at + shift)
    if (!place) return null
    const text = String(note).slice(0, place.start) + hunk.after + String(note).slice(place.end)
    return { text, start: place.start, end: place.start + hunk.after.length, moved: place.start - hunk.at }
  }

  // Taking changes back, last one first. { text, missed } with how many
  // were gone.
  function undoHunks (note, applied) {
    let text = String(note ?? '')
    let missed = 0
    for (const change of [...applied].reverse()) {
      const place = placeHunk(text, { before: change.after, lead: change.lead }, change.start)
      if (!place) {
        missed++
        continue
      }
      text = text.slice(0, place.start) + change.before + text.slice(place.end)
    }
    return { text, missed }
  }

  // Whether an instruction asks for less of the text, so that an answer
  // that leaves the end out means it.
  function asksForLess (instruction) {
    return /\b(delete|remove|shorten|shorter|short|cut|drop|trim|condense|summari[sz]e|summary|less|fewer|brief|briefer|concise|tl;?dr)\b/i.test(String(instruction || ''))
  }

  // How much the model may write for a part.
  function editTokens (part) {
    return Math.max(700, Math.min(4096, Math.round(String(part || '').length / 2) + 700))
  }

  // How a finished edit is said: "Changed 2 places in the “Plan” section."
  function editSummary (count, label) {
    if (!count) return `Nothing in ${label} was changed.`
    return `Changed ${count} ${count === 1 ? 'place' : 'places'} in ${label}.`
  }

  return { MAX_HUNKS, headingsOf, sectionsOf, editScope, editMessages, cleanRewrite, diffHunks, planEdit, placeHunk, hunksFor, applyHunk, undoHunks, asksForLess, editTokens, editSummary }
}
