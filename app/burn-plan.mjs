// When things happen as the tabs burn (app/BurnAnimation.tsx), kept apart
// from the drawing so tests can check that the fire is on the screen, and up,
// before the tabs go.

// How long the fire takes to come up the screen. It keeps that speed on up and
// off the top.
export const RISE_MS = 650
// How far up the fire is when the tabs burn: the screen is all but covered, so
// they go under it rather than in view.
export const BURN_AT = 0.85
// Where the fire's body starts once it is up, as a share of the screen.
export const FIRE_TOP = 0.3
// Below the fire's body, embers fading to nothing, so the screen comes back
// from the bottom up as the fire leaves rather than under a hard edge.
export const TAIL = 220

// With Reduce Motion nothing moves: the fire fades in where it stands, the
// tabs burn under it, and it fades out. It used to burn at once with nothing
// on the screen, so a phone with Reduce Motion on showed no fire at all.
export const STILL_IN_MS = 200
export const STILL_HOLD_MS = 550
export const STILL_OUT_MS = 350
// A beat after the fade in is done, so the tabs never show through as they go.
const STILL_BURN_MS = STILL_IN_MS + 50

// The longest the fire waits to be laid out on the screen before it starts
// anyway: the tabs only burn under it, so it must never wait for good.
export const PLACE_WAIT_MS = 1000

/** Where the fire sits on a screen this tall, in points. */
export function burnGeometry (height) {
  const fireTop = Math.round(height * FIRE_TOP)
  const bodyHeight = height - fireTop + TAIL
  // How far the fire goes to be off the top, all of it, tail included.
  const leave = -(fireTop + bodyHeight)
  return { fireTop, bodyHeight, leave }
}

/**
 * @typedef {{ still: true, fadeIn: number, hold: number, fadeOut: number, burnAt: number, total: number }} StillBurn
 * @typedef {{ still: false, riseShare: number, birdAt: number, shakeAt: number, burnAt: number, total: number }} RisingBurn
 */

/**
 * The burn's timeline, in ms from its start. Without Reduce Motion the fire
 * comes up the screen and goes on up and off the top, as one animation at one
 * speed: `travel` runs from 0 (below the screen) to 1 (covering it) to 2 (gone
 * off the top) over `total`. With it, the fire stands still at 1 and fades.
 * `burnAt` is when the tabs go, always with the fire over them.
 *
 * @param {{ height: number, reduceMotion?: boolean }} options
 * @returns {StillBurn | RisingBurn}
 */
export function burnPlan ({ height, reduceMotion = false }) {
  if (reduceMotion) {
    return {
      still: true,
      fadeIn: STILL_IN_MS,
      hold: STILL_HOLD_MS,
      fadeOut: STILL_OUT_MS,
      burnAt: STILL_BURN_MS,
      total: STILL_IN_MS + STILL_HOLD_MS + STILL_OUT_MS
    }
  }
  const { leave } = burnGeometry(height)
  // The two legs of the trip, up the screen and off the top, in points.
  const riseShare = height / (height - leave)
  const total = RISE_MS / riseShare
  return {
    still: false,
    riseShare,
    birdAt: RISE_MS * 0.35,
    shakeAt: RISE_MS * 0.45,
    burnAt: RISE_MS * BURN_AT,
    total
  }
}

/**
 * The easing of the fire's one animation, from 0 to 2: up the screen, then
 * off the top, at the same speed. It used to slow to a stop, wait, and set off
 * again, and the wait grew with the burn itself.
 *
 * @param {number} riseShare
 */
export function steadyEasing (riseShare) {
  /** @param {number} time */
  const ease = (time) => time <= riseShare
    ? time / riseShare / 2
    : 0.5 + (time - riseShare) / (1 - riseShare) / 2
  return ease
}

/** How far the fire has come at a time: 0 below the screen, 1 covering it, 2 off the top. */
export function burnTravelAt (plan, ms) {
  if (plan.still) return 1
  const time = Math.min(Math.max(ms / plan.total, 0), 1)
  return 2 * steadyEasing(plan.riseShare)(time)
}

/** How much of the fire shows at a time, from 0 to 1. */
export function burnOpacityAt (plan, ms) {
  if (!plan.still) return ms < 0 || ms > plan.total ? 0 : 1
  if (ms <= 0 || ms >= plan.total) return 0
  if (ms < plan.fadeIn) return ms / plan.fadeIn
  const fadeOutAt = plan.fadeIn + plan.hold
  if (ms <= fadeOutAt) return 1
  return 1 - (ms - fadeOutAt) / plan.fadeOut
}
