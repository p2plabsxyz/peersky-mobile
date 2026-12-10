import b4a from 'b4a'

// What a chat from the app may carry, and how a reply waits here for the app
// to read it. The app reads by offset (RPC_AI_CHAT_READ), so a read that is
// sent again gets the same answer and nothing is lost or shown twice.

export const MAX_CHAT_MESSAGES = 200
// A chat is held to 256 KiB as it is sent: the JSON of its messages, with
// room left for the rest of the request, so it also fits in one control
// frame of the SDK's protocol (MAX_JSON).
export const MAX_CHAT_BYTES = 256 * 1024
export const REQUEST_ROOM = 2 * 1024
// A reply bigger than this is stopped: the backend keeps every reply whole
// until the app is done with it.
export const MAX_REPLY_CHARS = 1024 * 1024
export const MAX_READ_WAIT_MS = 10000
const ROLES = new Set(['system', 'user', 'assistant'])
const MAX_MODEL_REF = 256
const STREAM_ID = /^[0-9a-f]{32}$/
// What the app is told for a failure: a code it translates, since text from
// here is not translated, and the English message as a fallback.
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/
// Why there is no route, from the SDK's scheduler: reason, and cause for
// the finer one ('latency', 'memory', ...).
const WHY = /^[a-z][a-z0-9-]{0,31}$/
const FIELD = /^[A-Za-z]{1,32}$/
// A device's id in the mesh, and the most a device's name may be.
const NODE_ID = /^[0-9a-f]{64}$/
const MAX_NAME = 64
// The SDK moves an answer at most twice. A few more are kept, never a list
// that grows without end.
const MAX_MOVES = 4
// Why the person's devices hold a reply before it starts, as they say it
// (the SDK's busy why): short of memory, every slot taken, or the model
// still loading. A stranger's device says none of it.
const WAIT_WHY = new Set(['memory', 'slots', 'loading'])
const MAX_WAIT_DEVICES = 8

/**
 * A wait before the reply starts, as the app may show it: why it waits
 * ('memory': room on the device that runs it; 'busy': the devices that can
 * run it are busy just now), how many replies are ahead, and the person's
 * devices it waits on, by name, with why. known(id) says which devices are
 * the person's own: a stranger's is never named, and then no why goes
 * either. A model loading on this phone itself comes with no devices at all
 * and keeps its why, 'loading'. null: it waits no more.
 */
export function cleanWait (value, known = null) {
  if (!plain(value)) return null
  const out = {
    // 'silent': the device running it has gone quiet, and the mesh still
    // tries (the SDK's own event, never another device's word).
    reason: value.reason === 'busy' ? 'busy' : value.reason === 'silent' ? 'silent' : 'memory',
    ahead: Number.isSafeInteger(value.ahead) && value.ahead > 0 ? Math.min(value.ahead, 1_000_000) : 0
  }
  const devices = (Array.isArray(value.devices) ? value.devices : []).slice(0, MAX_WAIT_DEVICES)
    .filter((d) => plain(d) && (!known || (NODE_ID.test(d.id) && known(d.id))))
    .map((d) => ({ name: shortName(d.name).trim(), ...(WAIT_WHY.has(d.why) ? { why: d.why } : {}) }))
    .filter((d) => d.name)
  if (devices.length > 0) {
    out.devices = devices
    if (WAIT_WHY.has(value.why)) out.why = value.why
  } else if (!Array.isArray(value.devices) && value.why === 'loading') {
    out.why = 'loading'
  }
  return out
}

export function aiError (code, message, extra = {}) {
  const error = new Error(message)
  error.code = code
  return Object.assign(error, extra)
}

export function errorCode (error) {
  return typeof error?.code === 'string' && CODE.test(error.code) ? error.code : 'ERR_FAILED'
}

