// How a note (not a research paper) looks, in the editor's preview and in
// the file Export PDF prints and Publish shares: one set of styles for all
// of them, the same as PeerSky Desktop's (p2pmd's note-styles.js). The
// preview had its own fonts, sizes, headings, code and tables, so a note
// looked one way on the screen and another in its PDF.
//
// Everything is under .p2pmd-note: the preview and an exported note carry
// that class. Colors come from --note-* properties with the paper's light
// ones as defaults; the preview sets them only in the dark theme, so a dark
// preview stays readable and a light one is the PDF's colors too.
export const P2PMD_NOTE_STYLES = `
.p2pmd-note {
  color: var(--note-ink, #111111);
  font-family: system-ui, -apple-system, sans-serif;
  font-size: 16px;
  line-height: 1.6;
  overflow-wrap: break-word;
}
.p2pmd-note :where(*) {
  color: inherit;
}
/* Not inside math: KaTeX sets its own fonts and spacing. */
.p2pmd-note :where(*:not(.katex, .katex *)) {
  font-family: inherit;
  line-height: inherit;
}
.p2pmd-note :is(pre, code) {
  background: none;
  color: inherit;
  font-weight: normal;
  padding: 0.15rem 0.35rem;
  border: 0;
  border-radius: 0;
  font-family: Menlo, Monaco, Consolas, 'Courier New', monospace;
  font-size: 0.875em;
}
.p2pmd-note pre code {
  display: block;
  padding: 1rem;
  font-size: 1em;
}
/* Code wraps rather than run past the edge: on paper nothing scrolls. */
.p2pmd-note pre,
.p2pmd-note pre code {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.p2pmd-note blockquote {
  border-left: 3px solid var(--note-quote-line, #d1d5db);
  padding-left: 1rem;
  color: var(--note-muted, #374151);
}
/* A picture is never wider than the note. */
.p2pmd-note img {
  max-width: 100%;
  height: auto;
}
.p2pmd-note a {
  color: var(--note-link, LinkText);
}
/* Nothing styled tables, so a table printed as loose words with nothing
   between its rows and columns. */
.p2pmd-note table {
  border-collapse: collapse;
  margin: 1rem 0;
  max-width: 100%;
}
/* Words stay whole. Breaking anywhere let a timesheet's Date and Time
   columns shrink to a letter a line ("Da/te", "8:/00/A/M") so its Task
   column could take the page. Each column keeps room for a short time or
   date, and a long column wraps between its words. */
.p2pmd-note th,
.p2pmd-note td {
  border: 1px solid var(--note-line, #c9ccd1);
  min-width: 7ch;
  overflow-wrap: break-word;
  padding: 0.4rem 0.65rem;
  text-align: left;
  vertical-align: top;
}
/* A link or code can be one long word. Only that breaks anywhere, so the
   table still fits the page. */
.p2pmd-note th a,
.p2pmd-note th code,
.p2pmd-note td a,
.p2pmd-note td code {
  overflow-wrap: anywhere;
}
.p2pmd-note th {
  background: var(--note-head, #f2f3f5);
  font-weight: 700;
}
.p2pmd-note thead {
  display: table-header-group;
}
.p2pmd-note tr {
  break-inside: avoid;
}
/* On a screen a table too wide for it scrolls sideways. On paper there is
   no scrolling: a table too wide for the page is printed smaller to fit it
   (withTableZooms), its words whole, as on a computer. One that would be
   less than half its size, or one the editor did not measure, has its
   columns share the page instead, a word that is still too long breaking. */
@media screen {
  .p2pmd-note table {
    display: block;
    overflow-x: auto;
  }
}
@media print {
  .p2pmd-note:not(.p2pmd-note--fitted) table,
  .p2pmd-note table.p2pmd-table-wrap {
    table-layout: fixed;
    width: 100%;
  }
  .p2pmd-note:not(.p2pmd-note--fitted) :is(th, td),
  .p2pmd-note table.p2pmd-table-wrap :is(th, td) {
    min-width: 0;
    overflow-wrap: anywhere;
  }
}
.p2pmd-note p.katex-block {
  text-align: center;
  margin: 1.2em 0;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
}
.p2pmd-note p.katex-block .katex-display {
  margin: 0;
}
`

// A note's PDF is Letter (816 CSS px across) with .4in (38.4 px) margins and
// its page's own 32px of padding inside them (createPublishedNoteHtml in
// backend/hyper/drive.mjs), as on a computer. Android takes the margins from
// @page; an iPhone takes them from the print's own margins, in points
// (shareP2pmdExport in app/p2pmd-export.ts), and lays the page out a point
// to a px. Made as wide as on a computer, it is printed at the same scale.
export const NOTE_PAGE_MARGIN = '0.4in'
export const NOTE_PAGE_MARGIN_POINTS = 28.8
export const NOTE_PAGE_WIDTH = 816 - 2 * 38.4
export const NOTE_PRINT_WIDTH = NOTE_PAGE_WIDTH - 2 * 32
// A table is printed at most this much smaller. Past that its columns share
// the page instead.
export const MIN_TABLE_ZOOM = 0.5
const MAX_TABLES = 500

// How much smaller a table natural px wide is printed to fit width: 1 when
// it fits, 0 when it would be less than MIN_TABLE_ZOOM of its size.
export function noteTableZoom (natural, width) {
  if (!(natural > width + 0.5)) return 1
  const zoom = width / natural
  return zoom < MIN_TABLE_ZOOM ? 0 : Math.floor(zoom * 1000) / 1000
}

// The editor's measurements, as numbers this can use: one per table, each 1,
// 0, or between MIN_TABLE_ZOOM and 1. null for anything else.
export function cleanTableZooms (list) {
  if (!Array.isArray(list) || list.length > MAX_TABLES) return null
  const zooms = []
  for (const zoom of list) {
    if (typeof zoom !== 'number' || !Number.isFinite(zoom)) return null
    if (zoom !== 0 && (zoom < MIN_TABLE_ZOOM || zoom > 1)) return null
    zooms.push(zoom)
  }
  return zooms
}

// A rendered note with each of its tables printed at the size the editor
// measured. Markdown only ever makes a plain <table>, raw HTML being off,
// so the nth one is the nth table measured.
export function withTableZooms (html, zooms) {
  let index = 0
  return String(html).replace(/<table>/g, (tag) => {
    const zoom = zooms[index++]
    if (zoom === 0) return '<table class="p2pmd-table-wrap">'
    if (typeof zoom === 'number' && zoom < 1) return `<table style="zoom: ${zoom}">`
    return tag
  })
}
