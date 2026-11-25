// The text side of Local AI in the note editor, as PeerSky Desktop's
// P2PMD has it (src/pages/p2p/p2pmd/ai-text.js there): what a prompt asks
// for, what the model is told, and what of its answer goes into the note.
// One function, so the editor page runs this very code (server.mjs embeds
// it with toString) and the tests run it in Node.
export function createP2pmdAiText () {
  const EDIT_KEYWORDS = /\b(add|edit|modify|change|update|rewrite|improve|fix|remove|delete|replace|insert|make|create|write|put|include|move|merge|split|format|restructure|reorganize|shorten|expand|extend|summarize|translate|convert|transform|rephrase|paraphrase|simplify|elaborate|proofread|correct|revise|refine|polish|enhance|optimize|beautify|clean|append|prepend|swap|rename|number|bold|italicize|underline|highlight|indent|dedent|wrap|unwrap|generate|compose|draft|outline|list|table|heading|title|section|paragraph|sentence|bullet|link|image|code|block|quote|style|theme|tone|voice)\b/i
  // "What is the title?" names a title but asks something. "Can you add a
  // table?" asks for an edit.
  const QUESTION_WORD = /^(what|why|how|who|whom|whose|when|where|which)\b/i
  const QUESTION_VERB = /^(is|are|was|were|does|do|did|has|have|had)\b/i
  const SLIDES_WORDS = /\b(slides?|slideshow|slide ?deck|deck|presentation|keynote|powerpoint|pptx?)\b/i
  const SLIDE_MARK = /^---$|^<!-- slide -->$/m
  const NEW_SLIDES = "For presentation slides: Use '---' to separate slides. Add speaker notes as HTML comments like <!-- Speaker notes: your notes here -->. Each slide should be concise and focused. Example:\n# Title Slide\nYour opening content\n<!-- Speaker notes: Introduce yourself and topic -->\n---\n# Key Points\n- Point 1\n- Point 2\n<!-- Speaker notes: Elaborate on each point -->"
  const EDIT_SLIDES = "For presentation slides: Use '---' to separate slides. Add speaker notes as HTML comments like <!-- Speaker notes: your notes here -->. Example:\n# Title Slide\nContent here\n<!-- Speaker notes: Introduction -->\n---\n# Second Slide\nMore content"

  function isEditRequest (prompt) {
    return EDIT_KEYWORDS.test(String(prompt || '').toLowerCase().trim())
  }

  function isQuestion (prompt) {
    const text = String(prompt || '').trim()
    return QUESTION_WORD.test(text) || (QUESTION_VERB.test(text) && text.includes('?'))
  }

  // 'new' writes a note into an empty one, 'edit' rewrites the note, and
  // 'question' answers apart and leaves the note as it is.
  function chooseMode (prompt, draft) {
    if (!String(draft || '').trim()) return 'new'
    return !isQuestion(prompt) && isEditRequest(prompt) ? 'edit' : 'question'
  }

  // A model that thinks inside its answer starts with <think>...</think>.
  function stripThink (text) {
    const value = String(text ?? '')
    const match = /^\s*<think>[\s\S]*?(?:<\/think>\s*([\s\S]*))?$/.exec(value)
    if (!match) return value
    return match[1] ?? ''
  }

  function countWords (text) {
    return (String(text || '').match(/\S+/g) || []).length
  }

  function wantsSlides (prompt) {
    return SLIDES_WORDS.test(String(prompt || ''))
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

  // What the model is told, in the desktop's words. How slides are written
  // goes in only when slides were asked for, or the note is slides.
  function buildMessages (mode, prompt, draft, { slides = false } = {}) {
    let system
    let user
    if (mode === 'edit') {
      system = "You are a document editor. Apply the user's edit instruction to the draft below. Return ONLY the complete updated document. Do not add explanations, commentary, or any text outside the document."
      if (slides) system += '\n\n' + EDIT_SLIDES
      user = 'Edit instruction: ' + prompt + '\n\nDocument:\n' + draft
    } else if (mode === 'question') {
      system = 'The user has a document and wants to ask a question. Answer the question concisely. Do NOT include or repeat the document in your response.'
      user = 'Question: ' + prompt + '\n\nDocument for context:\n' + draft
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

  return { chooseMode, isEditRequest, isQuestion, stripThink, countWords, wantsSlides, hasSlideMarks, withoutSlideMarks, withoutChatter, noteHash, buildMessages, historyRows, useBlocked, EDIT_SLIDES }
}
