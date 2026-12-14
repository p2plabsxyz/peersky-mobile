import { readHyperFile } from '../hyper/drive.mjs'
import {
  LOOPBACK_TOKEN_HEADER,
  createLoopbackToken,
  isLoopbackToken,
  isOwnLoopbackRequest
} from '../loopback-request.mjs'
import {
  applyDocumentUpdate,
  getEncodedDocumentState,
  getDocumentSnapshot,
  getDocumentState,
  getMaxDocumentLength,
  subscribeToDocumentUpdates,
  updateDocumentState
} from './document.mjs'
import { P2PMD_LOOPBACK_HOST } from './constants.mjs'
import { createP2pmdAiEdit } from './ai-edit.mjs'
import { createP2pmdAiText } from './ai-text.mjs'
import { createPeerActivityStore, createPeerPresenceStore } from './peers.mjs'
import { hasSlideBreaks } from './preview.mjs'
import { lineChangesFromDelta, newerLineAuthor, shiftLineAuthors } from './line-authors.mjs'
import ieeeBrowserScript from './ieee-runtime.mjs'
import katexCss from './katex-runtime.mjs'
import { P2PMD_SCIENTIFIC_STYLES } from './scientific.mjs'
import { MIN_TABLE_ZOOM, NOTE_PRINT_WIDTH, P2PMD_NOTE_STYLES } from './note-styles.mjs'
import { P2PMD_TEMPLATES } from './templates.mjs'
import { FUN_PEER_NAME_ADJECTIVES, FUN_PEER_NAME_ANIMALS } from './peer-names.mjs'
import { scheduleP2pmdRoomSnapshot } from './snapshots.mjs'
import yjsBrowserScript from './yjs-runtime.mjs'

let server = null
let serverInfo = null
let serverTransition = Promise.resolve()
let bareHttp = null
const eventClients = new Set()
const peerPresence = createPeerPresenceStore()
const peerActivity = createPeerActivityStore()
const editActivityTimers = new Map()
let keepaliveInterval = null
const EDIT_ACTIVITY_DEBOUNCE_MS = 1200
// Typing and cursor moves come several times a second from each person, and
// the people list carries everyone in the note, so sending it on each one grew
// with the square of the room. It goes out four times a second, and less often
// in a big room: once a second at 100 people. Joins and leaves go out at once.
const PEER_LIST_INTERVAL_MS = 250
const PEER_LIST_MS_PER_PERSON = 10
// The whole note as text, which an editor reads line authors from. Edits go
// out as Yjs changes the moment they land; the whole note with each one as
// well grew with the note and the room.
const DOCUMENT_BROADCAST_MS = 500
const DOCUMENT_MS_PER_PERSON = 20
let peerStateTimer = null
let documentBroadcastTimer = null
const P2PMD_SLIDES_TEMPLATE = `# Welcome to Your Presentation

Your first slide content goes here

<!-- Speaker notes: Introduce yourself and the topic -->

---

# Slide 2: Key Points

- Point 1
- Point 2
- Point 3

<!-- Speaker notes: Elaborate on each point -->

---

# Slide 3: More Content

Add your content here

<!-- Speaker notes: Add additional context -->

---

# Thank You!

Any questions?

<!-- Speaker notes: Open floor for Q&A -->`

subscribeToDocumentUpdates(({ origin, update }) => {
  // The note as it is when the snapshot is saved, after a pause, rather than
  // put together on every edit.
  scheduleP2pmdRoomSnapshot(getDocumentSnapshot)
  if (origin !== 'line-attribution-update') {
    broadcastEvent('yjsupdate', update)
  }
  scheduleDocumentBroadcast()
})

function scheduleDocumentBroadcast () {
  if (documentBroadcastTimer) return
  documentBroadcastTimer = setTimeout(() => {
    documentBroadcastTimer = null
    if (eventClients.size > 0) broadcastEvent('update', JSON.stringify(getDocumentState()))
  }, Math.max(DOCUMENT_BROADCAST_MS, eventClients.size * DOCUMENT_MS_PER_PERSON))
}

// preferredPort: the one this note was on before, so its address stays the
// same. If something else has it now, the system picks another. Tests pass
// Node's http as httpImpl, since Bare's HTTP does not load under Node.
export async function startP2pmdServer ({ preferredPort = null, httpImpl: testHttp = null } = {}) {
  return withServerTransition(async () => {
    if (server && serverInfo) {
      return {
        ok: true,
        running: true,
        ...serverInfo
      }
    }

    const httpImpl = testHttp || await getBareHttp()
    // A new token each run, for the app's editor and the note's tunnel.
    const token = createLoopbackToken()
    let instance = createP2pmdHttpServer({ httpImpl, token })

    try {
      let address
      try {
        address = await listen(instance, preferredPort || 0)
      } catch (error) {
        if (!preferredPort) throw error
        try { instance.close() } catch {}
        instance = createP2pmdHttpServer({ httpImpl, token })
        address = await listen(instance, 0)
      }
      const port = typeof address === 'object' && address ? address.port : null

      if (!Number.isInteger(port) || port < 1) {
        throw new Error('P2PMD server started without a valid port')
      }

      server = instance
      serverInfo = {
        host: P2PMD_LOOPBACK_HOST,
        port,
        localUrl: `http://${P2PMD_LOOPBACK_HOST}:${port}`,
        token
      }

      return {
        ok: true,
        running: true,
        ...serverInfo
      }
    } catch (error) {
      try {
        instance.close()
      } catch {}

      throw error
    }
  })
}

export function createP2pmdHttpServer ({ httpImpl, token } = {}) {
  if (!httpImpl?.createServer) {
    throw new Error('P2PMD HTTP server requires an HTTP implementation.')
  }
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('P2PMD HTTP server requires a token.')
  }

  if (eventClients.size === 0) resetPeerState()
  return httpImpl.createServer((req, res) => handleRequest(req, res, token))
}

export function getP2pmdServerStatus () {
  if (!server || !serverInfo) {
    return {
      ok: true,
      running: false
    }
  }

  return {
    ok: true,
    running: true,
    ...serverInfo
  }
}

export async function stopP2pmdServer () {
  return withServerTransition(stopServerInternal)
}

async function stopServerInternal () {
  if (!server) {
    serverInfo = null
    closeEventClients()
    return {
      ok: true,
      running: false
    }
  }

  const existing = server
  server = null
  serverInfo = null
  closeEventClients()

  await new Promise((resolve, reject) => {
    existing.close((error) => {
      if (error) reject(error)
      else resolve()
    })
  })

  return {
    ok: true,
    running: false
  }
}

async function getBareHttp () {
  if (!bareHttp) {
    const module = await import('bare-http1')
    bareHttp = module.default || module
  }

  return bareHttp
}

// Desktop P2PMD runs at peersky://p2p and reaches a room on this phone
// through its own Holesail port.
const DESKTOP_P2PMD_ORIGINS = ['peersky://p2p']

function handleRequest (req, res, token) {
  const pathname = String(req.url || '/').split('?')[0]

  // Remote peers arrive through Holesail on their own loopback port, so only a
  // web page on another origin is turned away here.
  if (!isOwnLoopbackRequest(req, { allowOrigins: DESKTOP_P2PMD_ORIGINS })) {
    sendJson(res, 403, { ok: false, error: 'Forbidden' })
    return
  }
  const origin = req.headers?.origin
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }

  if (req.method === 'OPTIONS') {
    sendEmpty(res, 204)
    return
  }

  // Another app on the phone can reach this port and send any header it
  // likes, so the loopback check alone let it read and rewrite the open note.
  // Everything but the editor page, which is the app's own code and holds
  // nothing, needs the token.
  const editorPage = req.method === 'GET' && (pathname === '/' || pathname === '/index.html')
  if (!editorPage && !hasRoomToken(req, token)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden' })
    return
  }

  if (req.method === 'GET' && pathname === '/status') {
    sendJson(res, 200, {
      ok: true,
      service: 'p2pmd',
      running: true,
      peers: getPeerCount(),
      peerList: getPeerList(),
      activityCount: getPeerActivity().length
    })
    return
  }

  if (req.method === 'POST' && pathname === '/presence') {
    readJsonBody(req)
      .then((body) => {
        upsertPeerPresence(body)
        schedulePeerStateBroadcast()
        sendJson(res, 200, {
          ok: true,
          peers: getPeerCount()
        })
      })
      .catch((error) => {
        sendJson(res, error.statusCode || 400, {
          ok: false,
          error: error.message
        })
      })
    return
  }

  if (req.method === 'GET' && pathname === '/activity') {
    sendJson(res, 200, {
      ok: true,
      activity: getPeerActivity(150)
    })
    return
  }

  if (req.method === 'GET' && pathname === '/hyper/file') {
    const url = getQueryParam(req.url, 'url')
    readHyperFile({ url })
      .then((result) => {
        if (!result.ok) {
          sendJson(res, result.status || 400, {
            ok: false,
            error: result.error || 'Unable to read Hyper file'
          })
          return
        }

        sendBinary(res, result.status || 200, result.bytes, result.contentType)
      })
      .catch((error) => {
        sendJson(res, 400, {
          ok: false,
          error: error.message
        })
      })
    return
  }

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    sendHtml(res, 200, getFoundationPage())
    return
  }

  if (req.method === 'GET' && pathname === '/doc') {
    sendJson(res, 200, getDocumentState())
    return
  }

  if (req.method === 'GET' && pathname === '/doc/yjsstate') {
    sendJson(res, 200, {
      yjsState: getEncodedDocumentState()
    })
    return
  }

  if (req.method === 'POST' && pathname === '/doc/update') {
    readJsonBody(req)
      .then((body) => {
        const result = applyDocumentUpdate(body.update, body.lineAttributions ?? body.lineAuthors)
        if (result.ok) {
          const peerKey = upsertPeerPresence(body)
          schedulePeerStateBroadcast()
          scheduleEditActivity(peerKey, body)
        }
        sendJson(res, result.ok ? 200 : 400, result)
      })
      .catch((error) => {
        sendJson(res, error.statusCode || 400, {
          ok: false,
          error: error.message
        })
      })
    return
  }

  if (req.method === 'POST' && pathname === '/doc') {
    readJsonBody(req)
      .then((body) => {
        const result = updateDocumentState(body.content, body.lineAttributions ?? body.lineAuthors)
        if (result.ok) {
          const peerKey = upsertPeerPresence(body)
          schedulePeerStateBroadcast()
          scheduleEditActivity(peerKey, body)
        }
        sendJson(res, result.ok ? 200 : 400, result)
      })
      .catch((error) => {
        sendJson(res, error.statusCode || 400, {
          ok: false,
          error: error.message
        })
      })
    return
  }

  if (req.method === 'GET' && pathname === '/events') {
    openEventStream(req, res)
    return
  }

  sendJson(res, 404, {
    ok: false,
    error: 'Not found'
  })
}

function listen (instance, port = 0) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      instance.off('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      instance.off('error', onError)
      resolve(instance.address())
    }

    instance.once('error', onError)
    instance.once('listening', onListening)
    instance.listen(port, P2PMD_LOOPBACK_HOST)
  })
}

function sendJson (res, statusCode, body) {
  const payload = JSON.stringify(body)
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  setCorsHeaders(res)
  res.setHeader('Connection', 'close')
  res.end(payload)
}

function sendHtml (res, statusCode, body) {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  setCorsHeaders(res)
  res.setHeader('Connection', 'close')
  res.end(body)
}

function sendBinary (res, statusCode, body, contentType = 'application/octet-stream') {
  res.statusCode = statusCode
  res.setHeader('Content-Type', contentType)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  setCorsHeaders(res)
  res.setHeader('Connection', 'close')
  res.end(body)
}

function sendEmpty (res, statusCode) {
  res.statusCode = statusCode
  setCorsHeaders(res)
  res.setHeader('Connection', 'close')
  res.end()
}

function setCorsHeaders (res) {
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
}

function openEventStream (req, res) {
  const peerPayload = readPeerFromEventRequest(req)

  res.statusCode = 200
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  setCorsHeaders(res)
  res.flushHeaders()

  const client = {
    res,
    peerKey: upsertPeerPresence(peerPayload)
  }

  eventClients.add(client)
  writeEvent(res, 'peers', String(getPeerCount()))
  writeEvent(res, 'yjsupdate', getEncodedDocumentState())
  writeEvent(res, 'update', JSON.stringify(getDocumentState()))
  writeEvent(res, 'peerlist', JSON.stringify(getPeerList()))
  writeEvent(res, 'activity', JSON.stringify(getPeerActivity(100)))
  const joinActivity = peerActivity.add({
    ...peerPayload,
    type: 'join'
  })
  broadcastPeerState()
  broadcastActivity(joinActivity)

  res.on('close', () => {
    removeEventClient(client)
  })

  if (!keepaliveInterval) {
    keepaliveInterval = setInterval(() => {
      broadcastRaw(':keepalive\n\n')
    }, 20000)
  }
}

function broadcastEvent (event, data) {
  broadcastRaw(`event: ${event}\ndata: ${data}\n\n`)
}

function broadcastRaw (payload) {
  let removed = false

  for (const client of [...eventClients]) {
    try {
      client.res.write(payload)
    } catch (error) {
      console.error('[p2pmd] Removing SSE client after write failure:', error)
      if (removeEventClient(client, false)) removed = true
    }
  }

  if (removed && eventClients.size > 0) broadcastPeerState()

  if (eventClients.size === 0 && keepaliveInterval) {
    clearInterval(keepaliveInterval)
    keepaliveInterval = null
  }
}

function writeEvent (res, event, data) {
  res.write(`event: ${event}\ndata: ${data}\n\n`)
}

function closeEventClients () {
  if (keepaliveInterval) {
    clearInterval(keepaliveInterval)
    keepaliveInterval = null
  }

  for (const client of [...eventClients]) {
    removeEventClient(client, false)
  }
  resetPeerState()
}

function removeEventClient (client, shouldBroadcast = true) {
  const departingPeer = getPeerByKey(client.peerKey)
  const deleted = eventClients.delete(client)

  try {
    client.res.end()
  } catch {}

  const peerRemoved = deleted && prunePeerPresence(client.peerKey)

  if (peerRemoved) {
    const editTimer = editActivityTimers.get(client.peerKey)
    if (editTimer) clearTimeout(editTimer)
    editActivityTimers.delete(client.peerKey)
  }

  if (deleted && shouldBroadcast) {
    broadcastPeerState()
    if (peerRemoved && departingPeer) {
      broadcastActivity(peerActivity.add({
        ...departingPeer,
        type: 'leave'
      }))
    }
  }

  if (eventClients.size === 0 && keepaliveInterval) {
    clearInterval(keepaliveInterval)
    keepaliveInterval = null
  }

  return deleted
}

function prunePeerPresence (peerKey) {
  return peerPresence.prune(peerKey, getActivePeerKeys())
}

function broadcastPeerState () {
  if (peerStateTimer) {
    clearTimeout(peerStateTimer)
    peerStateTimer = null
  }
  broadcastEvent('peers', String(getPeerCount()))
  broadcastEvent('peerlist', JSON.stringify(peerPresence.takePeerListUpdate(getActivePeerKeys())))
}

function schedulePeerStateBroadcast () {
  if (peerStateTimer) return
  peerStateTimer = setTimeout(() => {
    peerStateTimer = null
    broadcastPeerState()
  }, Math.max(PEER_LIST_INTERVAL_MS, eventClients.size * PEER_LIST_MS_PER_PERSON))
}

function broadcastActivity (activity) {
  if (!activity) return
  broadcastEvent('activity', JSON.stringify(activity))
}

function getPeerList () {
  return peerPresence.getPeerList(getActivePeerKeys())
}

function getPeerByKey (peerKey) {
  if (!peerKey) return null
  return peerPresence.getPeerList(new Set([peerKey]))[0] || null
}

function getPeerActivity (limit) {
  return peerActivity.getActivity(limit)
}

function getPeerCount () {
  return peerPresence.getPeerCount(getActivePeerKeys())
}

function getActivePeerKeys () {
  const activePeerKeys = new Set()

  for (const client of eventClients) {
    if (client.peerKey) activePeerKeys.add(client.peerKey)
  }

  return activePeerKeys
}

function readPeerFromEventRequest (req) {
  const params = readQueryParams(req.url)
  const latexMode = params.get('latexModeEnabled')

  return {
    clientId: params.get('clientId') || undefined,
    role: params.get('role') || undefined,
    name: params.get('name') || undefined,
    color: params.get('color') || undefined,
    latexModeEnabled: latexMode === 'true' ? true : latexMode === 'false' ? false : undefined
  }
}

function upsertPeerPresence (payload) {
  return peerPresence.upsert(payload)
}

function scheduleEditActivity (peerKey, payload = {}) {
  if (!peerKey) return
  const existing = editActivityTimers.get(peerKey)
  if (existing) clearTimeout(existing)

  const timer = setTimeout(() => {
    editActivityTimers.delete(peerKey)
    const activePeer = getPeerByKey(peerKey)
    const peer = activePeer || payload
    broadcastActivity(peerActivity.add({
      ...peer,
      cursorLine: payload.cursorLine ?? peer?.cursorLine,
      cursorColumn: payload.cursorColumn ?? peer?.cursorColumn,
      type: 'edit'
    }))
    if (activePeer) {
      upsertPeerPresence({ ...activePeer, isTyping: false })
      schedulePeerStateBroadcast()
    }
  }, EDIT_ACTIVITY_DEBOUNCE_MS)
  editActivityTimers.set(peerKey, timer)
}

function resetPeerState () {
  for (const timer of editActivityTimers.values()) clearTimeout(timer)
  editActivityTimers.clear()
  if (peerStateTimer) clearTimeout(peerStateTimer)
  if (documentBroadcastTimer) clearTimeout(documentBroadcastTimer)
  peerStateTimer = null
  documentBroadcastTimer = null
  peerPresence.clear()
  peerActivity.clear()
}

function readJsonBody (req) {
  const maxBodyLength = getMaxDocumentLength() * 2

  return new Promise((resolve, reject) => {
    let body = ''
    let settled = false

    req.on('data', (chunk) => {
      if (settled) return

      body += chunk.toString()
      if (body.length > maxBodyLength) {
        settled = true
        reject(createHttpError(413, 'Request body is too large.'))
      }
    })

    req.on('end', () => {
      if (settled) return
      settled = true

      try {
        resolve(JSON.parse(body || '{}'))
      } catch {
        reject(createHttpError(400, 'Invalid JSON request body.'))
      }
    })

    req.on('error', (error) => {
      if (settled) return
      settled = true
      reject(createHttpError(400, error.message || 'Unable to read request body.'))
    })
  })
}

// The page sends its name as a form query, where a space is a +. The URL in
// the phone's runtime left the + in, and "Test Sparrow" joined as
// "Test+Sparrow". The query is read here as a form is.
export function readQueryParams (rawUrl) {
  const params = new Map()
  const query = String(rawUrl || '').split('#')[0]
  const start = query.indexOf('?')
  if (start === -1) return params

  for (const field of query.slice(start + 1).split('&')) {
    if (!field) continue
    const sequence = field.replace(/[+]/g, ' ')
    const split = sequence.indexOf('=')
    try {
      const name = decodeURIComponent(split === -1 ? sequence : sequence.slice(0, split))
      const value = split === -1 ? '' : decodeURIComponent(sequence.slice(split + 1))
      if (!params.has(name)) params.set(name, value)
    } catch {}
  }
  return params
}

function createHttpError (statusCode, message) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function getQueryParam (rawUrl, key) {
  try {
    const parsed = new URL(String(rawUrl || '/'), 'http://127.0.0.1')
    return parsed.searchParams.get(key) || ''
  } catch {
    return ''
  }
}

// This phone's editor puts the token in the address of each request. The
// note's tunnel puts it in a header on the first request of each connection,
// which is all one carries: every answer here but the event stream closes the
// connection, and the stream lasts as long as the connection does.
function hasRoomToken (req, token) {
  const header = req.headers?.[LOOPBACK_TOKEN_HEADER.toLowerCase()]
  return isLoopbackToken(Array.isArray(header) ? header[0] : header, token) ||
    isLoopbackToken(getQueryParam(req.url, 'token'), token)
}

