// Files attached to a question in AI Chat on the phone: what kind each one
// is, its text, and which of them fit what the model reads at once. The
// limits and the way files go with a question are PeerSky Desktop's
// (src/pages/p2p/ai-chat/attachments.js). Pictures go only to a model that
// reads them, on one of the person's own devices: the phone's own models
// read text. No React Native here, so tests run it as it is
// (test/platform/ai-attachments.test.mjs).

import { t } from '../i18n/i18n.mjs'

// Any one file is read only up to this size, so a big one cannot fill memory.
export const MAX_FILE_BYTES = 64 * 1024 * 1024
// Text kept of one file, and of all of them together.
export const MAX_FILE_TEXT = 1000 * 1000
export const MAX_HELD_TEXT = 4 * 1000 * 1000
// The AI mesh reads at most 256 parts of a message, each text at most
// 1,000,000 characters.
export const MAX_PARTS = 256
export const MAX_MESSAGE_TEXT = 960 * 1000
// A request to another device is 4 MB at most; PeerSky keeps room for the
// rest of it (backend/ai/parts.mjs takes 3.5 MB).
export const MAX_REMOTE_BYTES = 3.5 * 1024 * 1024
// Pictures go at most this many pixels on the longer side.
export const PICTURE_SIDE = 1568
export const MIN_PICTURE_SIDE = 448
// A follow-up sends the pictures of earlier questions again, the newest
// this many, as PeerSky Desktop does: at 1024 pixels a photo takes 1,000 to
// 1,400 tokens, so four fit beside a short chat in the 8,192 most models
// here read at once. A follow-up is most often about the last one or two.
export const EARLIER_PICTURES = 4
// The copy of a sent picture kept with the chat for that (ai-chats.mjs):
// this many pixels on its longer side, and this long as a data URL.
export const KEPT_SIDE = 1024
export const MAX_KEPT_CHARS = 256 * 1024
// Files held in the message box at once.
export const MAX_ATTACHMENTS = 10
const MIN_CUT_TOKENS = 256

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'gif', 'webp', 'heic', 'heif', 'bmp', 'avif'])
const TEXT_EXT = new Set([
  'txt', 'text', 'md', 'markdown', 'mdx', 'rst', 'adoc', 'asciidoc', 'org', 'tex', 'bib', 'csv', 'tsv', 'psv',
  'json', 'jsonl', 'ndjson', 'json5', 'jsonc', 'geojson', 'xml', 'xsd', 'xsl', 'rss', 'atom', 'opml', 'plist',
  'html', 'htm', 'xhtml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'config', 'properties', 'env', 'log',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'py', 'pyi', 'rb', 'go', 'rs', 'java', 'kt', 'kts',
  'swift', 'm', 'mm', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'cs', 'fs', 'vb', 'php', 'pl', 'pm',
  'lua', 'r', 'jl', 'scala', 'groovy', 'gradle', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd',
  'sql', 'graphql', 'gql', 'css', 'scss', 'sass', 'less', 'styl', 'vue', 'svelte', 'astro', 'dart', 'ex',
  'exs', 'erl', 'hrl', 'hs', 'elm', 'ml', 'mli', 'clj', 'cljs', 'edn', 'el', 'lisp', 'scm', 'rkt', 'vim',
  'zig', 'nim', 'v', 'sol', 'asm', 's', 'cmake', 'mk', 'nix', 'tf', 'hcl', 'proto', 'thrift', 'srt', 'vtt',
  'diff', 'patch', 'ics', 'vcf', 'gitignore', 'gitattributes', 'editorconfig', 'npmrc', 'dockerfile',
  'makefile', 'lock', 'gemspec', 'podspec', 'cabal', 'sbt', 'pom', 'hbs', 'mustache', 'ejs', 'pug',
  'twig', 'liquid', 'j2', 'jinja', 'tpl', 'textile', 'wiki', 'pod', 'man', 'nfo', 'readme', 'svg'
])

export function extensionOf (name) {
  const base = String(name || '').split(/[\\/]/).pop().toLowerCase()
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return base
  return base.slice(dot + 1)
}

