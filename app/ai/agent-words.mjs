// What AI Chat says about agents, in the language picked: a step in a few
// words, an ask before a write, the notes about the model, why an agent or
// an invite was refused. The backend sends kinds, counts and codes
// (backend/ai/agents.mjs); the words are made here, so they translate, and
// they are the same words PeerSky Desktop uses. Plain JavaScript, so node
// tests read it.

import { t, tp } from '../i18n/i18n.mjs'
import { describeAIError } from '../settings/ai-state.mjs'

// The most of each field the editor takes, as the SDK holds an agent to
// (normalizeAgent's AGENT_FIELDS: a test keeps the two the same).
export const AGENT_LIMITS = Object.freeze({
  name: 60,
  instructions: 8000,
  knows: 32,
  starters: 4,
  starter: 200,
  style: 300,
  files: 8
})

// The app icons an agent's picture may be. An agent from PeerSky Desktop may
// have one of an app the phone does not have: it shows as AI Chat's.
export const AGENT_ICON_IDS = Object.freeze(['ai-chat', 'p2pmd', 'hyperdrive', 'peerchat', 'peertunes'])
export const AGENT_DEFAULT_PICTURE = 'icon:ai-chat'
// Pictures to pick from, the same ones as on PeerSky Desktop. Any one emoji
// can be typed too.
export const AGENT_EMOJI = Object.freeze(['🤖', '📚', '🔎', '📝', '🗂️', '🧭', '💡', '📅', '🧪', '🛒', '✈️', '🍳', '💬', '🎧', '🌱', '⭐'])

export const AGENT_SWITCHES = Object.freeze(['webSearch', 'readPages', 'readNotes', 'writeNotes', 'openTabs'])
export const AGENT_STYLE_KINDS = Object.freeze(['none', 'short', 'detailed', 'table', 'custom'])

/** An agent's picture as the screen draws it: an emoji, or one of the app's icons. */
export function agentPicture (picture) {
  const value = typeof picture === 'string' ? picture : ''
  if (value.startsWith('icon:')) {
    const id = value.slice(5)
    return { icon: AGENT_ICON_IDS.includes(id) ? id : 'ai-chat', emoji: '' }
  }
  return value ? { icon: '', emoji: value } : { icon: 'ai-chat', emoji: '' }
}

/** A new agent, as the editor opens on it. */
export function newAgentDraft () {
  return {
    name: '',
    picture: AGENT_EMOJI[0],
    instructions: '',
    knows: [],
    tools: { webSearch: false, readPages: false, readNotes: false, writeNotes: false, openTabs: false },
    ask: { writeNotes: 'ask' },
    model: { kind: 'auto' },
    memory: true,
    aboutMe: true,
    starters: [],
    style: { kind: 'none', text: '' }
  }
}

/** What each switch under "What it may do" says. */
export function agentSwitchLabel (name) {
  switch (name) {
    case 'webSearch': return t('Search the web')
    case 'readPages': return t('Read web pages')
    case 'readNotes': return t('Read your notes')
    case 'writeNotes': return t('Write your notes')
    case 'openTabs': return t('Open tabs')
    default: return ''
  }
}

/** The switches that are on, in words, for an invite about to be added. */
export function agentToolLines (tools) {
  return AGENT_SWITCHES.filter((name) => tools?.[name] === true).map(agentSwitchLabel)
}

/**
 * Whether an agent can change anything (write a note, open a tab), so an
 * invite says each change asks first. One that only answers or reads
 * changes nothing. PeerSky Desktop goes by the same rule.
 */
export function agentCanChange (tools) {
  return tools?.writeNotes === true || tools?.openTabs === true
}

export function agentStyleLabel (kind) {
  switch (kind) {
    case 'short': return t('Short')
    case 'detailed': return t('Detailed')
    case 'table': return t('A table')
    case 'custom': return t('Your own')
    default: return t('No preference')
  }
}

/**
 * The two agents PeerSky comes with, in the language shown when they are
 * first made: their name, instructions and starters, by id. The backend
 * keeps the SDK's switches for them.
 */
