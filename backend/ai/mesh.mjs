import os from 'os'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import b4a from 'b4a'
import { getDefaultIdentityStoragePath } from '../backup/device-keys.mjs'
import { refreshHyperRuntimeNetwork } from '../hyper/network-refresh.mjs'
import { RPC_APP_AI_AGENT, RPC_APP_AI_CHANGED, RPC_APP_AI_ENGINE, RPC_APP_AI_MEMORY } from '../rpc/commands.mjs'
import { callApp, notifyApp } from '../rpc/notify.mjs'
import { phoneAgentDeps } from './agent-phone.mjs'
import { createAgents } from './agents.mjs'
import {
  aiError,
  ChatStream,
  cleanModelRef,
  errorCode,
  errorReply,
  isStreamId,
  MAX_CHAT_BYTES,
  readWait,
  REQUEST_ROOM
} from './chat.mjs'
import { cleanDeviceState, createAppEngineHost, lendingState, PHONE_CONTEXT, PhoneEngine } from './engine.mjs'
import { MeshLAN } from './lan.mjs'
import { cleanAnswerNote, cleanChatMessages, hasPictures, withAnswerNote } from './parts.mjs'
import { createImageJobs, imageModelsOf, picturePromptFor } from './media.mjs'
import {
  hfModelSpec,
  hfRepoUrl,
  hfSearchUrl,
  isHFRepo,
  modelsForBudget,
  PhoneModelStore,
  shapeHFRepo,
  shapeHFSearch
} from './models.mjs'
import { catalogModel } from './phone-models.mjs'
import { AI_MESH_FOLDER, createSealedMeshStorage } from './storage.mjs'
import { isVoicePack, VoiceStore } from './voice.mjs'

// The phone's part in an AI mesh (README.md here). It makes a mesh, or joins
// one with the code another device shows, and sends chats to the devices in
// it. With a model downloaded it runs that model itself (engine.mjs, llama.rn
// in the app), for its own chats and, while the person lets it, for their
// other devices. It runs only while AI is on: the Mesh starts with the first
// AI request after that, and closes when AI is turned off or the backend
// closes its networking. A while after the app leaves the screen it goes off
// the network, and back on when the app returns.

const APP = 'peersky-mobile'
const DEFAULT_NAME = 'Phone'
export const MAX_LIVE_STREAMS = 4
export const STREAM_IDLE_MS = 2 * 60 * 1000
// How long the app may be behind another one before the mesh leaves the
// network. Enough for a quick look at another app, and less than the 15
// seconds after which iOS stops the backend (app/bare-background.mjs), so
// the other devices see the phone go instead of going quiet.
export const BACKGROUND_GRACE_MS = 10 * 1000
// While a device of the person's that was here is gone, the phone looks for
// its devices again this often, a little longer each time. A computer that
// slept and woke finds nobody by itself, and neither does the phone: until
// PeerSky left the screen and came back, the computer stayed offline here
// for minutes after it was awake.
export const LOOK_AGAIN_MS = Object.freeze([15 * 1000, 30 * 1000, 60 * 1000, 120 * 1000])
// After Add a device showed a mesh's code, the phone looks for the device
// that takes it this long. Behind a second router the phone can reach that
// device but not be reached, and the Mesh looks only in the first 15 seconds
// after it made the mesh, then every 10 minutes.
export const NEW_DEVICE_MS = 5 * 60 * 1000
const GC_EVERY_MS = 15 * 1000
// Finished replies kept for a read sent again, the newest first.
const KEEP_DONE_STREAMS = 16
const CHANGE_DELAY_MS = 500
const MEASURE_CHECKS = 60
// A hello carries a proof for at most 16 meshes (the SDK's maxTokens), so a
// phone in more would quietly fail to reach some devices.
export const MAX_MESHES = 16
const MAX_CODE_LENGTH = 512
const MAX_NAME_LENGTH = 64
// The longest round trip to the device that runs a reply. A phone on a
// cellular network is far from its home computer, and a reply pays the round
// trip once, not for every token, so the SDK's 250 ms would turn it away.
const MAX_LATENCY_MS = 2000
// A device that just connected says what it runs before the first round trip
// to it is measured, and no reply is planned to a device without one. A
// chat sent the moment its model shows waits this long for it.
const FIRST_ROUND_TRIP_WAIT_MS = 2000
const FIRST_ROUND_TRIP_CHECK_MS = 50
// Free memory moves all the time. Rounded, the advert changes only when it
// moves by this much, not on every capability check.
const MEMORY_STEP = 128 * 1024 * 1024
const MESH_ID = /^[0-9a-f]{64}$/
const MODEL_ID = /^[0-9a-f]{64}$/
// A device's node id, the person's own or a stranger's, and what the person
// can set it to (the SDK's markDevice; normal clears it).
const DEVICE_ID = /^[0-9a-f]{64}$/
const DEVICE_MARKS = new Set(['prefer', 'normal', 'never'])
// Strangers' devices Settings lists: the SDK connects to 32 at most.
const MAX_STRANGERS = 64
// What the person sets in Settings > AI. The app keeps it and sends it again
// after every start (RPC_AI_CONFIGURE). Lending to their own devices is on,
// on battery too unless asked for only while charging; strangers get
// nothing unless asked.
export const DEFAULT_AI_SETTINGS = Object.freeze({
  lend: true,
  onlyCharging: false,
  publicUse: false,
  publicServe: false,
  // Share memory with my meshes: what this phone remembers of chats with AI,
  // for the person's other devices to read (the SDK's mesh memory). Off
  // until turned on; the app sends it on only with memory on.
  shareMemory: false
})
// How long the app has to look in its memory for another device, within
// the SDK's 4 seconds, and how long AI Chat waits for the other devices.
const MEMORY_LOOK_MS = 3500
const MEMORY_ASK_MS = 2500
const MEMORY_QUESTION_CHARS = 500
// The phone runs one answer for the other devices at a time.
const MAX_LENT_AT_ONCE = 1
// The longest answer a chat from the app may ask for.
const MAX_ANSWER_TOKENS = 8192
const VERSION = /^[0-9A-Za-z.+-]{1,32}$/
// The language the app shows, for the pages a web search reads.
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
// The model a chat gets when the app names none: the mesh picks one for the
// question, the smallest that is up to it (the SDK's model 'auto').
export const AUTO_MODEL = 'auto'

/**
 * The AI mesh client. Each method takes an RPC payload and gives the reply:
 * { ok: true, ... } or { ok: false, code, error }, never a throw.
 *
 * storage: a Mesh storage, or a function that makes one when the Mesh starts.
 * lan: a function that makes the LAN discovery (MeshLAN), or null for none.
 * notify: called when the devices or the models they run change.
 * waitForStores: resolves once no clear, backup or restore holds the stores
 * shut. The Mesh's files are among what those take or replace.
 * models: a function that makes the model store (PhoneModelStore), or null
 * for a phone with none. engineHost: a function that makes the app side of
 * the engine (createAppEngineHost), or null for no engine. searchFetch: for
 * tests, a function that gives the fetchText a web search reads pages with
 * (search.mjs makes the real one).
 */
