/* global document, MessageChannel, Node, NodeFilter, performance, requestAnimationFrame, window */
import {
  KERNED_SPACE,
  PRINT_COLUMN_GAP,
  PRINT_HEIGHT,
  PRINT_WIDTH,
  kernClass,
  linesToKeep,
  printedPage,
  shareColumns,
  toLayoutUnit
} from './paper-print.mjs'

const PAGINATE_SLICE_MS = 10
const MAX_PAGES = 250
// A wide table is made at most this much smaller to fit its column. Past
// that its cells wrap as well.
const MIN_TABLE_ZOOM = 0.5
// Math and code read wrong in halves, so a page break never goes inside them.
const WHOLE_INLINE = '.katex, .katex-display, code, kbd, samp'
// A picture moves with the caption written under it.
const PICTURES = 'img, picture, video, iframe, object, embed'
let runToken = 0

function isHeading (node) {
  return node?.nodeType === Node.ELEMENT_NODE && /^H[1-6]$/.test(node.tagName)
}

function isContent (node) {
  return node.nodeType !== Node.TEXT_NODE || node.textContent.trim().length > 0
}

// Line breaks are handled as nodes. Splitting a paragraph's HTML on "<br>"
// cut through attributes on WebKit versions that leave "<" in them unescaped,
// and turned a link title in a note into live markup.
function collapseBreaks (node) {
  if (node?.nodeType !== Node.ELEMENT_NODE) return
  const paragraphs = node.tagName === 'P' ? [node] : []
  node.querySelectorAll('p').forEach((paragraph) => paragraphs.push(paragraph))
  paragraphs.forEach((paragraph) => {
    paragraph.querySelectorAll('br').forEach((br) => {
      const next = br.nextSibling
      if (next?.nodeType === Node.TEXT_NODE) next.textContent = next.textContent.replace(/^\s+/, '')
      br.replaceWith(' ')
    })
    paragraph.normalize()
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      text.textContent = text.textContent.replace(/[ \t]{2,}/g, ' ')
    }
    trimEdges(Array.from(paragraph.childNodes))
  })
}

// Leading and trailing whitespace, taken off the text at either end.
function trimEdges (nodes) {
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  if (first?.nodeType === Node.TEXT_NODE) first.textContent = first.textContent.replace(/^\s+/, '')
  if (last?.nodeType === Node.TEXT_NODE) last.textContent = last.textContent.replace(/\s+$/, '')
  return nodes.filter((node) => node.nodeType !== Node.TEXT_NODE || node.textContent)
}

// A paragraph's children, cut into lines at each <br>.
function splitLines (paragraph) {
  const lines = [[]]
  Array.from(paragraph.childNodes).forEach((child) => {
    if (child.nodeType === Node.ELEMENT_NODE && child.tagName === 'BR') lines.push([])
    else lines[lines.length - 1].push(child)
  })
  return lines
    .map(trimEdges)
    .filter((line) => line.some((child) => child.nodeType === Node.ELEMENT_NODE || child.textContent.trim()))
}

function buildAuthors (nodes) {
  const rows = []
  let count = 0
  nodes.filter(isContent).forEach((node) => {
    const parts = node?.tagName === 'P' ? splitLines(node) : null
    if (parts?.length) {
      rows.push(parts)
      count = Math.max(count, parts.length)
    } else if (node.textContent?.trim()) {
      rows.push([[document.createTextNode(node.textContent.trim())]])
      count = Math.max(count, 1)
    }
  })
  if (count === 0) return null

  const authors = document.createElement('div')
  authors.className = 'ieee-authors'
  const grid = document.createElement('div')
  grid.className = 'ieee-authors-grid'
  if (count <= 4) grid.classList.add(`ieee-authors-grid--${count}`)
  const columns = Array.from({ length: count }, () => {
    const column = document.createElement('div')
    column.className = 'ieee-author-col'
    return column
  })
  rows.forEach((parts) => parts.forEach((part, index) => {
    const paragraph = document.createElement('p')
    paragraph.append(...part)
    columns[index].appendChild(paragraph)
  }))
  columns.filter((column) => column.childElementCount).forEach((column) => grid.appendChild(column))
  authors.appendChild(grid)
  return authors
}

