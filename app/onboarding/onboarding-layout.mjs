/**
 * Where the first-run arrows go (OnboardingArrows.tsx): a lit hole around
 * each control, its label in free space near it, and an arrow from the label
 * to the control. Plain geometry in the overlay's own points, so it can be
 * checked without a phone.
 *
 * Nothing covers what an arrow points at: no label sits on any control, and
 * no arrow runs over another lit control or another label. Each label is
 * tried in many places near its control (below or above it, at different
 * distances, to either side) with a few curves, and the nearest places that
 * break none of these rules are weighed together, so one label's best place
 * does not leave another nowhere to go. A control whose label fits nowhere
 * gets no arrow, rather than one drawn over something else.
 */

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ width: number, height: number }} Size
 * @typedef {Rect & { id: string, radius: number }} Spot
 * @typedef {{ id: string, label: Rect & { size: number }, arrow: { line: string, head: string } }} Mark
 * @typedef {{ id: string, rect: Rect, spots?: Rect[], labels: Size[] }} Target
 * @typedef {{ left: number, top: number, right: number, bottom: number }} Bounds
 */

// Room around a control inside its lit hole.
export const SPOT_PAD = 4
// How far a label keeps from the edges of the space it may use.
const MARGIN = 12
// Labels keep this far apart, and this far from any control.
const LABEL_GAP = 8
const CLEAR = 3
// An arrow stops this short of the hole it points into.
const ARROW_CLEAR = 4
const MIN_ARROW = 20
// How far beside the point it hooks round to a label starts.
const HOOK = 18
// Distances from a control to its label, nearest first.
const GAPS = [4, 8, 14, 22, 32, 44, 58, 74, 92, 112, 134, 158, 184, 212, 242, 274, 310]
// How far a curve bows from a straight line, as a share of its length, in
// the order tried. The nearly straight ones are for threading between two
// controls.
const BOWS = [0.14, -0.14, 0.3, -0.3, 0.5, -0.5, 0.04, -0.04]
const SAMPLES = 16
// The places weighed for each label size, and the arrows kept for each.
const MAX_PLACES = 80
const MAX_ARROWS = 3
const BEAM = 16
const BRANCH = 8
export const HEAD_LENGTH = 10
const HEAD_ANGLE = Math.PI / 6.5

/**
 * targets: [{ id, rect, spots, labels }] in the order they matter. rect is
 * the whole control, which no label may cover. spots, if given, are the
 * parts of it to light (a row of app icons); otherwise the control itself
 * is lit. labels are the label's measured sizes ([{ width, height }]),
 * widest first: the same words wrapped narrower, for a tight spot.
 * bounds: the part of the overlay that is drawn on ({ left, top, right,
 * bottom }), clear of the notch, the home indicator and any keyboard. area,
 * if given, is the screen the arrows are about ({ x, y, width, height }):
 * labels stay inside it, off the browser's own bars, while arrows may leave
 * it to reach them. avoid: other controls no label may sit on, though an
 * arrow may pass over them.
 *
 * Returns { spots, marks }: spots are the lit holes ({ id, x, y, width,
 * height, radius }); marks are { id, label: { x, y, width, height, size },
 * arrow: { line, head } } with SVG path data, in the order given, for the
 * controls that got a label. size is which of the label's sizes it took.
 *
 * @param {{ targets: Target[], bounds: Bounds, area?: Rect | null, avoid?: Rect[] }} options
 * @returns {{ spots: Spot[], marks: Mark[] }}
 */
export function layoutOnboarding ({ targets, bounds, area = null, avoid = [] }) {
  if (!isBounds(bounds)) return { spots: [], marks: [] }
  const room = isRect(area)
    ? {
        left: Math.max(bounds.left, area.x),
        top: Math.max(bounds.top, area.y),
        right: Math.min(bounds.right, area.x + area.width),
        bottom: Math.min(bounds.bottom, area.y + area.height)
      }
    : bounds
  if (!isBounds(room)) return { spots: [], marks: [] }
  const items = targets
    .filter((target) => isRect(target?.rect) && Array.isArray(target.labels) && target.labels.some(isSize))
    .map((target, index) => {
      const parts = Array.isArray(target.spots) && target.spots.some(isRect) ? target.spots.filter(isRect) : [target.rect]
      return { id: target.id, index, rect: target.rect, labels: target.labels, spots: parts.map(spotFor), options: [] }
    })
  // Each label's places that no control rules out. Where the other labels
  // go is weighed below.
  const blocked = [...items.map((item) => item.rect), ...avoid.filter(isRect)]
  for (const item of items) item.options = candidates(item, items, { bounds, room, blocked })

  const byRoom = [...items].sort((a, b) => a.options.length - b.options.length || a.index - b.index)
  let best = search(byRoom)
  if (best.marks.length < items.length) {
    const other = search(items)
    if (other.marks.length > best.marks.length) best = other
  }

  const shown = items.filter((item) => best.marks.some((mark) => mark.item === item))
  return {
    spots: shown.flatMap((item) => item.spots.map((spot) => ({ id: item.id, ...spot }))),
    marks: shown.map((item) => {
      const mark = best.marks.find((entry) => entry.item === item)
      return { id: item.id, label: mark.label, arrow: { line: mark.arrow.line, head: mark.arrow.head } }
    })
  }
}