export function agentStockWords () {
  return {
    researcher: {
      name: t('Researcher'),
      instructions: t('You find things out on the web for me. Search, read the pages that look best, and answer from what they say, with the links you used. If the pages disagree, say so. When I ask you to keep what you found, write it to a note.'),
      starters: [t('Find out what is new in'), t('Compare these two for me:'), t('Read this page and tell me what matters:')]
    },
    'notes-helper': {
      name: t('Notes helper'),
      instructions: t('You help me with my P2PMD notes. Find the note I mean, read it before you change it, and keep what is already there unless I ask you to remove it. Tell me what you changed.'),
      starters: [t('What notes do I have?'), t('Tidy up my note'), t('Add this to my note')]
    }
  }
}

/** The line under an agent's name in the list. */
export function agentAbout (agent) {
  if (agent?.stock === 'researcher') return t('Finds things on the web and reads the pages. Asks before it writes what it found to a note.')
  if (agent?.stock === 'notes-helper') return t('Reads and edits your notes. Asks before every change.')
  return typeof agent?.about === 'string' ? agent.about : ''
}

function countOf (value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 1
}

// What a step that changes something wants to do, is doing or did.
function changeWords (step, form) {
  const host = step.host || step.url || ''
  const name = step.name || ''
  if (step.kind === 'tab') {
    if (form === 'wants') return t('Wants to open {host}', { host })
    if (form === 'doing') return t('Opening {host}', { host })
    return form === 'did' ? t('Opened {host}', { host }) : t('Could not open {host}', { host })
  }
  if (step.kind === 'page') {
    if (form === 'wants') return t('Wants to read {host}', { host })
    if (form === 'doing') return t('Reading {host}', { host })
    return form === 'did' ? t('Read {host}', { host }) : t('Could not read {host}', { host })
  }
  // A note that is not there yet is made, whichever tool asked.
  const mode = step.mode || (step.kind === 'append' ? 'append' : step.exists ? 'replace' : 'create')
  if (form === 'failed') return t('Could not change the note {name}', { name })
  if (mode === 'create') {
    if (form === 'wants') return t('Wants to make the note {name}', { name })
    return form === 'doing' ? t('Making the note {name}', { name }) : t('Made the note {name}', { name })
  }
  if (mode === 'replace') {
    if (form === 'wants') return t('Wants to replace the note {name}', { name })
    return form === 'doing' ? t('Replacing the note {name}', { name }) : t('Replaced the note {name}', { name })
  }
  const count = countOf(step.lines)
  if (form === 'wants') return tp({ one: 'Wants to add a line to {name}', other: 'Wants to add {count} lines to {name}' }, count, { name })
  if (form === 'doing') return tp({ one: 'Adding a line to {name}', other: 'Adding {count} lines to {name}' }, count, { name })
  return tp({ one: 'Added a line to {name}', other: 'Added {count} lines to {name}' }, count, { name })
}

/**
 * A step in plain words: what the agent is doing, did, wants to do or
 * could not do. step: { kind, status, query?, host?, url?, name?, path?,
 * lines?, exists?, mode? } from the backend.
 */
