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
  // Words in a changed run of lines, compared the same way.
  const MAX_WORD_CELLS = 1000000
  // What of a note with no heading goes to the model for a title.
  const TITLE_NOTE_CHARS = 3000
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

  // Whether the instruction says a heading's words, as a name.
  function saysHeading (heading, asked) {
    const name = String(heading).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return name.length > 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${name}($|[^\\p{L}\\p{N}])`, 'u').test(String(asked).toLowerCase())
  }

  // An ask about the note's own title: "change the title to ABC", "rename
  // this note", "put an emoji in the title". Not a section's, a slide's or a
  // table's title, not title case, and not "a paragraph under the title",
  // which is about what goes under it. "Change the title of doc to ABC" went
  // to the whole note: its words named no heading, and the small model wrote
  // ABC as the whole note, offered to go in as one more line.
  const TITLE_WORDS = /\b(?:title|headline)\b|\b(?:main|top|first)\s+heading\b|\b(?:re-?name|re-?title|call|name)\s+(?:(?:the|this|my|our)\s+)?(?:note|doc|document|page|draft|file)\b(?!['’]s)|\b(?:re-?name|re-?title)\s+it\b|\bname\s+of\s+(?:the|this|my)\s+(?:note|doc|document|page|draft|file)\b|\b(?:note|doc|document|page|file)(?:['’]s)?\s+name\b/i
  const OTHER_TITLES = /\b(?:section|slide|table|column|row|chart|figure|image|picture|photo|link|card|list|chapter|part|paragraph|song|book|movie|film|video|article|post)(?:['’]s)?\s+(?:title|headline)\b|\b(?:section|slide|table|column|chart|figure|image|picture|list)\s+(?:a|an|its|the)\s+(?:new\s+)?(?:title|headline)\b|\b(?:title|headline)\s+(?:of|for|in|on|to)\s+(?:the\s+|this\s+|that\s+|a\s+|an\s+|each\s+|every\s+|all\s+)?(?:\S+\s+)?(?:section|slide|table|column|row|chart|figure|image|picture|link|card|list|chapter|part|paragraph)s?\b|\btitle\s+case\b|\btitles\b|\bheadlines\b|\b(?:each|every|all)\b.{0,30}\b(?:title|headline)\b/i
  const NEXT_TO_TITLE = /\b(?:under|below|beneath|after|before|above|following)\s+(?:the\s+|this\s+|my\s+)?(?:main\s+)?(?:title|headline|heading)\b/i
  const SMALL_THING = /\b(?:emojis?|emoticons?|icons?|symbols?|characters?|letters?|words?|numbers?|dates?|years?|tags?|exclamation|question mark|full stop|period|colon|dash|hyphen)\b|[^\p{L}\p{N}\s.,;:!?'"“”‘’()[\]{}<>@#$%^&*_+=|\\/-]/u
  const OTHER_WORK = /\b(?:and|then|also|plus)\s+(?:also\s+)?(?:add|make|fix|remove|delete|write|insert|put|change|translate|shorten|expand|rewrite|update|move|summari[sz]e|correct|turn|list)\b/i

  function asksAboutTitle (instruction) {
    const asked = String(instruction || '')
    if (!TITLE_WORDS.test(asked) || OTHER_TITLES.test(asked) || OTHER_WORK.test(asked)) return false
    return !NEXT_TO_TITLE.test(asked) || SMALL_THING.test(asked)
  }

  // The new title an ask gives word for word: in quotes, or after "to" or
  // "as" ("Change the title to Trip to Porto", 'Call this note "ABC"'). Null
  // when it says what the title should be like instead ("make the title
  // shorter", "change the title to something catchier"), which the model
  // writes.
  const SETS_TITLE = /\b(?:change|changes|set|rename|renames|retitle|update|call|name|title|switch|replace|edit|make)\b/i
  const REWORDS_TITLE = /\b(?:translate|shorten|expand|rewrite|rephrase|reword|improve|fix|correct|capitali[sz]e|summari[sz]e|simplify|lengthen)\b/i
  const TITLE_ANCHOR = /\b(?:title|headline|heading|name|re-?name[sd]?|re-?title[sd]?|call(?:ed)?|named)\b/i
  const QUOTED = /"([^"\n]{1,200})"|“([^”\n]{1,200})”|‘([^’\n]{1,200})’|`([^`\n]{1,200})`|(?<![\p{L}\p{N}])'([^'\n]{1,200})'(?![\p{L}\p{N}])/gu
  const DESCRIBES = /^(?:something|anything|some|a|an|one|be|more|less|better|shorter|longer|simpler|clearer|catchier|catchy|nicer|funnier|bolder|bigger|smaller|formal|informal|title case|sentence case|upper ?case|lower ?case|capitals?|caps|bold|italics?|match|matches|reflect|fit|fits|suit|describe|say|sound|read|include|mention|start|end|use|the same|same|what|whatever|how|today|today's|todays|emoji|emojis)\b/i
  const MAX_TITLE_CHARS = 120
  const MAX_TITLE_WORDS = 12

  function newTitleIn (instruction) {
    const asked = String(instruction ?? '').trim().slice(0, 600)
    if (!SETS_TITLE.test(asked) || REWORDS_TITLE.test(asked)) return null
    const anchor = TITLE_ANCHOR.exec(asked)
    if (!anchor) return null
    const from = anchor.index + anchor[0].length
    const quoted = [...asked.matchAll(QUOTED)]
      .filter((m) => m.index >= from)
      .map((m) => ({ at: m.index, end: m.index + m[0].length, value: m.slice(1).find((v) => v !== undefined) }))
    const inQuotes = (at) => quoted.some((q) => at > q.at && at < q.end)
    let marker = -1
    for (const m of asked.slice(from).matchAll(/\b(?:to|as|into)\b|[:=]|\b(?:should|must|will|shall)\s+(?:now\s+)?be\b|\bis\s+now\b/gi)) {
      if (!inQuotes(from + m.index)) {
        marker = from + m.index + m[0].length
        break
      }
    }
    let value = ''
    if (quoted.length) {
      // The quotes after "to", or the last ones: 'rename "Notes" to "Tips"'.
      value = (marker === -1 ? quoted[quoted.length - 1] : quoted.find((q) => q.at >= marker) || quoted[quoted.length - 1]).value
    } else {
      // "make the title X" says nothing of how X is meant without quotes.
      if (/\bmake\b/i.test(asked) && !/\b(?:change|set|rename|retitle|update|call|name|switch)\b/i.test(asked)) return null
      let rest = ''
      if (marker !== -1) rest = asked.slice(marker)
      else rest = /\b(?:call|name|title|retitle|rename)\s+(?:(?:the|this|my|our)\s+)?(?:note|doc|document|page|draft|file|it)\s+(.+)$/i.exec(asked)?.[1] || ''
      rest = rest.split(/[.!?](?:\s|$)/)[0].trim()
      if (!rest || DESCRIBES.test(rest) || rest.split(/\s+/).length > MAX_TITLE_WORDS) return null
      // Without quotes, a title is said as one: with a capital, a number or
      // a sign first, or in a lower-case ask where nothing has capitals.
      if (/^[\p{Ll}]/u.test(rest) && /\p{Lu}/u.test(asked)) return null
      value = rest
    }
    value = value.replace(/^[#\s]+/, '').replace(/\s+/g, ' ').trim()
    if (!quoted.length) value = value.replace(/[\s.,;:!]+$/, '')
    if (!value || value.length > MAX_TITLE_CHARS) return null
    return value
  }

  // The note's title: its first heading of the highest level, as the
  // header and the notes list name it, as { start, end, heading }; null for
  // a note with no heading.
  function mainHeading (text) {
    const headings = headingsOf(text, 6)
    if (!headings.length) return null
    const top = Math.min(...headings.map((h) => h.level))
    const main = headings.find((h) => h.level === top)
    let end = text.indexOf('\n', main.offset)
    if (end === -1) end = text.length
    return { start: main.offset, end, heading: main.text }
  }

  // The title an ask is about: the main heading's line, or, for a note with
  // none, a new one on top (under front matter), with the new title when
  // the ask gives it word for word.
  function titleScope (text, main, asked) {
    const title = newTitleIn(asked)
    const given = title ? { title } : {}
    if (main) return { kind: 'heading', start: main.start, end: main.end, label: 'the title', ...given }
    const at = /^---\n(?:[\w-]+:.*\n)+---\n+/.exec(text)?.[0].length || 0
    return { kind: 'title', start: at, end: at, label: 'the title', ...given }
  }

  // A heading named for a new name: "Rename the Notes heading to Tips".
  const RENAMES = /\b(?:re-?name|re-?title)\b|\b(?:change|set|update|edit)\s+(?:the\s+)?(?:heading|title|name|headline)\b|\b(?:heading|title|name|headline)\s+(?:of|for)\b/i

  // The line a title asked for goes in as, by its heading's marks: what the
  // model would have written, when the ask gives the title word for word.
  function titleLine (scope, part) {
    if (!scope?.title) return ''
    const marks = /^ {0,3}(#{1,6})/.exec(String(part ?? ''))?.[1] || '#'
    return `${marks} ${scope.title}`
  }

  // The part of the note an instruction is about, as { kind, start, end,
  // label }: "selection" for text selected in the note, "heading" for the
  // title or a heading's own line, "title" for a new title on top of a note
  // with no heading, "section" for the one section the instruction names,
  // "note" when nothing says. A title or heading given word for word comes
  // as `title`: it goes in without the model. `wholeNote`: the ask is about
  // the note as a whole, such as slides asked of a note that is no deck
  // yet. A deck made of one section left the rest of the note on its first
  // slide.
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
    if (wholeNote) return whole
    const titled = asksAboutTitle(asked)
    if (!titled && WHOLE.test(asked)) return whole
    const sections = sectionsOf(text)
    if (sections.length < 2) return titled ? titleScope(text, mainHeading(text), asked) : whole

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
      // Not by a word that says what to do: "the" and "change" put "change
      // the title" in the "Changes in the cycle" section.
      for (const word of askedWords) {
        if (headingWords.includes(word) && !PLAIN.has(word) && (word.length > 2 || /\d/.test(word))) score += 4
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
    const inside = (a, b) => sections[a].start >= sections[b].start && sections[a].end <= sections[b].end
    // Another section the instruction fits nearly as well: not clear enough.
    const unclear = best !== -1 && sections.some((s, i) => i !== best && !inside(i, best) && !inside(best, i) && scores[i] * 1.5 > scores[best])
    const main = titled ? mainHeading(text) : null
    // The note's title, unless the ask names another section's heading: "the
    // title of the Risks section" is that section's.
    const otherHeading = titled && best !== -1 && !unclear && sections[best].start !== main?.start && saysHeading(sections[best].heading, asked)
    if (titled && !otherHeading) return titleScope(text, main, asked)
    if (best === -1 || unclear) return whole
    const section = sections[best]
    // A heading with sections under it, when the heading is what is asked
    // about ("change the title to ..."), or one named for a new name: the
    // heading's own line.
    const hasInner = sections.some((s, i) => i !== best && inside(i, best))
    if ((hasInner && /\b(title|heading|headline)\b/i.test(asked)) || otherHeading || (RENAMES.test(asked) && saysHeading(section.heading, asked))) {
      let end = text.indexOf('\n', section.start)
      if (end === -1) end = text.length
      const title = newTitleIn(asked)
      return { kind: 'heading', start: section.start, end, label: `the heading “${section.heading.slice(0, 60)}”`, ...(title ? { title } : {}) }
    }
    if (section.start === 0 && section.end >= text.trimEnd().length) return whole
    return { kind: 'section', start: section.start, end: section.end, label: `the “${section.heading.slice(0, 60)}” section` }
  }

  // What the model is told for an edit: the part, and to write that part
  // again. With the whole note it is "document" all through, as before.
  function editMessages (prompt, part, memCtx = '', { whole = false, heading = false, slides = '', titleOf = '' } = {}) {
    // A title for a note with no heading, from what the note says.
    if (titleOf) {
      return [
        { role: 'system', content: 'You are a document editor. Write a title for the note below, as the user asks. Return ONLY the title, on one line. Do not add explanations.' + memCtx },
        { role: 'user', content: `Edit instruction: ${prompt}\n\nNote:\n${String(titleOf).slice(0, TITLE_NOTE_CHARS)}` }
      ]
    }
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
      if (wordsOf(first) === wordsOf(lines[0])) {
        // The heading itself, written without its marks ("☁️ Evaporation").
        return text.replace(first, `${/^ {0,3}#{1,6}/.exec(lines[0])[0]} ${first.trim()}`)
      }
      // The heading, and the blank lines under it, as they were.
      let body = 1
      while (body < lines.length && !lines[body].trim()) body++
      text = lines.slice(0, body).join('\n') + '\n' + text
    }
    return text
  }

  // A line's words alone, to tell the same line with other marks or signs.
  function wordsOf (line) {
    return (String(line).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).join(' ')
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
    const runs = runsThatDiffer(a.map(lineKey), b.map(lineKey), MAX_DIFF_CELLS)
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

  // Where two lists differ, as runs [aFrom, aTo, bFrom, bTo]: what the two
  // start and end with alike left out, then the longest run in common
  // between, the usual table. Past `maxCells` the middle is one run.
  function runsThatDiffer (ka, kb, maxCells) {
    let head = 0
    while (head < ka.length && head < kb.length && ka[head] === kb[head]) head++
    let tail = 0
    while (tail < ka.length - head && tail < kb.length - head && ka[ka.length - 1 - tail] === kb[kb.length - 1 - tail]) tail++
    const n = ka.length - head - tail
    const m = kb.length - head - tail
    if (!n && !m) return []
    if (n * m > maxCells) return [[head, head + n, head, head + m]]
    const runs = []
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
    return runs
  }

  // Words, signs and spaces, as a change is compared within its lines:
  // "time." is "time" and ".", so an emoji put in before the full stop is
  // that emoji alone. A sign keeps what joins to it ("☁️", "👍🏽").
  function tokensOf (text) {
    return String(text ?? '').match(/\s+|[\p{L}\p{N}\p{M}'’_-]+|[^\s\p{L}\p{N}\p{M}](?:[\p{M}\u{1F3FB}-\u{1F3FF}]|\u200D[^\s\p{L}\p{N}\p{M}])*/gu) || []
  }

  // A word, as one is counted: letters, numbers or a sign such as an emoji,
  // not a comma alone.
  const WORDY = /[\p{L}\p{N}\p{So}]/u

  // How many words a change takes out or puts in, whichever is more: a word
  // for a word is one, an emoji put in is one.
  function changedWords (before, after) {
    const count = (text) => tokensOf(text).filter((token) => WORDY.test(token)).length
    return Math.max(count(before), count(after))
  }

  // One change split into the words that differ in it, so a word changed in
  // a long paragraph is that word alone, and what is the same stays
  // untouched. A space is the same only before the same word: matched
  // anywhere, it put an emoji written after a heading in the middle of the
  // next paragraph.
  function byWords (before, hunk) {
    const old = before.slice(hunk.start, hunk.end)
    if (!old || !hunk.text) return [hunk]
    const a = tokensOf(old)
    const b = tokensOf(hunk.text)
    const keys = (tokens) => tokens.map((token, i) => (/^\s/.test(token) ? `${token}\u0000${tokens[i + 1] ?? ''}` : token))
    const runs = runsThatDiffer(keys(a), keys(b), MAX_WORD_CELLS)
    const at = (tokens) => {
      const offsets = [0]
      for (const token of tokens) offsets.push(offsets[offsets.length - 1] + token.length)
      return offsets
    }
    const sa = at(a)
    const sb = at(b)
    return runs.map(([aFrom, aTo, bFrom, bTo]) => {
      let start = sa[aFrom]
      let end = sa[aTo]
      let from = sb[bFrom]
      let to = sb[bTo]
      // Without the spaces both sides start or end with.
      while (start < end && from < to && /\s/.test(old[start]) && old[start] === hunk.text[from]) {
        start++
        from++
      }
      while (end > start && to > from && /\s/.test(old[end - 1]) && old[end - 1] === hunk.text[to - 1]) {
        end--
        to--
      }
      return { start: hunk.start + start, end: hunk.start + end, text: hunk.text.slice(from, to) }
    })
  }

  // Whether a place is at the start of its line, after a heading's or a
  // list item's marks if it has them.
  const LINE_MARKS = /^ {0,3}(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+|>\s*)?$/
  function startsLine (text, at) {
    return LINE_MARKS.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at))
  }

  // A text's words by how they start, so "vapour" and "vapor" are one.
  function stemsOf (text) {
    return new Set((String(text).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).map((word) => word.slice(0, 4)))
  }

  // An ask only to add something ("add an emoji after the first sentence",
  // "put a line about rain under Precipitation"): whatever else the model
  // wrote again, nothing that was there goes or changes. The 0.8B model,
  // asked to put one emoji in a paragraph, gave back the emoji alone, and
  // the paragraph went.
  const ADDS = /\b(?:add|adds|adding|insert|inserts|append|appends|prepend|prepends|include)\b|\bput\s+(?:in\s+)?(?:a|an|some|one|two|three|\d+|emojis?)\b/i
  const ALSO_CHANGES = /\b(?:change|changes|replace|rewrite|rephrase|reword|fix|correct|remove|delete|drop|cut|shorten|trim|condense|expand|translate|update|edit|move|turn|make|improve|rename|convert|swap|reorder|sort|format|simplify|summari[sz]e|merge|split|combine|polish|tidy|clean|instead|rather)\b/i
  function asksToAddOnly (instruction) {
    const asked = String(instruction || '')
    return ADDS.test(asked) && !ALSO_CHANGES.test(asked) && !asksForLess(asked)
  }

  // What goes in of an ask to add: what the model put in between words that
  // stay. Lines it gave back as nothing but what it added, with no word like
  // theirs, keep their words with the addition put at their end, or at their
  // start for "before" or "start". A sign put in place of a word, or a word
  // in place of a heading's marks ("☁️ Evaporation" for "## Evaporation"),
  // goes in after it. Lines it wrote another way stay as they were.
  const HAS_WORD = /[\p{L}\p{N}]/u
  function additionsOnly (before, hunks, { atStart = false } = {}) {
    const out = []
    for (const h of hunks) {
      if (h.start === h.end) {
        out.push(h)
        continue
      }
      const added = h.text.trim()
      const old = before.slice(h.start, h.end)
      if (!added || [...stemsOf(added)].some((stem) => stemsOf(old).has(stem))) continue
      const wholeLines = startsLine(before, h.start) && (h.end === before.length || before[h.end] === '\n')
      if (!wholeLines) {
        // Put where the model wrote it: after the words before it, when what
        // it left out came after them, or else after the mark or word it
        // took.
        if (added.includes('\n') || (HAS_WORD.test(old) && HAS_WORD.test(added))) continue
        if (/^\s/.test(old)) out.push({ start: h.start, end: h.start, text: h.text.trimEnd() })
        else out.push({ start: h.end, end: h.end, text: ` ${added}` })
        continue
      }
      const inline = !added.includes('\n') && tokensOf(added).filter((token) => token.trim()).length <= 3
      if (atStart) out.push({ start: h.start, end: h.start, text: inline ? `${added} ` : `${added}\n\n` })
      else out.push({ start: h.end, end: h.end, text: inline ? ` ${added}` : `\n\n${added}` })
    }
    return out
  }

  // The changes word by word, as small as they can be, unless that makes
  // too many to show one by one; for an ask to add, only what was added.
  function finer (before, hunks, { addOnly = false, atStart = false } = {}) {
    const words = hunks.flatMap((h) => byWords(before, h))
    const out = words.length <= MAX_HUNKS || addOnly ? words : hunks
    return addOnly ? additionsOnly(before, out, { atStart }) : out
  }

  // What the model wrote, as changes to the part: { text, hunks } with hunks
  // relative to the part, or { reject } with why it cannot go in. `addOnly`:
  // the ask was only to add (asksToAddOnly), so nothing that was there goes.
  function planEdit (part, output, { note = '', kind = 'note', keepTail = false, addOnly = false, atStart = false } = {}) {
    const before = String(part ?? '')
    const raw = withoutChatter(String(output ?? ''), { original: before }).trim()
    if (!raw) return { reject: 'empty' }
    if (kind === 'title') {
      // A title for a note with none: a heading of its own, on top.
      const words = (raw.split('\n').find((l) => l.trim()) || '').replace(/^[#\s]+/, '').trim()
      if (!words) return { reject: 'empty' }
      const line = `# ${words}`
      return { text: line, hunks: [{ start: 0, end: 0, text: `${line}\n\n` }] }
    }
    if (kind !== 'note' && /^\W*DELETED?\W*$/i.test(raw)) return { text: '', hunks: [{ start: 0, end: before.length, text: '' }] }
    if (kind === 'heading') {
      // One line, with the heading's own marks when the model left them out.
      let line = raw.split('\n').find((l) => l.trim()) || ''
      if (!isHeading(line)) line = `${/^ {0,3}#{1,6}/.exec(before)?.[0] || '#'} ${line.replace(/^[#\s]+/, '').trim()}`
      return { text: line, hunks: finer(before, diffHunks(before, line), { addOnly, atStart }) }
    }
    const text = cleanRewrite(before, output)
    if (kind !== 'note') {
      const outside = new Set(headingsOf(String(note), 6).map((h) => h.text))
      for (const h of headingsOf(before, 6)) outside.delete(h.text)
      const strayed = headingsOf(text, 6).filter((h) => outside.has(h.text)).length
      if (strayed >= 2) return { reject: 'strayed' }
    }
    const hunks = diffHunks(before, text)
    // An answer that ran out of room stops part way. Unless the instruction
    // asked for less, the end of the part stays.
    const last = hunks[hunks.length - 1]
    if (keepTail && last && !last.text.trim() && last.end >= before.trimEnd().length && before.slice(last.start, last.end).trim().split('\n').length > 2) {
      return { text: text + before.slice(last.start), hunks: finer(before, hunks.slice(0, -1), { addOnly, atStart }), cut: true }
    }
    if (!addOnly && hunks.length > MAX_HUNKS) return { text, hunks: [{ start: 0, end: before.length, text }] }
    return { text, hunks: finer(before, hunks, { addOnly, atStart }) }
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
  // Each change's lead is the text before it as the note reads when that
  // change goes in, with the changes before it made: they go in in order.
  function hunksFor (part, scope, hunks, lead = '') {
    const text = String(part ?? '')
    let made = String(lead ?? '') + text
    const offset = made.length - text.length
    let delta = 0
    return hunks.map((h) => {
      const at = offset + h.start + delta
      const ahead = made.slice(Math.max(0, at - 40), at)
      made = made.slice(0, at) + h.text + made.slice(at + (h.end - h.start))
      delta += h.text.length - (h.end - h.start)
      return { at: scope.start + h.start, before: text.slice(h.start, h.end), after: h.text, lead: ahead }
    })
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

  // An edit runs with no presence penalty: it writes words that are in the
  // note already. With the 1.5 of Qwen3.5's model card, which PeerSky puts
  // in where a request names none, Qwen3.5 0.8B got 43% of peer-llm's bench
  // edits right against 62% without, and pasted today's date and the ask
  // into notes.
  const EDIT_PRESENCE_PENALTY = 0

  // Where an ask to add puts what the model gave back alone: at the start
  // for "before" or "start", else at the end.
  function addsAtStart (instruction) {
    const asked = String(instruction || '')
    return /\b(?:before|start|beginning|front|prepend)\b/i.test(asked) && !/\b(?:end|after|append)\b/i.test(asked)
  }

  // How far an edit has come while the model writes its part again: the
  // share of the part written so far, "40%", never 100 before it is done. A
  // count of words read as words changed: "500 words" for one emoji put in.
  function editProgress (written, part) {
    const total = String(part ?? '').length
    if (!total) return ''
    return `${Math.max(1, Math.min(99, Math.round((String(written ?? '').length / total) * 100)))}%`
  }

  // How many words the changes that went in changed.
  function appliedWords (applied) {
    return (applied || []).reduce((sum, change) => sum + changedWords(change.before, change.after), 0)
  }

  // How a finished edit is said, by the words it changed: "Changed 1 word in
  // the “Plan” section." Changes of marks or spaces alone are places.
  function editSummary (words, label, places = 0) {
    if (words) return `Changed ${words} ${words === 1 ? 'word' : 'words'} in ${label}.`
    if (places) return `Changed ${places} ${places === 1 ? 'place' : 'places'} in ${label}.`
    return `Nothing in ${label} was changed.`
  }

  return { MAX_HUNKS, EDIT_PRESENCE_PENALTY, headingsOf, sectionsOf, editScope, editMessages, cleanRewrite, diffHunks, planEdit, placeHunk, hunksFor, applyHunk, undoHunks, asksForLess, editTokens, editSummary, asksAboutTitle, newTitleIn, titleLine, asksToAddOnly, addsAtStart, editProgress, changedWords, appliedWords }
}
