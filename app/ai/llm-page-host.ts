import { Alert } from 'react-native'

import { formatBridgeSite, getHyperBridgeSite } from '../browser-shell.mjs'
import { t } from '../i18n/i18n.mjs'
import { createLlmBridgeSettleScript, llmAccessFor, readLlmBridgeMessage } from '../llm-bridge.mjs'
import { aiChatAvailability, aiNoRouteReason, describeAIError, isAIStopCode } from '../settings/ai-state.mjs'
import { cancelPageChat, cancelPageChats, readPageChat, startPageChat } from './ai-page-chats'
import { isAISettingOn, readAIStatus } from './ai-setting'
import type { AICallRpc, AIStatus } from './ai-types'
import { describeAIUnavailable, pageChatMessages, pageChatOptions } from './page-ai.mjs'

// The app's side of window.llm (app/llm-bridge.mjs). The rules are the
// desktop's (src/llm/access.js): hyper:// pages, and Agregore's example
// pages, may ask; every other page gets nothing. Where the desktop remembers
// the answer for the site, the phone asks every time the page loads, Allow
// or Don't allow, and the answer lasts for that load alone. Nothing is asked
// for isSupported(), and nothing a page asks reaches the model before the
// person allowed it.

type Decision = 'allow' | 'deny' | Promise<boolean>
type Load = { page: string, decision: Decision | null }
type PageInfo = { url: string, reportedUrl: string, isHyper: boolean, isWeb: boolean }

const READ_WAIT_MS = 5000

export function createLlmPageHost ({
  call,
  inject,
  isActiveTab
}: {
  call: AICallRpc
  inject: (tabId: string, script: string) => void
  isActiveTab: (tabId: string) => boolean
}) {
  // The load each tab is on, by the id its page made, and what the person
  // said for it.
  const loads = new Map<string, Load>()

  const ownerOf = (tabId: string, page: string) => `llm:${tabId}:${page}`

  function loadFor (tabId: string, page: string) {
    let load = loads.get(tabId)
    if (!load || load.page !== page) {
      // A new load: what the last one was allowed, and its answers, go.
      if (load) {
        const old = ownerOf(tabId, load.page)
        cancelPageChats(call, (owner) => owner === old)
      }
      load = { page, decision: null }
      loads.set(tabId, load)
    }
    return load
  }

  async function decide (tabId: string, load: Load, site: string) {
    if (load.decision === 'allow') return true
    if (load.decision === 'deny') return false
    if (load.decision) return load.decision
    // A tab in the background cannot ask.
    if (!isActiveTab(tabId)) throw new Error('Open this tab to let it use AI')
    const prompt = new Promise<boolean>((resolve) => {
      Alert.alert(
        t('Let this page use AI?'),
        t('{site} wants to send prompts to the AI on your devices and read the answers. It asks again each time the page loads.', { site }),
        [
          { text: t('Don\'t allow'), style: 'cancel', onPress: () => resolve(false) },
          { text: t('Allow'), onPress: () => resolve(true) }
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      )
    })
    load.decision = prompt
    const allowed = await prompt
    if (loads.get(tabId) === load) load.decision = allowed ? 'allow' : 'deny'
    return allowed
  }

  async function answer (tabId: string, op: string, page: string, data: Record<string, any>, info: PageInfo) {
    // Only a page that may ask, and only from the page the tab shows.
    const siteId = getHyperBridgeSite(info)
    const url = siteId ? info.url : ''
    if (!siteId || llmAccessFor(url) !== 'ask') throw new Error('AI is not available on this page')
    const load = loadFor(tabId, page)
    const owner = ownerOf(tabId, page)

    if (op === 'supported') {
      if (!isAISettingOn() || load.decision === 'deny') return { supported: false }
      const status = await readAIStatus(call) as AIStatus
      return { supported: aiChatAvailability(status) === 'ready' }
    }

    if (op === 'start') {
      if (!isAISettingOn()) throw new Error(describeAIError('AI_DISABLED'))
      if (!(await decide(tabId, load, formatBridgeSite(siteId)))) throw new Error('AI is blocked on this page until it loads again.')
      const args = data.args && typeof data.args === 'object' ? data.args : {}
      const messages = data.kind === 'complete'
        ? [{ role: 'user', content: String(args.prompt ?? '') }]
        : pageChatMessages(args.messages)
      const status = await readAIStatus(call) as AIStatus
      const availability = aiChatAvailability(status)
      if (availability !== 'ready') throw new Error(describeAIUnavailable(availability, status))
      // A page names no model: the mesh picks one, as for the desktop's
      // pages that are not PeerSky's own.
      const reply = await startPageChat(call, owner, { messages, think: args.think === true, ...pageChatOptions(args) })
      // Why, never which: a page does not learn the names of the person's
      // devices, so the reply's own detail (the device that lends nothing
      // now) stays here.
      if (!reply?.ok) throw new Error(describeAIError(reply?.code, aiNoRouteReason(reply)))
      return { stream: reply.streamId }
    }

    if (load.decision !== 'allow') throw new Error('AI is blocked on this page until it loads again.')

    if (op === 'read') {
      const reply = await readPageChat(call, owner, data.stream, data.from, READ_WAIT_MS)
      if (!reply?.ok) throw new Error(describeAIError(reply?.code))
      const failure = replyErrorCode(reply.error)
      if (reply.done && failure !== null && !isAIStopCode(failure)) throw new Error(describeAIError(failure))
      return {
        text: typeof reply.text === 'string' ? reply.text : '',
        reasoning: typeof reply.reasoning === 'string' ? reply.reasoning : '',
        next: Number.isSafeInteger(reply.next) ? reply.next : 0,
        done: reply.done === true
      }
    }

    if (op === 'cancel') {
      await cancelPageChat(call, owner, data.stream)
      return {}
    }
    throw new Error('Not an AI call')
  }

  return {
    /** A tab's message: true when it was one of ours. */
    handle (tabId: string, data: string, token: string, info: PageInfo) {
      const message = readLlmBridgeMessage(data, { token }) as { kind: string, op: string, id: number, page: string, data: Record<string, any> }
      if (message.kind !== 'call') return false
      const settle = (payload: object) => inject(tabId, createLlmBridgeSettleScript(token, message.id, payload))
      answer(tabId, message.op, message.page, message.data, info).then(
        settle,
        (error) => settle({ error: error instanceof Error && error.message ? error.message : 'Something went wrong' })
      )
      return true
    },
    /** The tab loads another page, is closed, or its WebView starts over. */
    forgetTab (tabId: string) {
      loads.delete(tabId)
      const prefix = `llm:${tabId}:`
      cancelPageChats(call, (owner) => owner.startsWith(prefix))
    },
    forgetAll () {
      loads.clear()
      cancelPageChats(call, (owner) => owner.startsWith('llm:'))
    }
  }
}

// The code of a reply's error, or null for none.
function replyErrorCode (error: unknown) {
  if (!error || typeof error !== 'object') return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}
