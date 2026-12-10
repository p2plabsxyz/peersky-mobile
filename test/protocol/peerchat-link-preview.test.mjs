import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { EventEmitter } from 'node:events'

import {
  decodeMessagePayload,
  encodeMessagePayload,
  extractFirstHttpUrl,
  resolveLinkPreview,
  sanitizePreview,
  validateHttpUrl
} from '../../backend/peerchat/link-preview.mjs'

const HTML = `<!doctype html><html><head>
  <title>Example Domain</title>
  <meta name="description" content="Example description here." />
  <meta property="og:title" content="Og Title" />
</head><body>hi</body></html>`

const HTML_NO_META = '<html><head><title>Solo Title</title></head><body></body></html>'

function stubFetch (handler) {
  return async (url, options = {}) => handler(url, options)
}

function htmlResponse (body, { status = 200, contentType = 'text/html' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: 'https://example.com/',
    headers: {
      get (name) {
        return name.toLowerCase() === 'content-type' ? contentType : null
      }
    },
    body: new ReadableStream({
      start (controller) {
        controller.enqueue(new TextEncoder().encode(body))
        controller.close()
      }
    })
  }
}

describe('extractFirstHttpUrl', () => {
  it('returns the first http(s) URL in a message', () => {
    assert.equal(
      extractFirstHttpUrl('see https://example.com/a?b=1 for details'),
      'https://example.com/a?b=1'
    )
  })

  it('strips trailing punctuation from the URL', () => {
    assert.equal(extractFirstHttpUrl('visit (https://example.com/page).'), 'https://example.com/page')
  })

  it('returns null when there is no URL', () => {
    assert.equal(extractFirstHttpUrl('no links here'), null)
    assert.equal(extractFirstHttpUrl(''), null)
    assert.equal(extractFirstHttpUrl(null), null)
  })
})

describe('validateHttpUrl', () => {
  it('accepts http and https', () => {
    assert.ok(validateHttpUrl('https://example.com/'))
    assert.ok(validateHttpUrl('http://example.com'))
  })

  it('rejects non-http schemes', () => {
    assert.equal(validateHttpUrl('ftp://example.com'), '')
    assert.equal(validateHttpUrl('javascript:alert(1)'), '')
    assert.equal(validateHttpUrl('file:///etc/passwd'), '')
  })

  it('rejects localhost, private and link-local targets', () => {
    assert.equal(validateHttpUrl('http://localhost:8000/'), '')
    assert.equal(validateHttpUrl('https://127.0.0.1/'), '')
    assert.equal(validateHttpUrl('http://10.0.0.5/'), '')
    assert.equal(validateHttpUrl('http://192.168.1.1/'), '')
    assert.equal(validateHttpUrl('http://169.254.169.254/latest/meta-data'), '')
    assert.equal(validateHttpUrl('http://172.16.0.1/'), '')
    assert.equal(validateHttpUrl('http://[::1]/'), '')
    assert.equal(validateHttpUrl('http://[::ffff:127.0.0.1]/'), '')
    assert.equal(validateHttpUrl('http://[fe80::1]/'), '')
    assert.equal(validateHttpUrl('http://[fd12:3456:789a::1]/'), '')
    assert.equal(validateHttpUrl('http://fc00:1234::1/'), '')
  })

  it('allows public IPv6 literals', () => {
    assert.ok(validateHttpUrl('http://[2606:4700:4700::1111]/'))
    assert.ok(validateHttpUrl('http://[2001:db8::1]/'))
  })

  it('rejects URLs with embedded credentials', () => {
    assert.equal(validateHttpUrl('https://user:pass@example.com/'), '')
  })
})

