// node:fs and node:path, not the bare modules: backend/bare-imports.json maps
// them at bundle time, and this way it runs under node tests on real folders.
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Remove my data from this phone: each folder and all it holds. The
 * documents folder holds everything PeerSky keeps: the stores, the identity,
 * the browser's files, and AI Chat's chats, memory, agents and settings with
 * the chat and voice models downloaded (hyper/p2p-reset.mjs names what
 * Clear all P2P data leaves of them). bare-fs's recursive remove stops at
 * the first thing it cannot remove and leaves the rest, a model of gigabytes
 * among it, so this goes on past it: what stays is only what could not go.
 * @returns {string[]} the paths that stayed.
 */
export function removeAllData (folders) {
  const stayed = []
  for (const folder of folders) {
    if (typeof folder === 'string' && folder) removeTree(folder, stayed)
  }
  return stayed
}

// True once path is gone.
function removeTree (path, stayed) {
  try {
    rmSync(path, { recursive: true, force: true })
    return true
  } catch {}
  let names = null
  try {
    names = readdirSync(path)
  } catch {}
  if (!names) {
    stayed.push(path)
    return false
  }
  let all = true
  for (const name of names) all = removeTree(join(path, String(name)), stayed) && all
  if (!all) return false
  try {
    rmSync(path, { recursive: true, force: true })
    return true
  } catch {
    stayed.push(path)
    return false
  }
}
