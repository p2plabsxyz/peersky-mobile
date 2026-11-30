import { useEffect, useRef, useState } from 'react'
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native'
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg'

import { burnGeometry, burnMotion, burnPlan, PLACE_WAIT_MS, startAfter } from './burn-plan.mjs'
import { tapFeedback } from './haptics'
import { t } from './i18n/i18n.mjs'

// The everyday bird, angry and on fire. scripts/generate-burn-bird.mjs makes it.
const BURN_BIRD = require('../assets/images/burn-bird.png')

const BIRD_SIZE = 168

// One flame in a 100 by 140 box: a round belly, a tip that leans and curls,
// and a smaller tongue breaking away on one side. The heart is its hot core.
const FLAME = 'M50 3 C55 23 71 35 81 53 C93 75 94 101 82 119 C72 133 61 138 50 138 C33 138 16 128 11 108 C5 86 15 67 27 55 C28 67 32 74 38 78 C35 60 40 46 45 33 C47 23 49 13 50 3 Z'
const FLAME_HEART = 'M52 58 C56 72 68 82 70 99 C72 117 62 131 50 131 C37 131 28 121 29 107 C30 95 36 89 41 83 C42 91 45 96 49 99 C47 85 48 71 52 58 Z'
const FLAME_WIDTH_PER_HEIGHT = 100 / 140

// Laid out for a 393 point wide phone and repeated across anything wider, so
// an iPad gets more flames rather than bigger ones. Each is [middle across
// the tile, height in points, leans the other way, which flicker it follows].
// Uneven on purpose: a row of equal flames reads as a pattern, not as fire.
const TILE_WIDTH = 393
type Flame = [middle: number, height: number, mirrored: boolean, beat: number]
const BACK_ROW: Flame[] = [
  [10, 150, false, 0], [70, 175, true, 1], [130, 140, false, 2], [195, 182, true, 0],
  [260, 150, false, 1], [322, 172, true, 2], [385, 148, false, 0]
]
const FRONT_ROW: Flame[] = [
  [0, 112, true, 1], [52, 130, false, 2], [108, 104, true, 0], [162, 136, false, 1],
  [218, 114, true, 2], [272, 128, false, 0], [330, 108, true, 1], [386, 122, false, 2]
]
// Sparks: [across the tile, size, how far up it drifts, which beat carries it].
const SPARKS: Array<[number, number, number, number]> = [
  [30, 4, 190, 0], [88, 3, 150, 1], [140, 5, 230, 2], [204, 3, 170, 0],
  [250, 4, 210, 1], [300, 3, 160, 2], [352, 5, 200, 0], [176, 3, 260, 2]
]

/**
 * What burning the tabs looks like: a fire comes up from the bottom of the
 * screen, its flames flickering, the bird turns up in it in a temper, and the
 * fire goes on up and off the top, leaving the tabs gone behind it.
 *
 * `onBurn` runs once the fire covers the screen, so the old tabs are never seen
 * going, and the fire goes once what it did is on the screen. With Reduce
 * Motion it rises and goes all the same and nothing else moves; with Android's
 * Remove animations it fades in and out where it stands (app/burn-plan.mjs).
 */
