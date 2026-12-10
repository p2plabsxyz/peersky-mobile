// When AI Chat says that local models take longer: an answer with no words
// yet a while after it was asked, thinking or not. Not while the web is
// searched, which shows its own steps, nor for a picture, which shows its
// progress. As PeerSky Desktop's AI Chat does it (start.js SLOW_AFTER).

export const SLOW_ANSWER_MS = 10000

/**
 * @param {{ content?: string, status?: string, pictureStep?: object|null, search?: { step?: string }|null }} message
 * @param {number|undefined} askedAt When it was asked, in ms.
 * @param {number} now
 */
export function isSlowAnswer (message, askedAt, now, slowMs = SLOW_ANSWER_MS) {
  if (!askedAt || !message || message.content !== '' || message.pictureStep) return false
  if (message.status !== 'waiting' && message.status !== 'streaming') return false
  if (message.status === 'waiting' && message.search && message.search.step !== 'answering' && message.search.step !== 'done') return false
  // A wait that says why it takes long needs no note that it may.
  if (message.status === 'waiting' && message.waiting) return false
  return now - askedAt >= slowMs
}
