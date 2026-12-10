import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import { isOnScreen, layoutOnboarding, spotFor } from '../../app/onboarding/onboarding-layout.mjs'
import {
  dismissOnboarding,
  EARLIER_INSTALL_FILES,
  loadOnboarding,
  ONBOARDING_FILE_NAME,
  ONBOARDING_MARKS,
  ONBOARDING_SCREENS,
  onboardingScreenFor,
  parseOnboarding,
  saveOnboarding
} from '../../app/onboarding/onboarding-state.mjs'
import { WELCOME_FILE_NAME } from '../../app/welcome-state.mjs'
import { PHONE_BACKUP_FILES } from '../../backend/backup/phone-backup.mjs'

// The first-run arrows on the home screen and in AI Chat: only for somebody
// new to PeerSky, gone for good once tapped, and nothing about AI while AI
// is off.

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

// A File from expo-file-system, kept in memory.
function memoryFile (text = null) {
  const file = {
    text,
    get exists () { return file.text !== null },
    textSync () {
      if (file.text === null) throw new Error('missing')
      return file.text
    },
    create () { if (file.text === null) file.text = '' },
    write (value) { file.text = String(value) }
  }
  return file
}
const absent = () => memoryFile(null)
const present = () => memoryFile('')

describe('a new phone or an update', () => {
  test('a phone with none of an earlier install\'s files is new, and that is written down', () => {
    const file = absent()
    const earlier = EARLIER_INSTALL_FILES.map(absent)
    assert.deepEqual(loadOnboarding(file, earlier), [...ONBOARDING_SCREENS])
    assert.deepEqual(parseOnboarding(file.text), [...ONBOARDING_SCREENS])
  })

  test('a phone an earlier PeerSky was used on is an update, and never sees them', () => {
    for (const index of EARLIER_INSTALL_FILES.keys()) {
      const file = absent()
      const earlier = EARLIER_INSTALL_FILES.map((name, at) => at === index ? present() : absent())
      assert.deepEqual(loadOnboarding(file, earlier), [], EARLIER_INSTALL_FILES[index])
      // Written down too, so this start's own files never change the answer.
      assert.deepEqual(parseOnboarding(file.text), [])
    }
  })

  test('the welcome marker and the files the first start writes count as an earlier install', () => {
    assert.ok(EARLIER_INSTALL_FILES.includes(WELCOME_FILE_NAME))
    assert.ok(EARLIER_INSTALL_FILES.includes('browser-tabs.json'))
    assert.ok(EARLIER_INSTALL_FILES.includes('browser-preferences.json'))
  })

  test('once decided, the file alone decides: the welcome seen on a new phone changes nothing', () => {
    const file = absent()
    loadOnboarding(file, EARLIER_INSTALL_FILES.map(absent))
    // The person taps Start exploring, and the tabs are saved.
    const later = EARLIER_INSTALL_FILES.map(present)
    assert.deepEqual(loadOnboarding(file, later), [...ONBOARDING_SCREENS])
  })

  test('storage that cannot be read is not a new phone', () => {
    const broken = { get exists () { throw new Error('no') } }
    assert.deepEqual(loadOnboarding(broken, EARLIER_INSTALL_FILES.map(absent)), [])
    assert.deepEqual(parseOnboarding('not json'), [])
    assert.deepEqual(parseOnboarding('{"pending":"home"}'), [])
    assert.deepEqual(parseOnboarding('{"pending":["home","settings","ai-chat"]}'), ['home', 'ai-chat'])
  })

  test('the file stays on this phone, like the welcome markers', () => {
    assert.equal(ONBOARDING_FILE_NAME, 'onboarding-arrows.json')
    assert.ok(!PHONE_BACKUP_FILES.includes(ONBOARDING_FILE_NAME))
  })
})

