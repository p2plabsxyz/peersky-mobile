import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Easing,
  I18nManager,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Defs, Mask, Path, Rect as SvgRect } from 'react-native-svg'

import { t, tKey } from '../i18n/i18n.mjs'
import { isOnScreen, layoutOnboarding } from './onboarding-layout.mjs'

type Rect = { x: number, y: number, width: number, height: number }
type Size = { width: number, height: number }
type Measurable = { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => void }

export type OnboardingSpec = {
  requires: string[]
  avoid: string[]
  area?: string
  marks: Array<{ id: string, label: string, parts?: string, clipped?: boolean }>
}

/**
 * The controls the arrows can point at, as each one registers itself with
 * useOnboardingTarget. Several views under one name are one control (an
 * app's icon and its name).
 */
export class OnboardingTargets {
  nodes = new Map<string, Set<Measurable>>()
  listeners = new Set<() => void>()

  add (id: string, node: Measurable) {
    const set = this.nodes.get(id) || new Set()
    set.add(node)
    this.nodes.set(id, set)
    this.changed()
  }

  remove (id: string, node: Measurable) {
    const set = this.nodes.get(id)
    if (!set?.delete(node)) return
    if (set.size === 0) this.nodes.delete(id)
    this.changed()
  }

  ids (prefix: string) {
    return [...this.nodes.keys()].filter((id) => id.startsWith(prefix))
  }

  /**
   * A ref for a view outside a hook (one of a list): the same function each
   * time for the same id and slot, so React does not unset and set it again
   * on every render.
   */
  ref (id: string, slot = '') {
    const key = `${id}\n${slot}`
    let callback = this.refs.get(key)
    if (!callback) {
      let current: Measurable | null = null
      callback = (node: Measurable | null) => {
        if (current) this.remove(id, current)
        current = node
        if (node) this.add(id, node)
      }
      this.refs.set(key, callback)
    }
    return callback
  }

  private refs = new Map<string, (node: Measurable | null) => void>()

  subscribe (listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private changed () {
    for (const listener of this.listeners) listener()
  }
}

const TargetsContext = createContext<OnboardingTargets | null>(null)
export const OnboardingTargetsProvider = TargetsContext.Provider

/**
 * A ref for a control an arrow may point at. Null for one that is not
 * itself (the burn button's place holding another button).
 */
export function useOnboardingTarget (id: string | null) {
  const targets = useContext(TargetsContext)
  const nodeRef = useRef<Measurable | null>(null)
  return useCallback((node: Measurable | null) => {
    if (!targets || !id) return
    if (nodeRef.current) targets.remove(id, nodeRef.current)
    nodeRef.current = node
    if (node) targets.add(id, node)
  }, [targets, id])
}

// Labels are measured at two widths: one line where there is room, and a
// narrower, taller one for a tight spot.
const WIDE = 0
const NARROW = 1
// Big text still grows, only not past the point where no label fits.
const MAX_FONT_SCALE = 1.6
// How often the controls are measured again: often while the arrows are
// up, so they follow anything that moves, and now and then while they wait
// for their screen (a chat with no model yet).
const MEASURE_MS = 350
const WAIT_MEASURE_MS = 1500
const LABEL_PAD_X = 13
const LABEL_PAD_Y = 6
const SHOW_DELAY_MS = 300

/**
 * The first-run arrows over one screen: the screen dimmed, the controls it
 * names lit, and an arrow from each label to its control. Every position
 * comes from measuring the real controls, again and again while it is up,
 * so it follows a turn of the phone, the keyboard and anything that moves.
 * A tap anywhere, the back button, or a screen reader's activate or escape
 * puts it away, and onDismiss is told. It never holds a screen reader's
 * focus: everything else stays reachable.
 */
export function OnboardingArrows ({
  spec,
  isDark,
  onDismiss
}: {
  spec: OnboardingSpec
  isDark: boolean
  onDismiss: () => void
}) {
  const targets = useContext(TargetsContext)
  const { fontScale, width: windowWidth } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const rootRef = useRef<View>(null)
  const coverRef = useRef<View>(null)
  const originRef = useRef<Rect | null>(null)
  const [frames, setFrames] = useState<Record<string, Rect> | null>(null)
  const [sizes, setSizes] = useState<Record<string, Size>>({})
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null)
  const [settled, setSettled] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const fade = useRef(new Animated.Value(0)).current
  const reduceMotionRef = useRef(false)
  const dismissedRef = useRef(false)