function processFigures (container) {
  Array.from(container.querySelectorAll('p > img:only-child')).forEach((image) => {
    const paragraph = image.parentElement
    const alt = image.getAttribute('alt')
    if (!paragraph || paragraph.childNodes.length !== 1 || !alt) return
    const figure = document.createElement('figure')
    figure.appendChild(image.cloneNode(true))
    const caption = document.createElement('figcaption')
    caption.className = 'ieee-figure-caption'
    caption.textContent = alt
    figure.appendChild(caption)
    paragraph.replaceWith(figure)
  })

  Array.from(container.querySelectorAll('pre')).forEach((pre) => {
    const paragraph = pre.nextElementSibling
    const emphasis = paragraph?.querySelector('em')
    if (!emphasis || paragraph.childElementCount !== 1 || paragraph.textContent.trim() !== emphasis.textContent.trim()) return
    const figure = document.createElement('figure')
    pre.replaceWith(figure)
    figure.appendChild(pre)
    const caption = document.createElement('figcaption')
    caption.className = 'ieee-figure-caption'
    caption.textContent = emphasis.textContent
    figure.appendChild(caption)
    paragraph.remove()
  })
}

function processReferences (container) {
  const references = new Map()
  Array.from(container.querySelectorAll('a')).forEach((link) => {
    const href = link.getAttribute('href') || ''
    const text = link.textContent.trim()
    if (!/^https?:\/\//i.test(href) || /^\[\d+\]$/.test(text)) return
    if (text === href || text === href.replace(/\/$/, '')) return
    if (!references.has(href)) references.set(href, references.size + 1)
    const number = references.get(href)
    const citation = document.createElement('sup')
    citation.innerHTML = `<a href="#ieee-ref-${number}">[${number}]</a>`
    link.after(citation)
  })
  if (!references.size) return

  // A block of its own, as on a computer, whose heading a paper prints the
  // size of a section's.
  const section = document.createElement('div')
  section.innerHTML = '<h2>References</h2>'
  const list = document.createElement('ol')
  list.className = 'ieee-reference-list'
  references.forEach((number, href) => {
    const item = document.createElement('li')
    item.id = `ieee-ref-${number}`
    item.appendChild(document.createTextNode(`[${number}] `))
    const link = document.createElement('a')
    link.href = href
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = href
    item.appendChild(link)
    list.appendChild(item)
  })
  section.appendChild(list)
  container.appendChild(section)
}

function buildLayout (html) {
  const host = document.createElement('div')
  host.innerHTML = html || ''
  processFigures(host)
  processReferences(host)
  const nodes = Array.from(host.childNodes)
  const titleIndex = nodes.findIndex(isHeading)
  const layout = document.createElement('div')
  layout.className = 'ieee-paper-layout'
  const columns = document.createElement('section')
  columns.className = 'ieee-columns'

  if (titleIndex === -1) {
    nodes.forEach((node) => columns.appendChild(node))
    layout.appendChild(columns)
    return layout
  }

  const abstractIndex = nodes.findIndex((node, index) => (
    index > titleIndex && isHeading(node) && node.textContent.trim().toLowerCase() === 'abstract'
  ))
  const nextHeading = abstractIndex === -1
    ? -1
    : nodes.findIndex((node, index) => index > abstractIndex && isHeading(node))
  const frontmatter = document.createElement('section')
  frontmatter.className = 'ieee-frontmatter'
  const title = nodes[titleIndex]
  title.classList.add('ieee-title')
  frontmatter.appendChild(title)
  const authors = buildAuthors(nodes.slice(titleIndex + 1, abstractIndex === -1 ? titleIndex + 1 : abstractIndex))
  if (authors) frontmatter.appendChild(authors)
  layout.appendChild(frontmatter)

  if (abstractIndex !== -1) {
    const abstract = document.createElement('section')
    abstract.className = 'ieee-abstract-block'
    const heading = nodes[abstractIndex]
    heading.classList.add('ieee-abstract-heading')
    abstract.appendChild(heading)
    nodes.slice(abstractIndex + 1, nextHeading === -1 ? nodes.length : nextHeading).forEach((node) => {
      collapseBreaks(node)
      abstract.appendChild(node)
    })
    columns.appendChild(abstract)
  }

  const remainderStart = abstractIndex === -1 ? titleIndex + 1 : (nextHeading === -1 ? nodes.length : nextHeading)
  ;[...nodes.slice(0, titleIndex), ...nodes.slice(remainderStart)].forEach((node) => {
    collapseBreaks(node)
    columns.appendChild(node)
  })
  layout.appendChild(columns)
  return layout
}

// A page on screen, and the box its text goes into, with CSS columns.
function createPage (frontmatter = null) {
  const page = document.createElement('section')
  page.className = 'ieee-preview-page'
  if (frontmatter) page.classList.add('ieee-preview-page--first')
  const inner = document.createElement('div')
  inner.className = 'ieee-preview-page-inner'
  page.appendChild(inner)
  if (frontmatter) inner.appendChild(frontmatter)
  const columns = document.createElement('section')
  columns.className = 'ieee-columns ieee-preview-columns'
  inner.appendChild(columns)
  return { page, inner, boxes: [columns] }
}

// The width of one column of a box, a CSS column box's column or the box
// itself, as getBoundingClientRect measures it: on screen the page is scaled.
function columnWidth (box) {
  const style = window.getComputedStyle(box)
  const count = parseInt(style.columnCount, 10) || 1
  const gap = count > 1 ? parseFloat(style.columnGap) || 0 : 0
  const scale = box.clientWidth > 0 ? box.getBoundingClientRect().width / box.clientWidth : 1
  return (box.clientWidth - gap * (count - 1)) / count * scale
}

// A table wider than its column is made smaller until it fits, as a paper
// prints a wide table. It was cut off at the column's edge on the screen.
function fitTables (node, box) {
  if (node?.nodeType !== Node.ELEMENT_NODE) return
  const tables = node.tagName === 'TABLE' ? [node] : Array.from(node.querySelectorAll('table'))
  if (!tables.length) return
  const width = columnWidth(box)
  tables.forEach((table) => {
    table.style.removeProperty('zoom')
    table.classList.remove('ieee-table-wrap')
    const natural = table.getBoundingClientRect().width
    if (!(natural > width + 1)) return
    table.style.zoom = Math.max(MIN_TABLE_ZOOM, width / natural).toFixed(3)
    if (table.getBoundingClientRect().width > width + 1) table.classList.add('ieee-table-wrap')
  })
}

function hasOverflow (inner, columns, node) {
  const boundary = columns.getBoundingClientRect()
  const probe = document.createElement('span')
  probe.style.cssText = 'display:inline-block;width:0;height:0;margin:0;padding:0;border:0;line-height:0;font-size:0'
  probe.textContent = '\u200b'
  columns.appendChild(probe)
  const probeRect = probe.getBoundingClientRect()
  const geometryOverflow = node?.nodeType === Node.ELEMENT_NODE && Array.from(node.getClientRects()).some((rect) => (
    rect.bottom > boundary.bottom + 0.5 || rect.right > boundary.right + 0.5
  ))
  const overflow = inner.scrollHeight - inner.clientHeight > 1 ||
    columns.scrollHeight - columns.clientHeight > 1 ||
    columns.scrollWidth - columns.clientWidth > 1 ||
    probeRect.bottom > boundary.bottom + 0.5 || probeRect.right > boundary.right + 0.5 || geometryOverflow
  probe.remove()
  return overflow
}

// Where a paragraph can break between pages on screen: each run of spaces
// outside math and code, with text before and after it.
function paragraphBreaks (paragraph) {
  const text = paragraph.textContent || ''
  const firstText = text.search(/\S/)
  const lastText = text.search(/\S\s*$/)
  if (firstText < 0) return []

  const breaks = []
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
  let offset = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest(WHOLE_INLINE)) {
      for (const space of node.data.matchAll(/[ \t\n\r\f]+/g)) {
        const start = offset + space.index
        const end = start + space[0].length
        if (start > firstText && end <= lastText) {
          breaks.push({ node, start: space.index, end: space.index + space[0].length })
        }
      }
    }
    offset += node.data.length
  }
  return breaks
}