export function describeAgentStep (step) {
  const status = step?.status
  const done = status === 'done'
  const working = status === 'running'
  // A call that never reached a tool: bad arguments, no such tool.
  if (status === 'refused') return t('A step could not run')
  const changes = step?.kind === 'append' || step?.kind === 'write' || step?.kind === 'tab'
  if (changes || (step?.kind === 'page' && (status === 'asking' || status === 'denied'))) {
    // What the person said no to keeps its line, with the no after it.
    if (status === 'denied') return `${changeWords(step, 'wants')} · ${t('You said no')}`
    // A write that ran by "Don't ask for notes it made" says so.
    if (done && step.unasked === true) return `${changeWords(step, 'did')} · ${t('Not asked')}`
    return changeWords(step, status === 'asking' ? 'wants' : working ? 'doing' : done ? 'did' : 'failed')
  }
  const host = step?.host || step?.url || ''
  const name = step?.name || ''
  switch (step?.kind) {
    case 'search':
      if (done) return t('Searched for {query}', { query: step.query || '' })
      if (working) return t('Searching for {query}', { query: step.query || '' })
      // A search with words from what PeerSky remembers asks first.
      if (status === 'asking') return t('Wants to search for {query}', { query: step.query || '' })
      if (status === 'denied') return `${t('Wants to search for {query}', { query: step.query || '' })} · ${t('You said no')}`
      return t('Could not search for {query}', { query: step.query || '' })
    case 'page':
      if (done) return t('Read {host}', { host })
      if (working) return t('Reading {host}', { host })
      return t('Could not read {host}', { host })
    case 'notes':
      if (done) return t('Looked at your notes')
      if (working) return t('Looking at your notes')
      return t('Could not look at your notes')
    case 'note':
      if (done) return t('Read the note {name}', { name })
      if (working) return t('Reading the note {name}', { name })
      return t('No note named {name}', { name })
    case 'file':
      if (done) return t('Read {path}', { path: step.path || '' })
      if (working) return t('Reading {path}', { path: step.path || '' })
      return t('Could not read {path}', { path: step.path || '' })
    default:
      return t('A step could not run')
  }
}

/** How a step is marked beside its words. */
export function agentStepMark (step) {
  switch (step?.status) {
    case 'done': return 'done'
    case 'asking': return 'asking'
    case 'running': return 'running'
    case 'denied': return 'denied'
    default: return 'failed'
  }
}

/**
 * The rows of an agent chat: each message, then the answer on its way. That
 * answer has the row its kept answer gets (a resumed one, the row of the
 * answer it goes on from), so when the run ends the same row is drawn again
 * with it, not taken away for a new one.
 *
 * @template M, L
 * @param {M[]} messages
 * @param {L | null} live
 */
export function agentChatRows (messages, live) {
  const rows = messages.map((message, index) => message.role === 'user'
    ? { key: `u${index}`, kind: 'user', content: message.content, at: index }
    : { key: `a${index}`, kind: 'answer', message, last: index === messages.length - 1 && !live })
  if (live) rows.push({ key: `a${messages.length}`, kind: 'live', live })
  return rows
}

/**
 * What a run on its way does between steps, before its words: thinking, or
 * waiting on a device (wait, said already). '' while a step works or asks,
 * or once it writes.
 */
export function agentWorkingLine (steps, { text = '', wait = '' } = {}) {
  if (text !== '') return ''
  if (wait) return wait
  return steps.some((step) => step?.status === 'running' || step?.status === 'asking') ? '' : t('Thinking…')
}

/**
 * An ask before a write, from the SDK's preview: the question, a line
 * under it when there is more to say, a warning for a replace, and what is
 * shown in full, the note's text or the whole address. diff, only for
 * lines put in the middle of a note: the line they go after (' ') and
 * them ('+'). ask: { tool, preview, again }.
 */