export function createAIMeshClient (options = {}) {
  const {
    storage = null,
    lan: createLAN = null,
    bootstrap,
    memory = readMemory,
    platform = platformName,
    notify = () => {},
    waitForStores = () => {},
    models: createModels = null,
    engineHost: createEngineHost = null,
    // Makes the voice model store (voice.mjs) on first use, or null for none.
    voice: createVoice = null,
    searchFetch = null,
    // Where the PDFs of the links in a question go for the app to read
    // (links.mjs), or null for none.
    linksDir = null,
    // For tests: makes the checked fetch for icons, maps and Hugging Face's
    // lists, given { accept, maxBytes } (search.mjs makeAssetFetch).
    assetFetch = null,
    // What this phone remembers for another device's question, from the app,
    // which keeps the memory: ({ query, limit, from }, { signal }) -> items.
    memorySearch = null,
    // What AI Chat's agents work with on this phone (agents.mjs): { dir,
    // notes, drives, readPdf, openTab }. dir: where their files are kept. Without
    // it, there are no agents.
    agents: agentDeps = null,
    now = Date.now,
    logger = console
  } = options
  const maxStreams = options.maxStreams ?? MAX_LIVE_STREAMS
  const idleMs = options.idleMs ?? STREAM_IDLE_MS
  const gcEveryMs = options.gcEveryMs ?? GC_EVERY_MS
  const changeDelayMs = options.changeDelayMs ?? CHANGE_DELAY_MS
  const maxMeshes = options.maxMeshes ?? MAX_MESHES
  const backgroundGraceMs = options.backgroundGraceMs ?? BACKGROUND_GRACE_MS
  const lookAgainMs = Array.isArray(options.lookAgainMs) && options.lookAgainMs.length > 0 ? options.lookAgainMs : LOOK_AGAIN_MS
  const newDeviceMs = options.newDeviceMs ?? NEW_DEVICE_MS
  // For tests: how long a reply waits while every device that can run it is
  // short of memory (the SDK's limits.memoryWait), else the SDK's minute.
  const memoryWaitMs = Number.isSafeInteger(options.memoryWaitMs) && options.memoryWaitMs > 0 ? options.memoryWaitMs : null

  let enabled = false
  let name = DEFAULT_NAME
  let app = APP
  // The app's version, for the pages a web search reads.
  let version = ''
  let mesh = null
  let meshLan = null
  let engine = null
  let models = null
  let settings = { ...DEFAULT_AI_SETTINGS }
  let device = cleanDeviceState()
  // What lending the running Mesh was last given, and the changes to it,
  // one after another.
  const lent = new WeakMap()
  let lendTask = Promise.resolve()
  let opening = null
  // Moves on with every close, so a start a close overtook closes what it
  // made instead of keeping it.
  let generation = 0
  // Moves on with every RPC_AI_ENABLE: only the last one may turn AI off
  // again when its start fails.
  let enables = 0
  // The close under way. A start waits for it: two Meshes with the same keys
  // are never up at once, and the old one's last write lands before the new
  // one reads.
  let closingTask = null
  // Settles as the next close begins. A start waiting for the stores gives
  // up then: a clear closes this client while it holds them, and would
  // otherwise wait for a start that waits for it.
  let nextClose = settleable()
  const streams = new Map()
  // Pictures made on the person's own desktops (media.mjs).
  const images = createImageJobs({ now, logger })
  let voiceStore = null
  let gcTimer = null
  let changeTimer = null
  let told = ''
  let measureChecks = 0
  // The app behind another one, as it last said, and whether it has been
  // long enough for the mesh to be off the network.
  let background = false
  // The devices seen since the mesh started, by id, and the look for the ones
  // that have gone since (lookAgain).
  const seen = new Set()
  let lookTimer = null
  let looks = 0
  // Until when a new device is looked for (expectDevice).
  let expectedUntil = 0
  let offline = false
  let backgroundTimer = null
  // Network changes one after another, each to what is wanted when it runs.
  let networkTask = Promise.resolve()
  const networkOn = new WeakMap()
  // AI Chat's agents: their runs live here, beside the Mesh they ask.
  const agents = agentDeps
    ? createAgents({
      enabled: () => enabled,
      ensureMesh: () => ensureMesh(),
      offline: () => offline,
      loadSDK,
      dir: agentDeps.dir,
      notes: agentDeps.notes || null,
      drives: agentDeps.drives || null,
      readPdf: agentDeps.readPdf || null,
      openTab: agentDeps.openTab || null,
      // The person's own memory, which the app keeps (agent-phone.mjs).
      memory: agentDeps.memory || null,
      // The pages an agent reads, with the fetch a web search uses.
      webFetch: async ({ locale }) => searchFetch
        ? searchFetch({ locale })
        : (await import('./search.mjs')).makeSearchFetch({ locale, userAgent: version ? `PeerSky/${version}` : 'PeerSky' }),
      ownDevice,
      contextLength: PHONE_CONTEXT,
      ...(Number.isSafeInteger(options.agentIdleMs) && { idleMs: options.agentIdleMs }),
      now,
      logger
    })
    : null

  function ensureMesh () {
    if (!enabled) return Promise.reject(aiError('ERR_AI_DISABLED', 'AI is off on this phone'))
    if (mesh) return Promise.resolve(mesh)
    // A start from before the last close is not this one: it closes what it
    // made, and a new one starts once that close is done.
    if (!opening || opening.generation !== generation) {
      const task = openMesh().finally(() => {
        if (opening === task) opening = null
      })
      task.generation = generation
      opening = task
    }
    return opening
  }

  // A close that is not a turn-off leaves AI on: the next request starts the
  // Mesh again.
  function overtaken () {
    return enabled
      ? aiError('ERR_CLOSED', 'The AI mesh closed while it started', { overtaken: true })
      : aiError('ERR_AI_DISABLED', 'AI was turned off')
  }

  async function openMesh () {
    const started = generation
    const current = () => started === generation
    const closed = nextClose.promise
    let next = null
    let lanRelay = null
    let nextEngine = null
    let nextModels = null
    try {
      if (closingTask) await closingTask
      // A clear, a backup or a restore takes or replaces this phone's files
      // with the stores held shut: the Mesh reads and writes its own once
      // they are let go, never while they are going.
      await Promise.race([waitForStores(), closed])
      if (!current()) throw overtaken()
      await installAbortController()
      const sdk = await loadSDK()
      const { Mesh } = sdk
      if (!current()) throw overtaken()
      // The models on this phone and the engine that runs them, when there
      // are both. Without them the phone only asks the other devices.
      nextModels = createModels ? await createModels(sdk) : null
      if (nextModels) {
        await nextModels.ready()
        await nextModels.loadPlans()
        nextModels.on('change', modelsChanged)
      }
      const host = createEngineHost ? createEngineHost() : null
      // Planned with the SDK's own numbers (engine.mjs, phonePlan).
      nextEngine = new PhoneEngine({ store: nextModels || emptyModels(), host, memory, platform, layers: sdk.DEFAULT_LAYERS, memoryNeed: sdk.memoryNeed, logger })
      nextEngine.setForeground(!background)
      nextEngine.setDevice(device)
      if (host && nextModels) await nextEngine.open()
      if (!current()) throw overtaken()
      const lend = lendingFor(nextEngine, nextModels)
      lanRelay = createLAN ? createLAN() : null
      next = new Mesh({
        storage: typeof storage === 'function' ? storage() : storage,
        name,
        app,
        engine: nextEngine,
        lan: lanRelay || false,
        bootstrap,
        // Behind another app for a while: it starts off the network.
        network: !offline,
        share: shareFor(lend),
        public: publicFor(lend),
        // Off unless the person turned it on, and only while PeerSky is in
        // front: behind another app, nothing here can look.
        meshMemory: { share: sharingMemory(), search: searchMemory },
        limits: { maxConcurrent: MAX_LENT_AT_ONCE, ...(memoryWaitMs && { memoryWait: memoryWaitMs }) },
        // Planned with the context the phone runs a model with.
        scheduler: { contextLength: PHONE_CONTEXT, constraints: { maxLatencyMs: MAX_LATENCY_MS } },
        // How each of the person's devices is reached, for the phone's log.
        log: meshLog(logger)
      })
      lent.set(next, lendKey(lend))
      networkOn.set(next, !offline)
      next.on('update', changed)
      next.on('update', lookAgain)
      next.on('warning', (error) => logger.warn('[AI mesh]', error?.message || error))
      await next.ready()
      if (!current()) throw overtaken()
    } catch (error) {
      await next?.close().catch(() => {})
      await lanRelay?.destroy().catch(() => {})
      await nextEngine?.close().catch(() => {})
      nextModels?.off('change', modelsChanged)
      await nextModels?.close().catch(() => {})
      if (current()) logger.warn('[AI mesh] Could not start:', error?.message || error)
      throw error
    }
    mesh = next
    meshLan = lanRelay
    engine = nextEngine
    models = nextModels
    sharedMemory = sharingMemory()
    startCollecting()
    // The app may have gone or come back while it started.
    syncNetwork()
    changed()
    return next
  }

  async function closeMesh (code, message) {
    generation++
    nextClose.resolve()
    nextClose = settleable()
    for (const stream of streams.values()) stream.stop(code, message)
    streams.clear()
    images.stopAll(code, message)
    // Every agent stops now, each pending ask answered no. What they save
    // of where they stopped is on disk before the close is done.
    const agentsClosing = agents ? agents.close(code, message).catch(() => {}) : null
    stopCollecting()
    stopLooking()
    seen.clear()
    expectedUntil = 0
    const closing = mesh
    const closingLan = meshLan
    const closingEngine = engine
    const closingModels = models
    const starting = opening
    const before = closingTask
    mesh = null
    meshLan = null
    engine = null
    models = null
    const task = (async () => {
      // A start this close overtook closes what it made itself.
      await starting?.catch(() => {})
      await agentsClosing
      await closing?.close().catch((error) => logger.warn('[AI mesh] Did not close cleanly:', error?.message || error))
      await closingLan?.destroy().catch(() => {})
      // The model leaves memory; a download stops, and goes on from where it
      // was the next time it is asked for.
      await closingEngine?.close().catch(() => {})
      closingModels?.off('change', modelsChanged)
      await closingModels?.close().catch(() => {})
      await before
    })()
    closingTask = task
    try {
      await task
    } finally {
      if (closingTask === task) closingTask = null
    }
  }

  // On the network, unless the app has been behind another one for a while.
  function syncNetwork () {
    networkTask = networkTask.then(async () => {
      const running = mesh
      const wanted = !offline
      if (!running || networkOn.get(running) === wanted) return
      networkOn.set(running, wanted)
      await running.setNetwork(wanted)
    }).catch((error) => {
      // Closed under it: the next start takes the network as it is then.
      if (error?.code !== 'ERR_CLOSED') logger.warn('[AI mesh] Could not change the network:', error?.message || error)
    })
    return networkTask
  }

  // The app says when it goes behind another one and when it is back
  // (RPC_PEERCHAT_PRESENCE). On Android the backend can run on without the
  // screen for PeerChat, and AI is for while PeerSky is in front. So a while
  // after it goes, replies still coming end with ERR_CLOSED and the mesh
  // leaves the network. It keeps its keys and meshes, and joins again once
  // the app is back.
  function setBackground (away) {
    away = away === true
    if (away === background) return
    background = away
    // Lending stops the moment the app goes, not after the grace below: the
    // phone runs models only while PeerSky is on the screen.
    engine?.setForeground(!away)
    applyLending()
    applyMeshMemory()
    changed()
    clearTimeout(backgroundTimer)
    backgroundTimer = null
    if (away) {
      backgroundTimer = setTimeout(goOffline, backgroundGraceMs)
      backgroundTimer.unref?.()
    } else if (offline) {
      offline = false
      syncNetwork()
    }
    if (away) stopLooking()
    else lookAgain()
  }

  function goOffline () {
    backgroundTimer = null
    if (!background || offline) return
    offline = true
    // Kept, so the app reads why once it is back.
    for (const stream of streams.values()) {
      if (stream.live) stream.stop('ERR_CLOSED', 'PeerSky went to the background')
    }
    images.stopAll('ERR_CLOSED', 'PeerSky went to the background')
    // An agent waiting on an ask hears no: nobody is there to answer.
    agents?.stopAll('ERR_CLOSED', 'PeerSky went to the background').catch(() => {})
    syncNetwork()
  }

  async function status () {
    const empty = { meshes: [], peers: [], models: [], streams: liveStreams() }
    if (!enabled) return { enabled: false, running: false, ...empty }
    let running
    try {
      running = await ensureMesh()
    } catch (error) {
      return { enabled, running: false, error: { code: errorCode(error), message: error?.message || '' }, ...empty }
    }
    const peers = running.peers()
    return {
      enabled: true,
      running: true,
      id: running.id,
      name: running.name,
      meshes: running.meshes(),
      peers: peers.filter((peer) => peer.scope === 'private'),
      // With the public mesh on: how many devices this phone sees there and
      // how many lend, and those devices, for Prefer and Never use.
      publicMesh: running.publicMesh(),
      strangers: peers.filter((peer) => peer.scope === 'public').slice(0, MAX_STRANGERS),
      // The devices the person set to Prefer or Never use, kept on this
      // phone only.
      marks: running.deviceMarks(),
      // The person's devices it has met that cannot be reached now.
      offline: typeof running.offline === 'function' ? running.offline() : [],
      // The meshes left, to join again without a code.
      left: typeof running.leftMeshes === 'function' ? running.leftMeshes() : [],
      models: running.models(),
      // The picture models on the person's own devices (never strangers').
      images: imageModelsOf(running),
      // Who can read what this phone remembers while it shares: the meshes
      // and their devices, for the line under its switch.
      memoryReaders: typeof running.meshMemoryReaders === 'function' ? running.meshMemoryReaders() : { meshes: [], devices: [] },
      streams: liveStreams(),
      local: localStatus()
    }
  }

  // This phone's own part: its engine, the models it can hold and has, the
  // downloads, and whether it lends now.
  function localStatus () {
    const budget = engine?.available ? engine.budget() : 0
    const have = new Set((models?.list() || []).map((model) => model.id))
    const downloads = models?.downloads() || []
    const lend = currentLending()
    const row = (model, fits, recommended) => ({
      id: model.id,
      name: model.name,
      quant: model.quant,
      bytes: model.bytes,
      fits,
      recommended,
      downloaded: have.has(model.id),
      download: downloads.find((job) => job.id === model.id) || null,
      ...(model.repo && !catalogModel(model.id) ? { repo: model.repo } : {})
    })
    return {
      engine: engine?.available === true,
      budget,
      models: [
        ...modelsForBudget(budget).map((model) => row(model, model.fits, model.recommended)),
        // Found on Hugging Face: downloaded, or on their way.
        ...(models?.addedModels?.() || []).map((model) => row(model, budget >= model.minMemory, false))
      ],
      lending: lend.lending,
      reason: lend.reason,
      settings: { ...settings }
    }
  }

  function lendingFor (phoneEngine, store) {
    return lendingState({
      settings,
      device,
      foreground: !background,
      engine: phoneEngine?.available === true,
      models: store?.list().length || 0
    })
  }

  function currentLending () {
    return lendingFor(engine, models)
  }

  // Strangers' devices only when the person asked: to use them, or to run
  // their requests, and that only while the phone lends at all.
  function publicFor (lend) {
    const serve = settings.publicServe === true && lend.lending
    const use = settings.publicUse === true
    return { enabled: use || serve, use, serve }
  }

  function lendKey (lend) {
    return JSON.stringify([lend.lending, lend.reason, publicFor(lend)])
  }

  // Mesh memory is a pool: while the person has it on and PeerSky is in
  // front, this phone shares what it remembers with the devices that have it
  // on too, and asks them. Off, it does neither.
  function sharingMemory () {
    return settings.shareMemory === true && !background
  }

  // Another device's question, answered by the app from its memory. What it
  // gives back the SDK checks and cuts to size.
  async function searchMemory (ask, { signal, peer } = {}) {
    if (!sharingMemory() || !memorySearch) return []
    const reply = await memorySearch({ query: ask.query, limit: ask.limit, from: typeof peer?.name === 'string' ? peer.name.slice(0, 64) : '' }, { signal })
    return Array.isArray(reply) ? reply : []
  }

  // On or off at once, in the running Mesh: a question it is looking up
  // ends there when it goes off.
  let sharedMemory = null
  function applyMeshMemory () {
    const running = mesh
    if (!running) return
    const share = sharingMemory()
    if (sharedMemory === share && sharedMemory !== null) return
    sharedMemory = share
    running.configure({ meshMemory: { share } }).catch((error) => {
      if (error?.code !== 'ERR_CLOSED') logger.warn('[AI mesh] Could not change memory sharing:', error?.message || error)
    })
  }

  // What the person's other devices remember about a question, from those
  // in the pool with this phone (AI Chat, RPC_AI_MEMORY). Only while its own
  // switch is on: off, it is out of the pool, asks no one and starts no
  // mesh for it. Never written anywhere here.
  async function askMeshMemory (payload) {
    if (!enabled) throw aiError('ERR_AI_DISABLED', 'AI is off on this phone')
    if (!sharingMemory()) return { items: [], reason: 'off' }
    const question = typeof payload.question === 'string' ? payload.question.slice(0, MEMORY_QUESTION_CHARS) : ''
    const running = await ensureMesh()
    if (offline) return { items: [] }
    const found = await running.askMemory(question, { limit: 8, timeout: MEMORY_ASK_MS })
    return { items: Array.isArray(found?.items) ? found.items : [] }
  }

  // The running Mesh lends as the settings and the phone say now.
  function applyLending () {
    const running = mesh
    if (!running) return lendTask
    const lend = currentLending()
    const key = lendKey(lend)
    if (lent.get(running) === key) return lendTask
    lent.set(running, key)
    lendTask = lendTask.then(async () => {
      if (running !== mesh) return
      await running.configure({ share: shareFor(lend) })
      await running.setPublic(publicFor(lend))
    }).catch((error) => {
      if (error?.code !== 'ERR_CLOSED') logger.warn('[AI mesh] Could not change lending:', error?.message || error)
    })
    return lendTask
  }

  function modelsChanged () {
    changed()
  }

  async function configure (payload) {
    // A mesh's name on this phone ({ id, name }): the other devices keep
    // theirs. The SDK keeps it plain and short.
    if (payload.rename !== undefined) {
      const rename = payload.rename && typeof payload.rename === 'object' ? payload.rename : {}
      if (typeof rename.id !== 'string' || !MESH_ID.test(rename.id) || typeof rename.name !== 'string') throw aiError('ERR_BAD_REQUEST', 'Not a mesh name')
      const running = await ensureMesh()
      const named = await running.rename(rename.id, rename.name.slice(0, 200))
      changed()
      return { id: named.id, name: named.name }
    }
    // Prefer, Never use or Auto for another device ({ id, mark }), kept by
    // the SDK on this phone only.
    if (payload.mark !== undefined) {
      const mark = payload.mark && typeof payload.mark === 'object' ? payload.mark : {}
      if (typeof mark.id !== 'string' || !DEVICE_ID.test(mark.id) || !DEVICE_MARKS.has(mark.mark)) throw aiError('ERR_BAD_REQUEST', 'Not a device or a choice')
      const running = await ensureMesh()
      const marks = await running.markDevice(mark.id, mark.mark === 'normal' ? null : mark.mark)
      changed()
      return { marks }
    }
    // An offline device of the person's off this phone's list ({ id }): one
    // that made new keys never comes back under its old id. It shows again
    // if it connects. The SDK keeps the list on this phone only.
    if (payload.forget !== undefined) {
      const forget = payload.forget && typeof payload.forget === 'object' ? payload.forget : {}
      if (typeof forget.id !== 'string' || !DEVICE_ID.test(forget.id)) throw aiError('ERR_BAD_REQUEST', 'Not a device')
      const running = await ensureMesh()
      const forgotten = await running.forgetDevice(forget.id)
      changed()
      return { forgotten }
    }
    if (payload.settings !== undefined) settings = cleanSettings(payload.settings, settings)
    if (payload.device !== undefined) {
      device = cleanDeviceState(payload.device && typeof payload.device === 'object' ? payload.device : {}, device)
      engine?.setDevice(device)
    }
    applyLending()
    applyMeshMemory()
    changed()
    const lend = currentLending()
    return { lending: lend.lending, reason: lend.reason }
  }

  // A model on the list by its id, or one found on Hugging Face by its repo
  // and file: what Hugging Face says of it now is read here again, never
  // taken from the app, and the download is pinned to that commit, size and
  // SHA-256.
  async function modelDownload (payload) {
    const running = await ensureMesh()
    if (!models || !engine?.available) throw aiError('ERR_NO_ENGINE', 'This phone cannot run models')
    let model = null
    let spec = null
    if (payload.repo !== undefined) {
      if (!isHFRepo(payload.repo) || typeof payload.file !== 'string') throw aiError('ERR_BAD_REQUEST', 'Not a model')
      const repo = shapeHFRepo(payload.repo, await hubJson(hfRepoUrl(payload.repo)))
      if (repo.gated) throw aiError('ERR_GATED', 'That model needs a Hugging Face login')
      spec = repo.files.find((file) => file.file === payload.file) || null
      if (!spec) throw aiError('ERR_NOT_FOUND', 'That repo has no such model file')
      model = catalogModel(spec.id) || spec
      if (catalogModel(spec.id)) spec = null
    } else {
      model = catalogModel(cleanModelId(payload.id)) || models.model?.(cleanModelId(payload.id)) || null
      if (!model) throw aiError('ERR_NOT_FOUND', 'That model is not one this phone can download')
    }
    if (engine.budget() < model.minMemory && !models.has(model.id)) throw aiError('ERR_TOO_LARGE', 'This phone does not have the memory for that model')
    const store = models
    store.download(model.id, spec ? hfModelSpec(spec) : null).then(() => {
      if (running !== mesh) return
      running.advertise()
      applyLending()
      changed()
    }, () => changed())
    changed()
    return {}
  }

  async function modelCancel (payload) {
    await ensureMesh()
    const id = cleanModelId(payload.id)
    return { found: models ? models.cancel(id) : false }
  }

  async function modelRemove (payload) {
    const running = await ensureMesh()
    const id = cleanModelId(payload.id)
    if (!models) return { removed: false }
    if (!models.model?.(id)) throw aiError('ERR_NOT_FOUND', 'That model is not one this phone can download')
    // Out of memory first: the file goes once nothing reads it.
    await engine?.release(id)
    const removed = await models.remove(id)
    if (running === mesh) {
      running.advertise()
      applyLending()
    }
    changed()
    return { removed }
  }

  // The checked fetches for what AI Chat shows beside answers and for
  // Hugging Face's lists, made once each (search.mjs makeAssetFetch).
  const assetFetches = new Map()
  async function fetcher (kind) {
    if (assetFetches.has(kind)) return assetFetches.get(kind)
    const web = await import('./search.mjs')
    const userAgent = version ? `PeerSky/${version} (+https://github.com/p2plabsxyz/peersky-mobile)` : 'PeerSky (+https://github.com/p2plabsxyz/peersky-mobile)'
    const options = {
      json: { accept: (type) => /^application\/json\b/i.test(type), maxBytes: 4 * 1024 * 1024, acceptHeader: 'application/json' },
      place: { accept: (type) => /^application\/json\b/i.test(type), maxBytes: 64 * 1024, acceptHeader: 'application/json' },
      icon: { accept: (type) => /^image\//i.test(type) && !/svg/i.test(type), maxBytes: 32 * 1024, acceptHeader: 'image/png,image/x-icon,image/*;q=0.8' },
      tile: { accept: (type) => /^image\/png\b/i.test(type), maxBytes: 256 * 1024, acceptHeader: 'image/png' }
    }[kind]
    const made = assetFetch ? assetFetch({ ...options, kind }) : web.makeAssetFetch({ ...options, userAgent })
    assetFetches.set(kind, made)
    return made
  }

  // JSON from Hugging Face's API: public, no cookies, no token.
  async function hubJson (url) {
    const fetchJson = await fetcher('json')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(aiError('ERR_TIMEOUT', 'Hugging Face did not answer')), 20000)
    try {
      const reply = await fetchJson(url, { signal: controller.signal })
      if (reply.status === 404) throw aiError('ERR_NOT_FOUND', 'Hugging Face has no such model')
      if (reply.status !== 200) throw aiError('ERR_NETWORK', `Hugging Face answered ${reply.status}`)
      return JSON.parse(b4a.toString(reply.bytes, 'utf8'))
    } catch (error) {
      if (typeof error?.code === 'string' && /^ERR_(NOT_FOUND|NETWORK|TIMEOUT)$/.test(error.code)) throw error
      throw aiError('ERR_NETWORK', 'Hugging Face could not be reached')
    } finally {
      clearTimeout(timer)
    }
  }

  // Settings > Local AI looks for models on Hugging Face: { op: 'search',
  // query } lists GGUF repos, { op: 'files', repo } the models in one, each
  // with whether this phone has the memory for it.
  async function modelFind (payload) {
    await ensureMesh()
    if (payload.op === 'search') {
      const query = typeof payload.query === 'string' ? payload.query.slice(0, 100) : ''
      if (!query.trim()) return { results: [] }
      return { results: shapeHFSearch(await hubJson(hfSearchUrl(query))) }
    }
    if (payload.op === 'files') {
      if (!isHFRepo(payload.repo)) throw aiError('ERR_BAD_REQUEST', 'Not a Hugging Face model')
      const repo = shapeHFRepo(payload.repo, await hubJson(hfRepoUrl(payload.repo)))
      const budget = engine?.available ? engine.budget() : 0
      return {
        repo: repo.repo,
        gated: repo.gated,
        files: repo.files.map((file) => ({
          id: file.id,
          file: file.file,
          name: file.name,
          quant: file.quant,
          bytes: file.bytes,
          fits: budget >= file.minMemory,
          downloaded: models?.has(file.id) === true
        }))
      }
    }
    throw aiError('ERR_BAD_REQUEST', 'Not something to look for')
  }

  let iconCache = null
  let mapCache = null
  let linkReads = 0
  // What AI Chat shows beside an answer: { op: 'icons', hosts } gives the
  // sites' icons, { op: 'map', question } a small map when the question is
  // about a place. Only AI Chat asks, and only with its web search on.
  async function webExtras (payload) {
    if (!enabled) throw aiError('ERR_AI_DISABLED', 'AI is off on this phone')
    await installAbortController()
    if (payload.op === 'icons') {
      if (!iconCache) {
        const { createIconCache } = await import('./favicons.mjs')
        iconCache = createIconCache({ fetchAsset: await fetcher('icon'), logger })
      }
      return { icons: await iconCache.icons(Array.isArray(payload.hosts) ? payload.hosts.slice(0, 32) : []) }
    }
    if (payload.op === 'map') {
      if (!mapCache) {
        const { createMapCache } = await import('./maps.mjs')
        mapCache = createMapCache({ fetchJson: await fetcher('place'), fetchTile: await fetcher('tile'), logger })
      }
      // The place named in the language PeerSky shows (maps.mjs placeLanguages).
      return { map: await mapCache.map(typeof payload.question === 'string' ? payload.question : '', { reply: payload.reply === true, locale: typeof payload.locale === 'string' ? payload.locale.slice(0, 16) : '' }) }
    }
    // The links in a question, read on this phone before it is answered
    // (links.mjs): each page's text, a PDF's file for the app's reader, or
    // why it could not be read. A few reads at a time.
    if (payload.op === 'read') {
      if (typeof payload.text !== 'string') throw aiError('ERR_BAD_REQUEST', 'No message to read the links of')
      if (linkReads >= MAX_LINK_READS) throw aiError('ERR_TOO_MANY_STREAMS', 'Too many links are being read at once')
      linkReads++
      try {
        const { readQuestionLinks } = await import('./links.mjs')
        const locale = typeof payload.locale === 'string' && LOCALE.test(payload.locale) ? payload.locale : 'en-US'
        const fetchText = searchFetch
          ? searchFetch({ locale })
          : (await import('./search.mjs')).makeSearchFetch({ locale, userAgent: version ? `PeerSky/${version}` : 'PeerSky' })
        return { pages: await readQuestionLinks(payload.text.slice(0, 8000), { fetchText, dir: linksDir }) }
      } finally {
        linkReads--
      }
    }
    throw aiError('ERR_BAD_REQUEST', 'Not something to show')
  }

  async function voiceModels () {
    if (!voiceStore) {
      if (!createVoice) throw aiError('ERR_NO_ENGINE', 'This phone has no voice models')
      voiceStore = await createVoice()
    }
    return voiceStore
  }

  // AI Chat's voice models and pictures (RPC_AI_MEDIA). Voice: { op:
  // 'voice-status' } lists the packs, 'voice-download', 'voice-cancel' and
  // 'voice-remove' take { id }. Pictures: { op: 'image-start', prompt }
  // asks one of the person's desktops for a picture of what the question
  // asks for, 'image-read' { jobId, version, waitMs } waits for its next
  // step, 'image-cancel' { jobId } stops it there too.
  async function media (payload) {
    if (!enabled) throw aiError('ERR_AI_DISABLED', 'AI is off on this phone')
    const op = payload.op
    if (op === 'voice-status') return { packs: (await voiceModels()).list() }
    if (op === 'voice-download' || op === 'voice-cancel' || op === 'voice-remove') {
      if (!isVoicePack(payload.id)) throw aiError('ERR_BAD_REQUEST', 'Not a voice model')
      const store = await voiceModels()
      if (op === 'voice-cancel') return { found: store.cancel(payload.id) }
      if (op === 'voice-remove') return { removed: await store.remove(payload.id) }
      store.download(payload.id).catch(() => {})
      return {}
    }
    if (op === 'image-start') {
      const running = await ensureMesh()
      if (offline) throw aiError('ERR_CLOSED', 'PeerSky is in the background')
      return images.start({ mesh: running, prompt: await picturePromptFor(payload.prompt) })
    }
    // Which models in the mesh read pictures, and which of the person's
    // devices make them: for AI Chat to say so before it sends anything.
    if (op === 'picture-info') {
      const running = await ensureMesh()
      const own = (model) => model.local === true || !Array.isArray(model.peers) || model.peers.some((peer) => !peer?.scope || peer.scope === 'private')
      const vision = running.models().filter((model) => model?.vision === true && own(model)).map((model) => ({ id: String(model.id), name: String(model.name || '') }))
      return { vision, images: imageModelsOf(running) }
    }
    if (op === 'image-read') return images.read(payload)
    if (op === 'image-cancel') return images.cancel(payload)
    throw aiError('ERR_BAD_REQUEST', 'Not something AI Chat makes')
  }

  async function enable (payload) {
    if (typeof payload.enabled !== 'boolean') throw aiError('ERR_BAD_REQUEST', 'enabled is true or false')
    const call = ++enables
    if (typeof payload.name === 'string' && payload.name.trim()) name = payload.name.trim().slice(0, MAX_NAME_LENGTH)
    if (typeof payload.version === 'string' && VERSION.test(payload.version)) {
      app = `${APP}/${payload.version}`
      version = payload.version
    }
    if (!payload.enabled) {
      enabled = false
      // A voice model on its way down stops too: off means nothing of AI
      // goes on. It goes on from where it was when asked for again.
      const voices = voiceStore
      voiceStore = null
      await closeMesh('ERR_AI_DISABLED', 'AI was turned off')
      if (voices) await voices.close().catch(() => {})
      changed()
      return { enabled: false }
    }
    enabled = true
    let running
    try {
      running = await ensureMesh()
    } catch (error) {
      // Off again: a switch that says on while nothing runs would mislead.
      // Not when a later turn-on or turn-off came while it started, which
      // says what AI is now, nor for a close that keeps AI on.
      if (call === enables && !error?.overtaken) {
        enabled = false
        changed()
      }
      throw error
    }
    if (running.name !== name) await running.configure({ name })
    return { enabled: true, id: running.id, name: running.name }
  }

  async function joinMesh (payload) {
    const running = await ensureMesh()
    // One this phone left, joined again with the secret it kept: no code.
    if (payload.id !== undefined) {
      const id = payload.id
      if (typeof id !== 'string' || !MESH_ID.test(id)) throw aiError('ERR_BAD_REQUEST', 'Not a mesh')
      if (!running.leftMeshes().some((left) => left.id === id)) throw aiError('ERR_NOT_FOUND', 'This phone did not leave that mesh')
      if (running.meshes().length >= maxMeshes) throw aiError('ERR_TOO_MANY_MESHES', 'This phone is in as many meshes as it can be')
      const joined = await running.rejoin(id)
      changed()
      return { id: joined.id, name: joined.name }
    }
    const code = canonicalCode(payload.code, await loadSDK())
    // A mesh joined before is joined again, whatever the count.
    const meshes = running.meshes()
    if (meshes.length >= maxMeshes && !meshes.some((joined) => running.invite(joined.id) === code)) {
      throw aiError('ERR_TOO_MANY_MESHES', 'This phone is in as many meshes as it can be')
    }
    const joined = await running.join(code, typeof payload.name === 'string' ? payload.name : '')
    changed()
    return { id: joined.id, name: joined.name }
  }

  // A new mesh made here, under the name the person gave it. Its code comes
  // back for Add a device, which the app shows at once, as the desktop does.
  // As invite, not code, which a failed reply uses for its error.
  async function createMesh (payload) {
    const running = await ensureMesh()
    if (running.meshes().length >= maxMeshes) throw aiError('ERR_TOO_MANY_MESHES', 'This phone is in as many meshes as it can be')
    const made = await running.create(typeof payload.name === 'string' ? payload.name : '')
    expectDevice()
    changed()
    return { id: made.id, name: made.name, invite: made.code }
  }

  // The code of a mesh this phone is in, for Add a device. Whoever has it can
  // join, so only the app gets it, and never a log.
  async function inviteMesh (payload) {
    const running = await ensureMesh()
    const id = payload.id
    if (typeof id !== 'string' || !MESH_ID.test(id)) throw aiError('ERR_BAD_REQUEST', 'Not a mesh')
    if (!running.meshes().some((joined) => joined.id === id)) throw aiError('ERR_NOT_FOUND', 'This phone is not in that mesh')
    expectDevice()
    return { invite: running.invite(id) }
  }

  async function leaveMesh (payload) {
    const running = await ensureMesh()
    const id = payload.id
    if (typeof id !== 'string' || !MESH_ID.test(id)) throw aiError('ERR_BAD_REQUEST', 'Not a mesh')
    // A left one forgotten, with its secret: joining it again takes a code.
    if (payload.forget === true) {
      const forgotten = await running.forget(id)
      changed()
      return { forgotten }
    }
    if (!running.meshes().some((joined) => joined.id === id)) throw aiError('ERR_NOT_FOUND', 'This phone is not in that mesh')
    await running.leave(id)
    // Its devices are no longer looked for.
    stopLooking()
    seen.clear()
    expectedUntil = 0
    changed()
    return {}
  }

  async function chatStart (payload) {
    const running = await ensureMesh()
    // AI Chat and P2PMD ask for today's date in the chat (today: true), in
    // the SDK's words, as the phone's agents and web search have it: asked
    // on a Thursday about a plan for that Saturday, a model that was never
    // told the date said the plan was in the future. A page's chat goes as
    // the page sent it.
    const sent = cleanChatMessages(payload.messages)
    const messages = payload.today === true ? (await import('./search.mjs')).withToday(sent) : sent
    // A question with pictures is about them: no web search, and it goes to
    // a model that reads pictures (parts.mjs).
    const pictures = hasPictures(messages)
    // A picture or audio asked of models that write text: the app says so,
    // and nothing goes to a model, which would only pretend (AI Chat only).
    // make: AI Chat's question about the past, which is never searched, and
    // still asks for one ("draw the lighthouse picture again").
    if (!pictures && (payload.search === true || payload.autoSearch === true || payload.make === true)) {
      const kind = (await import('./search.mjs')).askedToMake(lastQuestion(messages))
      if (kind) return { generate: kind }
    }
    const ref = cleanModelRef(payload.model) ?? AUTO_MODEL
    const auto = ref.toLowerCase() === AUTO_MODEL
    // Checked again after waiting for a round trip: much can change in that.
    const check = () => {
      if (running !== mesh) {
        throw enabled ? aiError('ERR_CLOSED', 'The AI mesh closed') : aiError('ERR_AI_DISABLED', 'AI was turned off')
      }
      // Off the network behind another app: nothing could answer.
      if (offline) throw aiError('ERR_CLOSED', 'PeerSky is in the background')
      collect()
      if (liveStreams() >= maxStreams) throw aiError('ERR_TOO_MANY_STREAMS', 'Too many replies at once')
    }
    check()
    // The pages of the links in the question, which the app read first
    // (op 'read'): its sources, with a web search too when it asks for what
    // they cannot hold (search.mjs). They must still fit in one request,
    // and the model is planned for the chat with them.
    const linked = pictures ? { pages: [] } : (await import('./links.mjs')).cleanLinkPages(payload.pages, payload.unread)
    const searching = payload.search === true || payload.autoSearch === true
    // What stays on the person's own devices, whatever "Use public devices
    // when mine can't" says: a chat with a picture, and one the app marks
    // private, as it does for a question with files or with lines from
    // memory, for P2PMD's notes and for a page's own prompts. The Mesh then
    // plans and runs it on their devices alone (the SDK's public: false).
    // The app can only ask for this, never ask to be let out of it.
    const own = pictures || payload.private === true
    if (linked.pages.length > 0) {
      const { withLinkedPages } = await import('./sources.mjs')
      linked.messages = withLinkedPages(messages, linked, { maxChars: linkRoom(messages) })
      if (b4a.byteLength(JSON.stringify(linked.messages)) > MAX_CHAT_BYTES - REQUEST_ROOM) throw aiError('ERR_TOO_LARGE', 'This chat is too long')
    }
    const plan = await planChat(running, ref, linked.messages || messages, auto, own)
    check()
    if (!plan.ok) {
      throw aiError('ERR_NO_ROUTE', noRouteMessage(plan), {
        reason: plan.reason || 'no-route',
        ...(typeof plan.cause === 'string' && { cause: plan.cause }),
        ...idleDevice(plan)
      })
    }
    const stream = new ChatStream(b4a.toString(randomBytes(16), 'hex'), { now })
    streams.set(stream.id, stream)
    // Thinking is off unless the app asks: a thinking model would otherwise
    // spend the answer's whole length before it says anything.
    const body = { messages, chat_template_kwargs: { enable_thinking: payload.think === true } }
    // P2PMD and pages may ask for a longer answer or a cooler one, within
    // bounds, and P2PMD for no presence penalty for an edit, which writes the
    // note's own words again. Left out, the device that runs it decides.
    if (Number.isInteger(payload.maxTokens) && payload.maxTokens > 0) body.max_tokens = Math.min(payload.maxTokens, MAX_ANSWER_TOKENS)
    if (typeof payload.temperature === 'number' && Number.isFinite(payload.temperature)) body.temperature = Math.min(2, Math.max(0, payload.temperature))
    if (Number.isFinite(payload.presencePenalty) && payload.presencePenalty >= -2 && payload.presencePenalty <= 2) body.presence_penalty = payload.presencePenalty
    // With 'auto' the Mesh picks again as it runs, so its route says which
    // model and why (route.choice). The graph is the one just planned on.
    const request = { model: auto ? AUTO_MODEL : { id: plan.model.id }, body, ...(own && { public: false }) }
    const locale = typeof payload.locale === 'string' && LOCALE.test(payload.locale) ? payload.locale : 'en-US'
    // The ask this turn answers a question about, when AI Chat asked first
    // ("Plan a hike trip", "Where?", "Near Pune"): only for that turn.
    const about = typeof payload.about === 'string' ? payload.about.slice(0, 4000) : ''
    // A note from AI Chat for this answer: after the question, never in
    // what the web search writes its queries from (parts.mjs withAnswerNote).
    const note = cleanAnswerNote(payload.note)
    // A question for places around the person ("a pizza place near me"):
    // searched for where they said they are in the chat, or as it is, with
    // the globe off too, and answered for that place or asking for one
    // (search.mjs nearbyAsk). The app's map is of that place.
    let nearby = null
    if (pictures) {
      pump(running, stream, noted(request, note))
    } else if (linked.pages.length > 0 || searching) {
      const web = await import('./search.mjs')
      // What the person told AI Chat of themselves before, from memory: a
      // place there counts for "near me" when the chat names none.
      nearby = web.nearbyAsk(messages, { said: payload.said })
      const said = nearby ? [note, web.nearbyNote(nearby.place)].filter(Boolean).join(' ') : note
      if (linked.pages.length > 0) {
        searchFirst(running, stream, request, locale, { linked, maxChars: linkRoom(messages), note: said, nearby, small: await smallModelFor(plan.model) })
      } else if (payload.search === true) {
        stream.setSearch({ step: 'queries' })
        // A small model knows too little to say no search would help.
        searchFirst(running, stream, request, locale, { about, note: said, nearby, small: await smallModelFor(plan.model) })
      } else {
        // The globe is off: only a question that clearly needs the web is
        // searched (the SDK's strict search), and the app turns the globe on
        // once it sees the search begin. A question about a place is one: it
        // gets a map, and the pages about the place with it. So is one for
        // places around the person.
        const place = nearby !== null || web.askedForPlace(lastQuestion(messages))?.sure === true
        if (place) stream.setSearch({ step: 'queries' })
        // A model too small to say whether a question needs the web is not
        // asked: the question's own words decide (search.mjs decidesSearch).
        searchFirst(running, stream, request, locale, { strict: !place, about, note: said, nearby, small: await smallModelFor(plan.model), decides: web.decidesSearch(sizedModel(running, plan.model)) })
      }
    } else {
      pump(running, stream, noted(request, note))
    }
    return { streamId: stream.id, model: plan.model, ...(nearby?.place && { place: nearby.place }) }
  }

  // The request with the note after its last question.
  function noted (request, note) {
    return note ? { ...request, body: { ...request.body, messages: withAnswerNote(request.body.messages, note) } } : request
  }

  // AI Chat's web search, before the answer: the model writes search
  // queries, DuckDuckGo finds pages, this phone reads them (search.mjs), and
  // the answer is asked for with the pages in it. Only AI Chat sends
  // search; P2PMD and window.llm never do, so no page can make the phone
  // open web pages. The queries and the page requests are all that leave:
  // the question and the answer stay with the person's own model.
  async function searchFirst (running, stream, request, locale, { strict = false, about = '', note = '', small = false, decides = true, nearby = null, linked = null, maxChars } = {}) {
    let result
    // Deciding whether to search shows nothing: only a search that begins.
    // Nor does it for linked pages, which are the sources either way.
    let began = !strict && !linked
    // The search's own question to the model ended on devices short of
    // memory: the answer would wait on them all over again.
    let short = null
    try {
      const web = await import('./search.mjs')
      const fetchText = searchFetch
        ? searchFetch({ locale })
        : web.makeSearchFetch({ locale, userAgent: version ? `PeerSky/${version}` : 'PeerSky' })
      result = await web.searchTheWeb({
        messages: request.body.messages,
        chatOnce: async (messages, options) => {
          try {
            return await chatOnce(running, request.model, messages, { ...options, stream, own: request.public === false })
          } catch (error) {
            if (error?.code === 'ERR_BUSY' && error?.why === 'memory') short = error
            throw error
          }
        },
        fetchText,
        signal: stream.signal,
        strict,
        small,
        decides,
        about,
        nearby,
        linked,
        maxChars,
        onStep: (step) => {
          if (!began && step.step !== 'searching') return
          began = true
          stream.setSearch(step)
        }
      })
    } catch (error) {
      if (!stream.done) stream.fail(errorCode(error), error?.message || 'The web search failed', error?.why)
      return
    }
    if (stream.done) return
    if (short) {
      stream.fail(errorCode(short), short.message || 'Your devices are short of memory', short.why)
      return
    }
    // where: the search was for places around the person, who has not said
    // where they are: AI Chat asks for their city or area under the answer.
    if (began || linked) stream.setSearch({ step: 'done', searched: result.searched === true, reason: typeof result.reason === 'string' ? result.reason : null, queries: result.queries, sources: result.sources, ...(nearby && !nearby.place && result.searched === true && { where: true }) })
    // Not searched with the globe off, though the answer may be out of date
    // without the web: the app says so under it, and leaves the globe off.
    else if (result.stale === true) stream.setSearch({ step: 'done', searched: false, stale: true, reason: null, queries: [], sources: [] })
    // The pages in the chat must still fit in one request.
    if (b4a.byteLength(JSON.stringify(result.messages)) > MAX_CHAT_BYTES - REQUEST_ROOM) {
      stream.fail('ERR_TOO_LARGE', 'This chat is too long')
      return
    }
    pump(running, stream, noted({ ...request, body: { ...request.body, messages: result.messages } }, note))
  }

  // A plan names its model (id, name, alias). How large it is, in
  // parameters and bytes, is in the mesh's list of models.
  function sizedModel (running, model) {
    try {
      return running.models().find((entry) => entry.id === model?.id) || model
    } catch {
      return model
    }
  }

  // Whether a model is a small one, as the SDK's web search counts them.
  async function smallModelFor (model) {
    try {
      return (await import('./search.mjs')).smallModel(model)
    } catch {
      return false
    }
  }

  // One short reply as text, thinking off: the web search's queries. While
  // it waits on the person's devices, the reply it is for says which and why.
  // own: it stays on the person's own devices, as the answer it is for does.
  async function chatOnce (running, model, messages, { maxTokens, temperature, signal, stream = null, own = false } = {}) {
    const body = { messages, chat_template_kwargs: { enable_thinking: false } }
    if (Number.isInteger(maxTokens) && maxTokens > 0) body.max_tokens = Math.min(maxTokens, MAX_ANSWER_TOKENS)
    if (typeof temperature === 'number' && Number.isFinite(temperature)) body.temperature = Math.min(2, Math.max(0, temperature))
    let text = ''
    for await (const value of running.chat({ model, body, ...(own && { public: false }) }, { signal })) {
      if (value?.waiting !== undefined) {
        stream?.setWaiting(value.waiting, ownDevice(running))
        continue
      }
      if (typeof value?.delta?.content === 'string') text += value.delta.content
      if (text.length > 4096) break
    }
    stream?.setWaiting(false)
    return text
  }

  // The plan, once every device it could use has a measured round trip, or
  // the plan as it is after a short wait for one. Model 'auto' also waits
  // while a device with models is left out for that: a better model for the
  // question may be there.
  // own: planned on the person's own devices alone (chatStart).
  async function planChat (running, ref, messages, auto, own = false) {
    const until = Date.now() + FIRST_ROUND_TRIP_WAIT_MS
    for (;;) {
      const plan = running.plan({ model: ref, messages, ...(own && { public: false }) })
      const settled = plan.ok && !(auto && waitingForRoundTrip(running, plan, { withModels: true }))
      if (settled || running !== mesh || Date.now() >= until || !waitingForRoundTrip(running, plan)) return plan
      await new Promise((resolve) => setTimeout(resolve, FIRST_ROUND_TRIP_CHECK_MS))
    }
  }

  async function chatRead (payload) {
    const id = payload.streamId
    if (!isStreamId(id)) throw aiError('ERR_BAD_REQUEST', 'Not a reply')
    const stream = streams.get(id)
    if (!stream) {
      throw enabled ? aiError('ERR_NOT_FOUND', 'That reply is gone') : aiError('ERR_AI_DISABLED', 'AI is off on this phone')
    }
    const from = payload.from ?? 0
    if (!Number.isInteger(from) || from < 0 || from > stream.length) throw aiError('ERR_BAD_REQUEST', 'Not a place in that reply')
    stream.touch()
    await stream.wait(from, readWait(payload.waitMs), payload.searchVersion)
    stream.touch()
    return stream.read(from)
  }

  async function chatCancel (payload) {
    const id = payload.streamId
    if (!isStreamId(id)) throw aiError('ERR_BAD_REQUEST', 'Not a reply')
    const stream = streams.get(id)
    if (stream) {
      streams.delete(id)
      stream.stop('ERR_ABORTED', 'Stopped')
    }
    return { found: !!stream }
  }

  // Reads the reply into its stream. Stopping the stream aborts the run, and
  // the Mesh tells the device running it to stop too.
  async function pump (running, stream, request) {
    let events = null
    try {
      events = running.chat(request, { signal: stream.signal })
      for (;;) {
        const { value, done } = await events.next()
        if (done) {
          stream.end(value)
          return
        }
        if (value?.route) stream.setRoute(value.route)
        // The answer moved to another device. Its delta is empty: nothing
        // of it goes into the text.
        if (value?.recovered) {
          stream.recover(value.recovered)
          continue
        }
        // It waits before it starts: which of the person's devices and why.
        if (value?.waiting !== undefined) {
          stream.setWaiting(value.waiting, ownDevice(running))
          continue
        }
        const delta = value?.delta
        if (typeof delta?.reasoning_content === 'string') stream.append('reasoning', delta.reasoning_content)
        if (typeof delta?.content === 'string') stream.append('text', delta.content)
        if (stream.done) return
      }
    } catch (error) {
      stream.fail(errorCode(error), error?.message || 'The reply failed', error?.why)
    } finally {
      if (!stream.done) stream.fail('ERR_CLOSED', 'The reply ended')
      events?.return().catch(() => {})
    }
  }

  function liveStreams () {
    let live = 0
    for (const stream of streams.values()) if (stream.live) live++
    return live
  }

  // Replies nobody has read for a while are stopped and dropped: the app that
  // asked is gone, and the device running one is better off free. One with a
  // read waiting on it is being read, though its last read may look old: on
  // a phone that slept, this can run before that read wakes.
  function collect () {
    const time = now()
    for (const [id, stream] of streams) {
      if (stream.waiters.size > 0 || time - stream.touched <= idleMs) continue
      streams.delete(id)
      stream.stop('ERR_ABORTED', 'Nobody read the reply')
    }
    const finished = [...streams.values()].filter((stream) => stream.done)
    for (const stream of finished.slice(0, Math.max(0, finished.length - KEEP_DONE_STREAMS))) streams.delete(stream.id)
    images.collect()
  }

  function startCollecting () {
    if (gcTimer) return
    gcTimer = setInterval(collect, gcEveryMs)
    gcTimer.unref?.()
  }

  function stopCollecting () {
    clearInterval(gcTimer)
    gcTimer = null
  }

  // The app hears when what it shows changed: AI on or off, the meshes, the
  // devices, where they are and the models they run. Not every advert: those
  // come every half minute with nothing new.
  function changed () {
    if (changeTimer) return
    changeTimer = setTimeout(() => {
      changeTimer = null
      const state = snapshot()
      // A device is planned on only once its round trip is known, which no
      // event says: looked at again until it is, for as long as an advert
      // takes to come again.
      measureChecks = unmeasured() ? measureChecks + 1 : 0
      if (measureChecks > 0 && measureChecks <= MEASURE_CHECKS) changed()
      if (state === told) return
      told = state
      try {
        notify()
      } catch (error) {
        logger.warn('[AI mesh] Could not tell the app:', error?.message || error)
      }
    }, changeDelayMs)
    changeTimer.unref?.()
  }

  function unmeasured () {
    return !!mesh && mesh.peers().some((peer) => peer.fresh && peer.models.length > 0 && !Number.isFinite(peer.rtt))
  }

  function snapshot () {
    if (!mesh) return JSON.stringify([enabled, false])
    const lend = currentLending()
    const local = [
      engine?.available === true,
      lend.lending,
      lend.reason,
      (models?.list() || []).map((model) => model.id),
      // A download moves the page on by whole percent, not every chunk.
      (models?.downloads() || []).map((job) => [job.id, job.state, job.total > 0 ? Math.floor((job.received / job.total) * 100) : 0, job.error || ''])
    ]
    // A device whose advert went stale drops out of the models too.
    const peers = mesh.peers()
      .map((peer) => [peer.id, peer.name, peer.lan, peer.fresh, Number.isFinite(peer.rtt), !!peer.roles?.delegate, peer.models.map((model) => model.id)])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    const left = typeof mesh.leftMeshes === 'function' ? mesh.leftMeshes().map((gone) => [gone.id, gone.name]) : []
    return JSON.stringify([enabled, true, mesh.name, mesh.meshes().map((joined) => [joined.id, joined.name]), peers, local, left])
  }

  // A device that was here and is gone is looked for again, while PeerSky is
  // in front and on the network: after 15 seconds, then less and less often,
  // until it is back. So is a new device, every 15 seconds for a while after
  // its code was shown. Nothing is looked for otherwise: joining does its own
  // looking.
  function lookAgain () {
    const running = mesh
    if (!running) return
    let here
    try {
      here = new Set(running.peers().map((peer) => peer.id))
    } catch {
      return
    }
    for (const id of here) seen.add(id)
    let missing = false
    for (const id of seen) if (!here.has(id)) missing = true
    const expected = now() < expectedUntil
    if (!missing && !expected) {
      stopLooking()
      return
    }
    if (lookTimer || background || offline) return
    const wait = lookAgainMs[expected ? 0 : Math.min(looks, lookAgainMs.length - 1)]
    lookTimer = setTimeout(() => {
      lookTimer = null
      if (mesh !== running || background || offline) return
      looks++
      followNetwork().catch(() => {}).then(lookAgain)
    }, wait)
    lookTimer.unref?.()
  }

  // A mesh's code is on the screen: a device may take it any moment.
  function expectDevice () {
    expectedUntil = now() + newDeviceMs
    stopLooking()
    lookAgain()
  }

  function stopLooking () {
    clearTimeout(lookTimer)
    lookTimer = null
    looks = 0
  }

  // After a network change, or back in front: the LAN discovery moves to the
  // new address, and the mesh looks for its devices again.
  async function followNetwork () {
    const running = mesh
    if (!running) return
    await meshLan?.follow()
    const swarm = running.private?.swarm
    if (swarm) await refreshHyperRuntimeNetwork({ swarm })
  }

  // The backend closes its networking: AI stays on, and the next AI request
  // starts the Mesh again.
  async function close () {
    clearTimeout(changeTimer)
    changeTimer = null
    const store = voiceStore
    voiceStore = null
    await closeMesh('ERR_CLOSED', 'The AI mesh closed')
    // Downloads stop, and go on from where they were when asked again.
    if (store) await store.close().catch(() => {})
  }

  const reply = (handler) => async (payload) => {
    try {
      return { ok: true, ...(await handler(payload && typeof payload === 'object' ? payload : {})) }
    } catch (error) {
      return errorReply(error)
    }
  }

  return {
    status: reply(status),
    enable: reply(enable),
    join: reply(joinMesh),
    create: reply(createMesh),
    invite: reply(inviteMesh),
    leave: reply(leaveMesh),
    chatStart: reply(chatStart),
    chatRead: reply(chatRead),
    chatCancel: reply(chatCancel),
    modelDownload: reply(modelDownload),
    modelCancel: reply(modelCancel),
    modelRemove: reply(modelRemove),
    modelFind: reply(modelFind),
    webExtras: reply(webExtras),
    media: reply(media),
    meshMemory: reply(askMeshMemory),
    // AI Chat's agents (agents.mjs). Off with AI, like everything here.
    agent: reply((payload) => {
      if (!agents) throw aiError(enabled ? 'ERR_BAD_REQUEST' : 'ERR_AI_DISABLED', enabled ? 'This phone has no agents' : 'AI is off on this phone')
      return agents.handle(payload)
    }),
    configure: reply(configure),
    followNetwork: () => followNetwork().catch((error) => logger.warn('[AI mesh] Could not follow the network:', error?.message || error)),
    setBackground,
    close,
    collect,
    // Resolves once the network is as the app's place asks.
    settled: () => networkTask,
    get enabled () { return enabled },
    get offline () { return offline },
    get mesh () { return mesh },
    get engine () { return engine },
    get models () { return models },
    get settings () { return { ...settings } },
    get lan () { return meshLan },
    get streams () { return streams },
    get agents () { return agents }
  }
}

