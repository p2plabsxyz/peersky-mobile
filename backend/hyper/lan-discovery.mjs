import HyperDHTmDNS from '@p2plabs/hyperdht-mdns'
import { createMobileMDNSOptions } from './mobile-mdns.mjs'

const DEFAULT_DISCOVERY_SETTLE_MS = 500
const FALLBACK_PORT_ATTEMPTS = 5
const FALLBACK_PORT_MIN = 49800
const FALLBACK_PORT_MAX = 60000
const READINESS_BARRIER = Symbol.for('peersky.hyperdht-mdns.readiness-barrier')

let lan = null
let lanOpening = null
let attachedRuntime = null
// The private store's LAN instance and its runtime, made again on a network
// change as the public one is.
let privateLan = null
let privateRuntime = null
let privateOptions = {}

// hyperdht-mdns 2 makes up a key for each network and has devices prove who
// they are inside the channel (identityGate): the store's network key, which
// is also PeerChat's id, never goes on the local network. Version 1 is given
// that key, as before.
const ownLANKeys = typeof HyperDHTmDNS.identityGate === 'function'
let status = unavailableStatus()
const discoveredPeers = new Map()
const activeConnections = new Map()

export async function startLANDiscovery (runtime = null, options = {}) {
  if (lanOpening) await lanOpening

  if (!lan || lan.destroyed) {
    lanOpening = openLANDiscovery(runtime, options)
    try {
      await lanOpening
    } finally {
      lanOpening = null
    }
  }

  if (runtime && lan && !lan.destroyed && attachedRuntime !== runtime) {
    const attach = options.attach || HyperDHTmDNS.attachHyperSDK
    try {
      lan = await attach(runtime, { ...options.lanOptions, lan })
      attachedRuntime = runtime
      updateAvailableStatus()
    } catch (error) {
      status = unavailableStatus(error)
      options.logger?.warn?.(`[LAN] SDK attachment failed: ${errorMessage(error)}`)
    }
  }

  return getLANDiscoveryStatus()
}

async function openLANDiscovery (runtime, options) {
  const createLAN = options.createLAN || ((lanOptions) => new HyperDHTmDNS(lanOptions))
  const logger = options.logger || console
  const lanOptions = options.lanOptions || {}
  const host = lanOptions.host || localHost()
  if (!host) {
    status = unavailableStatus(new Error(NO_LAN_INTERFACE))
    logger.warn(`[LAN] Local discovery unavailable: ${NO_LAN_INTERFACE}`)
    return
  }
  const mdnsOptions = lanOptions.mdnsOptions || createMobileMDNSOptions(host)
  const keyPair = runtime?.swarm?.keyPair

  // The LAN DHT binds a fixed UDP port (49799) by default, so a second PeerSky
  // on the same machine loses the race and gets no local discovery at all. That
  // is the normal developer setup: desktop running next to a simulator. Fall
  // back to an ephemeral port, which still works because the bound port is what
  // gets advertised over mDNS.
  const attempt = async (port) => {
    let next = null
    try {
      next = createLAN({
        ...lanOptions,
        host,
        mdnsOptions,
        ...(port === undefined ? {} : { port }),
        ...(keyPair && !ownLANKeys ? { keyPair } : {})
      })
      addLANReadinessBarrier(next, options.readinessBarrierOptions)
      wireLANEvents(next, logger)
      await next.ready()
      lan = next
      attachedRuntime = null
      updateAvailableStatus()
      return null
    } catch (error) {
      lan = null
      attachedRuntime = null
      if (next && !next.destroyed) {
        await next.destroy().catch((cleanupError) => {
          logger.warn(`[LAN] Cleanup failed: ${errorMessage(cleanupError)}`)
        })
      }
      return error
    }
  }

  let failure = await attempt(lanOptions.port)
  if (!failure) return

  // The LAN DHT is a bootstrapper, so it needs a concrete port; port 0 is
  // rejected outright. Walk a few random high ports instead of giving up.
  if (lanOptions.port === undefined && isPortInUseError(failure)) {
    const pickPort = options.pickFallbackPort || randomLANPort
    for (let tries = 0; tries < FALLBACK_PORT_ATTEMPTS; tries++) {
      const port = pickPort()
      logger.warn(`[LAN] ${errorMessage(failure)} Retrying on port ${port}.`)
      failure = await attempt(port)
      if (!failure) return
      if (!isPortInUseError(failure)) break
    }
  }

  status = unavailableStatus(failure)
  logger.warn(`[LAN] Local discovery unavailable: ${errorMessage(failure)}`)
}

