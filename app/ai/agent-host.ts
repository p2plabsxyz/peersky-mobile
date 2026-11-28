import { RPC_APP_AI_AGENT } from '../../backend/rpc/commands.mjs'
import { onBackendCall } from '../backend'

// What an agent asks of the app: to open a tab the person just allowed
// (backend/ai/agents.mjs, RPC_APP_AI_AGENT). The backend asks only after
// the person pressed Allow on that very address. The address is checked
// again here, and the tab opens behind the chat, so the agent goes on.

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
    if (payload.op !== 'open-tab' || !isAgentTabUrl(payload.url) || !opener) return { ok: false, code: 'ERR_BAD_REQUEST' }
    return { ok: opener(payload.url) === true }
  })
}
