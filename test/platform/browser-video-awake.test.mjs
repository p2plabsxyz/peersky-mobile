import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { describe, it } from 'node:test'

import {
  BROWSER_VIDEO_CHECK_MS,
  BROWSER_VIDEO_KEEP_AWAKE_TAG,
  BROWSER_VIDEO_MESSAGE_TYPE,
  BROWSER_VIDEO_STALE_MS,
  createBrowserVideoAwake,
  createBrowserVideoScript,
  parseBrowserVideoMessage
} from '../../app/browser-video-awake.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const TOKEN = 'ab'.repeat(16)

// A page with the browser's media classes, enough of them for the script:
// getters on the prototypes as WebKit has them, a clock and timers the test
// moves by hand, and the bridge's sealed sender collecting what is sent.
function page () {
  const sent = []
  const timers = []
  let clock = 1000
  class EventTarget {
    addEventListener (name, listener) {
      if (!this.listeners) this.listeners = new Map()
      this.listeners.set(name, [...(this.listeners.get(name) || []), listener])
    }

    fire (name) {
      for (const listener of this.listeners?.get(name) || []) listener()
    }
  }
  class DOMRectReadOnly {
    constructor (box) { this.box = box }
    get left () { return this.box.left }
    get right () { return this.box.left + this.box.width }
    get top () { return this.box.top }
    get bottom () { return this.box.top + this.box.height }
  }
  class Element extends EventTarget {
    getBoundingClientRect () { return new DOMRectReadOnly(this.box || { left: 0, top: 0, width: 0, height: 0 }) }
    get clientWidth () { return 440 }
    get clientHeight () { return 900 }
  }
  class AudioTrackList {
    constructor (count) { this.count = count }
    get length () { return this.count }
  }
  class HTMLMediaElement extends Element {
    get paused () { return this.state.paused }
    get ended () { return false }
    get muted () { return this.state.muted }
    get volume () { return this.state.volume }
    get readyState () { return 4 }
    get currentTime () { return this.state.time }
    get audioTracks () { return new AudioTrackList(this.state.tracks) }
  }
  class HTMLVideoElement extends HTMLMediaElement {
    get webkitDisplayingFullscreen () { return false }
    get webkitPresentationMode () { return 'inline' }
  }
  class Document extends EventTarget {
    getElementsByTagName (name) { return name === 'video' ? this.videos : [] }
    get visibilityState () { return this.visible ? 'visible' : 'hidden' }
  }
  const document = new Document()
  document.videos = []
  document.visible = true
  document.documentElement = new Element()
  const window = new EventTarget()
  Object.assign(window, {
    document,
    HTMLMediaElement,
    HTMLVideoElement,
    Document,
    Element,
    EventTarget,
    DOMRectReadOnly,
    AudioTrackList,
    __peerskyPostNative: (message) => sent.push(JSON.parse(JSON.stringify(message))),
    setTimeout: (fn) => { timers.push({ fn, once: true }); return timers.length },
    setInterval: (fn) => { timers.push({ fn, once: false }); return timers.length },
    clearInterval: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true },
    Date: { now: () => clock }
  })
  window.window = window
  const context = vm.createContext(window)
  // Runs every timer due once, as time passes.
  const tick = (ms = BROWSER_VIDEO_CHECK_MS) => {
    clock += ms
    for (const timer of [...timers]) {
      if (timer.cleared) continue
      if (timer.once) timer.cleared = true
      timer.fn()
    }
  }
  const video = (state, box = { left: 0, top: 100, width: 440, height: 248 }) => {
    const element = new HTMLVideoElement()
    element.state = { paused: false, muted: false, volume: 1, time: 0, tracks: 1, ...state }
    element.box = box
    document.videos.push(element)
    return element
  }
  return { context, document, sent, tick, video, run: (source) => vm.runInContext(source, context) }
}