/**
 * Local discovery for a store other than the public one: the private store
 * this person's devices share. It has a network key of its own, and a LAN
 * connection is made with the key of the swarm it belongs to, so it gets a LAN
 * swarm of its own. Without one a private file could not be fetched over
 * Wi-Fi with the internet down, though messages went through. The LAN page
 * shows the public swarm only. Null when it could not start.
 */
export async function attachPrivateLANDiscovery (runtime, options = {}) {
  const createLAN = options.createLAN || ((lanOptions) => new HyperDHTmDNS(lanOptions))
  const attach = options.attach || HyperDHTmDNS.attachHyperSDK
  const logger = options.logger || console
  const host = options.host || localHost()
  const pickPort = options.pickFallbackPort || randomLANPort
  const keyPair = runtime?.swarm?.keyPair
  if (!keyPair) return null
  if (!host) {
    logger.warn(`[LAN private] Local discovery unavailable: ${NO_LAN_INTERFACE}`)
    return null
  }

  let failure = null
  for (let tries = 0; tries < FALLBACK_PORT_ATTEMPTS; tries++) {
    let next = null
    try {
      next = createLAN({ host, port: pickPort(), mdnsOptions: createMobileMDNSOptions(host), ...(ownLANKeys ? {} : { keyPair }) })
      addLANReadinessBarrier(next, options.readinessBarrierOptions)
      next.on('warning', (error) => logger.warn(`[LAN private] ${errorMessage(error)}`))
      next.on('error', (error) => logger.error(`[LAN private] ${errorMessage(error)}`))
      await next.ready()
      const attached = await attach(runtime, { lan: next })
      privateLan = attached
      privateRuntime = runtime
      privateOptions = options
      return attached
    } catch (error) {
      failure = error
      if (next && !next.destroyed) await next.destroy().catch(() => {})
      if (!isPortInUseError(error)) break
    }
  }
  logger.warn(`[LAN private] Local discovery unavailable: ${errorMessage(failure)}`)
  return null
}

// With no network at all, as in airplane mode, there is no address to be found
// at on a LAN. The lookup threw, after the store it was for had opened and
// locked its files, so the store never finished opening, and every later try
// to open it again was refused the lock: no hyper:// read worked, local ones
// included, until PeerSky was restarted with a network.
const NO_LAN_INTERFACE = 'No network to find peers on'

function localHost () {
  try {
    return HyperDHTmDNS.selectLocalIPv4()
  } catch {
    return null
  }
}

function randomLANPort () {
  return FALLBACK_PORT_MIN + Math.floor(Math.random() * (FALLBACK_PORT_MAX - FALLBACK_PORT_MIN + 1))
}

function isPortInUseError (error) {
  const message = errorMessage(error).toLowerCase()
  return message.includes('already in use') || message.includes('eaddrinuse')
}

/**
 * The public store's LAN instance, for P2PMD notes, which host and join on its
 * DHT with no internet (holesail/lan.mjs). Null when local discovery is off.
 */
export function getLANInstance () {
  return lan && !lan.destroyed ? lan : null
}

export function getLANDiscoveryStatus () {
  return {
    ...status,
    joinedTopics: countJoinedTopics(),
    activeConnections: countActiveConnections(),
    peers: [...discoveredPeers.values()].map((peer) => ({ ...peer }))
  }
}

export function resetLANDiscovery () {
  lan = null
  lanOpening = null
  attachedRuntime = null
  privateLan = null
  privateRuntime = null
  privateOptions = {}
  status = unavailableStatus()
  discoveredPeers.clear()
  activeConnections.clear()
}

