// Pinch to zoom a picture in AI Chat's picture view, and move it about while
// it is zoomed (AIFiles.tsx PictureView). The sums alone, apart from the
// gestures, so they can be tested. Points are measured from the middle of
// the room the picture has, and a zoomed picture is scaled about its middle,
// then moved.

/** As far as a pinch zooms in. */
export const MAX_PICTURE_ZOOM = 4
/** What a double tap zooms in to, and a second one back out. */
export const DOUBLE_TAP_ZOOM = 2.5
/** Two taps this close together are a double tap. */
export const DOUBLE_TAP_MS = 300

/** The distance between the first two fingers on the screen, or 0. */
export function fingerDistance (touches) {
  if (!Array.isArray(touches) || touches.length < 2) return 0
  const [a, b] = touches
  const distance = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY)
  return Number.isFinite(distance) ? distance : 0
}

/** The point halfway between the first two fingers, on the screen. */
export function fingersMiddle (touches) {
  if (!Array.isArray(touches) || touches.length < 2) return { x: 0, y: 0 }
  const [a, b] = touches
  return { x: (a.pageX + b.pageX) / 2, y: (a.pageY + b.pageY) / 2 }
}

/** The zoom a pinch gives, from the zoom it started at, kept between 1 and MAX_PICTURE_ZOOM. */
export function pinchZoom (from, startDistance, distance) {
  if (!(startDistance > 0) || !(distance > 0)) return from
  return Math.min(MAX_PICTURE_ZOOM, Math.max(1, from * distance / startDistance))
}

/**
 * The move that keeps the point under the fingers (focus) where it is as the
 * zoom goes from `from` to `to`.
 */
export function zoomAbout (focus, pan, from, to) {
  if (!(from > 0)) return { x: pan.x, y: pan.y }
  const k = to / from
  return { x: focus.x - (focus.x - pan.x) * k, y: focus.y - (focus.y - pan.y) * k }
}

/**
 * A move held to what keeps the picture over its room: a zoomed picture
 * never leaves an empty edge it could fill, and one that fits stays in the
 * middle.
 */
export function heldPan (pan, box, room, zoom) {
  return {
    x: held(pan.x, (box.width * zoom - room.width) / 2),
    y: held(pan.y, (box.height * zoom - room.height) / 2)
  }
}

function held (value, limit) {
  return limit > 0 && Number.isFinite(value) ? Math.min(limit, Math.max(-limit, value)) : 0
}
