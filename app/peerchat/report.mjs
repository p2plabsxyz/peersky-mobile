import { t } from '../i18n/i18n.mjs'

// There is no server to receive a report, so it goes to the maintainers by
// email. The room is named by a hash of its key, never the key itself: the key
// lets whoever holds it into the room and all of its history.

export const PEERCHAT_REPORT_EMAIL = 'contact@p2plabs.xyz'

const MAX_QUOTED_MESSAGE = 1000

/**
 * @param {object} report
 * @param {{ id: string, username?: string }} report.member
 * @param {string} [report.roomName]
 * @param {string} [report.roomId] First 16 hex characters of the SHA-256 of the room key.
 * @param {{ text: string, ts?: number } | null} [report.message] The message being reported, if any.
 * @param {Date} [report.now]
 */
export function buildPeerChatReport ({ member, roomName = '', roomId = '', message = null, now = new Date() }) {
  const name = wellFormed(String(member.username || member.id))
  const lines = [
    `Reported user: ${name}`,
    `Peer ID: ${wellFormed(String(member.id))}`,
    `Room: ${wellFormed(String(roomName || 'unknown'))}`,
    `Room ID: ${roomId || 'unknown'}`
  ]
  if (message) {
    const sentAt = Number.isFinite(message.ts) ? new Date(message.ts).toISOString() : 'unknown'
    lines.push(
      `Message sent at: ${sentAt}`,
      'Message:',
      cutText(message.text || '', MAX_QUOTED_MESSAGE)
    )
  }
  // The subject and the labels stay in English for whoever reads the report.
  // The question and the note under it are for the person writing it.
  lines.push(
    `Reported at: ${now.toISOString()}`,
    '',
    t('What happened?'),
    '',
    '',
    t('Please describe what happened above. PeerChat is peer to peer, so there is\nno server to delete messages from, but blocking this person hides\neverything they send on your device.')
  )

  const subject = `PeerChat report: ${name}`
  const body = lines.join('\n')
  return {
    subject,
    body,
    url: `mailto:${PEERCHAT_REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }
}

const isHigh = (code) => code >= 0xd800 && code <= 0xdbff
const isLow = (code) => code >= 0xdc00 && code <= 0xdfff

/**
 * Text for a report's email, cut at max characters but never through an
 * emoji. AI Chat's reports (app/ai/report.mjs) use it too.
 * @param {unknown} text
 * @param {number} max
 */
export function cutText (text, max) {
  const words = wellFormed(String(text ?? ''))
  if (words.length <= max) return words
  return `${words.slice(0, isHigh(words.charCodeAt(max - 1)) ? max - 1 : max)}…`
}

// The email's link cannot carry half an emoji (encodeURIComponent throws on
// it, and the report would not open): one cut at the end of a long message,
// or one already in a name or a message, becomes U+FFFD.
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
