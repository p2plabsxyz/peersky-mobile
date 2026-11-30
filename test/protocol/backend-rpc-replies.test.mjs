import assert from 'node:assert/strict'
import test from 'node:test'
import v8 from 'node:v8'
import vm from 'node:vm'
import RPC from 'bare-rpc'
import { Duplex } from 'streamx'

// The app and the backend talk over bare-rpc, which kept every request it
// had sent after its reply came, and with it the reply. Every answer the app
// ever had from the backend stayed in memory: with a busy PeerChat room open,
// about 40 MB a minute on an iPhone. patches/bare-rpc+0.2.13.patch forgets a
// request once it is answered.

v8.setFlagsFromString('--expose-gc')
const gc = vm.runInNewContext('gc')
const tick = () => new Promise((resolve) => setImmediate(resolve))

function pair () {
  const app = new Duplex({ write (data, cb) { backend.push(data); cb(null) } })
  const backend = new Duplex({ write (data, cb) { app.push(data); cb(null) } })
  return { app, backend }
}

// A reply read as the app reads one, and held only weakly after.
async function read (rpc) {
  const request = rpc.request(1)
  request.send('{}')
  const reply = await request.reply()
  assert.equal(reply.byteLength, 64 * 1024)
  return new WeakRef(reply)
}

test('a reply from the backend is let go once the app has read it', async () => {
  const { app, backend } = pair()
  // eslint-disable-next-line no-new
  new RPC(backend, (request) => request.reply(new Uint8Array(64 * 1024).fill(1)))
  const rpc = new RPC(app)

  const replies = []
  for (let n = 0; n < 50; n += 1) replies.push(await read(rpc))

  await tick()
  gc()
  await tick()
  assert.equal(replies.filter((reply) => reply.deref()).length, 0)
})

test('a request that fails, or is answered later, still gets its answer', async () => {
  const { app, backend } = pair()
  let held = null
  // eslint-disable-next-line no-new
  new RPC(backend, (request) => {
    if (request.command === 2) {
      held = request
      return
    }
    throw new Error('No such command')
  })
  const rpc = new RPC(app)

  const failed = rpc.request(1)
  failed.send('{}')
  await assert.rejects(failed.reply(), /No such command/)

  const waiting = rpc.request(2)
  waiting.send('{}')
  const answer = waiting.reply()
  await tick()
  held.reply('later')
  assert.equal(Buffer.from(await answer).toString(), 'later')
})