// The question a chat asks: its last user message, as text.
// Reads of the links in a question at once, at most.
const MAX_LINK_READS = 3

// The characters of linked pages a chat has room for, as PeerSky Desktop's
// sourceRoom has it: what the phone's context leaves after the chat (a
// token per three characters) and the answer, at three characters a token.
export function linkRoom (messages, { contextTokens = PHONE_CONTEXT, answerTokens = 1024 } = {}) {
  let chars = 0
  for (const m of Array.isArray(messages) ? messages : []) if (typeof m?.content === 'string') chars += m.content.length
  const left = (contextTokens - Math.ceil(chars / 3) - answerTokens - 512) * 3
  return Math.max(1500, Math.min(16000, left))
}

function lastQuestion (messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role !== 'user') continue
    const content = messages[i].content
    if (typeof content === 'string') return content.slice(0, 4000)
    if (Array.isArray(content)) return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join(' ').slice(0, 4000)
    return ''
  }
  return ''
}

// Lending as the Mesh takes it. While the phone lends nothing, its private
// adverts say why (the SDK's LEND_WHY: on battery, Low Power Mode, too warm,
// the app not open...), so the person's desktop can say it too.
export function shareFor (lend) {
  return { enabled: lend.lending === true, stage: false, ...(lend.lending || !lend.reason ? {} : { why: lend.reason }) }
}

