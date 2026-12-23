// A site in an answer: a whole page a model wrote in an ```html block, with
// the CSS and JavaScript files it named beside it. AI Chat shows it under
// the answer (AISiteCard.tsx) with a preview and Publish to Hyper, in its
// own chats and in an agent's. The site is read from the answer each time,
// so a chat kept and opened again shows it as it was. All but the phone's
// own part at the end is PeerSky Desktop's site.js (src/pages/p2p/ai-chat/
// there), with what the model is told in backend/ai/site-rules.mjs, so a
// site reads the same on both.
//
// What a model writes is checked as anything from outside: a file's name is
// a plain path inside the site, of a few kinds of text, and a site has a
// size. Every pattern here is bounded, so no answer makes them slow.

import { parseBlocks } from './markdown.mjs'
import { bytesToBase64 } from '../privacy/sealed-text.mjs'
import { RPC_HYPER_LIBRARY_UPLOAD } from '../../backend/rpc/commands.mjs'
import { t } from '../i18n/i18n.mjs'

// The backend's too, for an agent's chats.
export { SITE_MAX_TOKENS, SITE_RULES, asksForSite, siteRecord } from '../../backend/ai/site-rules.mjs'

export const MAX_SITE_FILES = 20
export const MAX_SITE_BYTES = 512 * 1024
const MAX_PATH = 100

// The files a site may have, by their ending, as a server sends them.
export const SITE_TYPES = Object.freeze({
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml; charset=utf-8',
  txt: 'text/plain; charset=utf-8'
})

// A code block's language as the kind of file it is.
const LANGS = { html: 'html', htm: 'html', xhtml: 'html', css: 'css', js: 'js', javascript: 'js', mjs: 'js', json: 'json', svg: 'svg' }
const KINDS = { html: 'html', htm: 'html', css: 'css', js: 'js', mjs: 'js', json: 'json', svg: 'svg', txt: 'txt' }
const NAME = /(?:[A-Za-z0-9_-][A-Za-z0-9_.-]{0,40}\/){0,3}[A-Za-z0-9_-][A-Za-z0-9_.-]{0,60}\.(?:html?|css|m?js|json|svg|txt)(?![A-Za-z0-9_-])/g
// "<!-- index.html -->", "/* style.css */" or "// script.js" as a block's first line.
const NAMED_FIRST_LINE = /^\s*(?:<!--|\/\*|\/\/)\s*(?:file(?:name)?:\s*)?([^\s*>]{1,120})\s*(?:-->|\*\/)?\s*$/i
const WHOLE_PAGE = /<!doctype html|<html[\s>]|<body[\s>]/i

/** A file's path in a site, or null: plain parts, never "..", a known kind. */
export function sitePath (name) {
  if (typeof name !== 'string') return null
  const path = name.trim().replace(/^\.\//, '')
  if (!path || path.length > MAX_PATH) return null
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/.test(path)) return null
  const dot = path.lastIndexOf('.')
  if (dot < 0 || path.lastIndexOf('/') > dot) return null
  return Object.hasOwn(SITE_TYPES, path.slice(dot + 1).toLowerCase()) ? path : null
}

const kindOf = (path) => KINDS[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]

// The code blocks of an answer in order, each with the text just before
// it, where a model names the file ("**style.css**", "### index.html").
function codeBlocks (blocks, out = [], before = { text: '' }) {
  for (const b of blocks) {
    if (b.type === 'code') {
      out.push({ ...b, before: before.text })
      before.text = ''
    } else if (b.type === 'list') {
      for (const item of b.items) codeBlocks(item.children, out, before)
    } else if (b.type === 'quote') {
      codeBlocks(b.children, out, before)
    } else if (typeof b.text === 'string') {
      before.text = b.text.slice(-200)
    }
  }
  return out
}

// A block's kind and file name, from its language, its first line or the
// words before it. A name must be of the block's kind: "the CSS for
// index.html" names no CSS file.
function fileOf (block) {
  const lang = block.lang.toLowerCase()
  const [langWord, langName] = lang.includes(':') ? lang.split(':', 2) : [lang, '']
  let kind = LANGS[langWord] || null
  const named = sitePath(langName) || sitePath(block.lang) || null
  if (!kind && named) kind = kindOf(named)
  if (!kind && /^\s*<(?:!doctype html|html[\s>])/i.test(block.text)) kind = 'html'
  if (!kind) return null
  const fits = (name) => (sitePath(name) && kindOf(name) === kind ? sitePath(name) : null)
  let name = named && kindOf(named) === kind ? named : null
  const first = NAMED_FIRST_LINE.exec(block.text.split('\n', 1)[0].slice(0, 200))
  if (!name && first) name = fits(first[1])
  if (!name) name = (block.before.match(NAME) || []).map(fits).filter(Boolean).pop() || null
  return { kind, name, text: block.text }
}

