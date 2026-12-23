import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { AI_MAX_LINKS, aiLinkLabel, aiLinksIn, describeAILinkProblem, describeAIStep, describeAIUnreadLinks, shapeAILinkReads } from '../../app/ai/ai-chat.mjs'
import { cleanLinkPages, MAX_LINK_TEXT, readQuestionLinks, sweepLinkFiles } from '../../backend/ai/links.mjs'

// "Summarize https://..." in AI Chat on the phone: the links are read on
// this phone (backend/ai/links.mjs) and the answer comes from their pages,
// with what could not be read said plainly (app/ai/ai-chat.mjs).

describe('AI Chat links on the phone: in the question', () => {
  test('finds links with a scheme, www. or a site and a path, without the end of the sentence', () => {
    assert.deepEqual(aiLinksIn('can you read and summarize this issue? https://github.com/p2plabsxyz/peersky-mobile/issues/51'), ['https://github.com/p2plabsxyz/peersky-mobile/issues/51'])
    // As iOS writes it: "Https://".
    assert.deepEqual(aiLinksIn('Can you read this? Https://github.com/a/b/issues/1.'), ['Https://github.com/a/b/issues/1'])
    assert.deepEqual(aiLinksIn('compare https://en.wikipedia.org/wiki/Queen_(band), and www.example.com/a.pdf.'), ['https://en.wikipedia.org/wiki/Queen_(band)', 'www.example.com/a.pdf'])
    assert.equal(aiLinksIn('https://a.example.com/ https://b.example.com/ https://c.example.com/ https://d.example.com/').length, AI_MAX_LINKS)
    assert.deepEqual(aiLinksIn('node.js is great, see example.com'), [])
    assert.deepEqual(aiLinksIn('how do I create a group in PeerChat?'), [])
  })

  test('says a link as a person reads it, and reads it in the status line', () => {
    assert.equal(aiLinkLabel('https://www.github.com/p2plabsxyz/peersky-mobile/issues/51'), 'github.com/p2plabsxyz/peersky-mobile/is…')
    assert.equal(aiLinkLabel('github.com/a/b'), 'github.com/a/b')
    assert.equal(aiLinkLabel('https://en.wikipedia.org/wiki/Caf%C3%A9'), 'en.wikipedia.org/wiki/Café')
    assert.equal(describeAIStep({ kind: 'link', topic: 'x', name: 'github.com/a/b' }), 'Reading github.com/a/b')
  })

  test('says why a link was not read, one line each', () => {
    assert.equal(describeAIUnreadLinks([{ url: 'https://en.wikipedia.org/wiki/Nope', why: 'not-found' }]), "Couldn't read en.wikipedia.org/wiki/Nope: the page was not found.")
    assert.equal(describeAIUnreadLinks([{ url: 'http://192.168.1.1/admin', why: 'blocked' }, { url: 'hyper://abc/', why: 'scheme' }]),
      "Couldn't read 192.168.1.1/admin: AI Chat opens only public web pages.\nCouldn't read hyper://abc: AI Chat reads only http and https links.")
    for (const [why, words] of [['too-big', 'it is too big to read'], ['not-text', 'it has no text AI Chat can read'], ['pdf-locked', 'the PDF could not be read'], ['refused', 'the site answered with an error'], ['timeout', 'the site could not be reached']]) {
      assert.equal(describeAILinkProblem(why), words)
    }
    assert.equal(describeAIUnreadLinks(null), '')
  })

  test('takes from the backend only what it reads: text, a PDF in its folder, or why', () => {
    assert.deepEqual(shapeAILinkReads([
      { url: 'https://example.com/a', ok: true, kind: 'text', title: 'A', text: 'words' },
      { url: 'https://example.com/b.pdf', ok: true, kind: 'pdf', title: 'b.pdf', file: 'a'.repeat(32) + '.pdf' },
      { url: 'https://example.com/c.pdf', ok: true, kind: 'pdf', title: 'c.pdf', file: '../../Documents/secret' },
      { url: 'https://example.com/gone', ok: false, why: 'not-found' }
    ]), [
      { url: 'https://example.com/a', ok: true, kind: 'text', title: 'A', text: 'words' },
      { url: 'https://example.com/b.pdf', ok: true, kind: 'pdf', title: 'b.pdf', file: 'a'.repeat(32) + '.pdf' },
      { url: 'https://example.com/c.pdf', ok: false, why: 'empty' }
    ].concat([{ url: 'https://example.com/gone', ok: false, why: 'not-found' }]).slice(0, AI_MAX_LINKS))
    assert.deepEqual(shapeAILinkReads('junk'), [])
  })

  test('reads the links before the answer and sends their pages, not a search', () => {
    const screen = readFileSync(new URL('../../app/ai/AIChatScreen.tsx', import.meta.url), 'utf8')
    assert.match(screen, /const read = await readLinkPages\(call, question, getLanguage\(\)\)/)
    assert.match(screen, /\? \{ pages: linked\.pages, unread: linked\.unread, locale: getLanguage\(\) \}/)
  })
})

