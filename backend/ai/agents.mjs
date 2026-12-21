import { randomBytes } from 'node:crypto'
import b4a from 'b4a'
import { aiError, cleanMessages, cleanWait, errorCode, readWait } from './chat.mjs'
import { AGENT_CHAT_ID, AGENT_ID, cleanStepView, createAgentStore, MAX_CHAT_MESSAGES, MAX_DROPPED_CHARS, MAX_DROPPED_FILES, newAgentChatId } from './agent-store.mjs'
import { withoutCitations } from './citations.mjs'
import { modelName, modelNames } from './phone-models.mjs'
import { AGENT_SITE_RULES, SITE_MAX_TOKENS, asksForSite, siteRecord } from './site-rules.mjs'

// AI Chat's agents (docs/ai-mesh.md, Agents): a helper the person makes,
// which keeps its instructions and can use tools. The loop is the SDK's
// runAgent, and it runs here, where the Mesh is: each turn of the model goes
// through the SDK's agentChat, which marks it as an agent's (never a
// stranger's device), and the tools run on this phone. The app only shows
// what happens and answers the asks (RPC_AI_AGENT).
//
// What holds, whatever the model does:
// - Nothing here runs while AI is off: every op is refused first.
// - A tool that changes anything runs only after the person pressed Allow
//   on that very change. The answer comes as { op: 'answer', runId, askId,
//   allow: true }. Anything else is a no: Don't allow, a stop, the chat
//   closing, AI going off, the app away, nobody reading. No timer says yes.
// - A turn whose route is not marked as an agent's ends the run.
// - Where a run got to is written after each step, before it goes on.
// - A message asked again (Retry, an edited question) asks before every
//   write, also one "Don't ask" would let run: nothing allowed before is
//   done twice on its own.

export const MAX_LIVE_RUNS = 2
// A run nobody reads for this long is stopped: the screen that asked is
// gone, and a pending ask is answered no.
export const RUN_IDLE_MS = 30 * 1000
const GC_EVERY_MS = 5000
const KEEP_DONE_RUNS = 8
const MAX_QUESTION_CHARS = 32000
const MAX_ANSWER_CHARS = 1024 * 1024
// The chat a run starts from is held to what one request carries.
const MAX_HISTORY_BYTES = 200 * 1024
const MAX_HISTORY_MESSAGES = 400
const MAX_INVITE_SLACK = 4096
const DRAFT_TIMEOUT_MS = 90 * 1000
const MAX_DRAFT_CHARS = 64 * 1024
// A file read from a drive, at most.
const MAX_DRIVE_FILE_BYTES = 512 * 1024
const DRIVE_KEY = /^[a-z0-9]{52,64}$/i
const RUN_ID = /^[0-9a-f]{32}$/
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
const NOTE_KEY = /^hs:\/\/[a-z0-9]{32,256}$/i
const ENDED = new Set(['done', 'failed', 'denied', 'refused'])

function plain (value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hex (bytes) {
  return b4a.toString(randomBytes(bytes), 'hex')
}

function oneLine (value, max) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

// What a step did, in a few English words, for the line an agent keeps of
// an exchange. It is for the model, which reads English.
function didWords (step) {
  if (step.status !== 'done') return ''
  switch (step.kind) {
    case 'search': return `searched for "${step.query || ''}"`
    case 'page': return `read ${step.host || 'a page'}`
    case 'notes': return 'looked at the notes'
    case 'note': return `read the note ${step.name || ''}`
    case 'file': return `read ${step.path || 'a file'}`
    case 'tab': return `opened ${step.host || 'a tab'}`
    case 'append':
    case 'write':
      if (step.mode === 'create') return `made the note ${step.name || ''}`
      return step.kind === 'append' ? `added to the note ${step.name || ''}` : `replaced the note ${step.name || ''}`
    default: return ''
  }
}

/**
 * The line an agent keeps of one exchange: when, what was asked, what it did
 * and how it answered, without the answer's web citations ([4], (Source:
 * [4])), which would point a later chat at sources it never had.
 */
export function memoryLine ({ at, question, steps = [], answer }) {
  return exchangeLine({ at, question, steps, answer: withoutCitations(String(answer ?? '')) })
}

// The line, of the answer as it is given.
function exchangeLine ({ at, question, steps = [], answer }) {
  const day = new Date(at).toISOString().slice(0, 10)
  const did = oneLine(steps.map(didWords).filter(Boolean).slice(0, 4).join(', '), 60)
  // Within the 300 characters a line may be (agent-store.mjs).
  return `${day}: the person asked "${oneLine(question, 70)}".${did ? ` You did: ${did}.` : ''} You answered "${oneLine(answer, 100)}"`
}

/**
 * A chat's messages with no call left open: a run that was stopped can
 * leave a call of the model without its result, and a new question after it
 * would not read as a chat. Calls without a result are taken out, and a
 * turn left with nothing is dropped.
 */
export function closeOpenCalls (messages) {
  const list = Array.isArray(messages) ? messages : []
  const answered = new Set(list.filter((m) => m?.role === 'tool' && typeof m.tool_call_id === 'string').map((m) => m.tool_call_id))
  const out = []
  for (const message of list) {
    if (!plain(message)) continue
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      const calls = message.tool_calls.filter((call) => answered.has(call?.id))
      if (calls.length === 0) {
        if (typeof message.content === 'string' && message.content.trim()) out.push({ role: 'assistant', content: message.content })
        continue
      }
      out.push({ ...message, tool_calls: calls })
      continue
    }
    out.push(message)
  }
  // A question the model never answered, or results with no answer after
  // them: the chat says it stopped there.
  const last = out[out.length - 1]
  if (last && last.role !== 'assistant') out.push({ role: 'assistant', content: '(Stopped before the answer.)' })
  else if (last && Array.isArray(last.tool_calls)) out.push({ role: 'assistant', content: '(Stopped before the answer.)' })
  return out
}