/**
 * The SDK's lines on how each of the person's devices is reached: directly,
 * on the LAN, or relayed via which of their computers ("Studio is relayed
 * via Home"). By name, never by key. They go to the logger's info, or its
 * log.
 */
export function meshLog (logger) {
  return (line) => {
    const say = typeof logger?.info === 'function' ? logger.info : logger?.log
    if (typeof say === 'function') say.call(logger, '[AI mesh]', String(line).replace(/^mesh: /, ''))
  }
}

// A store with no models, for a phone whose app has no engine or a test
// that runs none.
function emptyModels () {
  return { list: () => [], path: () => null, plan: () => null, has: () => false }
}

// The person's settings, held to what they may be.
function cleanSettings (raw, previous) {
  const next = { ...previous }
  if (!raw || typeof raw !== 'object') return next
  for (const key of Object.keys(DEFAULT_AI_SETTINGS)) {
    if (typeof raw[key] === 'boolean') next[key] = raw[key]
  }
  return next
}

function cleanModelId (id) {
  if (typeof id !== 'string' || !MODEL_ID.test(id)) throw aiError('ERR_BAD_REQUEST', 'Not a model')
  return id
}

function settleable () {
  let settle
  const promise = new Promise((resolve) => { settle = resolve })
  return { promise, resolve: settle }
}

