import { join } from 'node:path'
import b4a from 'b4a'
import { getDefaultIdentityStoragePath } from '../backup/device-keys.mjs'
import { readSealedJson } from '../hyper/sealed-file.mjs'
import { createAgentNotes } from './agent-notes.mjs'

// What an agent works with on this phone, for agents.mjs: the person's
// P2PMD notes, their Hyperdrives and a new tab. Each is the phone's own
// path for it, loaded when an agent first needs it: P2PMD's room and Hyper
// load Bare's own modules, which a phone that never uses an agent need not.

const P2PMD_RECENTS_FILE = 'p2pmd-room-history.json'
const ROOM_TIMEOUT_MS = 10000
// A note's Yjs state from its host, at most.
const MAX_ROOM_REPLY_BYTES = 48 * 1024 * 1024

// The notes P2PMD lists under Recent notes, as the app keeps them (its
// private file, locked with the chat key). Read only: the app writes it.
function recentNotes () {
  try {
    const items = readSealedJson(join(getDefaultIdentityStoragePath(), P2PMD_RECENTS_FILE))?.value?.items
    return Array.isArray(items) ? items : []
  } catch {
    return []
  }
}

// One request to the local port of the note P2PMD has open, with its token:
// the note's host answers through the tunnel.
async function roomRequest (open, method, path, body) {
  const { default: http } = await import('bare-http1')
  const payload = body === undefined ? null : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    let settled = false
    const settle = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(value)
    }
    const req = http.request({
      host: '127.0.0.1',
      port: open.port,
      method,
      path: `${path}?token=${open.token}`,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': b4a.byteLength(payload) } : {}
    }, (res) => {
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.byteLength
        if (size > MAX_ROOM_REPLY_BYTES) {
          try { req.destroy() } catch {}
          settle(new Error('The note is too large'))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        try {
          settle(null, JSON.parse(b4a.toString(b4a.concat(chunks), 'utf8') || '{}'))
        } catch (error) {
          settle(error)
        }
      })
      res.on('error', settle)
    })
    req.on('error', settle)
    const timer = setTimeout(() => {
      try { req.destroy() } catch {}
      settle(new Error('The note did not answer'))
    }, ROOM_TIMEOUT_MS)
    req.end(payload || undefined)
  })
}

/** The deps createAIMeshClient takes as `agents`. openTab: asks the app. */
export function phoneAgentDeps ({ openTab = null } = {}) {
  return {
    dir: () => getDefaultIdentityStoragePath(),
    async notes ({ AgentError, names }) {
      const [snapshots, room, document] = await Promise.all([
        import('../p2pmd/snapshots.mjs'),
        import('../p2pmd/room.mjs'),
        import('../p2pmd/document.mjs')
      ])
      return createAgentNotes({
        history: recentNotes,
        snapshots: {
          load: (key) => snapshots.loadP2pmdRoomSnapshot(key),
          save: (key, note) => snapshots.saveP2pmdRoomSnapshot(key, note)
        },
        room: { steady: (task) => room.whileP2pmdRoomSteady(task) },
        live: {
          text: () => document.getDocumentState().content,
          append: (text) => document.appendDocumentText(text),
          // With no authors: who wrote which line no longer holds.
          replace: (content) => document.updateDocumentState(content, {})
        },
        request: roomRequest,
        names,
        AgentError
      })
    },
    drives: {
      // The phone's own folder list and file read, as the Hyperdrive app
      // uses them: private drives open with this phone's keys. Nothing is
      // added to P2P Data's list for a read an agent made.
      async list (url) {
        const { listHyperdriveLocation } = await import('../hyper/library.mjs')
        return listHyperdriveLocation({ url }, { recordArchive: async () => {} })
      },
      async read (url) {
        const { fetchHyper } = await import('../hyper/fetch.mjs')
        return fetchHyper({ url })
      }
    },
    openTab
  }
}
