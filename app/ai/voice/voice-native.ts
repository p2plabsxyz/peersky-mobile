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
  onPartial: { path: string, ms: number }
  onPlayback: { playing: boolean }
  onStopped: { reason: string }
}

type Subscription = { remove: () => void }

export type VoiceNative = {
  info: () => { speech: boolean, vad?: boolean, simulator: boolean }
  start: (options: { minSilence?: number, minSpeech?: number, maxSpeech?: number, threshold?: number, partialMs?: number }) => Promise<void>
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
// Loading, transcribing and letting go all run here, one after another, so
// a model let go is never one still loading or in use. waiting: how many
// jobs are in line or running.
let queue: Promise<unknown> = Promise.resolve()
let waiting = 0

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

// Only from a job on the queue.
async function contextFor (pack: string) {
  if (context && contextPack === pack) return context
  const lib = loadWhisper()
  const file = STT_MODELS[pack]
  if (!lib || !file) throw Object.assign(new Error('Speech to text is not in this build'), { code: 'ERR_NO_STT' })
  await letGo()
  // The simulator has no Metal for whisper.cpp; phones do.
  context = await lib.initWhisper({ filePath: `${voicePackFolder(pack)}/${file}`, useGpu: !voiceBuildInfo().simulator, useCoreMLIos: false })
  contextPack = pack
  return context
}

// Only from a job on the queue.
async function letGo () {
  const ctx = context
  context = null
  contextPack = ''
  await ctx?.release().catch(() => {})
}

function onQueue<T> (work: () => Promise<T>): Promise<T> {
  waiting++
  const job = queue.then(work).finally(() => { waiting-- })
  queue = job.catch(() => {})
  return job
}

/**
 * A WAV file of speech as text, with Whisper on this phone. language is
 * 'auto' or a Whisper code. One at a time; the model stays loaded until
 * releaseSpeechToText.
 */
export function transcribeFile (pack: string, path: string, language = 'auto'): Promise<{ text: string, language: string, ms: number }> {
  return onQueue(async () => {
    const started = Date.now()
    const ctx = await contextFor(pack)
    const { promise } = ctx.transcribe(path, { language, maxThreads: 4, temperature: 0, translate: false })
    const result = await promise
    return { text: String(result?.result || ''), language: typeof result?.language === 'string' ? result.language : '', ms: Date.now() - started }
  })
}

/**
 * What is said so far, as text, while the person still talks: null when
 * speech to text is busy. It never waits in line, so what was said in full
 * waits for one of these at most, and it is never stopped part way. The
 * model stays loaded: what was said in full comes a moment later, and
 * transcribeFile lets it go when it should.
 */
export function transcribeLive (pack: string, path: string, language = 'auto'): Promise<{ text: string, language: string } | null> {
  if (waiting > 0) return Promise.resolve(null)
  return onQueue(async () => {
    const ctx = await contextFor(pack)
    const result = await ctx.transcribe(path, { language, maxThreads: 4, temperature: 0, translate: false }).promise
    return { text: String(result?.result || ''), language: typeof result?.language === 'string' ? result.language : '' }
  })
}

/** Loads the speech to text model ahead, so the first words come back sooner. */
export function warmSpeechToText (pack: string) {
  void onQueue(() => contextFor(pack)).catch(() => {})
}

/**
 * Lets the speech to text model go, after what is already in line: voice
 * mode calls it as it closes, and when the phone runs short of memory.
 * Before, Whisper stayed loaded until PeerSky quit, beside the model that
 * answers.
 */
export function releaseSpeechToText (): Promise<void> {
  return onQueue(letGo)
}

export const isAndroid = Platform.OS === 'android'
