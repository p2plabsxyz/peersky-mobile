import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import z32 from 'z32'

import { registerCatalogs, setLanguage } from '../../app/i18n/i18n.mjs'
import { AI_MESH_FOLDER } from '../../backend/ai/storage.mjs'
import {
  AI_DEFAULT_DEVICE_NAME,
  AI_MESH_FOLDER_NAME,
  AI_OFF_FILE_NAME,
  AI_ON_FILE_NAME,
  aiSettingFromMarkers,
  aiMeshMemoryText,
  aiPromptsLine,
  aiChatAvailability,
  aiDeviceLabel,
  aiDeviceName,
  aiAnswerModelName,
  aiModelLabel,
  aiNoRouteReason,
  aiRouteModelName,
  aiStatusStep,
  describeAIAnswerLine,
  describeAIDeviceConnection,
  describeAIDeviceModels,
  describeAIError,
  describeAIMeshCodeProblem,
  describeAIModelDevices,
  describeAIRecovery,
  describeAISplit,
  shapeAISplit,
  describeAIRoute,
  failedAIStart,
  formatAIModelSize,
  isAIStopCode,
  parseAIMeshCode,
  shapeAIStatus,
  aiFirstModels,
  aiDeviceWords,
  aiModelSections,
  backendAISettings,
  DEFAULT_AI_PHONE_SETTINGS,
  describeAIModelError,
  formatAIDownloads,
  parseAISettings,
  shapeAILocal,
  shapeAIModelFiles,
  shapeAIModelSearch,
  describeAIWait,
  shapeAIWaiting,
  aiDeviceMarkChoices,
  AI_LIST_LONG,
  aiListView,
  describeAIListFound,
  describeAILending,
  describeAIListShown,
  aiStrangerLabel,
  describeAIDeviceMark,
  describeAINeverUsed,
  describeAIPublicMesh,
  describeAIStranger
} from '../../app/settings/ai-state.mjs'
import { describeAgentError, describeAgentInviteError, describeAgentSaveError } from '../../app/ai/agent-words.mjs'

// A code the way @p2plabs/peer-llm writes one: 'aimesh1', then the 32-byte
// secret and a 2-byte checksum in z32. The checksum is the backend's to check.
function meshCode () {
  return 'aimesh1' + z32.encode(randomBytes(34))
}

// This phone's own part, when the backend says nothing of it.
// Nobody to read this phone's mesh memory.
const NO_READERS = Object.freeze({ meshes: [], devices: [] })
// Not on the public mesh.
const NO_PUBLIC = Object.freeze({ connected: false, seen: 0, lending: 0 })
const EMPTY_LOCAL = Object.freeze({
  engine: false,
  budget: 0,
  models: [],
  lending: false,
  reason: '',
  settings: { lend: true, onlyCharging: false, publicUse: false, publicServe: false }
})
const STUDIO = 'a'.repeat(64)
const LAPTOP = 'b'.repeat(64)
const PHONE = 'c'.repeat(64)
const STRANGER = 'd'.repeat(64)
const QWEN = '1'.repeat(64)
const LLAMA = '2'.repeat(64)

describe('mesh codes', () => {
  test('a code from the desktop is taken as it is', () => {
    const code = meshCode()
    assert.equal(code.length, 62)
    assert.deepEqual(parseAIMeshCode(code), { kind: 'code', code })
  })

  test('spaces, line breaks and capitals from a chat or a read-out code do not matter', () => {
    const code = meshCode()
    const spaced = `  ${code.slice(0, 20)} ${code.slice(20, 40)}\n${code.slice(40)}\t `
    assert.deepEqual(parseAIMeshCode(spaced), { kind: 'code', code })
    assert.deepEqual(parseAIMeshCode(code.toUpperCase()), { kind: 'code', code })
    assert.deepEqual(parseAIMeshCode(`\n${code.slice(0, 31).toUpperCase()}${code.slice(31)}\r\n`), { kind: 'code', code })
    // A no-break space, and the invisible characters a chat app puts into a
    // long word to wrap it: soft hyphen, zero-width space and joiners, word
    // joiner, byte order mark. The desktop drops the same ones.
    const wrapped = `\u00a0${code.slice(0, 10)}\u00ad${code.slice(10, 20)}\u200b${code.slice(20, 30)}\u200c${code.slice(30, 40)}\u200d${code.slice(40, 50)}\u2060${code.slice(50)}\ufeff`
    assert.deepEqual(parseAIMeshCode(wrapped), { kind: 'code', code })
    // Other invisible characters are not dropped: they make a code that is
    // not the one shown.
    assert.equal(parseAIMeshCode(code.slice(0, 30) + '\u202e' + code.slice(30)).kind, 'incomplete')
  })

  test('only aimesh1 codes, and a cut or mistyped one is told apart', () => {
    const code = meshCode()
    assert.equal(parseAIMeshCode('').kind, 'empty')
    assert.equal(parseAIMeshCode('   \n ').kind, 'empty')
    assert.equal(parseAIMeshCode(null).kind, 'empty')
    assert.equal(parseAIMeshCode(42).kind, 'empty')
    // Other PeerSky codes, links and text are not mesh codes at all.
    for (const other of [
      'peersky-identity:abc?nonce=00&deviceType=mobile',
      'https://example.com/aimesh1',
      'hyper://' + 'a'.repeat(52),
      `join ${code}`,
      code.slice(1)
    ]) {
      assert.equal(parseAIMeshCode(other).kind, 'invalid', other)
    }
    // The prefix with a body one letter short or long, or with a letter z32
    // does not have (0, l, v, 2), is one copied wrong.
    assert.equal(parseAIMeshCode(code.slice(0, -1)).kind, 'incomplete')
    assert.equal(parseAIMeshCode(code + 'y').kind, 'incomplete')
    assert.equal(parseAIMeshCode('aimesh1').kind, 'incomplete')
    for (const letter of ['0', 'l', 'v', '2']) {
      assert.equal(parseAIMeshCode(code.slice(0, -1) + letter).kind, 'incomplete', letter)
    }
    // Something huge on the clipboard is not read through.
    assert.equal(parseAIMeshCode(code + ' '.repeat(2000)).kind, 'invalid')
  })

  test('each turned down code says why', () => {
    assert.equal(describeAIMeshCodeProblem('empty'), 'There is no code on the clipboard.')
    assert.match(describeAIMeshCodeProblem('incomplete'), /typo or is cut short/)
    assert.match(describeAIMeshCodeProblem('invalid'), /^That is not an AI mesh code\./)
    // A phone shows codes too, so neither sends the person to a desktop.
    for (const kind of ['incomplete', 'invalid']) assert.doesNotMatch(describeAIMeshCodeProblem(kind), /Desktop/, kind)
    assert.equal(describeAIMeshCodeProblem('invalid'), 'That is not an AI mesh code. A device in the mesh shows one under Add a device.')
  })

  test('codes the mesh itself makes pass, when the SDK is installed', async (t) => {
    const sdk = await import('@p2plabs/peer-llm').catch(() => null)
    if (!sdk?.encodeInvite) {
      t.skip('@p2plabs/peer-llm is not installed')
      return
    }
    for (let i = 0; i < 20; i++) {
      const code = sdk.encodeInvite(randomBytes(32))
      assert.deepEqual(parseAIMeshCode(code), { kind: 'code', code })
      assert.equal(sdk.decodeInvite(parseAIMeshCode(code).code).byteLength, 32)
      // Pasted from a chat, the phone and the SDK read the same code.
      const pasted = ` ${code.slice(0, 20)}\u200b${code.slice(20, 40).toUpperCase()}\u00ad\n${code.slice(40)} `
      assert.deepEqual(parseAIMeshCode(pasted), { kind: 'code', code })
      assert.equal(sdk.encodeInvite(sdk.decodeInvite(pasted)), code)
    }
  })
})

describe('the phone in the mesh', () => {
  test('goes by the phone\'s name, or Phone', () => {
    assert.equal(aiDeviceName('Akhilesh’s iPhone'), 'Akhilesh’s iPhone')
    assert.equal(aiDeviceName('  Pixel   8 \n'), 'Pixel 8')
    assert.equal(aiDeviceName(''), AI_DEFAULT_DEVICE_NAME)
    assert.equal(aiDeviceName(undefined), 'Phone')
    assert.equal(aiDeviceName('\u0000\u0007'), 'Phone')
    assert.equal(aiDeviceName('x'.repeat(100)).length, 64)
  })
})