describe('AI Chat links on the phone: the backend', () => {
  test('reads each link with the fetcher it is given and leaves a PDF in its folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-links-'))
    try {
      const asked = []
      const fetchText = async (url) => {
        asked.push(url)
        if (url.endsWith('.pdf')) return { status: 200, url, type: 'application/pdf', bytes: Buffer.from('%PDF-1.4 x') }
        return { status: 200, url, type: 'text/plain', text: 'x'.repeat(MAX_LINK_TEXT + 100) }
      }
      const out = await readQuestionLinks('see https://example.com/a.txt and https://example.com/b.pdf and http://127.0.0.1:29979/', { fetchText, dir })
      assert.deepEqual(asked, ['https://example.com/a.txt', 'https://example.com/b.pdf'])
      assert.equal(out[0].text.length, MAX_LINK_TEXT)
      assert.equal(out[1].kind, 'pdf')
      assert.deepEqual(await readdir(dir), [out[1].file])
      assert.deepEqual(out[2], { url: 'http://127.0.0.1:29979/', ok: false, why: 'blocked' })
      // Without a folder, a PDF is not read.
      const none = await readQuestionLinks('https://example.com/b.pdf', { fetchText })
      assert.deepEqual(none, [{ url: 'https://example.com/b.pdf', ok: false, why: 'pdf' }])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('deletes PDFs left behind, and nothing else', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-links-'))
    try {
      const old = 'b'.repeat(32) + '.pdf'
      const fresh = 'c'.repeat(32) + '.pdf'
      await writeFile(join(dir, old), 'x')
      await writeFile(join(dir, fresh), 'x')
      await writeFile(join(dir, 'keep.txt'), 'x')
      const hourAgo = new Date(Date.now() - 60 * 60 * 1000)
      await utimes(join(dir, old), hourAgo, hourAgo)
      sweepLinkFiles(dir)
      assert.deepEqual((await readdir(dir)).sort(), [fresh, 'keep.txt'])
      sweepLinkFiles(dir, { all: true })
      assert.deepEqual(await readdir(dir), ['keep.txt'])
      sweepLinkFiles(join(dir, 'missing'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('keeps only pages it could have read from what the app sends back, bounded', () => {
    const { pages, unread } = cleanLinkPages([
      { url: 'https://example.com/a', title: 'A', text: 'x'.repeat(MAX_LINK_TEXT + 5) },
      { url: 'http://192.168.1.1/', title: 'Router', text: 'admin' },
      { url: 'https://example.com/c', title: 7, text: 'c' },
      { url: 'https://example.com/d', title: 'D', text: 'd' }
    ], [{ url: 'https://example.com/gone', why: 'not-found' }, { url: 5, why: 'x' }])
    assert.deepEqual(pages.map((p) => [p.n, p.url, p.title, p.text.length]), [[1, 'https://example.com/a', 'A', MAX_LINK_TEXT], [2, 'https://example.com/c', '', 1]])
    assert.deepEqual(unread, [{ url: 'https://example.com/gone', why: 'not-found' }])
    assert.deepEqual(cleanLinkPages('x', null), { pages: [], unread: [] })
  })
})
