// What is typed in a chat's message box and not sent yet, in AI Chat's own
// chats and in agents' alike. It waits there while another chat is shown,
// and past a restart in a private file the chat key locks, as the chats are
// (agent-run-watch.ts reads and writes it). Bounded: the oldest go first.

export const AI_DRAFTS_FILE = 'ai-drafts.json'
const KEY = /^[A-Za-z0-9_-]{1,64}[:/][0-9A-Za-z-]{1,64}$/

/**
 * Where an agent chat's draft is kept: its new chat, or a chat by its id.
 * @param {string} agentId
 * @param {string | null} [chatId]
 * @returns {string}
 */
export function agentDraftKey (agentId, chatId = null) {
  return `${agentId}:${chatId || 'new'}`
}

/**
 * Where one of AI Chat's own chats keeps its draft: by its id once it has
 * a message, and a new chat's, which a restart opens, as "new".
 * @param {string} chatId
 * @param {{ started?: boolean }} [options]
 * @returns {string}
 */
export function aiChatDraftKey (chatId, { started = false } = {}) {
  return `ai/${started ? chatId : 'new'}`
}

/**
 * The drafts. onChange runs after each change, to keep them.
 * @param {{ max?: number, chars?: number, total?: number, onChange?: () => void }} [options]
 */
export function createChatDrafts ({ max = 50, chars = 32000, total = 200000, onChange = () => {} } = {}) {
  /** @type {Map<string, string>} */
  const drafts = new Map()

  function fit () {
    let size = 0
    for (const text of drafts.values()) size += text.length
    while (drafts.size > max || size > total) {
      const oldest = drafts.keys().next().value
      size -= drafts.get(oldest).length
      drafts.delete(oldest)
    }
  }

  function put (key, text) {
    const value = typeof text === 'string' ? text.slice(0, chars) : ''
    if (typeof key !== 'string' || !KEY.test(key) || !value.trim()) return false
    drafts.set(key, value)
    return true
  }

  return {
    /** @param {string} key @returns {string} */
    get: (key) => drafts.get(key) || '',
    /** @param {string} key @param {string} text */
    set (key, text) {
      const was = drafts.get(key)
      drafts.delete(key)
      put(key, text)
      fit()
      if (drafts.get(key) !== was) onChange()
    },
    /** @param {string} key */
    delete (key) {
      if (drafts.delete(key)) onChange()
    },
    /** An agent deleted: its chats' drafts go with it. @param {string} agentId */
    forget (agentId) {
      let gone = false
      for (const key of [...drafts.keys()]) if (key.startsWith(`${agentId}:`)) gone = drafts.delete(key) || gone
      if (gone) onChange()
    },
    /** Clear AI memory: every chat's draft goes with the chats. */
    clear () {
      if (!drafts.size) return
      drafts.clear()
      onChange()
    },
    /**
     * What a file kept, under what was typed since PeerSky started: a draft
     * of this run is newer than the file's.
     * @param {string | null} text
     */
    restore (text) {
      const kept = parseChatDrafts(text)
      const now = [...drafts]
      drafts.clear()
      for (const [key, value] of Object.entries(kept)) put(key, value)
      for (const [key, value] of now) {
        drafts.delete(key)
        drafts.set(key, value)
      }
      fit()
    },
    /** The file's text, oldest first. */
    serialize: () => JSON.stringify({ v: 1, drafts: Object.fromEntries(drafts) })
  }
}

/**
 * The drafts a file holds, checked as it is read: keys of a chat, text of
 * a draft. Anything else is left out.
 * @param {string | null} text
 * @returns {Record<string, string>}
 */
export function parseChatDrafts (text) {
  let value = null
  try {
    value = typeof text === 'string' ? JSON.parse(text) : null
  } catch {}
  const drafts = value && typeof value === 'object' && value.drafts && typeof value.drafts === 'object' && !Array.isArray(value.drafts) ? value.drafts : {}
  const out = {}
  for (const [key, draft] of Object.entries(drafts)) {
    if (KEY.test(key) && typeof draft === 'string' && draft.trim()) out[key] = draft
  }
  return out
}
