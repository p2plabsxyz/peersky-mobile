import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import { createP2pmdAIJobs, MAX_P2PMD_AI_JOBS, P2PMD_AI_JOB_KEEP_MS } from '../../app/ai/p2pmd-ai-jobs.mjs'
import { createP2pmdAiText } from '../../backend/p2pmd/ai-text.mjs'

// A Local AI run in P2PMD went with the note's page: open Settings or
// reload in the middle and the answer was gone, with nothing in the note. The
// app keeps the run now; the page follows it when it is back, and puts a
// finished one into the note once.

const NOTE = 'hs://s000' + 'a'.repeat(64)
const OTHER = 'hs://s000' + 'b'.repeat(64)

// A model that writes the pieces it is given, one read at a time.
function fakeModel ({ pieces = ['# Invoice', '\n\n| Item | Cost |'], fail = null } = {}) {
  const streams = new Map()
  const calls = { start: 0, cancel: [] }
  let id = 0
  return {
    calls,
    streams,
    start: async () => {
      calls.start++
      const streamId = `s${++id}`
      streams.set(streamId, { left: [...pieces], cancelled: false, gate: null })
      return { ok: true, streamId }
    },
    read: async (streamId, from) => {
      const stream = streams.get(streamId)
      if (stream.gate) await stream.gate
      await new Promise((resolve) => setTimeout(resolve, 1))
      if (stream.cancelled) return { ok: true, text: '', next: from, done: true }
      if (fail && stream.left.length === 1) return { ok: true, text: '', next: from, done: true, error: fail }
      const text = stream.left.shift() || ''
      return { ok: true, text, reasoning: '', next: from + text.length, done: stream.left.length === 0 }
    },
    cancel: async (streamId) => {
      calls.cancel.push(streamId)
      streams.get(streamId).cancelled = true
    }
  }
}

const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 2))
  assert.ok(check(), 'never happened')
}