// What a page asks for by a plain name: <link href="style.css"> and
// <script src="app.js">.
const LINK_TAG = /<link\b[^>]{0,500}>/gi
const SCRIPT_TAG = /<script\b([^>]{0,500})>\s*<\/script\s*>/gi
function attr (tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]{0,300})"|'([^']{0,300})'|([^\\s>]{1,300}))`, 'i').exec(tag)
  return m ? (m[1] ?? m[2] ?? m[3]) : null
}
function localPath (href) {
  if (typeof href !== 'string' || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href.trim())) return null
  return sitePath(href.trim().split(/[?#]/)[0])
}
function namesIn (html) {
  const css = []
  const js = []
  for (const [tag] of html.matchAll(LINK_TAG)) {
    const path = /stylesheet/i.test(attr(tag, 'rel') || '') && localPath(attr(tag, 'href'))
    if (path && kindOf(path) === 'css') css.push(path)
  }
  for (const [, attrs] of html.matchAll(SCRIPT_TAG)) {
    const path = localPath(attr(attrs, 'src'))
    if (path && kindOf(path) === 'js') js.push(path)
  }
  return { css, js }
}

/**
 * The site in an answer, or null: { entry, files: [{ path, text }] }. A site
 * is a whole page (a doctype, <html> or <body>) in an html block; the files
 * it names, written in blocks of their own, go with it. A block with no
 * name that the page asks for by one (<link href="style.css">) is that file.
 * Snippets, half pages and an answer still coming have none.
 */
export function siteOf (answer) {
  if (typeof answer !== 'string' || !answer.includes('<')) return null
  const blocks = codeBlocks(parseBlocks(answer))
  if (blocks.some(b => b.open)) return null
  const files = new Map()
  const unnamed = { css: [], js: [] }
  let entry = null
  for (const block of blocks) {
    const file = fileOf(block)
    // A piece of a page ("change this line") is not a file of the site.
    if (!file || (file.kind === 'html' && !WHOLE_PAGE.test(file.text))) continue
    if (file.kind === 'html' && !file.name && !files.has('index.html')) file.name = 'index.html'
    // The first of a name is the file: a later block is a piece of it.
    if (file.name && !files.has(file.name)) files.set(file.name, file.text)
    else if (!file.name && unnamed[file.kind]) unnamed[file.kind].push(file.text)
    if (file.kind === 'html' && file.name && (!entry || file.name === 'index.html')) entry = file.name
  }
  if (!entry) return null
  // Unnamed CSS and JavaScript fill what the page asks for and nothing gave.
  const asked = namesIn(files.get(entry))
  for (const kind of ['css', 'js']) {
    const missing = asked[kind].filter(path => !files.has(path))
    unnamed[kind].slice(0, missing.length).forEach((text, i) => files.set(missing[i], text))
  }
  const list = [...files].map(([path, text]) => ({ path, text }))
  return cleanSite({ entry, files: list })
}

/**
 * A site as it is kept, served and published, or null when it is not one:
 * at most MAX_SITE_FILES files of known kinds with plain paths, at most
 * MAX_SITE_BYTES together, and its first page among them.
 */
export function cleanSite (site) {
  if (!site || typeof site !== 'object' || !Array.isArray(site.files)) return null
  if (site.files.length === 0 || site.files.length > MAX_SITE_FILES) return null
  const seen = new Set()
  const files = []
  let bytes = 0
  for (const f of site.files) {
    const path = sitePath(f?.path)
    if (!path || typeof f.text !== 'string' || seen.has(path.toLowerCase())) return null
    seen.add(path.toLowerCase())
    bytes += new TextEncoder().encode(f.text).length
    if (bytes > MAX_SITE_BYTES) return null
    files.push({ path, text: f.text })
  }
  const entry = sitePath(site.entry)
  if (!entry || !files.some(f => f.path === entry) || kindOf(entry) !== 'html') return null
  return { entry, files }
}

// What the preview may load: nothing from anywhere. The page draws with
// its own text, styles and scripts, and pictures written into it.
export const PREVIEW_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'"

// A script tag, an attribute such as onclick, or a javascript: address.
const SCRIPTED = /<script\b|\son[a-z]{3,40}\s{0,10}=|javascript:/i

/**
 * Whether a site has scripts, so its card offers Run. Only the offer: the
 * preview keeps every script still until then.
 */
export function siteHasScripts (site) {
  return site.files.some(f => /\.m?js$/i.test(f.path) || (/\.(?:html?|svg)$/i.test(f.path) && SCRIPTED.test(f.text)))
}

const inline = (text, tag) => text.replace(new RegExp(`</${tag}`, 'gi'), `<\\/${tag}`)

/**
 * The site's first page as one document for a preview: the CSS and
 * JavaScript files it names put inside it, and before anything of it the
 * rule that it loads nothing (PREVIEW_CSP) and the given head (a storage
 * shim). The doctype stays first, so the page draws as it would served.
 */
export function siteDocument (site, { head = '' } = {}) {
  const files = new Map(site.files.map(f => [f.path, f.text]))
  let html = files.get(site.entry) || ''
  html = html.replace(LINK_TAG, (tag) => {
    const path = /stylesheet/i.test(attr(tag, 'rel') || '') && localPath(attr(tag, 'href'))
    return path && files.has(path) && kindOf(path) === 'css' ? `<style>${inline(files.get(path), 'style')}</style>` : tag
  })
  html = html.replace(SCRIPT_TAG, (tag, attrs) => {
    const path = localPath(attr(attrs, 'src'))
    if (!path || !files.has(path) || kindOf(path) !== 'js') return tag
    const module = /\stype\s*=\s*["']?module/i.test(attrs) ? ' type="module"' : ''
    return `<script${module}>${inline(files.get(path), 'script')}</script>`
  })
  const first = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">${head}`
  const doctype = /^\s*<!doctype[^>]{0,100}>/i.exec(html)
  return doctype ? doctype[0] + first + html.slice(doctype[0].length) : first + html
}

// A page shown still runs no script and loads nothing (PREVIEW_CSP), but no
// Content-Security-Policy covers a <link rel="preconnect"> or
// "dns-prefetch", and an address or a name can carry what the page holds to
// whoever answers for it. The iPhone connects to a preconnect address, even
// from a frame's srcdoc, a page of its own where the link can hide behind
// entities (&lt;link). So shown still, a page has no <link> and no frame;
// Run shows it as written. The desktop takes out the links alone (inertLinks
// in PeerPad's share.js), as a link in a frame's srcdoc made no connection
// there.
export function stillDocument (text) {
  return String(text).replace(/<(link|iframe)(?=[\s/>])/gi, (tag, name) => `<${name.toLowerCase()}-off`)
}

/** The page's own <title>, offered as the title to publish it with. */
export function sitePageTitle (site) {
  const page = site.files.find(f => f.path === site.entry)?.text || ''
  const m = /<title[^>]{0,100}>([^<]{1,200})<\/title>/i.exec(page)
  return m ? m[1].replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, 80) : ''
}

/** A folder name for a published site, from its title: "daily-suvichar". */
// A title in another script keeps a folder of its own: "site-" and a short
// hash of it, the same for the same title, as a title in English is.
export function siteFolder (title) {
  const text = String(title || '').trim().slice(0, 200)
  const folder = text.normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')
  if (folder) return folder
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return text ? `site-${(hash >>> 0).toString(16).padStart(8, '0')}` : 'site'
}

// PeerPad's (src/pages/p2p/peerpad/share.js on the desktop): the preview's
// storage throws in a page with no origin of its own, so a page that keeps
// things in localStorage gets a store that lasts until it is drawn again.
export const STORAGE_SHIM = `(function () {
  function store () {
    var items = new Map()
    return {
      getItem: function (k) { k = String(k); return items.has(k) ? items.get(k) : null; },
      setItem: function (k, v) { items.set(String(k), String(v)); },
      removeItem: function (k) { items.delete(String(k)); },
      clear: function () { items.clear(); },
      key: function (i) { return Array.from(items.keys())[i] ?? null; },
      get length () { return items.size; }
    }
  }
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try { void window[name]; } catch (e) {
      try { Object.defineProperty(window, name, { value: store(), configurable: true }); } catch (e2) {}
    }
  })
})();`

// The phone's own part. A site goes to Hyper through the Hyperdrive app's
// upload (RPC_HYPER_LIBRARY_UPLOAD, backend/hyper/library.mjs), a file at a
// time, into a folder of its own: named by its title, with the time after
// it, so a site published again never mixes with the files of an older one.
// An empty file has nothing to upload.
export function siteUploads (site, title, now = Date.now()) {
  const folder = `${siteFolder(title)}-${now.toString(36)}`
  return site.files.filter((f) => f.text !== '').map((f) => {
    const slash = f.path.lastIndexOf('/')
    return {
      name: f.path.slice(slash + 1),
      folder: slash < 0 ? folder : `${folder}/${f.path.slice(0, slash)}`,
      contentBase64: bytesToBase64(new TextEncoder().encode(f.text))
    }
  })
}

// Where the preview may go: its own page, a jump inside it, or nowhere. Not
// by a tap nor by the site's own script, and no address is ever handed to
// the system to open (the WebView's originWhitelist would).
export function siteStaysInPreview (url) {
  return typeof url === 'string' && /^(?:about:(?:blank|srcdoc)(?:#|$)|data:text\/html[;,])/i.test(url)
}

// The link to a published site: its folder, which opens index.html, or its
// first page when a model named it something else, such as todo.html.
export function siteLink (folder, site) {
  return site.entry === 'index.html' ? folder : folder.replace(/\/?$/, '/') + site.entry
}

// Publishes a site to Hyper, its files one at a time (siteUploads), from
// AI Chat's own chats and agents' alike. Resolves with the site's link.
export async function publishSiteToHyper (call, site, title) {
  let url = ''
  for (const upload of siteUploads(site, title)) {
    const reply = await call(RPC_HYPER_LIBRARY_UPLOAD, { ...upload, visibility: 'public' })
    if (!reply?.ok) throw new Error(typeof reply?.error === 'string' && reply.error ? reply.error : t('Upload failed.'))
    if (!url && typeof reply.folderUrl === 'string') url = reply.folderUrl
  }
  if (!url) throw new Error(t('Upload failed.'))
  return siteLink(url, site)
}