function readMemory () {
  const free = bytes(() => os.freemem())
  return { total: bytes(() => os.totalmem()), free: free - (free % MEMORY_STEP) }
}

function bytes (read) {
  try {
    const value = read()
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  } catch {
    return 0
  }
}

function platformName () {
  try {
    return `${os.platform()}-${os.arch()}`.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 32) || 'unknown'
  } catch {
    return 'unknown'
  }
}

// The code as desktops show it. Spaces, line breaks and capitals from a paste
// do not matter; anything that is not a whole code is ERR_BAD_CODE.
function canonicalCode (code, { decodeInvite, encodeInvite }) {
  if (typeof code !== 'string' || !code.trim() || code.length > MAX_CODE_LENGTH) {
    throw aiError('ERR_BAD_CODE', 'This is not an AI mesh code')
  }
  try {
    return encodeInvite(decodeInvite(code))
  } catch (error) {
    throw aiError('ERR_BAD_CODE', error?.message || 'This is not an AI mesh code')
  }
}

// Where the downloaded models are, under Documents. Backups leave it out.
export const AI_MODELS_FOLDER = 'ai-models'
// And the voice models for AI Chat's voice mode (voice.mjs).
export const AI_VOICE_FOLDER = 'ai-voice'
// And a PDF a link in a question points to, until the app has read it
// (links.mjs).
export const AI_LINKS_FOLDER = 'ai-links'

