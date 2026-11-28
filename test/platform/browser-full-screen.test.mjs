import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'
import {
  canUseBrowserFullScreen,
  FULL_SCREEN_TAP_MS,
  FULL_SCREEN_TAP_SLOP,
  isFullScreenTap,
  keepsBrowserFullScreen
} from '../../app/browser-full-screen.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

// In landscape the address bar and the bar of buttons left a strip of page
// between them, and nothing gave the page the rest of the screen.
describe('full screen in landscape', () => {
  const landscape = { width: 874, height: 402 }
  const portrait = { width: 402, height: 874 }

  test('is offered for a page with the phone on its side', () => {
    for (const sourceKind of ['web', 'hyper', 'viewer']) {
      assert.equal(canUseBrowserFullScreen({ ...landscape, sourceKind }), true, sourceKind)
    }
  })

  test('is not offered upright, or on the home screen, an app or an error', () => {
    assert.equal(canUseBrowserFullScreen({ ...portrait, sourceKind: 'web' }), false)
    // A square window, as an iPad in Split View can be, is not on its side.
    assert.equal(canUseBrowserFullScreen({ width: 500, height: 500, sourceKind: 'web' }), false)
    for (const sourceKind of ['home', 'app', 'error', 'p2p', 'restore', undefined]) {
      assert.equal(canUseBrowserFullScreen({ ...landscape, sourceKind }), false, String(sourceKind))
    }
    assert.equal(canUseBrowserFullScreen({ width: NaN, height: 1, sourceKind: 'web' }), false)
  })

  test('ends upright, off the page, under another screen or in another tab', () => {
    assert.equal(keepsBrowserFullScreen({ ...landscape, sourceKind: 'web' }), true)
    assert.equal(keepsBrowserFullScreen({ ...portrait, sourceKind: 'web' }), false)
    assert.equal(keepsBrowserFullScreen({ ...landscape, sourceKind: 'home' }), false)
    assert.equal(keepsBrowserFullScreen({ ...landscape, sourceKind: 'app' }), false)
    assert.equal(keepsBrowserFullScreen({ ...landscape, sourceKind: 'web', covered: true }), false)
    assert.equal(keepsBrowserFullScreen({ ...landscape, sourceKind: 'web', tabChanged: true }), false)
  })

  test('a tap brings the way out back, a scroll, a hold or a pinch does not', () => {
    const start = { x: 100, y: 100, at: 1000 }
    assert.equal(isFullScreenTap(start, { x: 104, y: 98, at: 1120, touches: 0 }), true)
    assert.equal(isFullScreenTap(start, { x: 100, y: 100 + FULL_SCREEN_TAP_SLOP + 1, at: 1100 }), false)
    assert.equal(isFullScreenTap(start, { x: 100, y: 100, at: 1000 + FULL_SCREEN_TAP_MS + 1 }), false)
    assert.equal(isFullScreenTap(start, { x: 100, y: 100, at: 1050, touches: 1 }), false)
    assert.equal(isFullScreenTap(null, { x: 100, y: 100, at: 1050 }), false)
    assert.equal(isFullScreenTap(start, { x: 'a', y: 100, at: 1050 }), false)
    assert.equal(isFullScreenTap(start, { x: 100, y: 100, at: 900 }), false)
  })
})

