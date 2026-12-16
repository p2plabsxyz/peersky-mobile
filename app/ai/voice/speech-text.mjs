// Voice mode's words, on the app's side: an answer cut into sentences as it
// streams so the first one is spoken soon, what to leave out of it when it
// is read aloud (code, links, Markdown marks), numbers as English words, the
// language to read it in, and what counts as words heard. As PeerSky Desktop
// does it (src/pages/p2p/ai-chat/voice.js, src/llm/voice/text.js). No React
// Native here, so tests run it as it is (test/platform/ai-voice.test.mjs).

import { splitThink } from '../thinking.mjs'

export const RATE = 16000

/** A 16 kHz mono 16-bit WAV file of ms of silence, as bytes. */
export function silentWav (ms) {
  const samples = Math.max(0, Math.min(RATE * 30, Math.round(RATE * (Number(ms) || 0) / 1000)))
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const text = (at, s) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i) }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples * 2, true)
  return bytes
}

// Where a sentence ends: after . ! ? and their wide forms, at a line end.
const END = /([.!?。！？](?:["'”’)\]]*)(?=\s)|[。！？]|\n+)/g
// The phone makes each piece of speech whole before any of it plays: 0.5 s
// for 57 characters and 1 s for 110 on a Mac's CPU (Supertonic 3, 4
// threads), two to three times that on a phone, while the piece then lasts
// 4 and 7 s. So the first piece is short: it goes out at its first comma
// once it has 20 characters, as soon as the comma comes, and a long first
// sentence with no comma goes out before an "and", "but" or "which" once it
// has 40. The rest goes a sentence at a time, each made while the one
// before it plays.
const FIRST_COMMA_AT = 20
const FIRST_SPLIT_FROM = 90
const FIRST_SPLIT_AT = 40
const FIRST_SPLIT = /\s(?=(?:and|but|or|so|which|because|while|with|that|when|where)\s)/gi
const MAX_SENTENCE = 300
// Links and addresses, where a piece is never cut: cut inside one, the voice
// read the rest of an address letter by letter, or a link's brackets. A link
// still coming at the end runs to the end.
const LINKS = /!?\[[^\]\n]{0,200}\]\([^)\s]{0,2048}\)|!?\[[^\]\n]{0,200}(?:\](?:\([^)\s]{0,2048})?)?$|\b(?:https?|hyper|ipfs|ipns|peersky|file):\/\/\S+|\bwww\.\S+/gi

// Where each link or address runs in text, as [start, end].
function linkSpans (text) {
  return Array.from(text.matchAll(LINKS), (m) => [m.index, m.index + m[0].length])
}

/**
 * Text that streams in, given back a sentence at a time as each one ends.
 * push(text) returns the sentences that ended; flush() what is left.
 * Code blocks are skipped: they are read badly and mean nothing aloud.
 */
export class SentenceFeed {
  constructor () {
    this.buffer = ''
    this.sent = 0
    this.inCode = false
  }

  push (text) {
    this.buffer += String(text ?? '')
    return this.take(false)
  }

  flush () {
    return this.take(true)
  }

