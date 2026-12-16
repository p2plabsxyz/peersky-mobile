// Small models can get stuck writing the same thing over and over: one emoji
// a thousand times, the same line, the same sentence, the same few lines
// with only their number going up. AI Chat checks the end of an answer as
// it comes and stops it when it loops, keeping the first copy. The checks
// look only at the end, a few thousand characters, so they cost little each
// time. Lines in code repeat for good reasons, so code is checked only for
// one short stretch written hundreds of times on end, such as "0.000..."
// with no end. A run of digits alone, such as a googol written out, is
// checked as code is. Tables, lists and rules of dashes repeat their
// markup, not their words, so they pass. PeerSky Desktop's AI Chat has the
// same checks (ai-chat/repeat.js): keep the two alike. What the answer then
// says under it is AI Chat's (AIChatScreen.tsx), in the person's language.

// How much of the end is looked at.
const TAIL = 4000
// The longest repeating stretch looked for, in characters.
const MAX_PERIOD = 400
// A run of a stretch this long or shorter (an emoji, a word with a space)
// counts as a loop at this many copies.
const SHORT = 4
const SHORT_COPIES = 24
// A phrase or sentence, at this many copies.
const PHRASE_COPIES = 6
// A long stretch (a paragraph), at this many copies.
const LONG = 60
const LONG_COPIES = 4
// Never less than this much repeated text.
const MIN_REPEATED = 60
// The same line, or the same few lines (a heading and its points, with
// only their number changing), this many times in a row.
const LINE_COPIES = 5
// The most lines such a few may be, and how much each copy says at least,
// so a short list that repeats on purpose is never one.
const BLOCK_LINES = 8
const BLOCK_CHARS = 60
// In code: a stretch this long or shorter, written out to this many
// characters. No code needs that; a rule of dashes is a line, not 600.
const CODE_PERIOD = 8
const CODE_RUN = 600

