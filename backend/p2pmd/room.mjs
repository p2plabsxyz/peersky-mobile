import http from 'bare-http1'
import {
  connectHolesail,
  getHolesailStatus,
  startHolesailLive,
  stopHolesail
} from '../holesail/session.mjs'
import { createLoopbackToken } from '../loopback-request.mjs'
import { P2PMD_LOOPBACK_HOST } from './constants.mjs'
import { findNotePort, isUsableNotePort, rememberNotePort } from './note-ports.mjs'
import {
  getP2pmdServerStatus,
  startP2pmdServer,
  stopP2pmdServer
} from './server.mjs'
import {
  getDocumentSnapshot,
  resetDocumentState,
  restoreDocumentState
} from './document.mjs'
import {
  activateP2pmdRoomSnapshot,
  deactivateP2pmdRoomSnapshot,
  loadP2pmdRoomSnapshot
} from './snapshots.mjs'
import {
  createPublicNoteSeed,
  findPublicNoteSeed,
  isPublicNoteKey,
  rememberPublicNoteSeed
} from './public-notes.mjs'

const JOIN_READY_ATTEMPTS = 12
const JOIN_READY_DELAY_MS = 500
const JOIN_READY_REQUEST_TIMEOUT_MS = 3000
// How long a shared note is looked for on the person's other devices before
// this phone hosts its own copy.
const SHARED_NOTE_LOOK_MS = 8000
const HOLESAIL_DEFAULT_PORT = 8989
// How long a join waits for the note's host. Nobody there used to open an
// empty note after up to 40 seconds of waiting, and what was typed into it
// was gone once the host came back.
const HOST_LOOK_MS = 15000

let room = null
let roomTransition = Promise.resolve()

export async function createP2pmdRoom ({
  connector,
  secure = true,
  udp = false,
  log = false,
  // Hosting a shared note nobody else has open: only from a copy. Without
  // one, an empty note would go up in place of the real one.
  requireCopy = false
} = {}) {
  return withRoomTransition(async () => {
    await disconnectRoomInternal()

    // A private note hosts from its own key. A public one hosts from the seed
    // it was made from, which only the phone that made it keeps.
    let hostKey = connector
    let publicSeed = null
    if (connector && isPublicNoteKey(connector)) {
      publicSeed = findPublicNoteSeed(connector)
      if (!publicSeed) {
        return {
          ok: false,
          error: 'This phone can no longer host this public note. Only the phone that made a public note can host it.'
        }
      }
      hostKey = publicSeed
    } else if (!connector && !secure) {
      publicSeed = createPublicNoteSeed()
      hostKey = publicSeed
    }
    const isPrivate = !publicSeed

    if (connector) {
      const snapshot = loadP2pmdRoomSnapshot(connector)
      if (snapshot) {
        const restored = restoreDocumentState(snapshot)
        if (!restored.ok) return restored
      } else if (requireCopy) {
        return {
          ok: false,
          error: 'Nobody has this note open right now, and there is no copy of it on this phone.'
        }
      }
    }

    // The port this note was on before, so its address survives a restart.
    const serverResult = await startP2pmdServer({ preferredPort: connector ? findNotePort(connector) : null })
    if (!serverResult.ok) return serverResult

    try {
      // People who come in with the note's address get the server's token
      // from the tunnel, so the server can refuse everyone else on the phone.
      const holesailResult = await startHolesailLive({
        host: serverResult.host,
        port: serverResult.port,
        connector: hostKey,
        secure: isPrivate,
        udp,
        log,
        token: serverResult.token
      })

      if (!holesailResult.ok) {
        await stopP2pmdServer()
        return holesailResult
      }

      const key = holesailResult.info?.url
      if (typeof key !== 'string' || !key) {
        await stopHolesail()
        await stopP2pmdServer()
        return {
          ok: false,
          error: 'Holesail started without a shareable room key.'
        }
      }

      room = {
        key,
        role: 'host',
        localUrl: serverResult.localUrl,
        host: serverResult.host,
        port: serverResult.port,
        secure: isPrivate,
        udp: Boolean(udp),
        // For the app's editor only. It never goes over the tunnel.
        token: serverResult.token
      }

      if (connector && room.key !== connector.trim()) {
        await Promise.allSettled([stopHolesail(), stopP2pmdServer()])
        room = null
        resetDocumentState()
        return { ok: false, error: 'Unable to restore the original P2PMD room key.' }
      }

      // Without its seed a new public note could never be opened again, so it
      // is kept before anyone is handed the key. Reopening one marks it used.
      if (publicSeed && !rememberPublicNoteSeed(room.key, publicSeed) && !connector) {
        await Promise.allSettled([stopHolesail(), stopP2pmdServer()])
        room = null
        resetDocumentState()
        return { ok: false, error: 'Unable to keep this public note on the phone, so it was not opened.' }
      }

      activateP2pmdRoomSnapshot(room.key, getDocumentSnapshot())
      rememberNotePort(room.key, room.port)

      return {
        ok: true,
        running: true,
        room: { ...room }
      }
    } catch (error) {
      await Promise.allSettled([
        stopHolesail(),
        stopP2pmdServer()
      ])
      throw error
    }
  })
}