// A few of the cheapest ways to place the labels so far are kept as each
// label goes down, preferring those that leave the labels still to come
// somewhere to go.
function search (order) {
  let beam = [{ marks: [], cost: 0, open: 0 }]
  order.forEach((item, step) => {
    const rest = order.slice(step + 1)
    const next = []
    for (const state of beam) {
      const taken = []
      for (const option of item.options) {
        if (taken.length >= BRANCH) break
        // Places a step apart are much the same place: a few that differ.
        if (taken.some((other) => Math.abs(other.x - option.label.x) < 24 && Math.abs(other.y - option.label.y) < 18)) continue
        const arrow = fit(option, state.marks)
        if (!arrow) continue
        taken.push(option.label)
        const marks = [...state.marks, { item, label: option.label, arrow }]
        next.push({ marks, cost: state.cost + arrow.cost, open: stillOpen(rest, marks) })
      }
      // Leaving this one out, which only wins when nothing else fits.
      next.push({ marks: state.marks, cost: state.cost, open: stillOpen(rest, state.marks) })
    }
    next.sort((a, b) => (b.marks.length + b.open) - (a.marks.length + a.open) || a.cost - b.cost)
    beam = next.slice(0, BEAM)
  })
  return beam[0]
}

// How many of the labels still to come have somewhere left to go.
function stillOpen (rest, marks) {
  let open = 0
  for (const other of rest) {
    if (other.options.some((place) => fit(place, marks))) open++
  }
  return open
}

function labelFree (label, marks) {
  for (const mark of marks) {
    if (overlaps(label, mark.label, LABEL_GAP)) return false
    if (overlaps(label, mark.arrow.box, 3) && mark.arrow.points.some((point) => inside(point, label, 3))) return false
  }
  return true
}

// The first of a place's arrows still free once the other labels and arrows
// are down, or null when the place is taken.
function fit (option, marks) {
  if (!labelFree(option.label, marks)) return null
  return option.arrows.find((arrow) => marks.every((mark) => apart(arrow, mark))) || null
}

function apart (arrow, mark) {
  if (overlaps(arrow.box, mark.label, 3) && arrow.points.some((point) => inside(point, mark.label, 3))) return false
  if (!overlaps(arrow.box, mark.arrow.box, 9)) return true
  for (const point of arrow.points) {
    for (const other of mark.arrow.points) {
      const dx = other.x - point.x
      const dy = other.y - point.y
      if (dx * dx + dy * dy < 81) return false
    }
  }
  return true
}

/**
 * The lit hole around a control: round for a small button, a pill for a
 * bar, and a rounded tile for anything taller.
 */
export function spotFor (rect) {
  const spot = {
    x: rect.x - SPOT_PAD,
    y: rect.y - SPOT_PAD,
    width: rect.width + SPOT_PAD * 2,
    height: rect.height + SPOT_PAD * 2,
    radius: 0
  }
  const small = Math.max(rect.width, rect.height) <= 48
  spot.radius = small
    ? Math.min(spot.width, spot.height) / 2
    : spot.height <= 64 && spot.width > spot.height * 1.5 ? spot.height / 2 : 18
  return spot
}

/** The smallest rectangle around all of these, or null for none. */
export function unionRect (rects) {
  const real = rects.filter((rect) => isRect(rect) && rect.width > 0 && rect.height > 0)
  if (real.length === 0) return null
  const x = Math.min(...real.map((rect) => rect.x))
  const y = Math.min(...real.map((rect) => rect.y))
  const right = Math.max(...real.map((rect) => rect.x + rect.width))
  const bottom = Math.max(...real.map((rect) => rect.y + rect.height))
  return { x, y, width: right - x, height: bottom - y }
}

