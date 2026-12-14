import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import b4a from 'b4a'
import { AGENT_FILES } from '../ai/agent-files.mjs'
import { getDefaultIdentityStoragePath } from '../backup/device-keys.mjs'
import { NOTE_PORTS_FILE } from '../p2pmd/note-ports.mjs'
import { PUBLIC_NOTES_FILE } from '../p2pmd/public-notes.mjs'
import { sealP2pmdSnapshotsAtRest } from '../p2pmd/snapshots.mjs'
import { getHyperStoragePath } from './runtime.mjs'
import {
  canSealChats,
  CHAT_SEAL,
  readSealedJson,
  sealFilesAtRest,
  waitForChatSealKey,
  writeSealedJson
} from './sealed-file.mjs'

// The app's own files that hold chats or notes: what was typed in each chat
// and not sent, with the chat each tab is on, the recent notes with their
// keys, what AI Chat and P2PMD remember when memory is on, AI Chat's past
// chats with copies of the pictures sent in them and of those it made, the
// drafts in AI Chat's chats and agents', and which notes AI wrote from
// memory. The app reads and writes them through here, where the chat key is
// (sealed-file.mjs), and a file from before it is locked the first time it
// is read.
export const PRIVATE_APP_FILES = Object.freeze(['peerchat-ui-state.json', 'p2pmd-room-history.json', 'ai-memory.json', 'ai-chats.json', 'ai-sent-pictures.json', 'ai-made-pictures.json', 'ai-drafts.json', 'p2pmd-ai-notes.json'])
// AI Chat's agents, their chats, where their runs got to, what they
// remember and the files dropped on them (ai/agent-files.mjs): locked with
// the same key, and with the rest below when a file is found plain. The
// backend alone reads and writes them, through RPC_AI_AGENT and its checks,
// so the app's calls here do not serve them.
export const PRIVATE_BACKEND_FILES = AGENT_FILES
const MAX_PRIVATE_APP_FILE_BYTES = 2 * 1024 * 1024
// A file locked with the chat key is larger than what it holds: its box is
// written in base64, a third more. One written at the most still reads.
const MAX_SEALED_APP_FILE_BYTES = Math.ceil(MAX_PRIVATE_APP_FILE_BYTES * 4 / 3) + 64 * 1024

function filePathFor (name, documentsPath) {
  return PRIVATE_APP_FILES.includes(name) ? join(documentsPath, name) : ''
}

/** { ok, text }, text null when there is no file. */
export async function readPrivateAppFile ({ name } = {}, { documentsPath = getDefaultIdentityStoragePath() } = {}) {
  const filePath = filePathFor(name, documentsPath)
  if (!filePath) return { ok: false, error: 'Not one of the app\'s private files.' }
  await waitForChatSealKey()
  if (!existsSync(filePath)) return { ok: true, text: null }
  if (statSync(filePath).size > MAX_SEALED_APP_FILE_BYTES) return { ok: false, error: `${name} is too large.` }
  const read = readSealedJson(filePath)
  if (!read) return { ok: true, text: null }
  if (!read.sealed) {
    try {
      writeSealedJson(filePath, read.value, { seal: CHAT_SEAL })
    } catch (error) {
      console.warn(`[backend] Could not lock ${name}:`, error?.message || error)
    }
  }
  return { ok: true, text: JSON.stringify(read.value) }
}

export async function writePrivateAppFile ({ name, text } = {}, { documentsPath = getDefaultIdentityStoragePath() } = {}) {
  const filePath = filePathFor(name, documentsPath)
  if (!filePath) return { ok: false, error: 'Not one of the app\'s private files.' }
  if (typeof text !== 'string' || b4a.byteLength(text) > MAX_PRIVATE_APP_FILE_BYTES) {
    return { ok: false, error: `${name} is too large.` }
  }
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, error: `${name} is not JSON.` }
  }
  await waitForChatSealKey()
  writeSealedJson(filePath, value, { seal: CHAT_SEAL })
  return { ok: true }
}

/**
 * Locks what a build before the chat key left plain, once the key is here:
 * PeerChat's file, which PeerChat locks too as it starts, P2PMD's copies of
 * notes and its lists, and the app's own files. A restore leaves them plain
 * as well. The files a restore leaves for PeerChat and P2PMD to take are not
 * touched: they go as soon as they are read.
 */
export function sealChatFilesAtRest ({
  documentsPath = getDefaultIdentityStoragePath(),
  hyperStoragePath = getHyperStoragePath()
} = {}) {
  if (!canSealChats() || !hyperStoragePath) return { sealed: [], moved: 0 }
  const sealed = sealFilesAtRest([
    join(hyperStoragePath, 'peerchat-mobile.json'),
    join(hyperStoragePath, NOTE_PORTS_FILE),
    join(hyperStoragePath, PUBLIC_NOTES_FILE),
    ...PRIVATE_APP_FILES.map((name) => join(documentsPath, name)),
    ...PRIVATE_BACKEND_FILES.map((name) => join(documentsPath, name))
  ], { seal: CHAT_SEAL })
  return { sealed, moved: sealP2pmdSnapshotsAtRest(hyperStoragePath) }
}
