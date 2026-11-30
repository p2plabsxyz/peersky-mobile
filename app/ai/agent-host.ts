import { File, Paths } from 'expo-file-system'

import { RPC_APP_AI_AGENT } from '../../backend/rpc/commands.mjs'
import { callBackend, onBackendCall } from '../backend'
import { AI_AGENT_APP } from './ai-memory.mjs'
import { askDevicesMemory } from './ai-memory-devices'
import { getAIMemory } from './ai-memory-store'
import { isAISettingOn, readAISettings } from './ai-setting'
import { voiceNative } from './voice/voice-native'

// What an agent asks of the app (backend/ai/agent-phone.mjs askApp, RPC_APP_AI_AGENT).
// To open a tab the person just allowed: the backend asks only after the
// person pressed Allow on that very address, the address is checked again
// here, and the tab opens behind the chat, so the agent goes on. And to
// read the text of a PDF a page turned out to be, with the phone's own PDF
// reader, as for a link in a question (links-read.ts). And, for an agent
// with "Use what PeerSky remembers about me" on, the person's own memory,
// which is kept here: what bears on a message (from this phone and the
// devices in the pool with it), an exchange to keep, and what an agent
// added, taken out again. Only with AI and memory on, except taking out.

const PDF_FOLDER = 'ai-links'
const PDF_NAME = /^[0-9a-f]{32}\.pdf$/
const MAX_PDF_TEXT = 24000
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/
const CHAT_ID = /^[0-9a-z-]{1,64}$/
const MAX_QUESTION = 4000
const MAX_ANSWER = 100000
// Entries Retry or an edit takes out at once: a whole chat's, at most.
const MAX_DROPPED = 200

type TabOpener = (url: string) => boolean

let installed = false
let opener: TabOpener | null = null

/** The screen that has the tabs says how one opens in the background. */
export function setAgentTabOpener (open: TabOpener | null) {
  opener = open
}

/** Only web pages and hyper:// addresses, never a script, a file or the app's own pages. */
export function isAgentTabUrl (url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 2048) return false
  return /^(https?|hyper):\/\/[^\s/?#]+/i.test(url)
}

/** Answers the backend's agent calls from now on. Once per run of the app. */
export function installAgentHost () {
  if (installed) return
  installed = true
  onBackendCall(RPC_APP_AI_AGENT, async (payload) => {
    if (payload.op === 'pdf-text') return pdfText(payload.file)
    if (payload.op === 'memory') return memoryFor(payload)
    if (payload.op === 'remember') return remember(payload)
    if (payload.op === 'memory-drop') return dropMemory(payload)
    if (payload.op !== 'open-tab' || !isAgentTabUrl(payload.url) || !opener) return { ok: false, code: 'ERR_BAD_REQUEST' }
    return { ok: opener(payload.url) === true }
  })
}

// Only a file the backend just left in Documents/ai-links, by its name.
async function pdfText (file: unknown) {
  if (typeof file !== 'string' || !PDF_NAME.test(file) || !voiceNative) return { ok: false, code: 'ERR_BAD_REQUEST' }
  try {
    const read = await voiceNative.pdfText(new File(Paths.document, PDF_FOLDER, file).uri, MAX_PDF_TEXT + 1)
    return { ok: true, text: String(read?.text || '').slice(0, MAX_PDF_TEXT) }
  } catch {
    return { ok: false, code: 'ERR_FAILED' }
  }
}

function memoryOn () {
  return isAISettingOn() && readAISettings().memory === true
}

function chatOf (value: unknown) {
  return typeof value === 'string' && CHAT_ID.test(value) ? value : ''
}

// What bears on an agent's message, from this phone's memory and what the
// devices in the pool with it remember (asked as AI Chat asks them).
async function memoryFor (payload: Record<string, unknown>) {
  const none = { ok: true, lines: [], devices: [] }
  const question = typeof payload.question === 'string' ? payload.question.slice(0, MAX_QUESTION) : ''
  if (!memoryOn() || !question.trim()) return none
  const items = await askDevicesMemory((command: number, body?: object) => callBackend(command, body), question)
  // Turned off while it asked: nothing.
  if (!memoryOn()) return none
  return { ok: true, ...await getAIMemory().agentLines(question, items, chatOf(payload.chatId)) }
}

// One exchange with an agent, kept as AI Chat keeps one of its chats,
// marked with the agent.
async function remember (payload: Record<string, unknown>) {
  const agent = typeof payload.agentId === 'string' && AGENT_ID.test(payload.agentId) ? payload.agentId : ''
  const chat = chatOf(payload.chatId)
  if (!memoryOn() || !agent || !chat || typeof payload.question !== 'string' || typeof payload.answer !== 'string') return { ok: false }
  await getAIMemory().add({
    appId: AI_AGENT_APP,
    sessionId: chat,
    agent,
    prompt: payload.question.slice(0, MAX_QUESTION),
    answer: payload.answer.slice(0, MAX_ANSWER),
    model: typeof payload.model === 'string' ? payload.model.slice(0, 128) : ''
  })
  return { ok: true }
}

// What an agent added goes with it: all of it, one chat's, or the
// exchanges of one chat that Retry or an edit replaced.
async function dropMemory (payload: Record<string, unknown>) {
  const agent = typeof payload.agentId === 'string' && AGENT_ID.test(payload.agentId) ? payload.agentId : ''
  const chat = chatOf(payload.chatId)
  if (!agent || (payload.entries !== undefined && (!chat || !Array.isArray(payload.entries)))) return { ok: false }
  const entries = Array.isArray(payload.entries)
    ? payload.entries.slice(0, MAX_DROPPED).filter((entry) => (entry?.role === 'user' || entry?.role === 'assistant') && typeof entry.content === 'string').map((entry) => ({ role: entry.role, content: entry.content.slice(0, MAX_ANSWER) }))
    : null
  await getAIMemory().removeAgent(agent, chat, entries)
  return { ok: true }
}
