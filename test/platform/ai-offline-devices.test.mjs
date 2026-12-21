import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'
import { describeAIDeviceConnection, shapeAIStatus } from '../../app/settings/ai-state.mjs'

// A device of the mesh that cannot be reached now shows as Offline in
// Settings > Local AI, after the ones online, until it is back.

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const ID = (c) => c.repeat(64)

describe('devices offline in the mesh', () => {
  test('come after the ones online, with only their names', () => {
    const status = shapeAIStatus({
      ok: true,
      enabled: true,
      meshes: [{ id: ID('a'), name: 'Home' }],
      peers: [{ id: ID('b'), name: 'Studio', scope: 'private', lan: true, models: [] }],
      offline: [
        { id: ID('c'), name: 'Pixel', app: 'peersky-mobile/1.1.0', meshes: [ID('a')], seenAt: 5 },
        // Online already: listed once.
        { id: ID('b'), name: 'Studio', meshes: [ID('a')] },
        { id: 'not an id', name: 'x' },
        null,
        { id: ID('d'), name: 'Laptop\u0000', app: 7 }
      ]
    })
    assert.deepEqual(status.devices.map((d) => [d.name, d.offline === true, describeAIDeviceConnection(d)]), [
      ['Studio', false, 'Online on the local network'],
      ['Pixel', true, 'Offline'],
      ['Laptop', true, 'Offline']
    ])
    assert.deepEqual(status.devices[1], { id: ID('c'), name: 'Pixel', lan: false, phone: true, peerLlm: false, lending: false, models: [], offline: true, mark: null, meshes: [ID('a')] })
    assert.equal(status.devices[2].phone, false)
  })

  test('are left out of nothing else: an older backend sends none', () => {
    const status = shapeAIStatus({ ok: true, enabled: true, meshes: [], peers: [] })
    assert.deepEqual(status.devices, [])
  })

  test('show muted, with no green dot and no models line', async () => {
    const settings = await read('app/settings/AI.tsx')
    assert.match(settings, /detail: \[device\.peerLlm \? 'peer-llm' : '', device\.offline \|\| \(device\.phone && device\.models\.length === 0\) \? '' : describeAIDeviceModels\(device\), describeAIDeviceMark\(device\)\]/)
    assert.match(settings, /online=\{device\.offline !== true\}\s+muted=\{device\.offline === true\}/)
    const backend = await read('backend/ai/mesh.mjs')
    assert.match(backend, /offline: typeof running\.offline === 'function' \? running\.offline\(\) : \[\],/)
    const storage = await read('backend/ai/storage.mjs')
    assert.match(storage, /AI_MESH_FILES = Object\.freeze\(\['identity', 'meshes', 'reputation', 'devices', 'left', 'marks'\]\)/)
  })
})
