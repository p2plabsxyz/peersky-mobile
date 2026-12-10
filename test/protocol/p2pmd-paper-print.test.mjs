// A research paper's Export PDF on a phone came out at 40 pages where PeerSky
// Desktop printed the same paper on 22: other margins, a larger font, other
// sizes for headings, tables and code, and WebKit's own line heights. The
// phone now lays a paper out as the desktop's Chromium prints it. These check
// the rules the layout follows, with numbers read off Chromium's own prints.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  KERNED_SPACE,
  PRINT_HEIGHT,
  PRINT_WIDTH,
  kernClass,
  linesToKeep,
  printedPage,
  shareColumns
} from '../../backend/p2pmd/paper-print.mjs'
import { P2PMD_SCIENTIFIC_STYLES } from '../../backend/p2pmd/scientific.mjs'
import ieeeBrowserScript from '../../backend/p2pmd/ieee-runtime.mjs'

const source = await readFile(new URL('../../backend/p2pmd/ieee-browser-entry.js', import.meta.url), 'utf8')

describe('a paper printed as PeerSky Desktop prints it', () => {
  // A4 at 96 px to the inch in whole px, less the desktop's margins: .625in at
  // the sides, .75in at the top, and the paper's own 1in at the foot.
  it('lays the text out in the box the desktop prints it in', () => {
    assert.equal(PRINT_WIDTH, 794 - 2 * 60)
    assert.equal(PRINT_HEIGHT, 1123 - 72 - 96)
    assert.deepEqual(printedPage(PRINT_WIDTH), { width: 674, height: 955, scale: 1 })
  })

  // The desktop printed the paper at 9.21pt, not 10: a link in the second
  // column reached 731.41 px, and Chromium lays such a page out wider and
  // prints it smaller. These are the sizes Chromium chose in test prints.
  it('lays a page out wider and prints it smaller when something reaches past the text box', () => {
    const paper = printedPage(731.4140625)
    assert.equal(paper.width, 732)
    assert.equal(paper.height, 1036)
    assert.equal(paper.scale.toFixed(5), (674 / 731.4140625).toFixed(5))
    assert.deepEqual(printedPage(680.3), { width: 681, height: 964, scale: 674 / 680.3 })
    assert.equal(printedPage(700.25).width, 700)
    assert.equal(printedPage(700.4).width, 701)
    // Half as wide again at most.
    assert.equal(printedPage(2000).width, 1011)
    assert.equal(printedPage(2000).scale, 2 / 3)
  })

  // Chromium keeps two lines on each side of a break; with three lines it
  // keeps two and lets one go on alone. Read off test prints of paragraphs of
  // 2 to 6 lines with room for fewer.
  it('keeps lines together at a break as Chromium does', () => {
    for (const [lines, fits, kept] of [[3, 2, 2], [4, 3, 2], [4, 2, 2], [5, 4, 3], [5, 3, 3], [2, 1, 0], [3, 1, 0], [6, 5, 4]]) {
      assert.equal(linesToKeep({ fits, lines, first: false }), kept, `${lines} lines, room for ${fits}`)
    }
    // At the top of a column something has to stay.
    assert.equal(linesToKeep({ fits: 1, lines: 30, first: true }), 1)
  })

  // WebKit shares a table's width among its columns its own way, and a table
  // of ten columns wrapped other rows on an iPhone.
  it('shares a table\'s width among its columns as Chromium does', () => {
    assert.deepEqual(shareColumns(50, [10, 20], [30, 60]).map((width) => width.toFixed(3)), ['16.667', '33.333'])
    assert.deepEqual(shareColumns(120, [10, 20], [30, 60]), [40, 80])
    assert.deepEqual(shareColumns(20, [10, 20], [30, 60]), [10, 20])
  })

  // Chromium kerns a space with the capital after it in Times; WebKit shapes
  // each word alone, which made a line a hair wider on an iPhone.
  it('narrows a space before A, T, V, W and Y as Chromium kerns it', () => {
    assert.deepEqual(Array.from('Peer A. The way. Yes, it is'.matchAll(KERNED_SPACE), (match) => match.index), [4, 7, 16])
    assert.equal(kernClass('A'), 'ieee-kern-a')
    assert.match(source, /if \(!node\.parentElement\?\.closest\('code, pre, kbd, samp, \.katex'\) && KERNED_SPACE\.test\(node\.data\)\)/)
    assert.match(P2PMD_SCIENTIFIC_STYLES, /\.ieee-print \.ieee-kern-a \{ letter-spacing: -\.0552em; \}/)
    assert.match(P2PMD_SCIENTIFIC_STYLES, /\.ieee-print :is\(em, i\) \.ieee-kern-a \{ letter-spacing: -\.0181em; \}/)
  })
})

