import { EventEmitter } from 'events'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, promises as fsp, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import b4a from 'b4a'
import { aiError } from './chat.mjs'

// The models this phone runs itself (README.md here). The ones listed here
// are recommended: each comes from Hugging Face at a fixed commit, and its
// size and SHA-256 are written here. Others are found with a search of
// Hugging Face (hfSearch, hfRepoFiles): one GGUF file, at the commit the
// search saw, with the size and SHA-256 Hugging Face gave for it then. Either
// way a file that is not exactly that one is thrown away before it is ever
// loaded. The id is the file's SHA-256, which is also how the SDK's store
// names it on a desktop, so the same file is one model across the mesh.

const GiB = 1024 ** 3
const MiB = 1024 ** 2

// minMemory: the least memory the phone must be able to give a model for it
// to be offered. It is what the mesh plans a run on this phone with
// (engine.mjs, phoneNeed: the SDK's memoryNeed for how llama.rn runs it, read
// from each file's header): the weights, 8192 tokens of context, buffers for
// prompts read 128 tokens at a time and 256 MiB for llama.cpp. A model
// offered on less would download, then never be given a run.
// prefer: Settings recommends the largest of these that fits (Qwen3.5 gives
// the best answers for its size), and the largest of the others only when
// none of these fits.
// Licenses: Qwen3.5 and SmolLM2 Apache 2.0, Gemma 3 the Gemma Terms of Use.
export const PHONE_MODELS = Object.freeze([
  {
    id: 'b1baabd6b729e4041822220d3e648e00d99cac5df86b10dffb77bcccf0688e39',
    name: 'Gemma 3 270M',
    quant: 'Q4_K_M',
    repo: 'unsloth/gemma-3-270m-it-GGUF',
    revision: 'c90975dbd40c0c7b275fefaae758c3415c906238',
    file: 'gemma-3-270m-it-Q4_K_M.gguf',
    bytes: 253115424,
    minMemory: 764 * MiB
  },
  {
    id: '2fa3f013dcdd7b99f9b237717fa0b12d75bbb89984cc1274be1471a465bac9c2',
    name: 'SmolLM2 360M',
    quant: 'Q4_K_M',
    repo: 'bartowski/SmolLM2-360M-Instruct-GGUF',
    revision: '7be6f65f1db715fe5dc5a4634c0d459b4eed42ec',
    file: 'SmolLM2-360M-Instruct-Q4_K_M.gguf',
    bytes: 270590880,
    minMemory: 857 * MiB
  },
  {
    id: 'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517',
    name: 'Qwen3.5 0.8B',
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-0.8B-GGUF',
    revision: '6ab461498e2023f6e3c1baea90a8f0fe38ab64d0',
    file: 'Qwen3.5-0.8B-Q4_K_M.gguf',
    bytes: 532517120,
    minMemory: 971 * MiB,
    prefer: true
  },
  {
    id: '8270790f3ab69fdfe860b7b64008d9a19986d8df7e407bb018184caa08798ebd',
    name: 'Gemma 3 1B',
    quant: 'Q4_K_M',
    repo: 'unsloth/gemma-3-1b-it-GGUF',
    revision: 'f0b45be0aac41bd6a100a4b5734cad5f67255bfb',
    file: 'gemma-3-1b-it-Q4_K_M.gguf',
    bytes: 806058272,
    minMemory: 1355 * MiB
  },
  {
    id: 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223',
    name: 'Qwen3.5 2B',
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-2B-GGUF',
    revision: 'f6d5376be1edb4d416d56da11e5397a961aca8ae',
    file: 'Qwen3.5-2B-Q4_K_M.gguf',
    bytes: 1280835840,
    minMemory: 1685 * MiB,
    prefer: true
  },
  {
    id: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
    name: 'Qwen3.5 4B',
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-4B-GGUF',
    revision: 'e87f176479d0855a907a41277aca2f8ee7a09523',
    file: 'Qwen3.5-4B-Q4_K_M.gguf',
    bytes: 2740937888,
    minMemory: 3237 * MiB,
    prefer: true
  }
].map((model) => Object.freeze(model)))

