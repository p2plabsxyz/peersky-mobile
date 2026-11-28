import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'

import { RPC_AI_CHAT_CANCEL, RPC_AI_CHAT_READ, RPC_AI_CHAT_START } from '../../backend/rpc/commands.mjs'
import type { AICallRpc, AIRpcReply } from './ai-types'

// Answers that pages asked for: P2PMD's Local AI and the window.llm of
// hyper:// pages. Each belongs to the page that started it (its owner: the
// note editor, or one load of one tab's page), so a page reads and stops
// only its own, and everything a page started stops when it goes. The screen
// stays on while one comes, as in the AI app: iOS stops PeerSky soon after
// it leaves the screen.

const KEEP_AWAKE_TAG = 'peersky-ai-page'
// Answers one owner may have going at once. The backend holds four in all,
// shared with the AI app.
export const MAX_PAGE_CHATS = 2

const owners = new Map<string, Set<string>>()
let awake = false

function live () {
  let count = 0
  for (const streams of owners.values()) count += streams.size
  return count
}

function syncAwake () {
  const want = live() > 0
  if (want === awake) return
  awake = want
  if (want) void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {})
  else deactivateKeepAwake(KEEP_AWAKE_TAG)
}

function drop (owner: string, streamId: string) {
  const streams = owners.get(owner)
  if (!streams) return
  streams.delete(streamId)
  if (streams.size === 0) owners.delete(owner)
  syncAwake()
}

export function ownsPageChat (owner: string, streamId: unknown) {
  return typeof streamId === 'string' && owners.get(owner)?.has(streamId) === true
}

export function pageChatCount (owner: string) {
  return owners.get(owner)?.size || 0
}

/**
 * RPC_AI_CHAT_START for a page: the reply, with the stream kept as its own.
 * A page's chat stays on the person's own devices (private: true), never the
 * public mesh: P2PMD sends the note with what memory keeps, and a hyper://
 * page was allowed "the AI on your devices".
 */
export async function startPageChat (call: AICallRpc, owner: string, body: object): Promise<AIRpcReply> {
  if (pageChatCount(owner) >= MAX_PAGE_CHATS) return { ok: false, code: 'ERR_TOO_MANY_STREAMS' }
  const reply = await call(RPC_AI_CHAT_START, { ...body, private: true })
  if (reply?.ok && typeof reply.streamId === 'string') {
    const streams = owners.get(owner) || new Set<string>()
    streams.add(reply.streamId)
    owners.set(owner, streams)
    syncAwake()
  }
  return reply
}

export async function readPageChat (call: AICallRpc, owner: string, streamId: unknown, from: unknown, waitMs: number): Promise<AIRpcReply> {
  if (!ownsPageChat(owner, streamId)) return { ok: false, code: 'ERR_NOT_FOUND' }
  const reply = await call(RPC_AI_CHAT_READ, {
    streamId,
    from: Number.isSafeInteger(from) && (from as number) >= 0 ? from : 0,
    waitMs
  })
  if (!reply?.ok || reply.done === true) drop(owner, streamId as string)
  return reply
}

export async function cancelPageChat (call: AICallRpc, owner: string, streamId: unknown) {
  if (!ownsPageChat(owner, streamId)) return
  drop(owner, streamId as string)
  await call(RPC_AI_CHAT_CANCEL, { streamId }).catch(() => {})
}

/** Stops everything the owners that match started. */
export function cancelPageChats (call: AICallRpc, match: (owner: string) => boolean) {
  for (const [owner, streams] of [...owners]) {
    if (!match(owner)) continue
    owners.delete(owner)
    for (const streamId of streams) void call(RPC_AI_CHAT_CANCEL, { streamId }).catch(() => {})
  }
  syncAwake()
}