describe('Local AI in P2PMD, run by the app', () => {
  test('goes on with no page reading it, and the page that comes back gets all of it', async () => {
    const model = fakeModel()
    const jobs = createP2pmdAIJobs(model)
    const started = await jobs.begin(NOTE, { prompt: 'create an invoice template', meta: { mode: 'new', sourceHash: '0:811c9dc5' } }, { messages: [] })
    assert.equal(started.ok, true)
    // Nobody reads: the page went to Settings.
    await until(() => jobs.get(NOTE).state === 'done')
    const back = jobs.get(NOTE)
    assert.equal(back.text, '# Invoice\n\n| Item | Cost |')
    assert.equal(back.prompt, 'create an invoice template')
    assert.deepEqual(back.meta, { mode: 'new', sourceHash: '0:811c9dc5' })
    assert.equal(model.calls.start, 1)
  })

  test('a page that comes back while it runs follows it from where it got to', async () => {
    const model = fakeModel({ pieces: ['one ', 'two ', 'three'] })
    const jobs = createP2pmdAIJobs(model)
    const { job } = await jobs.begin(NOTE, { prompt: 'p', meta: {} }, {})
    let text = ''
    let state = 'running'
    while (state === 'running' || state === 'starting') {
      const read = await jobs.follow(NOTE, job.id, text.length, 50)
      text += read.text
      state = read.state
    }
    assert.equal(text, 'one two three')
    assert.deepEqual(await jobs.follow(NOTE, 'someoneelse0', 0), { gone: true })
  })

  test('goes in once: the first page to claim it puts it in, a later one sees whether it did', async () => {
    const jobs = createP2pmdAIJobs(fakeModel())
    const { job } = await jobs.begin(NOTE, { prompt: 'p', meta: {} }, {})
    assert.deepEqual(jobs.claim(NOTE, job.id, '5:abc'), { first: false, running: true })
    await until(() => jobs.get(NOTE).state === 'done')
    assert.deepEqual(jobs.claim(NOTE, job.id, '25:1f2e3d4c'), { first: true })
    // A reload before the note had it: the claim says what the note was to be.
    assert.deepEqual(jobs.claim(NOTE, job.id, '25:1f2e3d4c'), { first: false, claim: { state: 'applying', resultHash: '25:1f2e3d4c' } })
    assert.equal(jobs.settle(NOTE, job.id), true)
    assert.equal(jobs.get(NOTE), null)
    assert.deepEqual(jobs.claim(NOTE, job.id, '25:1f2e3d4c'), { first: false, gone: true })
  })

  test('Stop ends it at once and keeps what it wrote, also before the stream was open', async () => {
    const model = fakeModel({ pieces: ['a', 'b', 'c', 'd'] })
    const jobs = createP2pmdAIJobs(model)
    const { job } = await jobs.begin(NOTE, { prompt: 'p', meta: {} }, {})
    await until(() => jobs.get(NOTE).text.length >= 1)
    const stopped = jobs.stop(NOTE, job.id)
    assert.equal(stopped.state, 'stopped')
    assert.equal(stopped.reason, 'stop')
    assert.deepEqual(model.calls.cancel, ['s1'])
    const kept = jobs.get(NOTE).text
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(jobs.get(NOTE).text, kept)

    // Stopped while it was still starting: the stream goes as soon as it opens.
    let open
    const slow = createP2pmdAIJobs({ ...model, start: () => new Promise((resolve) => { open = resolve }) })
    const pending = slow.begin(OTHER, { prompt: 'p', meta: {} }, {})
    await until(() => slow.get(OTHER)?.state === 'starting')
    slow.stop(OTHER, slow.get(OTHER).id)
    open({ ok: true, streamId: 's9' })
    model.streams.set('s9', { left: [], cancelled: false })
    assert.equal((await pending).job.state, 'stopped')
    assert.ok(model.calls.cancel.includes('s9'))
  })

  test('one run a note at a time, a note left stops its run, and a failure says why', async () => {
    const model = fakeModel({ pieces: ['a', 'b', 'c', 'd', 'e', 'f'] })
    const jobs = createP2pmdAIJobs(model)
    const first = await jobs.begin(NOTE, { prompt: 'p', meta: {} }, {})
    assert.deepEqual(await jobs.begin(NOTE, { prompt: 'q', meta: {} }, {}), { ok: false, busy: true, error: 'Local AI is still working on this note.' })
    jobs.stopAll('left')
    assert.equal(jobs.get(NOTE).state, 'stopped')
    assert.equal(jobs.get(NOTE).reason, 'left')
    assert.equal(jobs.get(NOTE).id, first.job.id)

    // A stream that stops answering is let go of after three tries.
    const gone = fakeModel()
    const silent = createP2pmdAIJobs({ ...gone, read: async () => { throw new Error('Native bridge request timed out') } })
    await silent.begin(OTHER, { prompt: 'p', meta: {} }, {})
    await until(() => silent.get(OTHER).state === 'error')
    // What the call threw is its own text, not words for a person: the
    // panel says something went wrong, never "Native bridge request timed out".
    assert.equal(silent.get(OTHER).error, 'Something went wrong')
    assert.deepEqual(gone.calls.cancel, ['s1'])
    const broken = createP2pmdAIJobs({ ...fakeModel(), start: async () => { throw new Error('RPC 91 failed: ECONNRESET at backend.ts:204') } })
    assert.deepEqual(await broken.begin(OTHER + '2', { prompt: 'p', meta: {} }, {}), { ok: false, error: 'Something went wrong', settings: false })

    const failing = createP2pmdAIJobs(fakeModel({ fail: 'The model stopped while it was writing.' }))
    await failing.begin(NOTE, { prompt: 'p', meta: {} }, {})
    await until(() => failing.get(NOTE).state === 'error')
    assert.equal(failing.get(NOTE).error, 'The model stopped while it was writing.')

    const refused = createP2pmdAIJobs({ ...model, start: async () => ({ ok: false, error: 'No models yet', settings: true }) })
    assert.deepEqual(await refused.begin(NOTE, { prompt: 'p', meta: {} }, {}), { ok: false, error: 'No models yet', settings: true })
    assert.equal(refused.get(NOTE), null)
  })

  test('takes only a note, a prompt and meta of a bounded size, and forgets old runs', async () => {
    let clock = 0
    const jobs = createP2pmdAIJobs({ ...fakeModel(), now: () => clock })
    assert.equal((await jobs.begin('', { prompt: 'p', meta: {} }, {})).ok, false)
    assert.equal((await jobs.begin(NOTE, { prompt: ' ', meta: {} }, {})).ok, false)
    assert.equal((await jobs.begin(NOTE, { prompt: 'p', meta: { part: 'x'.repeat(500000) } }, {})).ok, false)
    assert.equal((await jobs.begin(NOTE, { prompt: 'p', meta: [] }, {})).ok, false)
    for (let i = 0; i <= MAX_P2PMD_AI_JOBS; i++) {
      await jobs.begin(`hs://s000${i}`, { prompt: 'p', meta: {} }, {})
      await until(() => jobs.get(`hs://s000${i}`)?.state === 'done')
      clock++
    }
    await jobs.begin(NOTE, { prompt: 'p', meta: {} }, {})
    assert.equal(jobs.get('hs://s0000'), null)
    clock += P2PMD_AI_JOB_KEEP_MS + 10
    assert.equal(jobs.get(`hs://s000${MAX_P2PMD_AI_JOBS}`), null)
  })
})