// The paragraph between two places, with its links, bold, math and the rest
// as they were. from and to are { container, offset }, or null for its start
// and end.
function paragraphPart (paragraph, from, to) {
  const range = document.createRange()
  if (from) range.setStart(from.container, from.offset)
  else range.setStart(paragraph, 0)
  if (to) range.setEnd(to.container, to.offset)
  else range.setEnd(paragraph, paragraph.childNodes.length)
  const part = paragraph.cloneNode(false)
  part.appendChild(range.cloneContents())
  return part
}

// The preview's split: as many words as fit. A picture stays with its caption.
function splitParagraph (inner, columns, paragraph) {
  if (paragraph?.nodeType !== Node.ELEMENT_NODE || paragraph.tagName !== 'P') return null
  if (paragraph.querySelector(PICTURES)) return null
  const breaks = paragraphBreaks(paragraph)
  if (breaks.length === 0) return null
  const before = (space) => ({ container: space.node, offset: space.start })
  const after = (space) => ({ container: space.node, offset: space.end })
  let low = 0
  let high = breaks.length - 1
  let best = -1
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const probe = paragraphPart(paragraph, null, before(breaks[middle]))
    columns.appendChild(probe)
    const fits = !hasOverflow(inner, columns, probe)
    probe.remove()
    if (fits) {
      best = middle
      low = middle + 1
    } else high = middle - 1
  }
  if (best < 0) return null
  return {
    fit: paragraphPart(paragraph, null, before(breaks[best])),
    remaining: paragraphPart(paragraph, after(breaks[best]), null)
  }
}

function yieldToEventLoop () {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      resolve()
    }
    channel.port2.postMessage(0)
  })
}