export const HF_ENDPOINT = 'https://huggingface.co'
// A download leaves at least this much space on the phone.
const SPACE_MARGIN = GiB
// How long a download may go without a byte before it is tried again.
const IDLE_MS = 30 * 1000
const RETRIES = 5
const RETRY_DELAY_MS = 1000
const MAX_RETRY_DELAY_MS = 30 * 1000
// Bytes are written in batches this large.
const FLUSH_BYTES = MiB
// Progress goes out at most this often.
const PROGRESS_MS = 250
// A part nobody came back for in a week is dropped.
const STALE_PART_MS = 7 * 24 * 60 * 60 * 1000
const INDEX = 'models.json'
const KEY = /^[0-9a-f]{64}$/

/**
 * The models this phone can hold, for the memory it can give one: each one
 * that fits, and the best of them recommended: the largest preferred one,
 * else the largest. budget: the bytes the phone may give a model (engine.mjs,
 * modelBudget).
 */
export function modelsForBudget (budget, catalog = PHONE_MODELS) {
  const fits = catalog.filter((model) => Number.isFinite(budget) && budget >= model.minMemory)
  const preferred = fits.filter((model) => model.prefer === true)
  const pick = preferred.length > 0 ? preferred : fits
  const best = pick.length > 0 ? pick[pick.length - 1].id : ''
  return catalog.map((model) => ({ ...model, fits: fits.includes(model), recommended: model.id === best }))
}

export function catalogModel (id, catalog = PHONE_MODELS) {
  return catalog.find((model) => model.id === id) || null
}

// The largest file a phone downloads, whatever its memory: no phone gives a
// model more than this.
export const MAX_PHONE_MODEL_BYTES = 8 * GiB
const REPO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/
const COMMIT = /^[0-9a-f]{40}$/
const REPO_FILE = /^(?:[A-Za-z0-9][A-Za-z0-9._ +-]{0,127}\/){0,3}[A-Za-z0-9][A-Za-z0-9._ +-]{0,159}\.gguf$/
// Files that are no chat model of their own: a picture reader, a part of a
// split model, a speed-up head, an importance matrix.
const NOT_A_MODEL = /(?:^|[/._-])(?:mmproj|imatrix|mtp)(?:[._-]|$)|-\d{5}-of-\d{5}\.gguf$/i
const QUANT = /(?:^|[-_.])((?:IQ|Q|TQ)\d(?:_[A-Z0-9]{1,4}){0,3}|F16|BF16|F32|MXFP4(?:_MOE)?)$/i

/**
 * The memory a model of this many bytes needs on a phone, before its header
 * is read: the weights, a context of 8192 tokens and llama.cpp's buffers.
 * Fitted to minMemory of the files above: at or over it, and over by 15% at
 * most. A model with a large context cache for its size (as Qwen3 0.6B has)
 * can need more, and then the mesh does not run it here.
 */
export function phoneModelNeed (bytes) {
  return Number.isSafeInteger(bytes) && bytes > 0 ? Math.ceil(bytes * 1.01 + 600 * MiB) : Infinity
}

export function isHFRepo (repo) {
  return typeof repo === 'string' && REPO.test(repo) && !repo.includes('..')
}

/** A file in a repo that may be a model: a .gguf on its own, by a plain path. */
export function isModelFile (path) {
  return typeof path === 'string' && REPO_FILE.test(path) && !path.split('/').some((part) => part === '.' || part === '..') && !NOT_A_MODEL.test(path)
}

/** "Qwen3.5-0.8B-Q4_K_M.gguf" -> { name: 'Qwen3.5 0.8B', quant: 'Q4_K_M' }. */
export function nameOfModelFile (path) {
  const base = String(path).split('/').pop().replace(/\.gguf$/i, '')
  const match = QUANT.exec(base)
  const quant = match ? match[1].toUpperCase() : ''
  const stem = match ? base.slice(0, match.index) : base
  const name = stem.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  return { name: (name || base).slice(0, 96), quant: quant.slice(0, 16) }
}