  take (all) {
    const out = []
    for (;;) {
      const fence = this.buffer.indexOf('```')
      if (this.inCode) {
        if (fence === -1) {
          if (all) this.buffer = ''
          break
        }
        this.buffer = this.buffer.slice(fence + 3).replace(/^[^\n]*\n?/, '')
        this.inCode = false
        continue
      }
      const before = fence === -1 ? this.buffer : this.buffer.slice(0, fence)
      // One at the end may still be coming: nothing is cut at its end yet.
      const links = linkSpans(before)
      const inLink = (at) => links.find(([start, end]) => at > start && (at < end || end === before.length))
      END.lastIndex = 0
      let m = END.exec(before)
      while (m && inLink(m.index + m[0].length)) m = END.exec(before)
      let cut = m ? m.index + m[0].length : -1
      if (this.sent === 0) {
        let comma = before.indexOf(', ', FIRST_COMMA_AT - 1)
        while (comma !== -1 && inLink(comma + 1)) comma = before.indexOf(', ', comma + 1)
        if (comma !== -1 && (cut === -1 || comma + 1 < cut)) cut = comma + 1
        if (cut === -1 && before.length >= FIRST_SPLIT_FROM) {
          FIRST_SPLIT.lastIndex = FIRST_SPLIT_AT
          let word = FIRST_SPLIT.exec(before)
          while (word && inLink(word.index)) word = FIRST_SPLIT.exec(before)
          if (word && word.index < FIRST_SPLIT_FROM) cut = word.index
        }
      }
      if (cut === -1 && before.length >= MAX_SENTENCE) {
        const space = before.lastIndexOf(' ', MAX_SENTENCE)
        cut = space > 40 ? space : MAX_SENTENCE
        // Before the link, or after it once it has ended.
        const link = inLink(cut)
        if (link) cut = link[0] > 0 ? link[0] : link[1] < before.length ? link[1] : -1
      }
      if (cut === -1 && fence !== -1) cut = fence
      if (cut === -1) {
        if (all && before.trim()) {
          if (/[\p{L}\p{N}]/u.test(before)) out.push(before.trim())
          this.buffer = ''
        }
        break
      }
      const sentence = before.slice(0, cut).trim()
      this.buffer = this.buffer.slice(cut)
      if (fence !== -1 && cut === fence) {
        this.buffer = this.buffer.slice(3)
        this.inCode = true
      }
      if (sentence && /[\p{L}\p{N}]/u.test(sentence)) {
        out.push(sentence)
        this.sent++
      }
    }
    return out
  }
}

/**
 * The language to read text in, by its script: the voice speaks a
 * language PeerSky names, and most text in Latin script here is English.
 * `heard`, when given, is the language the person spoke.
 */
export function speechLang (text, heard = '') {
  const s = String(text ?? '').slice(0, 400)
  if (/[ऀ-ॿ]/.test(s)) return 'hi'
  if (/[가-힯]/.test(s)) return 'ko'
  if (/[぀-ヿ]/.test(s)) return 'ja'
  if (/[؀-ۿ]/.test(s)) return 'ar'
  if (/[Ͱ-Ͽ]/.test(s)) return 'el'
  if (/[Ѐ-ӿ]/.test(s)) return /[іїєґ]/i.test(s) ? 'uk' : 'ru'
  return typeof heard === 'string' && /^[a-z]{2}$/.test(heard) && SUPERTONIC_LANGUAGES.has(heard) ? heard : 'en'
}

// The languages Supertonic 3 reads from plain text.
export const SUPERTONIC_LANGUAGES = new Set([
  'en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu',
  'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi'
])

/** Text worth sending: words, not a cough written down as "(cough)". */
export function heardWords (text) {
  const s = String(text ?? '').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ').replace(/\s+/g, ' ').trim()
  return /[\p{L}\p{N}]/u.test(s) && s.length >= 2 ? s : ''
}

// Whisper's slips, never what a person said: as someone started to talk,
// voice mode showed "XXXXAAAAAAAAACAXAXAX" or "Draw a picture of a picture
// of a picture of ..." for a moment. One letter five times running, or two
// to four of them four times; the same words four times running (one
// word, five times); in writing with no spaces, the same few characters
// four times running; or more than anyone says in the time. A word said
// twice or three times ("one plus one plus one plus one") is no slip.
const LETTER_RUN = /(\p{L})\1{4,}|(\p{L}{2,4})\2{3,}/u
// Scripts written with no spaces between words.
const NO_SPACE_LETTER = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}]'
const NO_SPACES = new RegExp(NO_SPACE_LETTER, 'u')
const CHARACTER_LOOP = new RegExp(`(${NO_SPACE_LETTER}[^\\s\\p{P}\\p{N}]{1,11}?)\\1{3,}`, 'u')
// Letters a second, spaces left out: fast speech is about 15.
const MOST_PER_SECOND = 25
const LONGEST_LOOP = 12

const plainWord = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')

