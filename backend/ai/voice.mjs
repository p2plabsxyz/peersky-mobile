import { EventEmitter } from 'events'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, promises as fsp, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import b4a from 'b4a'
import { aiError } from './chat.mjs'

// The voice models AI Chat's voice mode uses on this phone, downloaded from
// Settings > Local AI: speech to text (OpenAI Whisper as whisper.cpp files,
// run by whisper.rn in the app) and a voice to speak answers with
// (Supertonic 3, run by sherpa-onnx in the app). Voice detection (Silero)
// ships with the app and needs no download. Each file has one address at a
// fixed revision, its size and its SHA-256, as PeerSky Desktop pins them
// (src/llm/voice/catalog.js); a file that does not match is thrown away.
// Nothing is fetched until the person asks. Each pack is a folder under dir
// named by its id, with a .done.json once every file is in and checked.

export const HF_ENDPOINT = 'https://huggingface.co'
const WHISPER = { repo: 'ggerganov/whisper.cpp', revision: '5359861c739e955e79d9a303bcbc70fb988958b1' }
const SUPERTONIC = { repo: 'csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11', revision: 'cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4' }
const MiB = 1024 * 1024
const FLUSH_BYTES = 4 * MiB
const SPACE_MARGIN = 200 * MiB
const IDLE_MS = 60 * 1000
const RETRIES = 3
const RETRY_DELAY_MS = 1000
const PROGRESS_MS = 250
const DONE = '.done.json'

