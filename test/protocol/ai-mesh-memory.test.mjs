import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import createTestnet from 'hyperdht/testnet.js'
import { MemoryStorage, Mesh, TYPES } from '@p2plabs/peer-llm'
import { createAIMeshClient, DEFAULT_AI_SETTINGS } from '../../backend/ai/mesh.mjs'

// Mesh memory on the phone: what it remembers of chats with AI, read by the
// person's other devices, and what theirs remember, for AI Chat. A pool: the
// phone shares and asks only with its own switch on. Against a real core
// Mesh, a desktop on a local hyperdht testnet. Not the memory the phone
// lends to run models.

const PORT = 25601
const GiB = 1024 ** 3
const NOTE = { text: 'Wrote the release checklist for PeerSky 1.2', role: 'assistant', app: 'p2pmd', at: Date.UTC(2026, 10, 22, 5, 57) }

async function until (check, { timeout = 15000, every = 25, what = 'it' } = {}) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, every))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

describe('mesh memory on the phone', () => {
  let testnet = null
  let desktop = null
  let code = ''
  let meshId = ''
  const asked = []
  // Every question that reached the desktop, on the wire.
  const frames = []
  const clients = []

  before(async () => {
    testnet = await createTestnet(3, { host: '127.0.0.1', port: PORT })
    desktop = new Mesh({
      storage: new MemoryStorage(),
      name: 'Studio Mac',
      app: 'peersky-desktop',
      bootstrap: testnet.bootstrap,
      meshMemory: {
        share: true,
        search: (ask, { peer }) => {
          asked.push({ ...ask, from: peer.name })
          return [NOTE]
        }
      }
    })
    await desktop.ready()
    const created = await desktop.create('Home')
    // Its private side exists once it is in a mesh.
    desktop.private.manager.on('frame', (peer, type) => { if (type === TYPES.MESH_MEMORY_ASK) frames.push(peer.advert?.name || '') })
    code = created.code
    meshId = created.id
    await desktop.private.swarm.flush()
  })

  after(async () => {
    for (const client of clients) await client.close().catch(() => {})
    await desktop?.close()
    await testnet?.destroy()
  })

  // A phone in the desktop's mesh. look: what its app gives for a question.
  async function joined ({ look = async () => [], name = 'Test iPhone' } = {}) {
    const looked = []
    const client = createAIMeshClient({
      storage: new MemoryStorage(),
      bootstrap: testnet.bootstrap,
      memory: () => ({ total: 6 * GiB, free: 2 * GiB }),
      platform: () => 'ios-arm64',
      changeDelayMs: 50,
      logger: { warn () {} },
      memorySearch: async (question, options) => {
        looked.push(question)
        return look(question, options)
      }
    })
    clients.push(client)
    assert.equal((await client.enable({ enabled: true, name })).ok, true)
    assert.equal((await client.join({ code })).ok, true)
    await until(() => desktop.peers().some((p) => p.name === name), { what: 'the phone to connect' })
    await until(async () => (await client.status({})).peers.some((p) => p.meshMemory === true), { what: 'the desktop to say it shares' })
    return { client, looked }
  }

  it('is off by default, and asks nothing while AI is off', async () => {
    assert.equal(DEFAULT_AI_SETTINGS.shareMemory, false)
    const client = createAIMeshClient({ storage: new MemoryStorage(), bootstrap: testnet.bootstrap, logger: { warn () {} } })
    clients.push(client)
    const off = await client.meshMemory({ question: 'What did I work on in P2PMD?' })
    assert.equal(off.ok, false)
    assert.equal(off.code, 'ERR_AI_DISABLED')
    assert.equal(asked.length, 0)
  })

  it('asks nothing with its own switch off, though the desktop shares, and is not asked', async () => {
    const { client, looked } = await joined()
    const before = asked.length
    const off = await client.meshMemory({ question: 'What did I work on in P2PMD on my Mac?' })
    assert.deepEqual(off, { ok: true, items: [], reason: 'off' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(asked.length, before)
    assert.deepEqual(frames.filter((name) => name === 'Test iPhone'), [])
    // Out of the pool, the phone shares nothing either.
    const back = await desktop.askMemory('anything')
    assert.deepEqual(back.devices.filter((d) => d.name === 'Test iPhone'), [])
    assert.deepEqual(looked, [])
    // The pool as the phone has it: the desktop is in it, waiting.
    const status = await client.status({})
    assert.deepEqual(status.memoryReaders.meshes, [{ id: meshId, name: 'Home' }])
    assert.deepEqual(status.memoryReaders.devices.filter((d) => d.name === 'Studio Mac').map((d) => d.pool), [true])
    assert.deepEqual(desktop.meshMemoryReaders().devices.filter((d) => d.name === 'Test iPhone').map((d) => d.pool), [false])
  })

  it('in the pool, asks the desktop and gets its memory marked with its name', async () => {
    const { client } = await joined({ name: 'Pool iPhone' })
    assert.equal((await client.configure({ settings: { shareMemory: true } })).ok, true)
    await until(() => desktop.peers().find((p) => p.name === 'Pool iPhone')?.meshMemory === true, { what: 'the desktop to see the phone in the pool' })
    const reply = await client.meshMemory({ question: 'What did I work on in P2PMD on my Mac? ' + 'x'.repeat(900) })
    assert.equal(reply.ok, true)
    assert.equal(reply.items.length, 1)
    assert.deepEqual(reply.items[0], { ...NOTE, device: { id: desktop.id, name: 'Studio Mac' } })
    // The question went cut to 500 characters, from the phone by its name.
    assert.equal(asked.at(-1).query.length, 500)
    assert.equal(asked.at(-1).from, 'Pool iPhone')
    assert.deepEqual(frames.filter((name) => name === 'Pool iPhone'), ['Pool iPhone'])
    // Turned off: it asks nothing again, at once.
    const count = asked.length
    await client.configure({ settings: { shareMemory: false } })
    assert.deepEqual(await client.meshMemory({ question: 'p2pmd' }), { ok: true, items: [], reason: 'off' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(asked.length, count)
    assert.deepEqual(frames.filter((name) => name === 'Pool iPhone'), ['Pool iPhone'])
  })

  it('shares when turned on, only while PeerSky is in front, and stops at once', async () => {
    let release = null
    const { client, looked } = await joined({
      name: 'Shared iPhone',
      look: async (question) => {
        if (question.query === 'hold') await new Promise((resolve) => { release = resolve })
        return [{ text: 'Asked for a packing list for Goa', role: 'user', app: 'ai-chat', at: 1 }]
      }
    })
    assert.equal((await client.configure({ settings: { shareMemory: true } })).ok, true)
    await until(() => desktop.peers().find((p) => p.name === 'Shared iPhone')?.meshMemory === true, { what: 'the phone to say it shares' })
    const got = await desktop.askMemory('packing list', { devices: [desktop.peers().find((p) => p.name === 'Shared iPhone').id] })
    assert.deepEqual(got.items.map((i) => [i.text, i.device.name]), [['Asked for a packing list for Goa', 'Shared iPhone']])
    assert.deepEqual(looked.at(-1), { query: 'packing list', limit: 8, from: 'Studio Mac' })

    // Behind another app: off at once, a question being looked up included.
    const phoneId = desktop.peers().find((p) => p.name === 'Shared iPhone').id
    const asking = desktop.askMemory('hold', { devices: [phoneId], timeout: 8000 })
    await until(() => release, { what: 'the app to look' })
    const started = Date.now()
    client.setBackground(true)
    const stopped = await asking
    assert.ok(Date.now() - started < 3000)
    assert.deepEqual(stopped.items, [])
    assert.equal(stopped.devices[0].code, 'ERR_NOT_SHARING')
    release()
    await until(() => desktop.peers().find((p) => p.id === phoneId)?.meshMemory === false, { what: 'the advert to say it no longer shares' })
    client.setBackground(false)
    await until(() => desktop.peers().find((p) => p.id === phoneId)?.meshMemory === true, { what: 'sharing again in front' })
    // Turned off in Settings: off.
    await client.configure({ settings: { shareMemory: false } })
    await until(() => desktop.peers().find((p) => p.id === phoneId)?.meshMemory === false, { what: 'the advert to say it is off' })
    const none = await desktop.askMemory('packing list', { devices: [phoneId] })
    assert.deepEqual(none, { items: [], devices: [] })
  })

  it('an answer the app gives that is not a list gives nothing', async () => {
    const { client } = await joined({ name: 'Odd iPhone', look: async () => ({ not: 'a list' }) })
    await client.configure({ settings: { shareMemory: true } })
    const id = await until(() => desktop.peers().find((p) => p.name === 'Odd iPhone' && p.meshMemory)?.id, { what: 'it to share' })
    const got = await desktop.askMemory('x', { devices: [id] })
    assert.deepEqual(got.items, [])
    assert.equal(got.devices[0].ok, true)
  })
})