export function errorReply (error) {
  return {
    ok: false,
    code: errorCode(error),
    error: typeof error?.message === 'string' && error.message ? error.message : 'It did not work',
    ...(typeof error?.reason === 'string' && WHY.test(error.reason) && { reason: error.reason }),
    ...(typeof error?.cause === 'string' && WHY.test(error.cause) && { cause: error.cause }),
    // The device that has a model but lends nothing now, and why.
    ...(typeof error?.device === 'string' && error.device.trim() && { device: shortName(error.device) }),
    ...(typeof error?.why === 'string' && WHY.test(error.why) && { why: error.why }),
    // Which field of an agent was wrong, for the editor to say.
    ...(typeof error?.field === 'string' && FIELD.test(error.field) && { field: error.field })
  }
}

function plain (value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// A device's name from the mesh, held to what a name may be. The app cleans
// it again before it shows it.
function shortName (value) {
  return typeof value === 'string' ? Array.from(value).slice(0, MAX_NAME).join('') : ''
}

/** The messages as the mesh gets them: roles and text only, within bounds. */
export function cleanMessages (messages) {
  if (!Array.isArray(messages) || messages.length === 0) throw aiError('ERR_BAD_REQUEST', 'A chat needs messages')
  if (messages.length > MAX_CHAT_MESSAGES) throw aiError('ERR_TOO_LARGE', 'This chat has too many messages')
  let bytes = 0
  const clean = []
  for (const message of messages) {
    if (!plain(message) || !ROLES.has(message.role) || typeof message.content !== 'string') {
      throw aiError('ERR_BAD_REQUEST', 'Each message needs a role (system, user or assistant) and text')
    }
    bytes += b4a.byteLength(message.content)
    if (bytes > MAX_CHAT_BYTES) throw aiError('ERR_TOO_LARGE', 'This chat is too long')
    clean.push({ role: message.role, content: message.content })
  }
  if (b4a.byteLength(JSON.stringify(clean)) > MAX_CHAT_BYTES - REQUEST_ROOM) throw aiError('ERR_TOO_LARGE', 'This chat is too long')
  return clean
}

/** A model by id, name or alias, or undefined for the one the mesh picks. */
export function cleanModelRef (model) {
  if (model === undefined || model === null || model === '') return undefined
  const ref = plain(model) ? model.id : model
  if (typeof ref !== 'string' || !ref.trim() || ref.length > MAX_MODEL_REF) throw aiError('ERR_BAD_REQUEST', 'Not a model')
  return ref.trim()
}

export function isStreamId (value) {
  return typeof value === 'string' && STREAM_ID.test(value)
}

/** How long a read may wait for more, in milliseconds. */
export function readWait (waitMs) {
  return Number.isFinite(waitMs) && waitMs > 0 ? Math.min(Math.floor(waitMs), MAX_READ_WAIT_MS) : 0
}

/**
 * One reply as it streams in. Reasoning and text are kept in the order they
 * came, and an offset counts the characters of both, so `next` from one read
 * is `from` for the next one. Read from 0 it is the whole reply so far.
 */
export class ChatStream {
  constructor (id, { now = Date.now } = {}) {
    this.id = id
    this.now = now
    this.segments = []
    this.length = 0
    this.done = false
    this.error = null
    this.route = null
    // Each time the device running it stopped and another one carried it on.
    this.recovered = []
    this.finish = null
    this.usage = null
    this.model = null
    this.controller = new AbortController()
    this.touched = now()
    this.waiters = new Set()
    // AI Chat's web search before the answer (search.mjs): the step it is
    // on, its queries and its sources. null for a chat that does not search.
    // version moves with each change, so a read can wait for the next one.
    this.search = null
    this.searchVersion = 0
    // While it waits before the reply starts: cleanWait's, else null.
    this.waiting = null
  }

  get signal () {
    return this.controller.signal
  }

  get live () {
    return !this.done
  }

  touch () {
    this.touched = this.now()
  }

  append (kind, text) {
    if (this.done || typeof text !== 'string' || !text) return
    this.waiting = null
    if (this.length + text.length > MAX_REPLY_CHARS) {
      this.stop('ERR_TOO_LARGE', 'The reply is too long')
      return
    }
    const last = this.segments[this.segments.length - 1]
    if (last && last.kind === kind) last.text += text
    else this.segments.push({ kind, start: this.length, text })
    this.length += text.length
    this.wake()
  }

  // A step of the web search. Queries and sources stay from the step that
  // brought them until a later one brings others.
  setSearch (step) {
    if (this.done || !plain(step) || typeof step.step !== 'string' || !step.step) return
    const next = { ...(this.search || {}), ...step }
    if (step.step !== 'searched') {
      delete next.query
      delete next.count
    }
    this.search = next
    this.searchVersion++
    this.wake()
  }

  // The SDK's { delta: {}, waiting }: why the reply has not started yet, or
  // false once it no longer waits. known: see cleanWait.
  setWaiting (waiting, known = null) {
    if (this.done) return
    const next = cleanWait(waiting, known)
    // Not waiting, and still not: nothing to tell a read.
    if (!next && !this.waiting) return
    this.waiting = next
    this.wake()
  }

  setRoute (route) {
    if (!plain(route)) return
    this.route = route
    this.wake()
  }

  // The SDK's { delta: {}, recovered }: the device running the answer
  // stopped, and another one carries it on from where it was. The text goes
  // on as before; only this says it moved.
  recover (moved) {
    if (this.done || !plain(moved) || this.recovered.length >= MAX_MOVES) return
    this.recovered.push({
      from: NODE_ID.test(moved.from) ? moved.from : '',
      fromName: shortName(moved.fromName),
      to: NODE_ID.test(moved.to) ? moved.to : '',
      toName: shortName(moved.toName),
      afterTokens: Number.isSafeInteger(moved.afterTokens) && moved.afterTokens >= 0 ? moved.afterTokens : 0,
      code: typeof moved.code === 'string' && CODE.test(moved.code) ? moved.code : ''
    })
    this.wake()
  }

  end (final) {
    if (this.done) return
    this.done = true
    this.finish = typeof final?.finish_reason === 'string' ? final.finish_reason : 'stop'
    this.usage = plain(final?.usage) ? final.usage : null
    if (plain(final?.route)) this.route = final.route
    this.wake()
  }

  // why: the SDK's busy why when the wait ended that way. Short of memory,
  // the devices it waited on are named, so the app can say where to close
  // apps.
  fail (code, message, why = null) {
    if (this.done) return
    this.done = true
    this.error = { code, message }
    if (code === 'ERR_BUSY' && WAIT_WHY.has(why)) {
      this.error.why = why
      const names = (this.waiting?.devices || []).filter((d) => !d.why || d.why === why).map((d) => d.name)
      if (names.length > 0) this.error.devices = names
    }
    this.waiting = null
    this.wake()
  }

  // Stopped from here: the code says why, and the run on the other device
  // stops with it.
  stop (code, message) {
    this.fail(code, message)
    this.controller.abort()
  }

  read (from = 0) {
    let text = ''
    let reasoning = ''
    for (const segment of this.segments) {
      if (segment.start + segment.text.length <= from) continue
      const part = segment.text.slice(Math.max(0, from - segment.start))
      if (segment.kind === 'reasoning') reasoning += part
      else text += part
    }
    const reply = {
      text,
      reasoning,
      next: this.length,
      done: this.done,
      route: this.route,
      error: this.error,
      finish: this.finish,
      usage: this.usage
    }
    // Every move so far, read from any offset, as the route is.
    if (this.recovered.length > 0) reply.recovered = this.recovered.map((moved) => ({ ...moved }))
    // Why it has not started yet, while it waits.
    if (this.waiting) reply.waiting = { ...this.waiting, ...(this.waiting.devices && { devices: this.waiting.devices.map((d) => ({ ...d })) }) }
    // The search, from any offset too.
    if (this.search) reply.search = { ...this.search, version: this.searchVersion }
    return reply
  }

  /**
   * Resolves once there is more than `from`, the reply ends, the search
   * moves past `searchVersion` (when the reader says which it saw), or ms
   * pass.
   */
  wait (from, ms, searchVersion) {
    const searchMoved = Number.isSafeInteger(searchVersion) && this.searchVersion > searchVersion
    if (this.done || this.length > from || searchMoved || ms <= 0) return Promise.resolve()
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.waiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.waiters.add(done)
    })
  }

  wake () {
    for (const waiter of [...this.waiters]) waiter()
  }
}