export function BurnAnimation ({ onBurn, onDone }: { onBurn: () => void, onDone: () => void }) {
  const { height, width } = useWindowDimensions()
  // Up the screen, then off the top, each from 0 to 1. Apart, so the going
  // can be started while the coming is still on its way.
  const rise = useRef(new Animated.Value(0)).current
  const away = useRef(new Animated.Value(0)).current
  // 0 below the screen, 1 covering it, 2 gone off the top.
  const travel = useRef(Animated.add(rise, away)).current
  // The whole fire, faded in and out when it stands still, else always 1.
  const presence = useRef(new Animated.Value(1)).current
  const bird = useRef(new Animated.Value(0)).current
  const shake = useRef(new Animated.Value(0)).current
  const beats = useRef([0, 1, 2].map(() => new Animated.Value(0))).current
  const drifts = useRef([0, 1, 2].map(() => new Animated.Value(0))).current
  const callbacks = useRef({ onBurn, onDone })
  callbacks.current = { onBurn, onDone }
  const { fireTop, bodyHeight, leave } = burnGeometry(height)
  const heightRef = useRef(height)
  heightRef.current = height
  // Whether the fire has been laid out on the screen yet, and what waits on it.
  const placed = useRef<{ done: boolean, then: (() => void) | null }>({ done: false, then: null })
  // Reduce Motion: the bird neither pops in nor grows as it goes.
  const [calm, setCalm] = useState(false)
  // Set with the burn, so it lands in the same render as the tabs going, and
  // the fire's going is started after that render: see burnPlan.
  const [burned, setBurned] = useState(false)
  const goRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (burned) goRef.current?.()
  }, [burned])

  useEffect(() => {
    let active = true
    let lit = false
    const running: Animated.CompositeAnimation[] = []
    const run = (animation: Animated.CompositeAnimation, done?: () => void) => {
      running.push(animation)
      animation.start(done)
    }
    let burnTimer: ReturnType<typeof setTimeout> | null = null
    let placeWait: ReturnType<typeof setTimeout> | null = null
    const burn = () => {
      if (lit || !active) return
      lit = true
      try {
        callbacks.current.onBurn()
      } finally {
        setBurned(true)
      }
    }
    // Three flickers of different lengths, so no two flames keep step.
    const flickering = Animated.parallel(beats.map((beat, index) => Animated.loop(Animated.sequence([
      Animated.timing(beat, { duration: 260 + index * 70, easing: Easing.inOut(Easing.quad), toValue: 1, useNativeDriver: true }),
      Animated.timing(beat, { duration: 300 + index * 60, easing: Easing.inOut(Easing.quad), toValue: 0, useNativeDriver: true })
    ]))))
    const drifting = Animated.parallel(drifts.map((drift, index) => Animated.loop(Animated.sequence([
      Animated.delay(index * 230),
      Animated.timing(drift, { duration: 900, easing: Easing.out(Easing.quad), toValue: 1, useNativeDriver: true }),
      Animated.timing(drift, { duration: 0, toValue: 0, useNativeDriver: true })
    ]))))
    const finish = () => {
      flickering.stop()
      drifting.stop()
      if (active) callbacks.current.onDone()
    }
    // The fire's clock starts once it is on the screen and a frame has gone
    // by. Started as it mounted, a slow first frame (the first burn after
    // PeerSky opens, a busy phone) used up the rise before anything was
    // drawn, and all that showed was its tail leaving, or nothing.
    const onScreen = (start: () => void) => {
      let started = false
      const go = () => {
        if (started || !active) return
        started = true
        if (placeWait) clearTimeout(placeWait)
        requestAnimationFrame(() => requestAnimationFrame(() => { if (active) start() }))
      }
      // Never left waiting: the tabs only burn under the fire.
      placeWait = setTimeout(go, PLACE_WAIT_MS)
      if (placed.current.done) go()
      else placed.current.then = go
    }

    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduceMotion) => {
        if (!active) return
        const motion = burnMotion({ reduceMotion, platform: Platform.OS })
        if (motion === 'calm') setCalm(true)
        onScreen(() => {
          const plan = burnPlan({ height: heightRef.current, motion })
          const startedAt = Date.now()
          burnTimer = setTimeout(burn, plan.burnAt)
          setTimeout(() => { if (active) tapFeedback('heavy') }, plan.shakeAt)
          // Picks up where the coming ends, or at once if the burn took longer.
          goRef.current = () => {
            goRef.current = null
            const wait = Math.max(0, plan.goAt - (Date.now() - startedAt))
            const fading = plan.motion === 'still'
            // Faded in by now; the value the fade starts from is set, since
            // only the native side knows where an animation left it.
            if (fading) presence.setValue(1)
            run(Animated.timing(fading ? presence : away, {
              duration: wait + plan.go,
              easing: startAfter(wait, plan.go),
              toValue: fading ? 0 : 1,
              useNativeDriver: true
            }), finish)
          }

          if (plan.motion === 'still') {
            // Up and in place before the first frame, then only faded: no
            // rising, flickering, sparks or shaking.
            presence.setValue(0)
            rise.setValue(1)
            bird.setValue(1)
            run(Animated.timing(presence, { duration: plan.come, toValue: 1, useNativeDriver: true }))
            return
          }

          // Up the screen at one speed, on the native side, so a busy JS
          // thread cannot hold it up.
          run(Animated.timing(rise, { duration: plan.come, easing: Easing.linear, toValue: 1, useNativeDriver: true }))
          if (plan.motion === 'calm') {
            run(Animated.sequence([
              Animated.delay(plan.birdAt),
              Animated.timing(bird, { duration: 150, toValue: 1, useNativeDriver: true })
            ]))
            return
          }
          flickering.start()
          drifting.start()
          run(Animated.sequence([
            Animated.delay(plan.birdAt),
            Animated.spring(bird, { friction: 5, tension: 120, toValue: 1, useNativeDriver: true })
          ]))
          run(Animated.sequence([
            Animated.delay(plan.shakeAt),
            Animated.timing(shake, { duration: 70, toValue: 1, useNativeDriver: true }),
            Animated.timing(shake, { duration: 70, toValue: -1, useNativeDriver: true }),
            Animated.timing(shake, { duration: 70, toValue: 0.6, useNativeDriver: true }),
            Animated.timing(shake, { duration: 70, toValue: 0, useNativeDriver: true })
          ]))
        })
      })

    return () => {
      active = false
      goRef.current = null
      placed.current.then = null
      if (placeWait) clearTimeout(placeWait)
      if (burnTimer) clearTimeout(burnTimer)
      for (const animation of running) animation.stop()
      flickering.stop()
      drifting.stop()
    }
  }, [away, beats, bird, drifts, presence, rise, shake])

  // Where the body's colours sit when it covers the screen, the tail below.
  const shown = (height - fireTop) / bodyHeight
  const tiles = Array.from({ length: Math.ceil(width / TILE_WIDTH) }, (_, index) => index * TILE_WIDTH)
  // Only what reaches the screen is drawn: on a phone wider than a tile most
  // of the second one is past the right edge, and each flame is a drawing of
  // its own that the first frame has to make.
  const reachesScreen = (left: number, [middle, size]: Flame) => left + middle - size * FLAME_WIDTH_PER_HEIGHT / 2 < width

  return (
    <Animated.View
      accessibilityLabel={t('Burning tabs')}
      accessibilityLiveRegion='polite'
      pointerEvents='none'
      style={[StyleSheet.absoluteFill, styles.overlay, { opacity: presence }]}
      onLayout={() => {
        if (placed.current.done) return
        placed.current.done = true
        placed.current.then?.()
      }}
    >
      {/* Darkens the whole screen as the fire comes up. Once it covers the
          screen, the dark goes with the fire instead, above its flames, so the
          screen comes back from the bottom as the fire leaves. */}
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.scorch, {
          opacity: travel.interpolate({ inputRange: [0, 1, 1.001, 2], outputRange: [0, 1, 0, 0] })
        }]}
      />
      <Animated.View
        style={[styles.fire, {
          height: fireTop + bodyHeight,
          transform: [{ translateY: travel.interpolate({ inputRange: [0, 1, 2], outputRange: [height, 0, leave] }) }]
        }]}
      >
        <Animated.View
          style={[styles.scorch, styles.trail, {
            height: height + fireTop,
            opacity: travel.interpolate({ inputRange: [0, 0.999, 1, 2], outputRange: [0, 0, 1, 1] }),
            top: -height
          }]}
        />
        {tiles.map((left) => BACK_ROW.filter((flame) => reachesScreen(left, flame)).map(([middle, size, mirrored, beat], index) => (
          <FlickeringFlame
            key={`back-${left}-${index}`}
            beat={beats[beat]}
            bottom={fireTop + size * 0.3}
            id={`back-${left}-${index}`}
            middle={left + middle}
            mirrored={mirrored}
            size={size}
            stops={['#ff6a1a', '#d9361a', '#d9361a']}
          />
        )))}
        <View style={[styles.body, { height: bodyHeight, top: fireTop }]}>
          <Svg height='100%' preserveAspectRatio='none' viewBox='0 0 10 100' width='100%'>
            <Defs>
              <LinearGradient id='burn-body' x1='0' x2='0' y1='0' y2='1'>
                <Stop offset='0' stopColor='#ff8a24' />
                <Stop offset={0.16 * shown} stopColor='#ff5f17' />
                <Stop offset={0.55 * shown} stopColor='#c21d0e' />
                <Stop offset={shown} stopColor='#4a0805' />
                <Stop offset='1' stopColor='#4a0805' stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect fill='url(#burn-body)' height='100' width='10' />
          </Svg>
        </View>
        {tiles.map((left) => SPARKS.filter(([across]) => left + across < width).map(([across, size, drift, beat], index) => (
          <Animated.View
            key={`spark-${left}-${index}`}
            style={[styles.spark, {
              borderRadius: size / 2,
              height: size,
              left: left + across,
              opacity: drifts[beat].interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 1, 0] }),
              top: fireTop + 40,
              transform: [{ translateY: drifts[beat].interpolate({ inputRange: [0, 1], outputRange: [0, -drift] }) }],
              width: size
            }]}
          />
        )))}
        {tiles.map((left) => FRONT_ROW.filter((flame) => reachesScreen(left, flame)).map(([middle, size, mirrored, beat], index) => (
          <FlickeringFlame
            key={`front-${left}-${index}`}
            beat={beats[beat]}
            bottom={fireTop + size * 0.42}
            heart
            id={`front-${left}-${index}`}
            middle={left + middle}
            mirrored={mirrored}
            size={size}
            stops={['#ffb43a', '#ff9a2c', '#ff8a24']}
          />
        )))}
      </Animated.View>
      <View pointerEvents='none' style={[StyleSheet.absoluteFill, styles.centre]}>
        <Animated.Image
          source={BURN_BIRD}
          style={[styles.bird, {
            opacity: bird.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }),
            transform: [
              // Up and away with the fire.
              { translateY: travel.interpolate({ inputRange: [0, 1, 2], outputRange: [0, 0, leave] }) },
              { scale: Animated.multiply(bird.interpolate({ inputRange: [0, 1], outputRange: [calm ? 1 : 0.3, 1] }), travel.interpolate({ inputRange: [0, 1, 2], outputRange: [1, 1, calm ? 1 : 1.15] })) },
              { rotate: shake.interpolate({ inputRange: [-1, 1], outputRange: ['-7deg', '7deg'] }) }
            ]
          }]}
        />
      </View>
    </Animated.View>
  )
}

