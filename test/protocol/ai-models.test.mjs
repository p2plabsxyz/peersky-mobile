import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import {
  hfModelSpec,
  hfRepoUrl,
  hfSearchUrl,
  isModelFile,
  MAX_PHONE_MODEL_BYTES,
  modelsForBudget,
  phoneModelNeed,
  PhoneModelStore,
  shapeHFRepo,
  shapeHFSearch
} from '../../backend/ai/models.mjs'
import { catalogModel, modelName, modelNames, nameOfModelFile, PHONE_MODELS } from '../../backend/ai/phone-models.mjs'
import * as sdkNames from '@p2plabs/peer-llm/model-name'
import { modelBudget } from '../../backend/ai/engine.mjs'

// The phone's model store against a local server that stands in for Hugging
// Face: a download comes in whole and checked, goes on from where it broke,
// and a file that is not the one listed never becomes a model.

const GiB = 1024 ** 3
const MiB = 1024 ** 2
const CONTENT = Buffer.from('GGUF'.padEnd(256 * 1024, 'x'))
const SHA = createHash('sha256').update(CONTENT).digest('hex')
// A model found with a search of Hugging Face rather than on the list: the
// same file, in a folder of its repo.
const FOUND = Object.freeze({ repo: 'example/Found-GGUF', revision: 'b'.repeat(40), file: 'Q4/Found-Q4_K_M.gguf', bytes: CONTENT.length, sha256: SHA })
const MODEL = Object.freeze({
  id: SHA,
  name: 'Tiny Test',
  quant: 'Q4_K_M',
  repo: 'example/Tiny-GGUF',
  revision: 'a'.repeat(40),
  file: 'Tiny-Q4_K_M.gguf',
  bytes: CONTENT.length,
  minMemory: 0
})

