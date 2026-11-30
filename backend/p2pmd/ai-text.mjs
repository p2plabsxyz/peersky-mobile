// The text side of Local AI in the note editor, as PeerSky Desktop's
// P2PMD has it (src/pages/p2p/p2pmd/ai-text.js there): what a prompt asks
// for, what the model is told, and what of its answer goes into the note.
// One function, so the editor page runs this very code (server.mjs embeds
// it with toString) and the tests run it in Node.
export function createP2pmdAiText () {
  // What a prompt does to a note that has text in it, as PeerSky Desktop
  // reads it. The note changes only when the person asks for a change to
  // it. Everything else is answered in the panel: "Summarize this note"
  // once replaced the note with its summary.
  //
  // 1. A question is answered: it starts with a question word, or with is,
  //    are, does and the like and has a question mark.
  // 2. An ask that says where in the note the result goes is a change:
  //    "Summarize this and put it at the top", "add it to the note".
  // 3. An ask that only reads the note is answered: summarize, explain, list,
  //    count, find and the like, as its first word.
  // 4. An ask with a word for changing text is a change: rewrite, shorten,
  //    fix, translate, continue, add, make slides, replace... So is one that
  //    names slides, in any language: "slides from my notes".
  // 5. Anything else is answered.

  // Rule 1.
  const QUESTION_WORD = /^(what|what's|whats|why|how|who|who's|whom|whose|when|where|which)\b/i
  const QUESTION_VERB = /^(is|are|was|were|does|do|did|has|have|had)\b/i
  // Said before the ask itself, and not part of it.
  const POLITE = /^(?:(?:please|pls|kindly|now|ok|okay|hey|hi|and|then|also|just|can you|could you|would you|will you|i want you to|i need you to|i'd like you to|go ahead and)[\s,]+)+/i
  // Rule 2: where in the note it goes.
  const INTO_NOTE = new RegExp([
    '\\b(?:put|add|insert|append|prepend|place|paste|write|include|keep|save|move|turn)\\b[^.?!]{0,80}\\b(?:(?:at|to|on|near) the (?:top|bottom|end|start|beginning)|(?:in|into|to|inside) (?:the|this|my) (?:note|document|doc|page|draft)|(?:above|below|under|after|before) (?:the|this|that|it|each|every)\\b|here\\b)',
    '\\b(?:at|to) the (?:top|bottom|end|start|beginning)(?: of (?:the|this|my) (?:note|document|doc|page|draft))?\\s*[.!]?$',
    '\\b(?:replace|overwrite|swap) (?:the|this|my|it)\\b',
    '\\b(?:into|as) (?:the|this|my) (?:note|document|doc|draft)\\b',
    '\\binstead of (?:the|this|my) (?:note|text|document|doc|draft)\\b'
  ].join('|'), 'i')
  // Rule 3: asks that read the note and leave it alone.
  const READ_VERBS = Object.freeze(['summarize', 'summarise', 'summary', 'sum up', 'recap', 'tl;dr', 'tldr', 'explain', 'describe', 'list', 'count', 'find', 'show', 'tell', 'give', 'name', 'identify', 'check', 'compare', 'analyze', 'analyse', 'review', 'critique', 'rate', 'outline', 'extract', 'quote', 'read', 'look', 'search', 'say', 'answer', 'define', 'guess', 'suggest', 'recommend'])
  const READS = new RegExp('^(?:' + READ_VERBS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![\\p{L}\\p{N}])', 'iu')
  // Rule 4: words for changing text. Nouns for parts of a note (list, table,
  // heading, section) are not among them: "List the people it names" and
  // "Explain the second paragraph" change nothing.
  const CHANGE_WORDS = Object.freeze(['add', 'edit', 'modify', 'change', 'update', 'rewrite', 'reword', 'improve', 'fix', 'remove', 'delete', 'drop', 'cut', 'trim', 'replace', 'insert', 'make', 'create', 'write', 'put', 'include', 'move', 'merge', 'split', 'format', 'reformat', 'restructure', 'reorganize', 'reorder', 'sort', 'shorten', 'condense', 'tighten', 'expand', 'extend', 'lengthen', 'continue', 'finish', 'complete', 'translate', 'convert', 'transform', 'turn', 'rephrase', 'paraphrase', 'simplify', 'elaborate', 'proofread', 'correct', 'revise', 'refine', 'polish', 'enhance', 'optimize', 'beautify', 'clean', 'tidy', 'append', 'prepend', 'swap', 'rename', 'number', 'bold', 'italicize', 'underline', 'highlight', 'indent', 'dedent', 'wrap', 'unwrap', 'generate', 'compose', 'draft', 'capitalize', 'lowercase', 'uppercase', 'do'])
  const CHANGES = new RegExp('\\b(?:' + CHANGE_WORDS.join('|') + ')\\b', 'i')
  // Slides, a deck or a presentation, in so many words: in English and in
  // the languages PeerSky comes in, the word for slides as its Slides button
  // says it there. A word with another meaning is left out ("Folie" is also
  // foil), and a cover letter ("carta de presentación") is no presentation.
  const SLIDE_WORDS = ['slides?', 'slideshow', 'slide ?deck', 'powerpoint', 'pptx?', 'diapositiv\\p{L}*', 'folien(?:satz|sätze)?', "dia's", 'diashow', 'slajd\\p{L}*', 'slayt\\p{L}*', 'слайд\\p{L}*', 'trang chiếu']
  const TALK_WORDS = ['deck', 'presentation', 'keynote', 'präsentation(?:en)?', 'presentatie\\p{L}*', 'prezentacj\\p{L}*', 'презентац\\p{L}*', 'presentasi', 'bài thuyết trình', '(?<!(?:carta de|carta di|lettera di|lettre de)\\s+)(?:presentaci[oó]n\\p{L}*|présentation\\p{L}*|apresenta[cç]\\p{L}*|presentazion\\p{L}*)']
  // Scripts without spaces between words, or with marks inside them.
  const SLIDE_SCRIPT = ['スライド', '슬라이드', '幻灯片', '投影片', '簡報', '简报', 'สไลด์', 'स्लाइड', 'স্লাইড', 'اسلاید', 'سلائیڈ', 'عرض الشرائح', 'عرض شرائح', 'प्रदर्शपत्र']
  const TALK_SCRIPT = ['プレゼン', '프레젠테이션', '演示文稿', 'งานนำเสนอ', 'प्रेजेंटेशन', 'عرض تقديمي', 'پاورپوینت']
  const anyWord = (list, script) => '(?<![\\p{L}\\p{N}])(?:' + list.join('|') + ')(?![\\p{L}\\p{N}])|' + script.join('|')
  // Slides themselves, which only a deck is made of.
  const SLIDES_NAMED = new RegExp(anyWord(SLIDE_WORDS, SLIDE_SCRIPT), 'iu')
  const SLIDES_WORDS = new RegExp(SLIDES_NAMED.source + '|' + anyWord(TALK_WORDS, TALK_SCRIPT), 'iu')
  const SLIDE_MARK = /^---$|^<!-- slide -->$/m
  // How P2PMD splits a note into slides: the slides view, Export slides and
  // Publish (preview.mjs here, p2p.js on the desktop) split at a line with
  // only --- on it and an empty line on each side. The model is told that
  // very format. The old example put no empty lines around the ---, and a
  // deck written like it stayed one long slide.
  // A sample deck shows the format better than rules alone: without one a
  // small model wrote fewer slides than asked. Its lines say what goes where
  // and nothing else, and it has no speaker notes: "Speaker notes: Say who
  // you are." was copied into notes. A line of the sample copied as it
  // stands is taken out of what the model wrote (withoutPlaceholders).
  const SAMPLE_LINES = ['One line about it', '- A short point', '- Another short point']
  const SLIDES_SAMPLE = '# Title of the talk\n\nOne line about it\n\n---\n\n## First point\n\n- A short point\n- Another short point\n\n---\n\n## Thank you\n\nQuestions?'
  const SLIDES_RULES = 'Write presentation slides in Markdown, in this exact format:\n' +
    '- Between two slides, a line with only --- on it, with an empty line before it and an empty line after it.\n' +
    '- Each slide starts with a heading: # for the first slide, ## for the others. Never "Slide 1" in a heading.\n' +
    '- A slide is short: its heading, then at most five bullet points or two short sentences.\n' +
    '- What the speaker says may go at the end of its slide, in a comment that starts with <!-- Speaker notes: and ends with -->. Leave the comment out when there is nothing to say.\n' +
    '- No front matter, and no code fence around the slides.\n' +
    'Example of the format only. Write your own words, never these:\n\n' + SLIDES_SAMPLE
  const PLACEHOLDER_LINE = new RegExp('^[ \\t]*(?:' + SAMPLE_LINES.map((l) => l.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('|') + ')[ \\t]*$', 'i')
  // The line the old sample had, which notes written before may still get
  // back from a model that saw it in the note.
  const OLD_SAMPLE_LINE = /^[ \t]*<!--\s*Speaker notes:\s*Say who you are\.?\s*-->[ \t]*$/i
  const NEW_SLIDES = SLIDES_RULES
  const EDIT_SLIDES = SLIDES_RULES

  function ask (prompt) {
    return String(prompt || '').trim().replace(/[‘’]/g, "'")
  }

  function isQuestion (prompt) {
    const text = ask(prompt)
    return QUESTION_WORD.test(text) || (QUESTION_VERB.test(text) && text.includes('?'))
  }

  // Whether a prompt asks for a change to the note (rules 2 to 4).
  function isEditRequest (prompt) {
    const text = ask(prompt).replace(POLITE, '')
    if (INTO_NOTE.test(text)) return true
    if (READS.test(text)) return false
    return CHANGES.test(text) || SLIDES_NAMED.test(text)
  }

  // 'new' writes a note into an empty one, 'edit' changes the note, and
  // 'question' answers apart and leaves the note as it is.
  function chooseMode (prompt, draft) {
    if (!String(draft || '').trim()) return 'new'
    return !isQuestion(prompt) && isEditRequest(prompt) ? 'edit' : 'question'
  }

  // A model's thinking is never part of what it wrote: the answer is what
  // comes after it, and nothing while the thinking is still open. PeerSky's
  // engine sends thinking apart. Another server, or a device on an older
  // PeerSky, may send it inside the answer: between <think> and </think> at
  // its start, or with no opening tag at all, from a model whose prompt opened
  // the block (DeepSeek R1 and its distills). What stands before a </think>
  // that nothing opened is thinking once an answer follows it. Such a tag
  // starts its line or ends it. A tag inside code is text, and so are tags
  // the answer only names. AI Chat reads it the same way (markdown.js).
  function stripThink (text) {
    const value = String(text ?? '')
    if (!/<\/?think>/i.test(value)) return value
    let answer = ''
    // Inside a block an opening tag began.
    let inside = false
    // What stood before the last closing tag nothing opened.
    let before = null
    let found = false
    // Opening tags the answer only named, not yet closed.
    let named = 0
    // Inside a fenced code block: the mark that opened it.
    let fence = ''
    const say = (piece) => {
      if (inside || !piece) return
      if (/\S/.test(piece)) before = null
      answer += piece
    }
    for (let pos = 0; pos < value.length;) {
      const end = value.indexOf('\n', pos)
      const line = value.slice(pos, end < 0 ? value.length : end + 1)
      pos += line.length
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)
      if (mark && (!fence || (mark[1][0] === fence[0] && mark[1].length >= fence.length))) {
        fence = fence ? '' : mark[1]
        say(line)
        continue
      }
      if (fence) {
        say(line)
        continue
      }
      let from = 0
      // Inside a code span: how many backticks opened it. It ends with its line.
      let span = 0
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '`') {
          let n = 1
          while (line[i + n] === '`') n++
          if (!span) span = n
          else if (span === n) span = 0
          i += n - 1
          continue
        }
        if (span || line[i] !== '<') continue
        const tag = /^<(\/?)think>/i.exec(line.slice(i, i + 8))
        if (!tag) continue
        say(line.slice(from, i))
        const alone = !line.slice(0, i).trim() || !line.slice(i + tag[0].length).trim()
        from = i + tag[0].length
        i = from - 1
        if (!tag[1]) {
          // Only at the answer's start: later it is a word of the answer.
          if (!inside && before === null && !/\S/.test(answer)) {
            inside = true
            found = true
            answer = ''
          } else if (!inside) {
            named++
            say(tag[0])
          }
        } else if (inside) {
          inside = false
        } else if (named > 0 || !alone) {
          // The other half of a tag the answer named, or one in mid-line.
          if (named > 0) named--
          say(tag[0])
        } else {
          found = true
          if (/\S/.test(answer)) before = answer
          answer = ''
        }
      }
      say(line.slice(from))
    }
    if (!found) return value
    // Nothing came after the closing tag: what stood before it is the answer.
    if (before !== null && !/\S/.test(answer)) answer = before
    return answer.replace(/^\s+/, '')
  }

  function countWords (text) {
    return (String(text || '').match(/\S+/g) || []).length
  }

  function wantsSlides (prompt) {
    return SLIDES_WORDS.test(ask(prompt))
  }

  function hasSlideMarks (text) {
    return SLIDE_MARK.test(String(text || ''))
  }

  function isParagraphLine (line) {
    return !!line.trim() && !/^\s{4,}|^\s{0,3}(#{1,6}(\s|$)|>|[*+-]\s|\d{1,9}[.)]\s|<|\*\*\*\s*$|___\s*$|`{3,}|~{3,})|\|/.test(line)
  }

  // An answer without what would turn the note into slides when nobody
  // asked for them: a lone "---" draws a line ("***"), or makes the line
  // above it a heading, and <!-- slide --> goes. Inside code it stays.
  function withoutSlideMarks (text) {
    const out = []
    let fence = null
    for (const line of String(text ?? '').split('\n')) {
      const mark = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (fence) {
        if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null
        out.push(line === '---' || line === '<!-- slide -->' ? line + ' ' : line)
        continue
      }
      if (mark) {
        fence = mark[1]
        out.push(line)
        continue
      }
      if (line === '<!-- slide -->') continue
      if (line === '---') {
        const above = out.length ? out[out.length - 1] : ''
        if (isParagraphLine(above)) out[out.length - 1] = '## ' + above.trim()
        else out.push('***')
        continue
      }
      out.push(line)
    }
    return out.join('\n')
  }

  // A line a model puts between slides: three or more dashes, stars or
  // underscores, spaced or not, or a <!-- slide --> comment.
  const SLIDE_BREAK = /^ {0,3}(?:([-*_])(?:[ \t]*\1){2,}|<!--[ \t]*(?:new[ \t]+|next[ \t]+)?slide[ \t]*-->)[ \t]*$/i
  // "Slide 3:" or "Slide 3" before a slide's title, which is no part of it.
  const SLIDE_NUMBER = /^slide[ \t]*#?[ \t]*\d+[ \t]*(?:$|[:.)|\u2013\u2014-][ \t]*)/i
  // A title that only says what kind of slide it is.
  const SLIDE_KIND = /^(?:title|title slide|cover|cover slide|opening slide|closing slide|final slide|end slide)$/i
  const SPEAKER_NOTES = /^[ \t]*(?:>[ \t]?)?(?:[-*+][ \t]+)?(?:\*\*|__|\*|_)?[ \t]*(?:speaker|presenter)(?:'s)?[ \t]+notes?[ \t]*(?:\*\*|__|\*|_)?[ \t]*:[ \t]*(?:\*\*|__|\*|_)?[ \t]*(.*)$/i
  // Speaker notes already a comment, and what they say.
  const NOTES_COMMENT = /^[ \t]*<!--[ \t]*(?:speaker|presenter)(?:'s)?[ \t]+notes?[ \t]*:?(.*?)-->[ \t]*$/i
  const SLIDE_TITLE = /^(?:\*\*|__)?[ \t]*title[ \t]*(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?[ \t]*(.+)$/i
  const SLIDE_SUBTITLE = /^(?:\*\*|__)?[ \t]*subtitle[ \t]*(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?[ \t]*(.+)$/i
  const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/

  // A line's words without the bold or italic around all of them.
  function unwrapped (text) {
    let value = String(text || '').trim()
    for (;;) {
      const wrap = /^(\*\*|__|\*|_)(.+)\1$/.exec(value)
      if (!wrap) return value
      value = wrap[2].trim()
    }
  }

  // What is left of "Slide 3: Why it matters": "Why it matters", or '' when
  // the line only numbers the slide or says what kind it is. null when the
  // line is not a slide label at all.
  function slideLabel (text) {
    const inner = unwrapped(text)
    const number = SLIDE_NUMBER.exec(inner)
    if (!number) return SLIDE_KIND.test(inner) ? '' : null
    const rest = unwrapped(inner.slice(number[0].length).replace(/[*_]+$/, ''))
    return SLIDE_KIND.test(rest) ? '' : rest
  }

  // Speaker notes as a comment on one line: the views leave them out. Notes
  // without a word in them are none.
  function notesComment (text) {
    const words = String(text || '').replace(/[*_]+$/, '').replace(/--+>?/g, '-').replace(/\s+/g, ' ').trim()
    return /[\p{L}\p{N}]/u.test(words) ? '<!-- Speaker notes: ' + words + ' -->' : ''
  }

  // A deck as P2PMD shows it, whatever shape the model wrote it in: one
  // line of --- with empty lines around it between two slides, no front
  // matter, no "Slide 1" labels, speaker notes as comments, and no slide
  // left empty or the same as the one before it. A small model gets these
  // wrong whatever it is told. Code blocks and comments are left as they
  // are.
  //
  // `whole` is a deck written whole, new or in place of the note. With no
  // line between slides at all, it is split at its headings. Otherwise it is
  // part of a deck, or a deck edited for something else: its slides stay as
  // they are, and so do a --- at its start or end, as `original` had them.
  // `original` is what the model was given: a line of dashes under words
  // there is a heading, and a line of stars there is a rule, and they stay.
  // What a model wrote for slides, without a line of the prompt's sample
  // copied as it stood.
  function withoutPlaceholders (text) {
    const lines = String(text ?? '').split('\n')
    const kept = lines.filter((line) => !PLACEHOLDER_LINE.test(line) && !OLD_SAMPLE_LINE.test(line))
    return kept.length === lines.length ? String(text ?? '') : kept.join('\n').replace(/\n{3,}/g, '\n\n')
  }

  function toSlides (text, { original = '', whole = true } = {}) {
    let lines = withoutPlaceholders(String(text ?? '').replace(/\r\n?/g, '\n')).split('\n')
    const given = String(original ?? '').replace(/\r\n?/g, '\n').split('\n')
    const own = new Set(given.map((line) => line.trim()))
    const kept = new Set()
    for (let i = 0; i < given.length; i++) {
      if (!SLIDE_BREAK.test(given[i])) continue
      const above = i > 0 && given[i - 1].trim() ? given[i - 1] : ''
      if (above || given[i].trim() !== '---') kept.add(above + '\n' + given[i])
    }
    const edge = (list) => {
      const line = list.find((l) => l.trim())
      return !!line && SLIDE_BREAK.test(line)
    }
    const startsWithBreak = !whole && edge(given)
    const endsWithBreak = !whole && edge([...given].reverse())

    // Front matter, as some deck tools want: gone, its title kept as one.
    let title = ''
    if (whole) {
      let at = 0
      while (at < lines.length && !lines[at].trim()) at++
      if (lines[at] !== undefined && lines[at].trim() === '---') {
        let end = at + 1
        while (end < lines.length && end - at < 40 && !/^(?:---|\.\.\.)[ \t]*$/.test(lines[end])) end++
        const inside = lines.slice(at + 1, end).filter((l) => l.trim())
        if (end < lines.length && end - at < 40 && inside.length && inside.every((l) => /^[ \t]*[A-Za-z_][\w-]*[ \t]*:|^[ \t]+\S|^[ \t]*-[ \t]/.test(l))) {
          const named = inside.map((l) => /^title[ \t]*:[ \t]*(.+)$/i.exec(l)).find(Boolean)
          if (named) title = named[1].trim().replace(/^(["'])(.*)\1$/, '$2').trim()
          lines = lines.slice(end + 1)
        }
      }
    }

    // Into slides at the lines between them, never in code or a comment.
    let slides = [[]]
    let fence = null
    let comment = false
    let breaks = 0
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const slide = slides[slides.length - 1]
      const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (fence) {
        if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null
        slide.push(line)
        continue
      }
      if (comment) {
        if (line.includes('-->')) comment = false
        slide.push(line)
        continue
      }
      if (mark) {
        fence = mark[1]
        slide.push(line)
        continue
      }
      if (SLIDE_BREAK.test(line)) {
        const above = slide.length && slide[slide.length - 1].trim() ? slide[slide.length - 1] : ''
        if (!kept.has(above + '\n' + line)) {
          breaks++
          slides.push([])
          continue
        }
      }
      const opened = line.lastIndexOf('<!--')
      if (opened !== -1 && !line.includes('-->', opened + 4)) comment = true
      slide.push(line)
    }

    // Each slide: its labels, title lines and speaker notes as the views
    // want them.
    slides = slides.map((slide, index) => {
      const out = []
      let inFence = null
      let heading = slide.some((line) => ATX.test(line) && slideLabel(ATX.exec(line)[2]) !== '')
      for (let i = 0; i < slide.length; i++) {
        const line = slide[i]
        const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
        if (inFence) {
          if (mark && mark[1][0] === inFence[0] && mark[1].length >= inFence.length && !mark[2].trim()) inFence = null
          out.push(line)
          continue
        }
        if (mark) {
          inFence = mark[1]
          out.push(line)
          continue
        }
        const atx = ATX.exec(line)
        const label = slideLabel(atx ? atx[2] : line)
        if (label !== null && (atx || SLIDE_NUMBER.test(unwrapped(line)))) {
          // "## Slide 2: Plan" is "## Plan". A line that only numbers the
          // slide goes, unless it is all the slide has.
          if (label) {
            out.push((atx ? atx[1] : '##') + ' ' + label)
            heading = true
          } else if (!slide.some((l, j) => j !== i && l.trim())) {
            out.push(line)
          }
          continue
        }
        // An empty notes comment, as a model leaves one; the note's own stay.
        const said = NOTES_COMMENT.exec(line)
        if (said && !notesComment(said[1]) && !own.has(line.trim())) continue
        const notes = SPEAKER_NOTES.exec(line)
        if (notes && !/^[ \t]*<!--/.test(line)) {
          let words = notes[1]
          // Notes under a label of their own, down to an empty line.
          if (!words.trim()) {
            while (i + 1 < slide.length && slide[i + 1].trim() && !ATX.test(slide[i + 1])) words += ' ' + slide[++i].replace(/^[ \t]*(?:>[ \t]?)?(?:[-*+][ \t]+)?/, '')
          }
          const said = notesComment(words)
          if (said) out.push(said)
          continue
        }
        const titled = !heading && !out.some((l) => l.trim()) ? SLIDE_TITLE.exec(line.trim()) : null
        if (titled) {
          out.push((index === 0 ? '#' : '##') + ' ' + unwrapped(titled[1].replace(/[*_]+$/, '')))
          heading = true
          continue
        }
        const subtitle = SLIDE_SUBTITLE.exec(line.trim())
        if (subtitle) {
          out.push(unwrapped(subtitle[1].replace(/[*_]+$/, '')))
          continue
        }
        out.push(line)
      }
      return out
    })

    // A deck written whole with no line between slides: split at its
    // headings, at the level that comes more than once (under a single
    // title at the top).
    if (whole && breaks === 0 && slides.length === 1) {
      const slide = slides[0]
      const levels = []
      let inFence = null
      slide.forEach((line, i) => {
        const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
        if (inFence) {
          if (mark && mark[1][0] === inFence[0] && mark[1].length >= inFence.length && !mark[2].trim()) inFence = null
          return
        }
        if (mark) {
          inFence = mark[1]
          return
        }
        const atx = ATX.exec(line)
        if (atx) levels.push({ i, level: atx[1].length })
      })
      const count = (level) => levels.filter((h) => h.level === level).length
      const top = Math.min(...levels.map((h) => h.level))
      const next = Math.min(...levels.map((h) => h.level).filter((level) => level > top))
      const cut = count(top) > 1 ? top : Number.isFinite(next) ? next : 0
      if (cut) {
        const at = new Set(levels.filter((h) => h.level <= cut).map((h) => h.i))
        const split = [[]]
        slide.forEach((line, i) => {
          const current = split[split.length - 1]
          if (at.has(i) && current.some((l) => l.trim() && !/^[ \t]*<!--.*-->[ \t]*$/.test(l))) split.push([])
          split[split.length - 1].push(line)
        })
        slides = split
      }
    }

    const trimmed = (slide) => {
      const out = [...slide]
      while (out.length && !out[0].trim()) out.shift()
      while (out.length && !out[out.length - 1].trim()) out.pop()
      return out
    }
    const onlyNotes = (slide) => slide.every((line) => !line.trim() || /^[ \t]*<!--.*-->[ \t]*$/.test(line))
    const words = (slide) => slide.filter((line) => !/^[ \t]*<!--.*-->[ \t]*$/.test(line)).join('\n').trim()
    let deck = []
    for (const raw of slides) {
      const slide = trimmed(raw)
      if (!slide.length) continue
      if (whole && onlyNotes(slide)) {
        // Notes on a slide of their own belong to the slide before.
        if (deck.length) deck[deck.length - 1].push('', ...slide)
        else deck.push(slide)
        continue
      }
      // The same slide again, as a model caught in a loop writes it.
      if (whole && deck.length && words(deck[deck.length - 1]) === words(slide)) continue
      deck.push(slide)
    }
    if (whole && deck.length > 1 && onlyNotes(deck[0])) deck = [[...deck[1], '', ...deck[0]], ...deck.slice(2)]
    if (title && deck.length && !deck[0].some((line) => ATX.test(line))) deck[0].unshift('# ' + title, '')
    else if (title && !deck.length) deck.push(['# ' + title])

    let result = deck.map((slide) => slide.join('\n')).join('\n\n---\n\n')
    if (startsWithBreak) result = '---\n\n' + result
    // A deck of one slide still ends with its line, or the note would not
    // show as slides at all.
    if (endsWithBreak || (whole && deck.length === 1)) result = result + '\n\n---'
    return result
  }

  // What a model says to the person around a document, which never belongs
  // in the note: "Here's a professional invoice template:" before it, "Let me
  // know if you'd like any changes!" after it, and a ```markdown fence around
  // it. Small models do this whatever they are told.
  const OPENER = /^(?:sure|certainly|of course|absolutely|okay|ok|alright|great|got it|no problem|with pleasure|happy to help|glad to help)(?:[!.,:]|$)/i
  const PRESENTS = /^(?:here(?:'|’)?s|here is|here are|here you go|below is|below are|below you(?:'|’)?ll find|please find|as requested|as you asked)\b/i
  const MADE_IT = /^(?:i(?:'|’)?ve|i have)\s+(?:just\s+)?(?:created|written|made|drafted|prepared|put together|updated|edited|added|changed|revised|rewritten|fixed|corrected|translated|included|generated|designed|formatted|organi[sz]ed)\b/i
  const WILL_DO = /^(?:i(?:'|’)?ll|i will|let me)\s+(?:now\s+)?(?:create|write|make|draft|prepare|help|put|generate|give|provide|update|edit|add|change|fix|rewrite|translate|format)\b/i
  const THIS_IS = /^(?:this is|the following is|following is|the following)\b.*:$/i
  // "You can copy and paste the code below...", "This invoice template includes...".
  const YOU_CAN = /^(?:you can|you could|you may|feel free to|(?:simply|just)(?= [^.]*\b(?:below|above|template|document|code|placeholders?)\b)) (?:copy|paste|use|customi[sz]e|save|fill|edit|print|download|adapt|modify|adjust|replace|tweak|change|add)\b/i
  const DESCRIBES = /^this (?:is (?:a|an|your) )?(?:[\w-]+,? ){0,4}(?:template|document|note|draft|outline|invoice|layout|format|version|example|sample)\b/i
  // The kinds of thing a model says it is handing over.
  const HANDED = /\b(?:you|your|template|document|note|draft|version|outline|example|sample|markdown|format|list|table|plan|summary|guide|overview|invoice|letter|email|report|agenda|schedule|checklist|recipe|itinerary|slides?|presentation|deck|section|paragraph|heading|title|text|content)\b/i
  const SIGN_OFF = /^(?:let me know|feel free|i hope|hope (?:this|that|it|you)|if you(?:'d|’d| would| need| have| want| like| wish)|would you like|do you want|want me to|shall i|should i|i can (?:also|help|make|add|adjust|change|create|expand|tailor)|i(?:'|’)?d be (?:happy|glad)|i(?:'|’)?m happy to|happy to (?:help|adjust|make)|good luck|enjoy|you can (?:also |easily |now )?(?:customi[sz]e|adjust|modify|replace|fill|edit|change|add|remove|tweak|copy|use|expand)|you may (?:customi[sz]e|adjust|modify|replace|fill|edit|change|add|remove|tweak)|(?:simply|just) (?:replace|fill|copy|customi[sz]e)|replace the (?:placeholders?|bracketed|text in)|(?:this|the above|that) (?:template|document|note|draft|outline|format|layout|structure|version|invoice|list|plan) (?:can|should|is|will|provides|includes|gives|has|covers|keeps|uses|follows|lets)|remember to|make sure to|don(?:'|’)?t forget to|tip:|note:)/i
  // Said to the person, by the model of itself, or of the document ("This
  // template can be customized...").
  const PERSON = /\b(?:you|your|yours|i|me|my|feel free|hope)\b/i
  // And about the document or more help, not part of it: a letter that ends
  // "Let me know if you have any questions." keeps that line.
  const ABOUT_IT = /\b(?:changes?|adjust\w*|modif\w*|customi[sz]\w*|tweak\w*|tailor\w*|further|anything else|more help|helps?|helpful|assist\w*|additional|like me|want me|me to|i can|template|document|note|draft|outline|placeholders?|brackets?|bracketed|format\w*|layout|structure|version|example|sample|requirements|specific|preferences?|style|tone|fill (?:in|out))\b/i
  const RULE_LINE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
  const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})[ \t]*([\w+-]*)[ \t]*$/

  // A line without the marks around its words, as it is read.
  function plainLine (line) {
    return String(line || '')
      .replace(/^\s*>\s?/, '')
      .replace(/[*_`~]+/g, '')
      .replace(/^(?:\s|\p{Extended_Pictographic}|\u200d|\ufe0f)+/u, '')
      .trim()
  }

  function isLeadIn (line) {
    const text = plainLine(line)
    if (!text || text.length > 300) return false
    if (OPENER.test(text) || MADE_IT.test(text) || WILL_DO.test(text) || THIS_IS.test(text) || YOU_CAN.test(text) || DESCRIBES.test(text)) return true
    return PRESENTS.test(text) && (/:$/.test(text) || HANDED.test(text))
  }

  function isSignOff (block) {
    const text = plainLine(block.join(' '))
    return SIGN_OFF.test(text) && ABOUT_IT.test(text) && (PERSON.test(text) || /^(?:this|the above|that) /i.test(text))
  }

  // A fence with no language around a whole answer is a wrapper only when
  // what is in it reads as a document, not as code.
  function looksLikeDocument (lines) {
    const heading = lines.some((line) => /^ {0,3}#{1,6}\s+\S/.test(line) && !/^#!/.test(line))
    const more = lines.some((line) => /^\s*\|.*\|\s*$/.test(line) || /\*\*\S/.test(line) || /^\s*(?:[-*+]|\d{1,9}[.)])\s+\S/.test(line))
    return heading && more
  }

  // The answer without what was said around it. `original` is the text the
  // model was given to change: a line in it is the person's own and always
  // stays. `final` is false while the answer still streams in: its first
  // line, until it ends, could still turn out to be a lead-in, so it waits.
  function withoutChatter (text, { original = '', final = true } = {}) {
    const value = String(text ?? '').replace(/\r\n?/g, '\n')
    const own = new Set(String(original || '').split('\n').map((line) => line.trim()).filter(Boolean))
    const theirs = (line) => own.has(line.trim())
    let lines = value.split('\n')
    const skipBlank = () => {
      while (lines.length && !lines[0].trim()) lines.shift()
    }
    const trimEnd = () => {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    }

    // Before the document: a lead-in or two, and the rule a model puts under one.
    for (let round = 0; round < 3; round++) {
      skipBlank()
      if (!lines.length) break
      if (!final && lines.length === 1) {
        // A first line still coming in, which may be a lead-in. Markdown and
        // the person's own lines show at once.
        if (!theirs(lines[0]) && !/^\s*(?:[#|>*+\-`~<!\d[]|\$)/.test(lines[0]) && lines[0].length < 300) lines = []
        break
      }
      if (theirs(lines[0]) || !isLeadIn(lines[0])) break
      lines.shift()
      skipBlank()
      if (lines.length && RULE_LINE.test(lines[0]) && !theirs(lines[0])) lines.shift()
    }

    // After it: a sign-off paragraph or two, and the rule above one.
    for (let round = 0; round < 3; round++) {
      trimEnd()
      if (!lines.length) break
      let start = lines.length - 1
      while (start > 0 && lines[start - 1].trim() && !RULE_LINE.test(lines[start - 1])) start--
      const block = lines.slice(start)
      if (block.some(theirs)) break
      if (isSignOff(block)) {
        lines = lines.slice(0, start)
      } else if (block.length > 1 && isSignOff([block[block.length - 1]]) && /^(?:let me know|feel free|i hope|hope (?:this|that|it)|would you like|do you want|want me to|shall i)/i.test(plainLine(block[block.length - 1]))) {
        lines.pop()
        continue
      } else {
        break
      }
      trimEnd()
      if (lines.length && RULE_LINE.test(lines[lines.length - 1]) && !theirs(lines[lines.length - 1])) lines.pop()
    }

    // Around it: a ```markdown fence.
    skipBlank()
    const open = lines.length ? FENCE_OPEN.exec(lines[0]) : null
    if (open && !theirs(lines[0])) {
      const lang = open[2].toLowerCase()
      const named = ['markdown', 'md', 'mdx', 'gfm'].includes(lang)
      trimEnd()
      const last = lines.length - 1
      const close = last > 0 ? /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[last]) : null
      if (close && close[1][0] === open[1][0] && close[1].length >= open[1].length) {
        const inner = lines.slice(1, last)
        if (named || (!lang && looksLikeDocument(inner))) lines = inner
      } else if (named || (!final && !lang)) {
        // Not closed: still streaming, or cut off. A bare fence waits to
        // show whether it holds a document or code.
        const inner = lines.slice(1)
        if (named || looksLikeDocument(inner)) lines = inner
      }
    }
    skipBlank()
    return lines.join('\n')
  }

  // A short mark of a note's whole text (its length and an FNV-1a hash), to
  // tell later whether the note still holds what it held, or holds what
  // Local AI was to make of it.
  function noteHash (text) {
    const value = String(text ?? '')
    let hash = 0x811c9dc5
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return value.length + ':' + hash.toString(16)
  }

  // A question about a note longer than the model reads at once is answered
  // from the parts of the note that bear on it, as on PeerSky Desktop. A
  // note of 5,000 words could not be asked about at all: the whole of it
  // went with every question, and the model refused it.
  //
  // The answer to a question is short, so a long note leaves it this many
  // tokens and takes the rest of what the model reads.
  const NOTE_ANSWER_TOKENS = 1536
  const NOTE_OVERHEAD_TOKENS = 700
  // Characters a token stands for, on the careful side.
  const CHARS_PER_TOKEN = 3
  const MIN_NOTE_ROOM = 2000

  // How many characters of a note fit with a question: what the model reads
  // at once (a phone's own model reads 8192 tokens), less the answer, the
  // question's own words and what else goes with it (`used` characters).
  function noteRoom (contextTokens, { answerTokens = NOTE_ANSWER_TOKENS, used = 0 } = {}) {
    const context = Number.isInteger(contextTokens) && contextTokens >= 512 ? contextTokens : 8192
    const room = (context - answerTokens - NOTE_OVERHEAD_TOKENS) * CHARS_PER_TOKEN - Math.max(0, used)
    return Math.max(MIN_NOTE_ROOM, Math.floor(room))
  }

  const ASK_WORD = /[\p{L}\p{N}]{3,}/gu
  const ASK_COMMON = new Set('the and for are was were what when where which who whom whose why how does did this that these those with from about into note notes document say says tell list name give many much there their have has had not you your can could would should'.split(' '))

  function askWords (text) {
    const out = new Set()
    for (const word of String(text || '').toLowerCase().match(ASK_WORD) || []) {
      if (!ASK_COMMON.has(word)) out.add(word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word)
    }
    return out
  }

  const LEFT_OUT = '[…]'

  // The note as it goes with a question: whole when it fits in `room`
  // characters, else its opening lines and the parts that share words with
  // the question, in the note's own order, each under its heading, with
  // […] where something was left out. With no part that shares a word, its
  // start and its end. { text, cut }
  function noteForQuestion (question, note, room) {
    const text = String(note || '')
    const max = Math.max(MIN_NOTE_ROOM, Math.floor(Number(room) || 0))
    if (text.length <= max) return { text, cut: false }
    // Paragraphs, each knowing the heading it stands under.
    const parts = []
    let heading = -1
    for (const raw of text.split(/\n{2,}/)) {
      const body = raw.replace(/\s+$/, '')
      if (!body.trim()) continue
      const isHeading = /^#{1,6}\s/.test(body) && !body.includes('\n')
      parts.push({ body, heading: isHeading ? -1 : heading, score: 0 })
      if (isHeading) heading = parts.length - 1
    }
    const asked = askWords(question)
    for (const part of parts) {
      const words = askWords(part.body)
      for (const word of asked) if (words.has(word)) part.score++
    }
    // A heading that matches counts for what stands under it too.
    for (const part of parts) if (part.heading >= 0 && parts[part.heading].score) part.score += parts[part.heading].score
    const take = new Set()
    let used = 0
    const add = (index) => {
      if (take.has(index)) return true
      const part = parts[index]
      const head = part.heading >= 0 && !take.has(part.heading) ? parts[part.heading] : null
      const size = part.body.length + 2 + (head ? head.body.length + 2 : 0) + LEFT_OUT.length + 2
      if (used + size > max) return false
      if (head) take.add(part.heading)
      take.add(index)
      used += size
      return true
    }
    // What the note is: its first lines.
    let opening = 0
    for (let i = 0; i < parts.length && opening < 500; i++) {
      if (!add(i)) break
      opening += parts[i].body.length
    }
    const byScore = parts.map((part, index) => ({ index, score: part.score })).filter((p) => p.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
    if (byScore.length) {
      for (const { index } of byScore) add(index)
    } else {
      // Nothing shares a word with the question: the start, then the end.
      for (let i = 0; i < parts.length; i++) {
        if (used >= max / 2 || !add(i)) break
      }
      for (let i = parts.length - 1; i >= 0; i--) if (!add(i)) break
    }
    const out = []
    let last = -1
    for (const index of [...take].sort((a, b) => a - b)) {
      if (index !== last + 1) out.push(LEFT_OUT)
      out.push(parts[index].body)
      last = index
    }
    if (last !== parts.length - 1) out.push(LEFT_OUT)
    // One paragraph alone can be longer than everything: cut it.
    let joined = out.join('\n\n')
    if (joined.length > max + 200) joined = joined.slice(0, max).trimEnd() + '…'
    return { text: joined, cut: true }
  }

  // What the model is told, in the desktop's words. How slides are written
  // goes in only when slides were asked for, or the note is slides.
  function buildMessages (mode, prompt, draft, { slides = false, parts = false } = {}) {
    let system
    let user
    if (mode === 'edit') {
      system = "You are a document editor. Apply the user's edit instruction to the draft below. Return ONLY the complete updated document. Do not add explanations, commentary, or any text outside the document."
      if (slides) system += '\n\n' + EDIT_SLIDES
      user = 'Edit instruction: ' + prompt + '\n\nDocument:\n' + draft
    } else if (mode === 'question') {
      system = 'The user has a document and wants to ask a question. Answer the question concisely. Do NOT include or repeat the document in your response.'
      // parts: the document is longer than can be read at once, and these are
      // its parts that bear on the question (noteForQuestion).
      if (parts) system += ' The document is long: you get the parts of it that match the question, with […] where the rest was left out. If they do not have the answer, say so.'
      user = 'Question: ' + prompt + (parts ? '\n\nParts of the document:\n' : '\n\nDocument for context:\n') + draft
    } else {
      system = 'You write the document the user asks for, as a Markdown note. Return ONLY the document itself, ready to use: no introduction before it, no notes or offers after it, and no code fence around it. Write it in Markdown, not as HTML, unless the user asks for code.'
      if (slides) system += '\n\n' + NEW_SLIDES
      user = prompt
    }
    return [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ]
  }

  // History beside a run, as the desktop's ai-history.js has it: the run
  // going now first, marked as in progress, then the prompts memory keeps,
  // newest first as the app gives them. Opening one only shows it.
  function historyRows (running, items) {
    const rows = []
    const prompt = running ? String(running.prompt || '').trim() : ''
    if (prompt) rows.push({ kind: 'running', prompt, status: String(running.status || '') })
    for (const item of Array.isArray(items) ? items : []) {
      if (item && typeof item === 'object' && typeof item.prompt === 'string') rows.push({ kind: 'memory', item })
    }
    return rows
  }

  // Why Use this cannot put an item into the note now, or '' when it can:
  // 'empty' when it has nothing, 'running' while a run goes, 'away' while
  // the note cannot change (the host is away).
  function useBlocked ({ text = '', running = false, readOnly = false } = {}) {
    if (!String(text).trim()) return 'empty'
    if (running) return 'running'
    if (readOnly) return 'away'
    return ''
  }

  return { chooseMode, isEditRequest, isQuestion, READ_VERBS, CHANGE_WORDS, stripThink, countWords, wantsSlides, hasSlideMarks, withoutSlideMarks, toSlides, withoutPlaceholders, withoutChatter, noteHash, buildMessages, noteRoom, noteForQuestion, NOTE_ANSWER_TOKENS, historyRows, useBlocked, EDIT_SLIDES }
}
