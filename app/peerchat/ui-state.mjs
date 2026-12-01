export const PEERCHAT_UI_STATE_MAX_BYTES = 300 * 1024
export const PEERCHAT_DRAFT_MAX_CHARACTERS = 64 * 1024
// One unsent message per chat. There used to be one for the whole app, so
// opening another chat threw away what you had typed in the last one.
export const PEERCHAT_MAX_DRAFTS = 30
export const PEERCHAT_DRAFT_PREVIEW_CHARACTERS = 120
// Same depth as desktop, so a phone and a laptop remember about as much.
export const PEERCHAT_RECENT_EMOJI_MAX = 24
// As many as the browser keeps tabs.
export const PEERCHAT_MAX_TAB_ROOMS = 50
// What an unsent message replies to, one per chat like the drafts, sized as
// the backend keeps a reply (backend/peerchat/protocol.mjs).
export const PEERCHAT_MAX_REPLIES = PEERCHAT_MAX_DRAFTS
export const PEERCHAT_REPLY_LIMITS = Object.freeze({ id: 64, sender: 200, sn: 50, text: 200 })

const EMPTY_STATE = Object.freeze({
  activeRoomKey: null,
  drafts: Object.freeze({}),
  recentEmojis: [],
  tabRooms: null,
  replies: Object.freeze({})
})

export function parsePeerChatUiState (serialized) {
  if (typeof serialized !== 'string' || serialized.length > PEERCHAT_UI_STATE_MAX_BYTES) {
    return { ...EMPTY_STATE, drafts: {}, replies: {} }
  }

  try {
    const stored = JSON.parse(serialized)
    // Version 1 kept a single draft for a single room.
    const drafts = stored?.version === 2
      ? stored.drafts
      : stored?.version === 1 && typeof stored.draftRoomKey === 'string'
        ? { [stored.draftRoomKey]: stored.draft }
        : null
    if (!drafts) return { ...EMPTY_STATE, drafts: {}, replies: {} }

    return {
      activeRoomKey: normalizeRoomKey(stored.activeRoomKey),
      drafts: normalizeDrafts(drafts),
      recentEmojis: normalizeRecentEmojis(stored.recentEmojis),
      // None in a file saved before each tab had a chat of its own.
      tabRooms: stored.tabRooms === undefined ? null : normalizeTabRooms(stored.tabRooms),
      // None in a file saved before a reply was kept with its draft.
      replies: normalizeReplies(stored.replies)
    }
  } catch {
    return { ...EMPTY_STATE, drafts: {}, replies: {} }
  }
}

export function serializePeerChatUiState ({ activeRoomKey, drafts, recentEmojis, tabRooms, replies }) {
  const state = {
    version: 2,
    activeRoomKey: normalizeRoomKey(activeRoomKey),
    drafts: normalizeDrafts(drafts),
    recentEmojis: normalizeRecentEmojis(recentEmojis),
    tabRooms: normalizeTabRooms(tabRooms),
    replies: normalizeReplies(replies)
  }
  // The newest come first, so when everything will not fit it is the oldest
  // drafts, and the replies that went with them, that are left out.
  let serialized = JSON.stringify(state)
  const keys = Object.keys(state.drafts)
  while (serialized.length > PEERCHAT_UI_STATE_MAX_BYTES && keys.length > 0) {
    const key = keys.pop()
    delete state.drafts[key]
    delete state.replies[key]
    serialized = JSON.stringify(state)
  }
  return serialized
}

/**
 * What each chat's unsent message replies to, kept with its draft until it is
 * sent or the reply is cancelled. Newest first; no reply removes the room's.
 * Switching chats used to drop it and keep only the words.
 */
export function setPeerChatReply (replies, roomKey, reply) {
  const key = normalizeRoomKey(roomKey)
  const rest = Object.entries(normalizeReplies(replies)).filter(([room]) => room !== key)
  const kept = normalizeReply(reply)
  if (!key) return Object.fromEntries(rest)
  return normalizeReplies(Object.fromEntries(kept ? [[key, kept], ...rest] : rest))
}

/**
 * The drafts with this room's text in it, newest first. Empty text removes the
 * room's draft.
 */
export function setPeerChatDraft (drafts, roomKey, text) {
  const key = normalizeRoomKey(roomKey)
  const rest = Object.entries(normalizeDrafts(drafts)).filter(([room]) => room !== key)
  const draft = normalizeDraft(text)
  if (!key) return Object.fromEntries(rest)
  return normalizeDrafts(Object.fromEntries(draft ? [[key, draft], ...rest] : rest))
}

/**
 * What the chat list shows of a chat's unsent text after "Draft:": its first
 * line with words in it, about as long as a last message there. Only spaces
 * is no draft.
 */