type FlickeringFlameProps = {
  beat: Animated.Value
  bottom: number
  heart?: boolean
  id: string
  middle: number
  mirrored: boolean
  size: number
  stops: [string, string, string]
}

// Stretches and sways from its foot, the way a flame does, never as a block.
function FlickeringFlame ({ beat, bottom, heart = false, id, middle, mirrored, size, stops }: FlickeringFlameProps) {
  const flameWidth = size * FLAME_WIDTH_PER_HEIGHT
  const lean = mirrored ? -1 : 1
  return (
    <Animated.View
      style={[styles.flame, {
        height: size,
        left: middle - flameWidth / 2,
        top: bottom - size,
        transform: [
          { translateX: beat.interpolate({ inputRange: [0, 1], outputRange: [-1.5 * lean, 1.5 * lean] }) },
          { scaleY: beat.interpolate({ inputRange: [0, 1], outputRange: mirrored ? [1.07, 0.94] : [0.94, 1.07] }) },
          { scaleX: beat.interpolate({ inputRange: [0, 1], outputRange: [1.02, 0.97] }) }
        ],
        width: flameWidth
      }]}
    >
      <Svg height='100%' style={mirrored ? styles.mirrored : null} viewBox='0 0 100 140' width='100%'>
        <Defs>
          <LinearGradient id={`flame-${id}`} x1='0' x2='0' y1='0' y2='1'>
            <Stop offset='0' stopColor={stops[0]} />
            <Stop offset='0.7' stopColor={stops[1]} />
            <Stop offset='1' stopColor={stops[2]} />
          </LinearGradient>
          {heart && (
            <LinearGradient id={`heart-${id}`} x1='0' x2='0' y1='0' y2='1'>
              <Stop offset='0' stopColor='#fff3b0' />
              <Stop offset='0.55' stopColor='#ffd447' />
              <Stop offset='1' stopColor='#ff9a2c' />
            </LinearGradient>
          )}
        </Defs>
        <Path d={FLAME} fill={`url(#flame-${id})`} />
        {heart && <Path d={FLAME_HEART} fill={`url(#heart-${id})`} />}
      </Svg>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  overlay: { zIndex: 1000 },
  scorch: { backgroundColor: '#1c0703' },
  fire: { left: 0, position: 'absolute', right: 0, top: 0 },
  trail: { left: 0, position: 'absolute', right: 0 },
  body: { left: 0, position: 'absolute', right: 0 },
  flame: { position: 'absolute', transformOrigin: 'bottom' },
  mirrored: { transform: [{ scaleX: -1 }] },
  spark: { backgroundColor: '#ffd36b', position: 'absolute' },
  centre: { alignItems: 'center', justifyContent: 'center' },
  bird: { height: BIRD_SIZE, width: BIRD_SIZE }
})
