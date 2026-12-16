import * as Crypto from 'expo-crypto'
import { callBackend } from '../backend'
import { aiChatAvailability, aiNoRouteReason, describeAIError, isAIStopCode } from '../settings/ai-state.mjs'
import { cancelPageChat, readPageChat, startPageChat } from './ai-page-chats'
import { aiMemoryContextWith, aiMemoryFromDevices } from './ai-memory.mjs'
import { askDevicesMemory } from './ai-memory-devices'
import { getAIMemory, isAIMemoryOn } from './ai-memory-store'
import { createP2pmdAIJobs } from './p2pmd-ai-jobs.mjs'
import { createP2pmdAINotes } from './p2pmd-memory.mjs'
import { isAISettingOn, readAIStatus } from './ai-setting'
import type { AICallRpc, AIStatus } from './ai-types'
import { describeAIUnavailable, NOTE_TOO_LONG, noteTooLong, pageChatMessages, presencePenaltyOf, replyErrorCode } from './page-ai.mjs'
import { reportNoteAI } from './report-send'

// The app's side of Local AI in the P2PMD editor (backend/p2pmd/
// server.mjs). The editor is PeerSky's own page, as on the desktop, so it
// asks no permission; what it sends goes to the mesh like the AI app's
// chats, with what memory keeps when memory is on.

const OWNER = 'p2pmd'
const READ_WAIT_MS = 5000
const ANSWER_TOKENS = 4096
// The most of a note read to see whether memory has news about it.
const MAX_NEWS_TEXT = 120000

// Which notes AI wrote with memory (p2pmd-memory.mjs), by a hash of the key.
const aiNotes = createP2pmdAINotes((command: number, payload: object) => callBackend(command, payload))

// The runs, one a note, read to their end by the app whether or not the
// note's page is there to see them (p2pmd-ai-jobs.mjs). They take the RPC
// call of the newest request.
let jobCall: AICallRpc | null = null
const jobs = createP2pmdAIJobs({
  start: async (body: object) => {
    if (!jobCall) return { ok: false, error: 'Something went wrong' }
    const reply = await startPageChat(jobCall, OWNER, body)
    if (!reply?.ok) return { ok: false, error: noteError(reply?.code, aiNoRouteReason(reply), reply), settings: needsSettings(reply?.code) }
    return { ok: true, streamId: reply.streamId }
  },
  read: async (streamId: string, from: number, waitMs: number) => {
    if (!jobCall) return { ok: false, error: 'Something went wrong' }
    const reply = await readPageChat(jobCall, OWNER, streamId, from, waitMs)
    if (!reply?.ok) return { ok: false, done: true, error: noteError(reply?.code) }
    const code = replyErrorCode(reply.error)
    const failed = code !== null && !isAIStopCode(code)
    return {
      ok: true,
      text: typeof reply.text === 'string' ? reply.text : '',
      reasoning: typeof reply.reasoning === 'string' ? reply.reasoning : '',
      next: Number.isSafeInteger(reply.next) ? reply.next : 0,
      done: reply.done === true,
      ...(failed ? { error: noteError(code), settings: needsSettings(code) } : {})
    }
  },
  cancel: async (streamId: string) => {
    if (jobCall) await cancelPageChat(jobCall, OWNER, streamId)
  },
  waitMs: READ_WAIT_MS
})