/** A model found on Hugging Face, as the store keeps it, or null. */
export function hfModelSpec ({ repo, revision, file, bytes, sha256, id } = {}) {
  const hash = sha256 ?? id
  if (!isHFRepo(repo) || !COMMIT.test(String(revision)) || !isModelFile(file)) return null
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_PHONE_MODEL_BYTES || !KEY.test(String(hash))) return null
  const { name, quant } = nameOfModelFile(file)
  return Object.freeze({ id: hash, name, quant, repo, revision, file, bytes, minMemory: phoneModelNeed(bytes) })
}

/** The Hub's search for GGUF models, most downloaded first. */
export function hfSearchUrl (query, { endpoint = HF_ENDPOINT, limit = 20 } = {}) {
  const params = new URLSearchParams()
  const q = String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 100)
  if (q) params.set('search', q)
  params.set('filter', 'gguf')
  params.set('sort', 'downloads')
  params.set('direction', '-1')
  params.set('limit', String(Math.max(1, Math.min(50, limit))))
  return `${endpoint.replace(/\/+$/, '')}/api/models?${params}`
}

/** What a search found: repos, with how often each was downloaded. */
export function shapeHFSearch (data) {
  if (!Array.isArray(data)) return []
  const out = []
  for (const item of data.slice(0, 50)) {
    const repo = typeof item?.id === 'string' ? item.id : typeof item?.modelId === 'string' ? item.modelId : ''
    if (!isHFRepo(repo)) continue
    out.push({
      repo,
      downloads: Number.isSafeInteger(item.downloads) && item.downloads > 0 ? item.downloads : 0,
      gated: item.gated === true || item.gated === 'auto' || item.gated === 'manual'
    })
  }
  return out
}

/** The Hub's description of a repo, with each file's size and SHA-256. */
export function hfRepoUrl (repo, { endpoint = HF_ENDPOINT } = {}) {
  if (!isHFRepo(repo)) throw aiError('ERR_BAD_REQUEST', 'Not a Hugging Face model')
  return `${endpoint.replace(/\/+$/, '')}/api/models/${repo}?blobs=true`
}

/**
 * A repo's models a phone could download: one GGUF file each, at the commit
 * the Hub names now, with its size and SHA-256, smallest first.
 */
export function shapeHFRepo (repo, data) {
  const revision = typeof data?.sha === 'string' ? data.sha : ''
  if (!COMMIT.test(revision)) return { repo, revision: '', gated: false, files: [] }
  const files = []
  const seen = new Set()
  for (const item of Array.isArray(data.siblings) ? data.siblings : []) {
    const spec = hfModelSpec({
      repo,
      revision,
      file: item?.rfilename,
      bytes: item?.lfs?.size ?? item?.size,
      sha256: item?.lfs?.sha256
    })
    if (!spec || seen.has(spec.id)) continue
    seen.add(spec.id)
    files.push(spec)
    if (files.length >= 64) break
  }
  files.sort((a, b) => a.bytes - b.bytes || a.file.localeCompare(b.file))
  return { repo, revision, gated: data.gated === true || data.gated === 'auto' || data.gated === 'manual', files }
}

/**
 * The downloaded models, under dir (Documents/ai-models). Each lives in a
 * folder named by its id, under its file name, with the part being
 * downloaded beside it until it is checked.
 *
 * fetch: the fetch to use (bare-fetch on the phone). statfs: free space.
 * gguf: { readGGUF, modelPlan } from the SDK, to read a model's header for
 * the layer plan the mesh plans with.
 */
