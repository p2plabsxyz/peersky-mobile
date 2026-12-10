import { File, Paths } from 'expo-file-system'

import { RPC_AI_WEB } from '../../backend/rpc/commands.mjs'
import { shapeAILinkReads } from './ai-chat.mjs'
import type { AICallRpc } from './ai-types'
import { voiceNative } from './voice/voice-native'

// The links in a question, read on this phone before it is answered. The
// backend fetches them (backend/ai/links.mjs, RPC_AI_WEB op 'read'); a PDF
// it leaves in Documents/ai-links/ is read here with the phone's own PDF
// reader, then deleted. Nothing here goes to the network.

const LINKS_FOLDER = 'ai-links'
const MAX_PDF_TEXT = 24000

export type LinkPage = { url: string, title: string, text: string }
export type LinkProblem = { url: string, why: string }

async function pdfPage (file: string): Promise<{ text: string } | { why: string }> {
  const pdf = new File(Paths.document, LINKS_FOLDER, file)
  try {
    if (!voiceNative) return { why: 'pdf' }
    const read = await voiceNative.pdfText(pdf.uri, MAX_PDF_TEXT + 1)
    const text = String(read?.text || '').slice(0, MAX_PDF_TEXT)
    return text.trim() ? { text } : { why: 'pdf-scan' }
  } catch (error) {
    return { why: (error as { code?: string })?.code === 'ERR_PDF_LOCKED' ? 'pdf-locked' : 'pdf' }
  } finally {
    try {
      if (pdf.exists) pdf.delete()
    } catch {}
  }
}

/**
 * Reads the links in a question: { pages, unread }, in the order of the
 * links, or null when the backend could not read any (AI off, too many reads
 * at once).
 */
export async function readLinkPages (call: AICallRpc, question: string, locale: string) {
  const reply = await call(RPC_AI_WEB, { op: 'read', text: question.slice(0, 8000), locale })
  if (!reply?.ok) return null
  const pages: LinkPage[] = []
  const unread: LinkProblem[] = []
  for (const item of shapeAILinkReads(reply.pages) as Array<{ url: string, ok: boolean, kind?: string, title?: string, text?: string, file?: string, why?: string }>) {
    if (!item.ok) {
      unread.push({ url: item.url, why: item.why || '' })
      continue
    }
    if (item.kind === 'pdf' && item.file) {
      const read = await pdfPage(item.file)
      if ('text' in read) pages.push({ url: item.url, title: item.title || '', text: read.text })
      else unread.push({ url: item.url, why: read.why })
      continue
    }
    pages.push({ url: item.url, title: item.title || '', text: item.text || '' })
  }
  return { pages, unread }
}