const FENCE = /^ {0,3}(?:`{3,}|~{3,})/
// Words, numbers or emoji: something said, not markup.
const SAYS = /[\p{L}\p{N}\p{Extended_Pictographic}]/u
// Letters or emoji: digits alone may be one long number.
const WORDY = /[\p{L}\p{Extended_Pictographic}]/u
// How a line starts that is not what it says: a heading's marks, a bullet,
// a list's number in any script ("3.", "३)"), bold or not ("**3. ").
const LEAD = /^(?:#{1,6}\s+)?(?:[-*+]\s+)?(?:(?:\*\*|__)?\p{Nd}{1,4}[.)]\s+)?/u
const TABLE_ROW = /^\|.*\|$/
// What belongs to the letter before it: a vowel sign or other mark, a
// joiner, an emoji's style, the second half of a character made of two.
const JOINED = /\p{M}|\u200d|\ufe0f|[\udc00-\udfff]/u

// Where the code blocks are: an index past which the text is inside an
// unclosed one, or -1.
function openFenceAt (text) {
  let open = -1
  let at = 0
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) open = open === -1 ? at : -1
    at += line.length + 1
  }
  return open
}

// How many times the last `period` characters repeat back to back at the
// end of s, and where that run starts.
function copiesAtEnd (s, period) {
  const end = s.length
  let start = end - period
  if (start < 0) return { copies: 0, start: end }
  let copies = 1
  while (start - period >= 0 && s.startsWith(s.slice(end - period, end), start - period)) {
    start -= period
    copies++
  }
  // A copy that differs only in how it starts ("\n\nThis..." where the
  // others are " This...") belongs to the run too.
  let from = start
  while (from > 0 && start - from < period - 1 && s[from - 1] === s[from - 1 + period]) from--
  if (start - from >= Math.floor(period / 2)) return { copies: copies + 1, start: from }
  return { copies, start }
}

// Where a run that repeats every `period` characters, counted from `start`,
// is cut: after its first copy, from where the repeating began, and never
// inside a word or a letter. "होणारा जेव्हा-जवळच्या जेव्हा-जवळच्या" kept
// "होणारा जेव्हा-जवळच्य", its last vowel sign left in the next copy. Inside a
// word, the cut goes on to the word's end, when one ends within a copy; in
// a script with no spaces, past what belongs to the letter before it.
function runCut (s, start, period) {
  let begin = start
  while (begin > 0 && s[begin - 1] === s[begin - 1 + period]) begin--
  let at = begin + period
  if (/\s/.test(s[at - 1]) || at >= s.length || /\s/.test(s[at])) return at
  const space = s.slice(at, at + period).search(/\s/)
  if (space !== -1) return at + space
  while (at < s.length && JOINED.test(s[at])) at++
  return at
}

function needed (period) {
  if (period <= SHORT) return SHORT_COPIES
  if (period >= LONG) return LONG_COPIES
  return PHRASE_COPIES
}

// A line as it reads: "3. Hello", "### 3. Hello" and "Hello" are the same.
function lineKey (line) {
  return line.trim().replace(LEAD, '').trim()
}

// The lines written whole so far, with something on them: each with its key
// and where it ends, its line break counted. A line still being written is
// not counted yet.
function wholeLines (text) {
  const lines = text.split('\n')
  if (lines.length && lines[lines.length - 1] !== '') lines.pop()
  const out = []
  let at = 0
  for (const line of lines) {
    at += line.length + 1
    if (line.trim()) out.push({ key: lineKey(line), end: at, row: TABLE_ROW.test(line.trim()) })
  }
  return out
}

// The same line again and again at the end. Cut after the first copy.
function sameLines (lines, base) {
  if (lines.length < LINE_COPIES) return null
  const { key } = lines[lines.length - 1]
  if (key.length < 2 || !SAYS.test(key) || TABLE_ROW.test(key)) return null
  let first = lines.length - 1
  let copies = 0
  for (let i = lines.length - 1; i >= 0 && lines[i].key === key; i--) {
    copies++
    first = i
  }
  if (copies < LINE_COPIES) return null
  return { at: base + lines[first].end, kind: 'line' }
}

// The same few lines again and again at the end. Cut after the first copy.
function sameBlocks (lines, base) {
  for (let size = 2; size <= BLOCK_LINES && lines.length >= size * LINE_COPIES; size++) {
    const block = lines.slice(-size)
    // A table's rows repeat their markup on purpose.
    if (block.every((line) => line.row)) continue
    let said = 0
    for (const line of block) if (SAYS.test(line.key)) said += line.key.length
    if (said < BLOCK_CHARS) continue
    let start = lines.length - size
    let copies = 1
    while (start - size >= 0 && block.every((line, i) => lines[start - size + i].key === line.key)) {
      start -= size
      copies++
    }
    if (copies >= LINE_COPIES) return { at: base + lines[start + size - 1].end, kind: 'block' }
  }
  return null
}

// Inside an unclosed code block: only a run of one short stretch, from
// what was said before it, counts.
function codeRun (all) {
  const base = Math.max(0, all.length - TAIL)
  const s = all.slice(base).replace(/\s+$/, '')
  for (let period = 1; period <= CODE_PERIOD; period++) {
    const { copies, start } = copiesAtEnd(s, period)
    if (copies * period < CODE_RUN || !/\S/.test(s.slice(s.length - period))) continue
    return { at: base + runCut(s, start, period), kind: 'run' }
  }
  return null
}

/**
 * Where to cut an answer that loops, or null when it does not.
 * @param {string} text The answer so far.
 * @returns {{ at: number, kind: 'run' | 'line' | 'block' } | null} at: the
 *   index to cut at, after the first copy of what repeats.
 */
export function repeatCut (text) {
  const all = String(text ?? '')
  if (all.length < MIN_REPEATED) return null
  // Inside an unclosed code block only a runaway run is.
  const fence = openFenceAt(all)
  if (fence !== -1) return codeRun(all)
  const base = Math.max(0, all.length - TAIL)
  const tail = all.slice(base)
  const s = tail.replace(/\s+$/, '')
  for (let period = 1; period <= Math.min(MAX_PERIOD, Math.floor(s.length / 2)); period++) {
    const { copies, start } = copiesAtEnd(s, period)
    if (copies < needed(period) || copies * period < MIN_REPEATED) continue
    const unit = s.slice(s.length - period)
    if (!SAYS.test(unit)) continue
    // Digits alone count only once they run as long as a run in code.
    if (!WORDY.test(unit) && s.length - start < CODE_RUN) continue
    // Inside a closed code block: not a loop.
    const before = all.slice(0, base + start)
    if (openFenceAt(before) !== -1) continue
    return { at: base + runCut(s, start, period), kind: 'run' }
  }
  const lines = wholeLines(tail)
  const cut = sameLines(lines, base) || sameBlocks(lines, base)
  if (cut && openFenceAt(all.slice(0, cut.at)) === -1) return cut
  return null
}
