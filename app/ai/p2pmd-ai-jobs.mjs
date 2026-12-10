// Local AI's runs in P2PMD, kept by the app rather than by the note's
// page. The page goes whenever the note leaves the screen (Settings, the tab
// list, another tab, a reload, iOS taking the view back), and a run used to
// go with it: what the model had written was lost and nothing went into the
// note. Now the app reads each answer to its end, one run for each note, and
// the page, when it is shown again, follows the run still going or takes the
// finished one. A finished run goes into the note once: the page claims it
// before it puts it in, and settles it once the note has it.

// Notes with a run kept at once. A note left stops its run (stopAll), so
// this is only ever reached by runs nobody came back for.
export const MAX_P2PMD_AI_JOBS = 4
// A finished run nobody came back for is kept this long.
export const P2PMD_AI_JOB_KEEP_MS = 24 * 60 * 60 * 1000
export const MAX_P2PMD_AI_TEXT = 200000
export const MAX_P2PMD_AI_META_CHARS = 400000
const MAX_PROMPT_CHARS = 20000
const MAX_NOTE_KEY_CHARS = 512
const JOB_ID = /^[0-9a-z]{8,40}$/
const HASH = /^[0-9]{1,9}:[0-9a-f]{1,8}$/
const MAX_READ_ERRORS = 3

