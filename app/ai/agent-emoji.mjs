// The emoji an agent's picture can be picked from (AgentEditor.tsx): every
// emoji PeerChat has, found by its words with PeerChat's own search
// (peerchat/emoji-search.mjs). PeerSky Desktop's picker finds them the same
// way (src/pages/p2p/ai-chat/emoji-picker.js).
import { createPeerChatEmojiEntries, filterPeerChatEmojiEntries } from '../peerchat/emoji-search.mjs'

/**
 * The emoji for what is typed. Those with a word that starts with it come
 * first, so "cat" finds the cats before "education".
 * @param {Array<{ emoji: string, keywords: string[] }>} entries
 * @param {unknown} query
 */
export function findAgentEmoji (entries, query) {
  const found = filterPeerChatEmojiEntries(entries, query)
  const q = typeof query === 'string' ? query.trim().toLowerCase() : ''
  if (!q || found === entries) return found
  const starts = (entry) => entry.emoji === q || entry.keywords.some((word) => {
    const w = word.toLowerCase()
    return w.startsWith(q) || w.includes('_' + q)
  })
  return [...found.filter(starts), ...found.filter((entry) => !starts(entry))]
}

let entries = null

/** PeerChat's list, read once, the first time it is wanted. */
export function agentEmojiEntries (read) {
  entries ||= createPeerChatEmojiEntries(read())
  return entries
}

/** An emoji's name to say, from its first word: "grinning cat". */
export function emojiName (entry) {
  return typeof entry?.keywords?.[0] === 'string' ? entry.keywords[0].replaceAll('_', ' ') : entry?.emoji || ''
}