  const wide = Math.round(Math.min(360, Math.max(180, windowWidth * 0.8)))
  const narrow = Math.round(Math.min(200, windowWidth * 0.52))

  const [shown, setShown] = useState(false)

  const measureAll = useCallback(async () => {
    const root = rootRef.current as unknown as Measurable | null
    if (!root || !targets) return
    const origin = await measure(root)
    if (!origin) return
    originRef.current = origin
    const ids = new Set<string>([...spec.requires, ...spec.avoid, ...spec.marks.map((mark) => mark.id)])
    if (spec.area) ids.add(spec.area)
    for (const mark of spec.marks) {
      if (mark.parts) for (const id of targets.ids(mark.parts)) ids.add(id)
    }
    const next: Record<string, Rect> = { '': { x: 0, y: 0, width: origin.width, height: origin.height } }
    await Promise.all([...ids].map(async (id) => {
      const nodes = [...(targets.nodes.get(id) || [])]
      const rects = (await Promise.all(nodes.map(measure))).filter((rect): rect is Rect => rect !== null)
      if (rects.length === 0) return
      const x = Math.min(...rects.map((rect) => rect.x))
      const y = Math.min(...rects.map((rect) => rect.y))
      const right = Math.max(...rects.map((rect) => rect.x + rect.width))
      const bottom = Math.max(...rects.map((rect) => rect.y + rect.height))
      next[id] = { x: x - origin.x, y: y - origin.y, width: right - x, height: bottom - y }
    }))
    setFrames((current) => sameFrames(current, next) ? current : next)
  }, [spec, targets])