function randomId () {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

function noteKeyOf (value) {
  return typeof value === 'string' && value && value.length <= MAX_NOTE_KEY_CHARS ? value : ''
}

/**
 * The runs, as the app keeps them. `start(body)` opens an answer and gives
 * { ok, streamId } or { ok: false, error, settings }; `read(streamId, from,
 * waitMs)` gives { ok, text, reasoning, next, done, error, settings };
 * `cancel(streamId)` stops one.
 */
export function createP2pmdAIJobs ({ start, read, cancel, now = () => Date.now(), newId = randomId, waitMs = 5000 }) {
  const jobs = new Map()

  function snapshot (job, from = 0) {
    return {
      id: job.id,
      prompt: job.prompt,
      meta: job.meta,
      memoryAt: job.memoryAt,
      state: job.state,
      text: job.text.slice(from),
      next: job.text.length,
      thinking: job.thinking,
      ...(job.reason ? { reason: job.reason } : {}),
      ...(job.error ? { error: job.error, settings: job.settings === true } : {}),
      claim: job.claim ? { ...job.claim } : null
    }
  }

  function running (job) {
    return job.state === 'starting' || job.state === 'running'
  }

  function wake (job) {
    const waiters = [...job.waiters]
    job.waiters.clear()
    for (const resolve of waiters) resolve()
  }

  function end (job, state, extra = {}) {
    if (!running(job)) return
    Object.assign(job, { state, endedAt: now() }, extra)
    wake(job)
  }

  // Runs nobody came back for, oldest first, past the time or the count.
  function prune () {
    const ended = [...jobs.values()].filter((job) => !running(job)).sort((a, b) => a.endedAt - b.endedAt)
    for (const job of ended) {
      if (jobs.size > MAX_P2PMD_AI_JOBS || now() - job.endedAt > P2PMD_AI_JOB_KEEP_MS) jobs.delete(job.noteKey)
    }
  }

  async function pump (job) {
    let errors = 0
    while (job.state === 'running') {
      let reply
      try {
        reply = await read(job.streamId, job.next, waitMs)
      } catch (error) {
        // A call that threw says nothing a person can use: its own text
        // (a timeout's, a bridge's) never reaches the note's panel.
        reply = { ok: false }
      }
      if (job.state !== 'running') return
      if (!reply?.ok) {
        // A read that failed once may work the next time; three in a row is
        // a stream that is gone.
        if (++errors < MAX_READ_ERRORS && !reply?.done) continue
        end(job, 'error', { error: reply?.error || 'Something went wrong', settings: reply?.settings === true })
        // Let go of it, so it holds no answer slot and keeps nothing awake.
        Promise.resolve(cancel(job.streamId)).catch(() => {})
        return
      }
      errors = 0
      if (typeof reply.text === 'string' && reply.text) job.text = (job.text + reply.text).slice(0, MAX_P2PMD_AI_TEXT)
      if (typeof reply.reasoning === 'string' && reply.reasoning) job.thinking = true
      if (Number.isSafeInteger(reply.next) && reply.next >= job.next) job.next = reply.next
      if (reply.error) {
        end(job, 'error', { error: reply.error, settings: reply.settings === true })
        return
      }
      if (reply.done) {
        end(job, 'done')
        return
      }
      wake(job)
    }
  }

  return {
    /** A new run for a note: refused while one is going there. */
    async begin (noteKey, { prompt, meta, memoryAt = '' }, body) {
      const key = noteKeyOf(noteKey)
      if (!key) return { ok: false, error: 'Open a note first.' }
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > MAX_PROMPT_CHARS) return { ok: false, error: 'Type what you want first.' }
      let metaText
      try {
        metaText = JSON.stringify(meta ?? {})
      } catch {
        metaText = ''
      }
      if (!metaText || metaText.length > MAX_P2PMD_AI_META_CHARS || !meta || typeof meta !== 'object' || Array.isArray(meta)) {
        return { ok: false, error: 'This note is too long for Local AI.' }
      }
      const known = jobs.get(key)
      if (known && running(known)) return { ok: false, busy: true, error: 'Local AI is still working on this note.' }
      const job = {
        id: newId(),
        noteKey: key,
        prompt,
        meta: JSON.parse(metaText),
        memoryAt: typeof memoryAt === 'string' ? memoryAt.slice(0, 64) : '',
        state: 'starting',
        streamId: '',
        text: '',
        next: 0,
        thinking: false,
        startedAt: now(),
        endedAt: 0,
        claim: null,
        waiters: new Set()
      }
      jobs.set(key, job)
      prune()
      let reply
      try {
        reply = await start(body)
      } catch (error) {
        // A call that threw says nothing a person can use: its own text
        // (a timeout's, a bridge's) never reaches the note's panel.
        reply = { ok: false }
      }
      if (!reply?.ok || typeof reply.streamId !== 'string') {
        if (jobs.get(key) === job) jobs.delete(key)
        return { ok: false, error: reply?.error || 'Something went wrong', settings: reply?.settings === true }
      }
      job.streamId = reply.streamId
      if (job.state !== 'starting') {
        // Stopped while it was starting.
        Promise.resolve(cancel(job.streamId)).catch(() => {})
        return { ok: true, job: snapshot(job) }
      }
      job.state = 'running'
      pump(job).catch(() => {})
      return { ok: true, job: snapshot(job) }
    },

    /** The note's run, if it has one. */
    get (noteKey) {
      prune()
      const job = jobs.get(noteKeyOf(noteKey))
      return job ? snapshot(job) : null
    },

    /** What came since `from`, waiting a little for more while it runs. */
    async follow (noteKey, id, from, wait = waitMs) {
      const job = jobs.get(noteKeyOf(noteKey))
      if (!job || job.id !== id) return { gone: true }
      const at = Number.isSafeInteger(from) && from >= 0 ? Math.min(from, job.text.length) : 0
      if (running(job) && job.text.length <= at) {
        await new Promise((resolve) => {
          const timer = setTimeout(done, Math.max(0, Math.min(wait, waitMs)))
          function done () {
            clearTimeout(timer)
            job.waiters.delete(done)
            resolve()
          }
          job.waiters.add(done)
        })
      }
      return snapshot(job, at)
    },

    /** Stop pressed, or the note left: what it wrote stays with it. */
    stop (noteKey, id, reason = 'stop') {
      const job = jobs.get(noteKeyOf(noteKey))
      if (!job || (id && job.id !== id)) return null
      if (running(job)) {
        const streamId = job.streamId
        end(job, 'stopped', { reason: reason === 'left' ? 'left' : 'stop' })
        if (streamId) Promise.resolve(cancel(streamId)).catch(() => {})
      }
      return snapshot(job)
    },

    /** Every run still going stops: their note was left. */
    stopAll (reason = 'left') {
      for (const job of jobs.values()) this.stop(job.noteKey, job.id, reason)
    },

    /**
     * The page that will put a finished run into the note. Only the first
     * one to ask gets { first: true }; a later one gets the claim as it was,
     * with the hash of the note it was to make, to see whether it went in.
     */
    claim (noteKey, id, resultHash) {
      const job = jobs.get(noteKeyOf(noteKey))
      if (!job || job.id !== id) return { first: false, gone: true }
      if (running(job)) return { first: false, running: true }
      if (job.claim) return { first: false, claim: { ...job.claim } }
      job.claim = { state: 'applying', resultHash: typeof resultHash === 'string' && HASH.test(resultHash) ? resultHash : '' }
      return { first: true }
    },

    /** Over: in the note, shown, or let go. Nothing of it is kept. */
    settle (noteKey, id) {
      const key = noteKeyOf(noteKey)
      const job = jobs.get(key)
      if (!job || job.id !== id || running(job)) return false
      jobs.delete(key)
      return true
    },

    isJobId (value) {
      return typeof value === 'string' && JOB_ID.test(value)
    }
  }
}
