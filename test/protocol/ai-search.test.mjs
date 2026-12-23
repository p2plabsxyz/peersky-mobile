import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import { describe, it } from 'node:test'
import { decidesSearch, makeAssetFetch, makeSearchFetch, MAX_REDIRECTS, nat64Address, nearbyAsk, nearbyNote, pinnedLookup, publicAddresses, searchTheWeb, shownStep } from '../../backend/ai/search.mjs'
import { noResultsRules, pageRules, SOURCE_STYLE, sourceRules, withAnswerRules } from '../../backend/ai/sources.mjs'
import { asksNearby, nearbySearch } from '../../backend/ai/nearby.mjs'
import { createIconCache } from '../../backend/ai/favicons.mjs'
import { readFile } from 'node:fs/promises'
import { createMapCache, placeLanguages } from '../../backend/ai/maps.mjs'

// The network side of AI Chat's web search on the phone (backend/ai/
// search.mjs), with the rules PeerSky Desktop's src/llm/search.js has: what
// it opens, what it refuses, how much it reads. The network is a fake that
// answers from a small table, as Bare's http modules would.

const PUBLIC = { address: '93.184.215.14', family: 4 }

function fakeLookup (table = {}) {
  const asked = []
  async function lookup (host) {
    asked.push(host)
    if (table[host] instanceof Error) throw table[host]
    return table[host] || [PUBLIC]
  }
  lookup.asked = asked
  return lookup
}

// routes: url -> { status, headers, chunks, redirect, hang }. Each request
// is kept, with its options and what was written.
function fakeNetwork (routes) {
  const made = []
  const request = (protocol) => (options, onresponse) => {
    const req = new EventEmitter()
    req.options = options
    req.written = []
    req.destroyed = false
    made.push(req)
    const url = `${protocol}//${options.host}${options.path}`
    req.url = url
    req.write = (data) => req.written.push(Buffer.from(data).toString())
    req.destroy = () => { req.destroyed = true }
    req.end = () => setImmediate(() => {
      const route = routes[url]
      if (!route) return req.emit('error', new Error(`ENOTFOUND ${url}`))
      if (route.hang) return
      const res = new EventEmitter()
      res.statusCode = route.status || (route.redirect ? 302 : 200)
      res.headers = route.redirect ? { location: route.redirect } : (route.headers || { 'content-type': 'text/html; charset=utf-8' })
      onresponse(res)
      for (const chunk of route.chunks || []) {
        if (req.destroyed) return
        res.emit('data', Buffer.from(chunk))
      }
      if (!req.destroyed) res.emit('end')
    })
    return req
  }
  return { network: { http: { request: request('http:') }, https: { request: request('https:') } }, made }
}

async function codeOf (promise) {
  try {
    await promise
  } catch (error) {
    return error.code
  }
  return null
}

