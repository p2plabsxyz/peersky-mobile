export const DEFAULT_HYPER_NETWORK_REFRESH_TIMEOUT_MS = 3000

const refreshes = new WeakMap()
// Swarms a restart is suspending, which nothing else resumes before that ends,
// and swarms it is resuming.
const suspends = new WeakMap()
const resuming = new WeakSet()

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
  const resumes = typeof runtime.resume === 'function' && !suspends.has(runtime.swarm)
  const refresh = async () => {
    if (resumes) {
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
    resumed: resumes,
    discoveries: discoveries.length,
    timedOut: result.timedOut
  }
}

// iOS stops an app a little while after it leaves the screen, and while it is
// stopped it can take the app's sockets back. The swarm then wakes up with
// nothing to send or hear on, and resume() does nothing to a swarm that was
// never suspended. So the network is started over the way PeerSky's own start
// does it: the swarms are suspended, which closes their connections and their
// sockets, and resumed on new sockets, which announces and looks up every
// topic again. The store is left alone.
export const DEFAULT_HYPER_NETWORK_RESTART_TIMEOUT_MS = 10000
export const HYPER_SWARM_SUSPEND_GIVE_UP_MS = 60000

export async function restartHyperRuntimeNetwork (
  runtime,
  {
    timeoutMs = DEFAULT_HYPER_NETWORK_RESTART_TIMEOUT_MS,
    giveUpMs = HYPER_SWARM_SUSPEND_GIVE_UP_MS
  } = {}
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

  // A slow suspend goes on after the restart returns, and its swarm is
  // resumed once it ends.
  const limit = Math.max(1, Math.min(Number(timeoutMs) || DEFAULT_HYPER_NETWORK_RESTART_TIMEOUT_MS, 30000))
  const giveUp = Math.max(limit, Number(giveUpMs) || HYPER_SWARM_SUSPEND_GIVE_UP_MS)
  let restarted = 0
  const restarts = swarms.map((swarm) => restartSwarm(swarm, giveUp).then((resumed) => {
    if (resumed) restarted++
  }))
  const { timedOut } = await settleWithin(Promise.all(restarts), limit)
  return { restarted, timedOut }
}

// hyperswarm takes the DHT down at the end of its suspend, so a swarm resumed
// before that ends stays offline. One whose suspend hangs is resumed after
// giveUpMs, and started over if that suspend ends later.
async function restartSwarm (swarm, giveUpMs) {
  if (swarm.destroyed) return false
  const suspended = suspendSwarm(swarm)
  const { timedOut } = await settleWithin(suspended, giveUpMs)
  if (timedOut) suspended.then(() => restartSwarm(swarm, giveUpMs))
  return resumeSwarm(swarm)
}

// hyperswarm returns at once from a second suspend, so a second restart
// waits for the first one's instead.
function suspendSwarm (swarm) {
  if (!suspends.has(swarm)) {
    suspends.set(swarm, Promise.resolve()
      .then(() => swarm.suspend())
      .catch(() => {})
      .finally(() => suspends.delete(swarm)))
  }
  return suspends.get(swarm)
}

async function resumeSwarm (swarm) {
  if (swarm.destroyed) return false
  resuming.add(swarm)
  try {
    await swarm.resume()
    return true
  } catch (error) {
    // The local network one says so when its address changed or went:
    // followNetworkChange makes it again.
    console.warn('[hyper] Could not resume networking after sleep:', error?.message || error)
    return false
  } finally {
    resuming.delete(swarm)
  }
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
    const swarm = runtime.swarm
    if (running || swarm?.destroyed || suspends.has(swarm) || resuming.has(swarm)) return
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