  useEffect(() => {
    let active = true
    const run = () => { if (active) void measureAll() }
    run()
    const timer = setInterval(run, shown ? MEASURE_MS : WAIT_MEASURE_MS)
    const unsubscribe = targets?.subscribe(run)
    const keyboardShown = Keyboard.addListener('keyboardDidShow', (event) => {
      const origin = originRef.current
      setKeyboardTop(event.endCoordinates.screenY - (origin?.y || 0))
      run()
    })
    const keyboardHidden = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardTop(null)
      run()
    })
    return () => {
      active = false
      clearInterval(timer)
      unsubscribe?.()
      keyboardShown.remove()
      keyboardHidden.remove()
    }
  }, [measureAll, targets, windowWidth, shown])

  // A moment for the screen under it to settle before anything shows.
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SHOW_DELAY_MS)
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => { reduceMotionRef.current = on }).catch(() => {})
    return () => clearTimeout(timer)
  }, [])

  const layout = useMemo(() => {
    if (!frames) return null
    const frame = frames['']
    if (spec.requires.some((id) => !frames[id])) return null
    const area = spec.area ? frames[spec.area] || null : null
    if (spec.area && !area) return null
    const list = []
    for (const mark of spec.marks) {
      const rect = frames[mark.id]
      const within = mark.clipped ? area : null
      if (!rect || !isOnScreen(rect, frame, within)) continue
      const parts = mark.parts
        ? Object.keys(frames).filter((id) => id.startsWith(mark.parts as string)).sort().map((id) => frames[id])
            .filter((part) => isOnScreen(part, frame, within))
        : undefined
      if (parts && parts.length === 0) continue
      const big = sizes[`${mark.id}:${WIDE}:${wide}:${fontScale}`]
      const small = sizes[`${mark.id}:${NARROW}:${narrow}:${fontScale}`]
      // Not drawn until every label has its size.
      if (!big || !small) return null
      list.push({ id: mark.id, rect, spots: parts, labels: [big, small] })
    }
    const bottom = frame.height - insets.bottom
    const bounds = {
      left: insets.left,
      top: insets.top,
      right: frame.width - insets.right,
      bottom: keyboardTop === null ? bottom : Math.min(bottom, keyboardTop)
    }
    const avoid = spec.avoid.map((id) => frames[id]).filter(Boolean)
    return layoutOnboarding({ targets: list, bounds, area, avoid })
  }, [frames, sizes, spec, wide, narrow, fontScale, insets.top, insets.bottom, insets.left, insets.right, keyboardTop])

  const visible = settled && !leaving && layout !== null && layout.marks.length > 0
  useEffect(() => { setShown(visible) }, [visible])
  const frame = frames?.[''] || { x: 0, y: 0, width: 0, height: 0 }
  const labelOf = (id: string) => tKey(spec.marks.find((mark) => mark.id === id)?.label || '')
  const spoken = layout ? t('Tips: {tips}', { tips: layout.marks.map((mark) => labelOf(mark.id)).join(t(', ')) }) : ''

  useEffect(() => {
    if (!visible) return
    if (reduceMotionRef.current) fade.setValue(1)
    else {
      Animated.timing(fade, {
        duration: 260,
        easing: Easing.out(Easing.cubic),
        toValue: 1,
        useNativeDriver: true
      }).start()
    }
    // A screen reader reads them out, and its focus can go on from here.
    const timer = setTimeout(() => {
      void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
        if (on && coverRef.current) AccessibilityInfo.sendAccessibilityEvent(coverRef.current, 'focus')
      }).catch(() => {})
    }, 400)
    return () => clearTimeout(timer)
  }, [visible, fade])

  const dismiss = useCallback(() => {
    if (dismissedRef.current) return
    dismissedRef.current = true
    setLeaving(true)
    if (reduceMotionRef.current) {
      onDismiss()
      return
    }
    Animated.timing(fade, { duration: 160, toValue: 0, useNativeDriver: true }).start(() => onDismiss())
  }, [fade, onDismiss])

  useEffect(() => {
    if (!visible) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      dismiss()
      return true
    })
    return () => subscription.remove()
  }, [visible, dismiss])

  const scrim = isDark ? 'rgba(0, 0, 0, 0.7)' : 'rgba(17, 24, 39, 0.62)'
  const pill = isDark ? '#3b82f6' : '#1f6fd1'
  const rtl = I18nManager.isRTL

  return (
    <View
      ref={rootRef}
      collapsable={false}
      pointerEvents={visible || leaving ? 'auto' : 'none'}
      style={styles.root}
    >
      {/* The labels at both widths, out of sight, for their sizes: the
          lines the words fall on at that width, and the longest of them.
          A box that shrinks to its words broke the last word onto a line of
          its own on Android, and the label came out a line too tall. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility='no-hide-descendants'
        pointerEvents='none'
        style={styles.measure}
      >
        {spec.marks.flatMap((mark) => [[WIDE, wide], [NARROW, narrow]].map(([size, width]) => (
          <View
            // A new width or text size is a new view, measured again even
            // where the words fit on the same lines.
            key={`${mark.id}:${size}:${width}:${fontScale}`}
            style={{ direction: rtl ? 'rtl' : 'ltr', width: width - LABEL_PAD_X * 2 }}
          >
            <Text
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[styles.labelText, rtl ? styles.labelTextRtl : null]}
              onTextLayout={({ nativeEvent: { lines } }) => {
                if (lines.length === 0) return
                const key = `${mark.id}:${size}:${width}:${fontScale}`
                const box = {
                  // A point or two to spare, so the same words fit on the
                  // same lines when it is drawn.
                  width: Math.ceil(Math.max(...lines.map((line) => line.width))) + 2 + LABEL_PAD_X * 2,
                  height: Math.ceil(lines.reduce((sum, line) => sum + line.height, 0)) + LABEL_PAD_Y * 2
                }
                setSizes((current) => current[key]?.width === box.width && current[key]?.height === box.height
                  ? current
                  : { ...current, [key]: box })
              }}
            >
              {tKey(mark.label)}
            </Text>
          </View>
        )))}
      </View>

      {layout && (visible || leaving) && (
        <Animated.View pointerEvents='box-none' style={[StyleSheet.absoluteFill, { opacity: fade }]}>
          <Pressable
            ref={coverRef}
            accessibilityActions={[{ name: 'activate' }, { name: 'escape' }]}
            accessibilityHint={t('Closes the tips')}
            accessibilityLabel={spoken}
            accessibilityRole='button'
            accessible
            style={StyleSheet.absoluteFill}
            onAccessibilityAction={() => dismiss()}
            onAccessibilityEscape={dismiss}
            onPress={dismiss}
          >
            <Svg height='100%' pointerEvents='none' style={StyleSheet.absoluteFill} width='100%'>
              {/* A mask rather than holes cut in one path, so two lit
                  controls side by side stay lit where their holes meet. */}
              <Defs>
                <Mask height={frame.height} id='onboarding-holes' maskUnits='userSpaceOnUse' width={frame.width} x={0} y={0}>
                  <SvgRect fill='#ffffff' height={frame.height} width={frame.width} x={0} y={0} />
                  {layout.spots.map((spot, index) => (
                    <Path key={`${spot.id}:${index}`} d={roundedRect(spot)} fill='#000000' />
                  ))}
                </Mask>
              </Defs>
              <SvgRect fill={scrim} height={frame.height} mask='url(#onboarding-holes)' width={frame.width} x={0} y={0} />
              {layout.spots.map((spot, index) => (
                <Path
                  key={`${spot.id}:${index}`}
                  d={roundedRect(spot)}
                  fill='none'
                  stroke='rgba(255, 255, 255, 0.85)'
                  strokeWidth={1.5}
                />
              ))}
              {layout.marks.map((mark) => (
                <Path
                  key={mark.id}
                  d={`${mark.arrow.line}${mark.arrow.head}`}
                  fill='none'
                  stroke='#ffffff'
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  strokeWidth={2.5}
                />
              ))}
            </Svg>
            {layout.marks.map((mark) => (
              <View
                // Drawn again at a new text size: iOS kept the old size's
                // lines and cut the label short.
                key={`${mark.id}:${fontScale}`}
                pointerEvents='none'
                style={[
                  styles.label,
                  styles.placed,
                  {
                    backgroundColor: pill,
                    // Placed on the glass, read the language's way.
                    direction: rtl ? 'rtl' : 'ltr',
                    left: mark.label.x,
                    top: mark.label.y,
                    width: mark.label.width
                  }
                ]}
              >
                <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.labelText, rtl ? styles.labelTextRtl : null]}>
                  {labelOf(mark.id)}
                </Text>
              </View>
            ))}
          </Pressable>
        </Animated.View>
      )}
    </View>
  )
}