// The first place the same words come over and over: where, how many words, how many times.
function wordLoop (words) {
  const plain = words.map(plainWord)
  for (let size = 1; size <= LONGEST_LOOP; size++) {
    const need = size === 1 ? 5 : 4
    for (let at = 0; at + size * need <= plain.length; at++) {
      // Words, not numbers or signs: "1 + 1 + 1 + 1" is a question.
      if (!plain.slice(at, at + size).some((word) => /\p{L}/u.test(word))) continue
      let times = 1
      while (at + (times + 1) * size <= plain.length && plain.slice(at + times * size, at + (times + 1) * size).join(' ') === plain.slice(at, at + size).join(' ')) times++
      if (times >= need) return { at, size, times }
    }
  }
  return null
}

/** Whether text Whisper wrote is one of its slips. seconds: how much audio it came from, if known. */
export function speechSlip (text, seconds = 0) {
  const s = String(text ?? '').trim()
  if (!s) return false
  if (LETTER_RUN.test(s) || CHARACTER_LOOP.test(s.replace(/\s+/g, ''))) return true
  if (wordLoop(s.split(/\s+/))) return true
  const length = Number(seconds) > 0 ? s.replace(/\s+/g, '').length : 0
  return length > MOST_PER_SECOND * Number(seconds) + 20
}

/**
 * What was said in full, without Whisper's slips: words said over and over
 * once, and no letter runs (the word they are in goes; in writing with no
 * spaces, the run alone).
 */
export function withoutSlips (text) {
  let words = String(text ?? '').split(/\s+/).filter(Boolean)
    .map((word) => (LETTER_RUN.test(word) && NO_SPACES.test(word) ? word.replace(new RegExp(LETTER_RUN.source, 'gu'), (run, one, few) => one || few) : word))
    .filter((word) => word && !LETTER_RUN.test(word))
  for (let loop = wordLoop(words); loop; loop = wordLoop(words)) {
    words = [...words.slice(0, loop.at + loop.size), ...words.slice(loop.at + loop.size * loop.times)]
  }
  return words.map((word) => word.replace(new RegExp(CHARACTER_LOOP.source, 'gu'), '$1')).join(' ')
}

// An address with no scheme: "www.example.com", "example.com/notebooks".
const BARE_ADDRESS = /^[("'“‘[]*(?:www\.|(?:[a-z0-9-]+\.)+[a-z]{2,}\/)/i

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}|\u{200D}/gu

/**
 * An AI answer as it should be read out: no reasoning, code, addresses or
 * Markdown marks. A model's thinking is never said, whichever way it came:
 * between its tags, still open, or before a closing tag that nothing opened
 * (DeepSeek R1, whose prompt opens the block).
 */
export function cleanForSpeech (text) {
  return splitThink(String(text || '')).answer
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>\n]{1,200}>/g, ' ')
    // An address is shown, never read out: with or without its scheme.
    .replace(/\b(?:https?|hyper|ipfs|ipns|peersky|file):\/\/\S+/gi, '')
    .replace(/\S+/g, (word) => BARE_ADDRESS.test(word) ? '' : word)
    // A web answer's [n] marks, and what is left of "(Source: [2], [3])".
    .replace(/\[\d{1,3}\]/g, '')
    .replace(/\(\s*(?:sources?|see)?\s*:?[\s,;]*\)/gi, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, '$1.')
    .replace(/^\s*[-*+•]\s+/gm, '')
    .replace(/^\s*\d{1,3}[.)]\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, '')
    .replace(/\s*\|\s*/g, ', ')
    .replace(/(\*\*|__|\*|_|~~)(\S(?:[^*_~\n]*?\S)?)\1/g, '$2')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(EMOJI, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ +([.,;:!?])/g, '$1')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']]
const ORDINAL = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' }

function below1000 (n) {
  const words = []
  if (n >= 100) {
    words.push(ONES[Math.floor(n / 100)], 'hundred')
    n %= 100
  }
  if (n >= 20) words.push(TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : ''))
  else if (n > 0 || words.length === 0) words.push(ONES[n])
  return words.join(' ')
}