async function paginate (token, layout, stack) {
  const frontmatter = layout.querySelector(':scope > .ieee-frontmatter')
  const source = layout.querySelector(':scope > .ieee-columns')
  if (!source) return false
  let current = createPage(frontmatter?.cloneNode(true) || null)
  stack.appendChild(current.page)
  let sliceStartedAt = performance.now()

  for (const block of Array.from(source.childNodes).filter(isContent)) {
    let node = block.cloneNode(true)
    while (node) {
      if (token !== runToken) return false
      if (performance.now() - sliceStartedAt > PAGINATE_SLICE_MS) {
        await yieldToEventLoop()
        sliceStartedAt = performance.now()
      }
      const target = current.boxes[0]
      target.appendChild(node)
      fitTables(node, target)
      if (!hasOverflow(current.inner, target, node)) {
        node = null
        break
      }
      target.removeChild(node)
      const split = splitParagraph(current.inner, target, node)
      if (split) {
        target.appendChild(split.fit)
        node = split.remaining
      } else if (!target.childNodes.length) {
        target.appendChild(node)
        node = null
        break
      }
      if (stack.childElementCount >= MAX_PAGES) return false
      current = createPage(null)
      stack.appendChild(current.page)
    }
  }
  return true
}

// Export PDF prints a paper the way PeerSky Desktop prints it (p2pmd's
// pdf-export-ipc.js, with Chromium; the rules are in paper-print.mjs), so a
// paper has the same pages on a phone and on a computer: A4, Times at 10pt,
// two columns .25in apart, the page number and "Made by p2pmd" at the foot.
// Each page's columns are boxes of their own: WebKit, which prints the PDF on
// an iPhone, puts all of a CSS column box's text in its first column.
const PRINT_IMAGE_WAIT_MS = 15000
// A part is moved to the next column whole when it fits there, at any depth
// or only as one of the paper's own blocks.
const PRINT_KEEP_WHOLE = 'figure, table, pre, blockquote, p.katex-block, .ieee-abstract-block'
const PRINT_KEEP_WHOLE_TOP = 'ul, ol'
// The pages are laid out three times as big and printed a third the size
// (the paper's styles in scientific.mjs are in step). WebKit gives each line
// a whole number of px, and a 15.33px line of text came out at 15: about a
// line more in every column than on a computer.
const PRINT_SCALE = 3
// A column's width is cut down to a 64th of a px, as Chromium cuts it, so the
// lines in it break at the same words.
const PRINT_EDGE = PRINT_SCALE / 64

// A printed page: the title on the first, then two columns, each a box of its
// own. span is a heading that opens the paper's columns, which goes across
// both as on a computer.
function printPage (state, frontmatter, span = null) {
  const page = document.createElement('section')
  page.className = 'ieee-preview-page'
  if (state.stack.childElementCount === 0) page.classList.add('ieee-preview-page--first')
  const inner = document.createElement('div')
  inner.className = 'ieee-preview-page-inner'
  page.appendChild(inner)
  if (frontmatter) inner.appendChild(frontmatter)
  const columns = document.createElement('section')
  columns.className = 'ieee-columns ieee-preview-columns'
  inner.appendChild(columns)
  if (span) {
    span.classList.add('ieee-print-span')
    columns.appendChild(span)
  }
  const row = document.createElement('div')
  row.className = 'ieee-print-row'
  columns.appendChild(row)
  const boxes = [0, 1].map(() => {
    const box = document.createElement('div')
    box.className = 'ieee-preview-column'
    row.appendChild(box)
    return box
  })
  page.appendChild(printFooter(state.stack.childElementCount + 1))
  state.stack.appendChild(page)
  // The columns take what is left of the page under the title.
  const top = boxes[0].getBoundingClientRect().top - inner.getBoundingClientRect().top
  const height = Math.max(0, state.height * PRINT_SCALE - top)
  const width = toLayoutUnit((state.width - PRINT_COLUMN_GAP) / 2) * PRINT_SCALE
  boxes.forEach((box) => {
    box.style.width = `${width}px`
    box.style.height = `${height}px`
  })
  state.page = { page, inner, boxes }
  state.box = 0
}

function printFooter (number) {
  const footer = document.createElement('div')
  footer.className = 'ieee-print-footer'
  footer.appendChild(document.createElement('div'))
  const pageNumber = document.createElement('div')
  pageNumber.className = 'ieee-print-page-number'
  pageNumber.textContent = String(number)
  footer.appendChild(pageNumber)
  const madeBy = document.createElement('div')
  madeBy.className = 'ieee-print-made-by'
  madeBy.appendChild(document.createTextNode('Made by '))
  const link = document.createElement('a')
  link.href = 'https://github.com/p2plabsxyz/p2pmd'
  link.textContent = 'p2pmd'
  madeBy.appendChild(link)
  footer.appendChild(madeBy)
  return footer
}