/**
 * After a network change: a LAN instance bound to an address this phone no
 * longer has is closed and made again on the new one, with a new key, and
 * every topic joined through it is joined again (attachHyperSDK keeps them).
 * One that never started, as when PeerSky opened with Wi-Fi off, starts now.
 * With no address at all, as in airplane mode, nothing changes until one comes
 * back: the same address coming back needs nothing.
 */
export async function followNetworkChange (runtime, options = {}) {
  const host = options.host || localHost()
  if (!host) return getLANDiscoveryStatus()
  if (lanOpening) await lanOpening.catch(() => {})

  // Made again on a new address, and when it could not come back from a
  // suspend on its own (restartHyperRuntimeNetwork).
  if (lan && !lan.destroyed && (lan.host !== host || lan.suspended)) {
    const previous = lan
    lan = null
    attachedRuntime = null
    discoveredPeers.clear()
    activeConnections.clear()
    await previous.destroy().catch(() => {})
  }
  if (runtime && (!lan || lan.destroyed)) await startLANDiscovery(runtime, options)

  if (privateLan && !privateLan.destroyed && privateLan.host !== host) {
    const previous = privateLan
    privateLan = null
    await previous.destroy().catch(() => {})
    if (privateRuntime) await attachPrivateLANDiscovery(privateRuntime, privateOptions).catch(() => {})
  }
  return getLANDiscoveryStatus()
}

// hyper-sdk uses swarm.flush() as the end of its initial peer search. The
// package's LAN flush currently completes independently of its queued mDNS TXT
// update, so an empty readable Hyperdrive can be reported before another phone
// sees the shared topic. Keep the package adapter isolated here and make both
// flush paths wait for publication plus a short multicast settling window.
export function addLANReadinessBarrier (instance, {
  settleMs = DEFAULT_DISCOVERY_SETTLE_MS,
  wait = delay
} = {}) {
  if (!instance || instance[READINESS_BARRIER]) return instance
  // hyperdht-mdns 2 puts no topics in mDNS: its flush already waits for the
  // DHT, so there is nothing to wait out here.
  if (typeof instance.findPeer === 'function') return instance

  Object.defineProperty(instance, READINESS_BARRIER, {
    configurable: false,
    enumerable: false,
    value: true
  })

  if (typeof instance.flush === 'function') {
    const flush = instance.flush.bind(instance)
    instance.flush = async (...args) => {
      await waitForAdvertisement(instance)
      if (settleMs > 0) await wait(settleMs)
      return flush(...args)
    }
  }

  if (typeof instance.join === 'function') {
    const join = instance.join.bind(instance)
    instance.join = (...args) => {
      const session = join(...args)
      if (!session || typeof session.flushed !== 'function') return session

      const flushed = session.flushed.bind(session)
      session.flushed = async (...flushArgs) => {
        await waitForAdvertisement(instance)
        if (settleMs > 0) await wait(settleMs)
        return flushed(...flushArgs)
      }
      return session
    }
  }

  return instance
}

function updateAvailableStatus () {
  status = {
    available: true,
    host: lan.host || '',
    port: lan.port || null,
    publicKey: publicKeyHex(lan.keyPair?.publicKey)
  }
}

function wireLANEvents (instance, logger) {
  instance.on('peer', (peer) => {
    rememberPeer(peer, false)
  })
  instance.on('peer-reachable', (peer) => {
    rememberPeer(peer, true)
  })
  instance.on('peer-down', (service) => {
    const peerKey = servicePeerKey(service) || deviceId(service)
    if (peerKey) {
      discoveredPeers.delete(peerKey)
      activeConnections.delete(peerKey)
    }
  })
  instance.on('connection', (socket, peerInfo) => {
    rememberConnection(socket, peerInfo)
  })
  instance.on('warning', (error) => {
    logger.warn(`[LAN] ${errorMessage(error)}`)
  })
  instance.on('error', (error) => {
    logger.error(`[LAN] ${errorMessage(error)}`)
  })
}