describe('status', () => {
  test('a status with nothing in it still has lists to draw', () => {
    for (const raw of [{}, { ok: true }, { ok: true, meshes: 'x', peers: 7, models: null }]) {
      assert.deepEqual(shapeAIStatus(raw), { ok: true, code: '', enabled: false, meshes: [], devices: [], strangers: [], publicMesh: NO_PUBLIC, models: [], left: [], local: EMPTY_LOCAL, memoryReaders: NO_READERS })
    }
    assert.deepEqual(shapeAIStatus(null), { ok: false, code: 'FAILED', enabled: false, meshes: [], devices: [], strangers: [], publicMesh: NO_PUBLIC, models: [], left: [], local: EMPTY_LOCAL, memoryReaders: NO_READERS })
    assert.deepEqual(shapeAIStatus('nope'), { ok: false, code: 'FAILED', enabled: false, meshes: [], devices: [], strangers: [], publicMesh: NO_PUBLIC, models: [], left: [], local: EMPTY_LOCAL, memoryReaders: NO_READERS })
    // The router's failure envelope.
    assert.deepEqual(shapeAIStatus({ ok: false, error: 'Locked', code: 'SEAL_KEY_MISSING' }), {
      ok: false, code: 'SEAL_KEY_MISSING', enabled: false, meshes: [], devices: [], strangers: [], publicMesh: NO_PUBLIC, models: [], left: [], local: EMPTY_LOCAL, memoryReaders: NO_READERS
    })
    assert.equal(shapeAIStatus({ ok: false, error: 'Unsupported command: 85' }).code, 'FAILED')
  })

  test('a full status keeps what the screens show and drops the rest', () => {
    const status = shapeAIStatus({
      ok: true,
      enabled: true,
      meshes: [{ id: 'f'.repeat(64), name: 'Home', joinedAt: 1, linked: false }, { id: 'f'.repeat(64) }, { name: 'no id' }],
      peers: [
        { id: STUDIO, scope: 'private', name: 'Studio Mac', app: 'peersky-desktop/1.1.0', lan: true, rtt: 4, roles: { delegate: true, stage: true }, models: [{ id: QWEN, name: 'Qwen3.5-0.8B-Q4_0' }] },
        { id: LAPTOP, scope: 'private', name: '', app: 'peer-llm-cli', lan: false, roles: null, models: [] },
        { id: PHONE, scope: 'private', name: 'Pixel 8', app: 'peersky-mobile/1.1.0', lan: true, roles: { delegate: false, stage: false } },
        { id: STRANGER, scope: 'public', name: 'Somebody', models: [{ id: LLAMA, name: 'Llama' }] },
        { id: STUDIO, scope: 'private', name: 'Twice' },
        { id: 'not a key!', name: 'Broken' }
      ],
      models: [
        { id: QWEN, name: 'Qwen3.5-0.8B-Q4_0', alias: 'qwen3.5-0.8b:q4_0', bytes: 563036064, layers: 24, quant: 'Q4_0', local: false, peers: [{ id: STUDIO, name: 'Studio Mac', scope: 'private' }] },
        // Only a stranger has this one.
        { id: LLAMA, name: 'Llama', peers: [{ id: STRANGER, name: '', scope: 'public' }] },
        { id: QWEN, name: 'Again' },
        { id: '3'.repeat(64), name: 'No size', bytes: -5 }
      ]
    })

    assert.equal(status.ok, true)
    assert.equal(status.enabled, true)
    assert.deepEqual(status.meshes, [{ id: 'f'.repeat(64), name: 'Home' }])
    assert.deepEqual(status.devices, [
      { id: STUDIO, name: 'Studio Mac', lan: true, phone: false, peerLlm: false, lending: true, models: [{ id: QWEN, name: 'Qwen3.5 0.8B', alias: '' }], mark: null },
      { id: LAPTOP, name: '', lan: false, phone: false, peerLlm: true, lending: false, models: [], mark: null },
      { id: PHONE, name: 'Pixel 8', lan: true, phone: true, peerLlm: false, lending: false, models: [], mark: null }
    ])
    assert.deepEqual(status.models, [
      { id: QWEN, name: 'Qwen3.5 0.8B', alias: 'qwen3.5-0.8b:q4_0', quant: 'Q4_0', bytes: 563036064, local: false, devices: [{ id: STUDIO, name: 'Studio Mac' }] },
      { id: '3'.repeat(64), name: 'No size', alias: '', quant: '', bytes: 0, local: false, devices: [] }
    ])
  })

  // A computer names a model by its file: "Qwen3.5-0.8B-Q4_K_M" showed
  // beside the phone's own "Qwen3.5 0.8B" for the same kind of model.
  test('a model reads as the phone names its own, from any device', () => {
    const PHONE_QWEN = 'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517'
    const status = shapeAIStatus({
      ok: true,
      peers: [{ id: STUDIO, scope: 'private', name: 'Studio Mac', roles: { delegate: true }, models: [{ id: QWEN, name: 'Qwen3.5-4B-Q4_K_M', quant: 'Q4_K_M' }, { id: LLAMA, name: 'Qwen3.5-4B-Q8_0', quant: 'Q8_0' }, { id: PHONE_QWEN, name: 'Qwen3.5-0.8B-Q4_K_M' }] }],
      strangers: [{ id: STRANGER, scope: 'public', models: [{ id: LLAMA, name: 'Llama-3.2-3B-Instruct-Q4_K_M' }] }],
      models: [
        { id: QWEN, name: 'Qwen3.5-4B-Q4_K_M', alias: 'qwen3.5-4b:q4_k_m', quant: 'Q4_K_M', peers: [{ id: STUDIO, scope: 'private' }] },
        { id: LLAMA, name: 'Qwen3.5-4B-Q8_0', alias: 'qwen3.5-4b:q8_0', quant: 'Q8_0', peers: [{ id: STUDIO, scope: 'private' }] },
        // The phone's own file on the computer too: the phone's name for it.
        { id: PHONE_QWEN, name: 'Qwen3.5-0.8B-Q4_K_M', alias: 'qwen3.5-0.8b:q4_k_m', local: true }
      ]
    })
    // Two files of one model in a list are told apart by their quants.
    assert.deepEqual(status.models.map((model) => model.name), ['Qwen3.5 4B Q4_K_M', 'Qwen3.5 4B Q8_0', 'Qwen3.5 0.8B'])
    assert.deepEqual(status.devices[0].models.map((model) => model.name), ['Qwen3.5 4B Q4_K_M', 'Qwen3.5 4B Q8_0', 'Qwen3.5 0.8B'])
    assert.deepEqual(status.strangers[0].models.map((model) => model.name), ['Llama 3.2 3B Instruct'])
    assert.equal(describeAIDeviceModels(status.devices[0]), 'Qwen3.5 4B Q4_K_M, Qwen3.5 4B Q8_0, Qwen3.5 0.8B')

    // An answer's line names its model the same way, from a plan or a route.
    assert.equal(aiAnswerModelName({ id: QWEN, name: 'Qwen3.5-4B-Q4_K_M', alias: 'qwen3.5-4b:q4_k_m' }), 'Qwen3.5 4B')
    assert.equal(aiAnswerModelName({ id: PHONE_QWEN, name: 'Qwen3.5-0.8B-Q4_K_M' }), 'Qwen3.5 0.8B')
    assert.equal(aiRouteModelName({ choice: { model: { id: QWEN, name: 'Qwen3.5-4B-Q4_K_M' } } }), 'Qwen3.5 4B')
    assert.equal(aiRouteModelName({ model: { name: 'Mistral-7B-Instruct-v0.3.Q4_K_M.gguf' } }), 'Mistral 7B Instruct v0.3')
    assert.equal(describeAIAnswerLine(aiAnswerModelName({ name: 'Qwen3.5-4B-Q4_K_M' }), { executorName: 'Studio Mac' }), 'Qwen3.5 4B · On Studio Mac')
    // With no name, the mesh's alias; with nothing, nothing.
    assert.equal(aiAnswerModelName({ alias: 'gemma3:4b' }), 'gemma3:4b')
    assert.equal(aiAnswerModelName({ name: 'Bad\u202e\nname' }), 'Bad name')
    assert.equal(aiAnswerModelName(null), '')
  })

  test('marks, strangers and the public mesh\'s count are kept, checked', () => {
    const AWAY = '9'.repeat(64)
    const status = shapeAIStatus({
      ok: true,
      peers: [{ id: STUDIO, scope: 'private', name: 'Studio Mac', mark: 'never' }, { id: LAPTOP, scope: 'private', name: 'Laptop', mark: 'block' }],
      offline: [{ id: PHONE, name: 'Pixel 8', mark: 'prefer' }],
      publicMesh: { enabled: true, use: true, connected: true, seen: 7, lending: 9 },
      strangers: [
        { id: STRANGER, scope: 'public', name: 'Somebody', roles: { delegate: true }, trust: 0.618, models: [{ id: LLAMA, name: 'Llama' }], mark: 'prefer' },
        { id: STRANGER, scope: 'public' },
        { id: STUDIO, scope: 'public' },
        { id: 'not a key!', scope: 'public' },
        { id: LLAMA, scope: 'private' }
      ],
      // Marked here: a stranger not connected now, and the person's own
      // devices, which are listed as theirs.
      marks: [{ id: AWAY, mark: 'never' }, { id: STUDIO, mark: 'never' }, { id: PHONE, mark: 'prefer' }, { id: 'b'.repeat(64), mark: 'nope' }]
    })
    assert.deepEqual(status.devices.map((d) => [d.name, d.mark]), [['Studio Mac', 'never'], ['Laptop', null], ['Pixel 8', 'prefer']])
    assert.deepEqual(status.strangers, [
      { id: STRANGER, lending: true, models: [{ id: LLAMA, name: 'Llama', alias: '' }], score: 62, mark: 'prefer' },
      { id: AWAY, lending: false, models: [], score: null, mark: 'never', offline: true }
    ])
    // Never more lending than seen.
    assert.deepEqual(status.publicMesh, { connected: true, seen: 7, lending: 7 })
    assert.deepEqual(shapeAIStatus({ ok: true, publicMesh: { connected: 'yes', seen: -1, lending: 1.5 } }).publicMesh, NO_PUBLIC)
  })

  test('names from other devices are one plain line', () => {
    const status = shapeAIStatus({
      ok: true,
      peers: [
        { id: STUDIO, name: 'Studio\nMac\u0000' },
        // Direction marks could make one name read as another.
        { id: LAPTOP, name: '\u202eMacBook\u2066 Air\u200b' },
        { id: PHONE, name: '😀'.repeat(70) }
      ]
    })
    assert.equal(status.devices[0].name, 'Studio Mac')
    assert.equal(status.devices[1].name, 'MacBook Air')
    // Cut by character, never through the middle of an emoji.
    assert.equal(Array.from(status.devices[2].name).length, 64)
    assert.ok(Array.from(status.devices[2].name).every((character) => character === '😀'))
  })

  test('AI on here and off in the backend is turned on again, and a start that failed shows until asked again', () => {
    const off = shapeAIStatus({ ok: true, enabled: false })
    const on = shapeAIStatus({ ok: true, enabled: true, meshes: [{ id: 'f'.repeat(64) }] })
    const unread = shapeAIStatus({ ok: false, code: 'ERR_FAILED' })
    // Off here: shown as the backend says, on or not.
    assert.equal(aiStatusStep(off, { on: false }), 'show')
    assert.equal(aiStatusStep(on, { on: false }), 'show')
    assert.equal(aiStatusStep(off), 'show')
    // On in both, or nothing read: nothing to do.
    assert.equal(aiStatusStep(on, { on: true, failure: 'SEAL_KEY_MISSING' }), 'show')
    assert.equal(aiStatusStep(unread, { on: true }), 'show')
    assert.equal(aiStatusStep(null, { on: true }), 'show')
    // A backend that started again without the app hears it again.
    assert.equal(aiStatusStep(off, { on: true }), 'start')
    // After a start that failed, only when asked: a visit, or Try again.
    assert.equal(aiStatusStep(off, { on: true, failure: 'SEAL_KEY_MISSING' }), 'failed')
    assert.equal(aiStatusStep(off, { on: true, failure: 'SEAL_KEY_MISSING', retry: true }), 'start')

    // The switch stays on and the screens say why.
    const failed = failedAIStart(off, 'SEAL_KEY_MISSING')
    assert.deepEqual(failed, { ok: false, code: 'SEAL_KEY_MISSING', enabled: true, meshes: [], devices: [], strangers: [], publicMesh: NO_PUBLIC, models: [], left: [], local: EMPTY_LOCAL, memoryReaders: NO_READERS })
    assert.equal(aiChatAvailability(failed), 'error')
    assert.match(describeAIError(failed.code), /secure storage/)
    assert.equal(failedAIStart(off, 'not a code!').code, 'FAILED')
    assert.deepEqual(failedAIStart(null, ''), { ok: false, code: 'FAILED', enabled: true, meshes: [], devices: [], strangers: [], publicMesh: NO_PUBLIC, models: [], left: [], local: EMPTY_LOCAL, memoryReaders: NO_READERS })
  })

  test('the AI app knows what it can do with it', () => {
    const base = { ok: true, code: '', enabled: true, meshes: [{ id: 'm', name: '' }], devices: [], models: [] }
    assert.equal(aiChatAvailability(null), 'loading')
    assert.equal(aiChatAvailability({ ...base, ok: false }), 'error')
    assert.equal(aiChatAvailability({ ...base, enabled: false }), 'off')
    assert.equal(aiChatAvailability({ ...base, meshes: [] }), 'no-mesh')
    // A model on this phone answers with no mesh at all.
    assert.equal(aiChatAvailability({ ...base, meshes: [], models: [{ id: QWEN, local: true }] }), 'ready')
    assert.equal(aiChatAvailability(base), 'waiting')
    assert.equal(aiChatAvailability({ ...base, devices: [{ id: STUDIO, lending: true, models: [] }] }), 'no-models')
    assert.equal(aiChatAvailability({ ...base, devices: [{ id: STUDIO, lending: true, models: [] }], models: [{ id: QWEN }] }), 'ready')
    // Devices with models, none of them lending: a laptop on battery, say.
    const laptop = { id: LAPTOP, lending: false, models: [{ id: QWEN, name: 'Qwen' }] }
    assert.equal(aiChatAvailability({ ...base, devices: [laptop] }), 'not-lending')
    assert.equal(aiChatAvailability({ ...base, devices: [laptop, { id: PHONE, lending: false, models: [] }] }), 'not-lending')
    assert.equal(aiChatAvailability({ ...base, devices: [laptop], models: [{ id: LLAMA }] }), 'ready')
    assert.equal(aiChatAvailability(shapeAIStatus({
      enabled: true,
      meshes: [{ id: 'f'.repeat(64) }],
      peers: [{ id: LAPTOP, name: 'Laptop', roles: { delegate: false }, models: [{ id: QWEN, name: 'Qwen' }] }]
    })), 'not-lending')
    assert.equal(aiChatAvailability(shapeAIStatus({ enabled: true, meshes: [{ id: 'f'.repeat(64) }] })), 'waiting')
    // The phone with the model is locked, or PeerSky is closed on it.
    const away = { enabled: true, meshes: [{ id: 'f'.repeat(64) }], offline: [{ id: PHONE, name: 'iPhone' }] }
    assert.equal(aiChatAvailability(shapeAIStatus(away)), 'waiting')
    assert.equal(aiChatAvailability(shapeAIStatus({ ...away, peers: [{ id: LAPTOP, name: 'Laptop', models: [] }] })), 'no-models')
  })
})