describe('the browser in full screen', async () => {
  const app = await read('app/index.tsx')
  const nav = await read('app/BrowserNavBar.tsx')
  const menu = await read('app/settings/BrowserOverflowMenu.tsx')
  const toolbar = await read('app/BrowserToolbar.tsx')
  const control = await read('app/BrowserFullScreenControl.tsx')
  const module = await read('plugins/templates/PeerSkyBrowserDataModule.kt.template')
  const manager = await read('plugins/templates/PeerSkyWebViewManager.m.template')

  test('hides the address bar, the bar of buttons, the status bar and the strips under them', () => {
    assert.match(app, /hidden=\{browserFullScreenActive\}\s+isDark=\{browserIsDark\}/)
    assert.match(app, /<StatusBar[^>]*hidden=\{browserFullScreenActive\}/)
    assert.match(app, /\{!isKeyboardVisible && !browserFullScreenActive && browserNavBar\}/)
    assert.match(app, /\{!browserFullScreenActive && \(\s+<SafeAreaView\s+edges=\{\['top'\]\}/)
    assert.match(app, /\{!browserFullScreenActive && \(\s+<SafeAreaView\s+edges=\{\['bottom'\]\}/)
    // Kept mounted, so coming back does not put the cursor in the address bar
    // again for an old focus request.
    assert.match(toolbar, /hidden \? styles\.browserFullScreenHidden : null/)
  })

  test('keeps the page clear of the notch', () => {
    assert.match(app, /paddingLeft: browserInsets\.left,\s+paddingRight: browserInsets\.right/)
    // The tab's layer is placed from the edges of the glass, so the padding
    // above never moved it: the page sat under the notch in landscape.
    assert.match(app, /isActive\s+(?:\/\/[^\n]*\n\s+)*\? \{ left: browserInsets\.left, right: browserInsets\.right \}/)
    assert.match(control, /right: 12 \+ insets\.right/)
  })

  test('is in the menu, first, only when it can be used', () => {
    assert.match(app, /fullScreenAvailable=\{browserFullScreenAvailable\}/)
    assert.match(nav, /\.\.\.\(fullScreenAvailable \? \{ onEnterFullScreen: \(\) => afterMenuCloses\(onEnterFullScreen\) \} : \{\}\)/)
    const pageActions = menu.slice(menu.indexOf('const pageActions'))
    assert.ok(pageActions.indexOf("key='full-screen'") < pageActions.indexOf("key='bookmark'"))
    assert.match(menu, /if \(onEnterFullScreen\) \{/)
  })

  test('has a way out on a tap, and Android Back leaves it first', () => {
    assert.match(app, /onTouchEnd=\{onBrowserContentTouchEnd\}/)
    assert.match(app, /setBrowserFullScreenControlAt\(Date\.now\(\)\)/)
    assert.match(app, /else if \(browserFullScreenActive\) exitBrowserFullScreen\(\)\s+else if \(browserTabsVisible\)/)
    assert.match(control, /accessibilityLabel=\{t\('Exit full screen'\)\}/)
  })

  test('ends for good once it no longer applies', () => {
    assert.match(app, /if \(browserFullScreenTabId !== null && !browserFullScreenActive\) exitBrowserFullScreen\(\)/)
    assert.match(app, /tabChanged: browserFullScreenTabId !== browserTabsState\.activeTabId/)
  })

  test('hides Android\'s own bars through the app\'s native module, with a swipe to see them', () => {
    assert.match(app, /setSystemBarsHidden\(browserFullScreenActive\)/)
    const hide = module.slice(module.indexOf('fun setSystemBarsHidden('), module.indexOf('private fun siteHosts('))
    assert.match(hide, /BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE/)
    assert.match(hide, /controller\.hide\(WindowInsetsCompat\.Type\.systemBars\(\)\)/)
    assert.match(hide, /controller\.show\(WindowInsetsCompat\.Type\.systemBars\(\)\)/)
  })

  // A site's own full screen button: Safari on an iPad lets a page make an
  // element full screen, and WebKit leaves that off in an app.
  test('lets a page on an iPad make its own element full screen, as Safari there does', () => {
    const config = manager.slice(manager.indexOf('- (WKWebViewConfiguration *)setUpWkWebViewConfig'))
    assert.match(config, /UIDevice\.currentDevice\.userInterfaceIdiom == UIUserInterfaceIdiomPad\) \{\s+configuration\.preferences\.elementFullscreenEnabled = YES;/)
  })
})
