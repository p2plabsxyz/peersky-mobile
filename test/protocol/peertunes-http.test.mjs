import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { createLoopbackToken } from '../../backend/loopback-request.mjs'
import * as commands from '../../backend/rpc/commands.mjs'
import { pageSiteId } from '../../backend/hyper/page-access.mjs'
import {
  HYPER_BRIDGE_SCRIPT,
  PEERTUNES_SITE,
  createPeerTunesHttpServer,
  injectHyperBridge,
  resolveStaticAsset,
  sendError,
  startPeerTunesServer,
  stopPeerTunesServer
} from '../../backend/peertunes/server.mjs'
import peertunesAssets from '../../backend/peertunes/peertunes-runtime.mjs'

const require = createRequire(import.meta.url)
const SONG_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
const TOKEN = createLoopbackToken()

describe('PeerTunes loopback server with injectable Node server', () => {
  let server
  let localUrl
  let fetchCalls
  let refreshed

  // What the PeerTunes page asks for: a drive read with this run's token.
  const asset = (url) => `${localUrl}/hyper/asset?url=${encodeURIComponent(url)}&token=${TOKEN}`

  beforeEach(async () => {
    fetchCalls = []
    refreshed = []
    server = createPeerTunesHttpServer({
      httpImpl: http,
      fetch: createFakeHyperFetch(fetchCalls),
      refreshNetwork: async (url) => { refreshed.push(url) },
      token: TOKEN
    })
    localUrl = await listen(server)
  })

  afterEach(async () => {
    await closeServer(server)
  })

  it('serves the app page with the hyper bridge injected right after <head>', async () => {
    const response = await fetch(`${localUrl}/`)
    const html = await response.text()

    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.match(html, /<title>PeerTunes<\/title>/)
    assert.ok(html.includes(HYPER_BRIDGE_SCRIPT))
    assert.ok(html.indexOf(HYPER_BRIDGE_SCRIPT) < html.indexOf('<meta charset'))
    assert.ok(html.indexOf('<head>') < html.indexOf(HYPER_BRIDGE_SCRIPT))

    const aliasResponse = await fetch(`${localUrl}/index.html`)
    assert.equal(aliasResponse.status, 200)
    assert.equal(await aliasResponse.text(), html)
  })

  it('serves scripts, styles and svg assets with their content types', async () => {
    const cases = [
      ['/js/main.js', 'text/javascript; charset=utf-8', /window\.PT/],
      ['/css/style.css', 'text/css; charset=utf-8', /\.wheel \{/],
      ['/assets/default-cover.svg', 'image/svg+xml', /<svg/],
      ['/manifest.webmanifest', 'application/manifest+json', /"PeerTunes"/]
    ]

    for (const [path, contentType, pattern] of cases) {
      const response = await fetch(`${localUrl}${path}`)
      const body = await response.text()

      assert.equal(response.status, 200, path)
      assert.equal(response.headers.get('content-type'), contentType, path)
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path)
      assert.equal(Number(response.headers.get('content-length')), Buffer.byteLength(body), path)
      assert.match(body, pattern, path)
    }
  })

  it('answers HEAD with headers only', async () => {
    const response = await fetch(`${localUrl}/js/wheel.js`, { method: 'HEAD' })

    assert.equal(response.status, 200)
    assert.ok(Number(response.headers.get('content-length')) > 0)
    assert.equal(await response.text(), '')
  })

  it('refuses unknown files and every path that leaves the bundle', async () => {
    for (const path of ['/nope.js', '/js/', '/js/../package.json', '/%2e%2e/package.json', '/js/main.js/', '/LICENSE', '/manifest.json']) {
      const response = await rawRequest(localUrl, path)
      assert.equal(response.status, 404, path)
    }

    // Dot segments are collapsed by the URL parser first, so this lands on a
    // bundled file and is fine to serve.
    const normalized = await rawRequest(localUrl, '/assets/../js/main.js')
    assert.equal(normalized.status, 200)
  })

  it('rejects writes anywhere but the publish route', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const response = await fetch(`${localUrl}/?key=peertunes`, { method, body: 'x' })
      assert.equal(response.status, 405, method)
    }

    const assetWrite = await fetch(`${localUrl}/hyper/asset?url=hyper://abc/song.mp3`, { method: 'PUT', body: 'x' })
    assert.equal(assetWrite.status, 405)
    // This server was given nothing to write with.
    const publish = await fetch(`${localUrl}/hyper/write?url=${encodeURIComponent('hyper://localhost/?key=peertunes')}&token=${TOKEN}`, { method: 'POST' })
    assert.equal(publish.status, 404)

    const preflight = await fetch(`${localUrl}/`, { method: 'OPTIONS' })
    assert.equal(preflight.status, 204)
  })

  it('validates the hyper asset url before touching the network', async () => {
    const missing = await fetch(`${localUrl}/hyper/asset?token=${TOKEN}`)
    assert.equal(missing.status, 400)

    const wrongScheme = await fetch(asset('https://example.com/song.mp3'))
    assert.equal(wrongScheme.status, 400)
    assert.match(await wrongScheme.text(), /Only hyper:\/\/ URLs are supported/)

    const badPath = await fetch(asset('hyper://abc/..%2F..%2Fetc'))
    assert.equal(badPath.status, 400)

    assert.equal(fetchCalls.length, 0)
  })

  it('forwards Accept for folder listings so hypercore-fetch answers with JSON', async () => {
    const response = await fetch(asset('hyper://abc/music/'), {
      headers: { Accept: 'application/json' }
    })
    const listing = await response.json()

    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
    assert.deepEqual(listing, ['01 Song.mp3', 'covers/'])
    assert.equal(fetchCalls.length, 1)
    assert.equal(fetchCalls[0].url, 'hyper://abc/music/')
    assert.equal(fetchCalls[0].options.headers.accept, 'application/json')
  })

  it('streams song bytes and honours range requests', async () => {
    const full = await fetch(asset('hyper://abc/music/01 Song.mp3'))
    const fullBytes = new Uint8Array(await full.arrayBuffer())

    assert.equal(full.status, 200)
    assert.equal(full.headers.get('content-type'), 'audio/mpeg')
    assert.equal(full.headers.get('accept-ranges'), 'bytes')
    assert.deepEqual(fullBytes, SONG_BYTES)

    const partial = await fetch(asset('hyper://abc/music/01 Song.mp3'), {
      headers: { Range: 'bytes=0-3' }
    })
    const partialBytes = new Uint8Array(await partial.arrayBuffer())

    assert.equal(partial.status, 206)
    assert.equal(partial.headers.get('content-range'), `bytes 0-3/${SONG_BYTES.length}`)
    assert.deepEqual(partialBytes, SONG_BYTES.subarray(0, 4))
    assert.equal(fetchCalls[1].options.headers.get('range'), 'bytes=0-3')
  })

  it('maps upstream failures to an error status without crashing', async () => {
    const response = await fetch(asset('hyper://abc/missing.mp3'))
    assert.equal(response.status, 404)
  })

  it('refuses requests that another site made', async () => {
    // A same-origin GET sends no Origin, so one that does is somebody else.
    const crossOrigin = await requestWithHeaders(localUrl, '/', { origin: 'https://evil.example' })
    assert.equal(crossOrigin.status, 403)

    // <audio src> and friends send no Origin at all; Sec-Fetch-Site catches those.
    const noCors = await requestWithHeaders(localUrl, `/hyper/asset?url=hyper%3A%2F%2Fabc%2Fmusic%2F&token=${TOKEN}`, {
      'sec-fetch-site': 'cross-site'
    })
    assert.equal(noCors.status, 403)

    // A hostname that resolves to loopback must not pass either.
    const rebound = await requestWithHeaders(localUrl, '/', { host: 'evil.example' })
    assert.equal(rebound.status, 403)

    // Nor another server on this phone: a P2PMD room or a Holesail tunnel can
    // be serving a page someone else wrote.
    const otherLoopback = await requestWithHeaders(localUrl, '/', { origin: 'http://127.0.0.1:41999' })
    assert.equal(otherLoopback.status, 403)

    // None of those reached the hyper layer.
    assert.deepEqual(fetchCalls, [])

    const sameOrigin = await requestWithHeaders(localUrl, '/', { 'sec-fetch-site': 'same-origin' })
    assert.equal(sameOrigin.status, 200)
    const ownOrigin = await requestWithHeaders(localUrl, '/', { origin: localUrl })
    assert.equal(ownOrigin.status, 200)
  })

  // Another app on the phone sends no Origin and no Sec-Fetch-Site, which the
  // loopback check lets through, and it can send any header it likes. It got
  // songs, folder listings and private drives, decrypted.
  it('reads nothing for a request without this run\'s token', async () => {
    const song = encodeURIComponent('hyper://abc/music/01 Song.mp3')
    const folder = encodeURIComponent('hyper://abc/music/')
    for (const token of [
      null,
      '',
      '0'.repeat(TOKEN.length),
      createLoopbackToken(),
      TOKEN.slice(0, -1),
      `${TOKEN}0`
    ]) {
      const query = token === null ? '' : `&token=${token}`
      const read = await requestWithHeaders(localUrl, `/hyper/asset?url=${song}${query}`, {})
      assert.equal(read.status, 403, String(token))
      assert.equal(read.body, 'Forbidden')
      const listing = await requestWithHeaders(localUrl, `/hyper/asset?url=${folder}${query}`, { accept: 'application/json' })
      assert.equal(listing.status, 403, String(token))
      const head = await requestWithHeaders(localUrl, `/hyper/asset?url=${song}${query}`, { range: 'bytes=0-3' }, 'HEAD')
      assert.equal(head.status, 403, String(token))
    }

    // The token goes in the address. A header with it, or another name for
    // it, counts for nothing.
    const inHeader = await requestWithHeaders(localUrl, `/hyper/asset?url=${song}`, { 'x-peersky-token': TOKEN })
    assert.equal(inHeader.status, 403)
    const otherName = await requestWithHeaders(localUrl, `/hyper/asset?url=${song}&Token=${TOKEN}`, {})
    assert.equal(otherName.status, 403)

    assert.deepEqual(fetchCalls, [])
    assert.deepEqual(refreshed, [])
  })

  // PeerTunes itself, unchanged, maps a hyper:// song through the bridge when
  // it reads it, and the address it gets carries the page's token.
  it('answers the addresses PeerTunes builds through the bridge with the token it was given', async (t) => {
    const PT = require('../../assets/peertunes/js/metadata.js')
    const window = { peerskyServerToken: TOKEN }
    vm.runInNewContext(bridgeScript(), { window, encodeURIComponent })
    globalThis.window = window
    t.after(() => { delete globalThis.window })

    const mapped = PT.mapP2p('hyper://abc/music/01 Song.mp3')
    assert.equal(mapped, `/hyper/asset?url=${encodeURIComponent('hyper://abc/music/01 Song.mp3')}&token=${TOKEN}`)
    const response = await fetch(`${localUrl}${mapped}`)
    assert.equal(response.status, 200)
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), SONG_BYTES)
  })

  // Anyone on the phone can fetch these, so the token is in none of them.
  it('needs no token for the page and its files, and sends none', async () => {
    const keys = Object.keys(peertunesAssets)
    assert.ok(keys.includes('index.html') && keys.length > 5)
    for (const key of keys) {
      const response = await requestWithHeaders(localUrl, `/${key}`, {})
      assert.equal(response.status, 200, key)
      assert.ok(!response.body.includes(TOKEN), key)
      assert.doesNotMatch(response.body, /[0-9a-f]{64}/, key)
    }
  })

  it('keeps proxied drive content unreadable by other sites and unrenderable', async () => {
    const response = await fetch(asset('hyper://abc/evil.html'))

    assert.equal(response.status, 200)
    // A drive must not be able to run scripts on the PeerTunes origin, which is
    // fixed and holds the user's library.
    assert.equal(response.headers.get('content-type'), 'application/octet-stream')
    // And no website may read drive bytes back through the proxy.
    assert.equal(response.headers.get('access-control-allow-origin'), null)

    const audio = await fetch(asset('hyper://abc/music/01 Song.mp3'))
    assert.equal(audio.headers.get('content-type'), 'audio/mpeg')
  })

  it('survives a client that walks away mid-track', async () => {
    // Skipping a track disconnects mid-stream. That used to reach sendError and
    // hand the error to res.destroy, which can abort the whole Bare worklet and
    // take hyper and PeerChat down with it.
    await new Promise((resolve, reject) => {
      const { hostname, port } = new URL(localUrl)
      const request = http.request({
        hostname,
        port,
        path: `/hyper/asset?url=${encodeURIComponent('hyper://abc/long.mp3')}&token=${TOKEN}`,
        method: 'GET'
      }, (response) => {
        response.once('data', () => {
          request.destroy()
          resolve()
        })
      })
      request.on('error', () => resolve())
      request.end()
      setTimeout(reject, 5000, new Error('stream never started'))
    })

    await new Promise((resolve) => setTimeout(resolve, 100))

    // The server is still up and still serving.
    const after = await fetch(`${localUrl}/`)
    assert.equal(after.status, 200)
  })

  it('never hands a late error to destroy', () => {
    // Bare aborts the whole JS worklet if a late stream error goes through its
    // native HTTP callback, which would take hyper and PeerChat down too. And a
    // client that walked away is not an error worth reporting at all.
    const calls = []
    const makeRes = (overrides) => ({
      headersSent: false,
      destroyed: false,
      statusCode: 0,
      setHeader () {},
      end () { calls.push(['end']) },
      destroy (...args) { calls.push(['destroy', ...args]) },
      ...overrides
    })

    sendError({ aborted: true }, makeRes({ headersSent: true }), new Error('gone'))
    assert.deepEqual(calls, [], 'an aborted request should be left alone')

    sendError({}, makeRes({ destroyed: true }), new Error('gone'))
    assert.deepEqual(calls, [], 'a destroyed response should be left alone')

    sendError({}, makeRes({ headersSent: true }), new Error('late failure'))
    assert.deepEqual(calls, [['destroy']], 'destroy must be called with no error')

    calls.length = 0
    const res = makeRes({})
    sendError({}, res, Object.assign(new Error('bad drive'), { statusCode: 502 }))
    assert.equal(res.statusCode, 502)
    assert.deepEqual(calls, [['end']])
  })

  it('reads a listing without globals the Bare runtime lacks', async () => {
    // Bare has no TextDecoder. Node does, so a test that assumes it passes here
    // and then 502s on device with "TextDecoder is not defined". Take the
    // globals away for the duration so this path is exercised as Bare sees it.
    const removed = {}
    for (const name of ['TextDecoder', 'TextEncoder']) {
      removed[name] = globalThis[name]
      delete globalThis[name]
    }

    try {
      const response = await fetch(asset('hyper://abc/streamed/'), {
        headers: { accept: 'application/json' }
      })

      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), ['Song é'])
    } finally {
      for (const [name, value] of Object.entries(removed)) {
        if (value !== undefined) globalThis[name] = value
      }
    }
  })

  it('passes the upstream reason through instead of a generic failure', async () => {
    // Without this every failure looked identical in the UI, which made a
    // folder that works on one device and not another impossible to diagnose.
    const response = await fetch(asset('hyper://abc/broken/'), {
      headers: { accept: 'application/json' }
    })

    assert.equal(response.status, 500)
    const body = await response.text()
    assert.match(body, /Internal Error/)
    assert.match(body, /REQUEST_TIMEOUT/)
  })

  it('retries a listing that was only slow, and gives up on a real 404', async () => {
    // Each attempt keeps whatever blocks it fetched, so a cold folder warms up
    // rather than failing outright. This is the Android "/Classic/ fails but /
    // works" shape: the root needs far fewer reads than a folder of tracks.
    const response = await fetch(asset('hyper://abc/flaky/'), {
      headers: { accept: 'application/json' }
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), ['Warmed.mp3'])
    assert.equal(fetchCalls.filter((call) => call.url === 'hyper://abc/flaky/').length, 3)

    // A 404 is an answer, not a hiccup, so it must not be retried.
    fetchCalls.length = 0
    const missing = await fetch(asset('hyper://abc/missing/'), {
      headers: { accept: 'application/json' }
    })
    assert.equal(missing.status, 404)
    assert.equal(fetchCalls.length, 1)
  })

  // A drive this phone has never read says "Peers Not Found" until a peer
  // connects. The first add of a new drive used to fail on that, and the
  // second worked.
  it('waits for peers on a drive it has not read before', async () => {
    const response = await fetch(asset('hyper://cold/'), {
      headers: { accept: 'application/json' }
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), ['Found.mp3'])
    assert.equal(fetchCalls.filter((call) => call.url === 'hyper://cold/').length, 3)
    assert.deepEqual(refreshed, ['hyper://cold/', 'hyper://cold/'])
  })

  // Starting a download of the whole folder from here competed with the reads
  // an import was still making, and nested folders came back empty. The page
  // asks for it once the import is done.
  it('never starts a download on its own when a listing is served', async () => {
    const source = await readFile(new URL('../../backend/peertunes/server.mjs', import.meta.url), 'utf8')
    assert.doesNotMatch(source, /keepHyperOffline|keepOffline/)
  })

  it('refuses a listing that would not fit in memory', async () => {
    const response = await fetch(asset('hyper://abc/huge/'), {
      headers: { accept: 'application/json' }
    })

    assert.equal(response.status, 413)
  })
})