function bottomOf (node) {
  if (node.nodeType === Node.ELEMENT_NODE) return node.getBoundingClientRect().bottom
  const range = document.createRange()
  range.selectNodeContents(node)
  return range.getBoundingClientRect().bottom
}

function isBlockLevel (element) {
  const display = window.getComputedStyle(element).display
  return !display.startsWith('inline') && display !== 'contents' && display !== 'none'
}

// Whether a part holds blocks of its own (a list item with a second
// paragraph, say) or only text, read from its tags: it is not on a page yet.
const BLOCKS = 'p, div, section, ul, ol, li, table, pre, blockquote, figure, h1, h2, h3, h4, h5, h6, hr'
function holdsBlocks (node) {
  return Array.from(node.children).some((child) => child.matches(BLOCKS))
}

// A margin at the top of a column after a break is dropped, with every margin
// that runs into it, as Chromium drops it.
function dropTopMargins (node) {
  let element = node?.nodeType === Node.ELEMENT_NODE ? node : null
  while (element) {
    element.style.marginTop = '0px'
    const style = window.getComputedStyle(element)
    if (parseFloat(style.borderTopWidth) > 0 || parseFloat(style.paddingTop) > 0) return
    let next = null
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (child.data.trim()) break
        continue
      }
      if (child.nodeType === Node.ELEMENT_NODE) {
        if (isBlockLevel(child)) next = child
        break
      }
    }
    element = next
  }
}

function keepsWhole (node, topLevel) {
  if (node.nodeType !== Node.ELEMENT_NODE) return true
  return node.matches(PRINT_KEEP_WHOLE) || (topLevel && node.matches(PRINT_KEEP_WHOLE_TOP))
}

// Whether a place in a paragraph is inside math or code. A place at the very
// start of an inline element counts as before it.
function placeBefore (root, container, offset) {
  while (container !== root) {
    let leading = container.nodeType === Node.TEXT_NODE ? !container.data.slice(0, offset).trim() : true
    for (let index = 0; leading && index < offset && index < container.childNodes.length; index++) {
      const child = container.childNodes[index]
      if (child.nodeType === Node.TEXT_NODE ? child.data.trim() : !child.matches?.('.katex-mathml')) leading = false
    }
    if (!leading) break
    offset = Array.prototype.indexOf.call(container.parentNode.childNodes, container)
    container = container.parentNode
  }
  const element = container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement
  const whole = element?.closest(WHOLE_INLINE)
  return { container, offset, allowed: !whole || !root.contains(whole) || whole === root }
}

// Where each line of a laid out paragraph starts, from its second line on:
// the first letter that is further down and back at the start of the line.
function lineStarts (paragraph) {
  const style = window.getComputedStyle(paragraph)
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2 || 16
  const rtl = style.direction === 'rtl'
  const starts = []
  const range = document.createRange()
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
  let previous = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('.katex-mathml')) continue
    const text = node.data
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index)
      const width = code >= 0xd800 && code <= 0xdbff && index + 1 < text.length ? 2 : 1
      if (/\s|[\u200b-\u200d\ufeff]/.test(text[index])) continue
      range.setStart(node, index)
      range.setEnd(node, index + width)
      const rect = range.getClientRects()[0]
      if (width === 2) index += 1
      if (!rect) continue
      if (previous && rect.top > previous.top + lineHeight * 0.3 &&
        (rtl ? rect.left > previous.left + 0.5 : rect.left < previous.left - 0.5)) {
        starts.push(placeBefore(paragraph, node, width === 2 ? index - 1 : index))
      }
      previous = rect
    }
  }
  return starts
}

// A paragraph split between lines: as many as fit, keeping two on each side
// of the break, and never a break inside math or code. On screen the split
// went at words and could leave one line alone.
function splitAtLines (parent, node, limit, first) {
  parent.appendChild(node)
  const starts = lineStarts(node)
  parent.removeChild(node)
  if (!starts.length) return null
  const lines = starts.length + 1
  const before = (count) => paragraphPart(node, null, starts[count - 1])
  let low = 1
  let high = starts.length
  let best = 0
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const probe = before(middle)
    parent.appendChild(probe)
    const fits = bottomOf(probe) <= limit + PRINT_EDGE
    probe.remove()
    if (fits) {
      best = middle
      low = middle + 1
    } else high = middle - 1
  }
  let count = linesToKeep({ fits: best, lines, first })
  while (count > 0 && !starts[count - 1].allowed) count -= 1
  if (count < 1) return null
  const fit = before(count)
  if (fit.tagName === 'P') fit.classList.add('ieee-print-split')
  return { fit, rest: paragraphPart(node, starts[count - 1], null) }
}

