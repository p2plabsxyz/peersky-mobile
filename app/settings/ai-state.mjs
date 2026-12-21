// The parts of the AI page and the AI app that are plain logic, kept apart
// from the screens so they can be tested. The backend runs the mesh
// (backend/ai/); these read what it reports and say it in the language picked.
import { modelName, modelNames } from '../../backend/ai/phone-models.mjs'
import { t, tp } from '../i18n/i18n.mjs'

// A mesh code is 'aimesh1' and 55 z32 letters: the 32-byte mesh secret and a
// 2-byte checksum (@p2plabs/peer-llm lib/secret.js). The checksum needs
// BLAKE2b, so the backend checks it; here only the shape is.
export const AI_MESH_CODE_PREFIX = 'aimesh1'
const AI_MESH_CODE = /^aimesh1[ybndrfg8ejkmcpqxot1uwisza345h769]{55}$/
// What a chat or a read-out code may add that is not part of it: spaces, line
// breaks, and the invisible characters some apps put into a long word to wrap
// it. The SDK's decodeInvite drops the same ones.
const CODE_FILLER = /[\s\u00ad\u200b-\u200d\u2060]+/g
// A code with spaces or line breaks from a chat is still short. Anything this
// long is something else on the clipboard.
const MAX_CODE_INPUT = 1024

// The person's devices listed at most: as many as the SDK keeps met
// (MAX_KNOWN_DEVICES), and some connected now. A long list shows a few at a
// time (aiListView).
const MAX_DEVICES = 320
// Strangers' devices listed at most: the 32 the SDK connects to and the 512
// marks it keeps.
const MAX_STRANGERS = 544
// Devices named for one model, or in the memory pool.
const MAX_NAMED = 64
const MAX_MODELS = 128
const MAX_MESHES = 16
// Meshes this phone left, as the SDK keeps them (MAX_LEFT_MESHES).
const MAX_LEFT = 32
// The SDK keeps at most this many marks.
const MAX_MARKS = 512
const MAX_NAME = 64
// A mesh's name, as the SDK keeps it (MESH_NAME_MAX).
export const AI_MESH_NAME_MAX = 40
const MAX_MODEL_NAME = 128

// What the phone calls itself in the mesh, as desktops list it. The mesh
// keeps names to 64 characters.
export const AI_DEFAULT_DEVICE_NAME = 'Phone'

// The markers in Documents that say AI is on or off (app/ai/ai-setting.ts).
// The backend forgets it at every start, so the app keeps it and tells it
// again.
export const AI_ON_FILE_NAME = 'ai-on'
export const AI_OFF_FILE_NAME = 'ai-off'
// Where the backend keeps the AI mesh's files once AI has run
// (AI_MESH_FOLDER in backend/ai/storage.mjs).
export const AI_MESH_FOLDER_NAME = 'ai-mesh'
// The rest of Settings > AI, kept the same way: lending, the public mesh and
// memory, as JSON in Documents.
export const AI_SETTINGS_FILE_NAME = 'ai-settings.json'
// Where the chat and voice models downloaded to this phone are, in
// Documents (AI_MODELS_FOLDER and AI_VOICE_FOLDER in backend/ai/mesh.mjs).
export const AI_MODEL_FOLDER_NAMES = Object.freeze(['ai-models', 'ai-voice'])

// Lending to the person's own devices is on, on battery too unless the
// person asks for only while charging. Strangers get nothing unless the
// person asks. Prompts and answers are remembered on
// this phone, locked, as AI Chat's past chats need, until the person turns
// it off: a file saved with memory off keeps it off. model: the model AI
// Chat starts new chats with, '' for Automatic. web: AI Chat's globe, on
// until it is turned off, and on again when a question needs the web.
export const DEFAULT_AI_PHONE_SETTINGS = Object.freeze({
  lend: true,
  onlyCharging: false,
  publicUse: false,
  publicServe: false,
  memory: true,
  // Share memory with my meshes: what memory keeps, for the person's other
  // devices in the AI mesh to read. Off until turned on.
  shareMemory: false,
  web: true,
  model: ''
})

const MiB = 1024 * 1024
// Free memory moves all the time. The backend hears of it only when it
// moves by this much, or something else changed.
const DEVICE_MEMORY_STEP = 256 * MiB
const MODEL_ID = /^[0-9a-f]{64}$/
const LEND_REASONS = new Set(['off', 'no-engine', 'no-model', 'background', 'hot', 'low-power', 'battery'])

/**
 * Whether AI is on, from the markers in Documents: ai-on, written when it is
 * turned on, and ai-off, when it is turned off. AI is on by default, so a
 * phone with neither has it on, unless AI ran on it before (its ai-mesh
 * folder is there): it was turned off then, before ai-off was written.
 * save: the marker to write, so the answer holds from then on.
 */
export function aiSettingFromMarkers ({ on = false, off = false, ranBefore = false } = {}) {
  if (on) return { on: true, save: null }
  if (off) return { on: false, save: null }
  return ranBefore ? { on: false, save: 'off' } : { on: true, save: 'on' }
}