export const VOICE_PACKS = Object.freeze({
  'whisper-base': Object.freeze({
    kind: 'stt',
    name: 'Whisper base',
    license: 'MIT',
    licenseUrl: 'https://github.com/openai/whisper/blob/main/LICENSE',
    model: 'ggml-base-q5_1.bin',
    files: Object.freeze([
      { name: 'ggml-base-q5_1.bin', ...WHISPER, bytes: 59707625, sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898' }
    ])
  }),
  'whisper-small': Object.freeze({
    kind: 'stt',
    name: 'Whisper small',
    license: 'MIT',
    licenseUrl: 'https://github.com/openai/whisper/blob/main/LICENSE',
    model: 'ggml-small-q5_1.bin',
    files: Object.freeze([
      { name: 'ggml-small-q5_1.bin', ...WHISPER, bytes: 190085487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb' }
    ])
  }),
  'supertonic-3': Object.freeze({
    kind: 'tts',
    name: 'Supertonic 3',
    license: 'OpenRAIL-M',
    licenseUrl: 'https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE',
    files: Object.freeze([
      { name: 'duration_predictor.int8.onnx', ...SUPERTONIC, bytes: 3700147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
      { name: 'text_encoder.int8.onnx', ...SUPERTONIC, bytes: 36416150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
      { name: 'vector_estimator.int8.onnx', ...SUPERTONIC, bytes: 78400833, sha256: '20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd' },
      { name: 'vocoder.int8.onnx', ...SUPERTONIC, bytes: 25991073, sha256: 'e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152' },
      { name: 'tts.json', ...SUPERTONIC, bytes: 8253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
      { name: 'unicode_indexer.bin', ...SUPERTONIC, bytes: 262144, sha256: '8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30' },
      { name: 'voice.bin', ...SUPERTONIC, bytes: 517168, sha256: '67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8' }
    ])
  })
})

export function isVoicePack (id) {
  return typeof id === 'string' && Object.hasOwn(VOICE_PACKS, id)
}

export function voicePackBytes (id) {
  return isVoicePack(id) ? VOICE_PACKS[id].files.reduce((sum, file) => sum + file.bytes, 0) : 0
}

export function voiceFileUrl (file, endpoint = HF_ENDPOINT) {
  return `${endpoint}/${file.repo}/resolve/${file.revision}/${encodeURIComponent(file.name)}`
}

/**
 * The voice packs on this phone, under dir (Documents/ai-voice). fetch: the
 * fetch to use (bare-fetch on the phone). statfs: free space.
 */
export class VoiceStore extends EventEmitter {
  constructor ({
    dir,
    fetch = null,
    statfs = (path) => fsp.statfs(path),
    packs = VOICE_PACKS,
    endpoint = HF_ENDPOINT,
    retries = RETRIES,
    retryDelayMs = RETRY_DELAY_MS,
    idleMs = IDLE_MS,
    now = Date.now,
    logger = console
  } = {}) {
    super()
    if (typeof dir !== 'string' || !dir) throw new TypeError('The voice store needs a folder')
    this.dir = dir
    this.fetch = fetch
    this.statfs = statfs
    this.packs = packs
    this.endpoint = endpoint.replace(/\/+$/, '')
    this.retries = retries
    this.retryDelayMs = retryDelayMs
    this.idleMs = idleMs
    this.now = now
    this.logger = logger
    this.jobs = new Map()
    this.failures = new Map()
    this.closed = false
    this._progressAt = 0
  }

  folder (id) {
    return join(this.dir, id)
  }

  installed (id) {
    if (!Object.hasOwn(this.packs, id)) return false
    try {
      const done = JSON.parse(readFileSync(join(this.folder(id), DONE), 'utf8'))
      return this.packs[id].files.every((file) => done?.files?.[file.name] === file.sha256 && sizeIs(join(this.folder(id), file.name), file.bytes))
    } catch {
      return false
    }
  }

  /** Each pack: what it is, its size and license, and whether it is here or on its way. */
  list () {
    return Object.entries(this.packs).map(([id, pack]) => {
      const job = this.jobs.get(id)
      const bytes = pack.files.reduce((sum, file) => sum + file.bytes, 0)
      return {
        id,
        kind: pack.kind,
        name: pack.name,
        bytes,
        license: pack.license,
        licenseUrl: pack.licenseUrl,
        installed: !job && this.installed(id),
        download: job
          ? { state: job.state, received: job.received, total: bytes }
          : this.failures.has(id) ? { state: 'failed', received: 0, total: bytes, error: this.failures.get(id) } : null
      }
    })
  }

  download (id) {
    if (!Object.hasOwn(this.packs, id)) throw aiError('ERR_NOT_FOUND', 'That is not a voice model PeerSky has')
    if (this.closed) throw aiError('ERR_CLOSED', 'The voice store closed')
    if (this.jobs.has(id)) return this.jobs.get(id).promise
    if (this.installed(id)) return Promise.resolve()
    const job = { id, state: 'downloading', received: 0, controller: new AbortController(), promise: null }
    this.failures.delete(id)
    this.jobs.set(id, job)
    job.promise = this._run(job).finally(() => {
      this.jobs.delete(id)
      this._changed(true)
    })
    job.promise.catch(() => {})
    this._changed(true)
    return job.promise
  }

  cancel (id) {
    const job = this.jobs.get(id)
    if (!job) return false
    job.controller.abort(aiError('ERR_ABORTED', 'The download was stopped'))
    return true
  }

  async remove (id) {
    if (!Object.hasOwn(this.packs, id)) throw aiError('ERR_NOT_FOUND', 'That is not a voice model PeerSky has')
    const job = this.jobs.get(id)
    if (job) {
      this.cancel(id)
      await job.promise.catch(() => {})
    }
    const had = this.installed(id)
    this.failures.delete(id)
    rmSync(this.folder(id), { recursive: true, force: true })
    this._changed(true)
    return had
  }

  async _run (job) {
    const pack = this.packs[job.id]
    const folder = this.folder(job.id)
    try {
      if (!this.fetch) throw aiError('ERR_NO_NETWORK', 'This phone cannot download voice models')
      mkdirSync(folder, { recursive: true })
      rmSync(join(folder, DONE), { force: true })
      const total = pack.files.reduce((sum, file) => sum + file.bytes, 0)
      let before = 0
      const checked = {}
      for (const file of pack.files) {
        const target = join(folder, file.name)
        if (!sizeIs(target, file.bytes) || await hashFile(target, file.bytes, job.controller.signal) !== file.sha256) {
          rmSync(target, { force: true })
          await this._checkSpace(total - before)
          const part = `${target}.part`
          let attempt = 0
          for (;;) {
            try {
              await this._fetchInto(job, file, part, before)
              break
            } catch (error) {
              if (job.controller.signal.aborted) throw stopError(job)
              if (!retryable(error) || attempt >= this.retries) throw error
              attempt++
              await sleep(this.retryDelayMs * 2 ** (attempt - 1), job.controller.signal).catch(() => { throw stopError(job) })
            }
          }
          job.state = 'checking'
          this._changed(true)
          const sha256 = await hashFile(part, file.bytes, job.controller.signal)
          if (job.controller.signal.aborted) throw stopError(job)
          if (sha256 !== file.sha256) {
            rmSync(part, { force: true })
            throw aiError('ERR_CHECKSUM', 'A file that came in is not the one it should be')
          }
          renameSync(part, target)
          job.state = 'downloading'
        }
        checked[file.name] = file.sha256
        before += file.bytes
        job.received = before
        this._changed(true)
      }
      writeFileSync(join(folder, DONE), JSON.stringify({ files: checked, at: this.now() }))
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'ERR_FAILED'
      if (code !== 'ERR_ABORTED' && code !== 'ERR_CLOSED') {
        this.failures.set(job.id, code)
        this.logger.warn('[AI voice] Download failed:', code, error?.message || '')
      }
      throw error
    }
  }

  // One request for the rest of a file, appended to its part.
  async _fetchInto (job, file, part, before) {
    let have = 0
    try {
      have = statSync(part).size
    } catch {}
    if (have > file.bytes) {
      rmSync(part, { force: true })
      have = 0
    }
    job.received = before + have
    if (have === file.bytes) return
    const url = voiceFileUrl(file, this.endpoint)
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
      if (res.url && /^http:/i.test(res.url)) throw aiError('ERR_INSECURE', 'The download was sent to an address that is not secure')
      if (res.status === 416) {
        rmSync(part, { force: true })
        throw aiError('ERR_RESTART', 'The part did not match the file')
      }
      if (res.status !== 200 && res.status !== 206) {
        throw aiError(res.status === 429 || res.status >= 500 ? 'ERR_NETWORK' : 'ERR_HTTP', `Hugging Face answered ${res.status}`)
      }
      let position = res.status === 206 ? have : 0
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
        for await (const chunk of bodyChunks(res)) {
          // A stop lands between two pieces: a body already coming is not
          // always cut off by the signal alone.
          if (request.signal.aborted) throw stopError(job)
          watch()
          const bytes = b4a.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
          if (position + pendingBytes + bytes.byteLength > file.bytes) throw aiError('ERR_SIZE', 'A file is larger than it should be')
          pending.push(bytes)
          pendingBytes += bytes.byteLength
          job.received = before + position + pendingBytes
          if (pendingBytes >= FLUSH_BYTES) await flush()
          this._changed()
        }
        await flush()
      } catch (error) {
        if (error?.code !== 'ERR_SIZE') await flush().catch(() => {})
        throw error
      }
      if (position === file.bytes) await fh.sync()
      if (position < file.bytes) throw aiError('ERR_NETWORK', 'The download ended early')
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
      throw aiError('ERR_NO_SPACE', 'There is not enough free space on this phone for the voice model')
    }
  }

  _changed (now = false) {
    const time = this.now()
    if (!now && time - this._progressAt < PROGRESS_MS) return
    this._progressAt = time
    this.emit('change')
  }

  async close () {
    this.closed = true
    const running = [...this.jobs.values()]
    for (const job of running) job.controller.abort(aiError('ERR_CLOSED', 'The voice store closed'))
    await Promise.allSettled(running.map((job) => job.promise))
  }
}

function stopError (job) {
  const reason = job.controller.signal.reason
  return reason instanceof Error ? reason : aiError('ERR_ABORTED', 'The download was stopped')
}

const OWN_CODES = new Set(['ERR_SIZE', 'ERR_CHECKSUM', 'ERR_HTTP', 'ERR_NETWORK', 'ERR_TIMEOUT', 'ERR_RESTART', 'ERR_INSECURE', 'ERR_NO_SPACE', 'ERR_ABORTED', 'ERR_CLOSED', 'ERR_NO_NETWORK'])

function downloadError (error) {
  if (OWN_CODES.has(error?.code)) return error
  if (error?.code === 'ENOSPC') return aiError('ERR_NO_SPACE', 'The phone is full; the download stopped and goes on from here')
  return aiError('ERR_NETWORK', typeof error?.message === 'string' && error.message ? error.message : 'The download broke off')
}

function retryable (error) {
  return ['ERR_NETWORK', 'ERR_TIMEOUT', 'ERR_RESTART'].includes(error?.code)
}

async function * bodyChunks (res) {
  const body = res.body
  if (!body) return
  if (typeof body.getReader === 'function') {
    const reader = body.getReader()
    let done = false
    try {
      for (;;) {
        const step = await reader.read()
        if (step.done) {
          done = true
          return
        }
        if (step.value?.byteLength) yield step.value
      }
    } finally {
      if (!done) await reader.cancel().catch(() => {})
    }
  }
  for await (const chunk of body) if (chunk?.byteLength) yield chunk
}

async function hashFile (file, size, signal) {
  if (!existsSync(file)) return ''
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

function sleep (ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onabort)
      resolve()
    }, ms)
    const onabort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal?.addEventListener('abort', onabort, { once: true })
  })
}