describe('the paper\'s printed pages', () => {
  // WebKit gives a line a whole number of px: 15.33 px lines of 10pt text
  // came out at 15, a line more in every column. Three times over they are 46.
  it('are laid out three times as big and printed a third the size', () => {
    assert.match(source, /const PRINT_SCALE = 3/)
    assert.match(P2PMD_SCIENTIFIC_STYLES, /\.ieee-print \.ieee-preview-page-inner \{[^}]*width: var\(--ieee-print-width, 2022px\); height: var\(--ieee-print-height, 2865px\);[^}]*transform: scale\(var\(--ieee-print-scale, 1\)\);[^}]*font: normal 400 40px\/1\.15 "P2PMD Paper Serif", "Times New Roman", Times, serif;/)
    assert.match(source, /stack\.style\.setProperty\('--ieee-print-scale', \(page\.scale \/ PRINT_SCALE\)\.toFixed\(6\)\)/)
    // A picture keeps its size three times over: a chart narrower than its
    // column printed a third of its size.
    assert.match(source, /image\.setAttribute\('width', String\(image\.naturalWidth \* PRINT_SCALE\)\)/)
  })

  it('have the desktop\'s sizes', () => {
    const rule = (selector) => {
      const start = P2PMD_SCIENTIFIC_STYLES.indexOf(`${selector} {`)
      assert.ok(start >= 0, selector)
      return P2PMD_SCIENTIFIC_STYLES.slice(start, P2PMD_SCIENTIFIC_STYLES.indexOf('}', start))
    }
    assert.match(rule('.ieee-print .ieee-title'), /font-size: 80px;/)
    assert.match(rule('.ieee-print .ieee-print-row'), /gap: 72px;/)
    assert.match(rule('.ieee-print .ieee-columns h2'), /font-size: 60px;/)
    assert.match(rule('.ieee-print .ieee-preview-column > :is(h2, h3, h4, h5, h6)'), /margin: 40\.32px 0 11\.52px;/)
    assert.match(rule('.ieee-print .ieee-columns p'), /margin: 0 0 17\.28px; text-align: justify;/)
    assert.match(rule('.ieee-print .ieee-columns table'), /font-size: 28px;/)
    assert.match(rule('.ieee-print .ieee-columns img'), /max-width: 90%;/)
    // The page number and "Made by p2pmd" where the desktop prints them.
    assert.match(rule('.ieee-print .ieee-print-footer'), /top: 817\.3pt;/)
    assert.match(rule('.ieee-print .ieee-print-page-number'), /font-size: 10pt;/)
    assert.match(rule('.ieee-print .ieee-print-made-by'), /font-size: 8pt;/)
    assert.match(source, /madeBy\.appendChild\(document\.createTextNode\('Made by '\)\)/)
    // Math's height comes from its own struts, as on a computer: Chromium
    // prints its fonts' lines taller than it shows them, and WebKit's differ.
    assert.match(P2PMD_SCIENTIFIC_STYLES, /\.ieee-print \.katex \.katex-html \{ line-height: 0; \}/)
    assert.doesNotMatch(P2PMD_SCIENTIFIC_STYLES, /line-height: 1\.32/)
  })

  // Android has no Times and showed Noto Serif, a sixth wider.
  it('use Noto Serif as narrow as Times on Android, and Times on an iPhone', () => {
    assert.match(P2PMD_SCIENTIFIC_STYLES, /@font-face \{ font-family: "P2PMD Paper Serif"; src: local\("Noto Serif"\), local\("NotoSerif-Regular"\); font-style: normal; font-weight: 400; size-adjust: 83\.75%;/)
    assert.match(P2PMD_SCIENTIFIC_STYLES, /src: local\("Noto Serif Italic"\), local\("NotoSerif-Italic"\); font-style: italic; font-weight: 400; size-adjust: 86\.49%;/)
    assert.doesNotMatch(P2PMD_SCIENTIFIC_STYLES, /P2PMD Paper Serif"; src: [^;]*url\(/)
  })

  it('are made in two passes when something reaches past the text box', () => {
    assert.match(source, /const page = printedPage\(printReach\(stack, PRINT_WIDTH\)\)/)
    assert.match(source, /if \(page\.width !== PRINT_WIDTH && !await paginatePrint\(token, layout, stack, page\.width, page\.height\)\) return false/)
    // Wider than its column counts as if in the second column.
    assert.match(source, /reach = Math\.max\(reach, column \+ PRINT_COLUMN_GAP \+ right\)/)
    assert.match(ieeeBrowserScript, /ieee-print--done/)
  })
})