export function describeAgentAsk (ask) {
  const preview = ask?.preview && typeof ask.preview === 'object' ? ask.preview : {}
  const again = ask?.again === true ? t('It may have done this already before PeerSky closed. Do it again?') : ''
  const name = typeof preview.name === 'string' ? preview.name : ''
  const said = (title, body, { detail = '', warning = '', address = false } = {}) => ({ title, detail, warning, again, body, address })
  if (preview.kind === 'note') {
    const text = typeof preview.text === 'string' ? preview.text : ''
    if (preview.mode === 'create') return said(t('Make the note {name}?', { name }), text)
    if (preview.mode === 'replace') {
      return said(t('Replace the note {name}?', { name }), text, {
        // Said plainly, so it cannot be taken for an add.
        detail: tp({ one: 'It has 1 line now and will have {after}.', other: 'It has {count} lines now and will have {after}.' }, Number(preview.before) || 0, { after: Number(preview.after) || 0 }),
        warning: t('This replaces everything in the note.')
      })
    }
    const added = said(tp({ one: 'Add a line to {name}?', other: 'Add {count} lines to {name}?' }, countOf(preview.lines), { name }), text)
    // Lines put in a list (insert_note) show under the line they go after,
    // as the desktop shows them.
    if (typeof preview.afterLine === 'string' && preview.afterLine) added.diff = [' ' + preview.afterLine, ...text.split('\n').map((line) => '+' + line)]
    return added
  }
  const url = typeof preview.url === 'string' ? preview.url : ''
  if (preview.kind === 'tab') return said(t('Open this in a new tab?'), url, { address: true })
  if (preview.kind === 'page') {
    return said(t('Read this page?'), url, { detail: t('The address did not come from you or from a page it read.'), address: true })
  }
  if (preview.kind === 'search') {
    // Words it has only from memory would go to the search site.
    const words = (Array.isArray(preview.remembered) ? preview.remembered : []).filter((word) => typeof word === 'string' && word.trim()).slice(0, 8).map((word) => word.trim().slice(0, 40))
    return said(t('Search the web for this?'), typeof preview.query === 'string' ? preview.query : '', {
      detail: words.length > 0 ? t('It has these words from what PeerSky remembers about you: {words}.', { words: words.join(t(', ')) }) : t('Some words come from what PeerSky remembers about you.')
    })
  }
  // A tool this build does not know: it is shown as it came, and can only
  // be refused or allowed as a whole.
  return said(t('Allow this?'), JSON.stringify(preview, null, 2).slice(0, 4000))
}

/**
 * The note about the model an agent would run on now, or '' when there is
 * nothing to say. pick: the backend's { ok, weak, local } or { ok: false,
 * reason, local, none }, none when there is no model at all yet: no mesh,
 * and none on this device.
 */
export function describeAgentModel (pick) {
  if (!pick || typeof pick !== 'object') return ''
  if (pick.ok === true) return pick.weak === true ? t('Only a small model is available. This agent may not work well.') : ''
  if (pick.none === true) return t('There is no model on your devices yet. Get one in Settings.')
  if (pick.local === true) return t('This device has no model that can use tools.')
  if (pick.reason === 'unknown-model') return t('That model is not on your devices now. Choose another one.')
  return t('No model in your mesh can use tools. Add a bigger one in Settings.')
}

/**
 * Why a run failed, in words.
 * @param {unknown} code The backend's code.
 * @param {string} [reason] Why there was no route, when it says.
 * @param {any} [detail] The reply, for what else it says (why).
 */
export function describeAgentError (code, reason = '', detail = null) {
  const bare = typeof code === 'string' ? code.replace(/^ERR_/, '') : ''
  if (bare === 'NO_ROUTE' && (reason === 'no-model' || reason === 'unknown-model')) {
    return describeAgentModel({ ok: false, reason, local: detail?.why === 'local', none: detail?.why === 'none' })
  }
  if (bare === 'NOT_AGENT_ROUTE' || bare === 'PUBLIC_ROUTE') return t('This agent stopped: the answer was not kept on your own devices.')
  if (bare === 'NOT_LOCAL') return t('This agent runs on this device only, and this device could not run it now.')
  if (bare === 'CLOSED') return t('PeerSky left the screen, so the agent stopped.')
  return describeAIError(code, reason, detail)
}

/**
 * Why an agent was not saved: which field, in words. tablet: an iPad or an
 * Android tablet, which says this device where a phone says this phone.
 */
export function describeAgentSaveError (reply, { tablet = false } = {}) {
  if (reply?.code === 'ERR_BAD_AGENT') {
    if (reply.field === 'name') return reply.reason === 'missing' ? t('Give the agent a name.') : t('That name is too long.')
    if (reply.field === 'picture') return t('The picture must be one emoji or an icon.')
    if (reply.field === 'knows') return t('One of the things it knows cannot be used. A link must be a public web address.')
    if (reply.reason === 'too-long') return t('That is too long.')
  }
  if (reply?.code === 'ERR_TOO_MANY_AGENTS') {
    return tablet ? t('This device has as many agents as it keeps. Delete one first.') : t('This phone has as many agents as it keeps. Delete one first.')
  }
  return describeAIError(reply?.code)
}