export function peerChatDraftPreview (text) {
  if (typeof text !== 'string') return ''
  const line = /\S[^\r\n\u2028\u2029]*/.exec(text)?.[0] || ''
  // Cut before splitting into characters, so a long draft is not split whole
  // on every draw of the list.
  return Array.from(line.slice(0, 2 * PEERCHAT_DRAFT_PREVIEW_CHARACTERS))
    .slice(0, PEERCHAT_DRAFT_PREVIEW_CHARACTERS).join('').trimEnd()
}

/**
 * Which chat each browser tab shows, so two tabs can be on two chats. Every
 * PeerChat tab used to show the one chat the screen last had open. It is kept
 * here rather than in the tab's address, where the room key would sit in the
 * address bar. Newest first; a tab on the chat list has no entry.
 */
export function setPeerChatTabRoom (tabRooms, tabId, roomKey) {
  const id = normalizeTabId(tabId)
  const rest = Object.entries(normalizeTabRooms(tabRooms)).filter(([tab]) => tab !== id)
  const key = normalizeRoomKey(roomKey)
  if (!id) return Object.fromEntries(rest)
  return normalizeTabRooms(Object.fromEntries(key ? [[id, key], ...rest] : rest))
}

/**
 * The chat a tab opens on. A file saved before tabs had chats of their own
 * knows only the last chat, so the first tab after the update opens that one.
 */
export function peerChatRoomForTab (state, tabId) {
  if (!state?.tabRooms) return normalizeRoomKey(state?.activeRoomKey)
  const id = normalizeTabId(tabId)
  return (id && normalizeRoomKey(state.tabRooms[id])) || null
}

function normalizeTabRooms (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const tabRooms = {}
  for (const [tabId, roomKey] of Object.entries(value)) {
    const id = normalizeTabId(tabId)
    const key = normalizeRoomKey(roomKey)
    if (!id || !key || id in tabRooms) continue
    tabRooms[id] = key
    if (Object.keys(tabRooms).length >= PEERCHAT_MAX_TAB_ROOMS) break
  }
  return tabRooms
}

function normalizeTabId (value) {
  if (typeof value !== 'string') return null
  const id = value.trim()
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null
}

function normalizeDrafts (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const drafts = {}
  for (const [roomKey, text] of Object.entries(value)) {
    const key = normalizeRoomKey(roomKey)
    const draft = normalizeDraft(text)
    if (!key || !draft || key in drafts) continue
    drafts[key] = draft
    if (Object.keys(drafts).length >= PEERCHAT_MAX_DRAFTS) break
  }
  return drafts
}

function normalizeReplies (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const replies = {}
  for (const [roomKey, reply] of Object.entries(value)) {
    const key = normalizeRoomKey(roomKey)
    const kept = normalizeReply(reply)
    if (!key || !kept || key in replies) continue
    replies[key] = kept
    if (Object.keys(replies).length >= PEERCHAT_MAX_REPLIES) break
  }
  return replies
}

// The four fields a reply is sent with. Like the backend, one without an id,
// a sender or any text is no reply.
function normalizeReply (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const field = (text, max) => typeof text === 'string' ? Array.from(text.trim()).slice(0, max).join('') : ''
  const id = field(value.id, PEERCHAT_REPLY_LIMITS.id)
  const sender = field(value.sender, PEERCHAT_REPLY_LIMITS.sender)
  const sn = field(value.sn, PEERCHAT_REPLY_LIMITS.sn)
  const text = field(value.text, PEERCHAT_REPLY_LIMITS.text)
  if (!id || !sender || !text) return null
  return { id, sender, sn: sn || sender, text }
}

/** Most recently used first, no repeats, capped. */
export function recordRecentEmoji (recentEmojis, emoji) {
  const normalized = normalizeEmoji(emoji)
  if (!normalized) return normalizeRecentEmojis(recentEmojis)
  return [normalized, ...normalizeRecentEmojis(recentEmojis).filter((item) => item !== normalized)]
    .slice(0, PEERCHAT_RECENT_EMOJI_MAX)
}

function normalizeRecentEmojis (value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const emojis = []
  for (const item of value) {
    const normalized = normalizeEmoji(item)
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    emojis.push(normalized)
    if (emojis.length >= PEERCHAT_RECENT_EMOJI_MAX) break
  }
  return emojis
}

// A single glyph, which a flag or a family can spend several code points on.
// Anything longer is not an emoji someone picked, so it is not stored.
function normalizeEmoji (value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 24 || /\s/.test(trimmed)) return ''
  return trimmed
}

function normalizeRoomKey (value) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return /^[a-f0-9]{64}$/.test(normalized) ? normalized : null
}

function normalizeDraft (value) {
  if (typeof value !== 'string') return ''
  return Array.from(value).slice(0, PEERCHAT_DRAFT_MAX_CHARACTERS).join('')
}
