import { randomBytes } from 'node:crypto'
import b4a from 'b4a'
import { aiError, isStreamId, readWait } from './chat.mjs'

// Pictures for AI Chat on the phone, made by one of the person's own
// desktops in the mesh (the SDK's mesh.image, private devices only), and
// read back by the app the way a reply is: a job here keeps its last step,
// and a read waits for the next one. The phone makes no pictures itself.

export const MAX_IMAGE_PROMPT = 2000
// One picture at a time from this phone, and a few finished ones kept for
// a read sent again.
const MAX_LIVE_JOBS = 1
const KEEP_DONE_JOBS = 4
const JOB_IDLE_MS = 2 * 60 * 1000
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const MAX_PNG_BYTES = 4 * 1024 * 1024
const PHASES = new Set(['start', 'load', 'steps', 'decode', 'save', 'done'])
const MAX_NAME = 64

function shortName (value) {
  return typeof value === 'string' ? Array.from(value).slice(0, MAX_NAME).join('') : ''
}

function count (value, most = 1e9) {
  return Number.isFinite(value) && value >= 0 ? Math.min(Math.floor(value), most) : undefined
}

/** A PNG's bytes, or null when they are not one this may hand on. */
export function checkedPng (bytes) {
  if (!bytes || typeof bytes.byteLength !== 'number' || bytes.byteLength < 33 || bytes.byteLength > MAX_PNG_BYTES) return null
  const view = b4a.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i < PNG.length; i++) if (view[i] !== PNG[i]) return null
  return view
}

/**
 * What to draw, from an ask for a picture: the person's words without the
 * ask ("draw a cat in the snow" gives "a cat in the snow"), as the SDK reads
 * it. Loaded when a picture is asked for.
 */
export async function picturePromptFor (text) {
  const words = typeof text === 'string' ? text.slice(0, 4000) : ''
  try {
    const { picturePrompt } = await import('@p2plabs/peer-llm/web')
    return picturePrompt(words) || words
  } catch {
    return words
  }
}

/** The picture models of the person's own devices, as the app shows them. */
export function imageModelsOf (mesh) {
  if (typeof mesh?.imageModels !== 'function') return []
  try {
    return mesh.imageModels().slice(0, 16).map((model) => ({
      id: shortName(model?.id),
      name: shortName(model?.name) || shortName(model?.id),
      local: model?.local === true,
      devices: Array.isArray(model?.peers) ? model.peers.slice(0, 8).map((peer) => shortName(peer?.name)).filter(Boolean) : []
    })).filter((model) => model.id)
  } catch {
    return []
  }
}

class ImageJob {
  constructor (id, { now }) {
    this.id = id
    this.now = now
    this.controller = new AbortController()
    this.version = 0
    this.device = ''
    this.progress = { phase: 'start' }
    this.waiting = null
    this.done = false
    this.error = null
    this.picture = null
    this.touched = now()
    this.waiters = new Set()
  }

  get live () {
    return !this.done
  }

  bump () {
    this.version++
    for (const waiter of [...this.waiters]) waiter()
  }

  finish (picture) {
    if (this.done) return
    this.done = true
    this.picture = picture
    this.bump()
  }

  fail (code, message) {
    if (this.done) return
    this.done = true
    this.error = { code, message }
    this.bump()
  }

  stop (code, message) {
    this.fail(code, message)
    this.controller.abort(aiError(code, message))
  }