describe('devices and models in words', () => {
  test('a device by its name, or by the start of its key', () => {
    assert.equal(aiDeviceLabel({ id: STUDIO, name: 'Studio Mac' }), 'Studio Mac')
    assert.equal(aiDeviceLabel({ id: LAPTOP, name: '' }), 'Device bbbbbb')
    assert.equal(aiDeviceLabel({}), 'Device')
    // A wait names the person's devices and why, worded as the other steps
    // AI Chat shows are.
    const wait = (why, ...names) => ({ reason: 'busy', ahead: 0, why, devices: names.map((name) => ({ name, why })) })
    assert.equal(describeAIWait(wait('memory', 'Studio')), 'Waiting for Studio to free up memory')
    assert.equal(describeAIWait(wait('memory', 'Studio', 'Laptop')), 'Waiting for Studio, Laptop to free up memory')
    assert.equal(describeAIWait(wait('loading', 'Studio')), 'Loading the model on Studio')
    assert.equal(describeAIWait(wait('loading', 'Studio'), { model: 'Qwen3.5 9B' }), 'Loading Qwen3.5 9B on Studio')
    assert.equal(describeAIWait(wait('slots', 'Studio')), 'Waiting for Studio to finish other requests')
    assert.equal(describeAIWait({ reason: 'busy', ahead: 0 }), 'Waiting for one of your devices to be free')
    assert.equal(describeAIWait({ reason: 'memory', ahead: 1, devices: [{ name: 'Studio' }] }), 'Waiting for another answer on Studio to finish')
    assert.equal(describeAIWait({ reason: 'memory', ahead: 1 }), 'Waiting for another answer to finish')
    // The device running an answer went quiet and the mesh still tries: said
    // with its name, never a stranger's, and never mistaken for a wait for
    // memory.
    assert.equal(describeAIWait({ reason: 'silent', ahead: 0, devices: [{ name: 'Laptop' }] }), 'Laptop is not answering. Still trying.')
    assert.equal(describeAIWait({ reason: 'silent', ahead: 0 }), 'A device is not answering. Still trying.')
    assert.equal(describeAIWait({ reason: 'silent', ahead: 0, devices: [{ name: 'Laptop' }, { name: 'Studio' }] }), 'A device is not answering. Still trying.')
    // The model loading on this phone itself: the backend names no device.
    assert.equal(describeAIWait({ reason: 'busy', ahead: 0, why: 'loading' }, { model: 'Qwen3.5 0.8B' }), 'Loading Qwen3.5 0.8B')
    assert.equal(describeAIWait({ reason: 'busy', ahead: 0, why: 'loading' }), 'Loading the model')
    assert.deepEqual(shapeAIWaiting({ reason: 'busy', ahead: 0, why: 'loading' }), { reason: 'busy', why: 'loading' })
    // A why with no device to name, or one not known, gives the general words.
    assert.equal(describeAIWait({ reason: 'busy', why: 'memory' }), 'Waiting for one of your devices to be free')
    assert.equal(describeAIWait({ reason: 'busy', why: 'hungry', devices: [{ name: 'Studio' }] }), 'Waiting for one of your devices to be free')
    // A stranger's device, left out of devices: never "loading" here.
    assert.equal(describeAIWait({ reason: 'busy', why: 'loading', devices: [] }), 'Waiting for one of your devices to be free')
    assert.equal(describeAIWait(null), '')
    assert.deepEqual(shapeAIWaiting({ reason: 'busy', why: 'memory', devices: [{ name: 'Studio\u0000 Mac', why: 'memory', id: 'x' }] }), { reason: 'busy', why: 'memory', devices: [{ name: 'Studio Mac', why: 'memory' }] })
    // The wait for memory that ended: where to close apps.
    assert.equal(describeAIError('ERR_BUSY', '', { why: 'memory', device: 'Studio' }), 'Studio is short of memory. Close some apps there, or pick a smaller model.')
    assert.equal(describeAIError('ERR_BUSY', '', { why: 'slots', device: 'Studio' }), 'Your devices are busy. Try again in a moment.')
    assert.equal(describeAIError('ERR_BUSY'), 'Your devices are busy. Try again in a moment.')

    // On the local network: over Wi-Fi only when this phone is on Wi-Fi.
    assert.equal(describeAIDeviceConnection({ lan: true }), 'Online on the local network')
    assert.equal(describeAIDeviceConnection({ lan: true }, { wifi: true }), 'Online on Wi-Fi')
    assert.equal(describeAIDeviceConnection({ lan: false }, { wifi: true }), 'Online')
    assert.equal(describeAIDeviceConnection({ lan: false }), 'Online')
  })

  test('what a device runs and where a model is', () => {
    assert.equal(describeAIDeviceModels({ models: [] }), 'No models yet')
    assert.equal(describeAIDeviceModels({ models: [{ id: QWEN, name: 'Qwen3.5-0.8B-Q4_0' }, { id: LLAMA, name: '', alias: 'llama3.2:q4_k_m' }] }), 'Qwen3.5-0.8B-Q4_0, llama3.2:q4_k_m')
    assert.equal(describeAIDeviceModels({ lending: true, models: [{ id: QWEN, name: 'Qwen3.5-0.8B-Q4_0' }] }), 'Qwen3.5-0.8B-Q4_0')
    // It has a model, and lends nothing now: a laptop on battery, say.
    assert.equal(describeAIDeviceModels({ lending: false, models: [{ id: QWEN, name: 'Qwen3.5-0.8B-Q4_0' }] }), 'Not lending its models right now')
    assert.equal(describeAIDeviceModels({ lending: false, models: [] }), 'No models yet')
    assert.equal(aiModelLabel({ id: QWEN, name: '', alias: '' }), '111111111111')
    assert.equal(describeAIModelDevices({ devices: [] }), '')
    assert.equal(describeAIModelDevices({ devices: [{ id: STUDIO, name: 'Studio Mac' }] }), 'On Studio Mac')
    assert.equal(describeAIModelDevices({ devices: [{ id: STUDIO, name: 'Studio Mac' }, { id: LAPTOP, name: '' }] }), 'On Studio Mac and 1 more')
    assert.equal(describeAIModelDevices({ devices: [{ id: LAPTOP, name: '' }, { id: STUDIO }, { id: PHONE }] }), 'On Device bbbbbb and 2 more')
    // Every place it is, this phone first: the menu promises none.
    assert.equal(describeAIModelDevices({ local: true, devices: [] }), 'On this phone')
    assert.equal(describeAIModelDevices({ local: true, devices: [{ id: STUDIO, name: 'Studio Mac' }] }), 'On this phone and Studio Mac')
    assert.equal(describeAIModelDevices({ local: true, devices: [{ id: STUDIO, name: 'Studio Mac' }, { id: LAPTOP, name: '' }] }), 'On this phone and 2 more')
    assert.equal(formatAIModelSize(563036064), '537 MB')
    assert.equal(formatAIModelSize(4.7 * 1024 ** 3), '4.7 GB')
    assert.equal(formatAIModelSize(0), '')
    assert.equal(formatAIModelSize(undefined), '')
  })
})

