import { randomBytes } from 'node:crypto'
import { mkdirSync, promises as fsp, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import b4a from 'b4a'
import { MAX_LINKS, isPublicHttpUrl, linksIn, readLink, withPages } from '@p2plabs/peer-llm/web'

// Links in a question AI Chat is about to answer, read on this phone, as
// PeerSky Desktop's src/llm/search.js readLinks has it. "Summarize
// https://..." is answered from that page, not from a web search for its
// words. The SDK finds the links and reads them (@p2plabs/peer-llm/web
// readLink) with search.mjs's fetcher: no cookies, public addresses only,
// checked after the name is looked up and on every redirect, up to a size,
// and only pages, text, markdown, JSON and PDF. Only http and https.
//
// A PDF is written to Documents/ai-links/ for the app, whose PDF reader is
// native (pdfText), and the app deletes it once read. Anything left there
// is deleted on the next read and when the backend starts reading again.

// The text of one page handed to the app, at most: the answer fits it to
// the model's room again.
export const MAX_LINK_TEXT = 24000
const LINK_TIMEOUT = 15000
// A PDF left behind this long is deleted.
const LEFT_MS = 10 * 60 * 1000
const PDF_NAME = /^[0-9a-f]{32}\.pdf$/

// What is left in the folder from reads before, older than LEFT_MS, or all
// of it.
export function sweepLinkFiles (dir, { all = false, now = Date.now() } = {}) {
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    if (!PDF_NAME.test(name)) continue
    const file = join(dir, name)
    try {
      if (all || now - statSync(file).mtimeMs > LEFT_MS) rmSync(file, { force: true })
    } catch {}
  }
}

/**
 * The links in a message read, in order, at most MAX_LINKS: [{ url, ok:
 * true, kind: 'text', title, text } | { url, ok: true, kind: 'pdf', title,
 * file } | { url, ok: false, why, status? }]. file is the PDF's name in dir.
 */
export async function readQuestionLinks (text, { fetchText, dir, signal, timeout = LINK_TIMEOUT } = {}) {
  const links = linksIn(typeof text === 'string' ? text.slice(0, 8000) : '', { max: MAX_LINKS })
  if (links.length && dir) sweepLinkFiles(dir)
  return Promise.all(links.map(async (link) => {
    if (link.why) return { url: link.url, ok: false, why: link.why }
    const page = await readLink(link.url, { fetchText, signal, timeout, maxChars: MAX_LINK_TEXT })
    if (!page.ok) return { url: page.url, ok: false, why: String(page.why || 'offline').slice(0, 20), ...(Number.isSafeInteger(page.status) ? { status: page.status } : {}) }
    const title = String(page.title || '').slice(0, 300)
    if (page.kind === 'pdf') {
      if (!dir) return { url: page.url, ok: false, why: 'pdf' }
      const name = b4a.toString(randomBytes(16), 'hex') + '.pdf'
      try {
        mkdirSync(dir, { recursive: true })
        await fsp.writeFile(join(dir, name), page.bytes)
      } catch {
        return { url: page.url, ok: false, why: 'pdf' }
      }
      return { url: page.url, ok: true, kind: 'pdf', title, file: name }
    }
    return { url: page.url, ok: true, kind: 'text', title, text: String(page.text || '').slice(0, MAX_LINK_TEXT) }
  }))
}

/**
 * The pages the app sends back with its question once it has read them,
 * checked: at most MAX_LINKS, each an http or https address with a title
 * and text of bounded size, numbered 1 on; and the links it could not
 * read, by their address and why.
 */
export function cleanLinkPages (pages, unread) {
  const out = []
  for (const p of Array.isArray(pages) ? pages.slice(0, MAX_LINKS) : []) {
    if (!p || typeof p !== 'object' || typeof p.url !== 'string' || typeof p.text !== 'string' || !p.text.trim()) continue
    if (p.url.length > 2048 || !isPublicHttpUrl(p.url)) continue
    out.push({ n: out.length + 1, url: p.url, title: typeof p.title === 'string' ? p.title.slice(0, 300) : '', text: p.text.slice(0, MAX_LINK_TEXT) })
  }
  const missed = []
  for (const u of Array.isArray(unread) ? unread.slice(0, MAX_LINKS) : []) {
    if (!u || typeof u.url !== 'string' || u.url.length > 2048 || typeof u.why !== 'string') continue
    missed.push({ url: u.url, why: u.why.slice(0, 20) })
  }
  return { pages: out, unread: missed }
}

/** The chat with the pages for its last question (the SDK's withPages). */
export function withLinkPages (messages, { pages, unread }, { maxChars }) {
  return withPages(messages, pages, { maxChars, unread })
}