export class PhoneModelStore extends EventEmitter {
  constructor ({
    dir,
    fetch = null,
    statfs = (path) => fsp.statfs(path),
    gguf = null,
    catalog = PHONE_MODELS,
    endpoint = HF_ENDPOINT,
    retries = RETRIES,
    retryDelayMs = RETRY_DELAY_MS,
    idleMs = IDLE_MS,
    now = Date.now,
    logger = console
  } = {}) {
    super()
    if (typeof dir !== 'string' || !dir) throw new TypeError('The model store needs a folder')
    this.dir = dir
    this.fetch = fetch
    this.statfs = statfs
    this.gguf = gguf
    this.catalog = catalog
    this.endpoint = endpoint.replace(/\/+$/, '')
    this.retries = retries
    this.retryDelayMs = retryDelayMs
    this.idleMs = idleMs
    this.now = now
    this.logger = logger
    this.entries = new Map()
    // Models found on Hugging Face: downloaded, or on their way.
    this.added = new Map()
    this.plans = new Map()
    this.jobs = new Map()
    this.failures = new Map()
    this.opening = null
    this.closed = false
    this._progressAt = 0
  }

  ready () {
    if (!this.opening) this.opening = this._open()
    return this.opening
  }

  async _open () {
    mkdirSync(this.dir, { recursive: true })
    let saved = null
    try {
      saved = JSON.parse(readFileSync(join(this.dir, INDEX), 'utf8'))
    } catch {}
    for (const raw of Array.isArray(saved?.added) ? saved.added : []) {
      const spec = hfModelSpec(raw)
      if (spec && spec.id === raw.id && !catalogModel(spec.id, this.catalog)) this.added.set(spec.id, spec)
    }
    for (const raw of Array.isArray(saved?.models) ? saved.models : []) {
      const model = this.model(raw?.id)
      // Only a model from the list, whole and the size it should be. It was
      // checked as it came in, and nothing but this app writes here.
      if (!model || !sizeIs(this._file(model), model.bytes)) continue
      this.entries.set(model.id, cleanEntry(raw, model, this.added.has(model.id)))
    }
    this._sweep()
    this._save()
  }

  /** A model on the list or one found on Hugging Face, by id, or null. */
  model (id) {
    return catalogModel(id, this.catalog) || this.added.get(id) || null
  }

  _folder (model) {
    return join(this.dir, model.id)
  }

  // Its own folder, under the file's own name without the repo's folders.
  _file (model) {
    return join(this._folder(model), model.file.split('/').pop())
  }

  // Folders of models no longer listed, and parts left for a week.
  _sweep () {
    let names = []
    try {
      names = readdirNames(this.dir)
    } catch {
      return
    }
    for (const name of names) {
      if (name === INDEX || name.startsWith(`${INDEX}.`)) continue
      const full = join(this.dir, name)
      const model = KEY.test(name) ? this.model(name) : null
      if (!model) {
        rmSync(full, { recursive: true, force: true })
        continue
      }
      if (this.entries.has(model.id)) continue
      const part = `${this._file(model)}.part`
      let fresh = false
      try {
        fresh = this.now() - statSync(part).mtimeMs < STALE_PART_MS
      } catch {}
      if (!fresh) rmSync(full, { recursive: true, force: true })
    }
  }

  _save () {
    const file = join(this.dir, INDEX)
    const tmp = `${file}.${b4a.toString(randomBytes(4), 'hex')}.tmp`
    const models = [...this.entries.values()]
    const added = [...this.added.values()]
    try {
      writeFileSync(tmp, JSON.stringify({ version: 1, models, added }))
      renameSync(tmp, file)
    } catch (error) {
      rmSync(tmp, { force: true })
      throw error
    }
  }

  /** The models on this phone, for the engine and the mesh. */
  list () {
    return [...this.entries.values()].map((entry) => ({ ...entry }))
  }

  has (id) {
    return this.entries.has(id)
  }

  path (id) {
    const model = this.entries.has(id) ? this.model(id) : null
    return model ? this._file(model) : null
  }

  /** The models found on Hugging Face, downloaded or not yet. */
  addedModels () {
    return [...this.added.values()]
  }