export function numberToWords (n) {
  if (!Number.isFinite(n)) return ''
  if (n < 0) return 'minus ' + numberToWords(-n)
  n = Math.floor(n)
  if (n >= 1e15) return String(n).split('').map((d) => ONES[d]).join(' ')
  if (n < 1000) return below1000(n)
  const words = []
  for (const [size, name] of SCALES) {
    if (n >= size) {
      words.push(below1000(Math.floor(n / size)), name)
      n %= size
    }
  }
  if (n > 0) words.push(below1000(n))
  return words.join(' ')
}

function ordinalWords (n) {
  return numberToWords(n).replace(/([a-z]+)$/, (last) => {
    if (ORDINAL[last]) return ORDINAL[last]
    if (last.endsWith('y')) return last.slice(0, -1) + 'ieth'
    return last + 'th'
  })
}

function yearWords (n) {
  if (n % 1000 < 10 && n < 2010) return numberToWords(n)
  const high = Math.floor(n / 100)
  const low = n % 100
  return numberToWords(high) + ' ' + (low === 0 ? 'hundred' : low < 10 ? 'oh ' + ONES[low] : numberToWords(low))
}

function decimalWords (int, frac) {
  return numberToWords(Number(int)) + (frac ? ' point ' + frac.split('').map((d) => ONES[d]).join(' ') : '')
}

const CURRENCY = { $: ['dollar', 'dollars', 'cent', 'cents'], '€': ['euro', 'euros', 'cent', 'cents'], '£': ['pound', 'pounds', 'penny', 'pence'], '₹': ['rupee', 'rupees', 'paisa', 'paise'] }

/** Numbers, money, percentages, ordinals and times in English words, for a voice that would skip digits. */
export function expandEnglishNumbers (text) {
  return String(text || '')
    .replace(/([$€£₹])\s?(\d[\d,]*)(?:\.(\d{1,2}))?\b/g, (_, sign, int, cents) => {
      const [one, many, cent, centsWord] = CURRENCY[sign]
      const whole = Number(int.replace(/,/g, ''))
      let out = `${numberToWords(whole)} ${whole === 1 ? one : many}`
      const c = cents ? Number(cents.padEnd(2, '0')) : 0
      if (c) out += ` and ${numberToWords(c)} ${c === 1 ? cent : centsWord}`
      return out
    })
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h, m) => `${numberToWords(Number(h))} ${m === '00' ? "o'clock" : Number(m) < 10 ? 'oh ' + ONES[Number(m)] : numberToWords(Number(m))}`)
    .replace(/\b(\d[\d,]*)(st|nd|rd|th)\b/gi, (_, n) => ordinalWords(Number(n.replace(/,/g, ''))))
    .replace(/(\d[\d,]*(?:\.\d+)?)\s?%/g, (_, n) => `${expandEnglishNumbers(n)} percent`)
    .replace(/\b(1[1-9]\d\d|20\d\d)\b(?![.,]\d)/g, (_, y) => yearWords(Number(y)))
    .replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\b/g, (m) => {
      const [int, frac] = m.replace(/,/g, '').split('.')
      return decimalWords(int, frac)
    })
}

// PeerSky's names as the voice should say them: read as written it said
// "PeerSkii". Only what is spoken: the answer on the screen keeps them.
const SAID_NAMES = [
  [/\bPeerSky\b/gi, 'Peer Sky'],
  [/\bPeerChat\b/gi, 'Peer Chat'],
  [/\bPeerPad\b/gi, 'Peer Pad'],
  [/\bPeerTunes\b/gi, 'Peer Tunes'],
  [/\bP2PMD\b/gi, 'P 2 P M D'],
  [/\bP2P\b/g, 'P 2 P']
]

/** PeerSky's own names written the way the voice says them right. */
export function sayNames (text) {
  let out = String(text || '')
  for (const [name, said] of SAID_NAMES) out = out.replace(name, said)
  return out
}

