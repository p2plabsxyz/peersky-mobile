// Markdown for AI Chat's answers, read into blocks and runs the screen
// draws as React Native text (AIChatScreen.tsx): headings, lists, quotes,
// tables, code, bold, italic, strikethrough, links and math as plain text.
//
// parseBlocks and parseInline are PeerSky Desktop's (src/pages/p2p/ai-chat/
// markdown.js there), so an answer reads the same on both. What a model
// writes stays text: nothing here becomes markup, links open only for web,
// mail and P2P addresses and PeerSky's own apps, and an image is only ever
// a link, so an answer never loads anything by itself.
//
// An answer can carry text a web page shaped, so every pass is linear in the
// answer's length: patterns are anchored and never scan twice, each paragraph
// has a budget for looking ahead for closers, and nesting is bounded.
//
// An answer still coming is read with streamingMarkdown first, which closes
// what the model has opened and not closed yet, so "**" or "[text](" never
// shows while the rest is on its way.

const LINK_SCHEMES = /^(https?:|mailto:|hyper:|ipfs:|ipns:)/i
// PeerSky's own apps, which an answer links to for something only the
// person can do ("open P2PMD"). Only the apps themselves: never an address
// with more in it, such as a PeerChat room invite, which a web page could
// have put in the answer.
const PEERSKY_APP = /^peersky:\/\/(?:home|p2p(?:\/(?:p2pmd|peerchat|hyperdrive|peertunes|ai-chat|local-ai))?)\/?$/i
const PUNCTUATION = /[!-/:-@[-`{-~]/
const BLANK = /^[ \t]*$/
// Quotes and lists inside each other, and emphasis, links and math groups
// inside each other, go this deep; deeper is read as text.
const MAX_BLOCK_DEPTH = 12
const MAX_INLINE_DEPTH = 12
const SETEXT = /^ {0,3}=+[ \t]*$/
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const QUOTE = /^ {0,3}> ?(.*)$/
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/
const TASK = /^\[([ xX])\][ \t]+/
const TABLE_RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
const MATH_OPEN = /^ {0,3}(\$\$|\\\[)(.*)$/
// Bare web addresses become links; what ends a sentence stays out of them.
const BARE_URL = /(?:https?:\/\/|peersky:\/\/)[^\s<>"'`]+/iy
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', times: '×', divide: '÷', deg: '°', plusmn: '±' }

// --- Blocks ---

function expandTabs (line) {
  const m = /^[ \t]+/.exec(line)
  if (!m || !m[0].includes('\t')) return line
  let width = 0
  for (const c of m[0]) width = c === '\t' ? width + 4 - (width % 4) : width + 1
  return ' '.repeat(width) + line.slice(m[0].length)
}

// An opening code fence: { indent, fence, info }, or null. Read by hand: a
// pattern with a lazy middle and trailing blanks is slow on a long line.
function fenceOf (line) {
  let i = 0
  while (i < 3 && line[i] === ' ') i++
  const ch = line[i]
  if (ch !== '`' && ch !== '~') return null
  let n = 0
  while (line[i + n] === ch) n++
  if (n < 3) return null
  const info = line.slice(i + n).trim()
  if (info.includes('`')) return null
  return { indent: i, fence: ch.repeat(n), info }
}

// "## Title ##": { level, text }, or null.
function headingOf (line) {
  let i = 0
  while (i < 3 && line[i] === ' ') i++
  let level = 0
  while (level < 7 && line[i + level] === '#') level++
  if (level < 1 || level > 6) return null
  const after = line[i + level]
  if (after !== undefined && after !== ' ' && after !== '\t') return null
  let text = line.slice(i + level).trim()
  // A closing run of # goes, when a blank comes before it or it is all.
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end--
  if (end === 0) text = ''
  else if (end < text.length && (text[end - 1] === ' ' || text[end - 1] === '\t')) text = text.slice(0, end).trimEnd()
  return { level, text }
}

function indentOf (line) {
  return /^ */.exec(line)[0].length
}

function dedent (line, n) {
  return line.slice(Math.min(n, indentOf(line)))
}

export function tableCells (line) {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells = []
  let cell = ''
  let code = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\\' && s[i + 1] === '|') { cell += '|'; i++; continue }
    if (c === '`') code = !code
    if (c === '|' && !code) { cells.push(cell.trim()); cell = ''; continue }
    cell += c
  }
  cells.push(cell.trim())
  return cells
}