// A list, the abstract or another block of blocks, split between its parts.
function splitChildren (parent, node, limit, first) {
  const fit = node.cloneNode(false)
  parent.appendChild(fit)
  const children = Array.from(node.childNodes).filter(isContent)
  let rest = null
  let continued = false
  for (let index = 0; index < children.length; index++) {
    const child = children[index].cloneNode(true)
    fit.appendChild(child)
    if (bottomOf(child) <= limit + PRINT_EDGE) continue
    fit.removeChild(child)
    const part = splitPart(fit, child, limit, first && index === 0, false)
    rest = node.cloneNode(false)
    if (part) {
      fit.appendChild(part.fit)
      rest.appendChild(part.rest)
      continued = true
    } else if (index === 0) {
      fit.remove()
      return null
    } else rest.appendChild(child)
    children.slice(index + 1).forEach((next) => rest.appendChild(next.cloneNode(true)))
    break
  }
  fit.remove()
  if (!rest) return null
  if (node.tagName === 'OL' || node.tagName === 'UL') continueList(node, fit, rest, continued)
  return { fit, rest }
}

// A list split inside an item goes on with that item, unmarked, and counts on.
function continueList (list, fit, rest, continued) {
  if (continued && rest.firstElementChild) rest.firstElementChild.style.listStyleType = 'none'
  if (list.tagName !== 'OL') return
  const start = parseInt(list.getAttribute('start') || '1', 10) || 1
  const done = fit.querySelectorAll(':scope > li').length - (continued ? 1 : 0)
  rest.setAttribute('start', String(start + done))
}

// A table's columns as Chromium shares a column's width among them: each
// gets its narrowest, and what is left goes to each as far as it has more
// to show, up to its widest. WebKit shares it out its own way, and a table
// had other rows wrap on an iPhone. Set on the table, which is on a page.
function fixTableColumns (table) {
  if (table.dataset.ieeeColumns) return
  table.dataset.ieeeColumns = 'fixed'
  const first = table.rows[0]
  if (!first || Array.from(table.rows).some((row) => Array.from(row.cells).some((cell) => cell.colSpan > 1 || cell.rowSpan > 1))) return
  const widths = () => Array.from(first.cells).map((cell) => cell.getBoundingClientRect().width)
  const sum = (list) => list.reduce((total, width) => total + width, 0)
  const target = sum(widths())
  table.style.maxWidth = 'none'
  table.style.width = 'max-content'
  const most = widths()
  table.style.width = 'min-content'
  const least = widths()
  table.style.removeProperty('width')
  table.style.removeProperty('max-width')
  const low = sum(least)
  const columns = shareColumns(target, least, most)
  const group = document.createElement('colgroup')
  columns.forEach((width) => {
    const col = document.createElement('col')
    col.style.width = `${width}px`
    group.appendChild(col)
  })
  table.insertBefore(group, table.firstChild)
  table.style.tableLayout = 'fixed'
  if (target < low) table.style.width = `${low}px`
  // A column's width holds its padding and borders differently in each
  // browser: what each came out at is put right once.
  widths().forEach((width, index) => {
    group.children[index].style.width = `${2 * columns[index] - width}px`
  })
}

// A table split between rows, its heading again at the top of the next part.
function splitTable (parent, table, limit) {
  const head = table.tHead
  const rows = Array.from(table.tBodies).flatMap((body) => Array.from(body.rows))
  if (rows.length < 2) return null
  const columns = table.querySelector(':scope > colgroup')
  const shell = () => {
    const copy = table.cloneNode(false)
    if (columns) copy.appendChild(columns.cloneNode(true))
    if (head) copy.appendChild(head.cloneNode(true))
    const body = document.createElement('tbody')
    copy.appendChild(body)
    return { copy, body }
  }
  const fit = shell()
  parent.appendChild(fit.copy)
  let count = 0
  for (const row of rows) {
    const copy = row.cloneNode(true)
    fit.body.appendChild(copy)
    if (fit.copy.getBoundingClientRect().bottom > limit + PRINT_EDGE) {
      copy.remove()
      break
    }
    count += 1
  }
  fit.copy.remove()
  if (count === 0 || count === rows.length) return null
  const rest = shell()
  rows.slice(count).forEach((row) => rest.body.appendChild(row.cloneNode(true)))
  return { fit: fit.copy, rest: rest.copy }
}