export function getP2pmdEditorPage () {
  const serializedTemplates = JSON.stringify(P2PMD_TEMPLATES).replace(/</g, '\\u003c')
  // The page runs the very same function the renderer splits with, rather
  // than its own copy of the rule. They drifted apart once already.
  const embeddedSlideBreakCheck = hasSlideBreaks.toString().replace(/<\/script/gi, '<\\/script')
  const embeddedLineAuthors = [lineChangesFromDelta, shiftLineAuthors, newerLineAuthor]
    .map((fn) => fn.toString())
    .join('\n\n')
    .replace(/<\/script/gi, '<\\/script')
  const serializedSlidesTemplate = JSON.stringify(P2PMD_SLIDES_TEMPLATE).replace(/</g, '\\u003c')
  const serializedFunNameWords = JSON.stringify([FUN_PEER_NAME_ADJECTIVES, FUN_PEER_NAME_ANIMALS]).replace(/</g, '\\u003c')
  const embeddedIeeeBrowserScript = ieeeBrowserScript.replace(/<\/script/gi, '<\\/script')
  // Local AI: the same rules the tests run (ai-text.mjs).
  const embeddedAiText = createP2pmdAiText.toString().replace(/<\/script/gi, '<\\/script')
  // An edit kept to the part it is about, as the desktop does it (ai-edit.mjs).
  const embeddedAiEdit = createP2pmdAiEdit.toString().replace(/<\/script/gi, '<\\/script')
  const embeddedYjsScript = yjsBrowserScript.replace(/<\/script/gi, '<\\/script')

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <title>P2PMD</title>
    <style>
      /* Dark is the default because the editor opens dark. Light is a full
         palette below, not a filter over this one. Every colour in this
         stylesheet is a token: a literal anywhere else is a colour that
         cannot follow the theme. */
      :root {
        --page: #1f2027;
        --panel-deep: #202128;
        --panel-sunken: #23252d;
        --panel-raised: #292b34;
        --panel-hover: #30333e;
        --well: #181a20;
        --sheet: #24262f;
        --chip: #454a58;

        --ink: #f1f2f7;
        --ink-strong: #ffffff;
        --ink-muted: #aeb3c3;
        --ink-faint: #6f7484;
        --ink-code: #d8dcff;

        --line: #3a3d49;
        --line-strong: #454a58;
        --grabber: #626777;

        --accent: #2f80ed;
        --accent-ink: #8fc1ff;
        --accent-tint: #263d5e;
        --accent-line: rgba(89, 166, 255, .5);

        --local: #f2d35b;
        --local-ink: #b8a95a;
        --remote: #59a6ff;
        /* A note in the preview (note-styles.mjs). */
        --note-ink: var(--ink);
        --note-muted: var(--ink-muted);
        --note-line: var(--line);
        --note-quote-line: var(--line);
        --note-head: var(--panel-raised);
        --note-link: var(--remote);
        --remote-ink: #6aa5ea;
        --on-peer: #ffffff;
        --danger: #f07a88;

        --badge-host-bg: #1d6045;
        --badge-host-ink: #d4f8e8;
        --badge-client-bg: #5b421e;
        --badge-client-ink: #ffe0a3;

        --scrim: rgba(8, 9, 13, .62);
        --shadow-strong: rgba(0, 0, 0, .42);
        --shadow-soft: rgba(0, 0, 0, .38);

        /* Slides stay paper in both themes. A deck is projected at a room,
           not read in bed, and a dark slide is someone else's problem to
           print. These deliberately do not flip. */
        --slide-paper: #f7f7f5;
        --slide-ink: #202124;
        --slide-ink-muted: #3c4043;
        --slide-chip: #e4e7ec;
        --slide-control: rgba(32, 33, 36, 0.12);
        --slide-control-soft: rgba(32, 33, 36, 0.1);
        --slide-code-bg: #202128;
        --slide-code-ink: #f1f2f7;

        --ui-font: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        --editor-font: "FontWithASyntaxHighlighter", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
        --editor-font-size: 16px;
        /* Whole pixels: WebKit draws a textarea's lines at a whole number of
           pixels, so at 24.8px the note's lines were 24px apart while the line
           numbers beside them were 24.8px, and the numbers slid 0.8px further
           down with every line. */
        --editor-line-height: 24px;
      }

      /* The app tells the page which theme it is in, because the browser has
         its own light/dark/system setting and the WebView cannot see it.
         The media query is the fallback for whatever arrives first. */
      :root[data-theme="light"],
      :root:not([data-theme="dark"]) {
        color-scheme: light;
      }
      :root[data-theme="dark"] { color-scheme: dark; }

      @media (prefers-color-scheme: light) {
        :root:not([data-theme="dark"]) {
          --page: #f5f8ff;
          --panel-deep: #ffffff;
          --panel-sunken: #eef3fb;
          --panel-raised: #ffffff;
          --panel-hover: #e8f0fb;
          --well: #eef1f7;
          --sheet: #ffffff;
          --chip: #e2e8f4;

          --ink: #1f2a44;
          --ink-strong: #0f172a;
          --ink-muted: #687086;
          --ink-faint: #97a1b5;
          --ink-code: #3f3f8f;

          --line: #dbe6f6;
          --line-strong: #c3d3ea;
          --grabber: #c3d3ea;

          --accent: #1f6fd1;
          --accent-ink: #1a5fb4;
          --accent-tint: #e5f0ff;
          --accent-line: rgba(31, 111, 209, .45);

          --local: #b8860b;
          --local-ink: #8a6d1f;
          --remote: #1f6fd1;
          /* A note in the preview has its PDF's colours (note-styles.mjs). */
          --note-ink: #111111;
          --note-muted: #374151;
          --note-line: #c9ccd1;
          --note-quote-line: #d1d5db;
          --note-head: #f2f3f5;
          --note-link: LinkText;
          --remote-ink: #1a5fb4;
          --on-peer: #ffffff;
          --danger: #c62f45;

          --badge-host-bg: #d4f8e8;
          --badge-host-ink: #12503a;
          --badge-client-bg: #ffe8c2;
          --badge-client-ink: #6b4a12;

          --scrim: rgba(31, 42, 68, .38);
          --shadow-strong: rgba(31, 42, 68, .18);
          --shadow-soft: rgba(31, 42, 68, .16);
        }
      }

      /* Repeated rather than shared with the media query above: a light
         palette defined only inside the query would never win when the app
         asks for light on a phone set to dark. */
      :root[data-theme="light"] {
        --page: #f5f8ff;
        --panel-deep: #ffffff;
        --panel-sunken: #eef3fb;
        --panel-raised: #ffffff;
        --panel-hover: #e8f0fb;
        --well: #eef1f7;
        --sheet: #ffffff;
        --chip: #e2e8f4;

        --ink: #1f2a44;
        --ink-strong: #0f172a;
        --ink-muted: #687086;
        --ink-faint: #97a1b5;
        --ink-code: #3f3f8f;

        --line: #dbe6f6;
        --line-strong: #c3d3ea;
        --grabber: #c3d3ea;

        --accent: #1f6fd1;
        --accent-ink: #1a5fb4;
        --accent-tint: #e5f0ff;
        --accent-line: rgba(31, 111, 209, .45);

        --local: #b8860b;
        --local-ink: #8a6d1f;
        --remote: #1f6fd1;
        /* A note in the preview has its PDF's colours (note-styles.mjs). */
        --note-ink: #111111;
        --note-muted: #374151;
        --note-line: #c9ccd1;
        --note-quote-line: #d1d5db;
        --note-head: #f2f3f5;
        --note-link: LinkText;
        --remote-ink: #1a5fb4;
        --on-peer: #ffffff;
        --danger: #c62f45;

        --badge-host-bg: #d4f8e8;
        --badge-host-ink: #12503a;
        --badge-client-bg: #ffe8c2;
        --badge-client-ink: #6b4a12;

        --scrim: rgba(31, 42, 68, .38);
        --shadow-strong: rgba(31, 42, 68, .18);
        --shadow-soft: rgba(31, 42, 68, .16);
      }
      body {
        box-sizing: border-box;
        margin: 0;
        width: 100vw;
        height: 100vh;
        padding: 0;
        background: var(--page);
        color: var(--ink);
        font-family: var(--ui-font);
        overflow: hidden;
        -webkit-touch-callout: none;
      }
      body.preview-mode {
        height: auto;
        min-height: 100vh;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
      }
      p { line-height: 1.5; }
      code { color: var(--accent); }
      /* While the keyboard is up, the page ends where the Markdown bar over
         the keyboard starts (--keyboard-cover, syncKeyboardToolbar), so the
         line being typed is never under the bar or the keyboard. */
      .app-shell {
        display: flex;
        flex-direction: column;
        width: 100vw;
        height: calc(100vh - var(--keyboard-cover, 0px));
      }
      /* Little room left over the keyboard, as on a phone held sideways:
         the bar at the top steps aside (the bar over the keyboard has the
         formatting), and the note's margins get smaller, so the line being
         typed still fits. */
      body.keyboard-compact #formatting-toolbar,
      body.keyboard-compact #template-menu { display: none; }
      body.keyboard-compact textarea { padding-top: 4px; padding-bottom: 4px; }
      body.keyboard-compact #line-gutter { top: 4px; }
      body.preview-mode .app-shell {
        height: auto;
        min-height: 100vh;
      }
      .editor-card {
        display: flex;
        flex: 1;
        flex-direction: column;
        padding: 0;
        border: 0;
        border-radius: 0;
        background: var(--panel-deep);
        box-shadow: none;
      }
      body.preview-mode .editor-card {
        min-height: 100vh;
      }
      .editor-frame {
        display: grid;
        grid-template-columns: 44px minmax(0, 1fr);
        flex: 1;
        align-items: stretch;
        border: 0;
        border-radius: 0;
        background: var(--panel-deep);
        overflow: hidden;
      }
      #line-gutter-wrap {
        position: relative;
        min-height: 0;
        border-right: 1px solid var(--line);
        background: var(--panel-sunken);
        overflow: hidden;
      }
      #line-gutter {
        position: absolute;
        top: 14px;
        right: 0;
        left: 0;
        color: var(--ink-faint);
        font: var(--editor-font-size)/var(--editor-line-height) var(--editor-font);
        text-align: right;
      }
      .gutter-line {
        box-sizing: border-box;
        min-height: var(--editor-line-height);
        padding: 0 6px 0 3px;
        border-right: 3px solid transparent;
      }
      .gutter-line.local {
        border-right-color: var(--local);
        color: var(--local-ink);
        font-weight: 700;
      }
      .gutter-line.remote {
        border-right-color: var(--remote);
        color: var(--remote-ink);
        font-weight: 700;
      }
      /* Everyone else's caret, drawn over the editor in the same grid cell. */
      .editor-frame > #line-gutter-wrap { grid-column: 1; grid-row: 1; }
      .editor-frame > textarea { grid-column: 2; grid-row: 1; }
      #peer-carets {
        position: relative;
        grid-column: 2;
        grid-row: 1;
        min-width: 0;
        min-height: 0;
        overflow: hidden;
        pointer-events: none;
      }
      .peer-caret {
        position: absolute;
        width: 3px;
        margin-left: -1px;
        border-radius: 2px;
        background: var(--peer-color);
        transition: opacity .35s ease;
      }
      .peer-caret.idle { opacity: .55; }
      .peer-caret::after {
        content: attr(data-name);
        position: absolute;
        bottom: calc(100% + 2px);
        left: 0;
        max-width: 160px;
        overflow: hidden;
        padding: 1px 5px;
        border-radius: 4px;
        background: var(--peer-color);
        color: var(--on-peer);
        font: 700 11px/15px -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .peer-caret.name-below::after { top: calc(100% + 2px); bottom: auto; }
      #caret-measure {
        position: fixed;
        top: 0;
        left: 0;
        visibility: hidden;
        pointer-events: none;
        white-space: pre;
      }
      textarea {
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        min-height: 0;
        padding: 14px 8px;
        border: 0;
        border-radius: 0;
        background: var(--panel-deep);
        color: var(--ink);
        caret-color: var(--remote);
        font: var(--editor-font-size)/var(--editor-line-height) var(--editor-font);
        white-space: pre;
        overflow-wrap: normal;
        resize: none;
        overflow: auto;
        -webkit-user-select: text;
        user-select: text;
      }
      textarea:focus {
        outline: none;
      }
      #preview {
        box-sizing: border-box;
        flex: 1;
        min-height: 0;
        padding: 18px;
        border: 0;
        border-radius: 0;
        background: var(--panel-deep);
        color: var(--ink);
        overflow: auto;
      }
      body.preview-mode #preview {
        flex: none;
        min-height: 100vh;
        overflow: visible;
        touch-action: pan-y;
      }
      /* A research paper's pages look as Export PDF prints them: the note's own
         styles below are for a plain note, and they gave its code and figures
         the editor's dark boxes and moved its headings and tables. The pages
         are white in both themes, so the browser's own colours are the light
         ones too: in dark, its links were a pale blue on white. */
      #preview.p2pmd-ieee-preview { overflow-wrap: normal; color-scheme: light; }
      /* A note's own look is P2PMD_NOTE_STYLES (note-styles.mjs), the same
         one its Export PDF and Publish have. Its colours are the --note-*
         tokens: the theme's in the dark palette, the PDF's in the light. */
      #preview.p2pmd-note { color: var(--note-ink); }
      /* Nothing styled tables, so a four-column timesheet was squeezed into the
         width of the phone and every heading came out one letter per line. The
         table keeps its own width and scrolls sideways instead. */
      #slides-preview table {
        display: block;
        max-width: 100%;
        margin: 0.9em 0;
        border-collapse: collapse;
        overflow-x: auto;
        overscroll-behavior-x: contain;
        -webkit-overflow-scrolling: touch;
      }
      #slides-preview th,
      #slides-preview td {
        box-sizing: border-box;
        min-width: 7ch;
        padding: 8px 11px;
        border: 1px solid var(--line);
        text-align: left;
        vertical-align: top;
        overflow-wrap: normal;
      }
      /* Headings name the column, so they set its width rather than wrapping. */
      #slides-preview th {
        background: var(--panel-raised);
        font-weight: 700;
        white-space: nowrap;
      }
      /* A prose column still has to be readable rather than one endless line. */
      #slides-preview td { max-width: 46ch; }
      #slides-preview {
        position: relative;
        box-sizing: border-box;
        flex: 1;
        min-height: 0;
        background: var(--slide-paper);
        color: var(--slide-ink);
        overflow: hidden;
        touch-action: pan-y;
        -webkit-user-select: text;
        user-select: text;
      }
      #slides-content {
        width: 100%;
        height: 100%;
      }
      #slides-preview .slide {
        box-sizing: border-box;
        display: none;
        width: 100%;
        height: 100%;
        padding: clamp(26px, 7vw, 68px) clamp(54px, 11vw, 100px);
        overflow: auto;
        color: var(--slide-ink);
        text-align: center;
        flex-direction: column;
        align-items: center;
        justify-content: flex-start;
        animation: slide-enter 180ms ease-out;
        -webkit-overflow-scrolling: touch;
      }
      #slides-preview .slide.active { display: flex; }
      #slides-preview .slide > * { max-width: min(100%, 920px); }
      #slides-preview .slide > :first-child { margin-top: auto; }
      #slides-preview .slide > :last-child { margin-bottom: auto; }
      #slides-preview h1 {
        margin: 0 0 0.65em;
        font-size: clamp(2rem, 8vw, 4.25rem);
        line-height: 1.08;
        letter-spacing: -0.035em;
      }
      #slides-preview h2 {
        margin: 0 0 0.65em;
        font-size: clamp(1.65rem, 6.5vw, 3.35rem);
        line-height: 1.12;
      }
      #slides-preview h3 {
        font-size: clamp(1.35rem, 5vw, 2.5rem);
        line-height: 1.18;
      }
      #slides-preview p,
      #slides-preview ul,
      #slides-preview ol {
        margin-top: 0.55em;
        margin-bottom: 0.55em;
        font-size: clamp(1rem, 3.7vw, 1.55rem);
        line-height: 1.55;
      }
      #slides-preview ul,
      #slides-preview ol { text-align: left; }
      #slides-preview pre {
        box-sizing: border-box;
        width: min(100%, 920px);
        padding: 14px;
        border-radius: 9px;
        background: var(--slide-code-bg);
        color: var(--slide-code-ink);
        overflow: auto;
        text-align: left;
      }
      #slides-preview code { font-family: var(--editor-font); }
      #slides-preview :not(pre) > code {
        padding: 0.12em 0.32em;
        border-radius: 5px;
        background: var(--slide-chip);
      }
      #slides-preview blockquote {
        margin-right: auto;
        margin-left: auto;
        padding-left: 14px;
        border-left: 4px solid var(--accent);
        text-align: left;
      }
      #slides-preview img,
      #slides-preview video {
        display: block;
        max-width: 100%;
        max-height: 54vh;
        margin: 0.75rem auto;
        object-fit: contain;
      }
      .slides-nav {
        position: absolute;
        top: 50%;
        z-index: 2;
        display: grid;
        width: 44px;
        height: 44px;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: var(--slide-control);
        color: var(--slide-ink);
        font: 700 28px/1 var(--ui-font);
        place-items: center;
        transform: translateY(-50%);
        touch-action: manipulation;
      }
      .slides-nav:disabled { opacity: 0.28; }
      #slides-prev { left: 6px; }
      #slides-next { right: 6px; }
      #slides-progress {
        position: absolute;
        right: 0;
        bottom: 0;
        left: 0;
        z-index: 2;
        height: 4px;
        background: var(--slide-control);
      }
      #slides-progress-value {
        display: block;
        width: 0;
        height: 100%;
        background: var(--accent);
        transition: width 180ms ease-out;
      }
      #slides-counter {
        position: absolute;
        right: 10px;
        bottom: 12px;
        z-index: 2;
        padding: 5px 9px;
        border-radius: 999px;
        background: var(--slide-control-soft);
        color: var(--slide-ink-muted);
        font: 700 12px/1 var(--ui-font);
      }
      #slides-exit {
        position: absolute;
        top: 8px;
        right: 8px;
        z-index: 3;
        display: none;
        width: 38px;
        height: 38px;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: var(--slide-control);
        color: var(--slide-ink);
        font: 600 24px/1 var(--ui-font);
        place-items: center;
      }
      #peer-dashboard-backdrop {
        position: fixed;
        inset: 0;
        z-index: 20;
        display: flex;
        align-items: flex-end;
        background: var(--scrim);
      }
      #peer-dashboard-backdrop[hidden] { display: none; }
      #peer-dashboard {
        box-sizing: border-box;
        width: 100%;
        max-height: min(86dvh, 760px);
        border: 1px solid var(--line-strong);
        border-bottom: 0;
        border-radius: 20px 20px 0 0;
        background: var(--sheet);
        color: var(--ink);
        box-shadow: 0 -18px 48px var(--shadow-strong);
        overflow: hidden;
      }
      .peer-dashboard-handle {
        width: 38px;
        height: 4px;
        margin: 8px auto 2px;
        border-radius: 999px;
        background: var(--grabber);
      }
      .peer-dashboard-header {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 14px 12px;
        border-bottom: 1px solid var(--line);
      }
      .peer-dashboard-header h2 {
        margin: 0;
        font: 800 18px/1.25 var(--ui-font);
      }
      #peer-dashboard-close {
        width: 38px;
        height: 38px;
        margin-left: auto;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: var(--panel-hover);
        color: var(--ink);
        font: 500 26px/1 var(--ui-font);
      }
      .peer-dashboard-body {
        max-height: calc(min(86dvh, 760px) - 72px);
        padding: 14px;
        overflow-y: auto;
        overscroll-behavior: contain;
        -webkit-overflow-scrolling: touch;
      }
      .peer-dashboard-room {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        margin-bottom: 12px;
      }
      #peer-dashboard-room-key {
        min-width: 0;
        color: var(--ink-muted);
        font: 12px/1.4 var(--editor-font);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .peer-role-badge {
        flex: 0 0 auto;
        padding: 3px 8px;
        border-radius: 999px;
        background: var(--chip);
        color: var(--ink);
        font: 800 10px/1.2 var(--ui-font);
        letter-spacing: .04em;
        text-transform: uppercase;
      }
      .peer-role-badge.host { background: var(--badge-host-bg); color: var(--badge-host-ink); }
      .peer-role-badge.client { background: var(--badge-client-bg); color: var(--badge-client-ink); }
      .peer-profile-editor {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 8px;
        margin-bottom: 12px;
      }
      #peer-display-name {
        min-width: 0;
        height: 42px;
        padding: 0 12px;
        border: 1px solid var(--line-strong);
        border-radius: 10px;
        background: var(--page);
        color: var(--ink);
        /* 16px: the iPhone zooms the page in on a smaller field when it
           gets the caret, and the note stayed zoomed after a rename. */
        font: 16px/1 var(--ui-font);
      }
      #peer-display-name-save {
        min-width: 72px;
        border: 0;
        border-radius: 10px;
        background: var(--accent);
        color: var(--ink-strong);
        font: 800 13px/1 var(--ui-font);
      }
      #peer-profile-hint {
        grid-column: 1 / -1;
        min-height: 16px;
        color: var(--ink-muted);
        font: 12px/1.3 var(--ui-font);
      }
      #peer-dashboard-stats {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 6px;
        margin-bottom: 18px;
      }
      .peer-stat {
        padding: 9px 4px;
        border-radius: 10px;
        background: var(--panel-raised);
        text-align: center;
      }
      .peer-stat strong,
      .peer-stat span { display: block; }
      .peer-stat strong { font: 800 17px/1.1 var(--ui-font); }
      .peer-stat span { margin-top: 3px; color: var(--ink-muted); font: 10px/1.2 var(--ui-font); }
      .peer-dashboard-section { margin-top: 18px; }
      .peer-dashboard-section h3 {
        margin: 0 0 9px;
        font: 800 14px/1.3 var(--ui-font);
      }
      .peer-dashboard-list {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 8px;
      }
      .peer-card {
        display: grid;
        grid-template-columns: 36px minmax(0, 1fr) auto;
        gap: 0 10px;
        align-items: center;
        padding: 10px;
        border: 1px solid var(--line);
        border-radius: 12px;
        background: var(--panel-raised);
      }
      .peer-avatar {
        grid-row: 1 / 3;
        display: grid;
        width: 36px;
        height: 36px;
        border-radius: 50%;
        color: var(--ink-strong);
        font: 800 14px/1 var(--ui-font);
        place-items: center;
      }
      .peer-name {
        min-width: 0;
        font: 800 14px/1.3 var(--ui-font);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .peer-position,
      .peer-updated {
        color: var(--ink-muted);
        font: 11px/1.35 var(--ui-font);
      }
      .peer-updated { grid-column: 3; grid-row: 2; text-align: right; }
      .peer-empty {
        padding: 14px;
        border: 1px dashed var(--line-strong);
        border-radius: 12px;
        color: var(--ink-muted);
        font: 13px/1.4 var(--ui-font);
        text-align: center;
      }
      #peer-activity-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .peer-activity-item {
        padding: 10px 11px;
        border-left: 3px solid var(--line-strong);
        border-radius: 0 10px 10px 0;
        background: var(--panel-raised);
      }
      .peer-activity-message { font: 600 13px/1.35 var(--ui-font); }
      .peer-activity-meta { margin-top: 4px; color: var(--ink-muted); font: 11px/1.3 var(--ui-font); }
      @media (min-width: 680px) {
        #peer-dashboard { max-width: 680px; margin: 0 auto; border-radius: 20px 20px 0 0; }
        .peer-dashboard-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @keyframes slide-enter {
        from { opacity: 0; transform: translateX(12px); }
        to { opacity: 1; transform: translateX(0); }
      }
      @media (orientation: landscape) {
        #slides-exit { display: grid; }
        #slides-preview .slide {
          overflow: visible;
          transform-origin: top center;
          animation: none;
        }
      }
      @media (orientation: landscape) and (max-height: 520px) {
        #slides-preview .slide {
          padding-top: 20px;
          padding-bottom: 24px;
        }
        #slides-preview img,
        #slides-preview video { max-height: 46vh; }
      }
      @media (prefers-reduced-motion: reduce) {
        #slides-preview .slide { animation: none; }
        #slides-progress-value { transition: none; }
      }
      #ai-backdrop {
        position: fixed;
        inset: 0;
        z-index: 21;
        display: flex;
        align-items: flex-end;
        background: var(--scrim);
      }
      #ai-backdrop[hidden] { display: none; }
      #ai-sheet {
        box-sizing: border-box;
        width: 100%;
        max-width: 680px;
        margin: 0 auto;
        max-height: min(86dvh, 760px);
        border: 1px solid var(--line-strong);
        border-bottom: 0;
        border-radius: 20px 20px 0 0;
        background: var(--sheet);
        color: var(--ink);
        box-shadow: 0 -18px 48px var(--shadow-strong);
        overflow: hidden;
        /* The body takes what the header leaves, so its end is never cut
           off, the History view's buttons among it. */
        display: flex;
        flex-direction: column;
      }
      .ai-close {
        width: 38px;
        height: 38px;
        margin-left: auto;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: var(--panel-hover);
        color: var(--ink);
        font: 500 26px/1 var(--ui-font);
      }
      .ai-body {
        flex: 1 1 auto;
        min-height: 0;
        padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
        overflow-y: auto;
        overscroll-behavior: contain;
        -webkit-overflow-scrolling: touch;
        font: 400 15px/1.45 var(--ui-font);
      }
      #ai-sheet > :not(.ai-body) { flex: none; }
      #ai-hint { margin: 0 0 10px; color: var(--ink-muted); font-size: 14px; }
      #ai-prompt {
        box-sizing: border-box;
        width: 100%;
        min-height: 84px;
        padding: 10px 12px;
        border: 1px solid var(--line-strong);
        border-radius: 12px;
        background: var(--well);
        color: var(--ink);
        font: 400 16px/1.4 var(--ui-font);
        resize: vertical;
      }
      .ai-buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
      .ai-buttons button {
        min-height: 40px;
        padding: 0 16px;
        border-radius: 10px;
        font: 700 15px/1 var(--ui-font);
        touch-action: manipulation;
      }
      .ai-primary { border: 0; background: var(--accent); color: var(--on-peer); }
      .ai-primary.stop { background: var(--chip); color: var(--ink); }
      .ai-secondary { border: 1px solid var(--line-strong); background: var(--panel-raised); color: var(--ink); }
      .ai-buttons button:disabled { opacity: 0.45; }
      #ai-status { min-height: 20px; margin: 10px 0 0; color: var(--ink-muted); font-size: 14px; }
      /* Memory has something newer about this note: said quietly, above it. */
      #ai-news { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 6px 10px 0; padding: 8px 12px; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--panel-raised); color: var(--ink-muted); font: 14px/1.4 var(--ui-font); }
      #ai-news[hidden] { display: none; }
      #ai-news-text { flex: 1 1 180px; }
      .ai-news-actions { display: flex; gap: 8px; }
      .ai-news-actions button { padding: 4px 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: transparent; color: var(--accent-ink); font: 700 14px/1.4 var(--ui-font); }
      #ai-status.error { color: var(--danger); }
      /* The settings button sits before the close button, which then needs
         no margin of its own to reach the end. */
      .ai-gear { display: grid; place-items: center; color: var(--ink-muted); }
      .ai-gear + .ai-close-end { margin-left: 8px; }
      .ai-link { margin-top: 6px; padding: 0; border: 0; background: none; color: var(--accent-ink); font: 700 15px/1.4 var(--ui-font); }
      .ai-link[hidden] { display: none; }
      #ai-answer { margin-top: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-sunken); }
      #ai-answer[hidden] { display: none; }
      #ai-answer-label { margin-bottom: 6px; color: var(--ink-muted); font: 700 13px/1.3 var(--ui-font); }
      #ai-answer-text { margin: 0; white-space: pre-wrap; word-break: break-word; }
      #ai-history-list { margin: 12px 0 0; padding: 0; list-style: none; }
      #ai-history-list[hidden] { display: none; }
      #ai-history-list li { display: flex; align-items: center; gap: 8px; border-top: 1px solid var(--line); }
      #ai-history-list li button.ai-history-item { flex: 1; min-width: 0; padding: 10px 0; border: 0; background: none; color: var(--ink); text-align: left; font: 400 15px/1.35 var(--ui-font); }
      #ai-history-list li .ai-history-time { display: block; color: var(--ink-faint); font-size: 12px; }
      #ai-history-list li button.ai-history-remove { width: 36px; height: 36px; border: 0; border-radius: 50%; background: none; color: var(--ink-muted); font: 500 22px/1 var(--ui-font); }
      /* The run going now, on top of History. */
      #ai-history-list li.ai-history-running { margin-bottom: 4px; padding: 0 10px; border: 1px solid var(--accent); border-radius: 12px; }
      .ai-history-badge { display: inline-block; margin-right: 6px; padding: 1px 8px; border-radius: 999px; background: var(--chip); color: var(--accent-ink); font: 700 12px/1.5 var(--ui-font); vertical-align: 1px; }
      /* An item of History opened: read it, copy it, or put it in. */
      #ai-history-view { margin-top: 12px; padding-top: 4px; border-top: 1px solid var(--line); }
      #ai-history-view[hidden] { display: none; }
      #ai-history-when, #ai-history-hint { margin: 6px 0 0; color: var(--ink-muted); font-size: 13px; }
      .ai-history-label { margin-top: 10px; color: var(--ink-muted); font: 700 12px/1.3 var(--ui-font); letter-spacing: 0.04em; text-transform: uppercase; }
      #ai-history-prompt, #ai-history-text { margin: 4px 0 0; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-sunken); white-space: pre-wrap; word-break: break-word; }
      #ai-history-prompt { max-height: 96px; overflow-y: auto; }
      /* What Local AI put into the note, said once its panel has gone, with
         Undo a tap away for a while. */
      #ai-done {
        position: fixed;
        right: 12px;
        bottom: calc(12px + env(safe-area-inset-bottom));
        left: 12px;
        z-index: 20;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 10px;
        max-width: 560px;
        margin: 0 auto;
        padding: 8px 8px 8px 14px;
        border: 1px solid var(--line-strong);
        border-radius: 12px;
        background: var(--sheet);
        color: var(--ink);
        box-shadow: 0 8px 24px var(--shadow-soft);
        font: 400 14px/1.4 var(--ui-font);
      }
      #ai-done-text { flex: 1; min-width: 0; }
      #ai-done button {
        flex: none;
        min-height: 36px;
        padding: 0 14px;
        border: 1px solid var(--line-strong);
        border-radius: 10px;
        background: var(--panel-raised);
        color: var(--accent-ink);
        font: 700 14px/1 var(--ui-font);
        touch-action: manipulation;
      }
      #ai-history-text { max-height: 30dvh; overflow-y: auto; }
      body.host-away #keyboard-toolbar,
      body.host-away #formatting-toolbar {
        opacity: 0.45;
        pointer-events: none;
      }
      #formatting-toolbar {
        display: flex;
        align-items: center;
        gap: 2px;
        padding: 4px 8px;
        border-bottom: 1px solid var(--line);
        background: var(--sheet);
        overflow-x: auto;
        overscroll-behavior-x: contain;
        touch-action: pan-x;
        -webkit-overflow-scrolling: touch;
        -webkit-user-select: none;
        user-select: none;
      }
      #formatting-toolbar button,
      #keyboard-toolbar button {
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
        display: flex;
        width: 38px;
        height: 36px;
        padding: 8px;
        border: 1px solid transparent;
        border-radius: 6px;
        background: transparent;
        color: var(--ink-muted);
        font: 700 14px/1 var(--ui-font);
        touch-action: manipulation;
        transition: background-color 0.15s ease, color 0.15s ease;
        -webkit-user-select: none;
        user-select: none;
      }
      #formatting-toolbar button:hover,
      #keyboard-toolbar button:hover {
        color: var(--ink-strong);
      }
      #formatting-toolbar button:active,
      #keyboard-toolbar button:active {
        background: var(--panel-hover);
        color: var(--ink-strong);
      }
      #formatting-toolbar button[aria-pressed="true"],
      #keyboard-toolbar button[aria-pressed="true"] {
        border-color: var(--accent-line);
        background: var(--accent-tint);
        color: var(--accent-ink);
      }
      /* Rides just above the keyboard, the way Notes does it, instead of
         sitting at the top of the screen where a thumb cannot reach it.
         Anchored to the top of the layout viewport and moved down to the
         bottom edge of the visual viewport, rather than anchored to the bottom
         and lifted: iOS scrolls the layout viewport out from under a
         bottom-anchored fixed element when the keyboard opens, and the bar
         slid behind the keyboard. The visual viewport is the only thing that
         reports where the keyboard actually starts. */
      #keyboard-toolbar {
        position: fixed;
        top: 0;
        right: 6px;
        left: 6px;
        z-index: 9;
        will-change: transform;
        display: flex;
        align-items: center;
        gap: 2px;
        padding: 4px 6px;
        border: 1px solid var(--line);
        border-radius: 14px;
        background: var(--sheet);
        box-shadow: 0 8px 24px var(--shadow-soft);
        overflow-x: auto;
        overscroll-behavior-x: contain;
        touch-action: pan-x;
        transition: transform 120ms ease-out;
        -webkit-overflow-scrolling: touch;
        -webkit-user-select: none;
        user-select: none;
      }
      /* On an iPhone or iPad PeerSky hides the system's own bar over the
         keyboard (arrows and a check mark): it lay on top of this bar and of
         Generate in Local AI. Its check mark, which puts the keyboard away,
         is here instead, at the bar's end, in sight however far the bar is
         scrolled. Android puts its keyboard away itself. */
      #keyboard-toolbar #keyboard-done { display: none; }
      html[data-peersky-ios] #keyboard-toolbar #keyboard-done {
        display: flex;
        position: sticky;
        right: -6px;
        margin-left: auto;
        border-radius: 0 12px 12px 0;
        background: var(--sheet);
        box-shadow: -8px 0 8px -6px var(--shadow-soft);
        color: var(--ink);
      }
      /* Scrollable, but a scrollbar over the keyboard looks like damage. */
      #keyboard-toolbar::-webkit-scrollbar { display: none; }
      #latex-toolbar-group { display: contents; }
      #template-menu {
        position: absolute;
        z-index: 8;
        top: 46px;
        right: 8px;
        left: 8px;
        padding: 6px;
        border: 1px solid var(--line);
        border-radius: 10px;
        background: var(--panel-raised);
        box-shadow: 0 10px 28px var(--shadow-soft);
      }
      #template-menu button {
        display: block;
        width: 100%;
        padding: 10px 12px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--ink);
        text-align: left;
      }
      #template-menu button:active { background: var(--panel-hover); }
      #template-menu button:disabled { opacity: 0.42; }
      .template-label { display: block; font: 700 14px/1.3 var(--ui-font); }
      .template-description { display: block; margin-top: 2px; color: var(--ink-muted); font: 12px/1.35 var(--ui-font); }
      .latex-mode-symbol { font-size: 20px; font-weight: 500; }
      .toolbar-icon {
        display: block;
        width: 16px;
        height: 16px;
        fill: currentColor;
      }
      /* AI off in Settings > Local AI: the app marks the page
         data-peersky-ai="off" (app/index.tsx), and Local AI is not
         there at all, nor the line that set its button apart. */
      html[data-peersky-ai="off"] #ai-open,
      html[data-peersky-ai="off"] #ai-open-divider,
      html[data-peersky-ai="off"] #ai-backdrop,
      html[data-peersky-ai="off"] #ai-news,
      html[data-peersky-ai="off"] #ai-done { display: none !important; }
      /* Local AI at work, with its panel closed. */
      #ai-open.busy .toolbar-icon { animation: ai-busy 1.2s ease-in-out infinite; }
      @keyframes ai-busy { 50% { opacity: .35; } }
      @media (prefers-reduced-motion: reduce) {
        #ai-open.busy .toolbar-icon { animation: none; opacity: .6; }
      }
      .toolbar-divider {
        flex: 0 0 auto;
        width: 1px;
        height: 24px;
        margin: 0 4px;
        background: var(--line);
      }
      [hidden] { display: none !important; }
      ${katexCss}
      ${P2PMD_SCIENTIFIC_STYLES}
      ${P2PMD_NOTE_STYLES}
    </style>
    <script>${embeddedYjsScript}</script>
    <script>${embeddedIeeeBrowserScript}</script>
  </head>
  <body>
    <div class="app-shell">
      <main class="editor-card">
        <div id="formatting-toolbar" role="toolbar" aria-label="Document">
          <button type="button" data-format="slides" title="View as slides" aria-label="View as slides" aria-pressed="false">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0a.5.5 0 0 1 .5.5V2h5A1.5 1.5 0 0 1 15 3.5v7A1.5 1.5 0 0 1 13.5 12H9.05l1.9 3.8a.5.5 0 0 1-.9.4L8.5 13h-1l-1.55 3.2a.5.5 0 0 1-.9-.4L7 12H2.5A1.5 1.5 0 0 1 1 10.5v-7A1.5 1.5 0 0 1 2.5 2h5V.5A.5.5 0 0 1 8 0M2.5 3a.5.5 0 0 0-.5.5v7a.5.5 0 0 0 .5.5h11a.5.5 0 0 0 .5-.5v-7a.5.5 0 0 0-.5-.5z"/></svg>
          </button>
          <div class="toolbar-divider" aria-hidden="true"></div>
          <button type="button" data-menu="template" title="Document templates" aria-label="Document templates" aria-haspopup="true" aria-expanded="false">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 7a.5.5 0 0 0 0 1h5a.5.5 0 0 0 0-1zM5 9.5a.5.5 0 0 1 .5-.5h5a.5.5 0 0 1 0 1h-5a.5.5 0 0 1-.5-.5m0 2a.5.5 0 0 1 .5-.5h2a.5.5 0 0 1 0 1h-2a.5.5 0 0 1-.5-.5"/><path d="M9.5 0H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V4.5zM9 1v2a1 1 0 0 0 1 1h3v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1z"/></svg>
          </button>
          <div class="toolbar-divider" id="ai-open-divider" aria-hidden="true"></div>
          <button type="button" id="ai-open" title="Local AI" aria-label="Local AI" aria-haspopup="dialog">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.75 2A1.25 1.25 0 1 1 9.25 2A1.25 1.25 0 1 1 6.75 2zM7.5 2H8.5V4.5H7.5zM4 4H12A3 3 0 0 1 15 7V11A3 3 0 0 1 12 14H4A3 3 0 0 1 1 11V7A3 3 0 0 1 4 4zM4 5A2 2 0 0 0 2 7V11A2 2 0 0 0 4 13H12A2 2 0 0 0 14 11V7A2 2 0 0 0 12 5zM7.25 13.5L3.4 15.9A.4 .4 0 0 1 2.85 15.35L3.9 13.5zM4 9A1.5 1.5 0 1 1 7 9A1.5 1.5 0 1 1 4 9zM9 9A1.5 1.5 0 1 1 12 9A1.5 1.5 0 1 1 9 9z"/></svg>
          </button>
        </div>
        <div id="template-menu" role="menu" aria-label="Document templates" hidden></div>
        <div id="ai-news" role="status" hidden>
          <span id="ai-news-text"></span>
          <span class="ai-news-actions">
            <button id="ai-news-update" type="button">Update</button>
            <button id="ai-news-dismiss" type="button">Dismiss</button>
          </span>
        </div>
        <div id="keyboard-toolbar" role="toolbar" aria-label="Markdown formatting" hidden>
          <button type="button" data-format="bold" title="Bold" aria-label="Bold">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8.21 13c2.106 0 3.412-1.087 3.412-2.823 0-1.306-.984-2.283-2.324-2.386v-.055a2.176 2.176 0 0 0 1.852-2.14c0-1.51-1.162-2.46-3.014-2.46H3.843V13zM5.908 4.674h1.696c.963 0 1.517.451 1.517 1.244 0 .834-.629 1.32-1.73 1.32H5.908V4.673zm0 6.788V8.598h1.73c1.217 0 1.88.492 1.88 1.415 0 .943-.643 1.449-1.832 1.449H5.907z"/></svg>
          </button>
          <button type="button" data-format="italic" title="Italic" aria-label="Italic">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M7.991 11.674 9.53 4.455c.123-.595.246-.71 1.347-.807l.11-.52H7.211l-.11.52c1.06.096 1.128.212 1.005.807L6.57 11.674c-.123.595-.246.71-1.346.806l-.11.52h3.774l.11-.52c-1.06-.095-1.129-.211-1.006-.806z"/></svg>
          </button>
          <div class="toolbar-divider" aria-hidden="true"></div>
          <button type="button" data-format="h1" title="Heading 1" aria-label="Heading 1">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8.637 13V3.669H7.379V7.62H2.758V3.67H1.5V13h1.258V8.728h4.62V13h1.259zm5.329 0V3.669h-1.244L10.5 5.316v1.265l2.16-1.565h.062V13h1.244z"/></svg>
          </button>
          <button type="button" data-format="h2" title="Heading 2" aria-label="Heading 2">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M7.638 13V3.669H6.38V7.62H1.759V3.67H.5V13h1.258V8.728h4.62V13zm3.022-6.733v-.048c0-.889.63-1.668 1.716-1.668.957 0 1.675.608 1.675 1.572 0 .855-.554 1.504-1.067 2.085l-3.513 3.999V13H15.5v-1.094h-4.245v-.075l2.481-2.844c.875-.998 1.586-1.784 1.586-2.953 0-1.463-1.155-2.556-2.919-2.556-1.941 0-2.966 1.326-2.966 2.74v.049z"/></svg>
          </button>
          <button type="button" data-format="image" title="Insert image" aria-label="Insert image">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.002 5.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0"/><path d="M2.002 1a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V3a2 2 0 0 0-2-2zm12 1a1 1 0 0 1 1 1v6.5l-3.777-1.947a.5.5 0 0 0-.577.093l-3.71 3.71-2.66-1.772a.5.5 0 0 0-.63.062L1.002 12V3a1 1 0 0 1 1-1z"/></svg>
          </button>
          <div class="toolbar-divider" aria-hidden="true"></div>
          <button type="button" data-format="ul" title="Bullet list" aria-label="Bullet list">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="M5 11.5a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5m0-4a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5m0-4a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5m-3 1a1 1 0 1 0 0-2 1 1 0 0 0 0 2m0 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2m0 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2"/></svg>
          </button>
          <button type="button" data-format="ol" title="Numbered list" aria-label="Numbered list">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="M5 11.5a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5m0-4a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5m0-4a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5"/><path d="M1.713 11.865v-.474H2c.217 0 .363-.137.363-.317 0-.185-.158-.31-.361-.31-.223 0-.367.152-.373.31h-.59c.016-.467.373-.787.986-.787.588-.002.954.291.957.703a.595.595 0 0 1-.492.594v.033a.615.615 0 0 1 .569.631c.003.533-.502.8-1.051.8-.656 0-1-.37-1.008-.794h.582c.008.178.186.306.422.309.254 0 .424-.145.422-.35-.002-.195-.155-.348-.414-.348h-.3zm-.004-4.699h-.604v-.035c0-.408.295-.844.958-.844.583 0 .96.326.96.756 0 .389-.257.617-.476.848l-.537.572v.03h1.054V9H1.143v-.395l.957-.99c.138-.142.293-.304.293-.508 0-.18-.147-.32-.342-.32a.33.33 0 0 0-.342.338zM2.564 5h-.635V2.924h-.031l-.598.42v-.567l.629-.443h.635z"/></svg>
          </button>
          <div class="toolbar-divider" aria-hidden="true"></div>
          <button type="button" data-format="link" title="Insert link" aria-label="Insert link">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.715 6.542 3.343 7.914a3 3 0 1 0 4.243 4.243l1.828-1.829A3 3 0 0 0 8.586 5.5L8 6.086a1 1 0 0 0-.154.199 2 2 0 0 1 .861 3.337L6.88 11.45a2 2 0 1 1-2.83-2.83l.793-.792a4 4 0 0 1-.128-1.287z"/><path d="M6.586 4.672A3 3 0 0 0 7.414 9.5l.775-.776a2 2 0 0 1-.896-3.346L9.12 3.55a2 2 0 1 1 2.83 2.83l-.793.792c.112.42.155.855.128 1.287l1.372-1.372a3 3 0 1 0-4.243-4.243z"/></svg>
          </button>
          <button type="button" data-format="inline-code" title="Inline code" aria-label="Inline code">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.478 1.647a.5.5 0 1 0-.956-.294l-4 13a.5.5 0 0 0 .956.294zM4.854 4.146a.5.5 0 0 1 0 .708L1.707 8l3.147 3.146a.5.5 0 0 1-.708.708l-3.5-3.5a.5.5 0 0 1 0-.708l3.5-3.5a.5.5 0 0 1 .708 0m6.292 0a.5.5 0 0 0 0 .708L14.293 8l-3.147 3.146a.5.5 0 0 0 .708.708l3.5-3.5a.5.5 0 0 0 0-.708l-3.5-3.5a.5.5 0 0 0-.708 0"/></svg>
          </button>
          <button type="button" data-format="code-block" title="Code block" aria-label="Code block">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M14 1a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1zM2 0a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V2a2 2 0 0 0-2-2z"/><path d="M6.854 4.646a.5.5 0 0 1 0 .708L4.207 8l2.647 2.646a.5.5 0 0 1-.708.708l-3-3a.5.5 0 0 1 0-.708l3-3a.5.5 0 0 1 .708 0m2.292 0a.5.5 0 0 0 0 .708L11.793 8l-2.647 2.646a.5.5 0 0 0 .708.708l3-3a.5.5 0 0 0 0-.708l-3-3a.5.5 0 0 0-.708 0"/></svg>
          </button>
          <button type="button" data-format="quote" title="Quote" aria-label="Quote">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M12 12a1 1 0 0 0 1-1V8.558a1 1 0 0 0-1-1h-1.388q0-.527.062-1.054.093-.558.31-.992t.559-.683q.34-.279.868-.279V3q-.868 0-1.52.372a3.3 3.3 0 0 0-1.085.992 4.9 4.9 0 0 0-.62 1.458A7.7 7.7 0 0 0 9 7.558V11a1 1 0 0 0 1 1zm-6 0a1 1 0 0 0 1-1V8.558a1 1 0 0 0-1-1H4.612q0-.527.062-1.054.094-.558.31-.992.217-.434.559-.683.34-.279.868-.279V3q-.868 0-1.52.372a3.3 3.3 0 0 0-1.085.992 4.9 4.9 0 0 0-.62 1.458A7.7 7.7 0 0 0 3 7.558V11a1 1 0 0 0 1 1z"/></svg>
          </button>
          <div class="toolbar-divider" aria-hidden="true"></div>
          <button type="button" data-format="latex" title="LaTeX mode" aria-label="LaTeX mode" aria-pressed="false">
            <span class="latex-mode-symbol" aria-hidden="true">&#8734;</span>
          </button>
          <span id="latex-toolbar-group" hidden>
            <button type="button" data-format="inline-math" title="Inline math" aria-label="Inline math">$x$</button>
            <button type="button" data-format="block-math" title="Block math" aria-label="Block math">$$</button>
          </span>
          <button type="button" id="keyboard-done" data-keyboard="done" title="Hide keyboard" aria-label="Hide keyboard">
            <svg class="toolbar-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M12.736 3.97a.733.733 0 0 1 1.047 0c.286.289.29.756.01 1.05L7.88 12.01a.733.733 0 0 1-1.065.02L3.217 8.384a.757.757 0 0 1 0-1.06.733.733 0 0 1 1.047 0l3.052 3.093 5.4-6.425z"/></svg>
          </button>
        </div>
        <input id="image-upload-input" type="file" accept="image/*" hidden />
        <div class="editor-frame">
          <div id="line-gutter-wrap" aria-hidden="true">
            <div id="line-gutter"></div>
          </div>
          <textarea id="document-input" aria-label="Markdown document" placeholder="Write Markdown here..." wrap="off" spellcheck="false"></textarea>
          <div id="peer-carets" aria-hidden="true"></div>
          <span id="caret-measure" aria-hidden="true"></span>
        </div>
        <article id="preview" aria-label="Markdown preview" hidden></article>
        <section id="slides-preview" aria-label="Presentation slides" hidden>
          <div id="slides-content"></div>
          <button id="slides-exit" type="button" aria-label="Exit presentation">&times;</button>
          <button id="slides-prev" class="slides-nav" type="button" aria-label="Previous slide">&#8249;</button>
          <button id="slides-next" class="slides-nav" type="button" aria-label="Next slide">&#8250;</button>
          <div id="slides-counter" role="status" aria-live="polite"></div>
          <div id="slides-progress" aria-hidden="true"><span id="slides-progress-value"></span></div>
        </section>
      </main>
    </div>
    <div id="peer-dashboard-backdrop" hidden>
      <section id="peer-dashboard" role="dialog" aria-modal="true" aria-labelledby="peer-dashboard-title">
        <div class="peer-dashboard-handle" aria-hidden="true"></div>
        <header class="peer-dashboard-header">
          <h2 id="peer-dashboard-title">Room peers</h2>
          <button id="peer-dashboard-close" type="button" aria-label="Close peer dashboard">&times;</button>
        </header>
        <div class="peer-dashboard-body">
          <div class="peer-dashboard-room">
            <span id="peer-dashboard-role" class="peer-role-badge"></span>
            <code id="peer-dashboard-room-key"></code>
          </div>
          <div class="peer-profile-editor">
            <input id="peer-display-name" type="text" maxlength="32" aria-label="Username" placeholder="Username" />
            <button id="peer-display-name-save" type="button">Update</button>
            <span id="peer-profile-hint" role="status" aria-live="polite"></span>
          </div>
          <div id="peer-dashboard-stats"></div>
          <section class="peer-dashboard-section">
            <h3>Connected peers</h3>
            <div id="peer-connected-list" class="peer-dashboard-list"></div>
          </section>
          <section class="peer-dashboard-section">
            <h3>Currently editing</h3>
            <div id="peer-editing-list" class="peer-dashboard-list"></div>
          </section>
          <section class="peer-dashboard-section">
            <h3>Edit history</h3>
            <ul id="peer-activity-list"></ul>
          </section>
        </div>
      </section>
    </div>
    <div id="ai-backdrop" hidden>
      <section id="ai-sheet" role="dialog" aria-modal="true" aria-labelledby="ai-title">
        <div class="peer-dashboard-handle" aria-hidden="true"></div>
        <header class="peer-dashboard-header">
          <h2 id="ai-title">Local AI</h2>
          <button id="ai-gear" class="ai-close ai-gear" type="button" aria-label="Local AI settings"><svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 4.754a3.246 3.246 0 1 0 0 6.492 3.246 3.246 0 0 0 0-6.492M5.754 8a2.246 2.246 0 1 1 4.492 0 2.246 2.246 0 0 1-4.492 0"/><path d="M9.796 1.343c-.527-1.79-3.065-1.79-3.592 0l-.094.319a.873.873 0 0 1-1.255.52l-.292-.16c-1.64-.892-3.433.902-2.54 2.541l.159.292a.873.873 0 0 1-.52 1.255l-.319.094c-1.79.527-1.79 3.065 0 3.592l.319.094a.873.873 0 0 1 .52 1.255l-.16.292c-.892 1.64.901 3.434 2.541 2.54l.292-.159a.873.873 0 0 1 1.255.52l.094.319c.527 1.79 3.065 1.79 3.592 0l.094-.319a.873.873 0 0 1 1.255-.52l.292.16c1.64.893 3.434-.902 2.54-2.541l-.159-.292a.873.873 0 0 1 .52-1.255l.319-.094c1.79-.527 1.79-3.065 0-3.592l-.319-.094a.873.873 0 0 1-.52-1.255l.16-.292c.893-1.64-.902-3.433-2.541-2.54l-.292.159a.873.873 0 0 1-1.255-.52zm-2.633.283c.246-.835 1.428-.835 1.674 0l.094.319a1.873 1.873 0 0 0 2.693 1.115l.291-.16c.764-.415 1.6.42 1.184 1.185l-.159.292a1.873 1.873 0 0 0 1.116 2.692l.318.094c.835.246.835 1.428 0 1.674l-.319.094a1.873 1.873 0 0 0-1.115 2.693l.16.291c.415.764-.42 1.6-1.185 1.184l-.291-.159a1.873 1.873 0 0 0-2.693 1.116l-.094.318c-.246.835-1.428.835-1.674 0l-.094-.319a1.873 1.873 0 0 0-2.692-1.115l-.292.16c-.764.415-1.6-.42-1.184-1.185l.159-.291A1.873 1.873 0 0 0 1.945 8.93l-.319-.094c-.835-.246-.835-1.428 0-1.674l.319-.094A1.873 1.873 0 0 0 3.06 4.377l-.16-.292c-.415-.764.42-1.6 1.185-1.184l.292.159a1.873 1.873 0 0 0 2.692-1.115z"/></svg></button>
          <button id="ai-close" class="ai-close ai-close-end" type="button" aria-label="Close">&times;</button>
        </header>
        <div class="ai-body">
          <p id="ai-hint">Writes a new note, edits this one, or answers a question about it.</p>
          <textarea id="ai-prompt" rows="3" aria-label="What to write" placeholder="Describe a note, an edit, or ask about this note"></textarea>
          <div class="ai-buttons">
            <button id="ai-generate" class="ai-primary" type="button">Generate</button>
            <button id="ai-history" class="ai-secondary" type="button" hidden>History</button>
            <button id="ai-undo" class="ai-secondary" type="button" hidden>Undo</button>
            <button id="ai-retry" class="ai-secondary" type="button" hidden>Try again</button>
            <button id="ai-report-note" class="ai-secondary" type="button" hidden>Report</button>
          </div>
          <p id="ai-status" role="status" aria-live="polite"></p>
          <button id="ai-settings" class="ai-link" type="button" hidden>Open Local AI settings</button>
          <div id="ai-answer" hidden>
            <div id="ai-answer-label"></div>
            <p id="ai-answer-text"></p>
            <div class="ai-buttons">
              <button id="ai-copy" class="ai-secondary" type="button">Copy</button>
              <button id="ai-insert" class="ai-secondary" type="button">Insert into note</button>
              <button id="ai-report" class="ai-secondary" type="button">Report</button>
            </div>
          </div>
          <ul id="ai-history-list" hidden></ul>
          <div id="ai-history-view" hidden>
            <button id="ai-history-back" class="ai-link" type="button">All history</button>
            <p id="ai-history-when"></p>
            <div class="ai-history-label">Prompt</div>
            <p id="ai-history-prompt"></p>
            <div class="ai-history-label">What it made</div>
            <p id="ai-history-text"></p>
            <p id="ai-history-hint"></p>
            <div class="ai-buttons">
              <button id="ai-history-use" class="ai-primary" type="button">Use this</button>
              <button id="ai-history-copy" class="ai-secondary" type="button">Copy</button>
              <button id="ai-history-current" class="ai-secondary" type="button">Back to current</button>
              <button id="ai-history-report" class="ai-secondary" type="button">Report</button>
            </div>
          </div>
        </div>
      </section>
    </div>
    <div id="ai-done" role="status" aria-live="polite" hidden>
      <span id="ai-done-text"></span>
      <button id="ai-done-undo" type="button" hidden>Undo</button>
    </div>
    <script>
      const input = document.getElementById('document-input')
      const preview = document.getElementById('preview')
      const slidesPreview = document.getElementById('slides-preview')
      const slidesContent = document.getElementById('slides-content')
      const slidesExit = document.getElementById('slides-exit')
      const slidesPrevious = document.getElementById('slides-prev')
      const slidesNext = document.getElementById('slides-next')
      const slidesCounter = document.getElementById('slides-counter')
      const slidesProgress = document.getElementById('slides-progress-value')
      const formattingToolbar = document.getElementById('formatting-toolbar')
      const slidesButton = formattingToolbar.querySelector('[data-format="slides"]')
      const latexModeButton = formattingToolbar.querySelector('[data-format="latex"]')
      const latexToolbarGroup = document.getElementById('latex-toolbar-group')
      const keyboardToolbar = document.getElementById('keyboard-toolbar')
      // An iPhone or iPad (an iPad may call itself a Mac): there PeerSky
      // hides the system's bar over the keyboard, and this page's bar has
      // the check mark that puts the keyboard away.
      if (/iP(?:hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
        document.documentElement.dataset.peerskyIos = '1'
      }
      const templateMenu = document.getElementById('template-menu')
      const imageUploadInput = document.getElementById('image-upload-input')
      const lineGutter = document.getElementById('line-gutter')
      const peerCarets = document.getElementById('peer-carets')
      const caretMeasure = document.getElementById('caret-measure')
      const peerDashboardBackdrop = document.getElementById('peer-dashboard-backdrop')
      const peerDashboardClose = document.getElementById('peer-dashboard-close')
      const peerDashboardRole = document.getElementById('peer-dashboard-role')
      const peerDashboardRoomKey = document.getElementById('peer-dashboard-room-key')
      const peerDisplayName = document.getElementById('peer-display-name')
      const peerDisplayNameSave = document.getElementById('peer-display-name-save')
      const peerProfileHint = document.getElementById('peer-profile-hint')
      const peerDashboardStats = document.getElementById('peer-dashboard-stats')
      const peerConnectedList = document.getElementById('peer-connected-list')
      const peerEditingList = document.getElementById('peer-editing-list')
      const peerActivityList = document.getElementById('peer-activity-list')
      const TOOLBAR_TAP_MOVEMENT_LIMIT = 8
      const REMOTE_UPDATE_BATCH_MS = 80
      const ACTIVE_VIEW_RENDER_DELAY_MS = 120
      const INITIAL_ROOM_RETRY_ATTEMPTS = 20
      const INITIAL_ROOM_RETRY_DELAY_MS = 750
      // The app says the host is away only once it has been for this long, so
      // a connection that drops and comes straight back shows nothing.
      const HOST_AWAY_NOTICE_MS = 3000
      const MAX_PENDING_UPDATE_BYTES = 2 * 1024 * 1024
      // Sends of a note update that fail in a row before it is said as an
      // error. Before that, the unsaved dot shows and the send goes again.
      const YJS_UPDATE_TRIES = 3
      const Y_ORIGIN_REMOTE = 'remote-sse'
      const Y_ORIGIN_LOCAL_INPUT = 'local-input'
      const Y_ORIGIN_LOCAL_SETTINGS = 'local-settings'
      const LATEX_MODE_STORAGE_KEY = 'p2pmd-latex-mode-enabled'
      const LATEX_MODE_YJS_KEY = 'latexModeEnabled'
      const PEER_DISPLAY_NAME_KEY = 'p2pmd-display-name'
      const MAX_PEER_ACTIVITY_ITEMS = 150
      const MAX_PEER_DASHBOARD_ITEMS = 100
      const PEER_TYPING_IDLE_MS = ${EDIT_ACTIVITY_DEBOUNCE_MS}
      // How long the caret rests before where it is goes out, as on the desktop.
      const PRESENCE_SEND_DELAY_MS = 220
      // The height of a name above a caret. On the first line there is no room,
      // and the name goes under it.
      const PEER_CARET_NAME_ROOM = 18
      const CARET_FONT_PROPERTIES = ['font-family', 'font-size', 'font-style', 'font-weight', 'letter-spacing', 'tab-size']
      const templates = ${serializedTemplates}
      const slidesTemplate = ${serializedSlidesTemplate}
      const FUN_NAME_WORDS = ${serializedFunNameWords}
      // The note list shows a readable title instead of a key, so every save
      // carries enough of the text for one to be worked out. Bounded on
      // purpose: this rides along with each save, and a heading lives at the
      // top or not at all.
      const NOTE_HEAD_LENGTH = 2000
      function noteSummaryFor(content) {
        return {
          head: String(content || '').slice(0, NOTE_HEAD_LENGTH),
          slides: presenting
        }
      }

      let viewMode = 'edit'
      // Whether this note is a deck, like desktop's View as Slides. It outlives
      // a trip back to the editor, so Preview and Publish still treat the note
      // as slides after an image or a fix is added there.
      let presenting = false
      let previewRequestId = 0
      let currentSlideIndex = 0
      let slideTouchStart = null
      let slideFitFrame = null
      let activeViewRenderTimer = null
      let activeViewRenderInFlight = false
      let activeViewRenderPending = false
      let bridgeRequestId = 0
      const bridgeRequests = new Map()
      let saveTimer = null
      let pendingContent = null
      let saveInFlight = false
      let ydoc = null
      let ytext = null
      let ysettings = null
      let pendingUpdate = null
      let sendUpdateTimer = null
      // A note update on its way to the room, and how many in a row failed.
      let yjsUpdateSending = false
      let yjsUpdateFailures = 0
      let flushRetryTimer = null
      let eventSource = null
      let reconnectTimer = null
      let isApplyingRemote = false
      let pendingRemoteUpdate = null
      let remoteUpdateTimer = null
      let lastSyncedContent = ''
      let lastInputContent = ''
      let ytextSnapshot = ''
      // What the gutter shows: each line's newest author, from this person's
      // own lines, everyone else's from the people list, and the host's record
      // of the note, which keeps people who left.
      let lineAttributions = {}
      // This person's own lines, kept here and moved with every change. They
      // used to be read back out of the gutter, so a line stayed theirs after
      // someone else rewrote it, and stayed on its old number when someone
      // else added lines above it.
      let localLineAttributions = {}
      let documentLineAttributions = {}
      const peerLineAttributionsByClient = new Map()
      // A reopened note has no own lines here yet. The host's record of them
      // is taken once, the first time it comes.
      let ownLinesTaken = false
      let latestPeerList = []
      let peerActivityLog = []
      let peerActivityLoadError = ''
      let peerDashboardDirty = true
      let localPeerIsTyping = false
      let localTypingResetTimer = null
      let toolbarPointerState = null
      let suppressToolbarClick = false
      let pendingImageSelection = null
      const newline = String.fromCharCode(10)
      const CLIENT_ID_KEY = 'p2pmd-mobile-client-id'
      const clientId = getClientId()
      const roomRole = getRoomRole()
      // A guest writes only while the host is there. The host holds the note,
      // and what a guest typed without it reached nobody: it was gone when the
      // host came back. So a guest's note is read only until the host's copy
      // is here and the room is live, and again whenever the host goes.
      let hostReachable = roomRole === 'host'
      let seededFromHost = roomRole === 'host'
      let seedingFromHost = false
      let hostAway = false
      let hostAwayTimer = null
      let latexModeEnabled = roomRole === 'host' && loadPersistedLatexMode()
      let hasSyncedHostLatexMode = false
      const localAuthor = {
        clientId,
        color: colorFromClientId(clientId),
        name: loadPeerDisplayName() || createFallbackDisplayName()
      }
      const roomBaseUrl = getRoomBaseUrl()

      function getRoomKey() {
        return typeof window.__P2PMD_ROOM_KEY__ === 'string'
          ? window.__P2PMD_ROOM_KEY__.trim()
          : ''
      }

      function getRoomBaseUrl() {
        try {
          const configured = typeof window.__P2PMD_ROOM_BASE_URL__ === 'string'
            ? window.__P2PMD_ROOM_BASE_URL__.trim()
            : ''
          if (configured) return configured.replace(/\\/$/, '')

          const current = new URL(window.location.href)
          if (current.origin && current.origin !== 'null') return current.origin
        } catch {}

        return ''
      }

      // The app hands this page the room's token before it loads, and every
      // request carries it: without it the room answers only with this page.
      // Read on each call, so the page as served holds none.
      function roomUrl(path) {
        const url = (roomBaseUrl || '') + path
        const token = typeof window.peerskyServerToken === 'string' ? window.peerskyServerToken : ''
        if (!token) return url
        return url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token)
      }

      function delay(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms))
      }

      async function withInitialRoomRetry(operation) {
        let lastError = null

        for (let attempt = 0; attempt < INITIAL_ROOM_RETRY_ATTEMPTS; attempt++) {
          try {
            return await operation()
          } catch (error) {
            lastError = error
            if (attempt === INITIAL_ROOM_RETRY_ATTEMPTS - 1) break
            await delay(INITIAL_ROOM_RETRY_DELAY_MS)
          }
        }

        throw lastError || new Error('Room request failed')
      }

      function canEdit() {
        return roomRole === 'host' || (hostReachable && seededFromHost)
      }

      function updateEditable() {
        const editable = canEdit()
        input.readOnly = !editable
        document.body.classList.toggle('host-away', !editable)
      }

      function setHostAway(away) {
        if (roomRole === 'host') return
        if (!away) {
          if (hostAwayTimer) {
            clearTimeout(hostAwayTimer)
            hostAwayTimer = null
          }
          if (!hostAway) return
          hostAway = false
          notifyNative('p2pmd-host-away', { away: false })
          return
        }
        // The events stream is tried again every 1.2 s while the host is
        // gone, and each failure lands here. Starting the wait over each time
        // meant the three seconds never ran out and the note never showed.
        if (hostAway || hostAwayTimer) return
        hostAwayTimer = setTimeout(() => {
          hostAwayTimer = null
          if (hostAway || canEdit()) return
          hostAway = true
          notifyNative('p2pmd-host-away', { away: true })
        }, HOST_AWAY_NOTICE_MS)
      }

      // The host's copy, taken whole, for a guest that has none yet or whose
      // copy no longer shares a history with the host's. A guest cannot write
      // without the host, so there is nothing of its own to keep.
      async function seedFromHost() {
        if (seedingFromHost || roomRole === 'host') return
        seedingFromHost = true
        try {
          pendingUpdate = null
          await initializeYjs()
        } finally {
          seedingFromHost = false
        }
        updateEditable()
        if (canEdit()) setHostAway(false)
      }

      // yjs ships inside this page. It used to come from the room, which ran
      // whatever script the room's host sent, next to the app's bridge.
      function loadYjsRuntime() {
        return window.Y ? Promise.resolve() : Promise.reject(new Error('The editor is missing yjs'))
      }

      function getRoomRole() {
        try {
          const role = new URLSearchParams(window.location.search).get('role')
          return role === 'host' ? 'host' : 'client'
        } catch {
          return 'client'
        }
      }

      function getClientId() {
        try {
          const stored = window.localStorage.getItem(CLIENT_ID_KEY)
          if (stored) return stored

          const generated = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
          window.localStorage.setItem(CLIENT_ID_KEY, generated)
          return generated
        } catch {
          return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
        }
      }

      function normalizeDisplayName(value) {
        if (typeof value !== 'string') return ''
        return Array.from(value.trim().replace(/\\s+/g, ' ')).slice(0, 32).join('')
      }

      function loadPeerDisplayName() {
        const injectedName = normalizeDisplayName(window.__P2PMD_DISPLAY_NAME__)
        if (injectedName) return injectedName
        try {
          return normalizeDisplayName(window.localStorage.getItem(PEER_DISPLAY_NAME_KEY) || '')
        } catch {
          return ''
        }
      }

      function persistPeerDisplayName(value) {
        try {
          window.localStorage.setItem(PEER_DISPLAY_NAME_KEY, value)
        } catch {}
      }

      // The app asks for a name before a note opens, so this only covers a
      // page opened some other way. A fun name beats "Mobile peer", and it is
      // kept so the same person does not turn into someone new on reload.
      function createFallbackDisplayName() {
        const adjectives = FUN_NAME_WORDS[0]
        const animals = FUN_NAME_WORDS[1]
        const name = adjectives[Math.floor(Math.random() * adjectives.length)] + ' ' +
          animals[Math.floor(Math.random() * animals.length)]
        persistPeerDisplayName(name)
        return name
      }

      function loadPersistedLatexMode() {
        try {
          return window.localStorage.getItem(LATEX_MODE_STORAGE_KEY) === 'true'
        } catch {
          return false
        }
      }

      function persistLatexMode(enabled) {
        try {
          window.localStorage.setItem(LATEX_MODE_STORAGE_KEY, String(enabled))
        } catch {}
      }

      function updateLatexControls() {
        latexModeButton?.setAttribute('aria-pressed', String(latexModeEnabled))
        if (latexModeButton) {
          latexModeButton.disabled = roomRole !== 'host'
          latexModeButton.title = roomRole === 'host'
            ? 'LaTeX mode'
            : 'LaTeX mode is controlled by the host'
        }
        if (latexToolbarGroup) latexToolbarGroup.hidden = !latexModeEnabled
      }

      function setLatexMode(enabled, { persist = true, sync = true, fromSharedState = false } = {}) {
        if (roomRole !== 'host' && !fromSharedState) return false

        const nextEnabled = enabled === true
        latexModeEnabled = nextEnabled
        updateLatexControls()
        if (persist && roomRole === 'host') persistLatexMode(nextEnabled)

        if (
          sync &&
          roomRole === 'host' &&
          ysettings &&
          ysettings.get(LATEX_MODE_YJS_KEY) !== nextEnabled
        ) {
          ydoc.transact(() => {
            ysettings.set(LATEX_MODE_YJS_KEY, nextEnabled)
          }, Y_ORIGIN_LOCAL_SETTINGS)
        }

        scheduleActiveViewRender()
        return true
      }

      function colorFromClientId(value) {
        let hash = 0
        for (let index = 0; index < value.length; index++) {
          hash = ((hash << 5) - hash) + value.charCodeAt(index)
          hash |= 0
        }

        const hue = Math.abs(hash) % 360
        return 'hsl(' + hue + ' 74% 58%)'
      }

      function normalizeDashboardPeer(peer) {
        if (!peer || typeof peer !== 'object') return null
        const role = peer.role === 'host' ? 'host' : peer.role === 'client' ? 'client' : 'viewer'
        const clientIdValue = typeof peer.clientId === 'string' ? peer.clientId.slice(0, 120) : ''
        const id = Number.isFinite(Number(peer.id)) ? Number(peer.id) : null
        const name = normalizeDisplayName(peer.name) || (id ? 'Peer #' + id : 'Peer')

        return {
          id,
          role,
          clientId: clientIdValue,
          name,
          color: typeof peer.color === 'string' && peer.color.length <= 64 ? peer.color : '#64748b',
          isTyping: peer.isTyping === true,
          cursorLine: Number.isFinite(Number(peer.cursorLine)) ? Number(peer.cursorLine) : null,
          cursorColumn: Number.isFinite(Number(peer.cursorColumn)) ? Number(peer.cursorColumn) : null,
          updatedAt: Number.isFinite(Number(peer.updatedAt)) ? Number(peer.updatedAt) : Date.now()
        }
      }

      function normalizeDashboardActivity(activity) {
        if (!activity || typeof activity !== 'object') return null
        return {
          id: Number.isFinite(Number(activity.id)) ? Number(activity.id) : null,
          type: typeof activity.type === 'string' ? activity.type.slice(0, 24) : 'event',
          name: normalizeDisplayName(activity.name) || 'Peer',
          clientId: typeof activity.clientId === 'string' ? activity.clientId.slice(0, 120) : '',
          message: typeof activity.message === 'string' && activity.message.trim()
            ? activity.message.trim().slice(0, 240)
            : 'Activity updated',
          timestamp: Number.isFinite(Number(activity.timestamp)) ? Number(activity.timestamp) : Date.now()
        }
      }

      function formatPeerTime(timestamp) {
        try {
          return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        } catch {
          return ''
        }
      }

      function clearPeerDashboardNode(node) {
        while (node?.firstChild) node.removeChild(node.firstChild)
      }

      function appendPeerDashboardEmpty(container, message) {
        const empty = document.createElement(container.tagName === 'UL' ? 'li' : 'div')
        empty.className = 'peer-empty'
        empty.textContent = message
        container.appendChild(empty)
      }

      function createPeerRoleBadge(role) {
        const badge = document.createElement('span')
        badge.className = 'peer-role-badge ' + role
        badge.textContent = role
        return badge
      }

      function createPeerCard(peer) {
        const card = document.createElement('article')
        card.className = 'peer-card'

        const avatar = document.createElement('span')
        avatar.className = 'peer-avatar'
        avatar.style.backgroundColor = peer.color
        avatar.textContent = (String(peer.name || '').trim().charAt(0) || '?').toUpperCase()

        const name = document.createElement('strong')
        name.className = 'peer-name'
        name.textContent = peer.clientId && peer.clientId === clientId
          ? peer.name + ' (You)'
          : peer.name

        const position = document.createElement('span')
        position.className = 'peer-position'
        if (peer.cursorLine && peer.cursorColumn) {
          position.textContent = peer.isTyping
            ? 'Editing line ' + peer.cursorLine + ', col ' + peer.cursorColumn
            : 'Cursor at line ' + peer.cursorLine + ', col ' + peer.cursorColumn
        } else {
          position.textContent = peer.isTyping ? 'Editing...' : 'Idle'
        }

        const updated = document.createElement('span')
        updated.className = 'peer-updated'
        updated.textContent = formatPeerTime(peer.updatedAt)

        card.appendChild(avatar)
        card.appendChild(name)
        card.appendChild(createPeerRoleBadge(peer.role))
        card.appendChild(position)
        card.appendChild(updated)
        return card
      }

      function renderPeerCards(container, peers, emptyMessage) {
        clearPeerDashboardNode(container)
        if (peers.length === 0) {
          appendPeerDashboardEmpty(container, emptyMessage)
          return
        }
        peers.forEach((peer) => container.appendChild(createPeerCard(peer)))
      }

      function renderPeerDashboard() {
        peerDashboardDirty = true
        if (peerDashboardBackdrop.hidden) return

        peerDashboardDirty = false
        const peers = []
        const editingPeers = []
        let totalPeers = 0
        let hostPeers = 0
        let clientPeers = 0
        let totalEditingPeers = 0
        latestPeerList.forEach((value) => {
          const peer = normalizeDashboardPeer(value)
          if (!peer) return
          totalPeers += 1
          if (peer.role === 'host') hostPeers += 1
          if (peer.role === 'client') clientPeers += 1
          if (peers.length < MAX_PEER_DASHBOARD_ITEMS) peers.push(peer)
          if (peer.isTyping) {
            totalEditingPeers += 1
            if (editingPeers.length < MAX_PEER_DASHBOARD_ITEMS) editingPeers.push(peer)
          }
        })
        const stats = [
          ['Total', totalPeers],
          ['Hosts', hostPeers],
          ['Clients', clientPeers],
          ['Editing', totalEditingPeers]
        ]

        peerDashboardRole.textContent = roomRole
        peerDashboardRole.className = 'peer-role-badge ' + roomRole
        peerDashboardRoomKey.textContent = getRoomKey() || roomBaseUrl || 'Room connected'
        clearPeerDashboardNode(peerDashboardStats)
        stats.forEach(([label, value]) => {
          const item = document.createElement('div')
          item.className = 'peer-stat'
          const count = document.createElement('strong')
          count.textContent = String(value)
          const caption = document.createElement('span')
          caption.textContent = label
          item.appendChild(count)
          item.appendChild(caption)
          peerDashboardStats.appendChild(item)
        })

        renderPeerCards(peerConnectedList, peers, 'No connected peers yet.')
        renderPeerCards(peerEditingList, editingPeers, 'Nobody is actively editing right now.')
        if (totalPeers > peers.length) {
          appendPeerDashboardEmpty(peerConnectedList, 'Showing the first ' + peers.length + ' connected peers.')
        }
        if (totalEditingPeers > editingPeers.length) {
          appendPeerDashboardEmpty(peerEditingList, 'Showing the first ' + editingPeers.length + ' active editors.')
        }
        clearPeerDashboardNode(peerActivityList)
        if (peerActivityLog.length === 0) {
          appendPeerDashboardEmpty(peerActivityList, peerActivityLoadError || 'No activity yet.')
          return
        }

        const peerNameByClientId = new Map(
          peers.filter((peer) => peer.clientId).map((peer) => [peer.clientId, peer.name])
        )
        peerActivityLog.slice(0, MAX_PEER_ACTIVITY_ITEMS).forEach((activity) => {
          const item = document.createElement('li')
          item.className = 'peer-activity-item'
          const message = document.createElement('div')
          message.className = 'peer-activity-message'
          const currentName = peerNameByClientId.get(activity.clientId) || activity.name
          message.textContent = activity.name !== currentName && activity.message.startsWith(activity.name + ' ')
            ? currentName + activity.message.slice(activity.name.length)
            : activity.message
          const meta = document.createElement('div')
          meta.className = 'peer-activity-meta'
          meta.textContent = currentName + ' | ' + activity.type + ' | ' + formatPeerTime(activity.timestamp)
          item.appendChild(message)
          item.appendChild(meta)
          peerActivityList.appendChild(item)
        })
        if (peerActivityLoadError) appendPeerDashboardEmpty(peerActivityList, peerActivityLoadError)
      }

      function mergePeerActivity(activity) {
        const isSnapshot = Array.isArray(activity)
        const incoming = (Array.isArray(activity) ? activity : [activity])
          .map(normalizeDashboardActivity)
          .filter(Boolean)
        if (isSnapshot) {
          peerActivityLog = incoming
            .sort((left, right) => right.timestamp - left.timestamp)
            .slice(0, MAX_PEER_ACTIVITY_ITEMS)
          peerActivityLoadError = ''
          renderPeerDashboard()
          return
        }
        if (incoming.length === 0) return

        const keys = new Set(incoming.map((item) => String(item.id) + ':' + item.timestamp))
        peerActivityLog = incoming.concat(
          peerActivityLog.filter((item) => !keys.has(String(item.id) + ':' + item.timestamp))
        )
          .sort((left, right) => right.timestamp - left.timestamp)
          .slice(0, MAX_PEER_ACTIVITY_ITEMS)
        renderPeerDashboard()
      }

      async function refreshPeerActivity() {
        try {
          const response = await fetch(roomUrl('/activity'))
          const body = await response.json()
          if (!response.ok || !Array.isArray(body.activity)) {
            throw new Error('Unable to refresh room activity')
          }
          peerActivityLog = body.activity
            .map(normalizeDashboardActivity)
            .filter(Boolean)
            .slice(0, MAX_PEER_ACTIVITY_ITEMS)
          peerActivityLoadError = ''
          renderPeerDashboard()
        } catch {
          peerActivityLoadError = 'Unable to refresh room activity.'
          renderPeerDashboard()
        }
      }

      function setPeerDashboardVisible(visible) {
        const shouldShow = visible === true
        peerDashboardBackdrop.hidden = !shouldShow
        peerDashboardBackdrop.setAttribute('aria-hidden', String(!shouldShow))
        if (!shouldShow) {
          peerProfileHint.textContent = ''
          return
        }

        input.blur()
        peerDisplayName.value = localAuthor.name
        if (peerDashboardDirty) renderPeerDashboard()
        refreshPeerActivity()
        peerDashboardClose.focus()
      }

      async function updatePeerDisplayName() {
        const nextName = normalizeDisplayName(peerDisplayName.value)
        if (!nextName) {
          peerProfileHint.textContent = 'Username cannot be empty.'
          return
        }

        peerDisplayNameSave.disabled = true
        peerProfileHint.textContent = 'Updating...'

        try {
          const response = await fetch(roomUrl('/presence'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...getPeerPayload(), name: nextName })
          })
          if (!response.ok) throw new Error('Unable to update username')
          localAuthor.name = nextName
          for (const line of Object.keys(localLineAttributions)) {
            localLineAttributions[line] = { ...localLineAttributions[line], name: nextName }
          }
          rebuildLineAttributions()
          renderLineGutter()
          schedulePresenceSend(true)
          persistPeerDisplayName(nextName)
          latestPeerList = latestPeerList.map((peer) => {
            return peer?.clientId === clientId ? { ...peer, name: nextName } : peer
          })
          renderPeerDashboard()

          try {
            await callNativeBridge('peer-profile', { name: nextName })
            peerProfileHint.textContent = 'Saved'
          } catch {
            peerProfileHint.textContent = 'Updated for this room, but could not save for future rooms.'
          }
        } catch (error) {
          peerProfileHint.textContent = error?.message || 'Unable to update username'
        } finally {
          peerDisplayNameSave.disabled = false
        }
      }

      function notifyNative(type, details) {
        if (!window.ReactNativeWebView) return

        window.ReactNativeWebView.postMessage(JSON.stringify({
          type,
          source: 'bare-http1',
          ...details
        }))
      }

      function notifyDocumentError(error, phase) {
        notifyNative('p2pmd-document-error', {
          error: error && error.message ? error.message : String(error || 'Unknown document error'),
          phase,
          stack: error && error.stack ? String(error.stack).slice(0, 2000) : ''
        })
      }

      function callNativeBridge(action, payload) {
        if (!window.ReactNativeWebView) {
          return Promise.reject(new Error('Native bridge is unavailable'))
        }

        const requestId = 'bridge-' + (++bridgeRequestId)
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            bridgeRequests.delete(requestId)
            reject(new Error('Native bridge request timed out'))
          }, 30000)

          bridgeRequests.set(requestId, {
            resolve,
            reject,
            timeout
          })

          notifyNative('p2pmd-bridge-request', {
            requestId,
            action,
            payload
          })
        })
      }

      window.__p2pmdResolveBridgeRequest = function(requestId, result) {
        const request = bridgeRequests.get(requestId)
        if (!request) return

        bridgeRequests.delete(requestId)
        clearTimeout(request.timeout)

        if (!result || result.ok !== true) {
          request.reject(new Error(result && result.error ? result.error : 'Native bridge request failed'))
          return
        }

        request.resolve(result)
      }

      // Everyone else's caret, with their name, over the editor, as the desktop
      // draws them. The editor does not wrap lines, so a caret's line gives
      // its height, and the text before it on that line how far along it is.
      let peerCaretsFrame = 0
      // Where Local AI is putting an edit in, or null.
      const AI_CARET_COLOR = '#8b5cf6'
      let aiCaretOffset = null
      function setAiCaret(offset) {
        aiCaretOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : null
        schedulePeerCarets()
      }

      function schedulePeerCarets() {
        if (peerCaretsFrame || !peerCarets) return
        peerCaretsFrame = requestAnimationFrame(() => {
          peerCaretsFrame = 0
          renderPeerCarets()
        })
      }

      function renderPeerCarets() {
        const peers = viewMode === 'edit' && input.clientWidth > 0
          ? latestPeerList.filter((peer) => peer && peer.clientId && peer.clientId !== clientId && Number(peer.cursorLine) >= 1)
          : []
        // Local AI's own caret, where it puts an edit in, as on the desktop.
        if (aiCaretOffset !== null && viewMode === 'edit' && input.clientWidth > 0) {
          const before = input.value.slice(0, Math.min(aiCaretOffset, input.value.length))
          const lineStart = before.lastIndexOf(newline) + 1
          peers.push({ clientId: 'create-with-ai', name: 'AI', color: AI_CARET_COLOR, cursorLine: before.split(newline).length, cursorColumn: before.length - lineStart + 1 })
        }
        if (peers.length === 0) {
          peerCarets.replaceChildren()
          return
        }

        const style = getComputedStyle(input)
        const lineHeight = parseFloat(style.lineHeight) || 20
        const paddingTop = parseFloat(style.paddingTop) || 0
        const paddingLeft = parseFloat(style.paddingLeft) || 0
        for (const property of CARET_FONT_PROPERTIES) {
          caretMeasure.style.setProperty(property, style.getPropertyValue(property))
        }
        const lines = input.value.split(newline)
        const fragment = document.createDocumentFragment()
        for (const peer of peers) {
          const lineIndex = Math.min(Math.floor(Number(peer.cursorLine)), lines.length) - 1
          const text = lines[lineIndex] || ''
          const column = Math.max(1, Math.min(Math.floor(Number(peer.cursorColumn)) || 1, text.length + 1))
          caretMeasure.textContent = text.slice(0, column - 1)
          const top = paddingTop + lineIndex * lineHeight - input.scrollTop
          const left = paddingLeft + caretMeasure.getBoundingClientRect().width - input.scrollLeft
          if (top + lineHeight < 0 || top > input.clientHeight || left < 0 || left > input.clientWidth) continue

          const caret = document.createElement('div')
          caret.className = 'peer-caret' +
            (peer.isTyping === false ? ' idle' : '') +
            (top < PEER_CARET_NAME_ROOM ? ' name-below' : '')
          caret.style.top = top + 'px'
          caret.style.left = left + 'px'
          caret.style.height = lineHeight + 'px'
          caret.style.setProperty('--peer-color', peerCaretColor(peer))
          caret.dataset.name = normalizeDisplayName(peer.name) || 'Peer'
          fragment.appendChild(caret)
        }
        caretMeasure.textContent = ''
        peerCarets.replaceChildren(fragment)
      }

      // A colour is whatever the person's editor says it is, so only one that
      // is plainly a colour is drawn.
      function peerCaretColor(peer) {
        const color = typeof peer.color === 'string' ? peer.color.trim() : ''
        return /^(#[0-9a-f]{3,8}|(rgb|hsl)a?[(][0-9a-z.,%/ ]+[)])$/i.test(color)
          ? color
          : colorFromClientId(String(peer.clientId))
      }

      // Where this person's caret is, for everyone else's editor to draw. It
      // used to go only with an edit, so a caret moved by a tap stayed where
      // the last edit left it. Sent a moment after it rests, and only when it
      // changed.
      let presenceSendTimer = null
      let lastPresencePayload = ''
      function schedulePresenceSend(force = false) {
        if (presenceSendTimer) clearTimeout(presenceSendTimer)
        presenceSendTimer = setTimeout(() => {
          presenceSendTimer = null
          sendPresenceNow(force)
        }, force ? 0 : PRESENCE_SEND_DELAY_MS)
      }

      async function sendPresenceNow(force) {
        const body = JSON.stringify({ ...getPeerPayload(), peerLineAttributions: localLineAttributions })
        if (!force && body === lastPresencePayload) return
        lastPresencePayload = body
        try {
          await fetch(roomUrl('/presence'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body
          })
        } catch {}
      }

      function getPeerPayload() {
        const cursor = getEditorCursorPosition()
        return {
          clientId,
          role: roomRole,
          name: localAuthor.name,
          color: localAuthor.color,
          latexModeEnabled,
          isTyping: localPeerIsTyping,
          cursorLine: cursor.line,
          cursorColumn: cursor.column
        }
      }

      function getEditorCursorPosition() {
        const offset = Number.isFinite(input.selectionStart) ? input.selectionStart : 0
        const beforeCursor = input.value.slice(0, offset)
        const lineStart = beforeCursor.lastIndexOf(newline) + 1
        return {
          line: beforeCursor.split(newline).length,
          column: offset - lineStart + 1
        }
      }

      function markLocalPeerTyping() {
        localPeerIsTyping = true
        if (localTypingResetTimer) clearTimeout(localTypingResetTimer)
        localTypingResetTimer = setTimeout(() => {
          localTypingResetTimer = null
          localPeerIsTyping = false
        }, PEER_TYPING_IDLE_MS)
      }

      function bytesToBase64(bytes) {
        let binary = ''
        for (let index = 0; index < bytes.byteLength; index++) {
          binary += String.fromCharCode(bytes[index])
        }
        return btoa(binary)
      }

      function base64ToBytes(value) {
        const binary = atob(value)
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index++) {
          bytes[index] = binary.charCodeAt(index)
        }
        return bytes
      }

      function queueRemoteYjsUpdate(encodedUpdate) {
        if (!ydoc || !window.Y) return

        try {
          const update = base64ToBytes(encodedUpdate)
          pendingRemoteUpdate = pendingRemoteUpdate
            ? window.Y.mergeUpdates([pendingRemoteUpdate, update])
            : update
        } catch (error) {
          notifyDocumentError(error, 'editor-error')
          return
        }

        if (remoteUpdateTimer) return
        remoteUpdateTimer = setTimeout(() => {
          remoteUpdateTimer = null
          applyPendingRemoteYjsUpdate()
        }, REMOTE_UPDATE_BATCH_MS)
      }

      function applyPendingRemoteYjsUpdate() {
        if (!pendingRemoteUpdate || !ydoc || !window.Y) return

        const update = pendingRemoteUpdate
        pendingRemoteUpdate = null

        try {
          isApplyingRemote = true
          window.Y.applyUpdate(ydoc, update, Y_ORIGIN_REMOTE)
        } catch (error) {
          notifyDocumentError(error, 'editor-error')
        } finally {
          isApplyingRemote = false
        }
      }

      // Trimming what matches at both ends finds what changed, but not always
      // where: a line break typed next to another one could be either, and the
      // CRDT keeps the place it is given. Trimming picked the later one, so a
      // line typed just before a note's last line break went after it, into
      // whatever someone else was typing at the end. Typing leaves the caret
      // right after what was typed, or where text was deleted, so when the
      // caret fits the change it says where.
      function diffTextChange(oldText, newText, caret = null) {
        const grown = newText.length - oldText.length
        if (Number.isInteger(caret) && caret >= 0 && caret <= newText.length && grown !== 0) {
          if (grown > 0 && caret >= grown) {
            const at = caret - grown
            if (newText.startsWith(oldText.slice(0, at)) && newText.endsWith(oldText.slice(at))) {
              return { prefix: at, oldSuffix: at, newSuffix: caret }
            }
          } else if (grown < 0 && oldText.startsWith(newText.slice(0, caret)) && oldText.endsWith(newText.slice(caret))) {
            return { prefix: caret, oldSuffix: caret - grown, newSuffix: caret }
          }
        }

        let prefix = 0
        const minLength = Math.min(oldText.length, newText.length)
        while (prefix < minLength && oldText[prefix] === newText[prefix]) prefix += 1

        let oldSuffix = oldText.length
        let newSuffix = newText.length
        while (
          oldSuffix > prefix &&
          newSuffix > prefix &&
          oldText[oldSuffix - 1] === newText[newSuffix - 1]
        ) {
          oldSuffix -= 1
          newSuffix -= 1
        }

        return { prefix, oldSuffix, newSuffix }
      }

      function applyTextDiff(ytextRef, oldText, newText, origin, change = null) {
        if (!ytextRef || oldText === newText) return

        const { prefix, oldSuffix, newSuffix } = change || diffTextChange(oldText, newText)

        const deleteLength = oldSuffix - prefix
        const insertedText = newText.slice(prefix, newSuffix)

        ytextRef.doc.transact(() => {
          if (deleteLength > 0) ytextRef.delete(prefix, deleteLength)
          if (insertedText) ytextRef.insert(prefix, insertedText)
        }, origin)
      }

      function getYTextSnapshot() {
        if (!ytext) return ytextSnapshot
        if (typeof ytextSnapshot === 'string' && ytextSnapshot.length === ytext.length) {
          return ytextSnapshot
        }
        ytextSnapshot = ytext.toString()
        return ytextSnapshot
      }

      async function loadDocument() {
        try {
          const result = await withInitialRoomRetry(async () => {
            const response = await fetch(roomUrl('/doc'))
            const body = await response.json()

            if (!response.ok || typeof body.content !== 'string') {
              throw new Error(body.error || 'Unable to load document')
            }

            return body
          })

          input.value = result.content
          lastSyncedContent = result.content
          lastInputContent = result.content
          applyLineAttributionsFromDocument(result)
          notifyNative('p2pmd-document-loaded', {
            updatedAt: result.updatedAt,
            // A note opened is named again, though nobody writes in it: a
            // name worked out by an older rule does not stay.
            ...(result.content.trim() ? noteSummaryFor(result.content) : {})
          })
        } catch (error) {
          notifyDocumentError(error, 'editor-error')
        }
      }

      function scheduleDocumentSave() {
        if (!canEdit()) {
          // Whatever changed the text while the host is away goes back.
          const kept = ydoc && ytext ? getYTextSnapshot() : lastInputContent
          if (input.value !== kept) input.value = kept
          return
        }
        if (saveTimer) clearTimeout(saveTimer)
        markLocalPeerTyping()
        const newText = input.value
        const oldText = ydoc && ytext ? getYTextSnapshot() : lastInputContent
        const caret = input.selectionStart === input.selectionEnd ? input.selectionStart : null
        const change = diffTextChange(oldText, newText, caret)
        const gutterUpdate = markEditedLines(oldText, newText, change)
        lastInputContent = newText
        if (gutterUpdate) renderLineGutter(gutterUpdate)
        notifyNative('p2pmd-document-pending', {})

        if (ydoc && ytext) {
          if (newText !== oldText) {
            applyTextDiff(ytext, oldText, newText, Y_ORIGIN_LOCAL_INPUT, change)
          }
          return
        }

        saveTimer = setTimeout(() => {
          saveTimer = null
          pendingContent = input.value
          flushDocumentSave()
        }, 200)
      }

      function replaceDocumentRange(start, end, replacement, selectionStart, selectionEnd) {
        input.value = input.value.slice(0, start) + replacement + input.value.slice(end)
        input.focus()
        input.setSelectionRange(selectionStart, selectionEnd)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }

      function wrapSelection(prefix, suffix) {
        const start = input.selectionStart
        const end = input.selectionEnd
        const selected = input.value.slice(start, end)
        const replacement = prefix + selected + suffix
        const nextStart = start + prefix.length
        const nextEnd = selected ? nextStart + selected.length : nextStart

        replaceDocumentRange(start, end, replacement, nextStart, nextEnd)
      }

      function replaceCurrentLinePrefix(prefix, removablePattern) {
        const cursor = input.selectionStart
        const lineStart = input.value.lastIndexOf(newline, cursor - 1) + 1
        const lineEndIndex = input.value.indexOf(newline, cursor)
        const lineEnd = lineEndIndex === -1 ? input.value.length : lineEndIndex
        const line = input.value.slice(lineStart, lineEnd)
        const existingPrefix = line.match(removablePattern)
        const cleanLine = existingPrefix ? line.slice(existingPrefix[0].length) : line
        const replacement = existingPrefix && existingPrefix[0] === prefix
          ? cleanLine
          : prefix + cleanLine
        const prefixDifference = replacement.length - line.length
        const nextCursor = Math.max(lineStart, cursor + prefixDifference)

        replaceDocumentRange(lineStart, lineEnd, replacement, nextCursor, nextCursor)
      }

      function replaceSelectedLines(type) {
        const start = input.selectionStart
        const end = input.selectionEnd
        const lineStart = input.value.lastIndexOf(newline, start - 1) + 1
        const lineEndIndex = input.value.indexOf(newline, end)
        const lineEnd = lineEndIndex === -1 ? input.value.length : lineEndIndex
        const lines = input.value.slice(lineStart, lineEnd).split(newline)
        const numbered = type === 'ol'
        const markerPattern = numbered ? /^[0-9]+[.][ \t]+/ : /^[-*+][ \t]+/
        const nonEmptyLines = lines.filter((line) => line.trim())
        const removeMarkers = nonEmptyLines.length > 0 &&
          nonEmptyLines.every((line) => markerPattern.test(line))
        let number = 1

        const replacement = lines.map((line) => {
          if (!line.trim()) return line
          const cleanLine = line.replace(/^([-*+]|[0-9]+[.])[ \t]+/, '')
          if (removeMarkers) return cleanLine
          if (!numbered) return '- ' + cleanLine
          return (number++) + '. ' + cleanLine
        }).join(newline)

        replaceDocumentRange(
          lineStart,
          lineEnd,
          replacement,
          lineStart,
          lineStart + replacement.length
        )
      }

      function insertLink() {
        const start = input.selectionStart
        const end = input.selectionEnd
        const selected = input.value.slice(start, end)

        if (selected && /^(https?:[/][/]|www[.]|[a-z0-9-]+[.][a-z]{2,})/i.test(selected.trim())) {
          const replacement = '[](' + selected + ')'
          replaceDocumentRange(start, end, replacement, start + 1, start + 1)
          return
        }

        const label = selected || 'text'
        const replacement = '[' + label + '](url)'
        const urlStart = start + label.length + 3
        replaceDocumentRange(start, end, replacement, urlStart, urlStart + 3)
      }

      function insertImage() {
        const start = input.selectionStart
        const end = input.selectionEnd
        const selected = input.value.slice(start, end)

        if (imageUploadInput) {
          pendingImageSelection = createPendingImageSelection(start, end, selected || '')
          imageUploadInput.value = ''
          imageUploadInput.click()
          return
        }

        if (selected && /^(https?:[/][/]|www[.]|[a-z0-9-]+[.][a-z]{2,}|[.]?[/])/i.test(selected.trim())) {
          const replacement = '![](' + selected + ')'
          replaceDocumentRange(start, end, replacement, start + 3, start + 3)
          return
        }

        const altText = selected || 'image'
        const replacement = '![' + altText + ']()'
        replaceDocumentRange(start, end, replacement, start + replacement.length - 1, start + replacement.length - 1)
      }

      async function handleImageUploadSelection(event) {
        const file = event.target.files && event.target.files[0]
        const selection = pendingImageSelection
        pendingImageSelection = null
        if (!file || !selection) return

        const insertion = resolvePendingImageSelection(selection)
        const placeholder = createImageUploadPlaceholder()
        const placeholderStart = Math.min(insertion.start, input.value.length)
        const placeholderBlock = createMarkdownBlock(input.value, insertion.start, insertion.end, placeholder)
        replaceDocumentRange(insertion.start, insertion.end, placeholderBlock.text, placeholderBlock.cursor, placeholderBlock.cursor)

        try {
          const contentBase64 = await readFileAsBase64(file)

          const result = await callNativeBridge('hyper-image', {
            name: file.name || 'image',
            contentBase64
          })

          if (typeof result.url !== 'string') {
            throw new Error(result.error || 'Unable to upload image')
          }

          const altText = normalizeImageAltText(insertion.altText || result.name || file.name || 'image')
          const replacement = createImageMarkdown(altText, result.url)
          replaceUploadPlaceholder(placeholderStart, placeholder, replacement)
          notifyNative('p2pmd-image-uploaded', {
            url: result.url,
            name: result.name || file.name || 'image'
          })
        } catch (error) {
          replaceUploadPlaceholder(placeholderStart, placeholder, '![upload failed]')
          notifyDocumentError(error, 'editor-error')
        }
      }

      function createImageUploadPlaceholder() {
        return '![uploading..](#p2pmd-upload-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + ')'
      }

      function createPendingImageSelection(start, end, altText) {
        if (ydoc && ytext && window.Y?.createRelativePositionFromTypeIndex) {
          return {
            altText,
            start,
            end,
            relativeStart: window.Y.createRelativePositionFromTypeIndex(ytext, start),
            relativeEnd: window.Y.createRelativePositionFromTypeIndex(ytext, end)
          }
        }

        return {
          altText,
          start,
          end
        }
      }

      function resolvePendingImageSelection(selection) {
        if (
          selection.relativeStart &&
          selection.relativeEnd &&
          ydoc &&
          ytext &&
          window.Y?.createAbsolutePositionFromRelativePosition
        ) {
          const start = window.Y.createAbsolutePositionFromRelativePosition(selection.relativeStart, ydoc)
          const end = window.Y.createAbsolutePositionFromRelativePosition(selection.relativeEnd, ydoc)

          if (start && end && start.type === ytext && end.type === ytext) {
            return {
              start: Math.max(0, Math.min(start.index, input.value.length)),
              end: Math.max(0, Math.min(end.index, input.value.length)),
              altText: selection.altText
            }
          }
        }

        return {
          start: Math.max(0, Math.min(selection.start, input.value.length)),
          end: Math.max(0, Math.min(selection.end, input.value.length)),
          altText: selection.altText
        }
      }

      function createImageMarkdown(altText, url) {
        return '![' + altText + '](' + url + ')'
      }

      function createMarkdownBlock(content, start, end, markdown) {
        const prefix = start > 0 && content[start - 1] !== newline ? newline : ''
        let suffix = end < content.length && content[end] !== newline ? newline : ''
        // A "---" right under the image would underline it as a heading instead
        // of starting the next slide, so a blank line stays between them.
        if (!suffix && content.slice(end + 1).split(newline, 1)[0] === '---') suffix = newline
        const text = prefix + markdown + suffix
        const cursor = start + text.length

        return {
          text,
          cursor
        }
      }

      function replaceUploadPlaceholder(start, placeholder, replacement) {
        if (input.value.slice(start, start + placeholder.length) === placeholder) {
          replaceDocumentRange(start, start + placeholder.length, replacement, start + replacement.length, start + replacement.length)
          return
        }

        const index = input.value.indexOf(placeholder)
        if (index !== -1) {
          replaceDocumentRange(index, index + placeholder.length, replacement, index + replacement.length, index + replacement.length)
        }
      }

      function readFileAsBase64(file) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader()

          reader.onload = () => {
            const result = typeof reader.result === 'string' ? reader.result : ''
            const commaIndex = result.indexOf(',')

            if (commaIndex === -1) {
              reject(new Error('Unable to read selected image.'))
              return
            }

            resolve(result.slice(commaIndex + 1))
          }

          reader.onerror = () => {
            reject(reader.error || new Error('Unable to read selected image.'))
          }

          reader.readAsDataURL(file)
        })
      }

      function normalizeImageAltText(value) {
        let text = String(value || 'image')
        const extensionIndex = text.lastIndexOf('.')
        if (extensionIndex > 0) text = text.slice(0, extensionIndex)

        text = text
          .split('[').join(' ')
          .split(']').join(' ')
          .split('(').join(' ')
          .split(')').join(' ')
          .split(' ')
          .filter(Boolean)
          .join(' ')
          .trim()

        return text || 'image'
      }

      function renderTemplateMenu() {
        if (!templateMenu) return

        for (const template of templates) {
          const button = document.createElement('button')
          button.type = 'button'
          button.dataset.template = template.id
          button.setAttribute('role', 'menuitem')

          const label = document.createElement('span')
          label.className = 'template-label'
          label.textContent = template.label

          const description = document.createElement('span')
          description.className = 'template-description'
          description.textContent = template.description

          button.append(label, description)
          templateMenu.append(button)
        }
      }

      function setTemplateMenuOpen(open) {
        if (!templateMenu) return
        // A client can only replace the document once the host has turned
        // LaTeX mode on. Until then the entries are greyed out, since tappable
        // ones that did nothing looked broken.
        if (open) {
          const allowed = roomRole === 'host' || latexModeEnabled
          for (const item of templateMenu.querySelectorAll('button[data-template]')) {
            item.disabled = !allowed
            item.title = allowed ? '' : 'The host has not turned on LaTeX mode yet'
          }
        }
        templateMenu.hidden = !open
        const trigger = formattingToolbar.querySelector('[data-menu="template"]')
        if (trigger) trigger.setAttribute('aria-expanded', String(open))
      }

      function toggleTemplateMenu() {
        setTemplateMenuOpen(templateMenu ? templateMenu.hidden : false)
      }

      function closeTemplateMenuOnOutsideClick(event) {
        if (!templateMenu || templateMenu.hidden) return
        const target = event.target
        if (templateMenu.contains(target) || target?.closest?.('[data-menu="template"]')) return
        setTemplateMenuOpen(false)
      }

      function applyTemplate(templateId) {
        const template = templates.find((entry) => entry.id === templateId)
        if (!template) return
        if (roomRole !== 'host' && !latexModeEnabled) return

        if (input.value.trim() && !window.confirm('Replace the current document with this template?')) {
          return
        }

        if (roomRole === 'host') setLatexMode(true)
        // A paper or a doc replaces a deck, so the note is no longer slides.
        if (!template.slideTemplate) {
          presenting = false
          slidesButton?.setAttribute('aria-pressed', 'false')
        }
        setTemplateMenuOpen(false)
        replaceDocumentRange(0, input.value.length, template.content, 0, 0)
      }

      ${embeddedSlideBreakCheck}

      ${embeddedLineAuthors}

      function viewAsSlides() {
        if (!hasSlideBreaks(input.value)) {
          if (input.value.trim() && !window.confirm('This will clear your notes and give you a slides template. Continue?')) {
            return
          }
          replaceDocumentRange(0, input.value.length, slidesTemplate, 0, 0)
        }

        setViewMode('slides')
      }

      // Pressed in the editor while the note is a deck, it makes it a note again.
      function toggleSlides() {
        if (presenting && viewMode === 'edit') {
          presenting = false
          slidesButton?.setAttribute('aria-pressed', 'false')
          return
        }
        viewAsSlides()
      }

      function applyFormatting(format) {
        const codeMarker = String.fromCharCode(96)

        if (format === 'bold') wrapSelection('**', '**')
        else if (format === 'italic') wrapSelection('*', '*')
        else if (format === 'h1') replaceCurrentLinePrefix('# ', /^#+[ \t]+/)
        else if (format === 'h2') replaceCurrentLinePrefix('## ', /^#+[ \t]+/)
        else if (format === 'ul' || format === 'ol') replaceSelectedLines(format)
        else if (format === 'link') insertLink()
        else if (format === 'image') insertImage()
        else if (format === 'latex') setLatexMode(!latexModeEnabled)
        else if (format === 'inline-math') wrapSelection('$', '$')
        else if (format === 'block-math') wrapSelection('$$' + newline, newline + '$$')
        else if (format === 'slides') toggleSlides()
        else if (format === 'inline-code') wrapSelection(codeMarker, codeMarker)
        else if (format === 'code-block') {
          wrapSelection(codeMarker.repeat(3) + newline, newline + codeMarker.repeat(3))
        } else if (format === 'quote') {
          replaceCurrentLinePrefix('> ', /^>[ \t]+/)
        }
      }

      function getToolbarButton(event) {
        return event.target?.closest?.('button[data-format], button[data-template], button[data-menu], button[data-keyboard]') || null
      }

      function runToolbarButton(button) {
        // The check mark puts the keyboard away, as the system's did.
        if (button && button.dataset.keyboard === 'done') {
          input.blur()
          return true
        }
        if (!button || viewMode !== 'edit' || !canEdit()) return false
        if (button.dataset.menu === 'template') {
          toggleTemplateMenu()
          return true
        }
        if (button.dataset.template) {
          applyTemplate(button.dataset.template)
          return true
        }
        applyFormatting(button.dataset.format)
        return true
      }

      function handleToolbarFormat(event) {
        return runToolbarButton(getToolbarButton(event))
      }

      function restoreSelection(selection) {
        if (!selection) return
        input.focus()
        input.setSelectionRange(selection.start, selection.end)
      }

      function handleToolbarPointerDown(event) {
        const button = getToolbarButton(event)
        if (!button || viewMode !== 'edit') {
          toolbarPointerState = null
          return
        }

        // Pressing a button in the keyboard bar would otherwise blur the
        // textarea, close the keyboard, and drop the bar with it. The action
        // runs on pointerup, so nothing is lost by refusing the focus change.
        if (event.currentTarget === keyboardToolbar) event.preventDefault()

        toolbarPointerState = {
          button,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          selection: {
            start: input.selectionStart,
            end: input.selectionEnd
          }
        }
      }

      function handleToolbarPointerUp(event) {
        const state = toolbarPointerState
        toolbarPointerState = null
        if (!state || state.pointerId !== event.pointerId || viewMode !== 'edit') return

        const movedX = Math.abs(event.clientX - state.x)
        const movedY = Math.abs(event.clientY - state.y)
        if (movedX > TOOLBAR_TAP_MOVEMENT_LIMIT || movedY > TOOLBAR_TAP_MOVEMENT_LIMIT) {
          suppressToolbarClick = true
          return
        }

        event.preventDefault()
        suppressToolbarClick = true
        restoreSelection(state.selection)
        runToolbarButton(state.button)
      }

      // visualViewport is the only thing that reports how much of the page the
      // keyboard is covering. window.innerHeight does not change when the
      // keyboard opens on iOS, and on Android it changes inconsistently
      // depending on the soft-input mode, so neither can be used on its own.
      const KEYBOARD_TOOLBAR_GAP = 6

      // Distance from the top of the layout viewport down to where the bar's
      // own top edge belongs: the bottom of the visual viewport, less the bar
      // and a small gap. Without visualViewport there is nothing reporting the
      // keyboard, so it sits at the bottom of the page.
      function keyboardToolbarOffset(barHeight) {
        const viewport = window.visualViewport
        const bottom = viewport
          ? viewport.offsetTop + viewport.height
          : window.innerHeight
        return Math.max(0, bottom - barHeight - KEYBOARD_TOOLBAR_GAP)
      }

      let keyboardToolbarOffsetApplied = null

      function syncKeyboardToolbar() {
        if (!keyboardToolbar) return
        // Tied to the editor having focus, not to the keyboard being up. A
        // simulator with a hardware keyboard attached never covers the page,
        // and gating on that made the bar vanish after the first tap.
        const open = document.activeElement === input && viewMode === 'edit'
        if (keyboardToolbar.hidden === open) keyboardToolbar.hidden = !open
        if (!open) {
          keyboardToolbarOffsetApplied = null
          setKeyboardCover(0)
          setKeyboardCompact(false)
          return
        }
        const offset = keyboardToolbarOffset(keyboardToolbar.offsetHeight)
        if (offset !== keyboardToolbarOffsetApplied) {
          keyboardToolbarOffsetApplied = offset
          keyboardToolbar.style.transform = 'translate3d(0, ' + offset + 'px, 0)'
        }
        setKeyboardCover(keyboardCoverFor(offset))
        setKeyboardCompact(!!appShell && offset - appShell.getBoundingClientRect().top < KEYBOARD_COMPACT_ROOM)
      }

      // Less room than this between the top of the page and the bar over
      // the keyboard, and the page makes do with less (keyboard-compact).
      // Measured from the page's top, which the change does not move.
      const KEYBOARD_COMPACT_ROOM = 200

      function setKeyboardCompact(compact) {
        if (document.body.classList.contains('keyboard-compact') === compact) return
        document.body.classList.toggle('keyboard-compact', compact)
        syncLineGutterScroll()
        if (compact) window.requestAnimationFrame(revealCaretLine)
      }

      // How much of the page, from its bottom up, the keyboard and the bar
      // over it cover: the page then ends where the bar starts. Measured from
      // where the bar is and where the page ends now, never a guess at the
      // keyboard's height, which differs with each phone, keyboard and
      // orientation. On Android the view has already shrunk above the
      // keyboard, and only the bar is left to make room for.
      const appShell = document.querySelector('.app-shell')
      let keyboardCover = 0

      function keyboardCoverFor(barTop) {
        if (!appShell) return 0
        return Math.max(0, Math.round(keyboardCover + appShell.getBoundingClientRect().bottom - barTop))
      }

      function setKeyboardCover(cover) {
        if (cover === keyboardCover) return
        keyboardCover = cover
        document.documentElement.style.setProperty('--keyboard-cover', cover + 'px')
        if (cover) {
          // iOS slid the whole page up to show the caret over the keyboard,
          // which hid the bar at the top. Now that the page fits above the
          // keyboard, it comes back down.
          const viewport = window.visualViewport
          if (window.scrollY > 0 || (viewport && viewport.offsetTop > 0)) window.scrollTo(0, 0)
          // After the tap that brought the keyboard has put the caret: the
          // focus comes first, with the caret still where it was before.
          window.requestAnimationFrame(() => window.requestAnimationFrame(revealCaretLine))
        }
        schedulePeerCarets()
      }

      // The line with the caret, all of it, in sight in the editor. Lines
      // never wrap here (wrap="off"), so a line's place is its number times
      // the line height.
      function revealCaretLine() {
        if (document.activeElement !== input) return
        const style = getComputedStyle(input)
        const lineHeight = parseFloat(style.lineHeight) || 20
        const padTop = parseFloat(style.paddingTop) || 0
        const padBottom = parseFloat(style.paddingBottom) || 0
        const line = input.value.slice(0, input.selectionEnd).split(newline).length - 1
        const top = padTop + line * lineHeight
        const bottom = top + lineHeight + padBottom
        if (bottom > input.scrollTop + input.clientHeight) input.scrollTop = bottom - input.clientHeight
        else if (top - padTop < input.scrollTop) input.scrollTop = Math.max(0, top - padTop)
      }

      // iOS does not fire a visualViewport event for every movement that
      // matters: scrolling the page with the keyboard up moves the bar without
      // telling us, which is how it ended up behind the keyboard. While the
      // editor holds focus, read the viewport every frame instead. The work is
      // one property read and an early return unless the number changed.
      let keyboardToolbarFrame = 0

      function trackKeyboardToolbar() {
        keyboardToolbarFrame = 0
        syncKeyboardToolbar()
        if (document.activeElement === input && viewMode === 'edit') {
          keyboardToolbarFrame = window.requestAnimationFrame(trackKeyboardToolbar)
        }
      }

      function scheduleKeyboardToolbarSync() {
        if (keyboardToolbarFrame) window.cancelAnimationFrame(keyboardToolbarFrame)
        trackKeyboardToolbar()
      }

      function preventNativeContextMenu(event) {
        if (event.target !== input) return
        event.preventDefault()
      }

      function applyLineAttributionsFromDocument(documentState) {
        documentLineAttributions = normalizeLineAttributions(
          documentState.lineAttributions || documentState.lineAuthors,
          documentState.content || ''
        )
        takeOwnLines(documentLineAttributions)
        rebuildLineAttributions()
        renderLineGutter()
      }

      function getSyncedDocumentFromResponse(result, fallbackContent) {
        if (result?.document && typeof result.document.content === 'string') {
          return result.document
        }

        return {
          content: typeof fallbackContent === 'string' ? fallbackContent : input.value,
          updatedAt: Date.now(),
          lineAttributions
        }
      }

      function mergeLineAttributionsFromPeerList(peerList, shouldRender = true) {
        if (!Array.isArray(peerList)) return

        for (const peer of peerList) {
          // A person's lines come only when they change, so a list without
          // them keeps what came before.
          if (!peer || typeof peer !== 'object' || !peer.lineAttributions) continue
          const peerClientId = typeof peer.clientId === 'string' ? peer.clientId : ''
          if (!peerClientId) continue

          const claims = {}
          const normalized = normalizeLineAttributions(peer.lineAttributions, input.value)
          for (const [line, attribution] of Object.entries(normalized)) {
            claims[line] = { ...attribution, clientId: attribution.clientId || peerClientId }
          }
          if (peerClientId === clientId) {
            takeOwnLines(claims)
            continue
          }
          peerLineAttributionsByClient.set(peerClientId, claims)
        }

        rebuildLineAttributions()
        if (shouldRender) renderLineGutter()
      }

      function takeOwnLines(attributions) {
        if (ownLinesTaken) return
        let found = false
        for (const [line, attribution] of Object.entries(attributions || {})) {
          if (attribution?.clientId !== clientId) continue
          found = true
          // Under the name and color this person goes by now: the record
          // keeps the ones from when each line was written.
          if (!localLineAttributions[line]) {
            localLineAttributions[line] = { ...attribution, name: localAuthor.name, color: localAuthor.color }
          }
        }
        if (found) ownLinesTaken = true
      }

      // Each line's newest author, the same rule every editor and host uses.
      function rebuildLineAttributions(content = input.value) {
        const count = getLineCount(content)
        const merged = {}
        const consider = (line, attribution) => {
          const lineNumber = Number(line)
          if (!attribution || !Number.isInteger(lineNumber) || lineNumber < 1 || lineNumber > count) return
          merged[line] = newerLineAuthor(merged[line], attribution)
        }

        // The record speaks for people who left. Someone here sends all of
        // their own lines, so the record's line under them may be one they no
        // longer have.
        for (const [line, attribution] of Object.entries(documentLineAttributions)) {
          if (attribution.clientId === clientId || peerLineAttributionsByClient.has(attribution.clientId)) continue
          consider(line, attribution)
        }
        for (const [peerClientId, claims] of peerLineAttributionsByClient) {
          if (peerClientId === clientId) continue
          for (const [line, attribution] of Object.entries(claims)) consider(line, attribution)
        }
        for (const [line, attribution] of Object.entries(localLineAttributions)) consider(line, attribution)
        lineAttributions = merged
      }

      function moveLineAuthors(moved) {
        localLineAttributions = shiftLineAuthors(localLineAttributions, moved)
        documentLineAttributions = shiftLineAuthors(documentLineAttributions, moved)
        for (const [peerClientId, claims] of peerLineAttributionsByClient) {
          peerLineAttributionsByClient.set(peerClientId, shiftLineAuthors(claims, moved))
        }
      }

      function normalizeLineAttributions(attributions, content) {
        const count = getLineCount(content)
        const normalized = {}

        if (Array.isArray(attributions)) {
          attributions.forEach((value, index) => {
            const attribution = normalizeLineAttribution(value)
            if (attribution && index < count) normalized[String(index + 1)] = attribution
          })
          return normalized
        }

        if (attributions && typeof attributions === 'object') {
          Object.keys(attributions).forEach((line) => {
            const lineNumber = Number(line)
            const attribution = normalizeLineAttribution(attributions[line])
            if (!Number.isInteger(lineNumber) || lineNumber < 1 || lineNumber > count || !attribution) return

            normalized[String(lineNumber)] = attribution
          })
        }

        return normalized
      }

      function normalizeLineAttribution(attribution) {
        if (!attribution || typeof attribution !== 'object') return null

        const color = typeof attribution.color === 'string' ? attribution.color.trim() : ''
        if (!color) return null

        const normalized = {
          clientId: typeof attribution.clientId === 'string' ? attribution.clientId : '',
          color,
          name: typeof attribution.name === 'string' ? attribution.name : ''
        }
        const updatedAt = Number(attribution.updatedAt)
        if (Number.isFinite(updatedAt) && updatedAt >= 0) normalized.updatedAt = updatedAt
        return normalized
      }

      function getLineCount(content) {
        return Math.max(String(content || '').split(newline).length, 1)
      }

      function markEditedLines(previousContent, nextContent, change = null) {
        if (previousContent === nextContent) return null

        const previousValue = String(previousContent || '')
        const nextValue = String(nextContent || '')
        const { prefix, oldSuffix, newSuffix } = change || diffTextChange(previousValue, nextValue)
        const delta = []
        if (prefix > 0) delta.push({ retain: prefix })
        if (oldSuffix > prefix) delta.push({ delete: oldSuffix - prefix })
        if (newSuffix > prefix) delta.push({ insert: nextValue.slice(prefix, newSuffix) })

        const { moved, written, firstLine } = lineChangesFromDelta(previousValue, delta)
        moveLineAuthors(moved)
        const editedAttribution = { ...localAuthor, updatedAt: Date.now() }
        for (const line of written) localLineAttributions[String(line)] = editedAttribution
        rebuildLineAttributions(nextValue)

        const previousLineCount = getLineCount(previousValue)
        const nextLineCount = getLineCount(nextValue)
        const startLine = Math.max(1, firstLine || 1)
        let lastWritten = startLine
        for (const line of written) lastWritten = Math.max(lastWritten, line)
        return {
          startLine,
          endLine: previousLineCount === nextLineCount ? lastWritten : nextLineCount,
          lineCount: nextLineCount
        }
      }

      function renderLineGutter(update = null) {
        const count = Math.max(update?.lineCount || getLineCount(input.value), 1)

        while (lineGutter.childElementCount > count) {
          lineGutter.lastElementChild.remove()
        }
        while (lineGutter.childElementCount < count) {
          lineGutter.appendChild(document.createElement('div'))
        }

        const startIndex = update ? Math.max(0, update.startLine - 1) : 0
        const endIndex = update ? Math.min(count - 1, update.endLine - 1) : count - 1
        for (let index = startIndex; index <= endIndex; index++) {
          const line = lineGutter.children[index]
          const attribution = lineAttributions[String(index + 1)] || null
          const isLocal = attribution && attribution.clientId === clientId
          const lineOrigin = attribution ? (isLocal ? 'local' : 'remote') : 'loaded'
          line.className = 'gutter-line ' + lineOrigin
          line.style.borderRightColor = attribution ? attribution.color : ''
          line.title = lineOrigin === 'remote'
            ? 'Edited by ' + (attribution.name || 'remote peer')
            : lineOrigin === 'local'
              ? 'Edited on this device'
              : 'Loaded document line'
          line.textContent = String(index + 1)
        }

        syncLineGutterScroll()
      }

      function syncLineGutterScroll() {
        lineGutter.style.transform = 'translateY(-' + input.scrollTop + 'px)'
        schedulePeerCarets()
      }

      function continueListOnEnter(event) {
        if (event.key !== 'Enter') return

        const cursor = input.selectionStart
        if (cursor !== input.selectionEnd) return

        const lineStart = input.value.lastIndexOf(newline, cursor - 1) + 1
        const line = input.value.slice(lineStart, cursor)
        const bullet = line.match(/^([-*+])[ \t]+/)
        const ordered = line.match(/^([0-9]+)[.][ \t]+/)
        let nextPrefix = null

        if (bullet) nextPrefix = bullet[1] + ' '
        else if (ordered) nextPrefix = (Number(ordered[1]) + 1) + '. '

        if (!nextPrefix) return

        event.preventDefault()
        replaceDocumentRange(cursor, cursor, newline + nextPrefix, cursor + newline.length + nextPrefix.length, cursor + newline.length + nextPrefix.length)
      }

      async function flushDocumentSave() {
        if (saveInFlight || pendingContent === null) return

        saveInFlight = true

        try {
          while (pendingContent !== null) {
            const content = pendingContent
            pendingContent = null

            if (content === lastSyncedContent) continue

            notifyNative('p2pmd-document-syncing', {})

            const response = await fetch(roomUrl('/doc'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                content,
                ...getPeerPayload(),
                lineAttributions,
                peerLineAttributions: localLineAttributions
              })
            })
            const result = await response.json()

            if (!response.ok || !result.ok) {
              throw new Error(result.error || 'Unable to save document')
            }

            const syncedDocument = getSyncedDocumentFromResponse(result, content)
            lastSyncedContent = syncedDocument.content
            applyLineAttributionsFromDocument(syncedDocument)
            notifyNative('p2pmd-document-saved', {
              updatedAt: syncedDocument.updatedAt,
              contentLength: syncedDocument.content.length,
              ...noteSummaryFor(syncedDocument.content)
            })
          }
        } catch (error) {
          notifyDocumentError(error, 'editor-error')
        } finally {
          saveInFlight = false
          if (pendingContent !== null) flushDocumentSave()
        }
      }

      // A reconnect can find the host restarted from an older save, without
      // edits this phone already has. Updates sent after that build on them,
      // so the host could never apply them and the note split in two: the host
      // on one copy, everyone else on another. On every connection the two
      // compare, and this phone takes what the host has and sends what it
      // lacks. Only between copies of the same note: a host that started the
      // note again from its text shares no history with it, and sending
      // everything would write the note out twice.
      //
      // Mirrors compareWithHost in the p2pmd repo's yjs-sync.js.
      function compareWithHost(Y, doc, hostState) {
        const hostVector = Y.encodeStateVectorFromUpdate(hostState)
        const host = Y.decodeStateVector(hostVector)
        const local = Y.decodeStateVector(Y.encodeStateVector(doc))
        const shared = local.size === 0 || host.size === 0 || [...local.keys()].some((client) => host.has(client))
        if (!shared) return { shared: false, missing: null }
        const missing = Y.encodeStateAsUpdate(doc, hostVector)
        // An update with nothing in it is two empty lists.
        return { shared: true, missing: missing.byteLength > 2 ? missing : null }
      }

      let syncingWithHost = false

      async function syncWithHost() {
        if (syncingWithHost || !ydoc || !window.Y) return
        syncingWithHost = true
        try {
          const response = await fetch(roomUrl('/doc/yjsstate'))
          const body = await response.json()
          if (!response.ok || typeof body.yjsState !== 'string') return
          const { shared, missing } = compareWithHost(window.Y, ydoc, base64ToBytes(body.yjsState))
          if (!shared) {
            if (roomRole !== 'host') {
              seededFromHost = false
              updateEditable()
              void seedFromHost()
            }
            return
          }
          queueRemoteYjsUpdate(body.yjsState)
          if (missing) pendingUpdate = pendingUpdate ? window.Y.mergeUpdates([pendingUpdate, missing]) : missing
        } catch {} finally {
          syncingWithHost = false
        }
        if (pendingUpdate) flushYjsUpdate()
      }

      // One send at a time, as on the desktop: what changes meanwhile goes in
      // the next. A send for each change raced the others while Local AI put
      // an edit in.
      async function flushYjsUpdate() {
        if (!pendingUpdate || yjsUpdateSending) return

        const updateToSend = pendingUpdate
        pendingUpdate = null
        yjsUpdateSending = true

        try {
          notifyNative('p2pmd-document-syncing', {})

          const response = await fetch(roomUrl('/doc/update'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              update: bytesToBase64(updateToSend),
              ...getPeerPayload(),
              lineAttributions,
              peerLineAttributions: localLineAttributions
            })
          })
          const result = await response.json()

          if (!response.ok || !result.ok) {
            throw new Error(result.error || 'Unable to sync document update')
          }

          const syncedDocument = getSyncedDocumentFromResponse(result, ytext ? getYTextSnapshot() : input.value)
          notifyNative('p2pmd-document-saved', {
            updatedAt: syncedDocument.updatedAt,
            contentLength: syncedDocument.content.length,
            ...noteSummaryFor(syncedDocument.content)
          })
          yjsUpdateFailures = 0
          if (flushRetryTimer) {
            clearTimeout(flushRetryTimer)
            flushRetryTimer = null
          }
        } catch (error) {
          let mergedUpdate = pendingUpdate
            ? window.Y.mergeUpdates([updateToSend, pendingUpdate])
            : updateToSend

          if (mergedUpdate.byteLength > MAX_PENDING_UPDATE_BYTES && ydoc) {
            try {
              mergedUpdate = window.Y.encodeStateAsUpdate(ydoc)
            } catch {}
          }

          if (mergedUpdate.byteLength > MAX_PENDING_UPDATE_BYTES) {
            pendingUpdate = null
            notifyNative('p2pmd-document-error', {
              error: 'Pending document update is too large to retry'
            })
            return
          }

          pendingUpdate = mergedUpdate
          // A send that failed once goes again in a moment, with the unsaved
          // dot showing. Said as an error at once, "Error: Load failed" came
          // and went under the note's address with each try, and the note
          // moved up and down with it.
          yjsUpdateFailures++
          if (yjsUpdateFailures >= YJS_UPDATE_TRIES) notifyDocumentError(error, 'editor-error')
          else notifyNative('p2pmd-document-pending', {})

          if (!flushRetryTimer) {
            flushRetryTimer = setTimeout(() => {
              flushRetryTimer = null
              flushYjsUpdate()
            }, 1200)
          }
        } finally {
          yjsUpdateSending = false
          // What changed while this one was on its way, unless a try again
          // is waiting to send it.
          if (pendingUpdate && !flushRetryTimer) flushYjsUpdate()
        }
      }

      async function initializeYjs() {
        if (!window.Y) return

        ydoc = new window.Y.Doc()
        ytext = ydoc.getText('content')
        ysettings = ydoc.getMap('settings')

        try {
          const result = await withInitialRoomRetry(async () => {
            const response = await fetch(roomUrl('/doc/yjsstate'))
            const body = await response.json()
            if (!response.ok || typeof body.yjsState !== 'string') {
              throw new Error(body.error || 'Unable to load Yjs state')
            }

            return body
          })

          if (typeof result.yjsState === 'string') {
            window.Y.applyUpdate(ydoc, base64ToBytes(result.yjsState), Y_ORIGIN_REMOTE)
            const yjsContent = ytext.toString()
            ytextSnapshot = yjsContent
            // A guest shows the host's note as it is, an empty one too.
            if (yjsContent || !input.value || roomRole !== 'host') {
              input.value = yjsContent
              lastSyncedContent = yjsContent
              lastInputContent = yjsContent
              mergeLineAttributionsFromPeerList(latestPeerList)
            }
            if (roomRole !== 'host') seededFromHost = true
          }
        } catch {
          if (roomRole !== 'host') setHostAway(true)
        }

        // Only the host starts the note's history from text it already has. A
        // guest's own start is a second history, one the host's never merges.
        if (roomRole === 'host' && !getYTextSnapshot() && input.value) {
          ydoc.transact(() => {
            ytext.insert(0, input.value)
          }, Y_ORIGIN_REMOTE)
          ytextSnapshot = input.value
        }

        ydoc.on('update', (update, origin) => {
          if (origin === Y_ORIGIN_REMOTE || isApplyingRemote) return

          pendingUpdate = pendingUpdate
            ? window.Y.mergeUpdates([pendingUpdate, update])
            : update

          if (sendUpdateTimer) clearTimeout(sendUpdateTimer)
          sendUpdateTimer = setTimeout(() => {
            sendUpdateTimer = null
            flushYjsUpdate()
          }, 100)
        })

        const sharedLatexMode = ysettings.get(LATEX_MODE_YJS_KEY)
        if (typeof sharedLatexMode === 'boolean') {
          hasSyncedHostLatexMode = true
          setLatexMode(sharedLatexMode, { persist: false, sync: false, fromSharedState: true })
        } else if (roomRole === 'host') {
          setLatexMode(latexModeEnabled)
        }

        ysettings.observe((event) => {
          if (!event.keysChanged.has(LATEX_MODE_YJS_KEY)) return
          const enabled = ysettings.get(LATEX_MODE_YJS_KEY)
          if (typeof enabled !== 'boolean') return

          hasSyncedHostLatexMode = true
          setLatexMode(enabled, { persist: false, sync: false, fromSharedState: true })
        })

        ytext.observe((event) => {
          const newContent = ytext.toString()
          ytextSnapshot = newContent
          lastSyncedContent = newContent
          lastInputContent = newContent

          if (newContent === input.value) return

          // Someone else's change: every list moves with it, and a line it
          // wrote on is no longer this person's.
          const changes = lineChangesFromDelta(input.value, event.changes.delta)
          moveLineAuthors(changes.moved)
          for (const line of changes.written) {
            const key = String(line)
            delete localLineAttributions[key]
            if (documentLineAttributions[key]?.clientId === clientId) delete documentLineAttributions[key]
          }

          let selectionStart = Number.isFinite(input.selectionStart) ? input.selectionStart : 0
          let selectionEnd = Number.isFinite(input.selectionEnd) ? input.selectionEnd : selectionStart
          let position = 0

          for (const delta of event.changes.delta) {
            if (delta.retain) {
              position += delta.retain
            } else if (delta.insert) {
              const length = typeof delta.insert === 'string' ? delta.insert.length : 0
              if (position < selectionStart) selectionStart += length
              if (position < selectionEnd) selectionEnd += length
              position += length
            } else if (delta.delete) {
              const length = delta.delete
              if (position < selectionStart) selectionStart -= Math.min(length, selectionStart - position)
              if (position < selectionEnd) selectionEnd -= Math.min(length, selectionEnd - position)
            }
          }

          input.value = newContent
          input.setSelectionRange(
            Math.max(0, Math.min(selectionStart, newContent.length)),
            Math.max(0, Math.min(selectionEnd, newContent.length))
          )
          rebuildLineAttributions(newContent)
          renderLineGutter()
          schedulePresenceSend()
          scheduleActiveViewRender()
          notifyNative('p2pmd-document-updated', {
            contentLength: newContent.length
          })
        })
      }

      async function renderPreview() {
        const requestId = ++previewRequestId
        preview.setAttribute('aria-busy', 'true')

        try {
          const result = await callNativeBridge('preview', {
            content: input.value,
            latexModeEnabled
          })

          if (typeof result.html !== 'string') {
            throw new Error(result.error || 'Unable to render Markdown preview')
          }

          if (requestId !== previewRequestId || viewMode !== 'preview') return

          if (result.ieee === true && window.P2pmdIeee) {
            // A paper's pages are laid out out of sight and swapped in when
            // ready, so the note never shows unlaid out first, and the pages
            // already up stay while new ones are made.
            // A paper's pages have their own styles, a note's are not theirs.
            preview.classList.remove('p2pmd-note')
            if (!preview.querySelector(':scope > .ieee-page-stack')) preview.replaceChildren()
            const laidOut = await window.P2pmdIeee.render(preview, result.html, {
              onLate: () => { if (viewMode === 'preview') renderPreview() }
            })
            // Too long for pages: shown as a plain note.
            if (laidOut === false && requestId === previewRequestId && viewMode === 'preview') {
              window.P2pmdIeee.clear(preview)
              preview.classList.add('p2pmd-note')
              preview.innerHTML = result.html
            }
          } else {
            window.P2pmdIeee?.clear(preview)
            // A note looks as its Export PDF does (note-styles.mjs).
            preview.classList.add('p2pmd-note')
            preview.innerHTML = result.html
          }
        } catch (error) {
          if (requestId !== previewRequestId || viewMode !== 'preview') return
          notifyDocumentError(error, 'editor-error')
        } finally {
          if (requestId === previewRequestId) {
            preview.removeAttribute('aria-busy')
          }
        }
      }

      async function renderSlides() {
        const requestId = ++previewRequestId
        slidesPreview.setAttribute('aria-busy', 'true')

        try {
          const result = await callNativeBridge('preview', {
            content: input.value,
            mode: 'slides',
            latexModeEnabled
          })

          if (typeof result.html !== 'string' || !Number.isInteger(result.count) || result.count < 1) {
            throw new Error(result.error || 'Unable to render presentation slides')
          }

          if (requestId !== previewRequestId || viewMode !== 'slides') return

          const previousSlideIndex = currentSlideIndex
          const activeSlide = slidesContent.querySelector('.slide.active')
          const previousScrollTop = activeSlide ? activeSlide.scrollTop : 0
          slidesContent.innerHTML = result.html
          currentSlideIndex = clampSlideIndex(currentSlideIndex, result.count)
          showSlide(
            currentSlideIndex,
            currentSlideIndex === previousSlideIndex ? previousScrollTop : 0
          )
        } catch (error) {
          if (requestId !== previewRequestId || viewMode !== 'slides') return
          notifyDocumentError(error, 'editor-error')
        } finally {
          if (requestId === previewRequestId) {
            slidesPreview.removeAttribute('aria-busy')
          }
        }
      }

      function clampSlideIndex(index, totalSlides) {
        if (!Number.isFinite(index) || totalSlides < 1) return 0
        return Math.max(0, Math.min(Math.floor(index), totalSlides - 1))
      }

      function showSlide(index, scrollTop = 0) {
        const slides = Array.from(slidesContent.querySelectorAll('.slide'))
        if (slides.length === 0) return

        currentSlideIndex = clampSlideIndex(index, slides.length)
        slides.forEach((slide, slideIndex) => {
          const active = slideIndex === currentSlideIndex
          slide.classList.toggle('active', active)
          slide.setAttribute('aria-hidden', String(!active))
          slide.style.transform = ''
          if (active) slide.scrollTop = scrollTop
        })

        const atStart = currentSlideIndex === 0
        const atEnd = currentSlideIndex === slides.length - 1
        slidesPrevious.disabled = atStart
        slidesNext.disabled = atEnd
        slidesCounter.textContent = (currentSlideIndex + 1) + ' / ' + slides.length
        slidesProgress.style.width = (((currentSlideIndex + 1) / slides.length) * 100) + '%'
        scheduleSlideFit()
      }

      function scheduleSlideFit() {
        if (slideFitFrame) cancelAnimationFrame(slideFitFrame)
        slideFitFrame = requestAnimationFrame(() => {
          slideFitFrame = null
          fitActiveSlide()
        })
      }

      function fitActiveSlide() {
        const slide = slidesContent.querySelector('.slide.active')
        if (!slide) return

        slide.style.transform = ''
        if (!window.matchMedia('(orientation: landscape)').matches) return

        const availableWidth = slidesPreview.clientWidth
        const availableHeight = slidesPreview.clientHeight
        const contentWidth = Math.max(slide.clientWidth, slide.scrollWidth)
        const contentHeight = Math.max(slide.clientHeight, slide.scrollHeight)
        if (!availableWidth || !availableHeight || !contentWidth || !contentHeight) return

        const scale = Math.min(1, availableWidth / contentWidth, availableHeight / contentHeight)
        if (scale < 1) slide.style.transform = 'scale(' + scale + ')'
      }

      function moveSlide(direction) {
        const nextSlideIndex = currentSlideIndex + direction
        const slideCount = slidesContent.querySelectorAll('.slide').length
        if (nextSlideIndex < 0 || nextSlideIndex >= slideCount) return
        showSlide(nextSlideIndex)
      }

      async function renderActiveView() {
        if (activeViewRenderInFlight) {
          activeViewRenderPending = true
          return
        }

        activeViewRenderInFlight = true
        try {
          if (viewMode === 'preview') await renderPreview()
          else if (viewMode === 'slides') await renderSlides()
        } finally {
          activeViewRenderInFlight = false
          if (activeViewRenderPending) {
            activeViewRenderPending = false
            if (viewMode !== 'edit') renderActiveView()
          }
        }
      }

      function scheduleActiveViewRender() {
        if (viewMode === 'edit') return
        if (activeViewRenderTimer) clearTimeout(activeViewRenderTimer)
        activeViewRenderTimer = setTimeout(() => {
          activeViewRenderTimer = null
          renderActiveView()
        }, ACTIVE_VIEW_RENDER_DELAY_MS)
      }

      function setViewMode(nextMode) {
        if (!['edit', 'preview', 'slides'].includes(nextMode)) return

        if (activeViewRenderTimer) {
          clearTimeout(activeViewRenderTimer)
          activeViewRenderTimer = null
        }
        viewMode = nextMode
        if (viewMode === 'slides') presenting = true
        slidesButton?.setAttribute('aria-pressed', String(presenting))
        if (viewMode === 'edit') activeViewRenderPending = false
        previewRequestId += 1
        document.body.classList.toggle('preview-mode', viewMode === 'preview')
        document.body.classList.toggle('slide-mode', viewMode === 'slides')
        input.hidden = viewMode !== 'edit'
        input.parentElement.hidden = viewMode !== 'edit'
        schedulePeerCarets()
        preview.hidden = viewMode !== 'preview'
        slidesPreview.hidden = viewMode !== 'slides'
        // Desktop keeps "view as slides" on screen in every mode. Hiding the
        // bar outside edit mode meant the only way to reach a deck was to go
        // back to editing first and hunt for the button. The deck itself fills
        // the screen, so the bar steps aside only there.
        formattingToolbar.hidden = viewMode === 'slides'
        const templateTrigger = formattingToolbar.querySelector('[data-menu="template"]')
        // Applying a template rewrites the document, which is not something to
        // offer while the reader is looking at a preview of it.
        if (templateTrigger) templateTrigger.disabled = viewMode !== 'edit'
        if (viewMode !== 'edit') setTemplateMenuOpen(false)
        // Leaving edit mode closes the keyboard, and the bar has to go with
        // it rather than hang over the preview.
        syncKeyboardToolbar()
        notifyNative('p2pmd-view-mode', { mode: viewMode })

        if (viewMode === 'edit') {
          input.focus()
        } else {
          renderActiveView()
        }
      }

      function togglePreview() {
        if (viewMode !== 'edit') setViewMode('edit')
        // A note with no slide breaks left is shown as a note, as Publish
        // treats it, rather than as one slide holding all of it.
        else setViewMode(presenting && hasSlideBreaks(input.value) ? 'slides' : 'preview')
      }

      // The app's share button asks for the note as it is, to offer Export
      // slides only for a deck and to export what is on screen.
      function shareInfo(nonce) {
        notifyNative('p2pmd-share-info', {
          nonce,
          content: input.value,
          slideBreaks: hasSlideBreaks(input.value),
          latexModeEnabled
        })
      }

      // A research paper's pages for Export PDF, laid out here as PeerSky
      // Desktop prints a paper, so its PDF has the same pages. The page that
      // prints the PDF cannot do it: Android prints with scripts off, and the
      // layout runs in slices that can end after the PDF is taken. Each
      // page's two columns are boxes of their own, since an iPhone prints CSS
      // columns as one. null for a note that is not a paper.
      async function paperForExport(nonce) {
        let html = null
        let tableZooms = null
        try {
          html = await renderPaperPages(input.value)
          // A note: how much smaller each table prints to fit the page.
          if (!html) tableZooms = await noteTableZooms(input.value)
        } catch {}
        notifyNative('p2pmd-paper', { nonce, html, tableZooms })
      }

      // Each of a note's tables laid out as its PDF has it, at the width a
      // page leaves (note-styles.mjs): 1 when it fits, the size it fits at,
      // or 0 when that would be less than half. A wide table had every cell
      // wrap a letter or two a line in the PDF.
      async function noteTableZooms(content) {
        const result = await callNativeBridge('preview', { content, latexModeEnabled })
        if (result.ieee === true || typeof result.html !== 'string') return null
        const box = document.createElement('div')
        box.className = 'p2pmd-note'
        box.style.cssText = 'position:fixed;left:-20000px;top:0;width:${NOTE_PRINT_WIDTH}px;visibility:hidden;pointer-events:none'
        box.innerHTML = result.html
        document.body.appendChild(box)
        try {
          return Array.from(box.querySelectorAll('table'), (table) => {
            // As it prints: a table, not the box that scrolls on screen.
            table.style.display = 'table'
            table.style.overflow = 'visible'
            const natural = table.getBoundingClientRect().width
            if (!(natural > ${NOTE_PRINT_WIDTH} + 0.5)) return 1
            const zoom = ${NOTE_PRINT_WIDTH} / natural
            return zoom < ${MIN_TABLE_ZOOM} ? 0 : Math.floor(zoom * 1000) / 1000
          })
        } finally {
          box.remove()
        }
      }

      async function renderPaperPages(content) {
        if (!window.P2pmdIeee || !latexModeEnabled) return null
        const result = await callNativeBridge('preview', { content, latexModeEnabled: true })
        if (result.ieee !== true || typeof result.html !== 'string') return null
        // The paper and the preview take turns in one layout, so a preview
        // still being laid out is laid out again after.
        const previewWasBusy = preview.getAttribute('aria-busy') === 'true'
        const host = document.createElement('div')
        host.style.cssText = 'position:fixed;left:-20000px;top:0;width:1000px;visibility:hidden;pointer-events:none'
        document.body.appendChild(host)
        try {
          return await window.P2pmdIeee.render(host, result.html, { print: true }) ? host.innerHTML : null
        } finally {
          host.remove()
          if (previewWasBusy && viewMode === 'preview') renderPreview()
        }
      }

      // The app hands over a fresh nonce each time someone taps Publish, and
      // only publishes when it comes back.
      function publishToHyper(nonce) {
        notifyNative('p2pmd-publish-requested', {
          nonce,
          content: input.value,
          mode: presenting && hasSlideBreaks(input.value) ? 'slides' : 'note',
          latexModeEnabled
        })
      }

      function connectEvents() {
        if (eventSource) {
          try {
            eventSource.close()
          } catch {}
        }

        const params = new URLSearchParams(getPeerPayload())
        const source = new EventSource(roomUrl('/events?' + params.toString()))
        eventSource = source

        source.onopen = () => {
          if (reconnectTimer) {
            clearTimeout(reconnectTimer)
            reconnectTimer = null
          }
          hostReachable = true
          if (seededFromHost) void syncWithHost()
          else void seedFromHost()
          updateEditable()
          if (canEdit()) setHostAway(false)
        }

        source.addEventListener('peers', (event) => {
          const count = Number(event.data)
          if (!Number.isInteger(count) || count < 0) return

          notifyNative('p2pmd-peers', {
            count
          })
        })

        source.addEventListener('peerlist', (event) => {
          try {
            const peerList = JSON.parse(event.data || '[]')
            if (!Array.isArray(peerList)) return

            latestPeerList = peerList
            mergeLineAttributionsFromPeerList(peerList)
            renderPeerDashboard()
            schedulePeerCarets()

            if (roomRole === 'client' && !hasSyncedHostLatexMode) {
              const host = peerList.find((peer) => peer?.role === 'host')
              if (typeof host?.latexModeEnabled === 'boolean') {
                hasSyncedHostLatexMode = true
                setLatexMode(host.latexModeEnabled, { persist: false, sync: false, fromSharedState: true })
              }
            }
          } catch {}
        })

        source.addEventListener('activity', (event) => {
          try {
            mergePeerActivity(JSON.parse(event.data || 'null'))
          } catch {}
        })

        source.addEventListener('yjsupdate', (event) => {
          queueRemoteYjsUpdate(event.data)
        })

        source.addEventListener('update', (event) => {
          try {
            const documentState = JSON.parse(event.data)
            if (typeof documentState.content !== 'string') return

            if (ydoc && ytext) {
              lastSyncedContent = getYTextSnapshot()
              lastInputContent = lastSyncedContent
              applyLineAttributionsFromDocument({
                ...documentState,
                content: lastSyncedContent
              })
              return
            }

            if (documentState.content === input.value) {
              lastSyncedContent = documentState.content
              lastInputContent = documentState.content
              applyLineAttributionsFromDocument(documentState)
              return
            }

            input.value = documentState.content
            lastSyncedContent = documentState.content
            lastInputContent = documentState.content
            applyLineAttributionsFromDocument(documentState)
            scheduleActiveViewRender()
            notifyNative('p2pmd-document-updated', {
              updatedAt: documentState.updatedAt,
              contentLength: documentState.content.length
            })
          } catch {}
        })

        source.onerror = () => {
          try {
            source.close()
          } catch {}

          if (eventSource === source) eventSource = null
          if (roomRole !== 'host') {
            hostReachable = false
            updateEditable()
            setHostAway(true)
            // Nobody is reachable through a host that is gone.
            notifyNative('p2pmd-peers', { count: 0 })
          }
          if (reconnectTimer) return

          reconnectTimer = setTimeout(() => {
            reconnectTimer = null
            connectEvents()
          }, 1200)
        }
      }

      async function initializeEditor() {
        // The page loads again when the note is opened again from the home
        // screen, and starts in edit: the app is told, or its button still
        // said Edit over the editor and turned it to the preview.
        notifyNative('p2pmd-view-mode', { mode: viewMode })
        updateEditable()
        renderTemplateMenu()
        updateLatexControls()
        peerDisplayName.value = localAuthor.name
        renderPeerDashboard()
        await loadDocument()
        try {
          await loadYjsRuntime()
        } catch (error) {
          notifyDocumentError(error, 'editor-error')
        }
        await initializeYjs()
        connectEvents()
        resumeAiJob()
        // Once the note has come in from the room.
        setTimeout(checkAiNews, 2500)
      }

      input.addEventListener('input', scheduleDocumentSave)
      input.addEventListener('keydown', continueListOnEnter)
      input.addEventListener('focus', () => schedulePresenceSend(true))
      document.addEventListener('selectionchange', () => {
        if (document.activeElement === input) schedulePresenceSend()
      })
      input.addEventListener('scroll', syncLineGutterScroll)
      input.addEventListener('contextmenu', preventNativeContextMenu)
      imageUploadInput?.addEventListener('change', handleImageUploadSelection)
      formattingToolbar.addEventListener('pointerdown', handleToolbarPointerDown)
      formattingToolbar.addEventListener('pointerup', handleToolbarPointerUp)
      formattingToolbar.addEventListener('pointercancel', () => {
        toolbarPointerState = null
      })
      formattingToolbar.addEventListener('click', (event) => {
        if (suppressToolbarClick) {
          suppressToolbarClick = false
          return
        }

        handleToolbarFormat(event)
      })
      for (const bar of [keyboardToolbar]) {
        if (!bar) continue
        bar.addEventListener('pointerdown', handleToolbarPointerDown)
        bar.addEventListener('pointerup', handleToolbarPointerUp)
        bar.addEventListener('pointercancel', () => {
          toolbarPointerState = null
        })
        bar.addEventListener('click', (event) => {
          if (suppressToolbarClick) {
            suppressToolbarClick = false
            return
          }

          handleToolbarFormat(event)
        })
      }

      templateMenu?.addEventListener('click', (event) => {
        const button = event.target?.closest?.('button[data-template]')
        if (button) applyTemplate(button.dataset.template)
      })
      document.addEventListener('click', closeTemplateMenuOnOutsideClick)

      input.addEventListener('focus', scheduleKeyboardToolbarSync)
      input.addEventListener('blur', scheduleKeyboardToolbarSync)
      // A new line at the end of the note, with the keyboard up, is shown
      // whole: the browser's own scrolling stopped at the bar's edge.
      input.addEventListener('input', () => {
        if (keyboardCover) window.requestAnimationFrame(revealCaretLine)
      })
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', syncKeyboardToolbar)
        window.visualViewport.addEventListener('scroll', syncKeyboardToolbar)
      }
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') setTemplateMenuOpen(false)
        if (event.key === 'Escape' && !peerDashboardBackdrop.hidden) {
          setPeerDashboardVisible(false)
        }
      })
      peerDashboardClose.addEventListener('click', () => setPeerDashboardVisible(false))
      peerDashboardBackdrop.addEventListener('click', (event) => {
        if (event.target === peerDashboardBackdrop) setPeerDashboardVisible(false)
      })
      peerDisplayNameSave.addEventListener('click', updatePeerDisplayName)
      peerDisplayName.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') updatePeerDisplayName()
      })
      slidesPrevious.addEventListener('click', () => moveSlide(-1))
      slidesNext.addEventListener('click', () => moveSlide(1))
      slidesExit.addEventListener('click', () => setViewMode('edit'))
      window.addEventListener('resize', () => {
        scheduleSlideFit()
        schedulePeerCarets()
        if (viewMode === 'preview') window.P2pmdIeee?.fitPages(preview)
      })
      slidesContent.addEventListener('load', scheduleSlideFit, true)
      slidesContent.addEventListener('loadedmetadata', scheduleSlideFit, true)
      slidesPreview.addEventListener('touchstart', (event) => {
        const touch = event.touches[0]
        if (!touch) return
        slideTouchStart = { x: touch.clientX, y: touch.clientY }
      }, { passive: true })
      slidesPreview.addEventListener('touchend', (event) => {
        const touch = event.changedTouches[0]
        const start = slideTouchStart
        slideTouchStart = null
        if (!touch || !start) return

        const deltaX = touch.clientX - start.x
        const deltaY = touch.clientY - start.y
        if (Math.abs(deltaX) < 48 || Math.abs(deltaX) <= Math.abs(deltaY) * 1.2) return
        moveSlide(deltaX < 0 ? 1 : -1)
      }, { passive: true })
      slidesPreview.addEventListener('touchcancel', () => {
        slideTouchStart = null
      }, { passive: true })
      window.addEventListener('keydown', (event) => {
        if (viewMode !== 'slides') return
        if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') moveSlide(-1)
        else if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === ' ') {
          event.preventDefault()
          moveSlide(1)
        } else if (event.key === 'Home') showSlide(0)
        else if (event.key === 'End') {
          showSlide(slidesContent.querySelectorAll('.slide').length - 1)
        } else if (event.key === 'Escape') setViewMode('edit')
      })
      // Local AI, as PeerSky Desktop's P2PMD has it. The prompt and the
      // note go to the app (callNativeBridge), which sends them to the model
      // on this phone or in the mesh and adds what memory keeps, when it is on.
      const aiText = (${embeddedAiText})()
      const aiEdit = (${embeddedAiEdit})(aiText)
      const aiBackdrop = document.getElementById('ai-backdrop')
      const aiOpen = document.getElementById('ai-open')
      const aiClose = document.getElementById('ai-close')
      const aiPrompt = document.getElementById('ai-prompt')
      const aiGenerate = document.getElementById('ai-generate')
      const aiHistory = document.getElementById('ai-history')
      const aiUndo = document.getElementById('ai-undo')
      const aiRetry = document.getElementById('ai-retry')
      const aiGear = document.getElementById('ai-gear')
      const aiStatus = document.getElementById('ai-status')
      const aiSettings = document.getElementById('ai-settings')
      const aiAnswer = document.getElementById('ai-answer')
      const aiAnswerLabel = document.getElementById('ai-answer-label')
      const aiAnswerText = document.getElementById('ai-answer-text')
      const aiCopy = document.getElementById('ai-copy')
      const aiInsert = document.getElementById('ai-insert')
      const aiReport = document.getElementById('ai-report')
      const aiReportNote = document.getElementById('ai-report-note')
      const aiHistoryReport = document.getElementById('ai-history-report')
      const aiHistoryList = document.getElementById('ai-history-list')
      const aiHistoryView = document.getElementById('ai-history-view')
      const aiHistoryUse = document.getElementById('ai-history-use')
      const aiNews = document.getElementById('ai-news')
      const aiNewsText = document.getElementById('ai-news-text')
      const aiNewsUpdate = document.getElementById('ai-news-update')
      const aiNewsDismiss = document.getElementById('ai-news-dismiss')
      const aiDone = document.getElementById('ai-done')
      const aiDoneText = document.getElementById('ai-done-text')
      const aiDoneUndo = document.getElementById('ai-done-undo')
      // How long the notice stays after Local AI put its answer in.
      const AI_DONE_MS = 8000
      let aiDoneTimer = 0
      // A run belongs to the app (app/ai/p2pmd-ai-jobs.mjs), not to this
      // page: it goes on while the page is away (Settings, the tab list, a
      // reload) and when the page is back it shows the run still going, or
      // puts the finished one into the note, once.
      let aiJob = null
      // Set while the app opens a run, before there is one to follow.
      let aiStarting = false
      // Which loop follows the run: an older one stops.
      let aiFollow = 0
      let aiLastUndo = null
      let aiMemoryOn = false
      let aiNewsTopic = ''
      // History's In progress row, the item open in its view, each draw of
      // it (an older one still loading never draws over a newer one), and
      // the newest save to memory, which History waits for after a run.
      let aiHistoryRunningMeta = null
      let aiHistoryViewing = null
      let aiHistoryDraw = 0
      let aiSaving = Promise.resolve()
      // Report: the prompt of the answer shown, and what the last run put
      // into the note, with its prompt.
      let aiAnswerPrompt = ''
      let aiNoteMade = null

      function setAiStatus(text, { error = false, settings = false } = {}) {
        aiStatus.textContent = text || ''
        aiStatus.classList.toggle('error', !!error)
        aiSettings.hidden = !settings
        // History's In progress row says what the status says.
        if (aiHistoryRunningMeta && (aiJob || aiStarting)) aiHistoryRunningMeta.textContent = text || ''
      }

      function showAiAnswer(text, label, prompt = '') {
        aiAnswerLabel.textContent = label
        aiAnswerText.textContent = text
        aiAnswerPrompt = prompt
        aiAnswer.hidden = !text
      }

      // What a run put into the note, for Report beside Undo. null: none.
      function setAiNoteMade(made) {
        aiNoteMade = made && made.text.trim() ? made : null
        aiReportNote.hidden = !aiNoteMade
      }

      // Report what Local AI wrote, as AI Chat's Report does: the app asks
      // first, then opens an email the person reads and sends.
      function reportAi(prompt, text) {
        if (!String(text || '').trim()) return
        callNativeBridge('ai-report', { prompt: String(prompt || ''), text: String(text) }).catch(() => {})
      }

      function setAiBusy(busy) {
        aiGenerate.textContent = busy ? 'Stop' : 'Generate'
        aiGenerate.classList.toggle('stop', busy)
        aiPrompt.disabled = busy
        // Seen on the toolbar too, with the panel closed.
        aiOpen.classList.toggle('busy', busy)
        // History shows a run as it starts; once it ends, when it is saved.
        if (busy) aiHistoryChanged()
      }

      // A run that ended without finishing: its words stay to read, quietly
      // marked, never as an error.
      function showAiStopped(prompt, text, status = '') {
        const written = aiText.stripThink(String(text || '')).trim()
        if (prompt && !aiPrompt.value) aiPrompt.value = prompt
        showAiAnswer(written, 'Stopped', prompt)
        setAiStatus(status || (written ? '' : 'Stopped'))
        aiRetry.hidden = !aiPrompt.value.trim()
      }

      // Done: the box is empty for the next one.
      function clearAiPrompt() {
        aiPrompt.value = ''
      }

      async function readAiStatus() {
        try {
          const status = await callNativeBridge('ai-status', {})
          aiMemoryOn = status.memory === true
          aiHistory.hidden = !aiMemoryOn
          return status
        } catch (error) {
          return { ready: false, failed: true, message: error && error.message ? error.message : 'AI is not ready on this phone.' }
        }
      }

      async function openAiPanel() {
        hideAiDone()
        aiBackdrop.hidden = false
        hideAiHistory()
        if (aiJob || aiStarting) return
        const status = await readAiStatus()
        if (aiJob || aiStarting) return
        if (status.failed) setAiStatus(status.message, { error: true, settings: true })
        else if (!status.ready) setAiStatus(status.message || 'AI is not ready on this phone.', { settings: true })
        if (!aiPrompt.value) aiPrompt.focus()
      }

      // Closed, by a tap or by AI going off: History closes with it.
      function closeAiPanel() {
        aiBackdrop.hidden = true
        hideAiHistory()
        aiPrompt.blur()
      }

      // The note as the model wrote it, as one change the note can take back.
      // Put in the way an edit is (applyAiChange), never by focusing the
      // note: that brought the keyboard up over the panel once it was done.
      function replaceNoteWithAi(text) {
        applyAiChange(0, input.value.length, text)
        input.setSelectionRange(0, 0)
        input.scrollTop = 0
      }

      // Done, and what it wrote is in the note: the panel goes, so the note
      // is in sight, and a notice says what changed, with Undo while it
      // shows. An answer to read, a failure or a stop keeps the panel open.
      function closeAiAfterWrite() {
        const said = aiStatus.textContent
        closeAiPanel()
        showAiDone(said, !!aiLastUndo)
      }

      function showAiDone(text, undo) {
        clearTimeout(aiDoneTimer)
        aiDoneText.textContent = text || ''
        aiDoneUndo.hidden = !undo
        aiDone.hidden = !text
        if (text) aiDoneTimer = setTimeout(hideAiDone, undo ? AI_DONE_MS : AI_DONE_MS / 2)
      }

      function hideAiDone() {
        clearTimeout(aiDoneTimer)
        aiDone.hidden = true
      }

      function aiSleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms))
      }

      // Text selected in the note a moment ago is what an edit is about. An
      // old selection, left from something else, is not.
      let aiSelectedAt = 0
      document.addEventListener('selectionchange', () => {
        if (document.activeElement === input) aiSelectedAt = input.selectionStart !== input.selectionEnd ? Date.now() : 0
      })
      function freshAiSelection() {
        if (!aiSelectedAt || Date.now() - aiSelectedAt > 180000 || input.selectionStart === input.selectionEnd) return {}
        return { selStart: input.selectionStart, selEnd: input.selectionEnd }
      }

      // A guest's note takes changes once the host answers: a few seconds
      // after the page loads.
      async function aiNoteEditable() {
        for (let waited = 0; input.readOnly && waited < 8000; waited += 200) await aiSleep(200)
      }

      // The room has every change the page made, so a reload loses none.
      async function aiNoteSynced() {
        for (let waited = 0; (pendingUpdate || sendUpdateTimer || yjsUpdateSending) && waited < 6000; waited += 100) await aiSleep(100)
      }

      // What the model wrote that goes into the note, so far.
      function aiWritten(job, final) {
        const text = aiText.stripThink(job.text)
        if (job.meta.mode === 'question') return text
        // What the model says to the person never goes into the note. The
        // note's own lines stay, whatever they say.
        const original = job.meta.mode === 'edit' && aiText.noteHash(input.value) === job.meta.sourceHash ? input.value : ''
        return aiText.withoutChatter(text, { final, original })
      }

      function showAiProgress(job, thinking) {
        const answer = aiWritten(job, false)
        if (answer.trim()) {
          if (job.meta.scope) {
            // How far an edit has come, never its words: one emoji put in
            // read as "Editing the note... 500 words".
            const progress = aiEdit.editProgress(answer, job.meta.part || '')
            setAiStatus('Editing ' + job.meta.scope.label + '...' + (progress ? ' ' + progress : ''))
          } else {
            const words = aiText.countWords(answer)
            setAiStatus((job.meta.mode === 'question' ? 'Answering... ' : 'Writing... ') + words + (words === 1 ? ' word' : ' words'))
          }
          if (job.meta.mode === 'question') showAiAnswer(answer, 'Answer', job.prompt)
        } else {
          setAiStatus(thinking || job.text ? 'Thinking...' : 'Starting...')
        }
      }

      // Set for the run Update starts from news in AI memory: that edit is
      // about the memory, so the memory goes with it.
      let aiFromNews = false

      // A template just as the Slides button or the template menu put it in.
      // Asked for anything, Local AI writes it anew in the template's kind,
      // rather than keeping the template's sample lines.
      function isUntouchedTemplate(text) {
        const value = String(text || '').replace(/\\r\\n?/g, '\\n').trim()
        return !!value && (value === slidesTemplate.trim() || templates.some((template) => template.content.trim() === value))
      }

      async function runAi() {
        const fromNews = aiFromNews
        aiFromNews = false
        const prompt = aiPrompt.value.trim()
        if (!prompt) {
          setAiStatus('Type what you want first.')
          aiPrompt.focus()
          return
        }
        if (aiJob || aiStarting) return
        const draft = input.value
        // A template just as it was put in is written anew, in its own kind.
        const fresh = isUntouchedTemplate(draft) && !aiText.isQuestion(prompt)
        const mode = aiText.chooseMode(prompt, fresh ? '' : draft)
        // The note turns into slides or a paper only when one was asked for,
        // or it is one already.
        const format = aiText.formatFor(prompt, draft, mode)
        const slides = format === 'slides'
        // Slides or a paper asked of a note that is not one yet: all of it
        // becomes one, made from the note as it is, and shows as one once it
        // is written.
        const makeOver = aiText.makesOver(prompt, draft, mode)
        const deck = slides && (fresh || !hasSlideBreaks(draft))
        const paper = format === 'paper' && (fresh || !aiText.hasPaperMark(draft))
        const meta = { mode, format, slides, deck, paper, sourceHash: aiText.noteHash(draft) }
        let maxTokens = 4096
        // A question about a note too long to go whole with a full answer
        // (a phone's model reads 8192 tokens at once) goes with the parts
        // of the note that bear on it and room for a short answer, and
        // without what memory keeps, which there is no room for.
        let fitted = null
        if (mode === 'question' && draft.length > aiText.noteRoom(8192, { answerTokens: maxTokens })) {
          fitted = aiText.noteForQuestion(prompt, draft, aiText.noteRoom(8192))
          maxTokens = aiText.NOTE_ANSWER_TOKENS
          if (fitted.cut) meta.parts = true
        }
        let messages = aiText.buildMessages(mode, prompt, fitted ? fitted.text : draft, { format, parts: !!(fitted && fitted.cut), makeOver })
        if (mode === 'edit') {
          // An edit is kept to the part of the note it is about: the model
          // writes that part again, and only what differs goes in.
          const scope = aiEdit.editScope(draft, prompt, { ...freshAiSelection(), wholeNote: makeOver })
          const part = draft.slice(scope.start, scope.end)
          if (scope.title) {
            await applyAiTitle(prompt, scope, part)
            return
          }
          if (scope.kind !== 'note') {
            messages = aiEdit.editMessages(prompt, part, '', { heading: scope.kind === 'heading', titleOf: scope.kind === 'title' ? draft : '', slides: slides ? aiText.EDIT_SLIDES : '' })
            maxTokens = aiEdit.editTokens(part)
          }
          meta.scope = { kind: scope.kind, start: scope.start, end: scope.end, label: scope.label }
          meta.part = part
          meta.lead = draft.slice(Math.max(0, scope.start - 40), scope.start)
          // A note made over is all new: an answer shorter than the note is
          // not one that ran out of room.
          meta.makeOver = scope.kind === 'note' && makeOver
          meta.keepTail = !meta.makeOver && !aiEdit.asksForLess(prompt)
          // An ask only to add keeps all that was there.
          meta.addOnly = aiEdit.asksToAddOnly(prompt)
          meta.atStart = aiEdit.addsAtStart(prompt)
        }
        const run = ++aiFollow
        aiStarting = true
        aiLastUndo = null
        aiUndo.hidden = true
        aiRetry.hidden = true
        setAiNoteMade(null)
        showAiAnswer('', '')
        setAiBusy(true)
        setAiStatus('Thinking...')
        try {
          const started = await callNativeBridge('ai-start', {
            prompt,
            // What the page needs to put the answer in, when it is done,
            // whether this page or a later one.
            meta,
            messages,
            maxTokens,
            // An edit goes without memory: it is about the words in the
            // note, and a small model wrote the memory into it. Not an
            // update from news in memory, which is about that memory.
            // Nor a question about a long note, which fills what is read.
            memory: (mode !== 'edit' && !fitted) || fromNews,
            temperature: 0.6,
            // An edit writes the note's own words again (ai-edit.mjs).
            ...(mode === 'edit' ? { presencePenalty: aiEdit.EDIT_PRESENCE_PENALTY } : {})
          })
          if (started.error) throw Object.assign(new Error(started.error), { settings: started.settings === true })
          if (run !== aiFollow) {
            // Stopped while it started.
            callNativeBridge('ai-cancel', { jobId: started.job.id })
              .then(() => callNativeBridge('ai-settle', { jobId: started.job.id }))
              .catch(() => {})
            return
          }
          aiStarting = false
          followAiJob(started.job)
        } catch (error) {
          if (run !== aiFollow) return
          aiStarting = false
          setAiBusy(false)
          setAiStatus(error && error.message ? error.message : 'Something went wrong', { error: true, settings: !!(error && error.settings) })
          aiRetry.hidden = false
        }
      }

      // A title given word for word goes in as it is, the way an edit goes
      // in, with no model and no run in the app: "Change the title of doc to
      // ABC" put ABC in as one more line.
      async function applyAiTitle(prompt, scope, part) {
        aiLastUndo = null
        aiUndo.hidden = true
        aiRetry.hidden = true
        setAiNoteMade(null)
        showAiAnswer('', '')
        const plan = aiEdit.planEdit(part, aiEdit.titleLine(scope, part), { kind: scope.kind })
        if (plan.reject || !plan.hunks.length) {
          setAiStatus('The title is already “' + scope.title + '”.')
          return
        }
        aiStarting = true
        try {
          await aiNoteEditable()
          if (input.readOnly) {
            setAiStatus('The host is away, so the note cannot change right now.', { error: true })
            return
          }
          const lead = input.value.slice(Math.max(0, scope.start - 40), scope.start)
          const done = await applyAiEdit(aiEdit.hunksFor(part, scope, plan.hunks, lead))
          if (!done.applied.length) {
            setAiStatus('The note changed there meanwhile, so the title was not changed.', { error: true })
            return
          }
          aiLastUndo = { edit: done.applied }
          aiUndo.hidden = false
          setAiStatus('Done. The title is now “' + scope.title + '”.')
          clearAiPrompt()
          closeAiAfterWrite()
          await aiNoteSynced()
          if (aiMemoryOn) aiSaving = callNativeBridge('ai-save', { prompt, answer: input.value, wrote: true, memoryAt: '' }).catch(() => {})
        } finally {
          aiStarting = false
        }
      }

      // The app's run, as it goes, from where this page got to.
      async function followAiJob(start) {
        const run = ++aiFollow
        const job = { id: start.id, prompt: start.prompt || '', meta: start.meta || {}, memoryAt: start.memoryAt || '', text: start.text || '' }
        aiJob = job
        setAiBusy(true)
        if (job.prompt) aiPrompt.value = job.prompt
        let read = start
        let misses = 0
        showAiProgress(job, read.thinking)
        while (read.state === 'running' || read.state === 'starting') {
          try {
            read = await callNativeBridge('ai-read', { jobId: job.id, from: job.text.length })
            misses = 0
          } catch {
            if (run !== aiFollow) return
            // The app did not answer in time: asked again, a few times.
            if (++misses < 3) continue
            aiJob = null
            setAiBusy(false)
            setAiStatus('Local AI stopped answering this page. Close the note and open it again to see the answer.', { error: true })
            return
          }
          if (run !== aiFollow) return
          if (read.gone) {
            aiJob = null
            setAiBusy(false)
            return
          }
          job.text += read.text || ''
          showAiProgress(job, read.thinking)
        }
        if (run !== aiFollow) return
        try {
          await finishAiJob(job, read)
        } finally {
          if (aiJob === job) aiJob = null
          setAiBusy(false)
          // Listed with the rest once memory has it.
          aiSaving.then(aiHistoryChanged)
        }
      }

      // Slides as the slides view and Export slides split them, whatever
      // shape the model wrote them in (ai-text.mjs). A deck asked for whole
      // is made whole; part of a deck, or a deck edited for something else,
      // keeps its slides as they are.
      function aiSlides(job, raw) {
        const scope = job.meta.scope
        if (scope && (scope.kind === 'heading' || scope.kind === 'title')) return raw
        const whole = !scope || (scope.kind === 'note' && aiText.wantsSlides(job.prompt))
        return aiText.toSlides(raw, { original: scope ? job.meta.part || '' : '', whole }).trim()
      }

      // A paper as the preview lays it out (ai-text.mjs): made whole when it
      // was asked for whole, else with its mark kept on top.
      function aiPaper(job, raw) {
        const scope = job.meta.scope
        if (scope && (scope.kind === 'heading' || scope.kind === 'title')) return raw
        return aiText.toPaper(raw, { whole: !scope || job.meta.makeOver === true, original: scope ? job.meta.part || '' : '', prompt: job.prompt }).trim()
      }

      // A run that ended: into the note, the panel, or kept as stopped.
      // A finished one goes into the note once: claimed first, and when a
      // page that claimed it went before the note had it, the next one sees
      // by the note's text whether it went in.
      async function finishAiJob(job, end) {
        const mode = job.meta.mode
        const settle = () => callNativeBridge('ai-settle', { jobId: job.id }).catch(() => {})
        if (end.state === 'stopped') {
          showAiStopped(job.prompt, job.text, end.reason === 'left' ? 'Stopped when the note was left.' : '')
          settle()
          return
        }
        if (end.state === 'error') {
          const written = aiText.stripThink(job.text).trim()
          if (job.prompt && !aiPrompt.value) aiPrompt.value = job.prompt
          if (written) showAiAnswer(written, 'Stopped', job.prompt)
          setAiStatus(end.error || 'Something went wrong', { error: true, settings: end.settings === true })
          aiRetry.hidden = false
          settle()
          return
        }
        if (mode === 'edit' && job.meta.scope) {
          let raw = aiText.stripThink(job.text).trim()
          if (!job.meta.slides) raw = aiText.withoutSlideMarks(raw)
          else raw = aiSlides(job, aiText.withoutChatter(raw, { original: job.meta.part || '' }))
          if (job.meta.format === 'paper') raw = aiPaper(job, aiText.withoutChatter(raw, { original: job.meta.part || '' }))
          await finishAiEdit(job, raw)
          return
        }
        let output = aiWritten(job, true).trim()
        if (mode !== 'question' && !job.meta.slides) output = aiText.withoutSlideMarks(output)
        else if (mode !== 'question') output = aiSlides(job, output)
        if (mode !== 'question' && job.meta.format === 'paper') output = aiPaper(job, output)
        if (!output) {
          if (job.prompt && !aiPrompt.value) aiPrompt.value = job.prompt
          setAiStatus('The model gave no answer. Try again.', { error: true })
          aiRetry.hidden = false
          settle()
          return
        }
        if (mode === 'question') {
          showAiAnswer(output, 'Answer', job.prompt)
          setAiStatus(job.meta.parts ? 'Done. This note is longer than the model reads at once, so it read the parts that match your question. The note was not changed.' : 'Done. The note was not changed.')
          clearAiPrompt()
          settle()
          if (aiMemoryOn) aiSaving = callNativeBridge('ai-save', { prompt: job.prompt, answer: output, wrote: false, memoryAt: job.memoryAt }).catch(() => {})
          return
        }
        await aiNoteEditable()
        const resultHash = aiText.noteHash(output)
        const claim = await callNativeBridge('ai-claim', { jobId: job.id, resultHash })
        // Another page has it, or it is gone.
        if (claim.gone || claim.running) {
          setAiStatus('')
          return
        }
        const now = aiText.noteHash(input.value)
        let wrote = !claim.first && !!claim.claim && claim.claim.resultHash === now
        if (!wrote && !input.readOnly && now === job.meta.sourceHash) {
          const before = input.value
          replaceNoteWithAi(output)
          aiLastUndo = { before, after: input.value }
          aiUndo.hidden = false
          await aiNoteSynced()
          wrote = true
        }
        if (wrote) {
          const words = aiText.countWords(output)
          setAiNoteMade({ prompt: job.prompt, text: output })
          setAiStatus(mode === 'edit' ? 'Done. Edited the note.' : 'Done. Wrote ' + words + (words === 1 ? ' word.' : ' words.'))
          clearAiPrompt()
          closeAiAfterWrite()
          showAiMade(job)
        } else {
          // The note changed while the model wrote, or the host went away:
          // what it wrote waits here rather than going over the note.
          showAiAnswer(output, 'Not in the note', job.prompt)
          setAiStatus(input.readOnly ? 'The host is away, so the note cannot change right now.' : 'The note changed while this was written, so it is here instead.')
        }
        settle()
        // A note written or changed from memory says which memory it had,
        // so newer memory about it can be offered later.
        if (aiMemoryOn) aiSaving = callNativeBridge('ai-save', { prompt: job.prompt, answer: output, wrote, memoryAt: job.memoryAt }).catch(() => {})
      }

      // An edit that came whole: only what differs goes into the note, one
      // change at a time at its place in the note as it is by then, with the
      // AI's caret there. What someone else changed meanwhile stays.
      async function finishAiEdit(job, raw) {
        const { scope, part, lead, keepTail, addOnly, atStart } = job.meta
        const settle = () => callNativeBridge('ai-settle', { jobId: job.id }).catch(() => {})
        const notInNote = (text, status) => {
          showAiAnswer(text, 'Not in the note', job.prompt)
          setAiStatus(status, { error: true })
          if (job.prompt && !aiPrompt.value) aiPrompt.value = job.prompt
          aiRetry.hidden = false
          settle()
        }
        const plan = aiEdit.planEdit(part, raw, { note: input.value, kind: scope.kind, keepTail, addOnly: addOnly === true, atStart: atStart === true })
        if (plan.reject === 'empty') {
          if (job.prompt && !aiPrompt.value) aiPrompt.value = job.prompt
          setAiStatus('The model gave no answer. Try again.', { error: true })
          aiRetry.hidden = false
          settle()
          return
        }
        if (plan.reject) {
          notInNote(raw, 'The model wrote more than ' + scope.label + ', so nothing went into the note. The text is below.')
          return
        }
        if (!plan.hunks.length) {
          if (job.prompt && !aiPrompt.value) aiPrompt.value = job.prompt
          setAiStatus(scope.kind === 'note'
            ? 'The model changed nothing in the note. Say which part to change, or select the text first, and try again.'
            : 'The model changed nothing in ' + scope.label + '. Try again, or say it another way.')
          aiRetry.hidden = false
          settle()
          return
        }
        const hunks = aiEdit.hunksFor(part, scope, plan.hunks, lead)
        // The note as it is to be, to tell later whether the edit went in.
        let expected = input.value
        let shift = 0
        for (const hunk of hunks) {
          const done = expected === null ? null : aiEdit.applyHunk(expected, hunk, shift)
          if (!done) {
            expected = null
            break
          }
          shift = done.start - hunk.at + hunk.after.length - hunk.before.length
          expected = done.text
        }
        await aiNoteEditable()
        const claim = await callNativeBridge('ai-claim', { jobId: job.id, resultHash: expected === null ? '' : aiText.noteHash(expected) })
        if (claim.gone || claim.running) {
          setAiStatus('')
          return
        }
        const now = aiText.noteHash(input.value)
        let result = null
        if (!claim.first && claim.claim && claim.claim.resultHash && claim.claim.resultHash === now) {
          // In the note already: the page that put it in went before it said so.
          result = { applied: [], missed: 0, count: hunks.length, words: aiEdit.appliedWords(hunks) }
        } else if (!claim.first && now !== job.meta.sourceHash) {
          // A page that went may have put some of it in: never twice.
          notInNote(plan.text, 'The page went while this edit went in, so it may be in the note in part. The text is below.')
          return
        } else if (input.readOnly) {
          notInNote(plan.text, 'The host is away, so the note was not changed. The text is below.')
          return
        } else {
          // Out of the way while the changes go in. It comes back only when
          // none could go in, to say so.
          aiBackdrop.hidden = true
          const done = await applyAiEdit(hunks)
          result = { ...done, count: done.applied.length }
          await aiNoteSynced()
          if (!result.count) aiBackdrop.hidden = false
        }
        if (!result.count) {
          notInNote(plan.text, 'The note changed there while this was written, so it was not put in. The text is below.')
          return
        }
        // By the words it changed, or for the title, by its new words.
        let said = scope.label === 'the title'
          ? 'Done. The title is now “' + plan.text.replace(/^\\s*#{1,6}\\s*/, '') + '”.'
          : 'Done. ' + aiEdit.editSummary(result.words ?? aiEdit.appliedWords(result.applied), scope.label, result.count)
        if (result.missed) said += ' ' + result.missed + ' more could not be placed: the note changed there meanwhile.'
        if (plan.cut) said += ' The answer stopped short, so the end of that part stays as it was.'
        setAiStatus(said)
        setAiNoteMade({ prompt: job.prompt, text: plan.text })
        if (result.applied.length) {
          aiLastUndo = { edit: result.applied }
          aiUndo.hidden = false
        }
        clearAiPrompt()
        closeAiAfterWrite()
        showAiMade(job)
        settle()
        if (aiMemoryOn) aiSaving = callNativeBridge('ai-save', { prompt: job.prompt, answer: input.value, wrote: true, memoryAt: job.memoryAt }).catch(() => {})
      }

      // What Local AI made of a note that was something else shows as that: a
      // deck as slides, as the Slides button shows it, and a paper as its
      // pages, with LaTeX mode on as the Research Paper template turns it on.
      function showAiMade(job) {
        if (job.meta.deck && hasSlideBreaks(input.value)) {
          setViewMode('slides')
        } else if (job.meta.paper && aiText.hasPaperMark(input.value)) {
          if (roomRole === 'host') setLatexMode(true)
          setViewMode('preview')
        }
      }

      // One change into the note, the way typing goes in, without the
      // keyboard coming up: the person's own caret and place stay. A change
      // above what is in sight moves it by as much as the change is high, so
      // what is in sight stays put.
      function applyAiChange(start, end, text) {
        const selStart = input.selectionStart
        const selEnd = input.selectionEnd
        const top = input.scrollTop
        const above = top > 0 && aiLineTop(end) < top
        const height = input.scrollHeight
        const delta = text.length - (end - start)
        const moved = (at) => (at <= start ? at : at >= end ? at + delta : start + text.length)
        input.value = input.value.slice(0, start) + text + input.value.slice(end)
        input.setSelectionRange(start + text.length, start + text.length)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.setSelectionRange(moved(selStart), moved(selEnd))
        input.scrollTop = Math.max(0, top + (above ? input.scrollHeight - height : 0))
        if (!preview.hidden) renderPreview()
      }

      // How far down the note a place is: the note's lines do not wrap.
      function aiLineTop(offset) {
        const lineHeight = parseFloat(getComputedStyle(input).lineHeight) || 20
        return (input.value.slice(0, offset).split(newline).length - 1) * lineHeight
      }

      // The editor scrolled to a place in the note, unless it is in sight or
      // the person is writing.
      function revealAiPlace(offset) {
        if (document.activeElement === input) return
        const top = aiLineTop(offset)
        if (top >= input.scrollTop + 24 && top <= input.scrollTop + input.clientHeight - 72) return
        input.scrollTop = Math.max(0, top - input.clientHeight / 3)
      }

      // The changes into the note one at a time. The note is brought to the
      // first change only, once: brought to each one, it jumped up and down
      // the note. A few seconds in all, and none while the note is out of
      // sight, where each pause took a second or more.
      async function applyAiEdit(hunks) {
        const applied = []
        let missed = 0
        let shift = 0
        let shown = false
        const pause = Math.max(40, Math.min(360, Math.round(1600 / Math.max(1, hunks.length))))
        const wait = () => (document.hidden ? null : aiSleep(pause))
        for (const hunk of hunks) {
          const place = input.readOnly ? null : aiEdit.placeHunk(input.value, hunk, hunk.at + shift)
          if (!place) {
            missed++
            continue
          }
          if (!shown && !document.hidden) revealAiPlace(place.start)
          shown = true
          setAiCaret(place.start)
          await wait()
          // Again: the note may have changed in that moment.
          const now = input.readOnly ? null : aiEdit.placeHunk(input.value, hunk, place.start)
          if (!now) {
            missed++
            continue
          }
          applyAiChange(now.start, now.end, hunk.after)
          shift = now.start - hunk.at + hunk.after.length - hunk.before.length
          applied.push({ start: now.start, before: hunk.before, after: hunk.after, lead: hunk.lead })
          setAiCaret(now.start + hunk.after.length)
          await wait()
        }
        setAiCaret(null)
        return { applied, missed }
      }

      // An edit taken back: each change swapped for what it replaced, where
      // it still is. False, and nothing touched, when the note changed there.
      function undoAiEdit(applied) {
        const now = input.value
        const { text, missed } = aiEdit.undoHunks(now, applied)
        if (missed) return false
        let head = 0
        while (head < now.length && head < text.length && now[head] === text[head]) head++
        let tail = 0
        while (tail < now.length - head && tail < text.length - head && now[now.length - 1 - tail] === text[text.length - 1 - tail]) tail++
        if (now !== text) applyAiChange(head, now.length - tail, text.slice(head, text.length - tail))
        return true
      }

      function stopAi() {
        const job = aiJob
        aiFollow++
        aiJob = null
        aiStarting = false
        setAiBusy(false)
        aiHistoryChanged()
        if (!job) {
          setAiStatus('Stopped')
          return
        }
        showAiStopped(job.prompt, job.text)
        callNativeBridge('ai-cancel', { jobId: job.id })
          .then(() => callNativeBridge('ai-settle', { jobId: job.id }))
          .catch(() => {})
      }

      // As the note loads: the run the app has for it, going on or over.
      async function resumeAiJob() {
        if (aiJob || aiStarting) return
        let reply
        try {
          reply = await callNativeBridge('ai-job', {})
        } catch {
          return
        }
        if (!reply || !reply.job || aiJob || aiStarting) return
        await readAiStatus()
        if (aiJob || aiStarting) return
        // Open, so what happened to it is in sight.
        aiBackdrop.hidden = false
        hideAiHistory()
        followAiJob(reply.job)
      }

      // History: the run going now on top, marked In progress, and a tap on
      // it goes back to the run. Any other item opens as a view in the
      // panel, never into the note: Use this puts it in, as one change Undo
      // takes back, and never while a run goes. Back to current leaves the
      // note and the run as they are.
      function hideAiHistory() {
        aiHistoryDraw++
        aiHistoryList.hidden = true
        aiHistoryView.hidden = true
        aiHistoryViewing = null
        aiHistoryRunningMeta = null
      }

      function aiRunning() {
        return !!(aiJob || aiStarting)
      }

      // Brought into sight in the panel's own scroll box alone, its top first:
      // scrollIntoView moves the sheet too, which then hides its header.
      function showInAiPanel(element) {
        const body = element.closest('.ai-body')
        if (!body) return
        const box = body.getBoundingClientRect()
        const rect = element.getBoundingClientRect()
        if (rect.top < box.top) body.scrollTop -= box.top - rect.top
        else if (rect.bottom > box.bottom) body.scrollTop += Math.min(rect.bottom - box.bottom, rect.top - box.top)
      }

      async function showAiHistory() {
        if (!aiHistoryList.hidden || !aiHistoryView.hidden) {
          hideAiHistory()
          return
        }
        await drawAiHistory()
        if (!aiHistoryList.hidden) showInAiPanel(aiHistoryList)
      }

      async function drawAiHistory() {
        const draw = ++aiHistoryDraw
        let history
        try {
          history = await callNativeBridge('ai-history', {})
        } catch (error) {
          if (draw !== aiHistoryDraw) return
          setAiStatus(error && error.message ? error.message : 'Something went wrong', { error: true })
          return
        }
        if (draw !== aiHistoryDraw) return
        const items = Array.isArray(history.items) ? history.items : []
        const running = aiRunning() ? { prompt: aiJob ? aiJob.prompt : aiPrompt.value, status: aiStatus.textContent } : null
        const rows = aiText.historyRows(running, items)
        aiHistoryList.textContent = ''
        aiHistoryView.hidden = true
        aiHistoryViewing = null
        aiHistoryRunningMeta = null
        if (rows.length === 0) {
          aiHistoryList.hidden = true
          setAiStatus(history.off ? 'Memory is off. Turn it on in Settings > Local AI to keep a history.' : 'Nothing here yet.')
          return
        }
        for (const row of rows) aiHistoryList.appendChild(aiHistoryRow(row))
        aiHistoryList.hidden = false
      }

      function aiHistoryRow(row) {
        const li = document.createElement('li')
        const open = document.createElement('button')
        open.type = 'button'
        open.className = 'ai-history-item'
        const time = document.createElement('span')
        time.className = 'ai-history-time'
        if (row.kind === 'running') {
          li.className = 'ai-history-running'
          const badge = document.createElement('span')
          badge.className = 'ai-history-badge'
          badge.textContent = 'In progress'
          open.append(badge, row.prompt.slice(0, 120))
          time.textContent = row.status
          aiHistoryRunningMeta = time
          open.appendChild(time)
          open.addEventListener('click', backToCurrentAi)
          li.appendChild(open)
          return li
        }
        const item = row.item
        open.textContent = String(item.prompt || '').slice(0, 120)
        time.textContent = aiHistoryTime(item.ts)
        open.appendChild(time)
        open.addEventListener('click', () => { showAiHistoryItem(item) })
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.className = 'ai-history-remove'
        remove.setAttribute('aria-label', 'Delete from history')
        remove.textContent = '\u00d7'
        remove.addEventListener('click', () => {
          callNativeBridge('ai-history-remove', { index: item.index }).catch(() => {})
          li.remove()
        })
        li.append(open, remove)
        return li
      }

      // In the phone's own time and words, not as it is stored.
      function aiHistoryTime(ts) {
        const when = new Date(String(ts || ''))
        return Number.isNaN(when.getTime()) ? '' : when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
      }

      // One item, in place of the list: its prompt and what it made, to
      // read, copy, or put into the note.
      function showAiHistoryItem(item) {
        aiHistoryDraw++
        aiHistoryRunningMeta = null
        aiHistoryViewing = { prompt: String(item.prompt || ''), answer: String(item.answer || '') }
        document.getElementById('ai-history-when').textContent = 'From History, ' + aiHistoryTime(item.ts)
        document.getElementById('ai-history-prompt').textContent = aiHistoryViewing.prompt
        const text = document.getElementById('ai-history-text')
        text.textContent = aiHistoryViewing.answer || 'Nothing was written.'
        text.scrollTop = 0
        aiHistoryReport.hidden = !aiHistoryViewing.answer.trim()
        refreshAiHistoryItem()
        aiHistoryList.hidden = true
        aiHistoryView.hidden = false
        showInAiPanel(aiHistoryView)
      }

      // Use this, as the note and the run are now.
      function refreshAiHistoryItem() {
        if (!aiHistoryViewing) return
        const blocked = aiText.useBlocked({ text: aiHistoryViewing.answer, running: aiRunning(), readOnly: input.readOnly })
        const hint = {
          empty: 'This run left no text to use.',
          running: 'A run is going. Use this works once it ends, or after Stop.',
          away: 'The host is away, so the note cannot change right now.'
        }[blocked] || (input.value.trim()
          ? 'Use this puts it in place of what the note has now. Undo brings that back.'
          : 'Use this puts it into the note.')
        document.getElementById('ai-history-hint').textContent = hint
        aiHistoryUse.disabled = !!blocked
      }

      // What History shows follows the run: it starts, it ends, it is saved.
      function aiHistoryChanged() {
        if (aiHistoryViewing && !aiHistoryView.hidden) refreshAiHistoryItem()
        else if (!aiHistoryList.hidden) drawAiHistory()
      }

      // Out of History, to the note and the run as they are.
      function backToCurrentAi() {
        hideAiHistory()
        showInAiPanel(aiStatus)
      }

      // An item put in place of the note, as one change: peers get it, and
      // Undo takes it back.
      function useAiHistoryItem() {
        const text = aiHistoryViewing ? aiHistoryViewing.answer : ''
        if (aiText.useBlocked({ text, running: aiRunning(), readOnly: input.readOnly })) {
          refreshAiHistoryItem()
          return
        }
        const before = input.value
        replaceNoteWithAi(text)
        aiLastUndo = { before, after: input.value }
        aiUndo.hidden = false
        aiRetry.hidden = true
        setAiNoteMade(null)
        showAiAnswer('', '')
        hideAiHistory()
        setAiStatus('Put in from History.')
        showInAiPanel(aiStatus)
      }

      // Whether AI memory has something newer about this note than what it
      // was written with. The app checks the words they share, no model.
      async function checkAiNews(tries = 0) {
        // The note may still be coming in from the room: asked again soon.
        if (!input.value.trim() && tries < 3) {
          setTimeout(() => checkAiNews(tries + 1), 2500)
          return
        }
        if (aiJob || input.readOnly || !input.value.trim() || aiOff()) return
        try {
          const news = await callNativeBridge('ai-memory-news', { text: input.value })
          if (!news || typeof news.topic !== 'string' || !news.topic) {
            aiNews.hidden = true
            return
          }
          aiNewsTopic = news.topic
          aiNewsText.textContent = 'Your AI memory has something new about ' + news.topic + '. Update this?'
          aiNews.hidden = false
        } catch {}
      }

      aiNewsUpdate.addEventListener('click', () => {
        aiNews.hidden = true
        if (aiJob) return
        aiPrompt.value = 'Update this note with what my AI memory says about ' + aiNewsTopic + '. Keep everything else as it is.'
        openAiPanel().then(() => {
          aiFromNews = true
          runAi()
        })
      })
      aiNewsDismiss.addEventListener('click', () => {
        aiNews.hidden = true
        callNativeBridge('ai-memory-dismiss', {}).catch(() => {})
      })
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') setTimeout(checkAiNews, 800)
      })
      // The app asks again when the note is back on screen.
      window.__p2pmdCheckAiNews = () => { checkAiNews() }

      // AI turned off in Settings while the note is open: what was open of
      // Local AI closes. The app stops a run that was going.
      function aiOff() {
        return document.documentElement.dataset.peerskyAi === 'off'
      }
      document.addEventListener('peersky-ai-change', () => {
        if (!aiOff()) return
        closeAiPanel()
        hideAiDone()
        aiNews.hidden = true
      })
      aiOpen.addEventListener('click', () => { openAiPanel() })
      aiClose.addEventListener('click', closeAiPanel)
      aiBackdrop.addEventListener('click', (event) => {
        if (event.target === aiBackdrop) closeAiPanel()
      })
      aiGenerate.addEventListener('click', () => {
        if (aiJob || aiStarting) stopAi()
        else runAi()
      })
      aiHistory.addEventListener('click', () => { showAiHistory() })
      document.getElementById('ai-history-back').addEventListener('click', () => { drawAiHistory() })
      document.getElementById('ai-history-current').addEventListener('click', backToCurrentAi)
      aiHistoryUse.addEventListener('click', useAiHistoryItem)
      aiReport.addEventListener('click', () => { reportAi(aiAnswerPrompt, aiAnswerText.textContent) })
      aiReportNote.addEventListener('click', () => { if (aiNoteMade) reportAi(aiNoteMade.prompt, aiNoteMade.text) })
      aiHistoryReport.addEventListener('click', () => { if (aiHistoryViewing) reportAi(aiHistoryViewing.prompt, aiHistoryViewing.answer) })
      document.getElementById('ai-history-copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(aiHistoryViewing ? aiHistoryViewing.answer : '')
          document.getElementById('ai-history-hint').textContent = 'Copied'
        } catch {
          document.getElementById('ai-history-hint').textContent = 'Could not copy.'
        }
      })
      aiSettings.addEventListener('click', () => {
        callNativeBridge('ai-settings', {}).catch(() => {})
      })
      aiGear.addEventListener('click', () => {
        callNativeBridge('ai-settings', {}).catch(() => {})
      })
      aiRetry.addEventListener('click', () => {
        if (!aiJob && !aiStarting) runAi()
      })
      aiUndo.addEventListener('click', undoAiAnswer)
      aiDoneUndo.addEventListener('click', () => {
        undoAiAnswer()
        showAiDone(aiStatus.textContent, false)
      })
      // Typing in the note, or Local AI going off, ends the notice.
      input.addEventListener('focus', hideAiDone)
      function undoAiAnswer() {
        if (!aiLastUndo || aiJob || aiStarting) return
        if (input.readOnly) {
          setAiStatus('The host is away, so the note cannot change right now.', { error: true })
          return
        }
        if (aiLastUndo.edit) {
          const undone = undoAiEdit(aiLastUndo.edit)
          aiLastUndo = null
          aiUndo.hidden = true
          setAiStatus(undone ? 'The edit was taken back.' : 'The note changed there since, so this cannot be taken back.')
          return
        }
        if (input.value !== aiLastUndo.after) {
          setAiStatus('The note changed since, so it cannot go back.')
          aiUndo.hidden = true
          return
        }
        replaceNoteWithAi(aiLastUndo.before)
        aiLastUndo = null
        aiUndo.hidden = true
        setAiStatus('The note is back as it was.')
      }
      aiCopy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(aiAnswerText.textContent)
          setAiStatus('Copied')
        } catch {
          setAiStatus('Could not copy.', { error: true })
        }
      })
      aiInsert.addEventListener('click', () => {
        const text = aiAnswerText.textContent
        if (!text) return
        if (input.readOnly) {
          setAiStatus('The host is away, so the note cannot change right now.', { error: true })
          return
        }
        const at = input.selectionStart === input.selectionEnd ? input.selectionEnd : input.value.length
        const before = input.value.slice(0, at)
        const padded = (before && !before.endsWith('\\n\\n') ? (before.endsWith('\\n') ? '\\n' : '\\n\\n') : '') + text + '\\n\\n'
        replaceDocumentRange(at, at, padded, at + padded.length, at + padded.length)
        setAiStatus('Inserted into the note.')
        closeAiPanel()
      })

      window.__p2pmdTogglePreview = togglePreview
      window.__p2pmdPublishToHyper = publishToHyper
      window.__p2pmdShareInfo = shareInfo
      window.__p2pmdPaperForExport = paperForExport
      window.__p2pmdTogglePeerDashboard = (force) => {
        setPeerDashboardVisible(typeof force === 'boolean' ? force : peerDashboardBackdrop.hidden)
      }
      initializeEditor()
    </script>
  </body>
</html>`
}

function getFoundationPage () {
  return getP2pmdEditorPage()
}

async function withServerTransition (operation) {
  const previousTransition = serverTransition
  let release

  serverTransition = new Promise((resolve) => {
    release = resolve
  })

  await previousTransition

  try {
    return await operation()
  } finally {
    release()
  }
}
