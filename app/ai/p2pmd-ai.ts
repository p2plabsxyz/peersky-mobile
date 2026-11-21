import * as Crypto from 'expo-crypto'
import { callBackend } from '../backend'
import { aiChatAvailability, aiNoRouteReason, describeAIError, isAIStopCode } from '../settings/ai-state.mjs'
import { cancelPageChat, readPageChat, startPageChat } from './ai-page-chats'
import { getAIMemory, isAIMemoryOn } from './ai-memory-store'
import { createP2pmdAINotes } from './p2pmd-memory.mjs'
import { readAIStatus } from './ai-setting'
import type { AICallRpc, AIStatus } from './ai-types'
import { describeAIUnavailable, pageChatMessages } from './page-ai.mjs'

// The app's side of Create with AI in the P2PMD editor (backend/p2pmd/
// server.mjs). The editor is PeerSky's own page, as on the desktop, so it
// asks no permission; what it sends goes to the mesh like the AI app's
// chats, with what memory keeps when memory is on.

const OWNER = 'p2pmd'
const READ_WAIT_MS = 5000
const ANSWER_TOKENS = 4096
// The most of a note read to see whether memory has news about it.
const MAX_NEWS_TEXT = 120000

export const P2PMD_AI_OWNER = OWNER

// Which notes AI wrote with memory (p2pmd-memory.mjs), by a hash of the key.
const aiNotes = createP2pmdAINotes((command: number, payload: object) => callBackend(command, payload))

async function noteId (key: string) {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `peersky-p2pmd-ai-note:${key}`)
}

export async function handleP2pmdAIRequest (
  call: AICallRpc,
  action: string,
  payload: Record<string, unknown>,
  { openSettings, noteKey = '' }: { openSettings: () => void, noteKey?: string }
): Promise<object | null> {
  switch (action) {
    case 'ai-status': {
      const status = await readAIStatus(call) as AIStatus
      const availability = aiChatAvailability(status)
      return {
        ok: true,
        ready: availability === 'ready',
        message: availability === 'ready' ? '' : describeAIUnavailable(availability, status),
        memory: isAIMemoryOn()
      }
    }
    case 'ai-start': {
      let messages
      try {
        messages = pageChatMessages(payload.messages)
      } catch (error) {
        return { ok: true, error: error instanceof Error ? error.message : 'Something went wrong' }
      }
      // The newest memory in the context, so a note it writes knows what
      // it was given (ai-save, ai-memory-news).
      let memoryAt = ''
      if (isAIMemoryOn()) {
        const context = await getAIMemory().contextWithTime()
        if (context.text) {
          messages[0] = { ...messages[0], content: messages[0].content + context.text }
          memoryAt = context.at
        }
      }
      const reply = await startPageChat(call, OWNER, {
        messages,
        think: false,
        maxTokens: Number.isInteger(payload.maxTokens) ? Math.min(payload.maxTokens as number, ANSWER_TOKENS) : ANSWER_TOKENS,
        ...(typeof payload.temperature === 'number' ? { temperature: payload.temperature } : {})
      })
      if (!reply?.ok) return { ok: true, error: describeAIError(reply?.code, aiNoRouteReason(reply)), settings: needsSettings(reply?.code) }
      return { ok: true, streamId: reply.streamId, ...(memoryAt ? { memoryAt } : {}) }
    }
    case 'ai-read': {
      const reply = await readPageChat(call, OWNER, payload.streamId, payload.from, READ_WAIT_MS)
      if (!reply?.ok) return { ok: true, text: '', reasoning: '', next: 0, done: true, error: describeAIError(reply?.code) }
      const code = replyErrorCode(reply.error)
      const failed = code !== null && !isAIStopCode(code)
      return {
        ok: true,
        text: typeof reply.text === 'string' ? reply.text : '',
        reasoning: typeof reply.reasoning === 'string' ? reply.reasoning : '',
        next: Number.isSafeInteger(reply.next) ? reply.next : 0,
        done: reply.done === true,
        ...(failed ? { error: describeAIError(code), settings: needsSettings(code) } : {})
      }
    }
    case 'ai-cancel':
      await cancelPageChat(call, OWNER, payload.streamId)
      return { ok: true }
    case 'ai-save':
      if (isAIMemoryOn() && typeof payload.prompt === 'string' && typeof payload.answer === 'string') {
        await getAIMemory().add({ appId: 'p2pmd', prompt: payload.prompt, answer: payload.answer })
        // The note itself was written from memory: kept, so newer memory
        // about it can be offered later.
        if (payload.wrote === true && typeof payload.memoryAt === 'string' && noteKey) {
          await aiNotes.written(await noteId(noteKey), { used: payload.memoryAt, since: await getAIMemory().newest() })
        }
      }
      return { ok: true }
    // Whether memory has something newer about this note than what it was
    // written with: a local check of the words they share, no model.
    case 'ai-memory-news': {
      if (!isAIMemoryOn() || !noteKey || typeof payload.text !== 'string') return { ok: true }
      const entry = await aiNotes.get(await noteId(noteKey))
      if (!entry) return { ok: true }
      const news = await getAIMemory().news({ since: entry.since, text: payload.text.slice(0, MAX_NEWS_TEXT) })
      return news ? { ok: true, topic: news.topic, count: news.count } : { ok: true }
    }
    case 'ai-memory-dismiss':
      if (noteKey) await aiNotes.dismissed(await noteId(noteKey), await getAIMemory().newest())
      return { ok: true }
    case 'ai-history':
      if (!isAIMemoryOn()) return { ok: true, off: true, items: [] }
      return { ok: true, items: await getAIMemory().history('p2pmd', 50) }
    case 'ai-history-remove':
      if (isAIMemoryOn() && Number.isSafeInteger(payload.index)) await getAIMemory().remove('p2pmd', payload.index as number)
      return { ok: true }
    case 'ai-settings':
      openSettings()
      return { ok: true }
    default:
      return null
  }
}

// The failures Settings > AI fixes: AI off, no model, no mesh.
function needsSettings (code: unknown) {
  const value = typeof code === 'string' ? code.replace(/^ERR_/, '') : ''
  return value === 'AI_DISABLED' || value === 'NO_ROUTE' || value === 'NO_MODEL'
}

function replyErrorCode (error: unknown) {
  if (!error || typeof error !== 'object') return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}
