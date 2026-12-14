/**
 * Holds deep links until the browser has acted on one. A link can arrive
 * before the browser screen is mounted or while it is being replaced, and a
 * listener inside the browser missed those: an invite opened from Notes
 * brought PeerSky forward and did nothing. A link stays queued until the
 * browser says it loaded it, so one that lands just before the screen goes
 * away is replayed to the screen that replaces it.
 */

// Enough for a burst of taps. Beyond that the oldest is the one nobody is
// waiting on any more.
export const MAX_QUEUED_INCOMING_URLS = 4
// The same link again this soon is the same tap heard twice, not a second
// one. Each link opens a tab of its own, so a repeat would be a second tab.
export const REPEATED_INCOMING_URL_MS = 3000
const MAX_RECENT_INCOMING_URLS = 16

export function createIncomingUrlQueue ({ now = Date.now } = {}) {
  let queued = []
  let deliver = null
  // When each recent link came, oldest first.
  const recent = new Map()

  return {
    /** A link arrived. Delivered now if anyone is listening, held if not. */
    push (url) {
      const value = typeof url === 'string' ? url.trim() : ''
      // Already waiting: a cold start reads the launch URL and hears the same
      // one as an event, and that should open one tab, not two.
      if (!value || queued.includes(value)) return
      const at = now()
      if (at - (recent.get(value) ?? -Infinity) < REPEATED_INCOMING_URL_MS) return
      for (const [key, time] of recent) {
        if (at - time >= REPEATED_INCOMING_URL_MS) recent.delete(key)
      }
      recent.set(value, at)
      if (recent.size > MAX_RECENT_INCOMING_URLS) recent.delete(recent.keys().next().value)
      queued = [...queued, value].slice(-MAX_QUEUED_INCOMING_URLS)
      if (deliver) deliver(value)
    },

    /** The browser dealt with this one, by loading it or by refusing it. */
    settle (url) {
      queued = queued.filter((item) => item !== url)
    },

    /** Replays everything still unhandled, then follows new arrivals. */
    subscribe (next) {
      deliver = next
      for (const url of queued) next(url)
      return () => {
        if (deliver === next) deliver = null
      }
    },

    get pending () {
      return [...queued]
    }
  }
}