// The preview laid a paper out on about 40 pages of its own while its PDF
// had 22. Both are now the pages the PDF is printed from.
describe('a paper\'s preview', () => {
  it('shows the very pages Export PDF prints', async () => {
    const render = source.slice(source.indexOf('async function render ('), source.indexOf('function clear ('))
    assert.match(render, /const complete = await layOutPrint\(token, layout, stack, staging\)/)
    assert.doesNotMatch(source, /async function paginate \(/)
    // Only the PDF's are not fitted to the screen.
    assert.match(render, /if \(print\) return true\s+\/\/ A picture still on its way/)
    assert.ok(render.indexOf('if (print) return true') < render.indexOf('fitPages(preview)'))
    const server = await readFile(new URL('../../backend/p2pmd/server.mjs', import.meta.url), 'utf8')
    assert.match(server, /const laidOut = await window\.P2pmdIeee\.render\(preview, result\.html, \{/)
    // A picture that comes after the pages were laid out brings them again.
    assert.match(server, /onLate: \(\) => \{ if \(viewMode === 'preview'\) renderPreview\(\) \}/)
    assert.match(render, /const late = Array\.from\(stack\.querySelectorAll\('img:not\(\[width\]\)'\)\)\.filter\(\(image\) => !image\.complete\)/)
    assert.match(server, /return await window\.P2pmdIeee\.render\(host, result\.html, \{ print: true \}\) \? host\.innerHTML : null/)
  })

  it('shows them as small as the screen, all of each page', () => {
    assert.match(P2PMD_SCIENTIFIC_STYLES, /\.p2pmd-ieee-preview \.ieee-print \.ieee-preview-page \{ width: calc\(210mm \* var\(--ieee-fit-scale, 1\)\); height: calc\(297mm \* var\(--ieee-fit-scale, 1\)\);/)
    assert.match(P2PMD_SCIENTIFIC_STYLES, /\.p2pmd-ieee-preview \.ieee-print \.ieee-preview-page-inner \{[^}]*transform: scale\(calc\(var\(--ieee-print-scale, 1\) \* var\(--ieee-fit-scale, 1\)\)\);/)
    assert.match(P2PMD_SCIENTIFIC_STYLES, /\.p2pmd-ieee-preview \.ieee-print \.ieee-print-footer \{[^}]*transform: scale\(var\(--ieee-fit-scale, 1\)\);/)
  })
})

describe('where a paper\'s pages break', () => {
  // A page break went inside math or code, which read wrong in halves, and a
  // picture at a break lost its caption. In line with p2pmd's own paper pages.
  it('never breaks inside math or code', () => {
    assert.match(source, /const WHOLE_INLINE = '\.katex, \.katex-display, code, kbd, samp'/)
    assert.match(source, /return \{ container, offset, allowed: !whole \|\| !root\.contains\(whole\) \|\| whole === root \}/)
    assert.match(source, /while \(count > 0 && !starts\[count - 1\]\.allowed\) count -= 1/)
  })

  it('keeps a picture on the page of its caption', () => {
    assert.match(source, /const PICTURES = 'img, picture, video, iframe, object, embed'/)
    assert.match(source, /\/\/ A picture stays on the page of the caption under it\.\s+if \(node\.querySelector\(PICTURES\)\) return null/)
  })

  it('breaks a paragraph between its lines, keeping its markup', () => {
    assert.match(source, /function splitAtLines \(parent, node, limit, first\)/)
    assert.match(source, /let count = linesToKeep\(\{ fits: best, lines, first \}\)/)
    assert.match(source, /part\.appendChild\(range\.cloneContents\(\)\)/)
    // The line before the break stays justified.
    assert.match(source, /if \(fit\.tagName === 'P'\) fit\.classList\.add\('ieee-print-split'\)/)
    assert.match(P2PMD_SCIENTIFIC_STYLES, /\.ieee-print \.ieee-columns p\.ieee-print-split \{ text-align-last: justify; \}/)
  })

  it('drops a margin at the top of a column after a break, and keeps a split table\'s columns', () => {
    assert.match(source, /if \(first && !atStart\) dropTopMargins\(node\)/)
    assert.match(source, /if \(columns\) copy\.appendChild\(columns\.cloneNode\(true\)\)/)
  })
})