describe('sanitizePreview', () => {
  it('keeps valid fields and clamps lengths', () => {
    const out = sanitizePreview({
      url: 'https://example.com/',
      host: 'EXAMPLE.COM',
      title: 't'.repeat(500),
      description: 'd'.repeat(500)
    })
    assert.equal(out.url, 'https://example.com/')
    assert.equal(out.host, 'example.com')
    assert.equal(out.title.length, 120)
    assert.equal(out.description.length, 300)
  })

  it('drops a preview without a valid url', () => {
    assert.equal(sanitizePreview({ title: 'no link' }), null)
    assert.equal(sanitizePreview({ url: 'ftp://x/' }), null)
    assert.equal(sanitizePreview(null), null)
  })

  it('falls back to the URL host when host is missing', () => {
    const out = sanitizePreview({ url: 'https://sub.example.org/path' })
    assert.equal(out.host, 'sub.example.org')
  })

  it('derives the displayed host from the URL and removes formatting controls', () => {
    const out = sanitizePreview({
      url: 'https://example.org/article',
      host: 'bank.example',
      title: 'Safe\u202etxt.exe',
      description: 'Line\u0000 one\nline two'
    })
    assert.equal(out.host, 'example.org')
    assert.equal(out.title, 'Safetxt.exe')
    assert.equal(out.description, 'Line one line two')
  })
})

describe('encodeMessagePayload / decodeMessagePayload', () => {
  it('encrypts plain text byte-identically when there is no preview', () => {
    const payload = encodeMessagePayload('hello', null)
    assert.equal(payload, 'hello')
  })

  it('emits a JSON envelope only when a preview is present', () => {
    const preview = { url: 'https://example.com/', host: 'example.com', title: 'T', description: 'D' }
    const payload = encodeMessagePayload('see the link', preview)
    assert.ok(payload.startsWith('{'))

    const { text, preview: back } = decodeMessagePayload(payload)
    assert.equal(text, 'see the link')
    assert.deepEqual(back, preview)
  })

  it('treats legacy plaintext as a message without a preview', () => {
    const { text, preview } = decodeMessagePayload('legacy text')
    assert.equal(text, 'legacy text')
    assert.equal(preview, null)
  })

  it('treats non-envelope JSON as plain message text', () => {
    const { text, preview } = decodeMessagePayload('{"hello":"world"}')
    assert.equal(text, '{"hello":"world"}')
    assert.equal(preview, null)
  })
})