/** The settings file's text as settings, each one checked. */
export function parseAISettings (text) {
  let raw = null
  try {
    raw = typeof text === 'string' && text ? JSON.parse(text) : null
  } catch {}
  const out = { ...DEFAULT_AI_PHONE_SETTINGS }
  if (!raw || typeof raw !== 'object') return out
  for (const key of Object.keys(DEFAULT_AI_PHONE_SETTINGS)) {
    if (typeof DEFAULT_AI_PHONE_SETTINGS[key] === 'boolean' && typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  if (typeof raw.model === 'string' && MODEL_ID.test(raw.model)) out.model = raw.model
  return out
}

/**
 * What the backend takes of them. Memory stays with the app; the backend
 * hears only whether it is shared, which it is only while memory is on.
 */
export function backendAISettings (settings) {
  const { lend, onlyCharging, publicUse, publicServe, memory, shareMemory } = { ...DEFAULT_AI_PHONE_SETTINGS, ...settings }
  return { lend, onlyCharging, publicUse, publicServe, shareMemory: memory === true && shareMemory === true }
}

/** Whether the phone changed enough to tell the backend again. */
export function aiDeviceChanged (before, after) {
  if (!after) return false
  if (!before) return true
  if (before.charging !== after.charging || before.lowPower !== after.lowPower || before.thermal !== after.thermal) return true
  const step = (value) => Math.floor((Number.isFinite(value) ? value : 0) / DEVICE_MEMORY_STEP)
  return step(before.available) !== step(after.available) || step(before.total) !== step(after.total)
}

/**
 * The timer that reads the phone's state for the backend: it runs only
 * while `wanted()` holds (AI on and PeerSky on the screen). With AI off, or
 * behind another app, there is no timer at all. sync() is called whenever
 * either may have changed; a timer that starts checks once at once.
 */
export function createAIDeviceWatch ({ wanted, check, every, setTimer = setInterval, clearTimer = clearInterval }) {
  let timer = null
  const stop = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  const sync = () => {
    if (!wanted()) return stop()
    if (timer !== null) return
    timer = setTimer(check, every)
    check()
  }
  return { sync, stop, running: () => timer !== null }
}

export function aiDeviceName (name) {
  const value = cleanText(name, MAX_NAME)
  return value || AI_DEFAULT_DEVICE_NAME
}

/**
 * A scanned or pasted mesh code. Spaces, line breaks and capitals do not
 * matter, the way the desktop reads them. Kinds: 'code', 'empty', 'invalid'
 * (not a mesh code at all) or 'incomplete' (one cut short or mistyped).
 */
export function parseAIMeshCode (text) {
  const raw = typeof text === 'string' ? text : ''
  if (raw.length > MAX_CODE_INPUT) return { kind: 'invalid' }
  const value = raw.replace(CODE_FILLER, '').toLowerCase()
  if (!value) return { kind: 'empty' }
  if (!value.startsWith(AI_MESH_CODE_PREFIX)) return { kind: 'invalid' }
  if (!AI_MESH_CODE.test(value)) return { kind: 'incomplete' }
  return { kind: 'code', code: value }
}

/** Why a code was turned down, before it went anywhere. */
/**
 * Where prompts run, in a line under Settings > Local AI and before the
 * first prompt in AI Chat: on the person's own devices, and with "Use public
 * devices when mine can't" on, where else a question may go. Without the
 * second sentence the line was not true once that switch was on. reach,
 * for Settings: where the mesh works too, on one Wi-Fi with no internet and
 * over the internet anywhere, so no one takes it for a home-only or an
 * online-only thing. AI Chat's line stays short without it. tablet: the
 * device is an iPad or an Android tablet (aiDeviceWords).
 * @param {{ publicMesh?: boolean, reach?: boolean, tablet?: boolean }} setup
 */
export function aiPromptsLine ({ publicMesh = false, reach = false, tablet = false } = {}) {
  const lines = [aiDeviceWords(tablet).prompts]
  if (reach === true) lines.push(t('On the same Wi-Fi the mesh works with no internet, and over the internet your devices find each other anywhere in the world.'))
  if (publicMesh === true) lines.push(t('The public mesh is on, so when your own devices can\'t answer, a question may go to other people\'s devices.'))
  return lines.join(' ')
}

export function describeAIMeshCodeProblem (kind) {
  if (kind === 'empty') return t('There is no code on the clipboard.')
  if (kind === 'incomplete') return describeAIError('BAD_CODE')
  return t('That is not an AI mesh code. A device in the mesh shows one under Add a device.')
}

/**
 * RPC_AI_STATUS as the screens use it. Every field is checked, so an older
 * or newer backend that leaves one out, or sends something odd, still gives
 * lists to draw. The phone uses the private mesh only, so public peers are
 * left out.
 */
export function shapeAIStatus (raw) {
  if (!raw || typeof raw !== 'object') return failedStatus('FAILED')
  if (raw.ok === false) return failedStatus(cleanCode(raw.code) || 'FAILED')
  // AI is on but the mesh would not start: the reason is in error.
  if (raw.enabled === true && raw.running === false && raw.error && typeof raw.error === 'object') {
    return failedStatus(cleanCode(raw.error.code) || 'FAILED', true)
  }

  const meshes = []
  const meshIds = new Set()
  for (const mesh of list(raw.meshes, MAX_MESHES)) {
    const id = cleanId(mesh?.id)
    if (!id || meshIds.has(id)) continue
    meshIds.add(id)
    meshes.push({ id, name: cleanText(mesh.name, MAX_NAME) })
  }

  const devices = []
  const deviceIds = new Set()
  for (const peer of list(raw.peers, MAX_DEVICES)) {
    const id = cleanId(peer?.id)
    if (!id || deviceIds.has(id)) continue
    if (peer.scope && peer.scope !== 'private') continue
    deviceIds.add(id)
    devices.push({
      id,
      name: cleanText(peer.name, MAX_NAME),
      lan: peer.lan === true,
      // Phones say so in the app they run (backend/ai/). One with a model
      // can lend it, as a computer does.
      phone: typeof peer.app === 'string' && peer.app.startsWith('peersky-mobile'),
      peerLlm: isPeerLlm(peer.app),
      // Whether it runs chats for the other devices. A computer with models
      // can still say no: lending turned off, or a laptop on battery.
      lending: peer.roles !== null && typeof peer.roles === 'object' && peer.roles.delegate === true,
      models: shapeModelNames(peer.models),
      mark: markOf(peer),
      ...meshesOf(peer)
    })
  }
  // The devices of the mesh it has met that cannot be reached now: listed
  // after the ones online, as offline, with only their names.
  for (const peer of list(raw.offline, MAX_DEVICES)) {
    const id = cleanId(peer?.id)
    if (!id || deviceIds.has(id) || devices.length >= MAX_DEVICES) continue
    deviceIds.add(id)
    devices.push({
      id,
      name: cleanText(peer.name, MAX_NAME),
      lan: false,
      phone: typeof peer.app === 'string' && peer.app.startsWith('peersky-mobile'),
      peerLlm: isPeerLlm(peer.app),
      lending: false,
      models: [],
      offline: true,
      mark: markOf(peer),
      ...meshesOf(peer)
    })
  }

  // Strangers' devices on the public mesh, by the start of their key: the
  // ones connected now, then the ones marked here that are not.
  const strangers = []
  const strangerIds = new Set()
  for (const peer of list(raw.strangers, MAX_STRANGERS)) {
    const id = cleanId(peer?.id)
    if (!id || strangerIds.has(id) || deviceIds.has(id) || peer.scope !== 'public') continue
    strangerIds.add(id)
    strangers.push({
      id,
      lending: peer.roles !== null && typeof peer.roles === 'object' && peer.roles.delegate === true,
      models: shapeModelNames(peer.models),
      score: Number.isFinite(peer.trust) ? Math.round(Math.min(1, Math.max(0, peer.trust)) * 100) : null,
      mark: markOf(peer)
    })
  }
  for (const marked of list(raw.marks, MAX_MARKS)) {
    const id = cleanId(marked?.id)
    const mark = markOf(marked)
    if (!id || !mark || strangerIds.has(id) || deviceIds.has(id) || strangers.length >= MAX_STRANGERS) continue
    strangerIds.add(id)
    strangers.push({ id, lending: false, models: [], score: null, mark, offline: true })
  }
  const pub = raw.publicMesh && typeof raw.publicMesh === 'object' ? raw.publicMesh : {}
  const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : 0)
  const publicMesh = { connected: pub.connected === true, seen: count(pub.seen), lending: Math.min(count(pub.lending), count(pub.seen)) }

  const models = []
  const named = []
  const modelIds = new Set()
  for (const model of list(raw.models, MAX_MODELS)) {
    const id = cleanId(model?.id)
    if (!id || modelIds.has(id)) continue
    modelIds.add(id)
    const peers = []
    for (const peer of list(model.peers, MAX_NAMED)) {
      const peerId = cleanId(peer?.id)
      if (!peerId || (peer.scope && peer.scope !== 'private')) continue
      peers.push({ id: peerId, name: cleanText(peer.name, MAX_NAME) })
    }
    // A model only public peers have is no use to the phone.
    if (Array.isArray(model.peers) && model.peers.length > 0 && peers.length === 0) continue
    named.push(model)
    models.push({
      id,
      name: '',
      alias: cleanText(model.alias, MAX_MODEL_NAME),
      quant: cleanText(model.quant, 16),
      bytes: Number.isFinite(model.bytes) && model.bytes > 0 ? model.bytes : 0,
      // On this phone, as well as on any of the devices.
      local: model.local === true,
      devices: peers
    })
  }
  // Named once all are in: two files of one model add their quants.
  shownModelNames(named).forEach((name, i) => { models[i].name = name })

  // The meshes left, to join again without a code: newest first.
  const left = []
  for (const mesh of list(raw.left, MAX_LEFT)) {
    const id = cleanId(mesh?.id)
    if (!id || meshIds.has(id) || left.some((x) => x.id === id)) continue
    left.push({
      id,
      name: cleanText(mesh.name, AI_MESH_NAME_MAX),
      leftAt: Number.isSafeInteger(mesh.leftAt) && mesh.leftAt > 0 ? mesh.leftAt : 0
    })
  }

  return { ok: true, code: '', enabled: raw.enabled === true, meshes, devices, strangers, publicMesh, models, left, local: shapeAILocal(raw.local), memoryReaders: shapeMemoryReaders(raw.memoryReaders) }
}

function failedStatus (code, enabled = false) {
  return { ok: false, code, enabled, meshes: [], devices: [], strangers: [], publicMesh: { connected: false, seen: 0, lending: 0 }, models: [], left: [], local: shapeAILocal(null), memoryReaders: shapeMemoryReaders(null) }
}

// The person's word on a device, as the SDK keeps it: 'prefer', 'never' or
// null.
function markOf (device) {
  return device?.mark === 'prefer' || device?.mark === 'never' ? device.mark : null
}

/**
 * What the person can set another device to, for its choice list: the
 * SDK's marks, and Auto for none (its id stays 'normal').
 */
export function aiDeviceMarkChoices ({ tablet = false } = {}) {
  return [
    { id: 'prefer', title: t('Prefer'), description: t('Picked first when it is about as fast as the others.') },
    { id: 'normal', title: t('Auto'), description: t('Picked by speed and memory.') },
    { id: 'never', title: t('Never use'), description: aiDeviceWords(tablet).neverUse }
  ]
}

/** "Preferred by you" or "Never used", for a device's row; '' for none. */
export function describeAIDeviceMark (device) {
  const mark = markOf(device)
  return mark === 'prefer' ? t('Preferred by you') : mark === 'never' ? t('Never used') : ''
}

/** A stranger's device, by the start of its key. */
export function aiStrangerLabel (device) {
  return t('Stranger {id}', { id: typeof device?.id === 'string' ? device.id.slice(0, 6) : '' })
}

/** What a stranger's device runs, or that it lends nothing, and its score as it stands. */
export function describeAIStranger (device) {
  if (device?.offline === true) return t('Offline')
  const parts = [describeAIDeviceModels(device)]
  if (Number.isFinite(device?.score)) parts.push(t('Score {score}/100', { score: device.score }))
  return parts.join(t(', '))
}

/**
 * How many devices this phone sees on the public mesh now and how many of
 * them lend models, one line each: what it is connected to, not how many
 * the public mesh has. '' while it is not connected.
 */
export function describeAIPublicMesh (publicMesh) {
  if (publicMesh?.connected !== true) return ''
  if (!(publicMesh.seen > 0)) return t('No public devices found yet.')
  return [
    t('Seen on the public mesh now: {count}', { count: publicMesh.seen }),
    t('Lending models: {count}', { count: publicMesh.lending })
  ].join('\n')
}

// Who can read what this phone remembers while it shares (the SDK's
// meshMemoryReaders): its meshes, and their devices online and offline.
function shapeMemoryReaders (raw) {
  const key = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : ''
  const meshes = []
  for (const mesh of list(raw?.meshes, MAX_MESHES)) {
    const id = key(mesh?.id)
    if (id && !meshes.some((m) => m.id === id)) meshes.push({ id, name: cleanText(mesh.name, AI_MESH_NAME_MAX) })
  }
  const devices = []
  for (const device of list(raw?.devices, MAX_NAMED)) {
    const id = key(device?.id)
    if (id && !devices.some((d) => d.id === id)) devices.push({ id, name: cleanText(device.name, MAX_NAME), online: device.online !== false, pool: device.pool === true })
  }
  return { meshes, devices }
}

/**
 * The line under Share memory with my meshes, both ways: which meshes'
 * devices can read what this phone remembers, and that AI Chat here reads
 * theirs. It is a pool: only devices that have it on too are in it, and the
 * ones that have it on now are named. On, it also says that a device that
 * joins with the code counts as one of yours, in PeerSky Desktop's words.
 * on: the switch. tablet: an iPad or an Android tablet (aiDeviceWords).
 */
export function aiMeshMemoryText (status, { on = false, tablet = false } = {}) {
  const words = aiDeviceWords(tablet)
  const readers = status?.memoryReaders
  const meshes = Array.isArray(readers?.meshes) && readers.meshes.length > 0 ? readers.meshes : Array.isArray(status?.meshes) ? status.meshes : []
  if (meshes.length === 0) return words.shareFirst
  const names = meshes.map((mesh, index) => aiMeshName(mesh, index, meshes.length)).join(t(', '))
  const pooled = (Array.isArray(readers?.devices) ? readers.devices : [])
    .filter((device) => device?.pool === true)
    .slice(0, 12)
    .map((device) => device.name || t('Device'))
  const text = on ? words.shareOn(names) : words.shareOff(names)
  if (pooled.length === 0) return text
  const more = pooled.length === 1 ? t('{name} has it on now.', { name: pooled[0] }) : t('{names} have it on now.', { names: pooled.join(t(', ')) })
  // Two sentences, as each language puts them side by side.
  return t('{text} {more}', { text, more })
}

// A device that runs peer-llm itself, the command in a terminal or an app on
// the SDK with no name of its own: on a computer that also runs PeerSky it
// is a device of its own, with the computer's name too.
function isPeerLlm (app) {
  return typeof app === 'string' && /^peer-llm(?:[-/]|$)/.test(app)
}

// Which of the phone's meshes a device shares, when the backend says.
function meshesOf (peer) {
  if (!Array.isArray(peer?.meshes)) return {}
  return { meshes: peer.meshes.slice(0, MAX_MESHES).map(cleanId).filter(Boolean) }
}

/** A mesh's name, or Your mesh, or Mesh 2 when there are several. */
export function aiMeshName (mesh, index = 0, count = 1) {
  return mesh?.name || (count > 1 ? t('Mesh {n}', { n: index + 1 }) : t('Your mesh'))
}

/**
 * The name a mesh made here gets when none is typed, as PeerSky Desktop
 * names one: Home, then Mesh 2, Mesh 3 and on, never one taken. In English
 * whatever the language, as the desktop's: the other devices show it too.
 */
export function aiDefaultMeshName (meshes) {
  const taken = new Set((Array.isArray(meshes) ? meshes : []).map((mesh) => cleanText(mesh?.name, AI_MESH_NAME_MAX).toLowerCase()))
  if (!taken.has('home')) return 'Home'
  for (let n = 2; ; n++) if (!taken.has(`mesh ${n}`)) return `Mesh ${n}`
}

/**
 * The devices of one mesh, online and offline. A backend from before devices
 * said their meshes lists every device under each mesh.
 */
export function aiMeshDevices (devices, meshId) {
  return (Array.isArray(devices) ? devices : []).filter((device) => !Array.isArray(device?.meshes) || device.meshes.includes(meshId))
}

// A device list longer than this gets a search box, and shows this many
// rows, and as many more at each Show more. Eight rows fill most of a
// phone's screen under a mesh's name; most people have a few devices, and
// their lists look as before.
export const AI_LIST_LONG = 8

// Text as a search compares it: no accents, no case.
function searchable (text) {
  return String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/**
 * The rows of a device list as searched now: a mesh's devices, or the
 * strangers' ones. A list of AI_LIST_LONG devices or fewer shows whole, as
 * before. A longer one is long: its search finds devices by name or by a
 * model they have, every word typed in one or the other, and it shows
 * `shown` rows. It stays long while something is typed, so the box does
 * not go from under the typing. name(device): the name its row shows.
 */
export function aiListView (devices, { query = '', shown = AI_LIST_LONG, name = aiDeviceLabel } = {}) {
  const all = Array.isArray(devices) ? devices : []
  const words = searchable(query).split(/\s+/).filter(Boolean).slice(0, 8)
  if (all.length <= AI_LIST_LONG && words.length === 0) return { rows: all, long: false, query: false, total: all.length, found: all.length, more: 0 }
  const found = words.length === 0
    ? all
    : all.filter((device) => {
      const models = Array.isArray(device?.models) ? device.models : []
      const texts = [name(device), ...models.flatMap((model) => [model?.name, model?.alias])].filter(Boolean).map(searchable)
      return words.every((word) => texts.some((text) => text.includes(word)))
    })
  const count = Number.isSafeInteger(shown) && shown > AI_LIST_LONG ? shown : AI_LIST_LONG
  const rows = found.slice(0, count)
  return { rows, long: true, query: words.length > 0, total: all.length, found: found.length, more: found.length - rows.length }
}

/** Under a long list's search box, while something is typed. */
export function describeAIListFound (view) {
  if (!view?.query) return ''
  return view.found === 0 ? t('No device has that name or model.') : t('Matching devices: {count}', { count: view.found })
}

/** Under Show more: how many of the devices are shown. */
export function describeAIListShown (view) {
  if (!view?.long || !(view.more > 0)) return ''
  return t('Showing {shown} of {count}', { shown: view.rows.length, count: view.found })
}

/** When a mesh was left, in the phone's own date format. */
export function describeAILeft (leftAt) {
  if (!Number.isFinite(leftAt) || leftAt <= 0) return ''
  return t('Left on {date}', { date: new Date(leftAt).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) })
}

/**
 * This phone's own part of the status: whether it can run models, the ones
 * it can hold or has, their downloads, and whether it lends now and why not.
 */
export function shapeAILocal (raw) {
  const local = raw && typeof raw === 'object' ? raw : {}
  const models = []
  const seen = new Set()
  for (const model of list(local.models, 64)) {
    const id = typeof model?.id === 'string' && MODEL_ID.test(model.id) ? model.id : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const job = model.download && typeof model.download === 'object' ? model.download : null
    models.push({
      id,
      name: cleanText(model.name, MAX_MODEL_NAME),
      quant: cleanText(model.quant, 16),
      bytes: Number.isSafeInteger(model.bytes) && model.bytes > 0 ? model.bytes : 0,
      fits: model.fits === true,
      recommended: model.recommended === true,
      downloaded: model.downloaded === true,
      // Found on Hugging Face rather than recommended: where from.
      repo: isHFRepoName(model.repo) ? model.repo : '',
      download: job
        ? {
            state: ['downloading', 'checking', 'failed'].includes(job.state) ? job.state : 'downloading',
            received: Number.isSafeInteger(job.received) && job.received > 0 ? job.received : 0,
            total: Number.isSafeInteger(job.total) && job.total > 0 ? job.total : 0,
            error: cleanCode(job.error)
          }
        : null
    })
  }
  const settings = local.settings && typeof local.settings === 'object' ? local.settings : {}
  return {
    engine: local.engine === true,
    // The memory the phone may give a model now.
    budget: Number.isSafeInteger(local.budget) && local.budget > 0 ? local.budget : 0,
    models,
    lending: local.lending === true,
    reason: LEND_REASONS.has(local.reason) ? local.reason : '',
    settings: {
      lend: settings.lend !== false,
      onlyCharging: settings.onlyCharging === true,
      publicUse: settings.publicUse === true,
      publicServe: settings.publicServe === true
    }
  }
}

/** The models Settings > AI offers: those on the phone and those that fit. */
export function aiPhoneModels (local) {
  return (local?.models || []).filter((model) => model.downloaded || model.fits || model.download)
}

const HF_REPO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/

function isHFRepoName (value) {
  return typeof value === 'string' && HF_REPO.test(value) && !value.includes('..')
}

/**
 * Where a model is or an answer ran when that is here: "On this phone", or
 * "On this device" on a tablet. Apart from aiDeviceWords, since each answer
 * in a chat asks for it.
 */
function onThisDevice (tablet) {
  return tablet === true ? t('On this device') : t('On this phone')
}

/**
 * The words Local AI and AI Chat name this device with: "this phone" on a
 * phone, "this device" on an iPad or an Android tablet (isTablet in
 * app/tablet.ts): the model lists, the Use AI and lending switches, memory,
 * and where an answer ran.
 */
export function aiDeviceWords (tablet = false) {
  return tablet === true
    ? {
        title: t('Models on this device'),
        on: onThisDevice(true),
        recommended: t('Recommended for this device'),
        bestFit: t('Best fit for this device'),
        fits: t('Fits this device'),
        tooBig: t('Too big for this device'),
        memory: (size) => t('This device has {size} of memory for a model now.', { size }),
        haveAll: t('You have the ones that fit this device. Search for others below.'),
        noneFits: t('None of the recommended models fits this device. Search for a smaller one.'),
        searchNote: t('Searches and downloads go to Hugging Face. Only GGUF models that fit this device can be downloaded.'),
        noGguf: t('This repository has no GGUF model this device can use.'),
        downloadsOnce: t('It downloads once from Hugging Face, then runs on this device.'),
        talk: t('Talk with AI Chat on this device'),
        removed: t('It is deleted from this device. You can download it again.'),
        section: t('This device'),
        use: t('Chat with models on this device and your other devices'),
        prompts: t('Prompts run on this device or on the devices in your mesh.'),
        lend: t('Lend this device'),
        lending: t('Your other devices can use the model on this device now.'),
        hot: t('Not lending while the device is hot.'),
        charging: t('Not lending until the device is charging.'),
        neverUse: t('Nothing from this device runs on it.'),
        strangers: t('Strangers\' requests run on this device, with its models, only while it lends to your devices.'),
        remember: t('AI Chat and P2PMD keep them on this device, locked, and use the newest as context. AI Chat lists your past chats while it is on.'),
        clearMemory: t('The prompts, answers and past chats kept on this device are deleted, with every agent\'s chats and what it remembers. The agents stay.'),
        shareFirst: t('Join a mesh first. Then your devices in it that have this on too can read what this device remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs.'),
        shareOn: (meshes) => t('While PeerSky is open, your devices in {meshes} that have this on too can read what this device remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs. Any device that joins with the AI mesh code counts as one of yours.', { meshes }),
        shareOff: (meshes) => t('Off. With it on, your devices in {meshes} that have it on too can read what this device remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs.', { meshes })
      }
    : {
        title: t('Models on this phone'),
        on: onThisDevice(false),
        recommended: t('Recommended for this phone'),
        bestFit: t('Best fit for this phone'),
        fits: t('Fits this phone'),
        tooBig: t('Too big for this phone'),
        memory: (size) => t('This phone has {size} of memory for a model now.', { size }),
        haveAll: t('You have the ones that fit this phone. Search for others below.'),
        noneFits: t('None of the recommended models fits this phone. Search for a smaller one.'),
        searchNote: t('Searches and downloads go to Hugging Face. Only GGUF models that fit this phone can be downloaded.'),
        noGguf: t('This repository has no GGUF model a phone can use.'),
        downloadsOnce: t('It downloads once from Hugging Face, then runs on this phone.'),
        talk: t('Talk with AI Chat on this phone'),
        removed: t('It is deleted from this phone. You can download it again.'),
        section: t('This phone'),
        use: t('Chat with models on this phone and your other devices'),
        prompts: t('Prompts run on this phone or on the devices in your mesh.'),
        lend: t('Lend this phone'),
        lending: t('Your other devices can use the model on this phone now.'),
        hot: t('Not lending while the phone is hot.'),
        charging: t('Not lending until the phone is charging.'),
        neverUse: t('Nothing from this phone runs on it.'),
        strangers: t('Strangers\' requests run on this phone, with its models, only while it lends to your devices.'),
        remember: t('AI Chat and P2PMD keep them on this phone, locked, and use the newest as context. AI Chat lists your past chats while it is on.'),
        clearMemory: t('The prompts, answers and past chats kept on this phone are deleted, with every agent\'s chats and what it remembers. The agents stay.'),
        shareFirst: t('Join a mesh first. Then your devices in it that have this on too can read what this phone remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs.'),
        shareOn: (meshes) => t('While PeerSky is open, your devices in {meshes} that have this on too can read what this phone remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs. Any device that joins with the AI mesh code counts as one of yours.', { meshes }),
        shareOff: (meshes) => t('Off. With it on, your devices in {meshes} that have it on too can read what this phone remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs.', { meshes })
      }
}

/**
 * Settings > Local AI's model lists: the models on this phone, those coming
 * in, and the recommended ones it has the memory for and has not got yet.
 */
export function aiModelSections (local) {
  const models = local?.models || []
  return {
    onPhone: models.filter((model) => model.downloaded),
    coming: models.filter((model) => !model.downloaded && model.download),
    recommended: models.filter((model) => !model.downloaded && !model.download && !model.repo && model.fits)
  }
}

/**
 * What AI Chat offers a phone with no model yet (app/ai/AIFirstModels.tsx):
 * the ones coming in, then the recommended ones that fit, the best fit
 * first and the larger before the smaller, three at most. None once the
 * phone has a model.
 */
export function aiFirstModels (local, { max = 3 } = {}) {
  const models = local?.models || []
  if (models.some((model) => model.downloaded)) return []
  const sections = aiModelSections(local)
  const offered = sections.recommended.slice().sort((a, b) => Number(b.recommended === true) - Number(a.recommended === true) || b.bytes - a.bytes)
  return [...sections.coming.filter((model) => !model.repo), ...offered].slice(0, max)
}

/** What a Hugging Face search found, as Settings lists it. */
export function shapeAIModelSearch (raw) {
  const results = []
  const seen = new Set()
  for (const item of list(raw?.results, 50)) {
    if (!isHFRepoName(item?.repo) || seen.has(item.repo)) continue
    seen.add(item.repo)
    results.push({
      repo: item.repo,
      downloads: Number.isSafeInteger(item.downloads) && item.downloads > 0 ? item.downloads : 0,
      gated: item.gated === true
    })
  }
  return results
}

/** The models in one Hugging Face repo, as Settings lists them. */
export function shapeAIModelFiles (raw) {
  const files = []
  const seen = new Set()
  for (const file of list(raw?.files, 64)) {
    const id = typeof file?.id === 'string' && MODEL_ID.test(file.id) ? file.id : ''
    if (!id || seen.has(id) || typeof file.file !== 'string' || !/\.gguf$/i.test(file.file)) continue
    seen.add(id)
    files.push({
      id,
      file: file.file.slice(0, 300),
      name: cleanText(file.name, MAX_MODEL_NAME),
      quant: cleanText(file.quant, 16),
      bytes: Number.isSafeInteger(file.bytes) && file.bytes > 0 ? file.bytes : 0,
      fits: file.fits === true,
      downloaded: file.downloaded === true
    })
  }
  return { gated: raw?.gated === true, files }
}

/** "1.2M downloads", in the language picked. */
export function formatAIDownloads (count) {
  const value = Number.isSafeInteger(count) && count > 0 ? count : 0
  let shown = String(value)
  if (value >= 1e6) shown = `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M`
  else if (value >= 1e3) shown = `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}K`
  return tp({ one: '{shown} download', other: '{shown} downloads' }, value, { shown })
}

/** How far a download got, from 0 to 100. */
export function aiDownloadPercent (download) {
  if (!download || !(download.total > 0)) return 0
  return Math.min(100, Math.max(0, Math.floor((download.received / download.total) * 100)))
}

/** Why a model did not download, in words. */
export function describeAIModelError (code) {
  switch (bareCode(code)) {
    case 'NO_SPACE':
      return t('There is not enough free space on this phone for this model.')
    case 'CHECKSUM':
      return t('The file that came in was not the right one, so it was deleted. Try again.')
    case 'TOO_LARGE':
      return t('This phone does not have the memory for this model.')
    case 'NO_ENGINE':
      return t('This version of PeerSky cannot run models.')
    case 'GATED':
      return t('This model needs a Hugging Face login, so PeerSky cannot download it.')
    case 'NOT_FOUND':
      return t('Hugging Face no longer has this model.')
    default:
      return t('The download stopped. Check the connection and try again.')
  }
}

/**
 * Under the lending switch: lending now, or why not. `inMesh`: the phone is
 * in a mesh. In none, as after Leave mesh, no device of the person's can
 * reach the model, whatever the phone would lend. tablet: an iPad or an
 * Android tablet (aiDeviceWords).
 */
export function describeAILending (local, { inMesh = false, tablet = false } = {}) {
  const words = aiDeviceWords(tablet)
  if (local?.lending) return inMesh === true ? words.lending : t('Create or join a mesh first.')
  switch (local?.reason) {
    case 'off': return ''
    case 'no-engine': return t('This version of PeerSky cannot run models.')
    case 'no-model': return t('Download a model first.')
    case 'background': return t('Not lending while PeerSky is in the background.')
    case 'hot': return words.hot
    case 'low-power': return t('Not lending in Low Power Mode or Battery Saver.')
    case 'battery': return words.charging
    default: return ''
  }
}

/**
 * The backend forgets at every start that AI is on, and the app keeps it
 * (app/ai/ai-setting.ts). With a status that has AI off while it is on here,
 * the screens either turn it on again ('start'), or, after a start that
 * failed, show that failure until they are asked to try again ('failed').
 * Anything else is shown as it is ('show').
 */
export function aiStatusStep (status, { on = false, failure = '', retry = false } = {}) {
  if (!status?.ok || status.enabled || !on) return 'show'
  return failure && !retry ? 'failed' : 'start'
}

/** AI on as the person left it, not running, and why. */
export function failedAIStart (status, code) {
  return { ...(status || failedStatus('')), ok: false, enabled: true, code: cleanCode(code) || 'FAILED' }
}

function shapeModelNames (models) {
  const kept = []
  const seen = new Set()
  for (const model of list(models, MAX_MODELS)) {
    const id = cleanId(model?.id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    kept.push(model)
  }
  const names = shownModelNames(kept)
  return kept.map((model, i) => ({ id: model.id, name: names[i], alias: cleanText(model.alias, MAX_MODEL_NAME) }))
}

// A model's name as this phone shows it, wherever the model runs
// (backend/ai/phone-models.mjs): "Qwen3.5-0.8B-Q4_K_M" on a computer reads
// "Qwen3.5 0.8B", as the phone's own copy does. In a list, two files of one
// model add their quants.
function shownModelName (model) {
  return modelName(checkedModel(model))
}

function shownModelNames (models) {
  return modelNames(models.map(checkedModel))
}

function checkedModel (model) {
  return { id: model?.id, name: cleanText(model?.name, MAX_MODEL_NAME), quant: cleanText(model?.quant, 16) }
}

/**
 * What the AI app can do with the status it has: 'loading' until there is
 * one, then 'error', 'off', 'no-mesh', 'waiting' (no device online),
 * 'not-lending' (devices have models but none runs chats for others),
 * 'never-used' (the devices with models are set to Never use here),
 * 'no-models', or 'ready'.
 */
export function aiChatAvailability (status) {
  if (!status) return 'loading'
  if (!status.ok) return 'error'
  if (!status.enabled) return 'off'
  // A model on this phone answers without any mesh.
  if (status.models.length > 0) return 'ready'
  if (status.meshes.length === 0) return 'no-mesh'
  if (!status.devices.some((device) => device.offline !== true)) return 'waiting'
  if (status.devices.some((device) => device.models?.length > 0 && device.lending === false)) return 'not-lending'
  if (neverUsedDevice(status)) return 'never-used'
  return 'no-models'
}

function neverUsedDevice (status) {
  return (Array.isArray(status?.devices) ? status.devices : []).find((device) => device.models?.length > 0 && device.mark === 'never')
}

/** The devices with models are set to Never use: one by name, as a chat would say it. */
export function describeAINeverUsed (status) {
  const device = neverUsedDevice(status)
  return describeAIError('NO_ROUTE', 'never-used', device ? { device: aiDeviceLabel(device) } : null)
}

/** A device as people know it, or by the start of its key if it has no name. */
export function aiDeviceLabel (device) {
  if (device?.name) return device.name
  const id = typeof device?.id === 'string' ? device.id : ''
  return id ? t('Device {id}', { id: id.slice(0, 6) }) : t('Device')
}

// Why the person's devices hold a reply before it starts, as they say it.
const WAIT_WHY = new Set(['memory', 'slots', 'loading'])

/**
 * A wait before a reply starts, as the backend sends it (backend/ai/chat.mjs
 * cleanWait), cleaned again for the screen: { reason, devices, why }, or null
 * when it does not wait. A model loading on this phone itself names no
 * device and keeps its why: the backend sends no devices for it at all.
 * @param {any} value
 */
export function shapeAIWaiting (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const devices = (Array.isArray(value.devices) ? value.devices : []).slice(0, 8)
    .map((device) => ({ name: deviceName('', device?.name), ...(WAIT_WHY.has(device?.why) ? { why: device.why } : {}) }))
    .filter((device) => device.name)
  const out = { reason: value.reason === 'busy' ? 'busy' : value.reason === 'silent' ? 'silent' : 'memory' }
  if (devices.length > 0) {
    out.devices = devices
    if (WAIT_WHY.has(value.why)) out.why = value.why
  } else if (!Array.isArray(value.devices) && value.why === 'loading') {
    out.why = 'loading'
  }
  return out
}

/**
 * The line while a reply waits, as one of the steps AI Chat shows: which of
 * the person's devices it waits for and why ("Waiting for Studio to free up
 * memory"), the model loading ("Loading Qwen3.5 0.8B", here, or "on
 * Studio"), another answer to finish first, or a device to be free. A
 * stranger's device is never named: its waits keep the general words.
 * model: the model the answer runs on, by name, when it is known.
 * @param {any} waiting
 * @param {{ model?: string }} [options]
 */
export function describeAIWait (waiting, { model = '' } = {}) {
  const shaped = shapeAIWaiting(waiting)
  if (!shaped) return ''
  const names = (shaped.devices || []).map((device) => device.name)
  const name = cleanText(model, 60)
  const devices = names.join(t(', '))
  // The device running the answer has gone quiet, and the mesh still tries
  // it or the next one: said so, in the middle of an answer too. A
  // stranger's device has no name here.
  if (shaped.reason === 'silent') return names.length === 1 ? t('{device} is not answering. Still trying.', { device: names[0] }) : t('A device is not answering. Still trying.')
  if (names.length === 0 && shaped.why === 'loading') return name ? t('Loading {model}', { model: name }) : t('Loading the model')
  switch (names.length > 0 ? shaped.why : null) {
    case 'memory':
      return t('Waiting for {devices} to free up memory', { devices })
    case 'loading':
      return name ? t('Loading {model} on {devices}', { model: name, devices }) : t('Loading the model on {devices}', { devices })
    case 'slots':
      return t('Waiting for {devices} to finish other requests', { devices })
  }
  if (shaped.reason === 'busy') return t('Waiting for one of your devices to be free')
  return names.length === 1 ? t('Waiting for another answer on {device} to finish', { device: names[0] }) : t('Waiting for another answer to finish')
}

/**
 * How a device is reached. Over the local network is over Wi-Fi only when
 * this phone is on Wi-Fi; a cable or another link is the local network.
 * @param {any} device
 * @param {{ wifi?: boolean }} [network] wifi: this phone is on Wi-Fi now.
 */
export function describeAIDeviceConnection (device, { wifi = false } = {}) {
  if (device?.offline === true) return t('Offline')
  if (!device?.lan) return t('Online')
  return wifi ? t('Online on Wi-Fi') : t('Online on the local network')
}

export function aiModelLabel (model) {
  return model?.name || model?.alias || (typeof model?.id === 'string' ? model.id.slice(0, 12) : '')
}

/**
 * The models a device runs, by name, that it has none yet, or that it has
 * some and runs nothing for this phone now.
 */
export function describeAIDeviceModels (device) {
  const names = (Array.isArray(device?.models) ? device.models : []).map(aiModelLabel).filter(Boolean)
  if (names.length === 0) return t('No models yet')
  if (device.lending === false) return t('Not lending its models right now')
  return names.join(t(', '))
}

/**
 * Every place a model is, this device first: "On this phone and Studio Mac",
 * "On this phone and 2 more", "On Studio Mac", "On Studio Mac and 2 more".
 * On an iPad or an Android tablet it says "this device" (aiDeviceWords).
 * Never a promise of where it runs: the mesh picks that, steered only by
 * Prefer and Never use, and the line under the answer says.
 */
export function describeAIModelDevices (model, { tablet = false } = {}) {
  const devices = Array.isArray(model?.devices) ? model.devices : []
  if (model?.local === true) {
    if (devices.length === 0) return onThisDevice(tablet)
    if (devices.length === 1) {
      const device = aiDeviceLabel(devices[0])
      return tablet === true
        ? t('On this device and {device}', { device })
        : t('On this phone and {device}', { device })
    }
    return tablet === true
      ? tp({ one: 'On this device and {count} more', other: 'On this device and {count} more' }, devices.length)
      : tp({ one: 'On this phone and {count} more', other: 'On this phone and {count} more' }, devices.length)
  }
  if (devices.length === 0) return ''
  const device = aiDeviceLabel(devices[0])
  if (devices.length === 1) return t('On {device}', { device })
  return tp({ one: 'On {device} and {count} more', other: 'On {device} and {count} more' }, devices.length - 1, { device })
}

export function formatAIModelSize (bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value < 1024 ** 3) return t('{size} MB', { size: Math.max(1, Math.round(value / 1024 ** 2)) })
  return t('{size} GB', { size: (value / 1024 ** 3).toFixed(1) })
}

/**
 * Where an answer ran, from the route the mesh reports: "On Studio Mac", or
 * "On Studio Mac, split across 3 devices" when its layers ran on several,
 * and "On Studio Mac, from disk" when that device read experts from its disk.
 * The route at the end of an answer says what the device that ran it did
 * (`served`), which beats what this phone planned at the start. tablet:
 * this device is an iPad or an Android tablet (aiDeviceWords).
 */
export function describeAIRoute (route, devices = [], { tablet = false } = {}) {
  if (!route || typeof route !== 'object') return ''
  const device = routeDeviceName(route, devices)
  const served = route.served && typeof route.served === 'object' && typeof route.served.mode === 'string'
    ? route.served
    : null
  const plan = served || route
  const split = plan.mode === 'pipeline' ? countOf(plan.stages) : 0
  // This phone ran it with its own model.
  if (route.local === true && split <= 1) return onThisDevice(tablet)
  let where = device ? t('On {device}', { device }) : ''
  if (split > 1) {
    where = device
      ? tp({ one: 'On {device}, split across {count} device', other: 'On {device}, split across {count} devices' }, split, { device })
      : tp({ one: 'Split across {count} device', other: 'Split across {count} devices' }, split)
  }
  // A mixture of experts too big for the devices' memory: the device that
  // runs it reads experts from its disk, so the answer comes slowly.
  return where && route.storage === true ? t('{where}, from disk', { where }) : where
}

/**
 * The line above an answer: the model, then where it ran as describeAIRoute
 * says it, "Qwen3.5 0.8B · On this phone". The same for AI Chat's answers,
 * its pictures and an agent's.
 */
export function describeAIAnswerLine (model, route, devices = [], { tablet = false } = {}) {
  return [typeof model === 'string' ? model : '', describeAIRoute(route, devices, { tablet })].filter(Boolean).join(' · ')
}

/**
 * What a saved chat keeps of where an answer ran, so a chat opened again
 * shows the line above each answer as describeAIRoute said it live: the
 * device by name, never its key, whether it was this phone or a stranger's
 * device, how many devices split it, and whether it read from disk.
 */
export function savedAIRoute (route) {
  if (!route || typeof route !== 'object') return null
  const id = cleanId(route.executor)
  const out = { executorName: cleanText(route.executorName, MAX_NAME) || (id ? `Device ${id.slice(0, 6)}` : '') }
  if (route.local === true) out.local = true
  if (route.public === true) out.public = true
  const served = route.served && typeof route.served === 'object' && typeof route.served.mode === 'string'
    ? route.served
    : route
  const split = served.mode === 'pipeline' ? Math.min(countOf(served.stages), 16) : 0
  if (split > 1) Object.assign(out, { mode: 'pipeline', stages: split })
  if (route.storage === true) out.storage = true
  return out
}

// The name the phone knows a device by, then the one the route carries. The
// mesh names an unnamed device "Device" and the start of its key, in English.
function routeDeviceName (route, devices) {
  return deviceName(route.executor, route.executorName, devices)
}

function deviceName (rawId, rawName, devices) {
  const id = cleanId(rawId)
  const known = id && Array.isArray(devices) ? devices.find((device) => device?.id === id) : null
  if (known?.name) return known.name
  const name = cleanText(rawName, MAX_NAME)
  const unnamed = /^Device ([0-9a-f]{6})$/.exec(name)
  if (unnamed) return t('Device {id}', { id: unnamed[1] })
  if (name) return name
  return id ? t('Device {id}', { id: id.slice(0, 6) }) : ''
}

/**
 * The name of the model an answer used: the model the backend planned on at
 * the start, or the one the route says Automatic picked (route.choice.model),
 * named as the phone names its own. One line, bounded, like every name here.
 */
export function aiAnswerModelName (model) {
  if (!model || typeof model !== 'object') return ''
  return shownModelName(model) || cleanText(model.alias, MAX_MODEL_NAME)
}

/**
 * The model that answers, from a route: the one Automatic picked, or the
 * one the route ran on. '' until the route says.
 */
export function aiRouteModelName (route) {
  if (!route || typeof route !== 'object') return ''
  const choice = route.choice && typeof route.choice === 'object' ? aiAnswerModelName(route.choice.model) : ''
  return choice || aiAnswerModelName(route.model)
}

/**
 * Each time the device running an answer stopped and another one carried it
 * on, as a read reply lists them: who carried it on, and nothing else.
 */
export function shapeAIRecovered (value) {
  return list(value, 4)
    .filter((moved) => moved && typeof moved === 'object')
    .map((moved) => ({ to: cleanId(moved.to), toName: cleanText(moved.toName, MAX_NAME) }))
}

/**
 * How a split answer ran: each device by name, the layers it ran and its
 * part of the model, as the device that split it says at the end
 * (route.served), else as the route planned them. [] for an answer one
 * device ran. Names and numbers only, as a saved chat keeps them.
 */
export function shapeAISplit (route) {
  const served = route?.served && typeof route.served === 'object' && route.served.mode === 'pipeline' ? route.served.devices : null
  const listed = Array.isArray(served) ? served : route?.mode === 'pipeline' ? route.devices : null
  return cleanAISplit(listed)
}

/** A split as it is kept: at most 16 devices, each { name, layers, modelBytes }. */
export function cleanAISplit (value) {
  const devices = list(value, 16)
    .filter((device) => device && typeof device === 'object' && Number.isInteger(device.layers) && device.layers >= 0 && device.layers <= 4096)
    .map((device) => ({
      name: cleanText(device.name, MAX_NAME),
      layers: device.layers,
      modelBytes: Number.isFinite(device.modelBytes) && device.modelBytes > 0 && device.modelBytes < 2 ** 50 ? Math.round(device.modelBytes) : 0
    }))
  return devices.length >= 2 ? devices : []
}

/** Under a split answer: "Layers per device: Studio 40 (19.8 GB) · Laptop 40 (19.6 GB)". */
export function describeAISplit (split) {
  const devices = cleanAISplit(split)
  if (devices.length === 0) return ''
  const each = devices.map((device) => {
    const size = formatAIModelSize(device.modelBytes)
    // The mesh names every device, "Device" and the start of its key at least.
    const named = `${device.name} ${device.layers}`.trim()
    return size ? `${named} (${size})` : named
  })
  return t('Layers per device: {devices}', { devices: each.join(' · ') })
}

/** Under an answer another device carried on: "Continued on Laptop". */
export function describeAIRecovery (recovered, devices = []) {
  const moves = Array.isArray(recovered) ? recovered : []
  const last = moves[moves.length - 1]
  const device = last ? deviceName(last.to, last.toName, devices) : ''
  return device ? t('Continued on {device}', { device }) : ''
}

function countOf (value) {
  if (Array.isArray(value)) return value.length
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

/**
 * The backend answers with a code; the words are ours, in the language
 * picked. The mesh's own codes start with ERR_ and the phone's may not, so
 * both are read the same. `reason` says why there was no route, when the
 * backend says (aiNoRouteReason). The codes are the backend's
 * (backend/ai/README.md), those of the mesh on this phone (@p2plabs/peer-llm
 * lib/), and those a desktop sends back when the answer failed there (its
 * engine, lib/node/llama/). `detail` names the device that has a model
 * but lends nothing now, and why, for reason 'not-lending'.
 * @param {unknown} code
 * @param {string} [reason]
 * @param {Record<string, any> | null} [detail]
 */
export function describeAIError (code, reason = '', detail = null) {
  switch (bareCode(code)) {
    case 'BAD_CODE':
      return t('This code has a typo or is cut short. Copy it again from the other device.')
    case 'AI_DISABLED':
      return t('Turn on AI in Settings first.')
    case 'NO_MESH':
      return t('Create or join a mesh first.')
    case 'TOO_MANY_MESHES':
      return t('This phone is in too many meshes. Leave one first.')
    case 'NO_ROUTE':
      return describeNoRoute(reason, detail)
    case 'NO_MODEL':
      return t('No device in your mesh has this model now.')
    case 'NOT_CONNECTED':
    case 'PEER_GONE':
      return t('The device answering went offline.')
    case 'TIMEOUT':
      return t('The device answering stopped responding.')
    case 'BUSY':
      // The mesh stopped waiting: the devices that can run it stayed short
      // of memory, and other apps hold it there.
      if (detail?.why === 'memory' && typeof detail.device === 'string' && detail.device) {
        return t('{device} is short of memory. Close some apps there, or pick a smaller model.', { device: detail.device })
      }
      return t('Your devices are busy. Try again in a moment.')
    case 'TOO_MANY_STREAMS':
      return t('Your devices are busy. Try again in a moment.')
    case 'NOT_SERVING':
    case 'NOT_ALLOWED':
      return t('That device is not lending its models right now.')
    // The model's context, or the most one request can carry to it.
    case 'CONTEXT':
    case 'TOO_LARGE':
    case 'FRAME_TOO_LARGE':
      return t('This is too long for the model. Try a shorter message or start a new chat.')
    // The answer, not the question: the device sent more than one answer may
    // hold, and the mesh stopped it there.
    case 'TOO_LONG':
      return t('The answer got too long, so it was stopped.')
    // The device running it, or one lending it memory, failed: llama.cpp,
    // the model file, or the pipeline between them.
    case 'ENGINE':
    case 'ENGINE_CRASHED':
    case 'ENGINE_START':
    case 'ENGINE_MISMATCH':
    case 'NO_ENGINE':
    case 'NO_PARTIAL':
    case 'NO_TRANSPORT':
    case 'NOT_READY':
    case 'BAD_LAYOUT':
    case 'BAD_PLAN':
    case 'BAD_ROUTE':
    case 'MODEL':
    case 'GGUF':
    case 'GGUF_NEED_MORE':
    case 'STAGE_CRASHED':
    case 'STAGE_ENDED':
    case 'STAGE_FAILED':
    case 'STAGE_REFUSED':
    case 'STAGE_UNREACHABLE':
    case 'RPC_PROTOCOL':
    case 'RPC_TIMEOUT':
    case 'RPC_UNREACHABLE':
    case 'BAD_OUTPUT':
      // BAD_OUTPUT: a picture model's output that was not a picture.
      return t('The model could not finish this answer. Try again.')
    // A picture asked for with words the model refused.
    case 'BAD_PROMPT':
      return t('The model would not make that. Try other words.')
    // The backend closed the mesh, or let go of the reply, or this phone
    // or the device answering left the mesh while it came.
    case 'CLOSED':
    case 'NOT_FOUND':
    case 'LEFT':
    case 'LEFT_MESH':
    case 'NO_MESH_IN_COMMON':
    case 'PROTOCOL':
      return t('The answer was cut off. Try again.')
    case 'SEAL_KEY_MISSING':
    case 'SEALED_FILE_LOCKED':
      return t('PeerSky could not read its key from this phone\'s secure storage, so AI cannot start.')
    case 'ABORTED':
    case 'CANCELLED':
      return t('Stopped')
    // A page the web search may not open (backend/ai/search.mjs). The search
    // skips it and goes on, so this shows only if that ever changes.
    // Or a site's icon or a map that was not what was asked for.
    case 'NOT_PUBLIC':
    case 'TOO_MANY_REDIRECTS':
    case 'TYPE':
      return t('The web search could not open a page.')
    // A model this phone downloads (backend/ai/models.mjs).
    case 'GATED':
    case 'CHECKSUM':
    case 'NO_SPACE':
    case 'NETWORK':
    case 'NO_NETWORK':
    case 'HTTP':
    case 'INSECURE':
    case 'RESTART':
    case 'SIZE':
      return describeAIModelError(code)
    default:
      return t('Something went wrong')
  }
}

// The finer causes the mesh finds behind a reason (@p2plabs/peer-llm
// lib/mesh.js) that are put into words here. 'no-head': no device that has
// the model can lead a split, which says no more than no route at all.
const NO_ROUTE_CAUSES = new Set(['memory', 'latency', 'stage-latency', 'no-lenders', 'no-head', 'engine', 'not-lending', 'never-used', 'own-only'])

/**
 * Why a reply says there was no route: the mesh's cause when it is one of
 * those, or else the scheduler's reason. Either may be missing.
 */
export function aiNoRouteReason (reply) {
  const cause = typeof reply?.cause === 'string' ? reply.cause : ''
  if (NO_ROUTE_CAUSES.has(cause)) return cause
  return typeof reply?.reason === 'string' ? reply.reason : ''
}

function describeNoRoute (reason, detail) {
  switch (reason) {
    // A device of the person's has a model but lends nothing now: which,
    // and why when it says.
    case 'not-lending': {
      const device = deviceName('', detail?.device)
      if (!device) return t('A device in your mesh has a model but is not lending it now.')
      if (detail.why === 'off') return t('{device} has a model but has lending turned off.', { device })
      if (detail.why === 'battery') return t('{device} has a model but does not lend it on battery.', { device })
      return t('{device} has a model but is not lending it now.', { device })
    }
    // The only devices of the person's with a model are set to Never use.
    case 'never-used': {
      const device = deviceName('', detail?.device)
      return device ? t('{device} has a model, but you set it to Never use.', { device }) : t('A device in your mesh has a model, but you set it to Never use.')
    }
    // It stays on the person's own devices, and only a stranger's could run it.
    case 'own-only':
      return t('None of your own devices can answer this now. A question with your files, pictures, notes or AI memory never goes to the public mesh.')
    case 'not-enough-memory':
    case 'memory':
      return t('Your devices do not have enough memory for this model.')
    case 'no-model':
    case 'unknown-model':
      return t('No device in your mesh has this model now.')
    // The phone's round trip to the devices that have it is too long.
    case 'latency':
      return t('Your devices with this model are too slow to reach from here.')
    // The devices could split it, but the round trips between them are too
    // long for a split.
    case 'stage-latency':
      return t('Your devices could split this model, but the connection between them is too slow.')
    case 'no-lenders':
      return t('This model is too big for one device, and no other device lends its memory.')
    // Every device that lends memory runs another llama.cpp build than the
    // one that would split it.
    case 'engine':
      return t('Update PeerSky Desktop on all your computers to split this model.')
    default:
      return t('No device in your mesh can run this model right now.')
  }
}

/**
 * A stop, by the person or on the way out, rather than a failure. `left`:
 * the person left PeerSky while the answer came. The phone stops what it
 * runs then, and the mesh a while later (ERR_CLOSED), and may let go of the
 * answer before they are back (ERR_NOT_FOUND). Leaving is their own act, so
 * that end is a stop too. A device gone or a crash stays a failure.
 * @param {unknown} code
 * @param {{ left?: boolean }} [options]
 */
export function isAIStopCode (code, { left = false } = {}) {
  const value = bareCode(code)
  return value === 'ABORTED' || value === 'CANCELLED' || (left === true && (value === 'CLOSED' || value === 'NOT_FOUND'))
}

function bareCode (code) {
  return cleanCode(code).replace(/^ERR_/, '')
}

export function cleanCode (code) {
  return typeof code === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(code) ? code.toUpperCase() : ''
}

function cleanId (value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : ''
}

// Names come from other devices: one line, bounded, with no control,
// zero-width or direction characters, which could make one name pass for
// another. The titles of the pages a web search read too (ai-chat.mjs).
export function cleanText (value, max) {
  if (typeof value !== 'string') return ''
  const characters = []
  for (const character of value) {
    characters.push(isShownCharacter(character) ? character : ' ')
    if (characters.length >= max * 4) break
  }
  // By character, so an emoji at the end is not cut in half.
  return Array.from(characters.join('').replace(/\s+/g, ' ').trim()).slice(0, max).join('')
}

function isShownCharacter (character) {
  const codePoint = character.codePointAt(0)
  return !(
    codePoint < 32 ||
    (codePoint >= 127 && codePoint <= 159) ||
    codePoint === 0x061c ||
    (codePoint >= 0x200b && codePoint <= 0x200f) ||
    (codePoint >= 0x2028 && codePoint <= 0x202e) ||
    (codePoint >= 0x2060 && codePoint <= 0x206f) ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
    codePoint === 0xfeff
  )
}

function list (value, max) {
  return Array.isArray(value) ? value.slice(0, max) : []
}
