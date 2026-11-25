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

/**
 * @param {{ load: (pack: string) => Promise<{ transcribe: (path: string, options: object) => { stop: () => Promise<void>, promise: Promise<any> }, release: () => Promise<void> }> }} options
 */
export function createSpeechQueue ({ load }) {
  let context = null
  let contextPack = ''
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

  /**
   * A WAV file of speech as text. language is 'auto' or a Whisper code.
   * A pass over what is said so far that still runs is stopped, so this is
   * written down at once.
   * @returns {Promise<{ text: string, language: string, ms: number }>}
   */
  function transcribe (pack, path, language = 'auto') {
    finals++
    if (live) live.stop().catch(() => {})
    return onQueue(async () => {
      const started = Date.now()
      const ctx = await contextFor(pack)
      let result = await ctx.transcribe(path, { ...FINAL_OPTIONS, language }).promise
      // Stopped by the stop meant for the pass before it: once more.
      if (result?.isAborted) result = await ctx.transcribe(path, { ...FINAL_OPTIONS, language }).promise
      return { ...shape(result), ms: Date.now() - started }
    }).finally(() => { finals-- })
  }

  /**
   * What is said so far, as text, while the person still talks: null when
   * what was said in full is in line, or it stopped this pass to go first.
   * It waits for the model to load, never behind what was said in full.
   * path: the file, or a function that gives the newest one as the pass
   * starts: the phone keeps only the newest few, so one taken before a
   * load could be gone by the time the model is in.
   * @param {string} pack
   * @param {string | (() => string)} path
   * @param {string} [language]
   * @returns {Promise<{ text: string, language: string } | null>}
   */
  function transcribeLive (pack, path, language = 'auto') {
    if (finals > 0) return Promise.resolve(null)
    return onQueue(async () => {
      const ctx = await contextFor(pack)
      if (finals > 0) return null
      const file = typeof path === 'function' ? path() : path
      if (!file) return null
      const job = ctx.transcribe(file, { ...LIVE_OPTIONS, language })
      live = job
      try {
        const result = await job.promise
        return result?.isAborted || finals > 0 ? null : shape(result)
      } finally {
        if (live === job) live = null
      }
    })
  }

  /** Loads the model ahead. Nothing to do when it is loaded and nothing is in line. */
  function warm (pack) {
    if (waiting === 0 && context && contextPack === pack) return
    onQueue(() => contextFor(pack)).catch(() => {})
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
