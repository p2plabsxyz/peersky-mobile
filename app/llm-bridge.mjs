// window.llm for hyper:// pages, as PeerSky Desktop gives it (its
// src/pages/unified-preload.js and src/llm/access.js): chat() and
// complete(), each a promise of the whole answer and an async iterator of
// its pieces, and isSupported(). On the phone a page asks the person every
// time it loads, Allow or Don't allow, before its first prompt goes
// anywhere (app/ai/llm-page-host.ts). Messages cross over postMessage with
// the tab's token, and answers come back through injectJavaScript.

export const LLM_BRIDGE_MESSAGE = 'peersky-llm'
const OPS = new Set(['supported', 'start', 'read', 'cancel'])
const PAGE_ID = /^[0-9a-f]{32}$/
// Hosts on the web that may ask, as on the desktop (LLM_ASK_HOSTS there):
// Agregore's example pages. localhost on a phone is the app's own servers.
const ASK_HOSTS = new Set(['agregore.mauve.moe'])

/**
 * Whether a page may ask for the AI: 'ask' for a hyper:// page and the few
 * web hosts the desktop lets ask, 'none' for everything else.
 */
export function llmAccessFor (url) {
  let parsed
  try {
    parsed = new URL(String(url || ''))
  } catch {
    return 'none'
  }
  if (parsed.protocol === 'hyper:' && parsed.hostname) return 'ask'
  if (parsed.protocol === 'https:' && ASK_HOSTS.has(parsed.hostname)) return 'ask'
  return 'none'
}

/**
 * A message from the page, or { kind: 'ignore' } when it is not ours or not
 * from this tab's script. { kind: 'call', op, id, page, data }.
 */
export function readLlmBridgeMessage (data, { token }) {
  let message
  try {
    message = JSON.parse(data)
  } catch {
    return { kind: 'ignore' }
  }
  if (!message || message.type !== LLM_BRIDGE_MESSAGE) return { kind: 'ignore' }
  if (typeof token !== 'string' || !token || message.token !== token) return { kind: 'ignore' }
  if (!OPS.has(message.op) || !Number.isSafeInteger(message.id) || message.id <= 0) return { kind: 'ignore' }
  if (typeof message.page !== 'string' || !PAGE_ID.test(message.page)) return { kind: 'ignore' }
  const payload = message.data && typeof message.data === 'object' && !Array.isArray(message.data) ? message.data : {}
  return { kind: 'call', op: message.op, id: message.id, page: message.page, data: payload }
}

/** The line that hands a reply to the page's pending call. */
export function createLlmBridgeSettleScript (token, id, payload) {
  // < so no tag can end the script, and the two line separators that older
  // engines refuse inside a string.
  const json = (value) => JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .split(String.fromCharCode(0x2028)).join('\\u2028')
    .split(String.fromCharCode(0x2029)).join('\\u2029')
  return `window.__peerskyLlmBridge && window.__peerskyLlmBridge.settle(${json(String(token))}, ${json(id)}, ${json(payload)});true;`
}

/**
 * The page with window.llm in it, for a hyper:// page loaded from a string
 * on Android, where the before-load script runs too late (as
 * withHyperBridgeScript in hyper-bridge.mjs). It takes itself out once run.
 */
export function withLlmBridgeScript (html, token) {
  const script = `<script>${createLlmBridgeScript(token)};document.currentScript&&document.currentScript.remove()</script>`
  const source = String(html || '')
  const doctype = /^\s*<!doctype[^>]*>/i.exec(source)
  return doctype
    ? `${doctype[0]}${script}${source.slice(doctype[0].length)}`
    : `${script}${source}`
}

/**
 * The page's window.llm. The token stays inside: a page cannot send a call
 * the app would take, nor read an answer meant for another page. Each load
 * of a page gets an id of its own, so what the person allowed, and the
 * answers, stay with that load.
 */
export function createLlmBridgeScript (token) {
  return `(() => {
  if (window.__peerskyLlmBridge) return
  // Only where a page may ask (llmAccessFor): any other page has no
  // window.llm at all.
  const base = String(document.baseURI || location.href)
  if (!/^hyper:/i.test(base) && !/^hyper:/i.test(location.href) && location.hostname !== 'agregore.mauve.moe') return
  const TOKEN = ${JSON.stringify(String(token))}
  const stringify = JSON.stringify
  const assign = Object.assign
  const create = Object.create
  const channel = window.ReactNativeWebView
  const postToNative = channel && channel.postMessage.bind(channel)
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  const PAGE = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const pending = new Map()
  let nextId = 0

  Object.defineProperty(window, '__peerskyLlmBridge', {
    value: Object.freeze({
      settle (token, id, result) {
        if (token !== TOKEN) return
        const entry = pending.get(id)
        if (!entry) return
        pending.delete(id)
        entry(result)
      }
    }),
    writable: false,
    configurable: false
  })

  const call = (op, data) => new Promise((resolve, reject) => {
    if (!postToNative) return reject(new Error('AI is not available on this page'))
    const id = ++nextId
    pending.set(id, (result) => {
      if (result && typeof result.error === 'string') reject(new Error(result.error))
      else resolve(result || {})
    })
    postToNative(stringify(assign(create(null), { type: '${LLM_BRIDGE_MESSAGE}', token: TOKEN, page: PAGE, op, id, data })))
  })

  async function * stream (kind, args) {
    const started = await call('start', { kind, args })
    let from = 0
    let finished = false
    try {
      for (;;) {
        const read = await call('read', { stream: started.stream, from })
        from = read.next
        if (kind === 'complete') {
          if (read.text) yield read.text
        } else if (read.text || read.reasoning) {
          const delta = { content: read.text || '' }
          if (read.reasoning) delta.reasoning_content = read.reasoning
          yield delta
        }
        if (read.done) {
          finished = true
          return
        }
      }
    } finally {
      if (!finished) call('cancel', { stream: started.stream }).catch(() => {})
    }
  }

  async function whole (kind, args) {
    let content = ''
    let reasoning = ''
    for await (const part of stream(kind, args)) {
      if (typeof part === 'string') content += part
      else {
        content += part.content || ''
        reasoning += part.reasoning_content || ''
      }
    }
    if (kind === 'complete') return content
    const answer = { role: 'assistant', content }
    if (reasoning) answer.reasoning_content = reasoning
    return answer
  }

  function both (kind, args) {
    return {
      then (resolve, reject) { return whole(kind, args).then(resolve, reject) },
      [Symbol.asyncIterator] () { return stream(kind, args) }
    }
  }

  const llm = {
    isSupported: () => call('supported', {}).then((result) => result.supported === true, () => false),
    chat: (args = {}) => both('chat', args && typeof args === 'object' ? args : {}),
    complete: (prompt, args = {}) => both('complete', { ...(args && typeof args === 'object' ? args : {}), prompt: String(prompt ?? '') })
  }
  if (!window.llm) window.llm = llm
})()`
}
