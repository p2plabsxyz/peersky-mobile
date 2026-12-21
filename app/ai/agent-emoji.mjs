// The emoji an agent's picture can be picked from (AgentEditor.tsx): every
// emoji PeerChat has, found by its words with PeerChat's own search
// (peerchat/emoji-search.mjs). PeerSky Desktop's picker finds them the same
// way (src/pages/p2p/ai-chat/emoji-picker.js).
import { createPeerChatEmojiEntries, filterPeerChatEmojiEntries } from '../peerchat/emoji-search.mjs'

/** The emoji for what is typed, those with a word starting with it first. */
export const findAgentEmoji = filterPeerChatEmojiEntries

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
