import b4a from 'b4a'
import { aiError, cleanMessages, MAX_CHAT_MESSAGES } from './chat.mjs'

// A chat from AI Chat with pictures in it: the question's text and each
// picture as its own part, as OpenAI's API has them. Pictures go only to a
// model on one of the person's other devices that reads them (the phone's
// own models read text), so a chat with pictures may be as large as a
// request to another device is (the SDK's 4 MB, less room for the rest, as
// PeerSky Desktop's AI Chat keeps it: MAX_REMOTE_BYTES).

export const MAX_PICTURE_CHAT_BYTES = 3.5 * 1024 * 1024
export const MAX_PICTURES = 16
const ROLES = new Set(['system', 'user', 'assistant'])
// JPEG or PNG, as the app makes them, in base64.
const PICTURE = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/

function plain (value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Whether any message holds parts rather than text. */
export function hasParts (messages) {
  return Array.isArray(messages) && messages.some((message) => Array.isArray(message?.content))
}

/** Whether a clean chat carries pictures. */
export function hasPictures (messages) {
  return Array.isArray(messages) && messages.some((message) => Array.isArray(message?.content) && message.content.some((part) => part?.type === 'image_url'))
}

/**
 * The messages as the mesh gets them. Text only, as cleanMessages has
 * them; with parts, roles, text and JPEG or PNG pictures only, within
 * bounds.
 */
export function cleanChatMessages (messages) {
  if (!hasParts(messages)) return cleanMessages(messages)
  if (messages.length === 0) throw aiError('ERR_BAD_REQUEST', 'A chat needs messages')
  if (messages.length > MAX_CHAT_MESSAGES) throw aiError('ERR_TOO_LARGE', 'This chat has too many messages')
  let pictures = 0
  const clean = []
  for (const message of messages) {
    if (!plain(message) || !ROLES.has(message.role)) throw aiError('ERR_BAD_REQUEST', 'Each message needs a role (system, user or assistant) and text')
    if (typeof message.content === 'string') {
      clean.push({ role: message.role, content: message.content })
      continue
    }
    if (!Array.isArray(message.content) || message.role !== 'user' || message.content.length === 0 || message.content.length > MAX_PICTURES + 1) {
      throw aiError('ERR_BAD_REQUEST', 'Only a question may have pictures')
    }
    const parts = []
    for (const part of message.content) {
      if (part?.type === 'text' && typeof part.text === 'string') {
        parts.push({ type: 'text', text: part.text })
      } else if (part?.type === 'image_url' && plain(part.image_url) && typeof part.image_url.url === 'string' && PICTURE.test(part.image_url.url)) {
        if (++pictures > MAX_PICTURES) throw aiError('ERR_TOO_LARGE', 'Too many pictures')
        parts.push({ type: 'image_url', image_url: { url: part.image_url.url } })
      } else {
        throw aiError('ERR_BAD_REQUEST', 'A picture must be a JPEG or PNG')
      }
    }
    clean.push({ role: message.role, content: parts })
  }
  if (b4a.byteLength(JSON.stringify(clean)) > MAX_PICTURE_CHAT_BYTES) throw aiError('ERR_TOO_LARGE', 'This chat is too long')
  return clean
}

// A note from AI Chat for one answer, at most this long.
export const MAX_ANSWER_NOTE = 600

/**
 * The note in a chat start, as plain text, or '': a word to the model on
 * this answer alone, such as which services to name. Control characters
 * become spaces.
 */
export function cleanAnswerNote (note) {
  if (typeof note !== 'string') return ''
  let out = ''
  for (const ch of note.slice(0, MAX_ANSWER_NOTE * 2)) {
    const c = ch.codePointAt(0)
    out += c < 32 || (c >= 0x7f && c <= 0x9f) ? ' ' : ch
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER_NOTE)
}

/**
 * The chat with a note after its last question, where a small model
 * follows it: what the answer is asked for with, never what the web search
 * writes its queries from, so the note is never searched for.
 */
export function withAnswerNote (messages, note) {
  if (!note || !Array.isArray(messages)) return messages
  const list = messages.slice()
  let last = list.length - 1
  while (last >= 0 && list[last]?.role !== 'user') last--
  if (last < 0) return messages
  const question = list[last]
  const text = `\n\n(${note})`
  list[last] = Array.isArray(question.content)
    ? { ...question, content: [...question.content, { type: 'text', text }] }
    : { ...question, content: `${question.content}${text}` }
  return list
}
