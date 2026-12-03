import { t } from '../i18n/i18n.mjs'
import { PEERCHAT_REPORT_EMAIL } from '../peerchat/report.mjs'

// Report under an AI answer, as the stores ask of apps that make text and
// pictures with AI. There is no server to receive it, so, as in PeerChat,
// it is an email to the people who build PeerSky, which the person reads
// and sends from their own email app. It holds the question, the answer,
// the model and what kind of device made it. No device names and no keys:
// a stranger's device on the public mesh is only said to be one.

export const AI_REPORT_EMAIL = PEERCHAT_REPORT_EMAIL

const MAX_QUESTION = 1000
const MAX_ANSWER = 2000
const MAX_MODEL = 80

// What kind of device made it, in English for whoever reads the report.
const RAN_ON = {
  phone: 'This phone',
  own: 'One of their own devices',
  public: 'A stranger\'s device on the public mesh',
  peersky: 'PeerSky itself, no model',
  unknown: 'Not known'
}

/**
 * What kind of device made an answer, from its route (the Mesh's, as the
 * answer kept it). A saved chat opened again keeps no route: what it
 * stayed on its own devices says (own), and an answer with no model is
 * PeerSky's own words.
 * @param {{ route?: { local?: boolean, public?: boolean } | null, model?: string, own?: boolean, picture?: boolean }} answer
 * @returns {'phone' | 'own' | 'public' | 'peersky' | 'unknown'}
 */
export function aiAnswerRanOn ({ route = null, model = '', own = false, picture = false } = {}) {
  if (route && typeof route === 'object') {
    if (route.public === true) return 'public'
    if (route.local === true) return 'phone'
    return 'own'
  }
  // One of the person's own desktops makes a picture.
  if (picture || own === true) return 'own'
  return model ? 'unknown' : 'peersky'
}

// Cut at max characters, never through an emoji: half of one would make
// the email's link fail to open (encodeURIComponent throws on it).
function cut (text, max) {
  const words = wellFormed(String(text ?? ''))
  if (words.length <= max) return words
  const end = isHigh(words.charCodeAt(max - 1)) ? max - 1 : max
  return `${words.slice(0, end)}…`
}

const isHigh = (code) => code >= 0xd800 && code <= 0xdbff
const isLow = (code) => code >= 0xdc00 && code <= 0xdfff

// Half an emoji already in it, as from a model that wrote one wrong, goes too.
function wellFormed (text) {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (isHigh(code) && isLow(text.charCodeAt(i + 1))) {
      out += text[i] + text[i + 1]
      i++
    } else {
      out += isHigh(code) || isLow(code) ? '\ufffd' : text[i]
    }
  }
  return out
}

/**
 * The email a report of an AI answer writes.
 * @param {object} report
 * @param {string} [report.question] The question it answered.
 * @param {string} [report.answer] Its words.
 * @param {boolean} [report.picture] It is a picture.
 * @param {string} [report.model]
 * @param {'phone' | 'own' | 'public' | 'peersky' | 'unknown'} [report.ranOn]
 * @param {string} [report.version] PeerSky's version.
 * @param {string} [report.platform] ios or android.
 * @param {Date} [report.now]
 */
export function buildAIAnswerReport ({ question = '', answer = '', picture = false, model = '', ranOn = 'unknown', version = '', platform = '', now = new Date() } = {}) {
  const name = cut(String(model ?? '').replace(/\s+/g, ' ').trim(), MAX_MODEL)
  const words = String(answer ?? '').trim()
  // The labels stay in English for whoever reads it. The question under
  // them is for the person writing it.
  const lines = [
    `Model: ${name || 'none'}`,
    `Ran on: ${RAN_ON[ranOn] || RAN_ON.unknown}`,
    `PeerSky: ${[version || 'unknown', platform].filter(Boolean).join(' on ')}`,
    `Reported at: ${now.toISOString()}`,
    '',
    'Question:',
    cut(String(question ?? '').trim(), MAX_QUESTION) || '(none)',
    '',
    'Answer:',
    picture ? (words ? `(a picture) ${cut(words, MAX_ANSWER)}` : '(a picture)') : cut(words, MAX_ANSWER) || '(none)',
    '',
    t('What happened?'),
    '',
    ''
  ]
  const subject = `AI answer report: ${name || 'PeerSky'}`
  const body = lines.join('\n')
  return {
    subject,
    body,
    url: `mailto:${AI_REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }
}
