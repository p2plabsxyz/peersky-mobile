import MarkdownIt from 'markdown-it'
import katexPluginModule from '@vscode/markdown-it-katex'
import b4a from 'b4a'

const MAX_MATH_EXPRESSION_LENGTH = 10000
const MAX_MATH_EXPRESSIONS = 2000
const MAX_TOTAL_MATH_SOURCE_LENGTH = 256 * 1024
export const MAX_RENDERED_MARKDOWN_BYTES = 10 * 1024 * 1024
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g
const katexPlugin = katexPluginModule.default || katexPluginModule

// A paper's pages for Export PDF (render with print in ieee-browser-entry.js),
// styled as PeerSky Desktop prints a paper (p2pmd's ieeePaperCSS and
// publishCSS), every size in CSS px at the size Chromium lays it out, so the
// phone's PDF has the same lines and pages. Nothing is left to a browser's
// own defaults, which differ between iPhone and Android, nor to the editor's
// styles around the pages while they are laid out. The pages are laid out
// three times as big and printed a third the size (PRINT_SCALE there):
// WebKit gives each line a whole number of px.
const PRINT_SCALE = 3
const px = (size) => `${Math.round(size * PRINT_SCALE * 10000) / 10000}px`
// Android has no Times: it shows Noto Serif in its place, which is about a
// sixth wider, and a paper ran to more pages. Noto Serif is made as narrow as
// Times on average, style by style, and as tall, and it comes first. An
// iPhone has no Noto Serif, so it goes on to Times.
const TIMES_WIDE = { normal400: 0.8375, italic400: 0.8649, normal700: 0.8377, italic700: 0.8016 }
const notoFace = (style, weight, names) => {
  const wide = TIMES_WIDE[style + weight]
  const percent = (size) => `${(size / wide * 100).toFixed(2)}%`
  return `@font-face { font-family: "P2PMD Paper Serif"; src: ${names.map((name) => `local("${name}")`).join(', ')}; font-style: ${style}; font-weight: ${weight}; size-adjust: ${(wide * 100).toFixed(2)}%; ascent-override: ${percent(0.8911)}; descent-override: ${percent(0.2163)}; line-gap-override: 0%; }`
}
const PAPER_SERIF = '"P2PMD Paper Serif", "Times New Roman", Times, serif'
const P2PMD_PAPER_PRINT_STYLES = `
${notoFace('normal', 400, ['Noto Serif', 'NotoSerif-Regular'])}
${notoFace('italic', 400, ['Noto Serif Italic', 'NotoSerif-Italic'])}
${notoFace('normal', 700, ['Noto Serif Bold', 'NotoSerif-Bold'])}
${notoFace('italic', 700, ['Noto Serif Bold Italic', 'NotoSerif-BoldItalic'])}
.ieee-page-stack.ieee-print { display: block; width: auto; }
.ieee-print .ieee-preview-page { position: relative; contain: strict; flex: none; width: 210mm; height: 296.5mm; margin: 0; overflow: hidden; background: #fff; box-shadow: none; }
.ieee-print .ieee-preview-page-inner { position: absolute; left: .625in; top: .75in; box-sizing: border-box; display: block; width: var(--ieee-print-width, ${px(674)}); height: var(--ieee-print-height, ${px(955)}); padding: 0; overflow: visible; transform: scale(var(--ieee-print-scale, 1)); transform-origin: 0 0; color: #111; font: normal 400 ${px(40 / 3)}/1.15 ${PAPER_SERIF}; text-align: left; text-indent: 0; letter-spacing: normal; word-spacing: normal; overflow-wrap: normal; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
/* Chromium's text at 10pt comes out a hair narrower than WebKit's, about
   a 750th of a px a letter, and it kerns a space with the capital after it
   (kernSpaces in ieee-browser-entry.js). */
.ieee-print .ieee-preview-page-inner { word-spacing: ${px(-0.008)}; }
.ieee-print :is(h1, h2, h3, h5, h6) { word-spacing: 0; }
.ieee-print :is(.ieee-kern-t, .ieee-kern-v, .ieee-kern-w) { letter-spacing: -.0181em; }
.ieee-print .ieee-kern-a { letter-spacing: -.0552em; }
.ieee-print .ieee-kern-y { letter-spacing: -.037em; }
.ieee-print :is(em, i) .ieee-kern-a { letter-spacing: -.0181em; }
.ieee-print :is(em, i) :is(.ieee-kern-t, .ieee-kern-v, .ieee-kern-w, .ieee-kern-y) { letter-spacing: 0; }
.ieee-print :is(:is(em, i) :is(strong, b), :is(strong, b) :is(em, i)) .ieee-kern-a { letter-spacing: -.0371em; }
.ieee-print :is(:is(em, i) :is(strong, b), :is(strong, b) :is(em, i)) :is(.ieee-kern-w, .ieee-kern-y) { letter-spacing: -.0181em; }
.ieee-print .ieee-frontmatter { margin: 0 0 ${px(7.68)}; text-align: center; }
.ieee-print .ieee-title { margin: 0 0 ${px(5.76)}; font-size: ${px(80 / 3)}; font-weight: 700; line-height: 1.15; text-align: center; }
.ieee-print .ieee-authors { max-width: ${px(662.4)}; margin: 0 auto; }
.ieee-print .ieee-authors-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); gap: ${px(5.76)} ${px(15.36)}; align-items: start; justify-content: center; max-width: none; margin: 0; }
.ieee-print .ieee-authors-grid--1 { grid-template-columns: minmax(0, 1fr); max-width: ${px(288)}; margin: 0 auto; }
.ieee-print .ieee-authors-grid--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); max-width: ${px(480)}; margin: 0 auto; }
.ieee-print .ieee-authors-grid--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.ieee-print .ieee-authors-grid--4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.ieee-print .ieee-author-col p { margin: 0 0 ${px(3.84)}; line-height: 1.2; text-align: center; text-indent: 0; }
.ieee-print .ieee-preview-columns { display: block; flex: none; height: auto; min-height: 0; margin: 0; padding: 0; border: 0; column-count: auto; overflow: visible; }
.ieee-print .ieee-preview-page--first .ieee-preview-columns { border-top: ${px(1)} solid #000; padding-top: ${px(7.68)}; }
.ieee-print .ieee-print-row { display: flex; gap: ${px(24)}; }
.ieee-print .ieee-preview-column { flex: none; min-width: 0; overflow: hidden; }
.ieee-print.ieee-print--done .ieee-preview-column { overflow: visible; }
.ieee-print .ieee-columns > .ieee-print-span { margin: 0 0 ${px(7.68)}; text-align: center; }
.ieee-print .ieee-columns :is(p, li, dd, dt, blockquote, figcaption) { line-height: 1.15; }
.ieee-print .ieee-columns p { margin: 0 0 ${px(5.76)}; text-align: justify; text-indent: 0; }
.ieee-print .ieee-columns p.ieee-print-split { text-align-last: justify; }
.ieee-print .ieee-columns :is(h1, h2, h3, h4, h5, h6) { font-weight: 700; line-height: 1.15; text-align: left; text-indent: 0; }
.ieee-print .ieee-columns h1 { margin: .67em 0; font-size: ${px(80 / 3)}; }
.ieee-print .ieee-columns h2 { margin: .83em 0; font-size: ${px(20)}; }
.ieee-print .ieee-columns h3 { margin: 1em 0; font-size: ${px(15.6)}; }
/* WebKit cuts a line's height down to a whole px, so a section heading's
   line is a whole px and its margin under it takes the rest. */
.ieee-print .ieee-columns h3 { line-height: ${px(18)}; }
.ieee-print .ieee-columns h4 { margin: 1.33em 0; font-size: ${px(40 / 3)}; }
.ieee-print .ieee-columns h5 { margin: 1.67em 0; font-size: ${px(11.0667)}; }
.ieee-print .ieee-columns h6 { margin: 2.33em 0; font-size: ${px(8.9333)}; }
.ieee-print .ieee-preview-column > :is(h2, h3, h4, h5, h6) { margin: ${px(13.44)} 0 ${px(3.84)}; text-align: center; }
.ieee-print .ieee-preview-column > h3 { margin-bottom: ${px(3.78)}; }
.ieee-print .ieee-preview-column > div > h2:first-child { margin: ${px(13.44)} 0 ${px(3.84)}; font-size: ${px(15.6)}; text-align: center; }
.ieee-print .ieee-columns .ieee-abstract-block { margin: 0 0 ${px(5.76)}; }
.ieee-print .ieee-columns .ieee-abstract-heading { margin: ${px(16.6)} 0 ${px(2.88)}; font-size: ${px(20)}; text-align: center; }
.ieee-print .ieee-columns :is(ul, ol) { margin: 0 0 ${px(5.76)} ${px(17.28)}; padding: 0 0 0 ${px(9.6)}; text-indent: 0; }
.ieee-print .ieee-columns li { margin: 0; }
.ieee-print .ieee-columns .ieee-reference-list { margin-left: 0; padding-left: 0; list-style: none; }
.ieee-print .ieee-columns .ieee-reference-list li { margin-bottom: ${px(3.84)}; padding-left: ${px(24)}; text-indent: ${px(-24)}; }
.ieee-print .ieee-columns pre { margin: ${px(28 / 3)} 0; padding: ${px(2.4)} ${px(5.6)}; border: 0; border-radius: 0; background: none; color: inherit; font: normal 400 ${px(28 / 3)}/${px(32 / 3)} Menlo, Monaco, Consolas, "Courier New", monospace; white-space: pre-wrap; overflow-wrap: break-word; overflow: hidden; text-align: left; text-indent: 0; }
.ieee-print .ieee-columns code { padding: ${px(2.4)} ${px(5.6)}; border: 0; border-radius: 0; background: none; color: inherit; font: normal 400 ${px(28 / 3)}/${px(32 / 3)} Menlo, Monaco, Consolas, "Courier New", monospace; }
.ieee-print .ieee-columns pre code { display: block; padding: ${px(16)}; overflow: auto; white-space: inherit; }
.ieee-print .ieee-columns table { display: table; width: 100%; max-width: 100%; margin: 0 0 ${px(11.52)}; border-collapse: collapse; font-size: ${px(28 / 3)}; line-height: ${px(32 / 3)}; table-layout: auto; overflow: hidden; zoom: 1; }
.ieee-print .ieee-columns thead { display: table-header-group; }
.ieee-print .ieee-columns :is(th, td) { min-width: 0; padding: ${px(2)} ${px(4)} ${px(2.123)}; border: ${px(1)} solid #9ca3af; text-align: left; vertical-align: top; overflow-wrap: break-word; }
.ieee-print .ieee-columns th { background: #f5f5f5; font-weight: 700; }
.ieee-print .ieee-columns :is(th, td) :is(a, code) { overflow-wrap: anywhere; }
.ieee-print .ieee-columns figure { margin: 0 0 ${px(11.52)}; text-align: center; text-indent: 0; }
.ieee-print .ieee-columns :is(figcaption, .ieee-figure-caption) { margin: ${px(3.84)} 0 ${px(7.68)}; font-size: ${px(32 / 3)}; line-height: ${px(37 / 3)}; text-align: center; }
.ieee-print .ieee-columns img { display: block; max-width: 90%; height: auto; margin: ${px(7.68)} auto; }
.ieee-print .ieee-columns p:has(> img:only-child) { margin: 0 0 ${px(11.52)}; text-align: center; }
.ieee-print .ieee-columns blockquote { margin: 1em ${px(40)}; padding: 0 0 0 ${px(16)}; border-left: ${px(3)} solid #d1d5db; color: #374151; text-indent: 0; }
.ieee-print .ieee-columns hr { margin: .5em auto; border: ${px(1)} inset; }
.ieee-print .ieee-columns a { color: #111; text-decoration: none; }
.ieee-print .ieee-columns p.katex-block { max-width: 100%; margin: ${px(5.76)} 0; overflow: hidden; text-align: center; }
.ieee-print .ieee-columns .katex-display { max-width: none; margin: 1em 0; overflow: visible; font-size: inherit; }
.ieee-print .ieee-columns p.katex-block .katex-display { margin: 0; }
.ieee-print .ieee-columns p.katex-block .katex { font-size: .7em; }
/* Math's height comes from its own struts, not from its fonts' line
   heights, as on a computer (p2pmd's paper-pages.js): those differ from
   browser to browser, and between a screen and paper. */
.ieee-print .katex .katex-html { line-height: 0; }
.ieee-print .ieee-columns table.ieee-table-wrap { table-layout: fixed; width: 100%; }
.ieee-print .ieee-columns table.ieee-table-wrap :is(th, td) { overflow-wrap: anywhere; }
.ieee-print .ieee-print-footer { position: absolute; left: 0; right: 0; top: 817.3pt; box-sizing: border-box; display: grid; grid-template-columns: 1fr auto 1fr; align-items: baseline; padding: 0 6mm; color: #111; font-family: ${PAPER_SERIF}; line-height: 1; }
.ieee-print .ieee-print-page-number { font-size: 10pt; text-align: center; }
.ieee-print .ieee-print-made-by { justify-self: end; font-size: 8pt; white-space: nowrap; }
.ieee-print .ieee-print-made-by a { color: #111; text-decoration: none; }
/* The preview shows the pages the PDF has, made as small as the screen. */
.p2pmd-ieee-preview .ieee-page-stack.ieee-print { display: flex; flex-direction: column; align-items: center; width: 100%; }
.p2pmd-ieee-preview .ieee-print .ieee-preview-page { width: calc(210mm * var(--ieee-fit-scale, 1)); height: calc(297mm * var(--ieee-fit-scale, 1)); box-shadow: 0 2px 10px rgba(0, 0, 0, .18); }
.p2pmd-ieee-preview .ieee-print .ieee-preview-page-inner { left: calc(.625in * var(--ieee-fit-scale, 1)); top: calc(.75in * var(--ieee-fit-scale, 1)); transform: scale(calc(var(--ieee-print-scale, 1) * var(--ieee-fit-scale, 1))); }
.p2pmd-ieee-preview .ieee-print .ieee-print-footer { right: auto; width: 210mm; top: calc(817.3pt * var(--ieee-fit-scale, 1)); transform: scale(var(--ieee-fit-scale, 1)); transform-origin: 0 0; }
`

