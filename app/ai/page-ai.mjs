// What a page may ask the AI for: P2PMD's Local AI, and window.llm on
// hyper:// pages (app/llm-bridge.mjs). Kept apart from the screens so it can
// be tested. The backend checks a chat again (backend/ai/chat.mjs).
import { describeAIError, describeAINeverUsed } from '../settings/ai-state.mjs'
import { t } from '../i18n/i18n.mjs'

export const MAX_PAGE_MESSAGES = 200
// Under what the backend takes in one chat (256 KiB of JSON), in characters
// a page may count, so a long chat fails here with words rather than there.
export const MAX_PAGE_CHARS = 120000
export const MAX_PAGE_TOKENS = 4096
const ROLES = new Set(['system', 'user', 'assistant'])

/**
 * A page's messages as the backend takes them: roles and text. Text in parts
 * is joined; a picture is refused, since the phone sends text only. Throws
 * an Error with English words for the page.
 */
/** The code of a read's error: null for none, '' for one without a code. */
export function replyErrorCode (error) {
  if (!error || typeof error !== 'object') return null
  return typeof error.code === 'string' ? error.code : ''
}

export function pageChatMessages (raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('A chat needs messages')
  if (raw.length > MAX_PAGE_MESSAGES) throw new Error('This chat has too many messages')
  let chars = 0
  const out = []
  for (const message of raw) {
    const role = message && typeof message === 'object' && message.role === 'developer' ? 'system' : message?.role
    if (!ROLES.has(role)) throw new Error('Each message needs a role: system, user or assistant')
    const content = messageText(message.content)
    chars += content.length
    if (chars > MAX_PAGE_CHARS) throw new Error('This chat is too long')
    out.push({ role, content })
  }
  return out
}

function messageText (content) {
  if (typeof content === 'string') return content
  if (content === null || content === undefined) return ''
  if (!Array.isArray(content)) throw new Error('Message content must be text')
  const parts = []
  for (const part of content) {
    if (part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string') parts.push(part.text)
    else if (part && typeof part === 'object' && part.type === 'image_url') throw new Error('The AI on this phone takes text only')
  }
  return parts.join('\n')
}

/** maxTokens and temperature a page asked for, within bounds, else none. */
export function pageChatOptions (args) {
  const out = {}
  const max = args?.maxTokens ?? args?.max_tokens
  if (Number.isInteger(max) && max > 0) out.maxTokens = Math.min(max, MAX_PAGE_TOKENS)
  if (typeof args?.temperature === 'number' && Number.isFinite(args.temperature)) out.temperature = Math.min(2, Math.max(0, args.temperature))
  return out
}

/**
 * The presence penalty P2PMD's editor asked for, a number from -2 to 2,
 * else undefined: an edit asks for 0 (backend/p2pmd/ai-edit.mjs). Other
 * pages name none (pageChatOptions).
 */
export function presencePenaltyOf (value) {
  return Number.isFinite(value) && value >= -2 && value <= 2 ? value : undefined
}

/** Why AI cannot answer now, as the AI app says it (aiChatAvailability). */
export function describeAIUnavailable (availability, status) {
  switch (availability) {
    case 'off': return t('Turn on AI in Settings first.')
    case 'no-mesh':
    case 'no-models': return t('No models yet')
    case 'waiting': return t('No other device is online')
    case 'not-lending': return t('No device is lending its models')
    case 'never-used': return describeAINeverUsed(status)
    default: return describeAIError(status?.code)
  }
}

// P2PMD's words for more than a model reads at once. The app's own are AI
// Chat's ("try a shorter message or start a new chat"), which say nothing
// to someone who asked Local AI to rewrite a long note.
export const NOTE_TOO_LONG = 'This note is more than the model can read at once. Select the part to change, then ask again.'
const TOO_LONG_CODES = new Set(['CONTEXT', 'TOO_LARGE', 'FRAME_TOO_LARGE'])

/** Whether an error code, or what pageChatMessages threw, says the note was too much to read. */
export function noteTooLong (codeOrMessage) {
  const value = String(codeOrMessage ?? '')
  return TOO_LONG_CODES.has(value.replace(/^ERR_/, '')) || value === 'This chat is too long' || value === 'This chat has too many messages'
}
