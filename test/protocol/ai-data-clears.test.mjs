// What the phone's two clears do with what AI keeps. Clear all P2P data keeps
// AI Chat's chats, its agents, memory and settings and the AI models, which
// are not P2P data. It took the chats, memory, agents and drafts with the
// identity and left the models, so a phone came back with its models and
// none of its chats. Remove my data from this phone takes all of it, a model
// on its way down included, so the phone is clean.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { AI_CHAT_PICTURES_FILE, AI_CHATS_FILE, AI_MADE_PICTURES_FILE } from '../../app/ai/ai-chats.mjs'
import { AI_MEMORY_FILE } from '../../app/ai/ai-memory.mjs'
import { AI_DRAFTS_FILE } from '../../app/ai/chat-drafts.mjs'
import { P2PMD_AI_NOTES_FILE } from '../../app/ai/p2pmd-memory.mjs'
import { AI_MODEL_FOLDER_NAMES, AI_OFF_FILE_NAME, AI_ON_FILE_NAME, AI_SETTINGS_FILE_NAME } from '../../app/settings/ai-state.mjs'
import { AGENT_FILES } from '../../backend/ai/agent-files.mjs'
import { AI_LINKS_FOLDER, AI_MODELS_FOLDER, AI_VOICE_FOLDER } from '../../backend/ai/mesh.mjs'
import { PhoneModelStore } from '../../backend/ai/models.mjs'
import { AI_MESH_FILES, AI_MESH_FOLDER } from '../../backend/ai/storage.mjs'
import { removeAllData } from '../../backend/backup/remove-data.mjs'
import { beginP2pReset, finishP2pReset, listP2pResetTargets, P2P_IDENTITY_ENTRIES, P2P_RESET_ID_FILE } from '../../backend/hyper/p2p-reset.mjs'
import { listP2pStorageParts } from '../../backend/hyper/storage-summary.mjs'
import { adoptedStoragePathFor } from '../../backend/hyper/runtime-routing.mjs'

const MiB = 1024 ** 2
const CONTENT = Buffer.from('GGUF'.padEnd(256 * 1024, 'x'))
const MODEL = Object.freeze({
  id: createHash('sha256').update(CONTENT).digest('hex'),
  name: 'Tiny Test',
  quant: 'Q4_K_M',
  repo: 'example/Tiny-GGUF',
  revision: 'a'.repeat(40),
  file: 'Tiny-Q4_K_M.gguf',
  bytes: CONTENT.length,
  minMemory: 0
})

// The voice settings' file, as app/ai/voice/voice-settings.ts names it.
const VOICE_SETTINGS_FILE = 'ai-voice-settings.json'

// Everything AI keeps in Documents but the mesh's own folder.
const AI_KEPT = [
  AI_CHATS_FILE,
  AI_CHAT_PICTURES_FILE,
  AI_MADE_PICTURES_FILE,
  AI_DRAFTS_FILE,
  AI_MEMORY_FILE,
  ...AGENT_FILES,
  AI_MODELS_FOLDER,
  AI_VOICE_FOLDER,
  AI_LINKS_FOLDER,
  AI_ON_FILE_NAME,
  AI_OFF_FILE_NAME,
  AI_SETTINGS_FILE_NAME,
  VOICE_SETTINGS_FILE
]

