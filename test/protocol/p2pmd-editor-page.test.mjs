import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { getP2pmdEditorPage, readQueryParams } from '../../backend/p2pmd/server.mjs'
import { splitMarkdownSlides } from '../../backend/p2pmd/preview.mjs'
import { P2PMD_NOTE_STYLES } from '../../backend/p2pmd/note-styles.mjs'
import yjsBrowserScript from '../../backend/p2pmd/yjs-runtime.mjs'
import * as Y from 'yjs'
import vm from 'node:vm'

describe('p2pmd mobile editor page routing', () => {
  it('routes collaboration endpoints through the joined room base URL', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /fetch\(roomUrl\('\/doc'\)\)/)
    assert.match(html, /fetch\(roomUrl\('\/doc\/update'\)/)
    assert.match(html, /fetch\(roomUrl\('\/doc\/yjsstate'\)\)/)
    assert.match(html, /new EventSource\(roomUrl\('\/events\?'/)
    assert.match(html, /withInitialRoomRetry/)
    assert.match(html, /INITIAL_ROOM_RETRY_ATTEMPTS/)
  })

  // Whoever hosts the room used to choose the editor's yjs, and with it the
  // code that ran next to the app's bridge.
  it('runs only its own code, never a script from the room', () => {
    const html = getP2pmdEditorPage()

    assert.ok(html.includes(yjsBrowserScript.replace(/<\/script/gi, '<\\/script')))
    assert.doesNotMatch(html, /\/lib\/yjs\.min\.js/)
    assert.doesNotMatch(html, /script\.src\s*=/)
    assert.doesNotMatch(html, /<script[^>]+src=/i)
    assert.match(html, /<meta name="referrer" content="no-referrer">/)
  })

  it('publishes only with the nonce the app handed over', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /function publishToHyper\(nonce\)/)
    assert.match(html, /notifyNative\('p2pmd-publish-requested', \{\s+nonce,/)
  })

  it('keeps preview and Hyper image upload on the mobile native bridge', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /callNativeBridge\('preview'/)
    assert.match(html, /callNativeBridge\('hyper-image'/)
    assert.match(html, /readAsDataURL\(file\)/)
    assert.match(html, /window\.__p2pmdResolveBridgeRequest/)
    assert.doesNotMatch(html, /fetch\(roomUrl\('\/preview'/)
    assert.doesNotMatch(html, /fetch\(roomUrl\('\/hyper\/image'/)
    assert.doesNotMatch(html, /await .*\.arrayBuffer\(\)/)
  })

  it('provides mobile slide controls through the shared editor page', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /data-format="slides"/)
    assert.match(html, /# Welcome to Your Presentation/)
    assert.match(html, /This will clear your notes and give you a slides template[.] Continue[?]/)
    assert.match(html, /replaceDocumentRange\(0, input[.]value[.]length, slidesTemplate, 0, 0\)/)
    assert.match(html, /else if \(format === 'slides'\) toggleSlides\(\)/)
    assert.match(html, /callNativeBridge\('preview', \{\s+content: input\.value,\s+mode: 'slides'/)
    assert.match(html, /notifyNative\('p2pmd-view-mode', \{ mode: viewMode \}\)/)
    assert.match(html, /slidesPreview\.addEventListener\('touchstart'/)
    assert.match(html, /Math\.abs\(deltaX\) < 48/)
    assert.match(html, /event\.key === 'ArrowRight'/)
    assert.match(html, /renderActiveView\(\)/)
    assert.match(html, /scheduleActiveViewRender\(\)/)
    assert.match(html, /ACTIVE_VIEW_RENDER_DELAY_MS = 120/)
    assert.match(html, /currentSlideIndex === previousSlideIndex \? previousScrollTop : 0/)
    assert.match(html, /if \(nextSlideIndex < 0 \|\| nextSlideIndex >= slideCount\) return/)
    assert.match(html, /function fitActiveSlide\(\)/)
    assert.match(html, /window\.matchMedia\('\(orientation: landscape\)'\)/)
    assert.match(html, /Math\.min\(1, availableWidth \/ contentWidth, availableHeight \/ contentHeight\)/)
    assert.match(html, /window\.addEventListener\('resize', \(\) =>/)
    assert.match(html, /event\.key === 'Escape'\) setViewMode\('edit'\)/)
    assert.match(html, /aria-label="Previous slide"/)
    assert.match(html, /aria-label="Exit presentation"/)
    assert.match(html, /slidesExit\.addEventListener\('click', \(\) => setViewMode\('edit'\)\)/)
    assert.match(html, /id="slides-progress-value"/)
    assert.match(html, /mode: viewMode/)
  })

  // The bar is hidden over the deck, so adding an image means going back to
  // the editor. That used to make Preview show one long page and Publish send
  // the deck as a note.
  it('keeps a deck a deck while it is being edited', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /aria-label="View as slides" aria-pressed="false"/)
    assert.match(html, /if \(viewMode === 'slides'\) presenting = true/)
    assert.match(html, /else setViewMode\(presenting && hasSlideBreaks\(input\.value\) \? 'slides' : 'preview'\)/)
    assert.match(html, /mode: presenting && hasSlideBreaks\(input\.value\) \? 'slides' : 'note'/)
    assert.match(html, /slides: presenting/)
    assert.match(html, /if \(presenting && viewMode === 'edit'\) \{\s+presenting = false/)
  })

  // After a deck, a paper or a doc from the template menu showed in Preview
  // as one slide holding the whole note, centered, with its code in dark boxes.
  it('shows a note made from a template as a note after a deck', () => {
    const html = getP2pmdEditorPage()
    const apply = html.slice(html.indexOf('function applyTemplate('), html.indexOf('function viewAsSlides('))

    assert.match(apply, /if \(!template\.slideTemplate\) \{\s+presenting = false\s+slidesButton\?\.setAttribute\('aria-pressed', 'false'\)/)
    assert.ok(apply.indexOf('presenting = false') < apply.indexOf('replaceDocumentRange('))
  })

  // Export PDF lays a paper out with the paper's own styles only. The plain
  // note's rules gave the preview's code and figures dark boxes, and moved its
  // headings and tables, so its pages could break where the PDF's did not.
  it('lays a paper out in the preview with the styles Export PDF uses', () => {
    const html = getP2pmdEditorPage()
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'))

    assert.doesNotMatch(css, /^\s*#preview [^{]/m)
    assert.match(css, /#preview\.p2pmd-ieee-preview \{ overflow-wrap: normal; color-scheme: light; \}/)
    // A note's styles are on the preview only while it shows a note.
    const render = html.slice(html.indexOf('async function renderPreview('), html.indexOf('async function renderSlides('))
    assert.match(render, /if \(result\.ieee === true && window\.P2pmdIeee\) \{[\s\S]*?preview\.classList\.remove\('p2pmd-note'\)/)
  })

  // A note looked one way in the preview and another in its PDF: other
  // fonts and sizes, headings, code in dark boxes, a blue quote line, tables
  // with other lines. Both use one set of styles now, the desktop's.
  it('shows a note with the styles its Export PDF has', () => {
    const html = getP2pmdEditorPage()
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'))
    assert.ok(css.includes(P2PMD_NOTE_STYLES))
    assert.doesNotMatch(css, /#preview:not\(\.p2pmd-ieee-preview\) (h1|pre|code|blockquote|img|table|th|td)\b/)
    assert.doesNotMatch(css, /font: clamp\(15px, 4\.2vw, 18px\)/)
    const render = html.slice(html.indexOf('async function renderPreview('), html.indexOf('async function renderSlides('))
    assert.match(render, /preview\.classList\.add\('p2pmd-note'\)\s+preview\.innerHTML = result\.html/)
    // The dark palette gives it the theme's colours; the light one the PDF's.
    assert.match(css, /#preview\.p2pmd-note \{ color: var\(--note-ink\); \}/)
    assert.match(css, /--remote: #59a6ff;\s+\/\*[^*]*\*\/\s+--note-ink: var\(--ink\);/)
    assert.match(css, /:root\[data-theme="light"\] \{[^}]*--note-ink: #111111;[^}]*--note-line: #c9ccd1;/)
  })

  // The note used to go in as plain text first and stay until its pages were
  // laid out, which on a phone could be seconds.
  it('swaps a paper\'s pages in only once they are laid out', () => {
    const html = getP2pmdEditorPage()
    const render = html.slice(html.indexOf('async function renderPreview('), html.indexOf('async function renderSlides('))
    const paper = render.slice(render.indexOf('if (result.ieee === true && window.P2pmdIeee)'), render.indexOf('} else {'))

    assert.ok(paper.length > 0)
    assert.ok(paper.indexOf('P2pmdIeee.render(preview, result.html') !== -1)
    assert.ok(paper.indexOf('P2pmdIeee.render(preview, result.html') < paper.indexOf('preview.innerHTML = result.html'))
    assert.match(paper, /if \(laidOut === false && requestId === previewRequestId && viewMode === 'preview'\)/)
    assert.doesNotMatch(paper.slice(0, paper.indexOf('P2pmdIeee.render(')), /innerHTML|P2pmdIeee\.clear/)
  })

  // A page-wide h1 rule left over from the editor's own header made a note's
  // title smaller than its sections.
  it('draws a note\'s headings largest first', () => {
    const html = getP2pmdEditorPage()

    assert.doesNotMatch(html, /^\s*h1 \{/m)
    // The browser's own heading sizes, as in the PDF: nothing sets them.
    assert.doesNotMatch(P2PMD_NOTE_STYLES, /\bh[1-6]\b/)
  })

  it('keeps the blank line above a slide break when an image goes in', () => {
    const html = getP2pmdEditorPage()
    const source = html.slice(
      html.indexOf('function createMarkdownBlock('),
      html.indexOf('function replaceUploadPlaceholder(')
    )
    // eslint-disable-next-line no-new-func
    const createMarkdownBlock = new Function('newline', `${source}; return createMarkdownBlock`)('\n')
    const deck = '# One\n\n---\n\n# Two'
    const blankLine = deck.indexOf('\n\n---') + 1
    const block = createMarkdownBlock(deck, blankLine, blankLine, '![cat](hyper://abc/cat.png)')
    const next = deck.slice(0, blankLine) + block.text + deck.slice(blankLine)

    assert.deepEqual(splitMarkdownSlides(next), ['# One\n![cat](hyper://abc/cat.png)', '# Two'])
  })

  it('provides synchronized LaTeX mode and scientific templates', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /data-format="latex"/)
    assert.match(html, /data-format="inline-math"/)
    assert.match(html, /data-format="block-math"/)
    // Both templates live behind one button in the document bar, and the menu
    // is built from the template list rather than written out here.
    assert.match(html, /data-menu="template"/)
    assert.match(html, /id="template-menu"/)
    assert.doesNotMatch(html, /id="latex-template-menu"/)
    assert.match(html, /Research Paper/)
    assert.match(html, /Technical Documentation/)
    assert.match(html, /ydoc\.getMap\('settings'\)/)
    assert.match(html, /LATEX_MODE_YJS_KEY = 'latexModeEnabled'/)
    assert.match(html, /roomRole === 'host'/)
    assert.match(html, /latexModeEnabled/)
    assert.match(html, /window\.P2pmdIeee/)
    assert.doesNotMatch(html, /roomUrl\('\/lib\/ieee\.min\.js'\)/)
    assert.match(html, /window\.P2pmdIeee\.render\(preview, result\.html, \{/)
    assert.match(html, /event\.key === 'Escape'/)
  })

  it('keeps LaTeX mode host-controlled while clients consume shared state', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /latexModeButton\.disabled = roomRole !== 'host'/)
    assert.match(html, /if \(roomRole !== 'host' && !fromSharedState\) return false/)
    assert.match(html, /roomRole === 'host' && loadPersistedLatexMode\(\)/)
    assert.match(html, /persist: false, sync: false, fromSharedState: true/)
    assert.match(html, /if \(roomRole === 'host'\) setLatexMode\(true\)/)
  })

  it('serializes native preview rendering and coalesces newer requests', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /if \(activeViewRenderInFlight\) \{\s+activeViewRenderPending = true/)
    assert.match(html, /if \(viewMode === 'preview'\) await renderPreview\(\)/)
    assert.match(html, /if \(activeViewRenderPending\) \{/)
  })

  it('provides a mobile peer dashboard backed by shared room endpoints', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /id="peer-dashboard"/)
    assert.match(html, /id="peer-connected-list"/)
    assert.match(html, /id="peer-editing-list"/)
    assert.match(html, /id="peer-activity-list"/)
    assert.match(html, /window\.__p2pmdTogglePeerDashboard/)
    assert.match(html, /fetch\(roomUrl\('\/activity'\)\)/)
    assert.match(html, /fetch\(roomUrl\('\/presence'\)/)
    assert.match(html, /source\.addEventListener\('activity'/)
    assert.match(html, /const isSnapshot = Array\.isArray\(activity\)/)
    assert.match(html, /peerActivityLog = incoming/)
    assert.match(html, /MAX_PEER_ACTIVITY_ITEMS = 150/)
    assert.match(html, /MAX_PEER_DASHBOARD_ITEMS = 100/)
    assert.match(html, /if \(peerDashboardBackdrop\.hidden\) return/)
    assert.match(html, /\.slice\(0, MAX_PEER_ACTIVITY_ITEMS\)/)
    assert.match(html, /message\.textContent =/)
    assert.doesNotMatch(html, /peerActivityList\.innerHTML/)
  })

  it('sends editor presence with updates and persists peer profile changes natively', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /isTyping: localPeerIsTyping/)
    assert.match(html, /cursorLine: cursor\.line/)
    assert.match(html, /cursorColumn: cursor\.column/)
    assert.match(html, /markLocalPeerTyping\(\)/)
    assert.match(html, /callNativeBridge\('peer-profile', \{ name: nextName \}\)/)
  })

  // A new name used to go to requestNativeBridge, which the page never had,
  // so it held for the room only and the next room had the old name back.
  it('calls only bridge functions the page has, and every script parses', () => {
    const html = getP2pmdEditorPage()

    const called = new Set([...html.matchAll(/\b(\w*NativeBridge)\(/g)].map((match) => match[1]))
    assert.ok(called.size > 0)
    for (const name of called) {
      assert.match(html, new RegExp(`function ${name}\\(|const ${name} =`), `${name} is not defined`)
    }

    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1])
    assert.ok(scripts.length > 0)
    for (const script of scripts) assert.doesNotThrow(() => new vm.Script(script))
  })

  // The page sends its name as a form query, with + for a space.
  it('reads a joining name with a space as typed', () => {
    const params = readQueryParams('/events?clientId=a1&name=Test+Sparrow&color=%23ff00aa&sum=1%2B2#top')
    assert.equal(params.get('name'), 'Test Sparrow')
    assert.equal(params.get('color'), '#ff00aa')
    assert.equal(params.get('sum'), '1+2')
    assert.equal(readQueryParams('/events').size, 0)
    assert.equal(readQueryParams('/events?name=%E0%A4&role=client').get('name'), undefined)
    assert.equal(readQueryParams('/events?name=%E0%A4&role=client').get('role'), 'client')
  })

  it('draws everyone else\'s caret and says where its own is when it moves', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /<div id="peer-carets" aria-hidden="true"><\/div>/)
    assert.match(html, /function renderPeerCarets\(\)/)
    assert.match(html, /peer\.clientId !== clientId && Number\(peer\.cursorLine\) >= 1/)
    assert.match(html, /caret\.dataset\.name = normalizeDisplayName\(peer\.name\)/)
    // Drawn again when the list changes, the note scrolls, or the view changes.
    assert.match(html, /function syncLineGutterScroll\(\) \{[\s\S]*?schedulePeerCarets\(\)/)
    assert.match(html, /renderPeerDashboard\(\)\s+schedulePeerCarets\(\)/)
    // A tap moves the caret without an edit.
    assert.match(html, /document\.addEventListener\('selectionchange', \(\) => \{\s+if \(document\.activeElement === input\) schedulePresenceSend\(\)/)
    assert.match(html, /input\.addEventListener\('focus', \(\) => schedulePresenceSend\(true\)\)/)
    assert.match(html, /if \(!force && body === lastPresencePayload\) return/)
  })

  // As on the desktop. With spell check on, the iPhone keyboard turned a
  // typed --- into a dash, so a deck typed on the phone had no slide breaks.
  it('keeps typed Markdown as typed', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /<textarea id="document-input"[^>]* spellcheck="false"/)
  })

  it('does not zoom the note in when the name field is tapped', () => {
    const html = getP2pmdEditorPage()

    const size = html.match(/#peer-display-name \{[^}]*font: (\d+)px/)[1]
    assert.ok(Number(size) >= 16)
  })

  it('tells the app what to offer when the share button is tapped', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /function shareInfo\(nonce\) \{\s+notifyNative\('p2pmd-share-info', \{\s+nonce,\s+content: input\.value,\s+slideBreaks: hasSlideBreaks\(input\.value\),/)
    assert.match(html, /window\.__p2pmdShareInfo = shareInfo/)
  })

  it('lays a research paper out for Export PDF and hands the finished pages over', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /async function paperForExport\(nonce\) \{[\s\S]*?notifyNative\('p2pmd-paper', \{ nonce, html, tableZooms \}\)/)
    // Any other note: how much smaller each table prints to fit the page,
    // measured at the width a page leaves.
    assert.match(html, /if \(!html\) tableZooms = await noteTableZooms\(input\.value\)/)
    assert.match(html, /width:675\.2px;visibility:hidden/)
    assert.match(html, /return zoom < 0\.5 \? 0 : Math\.floor\(zoom \* 1000\) \/ 1000/)
    // Laid out as PeerSky Desktop prints a paper, each page's columns as
    // boxes of their own, which an iPhone prints.
    assert.match(html, /return await window\.P2pmdIeee\.render\(host, result\.html, \{ print: true \}\) \? host\.innerHTML : null/)
    // A preview the paper interrupted is laid out again.
    assert.match(html, /if \(previewWasBusy && viewMode === 'preview'\) renderPreview\(\)/)
    assert.match(html, /window\.__p2pmdPaperForExport = paperForExport/)
  })

  it('keeps gutter rows aligned with editor lines', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /--editor-font-size: 16px/)
    // WebKit draws a textarea's lines a whole number of pixels apart, so a
    // fractional line height moved the numbers off their lines, 0.8px more on
    // each one at 24.8px.
    const lineHeight = html.match(/--editor-line-height: ([0-9.]+)px/)[1]
    assert.equal(Number(lineHeight), Math.round(Number(lineHeight)))
    assert.match(html, /--editor-line-height: 24px/)
    assert.match(html, /#line-gutter[\s\S]*font: var\(--editor-font-size\)\/var\(--editor-line-height\)/)
    assert.match(html, /[.]gutter-line[\s\S]*min-height: var\(--editor-line-height\)/)
    assert.match(html, /textarea[\s\S]*font: var\(--editor-font-size\)\/var\(--editor-line-height\)/)
    assert.match(html, /const oldText = ydoc && ytext [^\n]+ getYTextSnapshot\(\) : lastInputContent/)
    assert.match(html, /const change = diffTextChange\(oldText, newText, caret\)/)
    assert.match(html, /const gutterUpdate = markEditedLines\(oldText, newText, change\)/)
    assert.match(html, /applyTextDiff\(ytext, oldText, newText, Y_ORIGIN_LOCAL_INPUT, change\)/)
    assert.match(html, /if \(gutterUpdate\) renderLineGutter\(gutterUpdate\)/)
    assert.match(html, /while \(lineGutter[.]childElementCount > count\)/)
    assert.match(html, /const startIndex = update [^\n]+ update[.]startLine - 1/)
    assert.doesNotMatch(html, /lineGutter[.]replaceChildren\(\)/)
    assert.doesNotMatch(html, /const previousLines = String\(previousContent/)
    assert.doesNotMatch(html, /const nextLines = String\(nextContent/)
    // Lines move by the same rule as everyone else's changes (line-authors.mjs).
    assert.match(html, /const \{ moved, written, firstLine \} = lineChangesFromDelta\(previousValue, delta\)/)
  })

  it('timestamps mobile line ownership for desktop conflict resolution', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /const editedAttribution = \{ [.]{3}localAuthor, updatedAt: Date[.]now\(\) \}/)
    assert.match(html, /normalized[.]updatedAt = updatedAt/)
  })

  it('uses a cached CRDT snapshot and safe peer avatar fallback', () => {
    const html = getP2pmdEditorPage()

    assert.match(html, /function getYTextSnapshot\(\)/)
    assert.match(html, /ytextSnapshot[.]length === ytext[.]length/)
    assert.match(html, /ytextSnapshot = ytext[.]toString\(\)/)
    assert.match(html, /String\(peer[.]name \|\| ''\)[.]trim\(\)[.]charAt\(0\) \|\| '[?]'/)
  })

  // Two people writing at once: one types a new line at the end of a line
  // near the bottom while the other types at the very end. The line has to
  // stay where it was typed. It used to be placed after the note's last line
  // break, in among the other person's typing.
  it('keeps typed text where the caret was, with someone typing elsewhere', () => {
    const html = getP2pmdEditorPage()
    const source = html.slice(html.indexOf('function diffTextChange('), html.indexOf('function applyTextDiff('))
    // eslint-disable-next-line no-new-func
    const diffTextChange = new Function(`${source}; return diffTextChange`)()

    // A line break typed before another one: the caret says which.
    assert.deepEqual(diffTextChange('a\n', 'a\nb\n', 3), { prefix: 1, oldSuffix: 1, newSuffix: 3 })
    assert.deepEqual(diffTextChange('a\n', 'a\nb\n'), { prefix: 2, oldSuffix: 2, newSuffix: 4 })
    // Backspace on the first of two line breaks.
    assert.deepEqual(diffTextChange('a\n\nb', 'a\nb', 1), { prefix: 1, oldSuffix: 2, newSuffix: 1 })
    // A word replaced, as autocorrect does, and a caret that does not fit the
    // change: the ends are trimmed as before.
    assert.deepEqual(diffTextChange('teh cat', 'the cat', 3), { prefix: 1, oldSuffix: 3, newSuffix: 3 })
    assert.deepEqual(diffTextChange('a\n', 'a\nb\n', 0), { prefix: 2, oldSuffix: 2, newSuffix: 4 })

    for (const [first, second] of [[1, 2], [2, 1]]) {
      const base = new Y.Doc()
      base.getText('t').insert(0, 'L1\nL2\n')
      const alice = new Y.Doc()
      const bob = new Y.Doc()
      alice.clientID = first
      bob.clientID = second
      Y.applyUpdate(alice, Y.encodeStateAsUpdate(base))
      Y.applyUpdate(bob, Y.encodeStateAsUpdate(base))

      // Alice adds a line after L2, Bob types at the end, at the same time.
      const before = alice.getText('t').toString()
      const after = 'L1\nL2\nL3 alice\n'
      const { prefix, oldSuffix, newSuffix } = diffTextChange(before, after, 'L1\nL2\nL3 alice'.length)
      alice.getText('t').delete(prefix, oldSuffix - prefix)
      alice.getText('t').insert(prefix, after.slice(prefix, newSuffix))
      bob.getText('t').insert(bob.getText('t').length, 'bob at the end')

      Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob))
      Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice))
      assert.equal(alice.getText('t').toString(), 'L1\nL2\nL3 alice\nbob at the end')
      assert.equal(bob.getText('t').toString(), alice.getText('t').toString())
    }
  })

  // The host crashes right after typing and comes back from its last save,
  // while the others kept writing. Before, the host could never take their
  // later edits, and the note stayed split until someone noticed.
  it('catches a host restarted from an older save up with the peers', () => {
    const html = getP2pmdEditorPage()
    const source = html.slice(html.indexOf('function compareWithHost('), html.indexOf('let syncingWithHost'))
    // eslint-disable-next-line no-new-func
    const compareWithHost = new Function(`${source}; return compareWithHost`)()
    const text = (doc) => doc.getText('content').toString()
    const copy = (from, clientID) => {
      const doc = new Y.Doc()
      doc.clientID = clientID
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(from))
      return doc
    }

    const host = new Y.Doc()
    host.clientID = 1
    host.getText('content').insert(0, 'L1\n')
    const saved = Y.encodeStateAsUpdate(host)
    host.getText('content').insert(3, 'L2 typed before the crash\n')
    const phone = copy(host, 2)
    phone.getText('content').insert(text(phone).length, 'L3 from the phone, not yet sent when the host went\n')

    const restarted = new Y.Doc()
    restarted.clientID = 3
    Y.applyUpdate(restarted, saved)
    // What the phone used to send on reconnecting builds on what the host lost.
    Y.applyUpdate(restarted, Y.encodeStateAsUpdate(phone, Y.encodeStateVector(host)))
    assert.equal(text(restarted), 'L1\n')

    const { shared, missing } = compareWithHost(Y, phone, Y.encodeStateAsUpdate(restarted))
    assert.equal(shared, true)
    Y.applyUpdate(restarted, missing)
    assert.equal(text(restarted), 'L1\nL2 typed before the crash\nL3 from the phone, not yet sent when the host went\n')

    // Nothing to send when the host has it all, and a note the host started
    // again from its text is left alone rather than written out twice.
    assert.deepEqual(compareWithHost(Y, copy(restarted, 4), Y.encodeStateAsUpdate(restarted)), { shared: true, missing: null })
    const fresh = new Y.Doc()
    fresh.getText('content').insert(0, 'L1\n')
    assert.deepEqual(compareWithHost(Y, phone, Y.encodeStateAsUpdate(fresh)), { shared: false, missing: null })

    // It runs on every connection, the first one and every reconnect.
    assert.match(html, /source[.]onopen = \(\) => \{[^}]*\}\s*hostReachable = true\s*if \(seededFromHost\) void syncWithHost\(\)/)
  })

  // While Local AI put an edit in, "Error: Load failed" came and went under
  // the note's address, and the note moved up and down with it: each change
  // was sent beside the others, and each failed send was said as an error.
  describe('note updates on their way to the room', () => {
    const html = getP2pmdEditorPage()
    const source = html.slice(html.indexOf('async function flushYjsUpdate()'), html.indexOf('async function initializeYjs()'))

    function sender () {
      const sent = []
      const said = []
      const timers = []
      // eslint-disable-next-line no-new-func
      const api = new Function('Y', 'sent', 'said', 'timers', `
        const MAX_PENDING_UPDATE_BYTES = 2 * 1024 * 1024
        const YJS_UPDATE_TRIES = 3
        let pendingUpdate = null
        let yjsUpdateSending = false
        let yjsUpdateFailures = 0
        let flushRetryTimer = null
        const ydoc = null
        const ytext = null
        const lineAttributions = []
        const localLineAttributions = []
        const input = { value: 'note' }
        const window = { Y }
        const setTimeout = (fn) => { timers.push(fn); return timers.length }
        const clearTimeout = () => {}
        const roomUrl = (path) => path
        const bytesToBase64 = (bytes) => Array.from(bytes).join(',')
        const getPeerPayload = () => ({})
        const getSyncedDocumentFromResponse = (result, content) => ({ content, updatedAt: 1 })
        const getYTextSnapshot = () => ''
        const noteSummaryFor = () => ({})
        const notifyNative = (type) => said.push(type)
        const notifyDocumentError = () => said.push('error')
        function fetch (url, { body }) {
          return new Promise((resolve) => sent.push({ update: JSON.parse(body).update, answer: resolve }))
        }
        ${source}
        return {
          queue (update) { pendingUpdate = pendingUpdate ? Y.mergeUpdates([pendingUpdate, update]) : update },
          flush: flushYjsUpdate,
          failures: () => yjsUpdateFailures
        }
      `)(Y, sent, said, timers)
      return { api, sent, said, timers }
    }
    const update = (text) => {
      const doc = new Y.Doc()
      doc.getText('content').insert(0, text)
      return Y.encodeStateAsUpdate(doc)
    }
    const ok = { ok: true, json: async () => ({ ok: true }) }
    const settle = () => new Promise((resolve) => setImmediate(resolve))

    it('goes one at a time, and what changed meanwhile goes next, in one', async () => {
      const { api, sent } = sender()
      api.queue(update('a'))
      api.flush()
      api.queue(update('b'))
      api.flush()
      api.queue(update('c'))
      api.flush()
      assert.equal(sent.length, 1)
      sent[0].answer(ok)
      await settle()
      assert.equal(sent.length, 2)
      // b and c together.
      const doc = new Y.Doc()
      Y.applyUpdate(doc, Uint8Array.from(sent[1].update.split(',').map(Number)))
      assert.equal(doc.getText('content').toString().length, 2)
    })

    it('goes again after a failed send with the unsaved dot, and says an error only when it keeps failing', async () => {
      const { api, sent, said, timers } = sender()
      api.queue(update('a'))
      api.flush()
      for (let i = 0; i < 2; i++) {
        sent[i].answer(Promise.reject(new TypeError('Load failed')))
        await settle()
        assert.deepEqual(said.slice(-1), ['p2pmd-document-pending'])
        timers.shift()()
      }
      sent[2].answer(Promise.reject(new TypeError('Load failed')))
      await settle()
      assert.deepEqual(said.slice(-1), ['error'])
      timers.shift()()
      sent[3].answer(ok)
      await settle()
      assert.deepEqual(said.slice(-1), ['p2pmd-document-saved'])
      assert.equal(api.failures(), 0)
      assert.equal(said.filter((type) => type === 'error').length, 1)
    })
  })

  // A guest typed into a note whose host was gone. It reached nobody, and was
  // gone once the host came back: the guest had started a history of its own,
  // one the host's never merges. A guest writes only while the host is there.
  it('lets a guest write only while the host is there', () => {
    const html = getP2pmdEditorPage()
    assert.match(html, /function canEdit\(\) \{\s*return roomRole === 'host' \|\| \(hostReachable && seededFromHost\)/)
    assert.match(html, /let hostReachable = roomRole === 'host'\s*let seededFromHost = roomRole === 'host'/)
    assert.match(html, /input\.readOnly = !editable/)
    // Typing, the toolbar, templates and slides all go through these two.
    assert.match(html, /function scheduleDocumentSave\(\) \{\s*if \(!canEdit\(\)\) \{/)
    assert.match(html, /if \(!button \|\| viewMode !== 'edit' \|\| !canEdit\(\)\) return false/)
    // Only the host starts a history from text it already has, and a guest
    // shows the host's note as it is.
    assert.match(html, /if \(roomRole === 'host' && !getYTextSnapshot\(\) && input\.value\)/)
    assert.match(html, /if \(yjsContent \|\| !input\.value \|\| roomRole !== 'host'\)/)
    assert.match(html, /if \(roomRole !== 'host'\) seededFromHost = true/)
    // The room's event stream says when the host is there.
    const events = html.slice(html.indexOf('function connectEvents()'), html.indexOf('async function initializeEditor()'))
    assert.match(events, /source\.onerror = \(\) => \{[\s\S]*?if \(roomRole !== 'host'\) \{\s*hostReachable = false\s*updateEditable\(\)\s*setHostAway\(true\)\s*\/\/[^\n]*\n\s*notifyNative\('p2pmd-peers', \{ count: 0 \}\)/)
    // A guest whose copy no longer shares the host's history takes the host's.
    const sync = html.slice(html.indexOf('async function syncWithHost()'), html.indexOf('async function flushYjsUpdate()'))
    assert.match(sync, /if \(!shared\) \{\s*if \(roomRole !== 'host'\) \{\s*seededFromHost = false\s*updateEditable\(\)\s*void seedFromHost\(\)/)
  })

  // The last line of a note was hard to edit on the phone: the Markdown
  // bar over the keyboard sat on the line being typed. The page now ends
  // where the bar starts, measured from the bar and the page, and the line
  // with the caret is scrolled into the room left.
  describe('the line being typed, with the keyboard up', () => {
    const html = getP2pmdEditorPage()
    const source = html.slice(html.indexOf('const KEYBOARD_TOOLBAR_GAP = 6'), html.indexOf('// iOS does not fire a visualViewport event'))
    const TOP = 60
    const BAR = 46

    // layout: the page's own height (it shrinks with the keyboard on
    // Android); visible: what the keyboard leaves of it.
    function phone ({ layout, visible, lines = 100, focused = true }) {
      const props = new Map()
      const page = { cover: 0, scrolledTo: null }
      const appShell = { getBoundingClientRect: () => ({ top: 0, bottom: layout - page.cover }) }
      const classes = new Set()
      const input = {
        value: Array.from({ length: lines }, (_, i) => 'line ' + (i + 1)).join('\n'),
        scrollTop: 0,
        get clientHeight () { return Math.max(0, layout - page.cover - TOP) }
      }
      input.selectionEnd = input.value.length
      const document = {
        body: { classList: { contains: (name) => classes.has(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } },
        activeElement: focused ? input : null,
        querySelector: (selector) => (selector === '.app-shell' ? appShell : null),
        documentElement: {
          style: {
            setProperty (name, value) {
              props.set(name, value)
              if (name === '--keyboard-cover') page.cover = parseFloat(value)
            }
          }
        }
      }
      const window = {
        innerHeight: layout,
        scrollY: 0,
        visualViewport: { offsetTop: 0, height: visible },
        scrollTo: (x, y) => { page.scrolledTo = [x, y] },
        requestAnimationFrame: (fn) => fn()
      }
      const keyboardToolbar = { hidden: true, offsetHeight: BAR, style: {} }
      // eslint-disable-next-line no-new-func
      const api = new Function('window', 'document', 'input', 'keyboardToolbar', 'getComputedStyle', 'schedulePeerCarets', 'syncLineGutterScroll', `
        const viewMode = 'edit'
        const newline = String.fromCharCode(10)
        ${source}
        return { syncKeyboardToolbar, revealCaretLine }
      `)(window, document, input, keyboardToolbar, () => ({ lineHeight: '24px', paddingTop: '14px', paddingBottom: '14px' }), () => {}, () => {})
      return { api, props, page, input, window, document, keyboardToolbar, classes }
    }

    // Where the caret line's bottom is on the screen, and where the bar starts.
    function caretAndBar ({ input, keyboardToolbar }) {
      const line = input.value.slice(0, input.selectionEnd).split('\n').length - 1
      const lineBottom = TOP + 14 + (line + 1) * 24 - input.scrollTop
      const barTop = Number(/translate3d\(0, ([\d.]+)px/.exec(keyboardToolbar.style.transform)[1])
      return { lineBottom, barTop }
    }

    it('on iOS the page ends above the bar over the keyboard, and the last line shows', () => {
      // An 800 point page with a 350 point keyboard over it.
      const p = phone({ layout: 800, visible: 450 })
      p.api.syncKeyboardToolbar()
      assert.equal(p.classes.has('keyboard-compact'), false)
      assert.equal(p.keyboardToolbar.hidden, false)
      assert.equal(p.keyboardToolbar.style.transform, 'translate3d(0, 398px, 0)')
      assert.equal(p.props.get('--keyboard-cover'), '402px')
      const { lineBottom, barTop } = caretAndBar(p)
      assert.ok(lineBottom <= barTop, `the caret line ends at ${lineBottom}, the bar starts at ${barTop}`)
      assert.ok(lineBottom > TOP)
      // Again with nothing moved: nothing changes, and the note is not
      // scrolled again under the person's thumb.
      p.input.scrollTop = 0
      p.api.syncKeyboardToolbar()
      assert.equal(p.input.scrollTop, 0)
      assert.equal(p.props.get('--keyboard-cover'), '402px')
    })

    it('on Android, where the view shrinks with the keyboard, only the bar is made room for', () => {
      const p = phone({ layout: 450, visible: 450 })
      p.api.syncKeyboardToolbar()
      assert.equal(p.props.get('--keyboard-cover'), BAR + 6 + 'px')
      const { lineBottom, barTop } = caretAndBar(p)
      assert.ok(lineBottom <= barTop)
    })

    it('a short note stays where it is, and a phone held sideways is measured the same way', () => {
      const short = phone({ layout: 800, visible: 450, lines: 3 })
      short.api.syncKeyboardToolbar()
      assert.equal(short.input.scrollTop, 0)
      // Sideways: 390 high, keyboard and its bar leave 180.
      const side = phone({ layout: 390, visible: 180 })
      side.api.syncKeyboardToolbar()
      assert.equal(side.props.get('--keyboard-cover'), 390 - (180 - BAR - 6) + 'px')
      const { lineBottom, barTop } = caretAndBar(side)
      assert.ok(lineBottom <= barTop)
      // An iPhone sideways leaves about two lines: the top bar steps aside.
      assert.equal(side.classes.has('keyboard-compact'), true)
      assert.match(html, /body\.keyboard-compact #formatting-toolbar,\n\s+body\.keyboard-compact #template-menu \{ display: none; \}/)
      side.document.activeElement = null
      side.api.syncKeyboardToolbar()
      assert.equal(side.classes.has('keyboard-compact'), false)
    })

    it('iOS slid the page up to show the caret: it comes back down, and the room goes once the editor is left', () => {
      const p = phone({ layout: 800, visible: 450 })
      p.window.scrollY = 120
      p.api.syncKeyboardToolbar()
      assert.deepEqual(p.page.scrolledTo, [0, 0])
      p.document.activeElement = null
      p.api.syncKeyboardToolbar()
      assert.equal(p.keyboardToolbar.hidden, true)
      assert.equal(p.props.get('--keyboard-cover'), '0px')
    })

    it('the page takes the room as its height, and typing keeps the line in sight', () => {
      assert.match(html, /\.app-shell \{\n\s+display: flex;\n\s+flex-direction: column;\n\s+width: 100vw;\n\s+height: calc\(100vh - var\(--keyboard-cover, 0px\)\);/)
      assert.match(html, /input\.addEventListener\('input', \(\) => \{\n\s+if \(keyboardCover\) window\.requestAnimationFrame\(revealCaretLine\)\n\s+\}\)/)
    })
  })

  it('locks a guest\'s note at once and tells the app only once the host has been gone a moment', async () => {
    const html = getP2pmdEditorPage()
    const source = html.slice(html.indexOf('function canEdit()'), html.indexOf('// The host\'s copy, taken whole'))
    const notes = []
    const classes = new Set()
    const input = { readOnly: false }
    const document = { body: { classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) } } }
    // eslint-disable-next-line no-new-func
    const page = new Function('input', 'document', 'notifyNative', `
      const roomRole = 'client'
      let hostReachable = true
      let seededFromHost = true
      let hostAway = false
      let hostAwayTimer = null
      const HOST_AWAY_NOTICE_MS = 30
      ${source}
      return { canEdit, updateEditable, setHostAway, reach (value) { hostReachable = value } }
    `)(input, document, (type, details) => notes.push([type, details]))
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

    page.updateEditable()
    assert.equal(input.readOnly, false)

    // A drop that comes straight back shows nothing.
    page.reach(false)
    page.updateEditable()
    page.setHostAway(true)
    assert.equal(input.readOnly, true)
    assert.ok(classes.has('host-away'))
    page.reach(true)
    page.updateEditable()
    page.setHostAway(false)
    await wait(60)
    assert.deepEqual(notes, [])
    assert.equal(input.readOnly, false)

    // Gone for longer: the app is told, and told again when the host is back.
    page.reach(false)
    page.updateEditable()
    page.setHostAway(true)
    await wait(60)
    assert.deepEqual(notes, [['p2pmd-host-away', { away: true }]])
    page.reach(true)
    page.updateEditable()
    page.setHostAway(false)
    assert.deepEqual(notes.at(-1), ['p2pmd-host-away', { away: false }])
    assert.equal(input.readOnly, false)

    // Each failed retry says so again, sooner than the wait. The wait carries
    // on instead of starting over, so the note still comes, and only once.
    notes.length = 0
    page.reach(false)
    page.updateEditable()
    for (let i = 0; i < 8; i++) {
      page.setHostAway(true)
      await wait(10)
    }
    assert.deepEqual(notes, [['p2pmd-host-away', { away: true }]])
  })
})
