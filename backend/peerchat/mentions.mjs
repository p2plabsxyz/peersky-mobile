/**
 * A mention is "@" and a name someone in the room goes by. Names can have
 * spaces, and a person's other devices have a fixed label after an "@"
 * ("ada@mobile", see device-link.mjs), so a mention is read against the names
 * the room knows, the longest first. "@ada@mobile" is ada's phone, not ada
 * with "@mobile" after it, and "@ada how are you" is ada, not someone called
 * "ada how are you". An "@" straight after a letter or digit is part of an
 * address, not a mention.
 *
 * Shared with desktop (PeerChat lib/mentions.js).
 */
const MAX_NAME = 50
const NAME = /^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*(?:@(?:mobile|desktop[0-9]{0,3}))?$/
const LABEL = /@(?:mobile|desktop[0-9]{0,3})$/
const WORD = /[A-Za-z0-9_]/

function knownNames (names) {
  const byLower = new Map()
  for (const name of Array.isArray(names) ? names : []) {
    if (typeof name !== 'string' || name.length > MAX_NAME || !NAME.test(name)) continue
    const lower = name.toLowerCase()
    if (!byLower.has(lower)) byLower.set(lower, name)
  }
  return [...byLower.values()].sort((left, right) => right.length - left.length)
}

/**
 * Each mention in text, in order, as { start, end, name }: start at the "@",
 * end just past the name, and the name as the room knows it.
 */
export function findMentions (text, names) {
  const value = typeof text === 'string' ? text : ''
  if (!value.includes('@')) return []
  const known = knownNames(names)
  if (known.length === 0) return []
  const lower = value.toLowerCase()
  const found = []
  let from = 0
  for (let at = value.indexOf('@'); at !== -1; at = value.indexOf('@', from)) {
    from = at + 1
    if (at > 0 && WORD.test(value[at - 1])) continue
    const name = known.find((candidate) => lower.startsWith(candidate.toLowerCase(), at + 1))
    if (!name) continue
    found.push({ start: at, end: at + 1 + name.length, name })
    from = at + 1 + name.length
  }
  return found
}

/** The person a name is, without the device label. */
export function personName (name) {
  return typeof name === 'string' ? name.replace(LABEL, '') : ''
}

/**
 * Whether text mentions this person on any of their devices: "@ada@mobile"
 * reaches ada's desktop too. ownNames are this device's names, with and
 * without its label.
 */
export function mentionsPerson (text, names, ownNames) {
  const mine = (Array.isArray(ownNames) ? ownNames : []).filter((name) => typeof name === 'string' && name)
  const own = new Set(mine.map((name) => personName(name).toLowerCase()))
  if (own.size === 0) return false
  const all = [...(Array.isArray(names) ? names : []), ...mine]
  return findMentions(text, all).some((mention) => own.has(personName(mention.name).toLowerCase()))
}

/**
 * The order @ offers people in. A closer match to what was typed comes first:
 * a name that starts with it, then a name with a word that starts with it,
 * then the rest. Then whoever is online or away, and then everyone else. In
 * each of those, whoever joined the room last comes first, and names that
 * still tie go by the alphabet. A join time is the one a person gave when this
 * phone first heard them join, and never later than that moment, so nobody
 * moves up the list by claiming a newer one later. Someone whose join this
 * phone never heard goes after everyone whose join it did.
 *
 * people: [{ username, online, joinedAt }], online true for away as well.
 */
export function orderMentionCandidates (people, query = '') {
  const typed = String(query || '').toLowerCase()
  const match = (name) => {
    const lower = name.toLowerCase()
    if (lower.startsWith(typed)) return 0
    return lower.split(/\s+/).some((word) => word.startsWith(typed)) ? 1 : 2
  }
  const joined = (person) => (Number.isFinite(person.joinedAt) && person.joinedAt > 0 ? person.joinedAt : 0)
  const byName = (left, right) => {
    const a = left.toLowerCase()
    const b = right.toLowerCase()
    if (a !== b) return a < b ? -1 : 1
    return left < right ? -1 : left > right ? 1 : 0
  }
  return (Array.isArray(people) ? people : [])
    .filter((person) => person && typeof person.username === 'string')
    .map((person) => ({ person, rank: match(person.username) }))
    .sort((left, right) => left.rank - right.rank ||
      Number(right.person.online === true) - Number(left.person.online === true) ||
      joined(right.person) - joined(left.person) ||
      byName(left.person.username, right.person.username))
    .map(({ person }) => person)
}

/**
 * Where the mention being typed starts: the "@" before the caret with a
 * space, or nothing, before it. A label's "@" ("@ada@mo") belongs to the
 * name, so the "@" before that one is the start. -1 when nothing is being
 * mentioned.
 */
export function mentionQueryStart (before) {
  const text = typeof before === 'string' ? before : ''
  let at = text.lastIndexOf('@')
  if (at > 0 && /\S/.test(text[at - 1])) at = text.lastIndexOf('@', at - 1)
  if (at === -1 || (at > 0 && /\S/.test(text[at - 1]))) return -1
  return at
}
