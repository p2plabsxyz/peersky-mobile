import { RPC_APP_AI_MEMORY } from '../../backend/rpc/commands.mjs'
import { onBackendCall } from '../backend'
import { getAIMemory } from './ai-memory-store'
import { isAISettingOn, readAISettings } from './ai-setting'

// Another of the person's devices asks what this phone remembers (the SDK's
// mesh memory): the backend carries the question here, where the memory is,
// and this answers from it. Only while AI, memory and Share memory with my
// meshes are all on, whatever the backend was told; otherwise nothing.

const MAX_QUESTION = 500
const MAX_ITEMS = 16

let installed = false

/** Answers the backend's memory calls from now on. Once per run of the app. */
export function installAIMemoryHost () {
  if (installed) return
  installed = true
  onBackendCall(RPC_APP_AI_MEMORY, answer)
}

async function answer (payload: Record<string, unknown>): Promise<object> {
  const settings = readAISettings()
  if (!isAISettingOn() || settings.memory !== true || settings.shareMemory !== true) return { ok: true, items: [] }
  const query = typeof payload.query === 'string' ? payload.query.slice(0, MAX_QUESTION) : ''
  const limit = Number.isInteger(payload.limit) ? Math.min(MAX_ITEMS, Math.max(1, payload.limit as number)) : undefined
  return { ok: true, items: await getAIMemory().shared(query, limit) }
}