// The SDK loads with the first start, not with the backend: most phones never
// turn AI on, and one where it fails to load still runs everything else.
let sdk = null

// fetch for the model downloads: the runtime's own, or bare-fetch on the
// phone, where Bare has none.
async function loadFetch () {
  if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis)
  const { default: fetch } = await import('bare-fetch')
  return fetch
}

async function loadSDK () {
  if (!sdk) sdk = await import('@p2plabs/peer-llm')
  return sdk
}

// A device the plan left out for its round trip, when that round trip has
// not been measured yet. withModels: only a device that runs models for
// others, which a phone does not.
function waitingForRoundTrip (running, plan, { withModels = false } = {}) {
  if (!Array.isArray(plan?.reasons)) return false
  const unmeasured = new Set(running.peers()
    .filter((peer) => !Number.isFinite(peer.rtt) && (!withModels || (peer.roles?.delegate === true && peer.models?.length > 0)))
    .map((peer) => peer.id))
  return plan.reasons.some((entry) => entry?.reason === 'latency' && unmeasured.has(entry.id))
}

// One of the person's devices has a model but lends nothing now (the SDK's
// cause 'not-lending'): its name, and why when every such device says the
// same (off, battery, low-power, hot, closed, memory, no-engine). Or the
// person set it to Never use ('never-used'): its name.
function idleDevice (plan) {
  const idle = (plan?.cause === 'not-lending' || plan?.cause === 'never-used') && Array.isArray(plan.idle) ? plan.idle.filter((d) => d && typeof d.name === 'string') : []
  if (idle.length === 0) return {}
  const whys = [...new Set(idle.map((d) => d.why))]
  return { device: idle[0].name, ...(whys.length === 1 && typeof whys[0] === 'string' && { why: whys[0] }) }
}