describe('the note page with a run the app keeps', () => {
  test('hashes the note the same way every time, to tell what it holds', () => {
    const ai = createP2pmdAiText()
    assert.equal(ai.noteHash(''), '0:811c9dc5')
    assert.equal(ai.noteHash('# Invoice'), ai.noteHash('# Invoice'))
    assert.notEqual(ai.noteHash('# Invoice'), ai.noteHash('# Invoicf'))
    assert.match(ai.noteHash('x'.repeat(100)), /^100:[0-9a-f]{1,8}$/)
  })

  test('follows the app\'s run, and takes a finished one up when it loads', async () => {
    const server = await readFile(new URL('../../backend/p2pmd/server.mjs', import.meta.url), 'utf8')
    // The answer is read by the app, never by the page itself.
    assert.doesNotMatch(server, /callNativeBridge\('ai-read', \{ streamId/)
    assert.doesNotMatch(server, /sessionStorage\.setItem\(AI_PARTIAL_KEY/)
    assert.match(server, /callNativeBridge\('ai-read', \{ jobId: job\.id, from: job\.text\.length \}\)/)
    // As the note loads, a run going on shows again, and a finished one goes in.
    assert.match(server, /await initializeYjs\(\)\n\s+connectEvents\(\)\n\s+resumeAiJob\(\)/)
    const finish = server.slice(server.indexOf('async function finishAiJob('), server.indexOf('function stopAi('))
    assert.match(finish, /callNativeBridge\('ai-claim', \{ jobId: job\.id, resultHash \}\)/)
    assert.match(finish, /callNativeBridge\('ai-settle', \{ jobId: job\.id \}\)/)
    // Settled only once the room has the change, so a reload cannot lose it.
    assert.match(finish, /await aiNoteSynced\(\)/)
    const p2pmd = await readFile(new URL('../../app/ai/p2pmd-ai.ts', import.meta.url), 'utf8')
    assert.match(p2pmd, /case 'ai-job':/)
    assert.match(p2pmd, /case 'ai-claim':/)
    const index = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    assert.match(index, /if \(p2pmdEditorHtml\) return\n\s+stopP2pmdAIJobs\(\)/)
  })
})
