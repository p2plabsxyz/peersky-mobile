import { requireOptionalNativeModule } from 'expo'
import { File, Paths } from 'expo-file-system'
import { Platform } from 'react-native'

import { getIdentityStoragePath } from '../../backend'
import { createSpeechQueue, PRIMER_MS } from './speech-queue.mjs'
import { silentWav } from './speech-text.mjs'

// The phone's own voice engines for AI Chat: the in-repo module
// modules/peersky-voice (microphone, Silero voice detection, sherpa-onnx
// voices, PDF text) and whisper.rn (MIT) for speech to text. Everything
// runs on this phone. The models are downloaded by the backend into
// Documents/ai-voice (backend/ai/voice.mjs); Silero ships with the app.

export type VoiceEvent = {
  onLevel: { level: number, output: boolean }
  onSpeaking: { speaking: boolean }
  onSegment: { path: string, samples: number, start: number, ms: number, fileMs?: number }
  onPartial: { path: string, ms: number }
  onPlayback: { playing: boolean }
  onStopped: { reason: string }
}

type Subscription = { remove: () => void }

export type VoiceNative = {
  info: () => { speech: boolean, vad?: boolean, simulator: boolean }
  start: (options: {
    minSilence?: number, minSpeech?: number, maxSpeech?: number, threshold?: number, partialMs?: number,
    gateDb?: number, playGateDb?: number, minDb?: number, dropDb?: number, personDb?: number, hangMs?: number
  }) => Promise<void>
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

let whisper: WhisperModule | null | undefined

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

// A few seconds of silence in the app's cache, for the model's first pass
// after it loads (speech-queue.mjs primer). '' when it cannot be written.
function primerFile () {
  try {
    const file = new File(Paths.cache, 'peersky-voice-primer.wav')
    if (!file.exists) {
      file.create()
      file.write(silentWav(PRIMER_MS))
    }
    return file.uri
  } catch {
    return ''
  }
}

// Loading, transcribing and letting go, one after another (speech-queue.mjs).
const speech = createSpeechQueue({
  async load (pack: string) {
    const lib = loadWhisper()
    const file = STT_MODELS[pack]
    if (!lib || !file) throw Object.assign(new Error('Speech to text is not in this build'), { code: 'ERR_NO_STT' })
    // The simulator has no Metal for whisper.cpp; phones do.
    return lib.initWhisper({ filePath: `${voicePackFolder(pack)}/${file}`, useGpu: !voiceBuildInfo().simulator, useCoreMLIos: false })
  },
  primer: primerFile
})

/**
 * A WAV file of speech as text, with Whisper on this phone. language is
 * 'auto' or a Whisper code; ms, how long the file is, when known. One at a
 * time; the model stays loaded until releaseSpeechToText. A pass over what
 * is said so far that still runs is stopped, so this is written down at once.
 */
export function transcribeFile (pack: string, path: string, language = 'auto', ms = 0): Promise<{ text: string, language: string, ms: number }> {
  return speech.transcribe(pack, path, language, { ms })
}

/**
 * What is said so far, as text, while the person still talks, in the
 * language heard last: null when what was said in full is in line. It
 * waits for the model to load, never behind what was said in full.
 */
export function transcribeLive (pack: string, path: string | { path: string, ms?: number } | (() => string | { path: string, ms?: number }), language = 'auto'): Promise<{ text: string, language: string } | null> {
  return speech.transcribeLive(pack, path, language)
}

/**
 * Loads the speech to text model ahead, so the words come back sooner: as
 * voice mode opens, as it listens again after an answer, and as talk starts.
 */
export function warmSpeechToText (pack: string) {
  speech.warm(pack)
}

/**
 * Lets the speech to text model go, after what is already in line: voice
 * mode calls it as it closes, and when the phone runs short of memory.
 * Before, Whisper stayed loaded until PeerSky quit, beside the model that
 * answers.
 */
export function releaseSpeechToText (): Promise<void> {
  return speech.release()
}

export const isAndroid = Platform.OS === 'android'
