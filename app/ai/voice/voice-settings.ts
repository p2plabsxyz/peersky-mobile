import { File, Paths } from 'expo-file-system'

import { RPC_AI_MEDIA } from '../../../backend/rpc/commands.mjs'
import type { AICallRpc } from '../ai-types'

// Which speech to text model and which voice voice mode uses, as the person
// picked them in Settings > Local AI. '' is the one PeerSky picks.

export type VoiceSettings = { stt: string, voice: number }

export type VoicePack = {
  id: string
  kind: 'stt' | 'tts'
  name: string
  bytes: number
  license: string
  licenseUrl: string
  installed: boolean
  download: { state: string, received: number, total: number, error?: string } | null
}

const FILE_NAME = 'ai-voice-settings.json'
export const VOICE_NAMES = ['Female 1', 'Female 2', 'Female 3', 'Female 4', 'Female 5', 'Male 1', 'Male 2', 'Male 3', 'Male 4', 'Male 5']

function settingsFile () {
  return new File(Paths.document, FILE_NAME)
}

export function readVoiceSettings (): VoiceSettings {
  try {
    const file = settingsFile()
    const raw = file.exists ? JSON.parse(file.textSync()) : null
    const stt = typeof raw?.stt === 'string' && /^whisper-(base|small)$/.test(raw.stt) ? raw.stt : ''
    const voice = Number.isInteger(raw?.voice) && raw.voice >= 0 && raw.voice < VOICE_NAMES.length ? raw.voice : 0
    return { stt, voice }
  } catch {
    return { stt: '', voice: 0 }
  }
}

export function saveVoiceSettings (settings: VoiceSettings) {
  try {
    const file = settingsFile()
    if (!file.exists) file.create()
    file.write(JSON.stringify(settings))
  } catch {}
}

/** The voice models and where each is, from the backend; null when it could not say. */
export async function readVoicePacks (call: AICallRpc): Promise<VoicePack[] | null> {
  try {
    const reply = await call(RPC_AI_MEDIA, { op: 'voice-status' })
    return reply?.ok && Array.isArray(reply.packs) ? reply.packs as VoicePack[] : null
  } catch {
    return null
  }
}