/** The note's page went for good (Leave, another note): its runs stop. */
export function stopP2pmdAIJobs () {
  jobs.stopAll('left')
}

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
        memory: memoryOn()
      }
    }
    case 'ai-start': {
      jobCall = call
      let messages
      try {
        messages = pageChatMessages(payload.messages)
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        return { ok: true, error: noteTooLong(message) ? NOTE_TOO_LONG : message || 'Something went wrong' }
      }
      // The newest memory in the context, so a note it writes knows what
      // it was given (ai-save, ai-memory-news). Not for an edit: it is about
      // the words in the note, and a small model wrote the memory into it.
      let memoryAt = ''
      if (memoryOn() && payload.memory !== false) {
        const prompt = typeof payload.prompt === 'string' ? payload.prompt : ''
        const [context, items] = await Promise.all([getAIMemory().contextWithTime(), askDevicesMemory(call, prompt)])
        // And what the person's other devices remember about what it was
        // asked, quoted and marked with each device, as AI Chat gives it.
        const devices = aiMemoryContextWith(aiMemoryFromDevices(items), prompt).text
        if (context.text || devices) messages[0] = { ...messages[0], content: messages[0].content + context.text + devices }
        if (context.text) memoryAt = context.at
      }
      const presencePenalty = presencePenaltyOf(payload.presencePenalty)
      const started = await jobs.begin(noteKey, {
        prompt: typeof payload.prompt === 'string' ? payload.prompt : '',
        meta: payload.meta,
        memoryAt
      }, {
        messages,
        think: false,
        // Today's date, which the backend adds to the chat, as for AI Chat.
        today: true,
        maxTokens: Number.isInteger(payload.maxTokens) ? Math.min(payload.maxTokens as number, ANSWER_TOKENS) : ANSWER_TOKENS,
        ...(typeof payload.temperature === 'number' ? { temperature: payload.temperature } : {}),
        // None for an edit, which writes the note's own words again.
        ...(presencePenalty !== undefined ? { presencePenalty } : {})
      })
      if (!started.ok) return { ok: true, error: started.error, settings: started.settings === true }
      return { ok: true, job: started.job }
    }
    // The note's run, as the page finds it when it loads again.
    case 'ai-job':
      jobCall = call
      return { ok: true, job: jobs.get(noteKey) }
    case 'ai-read':
      if (!jobs.isJobId(payload.jobId)) return { ok: true, gone: true }
      return { ok: true, ...await jobs.follow(noteKey, payload.jobId, payload.from, READ_WAIT_MS) }
    case 'ai-cancel':
      if (!jobs.isJobId(payload.jobId)) return { ok: true }
      return { ok: true, job: jobs.stop(noteKey, payload.jobId) }
    case 'ai-claim':
      if (!jobs.isJobId(payload.jobId)) return { ok: true, first: false, gone: true }
      return { ok: true, ...jobs.claim(noteKey, payload.jobId, payload.resultHash) }
    case 'ai-settle':
      if (jobs.isJobId(payload.jobId)) jobs.settle(noteKey, payload.jobId)
      return { ok: true }
    case 'ai-save':
      if (memoryOn() && typeof payload.prompt === 'string' && typeof payload.answer === 'string') {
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
      if (!memoryOn() || !noteKey || typeof payload.text !== 'string') return { ok: true }
      const entry = await aiNotes.get(await noteId(noteKey))
      // Kept before 1.1.1 for an edit, which had no memory to be newer than.
      if (!entry?.used) return { ok: true }
      const news = await getAIMemory().news({ since: entry.since, text: payload.text.slice(0, MAX_NEWS_TEXT), appId: 'p2pmd' })
      return news ? { ok: true, topic: news.topic, count: news.count } : { ok: true }
    }
    case 'ai-memory-dismiss':
      if (memoryOn() && noteKey) await aiNotes.dismissed(await noteId(noteKey), await getAIMemory().newest())
      return { ok: true }
    case 'ai-history':
      if (!memoryOn()) return { ok: true, off: true, items: [] }
      return { ok: true, items: await getAIMemory().history('p2pmd', 50) }
    case 'ai-history-remove':
      if (memoryOn() && Number.isSafeInteger(payload.index)) await getAIMemory().remove('p2pmd', payload.index as number)
      return { ok: true }
    case 'ai-settings':
      openSettings()
      return { ok: true }
    // Report, under what Local AI wrote: the app asks first, then opens an
    // email with the prompt and the text, which the person reads and sends,
    // as AI Chat's Report does (report-send.ts).
    case 'ai-report':
      if (typeof payload.text === 'string' && payload.text.trim()) {
        reportNoteAI({ prompt: typeof payload.prompt === 'string' ? payload.prompt : '', text: payload.text })
      }
      return { ok: true }
    default:
      return null
  }
}

// Memory, for the note's page: only while AI is on. With AI off the editor
// hides Local AI, and nothing here reads, writes or lists what memory keeps.
function memoryOn () {
  return isAISettingOn() && isAIMemoryOn()
}

// The failures Settings > AI fixes: AI off, no model, no mesh.
function needsSettings (code: unknown) {
  const value = typeof code === 'string' ? code.replace(/^ERR_/, '') : ''
  return value === 'AI_DISABLED' || value === 'NO_ROUTE' || value === 'NO_MODEL'
}

// An error in the note's own words: too much to read is said of the note,
// not of a chat (page-ai.mjs NOTE_TOO_LONG).
function noteError (code: unknown, reason = '', detail: Record<string, unknown> | null = null) {
  return noteTooLong(code) ? NOTE_TOO_LONG : describeAIError(code, reason, detail)
}