function measure (node: Measurable): Promise<Rect | null> {
  return new Promise((resolve) => {
    let done = false
    // A view on its way out may never answer.
    const timer = setTimeout(() => {
      done = true
      resolve(null)
    }, 500)
    try {
      node.measureInWindow((x, y, width, height) => {
        if (done) return
        clearTimeout(timer)
        resolve([x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : null)
      })
    } catch {
      clearTimeout(timer)
      resolve(null)
    }
  })
}

function sameFrames (a: Record<string, Rect> | null, b: Record<string, Rect>) {
  if (!a) return false
  const keys = Object.keys(b)
  if (keys.length !== Object.keys(a).length) return false
  return keys.every((key) => {
    const x = a[key]
    const y = b[key]
    return x && Math.abs(x.x - y.x) < 0.5 && Math.abs(x.y - y.y) < 0.5 &&
      Math.abs(x.width - y.width) < 0.5 && Math.abs(x.height - y.height) < 0.5
  })
}

function roundedRect ({ x, y, width, height, radius }: Rect & { radius: number }) {
  const r = Math.min(radius, width / 2, height / 2)
  return `M${x + r} ${y}H${x + width - r}A${r} ${r} 0 0 1 ${x + width} ${y + r}V${y + height - r}` +
    `A${r} ${r} 0 0 1 ${x + width - r} ${y + height}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + height - r}` +
    `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    // Positions are measured on the glass, left to right, whichever way the
    // language reads.
    direction: 'ltr',
    // Over the address bar too, which lifts itself above the page for its
    // list of suggestions.
    elevation: 40,
    zIndex: 100
  },
  measure: {
    alignItems: 'flex-start',
    left: 0,
    opacity: 0,
    position: 'absolute',
    top: 0
  },
  label: {
    borderRadius: 15,
    paddingHorizontal: LABEL_PAD_X,
    paddingVertical: LABEL_PAD_Y
  },
  placed: {
    elevation: 4,
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 8
  },
  labelText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
    textAlign: 'left',
    writingDirection: 'ltr'
  },
  labelTextRtl: {
    textAlign: 'right',
    writingDirection: 'rtl'
  }
})