// Whether a device is one of the person's own, by its key, as the Mesh knows
// them now: a stranger's device is never named to the app.
function ownDevice (running) {
  const own = new Set(running.peers().filter((peer) => peer.scope === 'private').map((peer) => peer.id))
  return (id) => own.has(id)
}

// English, for logs. The app words it from reason and cause.
function noRouteMessage ({ reason, cause }) {
  if (cause === 'latency') return 'The devices in your mesh with that model are too far away now'
  if (cause === 'not-lending') return 'A device in your mesh has a model but lends nothing now'
  if (cause === 'never-used') return 'The devices in your mesh with a model are set to Never use'
  if (cause === 'own-only') return 'This stays on your own devices, and none of them can run it now'
  switch (reason) {
    case 'no-model': return 'No device in your mesh has a model yet'
    case 'unknown-model': return 'No device in your mesh has that model'
    case 'not-enough-memory': return 'The devices in your mesh do not have the memory that model needs'
    default: return 'No device in your mesh can run that model now'
  }
}

// The SDK and the streams here stop runs with AbortController, which Bare
// does not have unless it is put there.
async function installAbortController () {
  if (typeof globalThis.AbortController === 'function') return
  const { default: AbortController } = await import('bare-abort-controller')
  globalThis.AbortController = AbortController
  globalThis.AbortSignal = AbortController.AbortSignal
}