// A file's name as the chat shows it and the model reads it: no line breaks
// or control characters, which could make it look like part of the text.
export function cleanName (name) {
  let clean = ''
  for (const ch of String(name || '')) {
    const c = ch.codePointAt(0)
    clean += c < 32 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 ? ' ' : ch
  }
  clean = clean.replace(/ +/g, ' ').trim()
  return (clean || 'file').slice(0, 200)
}

function startsWith (head, bytes, at = 0) {
  if (head.length < at + bytes.length) return false
  for (let i = 0; i < bytes.length; i++) if (head[at + i] !== bytes[i]) return false
  return true
}

function ascii (head, at, length) {
  let out = ''
  for (let i = at; i < Math.min(head.length, at + length); i++) out += String.fromCharCode(head[i])
  return out
}

/** What the first bytes say a file is, whatever its name: 'image', 'pdf', 'media' or null. */
export function sniff (head) {
  if (!(head instanceof Uint8Array) || head.length === 0) return null
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return 'image'
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image'
  if (ascii(head, 0, 4) === 'GIF8') return 'image'
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') return 'image'
  if (ascii(head, 4, 4) === 'ftyp' && /^(avif|avis|heic|heix|hevc|mif1|msf1)$/.test(ascii(head, 8, 4))) return 'image'
  if (ascii(head, 0, 2) === 'BM' && head.length > 14) return 'image'
  if (ascii(head, 0, Math.min(head.length, 1024)).includes('%PDF-')) return 'pdf'
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04]) || startsWith(head, [0x50, 0x4b, 0x05, 0x06])) return 'media'
  if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'media'
  const media = [
    [0x49, 0x44, 0x33], [0x4f, 0x67, 0x67, 0x53], [0x66, 0x4c, 0x61, 0x43], [0x1a, 0x45, 0xdf, 0xa3],
    [0x1f, 0x8b], [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], [0x52, 0x61, 0x72, 0x21], [0xfd, 0x37, 0x7a, 0x58, 0x5a],
    [0x42, 0x5a, 0x68], [0x28, 0xb5, 0x2f, 0xfd], [0x4d, 0x5a], [0x7f, 0x45, 0x4c, 0x46],
    [0xcf, 0xfa, 0xed, 0xfe], [0xce, 0xfa, 0xed, 0xfe], [0xfe, 0xed, 0xfa, 0xcf], [0xca, 0xfe, 0xba, 0xbe],
    [0x00, 0x61, 0x73, 0x6d], [0x47, 0x47, 0x55, 0x46], [0x77, 0x4f, 0x46, 0x46], [0x77, 0x4f, 0x46, 0x32],
    [0x49, 0x49, 0x2a, 0x00], [0x4d, 0x4d, 0x00, 0x2a]
  ]
  if (media.some((m) => startsWith(head, m))) return 'media'
  if (ascii(head, 0, 4) === 'RIFF') return 'media'
  if (ascii(head, 4, 4) === 'ftyp') return 'media'
  if (ascii(head, 0, 15) === 'SQLite format 3') return 'media'
  return null
}

// UTF-8 strictly: null at the first byte that is not.
function utf8 (bytes, partial) {
  let out = ''
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  const parts = []
  while (i < bytes.length) {
    const b = bytes[i]
    let cp
    let n
    if (b < 0x80) {
      cp = b
      n = 1
    } else if (b >= 0xc2 && b < 0xe0) {
      cp = b & 0x1f
      n = 2
    } else if (b >= 0xe0 && b < 0xf0) {
      cp = b & 0x0f
      n = 3
    } else if (b >= 0xf0 && b < 0xf5) {
      cp = b & 0x07
      n = 4
    } else {
      return null
    }
    if (i + n > bytes.length) {
      if (partial) break
      return null
    }
    for (let k = 1; k < n; k++) {
      const c = bytes[i + k]
      if ((c & 0xc0) !== 0x80) return null
      cp = (cp << 6) | (c & 0x3f)
    }
    if ((n === 3 && (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff))) || (n === 4 && (cp < 0x10000 || cp > 0x10ffff))) return null
    out += String.fromCodePoint(cp)
    if (out.length > 8192) {
      parts.push(out)
      out = ''
    }
    i += n
  }
  parts.push(out)
  return parts.join('')
}