function isTableStart (lines, i) {
  if (!lines[i].includes('|') || i + 1 >= lines.length || !TABLE_RULE.test(lines[i + 1])) return false
  if (!lines[i + 1].includes('|') && tableCells(lines[i]).length > 1) return false
  return tableCells(lines[i]).length === tableCells(lines[i + 1]).length
}

// A line that starts a block of its own, and so ends a paragraph.
function startsBlock (lines, i) {
  const line = lines[i]
  return !!fenceOf(line) || !!headingOf(line) || RULE.test(line) || QUOTE.test(line) ||
    MATH_OPEN.test(line) || isTableStart(lines, i) || interruptsWithItem(line)
}

// A list item breaks into a paragraph only when it could not be prose: a
// bullet, or a numbered list that starts at 1.
function interruptsWithItem (line) {
  const m = ITEM.exec(line)
  if (!m || indentOf(line) > 3 || m[4] === undefined || m[4] === '') return false
  return !/\d/.test(m[2]) || parseInt(m[2], 10) === 1
}

export function parseBlocks (text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map(expandTabs)
  return blocks(lines, 0)
}

function blocks (lines, depth) {
  const out = []
  let para = null
  const flush = () => {
    if (para) out.push({ type: 'paragraph', text: para.join('\n') })
    para = null
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    let m
    if (BLANK.test(line)) { flush(); i++; continue }

    const open = fenceOf(line)
    if (open) {
      flush()
      const indent = open.indent
      const fence = open.fence
      const close = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`)
      const body = []
      let j = i + 1
      while (j < lines.length && !close.test(lines[j])) {
        body.push(dedent(lines[j], indent))
        j++
      }
      // An answer still coming in has no closing fence yet.
      out.push({ type: 'code', lang: open.info.split(/\s+/)[0].slice(0, 32), text: body.join('\n'), open: j >= lines.length })
      i = j + 1
      continue
    }

    if ((m = MATH_OPEN.exec(line))) {
      const end = m[1] === '$$' ? '$$' : '\\]'
      const rest = m[2]
      const same = rest.indexOf(end)
      if (same >= 0) {
        // $$ x $$ on one line, with nothing after it.
        if (BLANK.test(rest.slice(same + end.length))) {
          flush()
          out.push({ type: 'math', text: rest.slice(0, same).trim() })
          i++
          continue
        }
      } else {
        flush()
        const body = [rest]
        let j = i + 1
        let found = false
        for (; j < lines.length; j++) {
          const at = lines[j].indexOf(end)
          if (at >= 0) { body.push(lines[j].slice(0, at)); found = true; break }
          body.push(lines[j])
        }
        out.push({ type: 'math', text: body.join('\n').trim() })
        i = found ? j + 1 : j
        continue
      }
    }

    const head = headingOf(line)
    if (head) {
      flush()
      out.push({ type: 'heading', level: head.level, text: head.text })
      i++
      continue
    }
    if (para && SETEXT.test(line)) {
      out.push({ type: 'heading', level: 1, text: para.join('\n') })
      para = null
      i++
      continue
    }
    if (RULE.test(line)) { flush(); out.push({ type: 'rule' }); i++; continue }

    if (depth < MAX_BLOCK_DEPTH && QUOTE.test(line)) {
      flush()
      const inner = []
      while (i < lines.length && (m = QUOTE.exec(lines[i]))) {
        inner.push(m[1])
        i++
      }
      out.push({ type: 'quote', children: blocks(inner, depth + 1) })
      continue
    }

    if (isTableStart(lines, i)) {
      flush()
      const head = tableCells(lines[i])
      const align = tableCells(lines[i + 1]).map((c) => {
        const left = c.startsWith(':')
        const right = c.endsWith(':')
        return left && right ? 'center' : right ? 'right' : left ? 'left' : ''
      })
      const rows = []
      let j = i + 2
      while (j < lines.length && !BLANK.test(lines[j]) && lines[j].includes('|') && !startsOther(lines, j)) {
        const cells = tableCells(lines[j])
        rows.push(head.map((_, k) => cells[k] ?? ''))
        j++
      }
      out.push({ type: 'table', head, align, rows })
      i = j
      continue
    }

    if (depth < MAX_BLOCK_DEPTH && (m = ITEM.exec(line)) && indentOf(line) <= 3 && (!para || interruptsWithItem(line))) {
      flush()
      const list = parseList(lines, i, depth)
      out.push(list.block)
      i = list.next
      continue
    }

    if (para && para.length && startsBlock(lines, i)) flush()
    if (!para) para = []
    para.push(line.replace(/^ {1,3}(?! )/, ''))
    i++
  }
  flush()
  return out
}

function startsOther (lines, j) {
  const line = lines[j]
  return !!fenceOf(line) || !!headingOf(line) || QUOTE.test(line)
}

function markerOf (m) {
  return /\d/.test(m[2]) ? m[2].slice(-1) : m[2]
}

function parseList (lines, start, depth) {
  const first = ITEM.exec(lines[start])
  const ordered = /\d/.test(first[2])
  const marker = markerOf(first)
  const base = indentOf(lines[start])
  const items = []
  let loose = false
  let i = start
  while (i < lines.length) {
    const m = ITEM.exec(lines[i])
    if (!m || indentOf(lines[i]) !== base || /\d/.test(m[2]) !== ordered || markerOf(m) !== marker) break
    const spaces = m[3] ? m[3].length : 1
    const contentIndent = base + m[2].length + (spaces > 4 ? 1 : spaces)
    const body = [m[4] ?? '']
    i++
    let blank = false
    while (i < lines.length) {
      const line = lines[i]
      if (BLANK.test(line)) { body.push(''); blank = true; i++; continue }
      const indent = indentOf(line)
      if (indent >= contentIndent) { body.push(line.slice(contentIndent)); i++; continue }
      // Models often indent a nested list less than its parent's text.
      if (indent > base && ITEM.test(line)) { body.push(line.slice(indent)); i++; continue }
      if (blank || ITEM.test(line) || startsBlock(lines, i)) break
      // A paragraph that goes on without its indent.
      body.push(line.trim())
      i++
    }
    while (body.length && body[body.length - 1] === '') body.pop()
    if (blank && i < lines.length && ITEM.test(lines[i]) && indentOf(lines[i]) === base) loose = true
    if (body.includes('')) loose = true
    let task = null
    const t = TASK.exec(body[0])
    if (t) {
      task = t[1] !== ' '
      body[0] = body[0].slice(t[0].length)
    }
    items.push({ task, children: blocks(body, depth + 1) })
  }
  return { block: { type: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, loose, items }, next: i }
}

// --- Inline ---

function decodeEntities (text) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      // No control characters, surrogates or code points past Unicode.
      if (!(code >= 0x20 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff) || (code >= 0x7f && code <= 0x9f)) return all
      return String.fromCodePoint(code)
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, name.toLowerCase()) ? ENTITIES[name.toLowerCase()] : all
  })
}

export function safeHref (href) {
  const url = String(href || '').trim()
  if (PEERSKY_APP.test(url)) return url
  return LINK_SCHEMES.test(url) && !/[\s<>"]/.test(url) ? url : null
}

// Every look ahead for a closer (a code span's backticks, a link's bracket,
// emphasis, math) is paid from one budget per paragraph, a few times its
// length. A crafted paragraph full of openers that never close runs out of
// it, and what is left reads as text, so it costs linear time.
function lookahead (src) {
  return { left: 8 * src.length + 65536 }
}

// How many of `ch` in a row from `at`.
function runLength (src, at, ch) {
  let n = 0
  while (src[at + n] === ch) n++
  return n
}

// Where the code span whose run of `n` backticks starts at `at` closes: the
// next run of exactly `n`, or -1. Runs are found one backtick at a time; a
// long needle of backticks is slow to look for.
function codeSpanEnd (src, at, n, budget) {
  if (budget.left <= 0) return -1
  let i = at + n
  for (;;) {
    const next = src.indexOf('`', i)
    if (next < 0) {
      budget.left -= src.length - at
      return -1
    }
    const len = runLength(src, next, '`')
    if (len === n) {
      budget.left -= next - at
      return next
    }
    i = next + len
  }
}

// The end of a bracketed link text, nested brackets and code included.
function closingBracket (src, open, budget) {
  if (budget.left <= 0) return -1
  let depth = 0
  let i = open
  for (; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') { i++; continue }
    if (c === '`') {
      const n = runLength(src, i, '`')
      const end = codeSpanEnd(src, i, n, budget)
      i = end > 0 ? end + n - 1 : i + n - 1
      continue
    }
    if (c === '[') depth++
    else if (c === ']' && --depth === 0) break
  }
  budget.left -= i - open
  return i < src.length ? i : -1
}

// (destination "title") after a link text: [href, end] or null.
function linkTarget (src, at, budget) {
  if (src[at] !== '(' || budget.left <= 0) return null
  let i = at + 1
  while (src[i] === ' ' || src[i] === '\t') i++
  let href = ''
  if (src[i] === '<') {
    const end = src.indexOf('>', i)
    budget.left -= (end < 0 ? src.length : end) - i
    if (end < 0) return null
    href = src.slice(i + 1, end)
    i = end + 1
  } else {
    let depth = 0
    const start = i
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === '\\') { i++; continue }
      if (c === ' ' || c === '\n' || c === '\t') break
      if (c === '(') depth++
      else if (c === ')') { if (depth === 0) break; depth-- }
    }
    budget.left -= i - start
    href = src.slice(start, i)
  }
  while (src[i] === ' ' || src[i] === '\t') i++
  if (src[i] === '"' || src[i] === "'") {
    const end = src.indexOf(src[i], i + 1)
    budget.left -= (end < 0 ? src.length : end) - i
    if (end < 0) return null
    i = end + 1
    while (src[i] === ' ' || src[i] === '\t') i++
  }
  if (src[i] !== ')') return null
  return [href.replace(/\\([!-/:-@[-`{-~])/g, '$1'), i + 1]
}

// Where an emphasis run that opens at `at` closes, or -1. Code spans are
// skipped, and runs of another length are other emphasis inside it.
function closingRun (src, at, ch, size, budget) {
  if (budget.left <= 0) return -1
  let i = at
  for (; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') { i++; continue }
    if (c === '`') {
      const n = runLength(src, i, '`')
      const end = codeSpanEnd(src, i, n, budget)
      i = end > 0 ? end + n - 1 : i + n - 1
      continue
    }
    if (c !== ch) continue
    const n = runLength(src, i, ch)
    const before = src[i - 1]
    const after = src[i + n]
    const closes = before !== undefined && !/\s/.test(before) && (ch !== '_' || after === undefined || !/[\p{L}\p{N}]/u.test(after))
    if (closes && (n === size || (size === 1 && n === 3) || (size === 2 && n === 3))) {
      budget.left -= i - at
      return i
    }
    i += n - 1
  }
  budget.left -= i - at
  return -1
}

function mathEnd (src, at, budget) {
  if (budget.left <= 0) return -1
  // $x$: no space just inside either dollar, and no digit right after the
  // closing one, so prices such as $5 and $10 stay text.
  let i = at
  let end = -1
  for (; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') { i++; continue }
    if (c === '\n' && src[i + 1] === '\n') break
    if (c === '$') {
      if (!/\s/.test(src[i - 1]) && !/\d/.test(src[i + 1] || '')) end = i
      break
    }
  }
  budget.left -= i - at
  return end
}

// Where `close` comes next from `at`, or -1, paid from the budget.
function closerAt (src, close, at, budget) {
  if (budget.left <= 0) return -1
  const end = src.indexOf(close, at)
  budget.left -= (end < 0 ? src.length : end) - at
  return end
}

// A bare address as it ends in prose: without the punctuation after it, and
// without closing brackets it did not open.
function trimUrl (url) {
  let end = url.length
  while (end > 0 && '.,;:!?*_~'.includes(url[end - 1])) end--
  let opens = 0
  let closes = 0
  let squareOpens = 0
  let squareCloses = 0
  for (let i = 0; i < end; i++) {
    const c = url[i]
    if (c === '(') opens++
    else if (c === ')') closes++
    else if (c === '[') squareOpens++
    else if (c === ']') squareCloses++
  }
  while (end > 0) {
    const c = url[end - 1]
    if (c === ')' && opens < closes) closes--
    else if (c === ']' && squareOpens < squareCloses) squareCloses--
    else break
    end--
  }
  return url.slice(0, end)
}

// depth and budget are for the inline parser's own nesting.
export function parseInline (src, depth = 0, budget = null) {
  src = String(src ?? '')
  if (depth > MAX_INLINE_DEPTH) return src ? [{ type: 'text', text: decodeEntities(src) }] : []
  budget = budget || lookahead(src)
  const out = []
  let text = ''
  const pushText = () => {
    if (text) out.push({ type: 'text', text: decodeEntities(text) })
    text = ''
  }
  const push = (node) => { pushText(); out.push(node) }
  let i = 0
  while (i < src.length) {
    const c = src[i]

    if (c === '\\') {
      const n = src[i + 1]
      if (n === '(' || n === '[') {
        const end = closerAt(src, n === '(' ? '\\)' : '\\]', i + 2, budget)
        if (end > 0) { push({ type: 'math', text: src.slice(i + 2, end).trim(), display: n === '[' }); i = end + 2; continue }
      }
      if (n === '\n') { push({ type: 'br' }); i += 2; continue }
      if (n && PUNCTUATION.test(n)) { text += n; i += 2; continue }
      text += c
      i++
      continue
    }

    if (c === '`') {
      const n = runLength(src, i, '`')
      const end = codeSpanEnd(src, i, n, budget)
      if (end > 0) {
        let code = src.slice(i + n, end).replace(/\n/g, ' ')
        // One space just inside each end goes, when there is more than space.
        if (code.length > 2 && code[0] === ' ' && code[code.length - 1] === ' ' && /[^ ]/.test(code)) code = code.slice(1, -1)
        push({ type: 'code', text: code })
        i = end + n
        continue
      }
      text += '`'.repeat(n)
      i += n
      continue
    }

    if (c === '$') {
      if (src[i + 1] === '$') {
        const end = closerAt(src, '$$', i + 2, budget)
        if (end > i + 2) { push({ type: 'math', text: src.slice(i + 2, end).trim(), display: true }); i = end + 2; continue }
      } else if (src[i + 1] && !/[\s$]/.test(src[i + 1]) && !/[\p{L}\p{N}]/u.test(src[i - 1] || '')) {
        const end = mathEnd(src, i + 1, budget)
        if (end > i + 1) { push({ type: 'math', text: src.slice(i + 1, end), display: false }); i = end + 1; continue }
      }
      text += c
      i++
      continue
    }

    if ((c === '[' || (c === '!' && src[i + 1] === '[')) && !(c === '[' && src[i - 1] === '!')) {
      const open = c === '!' ? i + 1 : i
      const close = closingBracket(src, open, budget)
      const target = close > 0 ? linkTarget(src, close + 1, budget) : null
      if (target) {
        const label = src.slice(open + 1, close)
        const href = safeHref(target[0])
        // Never an image: a picture from an answer would load by itself.
        const children = c === '!' ? [{ type: 'text', text: label.trim() || 'image' }] : parseInline(label, depth + 1, budget)
        if (href) push({ type: 'link', href, image: c === '!', children })
        else { pushText(); for (const child of children) out.push(child) }
        i = target[1]
        continue
      }
    }

    if (c === '<') {
      const rest = src.slice(i, i + 4096)
      const auto = /^<((?:https?|mailto|hyper|ipfs|ipns|peersky):[^\s<>]*)>/i.exec(rest)
      if (auto && safeHref(auto[1])) { push({ type: 'link', href: auto[1], children: [{ type: 'text', text: auto[1] }] }); i += auto[0].length; continue }
      const br = /^<br[ \t]*\/?>/i.exec(rest)
      if (br) { push({ type: 'br' }); i += br[0].length; continue }
    }

    if ((c === 'h' || c === 'H' || c === 'p' || c === 'P') && !/[\p{L}\p{N}/]/u.test(src[i - 1] || '')) {
      BARE_URL.lastIndex = i
      const m = BARE_URL.exec(src)
      if (m) {
        const url = trimUrl(m[0])
        if (safeHref(url)) { push({ type: 'link', href: url, children: [{ type: 'text', text: url }] }); i += url.length; continue }
      }
    }

    if (c === '*' || c === '_' || (c === '~' && src[i + 1] === '~')) {
      const n = runLength(src, i, c)
      const after = src[i + n]
      const before = src[i - 1]
      const opens = after !== undefined && !/\s/.test(after) && (c !== '_' || before === undefined || !/[\p{L}\p{N}]/u.test(before))
      if (opens && c === '~' && n === 2) {
        const end = closingRun(src, i + 2, '~', 2, budget)
        if (end > i + 2) { push({ type: 'del', children: parseInline(src.slice(i + 2, end), depth + 1, budget) }); i = end + 2; continue }
      } else if (opens && c !== '~') {
        const size = Math.min(n, 3)
        const end = closingRun(src, i + size, c, size, budget)
        if (end > i + size) {
          const inner = parseInline(src.slice(i + size, end), depth + 1, budget)
          const node = size === 3
            ? { type: 'strong', children: [{ type: 'em', children: inner }] }
            : { type: size === 2 ? 'strong' : 'em', children: inner }
          // Extra delimiters before the run stay as text.
          if (n > 3) text += c.repeat(n - 3)
          push(node)
          let used = size
          while (src[end + used] === c && used < n) used++
          i = end + Math.max(size, Math.min(used, 3))
          continue
        }
      }
      text += c.repeat(n)
      i += n
      continue
    }

    if (c === '\n') { push({ type: 'br' }); i++; continue }
    text += c
    i++
  }
  pushText()
  return out
}

// --- An answer still coming ---

const MARKS = new Set(['*', '_', '~'])
// The end of a long paragraph that is closed for now, as PeerSky Desktop
// does: an answer of one long paragraph costs no more each time it grows.
const LIVE_TAIL = 8000
// A last line that is only the start of a block's mark: "#", "-", "1.",
// "``", "```js", "=" or "|". Drawn now, it would show as that mark, or turn
// the line above into a heading. "~~gone" and "`code" are words already.
const LONE_MARKER = /^ {0,3}(?:#{1,6}|[-*+_=]{1,3}|\d{1,9}[.)]?|>|`{1,2}|`{3}[\w-]*|~{1,2}|~{3}[\w-]*|\|)?[ \t]*$/

// Where the last block starts: after the last blank line that is not inside
// a code fence. Nothing inline reaches over a blank line.
function lastBlockStart (text) {
  let fence = null
  let start = 0
  let at = 0
  for (const line of text.split('\n')) {
    const open = fenceOf(line)
    if (fence) {
      if (open && open.fence[0] === fence[0] && open.fence.length >= fence.length && !open.info) fence = null
    } else if (open) {
      fence = open.fence
      start = at
    } else if (BLANK.test(line)) {
      start = at + line.length + 1
    }
    at += line.length + 1
  }
  return { start, inFence: fence !== null }
}

/**
 * Whether two blocks parseBlocks read are the same block. An answer read
 * again as it streams gives new objects for blocks whose text did not
 * change: the screen draws a block again only when this says no, so a word
 * arriving draws the paragraph it is in, not the whole answer.
 */
export function sameMarkdownBlock (before, after) {
  return before === after || JSON.stringify(before) === JSON.stringify(after)
}

/**
 * An answer that is still coming, made safe to draw: what the model opened
 * at the end and has not closed yet is closed for now ("**bold so far"
 * shows bold), and what is half a mark ("[label](https://exa", a lone "**"
 * at the end, "[2" of a citation) is left out until the rest comes. A code
 * block still open needs nothing: it draws as code. The whole answer, once
 * done, goes to parseBlocks as it is.
 */
export function streamingMarkdown (text) {
  const value = String(text ?? '')
  if (!value) return ''
  const { start, inFence } = lastBlockStart(value)
  if (inFence) return value
  const from = Math.max(start, value.length - LIVE_TAIL)
  const head = value.slice(0, from)
  let tail = value.slice(from)
  const nl = tail.lastIndexOf('\n')
  const last = tail.slice(nl + 1)
  if (last.trim() && LONE_MARKER.test(last)) tail = tail.slice(0, nl + 1)
  if (!tail.trim()) return (head + tail).replace(/\s+$/, '')

  // A run of marks at the very end may be half of a closer or an opener
  // with nothing after it yet: either way it waits.
  tail = tail.replace(/[*_~`]+$/, '')

  const stack = []
  let out = ''
  let i = 0
  while (i < tail.length) {
    const c = tail[i]
    if (c === '\\') {
      out += tail.slice(i, i + 2)
      i += 2
      continue
    }
    if (c === '`') {
      const n = runLength(tail, i, '`')
      const end = tail.indexOf('`'.repeat(n), i + n)
      if (end < 0) {
        // Code still being written: shown as code so far.
        const code = tail.slice(i + n)
        out += code.trim() ? '`'.repeat(n) + code + '`'.repeat(n) : ''
        i = tail.length
        break
      }
      out += tail.slice(i, end + n)
      i = end + n
      continue
    }
    if (c === '[' || (c === '!' && tail[i + 1] === '[')) {
      const open = c === '!' ? i + 1 : i
      const close = tail.indexOf(']', open)
      if (close < 0) {
        const label = tail.slice(open + 1)
        // "[2" of a citation goes; a link's text so far shows as text.
        out += /^[\d,\s]*$/.test(label) ? '' : streamingMarkdown(label)
        i = tail.length
        break
      }
      if (tail[close + 1] === '(' && tail.indexOf(')', close) < 0) {
        // The address is still coming: its text shows, as text.
        out += streamingMarkdown(tail.slice(open + 1, close))
        i = tail.length
        break
      }
      out += tail.slice(i, close + 1)
      i = close + 1
      continue
    }
    if (MARKS.has(c)) {
      const n = runLength(tail, i, c)
      const before = tail[i - 1]
      const after = tail[i + n]
      const run = c.repeat(n)
      const top = stack[stack.length - 1]
      const closes = before !== undefined && !/\s/.test(before)
      const opens = after !== undefined && !/\s/.test(after) && (c !== '_' || before === undefined || !/[\p{L}\p{N}]/u.test(before))
      if (top && top === run && closes) stack.pop()
      else if (opens && (c !== '~' || n === 2)) stack.push(run)
      out += run
      i += n
      continue
    }
    out += c
    i++
  }
  if (stack.length === 0) return head + out
  // Closed after the last word: a closer after a space would not close.
  const body = out.replace(/\s+$/, '')
  return head + body + stack.reverse().join('') + out.slice(body.length)
}

// [1], [2, 3] or [1][2] after what a source supports, as the SDK asks the
// model to write them.
const CITATION = /\[(\d{1,2}(?:[ \t]*[,;][ \t]*\d{1,2}){0,9})\]/g

/**
 * Text split around citations: [{ text }] and [{ n }], for the numbers
 * `has(n)` says are sources. "[1, 2]" is two. Others stay text.
 */
export function citationParts (text, has) {
  const value = String(text ?? '')
  const parts = []
  let last = 0
  for (const match of value.matchAll(CITATION)) {
    const numbers = match[1].split(/[ \t]*[,;][ \t]*/).map(Number)
    if (!numbers.every((n) => has(n))) continue
    if (match.index > last) parts.push({ text: value.slice(last, match.index) })
    for (const n of numbers) parts.push({ n })
    last = match.index + match[0].length
  }
  if (last < value.length) parts.push({ text: value.slice(last) })
  return parts
}

// A table's cells are text boxes in rows, and a row knows nothing of the
// rows around it: sized by its own words, each row's second cell began
// somewhere else and no column lined up. So each column gets one width,
// from its longest cell: about how wide its letters are at the cell's 14
// point text, between a narrow column and one that wraps.
const CELL_LETTER = 7.7
const CELL_PADDING = 18
const CELL_MIN = 56
const CELL_MAX = 220
const WIDE_LETTER = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Extended_Pictographic}/u

// Code in a cell is drawn in a monospace face at 13.5 points, wider than
// the words around it (8.1 points a letter on an iPhone, 8.4 on Android):
// sized as words, "reverse()" wrapped its ")".
const CODE_LETTER = 8.5
const CODE_SPAN = /`([^`\n]+)`/g

// The head and **strong** words are drawn at weight 800, about an eighth
// wider: sized as plain words, "**Banana**" (52.9 points) read "Banan" over "a".
const HEAVY = 1.12
const STRONG_SPAN = /\*\*([^*\n]+)\*\*|__([^_\n]+)__/g

// A column is never narrower than its longest word, or the word breaks in
// two: "Mango" alone is 44.2 points, more than five letters at 7.7. So a
// word's letters count at about the widest of their kind at 14 points: thin
// ones like i and l 5.3, broad ones like m and W 14.1, capitals 10.8, the
// rest 8.9. Every word of the Mac's word list fits that way, plain, bold or
// in capitals. A CJK letter is a word of its own, as a line can break on
// either side of it.
const THIN_LETTER = /[ijlftrI|'.,:;!()[\]{}/\\]/
const BROAD_LETTER = /[mwMW@%æœÆŒжмшщыюфЖМШЩЫЮФΜΦΨψω]/
const CAPITAL_LETTER = /[\p{Lu}#$&+<=>^~]/u

/** How many letters wide a text is drawn: a CJK letter or an emoji is two. */
function letters (text) {
  let count = 0
  for (const letter of text) count += WIDE_LETTER.test(letter) ? 2 : 1
  return count
}

/** About the widest a letter of a word is drawn, in points. */
function wordLetter (letter) {
  return THIN_LETTER.test(letter) ? 5.3 : BROAD_LETTER.test(letter) ? 14.1 : CAPITAL_LETTER.test(letter) ? 10.8 : 8.9
}

/**
 * How wide a cell's text is drawn, in points: its marks do not show, code
 * and bold are wider, and no word breaks in two.
 */
function cellWidth (cell, heavy = false) {
  let code = 0
  const words = String(cell ?? '')
    .replace(CODE_SPAN, (_, inner) => { code += letters(inner); return '' })
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  let width = code * CODE_LETTER
  let longest = 0
  let word = 0
  const add = (text, bold) => {
    const scale = bold ? HEAVY : 1
    for (const letter of text.replace(/~~|[*_`\\]/g, '')) {
      const wide = WIDE_LETTER.test(letter)
      width += (wide ? 2 : 1) * CELL_LETTER * scale
      if (wide || /\s/.test(letter)) {
        word = 0
      } else {
        word += wordLetter(letter) * scale
        longest = Math.max(longest, word)
      }
    }
  }
  let at = 0
  for (const strong of words.matchAll(STRONG_SPAN)) {
    add(words.slice(at, strong.index), heavy)
    add(strong[1] ?? strong[2], true)
    at = strong.index + strong[0].length
  }
  add(words.slice(at), heavy)
  return Math.max(width, longest)
}

/**
 * The width of each column of a table, in points, for its head and rows as
 * parseBlocks gives them. The head is drawn bold.
 */
export function tableColumnWidths (head, rows) {
  const all = [Array.isArray(head) ? head : [], ...(Array.isArray(rows) ? rows : [])]
  return all[0].map((_, column) => {
    let width = 0
    all.forEach((row, at) => { width = Math.max(width, cellWidth(row?.[column], at === 0)) })
    return Math.min(CELL_MAX, Math.max(CELL_MIN, Math.ceil(width) + CELL_PADDING))
  })
}