describe('resolveLinkPreview', () => {
  it('extracts title and description from HTML', async () => {
    const preview = await resolveLinkPreview('https://example.com/', {
      fetchFn: stubFetch(() => htmlResponse(HTML))
    })
    assert.equal(preview.url, 'https://example.com/')
    assert.equal(preview.host, 'example.com')
    assert.equal(preview.title, 'Og Title')
    assert.equal(preview.description, 'Example description here.')
  })

  it('falls back to the <title> tag when there is no og:title', async () => {
    const preview = await resolveLinkPreview('https://example.com/', {
      fetchFn: stubFetch(() => htmlResponse(HTML_NO_META))
    })
    assert.equal(preview.title, 'Solo Title')
  })

  it('decodes UTF-8 metadata split across response chunks', async () => {
    const html = '<html><head><title>PeerSky café</title></head></html>'
    const bytes = new TextEncoder().encode(html)
    const splitAt = bytes.indexOf(0xc3) + 1
    const preview = await resolveLinkPreview('https://example.com/', {
      fetchFn: stubFetch(() => ({
        ok: true,
        status: 200,
        headers: { get: (name) => name === 'content-type' ? 'text/html' : null },
        body: new ReadableStream({
          start (controller) {
            controller.enqueue(bytes.subarray(0, splitAt))
            controller.enqueue(bytes.subarray(splitAt))
            controller.close()
          }
        })
      }))
    })

    assert.equal(preview.title, 'PeerSky café')
  })

  it('returns null on non-HTML content types', async () => {
    const preview = await resolveLinkPreview('https://example.com/f', {
      fetchFn: stubFetch(() => htmlResponse('PNG data', { contentType: 'image/png' }))
    })
    assert.equal(preview, null)
  })

  it('omits credentials and refuses unbounded non-streaming responses', async () => {
    let requestOptions
    const preview = await resolveLinkPreview('https://example.com/', {
      fetchFn: stubFetch((_url, options) => {
        requestOptions = options
        return {
          ok: true,
          status: 200,
          headers: { get: (name) => name === 'content-type' ? 'text/html' : null },
          body: null,
          text: async () => HTML
        }
      })
    })
    assert.equal(requestOptions.credentials, 'omit')
    assert.equal(requestOptions.redirect, 'manual')
    assert.equal(preview, null)
  })

  it('rejects a response whose declared size exceeds the cap', async () => {
    const response = htmlResponse(HTML)
    response.headers.get = (name) => {
      if (name === 'content-type') return 'text/html'
      if (name === 'content-length') return String(300 * 1024)
      return null
    }
    const preview = await resolveLinkPreview('https://example.com/', {
      fetchFn: stubFetch(() => response)
    })
    assert.equal(preview, null)
  })

  it('returns null on non-2xx responses', async () => {
    const preview = await resolveLinkPreview('https://example.com/404', {
      fetchFn: stubFetch(() => htmlResponse('nope', { status: 404 }))
    })
    assert.equal(preview, null)
  })

  it('returns null on an invalid or private target without fetching', async () => {
    let called = false
    const preview = await resolveLinkPreview('http://127.0.0.1/', {
      fetchFn: stubFetch(() => {
        called = true
        return htmlResponse(HTML)
      })
    })
    assert.equal(preview, null)
    assert.equal(called, false, 'must not fetch a blocked target')
  })

  it('returns null when the fetch fails', async () => {
    const preview = await resolveLinkPreview('https://example.com/', {
      fetchFn: stubFetch(() => {
        throw new Error('network down')
      })
    })
    assert.equal(preview, null)
  })

  it('follows a redirect only while each hop stays public', async () => {
    const hops = []
    const preview = await resolveLinkPreview('https://a.com/', {
      fetchFn: stubFetch((url) => {
        hops.push(url)
        if (url === 'https://a.com/') return { ...htmlResponse(''), status: 302, headers: { get: () => 'https://b.com/gone' } }
        return htmlResponse(HTML)
      })
    })
    assert.deepEqual(hops, ['https://a.com/', 'https://b.com/gone'])
    assert.equal(preview.host, 'b.com')
  })

  it('drops a redirect that lands on a private address', async () => {
    const preview = await resolveLinkPreview('https://a.com/', {
      fetchFn: stubFetch((url) => {
        if (url === 'https://a.com/') return { ...htmlResponse(''), status: 302, headers: { get: () => 'http://127.0.0.1/x' } }
        return htmlResponse(HTML)
      })
    })
    assert.equal(preview, null)
  })

  it('refuses to fetch a hostname that resolves to a private address', async () => {
    let called = false
    const preview = await resolveLinkPreview('https://attacker.com/', {
      fetchFn: stubFetch(() => {
        called = true
        return htmlResponse(HTML)
      }),
      lookupFn: async () => ['169.254.169.254']
    })
    assert.equal(preview, null)
    assert.equal(called, false, 'must not fetch a hostname resolving to a private address')
  })

  it('drops a redirect whose hostname resolves to a private address', async () => {
    const hops = []
    const preview = await resolveLinkPreview('https://a.com/', {
      fetchFn: stubFetch((url) => {
        hops.push(url)
        if (url === 'https://a.com/') return { ...htmlResponse(''), status: 302, headers: { get: () => 'https://b.com/x' } }
        return htmlResponse(HTML)
      }),
      lookupFn: async (host) => (host === 'b.com' ? ['10.0.0.1'] : ['93.184.216.34'])
    })
    assert.equal(preview, null)
    assert.deepEqual(hops, ['https://a.com/'])
  })

  // The phone runs Bare, which has no process.getBuiltinModule. The check was
  // quietly skipped there until it learned to load bare-dns.
  it('resolves hostnames on the phone too', async () => {
    const source = await readFile(new URL('../../backend/peerchat/link-preview.mjs', import.meta.url), 'utf8')
    assert.match(source, /await import\('bare-dns'\)/)
    assert.doesNotMatch(source, /fetchFn === undefined && NODE_DNS/)
  })

  it('fetches a hostname that resolves to a public address', async () => {
    const preview = await resolveLinkPreview('https://example.com/', {
      fetchFn: stubFetch(() => htmlResponse(HTML)),
      lookupFn: async () => ['93.184.216.34']
    })
    assert.equal(preview.host, 'example.com')
  })
})
describe('preview resolution respects its time budget', () => {
  // dns.lookup cannot be aborted, so before the fix a hanging resolver held
  // the send path far past timeoutMs (measured 8s against a 3s budget). The
  // offline-LAN case hits this constantly: the router accepts DNS queries and
  // forwards them to a dead upstream.
  it('gives up on a hanging DNS lookup within the budget', async () => {
    const hangingLookup = () => new Promise((resolve) => {
      const t = setTimeout(() => resolve(['93.184.216.34']), 8000)
      t.unref?.()
    })
    const instantFetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: (h) => (h === 'content-type' ? 'text/html' : '') },
      arrayBuffer: async () => new TextEncoder().encode('<title>x</title>').buffer,
      body: null
    })

    const started = Date.now()
    const result = await resolveLinkPreview('https://example.com/', {
      fetchFn: instantFetch,
      lookupFn: hangingLookup,
      timeoutMs: 1000
    })
    const elapsed = Date.now() - started

    assert.equal(result, null, 'a missed budget must mean no preview, not a late one')
    assert.ok(elapsed < 2500, `took ${elapsed}ms against a 1000ms budget`)
  })
})