export async function joinP2pmdRoom ({
  key,
  udp = false,
  log = false,
  // Looking for a shared note on the person's other devices, for less time:
  // the caller hosts its own copy when nobody answers. A join is listening
  // locally whether or not anyone hosts the note, so either way a room that
  // does not answer is reported as nobody there.
  probe = false
} = {}) {
  return withRoomTransition(async () => {
    await disconnectRoomInternal()

    // The joined note's local port answers only requests with this token,
    // which only the app's editor is given.
    const token = createLoopbackToken()
    const holesailResult = await connectOnNotePort({ key, udp, log, token })
    if (!holesailResult.ok) return holesailResult

    const roomKey = holesailResult.info?.url
    if (typeof roomKey !== 'string' || !roomKey) {
      await stopHolesail()
      return {
        ok: false,
        error: 'Holesail connected without a valid room key.'
      }
    }

    const boundPort = holesailResult.info?.port
    if (!Number.isInteger(boundPort) || boundPort < 1) {
      await stopHolesail()
      return {
        ok: false,
        error: 'Holesail connected without a valid local port.'
      }
    }

    try {
      await waitForJoinedRoomReady(boundPort, token, probe ? SHARED_NOTE_LOOK_MS : HOST_LOOK_MS)
    } catch {
      await stopHolesail()
      return { ok: false, noHost: true, error: 'Nobody has this note open right now.' }
    }

    rememberNotePort(roomKey, boundPort)
    room = {
      key: roomKey,
      role: 'client',
      localUrl: `http://${P2PMD_LOOPBACK_HOST}:${boundPort}`,
      host: P2PMD_LOOPBACK_HOST,
      port: boundPort,
      secure: holesailResult.info?.secure === true,
      udp: Boolean(udp),
      // For the app's editor only. The local port takes it out of each
      // request, so the host never sees it.
      token
    }

    return {
      ok: true,
      running: true,
      room: { ...room }
    }
  })
}

/**
 * Joins on the port this phone had the note on before, or else the one its
 * host advertises, as the desktop does: one address on every device. If that
 * port is taken here, or belongs to another server in the app, the system
 * picks one instead.
 */
async function connectOnNotePort ({ key, udp, log, token }) {
  // A note kept on 8989 got it from Holesail's default, not from its host, so
  // it is joined on its host's port instead when the host has one.
  const kept = findNotePort(key)
  const saved = kept === HOLESAIL_DEFAULT_PORT ? null : kept
  const preferred = await connectHolesail({ key, port: saved, hostPort: true, udp, log, token })
  if (preferred.ok && isUsableNotePort(preferred.info?.port)) return preferred
  if (preferred.ok) await stopHolesail()
  return connectHolesail({ key, anyPort: true, udp, log, token })
}