/**
 * The chat a run starts from, within what one request carries: the system
 * message, then the newest exchanges that fit, each kept whole from its
 * question to the next.
 */
export function fitHistory (system, prior, question, { maxBytes = MAX_HISTORY_BYTES, maxMessages = MAX_HISTORY_MESSAGES } = {}) {
  const size = (list) => b4a.byteLength(JSON.stringify(list))
  let kept = prior.slice()
  const fits = () => kept.length + 2 <= maxMessages && size([system, ...kept, question]) <= maxBytes
  while (kept.length > 0 && !fits()) {
    // Up to the next question: an exchange goes whole.
    let next = kept.findIndex((message, index) => index > 0 && message.role === 'user')
    if (next === -1) next = kept.length
    kept = kept.slice(next)
  }
  return [system, ...kept, question]
}

/**
 * The agents of one backend. Every dependency is given, so the tests run it
 * against a real Mesh with their own notes and network.
 *
 * enabled(): whether AI is on. ensureMesh(): the running Mesh, started if
 * need be, after any clear or restore is done. offline(): the app has been
 * behind another one for a while. loadSDK(): the SDK. dir(): Documents.
 * notes(deps): the person's notes (agent-notes.mjs), or null for none.
 * drives: { list(url), read(url) }, the phone's own Hyper folder list and
 * file read. webFetch({ locale }): the checked fetch for pages.
 * readPdf(bytes, { signal }): the text of a PDF a page turned out to be.
 * openTab(url): asks the app to open a tab; resolves true when it did.
 * ownDevice(mesh): which devices are the person's own, by id.
 * memory: the person's own memory, which the app keeps, for an agent with
 * "Use what PeerSky remembers about me" on (the SDK's aboutMe):
 * recall({ question, chatId }) -> { lines, devices }, keep({ agentId,
 * chatId, question, answer, model }) and drop({ agentId, chatId }).
 */
