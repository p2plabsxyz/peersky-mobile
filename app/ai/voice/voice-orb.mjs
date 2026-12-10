// Voice mode's circle, as PeerSky Desktop draws it (src/pages/p2p/ai-chat/
// index.html, .vm-orb and the states after it, and voice-mode.js animate):
// the same blue, gradient, glow, size and movement, so the two look alike.
// A state's look comes at once: desktop's 0.4 s fade loses to its theme's
// own transition rule, so it never fades there either.
// Desktop mixes its colors in CSS (color-mix); React Native has no
// color-mix, so the same mixes are worked out here, from desktop's accent.
// No React Native here, so tests run it as it is.

// Desktop's accent in its dark and light themes (themes.css,
// --browser-theme-primary-highlight).
export const ORB_ACCENT = '#3b82f6'
// The speaking gradient's violet (color-mix(accent 80%, #7c5cff)).
const VIOLET = '#7c5cff'

// Each frame the circle moves this share of the way to how loud it is.
export const ORB_LEVEL_EASE = 0.35
// scale(1 + level * 0.22)
export const ORB_SCALE_LEVEL = 0.22
// box-shadow: 0 0 (18px + level * 70px), or 30px with Reduce Motion.
export const ORB_GLOW_BASE = 18
export const ORB_GLOW_LEVEL = Object.freeze({ moving: 70, still: 30 })

function rgb (hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** color-mix(in srgb, a share%, b): share of a, the rest b. */
export function mix (a, b, share) {
  const x = rgb(a)
  const y = rgb(b)
  return x.map((v, i) => Math.round(v * share + y[i] * (1 - share)))
}

/** CSS filter: grayscale(amount), on one color. */
export function grayscale ([r, g, b], amount) {
  const k = 1 - amount
  return [
    (0.2126 + 0.7874 * k) * r + (0.7152 - 0.7152 * k) * g + (0.0722 - 0.0722 * k) * b,
    (0.2126 - 0.2126 * k) * r + (0.7152 + 0.2848 * k) * g + (0.0722 - 0.0722 * k) * b,
    (0.2126 - 0.2126 * k) * r + (0.7152 - 0.7152 * k) * g + (0.0722 + 0.9278 * k) * b
  ].map((v) => Math.round(Math.max(0, Math.min(255, v))))
}

const css = ([r, g, b], alpha = 1) => alpha === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`

function gradient (stops, gray = 0) {
  const [a, b, c] = stops.map((stop) => gray ? grayscale(stop, gray) : stop)
  return `radial-gradient(circle at 35% 30%, ${css(a)}, ${css(b)} 60%, ${css(c)})`
}

// radial-gradient(circle at 35% 30%, mix(accent 55%, #fff), accent 60%, mix(accent 70%, #000))
const LISTEN = [mix(ORB_ACCENT, '#ffffff', 0.55), rgb(ORB_ACCENT), mix(ORB_ACCENT, '#000000', 0.7)]
// radial-gradient(circle at 35% 30%, mix(accent 35%, #fff), mix(accent 80%, #7c5cff) 60%, mix(accent 60%, #000))
const SPEAK = [mix(ORB_ACCENT, '#ffffff', 0.35), mix(ORB_ACCENT, VIOLET, 0.8), mix(ORB_ACCENT, '#000000', 0.6)]

export const ORB_GRADIENT = Object.freeze({
  listen: gradient(LISTEN),
  speak: gradient(SPEAK),
  // Muted, starting and setup: grayscale(0.6) over the whole circle.
  quiet: gradient(LISTEN, 0.6)
})

// color-mix(accent 45%, transparent), and 35% with Reduce Motion.
export const ORB_GLOW = Object.freeze({
  moving: css(rgb(ORB_ACCENT), 0.45),
  still: css(rgb(ORB_ACCENT), 0.35),
  quiet: css(grayscale(rgb(ORB_ACCENT), 0.6), 0.45)
})

// The core: 40% of the circle in mix(#fff 35%, transparent), blurred 8px.
// React Native on iOS draws no blur, so it is the blurred circle itself: a
// disc of radius 33.6 seen through a Gaussian of sigma 8, as the share of
// white at each distance (alpha 0.35 * Phi((33.6 - d) / 8)), over a circle
// of radius 58 where it has faded out.
export const ORB_CORE = 'radial-gradient(circle closest-side, rgba(255, 255, 255, 0.35), rgba(255, 255, 255, 0.342) 30%, rgba(255, 255, 255, 0.294) 44%, rgba(255, 255, 255, 0.242) 51%, rgba(255, 255, 255, 0.175) 58%, rgba(255, 255, 255, 0.108) 65%, rgba(255, 255, 255, 0.056) 72%, rgba(255, 255, 255, 0.008) 86%, rgba(255, 255, 255, 0) 100%)'

/**
 * How the circle looks in a state: its gradient, glow color, opacity,
 * whether it breathes, and whether it keeps still (Reduce Motion).
 * downloading: voice mode is getting its models.
 */
export function orbLook (state, { downloading = false, reduceMotion = false } = {}) {
  const still = reduceMotion === true
  if (downloading) return { gradient: ORB_GRADIENT.listen, glow: still ? ORB_GLOW.still : ORB_GLOW.moving, opacity: 0.6, breathe: !still, still }
  if (state === 'muted' || state === 'setup' || state === 'error' || state === 'starting') {
    return { gradient: ORB_GRADIENT.quiet, glow: ORB_GLOW.quiet, opacity: 0.45, breathe: false, still }
  }
  if (state === 'thinking') return { gradient: ORB_GRADIENT.listen, glow: still ? ORB_GLOW.still : ORB_GLOW.moving, opacity: 0.8, breathe: !still, still }
  if (state === 'speaking') return { gradient: ORB_GRADIENT.speak, glow: still ? ORB_GLOW.still : ORB_GLOW.moving, opacity: 1, breathe: false, still }
  return { gradient: ORB_GRADIENT.listen, glow: still ? ORB_GLOW.still : ORB_GLOW.moving, opacity: 1, breathe: false, still }
}