function unavailableStatus (error) {
  return {
    available: false,
    error: error ? errorMessage(error) : ''
  }
}

// hyperdht-mdns 2 sees a device only as a made-up name at an address.
function deviceId (peer) {
  return typeof peer?.name === 'string' && peer.name && !peer.publicKey ? peer.name : ''
}

function rememberPeer (peer, reachable) {
  const publicKey = publicKeyHex(peer?.publicKey) || deviceId(peer)
  if (!publicKey) return

  const previous = discoveredPeers.get(publicKey)

  discoveredPeers.set(publicKey, {
    publicKey,
    host: typeof peer.host === 'string' ? peer.host : previous?.host || '',
    port: Number.isInteger(peer.port) ? peer.port : previous?.port || null,
    reachable: reachable || peer.reachable === true,
    connected: previous?.connected === true,
    activeConnections: activeConnections.get(publicKey)?.size || 0,
    sharedTopics: Array.isArray(peer.topics) ? peer.topics.length : previous?.sharedTopics || 0,
    lastConnected: previous?.lastConnected || null,
    lastSeen: Date.now()
  })
}

function rememberConnection (socket, peerInfo) {
  // A key made up for the network names nothing on this page: the
  // connection is shown with the device at its address.
  const atAddress = peerInfo?.ephemeral && socket?.rawStream?.remoteHost
    ? [...discoveredPeers.values()].find((peer) => peer.host === socket.rawStream.remoteHost)
    : null
  const publicKey = atAddress?.publicKey || publicKeyHex(peerInfo?.publicKey || socket?.remotePublicKey)
  if (!publicKey) return

  const sockets = activeConnections.get(publicKey) || new Set()
  if (socket) sockets.add(socket)
  activeConnections.set(publicKey, sockets)

  const previous = discoveredPeers.get(publicKey)
  const relay = atAddress ? null : Array.isArray(peerInfo?.relayAddresses) ? peerInfo.relayAddresses[0] : null
  discoveredPeers.set(publicKey, {
    publicKey,
    host: typeof relay?.host === 'string' ? relay.host : previous?.host || '',
    port: Number.isInteger(relay?.port) ? relay.port : previous?.port || null,
    reachable: true,
    connected: true,
    activeConnections: sockets.size,
    sharedTopics: Array.isArray(peerInfo?.topics) ? peerInfo.topics.length : previous?.sharedTopics || 0,
    lastConnected: Date.now(),
    lastSeen: Date.now()
  })

  socket?.once?.('close', () => {
    const currentSockets = activeConnections.get(publicKey)
    currentSockets?.delete(socket)
    if (currentSockets?.size === 0) activeConnections.delete(publicKey)

    const current = discoveredPeers.get(publicKey)
    if (!current) return
    discoveredPeers.set(publicKey, {
      ...current,
      connected: (currentSockets?.size || 0) > 0,
      activeConnections: currentSockets?.size || 0,
      lastSeen: Date.now()
    })
  })
}

function servicePeerKey (service) {
  return publicKeyHex(service?.txt?.peerKey)
}

function publicKeyHex (publicKey) {
  if (typeof publicKey === 'string' && /^[0-9a-f]{64}$/i.test(publicKey)) {
    return publicKey.toLowerCase()
  }
  if (!publicKey || typeof publicKey.toString !== 'function') return ''

  const value = publicKey.toString('hex')
  return /^[0-9a-f]{64}$/i.test(value) ? value.toLowerCase() : ''
}

function errorMessage (error) {
  return error instanceof Error ? error.message : String(error)
}

async function waitForAdvertisement (instance) {
  const pending = instance?._advertisementQueue
  if (pending && typeof pending.then === 'function') await pending
}

function countJoinedTopics () {
  if (!lan || typeof lan.topics !== 'function') return 0

  try {
    return [...lan.topics()].length
  } catch {
    return 0
  }
}

function countActiveConnections () {
  let count = 0
  for (const sockets of activeConnections.values()) count += sockets.size
  return count
}

function delay (milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
