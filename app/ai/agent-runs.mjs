// Agent runs on their way, for as long as the app runs. A run is the
// backend's (backend/ai/agents.mjs): it goes on while the person opens
// another chat, another agent or another tab, as it does on the desktop.
// This keeps reading each run at a slow pace, since the backend stops a run
// nobody reads, and tells the list of chats which chats are working, which
// wait for the person's Allow, and when one is done. The chat on screen
// reads its own run at the chat's pace (AgentChat.tsx).
//
// Nothing here answers an ask or stops a run: an ask waits in its chat until
// the person answers it there, or the run ends (Stop, the chat deleted, AI
// off, or PeerSky away from the screen for too long). No DOM and no React
// here, so tests run it as it is (test/platform/ai-agents.test.mjs).

// How often a run not on screen is read: well inside the backend's 30
// seconds for a run nobody reads.
export const AGENT_RUN_PACE_MS = 1500
const MAX_FAILURES = 3
// A read that says the run is gone, or that nothing will answer for it.
const GONE = new Set(['ERR_NOT_FOUND', 'ERR_AI_DISABLED', 'ERR_BAD_REQUEST'])
const RUN_ID = /^[0-9a-f]{32}$/
const ID = /^[A-Za-z0-9_-]{1,64}$/

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * keepAwake(on): the screen stays on while any run is at work, as iOS stops
 * PeerSky soon after the screen locks. pace and delay are for the tests.
 *
 * @param {{ keepAwake?: (on: boolean) => void, pace?: number, delay?: (ms: number) => Promise<unknown> }} [options]
 */
export function createAgentRuns ({ keepAwake = () => {}, pace = AGENT_RUN_PACE_MS, delay = wait } = {}) {
  // By chat id: { runId, agentId, chatId, asking }.
  /** @type {Map<string, { runId: string, agentId: string, chatId: string, asking: boolean }>} */
  const runs = new Map()
  const listeners = new Set()
  let state = { runs: new Map(), ended: 0 }
  let awake = false

  function changed ({ ended = false } = {}) {
    state = { runs: new Map(runs), ended: state.ended + (ended ? 1 : 0) }
    const on = runs.size > 0
    if (on !== awake) {
      awake = on
      try { keepAwake(on) } catch {}
    }
    for (const listener of [...listeners]) {
      try { listener() } catch {}
    }
  }

  async function follow (read, runId, chatId) {
    let failures = 0
    let turn = 0
    let from = 0
    let stepsVersion = -1
    while (runs.get(chatId)?.runId === runId) {
      let reply
      try {
        reply = await read({ runId, version: 0, turn, from, stepsVersion, waitMs: 0 })
      } catch {
        reply = { ok: false, code: 'ERR_FAILED' }
      }
      const current = runs.get(chatId)
      if (current?.runId !== runId) return
      if (!reply || reply.ok !== true) {
        failures += 1
        if (GONE.has(reply?.code) || failures >= MAX_FAILURES) break
        await delay(400 * failures)
        continue
      }
      failures = 0
      // Only where it is: the words it writes are the chat's to read.
      if (Number.isSafeInteger(reply.turn)) turn = reply.turn
      if (Number.isSafeInteger(reply.next)) from = reply.next
      if (Number.isSafeInteger(reply.stepsVersion)) stepsVersion = reply.stepsVersion
      const asking = reply.ask !== null && typeof reply.ask === 'object'
      if (asking !== current.asking) {
        runs.set(chatId, { ...current, asking })
        changed()
      }
      if (reply.done === true) break
      await delay(pace)
    }
    if (runs.get(chatId)?.runId === runId) {
      runs.delete(chatId)
      changed({ ended: true })
    }
  }

  return {
    /**
     * Follows a run until it ends. read(payload) is the backend's 'read' op
     * for it. A chat has one run at a time: a new one takes its place.
     */
    watch (read, { runId, agentId, chatId }) {
      if (typeof read !== 'function' || !RUN_ID.test(String(runId)) || !ID.test(String(agentId)) || !ID.test(String(chatId))) return
      if (runs.get(chatId)?.runId === runId) return
      runs.set(chatId, { runId, agentId, chatId, asking: false })
      changed()
      follow(read, runId, chatId)
    },

    /** The run of a chat, or null. */
    of (chatId) {
      return runs.get(chatId) || null
    },

    /** { runs: chat id -> run, ended: how many have ended }: a new object at each change. */
    get state () {
      return state
    },

    subscribe (listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

/**
 * Where a chat's draft waits while another chat is shown: an agent's new
 * chat, or a chat by its id.
 *
 * @param {string} agentId
 * @param {string | null} [chatId]
 * @returns {string}
 */
export function agentDraftKey (agentId, chatId = null) {
  return `${agentId}:${chatId || 'new'}`
}

/**
 * Each agent chat's message box keeps what was typed in it while the person
 * is elsewhere, for as long as the app runs. Bounded: the oldest go first.
 */
export function createAgentDrafts ({ max = 100, chars = 32000 } = {}) {
  /** @type {Map<string, string>} */
  const drafts = new Map()
  return {
    /** @param {string} key @returns {string} */
    get: (key) => drafts.get(key) || '',
    /** @param {string} key @param {string} text */
    set (key, text) {
      drafts.delete(key)
      const value = typeof text === 'string' ? text.slice(0, chars) : ''
      if (!value) return
      drafts.set(key, value)
      while (drafts.size > max) drafts.delete(drafts.keys().next().value)
    },
    /** @param {string} key */
    delete: (key) => drafts.delete(key),
    /** An agent deleted: its chats' drafts go with it. @param {string} agentId */
    forget (agentId) {
      for (const key of [...drafts.keys()]) if (key.startsWith(`${agentId}:`)) drafts.delete(key)
    }
  }
}
