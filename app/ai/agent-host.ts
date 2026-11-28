import { File, Paths } from 'expo-file-system'

import { RPC_APP_AI_AGENT } from '../../backend/rpc/commands.mjs'
import { onBackendCall } from '../backend'
import { voiceNative } from './voice/voice-native'

// What an agent asks of the app (backend/ai/agents.mjs, RPC_APP_AI_AGENT).
// To open a tab the person just allowed: the backend asks only after the
// person pressed Allow on that very address, the address is checked again
// here, and the tab opens behind the chat, so the agent goes on. And to
// read the text of a PDF a page turned out to be, with the phone's own PDF
// reader, as for a link in a question (links-read.ts).

const PDF_FOLDER = 'ai-links'
const PDF_NAME = /^[0-9a-f]{32}\.pdf$/
const MAX_PDF_TEXT = 24000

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
