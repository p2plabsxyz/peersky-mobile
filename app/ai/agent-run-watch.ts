import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { useSyncExternalStore } from 'react'

import { createAgentDrafts, createAgentRuns } from './agent-runs.mjs'

// The app's one list of agent runs on their way and of the drafts in agent
// chats (agent-runs.mjs). Module scope, so a chat left for another chat,
// agent or tab carries on, and its draft is there when the person is back.

const KEEP_AWAKE_TAG = 'peersky-ai-agent'

export const agentRuns = createAgentRuns({
  keepAwake: (on: boolean) => {
    if (on) void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {})
    else void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {})
  }
})

export const agentDrafts = createAgentDrafts()

export type AgentRunsState = { runs: ReadonlyMap<string, { runId: string, agentId: string, chatId: string, asking: boolean }>, ended: number }

/** The runs at work, by chat id, and how many have ended: drawn again at each change. */
export function useAgentRuns (): AgentRunsState {
  return useSyncExternalStore(agentRuns.subscribe, () => agentRuns.state) as AgentRunsState
}