describe('tapped once, gone for good', () => {
  test('a screen\'s arrows put away stay away after a restart', () => {
    const file = absent()
    const pending = loadOnboarding(file, EARLIER_INSTALL_FILES.map(absent))
    const next = dismissOnboarding(pending, 'home')
    assert.equal(saveOnboarding(file, next), true)
    // The next start.
    const again = loadOnboarding(file, EARLIER_INSTALL_FILES.map(present))
    assert.deepEqual(again, ['home-ai', 'ai-chat'])
    assert.equal(onboardingScreenFor({ pending: again, place: 'home', aiOn: false }), null)
    assert.equal(onboardingScreenFor({ pending: dismissOnboarding(again, 'ai-chat'), place: 'ai-chat', aiOn: true }), null)
  })

  test('a failed save says so', () => {
    const file = { exists: true, write () { throw new Error('read-only') } }
    assert.equal(saveOnboarding(file, []), false)
  })

  test('nothing shows over a sheet, a menu, the keyboard or a welcome, and the next set waits for the next visit', () => {
    const pending = [...ONBOARDING_SCREENS]
    assert.equal(onboardingScreenFor({ pending, place: 'home', aiOn: true }), 'home')
    assert.equal(onboardingScreenFor({ pending, place: 'home', aiOn: true, blocked: true }), null)
    assert.equal(onboardingScreenFor({ pending: ['home-ai'], place: 'home', aiOn: true, resting: true }), null)
    assert.equal(onboardingScreenFor({ pending, place: null, aiOn: true }), null)
    assert.equal(onboardingScreenFor({ pending: [], place: 'home', aiOn: true }), null)
  })

  test('the screen puts them away on any tap, the back button or a screen reader\'s escape, and never holds its focus', async () => {
    const overlay = await read('app/onboarding/OnboardingArrows.tsx')
    assert.match(overlay, /onPress=\{dismiss\}/)
    assert.match(overlay, /hardwareBackPress/)
    assert.match(overlay, /onAccessibilityEscape=\{dismiss\}/)
    assert.match(overlay, /accessibilityActions=\{\[\{ name: 'activate' \}, \{ name: 'escape' \}\]\}/)
    assert.doesNotMatch(overlay, /accessibilityViewIsModal/)
    const index = await read('app/index.tsx')
    // Decided in the first frame, before the first start writes any file.
    assert.match(index, /useState<string\[\]>\(\(\) => loadOnboarding\(/)
    assert.match(index, /saveOnboarding\(getOnboardingFile\(\), next\)/)
  })
})

describe('AI off means off', () => {
  test('the AI arrows never show while AI is off', () => {
    const pending = [...ONBOARDING_SCREENS]
    assert.equal(onboardingScreenFor({ pending, place: 'ai-chat', aiOn: false }), null)
    assert.equal(onboardingScreenFor({ pending, place: 'ai-chat', aiOn: true }), 'ai-chat')
    assert.equal(onboardingScreenFor({ pending: ['home-ai', 'ai-chat'], place: 'home', aiOn: false }), null)
    assert.equal(onboardingScreenFor({ pending: ['home-ai', 'ai-chat'], place: 'home', aiOn: true }), 'home-ai')
  })

  test('the home screen\'s own arrows name nothing about AI, and only AI screens point at AI', () => {
    for (const [screen, spec] of Object.entries(ONBOARDING_MARKS)) {
      const aiMarks = spec.marks.filter((mark) => mark.id.startsWith('ai-'))
      if (spec.ai) continue
      assert.deepEqual(aiMarks, [], screen)
      for (const mark of spec.marks) assert.doesNotMatch(mark.label, /\bAI\b/, screen)
    }
    assert.equal(ONBOARDING_MARKS['home-ai'].ai, true)
    assert.equal(ONBOARDING_MARKS['ai-chat'].ai, true)
  })

  test('index.tsx asks with AI on or off as Settings has it, and the AI bar only exists while it is on', async () => {
    const index = await read('app/index.tsx')
    assert.match(index, /onboardingScreenFor\(\{\s*pending: onboardingPending,\s*place: onboardingPlace,\s*aiOn: aiSettingOn,/)
    assert.match(index, /\{aiSettingOn && \(\s*<AIHomeSearch/)
  })
})

describe('where the arrows go', () => {
  const button = (cx, cy, size = 46) => ({ x: cx - size / 2, y: cy - size / 2, width: size, height: size })
  const label = (width, height = 32) => [{ width, height }, { width: Math.min(width, 190), height: height * 2 - 12 }]

  // A home screen laid out as PeerSky's is, at a phone's size.
  function home ({ width, height, top, bottom, left = 0, right = 0 }) {
    const bar = top + 6
    const grid = { x: left + 18, y: bar + 77, width: width - left - right - 36, height: 91 }
    const apps = [0, 1, 2, 3].map((i) => {
      const center = grid.x + grid.width * (i + 0.5) / 4
      return { x: center - 33, y: grid.y, width: 66, height: 91 }
    })
    const navY = height - bottom - 29
    const span = width - left - right - 16
    const x = (i) => left + 8 + span * (i + 0.5) / 5
    return {
      bounds: { left, top, right: width - right, bottom: height - bottom },
      area: { x: 0, y: bar + 45, width, height: navY - 29 - (bar + 45) },
      targets: [
        { id: 'address', rect: { x: left + 14, y: bar, width: width - left - right - 28, height: 38 }, labels: label(260) },
        { id: 'apps', rect: grid, spots: apps, labels: label(280) },
        { id: 'nearby', rect: button(x(1), navY), labels: label(270) },
        { id: 'burn', rect: button(x(2), navY), labels: label(225) },
        { id: 'menu', rect: button(x(4), navY), labels: label(160) }
      ]
    }
  }

  function check (scene, result) {
    assert.deepEqual(result.marks.map((mark) => mark.id), scene.targets.map((target) => target.id))
    const rects = scene.targets.map((target) => target.rect)
    for (const mark of result.marks) {
      const box = mark.label
      // Inside the screen it is about, clear of the bars and the notch.
      assert.ok(box.x >= scene.area.x && box.x + box.width <= scene.area.x + scene.area.width, mark.id)
      assert.ok(box.y >= scene.area.y && box.y + box.height <= scene.area.y + scene.area.height, mark.id)
      // On no control at all, its own included.
      for (const rect of rects) {
        const apart = box.x + box.width <= rect.x || rect.x + rect.width <= box.x ||
          box.y + box.height <= rect.y || rect.y + rect.height <= box.y
        assert.ok(apart, `${mark.id} label over a control`)
      }
      for (const other of result.marks) {
        if (other === mark) continue
        const apart = box.x + box.width <= other.label.x || other.label.x + other.label.width <= box.x ||
          box.y + box.height <= other.label.y || other.label.y + other.label.height <= box.y
        assert.ok(apart, `${mark.id} and ${other.id} labels overlap`)
      }
      assert.match(mark.arrow.line, /^M[\d.-]+ [\d.-]+Q/)
      assert.match(mark.arrow.head, /^M[\d.-]+ [\d.-]+L/)
    }
  }

  for (const [name, size] of Object.entries({
    'a small phone': { width: 375, height: 812, top: 50, bottom: 34 },
    'a big phone': { width: 440, height: 956, top: 62, bottom: 34 },
    'an iPad': { width: 834, height: 1194, top: 24, bottom: 20 },
    'a phone on its side': { width: 956, height: 440, top: 0, bottom: 21, left: 62, right: 62 }
  })) {
    test(`every home arrow finds a place on ${name}`, () => {
      const scene = home(size)
      check(scene, layoutOnboarding(scene))
    })
  }

  // AI Chat as it is laid out: its header and message box inside the
  // browser's bars.
  function chat ({ width, height, top, bottom, left = 0, right = 0 }) {
    const screen = { x: 0, y: top + 51, width, height: height - bottom - 58 - (top + 51) }
    const header = { x: 0, y: screen.y, width, height: 56 }
    const composer = { x: 0, y: screen.y + screen.height - 58, width, height: 58 }
    const mid = (rect) => rect.y + rect.height / 2
    return {
      bounds: { left, top, right: width - right, bottom: height - bottom },
      area: screen,
      avoid: [header, composer],
      targets: [
        { id: 'ai-history', rect: button(left + 30, mid(header), 36), labels: label(150) },
        { id: 'ai-model', rect: { x: left + 56, y: header.y + 6, width: Math.min(220, width - left - right - 190), height: 44 }, labels: label(290) },
        { id: 'ai-settings', rect: button(width - right - 30, mid(header), 36), labels: label(220) },
        { id: 'ai-web', rect: button(left + 32, mid(composer), 38), labels: label(200) },
        { id: 'ai-voice', rect: button(width - right - 32, mid(composer), 40), labels: label(210) }
      ]
    }
  }

  for (const [name, size] of Object.entries({
    'a small phone': { width: 375, height: 812, top: 50, bottom: 34 },
    'a big phone': { width: 440, height: 956, top: 62, bottom: 34 },
    'a phone on its side': { width: 956, height: 440, top: 0, bottom: 21, left: 62, right: 62 }
  })) {
    test(`every AI Chat arrow finds a place on ${name}, off the header and the message box`, () => {
      const scene = chat(size)
      const result = layoutOnboarding(scene)
      check(scene, result)
      for (const mark of result.marks) {
        for (const rect of scene.avoid) {
          const box = mark.label
          const apart = box.x + box.width <= rect.x || rect.x + rect.width <= box.x ||
            box.y + box.height <= rect.y || rect.y + rect.height <= box.y
          assert.ok(apart, `${mark.id} label over the header or the message box`)
        }
      }
    })
  }

  test('a label that fits nowhere gets no arrow rather than one over something', () => {
    const scene = home({ width: 375, height: 812, top: 50, bottom: 34 })
    scene.targets[4].labels = [{ width: 500, height: 40 }]
    const result = layoutOnboarding(scene)
    assert.ok(!result.marks.some((mark) => mark.id === 'menu'))
    assert.ok(!result.spots.some((spot) => spot.id === 'menu'))
  })

  test('a control off screen, or scrolled out of its area, is not pointed at', () => {
    const frame = { x: 0, y: 0, width: 375, height: 812 }
    assert.equal(isOnScreen({ x: 10, y: 10, width: 40, height: 40 }, frame), true)
    assert.equal(isOnScreen({ x: 10, y: 800, width: 40, height: 40 }, frame), false)
    assert.equal(isOnScreen({ x: 10, y: 10, width: 0, height: 40 }, frame), false)
    const area = { x: 0, y: 100, width: 375, height: 500 }
    assert.equal(isOnScreen({ x: 10, y: 580, width: 300, height: 56 }, frame, area), false)
    assert.equal(isOnScreen({ x: 10, y: 300, width: 300, height: 56 }, frame, area), true)
  })

  test('a small button is lit round, a bar as a pill', () => {
    const round = spotFor({ x: 0, y: 0, width: 46, height: 46 })
    assert.equal(round.radius, round.width / 2)
    const bar = spotFor({ x: 0, y: 0, width: 400, height: 56 })
    assert.equal(bar.radius, bar.height / 2)
  })
})
