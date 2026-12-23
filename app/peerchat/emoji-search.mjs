export const PEERCHAT_EMOJI_SEARCH_MAX_CHARACTERS = 64

// Unicode's groups, in a keyboard's order. See assets/peerchat/emoji-groups.json.
export const PEERCHAT_EMOJI_GROUPS = ['smileys', 'people', 'animals', 'food', 'travel', 'activities', 'objects', 'symbols', 'flags']

// The shape of one emoji: a picture, with a skin tone or joined to others, a
// flag, a keycap or a tag sequence.
const ONE_EMOJI = /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*[\u{E0020}-\u{E007E}]*\u{E007F}?)$/u
const MAX_EMOJI_LENGTH = 32

export function createPeerChatEmojiEntries (emojiKeywords) {
  if (!emojiKeywords || typeof emojiKeywords !== 'object' || Array.isArray(emojiKeywords)) return []

  return Object.entries(emojiKeywords)
    .filter(([emoji, keywords]) => emoji && Array.isArray(keywords))
    .map(([emoji, keywords]) => ({
      emoji,
      keywords: keywords.filter((keyword) => typeof keyword === 'string')
    }))
}

// The entries for what is typed, those with a word starting with it first,
// so "cat" finds the cats before "intoxicated".
export function filterPeerChatEmojiEntries (entries, query) {
  if (!Array.isArray(entries)) return []
  const normalizedQuery = typeof query === 'string'
    ? query.trim().toLowerCase().slice(0, PEERCHAT_EMOJI_SEARCH_MAX_CHARACTERS)
    : ''
  if (!normalizedQuery) return entries

  const starting = []
  const containing = []
  for (const entry of entries) {
    const keywords = entry.keywords.map((keyword) => keyword.toLowerCase())
    if (entry.emoji === normalizedQuery || keywords.some((keyword) => startsWord(keyword, normalizedQuery))) {
      starting.push(entry)
    } else if (keywords.some((keyword) => keyword.includes(normalizedQuery))) {
      containing.push(entry)
    }
  }
  return [...starting, ...containing]
}

function startsWord (keyword, query) {
  return keyword.startsWith(query) || keyword.includes(`_${query}`) || keyword.includes(` ${query}`)
}

/** Each group's entries, in Unicode's order, for the picker's sections. */
export function groupPeerChatEmojiEntries (entries, groups) {
  if (!Array.isArray(entries) || !groups || typeof groups !== 'object') return []
  const byEmoji = new Map(entries.map((entry) => [entry.emoji, entry]))
  return PEERCHAT_EMOJI_GROUPS
    .map((id) => ({
      id,
      entries: (Array.isArray(groups[id]) ? groups[id] : []).map((emoji) => byEmoji.get(emoji)).filter(Boolean)
    }))
    .filter((group) => group.entries.length > 0)
}

// One emoji typed with the keyboard (a skin tone, a flag, one newer than the
// list), or ''. Only its shape is checked: the backend decides if it may be a
// reaction (backend/peerchat/protocol.mjs).
export function typedPeerChatEmoji (query) {
  const value = typeof query === 'string' ? query.trim() : ''
  return value.length <= MAX_EMOJI_LENGTH && ONE_EMOJI.test(value) ? value : ''
}