// Without a fetch given in, a preview goes through the phone's own fetcher
// (backend/ai/search.mjs), which checks every name and every redirect before
// it connects. bare-fetch followed redirects by itself, past those checks.
describe('resolveLinkPreview on the phone\'s own fetcher', () => {
  const PUBLIC = { address: '93.184.215.14', family: 4 }
  const lookupFrom = (table = {}) => async (host) => table[host] || [PUBLIC]

  function fakeNetwork (routes) {
    const made = []
    const request = (protocol) => (options, onresponse) => {
      const req = new EventEmitter()
      const url = `${protocol}//${options.host}${options.path}`
      made.push(url)
      req.write = () => {}
      req.destroy = () => {}
      req.end = () => setImmediate(() => {
        const route = routes[url]
        if (!route) return req.emit('error', new Error(`ENOTFOUND ${url}`))
        const res = new EventEmitter()
        res.statusCode = route.redirect ? 302 : 200
        res.headers = route.redirect ? { location: route.redirect } : { 'content-type': 'text/html; charset=utf-8' }
        onresponse(res)
        if (route.body) res.emit('data', Buffer.from(route.body))
        res.emit('end')
      })
      return req
    }
    return { network: { http: { request: request('http:') }, https: { request: request('https:') } }, made }
  }

  it('reads the title of a public page', async () => {
    const { network } = fakeNetwork({ 'https://example.com/': { body: HTML } })
    const preview = await resolveLinkPreview('https://example.com/', { network, lookup: lookupFrom() })
    assert.equal(preview.title, 'Og Title')
  })

  it('never follows a redirect to the local network', async () => {
    const { network, made } = fakeNetwork({
      'https://example.com/': { redirect: 'http://192.168.1.1/admin' },
      'http://192.168.1.1/admin': { body: '<title>Router admin</title>' }
    })
    assert.equal(await resolveLinkPreview('https://example.com/', { network, lookup: lookupFrom() }), null)
    assert.deepEqual(made, ['https://example.com/'])
  })

  it('never opens a name that resolves to the local network, first or after a redirect', async () => {
    const lookup = lookupFrom({ 'inside.example.net': [{ address: '10.0.0.7', family: 4 }] })
    const { network, made } = fakeNetwork({
      'https://example.com/': { redirect: 'https://inside.example.net/' },
      'https://inside.example.net/': { body: '<title>Inside</title>' }
    })
    assert.equal(await resolveLinkPreview('https://inside.example.net/', { network, lookup }), null)
    assert.equal(await resolveLinkPreview('https://example.com/', { network, lookup }), null)
    assert.deepEqual(made, ['https://example.com/'])
  })
})