  /** The layer plan the mesh plans this model's memory with. */
  plan (id) {
    return this.plans.get(id) || null
  }

  /** Downloads under way or that failed: { id, received, total, state, error }. */
  downloads () {
    const out = []
    for (const job of this.jobs.values()) {
      out.push({ id: job.model.id, received: job.received, total: job.model.bytes, state: job.state })
    }
    for (const [id, code] of this.failures) {
      if (!this.jobs.has(id)) out.push({ id, received: 0, total: this.model(id)?.bytes || 0, state: 'failed', error: code })
    }
    return out
  }

  /** Reads each model's header once, for its plan. Never throws. */
  async loadPlans () {
    for (const entry of this.entries.values()) {
      if (this.plans.has(entry.id)) continue
      try {
        const plan = await this._readPlan(this.path(entry.id), entry.bytes)
        if (plan) this.plans.set(entry.id, plan)
      } catch (error) {
        this.logger.warn('[AI models] Could not read a model header:', error?.message || error)
      }
    }
  }

  async _readPlan (file, size) {
    if (!this.gguf?.readGGUF || !this.gguf?.modelPlan || !file) return null
    const fh = await fsp.open(file, 'r')
    try {
      const read = async (start, end) => {
        const buf = b4a.alloc(Math.max(0, Math.min(end, size) - start))
        const { bytesRead } = await fh.read(buf, 0, buf.byteLength, start)
        return buf.subarray(0, bytesRead)
      }
      const header = await this.gguf.readGGUF(read, { fileSize: size })
      const plan = this.gguf.modelPlan([header])
      return plan ? { ...plan, tiedBytes: tiedBytes(header) } : plan
    } finally {
      await fh.close()
    }
  }

  /**
   * Starts the download of a model on the list, or of one found on Hugging
   * Face (spec, from hfModelSpec), or joins the one under way. Resolves once
   * it is in, checked and listed.
   */
  download (id, spec = null) {
    if (this.closed) return Promise.reject(aiError('ERR_CLOSED', 'The model store is closed'))
    if (spec && !catalogModel(id, this.catalog) && !this.added.has(id)) {
      const clean = hfModelSpec(spec)
      if (!clean || clean.id !== id) return Promise.reject(aiError('ERR_BAD_REQUEST', 'Not a model this phone can download'))
      this.added.set(id, clean)
      this._save()
    }
    const model = this.model(id)
    if (!model) return Promise.reject(aiError('ERR_NOT_FOUND', 'That model is not one this phone can download'))
    if (this.entries.has(model.id)) return Promise.resolve(this.entries.get(model.id))
    const running = this.jobs.get(model.id)
    if (running) return running.promise
    const job = {
      model,
      received: 0,
      state: 'downloading',
      controller: new AbortController(),
      promise: null
    }
    this.failures.delete(model.id)
    this.jobs.set(model.id, job)
    job.promise = this._run(job).finally(() => {
      if (this.jobs.get(model.id) === job) this.jobs.delete(model.id)
      this._changed(true)
    })
    // The caller may not wait; a failure is kept for the page to show.
    job.promise.catch(() => {})
    this._changed(true)
    return job.promise
  }

  /** Stops a download. What came in stays, so the next one goes on from it. */
  cancel (id) {
    const job = this.jobs.get(id)
    if (!job) return false
    job.cancelled = true
    job.controller.abort(aiError('ERR_ABORTED', 'The download was stopped'))
    return true
  }

  /** Removes a model, or what came in of one. */
  async remove (id) {
    const model = this.model(id)
    if (!model) throw aiError('ERR_NOT_FOUND', 'That model is not one this phone can download')
    const job = this.jobs.get(id)
    if (job) {
      this.cancel(id)
      await job.promise.catch(() => {})
    }
    const had = this.entries.delete(id)
    const found = this.added.delete(id)
    this.plans.delete(id)
    this.failures.delete(id)
    if (had || found) this._save()
    rmSync(this._folder(model), { recursive: true, force: true })
    this._changed(true)
    return had
  }