describe('which models a phone is offered', () => {
  it('lists small models with their sizes and checksums, smallest need first', () => {
    assert.deepEqual(PHONE_MODELS.map((model) => model.name), ['Gemma 3 270M', 'SmolLM2 360M', 'Qwen3.5 0.8B', 'Gemma 3 1B', 'Qwen3.5 2B', 'Qwen3.5 4B'])
    for (const model of PHONE_MODELS) {
      assert.match(model.id, /^[0-9a-f]{64}$/)
      assert.match(model.revision, /^[0-9a-f]{40}$/)
      assert.match(model.file, /\.gguf$/)
      assert.ok(model.bytes > 0)
    }
    const needs = PHONE_MODELS.map((model) => model.minMemory)
    assert.deepEqual(needs, [...needs].sort((a, b) => a - b))
    assert.equal(PHONE_MODELS[2].file, 'Qwen3.5-0.8B-Q4_K_M.gguf')
    assert.equal(PHONE_MODELS[2].bytes, 532517120)
    assert.equal(catalogModel(PHONE_MODELS[4].id).name, 'Qwen3.5 2B')
    assert.equal(catalogModel('f'.repeat(64)), null)
  })

  it('recommends the largest Qwen3.5 the memory holds, else the largest that fits', () => {
    const pick = (budget) => modelsForBudget(budget).filter((model) => model.recommended).map((model) => model.name)
    assert.deepEqual(pick(700 * MiB), [])
    assert.deepEqual(pick(800 * MiB), ['Gemma 3 270M'])
    assert.deepEqual(pick(900 * MiB), ['SmolLM2 360M'])
    assert.deepEqual(pick(1 * GiB), ['Qwen3.5 0.8B'])
    // Gemma 3 1B fits too, but Qwen3.5 0.8B answers better.
    assert.deepEqual(pick(1.5 * GiB), ['Qwen3.5 0.8B'])
    assert.deepEqual(pick(2 * GiB), ['Qwen3.5 2B'])
    assert.deepEqual(pick(3.1 * GiB), ['Qwen3.5 2B'])
    assert.deepEqual(pick(3.2 * GiB), ['Qwen3.5 4B'])
    assert.deepEqual(modelsForBudget(1.5 * GiB).map((model) => model.fits), [true, true, true, true, false, false])
    assert.deepEqual(modelsForBudget(NaN).map((model) => model.fits), [false, false, false, false, false, false])
  })

  // An iPhone 13 mini said none of them fit: the plan counted a model as a
  // computer runs it (logits for a batch of 512, 4 chats, the SDK's
  // reserve), 1661 MiB for Qwen3.5 0.8B. Here about what a 4 GB and a 6 GB
  // iPhone say: memory in all, and how much more iOS lets the app take.
  it('offers a 4 GB iPhone Qwen3.5 0.8B, and a 6 GB one Qwen3.5 2B', () => {
    const fourGB = modelBudget({ platform: 'ios-arm64', total: 3.66 * GiB, available: 1.75 * GiB })
    assert.equal(fourGB, 1.25 * GiB)
    assert.deepEqual(modelsForBudget(fourGB).filter((model) => model.fits).map((model) => model.name), ['Gemma 3 270M', 'SmolLM2 360M', 'Qwen3.5 0.8B'])
    assert.deepEqual(modelsForBudget(fourGB).filter((model) => model.recommended).map((model) => model.name), ['Qwen3.5 0.8B'])
    const sixGB = modelBudget({ platform: 'ios-arm64', total: 5.6 * GiB, available: 2.9 * GiB })
    assert.deepEqual(modelsForBudget(sixGB).filter((model) => model.recommended).map((model) => model.name), ['Qwen3.5 2B'])
  })

  // What the mesh needs to plan a run with each one on a phone, read from
  // the files' headers (engine.mjs, phoneNeed). Offered on less, a model
  // downloaded and then never ran: the mesh said there was not enough
  // memory.
  it('offers a model only where the mesh would run it', () => {
    assert.deepEqual(PHONE_MODELS.map((model) => model.minMemory / MiB), [764, 857, 971, 1355, 1685, 3237])
    for (const model of PHONE_MODELS) {
      assert.equal(modelsForBudget(model.minMemory - 1).find((entry) => entry.id === model.id).fits, false)
      assert.equal(modelsForBudget(model.minMemory).find((entry) => entry.id === model.id).fits, true)
    }
  })

  // A computer names a model by its file: "Qwen3.5-0.8B-Q4_K_M" showed on
  // the phone beside its own "Qwen3.5 0.8B".
  it('names a model the way the phone names its own, wherever it runs', () => {
    const gemma = PHONE_MODELS[0]
    // The same file as one the phone recommends: that one's name.
    assert.equal(modelName({ id: gemma.id, name: 'gemma-3-270m-it-Q4_K_M' }), 'Gemma 3 270M')
    // Any other: as the phone names a file it downloads.
    assert.equal(modelName({ id: 'f'.repeat(64), name: 'Qwen3.5-0.8B-Q4_K_M' }), 'Qwen3.5 0.8B')
    assert.equal(modelName({ name: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf' }), 'Llama 3.2 3B Instruct')
    assert.equal(modelName({ name: 'Qwen3-8B' }), 'Qwen3 8B')
    // A name already the phone's stays as it is.
    for (const model of PHONE_MODELS) assert.equal(modelName({ name: model.name }), model.name)
    assert.equal(modelName({ name: 'Qwen3.5 0.8B' }), 'Qwen3.5 0.8B')
    // Nothing to name.
    for (const model of [null, undefined, {}, { name: '  ' }, { name: 42 }, { id: 42 }]) assert.equal(modelName(model), '')

    // In a list, two files of one model are told apart by their quants, the
    // header's or the file name's, as Settings names a model.
    const qwen = PHONE_MODELS.find((model) => model.name === 'Qwen3.5 0.8B')
    assert.deepEqual(modelNames([
      { id: qwen.id, name: 'Qwen3.5-0.8B-Q4_K_M' },
      { id: 'a'.repeat(64), name: 'Qwen3.5-0.8B-Q8_0' },
      { id: 'b'.repeat(64), name: 'Qwen3.5-0.8B', quant: 'f16' },
      { id: 'c'.repeat(64), name: 'Gemma-3-4B-it-Q4_K_M' },
      { id: 'd'.repeat(64), name: 'Mistral' },
      { id: 'e'.repeat(64), name: 'Mistral', quant: 'not a quant!' },
      { id: 'f'.repeat(64), name: '' }
    ]), ['Qwen3.5 0.8B Q4_K_M', 'Qwen3.5 0.8B Q8_0', 'Qwen3.5 0.8B F16', 'Gemma 3 4B it', 'Mistral', 'Mistral', ''])
    assert.deepEqual(modelNames([]), [])

    // One rule in both apps: the SDK's, which PeerSky Desktop names models
    // with too ("qwen3.5-4b:q6_k" there was "Qwen3.5 4B" here), with the
    // phone's own list.
    assert.equal(nameOfModelFile, sdkNames.nameOfModelFile)
    for (const model of [{ id: gemma.id, name: 'gemma-3-270m-it-Q4_K_M' }, { name: 'Qwen3.5-4B-Q6_K' }, { name: 'gpt-oss-20b-MXFP4' }]) {
      assert.equal(modelName(model), sdkNames.modelName(model, PHONE_MODELS))
    }
    assert.equal(sdkNames.modelName({ name: 'Qwen3.5-4B-Q6_K' }), 'Qwen3.5 4B')
  })
})

describe('the model store', () => {
  let server = null
  let endpoint = ''
  let root = ''
  // How the next answer goes: 'ok', 'cut' (half, then the connection
  // drops), 'wrong' (other bytes of the same size) or 'ignore-range'.
  let mode = 'ok'
  const requests = []

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'peersky-ai-models-'))
    server = http.createServer((req, res) => {
      requests.push({ url: req.url, range: req.headers.range || '' })
      if (req.url !== `/${MODEL.repo}/resolve/${MODEL.revision}/${MODEL.file}` && req.url !== `/${FOUND.repo}/resolve/${FOUND.revision}/Q4/${FOUND.file.split('/').pop()}`) {
        res.writeHead(404).end()
        return
      }
      const body = mode === 'wrong' ? Buffer.alloc(CONTENT.length, 1) : CONTENT
      const range = /^bytes=(\d+)-$/.exec(req.headers.range || '')
      const start = range && mode !== 'ignore-range' ? Number(range[1]) : 0
      const rest = body.subarray(start)
      res.writeHead(start > 0 ? 206 : 200, { 'content-length': rest.length })
      if (mode === 'cut') {
        res.write(rest.subarray(0, Math.floor(rest.length / 2)))
        setTimeout(() => res.destroy(), 20)
        return
      }
      res.end(rest)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    endpoint = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    await new Promise((resolve) => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  function store (name, options = {}) {
    return new PhoneModelStore({
      dir: join(root, name),
      fetch: globalThis.fetch,
      endpoint,
      catalog: [MODEL],
      retryDelayMs: 10,
      statfs: async () => ({ bavail: 64 * GiB, bsize: 1 }),
      logger: { warn () {} },
      ...options
    })
  }

  it('downloads a model, checks it, and lists it again after a restart', async () => {
    mode = 'ok'
    const first = store('plain')
    await first.ready()
    const entry = await first.download(MODEL.id)
    assert.equal(entry.id, MODEL.id)
    assert.equal(entry.bytes, MODEL.bytes)
    assert.deepEqual(await readFile(first.path(MODEL.id)), CONTENT)
    assert.deepEqual(first.downloads(), [])
    await first.close()

    const again = store('plain')
    await again.ready()
    assert.deepEqual(again.list().map((model) => model.id), [MODEL.id])
    assert.ok(again.path(MODEL.id).endsWith(join(MODEL.id, MODEL.file)))
    // A model it already has comes back at once.
    const before = requests.length
    await again.download(MODEL.id)
    assert.equal(requests.length, before)
  })

  it('downloads a model found on Hugging Face, pinned to its commit, size and checksum, and keeps where it came from', async () => {
    mode = 'ok'
    const spec = hfModelSpec(FOUND)
    assert.equal(spec.name, 'Found')
    assert.equal(spec.quant, 'Q4_K_M')
    const first = store('found', { catalog: [] })
    await first.ready()
    // Not on the list, and not found: nothing to download.
    await assert.rejects(first.download(SHA), { code: 'ERR_NOT_FOUND' })
    // One that says it is another file is refused.
    await assert.rejects(first.download('f'.repeat(64), spec), { code: 'ERR_BAD_REQUEST' })
    const entry = await first.download(SHA, spec)
    assert.equal(entry.repo, FOUND.repo)
    assert.deepEqual(await readFile(first.path(SHA)), CONTENT)
    assert.ok(requests.at(-1).url.endsWith('/resolve/' + FOUND.revision + '/Q4/Found-Q4_K_M.gguf'))
    assert.ok(first.path(SHA).endsWith(join(SHA, 'Found-Q4_K_M.gguf')))
    await first.close()

    const again = store('found', { catalog: [] })
    await again.ready()
    assert.deepEqual(again.list().map((model) => [model.id, model.repo]), [[SHA, FOUND.repo]])
    assert.equal(again.addedModels().length, 1)
    await again.remove(SHA)
    assert.deepEqual(again.list(), [])
    assert.deepEqual(again.addedModels(), [])
    assert.deepEqual(await readdir(join(root, 'found')), ['models.json'])
    await again.close()
  })

  it('throws away a found model whose bytes are not the checksum Hugging Face gave', async () => {
    mode = 'wrong'
    const found = store('found-wrong', { catalog: [], retries: 0 })
    await found.ready()
    await assert.rejects(found.download(SHA, hfModelSpec(FOUND)), { code: 'ERR_CHECKSUM' })
    assert.equal(found.path(SHA), null)
    assert.deepEqual(found.downloads().map((job) => [job.state, job.error]), [['failed', 'ERR_CHECKSUM']])
    await found.close()
  })

  it('goes on from where a broken download stopped', async () => {
    mode = 'cut'
    const models = store('resume', { retries: 0 })
    await models.ready()
    await assert.rejects(models.download(MODEL.id), { code: 'ERR_NETWORK' })
    assert.equal(models.downloads()[0].state, 'failed')
    const part = join(root, 'resume', MODEL.id, `${MODEL.file}.part`)
    const kept = (await stat(part)).size
    assert.ok(kept > 0 && kept < MODEL.bytes)

    mode = 'ok'
    const asked = requests.length
    await models.download(MODEL.id)
    assert.equal(requests[asked].range, `bytes=${kept}-`)
    assert.deepEqual(await readFile(models.path(MODEL.id)), CONTENT)
  })

  it('starts the file over when the server sends all of it again', async () => {
    mode = 'cut'
    const models = store('restart', { retries: 0 })
    await models.ready()
    await assert.rejects(models.download(MODEL.id))
    mode = 'ignore-range'
    await models.download(MODEL.id)
    assert.deepEqual(await readFile(models.path(MODEL.id)), CONTENT)
  })

  it('throws away a file that is not the one listed', async () => {
    mode = 'wrong'
    const models = store('wrong')
    await models.ready()
    await assert.rejects(models.download(MODEL.id), { code: 'ERR_CHECKSUM' })
    assert.equal(models.list().length, 0)
    assert.deepEqual(await readdir(join(root, 'wrong', MODEL.id)), [])
    assert.deepEqual(models.downloads(), [{ id: MODEL.id, received: 0, total: MODEL.bytes, state: 'failed', error: 'ERR_CHECKSUM' }])
  })

  it('downloads only models on its list, and only with room for them', async () => {
    mode = 'ok'
    const models = store('room', { statfs: async () => ({ bavail: 1024, bsize: 1024 }) })
    await models.ready()
    await assert.rejects(models.download('f'.repeat(64)), { code: 'ERR_NOT_FOUND' })
    await assert.rejects(models.download(MODEL.id), { code: 'ERR_NO_SPACE' })
  })

  // A fetch like bare-fetch on the phone: once the body is being read, its
  // stream is locked to the reader and the signal no longer reaches it. The
  // body sends `first` bytes, then waits, until `rest` lets it go on.
  function phoneFetch ({ first = 64 * 1024 } = {}) {
    const asked = []
    let resume = null
    const fetch = async (url, { headers = {} } = {}) => {
      const from = headers.range ? Number(/bytes=(\d+)-/.exec(headers.range)[1]) : 0
      asked.push(headers.range || '')
      const stalls = asked.length === 1
      let at = from
      const body = new ReadableStream({
        async pull (controller) {
          if (at >= CONTENT.length) return controller.close()
          if (stalls && at >= first) await new Promise((resolve) => { resume = resolve })
          const end = Math.min(CONTENT.length, at + 16 * 1024)
          controller.enqueue(new Uint8Array(CONTENT.subarray(at, end)))
          at = end
        }
      })
      return { status: from > 0 ? 206 : 200, url, body }
    }
    return { fetch, asked, rest: () => resume?.() }
  }

  async function settles (promise, ms) {
    let timer = null
    const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`still running after ${ms} ms`)), ms) })
    try {
      return await Promise.race([promise, late])
    } finally {
      clearTimeout(timer)
    }
  }

  it('stops a download at once while its body is still coming, as on the phone', async () => {
    const phone = phoneFetch()
    const models = store('stop-phone', { fetch: phone.fetch, endpoint: 'https://hf.example.com' })
    await models.ready()
    const running = models.download(MODEL.id)
    for (let i = 0; i < 200 && !(models.downloads()[0]?.received >= 64 * 1024); i++) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(models.cancel(MODEL.id), true)
    // Before, the stop was never heard: the download went on to the end.
    await settles(assert.rejects(running, { code: 'ERR_ABORTED' }), 2000)
    phone.rest()
    assert.deepEqual(models.downloads(), [])
    assert.equal(models.has(MODEL.id), false)
    // What came before the stop is kept, for the next try to go on from.
    const kept = await stat(join(root, 'stop-phone', MODEL.id, `${MODEL.file}.part`))
    assert.equal(kept.size, 64 * 1024)
  })

  it('tries a stalled download again from where it stopped', async () => {
    const phone = phoneFetch()
    const models = store('stall-phone', { fetch: phone.fetch, endpoint: 'https://hf.example.com', idleMs: 200 })
    await models.ready()
    // Before, the stalled read was never given up, and this never settled.
    const entry = await settles(models.download(MODEL.id), 3000)
    phone.rest()
    assert.equal(entry.id, MODEL.id)
    assert.deepEqual(phone.asked, ['', `bytes=${64 * 1024}-`])
  })

  it('stops a download, keeps what came in, and removes a model with its folder', async () => {
    mode = 'cut'
    const models = store('remove', { retries: 3, retryDelayMs: 2000 })
    await models.ready()
    const running = models.download(MODEL.id)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(models.cancel(MODEL.id), true)
    await assert.rejects(running, { code: 'ERR_ABORTED' })
    // A stop is not a failure to show.
    assert.deepEqual(models.downloads(), [])

    mode = 'ok'
    await models.download(MODEL.id)
    assert.equal(await models.remove(MODEL.id), true)
    assert.equal(models.list().length, 0)
    await assert.rejects(stat(join(root, 'remove', MODEL.id)), { code: 'ENOENT' })
    const index = JSON.parse(await readFile(join(root, 'remove', 'models.json'), 'utf8'))
    assert.deepEqual(index.models, [])
  })

  it('forgets a model whose file is gone or the wrong size, and folders it does not know', async () => {
    const dir = join(root, 'sweep')
    await mkdir(join(dir, MODEL.id), { recursive: true })
    await mkdir(join(dir, 'b'.repeat(64)), { recursive: true })
    await writeFile(join(dir, MODEL.id, MODEL.file), 'short')
    await writeFile(join(dir, 'models.json'), JSON.stringify({ version: 1, models: [{ id: MODEL.id, addedAt: 1 }] }))
    const models = store('sweep')
    await models.ready()
    assert.deepEqual(models.list(), [])
    assert.deepEqual((await readdir(dir)).sort(), ['models.json'])
  })

  it('reads the layer plan from the file header for the mesh', async () => {
    mode = 'ok'
    const plan = { arch: 'qwen35', blockCount: 24, contextLength: 262144, kvBytesPerToken: new Array(24).fill(512), parameters: 752393024 }
    const gguf = {
      async readGGUF (read, { fileSize }) {
        const head = await read(0, 4)
        assert.equal(head.toString(), 'GGUF')
        assert.equal(fileSize, MODEL.bytes)
        // Tied embeddings: no output layer of its own.
        return { metadata: {}, tensors: [{ name: 'token_embd.weight', bytes: 199 * MiB }, { name: 'output_norm.weight', bytes: 4096 }] }
      },
      modelPlan: () => plan
    }
    const models = store('plan', { gguf })
    await models.ready()
    const entry = await models.download(MODEL.id)
    assert.deepEqual([entry.arch, entry.layers, entry.ctx, entry.kv, entry.params], ['qwen35', 24, 262144, 512 * 24, 752393024])
    // With the bytes the phone counts once (engine.mjs, phonePlan).
    assert.deepEqual(models.plan(MODEL.id), { ...plan, tiedBytes: 199 * MiB })
  })

  it('counts tied embeddings only for a model without an output layer', async () => {
    mode = 'ok'
    const gguf = {
      readGGUF: async () => ({ metadata: {}, tensors: [{ name: 'token_embd.weight', bytes: 100 }, { name: 'output.weight', bytes: 100 }] }),
      modelPlan: () => ({ arch: 'llama', blockCount: 1 })
    }
    const models = store('untied', { gguf })
    await models.ready()
    await models.download(MODEL.id)
    assert.equal(models.plan(MODEL.id).tiedBytes, 0)
  })
})

