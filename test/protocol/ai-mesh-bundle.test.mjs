import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { it } from 'node:test'

// What the phone takes of the AI mesh SDK: its runtime-neutral core, and only
// once AI starts. The bundle is what npm run bundle:bare last wrote, as the
// Bare add-ons test reads it.

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

it('the backend loads the SDK from its root, and only once AI starts', async () => {
  for (const file of ['mesh.mjs', 'chat.mjs', 'lan.mjs', 'storage.mjs']) {
    const source = await read(`backend/ai/${file}`)
    // Never '@p2plabs/peer-llm/node': llama.cpp, the model store and the HTTP
    // API are the desktop's.
    assert.doesNotMatch(source, /@p2plabs\/peer-llm\//, file)
    // Not at the start either: a phone where it failed to load would lose
    // the whole backend, not just AI.
    assert.doesNotMatch(source, /^import [^\n]*'@p2plabs\/peer-llm'/m, file)
  }
  assert.match(await read('backend/ai/mesh.mjs'), /await import\('@p2plabs\/peer-llm'\)/)
})

// The app says when it goes behind another app and when it is back, for
// PeerChat (RPC_PEERCHAT_PRESENCE). The AI mesh follows the same word.
it('the app\'s word for the background reaches the AI mesh', async () => {
  const router = await read('backend/rpc/router.mjs')
  const presence = router.slice(router.indexOf('if (req.command === RPC_PEERCHAT_PRESENCE)'), router.indexOf('if (req.command === RPC_PEERCHAT_ROOM_REMOVE_MEMBER)'))
  assert.match(presence, /setAIMeshInBackground\(parseJsonMessage\(req\.data\)\.idle === true\)/)
  // After the reply: the app waits on nothing here.
  assert.ok(presence.indexOf('replyJson(req') < presence.indexOf('setAIMeshInBackground('))
})

it('the bundle carries the SDK core on the app\'s own swarm and crypto', async () => {
  const bundle = await read('app/app.bundle.mjs')
  assert.match(bundle, /\/node_modules\/@p2plabs\/peer-llm\/lib\/mesh\.js/)
  assert.doesNotMatch(bundle, /\/node_modules\/@p2plabs\/peer-llm\/(?:lib\/node|bin)\//)
  // One copy of each, the app's. A second would go into the bundle as well,
  // and bare-link would ship the native add-ons of both.
  assert.doesNotMatch(bundle, /\/node_modules\/@p2plabs\/peer-llm\/node_modules\/(?:hyperswarm|hyperdht|protomux|sodium-universal|sodium-native|udx-native|@hyperswarm|@p2plabs)\//)
})