  wait (version, ms) {
    if (this.done || this.version > version || ms <= 0) return Promise.resolve()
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

  read () {
    return {
      jobId: this.id,
      version: this.version,
      device: this.device,
      progress: this.progress,
      waiting: this.waiting,
      done: this.done,
      error: this.error,
      ...(this.picture ? { picture: this.picture } : {})
    }
  }
}

/**
 * The picture jobs of one mesh client. start({ mesh, prompt }) asks the
 * person's devices for a picture; read and cancel take the job's id.
 */
export function createImageJobs ({ now = Date.now, logger = console } = {}) {
  const jobs = new Map()

  function collect () {
    const time = now()
    for (const [id, job] of jobs) {
      if (job.waiters.size > 0 || time - job.touched <= JOB_IDLE_MS) continue
      jobs.delete(id)
      job.stop('ERR_ABORTED', 'Nobody read the picture')
    }
    const finished = [...jobs.values()].filter((job) => job.done)
    for (const job of finished.slice(0, Math.max(0, finished.length - KEEP_DONE_JOBS))) jobs.delete(job.id)
  }

  function live () {
    let n = 0
    for (const job of jobs.values()) if (job.live) n++
    return n
  }

  function start ({ mesh, prompt }) {
    collect()
    const words = typeof prompt === 'string' ? prompt.replace(/\s+/g, ' ').trim().slice(0, MAX_IMAGE_PROMPT) : ''
    if (!words) throw aiError('ERR_BAD_REQUEST', 'Nothing to draw')
    const models = imageModelsOf(mesh)
    if (typeof mesh?.image !== 'function' || models.length === 0) {
      throw aiError('ERR_NO_ROUTE', 'None of your devices can make pictures', { reason: 'no-route', cause: 'no-images' })
    }
    if (live() >= MAX_LIVE_JOBS) throw aiError('ERR_TOO_MANY_STREAMS', 'A picture is already on its way')
    const job = new ImageJob(b4a.toString(randomBytes(16), 'hex'), { now })
    jobs.set(job.id, job)
    run(mesh, job, words, models)
    return { jobId: job.id, models }
  }

  async function run (mesh, job, prompt, models) {
    let events = null
    try {
      events = mesh.image({ prompt }, { signal: job.controller.signal })
      for (;;) {
        const { value, done } = await events.next()
        if (job.done) return
        if (done) {
          const png = checkedPng(value?.png)
          if (!png) {
            job.fail('ERR_BAD_OUTPUT', 'What came back is not a picture')
            return
          }
          const model = typeof value.model === 'string' ? value.model : ''
          job.finish({
            png: b4a.toString(png, 'base64'),
            width: count(value.width, 4096) || 0,
            height: count(value.height, 4096) || 0,
            ms: count(value.ms) || 0,
            seed: count(value.seed, 2 ** 31) || 0,
            model: models.find((m) => m.id === model)?.name || shortName(model),
            device: job.device
          })
          return
        }
        if (value?.route) {
          job.device = value.route.local === true ? '' : shortName(value.route.executorName)
          job.progress = { phase: 'start' }
          job.waiting = null
        }
        if (value?.progress && PHASES.has(value.progress.phase)) {
          job.progress = {
            phase: value.progress.phase,
            ...(count(value.progress.step, 64) !== undefined && { step: count(value.progress.step, 64) }),
            ...(count(value.progress.steps, 64) !== undefined && { steps: count(value.progress.steps, 64) })
          }
          job.waiting = null
        }
        if (value && 'waiting' in value) job.waiting = value.waiting ? { reason: value.waiting.reason === 'memory' ? 'memory' : 'busy' } : null
        job.bump()
      }
    } catch (error) {
      const code = typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code) ? error.code : 'ERR_FAILED'
      if (!job.done) {
        if (code !== 'ERR_ABORTED') logger.warn('[AI pictures] A picture failed:', code, error?.message || '')
        job.fail(code, typeof error?.message === 'string' && error.message ? error.message : 'The picture failed')
      }
    } finally {
      events?.return?.().catch(() => {})
    }
  }

  async function read ({ jobId, version = 0, waitMs = 0 } = {}) {
    if (!isStreamId(jobId)) throw aiError('ERR_BAD_REQUEST', 'Not a picture')
    const job = jobs.get(jobId)
    if (!job) throw aiError('ERR_NOT_FOUND', 'That picture is gone')
    job.touched = now()
    await job.wait(Number.isSafeInteger(version) ? version : 0, readWait(waitMs))
    job.touched = now()
    return job.read()
  }

  function cancel ({ jobId } = {}) {
    if (!isStreamId(jobId)) throw aiError('ERR_BAD_REQUEST', 'Not a picture')
    const job = jobs.get(jobId)
    if (job) {
      jobs.delete(jobId)
      job.stop('ERR_ABORTED', 'Stopped')
    }
    return { found: !!job }
  }

  // The mesh closed or went off the network: every picture on its way ends.
  function stopAll (code, message) {
    for (const job of jobs.values()) if (job.live) job.stop(code, message)
  }

  return { start, read, cancel, stopAll, collect, get jobs () { return jobs } }
}
