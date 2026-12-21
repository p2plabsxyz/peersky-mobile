import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'
import { AI_MESH_NAME_MAX, aiDefaultMeshName, aiMeshDevices, aiMeshName, describeAILeft, shapeAIStatus } from '../../app/settings/ai-state.mjs'

// Several meshes, each named on this phone, and the ones it left, to join
// again without a code or to forget.

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const ID = (c) => c.repeat(64)

describe('meshes on the phone', () => {
  test('each has a name, or a plain one', () => {
    assert.equal(aiMeshName({ id: ID('a'), name: 'Home' }), 'Home')
    assert.equal(aiMeshName({ id: ID('a'), name: '' }), 'Your mesh')
    assert.equal(aiMeshName({ id: ID('a'), name: '' }, 1, 2), 'Mesh 2')
    assert.equal(AI_MESH_NAME_MAX, 40)
  })

  // As PeerSky Desktop names a mesh made with no name typed
  // (defaultMeshName in its ai-mesh-settings.js).
  test('one made here with no name typed is Home, then Mesh 2, Mesh 3, never one taken', () => {
    assert.equal(aiDefaultMeshName([]), 'Home')
    assert.equal(aiDefaultMeshName(null), 'Home')
    assert.equal(aiDefaultMeshName([{ id: ID('a'), name: 'Work' }]), 'Home')
    assert.equal(aiDefaultMeshName([{ id: ID('a'), name: ' home ' }]), 'Mesh 2')
    assert.equal(aiDefaultMeshName([{ id: ID('a'), name: 'Home' }, { id: ID('b'), name: 'MESH 2' }]), 'Mesh 3')
    assert.equal(aiDefaultMeshName([{ id: ID('a'), name: 'Home' }, { id: ID('b'), name: 'Mesh 3' }]), 'Mesh 2')
    // Unnamed ones take no name: the phone calls them Your mesh or Mesh 2 only on screen.
    assert.equal(aiDefaultMeshName([{ id: ID('a'), name: '' }, { id: ID('b') }]), 'Home')
  })

  test('each lists its own devices, and an older backend lists them all', () => {
    const devices = [
      { id: ID('b'), name: 'Studio', meshes: [ID('a')] },
      { id: ID('c'), name: 'Laptop', meshes: [ID('d')], offline: true },
      { id: ID('e'), name: 'Old' }
    ]
    assert.deepEqual(aiMeshDevices(devices, ID('a')).map((d) => d.name), ['Studio', 'Old'])
    assert.deepEqual(aiMeshDevices(devices, ID('d')).map((d) => d.name), ['Laptop', 'Old'])
    assert.deepEqual(aiMeshDevices(null, ID('a')), [])
  })

  test('the left ones come from the backend checked, and say when', () => {
    const status = shapeAIStatus({
      ok: true,
      enabled: true,
      meshes: [{ id: ID('a'), name: 'Home' }],
      peers: [{ id: ID('b'), name: 'Studio', scope: 'private', meshes: [ID('a'), 'bad id!'] }],
      left: [
        { id: ID('c'), name: 'Old home', leftAt: 1_700_000_000_000 },
        { id: ID('a'), name: 'Still joined' },
        { id: 'bad id!', name: 'x' },
        null,
        { id: ID('d'), name: 'n'.repeat(90), leftAt: -1 }
      ]
    })
    assert.deepEqual(status.left.map((m) => [m.id, m.name.length, m.leftAt]), [[ID('c'), 8, 1_700_000_000_000], [ID('d'), 40, 0]])
    assert.deepEqual(status.devices[0].meshes, [ID('a')])
    assert.match(describeAILeft(1_700_000_000_000), /^Left on .*2023/)
    assert.equal(describeAILeft(0), '')
  })

  test('Settings > Local AI names, renames, rejoins and forgets', async () => {
    const settings = await read('app/settings/AI.tsx')
    // Leaving no longer needs a code to come back, and says so.
    assert.match(settings, /t\('Leave this mesh\?'\),\s+t\('It stays under Left meshes, so you can join it again without a code\.'\)/)
    assert.doesNotMatch(settings, /You can join again with the code from PeerSky Desktop/)
    assert.match(settings, /call\(RPC_AI_CONFIGURE, \{ rename: \{ id: renaming\.id, name: renaming\.name\.trim\(\)\.slice\(0, AI_MESH_NAME_MAX\) \} \}\)/)
    assert.match(settings, /call\(RPC_AI_JOIN, \{ id: mesh\.id \}\)/)
    assert.match(settings, /call\(RPC_AI_LEAVE, \{ id: mesh\.id, forget: true \}\)/)
    assert.match(settings, /t\('Forget this mesh\?'\),\s+t\('To join it again, you will need a code from one of its devices\.'\)/)
    assert.match(settings, /<SettingsSection title=\{t\('Left meshes'\)\}>/)
    assert.match(settings, /maxLength=\{AI_MESH_NAME_MAX\}/)
    // Another mesh can be joined while in one.
    assert.match(settings, /title=\{t\('Join another mesh'\)\}/)
  })

  test('the left meshes are locked on disk as the joined ones are', async () => {
    const storage = await read('backend/ai/storage.mjs')
    assert.match(storage, /AI_MESH_FILES = Object\.freeze\(\['identity', 'meshes', 'reputation', 'devices', 'left', 'marks'\]\)/)
  })
})