describe('a long device list', () => {
  const device = (i, models = []) => ({ id: String(i).padStart(64, 'a'), name: `Desk ${String(i).padStart(2, '0')}`, models })

  test('a short one shows whole, a long one a few rows and a search by name or model', () => {
    assert.equal(AI_LIST_LONG, 8)
    const few = Array.from({ length: AI_LIST_LONG }, (_, i) => device(i))
    assert.deepEqual(aiListView(few), { rows: few, long: false, query: false, total: 8, found: 8, more: 0 })
    assert.deepEqual(aiListView(null).rows, [])
    const many = Array.from({ length: 30 }, (_, i) => device(i, i % 3 === 0 ? [{ id: 'q', name: 'Qwen3.5-4B-Q4_K_M', alias: 'qwen3.5-4b:q4_k_m' }] : [{ id: 'l', name: 'Llama-3.2-1B', alias: '' }]))
    many[4] = { ...many[4], name: 'Café Mac' }
    let view = aiListView(many)
    assert.deepEqual({ ...view, rows: view.rows.length }, { rows: 8, long: true, query: false, total: 30, found: 30, more: 22 })
    assert.deepEqual(view.rows, many.slice(0, 8))
    assert.equal(describeAIListShown(view), 'Showing 8 of 30')
    assert.equal(describeAIListFound(view), '')
    // Show more: as many again, until all show.
    view = aiListView(many, { shown: 16 })
    assert.equal(view.rows.length, 16)
    assert.equal(describeAIListShown(view), 'Showing 16 of 30')
    view = aiListView(many, { shown: 64 })
    assert.equal(view.more, 0)
    assert.equal(describeAIListShown(view), '')
    for (const shown of [0, -3, 2.5, '20', NaN]) assert.equal(aiListView(many, { shown }).rows.length, AI_LIST_LONG, String(shown))
    // By a model's name or alias, or the name, any case, no accents; every
    // word typed is found in one of them.
    view = aiListView(many, { query: 'QWEN' })
    assert.deepEqual([view.found, view.rows.length, view.more], [10, 8, 2])
    assert.equal(describeAIListFound(view), 'Matching devices: 10')
    assert.equal(aiListView(many, { query: 'q4_k_m' }).found, 10)
    assert.deepEqual(aiListView(many, { query: ' desk  07 ' }).rows, [many[7]])
    assert.deepEqual(aiListView(many, { query: 'desk 09 qwen' }).rows, [many[9]])
    assert.equal(aiListView(many, { query: 'desk 10 qwen' }).found, 0)
    assert.deepEqual(aiListView(many, { query: 'cafe' }).rows, [many[4]])
    assert.equal(describeAIListFound(aiListView(many, { query: 'nothing here' })), 'No device has that name or model.')
    // Being searched, a short list keeps its box; spaces are no search.
    assert.equal(aiListView(few, { query: 'desk 03' }).long, true)
    assert.equal(aiListView(few, { query: '  ' }).long, false)
    // A stranger is found by the name its row shows.
    const strangers = Array.from({ length: 12 }, (_, i) => ({ id: (0x100000 + i).toString(16).padEnd(64, 'b'), models: [], lending: false, score: null, mark: null }))
    assert.deepEqual(aiListView(strangers, { query: 'stranger 100005', name: aiStrangerLabel }).rows, [strangers[5]])
    // Hundreds of devices: a few rows of them are drawn.
    const lots = Array.from({ length: 800 }, (_, i) => device(i, [{ id: 'q', name: 'Qwen3.5-4B', alias: '' }]))
    assert.equal(aiListView(lots, { query: 'qwen' }).rows.length, AI_LIST_LONG)
  })

  test('says what it found and shows in the language picked', () => {
    const catalog = (code) => JSON.parse(readFileSync(new URL(`../../app/i18n/locales/${code}.json`, import.meta.url), 'utf8'))
    registerCatalogs({ de: () => catalog('de') })
    try {
      setLanguage('de')
      const many = Array.from({ length: 12 }, (_, i) => device(i))
      assert.equal(describeAIListShown(aiListView(many)), catalog('de')['Showing {shown} of {count}'].replace('{shown}', '8').replace('{count}', '12'))
      assert.equal(describeAIListFound(aiListView(many, { query: 'desk 1' })), catalog('de')['Matching devices: {count}'].replace('{count}', '3'))
      assert.equal(describeAIListFound(aiListView(many, { query: 'zzz' })), catalog('de')['No device has that name or model.'])
    } finally {
      setLanguage('en')
    }
  })
})

describe('Prefer, Auto and Never use', () => {
  test('a device\'s choices, and its row says the one picked', () => {
    assert.deepEqual(aiDeviceMarkChoices().map((c) => [c.id, c.title]), [['prefer', 'Prefer'], ['normal', 'Auto'], ['never', 'Never use']])
    assert.ok(aiDeviceMarkChoices().every((c) => c.description.length > 0))
    assert.equal(describeAIDeviceMark({ mark: 'prefer' }), 'Preferred by you')
    assert.equal(describeAIDeviceMark({ mark: 'never' }), 'Never used')
    for (const mark of [null, undefined, 'block', 'constructor']) assert.equal(describeAIDeviceMark({ mark }), '')
  })

  test('a stranger by the start of its key, what it lends and its score', () => {
    assert.equal(aiStrangerLabel({ id: STRANGER }), `Stranger ${STRANGER.slice(0, 6)}`)
    assert.equal(describeAIStranger({ id: STRANGER, lending: true, models: [{ id: LLAMA, name: 'Llama' }], score: 62 }), 'Llama, Score 62/100')
    assert.equal(describeAIStranger({ id: STRANGER, lending: false, models: [{ id: LLAMA, name: 'Llama' }], score: 50 }), 'Not lending its models right now, Score 50/100')
    assert.equal(describeAIStranger({ id: STRANGER, lending: false, models: [], score: null }), 'No models yet')
    assert.equal(describeAIStranger({ id: STRANGER, offline: true, mark: 'never' }), 'Offline')
  })

  test('how many devices the phone sees on the public mesh, and how many lend', () => {
    assert.equal(describeAIPublicMesh({ connected: false, seen: 3, lending: 1 }), '')
    assert.equal(describeAIPublicMesh(null), '')
    assert.equal(describeAIPublicMesh({ connected: true, seen: 0, lending: 0 }), 'No public devices found yet.')
    assert.equal(describeAIPublicMesh({ connected: true, seen: 12, lending: 3 }), 'Seen on the public mesh now: 12\nLending models: 3')
  })

  test('the AI app says when its devices with models are set to Never use, not that there are none', () => {
    const base = shapeAIStatus({ ok: true, enabled: true, meshes: [{ id: 'f'.repeat(64), name: 'Home' }], peers: [] })
    const studio = { id: STUDIO, name: 'Studio', lending: true, models: [{ id: QWEN, name: 'Qwen', alias: '' }], mark: 'never' }
    assert.equal(aiChatAvailability({ ...base, devices: [studio] }), 'never-used')
    assert.equal(describeAINeverUsed({ ...base, devices: [studio] }), 'Studio has a model, but you set it to Never use.')
    // Lending nothing comes first; marked prefer or normal, it has no models to give.
    assert.equal(aiChatAvailability({ ...base, devices: [studio, { ...studio, id: LAPTOP, lending: false, mark: null }] }), 'not-lending')
    assert.equal(aiChatAvailability({ ...base, devices: [{ ...studio, mark: 'prefer' }] }), 'no-models')
  })

  test('the only devices with a model set to Never use are named, not "no device has this model"', () => {
    const never = { reason: 'no-model', cause: 'never-used', device: 'Studio' }
    assert.equal(aiNoRouteReason(never), 'never-used')
    assert.equal(describeAIError('ERR_NO_ROUTE', 'never-used', never), 'Studio has a model, but you set it to Never use.')
    assert.equal(describeAIError('ERR_NO_ROUTE', 'never-used'), 'A device in your mesh has a model, but you set it to Never use.')
  })

  test('a chat kept to the person\'s own devices that only a stranger\'s could run says so, not memory', () => {
    for (const reply of [{ reason: 'not-enough-memory', cause: 'own-only' }, { reason: 'no-model', cause: 'own-only' }]) {
      assert.equal(aiNoRouteReason(reply), 'own-only')
      assert.equal(describeAIError('ERR_NO_ROUTE', aiNoRouteReason(reply), reply), 'None of your own devices can answer this now. A question with your files, pictures, notes or AI memory never goes to the public mesh.')
    }
    assert.equal(describeAIError('ERR_NO_ROUTE', aiNoRouteReason({ reason: 'not-enough-memory', cause: 'memory' })), 'Your devices do not have enough memory for this model.')
  })
})

