import b4a from 'b4a'
import RPC from 'bare-rpc'
import { Paths } from 'expo-file-system'
import { AppState, Platform } from 'react-native'
import { Worklet } from 'react-native-bare-kit'

import { RPC_CHAT_SEAL_KEY, RPC_HYPER_INIT, RPC_HYPER_REFRESH } from '../backend/rpc/commands.mjs'
import bundle from './app.bundle.mjs'
import { resumeBareInBackground } from './bare-background.mjs'
import { watchHyperNetwork } from './hyper-network-refresh'
import { t } from './i18n/i18n.mjs'
import { type ChatSealKeyState, loadChatSealKey } from './privacy/chat-seal-key'
import { isLocalSealKeyMissing, loadLocalSealKey } from './privacy/local-seal-key'
import { toBareFsPath } from './settings/link-device-state.mjs'

// The Bare backend, which runs Hyper and the P2P apps. There is one for the
// whole run of the app, kept here rather than in the screen, because Android
// runs PeerSky without its screen too: its PeerChat service starts the backend
// itself after the system stopped the app, a reboot or an update
// (peerchat/background-task.ts), and the backend goes on once PeerSky is
// swiped away from Recents. The screen takes up whichever one is running.

export type BackendInitResponse = {
  ok: boolean
  error?: string
  storagePath?: string
  lan?: { available?: boolean, host?: string, port?: number }
}

export type BackendRequest = {
  readonly command: number
  readonly data: string | Uint8Array | null
}

let worklet: Worklet | null = null
let rpc: RPC | null = null
let ready: BackendInitResponse | null = null
let starting: Promise<BackendInitResponse> | null = null
// Set once a clear or a restore has put new data under the running backend.
// The next start, as the screen opens again, begins a new one.
let restartWanted = false
let stopBareBackground: (() => void) | null = null
let stopNetworkWatch: (() => void) | null = null
// What the running backend was last told about the chat key.
let chatKeyTold: ChatSealKeyState | null = null
let chatKeySyncing: Promise<{ key: string, state: ChatSealKeyState }> | null = null
const requestListeners = new Set<(request: BackendRequest) => void>()
const callHandlers = new Map<number, BackendCallHandler>()

/** Where the backend keeps its stores. */
export function getBackendStoragePath () {
  return Paths.document?.uri ? `${toBareFsPath(Paths.document.uri)}/hyper-storage` : 'hyper-storage'
}

/** The documents folder, where the app's own files and the identity are. */
export function getIdentityStoragePath () {
  return Paths.document?.uri ? toBareFsPath(Paths.document.uri) : getBackendStoragePath()
}

export function getBackendRpc () {
  return rpc
}

/**
 * Starts the backend, or hands back the one already running. allowNetwork
 * lets offline folders go on downloading, which the screen decides from the
 * user's Wi-Fi setting; started without the screen, they wait for it.
 */
export function startBackend ({ allowNetwork = false }: { allowNetwork?: boolean } = {}): Promise<BackendInitResponse> {
  if (restartWanted && !starting) {
    restartWanted = false
    stopBackend()
  }
  if (ready && rpc) return Promise.resolve(ready)
  if (!starting) {
    starting = startOnce(allowNetwork).finally(() => { starting = null })
  }
  return starting
}

async function startOnce (allowNetwork: boolean) {
  if (!worklet) {
    // The key that locks private keys and file names on disk, from the
    // Keychain or the Android Keystore (privacy/local-seal-key.ts). 'missing'
    // says this phone has one that could not be read, so the backend writes
    // nothing it would lock (backend/hyper/sealed-file.mjs).
    const sealKey = await loadLocalSealKey()
    // Then the key chats and notes are locked with, or why it is not here:
    // locked, it comes later (syncChatSealKey).
    const chat = await loadChatSealKey()
    const next = new Worklet()
    next.start('/app.bundle', bundle, [
      getBackendStoragePath(),
      sealKey || '',
      isLocalSealKeyMissing() ? 'missing' : '',
      chat.key,
      chat.key ? '' : chat.state
    ])
    chatKeyTold = chat.state

    // The backend pushes here when PeerChat changes, so a new message shows
    // the moment it lands instead of waiting for the next poll.
    const nextRpc = new RPC(next.IPC, (request) => {
      // A call the backend waits on, such as the phone's AI engine: the
      // reply carries what the handler gives.
      const handler = callHandlers.get(request.command)
      if (handler) {
        void answerBackendCall(request, handler)
        return
      }
      for (const listener of requestListeners) {
        try {
          listener(request)
        } catch (error) {
          console.warn('[backend] A listener failed:', error)
        }
      }
      try {
        request.reply()
      } catch {}
    })
    worklet = next
    rpc = nextRpc
    // Without this iOS kills the app half a minute after it leaves the
    // screen (app/bare-background.mjs).
    if (Platform.OS === 'ios') stopBareBackground = resumeBareInBackground(next, AppState)
  }

  const response = await callBackend(RPC_HYPER_INIT, { allowNetwork }) as BackendInitResponse
  if (!response.ok) throw new Error(response.error || 'Unable to initialize Hyper')
  ready = response
  // A new network leaves the swarm announced where it was. Looked after for
  // as long as the backend runs, with the screen or without it.
  if (!stopNetworkWatch) stopNetworkWatch = watchHyperNetwork(() => callBackend(RPC_HYPER_REFRESH, {}))
  return response
}

