import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'

import { RPC_PRIVATE_APP_FILE_READ, RPC_PRIVATE_APP_FILE_WRITE } from '../../backend/rpc/commands.mjs'
import { callBackend } from '../backend'
import { createAgentRuns } from './agent-runs.mjs'
import { AI_DRAFTS_FILE, createChatDrafts } from './chat-drafts.mjs'

// The app's one list of agent runs on their way (agent-runs.mjs) and of the
// drafts in its chats (chat-drafts.mjs). Module scope, so a chat left for
// another chat, agent or tab carries on, and its draft is there when the
// person is back. The drafts last past a restart too: kept in a private file
// the chat key locks, a moment after typing stops and at once when PeerSky
// leaves the screen, so a force quit after that keeps them.

const KEEP_AWAKE_TAG = 'peersky-ai-agent'
const SAVE_AFTER_MS = 800

export const agentRuns = createAgentRuns({
  keepAwake: (on: boolean) => {
    if (on) void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {})
    else void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {})
  }
})

let changed = false
let timer: ReturnType<typeof setTimeout> | null = null
let loading: Promise<void> | null = null

export const chatDrafts = createChatDrafts({
  onChange: () => {
    changed = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { void saveChatDrafts() }, SAVE_AFTER_MS)
  }
})

/** The drafts a restart kept, read once: what is typed meanwhile stays. */
export function loadChatDrafts (): Promise<void> {
  loading ||= callBackend(RPC_PRIVATE_APP_FILE_READ, { name: AI_DRAFTS_FILE })
    .then((reply) => { if (reply?.ok) chatDrafts.restore(reply.text) })
    .catch(() => {})
  return loading
}

// Written only once the file was read: it never loses what it kept.
async function saveChatDrafts () {
  if (timer) clearTimeout(timer)
  timer = null
  await loadChatDrafts()
  if (!changed) return
  changed = false
  const reply = await callBackend(RPC_PRIVATE_APP_FILE_WRITE, { name: AI_DRAFTS_FILE, text: chatDrafts.serialize() }).catch(() => null)
  if (!reply?.ok) changed = true
}

AppState.addEventListener('change', (state) => {
  if (state !== 'active') void saveChatDrafts()
})

export type AgentRunsState = { runs: ReadonlyMap<string, { runId: string, agentId: string, chatId: string, asking: boolean }>, ended: number }

/** The runs at work, by chat id, and how many have ended: drawn again at each change. */
export function useAgentRuns (): AgentRunsState {
  return useSyncExternalStore(agentRuns.subscribe, () => agentRuns.state) as AgentRunsState
}
