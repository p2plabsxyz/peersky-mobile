import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

// A playing video keeps the screen on through the WebView's own request on the
// view it draws in. Full screen hid that view (Android counts only views on
// screen), so the phone slept in the middle of a video. See "Video and the
// screen" in docs/browser-shell.md.

const patch = await readFile(new URL('../../patches/react-native-webview+13.16.0.patch', import.meta.url), 'utf8')

function fileDiff (name) {
  const parts = patch.split(/^diff --git /m)
  const part = parts.find((text) => text.startsWith(`a/node_modules/react-native-webview/android/src/main/java/com/reactnativecommunity/webview/${name} `))
  assert.ok(part, `the patch changes ${name}`)
  return part
}

// The file as the patch leaves it: context and added lines, without the removed ones.
function patched (name) {
  return fileDiff(name)
    .split('\n')
    .filter((line) => /^[ +]/.test(line) && !line.startsWith('+++'))
    .map((line) => line.slice(1))
    .join('\n')
}

const wrapper = patched('RNCWebViewWrapper.kt')
const manager = patched('RNCWebViewManagerImpl.kt')

describe('the screen stays on for a video in full screen and after it', () => {
  test('each tab has a view on screen that asks to keep the screen on in its place', () => {
    assert.match(wrapper, /private val screenOnHolder = View\(context\)/)
    assert.match(wrapper, /addView\(webView\)\n\s+addView\(screenOnHolder, LayoutParams\(0, 0\)\)/)
    // It is never hidden itself: hidden, Android would not count it either.
    assert.doesNotMatch(wrapper, /screenOnHolder\.visibility/)
    // The WebView stays the first child, which the rest of the library expects.
    assert.match(wrapper, /val webView: RNCWebView = getChildAt\(0\) as RNCWebView/)
  })

  test('it asks for what the WebView and its full screen views ask for, and nothing else', () => {
    const sync = wrapper.slice(wrapper.indexOf('private fun syncKeepScreenOn'), wrapper.indexOf('private fun letWindowGo'))
    assert.match(sync, /var wanted = asksToKeepScreenOn\(getChildAt\(0\)\) \|\| fullscreenViews\.any \{ it\.keepScreenOn \}/)
    assert.match(sync, /if \(asksToKeepScreenOn\(parked\)\) \{\n\s+wanted = true/)
    assert.match(sync, /screenOnHolder\.keepScreenOn = wanted/)
    // No other source: nothing a page sends can turn it on.
    assert.doesNotMatch(wrapper, /postMessage|evaluateJavascript|addJavascriptInterface/)
    // The WebView may ask on a view inside it, so the whole subtree is read.
    assert.match(wrapper, /private fun asksToKeepScreenOn\(view: View\?\): Boolean \{\n\s+if \(view == null\) return false\n\s+if \(view\.keepScreenOn\) return true\n\s+if \(view !is ViewGroup\) return false/)
  })

  test('a change is seen at once and again before each frame', () => {
    assert.match(wrapper, /override fun recomputeViewAttributes\(child: View\?\) \{\n\s+super\.recomputeViewAttributes\(child\)\n\s+syncKeepScreenOn\(\)/)
    assert.match(wrapper, /viewTreeObserver\.addOnPreDrawListener\(syncBeforeDraw\)/)
    assert.match(wrapper, /override fun onDetachedFromWindow\(\) \{\n\s+viewTreeObserver\.removeOnPreDrawListener\(syncBeforeDraw\)/)
  })

  test('full screen tells the tab which views it shows and when it ends', () => {
    const show = manager.indexOf('override fun onShowCustomView')
    const entered = manager.indexOf('?.enteredFullscreen(view)', show)
    const added = manager.indexOf('rootView.addView(mVideoView, FULLSCREEN_LAYOUT_PARAMS)', show)
    assert.ok(entered > show && entered < added, 'the tab hears of full screen before its view goes up')
    const hide = manager.indexOf('override fun onHideCustomView')
    const removed = manager.indexOf('rootView.removeView(mVideoView)', hide)
    const left = manager.indexOf('?.leftFullscreen()', hide)
    assert.ok(left > removed, 'the tab hears full screen ended after its view came down')
    assert.ok(manager.indexOf('mCustomViewCallback.onCustomViewHidden()', hide) > left)
  })

  test('a full screen view that still holds the screen waits attached until the WebView lets go', () => {
    const left = wrapper.slice(wrapper.indexOf('fun leftFullscreen()'), wrapper.indexOf('private fun collect'))
    assert.match(left, /if \(!view\.keepScreenOn \|\| view\.isAttachedToWindow\) continue/)
    assert.match(left, /fullscreenParking\.addView\(view, LayoutParams\(0, 0\)\)/)
    assert.match(left, /fullscreenViews = emptyList\(\)/)
    // Out of sight, and dropped once it no longer asks.
    assert.match(wrapper, /fullscreenParking\.visibility = View\.GONE/)
    assert.match(wrapper, /post \{ if \(parked\.parent === fullscreenParking\) fullscreenParking\.removeView\(parked\) \}/)
  })

  test('letting go also clears a request Android copied into the window flags', () => {
    assert.match(wrapper, /if \(!wanted\) post \{ letWindowGo\(\) \}/)
    assert.match(wrapper, /private fun letWindowGo\(\) \{\n\s+val window = \(context as\? ThemedReactContext\)\?\.currentActivity\?\.window \?: return\n\s+window\.attributes = window\.attributes\n\s+\}/)
    // The window's own attributes go back as they are, so expo-keep-awake's
    // flag, set on them, is kept: no flag is added or cleared here.
    assert.doesNotMatch(wrapper, /addFlags|clearFlags|FLAG_KEEP_SCREEN_ON/)
  })

  test('a tab taken off the screen holds nothing', () => {
    const detached = wrapper.slice(wrapper.indexOf('override fun onDetachedFromWindow'))
    assert.match(detached, /syncing = true\n\s+if \(screenOnHolder\.keepScreenOn\) \{\n\s+screenOnHolder\.keepScreenOn = false\n\s+letWindowGo\(\)/)
    assert.match(wrapper, /override fun onAttachedToWindow\(\) \{\n\s+super\.onAttachedToWindow\(\)\n\s+syncing = false/)
  })
})