  async _run (job) {
    const { model } = job
    const folder = this._folder(model)
    const file = this._file(model)
    const part = `${file}.part`
    try {
      if (!this.fetch) throw aiError('ERR_NO_NETWORK', 'This phone cannot download models')
      mkdirSync(folder, { recursive: true })
      let attempt = 0
      for (;;) {
        try {
          await this._fetchInto(job, part)
          break
        } catch (error) {
          if (job.controller.signal.aborted) throw stopError(job)
          if (!retryable(error) || attempt >= this.retries) throw error
          attempt++
          await sleep(Math.min(MAX_RETRY_DELAY_MS, this.retryDelayMs * 2 ** (attempt - 1)), job.controller.signal).catch(() => { throw stopError(job) })
        }
      }
      job.state = 'checking'
      this._changed(true)
      const sha256 = await hashFile(part, model.bytes, job.controller.signal)
      if (job.controller.signal.aborted) throw stopError(job)
      if (sha256 !== model.id) {
        rmSync(part, { force: true })
        throw aiError('ERR_CHECKSUM', 'The file that came in is not the model it should be')
      }
      renameSync(part, file)
      const plan = await this._readPlan(file, model.bytes).catch((error) => {
        this.logger.warn('[AI models] Could not read the model header:', error?.message || error)
        return null
      })
      if (plan) this.plans.set(model.id, plan)
      const entry = cleanEntry({ ...planFields(plan), id: model.id, addedAt: this.now() }, model, this.added.has(model.id))
      this.entries.set(model.id, entry)
      this._save()
      return entry
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'ERR_FAILED'
      if (code !== 'ERR_ABORTED') {
        this.failures.set(model.id, code)
        this.logger.warn('[AI models] Download failed:', code, error?.message || '')
      }
      throw error
    }
  }

  // One request for the rest of the file, appended to the part. A server
  // that sends it all again starts the part over.
  async _fetchInto (job, part) {
    const { model } = job
    let have = 0
    try {
      have = statSync(part).size
    } catch {}
    if (have > model.bytes) {
      rmSync(part, { force: true })
      have = 0
    }
    job.received = have
    if (have === model.bytes) return
    await this._checkSpace(model.bytes - have)

    const url = `${this.endpoint}/${model.repo}/resolve/${model.revision}/${model.file.split('/').map(encodeURIComponent).join('/')}`
    const request = new AbortController()
    const onstop = () => request.abort(job.controller.signal.reason)
    job.controller.signal.addEventListener('abort', onstop, { once: true })
    let idle = null
    const watch = () => {
      clearTimeout(idle)
      idle = setTimeout(() => request.abort(aiError('ERR_TIMEOUT', 'The download stalled')), this.idleMs)
    }
    let fh = null
    try {
      watch()
      const res = await this.fetch(url, {
        headers: have > 0 ? { range: `bytes=${have}-` } : {},
        redirect: 'follow',
        signal: request.signal
      })
      if (res.url && /^http:/i.test(res.url) && /^https:/i.test(url)) {
        throw aiError('ERR_INSECURE', 'The download was sent to an address that is not secure')
      }
      if (res.status === 416) {
        rmSync(part, { force: true })
        throw aiError('ERR_RESTART', 'The part did not match the file')
      }
      if (res.status !== 200 && res.status !== 206) {
        throw aiError(res.status === 429 || res.status >= 500 ? 'ERR_NETWORK' : 'ERR_HTTP', `Hugging Face answered ${res.status}`)
      }
      let position = have
      if (res.status === 200 && have > 0) position = 0
      fh = await fsp.open(part, position === 0 ? 'w' : 'r+')
      let pending = []
      let pendingBytes = 0
      const flush = async () => {
        if (pendingBytes === 0) return
        const buf = pending.length === 1 ? pending[0] : b4a.concat(pending, pendingBytes)
        pending = []
        pendingBytes = 0
        let done = 0
        while (done < buf.byteLength) {
          const { bytesWritten } = await fh.write(buf, done, buf.byteLength - done, position + done)
          done += bytesWritten
        }
        position += buf.byteLength
      }
      try {
        for await (const chunk of bodyChunks(res, request.signal)) {
          watch()
          const bytes = b4a.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
          if (position + pendingBytes + bytes.byteLength > model.bytes) {
            throw aiError('ERR_SIZE', 'The file is larger than it should be')
          }
          pending.push(bytes)
          pendingBytes += bytes.byteLength
          job.received = position + pendingBytes
          if (pendingBytes >= FLUSH_BYTES) await flush()
          this._changed()
        }
        await flush()
      } catch (error) {
        // Bytes that came before the connection broke are good: kept.
        if (error?.code !== 'ERR_SIZE') await flush().catch(() => {})
        throw error
      }
      if (position === model.bytes) await fh.sync()
      job.received = position
      if (position < model.bytes) throw aiError('ERR_NETWORK', 'The download ended early')
    } catch (error) {
      if (error?.code === 'ERR_SIZE') rmSync(part, { force: true })
      if (job.controller.signal.aborted) throw error
      if (request.signal.aborted) throw aiError('ERR_TIMEOUT', 'The download stalled')
      throw downloadError(error)
    } finally {
      clearTimeout(idle)
      job.controller.signal.removeEventListener('abort', onstop)
      await fh?.close().catch(() => {})
    }
  }