export const P2PMD_SCIENTIFIC_STYLES = `
.katex-display { margin: .8em 0; overflow-x: auto; overflow-y: hidden; }
.katex-error { color: #ef8f8f; font-family: ui-monospace, monospace; overflow-wrap: anywhere; }
.p2pmd-ieee-preview { background: #eef0f3 !important; color: #111 !important; padding: 6px !important; }
.ieee-page-stack { display: flex; flex-direction: column; align-items: center; gap: 10px; width: 100%; }
.ieee-preview-page { position: relative; flex: 0 0 auto; width: calc(210mm * var(--ieee-fit-scale, 1)); height: calc(297mm * var(--ieee-fit-scale, 1)); overflow: hidden; background: #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, .18); }
.ieee-preview-page-inner { box-sizing: border-box; display: flex; flex-direction: column; width: 210mm; height: 297mm; padding: .75in .625in 1in; overflow: hidden; font: .92rem/1.15 "Times New Roman", Times, serif; transform: scale(var(--ieee-fit-scale, 1)); transform-origin: top left; }
.ieee-preview-columns { flex: 1; min-height: 0; overflow: hidden; column-count: 2; column-gap: 1.35rem; column-fill: auto; border-top: 0; padding-top: 0; }
.ieee-preview-page--first .ieee-preview-columns { border-top: 1px solid #000; padding-top: .55rem; }
.ieee-paper-layout { box-sizing: border-box; width: 210mm; min-height: 297mm; margin: 0 auto; padding: .75in .625in 1in; background: #fff; color: #111; font: .92rem/1.15 "Times New Roman", Times, serif; }
.ieee-frontmatter { margin: 0 0 .4rem; text-align: center; }
.ieee-title { margin: 0 0 .3rem; text-align: center; line-height: 1.15; }
.ieee-authors { max-width: 46rem; margin: 0 auto; }
.ieee-authors-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); gap: .8rem 1.2rem; align-items: start; }
.ieee-authors-grid--1 { grid-template-columns: minmax(0, 1fr); max-width: 14rem; margin: 0 auto; }
.ieee-authors-grid--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); max-width: 28rem; margin: 0 auto; }
.ieee-authors-grid--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.ieee-authors-grid--4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.ieee-author-col { min-width: 0; }
.ieee-author-col p { margin: 0 0 .2rem; text-align: center; line-height: 1.24; }
.ieee-columns { column-count: 2; column-gap: 1.35rem; border-top: 1px solid #000; padding-top: .55rem; }
.ieee-columns > :is(figure, table, pre, blockquote, .katex-block) { break-inside: avoid; }
.ieee-columns > :is(h1, h2, h3, h4, h5, h6):first-child { column-span: all; margin: 0 0 .4rem; text-align: center; }
.ieee-columns > :is(h2, h3, h4, h5, h6) { margin: .7rem 0 .2rem; text-align: center; }
.ieee-columns > :is(section, div) > h2:first-child { margin: .7rem 0 .2rem; font-size: 1.17em; text-align: center; }
.ieee-abstract-block { break-inside: avoid; margin-bottom: .3rem; }
.ieee-abstract-heading { margin-bottom: .15rem; text-align: center; }
.ieee-columns p { margin: 0 0 .3rem; text-align: justify; }
.ieee-columns ul, .ieee-columns ol { margin: 0 0 .3rem .9rem; }
.ieee-columns table { width: calc(100% - 2px); border-collapse: collapse; font-size: .82rem; }
.ieee-columns th, .ieee-columns td { border: 1px solid #9ca3af; padding: 3px 5px; text-align: left; }
.ieee-columns th { background: #f5f5f5; }
.ieee-columns img { display: block; max-width: 90%; height: auto; margin: .3rem auto; }
.ieee-figure-caption { margin: .15rem 0 .4rem; font-size: .78rem; text-align: center; }
.ieee-columns pre, .ieee-columns code { background: none; color: inherit; font: .78rem/1.3 Menlo, Monaco, Consolas, monospace; }
.ieee-columns pre { overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
.ieee-reference-list { margin-left: 0; padding-left: 0; list-style: none; }
.ieee-reference-list li { margin-bottom: .2rem; padding-left: 1.1rem; text-indent: -1.1rem; }
.ieee-columns .katex-display { max-width: 100%; overflow: hidden; font-size: .8em; }
.ieee-preview-columns > :is(figure, table, pre, blockquote, .katex-block) { break-inside: avoid; }
.ieee-preview-columns p { margin: 0 0 .3rem; text-align: justify; }
.ieee-preview-columns table { width: calc(100% - 2px); border-collapse: collapse; font-size: .82rem; }
.ieee-columns table.ieee-table-wrap { table-layout: fixed; width: calc(100% - 2px); }
.ieee-columns table.ieee-table-wrap :is(th, td) { overflow-wrap: anywhere; }
.ieee-preview-columns th, .ieee-preview-columns td { border: 1px solid #9ca3af; padding: 3px 5px; text-align: left; }
.ieee-preview-columns img { display: block; max-width: 90%; height: auto; margin: .3rem auto; }
.ieee-preview-columns pre { overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
.ieee-preview-columns .katex-display { max-width: 100%; overflow: hidden; font-size: .8em; }
${P2PMD_PAPER_PRINT_STYLES}`

