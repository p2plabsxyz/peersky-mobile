import { RPC_AI_AGENT } from '../../backend/rpc/commands.mjs'
import type { AICallRpc, AIRpcReply } from './ai-types'

// AI Chat's agents, as the app's own screens ask the backend for them
// (backend/ai/agents.mjs, RPC_AI_AGENT). This file is the one place the
// command is sent from: the agent screens and Settings > Local AI use it,
// and no page, link, share or intent does. The backend refuses every op
// while AI is off.

export type AgentKnows =
  | { kind: 'note', name: string }
  | { kind: 'drive', drive: string, name: string, path: string }
  | { kind: 'file', id?: string, name: string }
  | { kind: 'link', url: string }

export type AgentTools = { webSearch: boolean, readPages: boolean, readNotes: boolean, writeNotes: boolean, openTabs: boolean }

export type Agent = {
  id?: string
  name: string
  picture: string
  instructions: string
  knows: AgentKnows[]
  tools: AgentTools
  ask: { writeNotes: 'ask' | 'own' }
  model: { kind: 'auto' } | { kind: 'name', name: string } | { kind: 'device' }
  memory: boolean
  // "Use what PeerSky remembers about me": off for one added from an invite.
  aboutMe: boolean
  starters: string[]
  style: { kind: 'none' | 'short' | 'detailed' | 'table' | 'custom', text: string }
  ownNotes?: string[]
}

export type AgentChatSummary = { id: string, title: string, updatedAt: number, count: number }

// An agent as the list shows it.
export type AgentSummary = {
  id: string
  name: string
  picture: string
  about: string
  // 'researcher' or 'notes-helper' while it is as PeerSky made it.
  stock: string
  starters: string[]
  model: 'auto' | 'name' | 'device'
  chats: AgentChatSummary[]
}

export type AgentStep = {
  n: number
  kind: 'search' | 'page' | 'notes' | 'note' | 'file' | 'append' | 'write' | 'tab' | 'tool'
  status: 'asking' | 'running' | 'done' | 'failed' | 'denied' | 'refused'
  query?: string
  url?: string
  host?: string
  name?: string
  drive?: string
  path?: string
  lines?: number
  exists?: boolean
  unasked?: boolean
  again?: boolean
  mode?: 'create' | 'replace' | 'append'
  code?: string
}

export type AgentAsk = {
  id: string
  tool: string
  // The SDK's preview of the change: a note's name, mode, line counts and
  // whole text, or the whole address.
  preview: Record<string, unknown>
  again: boolean
}

export type AgentModelPick = { ok: true, name: string, weak: boolean, local: boolean } | { ok: false, reason: string, local: boolean, none?: boolean }

export type AgentMessage =
  | { role: 'user', content: string }
  | {
    role: 'assistant'
    content: string
    status: 'done' | 'stopped' | 'error'
    steps: AgentStep[]
    model?: string
    // Another device it ran on; none when it ran on this phone (local).
    device?: string
    local?: boolean
    finish?: string
    limit?: number
    // The other devices whose memory it was given.
    memoryFrom?: string[]
    error?: string
    // Cut off, as when PeerSky was closed, not stopped by the person.
    cut?: boolean
    // The links a site in it was published to (site.mjs siteRecord).
    site?: { links: Array<{ url: string, title: string }> } | null
  }

export type AgentRunView = {
  version: number
  turn: number
  from: number
  text: string
  next: number
  stepsVersion: number
  steps?: AgentStep[]
  ask: AgentAsk | null
  model: { name: string, weak: boolean, local: boolean }
  device: string
  local: boolean
  memoryFrom?: string[]
  retry: { attempt: number, of: number } | null
  limit: number
  waiting: { reason: string, why?: string, devices?: Array<{ name: string }> } | null
  done: boolean
  status: '' | 'done' | 'stopped' | 'error'
  finish: string
  error: { code: string, reason?: string } | null
}

/** One op of RPC_AI_AGENT. The reply is { ok: true, ... } or { ok: false, code }. */
export function agentCall (call: AICallRpc, op: string, payload: object = {}): Promise<AIRpcReply> {
  return call(RPC_AI_AGENT, { ...payload, op }).catch(() => ({ ok: false, code: 'ERR_FAILED' }))
}