  async _checkSpace (bytes) {
    let free = Infinity
    try {
      const st = await this.statfs(this.dir)
      free = Number(st.bavail) * Number(st.bsize)
    } catch {}
    if (Number.isFinite(free) && free < bytes + SPACE_MARGIN) {
      throw aiError('ERR_NO_SPACE', 'There is not enough free space on this phone for the model')
    }
  }

  // Progress goes out a few times a second at most; a state change at once.
  _changed (now = false) {
    const time = this.now()
    if (!now && time - this._progressAt < PROGRESS_MS) return
    this._progressAt = time
    this.emit('change')
  }

  async close () {
    this.closed = true
    const running = [...this.jobs.values()]
    for (const job of running) {
      job.controller.abort(aiError('ERR_CLOSED', 'The model store closed'))
    }
    await Promise.allSettled(running.map((job) => job.promise))
  }
}

function stopError (job) {
  const reason = job.controller.signal.reason
  return reason instanceof Error ? reason : aiError('ERR_ABORTED', 'The download was stopped')
}

const OWN_CODES = new Set(['ERR_SIZE', 'ERR_CHECKSUM', 'ERR_HTTP', 'ERR_NETWORK', 'ERR_TIMEOUT', 'ERR_RESTART', 'ERR_INSECURE', 'ERR_NO_SPACE', 'ERR_ABORTED', 'ERR_CLOSED', 'ERR_NOT_FOUND', 'ERR_NO_NETWORK'])

// A failure as the page words it: ours as it is, a full disk, and anything
// else on the way (fetch's own errors carry no code of ours) as the
// connection breaking.
function downloadError (error) {
  if (OWN_CODES.has(error?.code)) return error
  if (error?.code === 'ENOSPC') return aiError('ERR_NO_SPACE', 'The phone is full; the download stopped and goes on from here')
  return aiError('ERR_NETWORK', typeof error?.message === 'string' && error.message ? error.message : 'The download broke off')
}

function retryable (error) {
  return ['ERR_NETWORK', 'ERR_TIMEOUT', 'ERR_RESTART'].includes(error?.code)
}