export function createP2pmdMarkdownRenderer () {
  const renderer = new MarkdownIt({
    // Security-critical: output is injected into a WebView and published HTML.
    html: false,
    linkify: true,
    breaks: true
  })

  renderer.use(katexPlugin, {
    throwOnError: false,
    trust: false,
    strict: 'ignore',
    maxSize: 20,
    maxExpand: 1000
  })

  for (const ruleName of ['math_inline', 'math_block']) {
    const renderMath = renderer.renderer.rules[ruleName]
    if (!renderMath) continue

    renderer.renderer.rules[ruleName] = function (tokens, index, options, env, self) {
      if (tokens[index].content.length <= MAX_MATH_EXPRESSION_LENGTH) {
        return renderMath(tokens, index, options, env, self)
      }

      return `<span class="katex-error">${renderer.utils.escapeHtml('Math expression is too long.')}</span>`
    }
  }

  return renderer
}

export function renderP2pmdMarkdown (renderer, content) {
  const source = stripHtmlComments(String(content || ''))
  const env = {}
  const tokens = renderer.parse(source, env)
  validateMathBudget(tokens)

  const html = renderer.renderer.render(tokens, renderer.options, env)
  assertRenderedMarkdownSize(html)
  return html
}

export function assertRenderedMarkdownSize (html) {
  if (b4a.byteLength(String(html || '')) > MAX_RENDERED_MARKDOWN_BYTES) {
    throw new RangeError('Rendered Markdown is too large. Maximum size is 10 MB.')
  }
}

function validateMathBudget (tokens) {
  let expressionCount = 0
  let sourceLength = 0

  visitTokens(tokens, (token) => {
    if (token.type !== 'math_inline' && token.type !== 'math_block') return
    expressionCount += 1
    sourceLength += token.content.length
  })

  if (expressionCount > MAX_MATH_EXPRESSIONS || sourceLength > MAX_TOTAL_MATH_SOURCE_LENGTH) {
    throw new RangeError('Document contains too much LaTeX to render safely.')
  }
}

function visitTokens (tokens, visitor) {
  for (const token of tokens) {
    visitor(token)
    if (Array.isArray(token.children)) visitTokens(token.children, visitor)
  }
}

// Match desktop behavior while preserving newlines for source-line mapping.
export function stripHtmlComments (content) {
  return String(content || '').replace(
    HTML_COMMENT_PATTERN,
    (comment) => comment.replace(/[^\n]/g, '')
  )
}