export async function callBackend (command: number, payload: object = {}) {
  // Asked while the backend is still starting, as a PeerChat tab brought back
  // at startup asks the moment it opens: it waits for the backend rather than
  // failing with "Worklet is not ready" and showing no profile.
  if (!rpc && starting) await starting.catch(() => {})
  const current = rpc
  if (!current) throw new Error(t('Worklet is not ready'))

  const request = current.request(command)
  request.send(JSON.stringify(payload))
  const reply = await request.reply()
  if (!reply) return { ok: false, error: t('Missing response') }
  return JSON.parse(typeof reply === 'string' ? reply : b4a.toString(reply as Uint8Array))
}

/**
 * Reads the chat key again if the backend does not have it yet, and hands it
 * over: at the unlock that follows a start with the phone locked, chats and
 * notes open from here. Nothing happens once it has the key.
 */
export function syncChatSealKey (): Promise<{ key: string, state: ChatSealKeyState }> {
  if (!chatKeySyncing) {
    chatKeySyncing = (async () => {
      const chat = await loadChatSealKey()
      if (rpc && chat.state !== chatKeyTold) {
        const reply = await callBackend(RPC_CHAT_SEAL_KEY, { key: chat.key, state: chat.key ? '' : chat.state })
        if (reply?.ok) chatKeyTold = chat.state
      }
      return chat
    })().finally(() => { chatKeySyncing = null })
  }
  return chatKeySyncing
}

/** What the backend asks of the app: PeerChat changed, Link Device progress. */
export function onBackendRequest (listener: (request: BackendRequest) => void) {
  requestListeners.add(listener)
  return () => { requestListeners.delete(listener) }
}

export type BackendCallHandler = (payload: Record<string, unknown>) => Promise<object> | object

/**
 * A call from the backend that waits for an answer: the handler's object
 * goes back as JSON. A handler that throws answers { ok: false, code }.
 */
export function onBackendCall (command: number, handler: BackendCallHandler) {
  callHandlers.set(command, handler)
  return () => {
    if (callHandlers.get(command) === handler) callHandlers.delete(command)
  }
}

async function answerBackendCall (request: { data: unknown, reply: (data: string) => void }, handler: BackendCallHandler) {
  let reply: object
  try {
    const text = typeof request.data === 'string'
      ? request.data
      : request.data ? b4a.toString(request.data as Uint8Array) : '{}'
    const payload = JSON.parse(text || '{}')
    reply = await handler(payload && typeof payload === 'object' ? payload : {})
  } catch (error) {
    const code = (error as { code?: unknown })?.code
    reply = {
      ok: false,
      code: typeof code === 'string' && /^ERR_[A-Z0-9_]+$/.test(code) ? code : 'ERR_FAILED',
      error: error instanceof Error ? error.message : 'It did not work'
    }
  }
  try {
    request.reply(JSON.stringify(reply))
  } catch {}
}

/**
 * A clear or a restore replaced the data under the backend, so the next start
 * makes a new one rather than taking up this one. Until then it carries on:
 * it may still be finishing the clear.
 */
export function requireBackendRestart () {
  restartWanted = true
}

function stopBackend () {
  stopNetworkWatch?.()
  stopNetworkWatch = null
  stopBareBackground?.()
  stopBareBackground = null
  const current = worklet
  worklet = null
  rpc = null
  ready = null
  chatKeyTold = null
  current?.terminate()
}
