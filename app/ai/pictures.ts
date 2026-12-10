import { Directory, File, Paths } from 'expo-file-system'

import { RPC_AI_MEDIA } from '../../backend/rpc/commands.mjs'
import { MEDIA_ALLOWED, MEDIA_BLOCKED, MEDIA_GRAPHIC } from '../media/media-moderation.mjs'
import { scanMedia } from '../media/NsfwScanner'
import { savePeerChatMedia } from '../peerchat/media-save'
import { t } from '../i18n/i18n.mjs'
import type { AICallRpc } from './ai-types'

// Pictures AI Chat asks one of the person's own desktops to make (the AI
// mesh's picture jobs, backend/ai/media.mjs). Each one goes through the
// phone's picture check before it is shown (the one PeerChat uses,
// app/media/NsfwScanner.tsx): an explicit or violent one, or one the check
// could not read, is never shown. A shown one stays in memory with its chat
// while the app runs, and is never written to the phone's storage, where it
// would be a plain file: only Save writes it, for the share sheet or the
// folder picked, and the copy goes once it is saved.

export type PictureStep = {
  phase: string
  step?: number
  steps?: number
  waiting?: boolean
  device: string
}

export type MadePicture = {
  uri: string
  width: number
  height: number
  model: string
  device: string
  ms: number
  prompt: string
}

export type PictureOutcome =
  | { kind: 'shown', picture: MadePicture }
  | { kind: 'refused', why: 'explicit' | 'graphic' | 'unchecked' }
  | { kind: 'none' }
  | { kind: 'stopped' }
  | { kind: 'failed', code: string }

const READ_WAIT_MS = 8000
// Where builds before kept the pictures they showed, in plain files.
export const OLD_PICTURES_FOLDER = 'ai-chat-pictures'
// The copy Save hands on, for as long as it takes.
export const SAVE_FOLDER = 'ai-picture-save'
// The share sheet's copy of a saved file (peerchat/media-save.ts).
const SHARE_FOLDER = 'peerchat-save'

/** Removes the pictures builds before kept in the app's cache. */
export function forgetPictureFiles () {
  for (const name of [OLD_PICTURES_FOLDER, SAVE_FOLDER]) {
    try {
      const dir = new Directory(Paths.cache, name)
      if (dir.exists) dir.delete()
    } catch {}
  }
}

/** The words a picture's progress shows: "Generating… step 3 of 8 on Studio". */
export function pictureShare (step: PictureStep | null) {
  if (!step) return 0
  if (step.phase === 'load') return 0.08
  if (step.phase === 'steps' && step.steps) return 0.1 + 0.8 * Math.min(step.step || 0, step.steps) / step.steps
  if (step.phase === 'decode') return 0.92
  if (step.phase === 'save' || step.phase === 'done' || step.phase === 'check') return 0.98
  return 0.03
}

/**
 * Asks for a picture of what `question` asks for and waits for it, telling
 * onStep how far it is. stopped() is asked between reads; onJob gets the
 * job's id, so a stop can reach the desktop making it.
 */
export async function makePicture ({ call, question, onStep, onJob, stopped }: {
  call: AICallRpc
  question: string
  onStep: (step: PictureStep) => void
  onJob: (jobId: string) => void
  stopped: () => boolean
}): Promise<PictureOutcome> {
  const start = await call(RPC_AI_MEDIA, { op: 'image-start', prompt: question })
  if (!start?.ok) {
    if (start?.code === 'ERR_NO_ROUTE') return { kind: 'none' }
    return { kind: 'failed', code: typeof start?.code === 'string' ? start.code : 'ERR_FAILED' }
  }
  const jobId = String(start.jobId || '')
  onJob(jobId)
  let version = 0
  let failures = 0
  for (;;) {
    if (stopped()) return { kind: 'stopped' }
    let reply
    try {
      reply = await call(RPC_AI_MEDIA, { op: 'image-read', jobId, version, waitMs: READ_WAIT_MS })
      failures = 0
    } catch {
      failures += 1
      if (failures >= 3) return { kind: 'failed', code: 'ERR_FAILED' }
      continue
    }
    if (stopped()) return { kind: 'stopped' }
    if (!reply?.ok) return { kind: 'failed', code: typeof reply?.code === 'string' ? reply.code : 'ERR_FAILED' }
    version = Number(reply.version) || version
    onStep({
      phase: typeof reply.progress?.phase === 'string' ? reply.progress.phase : 'start',
      step: Number(reply.progress?.step) || 0,
      steps: Number(reply.progress?.steps) || 0,
      waiting: !!reply.waiting,
      device: typeof reply.device === 'string' ? reply.device : ''
    })
    if (!reply.done) continue
    const failure = reply.error as { code?: string } | null
    if (failure) return failure.code === 'ERR_ABORTED' ? { kind: 'stopped' } : { kind: 'failed', code: String(failure.code || 'ERR_FAILED') }
    const picture = reply.picture
    if (!picture || typeof picture.png !== 'string') return { kind: 'failed', code: 'ERR_BAD_OUTPUT' }
    onStep({ phase: 'check', device: typeof reply.device === 'string' ? reply.device : '' })
    return await checkAndKeep(picture, question)
  }
}

// The phone's picture check first; only a picture it cleared is kept and shown.
async function checkAndKeep (picture: { png: string, width: number, height: number, model: string, device: string, ms: number }, prompt: string): Promise<PictureOutcome> {
  const verdict = await scanMedia({ base64: picture.png, mimeType: 'image/png', size: Math.floor(picture.png.length * 0.75) })
  if (verdict === MEDIA_BLOCKED) return { kind: 'refused', why: 'explicit' }
  if (verdict === MEDIA_GRAPHIC) return { kind: 'refused', why: 'graphic' }
  if (verdict !== MEDIA_ALLOWED) return { kind: 'refused', why: 'unchecked' }
  return {
    kind: 'shown',
    picture: {
      uri: `data:image/png;base64,${picture.png}`,
      width: picture.width,
      height: picture.height,
      model: picture.model,
      device: picture.device,
      ms: picture.ms,
      prompt
    }
  }
}

export function stopPicture (call: AICallRpc, jobId: string) {
  if (jobId) void call(RPC_AI_MEDIA, { op: 'image-cancel', jobId }).catch(() => {})
}

/** A file name for saving: the words it was made from, made safe. */
export function pictureFileName (prompt: string) {
  const words = String(prompt || 'picture').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'picture'
  return `${words}.png`
}

/**
 * Saves a picture to Photos (iOS, through the share sheet) or the gallery
 * (Android). The copies written for it go once it is saved, or not.
 */
export async function savePicture (picture: MadePicture) {
  const png = picture.uri.startsWith('data:image/png;base64,') ? picture.uri.slice('data:image/png;base64,'.length) : ''
  if (!png) throw new Error(t('That picture or video is empty.'))
  const fileName = pictureFileName(picture.prompt)
  const dir = new Directory(Paths.cache, SAVE_FOLDER)
  try {
    if (!dir.exists) dir.create({ intermediates: true })
    const file = new File(dir, `picture-${Date.now().toString(36)}.png`)
    file.create()
    file.write(png, { encoding: 'base64' })
    return await savePeerChatMedia({ uri: file.uri, fileName })
  } finally {
    try { if (dir.exists) dir.delete() } catch {}
    try {
      const shared = new File(new Directory(Paths.cache, SHARE_FOLDER), fileName.replace(/[/\\]/g, '_'))
      if (shared.exists) shared.delete()
    } catch {}
  }
}