describe('where an answer ran', () => {
  const devices = [{ id: STUDIO, name: 'Studio Mac' }, { id: LAPTOP, name: '' }]

  test('on one device, by the name this phone knows it by', () => {
    assert.equal(describeAIRoute({ mode: 'delegate', executor: STUDIO, executorName: 'Studio', local: false, stages: [{ id: STUDIO }] }, devices), 'On Studio Mac')
    // A device not listed yet goes by the name in the route.
    assert.equal(describeAIRoute({ mode: 'delegate', executor: 'e'.repeat(64), executorName: 'Office PC', stages: [] }, devices), 'On Office PC')
    // The mesh names a device with no name "Device" and its key, in English.
    assert.equal(describeAIRoute({ mode: 'delegate', executor: LAPTOP, executorName: 'Device bbbbbb' }, devices), 'On Device bbbbbb')
    assert.equal(describeAIRoute({ mode: 'delegate', executor: 'e'.repeat(64) }, []), 'On Device eeeeee')
  })

  test('split across devices', () => {
    const stages = [{ id: STUDIO, layers: 12 }, { id: LAPTOP, layers: 8 }, { id: PHONE, layers: 4 }]
    assert.equal(describeAIRoute({ mode: 'pipeline', executor: STUDIO, executorName: 'Studio Mac', stages }, devices), 'On Studio Mac, split across 3 devices')
    // A pipeline of one is just that device.
    assert.equal(describeAIRoute({ mode: 'pipeline', executor: STUDIO, stages: [{ id: STUDIO }] }, devices), 'On Studio Mac')
    // The final route says how the device that ran it did: here it was the
    // head of a pipeline of its own.
    assert.equal(describeAIRoute({ mode: 'delegate', executor: STUDIO, stages: [{ id: STUDIO }], served: { mode: 'pipeline', stages: 2 } }, devices), 'On Studio Mac, split across 2 devices')
    assert.equal(describeAIRoute({ mode: 'delegate', served: { mode: 'pipeline', stages: [{}, {}, {}, {}] } }, []), 'Split across 4 devices')
    assert.equal(describeAIRoute({ mode: 'delegate', executor: STUDIO, served: { mode: 'delegate', stages: 1 } }, devices), 'On Studio Mac')
    // What it did beats what this phone planned.
    assert.equal(describeAIRoute({ mode: 'pipeline', executor: STUDIO, stages, served: { mode: 'delegate', stages: 1 } }, devices), 'On Studio Mac')
    assert.equal(describeAIRoute({ mode: 'pipeline', executor: STUDIO, stages, served: { mode: 'pipeline', stages: 2 } }, devices), 'On Studio Mac, split across 2 devices')
    // A served with no mode says nothing, and the plan stands.
    assert.equal(describeAIRoute({ mode: 'pipeline', executor: STUDIO, stages, served: { stages: 1 } }, devices), 'On Studio Mac, split across 3 devices')
  })

  test('a device that reads experts from its disk says so', () => {
    assert.equal(describeAIRoute({ mode: 'delegate', executor: STUDIO, stages: [{ id: STUDIO }], storage: true }, devices), 'On Studio Mac, from disk')
    const stages = [{ id: LAPTOP, layers: 12 }, { id: STUDIO, layers: 12 }]
    assert.equal(describeAIRoute({ mode: 'pipeline', executor: STUDIO, stages, storage: true }, devices), 'On Studio Mac, split across 2 devices, from disk')
    // Only true counts, and a route with nowhere to name stays empty.
    assert.equal(describeAIRoute({ mode: 'delegate', executor: STUDIO, storage: 'yes' }, devices), 'On Studio Mac')
    assert.equal(describeAIRoute({ storage: true }, devices), '')
  })

  test('nothing to say without a route', () => {
    assert.equal(describeAIRoute(null), '')
    assert.equal(describeAIRoute(undefined, devices), '')
    assert.equal(describeAIRoute('Studio'), '')
    assert.equal(describeAIRoute({}), '')
  })

  // An agent's answer on the phone's own model said "Qwen3.5 0.8B ·
  // sdk_gphone16k_arm64", and one from the mesh "USERA Desk" with no "On".
  test('the line above an answer, an agent\'s or a picture\'s too: the model, then where it ran', () => {
    assert.equal(describeAIAnswerLine('Qwen3.5 0.8B', { local: true }), 'Qwen3.5 0.8B · On this phone')
    assert.equal(describeAIAnswerLine('Qwen3.5 0.8B', { executorName: 'USERA Desk' }), 'Qwen3.5 0.8B · On USERA Desk')
    assert.equal(describeAIAnswerLine('Qwen3 8B', { mode: 'delegate', executor: STUDIO, executorName: 'Studio' }, devices), 'Qwen3 8B · On Studio Mac')
    // Where is not known yet, or no model is named.
    assert.equal(describeAIAnswerLine('Qwen3.5 0.8B', { local: false, executorName: '' }), 'Qwen3.5 0.8B')
    assert.equal(describeAIAnswerLine('', { local: true }), 'On this phone')
    assert.equal(describeAIAnswerLine(undefined, null), '')
  })
})

describe('errors', () => {
  test('the mesh\'s codes and the backend\'s are put into words', () => {
    const cases = [
      ['ERR_BAD_CODE', /typo or is cut short/],
      ['BAD_CODE', /typo or is cut short/],
      ['ERR_NO_ROUTE', /^No device in your mesh can run this model right now\.$/],
      ['ERR_NO_ROUTE', /^Your devices do not have enough memory for this model\.$/, 'not-enough-memory'],
      ['ERR_NO_ROUTE', /^No device in your mesh has this model now\.$/, 'unknown-model'],
      ['ERR_NO_ROUTE', /^No device in your mesh can run this model right now\.$/, 'no-executor'],
      ['ERR_NO_MODEL', /^No device in your mesh has this model now\.$/],
      ['ERR_NOT_CONNECTED', /went offline/],
      ['ERR_PEER_GONE', /went offline/],
      ['ERR_TIMEOUT', /stopped responding/],
      ['ERR_BUSY', /busy/],
      ['TOO_MANY_STREAMS', /busy/],
      ['ERR_NOT_SERVING', /^That device is not lending its models right now\.$/],
      ['ERR_CONTEXT', /^This is too long for the model\. Try a shorter message or start a new chat\.$/],
      ['ERR_TOO_LARGE', /too long for the model/],
      ['ERR_FRAME_TOO_LARGE', /too long for the model/],
      // The answer grew past what the mesh lets one hold, not the question.
      ['ERR_TOO_LONG', /^The answer got too long, so it was stopped\.$/],
      ['ERR_ENGINE_CRASHED', /^The model could not finish this answer\. Try again\.$/],
      ['ERR_ENGINE_START', /could not finish/],
      ['ERR_NO_ENGINE', /could not finish/],
      ['ERR_STAGE_FAILED', /could not finish/],
      // A device lending its memory to the answer went away or crashed.
      ['ERR_STAGE_ENDED', /could not finish/],
      ['ERR_STAGE_CRASHED', /could not finish/],
      ['ERR_NO_TRANSPORT', /could not finish/],
      ['ERR_BAD_LAYOUT', /could not finish/],
      // The desktop running it could not set up the split it planned.
      ['ERR_BAD_PLAN', /could not finish/],
      ['ERR_BAD_ROUTE', /could not finish/],
      ['ERR_NOT_READY', /could not finish/],
      ['ERR_MODEL', /could not finish/],
      ['ERR_GGUF', /could not finish/],
      ['ERR_GGUF_NEED_MORE', /could not finish/],
      ['ERR_CLOSED', /^The answer was cut off\. Try again\.$/],
      ['ERR_NOT_FOUND', /cut off/],
      ['ERR_LEFT', /cut off/],
      ['ERR_AI_DISABLED', /^Turn on AI in Settings first\.$/],
      ['NO_MESH', /^Create or join a mesh first\.$/],
      ['ERR_TOO_MANY_MESHES', /^This phone is in too many meshes\. Leave one first\.$/],
      ['SEAL_KEY_MISSING', /secure storage/],
      ['err_no_route', /can run this model/]
    ]
    for (const [code, expected, reason] of cases) assert.match(describeAIError(code, reason), expected, code)
  })

  test('no route says why, by the finer cause when the backend sends one', () => {
    const cases = [
      [{ reason: 'not-enough-memory', cause: 'memory' }, 'Your devices do not have enough memory for this model.'],
      [{ reason: 'not-enough-memory', cause: 'latency', bound: 2000 }, 'Your devices with this model are too slow to reach from here.'],
      [{ reason: 'not-enough-memory', cause: 'stage-latency', bound: 25 }, 'Your devices could split this model, but the connection between them is too slow.'],
      [{ reason: 'not-enough-memory', cause: 'no-lenders' }, 'This model is too big for one device, and no other device lends its memory.'],
      [{ reason: 'not-enough-memory', cause: 'engine' }, 'Update PeerSky Desktop on all your computers to split this model.'],
      // No device can lead a split: no more to say than that nothing can run it.
      [{ reason: 'not-enough-memory', cause: 'no-head' }, 'No device in your mesh can run this model right now.'],
      // A cause not known here leaves the reason to speak.
      [{ reason: 'not-enough-memory', cause: 'something-new' }, 'Your devices do not have enough memory for this model.'],
      [{ reason: 'unknown-model' }, 'No device in your mesh has this model now.'],
      [{ reason: 'no-executor', cause: 7 }, 'No device in your mesh can run this model right now.'],
      [{}, 'No device in your mesh can run this model right now.'],
      [null, 'No device in your mesh can run this model right now.']
    ]
    for (const [reply, expected] of cases) {
      assert.equal(describeAIError('ERR_NO_ROUTE', aiNoRouteReason(reply)), expected, JSON.stringify(reply))
    }
    // A cause is read for no route only.
    assert.equal(describeAIError('ERR_TIMEOUT', 'latency'), 'The device answering stopped responding.')
    // One of the person's devices has a model and lends nothing now: it is
    // named, with why when it says, never "no device has this model".
    const idle = (device, why) => ({ reason: 'no-model', cause: 'not-lending', device, why })
    assert.equal(aiNoRouteReason(idle('Studio', 'off')), 'not-lending')
    assert.equal(describeAIError('ERR_NO_ROUTE', 'not-lending', idle('Studio', 'off')), 'Studio has a model but has lending turned off.')
    assert.equal(describeAIError('ERR_NO_ROUTE', 'not-lending', idle('Studio', 'battery')), 'Studio has a model but does not lend it on battery.')
    assert.equal(describeAIError('ERR_NO_ROUTE', 'not-lending', idle('Studio', 'hot')), 'Studio has a model but is not lending it now.')
    assert.equal(describeAIError('ERR_NO_ROUTE', 'not-lending', idle('Device 1a2b3c')), 'Device 1a2b3c has a model but is not lending it now.')
    assert.equal(describeAIError('ERR_NO_ROUTE', 'not-lending'), 'A device in your mesh has a model but is not lending it now.')
  })

  test('a stop is not a failure, and anything unknown is said plainly', () => {
    assert.equal(describeAIError('ERR_ABORTED'), 'Stopped')
    assert.equal(isAIStopCode('ERR_ABORTED'), true)
    assert.equal(isAIStopCode('CANCELLED'), true)
    assert.equal(isAIStopCode('ERR_TIMEOUT'), false)
    // Left PeerSky while it came: the answer cut off for that is their stop,
    // and only then. A device gone or a crash still failed.
    assert.equal(isAIStopCode('ERR_CLOSED'), false)
    assert.equal(isAIStopCode('ERR_NOT_FOUND'), false)
    assert.equal(isAIStopCode('ERR_CLOSED', { left: true }), true)
    assert.equal(isAIStopCode('ERR_NOT_FOUND', { left: true }), true)
    assert.equal(isAIStopCode('ERR_ABORTED', { left: true }), true)
    for (const code of ['ERR_PEER_GONE', 'ERR_NOT_CONNECTED', 'ERR_ENGINE', 'ERR_ENGINE_CRASHED', 'ERR_TIMEOUT', 'FAILED', '', undefined]) {
      assert.equal(isAIStopCode(code, { left: true }), false, String(code))
    }
    assert.equal(isAIStopCode('ERR_CLOSED', { left: 'yes' }), false)
    // A request the backend turned down is a mistake here, not the person's.
    for (const code of ['ERR_SOMETHING_NEW', 'ERR_BAD_REQUEST', 'FAILED', '', undefined, null, 7, 'not a code!', 'x'.repeat(100)]) {
      assert.equal(describeAIError(code), 'Something went wrong', String(code))
    }
  })

  // A code that comes up here is put into words, or is one of these: a
  // request this phone got wrong, or a failure with nothing more to say.
  // ERR_NOT_SHARING is mesh memory's, which the phone asks only for AI
  // Chat's memory and shows no failure of.
  const SAID_PLAINLY = new Set(['ERR_BAD_REQUEST', 'ERR_FAILED', 'ERR_MESH', 'ERR_NOT_SHARING'])
  // ERR_RELAY_REFUSED closes a socket to a relay that is not one of the
  // person's own devices, inside hyperdht (peer-llm's lib/relay.js). That
  // connection is dropped and tried again later: no answer or request fails
  // with it.
  const NEVER_SHOWN = new Set(['ERR_RELAY_REFUSED'])
  const codesIn = (text) => [...text.matchAll(/'(ERR_[A-Z0-9_]+)'/g)].map((match) => match[1])
  // An agent's codes have their words with the agent screens (app/ai/
  // agent-words.mjs). What a tool answers a model with is never shown as a
  // code: the person reads the step's own words ("Could not read
  // example.com"). ERR_BAD_STATE, a saved run that cannot be read, has
  // nothing more to say, and Go on then asks the question again.
  const TOLD_TO_THE_MODEL = new Set([
    'ERR_BAD_ARGUMENTS', 'ERR_BAD_STATE', 'ERR_BLOCKED', 'ERR_DRIVE', 'ERR_NOTE', 'ERR_NOTE_AWAY', 'ERR_NOTE_CLOSED', 'ERR_NOTE_NAME',
    'ERR_NOT_TEXT', 'ERR_NO_FILE', 'ERR_NO_NOTE', 'ERR_NO_PREVIEW', 'ERR_NO_TOOL', 'ERR_OFFLINE', 'ERR_PAGE', 'ERR_STEP_KEPT', 'ERR_STEP_LIMIT', 'ERR_TAB', 'ERR_TOOL'
  ])
  const saidOfAgents = (code) => [describeAgentError(code), describeAgentSaveError({ code, field: 'name', reason: 'missing' }), describeAgentInviteError({ code })]
    .some((words) => words !== 'Something went wrong')
  const unsaid = (codes) => [...new Set(codes)]
    .filter((code) => !SAID_PLAINLY.has(code) && !NEVER_SHOWN.has(code) && !TOLD_TO_THE_MODEL.has(code) && describeAIError(code) === 'Something went wrong' && !saidOfAgents(code))
    .sort()

  test('every code the backend answers with is put into words', () => {
    const folder = new URL('../../backend/ai/', import.meta.url)
    const codes = ['SEALED_FILE_LOCKED', 'SEAL_KEY_MISSING']
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.mjs'))) {
      codes.push(...codesIn(readFileSync(new URL(name, folder), 'utf8')))
    }
    assert.ok(codes.includes('ERR_TOO_MANY_STREAMS'))
    assert.deepEqual(unsaid(codes), [])
  })

  // The mesh this phone runs fails an answer with its own codes, and passes
  // on the code a desktop sent back: the mesh's, or its engine's.
  test('every code the mesh can tell this phone is put into words', (t) => {
    const sdk = new URL('../../node_modules/@p2plabs/peer-llm/', import.meta.url)
    const files = []
    try {
      for (const name of readdirSync(new URL('lib/', sdk)).filter((file) => file.endsWith('.js'))) files.push(new URL(`lib/${name}`, sdk))
      files.push(new URL('lib/node/llama/engine.js', sdk))
    } catch {
      t.skip('@p2plabs/peer-llm is not installed')
      return
    }
    const codes = files.flatMap((file) => codesIn(readFileSync(file, 'utf8')))
    assert.ok(codes.includes('ERR_TOO_LONG') && codes.includes('ERR_ENGINE_CRASHED'))
    assert.deepEqual(unsaid(codes), [])
  })
})