function documents (t) {
  const root = mkdtempSync(join(tmpdir(), 'peersky-ai-clears-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const identityPath = join(root, 'Documents')
  const synced = join(identityPath, 'hyper-sdk-synced-private')
  const stores = [join(identityPath, 'hyper-sdk'), join(identityPath, 'hyper-sdk-private'), synced, adoptedStoragePathFor(synced)]
  for (const store of stores) mkdirSync(join(store, 'db'), { recursive: true })
  return { root, identityPath, synced, stores, targets: listP2pResetTargets({ identityPath, stores }) }
}

function write (path, text = '{"peersky-sealed":1,"key":"chat"}') {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

// A phone that used every app, with AI on: two past chats, an agent, memory,
// a model downloaded, another on its way, a voice model and the settings.
function fillPhone ({ identityPath, stores }) {
  write(join(stores[0], 'peerchat-mobile.json'), '{"profile":{"username":"Sam"}}')
  write(join(identityPath, 'device-key.json'))
  write(join(identityPath, 'peerchat-ui-state.json'))
  write(join(identityPath, P2PMD_AI_NOTES_FILE))
  write(join(identityPath, 'browser-tabs.json'), '[]')
  for (const name of AI_MESH_FILES) write(join(identityPath, AI_MESH_FOLDER, `${name}.json`), '{"peersky-sealed":1}')
  for (const name of [AI_CHATS_FILE, AI_CHAT_PICTURES_FILE, AI_MADE_PICTURES_FILE, AI_DRAFTS_FILE, AI_MEMORY_FILE, ...AGENT_FILES]) write(join(identityPath, name))
  const models = join(identityPath, AI_MODELS_FOLDER)
  write(join(models, MODEL.id, MODEL.file), CONTENT)
  write(join(models, 'f'.repeat(64), 'Other-Q4_K_M.gguf.part'), 'GGUF half')
  write(join(models, 'models.json'), JSON.stringify({ version: 1, models: [{ id: MODEL.id }], added: [] }))
  write(join(identityPath, AI_VOICE_FOLDER, 'whisper-base', 'ggml-base-q5_1.bin'), 'whisper')
  write(join(identityPath, AI_VOICE_FOLDER, 'whisper-base', '.done.json'))
  write(join(identityPath, AI_LINKS_FOLDER, 'paper.pdf'), '%PDF')
  write(join(identityPath, AI_ON_FILE_NAME), '')
  write(join(identityPath, AI_SETTINGS_FILE_NAME), JSON.stringify({ memory: true, model: MODEL.id }))
  write(join(identityPath, VOICE_SETTINGS_FILE), '{}')
}

describe('Clear all P2P data and what AI keeps', () => {
  test('keeps AI Chat\'s chats, agents, memory, settings and the models, and takes the mesh\'s keys', (t) => {
    const phone = documents(t)
    fillPhone(phone)

    beginP2pReset(phone.identityPath)
    assert.deepEqual(finishP2pReset(phone).failed, [])

    for (const name of AI_KEPT.filter((entry) => entry !== AI_OFF_FILE_NAME)) {
      assert.equal(existsSync(join(phone.identityPath, name)), true, name)
    }
    assert.deepEqual(readFileSync(join(phone.identityPath, AI_MODELS_FOLDER, MODEL.id, MODEL.file)), CONTENT)
    assert.equal(JSON.parse(readFileSync(join(phone.identityPath, AI_SETTINGS_FILE_NAME), 'utf8')).model, MODEL.id)
    // The P2P side goes as before: the identity, the mesh's keys and meshes,
    // PeerChat and which notes AI wrote, with the notes.
    for (const name of ['device-key.json', 'peerchat-ui-state.json', P2PMD_AI_NOTES_FILE, AI_MESH_FOLDER, 'hyper-sdk']) {
      assert.equal(existsSync(join(phone.identityPath, name)), false, name)
    }
    assert.deepEqual(
      readdirSync(phone.identityPath).sort(),
      [...AI_KEPT.filter((entry) => entry !== AI_OFF_FILE_NAME), 'browser-tabs.json', P2P_RESET_ID_FILE].sort()
    )
  })

  test('lists nothing AI keeps but the mesh\'s folder, so P2P Data counts only what it frees', () => {
    const identityPath = '/phone/Documents'
    const targets = listP2pResetTargets({ identityPath, stores: [`${identityPath}/hyper-sdk`] })
    for (const name of AI_KEPT) {
      assert.equal(P2P_IDENTITY_ENTRIES.includes(name), false, name)
      assert.equal(targets.includes(`${identityPath}/${name}`), false, name)
    }
    assert.ok(targets.includes(`${identityPath}/${AI_MESH_FOLDER}`))
    const counted = listP2pStorageParts({ identityPath, publicStore: `${identityPath}/hyper-sdk` }).flatMap((part) => part.paths)
    for (const name of AI_KEPT) assert.equal(counted.includes(`${identityPath}/${name}`), false, name)
    // The app looks for the models where the backend keeps them.
    assert.deepEqual([...AI_MODEL_FOLDER_NAMES], [AI_MODELS_FOLDER, AI_VOICE_FOLDER])
  })
})

describe('Remove my data from this phone and what AI keeps', () => {
  test('takes everything, AI\'s chats, agents, memory, settings and models included', (t) => {
    const phone = documents(t)
    fillPhone(phone)
    assert.deepEqual(removeAllData([phone.identityPath, phone.synced]), [])
    assert.equal(existsSync(phone.identityPath), false)
    assert.deepEqual(readdirSync(phone.root), [])
  })

  // On the phone a recursive remove (bare-fs) stops at the first thing it
  // cannot remove, and left the rest behind: a model of gigabytes could stay.
  test('something that cannot be removed keeps only itself', (t) => {
    if (process.getuid?.() === 0) return t.skip('root removes anything')
    const phone = documents(t)
    fillPhone(phone)
    const stuck = join(phone.identityPath, '0-stuck')
    write(join(stuck, 'held'), 'x')
    chmodSync(stuck, 0o555)
    try {
      const stayed = removeAllData([phone.identityPath, phone.synced])
      assert.deepEqual(stayed, [join(stuck, 'held')])
      assert.deepEqual(readdirSync(phone.identityPath), ['0-stuck'])
    } finally {
      chmodSync(stuck, 0o755)
    }
  })

  // As the stores close for Remove my data, the AI client closes the model
  // store (ai/mesh.mjs closeMesh), which ends a download on its way down.
  // Nothing more of it is written once that is done, so the removal after
  // it leaves no half file.
  test('a model download on its way stops first, and no part of it is left', async (t) => {
    const phone = documents(t)
    const dir = join(phone.identityPath, AI_MODELS_FOLDER)
    let resume = null
    const fetch = async (url) => {
      let at = 0
      const body = new ReadableStream({
        async pull (controller) {
          if (at >= CONTENT.length) return controller.close()
          if (at >= 64 * 1024) await new Promise((resolve) => { resume = resolve })
          controller.enqueue(new Uint8Array(CONTENT.subarray(at, at + 16 * 1024)))
          at += 16 * 1024
        }
      })
      return { status: 200, url, body }
    }
    const models = new PhoneModelStore({
      dir,
      fetch,
      endpoint: 'https://hf.example.com',
      catalog: [MODEL],
      statfs: async () => ({ bavail: 64 * 1024 * MiB, bsize: 1 }),
      logger: { warn () {} }
    })
    await models.ready()
    const running = models.download(MODEL.id)
    for (let i = 0; i < 400 && !(models.downloads()[0]?.received >= 64 * 1024); i++) await new Promise((resolve) => setTimeout(resolve, 5))
    const part = join(dir, MODEL.id, `${MODEL.file}.part`)
    assert.equal(existsSync(part), true)

    await models.close()
    await assert.rejects(running, { code: 'ERR_CLOSED' })
    // What came in is on disk by the time the close is done.
    assert.equal(statSync(part).size, 64 * 1024)
    assert.deepEqual(removeAllData([phone.identityPath]), [])
    resume?.()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(existsSync(phone.identityPath), false)
  })
})
