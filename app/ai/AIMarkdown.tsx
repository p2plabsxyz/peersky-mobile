import { memo, useMemo } from 'react'
import { Platform, ScrollView, StyleSheet, Text, type TextStyle, View } from 'react-native'

import { t } from '../i18n/i18n.mjs'
import { aiPrivateMapLink } from './ai-chat.mjs'
import { AI_TEXT_ROOM } from './text-room.mjs'
import { citationParts, parseBlocks, parseInline, sameMarkdownBlock, streamingMarkdown, tableColumnWidths } from './markdown.mjs'

// An answer's Markdown drawn as React Native text (markdown.mjs reads it):
// headings, lists, quotes, tables, code, bold, italic, strikethrough and
// links, and a web search's [n] as small numbered links to its sources.
// While the answer still comes, what the model opened and has not closed
// yet is closed for now, so no "**" or "[text](" ever shows.

type Source = { n: number, url: string, title: string }

export type MarkdownColors = {
  text: string
  muted: string
  accent: string
  accentSoft: string
  border: string
  code: string
}

type Block = any
type Inline = any

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' })

export const AIMarkdown = memo(function AIMarkdown ({
  text,
  streaming,
  colors,
  sources,
  textStyle,
  onOpenUrl
}: {
  text: string
  streaming: boolean
  colors: MarkdownColors
  sources: Source[]
  // How its paragraphs read where it is shown (voice mode's are larger and centered).
  textStyle?: TextStyle
  onOpenUrl: (url: string) => void
}) {
  const blocks = useMemo(() => parseBlocks(streaming ? streamingMarkdown(text) : text) as Block[], [text, streaming])
  const bySource = useMemo(() => new Map(sources.map((source) => [source.n, source])), [sources])
  const context = useMemo(() => ({ colors, bySource, onOpenUrl, textStyle }), [colors, bySource, onOpenUrl, textStyle])
  return <View style={styles.root}>{renderBlocks(blocks, context, 0)}</View>
})

type Context = {
  colors: MarkdownColors
  bySource: Map<number, Source>
  onOpenUrl: (url: string) => void
  textStyle?: TextStyle
}

function renderBlocks (blocks: Block[], context: Context, depth: number) {
  return blocks.map((block, index) => <BlockView key={index} block={block} context={context} depth={depth} />)
}