// Code too long for a column, split between its lines.
function splitCode (parent, pre, limit) {
  const code = pre.querySelector(':scope > code')
  const holder = code || pre
  if (holder.children.length) return null
  const lines = holder.textContent.split('\n')
  if (lines.length < 2) return null
  const part = (from, to) => {
    const copy = pre.cloneNode(true)
    ;(code ? copy.querySelector(':scope > code') : copy).textContent = lines.slice(from, to).join('\n')
    return copy
  }
  let count = 0
  for (let index = 1; index < lines.length; index++) {
    const probe = part(0, index)
    parent.appendChild(probe)
    const fits = bottomOf(probe) <= limit + PRINT_EDGE
    probe.remove()
    if (!fits) break
    count = index
  }
  if (count < 1) return null
  return { fit: part(0, count), rest: part(count, lines.length) }
}

// Splits a part that does not fit above limit, or null when it moves on whole.
// first: nothing is above it in its column.
function splitPart (parent, node, limit, first, topLevel) {
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  if (keepsWhole(node, topLevel) && !first) return null
  if (node.matches('p.katex-block, figure, img, hr')) return null
  if (node.tagName === 'TABLE') return splitTable(parent, node, limit)
  if (node.tagName === 'PRE') return splitCode(parent, node, limit)
  if (node.tagName === 'P' || /^H[1-6]$/.test(node.tagName) || !holdsBlocks(node)) {
    // A picture stays on the page of the caption under it.
    if (node.querySelector(PICTURES)) return null
    return splitAtLines(parent, node, limit, first)
  }
  return splitChildren(parent, node, limit, first)
}

function waitForImage (image) {
  if (image.complete) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, PRINT_IMAGE_WAIT_MS)
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    image.addEventListener('load', done, { once: true })
    image.addEventListener('error', done, { once: true })
  })
}

// Chromium kerns a space with the capital after it in Times (a space before
// an A is half a px narrower at 10pt); WebKit shapes each word on its own. The
// space goes in a span of its own, which a span's letter spacing narrows by
// as much, so both lay the line out as a computer prints it. Code and math
// keep their spaces.
function kernSpaces (layout) {
  const walker = document.createTreeWalker(layout, NodeFilter.SHOW_TEXT)
  const nodes = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest('code, pre, kbd, samp, .katex') && KERNED_SPACE.test(node.data)) nodes.push(node)
    KERNED_SPACE.lastIndex = 0
  }
  nodes.forEach((node) => {
    const parts = document.createDocumentFragment()
    let from = 0
    for (const match of node.data.matchAll(KERNED_SPACE)) {
      parts.appendChild(document.createTextNode(node.data.slice(from, match.index)))
      const space = document.createElement('span')
      space.className = kernClass(node.data[match.index + 1])
      space.textContent = ' '
      parts.appendChild(space)
      from = match.index + 1
    }
    parts.appendChild(document.createTextNode(node.data.slice(from)))
    node.replaceWith(parts)
  })
}

// Pictures and the math fonts are in before anything is measured, and each
// picture keeps its size, three times over as the pages are, wherever it is
// copied to. A chart narrower than its column came out a third of its size.
async function preparePrint (layout, staging) {
  const images = Array.from(layout.querySelectorAll('img'))
  kernSpaces(layout)
  staging.appendChild(layout)
  await Promise.all(images.map(waitForImage))
  images.forEach((image) => {
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      image.setAttribute('width', String(image.naturalWidth * PRINT_SCALE))
      image.setAttribute('height', String(image.naturalHeight * PRINT_SCALE))
    }
  })
  // Reading a size lays the paper out, which asks for the fonts it uses.
  layout.getBoundingClientRect()
  await document.fonts?.ready
  layout.remove()
}

async function paginatePrint (token, layout, stack, width, height) {
  const frontmatter = layout.querySelector(':scope > .ieee-frontmatter')
  const source = layout.querySelector(':scope > .ieee-columns')
  if (!source) return false
  stack.replaceChildren()
  stack.style.setProperty('--ieee-print-width', `${width * PRINT_SCALE}px`)
  stack.style.setProperty('--ieee-print-height', `${height * PRINT_SCALE}px`)
  const state = { stack, width, height, page: null, box: 0 }
  const queue = Array.from(source.childNodes).filter(isContent).map((node) => node.cloneNode(true))
  printPage(state, frontmatter?.cloneNode(true) || null, isHeading(queue[0]) ? queue.shift() : null)
  let atStart = true
  let sliceStartedAt = performance.now()

  const nextBox = () => {
    if (state.box === 0) {
      state.box = 1
      return true
    }
    if (stack.childElementCount >= MAX_PAGES) return false
    printPage(state, null)
    return true
  }

  while (queue.length) {
    if (token !== runToken) return false
    if (performance.now() - sliceStartedAt > PAGINATE_SLICE_MS) {
      await yieldToEventLoop()
      sliceStartedAt = performance.now()
    }
    const node = queue.shift()
    const box = state.page.boxes[state.box]
    const limit = box.getBoundingClientRect().bottom
    const first = !box.firstChild
    box.appendChild(node)
    if (node.nodeType === Node.ELEMENT_NODE) {
      ;(node.tagName === 'TABLE' ? [node] : Array.from(node.querySelectorAll('table'))).forEach(fixTableColumns)
    }
    if (first && !atStart) dropTopMargins(node)
    if (bottomOf(node) <= limit + PRINT_EDGE) {
      atStart = false
      continue
    }
    box.removeChild(node)
    const split = splitPart(box, node, limit, first, true)
    if (split) {
      box.appendChild(split.fit)
      queue.unshift(split.rest)
    } else if (first) {
      // Too tall for any column: it is cut off at the foot, as on a computer.
      box.appendChild(node)
    } else queue.unshift(node)
    atStart = false
    if (!nextBox()) return false
  }
  return true
}

