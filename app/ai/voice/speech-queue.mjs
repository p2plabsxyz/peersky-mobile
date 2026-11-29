// Speech to text on the phone, one job at a time: loading the model,
// writing down what was said in full and what is said so far, and letting
// the model go all wait their turn, so a model let go is never one still
// loading or in use. What was said in full goes first: a pass over what is
// said so far never waits behind it, and one that runs is stopped for it.
// load(pack) gives a whisper.rn context: transcribe(path, options) ->
// { stop, promise }, and release(). No React Native here, so tests run it
// as it is (test/platform/ai-voice.test.mjs).

// What was said in full: as sure as Whisper can be, so it may try again
// at a higher temperature when it is unsure. What is said so far: one
// quick pass in the language heard last, as PeerSky Desktop does it.
// 'auto' runs Whisper's encoder twice, once only to tell the language.
export const FINAL_OPTIONS = Object.freeze({ maxThreads: 4, temperature: 0, translate: false })
export const LIVE_OPTIONS = Object.freeze({ maxThreads: 4, temperature: 0, temperatureInc: 0, translate: false })

// Whisper reads 30 s of audio at a time, and what is shorter is padded
// with silence up to it: a pass over two seconds of speech cost as much as
// one over thirty. Each pass reads only as much as its file holds, and a
// second more (audioCtx, in 20 ms frames, through whisper.rn's patch).
// With whisper small, the phone's own whisper.cpp wrote down clips of 2 to
// 4 s 7 times as fast on a Mac's CPU, the same words or better, and a pass
// over what is said so far took 0.6 s on the iOS simulator, where it took
// 6 s and showed nothing before (test/platform/ai-voice.test.mjs).
export const AUDIO_CTX_MARGIN_MS = 1000
const AUDIO_CTX_STEP = 64
const AUDIO_CTX_MAX = 1500

/** The frames of audio a pass over a file of ms reads; 0 for all 30 s. */
export function audioCtxFor (ms) {
  const length = Number(ms)
  if (!Number.isFinite(length) || length <= 0) return 0
  const frames = Math.ceil((length + AUDIO_CTX_MARGIN_MS) / 20 / AUDIO_CTX_STEP) * AUDIO_CTX_STEP
  return frames >= AUDIO_CTX_MAX ? 0 : frames
}

// A file to give the model after it loads, so its first pass is quick:
// whisper.cpp keeps the size of the pass before for its next one's
// language check, and the GPU's first run is slow. About as long as a
// short question.
export const PRIMER_MS = 3000

/**
 * primer(), optional, gives a short WAV file of silence for the model's
 * first pass after it loads (PRIMER_MS).
 * @param {{ load: (pack: string) => Promise<{ transcribe: (path: string, options: object) => { stop: () => Promise<void>, promise: Promise<any> }, release: () => Promise<void> }>, primer?: (() => Promise<string> | string) | null }} options
 */
export function createSpeechQueue ({ load, primer = null }) {
  let context = null
  let contextPack = ''
  // The loaded model had its first quick pass.
  let primed = false
  let queue = /** @type {Promise<unknown>} */ (Promise.resolve())
  // How many jobs are in line or running.
  let waiting = 0
  // What was said in full, in line or being written down.
  let finals = 0
  // The pass over what is said so far that runs now.
  let live = null

  // Only from a job on the queue.
  async function contextFor (pack) {
    if (context && contextPack === pack) return context
    await letGo()
    context = await load(pack)
    contextPack = pack
    return context
  }

  // Only from a job on the queue.
  async function letGo () {
    const ctx = context
    context = null
    contextPack = ''
    primed = false
    await ctx?.release().catch(() => {})
  }

  /**
   * @template T
   * @param {() => Promise<T>} work
   * @returns {Promise<T>}
   */
  function onQueue (work) {
    waiting++
    const job = queue.then(work).finally(() => { waiting-- })
    queue = job.catch(() => {})
    return job
  }

  const shape = (result) => ({ text: String(result?.result || ''), language: typeof result?.language === 'string' ? result.language : '' })

  // Only from a job on the queue: the model with its first quick pass done.
  async function readyFor (pack) {
    const ctx = await contextFor(pack)
    if (!primed && primer) {
      primed = true
      try {
        const file = await primer()
        if (file) await ctx.transcribe(file, { ...LIVE_OPTIONS, language: 'en', audioCtx: audioCtxFor(PRIMER_MS) }).promise
      } catch {}
    }
    return ctx
  }

  /**
   * A WAV file of speech as text. language is 'auto' or a Whisper code.
   * ms: how long the file is, so only that much is read. A pass over what
   * is said so far that still runs is stopped, so this is written down at
   * once.
   * @returns {Promise<{ text: string, language: string, ms: number }>}
   */
  function transcribe (pack, path, language = 'auto', { ms = 0 } = {}) {
    finals++
    if (live) live.stop().catch(() => {})
    const options = { ...FINAL_OPTIONS, language, ...(audioCtxFor(ms) ? { audioCtx: audioCtxFor(ms) } : {}) }
    return onQueue(async () => {
      const started = Date.now()
      const ctx = await readyFor(pack)
      let result = await ctx.transcribe(path, options).promise
      // Stopped by the stop meant for the pass before it: once more.
      if (result?.isAborted) result = await ctx.transcribe(path, options).promise
      return { ...shape(result), ms: Date.now() - started }
    }).finally(() => { finals-- })
  }

  /**
   * What is said so far, as text, while the person still talks: null when
   * what was said in full is in line, or it stopped this pass to go first.
   * It waits for the model to load, never behind what was said in full.
   * path: the file, or a function that gives the newest one as the pass
   * starts: the phone keeps only the newest few, so one taken before a
   * load could be gone by the time the model is in. Either may come with
   * how long it is ({ path, ms }), so only that much is read.
   * @param {string} pack
   * @param {string | { path: string, ms?: number } | (() => string | { path: string, ms?: number })} path
   * @param {string} [language]
   * @returns {Promise<{ text: string, language: string } | null>}
   */
  function transcribeLive (pack, path, language = 'auto') {
    if (finals > 0) return Promise.resolve(null)
    return onQueue(async () => {
      const ctx = await readyFor(pack)
      if (finals > 0) return null
      const given = typeof path === 'function' ? path() : path
      const file = typeof given === 'string' ? given : given?.path
      if (!file || typeof file !== 'string') return null
      const frames = typeof given === 'object' ? audioCtxFor(given?.ms) : 0
      const job = ctx.transcribe(file, { ...LIVE_OPTIONS, language, ...(frames ? { audioCtx: frames } : {}) })
      live = job
      try {
        const result = await job.promise
        return result?.isAborted || finals > 0 ? null : shape(result)
      } finally {
        if (live === job) live = null
      }
    })
  }

  /** Loads the model ahead, with its first quick pass. Nothing to do when it is loaded and nothing is in line. */
  function warm (pack) {
    if (waiting === 0 && context && contextPack === pack && (primed || !primer)) return
    onQueue(() => readyFor(pack)).catch(() => {})
  }

  /**
   * Lets the model go, after what is already in line.
   * @returns {Promise<void>}
   */
  function release () {
    return onQueue(letGo)
  }

  return { transcribe, transcribeLive, warm, release }
}