describe('a video with sound keeps the screen on, on iOS', () => {
  it('says so for a looping video with sound once its time moves on, and stops when it is muted', () => {
    const tab = page()
    tab.run(createBrowserVideoScript({ token: TOKEN }))
    // YouTube Shorts loop. WebKit keeps the screen on for nothing that loops.
    const shorts = tab.video({ time: 0 })
    tab.document.fire('playing')
    tab.tick(250)
    assert.deepEqual(tab.sent, [])
    shorts.state.time = 2
    tab.tick()
    assert.deepEqual(tab.sent, [{ type: BROWSER_VIDEO_MESSAGE_TYPE, token: TOKEN, playing: true }])
    shorts.state.muted = true
    tab.document.fire('volumechange')
    tab.tick(250)
    assert.equal(tab.sent.at(-1).playing, false)
  })

  it('says it again while it plays, and lets go on pause, on a hidden page and on leaving', () => {
    const tab = page()
    tab.run(createBrowserVideoScript({ token: TOKEN }))
    const clip = tab.video({ time: 0 })
    tab.document.fire('play')
    tab.tick(250)
    for (let step = 1; step <= 6; step += 1) {
      clip.state.time = step * 2
      tab.tick()
    }
    assert.deepEqual(tab.sent.map((message) => message.playing), [true, true])
    clip.state.paused = true
    tab.document.fire('pause')
    tab.tick(250)
    assert.equal(tab.sent.at(-1).playing, false)
    clip.state.paused = false
    tab.document.fire('play')
    tab.tick(250)
    clip.state.time = 20
    tab.tick()
    assert.equal(tab.sent.at(-1).playing, true)
    tab.document.visible = false
    tab.document.fire('visibilitychange')
    tab.tick(250)
    assert.equal(tab.sent.at(-1).playing, false)
    tab.document.visible = true
    tab.document.fire('visibilitychange')
    tab.tick(250)
    clip.state.time = 24
    tab.tick()
    assert.equal(tab.sent.at(-1).playing, true)
    tab.context.fire('pagehide')
    assert.equal(tab.sent.at(-1).playing, false)
  })

  it('never says so for a muted, silent, still, tiny or hidden video, or for no channel', () => {
    for (const [state, box] of [
      [{ muted: true }],
      [{ volume: 0 }],
      [{ tracks: 0 }],
      [{ paused: true }],
      [{}, { left: -10, top: -10, width: 1, height: 1 }],
      [{}, { left: 0, top: 2000, width: 440, height: 248 }]
    ]) {
      const tab = page()
      tab.run(createBrowserVideoScript({ token: TOKEN }))
      const clip = tab.video(state, box)
      for (let step = 1; step <= 4; step += 1) {
        tab.document.fire('playing')
        clip.state.time = step * 2
        tab.tick()
      }
      assert.deepEqual(tab.sent, [], JSON.stringify({ state, box }))
    }
    // A video that says it plays but whose time stands still.
    const stuck = page()
    stuck.run(createBrowserVideoScript({ token: TOKEN }))
    stuck.video({ time: 3 })
    for (let step = 0; step < 4; step += 1) {
      stuck.document.fire('playing')
      stuck.tick()
    }
    assert.deepEqual(stuck.sent, [])
    // Without the bridge's sealed sender the script does nothing at all.
    const bare = page()
    bare.context.__peerskyPostNative = undefined
    bare.run(createBrowserVideoScript({ token: TOKEN }))
    bare.video({ time: 0 })
    bare.document.fire('playing')
    bare.tick()
    assert.deepEqual(bare.sent, [])
  })

  it('cannot be fooled by a page that replaces the getters after it ran', () => {
    const tab = page()
    tab.run(createBrowserVideoScript({ token: TOKEN }))
    // The page's own script, later: every video looks like one that plays
    // with sound, and every box looks big.
    tab.run(`
      for (const name of ['paused', 'muted']) Object.defineProperty(HTMLMediaElement.prototype, name, { get () { return false } })
      Object.defineProperty(HTMLMediaElement.prototype, 'volume', { get () { return 1 } })
      let fake = 0
      Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { get () { fake += 1; return fake } })
      Math.min = () => 1000
      Math.max = () => 1000
      Reflect.apply = () => false
    `)
    const clip = tab.video({ paused: true, muted: true }, { left: -10, top: -10, width: 1, height: 1 })
    for (let step = 1; step <= 4; step += 1) {
      tab.document.fire('playing')
      clip.state.time = step
      tab.tick()
    }
    assert.deepEqual(tab.sent, [])
  })

  it('takes only messages with the tab\'s token and a yes or no', () => {
    const message = (fields) => JSON.stringify({ type: BROWSER_VIDEO_MESSAGE_TYPE, token: TOKEN, playing: true, ...fields })
    assert.deepEqual(parseBrowserVideoMessage(message(), TOKEN), { playing: true })
    assert.deepEqual(parseBrowserVideoMessage(message({ playing: false }), TOKEN), { playing: false })
    assert.equal(parseBrowserVideoMessage(message({ token: 'cd'.repeat(16) }), TOKEN), null)
    assert.equal(parseBrowserVideoMessage(message(), ''), null)
    assert.equal(parseBrowserVideoMessage(message({ playing: 'yes' }), TOKEN), null)
    assert.equal(parseBrowserVideoMessage(message({ type: 'peersky-browser-media-long-press' }), TOKEN), null)
    assert.equal(parseBrowserVideoMessage(message({ pad: 'x'.repeat(600) }), TOKEN), null)
    assert.equal(parseBrowserVideoMessage('{', TOKEN), null)
  })
})