describe('a split answer', () => {
  test('says the layers each device ran and its part of the model, by name only', () => {
    const GB = 1024 ** 3
    const planned = { mode: 'pipeline', executor: STUDIO, devices: [{ id: STUDIO, name: 'Studio', bytes: 21 * GB, self: false, layers: 40, modelBytes: 19.8 * GB }, { id: 'b'.repeat(64), name: 'Laptop', bytes: 20 * GB, layers: 40, modelBytes: 19.6 * GB }] }
    assert.deepEqual(shapeAISplit(planned), [{ name: 'Studio', layers: 40, modelBytes: Math.round(19.8 * GB) }, { name: 'Laptop', layers: 40, modelBytes: Math.round(19.6 * GB) }])
    assert.equal(describeAISplit(shapeAISplit(planned)), 'Layers per device: Studio 40 (19.8 GB) · Laptop 40 (19.6 GB)')
    // What the device that split it said at the end comes first.
    const served = { ...planned, served: { mode: 'pipeline', devices: [{ name: 'Studio', layers: 30, modelBytes: 14 * GB }, { name: 'Laptop', layers: 50, modelBytes: 25 * GB }] } }
    assert.equal(describeAISplit(shapeAISplit(served)), 'Layers per device: Studio 30 (14.0 GB) · Laptop 50 (25.0 GB)')
    // One device, junk, or a route that is not a split: nothing.
    assert.deepEqual(shapeAISplit({ mode: 'delegate', devices: planned.devices }), [])
    assert.deepEqual(shapeAISplit({ mode: 'pipeline', devices: [planned.devices[0]] }), [])
    assert.deepEqual(shapeAISplit({ mode: 'pipeline', devices: [{ name: 'X', layers: -1 }, { name: 'Y', layers: 'a' }] }), [])
    assert.equal(describeAISplit(null), '')
    assert.ok(!JSON.stringify(shapeAISplit(planned)).includes(STUDIO))
  })
})

describe('where prompts run, in a line', () => {
  const OWN = 'Prompts run on this phone or on the devices in your mesh.'
  const PUBLIC = 'The public mesh is on, so when your own devices can\'t answer, a question may go to other people\'s devices.'
  const REACH = 'On the same Wi-Fi the mesh works with no internet, and over the internet your devices find each other anywhere in the world.'

  test('says the person\'s own devices, and where else a question may go once the public mesh is on', () => {
    assert.equal(aiPromptsLine(), OWN)
    assert.equal(aiPromptsLine({ publicMesh: false }), OWN)
    // Only the switch itself: nothing else reads as on.
    for (const not of [undefined, null, 1, 'true', {}]) assert.equal(aiPromptsLine({ publicMesh: not }), OWN)
    assert.equal(aiPromptsLine({ publicMesh: true }), `${OWN} ${PUBLIC}`)
  })

  test('in Settings, also where the mesh works: on one Wi-Fi with no internet, and over the internet anywhere', () => {
    assert.equal(aiPromptsLine({ reach: true }), `${OWN} ${REACH}`)
    assert.equal(aiPromptsLine({ publicMesh: true, reach: true }), `${OWN} ${REACH} ${PUBLIC}`)
    for (const not of [undefined, null, 1, 'true', {}]) assert.equal(aiPromptsLine({ reach: not }), OWN)
  })

  test('in every language the app has, both sentences', () => {
    const codes = readdirSync(new URL('../../app/i18n/locales/', import.meta.url)).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5))
    assert.equal(codes.length, 24)
    const catalog = (code) => JSON.parse(readFileSync(new URL(`../../app/i18n/locales/${code}.json`, import.meta.url), 'utf8'))
    registerCatalogs(Object.fromEntries(codes.map((code) => [code, () => catalog(code)])))
    try {
      for (const code of codes) {
        setLanguage(code)
        const words = catalog(code)
        assert.ok(words[OWN] && words[PUBLIC], code)
        assert.equal(aiPromptsLine({ publicMesh: true }), `${words[OWN]} ${words[PUBLIC]}`, code)
        // Said in the language itself, with Wi-Fi as the phone says it.
        assert.ok(words[REACH] && words[REACH] !== REACH && words[REACH].includes('Wi-Fi'), code)
        assert.equal(aiPromptsLine({ publicMesh: true, reach: true }), `${words[OWN]} ${words[REACH]} ${words[PUBLIC]}`, code)
        assert.equal(aiPromptsLine(), words[OWN], code)
      }
    } finally {
      setLanguage('en')
    }
  })
})

describe('in the language picked', () => {
  test('routes and errors come from the catalog', () => {
    const catalog = (code) => JSON.parse(readFileSync(new URL(`../../app/i18n/locales/${code}.json`, import.meta.url), 'utf8'))
    registerCatalogs({ de: () => catalog('de'), ru: () => catalog('ru') })
    try {
      setLanguage('de')
      const german = catalog('de')
      assert.equal(describeAIError('ERR_NO_ROUTE'), german['No device in your mesh can run this model right now.'])
      assert.equal(describeAIRoute({ mode: 'delegate', executor: STUDIO }, [{ id: STUDIO, name: 'Studio Mac' }]), german['On {device}'].replace('{device}', 'Studio Mac'))
      assert.equal(describeAIRoute({ mode: 'pipeline', stages: [1, 2, 3] }), german['Split across {count} devices'].other.replace('{count}', '3'))
      assert.notEqual(describeAIError('ERR_NO_ROUTE'), 'No device in your mesh can run this model right now.')
      // An answer another device carried on.
      assert.equal(describeAIRecovery([{ to: STUDIO, toName: 'Studio' }], [{ id: STUDIO, name: 'Studio Mac' }]), german['Continued on {device}'].replace('{device}', 'Studio Mac'))
      assert.equal(german['Continued on {device}'], 'Auf {device} fortgesetzt')
      assert.equal(describeAIDeviceMark({ mark: 'never' }), german['Never used'])

      // A split: the layers each device ran and its part of the model.
      const split = shapeAISplit({ mode: 'delegate', served: { mode: 'pipeline', devices: [{ name: 'Studio', layers: 40, modelBytes: 19.8 * 1024 ** 3 }, { name: 'Laptop', layers: 40, modelBytes: 0 }] } })
      assert.equal(describeAISplit(split), german['Layers per device: {devices}'].replace('{devices}', 'Studio 40 (' + german['{size} GB'].replace('{size}', '19.8') + ') · Laptop 40'))

      setLanguage('ru')
      const russian = catalog('ru')
      assert.equal(describeAIRoute({ mode: 'pipeline', stages: [1, 2, 3, 4, 5] }), russian['Split across {count} devices'].many.replace('{count}', '5'))
      assert.equal(describeAIRoute({ mode: 'pipeline', stages: [1, 2] }), russian['Split across {count} devices'].few.replace('{count}', '2'))
    } finally {
      setLanguage('en')
    }
  })
})