/**
 * Whether a control is on screen to point at: a real size, inside the
 * overlay, and inside what clips it (a scroll view), if anything does.
 *
 * @param {Rect} rect
 * @param {Rect} frame
 * @param {Rect | null} [clip]
 */
export function isOnScreen (rect, frame, clip = null) {
  if (!isRect(rect) || rect.width < 1 || rect.height < 1) return false
  const within = (outer) => rect.x >= outer.x - 1 && rect.y >= outer.y - 1 &&
    rect.x + rect.width <= outer.x + outer.width + 1 && rect.y + rect.height <= outer.y + outer.height + 1
  if (!isRect(frame) || !within(frame)) return false
  return clip ? isRect(clip) && within(clip) : true
}

// Each place a label could go, cheapest first, with the arrows that could
// run from it.
function candidates (item, items, space) {
  const out = []
  item.labels.forEach((label, size) => {
    if (!isSize(label)) return
    for (const place of placesFor(item, items, space, label)) {
      place.label.size = size
      place.cost += size * 10
      for (const arrow of place.arrows) arrow.cost += size * 10
      out.push(place)
    }
  })
  return out.sort((a, b) => a.cost - b.cost)
}

function placesFor (item, items, { bounds, room, blocked }, label) {
  const left = room.left + MARGIN
  const right = room.right - MARGIN
  if (right - left < label.width) return []
  const otherSpots = items.filter((other) => other !== item).flatMap((other) => other.spots)
  const whole = unionRect(item.spots) || item.rect
  const upper = whole.y + whole.height / 2 < (room.top + room.bottom) / 2
  const sides = upper ? ['below', 'above'] : ['above', 'below']

  // Every box first, by how near it is: arrows are only worked out for the
  // nearest that are free.
  const boxes = []
  sides.forEach((side, sideRank) => {
    // The near edge of the whole control: a label beyond it clears every
    // lit part.
    const near = side === 'below'
      ? Math.max(item.rect.y + item.rect.height, whole.y + whole.height)
      : Math.min(item.rect.y, whole.y)
    for (const gap of GAPS) {
      const y = side === 'below' ? near + gap : near - gap - label.height
      if (y < room.top + 2 || y + label.height > room.bottom - 2) continue
      item.spots.forEach((spot, spotRank) => {
        const endY = side === 'below' ? spot.y + spot.height + ARROW_CLEAR : spot.y - ARROW_CLEAR
        const inset = Math.min(spot.width * 0.2, 56)
        const anchors = spot.width > 140
          ? [spot.x + spot.width / 2, spot.x + inset, spot.x + spot.width - inset]
          : [spot.x + spot.width / 2]
        anchors.forEach((ax, anchorRank) => {
          const xs = new Set([
            ax - label.width / 2,
            ax + HOOK,
            ax - HOOK - label.width,
            left,
            right - label.width
          ].map((x) => Math.round(clamp(x, left, right - label.width))))
          for (const x of xs) {
            const box = { x, y, width: label.width, height: label.height, size: 0 }
            if (blocked.some((rect) => overlaps(box, rect, CLEAR + SPOT_PAD))) continue
            const offset = Math.abs(x + label.width / 2 - ax)
            boxes.push({
              box,
              side,
              spot,
              end: { x: ax, y: endY },
              // A little room for the arrow where there is room for it.
              cost: sideRank * 60 + gap * 0.8 + Math.max(0, 14 - gap) * 1.5 + offset * 0.12 + anchorRank * 4 + spotRank * 3
            })
          }
        })
      })
    }
  })
  boxes.sort((a, b) => a.cost - b.cost)

  const places = []
  for (const { box, side, end, cost } of boxes) {
    if (places.length >= MAX_PLACES) break
    // Places a few points apart are the same place.
    if (places.some((place) => Math.abs(place.label.x - box.x) < 6 && Math.abs(place.label.y - box.y) < 6)) continue
    const found = []
    for (const arrow of arrows(box, end, side)) {
      if (!arrowClear(arrow.points, { box, own: item.spots, otherSpots, bounds })) continue
      arrow.cost += cost
      found.push(arrow)
      if (found.length >= MAX_ARROWS) break
    }
    if (found.length === 0) continue
    found.sort((a, b) => a.cost - b.cost)
    places.push({ label: box, cost: found[0].cost, arrows: found })
  }
  return places
}

