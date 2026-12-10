import Constants from 'expo-constants'
import { Directory, File, Paths } from 'expo-file-system'
import { AppState } from 'react-native'

import { RPC_AI_CONFIGURE, RPC_AI_ENABLE, RPC_AI_STATUS } from '../../backend/rpc/commands.mjs'
import {
  AI_MESH_FOLDER_NAME,
  AI_MODEL_FOLDER_NAMES,
  AI_OFF_FILE_NAME,
  AI_ON_FILE_NAME,
  AI_SETTINGS_FILE_NAME,
  aiDeviceChanged,
  aiDeviceName,
  aiSettingFromMarkers,
  aiStatusStep,
  backendAISettings,
  cleanCode,
  createAIDeviceWatch,
  failedAIStart,
  parseAISettings,
  shapeAIStatus
} from '../settings/ai-state.mjs'
import type { AICallRpc, AIPhoneSettings, AIStatus } from './ai-types'
import { type AIDeviceState, readAIDeviceState } from './device-state'

// How often the phone's charging, heat and memory are read while AI is on
// and PeerSky is on the screen.
const DEVICE_CHECK_MS = 20 * 1000

// Whether AI is on is the app's to keep: the backend forgets it at every
// start and hears it again from here (backend/ai/README.md). Marker files,
// like the welcome screens' (welcome-state.mjs): ai-on or ai-off. AI is on
// by default; a phone with neither gets one at its first read
// (aiSettingFromMarkers).

function aiOnFile () {
  return new File(Paths.document, AI_ON_FILE_NAME)
}

function aiOffFile () {
  return new File(Paths.document, AI_OFF_FILE_NAME)
}

function writeAIMarker (on: boolean) {
  const [kept, dropped] = on ? [aiOnFile(), aiOffFile()] : [aiOffFile(), aiOnFile()]
  kept.create({ overwrite: true })
  if (dropped.exists) dropped.delete()
}

export function isAISettingOn () {
  try {
    const { on, save } = aiSettingFromMarkers({
      on: aiOnFile().exists === true,
      off: aiOffFile().exists === true,
      ranBefore: new Directory(Paths.document, AI_MESH_FOLDER_NAME).exists === true
    })
    if (save) writeAIMarker(on)
    return on
  } catch {
    return false
  }
}

// Who hears AI turned on or off here (watchAIDevice).
const settingListeners = new Set<() => void>()

export function saveAISetting (on: boolean) {
  try {
    writeAIMarker(on)
  } catch {}
  for (const listener of settingListeners) listener()
}

function aiSettingsFile () {
  return new File(Paths.document, AI_SETTINGS_FILE_NAME)
}

/** Lending, the public mesh and memory, as the person left them. */
export function readAISettings (): AIPhoneSettings {
  try {
    const file = aiSettingsFile()
    return parseAISettings(file.exists ? file.textSync() : '') as AIPhoneSettings
  } catch {
    return parseAISettings('') as AIPhoneSettings
  }
}

export function saveAISettings (settings: AIPhoneSettings) {
  try {
    const file = aiSettingsFile()
    if (!file.exists) file.create()
    file.write(JSON.stringify(settings))
  } catch {}
}

/**
 * The space the chat and voice models downloaded to this phone take, parts
 * still coming included, for Remove my data to say. A few files, read at
 * once, whether AI is on or off.
 */
export function downloadedAIModelBytes () {
  let bytes = 0
  for (const name of AI_MODEL_FOLDER_NAMES) {
    try {
      const folder = new Directory(Paths.document, name)
      if (folder.exists) bytes += folder.size ?? 0
    } catch {}
  }
  return bytes
}

/**
 * Tells the backend the settings and how the phone is now. It forgets them
 * at every start, as it forgets that AI is on.
 */
export async function sendAIConfig (call: AICallRpc) {
  const device = await readAIDeviceState()
  return call(RPC_AI_CONFIGURE, {
    settings: backendAISettings(readAISettings()),
    ...(device ? { device } : {})
  })
}

/**
 * Keeps the backend told whether the phone is charging, in Low Power Mode,
 * hot, or short of memory, while AI is on and PeerSky is on the screen.
 * Returns the stop.
 */
export function watchAIDevice (call: AICallRpc) {
  let last: AIDeviceState | null = null
  let checking = false
  const check = async () => {
    if (checking || !isAISettingOn() || AppState.currentState !== 'active') return
    checking = true
    try {
      const state = await readAIDeviceState()
      if (!state || !aiDeviceChanged(last, state)) return
      const reply = await call(RPC_AI_CONFIGURE, { device: state })
      if (reply?.ok) last = state
    } catch {
    } finally {
      checking = false
    }
  }
  // No timer while AI is off or PeerSky is behind another app.
  const watch = createAIDeviceWatch({
    wanted: () => isAISettingOn() && AppState.currentState === 'active',
    check: () => { void check() },
    every: DEVICE_CHECK_MS
  })
  const subscription = AppState.addEventListener('change', () => watch.sync())
  settingListeners.add(watch.sync)
  watch.sync()
  return () => {
    watch.stop()
    subscription.remove()
    settingListeners.delete(watch.sync)
  }
}

/** RPC_AI_ENABLE, with the name desktops list this phone by, and its version. */
export function aiEnablePayload (enabled: boolean) {
  const version = Constants.expoConfig?.version
  return {
    enabled,
    name: aiDeviceName(Constants.deviceName),
    ...(typeof version === 'string' && version ? { version } : {})
  }
}

// Why AI did not start the last time it was turned on again from here, in
// memory only. While it is set, the screens show AI as on and say why it is
// not running, rather than a switch that flips off by itself, and it is not
// tried again on every read: a phone whose key is missing would fail every
// few seconds.
let startFailure = ''

/** At start, AI goes on again if it was on. Quiet when it cannot. */
export async function restoreAISetting (call: AICallRpc) {
  if (!isAISettingOn()) return
  try {
    const reply = await call(RPC_AI_ENABLE, aiEnablePayload(true))
    startFailure = reply?.ok ? '' : cleanCode(reply?.code) || 'FAILED'
    if (reply?.ok) await sendAIConfig(call)
  } catch {}
}

/**
 * RPC_AI_STATUS for the screens. When AI is on here but the backend has it
 * off, as after a backend that started again without the app, it is turned
 * on once more first. After a start that failed, only when `retry` asks: the
 * first read of a visit, or Try again. If it fails, the status says why.
 */
export async function readAIStatus (call: AICallRpc, { retry = false } = {}): Promise<AIStatus> {
  const status = shapeAIStatus(await call(RPC_AI_STATUS, {})) as AIStatus
  if (status.ok && status.enabled) startFailure = ''
  const step = aiStatusStep(status, { on: isAISettingOn(), failure: startFailure, retry })
  if (step === 'show') return status
  if (step === 'failed') return failedAIStart(status, startFailure) as AIStatus
  const reply = await call(RPC_AI_ENABLE, aiEnablePayload(true))
  if (!reply?.ok) {
    startFailure = cleanCode(reply?.code) || 'FAILED'
    return failedAIStart(status, startFailure) as AIStatus
  }
  startFailure = ''
  await sendAIConfig(call).catch(() => {})
  return shapeAIStatus(await call(RPC_AI_STATUS, {})) as AIStatus
}