/** Why an invite was not read or added. */
export function describeAgentInviteError (reply, { tablet = false } = {}) {
  if (reply?.code === 'ERR_BAD_INVITE') {
    return reply.reason === 'cut' ? t('This invite is cut or too long.') : t('This is not an agent invite.')
  }
  return describeAgentSaveError(reply, { tablet })
}

/** A web address typed for "Add a link", as an agent may keep it, or ''. */
export function agentLinkFrom (text) {
  const typed = typeof text === 'string' ? text.trim() : ''
  if (!typed || typed.length > 2048 || /\s/.test(typed)) return ''
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
    if (!url.hostname.includes('.') || url.username || url.password) return ''
    return url.href
  } catch {
    return ''
  }
}

/**
 * The agent the editor saves: its fields as typed, trimmed to what an agent
 * may be. The backend checks it again and says which field is wrong.
 */
export function agentFromDraft (draft) {
  const style = AGENT_STYLE_KINDS.includes(draft?.style?.kind) ? draft.style.kind : 'none'
  const starters = (Array.isArray(draft?.starters) ? draft.starters : [])
    .map((starter) => (typeof starter === 'string' ? starter.replace(/\s+/g, ' ').trim() : ''))
    .filter(Boolean)
    .slice(0, AGENT_LIMITS.starters)
  const tools = {}
  for (const name of AGENT_SWITCHES) tools[name] = draft?.tools?.[name] === true
  return {
    ...(typeof draft?.id === 'string' && draft.id ? { id: draft.id } : {}),
    name: typeof draft?.name === 'string' ? draft.name.trim() : '',
    picture: typeof draft?.picture === 'string' && draft.picture.trim() ? draft.picture.trim() : AGENT_DEFAULT_PICTURE,
    instructions: typeof draft?.instructions === 'string' ? draft.instructions : '',
    knows: Array.isArray(draft?.knows) ? draft.knows.slice(0, AGENT_LIMITS.knows) : [],
    tools,
    ask: { writeNotes: tools.writeNotes && draft?.ask?.writeNotes === 'own' ? 'own' : 'ask' },
    model: draft?.model?.kind === 'device'
      ? { kind: 'device' }
      : draft?.model?.kind === 'name' && typeof draft.model.name === 'string' && draft.model.name ? { kind: 'name', name: draft.model.name } : { kind: 'auto' },
    memory: draft?.memory !== false,
    // Memory off turns this off too.
    aboutMe: draft?.memory !== false && draft?.aboutMe !== false,
    starters,
    style: style === 'custom'
      ? (typeof draft.style.text === 'string' && draft.style.text.trim() ? { kind: 'custom', text: draft.style.text.trim() } : { kind: 'none', text: '' })
      : { kind: style, text: '' }
  }
}

/** A thing an agent knows, as one line in the editor. */
export function describeAgentKnows (item) {
  switch (item?.kind) {
    case 'note': return { kind: 'note', title: item.name || '', detail: '' }
    case 'file': return { kind: 'file', title: item.name || '', detail: '' }
    case 'link': return { kind: 'link', title: item.url || '', detail: '' }
    case 'drive': return { kind: 'drive', title: item.name || '', detail: item.path && item.path !== '/' ? item.path : '' }
    default: return { kind: '', title: '', detail: '' }
  }
}

/**
 * A file or folder the Hyperdrive app listed, as something an agent may be
 * given: its drive, its name and its path there. null for anything else.
 */
export function agentDriveItem (recent) {
  const url = typeof recent?.url === 'string' ? recent.url : ''
  const match = /^hyper:\/\/([a-z0-9]{52,64})(\/[^?#]*)?/i.exec(url)
  if (!match) return null
  let path = '/'
  try {
    path = decodeURIComponent(match[2] || '/')
  } catch {
    return null
  }
  if (recent.type === 'directory' && !path.endsWith('/')) path += '/'
  const name = typeof recent.name === 'string' && recent.name.trim() ? recent.name.trim().slice(0, 120) : match[1].slice(0, 12)
  return { kind: 'drive', drive: match[1], name, path }
}