// The ways an arrow can run from a label to the point it ends at, the
// likeliest first, made one at a time as they are asked for.
function * arrows (box, end, side) {
  const nearY = side === 'below' ? box.y - ARROW_CLEAR : box.y + box.height + ARROW_CLEAR
  const midY = box.y + box.height / 2
  const reach = 14
  if (end.x >= box.x + reach && end.x <= box.x + box.width - reach) {
    // Straight out of the label's near edge, bowed a little like a hand
    // drawn one.
    const start = { x: end.x, y: nearY }
    if (Math.abs(end.y - start.y) < MIN_ARROW) return
    for (const bow of BOWS) yield curve(start, end, bow, Math.abs(bow - 0.14) * 30)
  } else {
    // Out of the label's side and round to the control: a hook.
    const before = end.x < box.x
    const start = { x: before ? box.x - ARROW_CLEAR : box.x + box.width + ARROW_CLEAR, y: midY }
    if (Math.abs(end.x - start.x) + Math.abs(end.y - start.y) >= MIN_ARROW) yield hook(start, end)
    // Or out of the label's near edge, at its end nearest the control.
    const corner = { x: before ? box.x + reach : box.x + box.width - reach, y: nearY }
    if (Math.hypot(end.x - corner.x, end.y - corner.y) < MIN_ARROW) return
    for (const bow of BOWS) yield curve(corner, end, bow, 8 + Math.abs(bow - 0.14) * 30)
  }
}

function curve (start, end, bow, cost) {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const control = {
    x: (start.x + end.x) / 2 - dy * bow,
    y: (start.y + end.y) / 2 + dx * bow
  }
  return shape(start, control, end, cost)
}

function hook (start, end) {
  return shape(start, { x: end.x, y: start.y }, end, 0)
}

function shape (start, control, end, cost) {
  const points = []
  for (let i = 1; i < SAMPLES; i++) points.push(quad(start, control, end, i / SAMPLES))
  let tx = end.x - control.x
  let ty = end.y - control.y
  if (Math.hypot(tx, ty) < 1) {
    tx = end.x - start.x
    ty = end.y - start.y
  }
  const angle = Math.atan2(ty, tx)
  const wing = (turn) => ({
    x: end.x - HEAD_LENGTH * Math.cos(angle + turn),
    y: end.y - HEAD_LENGTH * Math.sin(angle + turn)
  })
  const a = wing(HEAD_ANGLE)
  const b = wing(-HEAD_ANGLE)
  points.push(a, b)
  return {
    line: `M${n(start.x)} ${n(start.y)}Q${n(control.x)} ${n(control.y)} ${n(end.x)} ${n(end.y)}`,
    head: `M${n(a.x)} ${n(a.y)}L${n(end.x)} ${n(end.y)}L${n(b.x)} ${n(b.y)}`,
    points,
    box: boxOf(points),
    cost: cost + Math.hypot(end.x - start.x, end.y - start.y) * 0.05
  }
}

function arrowClear (points, { box, own, otherSpots, bounds }) {
  for (const point of points) {
    if (point.x < bounds.left + 2 || point.x > bounds.right - 2) return false
    if (point.y < bounds.top || point.y > bounds.bottom) return false
    if (inside(point, box, -1)) return false
    if (own.some((spot) => inside(point, spot, -1))) return false
    if (otherSpots.some((spot) => inside(point, spot, 2))) return false
  }
  return true
}

function boxOf (points) {
  let x = Infinity
  let y = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const point of points) {
    if (point.x < x) x = point.x
    if (point.y < y) y = point.y
    if (point.x > right) right = point.x
    if (point.y > bottom) bottom = point.y
  }
  return { x, y, width: right - x, height: bottom - y }
}

function quad (a, c, b, t) {
  const u = 1 - t
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y }
}

function overlaps (a, b, gap) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap && a.y + a.height + gap > b.y
}

function inside (point, rect, grow) {
  return point.x > rect.x - grow && point.x < rect.x + rect.width + grow &&
    point.y > rect.y - grow && point.y < rect.y + rect.height + grow
}

function clamp (value, low, high) {
  return Math.min(Math.max(value, low), high)
}

function n (value) {
  return Math.round(value * 10) / 10
}

function isRect (rect) {
  return Boolean(rect) && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
}

function isSize (size) {
  return Boolean(size) && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0
}

function isBounds (bounds) {
  return Boolean(bounds) && [bounds.left, bounds.top, bounds.right, bounds.bottom].every(Number.isFinite) &&
    bounds.right > bounds.left && bounds.bottom > bounds.top
}