export function getP2pmdRoomStatus () {
  if (!room) {
    return {
      ok: true,
      running: false,
      room: null
    }
  }

  const serverStatus = getP2pmdServerStatus()
  const holesailStatus = getHolesailStatus()
  const running = room.role === 'host'
    ? serverStatus.running === true && holesailStatus.running === true
    : holesailStatus.running === true

  return {
    ok: true,
    running,
    room: {
      ...room
    }
  }
}

/**
 * Runs task(room) while no note is opening or closing, with the note open
 * now ({ key, role, port, token }) or null: an agent's write goes to the
 * open note or to this phone's copy of it (ai/agent-notes.mjs), and a note
 * opening in between would be made from the copy as it was before.
 */
export function whileP2pmdRoomSteady (task) {
  return withRoomTransition(() => task(room ? { ...room } : null))
}

export async function disconnectP2pmdRoom () {
  return withRoomTransition(disconnectRoomInternal)
}

async function disconnectRoomInternal () {
  deactivateP2pmdRoomSnapshot(room?.role === 'host' ? getDocumentSnapshot() : null)
  const results = await Promise.allSettled([
    stopHolesail(),
    stopP2pmdServer()
  ])

  room = null
  resetDocumentState()

  const failure = results.find((result) => result.status === 'rejected')
  if (failure?.status === 'rejected') {
    throw failure.reason
  }

  return {
    ok: true,
    running: false,
    room: null
  }
}

async function withRoomTransition (operation) {
  const previousTransition = roomTransition
  let release

  roomTransition = new Promise((resolve) => {
    release = resolve
  })

  await previousTransition

  try {
    return await operation()
  } finally {
    release()
  }
}

// Tries a fixed number of times, or, given a time budget, until it runs out.
async function waitForJoinedRoomReady (port, token, budgetMs = null) {
  let lastError = null
  const deadline = budgetMs === null ? null : Date.now() + budgetMs

  for (let attempt = 0; deadline === null ? attempt < JOIN_READY_ATTEMPTS : Date.now() < deadline; attempt++) {
    try {
      const timeoutMs = deadline === null
        ? JOIN_READY_REQUEST_TIMEOUT_MS
        : Math.min(JOIN_READY_REQUEST_TIMEOUT_MS, Math.max(500, deadline - Date.now()))
      if (await requestP2pmdStatus(port, token, timeoutMs)) return
    } catch (error) {
      lastError = error
    }

    await delay(JOIN_READY_DELAY_MS)
  }

  throw new Error(lastError?.message || 'Timed out waiting for joined P2PMD room.')
}

function requestP2pmdStatus (port, token, timeoutMs = JOIN_READY_REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let body = ''
    let settled = false

    const settle = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (error) reject(error)
      else resolve(value)
    }

    const req = http.request({
      host: P2PMD_LOOPBACK_HOST,
      port,
      method: 'GET',
      path: `/status?token=${token}`
    }, (res) => {
      res.on('data', (chunk) => {
        body += chunk.toString()
      })
      res.on('end', () => {
        try {
          const payload = JSON.parse(body || '{}')
          settle(null, isReadyStatusResponse(res.statusCode, payload))
        } catch {
          settle(null, false)
        }
      })
      res.on('error', settle)
    })

    req.on('error', settle)
    const timeout = setTimeout(() => {
      try {
        req.destroy()
      } catch {}
      settle(new Error('Timed out probing joined P2PMD room.'))
    }, timeoutMs)
    req.end()
  })
}

function delay (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isReadyStatusResponse (statusCode, payload) {
  if (statusCode < 200 || statusCode >= 300) return false

  // Mobile returns { ok: true, service: 'p2pmd', ... } while desktop returns
  // { peers, peerList, activityCount }. so Accept both valid P2PMD status shapes.
  if (payload?.ok === true) return true
  if (Number.isFinite(Number(payload?.peers))) return true
  if (Array.isArray(payload?.peerList)) return true

  return false
}