export function createAgents ({
  enabled,
  ensureMesh,
  offline = () => false,
  loadSDK,
  dir,
  notes: createNotes = null,
  drives = null,
  webFetch = null,
  readPdf = null,
  openTab = null,
  ownDevice = () => () => false,
  memory = null,
  contextLength = 8192,
  idleMs = RUN_IDLE_MS,
  maxRuns = MAX_LIVE_RUNS,
  now = Date.now,
  logger = console
} = {}) {
  let store = null
  let notes = null
  const runs = new Map()
  // The drafts being written ("Make an agent from this chat"), to stop.
  const drafts = new Set()
  let gcTimer = null

  async function ready () {
    if (!enabled()) throw aiError('ERR_AI_DISABLED', 'AI is off on this phone')
    const mesh = await ensureMesh()
    const sdk = await loadSDK()
    if (!store) store = createAgentStore({ dir: typeof dir === 'function' ? dir() : dir, sdk, now, logger })
    if (!notes && createNotes) {
      notes = await createNotes({
        AgentError: sdk.AgentError,
        names: {
          noteNames: () => store.noteNames(),
          nameNote: (hash, name) => store.nameNote(hash, name),
          noteMade: (key, name) => store.noteMade(key, name),
          madeNotes: () => store.madeNotes()
        }
      })
    }
    return { mesh, sdk }
  }

  function agentId (value) {
    if (typeof value !== 'string' || !AGENT_ID.test(value)) throw aiError('ERR_BAD_REQUEST', 'Not an agent')
    return value
  }

  function chatId (value) {
    if (typeof value !== 'string' || !AGENT_CHAT_ID.test(value)) throw aiError('ERR_BAD_REQUEST', 'Not a chat')
    return value
  }

  async function agentFor (id) {
    const agent = await store.get(agentId(id))
    if (!agent) throw aiError('ERR_NOT_FOUND', 'That agent is gone')
    return agent
  }

  // An agent as the list shows it: enough to draw its row and start a chat.
  function summary ({ agent, stock }, chats) {
    return {
      id: agent.id,
      name: agent.name,
      picture: agent.picture,
      about: oneLine(agent.instructions, 140),
      stock,
      starters: agent.starters,
      model: agent.model.kind,
      chats: chats.filter((chat) => chat.agentId === agent.id).slice(0, 20).map(({ id, title, updatedAt, count }) => ({ id, title, updatedAt, count }))
    }
  }

  // The models an agent may be given by name: the person's own, that can
  // use tools. Names only, as the picker shows them.
  function toolModels (mesh) {
    const own = (model) => model && (model.local === true || (Array.isArray(model.peers) && model.peers.some((peer) => peer?.scope === 'private')))
    const seen = new Set()
    const kept = []
    for (const model of typeof mesh.models === 'function' ? mesh.models() : []) {
      if (!own(model) || model.tools === false) continue
      const name = oneLine(model.alias || model.name, 120)
      if (!name || seen.has(name)) continue
      seen.add(name)
      kept.push({ name, model })
      if (kept.length === 64) break
    }
    // Shown as the phone names its own models; asked for by its name.
    const labels = modelNames(kept.map(({ model }) => model))
    return kept.map(({ name, model }, i) => ({ name, label: oneLine(labels[i], 120) || name, local: model.local === true }))
  }

  // The model an agent would run on now, for the screen's notes, named as
  // the phone names its own models: "Qwen3.5 0.8B" from a computer too.
  // none: no model at all yet, in no mesh and none here, so the screen says
  // to get one, not a bigger one. weak only for a model known to be small:
  // the SDK counts one of unknown size, as a server may list, as small.
  function pick (mesh, sdk, agent) {
    const picked = sdk.agentModel(mesh, agent)
    if (picked.ok) return { ok: true, name: oneLine(modelName({ id: picked.model, name: picked.name }) || picked.alias, 120), weak: picked.weak === true && picked.params > 0, local: picked.local === true, model: picked.model }
    const reason = picked.reason === 'unknown-model' ? 'unknown-model' : 'no-model'
    const meshes = typeof mesh.meshes === 'function' ? mesh.meshes() : []
    const models = typeof mesh.models === 'function' ? mesh.models() : []
    const none = reason === 'no-model' && meshes.length === 0 && !models.some((model) => model?.local === true)
    return { ok: false, reason, local: agent.model.kind === 'device', ...(none ? { none: true } : {}) }
  }

  // Why an invite was refused: not one at all, or one that is cut, changed
  // or too long.
  function badInvite (text) {
    const start = String(text).replace(/\s+/g, '').slice(0, 8)
    return aiError('ERR_BAD_INVITE', 'This is not an agent invite', { reason: start === 'aiagent1' ? 'cut' : 'not-invite' })
  }

  function decodeInvite (sdk, text) {
    if (typeof text !== 'string' || !text.trim()) throw badInvite('')
    if (text.length > sdk.AGENT_INVITE_MAX + MAX_INVITE_SLACK) throw aiError('ERR_BAD_INVITE', 'This invite is too long', { reason: 'cut' })
    try {
      return sdk.decodeAgentInvite(text)
    } catch {
      throw badInvite(text)
    }
  }

  // ---- tools -------------------------------------------------------------

  async function toolsFor (sdk, agent, { locale }) {
    const fetchText = webFetch ? await webFetch({ locale }) : null
    return sdk.agentTools({
      agent,
      web: fetchText ? { fetchText, ...(readPdf && { readPdf }) } : null,
      notes: notes
        ? {
            list: () => notes.list(),
            read: (name) => notes.read(name),
            write: (name, text) => notes.write(name, text),
            append: (name, text) => notes.append(name, text)
          }
        : null,
      drives: drives ? { read: (where) => readDrive(sdk, where) } : null,
      files: {
        async read (file) {
          const text = await store.fileText(agent.id, file)
          return typeof text === 'string' ? { text } : null
        }
      },
      tabs: openTab
        ? {
            schemes: ['hyper'],
            async open (url) {
              const opened = await openTab(url).catch(() => false)
              if (opened !== true) throw new sdk.AgentError('The tab could not be opened', 'ERR_TAB')
            }
          }
        : null
    })
  }

  // A file's text or a folder's names in a drive picked for the agent. The
  // SDK checked the drive and the path against the agent's own list.
  async function readDrive (sdk, { drive, path }) {
    if (typeof drive !== 'string' || !DRIVE_KEY.test(drive) || typeof path !== 'string' || !path.startsWith('/')) return null
    const url = `hyper://${drive}${path.split('/').map((part) => encodeURIComponent(part)).join('/')}`
    const listed = await drives.list(url)
    if (!listed?.ok) throw new sdk.AgentError(oneLine(listed?.error, 200) || 'The drive could not be read', 'ERR_DRIVE')
    if (listed.location?.type === 'directory') {
      return { entries: (Array.isArray(listed.items) ? listed.items : []).map((item) => ({ name: String(item?.name || ''), folder: item?.type === 'directory' })) }
    }
    if (listed.location?.type !== 'file') return null
    if (listed.location.byteLength > MAX_DRIVE_FILE_BYTES) throw new sdk.AgentError('That file is too big to read', 'ERR_TOO_LARGE')
    const read = await drives.read(url)
    if (!read?.ok) throw new sdk.AgentError(oneLine(read?.error, 200) || 'The file could not be read', 'ERR_DRIVE')
    if (typeof read.body !== 'string') throw new sdk.AgentError('That file is not text', 'ERR_NOT_TEXT')
    return { text: read.body }
  }

  // What the agent knows that is small and on this phone goes in with every
  // message: its notes and dropped files. Links and drives are read with
  // their tools when needed.
  async function knowledgeOf (agent) {
    const out = []
    for (const item of agent.knows) {
      let text = null
      try {
        if (item.kind === 'note' && notes) text = (await notes.read(item.name))?.text ?? null
        else if (item.kind === 'file') text = await store.fileText(agent.id, item)
      } catch {}
      out.push(typeof text === 'string' ? { ...item, text } : item)
    }
    return out
  }

  // ---- runs --------------------------------------------------------------

  function liveRuns () {
    let live = 0
    for (const run of runs.values()) if (!run.done) live++
    return live
  }

  function bump (run) {
    run.version++
    for (const waiter of [...run.waiters]) waiter()
  }

  // A step as the screen shows it: the SDK's kind and parts, with how it
  // ended. Never the text of a note or a page.
  function viewOf (sdk, step) {
    const said = sdk.stepText(step)
    return cleanStepView({
      n: step.n,
      ...said,
      ...(plain(step.preview) && typeof step.preview.mode === 'string' ? { mode: step.preview.mode } : {}),
      ...(step.again === true ? { again: true } : {}),
      ...(step.error?.code ? { code: step.error.code } : {})
    })
  }

  function setStep (run, sdk, step) {
    const view = viewOf(sdk, step)
    if (!view) return
    const at = run.steps.findIndex((old) => old.id === step.id)
    const entry = { id: String(step.id), view }
    if (at === -1) run.steps.push(entry)
    else run.steps[at] = entry
    run.stepsVersion++
  }

  // What the person's own memory gave a message, as the screen says it:
  // the other devices' names, plain and short.
  function devicesOf (told) {
    return (Array.isArray(told?.devices) ? told.devices : []).filter((name) => typeof name === 'string' && name.trim()).slice(0, 4).map((name) => oneLine(name, 40))
  }

  // What the person's own memory has for an agent's message, from this
  // phone and the devices in the pool with it (memory.recall), within its
  // limits. Nothing for an agent without aboutMe, or when it fails.
  async function recall (agent, question, chatId) {
    const none = { lines: [], devices: [] }
    if (!memory || agent.aboutMe !== true || !question) return none
    try {
      const told = await memory.recall({ question: question.slice(0, 4000), chatId })
      const lines = (Array.isArray(told?.lines) ? told.lines : []).filter((line) => typeof line === 'string').slice(0, 16).map((line) => line.slice(0, 400))
      return { lines, devices: devicesOf(told) }
    } catch {
      return none
    }
  }

  function startRun ({ mesh, sdk, agent, chat, picked, options, locale, memoryFrom = [], again = false, site = false }) {
    const run = {
      id: hex(16),
      agentId: agent.id,
      chatId: chat.id,
      controller: new AbortController(),
      version: 1,
      stepsVersion: 1,
      turn: 0,
      text: '',
      steps: [],
      ask: null,
      device: '',
      local: false,
      model: { name: picked.name, weak: picked.weak, local: picked.local },
      retry: null,
      limit: 0,
      waiting: null,
      // The other devices whose memory this message was given.
      memoryFrom,
      done: false,
      status: '',
      finish: '',
      error: null,
      stopCode: '',
      touched: now(),
      waiters: new Set(),
      settled: null
    }
    // Steps a resumed run already has: shown from the start.
    for (const step of Array.isArray(options.resume?.steps) ? options.resume.steps : []) setStep(run, sdk, step)
    runs.set(run.id, run)
    startCollecting()
    run.settled = pump(run, { mesh, sdk, agent, chat, options, locale, again, site }).catch((error) => {
      logger.warn('[AI agents] A run ended badly:', error?.message || error)
    })
    return run
  }

  // The ask: put where the screen reads it, and answered only by the
  // screen's own answer for this run and this ask. A stop is a no.
  function confirmFor (run) {
    return (ask, { signal } = {}) => new Promise((resolve) => {
      const pending = { id: hex(16), tool: String(ask?.tool || ''), preview: plain(ask?.preview) ? ask.preview : {}, again: ask?.again === true, settle: null }
      let settled = false
      const no = () => pending.settle(false)
      pending.settle = (allowed) => {
        if (settled) return
        settled = true
        signal?.removeEventListener?.('abort', no)
        run.controller.signal.removeEventListener('abort', no)
        if (run.ask === pending) {
          run.ask = null
          bump(run)
        }
        resolve(allowed === true)
      }
      if (run.done || run.controller.signal.aborted || signal?.aborted) return no()
      signal?.addEventListener?.('abort', no, { once: true })
      run.controller.signal.addEventListener('abort', no, { once: true })
      run.ask = pending
      bump(run)
    })
  }

  async function pump (run, { mesh, sdk, agent, chat, options, locale, again = false, site = false }) {
    // "Don't ask" only for a note an agent made, never one of the person's
    // own that has the same name, and never in a message asked again.
    let current = agent
    const mayRunUnasked = async (tool, args, preview) => {
      if (again || askedAgain(sdk, options.resume) || !sdk.ownNotesRule(current)(tool, args, preview)) return false
      return notes ? (await notes.made(preview.name)) === true : false
    }
    const question = lastQuestion(chat.messages)
    let final = null
    let failure = null
    try {
      const events = sdk.runAgent((request, opts) => sdk.agentChat(mesh, request, opts), {
        ...options,
        tools: await toolsFor(sdk, agent, { locale }),
        confirm: confirmFor(run),
        mayRunUnasked,
        contextLength,
        signal: run.controller.signal,
        // Thinking off, as the SDK measured agents: as right, twice as fast.
        // A site has room for all of it, as in AI Chat's own chats. The
        // temperature PeerSky Desktop's agents run at.
        body: { temperature: 0.2, chat_template_kwargs: { enable_thinking: false }, ...(site && { max_tokens: SITE_MAX_TOKENS }) }
      })
      for (;;) {
        const { value, done } = await events.next()
        if (done) {
          final = value
          break
        }
        if (!plain(value)) continue
        if (value.turn) {
          run.turn = Number.isSafeInteger(value.turn.n) ? value.turn.n : run.turn + 1
          run.text = ''
          run.retry = null
          bump(run)
        }
        if (plain(value.route)) {
          // This phone's own model: the app says "On this phone", as AI
          // Chat does, never the name the system gives the phone.
          run.local = value.route.local === true
          run.device = run.local ? '' : oneLine(value.route.executorName, 64)
          bump(run)
        }
        if (value.waiting !== undefined) {
          run.waiting = cleanWait(value.waiting, ownDevice(mesh))
          bump(run)
        }
        if (value.retry) {
          run.text = ''
          run.retry = { attempt: Number(value.retry.attempt) || 1, of: Number(value.retry.of) || 1 }
          bump(run)
        }
        if (value.limit) {
          run.limit = Number.isSafeInteger(value.limit.steps) ? value.limit.steps : 0
          bump(run)
        }
        if (plain(value.step)) {
          // What it said before calling a tool is not its answer: gone as
          // the step shows, as on the desktop, not when the next turn starts.
          run.text = ''
          setStep(run, sdk, value.step)
          if (ENDED.has(value.step.status)) {
            const made = sdk.madeNote(value.step)
            if (made) {
              await store.ownNote(agent.id, made)
              current = (await store.get(agent.id)) || current
            }
          }
          bump(run)
        }
        // Where it is now, on disk before the loop goes on.
        if (plain(value.state)) await store.saveRun(chat.id, agent.id, value.state, false)
        const said = value.delta?.content
        if (typeof said === 'string' && said && run.text.length < MAX_ANSWER_CHARS) {
          run.waiting = null
          run.text += said
          bump(run)
        }
      }
    } catch (error) {
      failure = error
    }
    const steps = run.steps.map((entry) => entry.view)
    const answer = {
      role: 'assistant',
      content: final ? String(final.content || '') : run.text,
      steps,
      ...(run.model.name ? { model: run.model.name } : {}),
      ...(run.device ? { device: run.device } : {}),
      ...(run.local ? { local: true } : {}),
      ...(run.limit ? { limit: run.limit } : {}),
      ...(run.memoryFrom.length ? { memoryFrom: run.memoryFrom } : {})
    }
    try {
      if (final) {
        if (plain(final.state)) await store.saveRun(chat.id, agent.id, final.state, true)
        answer.status = 'done'
        answer.finish = final.finish_reason
        await saveAnswer(chat, answer)
        // One line of the exchange, for this agent alone. Not one in which
        // a step failed: a small model repeats "I could not read the page"
        // from memory without trying again.
        if (agent.memory && question && answer.content.trim() && !steps.some((step) => step.status === 'failed' || step.status === 'refused')) {
          await store.remember(agent.id, memoryLine({ at: now(), question, steps, answer: answer.content }))
        }
        // And in the person's own memory, as a chat in AI Chat is, marked
        // with the agent, for AI Chat, P2PMD, other agents and devices.
        if (memory && agent.aboutMe === true && question && answer.content.trim()) {
          await Promise.resolve().then(() => memory.keep({ agentId: agent.id, chatId: chat.id, question, answer: answer.content, model: run.model.name || '' })).catch(() => {})
        }
        run.status = 'done'
        run.finish = String(final.finish_reason || 'stop')
        run.text = answer.content
      } else {
        if (plain(failure?.state)) await store.saveRun(chat.id, agent.id, failure.state, false)
        const code = run.stopCode || errorCode(failure)
        // A saved state that cannot be read: Try again asks from the
        // question instead of failing on it again.
        if (code === 'ERR_BAD_STATE') await store.dropRun(chat.id)
        const stopped = code === 'ERR_ABORTED'
        answer.status = stopped ? 'stopped' : 'error'
        if (!stopped) answer.error = code
        await saveAnswer(chat, answer)
        run.status = answer.status
        run.error = stopped ? null : { code, ...(typeof failure?.reason === 'string' ? { reason: failure.reason } : {}) }
      }
    } catch (error) {
      run.status = 'error'
      run.error = { code: errorCode(error) }
    } finally {
      run.done = true
      if (run.ask) run.ask.settle(false)
      bump(run)
    }
  }

  // A saved run of a message asked again by Retry.
  function askedAgain (sdk, state) {
    return Array.isArray(state?.messages) && state.messages.some((message) => message?.role === 'user' && typeof message.content === 'string' && message.content.startsWith(sdk.AGAIN_NOTE))
  }

  function lastQuestion (messages) {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user') return messages[i].content
    return ''
  }

  // The chat with this answer as its last message, in place of a stopped
  // one from before.
  async function saveAnswer (chat, answer) {
    const kept = (await store.chat(chat.agentId, chat.id)) || chat
    const messages = kept.messages.slice()
    while (messages.length && messages[messages.length - 1].role === 'assistant') messages.pop()
    messages.push(answer)
    await store.saveChat({ ...kept, messages })
  }

  function stopRun (run, code, message) {
    if (run.done) return
    run.stopCode = code
    run.controller.abort(aiError(code, message))
  }

  function collect () {
    const time = now()
    for (const run of runs.values()) {
      if (run.done || run.waiters.size > 0 || time - run.touched <= idleMs) continue
      stopRun(run, 'ERR_ABORTED', 'Nobody read the run')
    }
    const finished = [...runs.values()].filter((run) => run.done)
    for (const run of finished.slice(0, Math.max(0, finished.length - KEEP_DONE_RUNS))) runs.delete(run.id)
    // The sweep is for runs at work. With none, no timer runs: not with AI
    // off, not behind another app, not after the last answer.
    if (liveRuns() === 0) stopCollecting()
  }

  function startCollecting () {
    if (gcTimer) return
    gcTimer = setInterval(collect, GC_EVERY_MS)
    gcTimer.unref?.()
  }

  function stopCollecting () {
    clearInterval(gcTimer)
    gcTimer = null
  }

  // resume: Go on. again: Retry on the answer at payload.at, or the
  // question there edited to payload.text.
  async function begin (payload, { resume = false, again = false } = {}) {
    const { mesh, sdk } = await ready()
    agentId(payload.agentId)
    const locale = typeof payload.locale === 'string' && LOCALE.test(payload.locale) ? payload.locale : 'en-US'
    const text = typeof payload.text === 'string' ? payload.text : ''
    const edit = again && payload.text !== undefined
    if ((!resume && !again) || edit) {
      if (!text.trim() || text.length > MAX_QUESTION_CHARS) throw aiError(text.trim() ? 'ERR_TOO_LARGE' : 'ERR_BAD_REQUEST', 'A message of up to 32000 characters')
    }
    if (again && (!Number.isSafeInteger(payload.at) || payload.at < 0 || payload.at > MAX_CHAT_MESSAGES)) throw aiError('ERR_BAD_REQUEST', 'Not a message')
    const id = payload.chatId === undefined || payload.chatId === null || payload.chatId === '' ? '' : chatId(payload.chatId)
    if ((resume || again) && !id) throw aiError('ERR_BAD_REQUEST', 'Not a chat')
    const agent = await agentFor(payload.agentId)
    for (const run of runs.values()) if (!run.done && run.chatId === id) throw aiError('ERR_BUSY', 'This chat is already answering')
    if (offline()) throw aiError('ERR_CLOSED', 'PeerSky is in the background')
    if (liveRuns() >= maxRuns) throw aiError('ERR_TOO_MANY_STREAMS', 'Too many agents are working at once')
    const picked = pick(mesh, sdk, agent)
    if (!picked.ok) throw aiError('ERR_NO_ROUTE', 'No model that can use tools', { reason: picked.reason, ...(picked.none ? { why: 'none' } : picked.local ? { why: 'local' } : {}) })

    let chat = id ? await store.chat(agent.id, id) : null
    if (id && !chat) throw aiError('ERR_NOT_FOUND', 'That chat is gone')
    const saved = chat ? await store.run(chat.id) : null
    // Asked again: the SDK's againChat, from the model's own chat as the
    // last run kept it, or the chat's words. A question the app was closed
    // in the middle of shows with an answer cut short (ops.chat).
    let plan = null
    if (again) {
      const shown = chat.messages.at(-1)?.role === 'user' ? [...chat.messages, { role: 'assistant', content: '' }] : chat.messages
      const model = Array.isArray(saved?.state?.messages) ? saved.state.messages : chat.messages
      plan = sdk.againChat(model, shown, payload.at, edit ? text : null)
      if (!plan) throw aiError('ERR_BAD_REQUEST', 'That message cannot be asked again')
      // What it replaces leaves memory, as in AI Chat's own chats, before
      // the agent's memory goes to the model, as on PeerSky Desktop: kept
      // there, the answer after a no went back, and a small model said a
      // note it had just made was not made.
      await forget(agent, chat.id, chat.messages.slice(plan.from))
    }
    // Going on from a saved state keeps what that message was given, and
    // says whose memory it was, as the answer it stopped on did.
    const fresh = !(resume && saved && !saved.done)
    const stoppedOn = chat?.messages?.[chat.messages.length - 1]
    const asked = plan ? plan.question : resume ? lastQuestion(chat.messages) : text
    const told = fresh ? await recall(agent, asked, id) : { lines: [], devices: devicesOf({ devices: stoppedOn?.role === 'assistant' ? stoppedOn.memoryFrom : [] }) }
    // Asked for a site: how to write one, which AI Chat shows under the
    // answer (site-rules.mjs). Not out loud, where the answer is spoken.
    const site = payload.voice !== true && asksForSite(asked)
    const system = {
      role: 'system',
      content: sdk.agentSystem(agent, { knowledge: await knowledgeOf(agent), memory: agent.memory ? await store.memory(agent.id) : [], remembered: told.lines, date: new Date(now()), voice: payload.voice === true }) + (site ? `\n\n${AGENT_SITE_RULES}` : '')
    }
    const options = { model: picked.model, local: picked.local }
    if (resume && saved && !saved.done) {
      // On from where it stopped: results it has are never run again.
      options.resume = saved.state
    } else if (plan) {
      chat = await store.saveChat({ ...chat, messages: [...chat.messages.slice(0, plan.from), { role: 'user', content: plan.question }] })
      if (!chat) throw aiError('ERR_BAD_REQUEST', 'Not a message')
      options.messages = fitHistory(system, [...plan.before, ...plan.ask.slice(0, -1)], plan.ask.at(-1))
      await store.dropRun(chat.id)
    } else {
      // A stopped answer asked again: from its question.
      const question = resume ? lastQuestion(chat.messages) : text
      if (!question) throw aiError('ERR_BAD_REQUEST', 'Nothing to ask again')
      let prior = []
      if (saved && Array.isArray(saved.state?.messages)) {
        prior = closeOpenCalls(saved.state.messages.filter((message) => message?.role !== 'system'))
      } else if (chat) {
        prior = chat.messages.filter((message) => message.role === 'user' || message.content.trim()).map((message) => ({ role: message.role, content: message.content }))
      }
      if (resume) {
        // The question is the chat's last: it is asked once.
        const at = prior.map((message) => message.role).lastIndexOf('user')
        if (at !== -1) prior = prior.slice(0, at)
      } else {
        const messages = [...(chat ? chat.messages : []), { role: 'user', content: text }]
        chat = await store.saveChat({ id: chat ? chat.id : newAgentChatId(now()), agentId: agent.id, title: chat?.title || '', messages })
        if (!chat) throw aiError('ERR_BAD_REQUEST', 'Not a message')
      }
      options.messages = fitHistory(system, prior, { role: 'user', content: question })
      await store.dropRun(chat.id)
    }
    const run = startRun({ mesh, sdk, agent, chat, picked, options, locale, memoryFrom: told.devices, again, site })
    return { runId: run.id, chatId: chat.id, model: run.model }
  }

  // The exchanges Retry or an edit replaced leave what the agent keeps and
  // the person's own memory: each question with the answer that was kept.
  async function forget (agent, chatId, messages) {
    const lines = []
    const entries = []
    for (let i = 0; i < messages.length - 1; i++) {
      const [asked, answer] = [messages[i], messages[i + 1]]
      if (asked.role !== 'user' || answer.role !== 'assistant' || answer.status !== 'done' || !answer.content.trim()) continue
      const exchange = { at: 0, question: asked.content, steps: answer.steps || [], answer: answer.content }
      // And a line kept before the answer's citations were left out of it.
      lines.push(memoryLine(exchange), exchangeLine(exchange))
      entries.push({ role: 'user', content: asked.content }, { role: 'assistant', content: answer.content })
    }
    if (!entries.length) return
    await store.forgetLines(agent.id, lines)
    if (memory) await Promise.resolve().then(() => memory.drop({ agentId: agent.id, chatId, entries })).catch(() => {})
  }

  // ---- ops ---------------------------------------------------------------

  const ops = {
    async list (payload) {
      await ready()
      const chats = await store.chats()
      const agents = (await store.list(plain(payload.words) ? payload.words : null)).map((record) => summary(record, chats))
      return { agents, made: (await store.madeNotes()).map(({ key, name }) => ({ key, name })) }
    },

    async get (payload) {
      await ready()
      const agent = await agentFor(payload.id)
      return { agent, files: await store.files(agent.id), remembers: (await store.memory(agent.id)).length }
    },

    async save (payload) {
      await ready()
      if (!plain(payload.agent)) throw aiError('ERR_BAD_REQUEST', 'Not an agent')
      const files = (Array.isArray(payload.files) ? payload.files : []).slice(0, MAX_DROPPED_FILES)
        .filter((file) => plain(file) && typeof file.name === 'string' && typeof file.text === 'string')
        .map((file) => ({ name: file.name.slice(0, 200), text: file.text.slice(0, MAX_DROPPED_CHARS) }))
      try {
        return { agent: await store.save(payload.agent, { files }) }
      } catch (error) {
        if (error?.code !== 'ERR_BAD_AGENT') throw error
        // Which field, and why: the editor says it in its own words.
        throw aiError('ERR_BAD_AGENT', error.message, { reason: String(error.reason || ''), field: String(error.field || '').slice(0, 32) })
      }
    },

    async delete (payload) {
      await ready()
      const id = agentId(payload.id)
      for (const run of runs.values()) if (run.agentId === id) stopRun(run, 'ERR_ABORTED', 'The agent was deleted')
      await Promise.all([...runs.values()].filter((run) => run.agentId === id).map((run) => run.settled))
      const removed = await store.remove(id)
      await dropMemory(id)
      return { removed }
    },

    async forget (payload) {
      await ready()
      const id = agentId(payload.id)
      const forgotten = await store.forget(id)
      await dropMemory(id)
      return { forgotten }
    },

    // Clear AI memory, from Settings > Local AI.
    async clear () {
      await ready()
      await stopAll('ERR_ABORTED', 'AI memory was cleared')
      await store.clearMemory()
      return {}
    },

    async model (payload) {
      const { mesh, sdk } = await ready()
      // The saved agent, or the one in the editor now, by its model alone.
      let agent
      if (plain(payload.model)) agent = sdk.normalizeAgent({ name: 'Agent', model: payload.model }, { cut: true })
      else agent = await agentFor(payload.id)
      const picked = pick(mesh, sdk, agent)
      return { pick: picked.ok ? { ok: true, name: picked.name, weak: picked.weak, local: picked.local } : picked, models: toolModels(mesh) }
    },

    async notes () {
      await ready()
      return { notes: notes ? (await notes.list()).slice(0, 200) : [] }
    },

    async invite (payload) {
      const { sdk } = await ready()
      return { invite: sdk.encodeAgentInvite(await agentFor(payload.id)) }
    },

    // What an invite holds, to show before it is added. Nothing is saved.
    async 'read-invite' (payload) {
      const { sdk } = await ready()
      return { agent: decodeInvite(sdk, payload.text) }
    },

    // Added from the invite's own text, read again here: every write on
    // "Ask me first", whatever the screen held.
    async 'add-invite' (payload) {
      const { sdk } = await ready()
      const agent = decodeInvite(sdk, payload.text)
      delete agent.id
      return { agent: await store.save(agent) }
    },

    // "Make an agent from this chat": a model writes the name, the
    // instructions and the starters from what the person wrote, on their
    // own devices. Nothing is saved: the editor opens with it.
    async draft (payload) {
      const { mesh, sdk } = await ready()
      if (offline()) throw aiError('ERR_CLOSED', 'PeerSky is in the background')
      const messages = cleanMessages(payload.messages)
      const picked = pick(mesh, sdk, sdk.normalizeAgent({ name: 'Agent' }))
      if (!picked.ok) throw aiError('ERR_NO_ROUTE', 'No model that can use tools', { reason: picked.reason })
      const used = []
      if (payload.used?.search === true) used.push('web_search')
      if (payload.used?.pages === true) used.push('read_page')
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(aiError('ERR_TIMEOUT', 'The draft took too long')), DRAFT_TIMEOUT_MS)
      drafts.add(controller)
      let text = ''
      try {
        for await (const event of sdk.agentChat(mesh, { model: picked.model, ...sdk.agentDraftRequest({ messages }) }, { signal: controller.signal })) {
          if (typeof event?.delta?.content === 'string') text += event.delta.content
          if (text.length > MAX_DRAFT_CHARS) break
        }
      } finally {
        clearTimeout(timer)
        drafts.delete(controller)
      }
      return { agent: sdk.parseAgentDraft(text, { steps: used, name: oneLine(payload.name, 60) || 'New agent' }) }
    },

    async chat (payload) {
      const { sdk } = await ready()
      const wanted = chatId(payload.chatId)
      const agent = await agentFor(payload.agentId)
      const chat = await store.chat(agent.id, wanted)
      if (!chat) throw aiError('ERR_NOT_FOUND', 'That chat is gone')
      let running = ''
      for (const run of runs.values()) if (!run.done && run.chatId === chat.id) running = run.id
      const messages = chat.messages.slice()
      // A run the app was closed in the middle of: the chat shows where it
      // stopped, from what was saved after its last step.
      if (!running && messages[messages.length - 1]?.role === 'user') {
        const saved = await store.run(chat.id)
        const steps = saved && !saved.done && Array.isArray(saved.state?.steps) ? saved.state.steps.map((step) => viewOf(sdk, step)).filter(Boolean) : []
        messages.push({ role: 'assistant', content: '', status: 'stopped', steps, cut: true })
      }
      return { chat: { id: chat.id, title: chat.title, updatedAt: chat.updatedAt, messages }, running }
    },

    async 'chat-delete' (payload) {
      await ready()
      const agent = agentId(payload.agentId)
      const id = chatId(payload.chatId)
      const live = [...runs.values()].filter((run) => run.chatId === id)
      for (const run of live) stopRun(run, 'ERR_ABORTED', 'The chat was deleted')
      await Promise.all(live.map((run) => run.settled))
      const removed = await store.removeChat(agent, id)
      await dropMemory(agent, id)
      return { removed }
    },

    send: (payload) => begin(payload),

    // The links a site in an answer was published to (app/ai/site.mjs),
    // kept with that answer, as AI Chat keeps them with its own chats.
    async site (payload) {
      await ready()
      const agent = await agentFor(payload.agentId)
      const id = chatId(payload.chatId)
      const site = siteRecord(payload.site)
      if (!site || !Number.isSafeInteger(payload.at) || payload.at < 0 || payload.at >= MAX_CHAT_MESSAGES) throw aiError('ERR_BAD_REQUEST', 'Not a site')
      const chat = await store.chat(agent.id, id)
      if (!chat) throw aiError('ERR_NOT_FOUND', 'That chat is gone')
      const answer = chat.messages[payload.at]
      if (answer?.role !== 'assistant' || answer.status !== 'done') throw aiError('ERR_BAD_REQUEST', 'Not an answer')
      await store.saveChat({ ...chat, messages: chat.messages.map((message, at) => at === payload.at ? { ...message, site } : message) })
      return { site }
    },

    resume: (payload) => begin(payload, { resume: true }),

    again: (payload) => begin(payload, { again: true }),

    async read (payload) {
      await ready()
      if (typeof payload.runId !== 'string' || !RUN_ID.test(payload.runId)) throw aiError('ERR_BAD_REQUEST', 'Not a run')
      const run = runs.get(payload.runId)
      if (!run) throw aiError('ERR_NOT_FOUND', 'That run is gone')
      run.touched = now()
      const seen = Number.isSafeInteger(payload.version) ? payload.version : 0
      const wait = readWait(payload.waitMs)
      if (!run.done && run.version === seen && wait > 0) {
        await new Promise((resolve) => {
          const done = () => {
            clearTimeout(timer)
            run.waiters.delete(done)
            resolve()
          }
          const timer = setTimeout(done, wait)
          run.waiters.add(done)
        })
      }
      run.touched = now()
      const sameTurn = payload.turn === run.turn
      const from = sameTurn && Number.isSafeInteger(payload.from) && payload.from >= 0 && payload.from <= run.text.length ? payload.from : 0
      return {
        version: run.version,
        turn: run.turn,
        from,
        text: run.text.slice(from),
        next: run.text.length,
        stepsVersion: run.stepsVersion,
        ...(payload.stepsVersion === run.stepsVersion ? {} : { steps: run.steps.map((entry) => entry.view) }),
        ask: run.ask ? { id: run.ask.id, tool: run.ask.tool, preview: run.ask.preview, again: run.ask.again } : null,
        model: run.model,
        device: run.device,
        local: run.local,
        memoryFrom: run.memoryFrom,
        retry: run.retry,
        limit: run.limit,
        waiting: run.waiting,
        done: run.done,
        status: run.status,
        finish: run.finish,
        error: run.error
      }
    },

    // The person's answer to an ask. Only `allow: true` for the ask that is
    // pending on this run says yes, once.
    async answer (payload) {
      await ready()
      const run = typeof payload.runId === 'string' && RUN_ID.test(payload.runId) ? runs.get(payload.runId) : null
      const pending = run?.ask
      if (!pending || typeof payload.askId !== 'string' || payload.askId !== pending.id) return { found: false }
      pending.settle(payload.allow === true)
      return { found: true }
    },

    async stop (payload) {
      await ready()
      const run = typeof payload.runId === 'string' && RUN_ID.test(payload.runId) ? runs.get(payload.runId) : null
      if (!run || run.done) return { found: false }
      stopRun(run, 'ERR_ABORTED', 'Stopped')
      await run.settled
      return { found: true }
    },

    async 'notes-taken' (payload) {
      await ready()
      const keys = (Array.isArray(payload.keys) ? payload.keys : []).slice(0, 100).filter((key) => typeof key === 'string' && NOTE_KEY.test(key))
      await store.notesTaken(keys)
      return {}
    }
  }

  // What an agent added to the person's memory goes with it: all of it
  // (Forget, Delete agent), or one chat's. A memory that cannot be reached
  // does not stop the agent's own delete.
  async function dropMemory (id, chat = null) {
    if (!memory) return
    await Promise.resolve().then(() => memory.drop({ agentId: id, chatId: chat })).catch((error) => logger.warn('[AI agents] Could not take an agent\'s chats out of memory:', error?.message || error))
  }

  /** Every run stops, each pending ask answered no, and what they save is on disk before this resolves. */
  async function stopAll (code, message) {
    for (const controller of drafts) controller.abort(aiError(code, message))
    const live = [...runs.values()].filter((run) => !run.done)
    for (const run of live) stopRun(run, code, message)
    await Promise.all(live.map((run) => run.settled))
  }

  return {
    /** An RPC_AI_AGENT payload to its reply's fields. Throws an aiError. */
    async handle (payload) {
      if (!enabled()) throw aiError('ERR_AI_DISABLED', 'AI is off on this phone')
      const op = plain(payload) ? payload.op : null
      if (typeof op !== 'string' || !Object.prototype.hasOwnProperty.call(ops, op)) throw aiError('ERR_BAD_REQUEST', 'Not something agents do')
      return ops[op](payload)
    },
    stopAll,
    /** The Mesh closed: runs stop, and the files are read again next time. */
    async close (code, message) {
      await stopAll(code, message)
      runs.clear()
      stopCollecting()
      store?.reset()
      store = null
      notes = null
    },
    collect,
    /** Whether the sweep's timer runs now. */
    sweeping: () => gcTimer !== null,
    get runs () { return runs }
  }
}
