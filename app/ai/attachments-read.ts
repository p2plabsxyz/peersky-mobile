import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'

import {
  MAX_ATTACHMENTS,
  MAX_FILE_TEXT,
  PICTURE_SIDE,
  cleanName,
  decodeText,
  extensionOf,
  fileKind,
  scaledSize
} from './attachments.mjs'
import { voiceNative } from './voice/voice-native'

// Reads files attached in AI Chat into what a model reads: pictures as
// JPEGs no larger than the desktop sends, and the text of text files, code
// and PDFs. The pickers' own copies are deleted once read. Nothing here
// leaves the phone: the chat sends what it reads to the model it uses.

export type Attachment = {
  id: string
  name: string
  kind: 'image' | 'text'
  text?: string
  cut?: boolean
  dataUrl?: string
  width?: number
  height?: number
  pages?: number
}

export type AttachmentProblem = { name: string, reason: 'too-big' | 'empty' | 'unsupported' | 'unreadable' | 'pdf-unsupported' | 'pdf-locked' | 'too-many' }

// Text files are read up to this size: far more than a model reads at once.
const MAX_TEXT_READ = 4 * 1024 * 1024
const HEAD_BYTES = 4096

let nextId = 0
function id () {
  nextId += 1
  return `att-${Date.now().toString(36)}-${nextId}`
}

function forget (uri: string) {
  try {
    const file = new File(uri)
    if (file.exists) file.delete()
  } catch {}
}

async function readPicture (uri: string, name: string, width?: number, height?: number): Promise<Attachment> {
  const size = width && height ? scaledSize(width, height, PICTURE_SIDE) : null
  let context = ImageManipulator.manipulate(uri)
  if (size && (size.width < (width || 0) || size.height < (height || 0))) context = context.resize(size)
  const rendered = await context.renderAsync()
  // Drawn again as a JPEG, on white where it was see-through: the models
  // read PNG and JPEG, not HEIC or WebP.
  let picture = await rendered.saveAsync({ base64: true, compress: 0.85, format: SaveFormat.JPEG })
  // A picture whose size the picker did not say is fitted once it is known.
  if (!size && Math.max(picture.width, picture.height) > PICTURE_SIDE) {
    const fitted = scaledSize(picture.width, picture.height, PICTURE_SIDE)
    const first = picture.uri
    picture = await (await ImageManipulator.manipulate(first).resize(fitted).renderAsync()).saveAsync({ base64: true, compress: 0.85, format: SaveFormat.JPEG })
    forget(first)
  }
  forget(picture.uri)
  if (!picture.base64) throw new Error('unreadable')
  return { id: id(), name: cleanName(name), kind: 'image', dataUrl: `data:image/jpeg;base64,${picture.base64}`, width: picture.width, height: picture.height }
}

function readHead (file: File) {
  const handle = file.open()
  try {
    return handle.readBytes(HEAD_BYTES)
  } finally {
    handle.close()
  }
}

async function readOne (asset: { uri: string, name: string, size?: number | null, mimeType?: string | null }): Promise<Attachment | AttachmentProblem> {
  const name = cleanName(asset.name)
  try {
    const file = new File(asset.uri)
    const size = Number(asset.size ?? file.size ?? 0)
    const head = readHead(file)
    const kind = fileKind({ name, type: asset.mimeType || '', size }, head)
    if (kind.kind === 'unsupported') return { name, reason: kind.reason === 'too-big' ? 'too-big' : kind.reason === 'empty' ? 'empty' : 'unsupported' }
    if (kind.kind === 'image') return await readPicture(asset.uri, name)
    if (kind.kind === 'pdf') {
      if (!voiceNative) return { name, reason: 'pdf-unsupported' }
      try {
        const pdf = await voiceNative.pdfText(asset.uri, MAX_FILE_TEXT + 1)
        const text = String(pdf.text || '')
        if (!text.trim()) return { name, reason: 'unreadable' }
        return { id: id(), name, kind: 'text', text: text.slice(0, MAX_FILE_TEXT), cut: text.length > MAX_FILE_TEXT, pages: pdf.pages }
      } catch (error) {
        const code = (error as { code?: string })?.code
        return { name, reason: code === 'ERR_PDF_LOCKED' ? 'pdf-locked' : code === 'ERR_PDF_UNSUPPORTED' ? 'pdf-unsupported' : 'unreadable' }
      }
    }
    const handle = file.open()
    let bytes: Uint8Array
    try {
      bytes = handle.readBytes(Math.min(size || MAX_TEXT_READ, MAX_TEXT_READ))
    } finally {
      handle.close()
    }
    const text = decodeText(bytes, { partial: size > MAX_TEXT_READ, known: true })
    if (text === null) return { name, reason: 'unsupported' }
    if (!text.trim()) return { name, reason: 'empty' }
    return { id: id(), name, kind: 'text', text: text.slice(0, MAX_FILE_TEXT), cut: text.length > MAX_FILE_TEXT || size > MAX_TEXT_READ }
  } catch {
    return { name, reason: 'unreadable' }
  } finally {
    forget(asset.uri)
  }
}

function sorted (results: Array<Attachment | AttachmentProblem>) {
  const items: Attachment[] = []
  const problems: AttachmentProblem[] = []
  for (const result of results) {
    if ('reason' in result) problems.push(result)
    else items.push(result)
  }
  return { items, problems }
}

/** Pictures from the photo library, through the system picker (no permission). */
export async function pickPictures (room: number) {
  if (room <= 0) return { items: [], problems: [{ name: '', reason: 'too-many' as const }] }
  const result = await ImagePicker.launchImageLibraryAsync({
    allowsMultipleSelection: true,
    selectionLimit: Math.min(room, MAX_ATTACHMENTS),
    mediaTypes: ['images'],
    quality: 1,
    exif: false
  })
  if (result.canceled || !result.assets?.length) return { items: [], problems: [] }
  return readPickedPictures(result.assets, room)
}

/** Pictures the photo picker handed back, read and fitted, its copies deleted. */
export async function readPickedPictures (assets: Array<{ uri: string, fileName?: string | null, width?: number, height?: number }>, room: number) {
  const out: Array<Attachment | AttachmentProblem> = []
  for (const asset of assets.slice(0, room)) {
    const name = asset.fileName || `photo.${extensionOf(asset.uri) || 'jpg'}`
    try {
      out.push(await readPicture(asset.uri, name, asset.width, asset.height))
    } catch {
      out.push({ name: cleanName(name), reason: 'unreadable' })
    } finally {
      forget(asset.uri)
    }
  }
  return sorted(out)
}

/** Files from the Files app: pictures, text, code and PDFs. */
export async function pickFiles (room: number) {
  if (room <= 0) return { items: [], problems: [{ name: '', reason: 'too-many' as const }] }
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true, type: '*/*' })
  if (result.canceled || !result.assets?.length) return { items: [], problems: [] }
  return readPickedFiles(result.assets, room)
}

/** Files the Files app handed back, read as the model reads them, its copies deleted. */
export async function readPickedFiles (assets: Array<{ uri: string, name: string, size?: number | null, mimeType?: string | null }>, room: number) {
  const out: Array<Attachment | AttachmentProblem> = []
  for (const [index, asset] of assets.entries()) {
    if (index >= room) {
      forget(asset.uri)
      out.push({ name: cleanName(asset.name), reason: 'too-many' })
      continue
    }
    out.push(await readOne(asset))
  }
  return sorted(out)
}
