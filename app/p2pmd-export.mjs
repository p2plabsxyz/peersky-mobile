// P2PMD's share button: Share invite, Export PDF, and Export slides for a
// deck, as the desktop's Export menu offers. The note comes from the editor
// page (shareInfo in backend/p2pmd/server.mjs), asked for with a nonce the app
// makes, so only an answer to this app's own question is taken.

import { p2pmdNoteTitle } from './p2pmd-note-title.mjs'

export const P2PMD_SHARE_INFO_TYPE = 'p2pmd-share-info'
// A note holds up to 10 MB of text (backend/p2pmd/document.mjs).
const MAX_SHARE_CONTENT_LENGTH = 10 * 1024 * 1024

export function createP2pmdShareInfoScript (nonce) {
  return `window.__p2pmdShareInfo && window.__p2pmdShareInfo(${JSON.stringify(String(nonce || ''))}); true;`
}

/**
 * The note from the page's answer, or null when it is not the answer to this
 * nonce. slides is whether the note reads as a deck, the same check the
 * editor uses to split it into slides.
 */
export function readP2pmdShareInfo (message, nonce) {
  if (!message || message.type !== P2PMD_SHARE_INFO_TYPE) return null
  if (!nonce || message.nonce !== nonce) return null
  if (typeof message.content !== 'string' || message.content.length > MAX_SHARE_CONTENT_LENGTH) return null
  return {
    content: message.content,
    slides: message.slideBreaks === true,
    latexModeEnabled: message.latexModeEnabled === true
  }
}

// A research paper's pages, laid out by the editor for Export PDF
// (paperForExport in backend/p2pmd/server.mjs).
export const P2PMD_PAPER_TYPE = 'p2pmd-paper'
// Several times a note's own size once laid out, KaTeX included.
const MAX_PAPER_LENGTH = 40 * 1024 * 1024

export function createP2pmdPaperScript (nonce) {
  return `window.__p2pmdPaperForExport && window.__p2pmdPaperForExport(${JSON.stringify(String(nonce || ''))}); true;`
}

// How much smaller each of a note's tables prints, as the editor measured
// it: a number a table, at most this many.
const MAX_TABLE_ZOOMS = 500

/**
 * The editor's answer for this nonce: { html, tableZooms }. html is a
 * paper's pages, null for a note that is not a paper; tableZooms is, for a
 * note, how much smaller each table prints to fit the page (checked again in
 * the backend), or null. null for anything that is not that answer.
 */
export function readP2pmdPaper (message, nonce) {
  if (!message || message.type !== P2PMD_PAPER_TYPE) return null
  if (!nonce || message.nonce !== nonce) return null
  const html = typeof message.html === 'string' && message.html.length > 0 && message.html.length <= MAX_PAPER_LENGTH
    ? message.html
    : null
  const zooms = message.tableZooms
  const tableZooms = Array.isArray(zooms) && zooms.length <= MAX_TABLE_ZOOMS &&
    zooms.every((zoom) => typeof zoom === 'number' && Number.isFinite(zoom) && zoom >= 0 && zoom <= 1)
    ? zooms.slice()
    : null
  return { html, tableZooms }
}

// Named as the desktop names an export (normalizeFileBase in p2pmd's p2p.js):
// the note's title in lower case with dashes. Never its key, which lets
// whoever reads the file name into the note.
export function p2pmdExportFileName (content, kind) {
  const base = String(p2pmdNoteTitle(content) || '')
    .trim()
    .replace(/\.\.\.$/, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'p2pmd-document'
  return kind === 'slides' ? `${base}.slides.html` : `${base}.pdf`
}
