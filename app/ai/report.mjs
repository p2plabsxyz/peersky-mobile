import { t } from '../i18n/i18n.mjs'
import { cutText as cut, PEERCHAT_REPORT_EMAIL } from '../peerchat/report.mjs'

// Report under an AI answer, and for what Local AI wrote in P2PMD, as the
// stores ask of apps that make text and pictures with AI. There is no
// server to receive it, so, as in PeerChat, it is an email to the people
// who build PeerSky, which the person reads and sends from their own email
// app. It holds the question, the answer, the model and what kind of
// device made it. No device names and no keys: a stranger's device on the
// public mesh is only said to be one.

export const AI_REPORT_EMAIL = PEERCHAT_REPORT_EMAIL

const MAX_QUESTION = 1000
const MAX_ANSWER = 2000
const MAX_MODEL = 80

// What kind of device made it, in English for whoever reads the report. An
// iPad or an Android tablet is this device (device), never a phone.
const RAN_ON = {
  phone: 'This phone',
  device: 'This device',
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
 * @param {boolean} [report.tablet] Reported on an iPad or an Android tablet.
 * @param {Date} [report.now]
 */
export function buildAIAnswerReport ({ question = '', answer = '', picture = false, model = '', ranOn = 'unknown', version = '', platform = '', tablet = false, now = new Date() } = {}) {
  const name = cut(String(model ?? '').replace(/\s+/g, ' ').trim(), MAX_MODEL)
  const words = String(answer ?? '').trim()
  return reportEmail(`AI answer report: ${name || 'PeerSky'}`, [
    `Model: ${name || 'none'}`,
    `Ran on: ${ranOn === 'phone' && tablet === true ? RAN_ON.device : RAN_ON[ranOn] || RAN_ON.unknown}`,
    `PeerSky: ${[version || 'unknown', platform].filter(Boolean).join(' on ')}`,
    `Reported at: ${now.toISOString()}`,
    '',
    'Question:',
    cut(String(question ?? '').trim(), MAX_QUESTION) || '(none)',
    '',
    'Answer:',
    picture ? (words ? `(a picture) ${cut(words, MAX_ANSWER)}` : '(a picture)') : cut(words, MAX_ANSWER) || '(none)'
  ])
}

/**
 * The email a report of what Local AI wrote in P2PMD writes: the prompt and
 * the text, an answer or what went into the note, cut as an answer's are.
 * The note's page knows no model, and its runs stay on the person's own
 * devices (startPageChat, private), so that is where it ran.
 * @param {object} report
 * @param {string} [report.prompt]
 * @param {string} [report.text] What it wrote.
 * @param {string} [report.version] PeerSky's version.
 * @param {string} [report.platform] ios or android.
 * @param {Date} [report.now]
 */
export function buildNoteAIReport ({ prompt = '', text = '', version = '', platform = '', now = new Date() } = {}) {
  return reportEmail('AI answer report: Local AI in P2PMD', [
    'App: Local AI in P2PMD',
    `Ran on: ${RAN_ON.own}`,
    `PeerSky: ${[version || 'unknown', platform].filter(Boolean).join(' on ')}`,
    `Reported at: ${now.toISOString()}`,
    '',
    'Prompt:',
    cut(String(prompt ?? '').trim(), MAX_QUESTION) || '(none)',
    '',
    'What it wrote:',
    cut(String(text ?? '').trim(), MAX_ANSWER) || '(none)'
  ])
}

// The email itself: the lines, then a place for the person's own words.
// The labels stay in English for whoever reads it. The question under
// them is for the person writing it.
function reportEmail (subject, lines) {
  const body = [...lines, '', t('What happened?'), '', ''].join('\n')
  return {
    subject,
    body,
    url: `mailto:${AI_REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }
}