// Drawn again only when its block changed (sameMarkdownBlock): while an
// answer streams, that is the block the new words are in.
const BlockView = memo(function BlockView ({ block, context, depth }: { block: Block, context: Context, depth: number }) {
  const { colors } = context
  switch (block.type) {
    case 'heading':
      return (
        <Text selectable style={[styles.paragraph, styles.room, styles.heading, block.level <= 2 ? styles.headingLarge : null, { color: colors.text }]}>
          {renderInline(parseInline(block.text), context)}
        </Text>
      )
    case 'code':
      // In the chat's list, which takes a tap with the keyboard up. A scroll
      // view decides that for itself, so this one has to say it too.
      return (
        <ScrollView horizontal keyboardShouldPersistTaps='handled' style={[styles.codeBlock, { backgroundColor: colors.code, borderColor: colors.border }]}>
          <Text selectable style={[styles.codeText, styles.room, { color: colors.text }]}>{block.text}</Text>
        </ScrollView>
      )
    case 'math':
      return <Text selectable style={[styles.paragraph, styles.room, styles.math, { color: colors.text }]}>{block.text}</Text>
    case 'rule':
      return <View style={[styles.rule, { backgroundColor: colors.border }]} />
    case 'quote':
      return (
        <View style={[styles.quote, { borderLeftColor: colors.border }]}>
          {renderBlocks(block.children, context, depth + 1)}
        </View>
      )
    case 'list':
      return (
        <View style={styles.list}>
          {block.items.map((item: { task: boolean | null, children: Block[] }, index: number) => (
            <View key={index} style={styles.item}>
              <Text style={[styles.marker, styles.room, { color: colors.muted }]}>
                {item.task !== null ? (item.task ? '☑' : '☐') : block.ordered ? `${block.start + index}.` : depth % 2 === 0 ? '•' : '◦'}
              </Text>
              <View style={styles.itemBody}>{renderBlocks(item.children, context, depth + 1)}</View>
            </View>
          ))}
        </View>
      )
    case 'table': {
      // One width a column, so every row's cells line up under the head's.
      const widths = tableColumnWidths(block.head, block.rows) as number[]
      return (
        <ScrollView horizontal keyboardShouldPersistTaps='handled' style={styles.tableScroll}>
          <View style={[styles.table, { borderColor: colors.border }]}>
            {[block.head, ...block.rows].map((row: string[], rowIndex: number) => (
              <View key={rowIndex} style={[styles.tableRow, rowIndex > 0 ? { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth } : null]}>
                {row.map((cell, cellIndex) => (
                  <Text
                    key={cellIndex}
                    selectable
                    style={[
                      styles.cell,
                      rowIndex === 0 ? styles.headCell : null,
                      cellIndex > 0 ? { borderLeftColor: colors.border, borderLeftWidth: StyleSheet.hairlineWidth } : null,
                      { color: colors.text, width: widths[cellIndex], textAlign: block.align[cellIndex] === 'right' ? 'right' : block.align[cellIndex] === 'center' ? 'center' : 'left' }
                    ]}
                  >
                    {renderInline(parseInline(cell), context)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )
    }
    default:
      return (
        <Text selectable style={[styles.paragraph, styles.room, context.textStyle, { color: colors.text }]}>
          {renderInline(parseInline(block.text), context)}
        </Text>
      )
  }
}, (before, after) => before.context === after.context && before.depth === after.depth && sameMarkdownBlock(before.block, after.block))

// A link's words, as plain text.
function inlineText (nodes: Inline[]): string {
  return (nodes || []).map((node) => typeof node.text === 'string' ? node.text : inlineText(node.children || [])).join('')
}

function renderInline (nodes: Inline[], context: Context): any[] {
  const { colors, bySource, onOpenUrl } = context
  const out: any[] = []
  nodes.forEach((node, index) => {
    switch (node.type) {
      case 'strong':
        out.push(<Text key={index} style={styles.strong}>{renderInline(node.children, context)}</Text>)
        break
      case 'em':
        out.push(<Text key={index} style={styles.em}>{renderInline(node.children, context)}</Text>)
        break
      case 'del':
        out.push(<Text key={index} style={styles.del}>{renderInline(node.children, context)}</Text>)
        break
      case 'code':
        out.push(<Text key={index} style={[styles.inlineCode, { backgroundColor: colors.code }]}>{node.text}</Text>)
        break
      case 'math':
        out.push(<Text key={index} style={styles.math}>{node.text}</Text>)
        break
      case 'br':
        out.push('\n')
        break
      case 'link': {
        // A link to another maps service opens the place in DuckDuckGo
        // Maps, and says so where its words name a maps service.
        const label = inlineText(node.children)
        const maps = aiPrivateMapLink(node.href, label)
        out.push(
          <Text
            key={index}
            accessibilityRole='link'
            style={[styles.link, { color: colors.accent }]}
            onPress={() => onOpenUrl(maps ? maps.href : node.href)}
          >
            {maps && (/\bmaps?\b/i.test(label) || /^https?:/i.test(label)) ? 'DuckDuckGo Maps' : renderInline(node.children, context)}
          </Text>
        )
        break
      }
      default: {
        // A web search's [n]: a small number that opens its source.
        if (bySource.size === 0 || !node.text.includes('[')) {
          out.push(node.text)
          break
        }
        citationParts(node.text, (n: number) => bySource.has(n)).forEach((part: { text?: string, n?: number }, partIndex: number) => {
          if (part.n === undefined) {
            out.push(part.text)
            return
          }
          const source = bySource.get(part.n)
          if (!source) return
          out.push(
            <Text
              key={`${index}-${partIndex}`}
              accessibilityHint={t('Opens source {n}', { n: source.n })}
              accessibilityLabel={source.title}
              accessibilityRole='link'
              style={[styles.citation, { backgroundColor: colors.accentSoft, color: colors.accent }]}
              onPress={() => onOpenUrl(source.url)}
            >
              {` ${source.n} `}
            </Text>
          )
        })
      }
    }
  })
  return out
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  paragraph: { fontSize: 15, lineHeight: 21 },
  // Every text that is a box of its own has it, so no last line is lost
  // (text-room.mjs). The runs inside a text are not boxes.
  room: { paddingBottom: AI_TEXT_ROOM },
  heading: { fontSize: 16, fontWeight: '800', lineHeight: 22, marginTop: 2 },
  headingLarge: { fontSize: 18, lineHeight: 24 },
  strong: { fontWeight: '800' },
  em: { fontStyle: 'italic' },
  del: { textDecorationLine: 'line-through' },
  link: { fontWeight: '600', textDecorationLine: 'underline' },
  inlineCode: { fontFamily: MONO, fontSize: 13.5 },
  math: { fontFamily: MONO, fontSize: 14, fontStyle: 'italic' },
  citation: { fontSize: 11, fontWeight: '800', lineHeight: 21 },
  // As tall as its code: it scrolls sideways only, so a height limit would
  // cut the lines under it off with no way to reach them.
  codeBlock: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, flexGrow: 0, paddingHorizontal: 10, paddingVertical: 8 },
  codeText: { fontFamily: MONO, fontSize: 13, lineHeight: 19 },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  quote: { borderLeftWidth: 3, gap: 6, paddingLeft: 10 },
  list: { gap: 4 },
  item: { flexDirection: 'row', gap: 6 },
  marker: { fontSize: 15, lineHeight: 21, minWidth: 16, textAlign: 'right' },
  itemBody: { flex: 1, gap: 4 },
  tableScroll: { flexGrow: 0 },
  table: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  tableRow: { flexDirection: 'row' },
  cell: { fontSize: 14, lineHeight: 19, paddingBottom: 6 + AI_TEXT_ROOM, paddingHorizontal: 8, paddingTop: 6 },
  headCell: { fontWeight: '800' }
})