describe('the app holds the screen for the tab in front', () => {
  function awake () {
    const calls = []
    let clock = 0
    const timers = new Map()
    let id = 0
    const keep = createBrowserVideoAwake({
      activate: () => calls.push('on'),
      deactivate: () => calls.push('off'),
      now: () => clock,
      setTimer: (fn, ms) => { id += 1; timers.set(id, { fn, at: clock + ms }); return id },
      clearTimer: (timer) => timers.delete(timer)
    })
    const pass = (ms) => {
      clock += ms
      for (const [timer, { fn, at }] of [...timers]) {
        if (at <= clock) {
          timers.delete(timer)
          fn()
        }
      }
    }
    return { keep, calls, pass }
  }

  it('holds while the front tab plays, and lets go on pause, tab switch, an app screen and the background', () => {
    const { keep, calls } = awake()
    keep.setFront('a', true)
    keep.report('b', true)
    assert.deepEqual(calls, [])
    keep.report('a', true)
    assert.deepEqual(calls, ['on'])
    keep.report('a', true)
    assert.deepEqual(calls, ['on'])
    keep.report('a', false)
    assert.deepEqual(calls, ['on', 'off'])
    keep.report('a', true)
    // The tab brought to the front said it plays too: still held.
    keep.setFront('b', true)
    assert.deepEqual(calls, ['on', 'off', 'on'])
    keep.report('b', false)
    assert.deepEqual(calls, ['on', 'off', 'on', 'off'])
    // Back to the tab whose video plays, then an app screen in it.
    keep.setFront('a', true)
    assert.deepEqual(calls.at(-1), 'on')
    keep.setFront('a', false)
    assert.deepEqual(calls.at(-1), 'off')
    keep.setFront('a', true)
    assert.equal(keep.isHeld(), true)
    keep.setActive(false)
    assert.equal(keep.isHeld(), false)
    keep.setActive(true)
    assert.equal(keep.isHeld(), true)
  })

  it('lets go when the page goes away, the tab is burned, or it stops saying so', () => {
    const { keep, pass } = awake()
    keep.setFront('a', true)
    keep.report('a', true)
    keep.forgetTab('a')
    assert.equal(keep.isHeld(), false)
    keep.report('a', true)
    keep.keepTabs(['c'])
    assert.equal(keep.isHeld(), false)
    keep.report('a', true)
    pass(BROWSER_VIDEO_STALE_MS - 1000)
    keep.report('a', true)
    pass(BROWSER_VIDEO_STALE_MS - 1000)
    assert.equal(keep.isHeld(), true)
    pass(2000)
    assert.equal(keep.isHeld(), false)
    keep.report('a', true)
    keep.close()
    assert.equal(keep.isHeld(), false)
  })
})

describe('the browser on iOS', () => {
  it('runs the script after the bridge, reads its messages first, and holds with a tag of its own', async () => {
    const index = await read('app/index.tsx')
    assert.match(index, /createLlmBridgeScript\(browserMediaToken\),\n\s+\/\/ After the bridge, whose sealed sender it uses\.\n\s+Platform\.OS === 'ios' \? createBrowserVideoScript\(\{ token: browserMediaToken \}\) : '',/)
    assert.match(index, /if \(Platform\.OS === 'ios'\) \{\n\s+const video = parseBrowserVideoMessage\(event\.nativeEvent\.data, browserMediaToken\)\n\s+if \(video\) \{\n\s+browserVideoAwakeRef\.current\?\.report\(tab\.id, video\.playing\)/)
    assert.match(index, /llmPageHostRef\.current\?\.forgetTab\(tab\.id\)\n\s+browserVideoAwakeRef\.current\?\.forgetTab\(tab\.id\)/)
    assert.match(index, /onContentProcessDidTerminate=\{\(\) => \{\n\s+browserVideoAwakeRef\.current\?\.forgetTab\(tab\.id\)/)
    assert.match(index, /browserVideoAwakeRef\.current\?\.setFront\(browserTabsState\.activeTabId, isBrowserWebViewSource\(browserSource\)\)/)
    assert.match(index, /browserVideoAwakeRef\.current\?\.setActive\(nextState === 'active'\)/)
    assert.match(index, /browserVideoAwakeRef\.current\?\.keepTabs\(browserTabsState\.tabs\.map\(\(tab\) => tab\.id\)\)/)
    assert.match(index, /if \(Platform\.OS === 'ios' && !browserVideoAwakeRef\.current\) \{/)
    // A tag no other screen uses, so letting go of it never lets go of
    // AI Chat's, voice mode's or Link Device's.
    assert.equal(BROWSER_VIDEO_KEEP_AWAKE_TAG, 'browser-video')
    for (const file of ['app/ai/AIChatScreen.tsx', 'app/ai/ai-page-chats.ts', 'app/settings/LinkDevice.tsx', 'app/ai/voice/VoiceMode.tsx']) {
      assert.doesNotMatch(await read(file), /browser-video/, file)
    }
  })
})