function utf16 (bytes, le) {
  const parts = []
  let out = ''
  for (let i = 2; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode(le ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1])
    if (out.length > 8192) {
      parts.push(out)
      out = ''
    }
  }
  parts.push(out)
  return parts.join('')
}

// Windows-1252's 0x80 to 0x9f; the rest is Latin-1.
const CP1252 = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178]

function cp1252 (bytes) {
  const parts = []
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    out += String.fromCharCode(b >= 0x80 && b < 0xa0 ? CP1252[b - 0x80] : b)
    if (out.length > 8192) {
      parts.push(out)
      out = ''
    }
  }
  parts.push(out)
  return parts.join('')
}

// Control characters that text files do not have; tab, line breaks, form
// feed and escape (in logs) aside.
function controlShare (text) {
  if (!text) return 0
  let bad = 0
  const n = Math.min(text.length, 65536)
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i)
    if (c === 0) return 1
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27) || c === 0xfffd) bad++
  }
  return bad / n
}

/**
 * Bytes as text: UTF-8 (with or without its mark), UTF-16 with its mark, or
 * for a file named as text, Windows-1252. null when they are not text.
 */
export function decodeText (bytes, { partial = false, known = false } = {}) {
  if (!(bytes instanceof Uint8Array)) return null
  let text
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) {
    text = utf16(bytes, bytes[0] === 0xff)
  } else {
    text = utf8(bytes, partial)
    if (text === null) {
      if (!known) return null
      text = cp1252(bytes)
    }
  }
  return controlShare(text) > 0.01 ? null : text
}

/**
 * What a file is to AI Chat, from its name and first bytes: 'image', 'pdf',
 * 'text' or 'unsupported' with a reason ('too-big', 'empty').
 */
export function fileKind (file, head) {
  const ext = extensionOf(file?.name)
  const type = String(file?.type || '').toLowerCase()
  if (Number(file?.size) > MAX_FILE_BYTES) return { kind: 'unsupported', reason: 'too-big' }
  if (Number(file?.size) === 0) return { kind: 'unsupported', reason: 'empty' }
  const sniffed = sniff(head)
  if (sniffed === 'pdf') return { kind: 'pdf' }
  if (sniffed === 'image') return { kind: 'image' }
  if (sniffed === 'media') return { kind: 'unsupported' }
  const text = decodeText(head, { partial: true, known: TEXT_EXT.has(ext) || type.startsWith('text/') })
  if (text === null) return IMAGE_EXT.has(ext) || type.startsWith('image/') ? { kind: 'image' } : { kind: 'unsupported' }
  return { kind: 'text' }
}

// Tokens a text takes, on the high side.
export function textTokens (text) {
  return Math.ceil(utf8Length(text) / 3.5)
}

export function utf8Length (text) {
  const s = String(text || '')
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4
      i++
    } else n += 3
  }
  return n
}

export function pictureTokens (width, height) {
  const w = Math.max(1, Number(width) || 1)
  const h = Math.max(1, Number(height) || 1)
  return Math.max(576, Math.ceil(w / 28) * Math.ceil(h / 28)) + 16
}

// What a picture takes in a question, as planFiles counts it: its tokens at
// this size, and its name in the list of pictures.
function pictureNeed (item, width = item.width, height = item.height) {
  return pictureTokens(width, height) + textTokens(cleanName(item.name)) + 2
}

