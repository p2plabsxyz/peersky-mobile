import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { createImageJobs, imageModelsOf } from '../../backend/ai/media.mjs'
import { cleanChatMessages, hasPictures, MAX_PICTURE_CHAT_BYTES } from '../../backend/ai/parts.mjs'
import { VOICE_PACKS, VoiceStore, voiceFileUrl, voicePackBytes } from '../../backend/ai/voice.mjs'

const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

// Two small files standing in for a voice pack, and a fetch that serves them.
function fakePack () {
  const one = Buffer.from('first file of the pack')
  const two = Buffer.from('second, longer file of the pack')
  const files = [
    { name: 'a.bin', repo: 'example/voice', revision: '0'.repeat(40), bytes: one.length, sha256: sha(one) },
    { name: 'b.bin', repo: 'example/voice', revision: '0'.repeat(40), bytes: two.length, sha256: sha(two) }
  ]
  return { packs: { test: { kind: 'tts', name: 'Test voice', license: 'MIT', licenseUrl: 'https://example.com/license', files } }, bodies: { 'a.bin': one, 'b.bin': two } }
}

function fakeFetch (bodies, { corrupt = '' } = {}) {
  const asked = []
  const fetch = async (url, { headers = {} } = {}) => {
    asked.push({ url, range: headers.range || '' })
    const name = decodeURIComponent(url.split('/').pop())
    let body = bodies[name]
    if (name === corrupt) body = Buffer.from('x'.repeat(body.length))
    const from = headers.range ? Number(/bytes=(\d+)-/.exec(headers.range)[1]) : 0
    const part = body.subarray(from)
    return {
      status: from > 0 ? 206 : 200,
      url,
      body: (async function * () { yield new Uint8Array(part) })()
    }
  }
  return { fetch, asked }
}

// A PNG's signature and header, of that size.
function png (width = 512, height = 512) {
  const out = new Uint8Array(64)
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(out.buffer).setUint32(16, width)
  new DataView(out.buffer).setUint32(20, height)
  return out
}

