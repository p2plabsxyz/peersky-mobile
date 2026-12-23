// Edited questions in AI Chat keep their versions ("‹ 2/3 ›"), each with what came
// after it. The version on screen is the chat the model and memory see; agents keep
// none. A question holds versions: [{ content, after }] and version, the one shown.

export const MAX_VERSIONS = 10

// Edits the question at `index` to `content`, keeping its old words and what
// followed as a version. Past MAX_VERSIONS the oldest goes, never the one edited
// from. null when the message is not a question.
export function editQuestion (messages, index, content) {
  const asked = messages?.[index]
  if (asked?.role !== 'user') return null
  const versions = versionsOf(asked) || [{ content: asked.content, after: [] }]
  let at = versionsOf(asked) ? asked.version : 0
  versions[at] = { content: asked.content, after: messages.slice(index + 1) }
  versions.push({ content, after: [] })
  while (versions.length > MAX_VERSIONS) {
    const oldest = at === 0 ? 1 : 0
    versions.splice(oldest, 1)
    if (oldest < at) at -= 1
  }
  return [...messages.slice(0, index), { ...asked, content, versions, version: versions.length - 1 }]
}

// Shows version `to` of the question at `index`, with what came after it. The
// same array when there is no such version or it is already shown.
export function showVersion (messages, index, to) {
  const asked = messages?.[index]
  const versions = asked?.role === 'user' ? versionsOf(asked) : null
  if (!versions || !Number.isSafeInteger(to) || to < 0 || to >= versions.length || to === asked.version) return messages
  const shown = versions[to]
  versions[asked.version] = { content: asked.content, after: messages.slice(index + 1) }
  versions[to] = { content: shown.content, after: [] }
  return [...messages.slice(0, index), { ...asked, content: shown.content, versions, version: to }, ...shown.after]
}

/** Which version of a question is on screen, from 1, and how many it has, or null for one never edited. */
export function questionVersion (message) {
  const versions = message?.role === 'user' ? versionsOf(message) : null
  return versions && versions.length > 1 ? { at: message.version + 1, of: versions.length } : null
}

// A copy of a question's versions, when they are whole: every one with its
// words and what came after it, and the one on screen among them.
function versionsOf (message) {
  const list = message.versions
  if (!Array.isArray(list) || list.length === 0 || !Number.isSafeInteger(message.version) || message.version < 0 || message.version >= list.length) return null
  if (!list.every((version) => typeof version?.content === 'string' && Array.isArray(version.after))) return null
  return list.slice()
}
