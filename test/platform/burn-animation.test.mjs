import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PNG } from 'pngjs'

import {
  burnGeometry,
  burnMotion,
  burnOpacityAt,
  burnPlan,
  burnTravelAt,
  PLACE_WAIT_MS,
  startAfter
} from '../../app/burn-plan.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
// iPhone SE, iPhone, iPhone Air, iPhone Pro Max, iPad, iPad landscape.
const HEIGHTS = [568, 844, 912, 956, 1194, 834]
const MOTIONS = ['full', 'calm', 'still']

// Burning used to happen the moment you confirmed, with nothing to show for
// it. Now the flames go up and the tabs go under their cover.
test('the tabs are burned under the flames, not before them', async () => {
  const app = await read('app/index.tsx')
  const confirm = app.slice(app.indexOf('function onBrowserBurnTabs'), app.indexOf('function burnBrowserTabs'))
  assert.match(confirm, /setBrowserTabsVisible\(false\)\s+setBrowserBurning\(true\)/)
  assert.doesNotMatch(confirm, /onBrowserResetTabs|clearWebsiteData/)

  const burn = app.slice(app.indexOf('function burnBrowserTabs'), app.indexOf('function onBrowserCloseAllTabs'))
  assert.match(burn, /clearWebsiteData\(\{/)
  assert.match(burn, /onBrowserResetTabs\(\)/)
  // History goes with it, as DuckDuckGo's Fire Button and Firefox Focus do,
  // and the question says so before anything burns.
  assert.match(burn, /const historyCleared = clearBrowserHistory\(\)/)
  assert.match(confirm, /'Burn tabs, history and cached data\?'/)
  assert.match(confirm, /deletes your browsing and search history and cached website files\. Bookmarks and downloads stay\./)
  assert.match(app, /<BurnAnimation onBurn=\{burnBrowserTabs\} onDone=\{\(\) => setBrowserBurning\(false\)\} \/>/)
})

// An iPhone with Reduce Motion on got a fire that faded in and out where it
// stood, so the fire never went up there. iOS keeps a plain slide with
// Reduce Motion, so the fire still goes up and off the top, with nothing else
// moving. Android's Remove animations turns every animation off: still there.
test('Reduce Motion on an iPhone still takes the fire up and off the top', () => {
  assert.equal(burnMotion({ reduceMotion: false, platform: 'ios' }), 'full')
  assert.equal(burnMotion({ reduceMotion: false, platform: 'android' }), 'full')
  assert.equal(burnMotion({ reduceMotion: true, platform: 'ios' }), 'calm')
  assert.equal(burnMotion({ reduceMotion: true, platform: 'android' }), 'still')
  const calm = burnPlan({ height: 812, motion: 'calm' })
  const full = burnPlan({ height: 812, motion: 'full' })
  assert.deepEqual({ ...calm, motion: 'full' }, full)
  assert.equal(burnTravelAt(calm, 0), 0)
  assert.equal(burnTravelAt(calm, calm.come), 1)
  assert.equal(burnTravelAt(calm, calm.goAt + calm.go), 2)
})

test('the fire shows and covers the screen before the tabs burn, however it moves', () => {
  for (const height of HEIGHTS) {
    for (const motion of MOTIONS) {
      const plan = burnPlan({ height, motion })
      const name = `${height} pt, ${motion}`
      const end = plan.goAt + plan.go
      // On the screen for long enough to be seen at all.
      let seen = 0
      for (let ms = 0; ms <= end; ms += 10) {
        const travel = burnTravelAt(plan, ms)
        if (burnOpacityAt(plan, ms) > 0.5 && travel > 0.3 && travel < 1.7) seen += 10
      }
      assert.ok(seen >= 500, `${name}: the fire shows for ${seen} ms`)
      // The tabs go once the fire is up and all there, never before.
      assert.ok(plan.burnAt >= 200, `${name}: burns ${plan.burnAt} ms in`)
      assert.ok(plan.burnAt < plan.goAt, name)
      assert.ok(burnTravelAt(plan, plan.burnAt) >= 0.85, `${name}: the fire is up when the tabs go`)
      assert.equal(burnOpacityAt(plan, plan.burnAt), 1, `${name}: and not faded`)
    }
  }
  // Still means still: nothing travels.
  const still = burnPlan({ height: 912, motion: 'still' })
  for (let ms = 0; ms <= still.goAt + still.go; ms += 50) assert.equal(burnTravelAt(still, ms), 1)
})

// On a busy phone the burn itself (closing every tab, clearing history) took
// longer than the fire's trip, which ran on its own clock: the fire went on up
// and off the top and the old tabs showed again until the burn landed, then
// went in view. The fire now waits over the screen until the burn is on it.
test('the fire stays over the screen until the burn is on it, then goes at once', () => {
  for (const height of HEIGHTS) {
    for (const motion of MOTIONS) {
      const plan = burnPlan({ height, motion })
      for (const late of [0, 80, 400, 1500, 4000]) {
        const landedAt = plan.burnAt + late
        const name = `${height} pt, ${motion}, the burn ${late} ms late`
        for (let ms = plan.come; ms <= landedAt; ms += 10) {
          assert.equal(burnTravelAt(plan, ms, landedAt), 1, `${name}: covering at ${ms} ms`)
          assert.equal(burnOpacityAt(plan, ms, landedAt), 1, `${name}: all there at ${ms} ms`)
        }
        const goes = Math.max(plan.goAt, landedAt)
        assert.ok(burnOpacityAt(plan, goes + plan.go, landedAt) === 0, `${name}: gone at the end`)
        assert.ok(burnOpacityAt(plan, goes + plan.go - 10, landedAt) > 0 || plan.motion === 'still', name)
      }
    }
  }
})

// Started before the coming is done, the going waits on the native side for
// the rest of it, so there is no stop at the top when the burn is quick.
test('the going picks up where the coming ends', () => {
  const plan = burnPlan({ height: 912 })
  for (const wait of [0, 30, 120]) {
    const ease = startAfter(wait, plan.go)
    const total = wait + plan.go
    assert.equal(ease(0), 0)
    assert.equal(ease(wait / total), 0)
    assert.equal(ease(1), 1)
    // Straight after the wait: as far after half its time as before the end.
    const half = (wait + plan.go / 2) / total
    assert.ok(Math.abs(ease(half) - 0.5) < 1e-9, `${wait} ms wait`)
  }
  // At one speed: as many points a millisecond going off the top as coming up.
  const up = (burnTravelAt(plan, 300) - burnTravelAt(plan, 100)) * 912 / 200
  const away = (burnTravelAt(plan, plan.goAt + plan.go - 100) - burnTravelAt(plan, plan.goAt + plan.go - 300)) * -burnGeometry(912).leave / 200
  assert.ok(Math.abs(up - away) < 0.01, `${up} and ${away} points a ms`)
  // And without a stop: the moment it is up, it sets off.
  assert.ok(burnTravelAt(plan, plan.goAt + 20) > 1)
})

test('the component draws what the plan says', async () => {
  const animation = await read('app/BurnAnimation.tsx')
  // Nothing burns the tabs at once: only the timer, and once.
  assert.doesNotMatch(animation, /if \(reduceMotion\) \{\s+callbacks\.current\.onBurn\(\)/)
  assert.match(animation, /const plan = burnPlan\(\{ height: heightRef\.current, motion \}\)\s+const startedAt = Date\.now\(\)\s+burnTimer = setTimeout\(burn, plan\.burnAt\)/)
  assert.match(animation, /const motion = burnMotion\(\{ reduceMotion, platform: Platform\.OS \}\)/)
  // The burn and the mark that it happened land in one render, and the fire
  // goes after it, never on a clock of its own.
  assert.match(animation, /if \(lit \|\| !active\) return\s+lit = true\s+try \{\s+callbacks\.current\.onBurn\(\)\s+\} finally \{\s+setBurned\(true\)\s+\}/)
  assert.match(animation, /useEffect\(\(\) => \{\s+if \(burned\) goRef\.current\?\.\(\)\s+\}, \[burned\]\)/)
  assert.match(animation, /const wait = Math\.max\(0, plan\.goAt - \(Date\.now\(\) - startedAt\)\)/)
  assert.match(animation, /duration: wait \+ plan\.go,\s+easing: startAfter\(wait, plan\.go\),/)
  assert.equal(animation.match(/onDone\(\)/g).length, 1)
  // The clock starts once the fire is laid out and a frame has gone by, so a
  // slow first frame cannot use up the rise before anything shows. It never
  // waits for good: the tabs only burn under the fire.
  assert.match(animation, /requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => \{ if \(active\) start\(\) \}\)\)/)
  assert.match(animation, /placeWait = setTimeout\(go, PLACE_WAIT_MS\)/)
  assert.match(animation, /onLayout=\{\(\) => \{\s+if \(placed\.current\.done\) return\s+placed\.current\.done = true\s+placed\.current\.then\?\.\(\)/)
  assert.ok(PLACE_WAIT_MS > 0 && PLACE_WAIT_MS <= 1000)
  // Still: up and in place before the first frame, then only faded.
  assert.match(animation, /presence\.setValue\(0\)\s+rise\.setValue\(1\)\s+bird\.setValue\(1\)/)
  assert.match(animation, /Animated\.timing\(presence, \{ duration: plan\.come, toValue: 1, useNativeDriver: true \}\)/)
  assert.match(animation, /style=\{\[StyleSheet\.absoluteFill, styles\.overlay, \{ opacity: presence \}\]\}/)
  // Calm: no flicker, sparks, shake, bounce or zoom; only the trip up.
  const calm = animation.slice(animation.indexOf("if (plan.motion === 'calm') {"), animation.indexOf('flickering.start()'))
  assert.match(calm, /Animated\.timing\(bird, \{ duration: 150, toValue: 1, useNativeDriver: true \}\)/)
  assert.match(calm, /return\s+\}\s*$/)
  assert.match(animation, /outputRange: \[calm \? 1 : 0\.3, 1\]/)
  assert.match(animation, /outputRange: \[1, 1, calm \? 1 : 1\.15\]/)
  // Opaque behind the flames, so the old tabs never show between tongues.
  assert.match(animation, /scorch: \{ backgroundColor: '#1c0703' \}/)
  assert.match(animation, /overlay: \{ zIndex: 1000 \}/)
  assert.match(animation, /require\('\.\.\/assets\/images\/burn-bird\.png'\)/)
  // Drawn from its first render: nothing in it waits to show.
  assert.doesNotMatch(animation, /return null/)
})

// The fire is drawn in the app's shell, over the browser and anything open
// in it. Everything that burns goes through it, and nothing drawn later can
// cover it, the first-run arrows included where there are any: they come
// after it and are off while it burns.
test('every burn shows the fire, and nothing in the shell covers it', async () => {
  const app = await read('app/index.tsx')
  const shell = app.slice(app.lastIndexOf('<View style={styles.browserShellContent}>'))
  const order = ['{browser}', '{browserOverlay &&', '{browserBurning && (', '<BurnAnimation onBurn={burnBrowserTabs}']
  if (shell.includes('<OnboardingArrows')) {
    order.push('{onboardingScreen && (', '<OnboardingArrows')
    assert.match(app, /const onboardingBlocked = [^]*?\bbrowserBurning \|\|/)
  }
  let at = -1
  for (const part of order) {
    const next = shell.indexOf(part)
    assert.ok(next > at, `${part} comes after what is under it`)
    at = next
  }
  // The tabs burn only under the fire: the Burn button's question, the lock
  // screen's Burn and the menu all just light it.
  assert.equal(app.match(/burnBrowserTabs/g).length, 2)
  assert.equal(app.match(/setBrowserBurning\(true\)/g).length, 2)
  const shortcut = app.slice(app.indexOf("shortcut?.name === 'burn'"), app.indexOf("shortcut?.name === 'bookmarks'"))
  assert.match(shortcut, /setBrowserBurning\(true\)/)
  assert.doesNotMatch(shortcut, /onBrowserResetTabs|clearWebsiteData|burnBrowserTabs/)
})

// The fire faded out where it stood. Now it comes up from the bottom and goes
// on up and off the top, with the bird, and the screen comes back behind it.
test('the fire comes up from the bottom and leaves off the top', async () => {
  const animation = await read('app/BurnAnimation.tsx')
  const plan = await read('app/burn-plan.mjs')
  assert.match(plan, /const leave = -\(fireTop \+ bodyHeight\)/)
  assert.match(animation, /const travel = useRef\(Animated\.add\(rise, away\)\)\.current/)
  assert.match(animation, /translateY: travel\.interpolate\(\{ inputRange: \[0, 1, 2\], outputRange: \[height, 0, leave\] \}\)/)
  assert.match(animation, /translateY: travel\.interpolate\(\{ inputRange: \[0, 1, 2\], outputRange: \[0, 0, leave\] \}\)/)
  // Up the screen at one speed on the native side, then off the top.
  assert.match(animation, /Animated\.timing\(rise, \{ duration: plan\.come, easing: Easing\.linear, toValue: 1, useNativeDriver: true \}\)/)
  assert.match(animation, /Animated\.timing\(fading \? presence : away, \{/)
  assert.doesNotMatch(animation, /HOLD_MS|LEAVE_MS|Animated\.delay\(HOLD/)
  assert.doesNotMatch(animation, /opacity: fade/)
  // Its tail thins to nothing, so there is no hard edge as the screen returns.
  assert.match(animation, /<Stop offset='1' stopColor='#4a0805' stopOpacity=\{0\} \/>/)
})

// The everyday bird, angry and on fire: same outline, so the same shape, and
// none of its blue left.
test('the burning bird is the everyday bird in flame colours', async () => {
  const bird = PNG.sync.read(await readFile(new URL('../../assets/images/burn-bird.png', import.meta.url)))
  assert.equal(bird.width, 512)
  assert.equal(bird.height, 512)

  let blue = 0
  let flame = 0
  for (let index = 0; index < bird.width * bird.height; index++) {
    const [red, green, b, alpha] = bird.data.subarray(index * 4, index * 4 + 4)
    if (alpha < 200) continue
    if (b > red + 60 && b > 120) blue++
    if (red > 200 && green > 60 && b < 90) flame++
  }
  assert.ok(blue < 50, `${blue} blue pixels left`)
  assert.ok(flame > 30000, `only ${flame} flame pixels`)

  const generator = await read('scripts/generate-burn-bird.mjs')
  assert.match(generator, /const SOURCE = new URL\('assets\/images\/logo\.png', root\)/)
})

// The flames were two jagged paths stretched to the screen: they read as big
// triangles. Each flame is now its own curved shape at a fixed size, repeated
// across wider screens rather than stretched, and flickering on its own beat.
test('the fire is made of flames, not stretched triangles', async () => {
  const animation = await read('app/BurnAnimation.tsx')
  for (const name of ['FLAME', 'FLAME_HEART']) {
    const path = animation.match(new RegExp(`const ${name} = '([^']+)'`))?.[1] || ''
    assert.match(path, /^M[\d. ]+( C[\d. ]+)+ Z$/, `${name} is made of curves`)
  }
  assert.match(animation, /const TILE_WIDTH = 393/)
  assert.match(animation, /Math\.ceil\(width \/ TILE_WIDTH\)/)
  // Flames past the right edge are not drawn: the first frame has less to make.
  assert.match(animation, /const reachesScreen = \(left: number, \[middle, size\]: Flame\) => left \+ middle - size \* FLAME_WIDTH_PER_HEIGHT \/ 2 < width/)
  assert.equal(animation.match(/ROW\.filter\(\(flame\) => reachesScreen\(left, flame\)\)/g).length, 2)
  assert.doesNotMatch(animation, /<Svg[^>]*preserveAspectRatio='none'[^>]*viewBox='0 0 100 140'/)
  assert.match(animation, /const beats = useRef\(\[0, 1, 2\]\.map/)
  assert.match(animation, /transformOrigin: 'bottom'/)
})