// How far right anything on the pages reaches, the text box's own width when
// nothing is wider. A part wider than its column, a long link say, counts as
// if it were in the second column: which column it lands in turns on how a
// few lines before it break, which can differ between a phone and a computer
// by a word. Math keeps a hidden copy of itself for screen readers in a box of
// one px, which reaches nowhere.
function printReach (stack, width) {
  const column = toLayoutUnit((width - PRINT_COLUMN_GAP) / 2)
  let reach = width
  const range = document.createRange()
  stack.querySelectorAll('.ieee-preview-column').forEach((box) => {
    if (box.scrollWidth <= box.clientWidth) return
    const left = box.getBoundingClientRect().left
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node.nodeType === Node.ELEMENT_NODE && node.matches('.katex-mathml')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT
    })
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let rect
      if (node.nodeType === Node.TEXT_NODE) {
        range.selectNodeContents(node)
        rect = range.getBoundingClientRect()
      } else rect = node.getBoundingClientRect()
      const right = (rect.right - left) / PRINT_SCALE
      if ((rect.width > 0 || rect.height > 0) && right > column) {
        reach = Math.max(reach, column + PRINT_COLUMN_GAP + right)
      }
    }
  })
  return reach
}

async function layOutPrint (token, layout, stack, staging) {
  await preparePrint(layout, staging)
  if (token !== runToken) return false
  stack.classList.add('ieee-print')
  if (!await paginatePrint(token, layout, stack, PRINT_WIDTH, PRINT_HEIGHT)) return false
  const page = printedPage(printReach(stack, PRINT_WIDTH))
  if (page.width !== PRINT_WIDTH && !await paginatePrint(token, layout, stack, page.width, page.height)) return false
  stack.style.setProperty('--ieee-print-scale', (page.scale / PRINT_SCALE).toFixed(6))
  stack.classList.add('ieee-print--done')
  return true
}

function fitPages (preview) {
  const pages = Array.from(preview.querySelectorAll('.ieee-preview-page'))
  if (!pages.length) return
  preview.style.removeProperty('--ieee-fit-scale')
  const style = window.getComputedStyle(preview)
  const available = preview.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
  const width = pages[0].offsetWidth || 794
  const scale = Math.max(0.25, Math.min(1, available / width * 0.985))
  preview.style.setProperty('--ieee-fit-scale', scale.toFixed(4))
  pages.forEach((page, index) => { page.style.marginBottom = index === pages.length - 1 ? '0px' : '10px' })
  preview.scrollLeft = 0
}

// options.print lays the paper out for Export PDF, as PeerSky Desktop prints
// it.
async function render (preview, html, options = {}) {
  const token = ++runToken
  const print = options.print === true
  preview.classList.add('p2pmd-ieee-preview')
  const stack = document.createElement('div')
  stack.className = 'ieee-page-stack'
  const staging = document.createElement('div')
  staging.style.cssText = 'height:0;overflow:hidden;visibility:hidden;pointer-events:none'
  staging.appendChild(stack)
  preview.appendChild(staging)
  const layout = buildLayout(html)
  const complete = print
    ? await layOutPrint(token, layout, stack, staging)
    : await paginate(token, layout, stack)
  // null when a newer layout took over, false when the paper is too long.
  if (token !== runToken) {
    staging.remove()
    return null
  }
  if (!complete) {
    staging.remove()
    return false
  }
  const scrollTop = preview.scrollTop
  staging.removeChild(stack)
  preview.replaceChildren(stack)
  if (print) return true
  // Sized to the screen before it is drawn, not a frame or two after.
  fitPages(preview)
  preview.scrollTop = scrollTop
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (token === runToken) fitPages(preview)
  }))
  return true
}

function clear (preview) {
  runToken += 1
  preview.classList.remove('p2pmd-ieee-preview')
  preview.style.removeProperty('--ieee-fit-scale')
}

window.P2pmdIeee = { clear, fitPages, render }
