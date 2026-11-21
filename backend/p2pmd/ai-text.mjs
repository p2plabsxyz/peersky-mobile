// The text side of Create with AI in the note editor, as PeerSky Desktop's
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
      system = "You are a helpful assistant. Generate markdown content based on the user's request."
      if (slides) system += '\n\n' + NEW_SLIDES
      user = prompt
    }
    return [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ]
  }

  return { chooseMode, isEditRequest, isQuestion, stripThink, countWords, wantsSlides, hasSlideMarks, withoutSlideMarks, buildMessages }
}