// The chunks of a fetch body, from a web stream or an async iterable, until
// signal stops them. bare-fetch cannot end a body that is being read (the
// stream is locked to its reader), so on the phone a stop or a stall was
// never heard: Stop left a download running to its end, and one that stalled
// waited forever instead of trying again. A read that is waiting now ends
// the moment the signal does, and the body is let go.
export async function * bodyChunks (res, signal = null) {
  const body = res.body
  if (!body) return
  const reader = typeof body.getReader === 'function' ? body.getReader() : null
  const iterator = reader ? null : body[Symbol.asyncIterator]()
  let onabort = null
  const stopped = new Promise((resolve, reject) => {
    onabort = () => reject(signal.reason)
  })
  stopped.catch(() => {})
  signal?.addEventListener('abort', onabort, { once: true })
  let done = false
  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason
      const step = await Promise.race([reader ? reader.read() : iterator.next(), stopped])
      if (step.done) {
        done = true
        return
      }
      if (step.value?.byteLength) yield step.value
    }
  } finally {
    signal?.removeEventListener('abort', onabort)
    if (!done) {
      if (reader) reader.cancel(signal?.reason).catch(() => {})
      else iterator.return?.()?.catch?.(() => {})
    }
  }
}

async function hashFile (file, size, signal) {
  const hash = createHash('sha256')
  const fh = await fsp.open(file, 'r')
  const buf = b4a.alloc(4 * MiB)
  try {
    let position = 0
    while (position < size) {
      if (signal?.aborted) return ''
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.byteLength, size - position), position)
      if (bytesRead <= 0) break
      hash.update(buf.subarray(0, bytesRead))
      position += bytesRead
    }
    if (position !== size) return ''
  } finally {
    await fh.close()
  }
  return hash.digest('hex')
}

function sizeIs (file, bytes) {
  try {
    return statSync(file).size === bytes
  } catch {
    return false
  }
}

function readdirNames (dir) {
  return existsSync(dir) ? readdirSync(dir) : []
}

// What the mesh learns from a model's header: its layers, context, cache and
// Tied embeddings: a model with no output layer of its own uses its input
// embeddings for it. The SDK counts them twice (on a split the last device
// needs its own copy); on one phone llama.cpp maps the same bytes of the file
// for both, so the phone counts them once (engine.mjs, phonePlan).
function tiedBytes (header) {
  const tensors = Array.isArray(header?.tensors) ? header.tensors : []
  if (tensors.some((tensor) => tensor?.name === 'output.weight')) return 0
  const embed = tensors.find((tensor) => tensor?.name === 'token_embd.weight')
  return Number.isSafeInteger(embed?.bytes) && embed.bytes > 0 ? embed.bytes : 0
}

// parameters, so other devices can plan with it.
function planFields (plan) {
  if (!plan) return {}
  const kv = Array.isArray(plan.kvBytesPerToken) ? plan.kvBytesPerToken.reduce((a, b) => a + b, 0) : 0
  const active = Array.isArray(plan.activeLayerBytes)
    ? Math.round(plan.activeLayerBytes.reduce((a, b) => a + b, 0) + (plan.outputBytes || 0))
    : null
  return {
    arch: plan.arch,
    layers: plan.blockCount,
    ctx: plan.contextLength ?? null,
    kv: Math.ceil(kv),
    params: plan.parameters,
    ...(active ? { active } : {})
  }
}

// An entry as the index keeps it, rebuilt from the list for the parts that
// matter: the file and its size are always the list's.
function cleanEntry (raw, model, found = false) {
  const int = (value) => (Number.isSafeInteger(value) && value > 0 ? value : undefined)
  const entry = {
    id: model.id,
    name: model.name,
    quant: model.quant,
    file: model.file,
    bytes: model.bytes,
    addedAt: int(raw?.addedAt) || 0
  }
  // Found on Hugging Face rather than on the list: where from.
  if (found) entry.repo = model.repo
  if (typeof raw?.arch === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(raw.arch)) entry.arch = raw.arch
  for (const key of ['layers', 'ctx', 'kv', 'params', 'active']) {
    const value = int(raw?.[key])
    if (value) entry[key] = value
  }
  return entry
}

function sleep (ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const onabort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onabort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onabort, { once: true })
  })
}