describe('AI Chat web search on the phone: fetching pages', () => {
  it('opens a public page with no cookies, to the addresses it checked, and reads its text', async () => {
    const { network, made } = fakeNetwork({ 'https://example.com/a?b=1': { chunks: ['<p>Hello ', 'there</p>'] } })
    const lookup = fakeLookup()
    const fetchText = makeSearchFetch({ network, lookup, locale: 'de-DE', userAgent: 'PeerSky/1.1.0' })
    const out = await fetchText('https://example.com/a?b=1', { headers: { Cookie: 'sid=1', 'X-Other': 'y' } })
    assert.deepEqual(out, { status: 200, url: 'https://example.com/a?b=1', type: 'text/html; charset=utf-8', text: '<p>Hello there</p>' })
    const [req] = made
    assert.equal(req.options.method, 'GET')
    assert.equal(req.options.host, 'example.com')
    assert.equal(req.options.port, 443)
    assert.equal(req.options.path, '/a?b=1')
    // A connection of its own, never one kept for another site.
    assert.equal(req.options.agent, false)
    assert.deepEqual(req.options.headers, {
      host: 'example.com',
      accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
      'accept-language': 'de-DE,en;q=0.8',
      'accept-encoding': 'identity',
      'user-agent': 'PeerSky/1.1.0'
    })
    // The connection asks the pinned lookup, which gives the checked address
    // and never asks DNS again.
    assert.deepEqual(lookup.asked, ['example.com'])
    await new Promise((resolve) => req.options.lookup('example.com', { all: true }, (error, list) => {
      assert.equal(error, null)
      assert.deepEqual(list, [PUBLIC])
      resolve()
    }))
    assert.deepEqual(lookup.asked, ['example.com'])
  })

  it('posts a search form with its body, its length and its type only', async () => {
    const { network, made } = fakeNetwork({ 'https://html.duckduckgo.com/html/': { chunks: ['results'] } })
    const fetchText = makeSearchFetch({ network, lookup: fakeLookup() })
    const out = await fetchText('https://html.duckduckgo.com/html/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'q=x&kl=' })
    assert.equal(out.text, 'results')
    assert.deepEqual(made[0].written, ['q=x&kl='])
    assert.equal(made[0].options.method, 'POST')
    assert.equal(made[0].options.headers['content-type'], 'application/x-www-form-urlencoded')
    assert.equal(made[0].options.headers['content-length'], '7')
  })

  it('refuses the local network, other ports and names that resolve to it, before any request', async () => {
    const { network, made } = fakeNetwork({})
    const lookup = fakeLookup({
      'rebind.example.com': [PUBLIC, { address: '192.168.1.1', family: 4 }],
      'six.example.com': [{ address: 'fd00::1', family: 6 }],
      'gone.example.com': new Error('ENOTFOUND')
    })
    const fetchText = makeSearchFetch({ network, lookup })
    for (const url of [
      'http://127.0.0.1/', 'http://localhost:11435/v1/models', 'http://192.168.1.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data',
      'https://example.com:8443/', 'https://user:pw@example.com/', 'file:///etc/hosts', 'http://router/', 'http://printer.local/',
      'https://rebind.example.com/', 'https://six.example.com/', 'https://gone.example.com/'
    ]) {
      assert.equal(await codeOf(fetchText(url)), 'ERR_NOT_PUBLIC', url)
    }
    assert.equal(made.length, 0)
  })

  it('follows a redirect to a public page, and refuses one to the local network', async () => {
    const { network, made } = fakeNetwork({
      'https://example.com/old': { redirect: '/new' },
      'https://example.com/new': { chunks: ['moved here'] },
      'https://evil.example.com/': { redirect: 'http://169.254.169.254/latest/meta-data' },
      'https://sneaky.example.com/': { redirect: 'https://inside.example.com/' }
    })
    const lookup = fakeLookup({ 'inside.example.com': [{ address: '10.0.0.7', family: 4 }] })
    const fetchText = makeSearchFetch({ network, lookup })
    const moved = await fetchText('https://example.com/old')
    assert.equal(moved.url, 'https://example.com/new')
    assert.equal(moved.text, 'moved here')
    // The redirect itself was not read on, and its connection closed.
    assert.equal(made[0].destroyed, true)
    for (const url of ['https://evil.example.com/', 'https://sneaky.example.com/']) {
      assert.equal(await codeOf(fetchText(url)), 'ERR_NOT_PUBLIC', url)
    }
    // Only the first hop of each went out.
    assert.deepEqual(made.map((req) => req.url), ['https://example.com/old', 'https://example.com/new', 'https://evil.example.com/', 'https://sneaky.example.com/'])
  })

  it('asks for a page again with GET after a form is redirected', async () => {
    const { network, made } = fakeNetwork({
      'https://example.com/form': { redirect: '/done', status: 303 },
      'https://example.com/done': { chunks: ['ok'] }
    })
    const fetchText = makeSearchFetch({ network, lookup: fakeLookup() })
    await fetchText('https://example.com/form', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'q=1' })
    assert.equal(made[1].options.method, 'GET')
    assert.deepEqual(made[1].written, [])
    assert.equal(made[1].options.headers['content-length'], undefined)
  })

  it('stops after three redirects', async () => {
    const routes = {}
    for (let i = 0; i < 6; i++) routes[`https://example.com/${i}`] = { redirect: `https://example.com/${i + 1}` }
    const { network, made } = fakeNetwork(routes)
    const fetchText = makeSearchFetch({ network, lookup: fakeLookup() })
    assert.equal(await codeOf(fetchText('https://example.com/0')), 'ERR_TOO_MANY_REDIRECTS')
    assert.equal(made.length, MAX_REDIRECTS + 1)
  })

  it('reads a page only up to the size limit, and nothing that is not plain text', async () => {
    const { network, made } = fakeNetwork({
      'https://example.com/big': { chunks: ['a'.repeat(600), 'b'.repeat(600), 'c'.repeat(600)] },
      'https://example.com/file.zip': { headers: { 'content-type': 'application/zip' }, chunks: ['PK...'] },
      'https://example.com/packed': { headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' }, chunks: ['\x1f\x8b...'] },
      'https://example.com/old.txt': { headers: { 'content-type': 'text/plain; charset=iso-8859-1' }, chunks: [Buffer.from([0x63, 0x61, 0x66, 0xe9])] }
    })
    const fetchText = makeSearchFetch({ network, lookup: fakeLookup(), maxBytes: 1000 })
    const big = await fetchText('https://example.com/big')
    assert.equal(big.text, 'a'.repeat(600) + 'b'.repeat(400))
    assert.equal(made[0].destroyed, true)
    const zip = await fetchText('https://example.com/file.zip')
    assert.deepEqual([zip.type, zip.text], ['application/zip', ''])
    assert.equal((await fetchText('https://example.com/packed')).text, '')
    assert.equal((await fetchText('https://example.com/old.txt')).text, 'café')
  })

  it('stops when the search stops, and when its time runs out', async () => {
    const { network, made } = fakeNetwork({ 'https://example.com/slow': { hang: true } })
    const fetchText = makeSearchFetch({ network, lookup: fakeLookup() })
    const controller = new AbortController()
    const pending = fetchText('https://example.com/slow', { signal: controller.signal })
    await new Promise((resolve) => setTimeout(resolve, 20))
    controller.abort(Object.assign(new Error('Timed out'), { code: 'ERR_TIMEOUT' }))
    assert.equal(await codeOf(pending), 'ERR_TIMEOUT')
    assert.equal(made[0].destroyed, true)
    // A name that never resolves is given up on too.
    const stuck = makeSearchFetch({ network, lookup: () => new Promise(() => {}) })
    const later = new AbortController()
    const waiting = stuck('https://example.com/slow', { signal: later.signal })
    later.abort()
    assert.equal(await codeOf(waiting), 'ERR_ABORTED')
  })

  it('checks every address a name has, and an address in the link as it is', async () => {
    assert.deepEqual(await publicAddresses('example.com', { lookup: fakeLookup() }), [PUBLIC])
    assert.deepEqual(await publicAddresses('[2606:4700:4700::1111]', { lookup: fakeLookup() }), [{ address: '2606:4700:4700::1111', family: 6 }])
    assert.equal(await publicAddresses('10.1.2.3', { lookup: fakeLookup() }), null)
    assert.equal(await publicAddresses('mapped.example.com', { lookup: fakeLookup({ 'mapped.example.com': [{ address: '::ffff:127.0.0.1', family: 6 }] }) }), null)
    assert.equal(await publicAddresses('empty.example.com', { lookup: fakeLookup({ 'empty.example.com': [] }) }), null)
  })

  // A mobile network with no IPv4 of its own gives a site that has only
  // IPv4 an address in 64:ff9b::/96 with the real one inside. Turned away,
  // nothing on such a network could be searched.
  it('takes a NAT64 answer for a public site, and never one with a private address inside', async () => {
    assert.equal(nat64Address('64:ff9b::5db8:d822'), '93.184.216.34')
    assert.equal(nat64Address('64:FF9B::93.184.216.34'), '93.184.216.34')
    assert.equal(nat64Address('2606:4700:4700::1111'), '')
    assert.equal(nat64Address('64:ff9b:1::5db8:d822'), '')
    const nat = (address) => fakeLookup({ 'v4only.example.com': [{ address, family: 6 }] })
    assert.deepEqual(await publicAddresses('v4only.example.com', { lookup: nat('64:ff9b::5db8:d822') }), [{ address: '64:ff9b::5db8:d822', family: 6 }])
    assert.equal(await publicAddresses('v4only.example.com', { lookup: nat('64:ff9b::c0a8:102') }), null)
    assert.equal(await publicAddresses('v4only.example.com', { lookup: nat('64:ff9b::7f00:1') }), null)
    // Written in a link it is still turned away: only DNS gives one.
    assert.equal(await publicAddresses('[64:ff9b::5db8:d822]', { lookup: fakeLookup() }), null)
  })

  it('pins a real connection to the address checked, whatever the name', async () => {
    const server = http.createServer((req, res) => res.end(`host ${req.headers.host}`))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address()
      const body = await new Promise((resolve, reject) => {
        const req = http.request({
          host: 'pinned.example.com',
          port,
          path: '/',
          agent: false,
          lookup: pinnedLookup([{ address: '127.0.0.1', family: 4 }])
        }, (res) => {
          let text = ''
          res.on('data', (chunk) => { text += chunk })
          res.on('end', () => resolve(text))
        })
        req.on('error', reject)
        req.end()
      })
      assert.equal(body, `host pinned.example.com:${port}`)
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
    // Asked for one family it does not have, it has nothing to give.
    await new Promise((resolve) => pinnedLookup([PUBLIC])('example.com', { family: 6, all: true }, (error) => {
      assert.equal(error.code, 'ENOTFOUND')
      resolve()
    }))
  })

  it('tells AI Chat the steps, the queries and the sources, and nothing else of a page', () => {
    assert.deepEqual(shownStep({ step: 'reading', sources: [{ n: 1, title: 'A', url: 'https://example.com/a', text: 'page text' }, { n: 2, title: 'B', url: 'http://192.168.1.1/' }] }), {
      step: 'reading',
      sources: [{ n: 1, title: 'A', url: 'https://example.com/a' }]
    })
    assert.deepEqual(shownStep({ step: 'searched', query: 'x'.repeat(300), count: 4 }), { step: 'searched', query: 'x'.repeat(200), count: 4 })
    assert.equal(shownStep({ step: 'searching', queries: ['a', 'b', 'c', 'd', 'e', 'f'] }).queries.length, 5)
  })
})

// What AI Chat shows beside an answer (a site's icon, a map) comes through
// makeAssetFetch: the same checks, https only, and only the types and size
// asked for, whole or not at all.
describe('AI Chat\'s icons and maps on the phone: fetching them', () => {
  const PNG = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]
  const image = (type, chunks = PNG) => ({ headers: { 'content-type': type }, chunks })
  const icons = (routes, maxBytes = 32 * 1024) => {
    const { network, made } = fakeNetwork(routes)
    return {
      made,
      fetchAsset: makeAssetFetch({ network, lookup: fakeLookup({ 'lan.peersky.app': [{ address: '192.168.1.2', family: 4 }] }), userAgent: 'PeerSky/1.1.0', maxBytes, accept: (type) => /^image\//.test(type) && !/svg/.test(type) })
    }
  }

  it('reads a picture of an allowed type, whole, with no cookies, to a public address over https only', async () => {
    const { fetchAsset, made } = icons({ 'https://icons.duckduckgo.com/a.ico': image('image/png') })
    const out = await fetchAsset('https://icons.duckduckgo.com/a.ico')
    assert.equal(out.status, 200)
    assert.equal(out.bytes.length, 32)
    assert.equal(made[0].options.agent, false)
    assert.equal(made[0].options.headers['user-agent'], 'PeerSky/1.1.0')
    assert.equal(Object.keys(made[0].options.headers).some((name) => /cookie/i.test(name)), false)
    assert.equal(await codeOf(fetchAsset('http://icons.duckduckgo.com/a.ico')), 'ERR_NOT_PUBLIC')
    assert.equal(await codeOf(fetchAsset('https://lan.peersky.app/a.ico')), 'ERR_NOT_PUBLIC')
  })

  it('refuses SVG or anything not asked for, and a body past its size rather than a cut one', async () => {
    const { fetchAsset } = icons({
      'https://icons.duckduckgo.com/svg.ico': image('image/svg+xml', ['<svg/>']),
      'https://icons.duckduckgo.com/page.ico': image('text/html', ['<html>']),
      'https://icons.duckduckgo.com/big.ico': image('image/png', [Buffer.alloc(20000), Buffer.alloc(20000)]),
      'https://icons.duckduckgo.com/hop.ico': { redirect: 'https://lan.peersky.app/x.ico' }
    })
    assert.equal(await codeOf(fetchAsset('https://icons.duckduckgo.com/svg.ico')), 'ERR_TYPE')
    assert.equal(await codeOf(fetchAsset('https://icons.duckduckgo.com/page.ico')), 'ERR_TYPE')
    assert.equal(await codeOf(fetchAsset('https://icons.duckduckgo.com/big.ico')), 'ERR_TOO_LARGE')
    // A redirect is checked as the first address was.
    assert.equal(await codeOf(fetchAsset('https://icons.duckduckgo.com/hop.ico')), 'ERR_NOT_PUBLIC')
  })

  it('keeps each site\'s icon, found or not, and asks for it once', async () => {
    let asked = 0
    const cache = createIconCache({
      fetchAsset: async (url) => {
        asked++
        return url.includes('example.com') ? { status: 200, type: 'image/png', bytes: Buffer.concat(PNG) } : { status: 404, type: 'text/plain', bytes: Buffer.alloc(0) }
      },
      logger: { warn () {} }
    })
    const first = await cache.icons(['example.com', 'www.example.com', 'none.example.org'])
    assert.match(first['example.com'], /^data:image\/png;base64,/)
    assert.equal(first['none.example.org'], null)
    await cache.icons(['example.com', 'none.example.org'])
    assert.equal(asked, 2)
  })

  it('asks Nominatim at most once a second, and keeps places and tiles', async () => {
    const times = []
    const cache = createMapCache({
      fetchJson: async (url) => {
        times.push(Date.now())
        return { status: 200, type: 'application/json', bytes: Buffer.from(JSON.stringify([{ lat: '48.8584', lon: '2.2945', name: url.includes('Eiffel') ? 'Eiffel Tower' : 'Louvre', display_name: 'Paris' }])) }
      },
      fetchTile: async () => ({ status: 200, type: 'image/png', bytes: Buffer.concat(PNG) }),
      interval: 300,
      logger: { warn () {} }
    })
    const [a, b] = await Promise.all([cache.map('Where is the Eiffel Tower?'), cache.map('Where is the Louvre?')])
    assert.equal(a.place, 'Eiffel Tower')
    assert.equal(b.place, 'Louvre')
    assert.equal(times.length, 2)
    assert.ok(times[1] - times[0] >= 290, `${times[1] - times[0]} ms apart`)
    assert.ok(a.tiles.length <= 6)
    // Where it is, for a maps app on the phone to open it.
    assert.deepEqual([a.lat, a.lon, Number.isInteger(a.zoom)], [48.8584, 2.2945, true])
    await cache.map('Where is the Eiffel Tower?')
    assert.equal(times.length, 2)
    assert.equal(await cache.map('Tell me a joke'), null)
  })

  it('asks for a map\'s tiles two at a time, as OpenStreetMap asks', async () => {
    let going = 0
    let most = 0
    const cache = createMapCache({
      fetchJson: async () => ({ status: 200, type: 'application/json', bytes: Buffer.from(JSON.stringify([{ lat: '48.8584', lon: '2.2945', name: 'Eiffel Tower', display_name: 'Paris' }])) }),
      fetchTile: async () => {
        most = Math.max(most, ++going)
        await new Promise((resolve) => setTimeout(resolve, 5))
        going--
        return { status: 200, type: 'image/png', bytes: Buffer.concat(PNG) }
      },
      logger: { warn () {} }
    })
    const map = await cache.map('Where is the Eiffel Tower?')
    assert.ok(map.tiles.length > 2)
    assert.equal(most, 2)
  })

  // On a phone no map showed and nothing said why. A place that could not
  // be looked up, or whose tiles did not come, still comes back, so the app
  // shows the place and the way to DuckDuckGo Maps.
  it('keeps the place when the map cannot be fetched, and asks again next time', async () => {
    const place = { status: 200, type: 'application/json', bytes: Buffer.from(JSON.stringify([{ lat: '18.5204', lon: '73.8567', name: 'Pune', display_name: 'Pune, Maharashtra, India' }])) }
    let online = false
    let asked = 0
    const cache = createMapCache({
      fetchJson: async () => {
        asked++
        if (!online) throw Object.assign(new Error('offline'), { code: 'ENOTFOUND' })
        return place
      },
      fetchTile: async () => { throw Object.assign(new Error('offline'), { code: 'ENOTFOUND' }) },
      interval: 0,
      logger: { warn () {} }
    })
    const first = await cache.map('best cafes in Pune')
    assert.deepEqual([first.failed, first.place, first.query, first.tiles.length], ['place', 'Pune', 'cafes near Pune', 0])
    online = true
    const second = await cache.map('best cafes in Pune')
    assert.equal(asked, 2)
    assert.deepEqual([second.failed, second.name, second.tiles.length, second.lat, second.lon], ['tiles', 'Pune, Maharashtra, India', 0, 18.5204, 73.8567])
    // A place OpenStreetMap does not know is no place: nothing to show.
    const none = createMapCache({ fetchJson: async () => ({ status: 200, type: 'application/json', bytes: Buffer.from('[]') }), fetchTile: async () => null, interval: 0, logger: { warn () {} } })
    assert.equal(await none.map('Where is Xyzzyville?'), null)
  })

  // With no language asked for, Nominatim named a place in its own script
  // (渋谷区 for Shibuya), and that name was the card's.
  it('names the place in the language PeerSky shows, English when it has none', async () => {
    const urls = []
    const cache = createMapCache({
      fetchJson: async (url) => {
        urls.push(url)
        const german = url.includes('accept-language=de%2Cen')
        return { status: 200, type: 'application/json', bytes: Buffer.from(JSON.stringify([{ lat: '35.6618', lon: '139.7041', name: german ? 'Shibuya' : 'Shibuya', display_name: german ? 'Shibuya, Tokio, Japan' : 'Shibuya, Tokyo, Japan', category: 'boundary', importance: 0.6 }])) }
      },
      fetchTile: async () => ({ status: 200, type: 'image/png', bytes: Buffer.concat(PNG) }),
      interval: 0,
      logger: { warn () {} }
    })
    assert.equal(placeLanguages('de'), 'de,en')
    assert.equal(placeLanguages('pt-BR'), 'pt-BR,pt,en')
    assert.equal(placeLanguages(''), 'en')
    assert.equal(placeLanguages('en'), 'en')
    assert.equal(placeLanguages('x&q=y'), 'en')
    const german = await cache.map('Where is Shibuya?', { locale: 'de' })
    assert.match(urls[0], /^https:\/\/nominatim\.openstreetmap\.org\/search\?format=jsonv2&limit=1&namedetails=1&q=Shibuya&accept-language=de%2Cen$/)
    assert.equal(german.name, 'Shibuya, Tokio, Japan')
    // Each language is a place of its own in the cache.
    const english = await cache.map('Where is Shibuya?')
    assert.match(urls[1], /&accept-language=en$/)
    assert.equal(english.name, 'Shibuya, Tokyo, Japan')
    await cache.map('Where is Shibuya?', { locale: 'de' })
    assert.equal(urls.length, 2)
    // The RPC passes the app's language on.
    const mesh = await readFile(new URL('../../backend/ai/mesh.mjs', import.meta.url), 'utf8')
    assert.match(mesh, /locale: typeof payload\.locale === 'string' \? payload\.locale\.slice\(0, 16\) : ''/)
  })

  // Nominatim turning the app away (403), or asked too often (429), is not
  // a place it does not know: the place still shows, says the map did not
  // load, and is asked for again next time, not taken as none for an hour.
  it('keeps the place when Nominatim refuses, and asks again next time', async () => {
    let status = 429
    let asked = 0
    const cache = createMapCache({
      fetchJson: async () => {
        asked++
        if (status !== 200) return { status, type: 'text/html', bytes: Buffer.from('<h1>Too many requests</h1>') }
        return { status: 200, type: 'application/json', bytes: Buffer.from(JSON.stringify([{ lat: '18.5204', lon: '73.8567', name: 'Pune', display_name: 'Pune, Maharashtra, India', category: 'place' }])) }
      },
      fetchTile: async () => ({ status: 200, type: 'image/png', bytes: Buffer.concat(PNG) }),
      interval: 0,
      logger: { warn () {} }
    })
    const refused = await cache.map('Where is Pune?')
    assert.deepEqual([refused?.failed, refused?.place, refused?.tiles.length], ['place', 'Pune', 0])
    status = 403
    assert.equal((await cache.map('Where is Pune?'))?.failed, 'place')
    status = 200
    const shown = await cache.map('Where is Pune?')
    assert.equal(asked, 3)
    assert.equal(shown.failed, undefined)
    assert.ok(shown.tiles.length > 0)
  })
})

// With the globe off a question is searched only when it clearly needs the
// web. A model of under a billion parameters could not say: asked, it wrote
// queries for "What is the capital of France?" and for a line about the
// person's own dog, searched for "NO" when it meant no, and every search
// turned the globe back on. A model that small is not asked.
describe('the globe off, with a model too small to say what needs the web', () => {
  const GiB = 1024 ** 3
  const ask = (content) => [{ role: 'user', content }]
  // The model, as Qwen3.5 0.8B answered when asked to decide.
  const model = () => {
    const calls = []
    return { calls, chatOnce: async (messages) => { calls.push(messages); return 'capital of France\nFrance capital city' } }
  }
  const web = () => {
    const asked = []
    return { asked, fetchText: async (url) => { asked.push(url); throw new Error('offline') } }
  }

  it('tells a model that can decide from one that cannot, by its parameters or its file', () => {
    // The phone's own models: 0.8B, 1B and 2B cannot, 4B can.
    for (const params of [270e6, 360e6, 752e6, 1e9, 1.9e9, 2.5e9]) assert.equal(decidesSearch({ params }), false, String(params))
    for (const params of [4e9, 9e9, 27e9]) assert.equal(decidesSearch({ params }), true, String(params))
    // With no count, by the file.
    assert.equal(decidesSearch({ bytes: 508 * 1024 ** 2 }), false)
    assert.equal(decidesSearch({ bytes: 1.2 * GiB }), false)
    assert.equal(decidesSearch({ bytes: 2.6 * GiB }), true)
    // The count wins over the file, and a model nothing is known of is asked, as before.
    assert.equal(decidesSearch({ params: 4e9, bytes: 1 * GiB }), true)
    for (const unknown of [null, undefined, {}, { params: 0 }, { params: 'big' }, { bytes: -1 }]) assert.equal(decidesSearch(unknown), true)
  })

  it('does not ask it: a question, or a line about the person, is answered with no search', async () => {
    for (const question of ['What is the capital of France?', 'Why is the sky blue?', 'My dog is called Biscuit and she is a beagle.', 'I am allergic to peanuts.', 'Explain how photosynthesis works.']) {
      const llm = model()
      const net = web()
      const result = await searchTheWeb({ messages: ask(question), chatOnce: llm.chatOnce, fetchText: net.fetchText, strict: true, small: true, decides: false })
      assert.deepEqual([result.searched, result.queries, result.sources], [false, [], []], question)
      // Neither the model nor the web heard of it, and the chat goes on as it was.
      assert.equal(llm.calls.length, 0, question)
      assert.equal(net.asked.length, 0, question)
      assert.deepEqual(result.messages, ask(question))
    }
    // A question for facts says its answer may be out of date; a line about oneself does not.
    const facts = await searchTheWeb({ messages: ask('Who is Dana Whitlock?'), chatOnce: model().chatOnce, fetchText: web().fetchText, strict: true, decides: false })
    assert.equal(facts.stale, true)
    const mine = await searchTheWeb({ messages: ask('I feel sad today'), chatOnce: model().chatOnce, fetchText: web().fetchText, strict: true, decides: false })
    assert.equal('stale' in mine, false)
  })

  it('still searches what clearly needs the web, and still asks a model that can decide', async () => {
    // Words that need the web: searched, the globe off or not.
    const llm = model()
    const net = web()
    const weather = await searchTheWeb({ messages: ask('What is the weather in Tokyo today?'), chatOnce: llm.chatOnce, fetchText: net.fetchText, strict: true, small: true, decides: false })
    assert.equal(weather.searched, true)
    assert.ok(weather.queries.includes('What is the weather in Tokyo today?'))
    assert.ok(net.asked.length > 0)
    // A model that can decide is asked, and what it says counts.
    const big = model()
    const asked = await searchTheWeb({ messages: ask('What is the capital of France?'), chatOnce: big.chatOnce, fetchText: web().fetchText, strict: true, decides: true })
    assert.equal(big.calls.length, 1)
    assert.equal(asked.searched, true)
    // With the globe on (not strict) a small model searches as before.
    const on = model()
    const globe = await searchTheWeb({ messages: ask('What is the capital of France?'), chatOnce: on.chatOnce, fetchText: web().fetchText, small: true, decides: false })
    assert.equal(on.calls.length, 1)
    assert.equal(globe.searched, true)
  })

  it('is what a chat with the globe off goes by', async () => {
    const mesh = await readFile(new URL('../../backend/ai/mesh.mjs', import.meta.url), 'utf8')
    // The plan names the model; its size is read from the mesh's list.
    assert.match(mesh, /searchFirst\(running, stream, request, locale, \{ strict: !place, about, note: said, nearby, small: await smallModelFor\(plan\.model\), decides: web\.decidesSearch\(sizedModel\(running, plan\.model\)\) \}\)/)
    assert.match(mesh, /return running\.models\(\)\.find\(\(entry\) => entry\.id === model\?\.id\) \|\| model/)
    // The globe on: the search the person asked for is the model's to write.
    assert.match(mesh, /searchFirst\(running, stream, request, locale, \{ about, note: said, nearby, small: await smallModelFor\(plan\.model\) \}\)/)
    // Places around the person count as a place, and their answer is told where.
    assert.match(mesh, /const place = nearby !== null \|\| web\.askedForPlace\(lastQuestion\(messages\)\)\?\.sure === true/)
    assert.match(mesh, /const said = nearby \? \[note, web\.nearbyNote\(nearby\.place\)\]\.filter\(Boolean\)\.join\(' '\) : note/)
  })
})

// "Find a pizza place near me" with the globe off. The phone never reads
// where it is, so the answer is for where the person said they are in the
// chat, or it says what the search found and asks.
describe('a question for places around the person', () => {
  const user = (content) => ({ role: 'user', content })
  const assistant = (content) => ({ role: 'assistant', content })
  // A model that would write no queries at all, and the web, which keeps
  // what was searched for.
  const model = () => {
    const calls = []
    return { calls, chatOnce: async (messages) => { calls.push(messages); return 'NONE' } }
  }
  const web = () => {
    const searched = []
    return {
      searched,
      fetchText: async (url, { body } = {}) => {
        if (body) searched.push(new URLSearchParams(body).get('q'))
        throw new Error('offline')
      }
    }
  }

  it('knows the words for one, in English and in the languages PeerSky speaks', () => {
    for (const question of [
      'find a pizza place near me', 'coffee shops nearby', 'pharmacy open now near me', 'Where is the closest pharmacy?',
      'directions to the train station', 'restaurants around here', 'find a bakery close by', 'any parks in my area',
      'the nearest bus stop', "what's open now", 'is the pharmacy open now', 'cafes within walking distance',
      'Find a pizza place near my location', 'FIND A PIZZA PLACE NEAR ME', 'find a café near me',
      '¿Dónde hay una farmacia cerca de mí?', 'pizzaria perto de mim', 'une boulangerie près de moi', 'Apotheke in meiner Nähe',
      'farmacia qui vicino', 'apotheek in de buurt', 'apteka w pobliżu', 'аптека рядом со мной', 'аптека поблизу',
      'yakınımda eczane', 'صيدلية بالقرب مني', 'داروخانه نزدیک من', 'میرے قریب فارمیسی', 'मेरे नज़दीक दवा की दुकान',
      'माझ्या जवळ कॅफे', 'আমার আশেপাশে ফার্মেসি', 'apotek dekat saya', 'nhà thuốc gần tôi', 'ร้านขายยาใกล้ฉัน',
      '近くの薬局', '最寄りの駅', '내 근처 약국', '附近的药店', '離我最近的咖啡店'
    ]) assert.equal(asksNearby(question), true, question)
  })

  it('leaves the same words alone where they are about no place to go', () => {
    for (const question of [
      'how do I make pizza dough', 'what is a pizza stone', 'what is the closest planet to the sun', 'what is the nearest star',
      'round 2.6 to the nearest integer', 'who is my closest friend', 'the closest thing to a pizza', 'nearest neighbor algorithm',
      'show me nearby devices', 'how do I find nearby PeerSky devices', 'what are the nearby stars', 'is the file open now',
      'what tabs are open now', 'research in this area of physics', 'Cafés in der Nähe von Berlin', 'à proximité de la gare',
      'best cafes in Pune', 'What is the capital of France?', '', null
    ]) assert.equal(asksNearby(question), false, String(question))
  })

  it('searches its words, with the place the person named for the words that say where they are', () => {
    assert.equal(nearbySearch('find a pizza place near me'), 'find a pizza place near me')
    assert.equal(nearbySearch('find a pizza place near me', 'Pune'), 'find a pizza place Pune')
    assert.equal(nearbySearch('Coffee shops nearby?', 'Pune'), 'Coffee shops Pune')
    // "Open now" and "the closest" stay: they are what is asked for.
    assert.equal(nearbySearch('pharmacy open now near me', 'Koregaon Park, Pune'), 'pharmacy open now Koregaon Park, Pune')
    assert.equal(nearbySearch('where is the closest pharmacy', 'Pune'), 'where is the closest pharmacy Pune')
    assert.equal(nearbySearch('¿Dónde hay una farmacia cerca de mí?', 'Pune'), '¿Dónde hay una farmacia Pune')
    assert.equal(nearbySearch('near me', 'Pune'), 'Pune')
  })

  it('finds where the person said they are, a few turns back, or asks', () => {
    assert.deepEqual(nearbyAsk([user('find a pizza place near me')]), { place: '', search: 'find a pizza place near me' })
    // Named earlier: as a place asked about, or as where they are.
    assert.deepEqual(nearbyAsk([user('best cafes in Pune'), assistant('Here are some.'), user('find a pizza place near me')]), { place: 'Pune', search: 'find a pizza place Pune' })
    assert.deepEqual(nearbyAsk([user('I’m in Kothrud, Pune'), assistant('Nice.'), user('coffee shops nearby')]), { place: 'Kothrud, Pune', search: 'coffee shops Kothrud, Pune' })
    // The reply to the answer that asked where: the first ask, for that place.
    const asked = [user('pharmacy open now near me'), assistant('Here is what I found. Which city or area are you in?')]
    assert.deepEqual(nearbyAsk([...asked, user('Koregaon Park, Pune')]), { place: 'Koregaon Park, Pune', search: 'pharmacy open now Koregaon Park, Pune' })
    assert.deepEqual(nearbyAsk([...asked, user('Pune'), assistant('Here are some in Pune.'), user('coffee shops nearby')]), { place: 'Pune', search: 'coffee shops Pune' })
    // Anything else after it is no reply, and no ask.
    for (const next of ['thanks', 'what about cheaper ones?', 'how do I make pizza dough']) assert.equal(nearbyAsk([...asked, user(next)]), null, next)
    // Not one: a place of its own, no such words, writing, a place said alone.
    for (const chat of [[user('coffee shops near Pune')], [user('what is a pizza stone')], [user('write a poem about the park near me')], [user('I live in Pune')], [], null]) {
      assert.equal(nearbyAsk(chat), null, JSON.stringify(chat))
    }
    // The answer lists places with where each is, for the place named. With
    // none, AI Chat asks for it under the answer.
    assert.equal(nearbyNote(''), 'Answer with what holds anywhere, such as which chains or kinds of places have it and how to find the nearest one, then list places from the results with where each is.')
    assert.equal(nearbyNote('Koregaon Park, Pune'), 'List a few places in or near Koregaon Park, Pune from the results, each with where it is as they give it. Koregaon Park, Pune is where the person said they are.')
  })

  it('is searched with the globe off and a model too small to decide, with no model asked for queries', async () => {
    for (const [messages, query] of [
      [[user('Where is the closest pharmacy?')], 'Where is the closest pharmacy?'],
      [[user('best cafes in Pune'), assistant('Here are some.'), user('find a pizza place near me')], 'find a pizza place Pune']
    ]) {
      const llm = model()
      const net = web()
      const nearby = nearbyAsk(messages)
      const result = await searchTheWeb({ messages, chatOnce: llm.chatOnce, fetchText: net.fetchText, strict: false, small: true, decides: false, nearby })
      assert.equal(result.searched, true, query)
      assert.deepEqual(result.queries, [query])
      assert.deepEqual(net.searched, [query])
      assert.equal(llm.calls.length, 0)
      // The answer is asked for what was searched.
      assert.ok(result.messages.at(-1).content.endsWith(query))
    }
    // Without it, the words that leave it open are not searched with the globe off.
    const unsure = web()
    const plain = await searchTheWeb({ messages: [user('Where is the closest pharmacy?')], chatOnce: model().chatOnce, fetchText: unsure.fetchText, strict: true, small: true, decides: false })
    assert.equal(plain.searched, false)
    assert.deepEqual(unsure.searched, [])
  })
})

// "where can i get ghis near me? <a drink's page>" was answered "The
// provided text does not contain information about where to purchase
// ghis": the page alone, under rules that said to say so first. The answer
// is told to lead with what it found, and a link's page is searched beside
// when it asks for what a page cannot hold.
describe('what the web gave, used as AI Chat answers', () => {
  const user = (content) => ({ role: 'user', content })
  const assistant = (content) => ({ role: 'assistant', content })
  const SYSTEM = { role: 'system', content: 'Today is Sunday 2026-12-20.' }
  const DATE = new Date(2026, 11, 20, 15, 0)
  const LINK = 'https://shop.example.com/products/mint-limeade'
  const PAGE = { n: 1, url: LINK, title: 'Mint Limeade Yerba Mate - Mateina', text: 'Mint Limeade zero sugar yerba mate. Buy online, one-time or subscribe.' }
  const result = (href, title, snippet) => `<div class="result results_links web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="${href}">${title}</a></h2><a class="result__snippet" href="${href}">${snippet}</a></div>`
  // A web of one search page for each query asked, and pages that say who they are.
  const web = (answers = {}, { none = false } = {}) => {
    const searched = []
    const opened = []
    return {
      searched,
      opened,
      fetchText: async (url, { body } = {}) => {
        if (url === 'https://html.duckduckgo.com/html/') {
          const q = new URLSearchParams(body).get('q')
          searched.push(q)
          const found = none ? [] : answers[q] || [['https://news.example.com/' + encodeURIComponent(q), `About ${q}`, `What is known of ${q}.`]]
          return { status: 200, url, type: 'text/html', text: found.map((r) => result(...r)).join('\n') }
        }
        if (url === 'https://lite.duckduckgo.com/lite/') return { status: 200, url, type: 'text/html', text: '' }
        opened.push(url)
        return { status: 200, url, type: 'text/html', text: `<html><head><title>Page ${url}</title></head><body><p>${url} says it is sold at Whole Foods.</p></body></html>` }
      }
    }
  }
  const model = (...replies) => {
    const calls = []
    return { calls, chatOnce: async (messages) => { calls.push(messages); return replies[Math.min(calls.length, replies.length) - 1] } }
  }

  it('leads with the answer from its sources, and never writes about them', async () => {
    const net = web()
    const llm = model('cheetah top speed')
    const out = await searchTheWeb({ messages: [SYSTEM, user('how fast is a cheetah')], chatOnce: llm.chatOnce, fetchText: net.fetchText, small: true, date: DATE })
    assert.equal(out.searched, true)
    assert.equal(out.messages[0].content, `${SYSTEM.content}\n\n${sourceRules()}`)
    // Last, PeerSky Desktop's words for using them.
    assert.ok(out.messages[0].content.endsWith(`\n${SOURCE_STYLE}`))
    assert.match(SOURCE_STYLE, /^Lead with what you found, as a direct answer\. Use the sources quietly: cite them with \[n\], and never make the results, the page or "the provided text" the subject of a sentence\./)
    assert.match(SOURCE_STYLE, /first give the best answer they and what you know support, then say what is missing in one short line/)
    // AI Chat itself asks where the person is, under the answer.
    assert.doesNotMatch(SOURCE_STYLE, /ask for their city/)
    assert.match(out.messages.at(-1).content, /Answer the question below in your own words, from the results above and what you know\. Today is/)
    assert.match(out.messages[0].content, /Use only the links, addresses, prices, dates and numbers the results give/)
    assert.doesNotMatch(out.messages[0].content, /say so, then answer/)
    // The pages and the dates are laid out as the SDK has them.
    assert.match(out.messages.at(-1).content, /^Web search results:\n\n\[1\] /)
    assert.ok(out.messages.at(-1).content.endsWith('Question: how fast is a cheetah'))
    // A chat with no system message of its own gets the same rules, after the date.
    const bare = await searchTheWeb({ messages: [user('how fast is a cheetah')], chatOnce: model('cheetah top speed').chatOnce, fetchText: web().fetchText, small: true, date: DATE })
    assert.match(bare.messages[0].content, /^Today is Sunday[^\n]+\n\nThe last message has web search results, numbered, then the question\./)
    assert.ok(bare.messages[0].content.endsWith(sourceRules()))
    // A web that found nothing: from what it knows, and that it could not check, after.
    const empty = await searchTheWeb({ messages: [SYSTEM, user('how fast is a cheetah')], chatOnce: model('cheetah top speed').chatOnce, fetchText: web({}, { none: true }).fetchText, small: true, date: DATE })
    assert.deepEqual([empty.searched, empty.reason], [true, 'no-results'])
    assert.equal(empty.messages[0].content, `${SYSTEM.content}\n\n${noResultsRules('no-results', empty.queries[0])}`)
    assert.match(empty.messages[0].content, /with the answer first, then say in one short line at the end that it could not be checked on the web/)
    assert.match(empty.messages[0].content, /https:\/\/duckduckgo\.com\/\?q=how\+fast\+is\+a\+cheetah/)
  })

  it('puts its own rules only where the SDK put its own', () => {
    const sent = [SYSTEM, user('q')]
    assert.deepEqual(withAnswerRules(sent, [{ role: 'system', content: `${SYSTEM.content}\n\nThe SDK's rules.` }, user('x q')], 'Ours.'), [{ role: 'system', content: `${SYSTEM.content}\n\nOurs.` }, user('x q')])
    // Not the system message that went in: left as it is.
    const other = [{ role: 'system', content: 'Another.\n\nThe SDK\'s rules.' }, user('q')]
    assert.equal(withAnswerRules(sent, other, 'Ours.'), other)
    assert.equal(withAnswerRules([user('q')], other, 'Ours.'), other)
    // The SDK's line after the results lets in what the model knows, in the question only.
    const line = 'Web search results:\n\n[1] x\n\nAnswer the question below in your own words, from the results above. Today is Sunday.\n\nQuestion: q'
    const framed = withAnswerRules(sent, [{ role: 'system', content: `${SYSTEM.content}\n\nThe SDK's rules.` }, assistant('from the results above.'), user(line)], 'Ours.')
    assert.equal(framed[1].content, 'from the results above.')
    assert.equal(framed[2].content, line.replace('from the results above.', 'from the results above and what you know.'))
  })

  it('searches beside a link\'s page when it asks for what a page cannot hold, from what the page is', async () => {
    const net = web()
    const llm = model('Mateina Mint Limeade where to buy')
    const question = `where can i get ghis near me? ${LINK}`
    const out = await searchTheWeb({ messages: [SYSTEM, user(question)], chatOnce: llm.chatOnce, fetchText: net.fetchText, small: true, linked: { pages: [PAGE], unread: [] }, maxChars: 8000, date: DATE })
    // The model wrote the queries from the page's title, without the link.
    assert.match(llm.calls[0][0].content, /attached files/)
    assert.match(llm.calls[0][1].content, /where can i get ghis near me\? \(The link is to "Mint Limeade Yerba Mate - Mateina"\.\)/)
    assert.doesNotMatch(llm.calls[0][1].content, /https:/)
    assert.deepEqual(net.searched, ['Mateina Mint Limeade where to buy'])
    assert.equal(out.searched, true)
    // The page goes first, numbered after the results, then the results and the question as written.
    const last = out.messages.at(-1).content
    assert.match(last, /^Text of the linked page:\n\n\[2\] Mint Limeade Yerba Mate - Mateina\nhttps:\/\/shop\.example\.com\/products\/mint-limeade\nMint Limeade zero sugar/)
    assert.match(last, /\n\nWeb search results:\n\n\[1\] /)
    assert.ok(last.endsWith(`Question: ${question}`))
    assert.deepEqual(out.sources.map((source) => [source.n, source.url]), [[1, 'https://news.example.com/Mateina%20Mint%20Limeade%20where%20to%20buy'], [2, LINK]])
    assert.equal(out.messages[0].content, `${SYSTEM.content}\n\n${sourceRules({ pages: 1 })}`)
    assert.match(out.messages[0].content, /^Today is .*\n\nThe last message has the text of the page at the link the person gave, then web search results, all numbered, then the question\./)
  })

  it('numbers a linked page as the result that is the same page, and lists it once', async () => {
    const net = web({ 'Mateina where to buy': [['https://brand.example.com/stores', 'Mateina stores', 'Sold at Whole Foods.'], [LINK, 'Mint Limeade', 'Zero sugar.']] })
    const out = await searchTheWeb({ messages: [SYSTEM, user(`where can i buy this ${LINK}`)], chatOnce: model('Mateina where to buy', 'NONE').chatOnce, fetchText: net.fetchText, linked: { pages: [PAGE], unread: [] }, maxChars: 8000, date: DATE })
    assert.match(out.messages.at(-1).content, /^Text of the linked page:\n\n\[2\] Mint Limeade Yerba Mate - Mateina\n/)
    assert.deepEqual(out.sources.map((source) => [source.n, source.url]), [[1, 'https://brand.example.com/stores'], [2, LINK]])
  })

  it('answers from a link\'s page alone when that is all it asks, with no search', async () => {
    for (const question of [`summarize ${LINK}`, `what does this say ${LINK}`, LINK]) {
      const net = web()
      const llm = model('NONE')
      const out = await searchTheWeb({ messages: [SYSTEM, user(question)], chatOnce: llm.chatOnce, fetchText: net.fetchText, small: true, linked: { pages: [PAGE], unread: [{ url: 'https://example.com/gone', why: 'not-found' }] }, maxChars: 8000, date: DATE })
      assert.equal(out.searched, false, question)
      assert.deepEqual(net.searched, [], question)
      // A small model is not even asked: the words leave it open.
      assert.equal(llm.calls.length, 0, question)
      assert.deepEqual(out.sources, [{ n: 1, title: PAGE.title, url: LINK }])
      assert.equal(out.messages[0].content, `${SYSTEM.content}\n\n${pageRules({ pages: 1, unread: true })}`)
      assert.ok(out.messages[0].content.endsWith(`\n${SOURCE_STYLE}`))
      assert.match(out.messages.at(-1).content, /^Text of the linked page:\n\n\[1\] Mint Limeade/)
      assert.ok(out.messages.at(-1).content.endsWith(`Message: ${question}`))
    }
    // A model that is not small decides: it said no search would help.
    const big = model('NONE')
    const net = web()
    const out = await searchTheWeb({ messages: [SYSTEM, user(`where can i buy this ${LINK}`)], chatOnce: big.chatOnce, fetchText: net.fetchText, linked: { pages: [PAGE], unread: [] }, maxChars: 8000, date: DATE })
    assert.equal(big.calls.length, 1)
    assert.deepEqual([out.searched, net.searched], [false, []])
  })

  it('looks once more, with a better query, when what a model that can tell found does not answer', async () => {
    const net = web({ 'Mateina where to buy': [['https://brand.example.com/stores', 'Mateina stores', 'Sold at Whole Foods nationwide.']] })
    // The queries, then the second look's verdict, which reads what each source starts with.
    const llm = model('yerba mate drink near Santa Clara', 'Mateina where to buy')
    const messages = [SYSTEM, user(`where can i get ghis ${LINK}`), assistant('It is Mateina Mint Limeade.'), user('where near santa clara?')]
    const out = await searchTheWeb({ messages, chatOnce: llm.chatOnce, fetchText: net.fetchText, date: DATE })
    assert.equal(llm.calls.length, 2)
    assert.match(llm.calls[1][0].content, /^You check whether web search results answer a question\./)
    assert.match(llm.calls[1][1].content, /Question: where near santa clara\?/)
    assert.match(llm.calls[1][1].content, /\[1\] Page https:\/\/news\.example\.com\/[^\n]+\nhttps:\/\/news\.example\.com\/[^\n]+ says it is sold at Whole Foods\./)
    // Searched again with it first, and the pages read the first time were not asked for again.
    assert.equal(out.queries[0], 'Mateina where to buy')
    assert.deepEqual(net.searched.slice(-1), ['Mateina where to buy'])
    assert.equal(new Set(net.opened).size, net.opened.length)
    assert.ok(out.sources.some((source) => source.url === 'https://brand.example.com/stores'))
    assert.equal(out.messages[0].content, `${SYSTEM.content}\n\n${sourceRules()}`)

    // NONE: what was found answers it, and it is not searched again.
    const done = web()
    const enough = model('cheetah top speed', 'NONE')
    const first = await searchTheWeb({ messages: [SYSTEM, user('how fast is a cheetah')], chatOnce: enough.chatOnce, fetchText: done.fetchText, date: DATE })
    assert.deepEqual([enough.calls.length, done.searched.length], [2, first.queries.length])
    // A query it already searched, or one about nothing it saw, is no better one.
    for (const verdict of ['cheetah top speed', 'quantum chromodynamics lecture']) {
      const net2 = web()
      const llm2 = model('cheetah top speed', verdict)
      const out2 = await searchTheWeb({ messages: [SYSTEM, user('how fast is a cheetah')], chatOnce: llm2.chatOnce, fetchText: net2.fetchText, date: DATE })
      assert.deepEqual(out2.queries, first.queries, verdict)
      assert.equal(net2.searched.length, first.queries.length, verdict)
    }
    // A small model is not asked to look again.
    const small = model('cheetah top speed', 'better words')
    await searchTheWeb({ messages: [SYSTEM, user('how fast is a cheetah')], chatOnce: small.chatOnce, fetchText: web().fetchText, small: true, date: DATE })
    assert.equal(small.calls.length, 1)
  })

  it('keeps what the first search found when the second look fails, and stops when the person stops it', async () => {
    const net = web()
    let calls = 0
    const chatOnce = async () => {
      if (++calls === 1) return 'cheetah top speed'
      throw Object.assign(new Error('Your devices are busy'), { code: 'ERR_BUSY' })
    }
    const out = await searchTheWeb({ messages: [SYSTEM, user('how fast is a cheetah')], chatOnce, fetchText: net.fetchText, date: DATE })
    assert.equal(calls, 2)
    assert.equal(out.searched, true)
    assert.ok(out.sources.length > 0)
    assert.equal(out.messages[0].content, `${SYSTEM.content}\n\n${sourceRules()}`)
    // Stopped by the person, it stops.
    const controller = new AbortController()
    const stopping = model('cheetah top speed', 'cheetah speed record')
    const stop = stopping.chatOnce
    stopping.chatOnce = async (messages, options) => {
      if (stopping.calls.length === 1) controller.abort(new Error('Stopped'))
      return stop(messages, options)
    }
    await assert.rejects(searchTheWeb({ messages: [SYSTEM, user('how fast is a cheetah')], chatOnce: stopping.chatOnce, fetchText: web().fetchText, signal: controller.signal, date: DATE }))
  })

  it('takes where the person said they live, told AI Chat before, for near me', () => {
    const said = ['I like jazz', 'I live in Pune', 'I live in Goa']
    assert.deepEqual(nearbyAsk([user('coffee shops nearby')], { said }), { place: 'Pune', search: 'coffee shops Pune' })
    assert.deepEqual(nearbyAsk([user('find a pizza place near me')], { said: ['we live in Koregaon Park, Pune'] }), { place: 'Koregaon Park, Pune', search: 'find a pizza place Koregaon Park, Pune' })
    // The chat's own place wins, and what says no place is passed over.
    assert.deepEqual(nearbyAsk([user('best cafes in Mumbai'), assistant('Here.'), user('coffee shops nearby')], { said }), { place: 'Mumbai', search: 'coffee shops Mumbai' })
    for (const other of [['I like jazz', 'My dog is called Biscuit'], 'I live in Pune', [42, null], undefined]) {
      assert.deepEqual(nearbyAsk([user('coffee shops nearby')], { said: other }), { place: '', search: 'coffee shops nearby' }, JSON.stringify(other))
    }
    // Not a question for places near the person: no place is looked for.
    assert.equal(nearbyAsk([user('what is a pizza stone')], { said }), null)
  })
})
