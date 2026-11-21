import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'

import { getIdentityStoragePath } from '../../backend'

// The phone's own voice engines for AI Chat: the in-repo module
// modules/peersky-voice (microphone, Silero voice detection, sherpa-onnx
// voices, PDF text) and whisper.rn (MIT) for speech to text. Everything
// runs on this phone. The models are downloaded by the backend into
// Documents/ai-voice (backend/ai/voice.mjs); Silero ships with the app.

export type VoiceEvent = {
  onLevel: { level: number, output: boolean }
  onSpeaking: { speaking: boolean }
  onSegment: { path: string, samples: number, start: number, ms: number }
  onPlayback: { playing: boolean }
  onStopped: { reason: string }
}

type Subscription = { remove: () => void }

export type VoiceNative = {
  info: () => { speech: boolean, vad?: boolean, simulator: boolean }
  start: (options: { minSilence?: number, minSpeech?: number, maxSpeech?: number, threshold?: number }) => Promise<void>
  setMuted: (muted: boolean) => void
  stop: () => Promise<void>
  loadVoice: (dir: string) => Promise<{ sampleRate: number }>
  unloadVoice: () => Promise<void>
  speak: (options: { text: string, lang: string, sid?: number, speed?: number, steps?: number }) => Promise<{ stopped: boolean, samples?: number, sampleRate?: number, ms?: number }>
  stopSpeaking: () => void
  synthesizeToFile: (options: { text: string, lang: string, sid?: number, path: string }) => Promise<{ path?: string, samples?: number, sampleRate?: number, ms?: number, stopped?: boolean }>
  pdfText: (uri: string, maxChars: number) => Promise<{ text: string, pages: number, pageCount: number }>
  addListener: <K extends keyof VoiceEvent>(name: K, listener: (event: VoiceEvent[K]) => void) => Subscription
}

export const voiceNative = requireOptionalNativeModule<VoiceNative>('PeerSkyVoice')

/**
 * Whether this build can talk: the module, with sherpa-onnx in it, and
 * voice detection's model, which ships inside the app and is never
 * downloaded. speech is true only with both.
 */
export function voiceBuildInfo () {
  try {
    const info = voiceNative?.info()
    return { speech: info?.speech === true && info?.vad === true, simulator: info?.simulator === true }
  } catch {
    return { speech: false, simulator: false }
  }
}

export const VOICE_FOLDER = 'ai-voice'
const STT_MODELS: Record<string, string> = {
  'whisper-base': 'ggml-base-q5_1.bin',
  'whisper-small': 'ggml-small-q5_1.bin'
}

export function voicePackFolder (id: string) {
  return `${getIdentityStoragePath()}/${VOICE_FOLDER}/${id}`
}

// whisper.rn names its files only by path in its package exports.
type WhisperModule = typeof import('whisper.rn/index')
type WhisperContext = import('whisper.rn/index').WhisperContext

let whisper: WhisperModule | null | undefined
let context: WhisperContext | null = null
let contextPack = ''
let loading: Promise<WhisperContext> | null = null
let queue: Promise<unknown> = Promise.resolve()

function loadWhisper (): WhisperModule | null {
  if (whisper !== undefined) return whisper
  try {
    whisper = require('whisper.rn') as WhisperModule
  } catch (error) {
    console.warn('[AI voice] whisper.rn is not in this build:', error instanceof Error ? error.message : error)
    whisper = null
  }
  return whisper
}

async function contextFor (pack: string) {
  if (context && contextPack === pack) return context
  if (loading && contextPack === pack) return loading
  const lib = loadWhisper()
  const file = STT_MODELS[pack]
  if (!lib || !file) throw Object.assign(new Error('Speech to text is not in this build'), { code: 'ERR_NO_STT' })
  const old = context
  context = null
  await old?.release().catch(() => {})
  contextPack = pack
  // The simulator has no Metal for whisper.cpp; phones do.
  loading = lib.initWhisper({ filePath: `${voicePackFolder(pack)}/${file}`, useGpu: !voiceBuildInfo().simulator, useCoreMLIos: false })
  try {
    context = await loading
    return context
  } finally {
    loading = null
  }
}

/**
 * A WAV file of speech as text, with Whisper on this phone. language is
 * 'auto' or a Whisper code. One at a time; the model stays loaded until
 * releaseSpeechToText.
 */
export function transcribeFile (pack: string, path: string, language = 'auto'): Promise<{ text: string, language: string, ms: number }> {
  const job = queue.then(async () => {
    const started = Date.now()
    const ctx = await contextFor(pack)
    const { promise } = ctx.transcribe(path, { language, maxThreads: 4, temperature: 0, translate: false })
    const result = await promise
    return { text: String(result?.result || ''), language: typeof result?.language === 'string' ? result.language : '', ms: Date.now() - started }
  })
  queue = job.catch(() => {})
  return job
}

/** Loads the speech to text model ahead, so the first words come back sooner. */
export function warmSpeechToText (pack: string) {
  queue = queue.then(() => contextFor(pack)).catch(() => {})
}

export async function releaseSpeechToText () {
  const ctx = context
  context = null
  contextPack = ''
  await queue.catch(() => {})
  await ctx?.release().catch(() => {})
}

export const isAndroid = Platform.OS === 'android'
