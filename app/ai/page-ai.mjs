// What a page may ask the AI for: P2PMD's Create with AI, and window.llm on
// hyper:// pages (app/llm-bridge.mjs). Kept apart from the screens so it can
// be tested. The backend checks a chat again (backend/ai/chat.mjs).
import { describeAIError } from '../settings/ai-state.mjs'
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

/** Why AI cannot answer now, as the AI app says it (aiChatAvailability). */
export function describeAIUnavailable (availability, status) {
  switch (availability) {
    case 'off': return t('Turn on AI in Settings first.')
    case 'no-mesh':
    case 'no-models': return t('No models yet')
    case 'waiting': return t('No other device yet')
    case 'not-lending': return t('No device is lending its models')
    default: return describeAIError(status?.code)
  }
}
