// When things happen as the tabs burn (app/BurnAnimation.tsx), kept apart
// from the drawing so tests can check that the fire is on the screen, and up,
// before the tabs go, and stays until they have gone.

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

// When nothing may move, the fire fades in where it stands, the tabs burn
// under it, and it fades out.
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
 * How the fire moves. 'full': up the screen and on up and off the top, its
 * flames flickering, sparks rising and the bird bouncing in. 'calm', Reduce
 * Motion on iOS: the same one steady move up and off, and nothing else moves,
 * as iOS itself still slides sheets up then and drops bounces and zooms.
 * 'still', Remove animations on Android, which turns every animation off: it
 * fades in where it stands and fades out. Reduce Motion used to give the still
 * fire on iOS too, so an iPhone with it on never saw the fire go up.
 *
 * @param {{ reduceMotion: boolean, platform: string }} options
 * @returns {'full' | 'calm' | 'still'}
 */
export function burnMotion ({ reduceMotion, platform }) {
  if (!reduceMotion) return 'full'
  return platform === 'android' ? 'still' : 'calm'
}

/**
 * @typedef {{ motion: 'full' | 'calm' | 'still', come: number, goAt: number, go: number, burnAt: number, birdAt: number, shakeAt: number }} BurnPlan
 */

/**
 * The burn's timeline, in ms from its start. The fire comes over `come` (up
 * the screen, or faded in), the tabs burn at `burnAt` under it, and it goes
 * over `go` (on up and off the top, at the speed it came up, or faded out)
 * from `goAt`, or later: never before the burn is on the screen. On a busy
 * phone the fire waits over the screen until then. It used to go on its own
 * clock and showed the old tabs again for as long as the burn took to land.
 *
 * @param {{ height: number, motion?: 'full' | 'calm' | 'still' }} options
 * @returns {BurnPlan}
 */
export function burnPlan ({ height, motion = 'full' }) {
  if (motion === 'still') {
    return { motion, come: STILL_IN_MS, goAt: STILL_IN_MS + STILL_HOLD_MS, go: STILL_OUT_MS, burnAt: STILL_BURN_MS, birdAt: 0, shakeAt: STILL_BURN_MS }
  }
  const { leave } = burnGeometry(height)
  return {
    motion,
    come: RISE_MS,
    goAt: RISE_MS,
    go: Math.round(RISE_MS * -leave / height),
    burnAt: RISE_MS * BURN_AT,
    birdAt: RISE_MS * 0.35,
    shakeAt: RISE_MS * 0.45
  }
}

/**
 * The easing of a `wait + go` ms animation that waits `wait` ms and then runs
 * straight. Started as soon as the burn is on the screen, the fire's going
 * picks up where its coming ends, on the native side, with no stop between.
 *
 * @param {number} wait
 * @param {number} go
 */
export function startAfter (wait, go) {
  const share = wait / (wait + go)
  /** @param {number} time */
  const ease = (time) => time <= share ? 0 : (time - share) / (1 - share)
  return ease
}

const clamp = (value) => Math.min(Math.max(value, 0), 1)

// When the fire sets off going, with the burn on the screen at `landedAt`.
const goStart = (plan, landedAt) => Math.max(plan.goAt, landedAt)

/**
 * How far the fire has come at a time: 0 below the screen, 1 covering it, 2
 * off the top. `landedAt` is when the burn was on the screen.
 *
 * @param {BurnPlan} plan
 * @param {number} ms
 */
export function burnTravelAt (plan, ms, landedAt = plan.burnAt) {
  if (plan.motion === 'still') return 1
  return clamp(ms / plan.come) + clamp((ms - goStart(plan, landedAt)) / plan.go)
}

/**
 * How much of the fire shows at a time, from 0 to 1.
 *
 * @param {BurnPlan} plan
 * @param {number} ms
 */
export function burnOpacityAt (plan, ms, landedAt = plan.burnAt) {
  const end = goStart(plan, landedAt) + plan.go
  if (ms <= 0 || ms >= end) return 0
  if (plan.motion !== 'still') return 1
  if (ms < plan.come) return ms / plan.come
  return 1 - clamp((ms - goStart(plan, landedAt)) / plan.go)
}