/** One sentence of an answer as the voice reads it: '' when nothing is left to say. */
export function spokenSentence (sentence, lang) {
  let clean = sayNames(cleanForSpeech(sentence))
  if (lang === 'en') clean = expandEnglishNumbers(clean)
  return /[\p{L}\p{N}]/u.test(clean) ? clean.slice(0, 1000) : ''
}

/** The speech to text model for a phone: base by default, small on a phone with room for it. */
export function recommendedStt (totalMemory) {
  return Number.isFinite(totalMemory) && totalMemory >= 7.5 * 1024 ** 3 ? 'whisper-small' : 'whisper-base'
}

/**
 * Whether speech to text stays loaded between turns. On a phone with less
 * than 6 GB it is let go after each thing said and loaded again for the
 * next (a moment, from a file just read): the model that answers and the
 * voice run while it waits, and together they came near what iOS lets
 * PeerSky have on a 4 GB iPhone.
 */
export function keepSpeechToText (totalMemory) {
  return Number.isFinite(totalMemory) && totalMemory >= 5.5 * 1024 ** 3
}

/**
 * What voice mode needs that is not on this phone yet, from the voice
 * models' status and the build: [] when it can start. Kinds: 'engine' when
 * this build cannot speak, 'stt', 'tts'.
 */
export function missingForVoice ({ packs = [], speech = false } = {}) {
  if (!speech) return ['engine']
  const has = (kind) => packs.some((pack) => pack?.kind === kind && pack.installed === true)
  const missing = []
  if (!has('stt')) missing.push('stt')
  if (!has('tts')) missing.push('tts')
  return missing
}

// The voice PeerSky offers first: Supertonic 3, which the app's voice engine runs.
export const DEFAULT_VOICE_PACK = 'supertonic-3'

/**
 * What to download so voice mode can start, for the voice screen's one
 * button: only what is missing, the speech to text model picked by the
 * phone's memory and the default voice. Voice detection ships with the app
 * and is never part of it.
 * @param {{ packs?: Array<{ id: string, kind: string, name: string, bytes: number, installed: boolean }>, totalMemory?: number }} have
 * @returns {{ missing: Array<'stt'|'tts'>, get: Array<{ id: string, kind: string, name: string, bytes: number }>, bytes: number }}
 */
export function voiceSetupPlan ({ packs = [], totalMemory = 0 } = {}) {
  const missing = missingForVoice({ packs, speech: true })
  const get = []
  const want = { stt: recommendedStt(totalMemory), tts: DEFAULT_VOICE_PACK }
  for (const kind of missing) {
    const pack = packs.find((p) => p?.kind === kind && p.id === want[kind]) || packs.find((p) => p?.kind === kind)
    if (pack) get.push({ id: pack.id, kind, name: pack.name, bytes: pack.bytes })
  }
  return { missing, get, bytes: get.reduce((sum, pack) => sum + (pack.bytes || 0), 0) }
}

/**
 * How far the packs being downloaded are, 0 to 100, and whether any failed
 * or all are here: from the voice status, for the packs in the plan.
 */
export function voiceSetupProgress (packs = [], ids = []) {
  let received = 0
  let total = 0
  let done = 0
  let failed = ''
  let checking = false
  for (const id of ids) {
    const pack = packs.find((p) => p?.id === id)
    if (!pack) continue
    total += pack.bytes || 0
    if (pack.installed) {
      received += pack.bytes || 0
      done++
    } else if (pack.download?.state === 'failed') {
      failed = pack.download.error || 'ERR_FAILED'
    } else if (pack.download) {
      received += Math.min(pack.bytes || 0, pack.download.received || 0)
      if (pack.download.state === 'checking') checking = true
    }
  }
  return {
    percent: total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : 0,
    done: ids.length > 0 && done === ids.length,
    failed,
    checking
  }
}

/** The speech to text pack voice mode uses: the one picked when it is here, else any that is. */
export function sttPackFor (packs = [], chosen = '') {
  const here = packs.filter((pack) => pack?.kind === 'stt' && pack.installed === true)
  return here.find((pack) => pack.id === chosen)?.id || here.find((pack) => pack.id === 'whisper-base')?.id || here[0]?.id || ''
}
