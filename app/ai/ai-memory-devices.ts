import { RPC_AI_MEMORY } from '../../backend/rpc/commands.mjs'
import { aiWantsMemory } from './ai-memory.mjs'
import { readAISettings } from './ai-setting'
import type { AICallRpc } from './ai-types'

// What the person's other devices remember, for AI Chat, its agents
// (agent-host.ts) and P2PMD's Local AI (p2pmd-ai.ts) alike.

// The longest PeerSky waits for what the person's other devices remember.
export const DEVICES_WAIT_MS = 3000

/**
 * What the person's other devices remember about a question, from those in
 * the pool with this phone (RPC_AI_MEMORY): asked only with memory and its
 * own Share memory with my meshes on, only for a question memory may
 * answer, and never waited on for long. onAsking hears when they are
 * asked, for the status.
 */
export async function askDevicesMemory (call: AICallRpc, question: string, onAsking: () => void = () => {}): Promise<unknown[]> {
  const settings = readAISettings()
  if (settings.memory !== true || settings.shareMemory !== true) return []
  if (!aiWantsMemory(question)) return []
  onAsking()
  let timer: ReturnType<typeof setTimeout> | null = null
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), DEVICES_WAIT_MS) })
  try {
    const reply = await Promise.race([call(RPC_AI_MEMORY, { question: question.slice(0, 500) }).catch(() => null), late])
    return reply?.ok === true && Array.isArray(reply.items) ? reply.items : []
  } finally {
    if (timer) clearTimeout(timer)
  }
}