describe('models found on Hugging Face', () => {
  const SHA_A = 'a'.repeat(64)

  it('only one GGUF file of a model, by a plain path, at most the largest a phone takes', () => {
    for (const file of ['model-Q4_K_M.gguf', 'Q4/model.gguf', 'a b/model-Q8_0.gguf']) assert.equal(isModelFile(file), true, file)
    for (const file of ['model.bin', '../model.gguf', '/model.gguf', 'mmproj-model-F16.gguf', 'model.imatrix.gguf', 'model-mtp-Q4.gguf', 'model-00001-of-00003.gguf', 'a/../b.gguf', 'x'.repeat(300) + '.gguf']) {
      assert.equal(isModelFile(file), false, file)
    }
    const spec = { repo: 'ggml-org/Qwen3.5-0.8B-GGUF', revision: '0'.repeat(40), file: 'Qwen3.5-0.8B-Q4_0.gguf', bytes: 563036064, sha256: SHA_A }
    assert.deepEqual(nameOfModelFile(spec.file), { name: 'Qwen3.5 0.8B', quant: 'Q4_0' })
    assert.equal(hfModelSpec(spec).id, SHA_A)
    assert.equal(hfModelSpec({ ...spec, revision: 'main' }), null)
    assert.equal(hfModelSpec({ ...spec, repo: 'x' }), null)
    assert.equal(hfModelSpec({ ...spec, sha256: 'nope' }), null)
    assert.equal(hfModelSpec({ ...spec, bytes: MAX_PHONE_MODEL_BYTES + 1 }), null)
  })

  it('its memory is estimated from its size: never under what the mesh plans for the listed ones, and over by 15% at most', () => {
    for (const model of PHONE_MODELS) {
      const estimate = phoneModelNeed(model.bytes)
      assert.ok(estimate >= model.minMemory, model.name)
      assert.ok(estimate / model.minMemory < 1.15, model.name)
    }
    assert.equal(phoneModelNeed(0), Infinity)
  })

  it('reads the Hub\'s search and a repo\'s files, and keeps only what a phone can use', () => {
    assert.equal(hfSearchUrl('  qwen   3.5 '), 'https://huggingface.co/api/models?search=qwen+3.5&filter=gguf&sort=downloads&direction=-1&limit=20')
    assert.equal(hfRepoUrl('ggml-org/Qwen3.5-0.8B-GGUF'), 'https://huggingface.co/api/models/ggml-org/Qwen3.5-0.8B-GGUF?blobs=true')
    assert.throws(() => hfRepoUrl('../x'), { code: 'ERR_BAD_REQUEST' })
    assert.deepEqual(shapeHFSearch([{ id: 'a/b', downloads: 5, gated: 'manual' }, { id: '../c' }, 'x']), [{ repo: 'a/b', downloads: 5, gated: true }])
    const repo = shapeHFRepo('a/b', {
      sha: 'c'.repeat(40),
      siblings: [
        { rfilename: 'b-Q8_0.gguf', size: 900, lfs: { sha256: 'b'.repeat(64), size: 900 } },
        { rfilename: 'b-Q4_0.gguf', size: 500, lfs: { sha256: SHA_A, size: 500 } },
        { rfilename: 'mmproj-b-F16.gguf', size: 100, lfs: { sha256: 'd'.repeat(64), size: 100 } },
        { rfilename: 'b-Q2_K.gguf', size: 300 },
        { rfilename: 'README.md', size: 10 }
      ]
    })
    assert.deepEqual(repo.files.map((file) => file.file), ['b-Q4_0.gguf', 'b-Q8_0.gguf'])
    assert.equal(repo.revision, 'c'.repeat(40))
    // No commit: nothing can be pinned, so nothing is offered.
    assert.deepEqual(shapeHFRepo('a/b', { siblings: [] }).files, [])
  })
})