// The first import of a big folder from a drive this phone had just been
// given said "No songs found", and the second one worked: its listing gave
// up after six seconds of "Peers Not Found", where the rest of the phone
// looks for someone who has a drive for thirty.
describe('PeerTunes listings of a drive this phone has not read', () => {
  const asset = (localUrl, url) => `${localUrl}/hyper/asset?url=${encodeURIComponent(url)}&token=${TOKEN}`
  const json = { headers: { accept: 'application/json' } }

  async function serve (waitForPeer) {
    const calls = []
    const server = createPeerTunesHttpServer({ httpImpl: http, fetch: createFakeHyperFetch(calls), waitForPeer, token: TOKEN })
    return { server, calls, localUrl: await listen(server) }
  }

  it('looks for someone who has the drive before it lists a folder', async () => {
    const order = []
    const { server, calls, localUrl } = await serve(async (url) => { order.push(`wait ${url}`); return true })
    try {
      const response = await fetch(asset(localUrl, 'hyper://abc/music/'), json)
      assert.equal(response.status, 200)
      assert.deepEqual(order, ['wait hyper://abc/music/'])
      assert.equal(calls.length, 1)
    } finally {
      await closeServer(server)
    }
  })

  it('says nobody was found, without asking the drive, when nobody answered', async () => {
    const { server, calls, localUrl } = await serve(async () => false)
    try {
      const response = await fetch(asset(localUrl, 'hyper://abc/music/'), json)
      assert.equal(response.status, 404)
      assert.match(await response.text(), /Peers Not Found/)
      assert.equal(calls.length, 0)
    } finally {
      await closeServer(server)
    }
  })

  it('lists the folder anyway when the wait itself breaks', async () => {
    const { server, localUrl } = await serve(async () => { throw new Error('runtime closed') })
    try {
      const response = await fetch(asset(localUrl, 'hyper://abc/music/'), json)
      assert.equal(response.status, 200)
    } finally {
      await closeServer(server)
    }
  })

  it('takes the wait from the phone\'s Hyper reads', async () => {
    const source = await readFile(new URL('../../backend/peertunes/server.mjs', import.meta.url), 'utf8')
    assert.match(source, /waitForPeer: waitForHyperPeer/)
    const hyper = await readFile(new URL('../../backend/hyper/fetch.mjs', import.meta.url), 'utf8')
    assert.match(hyper, /export function waitForHyperPeer \(url\) \{\n[\s\S]{0,200}waitForFirstPeer\(drive, runtime/)
  })
})

// PeerTunes on the phone publishes as it does on the desktop: the drive by
// name, then each song and the playlist file. Its web view cannot fetch
// hyper://, so the writes come through here.
describe('PeerTunes publishing from the phone', () => {
  let server
  let localUrl
  let writes

  const write = (url, init) => fetch(`${localUrl}/hyper/write?url=${encodeURIComponent(url)}&token=${TOKEN}`, init)

  beforeEach(async () => {
    writes = []
    server = createPeerTunesHttpServer({
      httpImpl: http,
      fetch: createFakeHyperFetch([]),
      write: async (request) => {
        writes.push(request)
        if (request.method === 'POST') return { ok: true, status: 200, headers: { location: 'hyper://drive/' }, body: 'hyper://drive/' }
        if (request.url.includes('elsewhere')) return { ok: false, status: 403, error: 'A page can only write to drives it created' }
        return { ok: true, status: 201, headers: {}, body: '' }
      },
      maxPublishBytes: 64,
      token: TOKEN
    })
    localUrl = await listen(server)
  })

  afterEach(async () => {
    await closeServer(server)
  })

  it('asks for the drive by name and puts each file in it, with its type', async () => {
    const drive = await write('hyper://localhost/?key=peertunes', { method: 'POST' })
    assert.equal(drive.status, 200)
    assert.equal(drive.headers.get('location'), 'hyper://drive/')
    assert.equal(await drive.text(), 'hyper://drive/')

    const song = await write('hyper://drive/mix-abc123/01 Song.mp3', { method: 'PUT', body: SONG_BYTES, headers: { 'Content-Type': 'audio/mpeg' } })
    assert.equal(song.status, 201)
    const list = await write('hyper://drive/mix-abc123/playlist.json', { method: 'PUT', body: '{"tracks":[]}', headers: { 'Content-Type': 'application/json' } })
    assert.equal(list.status, 201)

    assert.deepEqual(writes.map(({ url, method }) => [method, url]), [
      ['POST', 'hyper://localhost/?key=peertunes'],
      ['PUT', 'hyper://drive/mix-abc123/01 Song.mp3'],
      ['PUT', 'hyper://drive/mix-abc123/playlist.json']
    ])
    assert.equal(writes[0].body, null)
    assert.deepEqual(new Uint8Array(writes[1].body), SONG_BYTES)
    assert.equal(writes[1].headers['Content-Type'], 'audio/mpeg')
    assert.equal(Buffer.from(writes[2].body).toString(), '{"tracks":[]}')
  })

  it('passes a refusal on, and takes no file larger than it can hold', async () => {
    const refused = await write('hyper://elsewhere/song.mp3', { method: 'PUT', body: 'x' })
    assert.equal(refused.status, 403)
    assert.match(await refused.text(), /only write to drives it created/)

    const big = await write('hyper://drive/mix/big.mp3', { method: 'PUT', body: new Uint8Array(65) })
    assert.equal(big.status, 413)
    assert.equal(writes.some((request) => request.url.endsWith('big.mp3')), false)
  })

  it('needs this run\'s token, and only takes POST and PUT', async () => {
    const url = encodeURIComponent('hyper://localhost/?key=peertunes')
    assert.equal((await fetch(`${localUrl}/hyper/write?url=${url}`, { method: 'POST' })).status, 403)
    assert.equal((await fetch(`${localUrl}/hyper/write?url=${url}&token=${createLoopbackToken()}`, { method: 'POST' })).status, 403)
    assert.equal((await write('hyper://drive/a.mp3', { method: 'GET' })).status, 405)
    assert.equal((await write('hyper://drive/a.mp3', { method: 'DELETE' })).status, 405)
    assert.equal(writes.length, 0)
  })

  it('writes as PeerTunes, under a name no web page can have', async () => {
    const calls = []
    const hyper = {
      ensureFetchGlobals () {},
      refreshHyperNetworkFor: async () => {},
      routedHyperFetch: createFakeHyperFetch([]),
      routedHyperRangeFetch: null,
      fetchHyper: async (request) => {
        calls.push(request)
        return { ok: true, status: 200, headers: {}, body: 'hyper://drive/' }
      },
      withHyperRuntimeForAddress: async () => { throw new Error('No drives in this test') },
      hyperOfflineNetworkAllowed: () => true
    }
    try {
      const run = await startPeerTunesServer({ httpImpl: http, port: 0, hyper })
      const response = await fetch(`${run.localUrl}/hyper/write?url=${encodeURIComponent('hyper://localhost/?key=peertunes')}&token=${run.token}`, { method: 'POST' })
      assert.equal(response.status, 200)
    } finally {
      await stopPeerTunesServer()
    }
    assert.equal(calls.length, 1)
    assert.equal(calls[0].site, PEERTUNES_SITE)
    assert.equal(calls[0].method, 'POST')
    assert.equal(pageSiteId(PEERTUNES_SITE), null)
  })
})

describe('PeerTunes server helpers', () => {
  it('resolves only bundled files', () => {
    assert.equal(resolveStaticAsset('/').key, 'index.html')
    assert.equal(resolveStaticAsset('/js/ui.js').key, 'js/ui.js')
    assert.equal(resolveStaticAsset('/js/../index.html'), null)
    assert.equal(resolveStaticAsset('/./index.html'), null)
    assert.equal(resolveStaticAsset('/js\\ui.js'), null)
    assert.equal(resolveStaticAsset('/%E0%A4%A'), null)
    assert.equal(resolveStaticAsset('/README.md'), null)
    assert.equal(resolveStaticAsset('/LICENSE'), null)
  })

  it('injects the bridge after <head>, or first when there is no head', () => {
    assert.equal(
      injectHyperBridge('<html><head lang="en"><meta></head></html>'),
      `<html><head lang="en">${HYPER_BRIDGE_SCRIPT}<meta></head></html>`
    )
    assert.equal(injectHyperBridge('<p>hi</p>'), `${HYPER_BRIDGE_SCRIPT}<p>hi</p>`)
  })

  // The served page holds no token. The bridge adds the one the app gave the
  // page, read when the page asks, so a page loaded again with a new one uses
  // that.
  it('keeps the bridge path relative and adds the page\'s token only when asked', () => {
    assert.doesNotMatch(HYPER_BRIDGE_SCRIPT, /[0-9a-f]{64}/)
    assert.match(HYPER_BRIDGE_SCRIPT, /"\/hyper\/asset\?url="/)

    const window = {}
    vm.runInNewContext(bridgeScript(), { window, encodeURIComponent })
    assert.equal(JSON.stringify(window.peerskyProtocols), '["hyper"]')
    assert.equal(window.peerskyHyperAsset('hyper://abc/a b.mp3'), '/hyper/asset?url=hyper%3A%2F%2Fabc%2Fa%20b.mp3')
    window.peerskyServerToken = TOKEN
    assert.equal(window.peerskyHyperAsset('hyper://abc/a b.mp3'), `/hyper/asset?url=hyper%3A%2F%2Fabc%2Fa%20b.mp3&token=${TOKEN}`)
    assert.equal(window.peerskyHyperWrite('hyper://localhost/?key=peertunes'), `/hyper/write?url=hyper%3A%2F%2Flocalhost%2F%3Fkey%3Dpeertunes&token=${TOKEN}`)
    const next = createLoopbackToken()
    window.peerskyServerToken = next
    assert.ok(window.peerskyHyperAsset('hyper://abc/a.mp3').endsWith(`&token=${next}`))
  })
})

// Each run of the real server, on Node's http instead of Bare's, with
// stand-ins for the Hyper calls.
describe('PeerTunes server runs', () => {
  it('makes a new token for each run, and logs neither', async () => {
    const reads = []
    const hyper = {
      ensureFetchGlobals () {},
      refreshHyperNetworkFor: async () => {},
      routedHyperFetch: createFakeHyperFetch(reads),
      routedHyperRangeFetch: null,
      withHyperRuntimeForAddress: async () => { throw new Error('No drives in this test') },
      hyperOfflineNetworkAllowed: () => true
    }
    const start = () => startPeerTunesServer({ httpImpl: http, port: 0, hyper })
    const song = `url=${encodeURIComponent('hyper://abc/music/01 Song.mp3')}`

    const logged = []
    const levels = ['log', 'info', 'warn', 'error', 'debug']
    const kept = Object.fromEntries(levels.map((level) => [level, console[level]]))
    for (const level of levels) console[level] = (...args) => { logged.push(args.map(String).join(' ')) }

    let first
    let second
    try {
      first = await start()
      assert.equal(first.ok, true)
      assert.match(first.token, /^[0-9a-f]{64}$/)
      // Asked again while it runs: the same run, the same token.
      assert.equal((await start()).token, first.token)

      const page = await fetch(`${first.localUrl}/`)
      assert.equal(page.status, 200)
      assert.ok(!(await page.text()).includes(first.token))
      assert.equal((await fetch(`${first.localUrl}/hyper/asset?${song}`)).status, 403)
      assert.equal((await fetch(`${first.localUrl}/hyper/asset?${song}&token=${first.token}`)).status, 200)
      await stopPeerTunesServer()

      second = await start()
      assert.match(second.token, /^[0-9a-f]{64}$/)
      assert.notEqual(second.token, first.token)
      // The last run's token reads nothing now.
      assert.equal((await fetch(`${second.localUrl}/hyper/asset?${song}&token=${first.token}`)).status, 403)
      assert.equal((await fetch(`${second.localUrl}/hyper/asset?${song}&token=${second.token}`)).status, 200)
    } finally {
      await stopPeerTunesServer()
      Object.assign(console, kept)
    }

    assert.equal(reads.length, 2)
    for (const line of logged) {
      assert.ok(!line.includes(first.token), line)
      assert.ok(!line.includes(second.token), line)
    }
  })
})

describe('PeerTunes RPC command', () => {
  it('uses a command id that no other RPC shares', () => {
    const ids = Object.entries(commands)
      .filter(([name]) => name.startsWith('RPC_'))
      .map(([, value]) => value)

    assert.equal(commands.RPC_PEERTUNES_START, 70)
    assert.equal(new Set(ids).size, ids.length)
  })
})

function createFakeHyperFetch (calls) {
  return async (url, options = {}) => {
    calls.push({ url, options })

    if (url === 'hyper://abc/music/') {
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
        text: async () => JSON.stringify(['01 Song.mp3', 'covers/'])
      }
    }

    if (url === 'hyper://abc/music/01 Song.mp3') {
      const rangeHeader = readHeader(options.headers, 'range')
      const range = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader || '')
      const start = range ? Number(range[1]) : 0
      const end = range ? (range[2] ? Number(range[2]) : SONG_BYTES.length - 1) : SONG_BYTES.length - 1
      const chunk = SONG_BYTES.subarray(start, end + 1)
      const headers = {
        'content-type': 'audio/mpeg',
        'content-length': String(chunk.byteLength),
        'accept-ranges': 'bytes'
      }
      if (range) headers['content-range'] = `bytes ${start}-${end}/${SONG_BYTES.length}`

      return {
        ok: true,
        status: range ? 206 : 200,
        statusText: 'OK',
        headers: new Headers(headers),
        body: (async function * () { yield chunk })()
      }
    }

    if (url === 'hyper://abc/long.mp3') {
      const chunk = new Uint8Array(64 * 1024)
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes' }),
        body: (async function * () {
          for (let index = 0; index < 64; index++) {
            await new Promise((resolve) => setTimeout(resolve, 5))
            yield chunk
          }
        })()
      }
    }

    if (url === 'hyper://abc/evil.html') {
      const bytes = new TextEncoder().encode('<script>alert(1)</script>')
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({
          'content-type': 'text/html; charset=utf-8',
          'content-length': String(bytes.byteLength)
        }),
        body: (async function * () { yield bytes })()
      }
    }

    if (url === 'hyper://cold/') {
      const attempt = calls.filter((call) => call.url === url).length
      if (attempt < 3) {
        return {
          ok: false,
          status: 404,
          statusText: 'Not Found',
          headers: new Headers(),
          body: (async function * () { yield new TextEncoder().encode('Peers Not Found') })()
        }
      }
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
        text: async () => JSON.stringify(['Found.mp3'])
      }
    }

    if (url === 'hyper://abc/flaky/') {
      // Fails twice, then succeeds: the shape of a cold folder warming up.
      const attempt = calls.filter((call) => call.url === url).length
      if (attempt < 3) {
        return {
          ok: false,
          status: 500,
          statusText: 'Internal Error',
          headers: new Headers(),
          body: (async function * () { yield new TextEncoder().encode('REQUEST_TIMEOUT') })()
        }
      }
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
        text: async () => JSON.stringify(['Warmed.mp3'])
      }
    }

    if (url === 'hyper://abc/broken/') {
      return {
        ok: false,
        status: 500,
        statusText: 'Internal Error',
        headers: new Headers({ 'content-type': 'text/plain' }),
        body: (async function * () {
          yield new TextEncoder().encode('REQUEST_TIMEOUT: block not available\n    at Hypercore.get')
        })()
      }
    }

    if (url === 'hyper://abc/streamed/') {
      // Split a multi-byte character across chunks so a per-chunk decode would
      // corrupt it, and deliver it as a stream so the reader path is used.
      const bytes = [
        new Uint8Array([0x5b, 0x22, 0x53, 0x6f, 0x6e, 0x67, 0x20]),
        new Uint8Array([0xc3]),
        new Uint8Array([0xa9, 0x22, 0x5d])
      ]
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
        body: (async function * () { for (const chunk of bytes) yield chunk })()
      }
    }

    if (url === 'hyper://abc/huge/') {
      const chunk = new Uint8Array(1024 * 1024)
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
        body: (async function * () { for (let index = 0; index < 8; index++) yield chunk })()
      }
    }

    return {
      ok: false,
      status: 404,
      statusText: 'Not Found',
      headers: new Headers(),
      text: async () => 'not found'
    }
  }
}

function requestWithHeaders (baseUrl, path, headers, method = 'GET') {
  const { hostname, port } = new URL(baseUrl)
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname, port, path, method, headers }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }))
    })
    request.on('error', reject)
    request.end()
  })
}

// The bridge as the page runs it, without its script tags.
function bridgeScript () {
  return HYPER_BRIDGE_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '')
}

function readHeader (headers, name) {
  if (!headers) return null
  if (typeof headers.get === 'function') return headers.get(name)
  return headers[name] || headers[name.toLowerCase()] || null
}

function rawRequest (baseUrl, path) {
  const { hostname, port } = new URL(baseUrl)
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname, port, path, method: 'GET' }, (response) => {
      response.resume()
      response.on('end', () => resolve({ status: response.statusCode }))
    })
    request.on('error', reject)
    request.end()
  })
}

function listen (instance) {
  return new Promise((resolve, reject) => {
    instance.once('error', reject)
    instance.listen(0, '127.0.0.1', () => {
      const address = instance.address()
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

function closeServer (instance) {
  return new Promise((resolve) => {
    instance.close(() => resolve())
  })
}
