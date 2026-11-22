export const DEFAULT_HYPER_NETWORK_REFRESH_TIMEOUT_MS = 3000

const refreshes = new WeakMap()

export function refreshHyperRuntimeNetwork (
  runtime,
  { timeoutMs = DEFAULT_HYPER_NETWORK_REFRESH_TIMEOUT_MS } = {}
) {
  if (!runtime || (typeof runtime !== 'object' && typeof runtime !== 'function')) {
    return Promise.resolve({ resumed: false, discoveries: 0, timedOut: false })
  }

  const activeRefresh = refreshes.get(runtime)
  if (activeRefresh) return activeRefresh

  const refresh = runRefresh(runtime, normalizeTimeout(timeoutMs))
    .finally(() => refreshes.delete(runtime))
  refreshes.set(runtime, refresh)
  return refresh
}

async function runRefresh (runtime, timeoutMs) {
  let discoveries = []
  const refresh = async () => {
    if (typeof runtime.resume === 'function') {
      await Promise.resolve().then(() => runtime.resume()).catch(() => {})
    }

    discoveries = getDiscoveries(runtime)
    await Promise.allSettled(discoveries.map((discovery) => (
      typeof discovery?.refresh === 'function'
        ? Promise.resolve().then(() => discovery.refresh())
        : Promise.resolve()
    )))
  }

  const result = await settleWithin(refresh(), timeoutMs)
  return {
    resumed: typeof runtime.resume === 'function',
    discoveries: discoveries.length,
    timedOut: result.timedOut
  }
}

// iOS stops an app a little while after it leaves the screen, and while it is
// stopped it can take the app's sockets back. The swarm then wakes up with
// nothing to send or hear on: the DHT cannot ask anyone, nobody can reach the
// phone, and resume() did nothing because the swarm was never suspended. So
// after the phone slept, every PeerChat peer showed as offline until PeerSky
// was restarted. A restart here is what PeerSky's own start does to the
// network: the swarms are suspended, which closes their connections and their
// sockets, and resumed on new sockets, which announces and looks up every
// topic again. The store is left alone.
export const DEFAULT_HYPER_NETWORK_RESTART_TIMEOUT_MS = 10000

export async function restartHyperRuntimeNetwork (
  runtime,
  { timeoutMs = DEFAULT_HYPER_NETWORK_RESTART_TIMEOUT_MS } = {}
) {
  // The internet swarm, and the local network's (hyperdht-mdns) when it has one.
  const swarms = [runtime?.swarm, runtime?.localSwarm].filter((swarm, index, all) => (
    swarm &&
    all.indexOf(swarm) === index &&
    typeof swarm.suspend === 'function' &&
    typeof swarm.resume === 'function' &&
    !swarm.destroyed
  ))
  if (swarms.length === 0) return { restarted: 0, timedOut: false }

  // A connection that never says it closed must not hold the rest up: once
  // suspend has begun, resume can follow.
  const limit = Math.max(1, Math.min(Number(timeoutMs) || DEFAULT_HYPER_NETWORK_RESTART_TIMEOUT_MS, 30000))
  const suspended = await settleWithin(Promise.allSettled(swarms.map((swarm) => (
    Promise.resolve().then(() => swarm.suspend())
  ))), limit)
  let restarted = 0
  for (const swarm of swarms) {
    if (swarm.destroyed) continue
    try {
      await swarm.resume()
      restarted++
    } catch (error) {
      // The local network one says so when its address changed or went:
      // followNetworkChange makes it again.
      console.warn('[hyper] Could not resume networking after sleep:', error?.message || error)
    }
  }
  return { restarted, timedOut: suspended.timedOut }
}

/**
 * Calls restart when the runtime's DHT says it slept. dht-rpc ticks every few
 * seconds and calls it waking up when a tick comes much later than due, which
 * is what an app stopped in the background sees when it runs again. It adds no
 * timer of its own. The DHT says it woke again as the restart resumes it, and
 * that one is let go, so a restart never starts another. Returns a function
 * that stops listening.
 */
export function watchHyperRuntimeWake (runtime, restart) {
  const dht = runtime?.swarm?.dht
  if (!dht || typeof dht.on !== 'function' || typeof restart !== 'function') return () => {}
  let running = null
  const onwakeup = () => {
    if (running || runtime.swarm?.destroyed) return
    running = Promise.resolve()
      .then(() => restart())
      .catch((error) => console.warn('[hyper] Could not restart networking after sleep:', error?.message || error))
      .finally(() => { running = null })
  }
  dht.on('wakeup', onwakeup)
  return () => {
    if (typeof dht.off === 'function') dht.off('wakeup', onwakeup)
    else dht.removeListener?.('wakeup', onwakeup)
  }
}

function getDiscoveries (runtime) {
  try {
    const topics = runtime?.swarm?.topics?.()
    return topics ? Array.from(topics).slice(0, 256) : []
  } catch {
    return []
  }
}

function settleWithin (promise, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve({ timedOut: true })
    }, timeoutMs)

    promise.then(() => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ timedOut: false })
    })
  })
}

function normalizeTimeout (timeoutMs) {
  return Number.isSafeInteger(timeoutMs) && timeoutMs > 0
    ? Math.min(timeoutMs, 10000)
    : DEFAULT_HYPER_NETWORK_REFRESH_TIMEOUT_MS
}