// A picture's size once its longer side is at most `side`.
export function scaledSize (width, height, side = PICTURE_SIDE) {
  const scale = Math.min(1, side / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// A file's text as the model reads it, named, and marked when cut short.
export function fileBlock (name, text, cut = false) {
  const title = cleanName(name)
  return `--- File: ${title}${cut ? ' (cut short)' : ''} ---\n${text}\n--- End of ${title} ---`
}

// Text cut to about this many tokens, at a line end when there is one near.
export function cutText (text, tokens) {
  const s = String(text || '')
  let end = Math.min(s.length, Math.floor(tokens * 3.5))
  while (end > 0 && textTokens(s.slice(0, end)) > tokens) end = Math.floor(end * 0.9)
  const line = s.lastIndexOf('\n', end)
  if (line > end * 0.8) end = line
  const c = s.charCodeAt(end - 1)
  if (c >= 0xd800 && c <= 0xdbff) end--
  return s.slice(0, end)
}

/** The budget files have, after the conversation and room for the answer. */
export function budgetFor ({ contextTokens = 8192, usedTokens = 0, usedBytes = 0 } = {}) {
  const context = Number.isInteger(contextTokens) && contextTokens >= 512 ? contextTokens : 8192
  const answer = Math.min(2048, Math.floor(context / 4))
  const tokens = Math.floor((context - answer) * 0.9) - usedTokens
  const bytes = MAX_REMOTE_BYTES - usedBytes
  return { tokens: Math.max(0, tokens), bytes: Math.max(0, bytes), parts: MAX_PARTS - 1, text: MAX_MESSAGE_TEXT }
}

/**
 * Which files go with a question, within the budget: the smallest first,
 * then a text file that did not fit whole goes in part when enough room is
 * left for it to be worth reading. What goes keeps the order it was
 * attached in. { take, cut, left, rest, went }: rest is the budget left,
 * for earlier pictures; went says of each item whether it goes.
 */
export function planFiles (items, budget) {
  let { tokens, bytes, parts, text: chars } = budget
  const cost = items.map((item) => {
    if (item.kind === 'image') return { tokens: pictureNeed(item), bytes: String(item.dataUrl || '').length + utf8Length(cleanName(item.name)) + 64, chars: cleanName(item.name).length + 2, parts: 1 }
    const block = fileBlock(item.name, item.text || '', item.cut === true)
    return { tokens: textTokens(block) + 4, bytes: Math.ceil(utf8Length(block) * 1.1) + 16, chars: block.length + 2, parts: 0 }
  })
  const chosen = new Map()
  const cut = []
  const bySize = items.map((_, i) => i).sort((a, b) => cost[a].tokens - cost[b].tokens || a - b)
  for (const i of bySize) {
    const c = cost[i]
    if (c.tokens > tokens || c.bytes > bytes || c.chars > chars || c.parts > parts) continue
    chosen.set(i, items[i])
    if (items[i].cut === true) cut.push(items[i].name)
    tokens -= c.tokens
    bytes -= c.bytes
    chars -= c.chars
    parts -= c.parts
  }
  for (const [i, item] of items.entries()) {
    if (chosen.has(i) || item.kind === 'image') continue
    const room = Math.min(tokens - 32, Math.floor(bytes / 4.4) - 32, Math.floor((chars - 200) / 3.5))
    if (room < MIN_CUT_TOKENS) break
    const shorter = cutText(item.text || '', room - textTokens(fileBlock(item.name, '', true)))
    if (!shorter.trim()) continue
    const block = fileBlock(item.name, shorter, true)
    chosen.set(i, { ...item, text: shorter, cut: true })
    cut.push(item.name)
    tokens -= textTokens(block) + 4
    bytes -= Math.ceil(utf8Length(block) * 1.1) + 16
    chars -= block.length + 2
  }
  const take = []
  const left = []
  for (const [i, item] of items.entries()) {
    if (chosen.has(i)) take.push(chosen.get(i))
    else left.push(item.name)
  }
  return { take, cut, left, rest: { tokens: Math.max(0, tokens), bytes: Math.max(0, bytes), parts, text: Math.max(0, chars) }, went: items.map((_, i) => chosen.has(i)) }
}

// A picture's next smaller copy: the one kept for follow-ups (KEPT_SIDE),
// then the small one shown (THUMB_SIDE). null past those, or for a file.
export function smallerCopy (item) {
  if (item?.kind !== 'image') return null
  for (const [url, side] of [[item.keep, KEPT_SIDE], [item.thumb, THUMB_SIDE]]) {
    if (!url || url === item.dataUrl) continue
    return { ...item, ...scaledSize(item.width, item.height, side), dataUrl: url, keep: '', thumb: side === KEPT_SIDE ? item.thumb || '' : '' }
  }
  return null
}

/**
 * planFiles, with a picture that does not fit tried again as its smaller
 * copies before it is left out, as the desktop draws one smaller.
 */
export function planSmaller (items, budget) {
  let list = items
  for (;;) {
    const plan = planFiles(list, budget)
    const next = list.map((item, i) => (plan.went[i] ? item : smallerCopy(item) || item))
    if (next.every((item, i) => item === list[i])) return plan
    list = next
  }
}

/**
 * The room pictures keep before the chat's oldest turns, as on the
 * desktop: the question's own at their size (at most PICTURE_SIDE), the
 * earlier ones that go again at the size kept (KEPT_SIDE), together at
 * most half of what the model reads at once. A long chat used to leave
 * them none.
 * @param {{ now?: Array<{ name?: string, width?: number, height?: number }>, earlier?: Array<{ name?: string, width?: number, height?: number }> }} [pictures]
 * @param {number} [contextTokens]
 */
export function pictureRoom ({ now = [], earlier = [] } = {}, contextTokens) {
  const room = (side) => (n, p) => {
    const size = scaledSize(p.width, p.height, side)
    return n + pictureNeed(p, size.width, size.height)
  }
  const want = earlier.reduce(room(KEPT_SIDE), now.reduce(room(PICTURE_SIDE), 0))
  return Math.min(want, Math.floor(budgetFor({ contextTokens }).tokens / 2))
}

/**
 * A question's content with its files: text alone, or with pictures a list
 * of parts, the text first. note: a word on files the model cannot see,
 * first (unseenNote).
 */
export function messageContent (prompt, items = [], note = '') {
  const texts = items.filter((i) => i.kind !== 'image').map((i) => fileBlock(i.name, i.text || '', i.cut === true))
  const pictures = items.filter((i) => i.kind === 'image')
  const names = pictures.length ? `Pictures, in the order they come: ${pictures.map((p) => cleanName(p.name)).join('; ')}` : ''
  const words = String(prompt || '')
  const question = words || (pictures.length && !texts.length ? (pictures.length === 1 ? 'What is in this picture?' : 'What is in these pictures?') : '')
  const text = [note, ...texts, names, question].filter(Boolean).join('\n\n')
  if (!pictures.length) return text
  return [{ type: 'text', text }, ...pictures.map((p) => ({ type: 'image_url', image_url: { url: p.dataUrl } }))]
}

/**
 * The pictures of earlier questions that go again with a follow-up: the
 * newest EARLIER_PICTURES, the latest question's first, each question's in
 * the order attached. questions: each earlier question's files as the chat
 * keeps them (cleanAttached), the oldest first. A Set of the files picked.
 */
export function picturesAgain (questions, count = EARLIER_PICTURES) {
  const picked = new Set()
  for (const files of [...questions].reverse()) {
    for (const f of files || []) {
      if (picked.size >= count) return picked
      if (f?.kind === 'image') picked.add(f)
    }
  }
  return picked
}

/**
 * What the model is told of attached files it cannot see with a question,
 * first in the question's text, so its answer says so in plain words when
 * it matters, as PeerSky Desktop tells it: this question's files that did
 * not fit beside the chat ('room'), and earlier ones not sent again, which
 * it knows only from what it said of them. A model that reads no pictures
 * gets none: the phone says so before asking. Worded as a 4B model
 * follows it best. '' for none.
 * @param {{ now?: Array<{ name: string, why: 'room'|'pictures' }>, earlier?: Array<{ name: string }> }} files
 */
export function unseenNote ({ now = [], earlier = [] } = {}) {
  const lines = []
  let count = 0
  for (const [why, reason] of [['room', (many) => `${many ? 'they' : 'it'} did not fit with the rest of this chat`], ['pictures', () => 'this model reads no pictures']]) {
    const names = [...new Set(now.filter((f) => f.why === why).map((f) => cleanName(f.name)))]
    if (!names.length) continue
    lines.push(`You cannot see ${nameList(names)}: ${reason(names.length > 1)}.`)
    count += names.length
  }
  const before = [...new Set(earlier.map((f) => cleanName(f.name)))]
  if (before.length) {
    lines.push(`You cannot see ${nameList(before)} now, only what you said of ${before.length > 1 ? 'them' : 'it'} before.`)
    count += before.length
  }
  return lines.length ? `[${lines.join(' ')} If the question needs more of ${count > 1 ? 'them' : 'it'}, say so plainly.]` : ''
}

/** Names in a short line: "a.pdf", "a.pdf and b.png", "a.pdf, b.png and 3 more". */
export function nameList (names, most = 3) {
  const list = names.map(cleanName)
  if (list.length <= 1) return list[0] || ''
  if (list.length <= most) return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]
  return list.slice(0, most).join(', ') + ` and ${list.length - most} more`
}

/**
 * Whether a question with pictures can go, and why not: '' when it can,
 * 'model' when the model picked does not read pictures, 'none' when no
 * model on the person's devices does. vision: the ids of the models that
 * read pictures; modelId: the one picked, or '' for Automatic.
 */
export function pictureRefusal (vision, modelId) {
  const ids = new Set((vision || []).map((m) => (typeof m === 'string' ? m : m?.id)).filter(Boolean))
  if (modelId) return ids.has(modelId) ? '' : 'model'
  return ids.size > 0 ? '' : 'none'
}

// --- What the chat shows of a question's files, and keeps ---

// A picture's small copy, made on the phone and kept with the chat: this
// many pixels on its longer side at most, and this long as a data URL.
export const THUMB_SIDE = 320
export const MAX_THUMB_CHARS = 64 * 1024
// What the bigger view shows of a file's text.
export const MAX_VIEW_TEXT = 30 * 1000
export const THUMB_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/
// A picture's id, as attachments-read.ts makes it: its copy is kept by it.
export const PICTURE_ID = /^[a-z0-9-]{4,40}$/

/** "12 KB", "148 MB", "1.2 GB", '' for no size. */
export function sizeText (bytes) {
  const n = Number(bytes)
  if (!(n > 0)) return ''
  if (n >= 1024 ** 3) return t('{size} GB', { size: (n / 1024 ** 3).toFixed(1) })
  if (n < 1024 ** 2) return t('{size} KB', { size: Math.max(1, Math.round(n / 1024)) })
  return t('{size} MB', { size: Math.round(n / 1024 ** 2) })
}

/** What a file is, in a word: its extension in capitals ("PDF", "DOCX"). */
export function typeText (name, kind) {
  const ext = extensionOf(name)
  if (/^[a-z0-9]{1,5}$/.test(ext) && ext !== String(name || '').toLowerCase()) return ext.toUpperCase()
  return kind === 'image' ? t('Picture') : t('File')
}

/**
 * The files a question went with, as the chat shows and keeps them: name,
 * kind, size, a PDF's pages, a picture's small copy made on the phone and
 * the id its copy for follow-ups is kept by (ai-chats.mjs). Anything else is
 * left out, so a kept chat can never point a picture elsewhere.
 */
export function cleanAttached (list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_ATTACHMENTS).flatMap((f) => {
    if (!f || typeof f.name !== 'string') return []
    const out = { name: cleanName(f.name), kind: f.kind === 'image' ? 'image' : 'text' }
    if (Number.isSafeInteger(f.size) && f.size > 0) out.size = f.size
    if (Number.isSafeInteger(f.pages) && f.pages > 0) out.pages = f.pages
    if (typeof f.thumb === 'string' && f.thumb.length <= MAX_THUMB_CHARS && THUMB_URL.test(f.thumb)) out.thumb = f.thumb
    if (out.kind === 'image' && typeof f.id === 'string' && PICTURE_ID.test(f.id)) out.id = f.id
    return [out]
  })
}

/**
 * Messages with their pictures' small copies within `max` all together, the
 * newest kept: older ones keep their name and size. used: what they take.
 */
export function withThumbsWithin (messages, max) {
  let used = 0
  let out = messages
  for (let i = messages.length - 1; i >= 0; i--) {
    const files = messages[i]?.files
    if (!Array.isArray(files) || !files.some((f) => f?.thumb)) continue
    const kept = files.map((f) => {
      if (!f?.thumb) return f
      used += f.thumb.length
      if (used <= max) return f
      const { thumb, ...rest } = f
      return rest
    })
    if (kept.every((f, n) => f === files[n])) continue
    if (out === messages) out = [...messages]
    out[i] = { ...messages[i], files: kept }
  }
  return { messages: out, used: Math.min(used, max) }
}