describe('voice models on the phone', () => {
  test('pins every file by revision, size and SHA-256, at Hugging Face', () => {
    for (const [id, pack] of Object.entries(VOICE_PACKS)) {
      for (const file of pack.files) {
        assert.match(file.revision, /^[0-9a-f]{40}$/, id)
        assert.match(file.sha256, /^[0-9a-f]{64}$/, id)
        assert.ok(file.bytes > 0, id)
        assert.match(voiceFileUrl(file), /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\//)
      }
    }
    assert.equal(VOICE_PACKS['supertonic-3'].license, 'OpenRAIL-M')
    assert.equal(voicePackBytes('whisper-base'), 59707625)
    // Silero ships with the app, so it is never downloaded.
    assert.equal(Object.values(VOICE_PACKS).some((pack) => pack.files.some((file) => /silero/.test(file.name))), false)
  })

  test('downloads a pack file by file, checks each one, and says it is in', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peersky-voice-'))
    try {
      const { packs, bodies } = fakePack()
      const { fetch } = fakeFetch(bodies)
      const store = new VoiceStore({ dir, fetch, packs, statfs: async () => ({ bavail: 1e9, bsize: 4096 }), logger: { warn () {} } })
      assert.equal(store.list()[0].installed, false)
      await store.download('test')
      assert.equal(store.installed('test'), true)
      assert.equal(store.list()[0].installed, true)
      assert.equal(readFileSync(join(dir, 'test', 'b.bin'), 'utf8'), 'second, longer file of the pack')
      assert.equal(await store.remove('test'), true)
      assert.equal(existsSync(join(dir, 'test')), false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('throws away a file that is not the one it should be, and goes on from a part', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peersky-voice-'))
    try {
      const { packs, bodies } = fakePack()
      const bad = fakeFetch(bodies, { corrupt: 'b.bin' })
      const store = new VoiceStore({ dir, fetch: bad.fetch, packs, retries: 0, statfs: async () => ({ bavail: 1e9, bsize: 4096 }), logger: { warn () {} } })
      await assert.rejects(store.download('test'), { code: 'ERR_CHECKSUM' })
      assert.equal(store.installed('test'), false)
      assert.equal(store.list()[0].download.error, 'ERR_CHECKSUM')
      // A part left by a broken connection is asked for from where it ended.
      writeFileSync(join(dir, 'test', 'b.bin.part'), bodies['b.bin'].subarray(0, 10))
      const good = fakeFetch(bodies)
      const again = new VoiceStore({ dir, fetch: good.fetch, packs, statfs: async () => ({ bavail: 1e9, bsize: 4096 }), logger: { warn () {} } })
      await again.download('test')
      assert.equal(again.installed('test'), true)
      assert.ok(good.asked.some((request) => request.range === 'bytes=10-'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('Cancel stops a file that is already coming, between two pieces', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peersky-voice-'))
    try {
      const { packs, bodies } = fakePack()
      let served = 0
      let release = null
      const held = () => release !== null
      // A body that pays no attention to the signal, as a download under way does.
      const fetch = async (url) => ({
        status: 200,
        url,
        body: (async function * () {
          const body = bodies[decodeURIComponent(url.split('/').pop())]
          for (let at = 0; at < body.length; at += 4) {
            served++
            yield new Uint8Array(body.subarray(at, at + 4))
            if (served === 2) await new Promise((resolve) => { release = resolve })
          }
        })()
      })
      const store = new VoiceStore({ dir, fetch, packs, retries: 0, statfs: async () => ({ bavail: 1e9, bsize: 4096 }), logger: { warn () {} } })
      const download = store.download('test')
      for (let i = 0; i < 1000 && !held(); i++) await new Promise((resolve) => setImmediate(resolve))
      assert.equal(store.cancel('test'), true)
      release()
      await assert.rejects(download, { code: 'ERR_ABORTED' })
      // No more of the body was taken after the stop.
      assert.ok(served <= 3, String(served))
      assert.equal(store.list()[0].download, null)
      assert.equal(store.installed('test'), false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('Cancel stops a file whose body has stalled, as bare-fetch\'s does', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peersky-voice-'))
    try {
      const { packs } = fakePack()
      let reading = false
      const isReading = () => reading
      // A stream that sends a little, then nothing: once it is read, the
      // signal no longer reaches it, as with bare-fetch on the phone.
      const fetch = async (url) => ({
        status: 200,
        url,
        body: new ReadableStream({
          start (controller) { controller.enqueue(new Uint8Array(4)) },
          pull () {
            reading = true
            return new Promise(() => {})
          }
        })
      })
      const store = new VoiceStore({ dir, fetch, packs, retries: 0, statfs: async () => ({ bavail: 1e9, bsize: 4096 }), logger: { warn () {} } })
      const download = store.download('test')
      for (let i = 0; i < 1000 && !isReading(); i++) await new Promise((resolve) => setImmediate(resolve))
      assert.equal(store.cancel('test'), true)
      let timer = null
      const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('the stop was not heard')), 2000) })
      try {
        await Promise.race([assert.rejects(download, { code: 'ERR_ABORTED' }), late])
      } finally {
        clearTimeout(timer)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('says so when the phone is too full', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peersky-voice-'))
    try {
      const { packs, bodies } = fakePack()
      const store = new VoiceStore({ dir, fetch: fakeFetch(bodies).fetch, packs, statfs: async () => ({ bavail: 1, bsize: 4096 }), logger: { warn () {} } })
      await assert.rejects(store.download('test'), { code: 'ERR_NO_SPACE' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('pictures from the person\'s desktops', () => {
  test('none of the devices makes pictures: no route, and nothing is asked', () => {
    const jobs = createImageJobs({ logger: { warn () {} } })
    assert.throws(() => jobs.start({ mesh: { imageModels: () => [], image () { throw new Error('asked') } }, prompt: 'a cat' }), { code: 'ERR_NO_ROUTE', cause: 'no-images' })
  })

  test('a picture comes with its steps, from the device that made it, as a checked PNG', async () => {
    const jobs = createImageJobs({ logger: { warn () {} } })
    let asked = null
    const mesh = {
      imageModels: () => [{ id: 'sdxs-512', name: 'SDXS 512', peers: [{ id: 'a', name: 'Studio' }] }],
      async * image (request) {
        asked = request
        yield { route: { mode: 'image', executorName: 'Studio', local: false } }
        yield { progress: { phase: 'steps', step: 1, steps: 2 } }
        return { png: png(), width: 512, height: 512, model: 'sdxs-512', ms: 2100, seed: 7 }
      }
    }
    const { jobId, models, prompt } = jobs.start({ mesh, prompt: '  a cat   in the snow ' })
    assert.deepEqual(models.map((model) => model.name), ['SDXS 512'])
    // The words it draws go back, for the app to show and keep it with.
    assert.equal(prompt, 'a cat in the snow')
    let reply = await jobs.read({ jobId, version: 0, waitMs: 1000 })
    while (!reply.done) reply = await jobs.read({ jobId, version: reply.version, waitMs: 1000 })
    assert.deepEqual(asked, { prompt: 'a cat in the snow' })
    assert.equal(reply.device, 'Studio')
    assert.equal(reply.picture.model, 'SDXS 512')
    assert.equal(reply.picture.width, 512)
    assert.equal(Buffer.from(reply.picture.png, 'base64')[1], 0x50)
  })

  test('Stop reaches the device making it, and what is not a PNG is never handed on', async () => {
    const jobs = createImageJobs({ logger: { warn () {} } })
    let signal = null
    const slow = {
      imageModels: () => [{ id: 'm', name: 'M' }],
      async * image (request, options) {
        signal = options.signal
        yield { progress: { phase: 'load' } }
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
        throw Object.assign(new Error('Stopped'), { code: 'ERR_ABORTED' })
      }
    }
    const { jobId } = jobs.start({ mesh: slow, prompt: 'a boat' })
    await jobs.read({ jobId, version: 0, waitMs: 1000 })
    assert.deepEqual(jobs.cancel({ jobId }), { found: true })
    assert.equal(signal.aborted, true)

    const liar = { imageModels: () => [{ id: 'm', name: 'M' }], async * image () { return { png: new Uint8Array(64), width: 1, height: 1 } } }
    const second = jobs.start({ mesh: liar, prompt: 'a boat' })
    let reply = await jobs.read({ jobId: second.jobId, version: 0, waitMs: 1000 })
    while (!reply.done) reply = await jobs.read({ jobId: second.jobId, version: reply.version, waitMs: 1000 })
    assert.equal(reply.error.code, 'ERR_BAD_OUTPUT')
    assert.equal(reply.picture, undefined)
    // A PNG that is not the size it says, or says it is huge, neither.
    for (const sent of [{ png: png(512, 512), width: 256, height: 256 }, { png: png(16384, 16384) }, { png: new Uint8Array(5 * 1024 * 1024) }]) {
      const odd = jobs.start({ mesh: { imageModels: () => [{ id: 'm', name: 'M' }], async * image () { return sent } }, prompt: 'a boat' })
      let got = await jobs.read({ jobId: odd.jobId, version: 0, waitMs: 1000 })
      while (!got.done) got = await jobs.read({ jobId: odd.jobId, version: got.version, waitMs: 1000 })
      assert.equal(got.error?.code, 'ERR_BAD_OUTPUT')
    }
  })

  test('lists only picture models, held to short names', () => {
    assert.deepEqual(imageModelsOf({ imageModels: () => [{ id: 'sdxs-512', name: 'SDXS 512', local: false, peers: [{ name: 'Studio' }] }] }), [
      { id: 'sdxs-512', name: 'SDXS 512', local: false, devices: ['Studio'] }
    ])
    assert.deepEqual(imageModelsOf({}), [])
  })
})

describe('questions with pictures', () => {
  const picture = 'data:image/jpeg;base64,' + Buffer.from('jpeg').toString('base64')

  test('a chat of text is held as before, and one with pictures as parts', () => {
    assert.deepEqual(cleanChatMessages([{ role: 'user', content: 'hi' }]), [{ role: 'user', content: 'hi' }])
    const clean = cleanChatMessages([{ role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: picture } }] }])
    assert.equal(hasPictures(clean), true)
    assert.deepEqual(clean[0].content[1], { type: 'image_url', image_url: { url: picture } })
  })

  test('only JPEG and PNG, only in a question, and no bigger than a request to another device', () => {
    assert.throws(() => cleanChatMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] }]), { code: 'ERR_BAD_REQUEST' })
    assert.throws(() => cleanChatMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/svg+xml;base64,PHN2Zz4=' } }] }]), { code: 'ERR_BAD_REQUEST' })
    assert.throws(() => cleanChatMessages([{ role: 'assistant', content: [{ type: 'image_url', image_url: { url: picture } }] }]), { code: 'ERR_BAD_REQUEST' })
    const huge = 'data:image/jpeg;base64,' + 'A'.repeat(MAX_PICTURE_CHAT_BYTES)
    assert.throws(() => cleanChatMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: huge } }] }]), { code: 'ERR_TOO_LARGE' })
  })

  test('the mesh client sends a question with pictures straight to a model that reads them', async () => {
    const mesh = await read('backend/ai/mesh.mjs')
    assert.match(mesh, /const sent = cleanChatMessages\(payload\.messages\)/)
    assert.match(mesh, /if \(!pictures && \(payload\.search === true \|\| payload\.autoSearch === true \|\| payload\.make === true\)\)/)
    assert.match(mesh, /if \(pictures\) \{\n\s+pump\(running, stream, noted\(request, note\)\)/)
    // Pictures stop with the mesh, and when PeerSky goes to the background.
    assert.match(mesh, /images\.stopAll\('ERR_CLOSED', 'PeerSky went to the background'\)/)
  })
})