describe('AI on or off on this phone', () => {
  test('is on for a new install, and for one updated from a PeerSky without AI', () => {
    assert.deepEqual(aiSettingFromMarkers({}), { on: true, save: 'on' })
    assert.deepEqual(aiSettingFromMarkers({ on: false, off: false, ranBefore: false }), { on: true, save: 'on' })
  })

  test('stays as the person set it, and off where AI ran and was turned off before ai-off existed', () => {
    assert.deepEqual(aiSettingFromMarkers({ on: true }), { on: true, save: null })
    assert.deepEqual(aiSettingFromMarkers({ on: true, ranBefore: true }), { on: true, save: null })
    assert.deepEqual(aiSettingFromMarkers({ off: true }), { on: false, save: null })
    assert.deepEqual(aiSettingFromMarkers({ off: true, ranBefore: false }), { on: false, save: null })
    assert.deepEqual(aiSettingFromMarkers({ ranBefore: true }), { on: false, save: 'off' })
  })

  test('reads the markers and the folder the backend writes', () => {
    assert.equal(AI_MESH_FOLDER_NAME, AI_MESH_FOLDER)
    assert.notEqual(AI_ON_FILE_NAME, AI_OFF_FILE_NAME)
    const setting = readFileSync(new URL('../../app/ai/ai-setting.ts', import.meta.url), 'utf8')
    assert.match(setting, /aiSettingFromMarkers\(\{\s+on: aiOnFile\(\)\.exists === true,\s+off: aiOffFile\(\)\.exists === true,\s+ranBefore: new Directory\(Paths\.document, AI_MESH_FOLDER_NAME\)\.exists === true\s+\}\)/)
    // Turned off or on, the other marker goes: one answer from then on.
    assert.match(setting, /const \[kept, dropped\] = on \? \[aiOnFile\(\), aiOffFile\(\)\] : \[aiOffFile\(\), aiOnFile\(\)\]/)
    assert.match(setting, /export function saveAISetting \(on: boolean\) \{\s+try \{\s+writeAIMarker\(on\)/)
  })
})

describe('Settings > Local AI keeps', () => {
  test('memory on, the globe on and lending on battery too for a new install, and Automatic for new chats', () => {
    assert.deepEqual(parseAISettings(''), { lend: true, onlyCharging: false, publicUse: false, publicServe: false, memory: true, shareMemory: false, web: true, model: '' })
    assert.equal(DEFAULT_AI_PHONE_SETTINGS.memory, true)
    assert.equal(parseAISettings('{not json').memory, true)
  })

  test('the person\'s own choice, memory off included', () => {
    const saved = parseAISettings(JSON.stringify({ lend: false, onlyCharging: false, publicUse: true, publicServe: false, memory: false, web: false, model: 'a'.repeat(64) }))
    assert.deepEqual(saved, { lend: false, onlyCharging: false, publicUse: true, publicServe: false, memory: false, shareMemory: false, web: false, model: 'a'.repeat(64) })
    // Only while charging, saved on, stays on.
    assert.equal(parseAISettings(JSON.stringify({ lend: true, onlyCharging: true })).onlyCharging, true)
    // A file from before memory was on to start with says off, and stays off.
    assert.equal(parseAISettings(JSON.stringify({ lend: true, onlyCharging: true, publicUse: false, publicServe: false, memory: false })).memory, false)
    // Only a model id: anything else is Automatic.
    assert.equal(parseAISettings(JSON.stringify({ model: '../x' })).model, '')
    assert.equal(parseAISettings(JSON.stringify({ memory: 'yes' })).memory, true)
    // The backend hears only what it uses.
    assert.deepEqual(backendAISettings(saved), { lend: false, onlyCharging: false, publicUse: true, publicServe: false, shareMemory: false })
  })

  test('Share memory with my meshes off until turned on, and shared only while memory is on', () => {
    assert.equal(DEFAULT_AI_PHONE_SETTINGS.shareMemory, false)
    assert.equal(parseAISettings(JSON.stringify({ shareMemory: true })).shareMemory, true)
    assert.equal(parseAISettings(JSON.stringify({ shareMemory: 'yes' })).shareMemory, false)
    assert.equal(backendAISettings({ memory: true, shareMemory: true }).shareMemory, true)
    assert.equal(backendAISettings({ memory: false, shareMemory: true }).shareMemory, false)
    assert.equal(backendAISettings({ memory: true }).shareMemory, false)
  })

  test('says both ways which meshes and devices share what they remember with this phone', () => {
    const home = { id: 'a'.repeat(64), name: 'Home' }
    const status = shapeAIStatus({
      ok: true,
      enabled: true,
      meshes: [home],
      memoryReaders: {
        meshes: [home, { id: 'nope' }],
        devices: [
          { id: 'b'.repeat(64), name: 'Studio Mac', online: true, pool: true },
          { id: 'c'.repeat(64), name: 'iPad', online: true, pool: true },
          // Its own switch off, or offline: not in the pool now. A pool that
          // is not true is not taken for one.
          { id: 'd'.repeat(64), name: 'Laptop', online: true, pool: false },
          { id: 'e'.repeat(64), name: 'Tablet', online: false, pool: 'yes' },
          { id: 'x' }
        ]
      }
    })
    assert.deepEqual(status.memoryReaders, {
      meshes: [home],
      devices: [
        { id: 'b'.repeat(64), name: 'Studio Mac', online: true, pool: true },
        { id: 'c'.repeat(64), name: 'iPad', online: true, pool: true },
        { id: 'd'.repeat(64), name: 'Laptop', online: true, pool: false },
        { id: 'e'.repeat(64), name: 'Tablet', online: false, pool: false }
      ]
    })
    // On, it names the code it means, in words that stand alone: the same
    // words as PeerSky Desktop.
    assert.equal(aiMeshMemoryText(status, { on: true }), 'While PeerSky is open, your devices in Home that have this on too can read what this phone remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs. Any device that joins with the AI mesh code counts as one of yours. Studio Mac, iPad have it on now.')
    assert.equal(aiMeshMemoryText(status, { on: false }), 'Off. With it on, your devices in Home that have it on too can read what this phone remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs. Studio Mac, iPad have it on now.')
    const one = { ...status, memoryReaders: { ...status.memoryReaders, devices: status.memoryReaders.devices.slice(1) } }
    assert.match(aiMeshMemoryText(one, { on: true }), / iPad has it on now\.$/)
    assert.equal(aiMeshMemoryText(shapeAIStatus({ ok: true, enabled: true, meshes: [home] }), { on: true }), 'While PeerSky is open, your devices in Home that have this on too can read what this phone remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs. Any device that joins with the AI mesh code counts as one of yours.')
    assert.equal(aiMeshMemoryText(shapeAIStatus({ ok: true, enabled: true }), { on: true }), 'Join a mesh first. Then your devices in it that have this on too can read what this phone remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs.')
    registerCatalogs({
      de: () => JSON.parse(readFileSync(new URL('../../app/i18n/locales/de.json', import.meta.url), 'utf8')),
      ja: () => JSON.parse(readFileSync(new URL('../../app/i18n/locales/ja.json', import.meta.url), 'utf8'))
    })
    setLanguage('de')
    try {
      assert.equal(aiMeshMemoryText(status, { on: false }), 'Aus. Ist es an, können deine Geräte in Home, die es auch eingeschaltet haben, lesen, was dieses Telefon von deinen Chats mit KI noch weiß, und AI Chat, seine Agenten und P2PMD lesen hier, was sie noch wissen. Studio Mac, iPad haben es gerade an.')
      // Sentences side by side as Japanese puts them: no space between.
      setLanguage('ja')
      assert.match(aiMeshMemoryText(one, { on: true }), /扱われます。今は iPad でオンになっています。$/)
    } finally {
      setLanguage('en')
    }
  })
})

describe('models in Settings > Local AI', () => {
  const id = (c) => c.repeat(64)
  const local = shapeAILocal({
    engine: true,
    budget: 3 * 1024 ** 3,
    models: [
      { id: id('a'), name: 'Qwen3.5 0.8B', quant: 'Q4_K_M', bytes: 1, fits: true, recommended: false, downloaded: true },
      { id: id('b'), name: 'Qwen3.5 2B', quant: 'Q4_K_M', bytes: 2, fits: true, recommended: true, downloaded: false },
      { id: id('c'), name: 'Qwen3.5 4B', quant: 'Q4_K_M', bytes: 3, fits: false, recommended: false, downloaded: false },
      { id: id('d'), name: 'Gemma 1B', quant: 'Q4_0', bytes: 4, fits: true, downloaded: false, repo: 'example/Gemma-GGUF', download: { state: 'downloading', received: 1, total: 4 } },
      { id: id('e'), name: 'Odd', quant: 'Q8_0', bytes: 5, fits: true, downloaded: true, repo: '../../etc' }
    ]
  })

  test('on the phone, coming in, and the recommended ones that fit and are not there yet', () => {
    assert.equal(local.budget, 3 * 1024 ** 3)
    const sections = aiModelSections(local)
    assert.deepEqual(sections.onPhone.map((model) => model.name), ['Qwen3.5 0.8B', 'Odd'])
    assert.deepEqual(sections.coming.map((model) => model.name), ['Gemma 1B'])
    assert.deepEqual(sections.recommended.map((model) => model.name), ['Qwen3.5 2B'])
    assert.equal(local.models[3].repo, 'example/Gemma-GGUF')
    // A repo that is not one is left out.
    assert.equal(local.models[4].repo, '')
  })

  // AI Chat with no model yet offers the ones that fit, the best first.
  test('a phone with no model is offered three that fit, best fit first, and none once it has one', () => {
    assert.deepEqual(aiFirstModels(local), [])
    const fresh = shapeAILocal({
      engine: true,
      budget: 2 * 1024 ** 3,
      models: [
        { id: id('1'), name: 'Gemma 3 270M', quant: 'Q4_K_M', bytes: 10, fits: true, recommended: false, downloaded: false },
        { id: id('2'), name: 'SmolLM2 360M', quant: 'Q4_K_M', bytes: 20, fits: true, recommended: false, downloaded: false },
        { id: id('3'), name: 'Qwen3.5 0.8B', quant: 'Q4_K_M', bytes: 30, fits: true, recommended: false, downloaded: false },
        { id: id('4'), name: 'Gemma 3 1B', quant: 'Q4_K_M', bytes: 40, fits: true, recommended: false, downloaded: false },
        { id: id('5'), name: 'Qwen3.5 2B', quant: 'Q4_K_M', bytes: 50, fits: true, recommended: true, downloaded: false },
        { id: id('6'), name: 'Qwen3.5 4B', quant: 'Q4_K_M', bytes: 60, fits: false, recommended: false, downloaded: false }
      ]
    })
    assert.deepEqual(aiFirstModels(fresh).map((model) => model.name), ['Qwen3.5 2B', 'Gemma 3 1B', 'Qwen3.5 0.8B'])
    // One coming in leads the list, with its progress.
    const coming = { ...fresh, models: fresh.models.map((model) => model.name === 'Qwen3.5 0.8B' ? { ...model, download: { id: model.id, state: 'downloading', received: 3, total: 30 } } : model) }
    assert.deepEqual(aiFirstModels(coming).map((model) => model.name), ['Qwen3.5 0.8B', 'Qwen3.5 2B', 'Gemma 3 1B'])
    assert.deepEqual(aiFirstModels(null), [])
  })

  // On an iPad the list said "Recommended for this phone".
  test('Local AI says this phone on a phone and this device on a tablet', () => {
    const phone = aiDeviceWords(false)
    const tablet = aiDeviceWords(true)
    assert.deepEqual(Object.keys(tablet), Object.keys(phone))
    assert.equal(phone.recommended, 'Recommended for this phone')
    assert.equal(tablet.recommended, 'Recommended for this device')
    assert.equal(phone.memory('3 GB'), 'This phone has 3 GB of memory for a model now.')
    assert.equal(tablet.memory('3 GB'), 'This device has 3 GB of memory for a model now.')
    assert.equal(tablet.on, 'On this device')
    assert.equal(tablet.noGguf, 'This repository has no GGUF model this device can use.')
    assert.equal(tablet.talk, 'Talk with AI Chat on this device')
    assert.equal(tablet.title, 'Models on this device')
    assert.equal(tablet.removed, 'It is deleted from this device. You can download it again.')
    assert.equal(phone.title, 'Models on this phone')
    // The page's first section, its switches and memory said phone too.
    assert.equal(phone.section, 'This phone')
    assert.equal(tablet.section, 'This device')
    assert.equal(tablet.use, 'Chat with models on this device and your other devices')
    assert.equal(phone.lend, 'Lend this phone')
    assert.equal(tablet.lend, 'Lend this device')
    assert.equal(tablet.hot, 'Not lending while the device is hot.')
    assert.equal(tablet.shareOn('Home'), 'While PeerSky is open, your devices in Home that have this on too can read what this device remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs. Any device that joins with the AI mesh code counts as one of yours.')
    for (const [key, text] of Object.entries(tablet)) {
      const said = typeof text === 'function' ? text('3 GB') : text
      assert.match(said, /\b(this|the) device\b/i, key)
      assert.doesNotMatch(said, /phone/i, key)
      const own = typeof phone[key] === 'function' ? phone[key]('3 GB') : phone[key]
      assert.match(own, /\bphone\b/i, key)
    }
    // Anything but a yes is a phone.
    assert.deepEqual(Object.keys(aiDeviceWords()), Object.keys(phone))
    assert.equal(aiDeviceWords('true').recommended, phone.recommended)
  })

  // On an iPad an answer said "On this phone", and so did the lending line,
  // the prompts line, the memory line and the device choices.
  test('the lines Local AI and AI Chat build say this device on a tablet', () => {
    const tablet = { tablet: true }
    assert.equal(describeAIAnswerLine('Qwen3.5 0.8B', { local: true }, [], tablet), 'Qwen3.5 0.8B · On this device')
    assert.equal(describeAIAnswerLine('Qwen3.5 0.8B', { local: true }), 'Qwen3.5 0.8B · On this phone')
    assert.equal(describeAIRoute({ local: true }, [], tablet), 'On this device')
    assert.equal(describeAIModelDevices({ local: true }, tablet), 'On this device')
    assert.equal(describeAIModelDevices({ local: true }), 'On this phone')
    assert.equal(describeAIModelDevices({ local: true, devices: [{ id: STUDIO, name: 'Studio Mac' }] }, tablet), 'On this device and Studio Mac')
    assert.equal(describeAIModelDevices({ local: true, devices: [{ id: STUDIO, name: 'Studio Mac' }, { id: LAPTOP, name: '' }] }, tablet), 'On this device and 2 more')
    // Another device is named the same way on both.
    assert.equal(describeAIAnswerLine('Qwen3 8B', { executorName: 'Studio Mac' }, [], tablet), 'Qwen3 8B · On Studio Mac')
    assert.equal(describeAILending({ lending: true }, { inMesh: true, tablet: true }), 'Your other devices can use the model on this device now.')
    assert.equal(describeAILending({ lending: false, reason: 'hot' }, { tablet: true }), 'Not lending while the device is hot.')
    assert.equal(describeAILending({ lending: false, reason: 'battery' }, { tablet: true }), 'Not lending until the device is charging.')
    assert.equal(describeAILending({ lending: true }, { inMesh: false, tablet: true }), 'Create or join a mesh first.')
    assert.equal(aiPromptsLine(tablet), 'Prompts run on this device or on the devices in your mesh.')
    assert.equal(aiDeviceMarkChoices(tablet).find((choice) => choice.id === 'never').description, 'Nothing from this device runs on it.')
    assert.equal(aiDeviceMarkChoices().find((choice) => choice.id === 'never').description, 'Nothing from this phone runs on it.')
    assert.equal(aiMeshMemoryText(shapeAIStatus({ ok: true, enabled: true }), tablet), 'Join a mesh first. Then your devices in it that have this on too can read what this device remembers of your chats with AI, and AI Chat, its agents and P2PMD here read theirs.')
    // Only a yes is a tablet.
    assert.equal(describeAIRoute({ local: true }, [], { tablet: 'true' }), 'On this phone')
  })

  test('the tablet words in every language the app has', () => {
    const codes = readdirSync(new URL('../../app/i18n/locales/', import.meta.url)).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5))
    assert.equal(codes.length, 24)
    const catalog = (code) => JSON.parse(readFileSync(new URL(`../../app/i18n/locales/${code}.json`, import.meta.url), 'utf8'))
    registerCatalogs(Object.fromEntries(codes.map((code) => [code, () => catalog(code)])))
    try {
      for (const code of codes) {
        setLanguage(code)
        const phone = aiDeviceWords(false)
        const tablet = aiDeviceWords(true)
        for (const key of Object.keys(tablet)) {
          const said = typeof tablet[key] === 'function' ? tablet[key]('3 GB') : tablet[key]
          const own = typeof phone[key] === 'function' ? phone[key]('3 GB') : phone[key]
          // Said in the language itself, not in English, and not as the phone says it.
          assert.ok(said && !/\bdevice\b/.test(said), `${code} ${key}`)
          assert.notEqual(said, own, `${code} ${key}`)
          if (key === 'memory') assert.ok(said.includes('3 GB'), code)
        }
      }
    } finally {
      setLanguage('en')
    }
  })

  test('a search of Hugging Face, and the models in one repo, checked', () => {
    assert.deepEqual(shapeAIModelSearch({ results: [{ repo: 'unsloth/Qwen3.5-0.8B-GGUF', downloads: 344011 }, { repo: 'x' }, { repo: '../a/b' }, { repo: 'a/b', gated: true }] }), [
      { repo: 'unsloth/Qwen3.5-0.8B-GGUF', downloads: 344011, gated: false },
      { repo: 'a/b', downloads: 0, gated: true }
    ])
    const files = shapeAIModelFiles({ gated: false, files: [{ id: id('f'), file: 'Qwen3.5-0.8B-Q4_0.gguf', name: 'Qwen3.5 0.8B', quant: 'Q4_0', bytes: 563036064, fits: true }, { id: 'nope', file: 'x.gguf' }, { id: id('9'), file: 'x.bin' }] })
    assert.deepEqual(files.files.map((file) => [file.quant, file.fits, file.downloaded]), [['Q4_0', true, false]])
    assert.equal(formatAIDownloads(344011), '344K downloads')
    assert.equal(formatAIDownloads(1), '1 download')
    assert.equal(formatAIDownloads(2500000), '2.5M downloads')
  })

  test('says why a model from Hugging Face cannot come', () => {
    assert.match(describeAIModelError('ERR_GATED'), /Hugging Face login/)
    assert.match(describeAIError('ERR_GATED'), /Hugging Face login/)
  })

  // After Leave mesh the line said the other devices could use the model,
  // with the phone in no mesh.
  test('under Lend this phone: lending to the person\'s devices only while it is in a mesh, or why not', () => {
    assert.equal(describeAILending({ lending: true }, { inMesh: true }), 'Your other devices can use the model on this phone now.')
    assert.equal(describeAILending({ lending: true }), 'Create or join a mesh first.')
    assert.equal(describeAILending({ lending: true }, { inMesh: false }), 'Create or join a mesh first.')
    assert.equal(describeAILending({ lending: true }, { inMesh: 1 }), 'Create or join a mesh first.')
    // Not lending says why, in a mesh or not.
    for (const inMesh of [true, false]) {
      assert.equal(describeAILending({ lending: false, reason: 'battery' }, { inMesh }), 'Not lending until the phone is charging.')
      assert.equal(describeAILending({ lending: false, reason: 'off' }, { inMesh }), '')
    }
    assert.equal(describeAILending(null), '')
  })
})
