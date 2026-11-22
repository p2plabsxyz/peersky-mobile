import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, it } from 'node:test'
// Loaded before the Bare global below: the Mesh loads the SDK as AI starts,
// and some packages take that global to mean they run in Bare.
import '@p2plabs/peer-llm'
import { closeAIMesh, enableAIMesh, getAIMeshStatus } from '../../backend/ai/mesh.mjs'
import { AI_MESH_FOLDER } from '../../backend/ai/storage.mjs'
import { beginP2pReset, finishP2pReset, listP2pResetTargets } from '../../backend/hyper/p2p-reset.mjs'
import { closeHyperRuntime, holdHyperStores } from '../../backend/hyper/runtime.mjs'
import { setLocalSealKey } from '../../backend/hyper/sealed-file.mjs'
import { runP2pDataClear, runP2pIdentityClear } from '../../backend/hyper/storage-lifecycle.mjs'

// Clear all P2P data with AI on: the backend's own AI client, the real hold
// on the stores, the backend's networking closed for real, and the real
// removal, in a documents folder of its own. hyper/storage.mjs puts these
// steps together, and loads modules only Bare can run, so they are put
// together here the same way. No mesh is joined: nothing goes on the network.

const root = await mkdtemp(join(tmpdir(), 'peersky-ai-mesh-clear-'))
const documents = join(root, 'Documents')
// What the app hands the backend as it starts (app/backend.ts). Set only
// once everything is loaded, as device-sync-runtime.test.mjs does.
globalThis.Bare = { argv: [join(documents, 'hyper-storage')] }

after(async () => {
  await enableAIMesh({ enabled: false })
  await closeAIMesh()
  setLocalSealKey('')
  delete globalThis.Bare
  await rm(root, { recursive: true, force: true })
})

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

it('Clear all P2P data takes the AI mesh\'s files, and AI starts again only once it is done, as a new device', async () => {
  setLocalSealKey('5e'.repeat(32))
  const on = await enableAIMesh({ enabled: true, name: 'Test iPhone' })
  assert.equal(on.ok, true)
  const folder = join(documents, AI_MESH_FOLDER)
  assert.equal(JSON.parse(readFileSync(join(folder, 'identity.json'), 'utf8'))['peersky-sealed'], 1)
  // Closed with the backend's networking, as for a cache clear just before:
  // AI is on with nothing running, so the next request starts it.
  await closeAIMesh()

  const store = join(documents, 'hyper-sdk')
  const plan = { identityPath: documents, targets: listP2pResetTargets({ identityPath: documents, stores: [store] }) }
  const seen = {}
  let early = null
  let waiting = null
  let answered = false
  const cleared = await runP2pIdentityClear({
    beginReset: () => beginP2pReset(documents),
    stopLinkDevice: async () => {},
    clearData: () => runP2pDataClear({
      getRuntime: async () => {},
      getStoragePath: () => store,
      holdStores: holdHyperStores,
      // The stores are held by now, and the AI client is not closed yet. A
      // request here gives up when the clear closes it, instead of holding
      // the clear up.
      stopAssetServer: async () => {
        early = getAIMeshStatus({})
        await later(50)
      },
      closeServices: async () => {},
      closeRuntime: closeHyperRuntime,
      // The backend's networking is closed, the AI client with it.
      resetFetch: () => {
        waiting = getAIMeshStatus({}).then((status) => {
          answered = true
          return status
        })
      },
      removeStorage: () => {
        assert.deepEqual(finishP2pReset(plan).failed, [])
      },
      // The files are gone, and nothing started the Mesh to write them back.
      clearArchive: async () => {
        await later(100)
        seen.folder = existsSync(folder)
        seen.answered = answered
      }
    })
  })
  assert.deepEqual(cleared, { ok: true, cleared: true })
  assert.deepEqual(seen, { folder: false, answered: false })

  const gaveUp = await early
  assert.equal(gaveUp.ok, true)
  assert.equal(gaveUp.enabled, true)
  assert.equal(gaveUp.running, false)
  assert.equal(gaveUp.error.code, 'ERR_CLOSED')

  // Once the stores are let go: a new device in no mesh, with new keys.
  const status = await waiting
  assert.equal(status.running, true)
  assert.match(status.id, /^[0-9a-f]{64}$/)
  assert.notEqual(status.id, on.id)
  assert.deepEqual(status.meshes, [])
  assert.equal(JSON.parse(readFileSync(join(folder, 'identity.json'), 'utf8'))['peersky-sealed'], 1)
})

// The steps above, as hyper/storage.mjs puts them together for the app.
it('the clear the app runs holds the stores, closes the AI client with the networking, and takes its folder', () => {
  const storage = readFileSync(new URL('../../backend/hyper/storage.mjs', import.meta.url), 'utf8')
  const perform = storage.slice(storage.indexOf('function performAllP2pDataClear'), storage.indexOf('async function createP2pStorageRuntime'))
  assert.match(perform, /holdStores: options\.holdStores \|\| holdHyperStores/)
  assert.match(perform, /closeRuntime: options\.closeRuntime \|\| closeHyperRuntime/)
  assert.match(perform, /finishP2pReset\(plan\)/)
  assert.ok(listP2pResetTargets({ identityPath: '/phone/Documents', stores: [] }).includes(`/phone/Documents/${AI_MESH_FOLDER}`))
})