// The stores held shut by a clear, a backup or a restore (hyper/runtime.mjs).
// Loaded when it is needed, as runtime.mjs loads this file to close the
// client.
async function waitForHeldStores () {
  const { waitForHyperStores } = await import('../hyper/runtime.mjs')
  await waitForHyperStores()
}

// The backend's one client, made on the first AI request or the first word
// from the app about where it is.
let defaultClient = null

function aiMesh () {
  if (!defaultClient) {
    defaultClient = createAIMeshClient({
      storage: () => createSealedMeshStorage(join(getDefaultIdentityStoragePath(), AI_MESH_FOLDER)),
      lan: () => new MeshLAN(),
      notify: () => notifyApp(RPC_APP_AI_CHANGED, {}),
      waitForStores: waitForHeldStores,
      models: async (sdk) => new PhoneModelStore({
        dir: join(getDefaultIdentityStoragePath(), AI_MODELS_FOLDER),
        fetch: await loadFetch(),
        gguf: sdk
      }),
      engineHost: () => createAppEngineHost(callApp, RPC_APP_AI_ENGINE),
      // The app keeps the memory, and answers only while sharing is on there.
      memorySearch: async (question) => {
        const reply = await callApp(RPC_APP_AI_MEMORY, question, { timeoutMs: MEMORY_LOOK_MS })
        return reply?.ok === true && Array.isArray(reply.items) ? reply.items : []
      },
      voice: async () => new VoiceStore({ dir: join(getDefaultIdentityStoragePath(), AI_VOICE_FOLDER), fetch: await loadFetch() }),
      linksDir: join(getDefaultIdentityStoragePath(), AI_LINKS_FOLDER),
      // Agents work with this phone's notes and drives, and ask the app to
      // open a tab the person allowed (app/ai/agent-host.ts).
      agents: phoneAgentDeps({
        askApp: (payload, timeoutMs = 15000) => callApp(RPC_APP_AI_AGENT, payload, { timeoutMs })
      })
    })
  }
  return defaultClient
}

export const getAIMeshStatus = (payload) => aiMesh().status(payload)
export const enableAIMesh = (payload) => aiMesh().enable(payload)
export const joinAIMesh = (payload) => aiMesh().join(payload)
export const createAIMesh = (payload) => aiMesh().create(payload)
export const inviteAIMesh = (payload) => aiMesh().invite(payload)
export const leaveAIMesh = (payload) => aiMesh().leave(payload)
export const startAIChat = (payload) => aiMesh().chatStart(payload)
export const readAIChat = (payload) => aiMesh().chatRead(payload)
export const cancelAIChat = (payload) => aiMesh().chatCancel(payload)
export const downloadAIModel = (payload) => aiMesh().modelDownload(payload)
export const cancelAIModel = (payload) => aiMesh().modelCancel(payload)
export const removeAIModel = (payload) => aiMesh().modelRemove(payload)
export const configureAIMesh = (payload) => aiMesh().configure(payload)
export const findAIModels = (payload) => aiMesh().modelFind(payload)
export const getAIWebExtras = (payload) => aiMesh().webExtras(payload)
export const getAIMedia = (payload) => aiMesh().media(payload)
export const askAIMemory = (payload) => aiMesh().meshMemory(payload)
export const runAIAgent = (payload) => aiMesh().agent(payload)

/** RPC_HYPER_REFRESH: never fails, and does nothing while AI is not running. */
export function followAIMeshNetwork () {
  return defaultClient ? defaultClient.followNetwork() : Promise.resolve()
}

/**
 * RPC_PEERCHAT_PRESENCE: true when the app went behind another one, false
 * when it is back in front. Never fails.
 */
export function setAIMeshInBackground (away) {
  try {
    aiMesh().setBackground(away === true)
  } catch (error) {
    console.warn('[AI mesh] Could not follow the app to the background:', error?.message || error)
  }
}

/** With the backend's networking, at exit and before a clear or a restore. */
export async function closeAIMesh () {
  if (defaultClient) await defaultClient.close()
}
