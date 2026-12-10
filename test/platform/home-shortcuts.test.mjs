import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { describe, test } from 'node:test'
import { gunzipSync } from 'node:zlib'

import { parseAppLink } from '../../app/browser-permissions.mjs'
import { getBrowserRequestAction } from '../../app/browser-shell.mjs'
import { HOME_SHORTCUTS, KEYED_SHORTCUTS, canRunShortcut, parseHomeShortcut, parsePeerTunesWidgetTap } from '../../app/home-shortcuts.mjs'
import { SHORTCUT_TEXT } from '../../app/i18n/native-strings.mjs'

const require = createRequire(import.meta.url)
const plugin = require('../../plugins/with-home-shortcuts')
const appJson = require('../../app.json')
const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')

// The AppDelegate a prebuild starts from, out of the Expo template installed
// here, so a new template that the plugin no longer fits fails here first.
async function readTemplateAppDelegate () {
  const archive = gunzipSync(await readFile(new URL('../../node_modules/expo/template.tgz', import.meta.url)))
  for (let offset = 0; offset + 512 <= archive.length;) {
    const header = archive.subarray(offset, offset + 512)
    const name = header.subarray(0, 100).toString('utf8').replace(/\0[\s\S]*$/, '')
    if (!name) break
    const size = parseInt(header.subarray(124, 136).toString('utf8').replace(/\0[\s\S]*$/, '').trim(), 8) || 0
    const body = offset + 512
    if (name.endsWith('/ios/HelloWorld/AppDelegate.swift')) {
      return archive.subarray(body, body + size).toString('utf8')
    }
    offset = body + Math.ceil(size / 512) * 512
  }
  throw new Error('The Expo template has no AppDelegate.swift')
}

function runMod (mod, modResults) {
  return mod({
    modResults,
    modRequest: { platform: 'ios', projectRoot: process.cwd(), platformProjectRoot: 'ios', introspect: true }
  })
}

describe('quick actions on the app icon', () => {
  test('reads each one from its link, and nothing else', () => {
    for (const name of HOME_SHORTCUTS) {
      assert.deepEqual(parseHomeShortcut(`peersky://shortcut/${name}`), { name })
    }
    assert.deepEqual(parseHomeShortcut(' PEERSKY://shortcut/New-Tab/ '), { name: 'new-tab' })
    for (const url of [
      'peersky://shortcut/',
      'peersky://shortcut/close-all',
      'peersky://shortcut/new-tab?url=https://example.com',
      'https://shortcut/new-tab',
      'peersky://p2p/peerchat/',
      null,
      undefined
    ]) {
      assert.equal(parseHomeShortcut(url), null, String(url))
    }
  })

  // The widgets: a search, an app from the row, a bookmark.
  test('reads what a widget opens, and only an address it may open', () => {
    assert.deepEqual(parseHomeShortcut('peersky://shortcut/search'), { name: 'search' })
    // The Local AI widget's one link, with nothing after it.
    assert.deepEqual(parseHomeShortcut('peersky://shortcut/local-ai'), { name: 'local-ai' })
    assert.equal(parseHomeShortcut('peersky://shortcut/local-ai?q=hi'), null)
    // As the widget writes it: everything but the unreserved characters.
    const widgetLink = (target) => `peersky://shortcut/open?url=${encodeURIComponent(target).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
    for (const target of [
      'peersky://p2p/peerchat/',
      'https://example.com/a?b=1&c=two+three#top',
      'hyper://abc123/song.mp3'
    ]) {
      assert.deepEqual(parseHomeShortcut(widgetLink(target)), { name: 'open', target }, target)
    }
    for (const url of [
      'peersky://shortcut/open',
      'peersky://shortcut/open?url=',
      'peersky://shortcut/open?url=javascript%3Aalert(1)',
      'peersky://shortcut/open?url=file%3A%2F%2F%2Fetc%2Fpasswd',
      'peersky://shortcut/open?url=peersky%3A%2F%2Fshortcut%2Fpaste',
      'peersky://shortcut/open?url=%E0%A4%A',
      `peersky://shortcut/open?url=${encodeURIComponent('https://example.com/' + 'a'.repeat(5000))}`,
      'peersky://shortcut/search?url=https%3A%2F%2Fexample.com'
    ]) {
      assert.equal(parseHomeShortcut(url), null, url)
    }
  })

  // The lock screen buttons, as DuckDuckGo has them. Each does its one thing
  // as soon as PeerSky opens: Burn and Clear all P2P data without asking.
  test('reads each lock screen button and does it straight away', () => {
    for (const name of ['private-search', 'burn', 'bookmarks', 'clear-p2p-data']) {
      assert.deepEqual(parseHomeShortcut(`peersky://shortcut/${name}`), { name })
      assert.equal(parseHomeShortcut(`peersky://shortcut/${name}?url=https%3A%2F%2Fexample.com`), null, name)
    }
    assert.deepEqual(parseHomeShortcut(`peersky://shortcut/open?url=${encodeURIComponent('peersky://p2p/')}`), { name: 'open', target: 'peersky://p2p/' })
    for (const name of ['private-search', 'bookmarks']) {
      assert.equal(canRunShortcut(parseHomeShortcut(`peersky://shortcut/${name}`), null), true, name)
    }

    const handled = app.slice(app.indexOf('if (!browserSessionReady || !pendingHomeShortcutUrl) return'), app.indexOf('}, [browserSessionReady, isBooting, pendingHomeShortcutUrl])'))
    const branch = (name) => handled.slice(handled.indexOf(`shortcut?.name === '${name}') {`), handled.indexOf('} else if', handled.indexOf(`shortcut?.name === '${name}') {`)))
    assert.match(branch('private-search'), /onBrowserNewIncognitoTab\(\)\n\s+setBrowserAddressFocusRequest\(\(count\) => count \+ 1\)/)
    assert.match(branch('burn'), /setBrowserBurning\(true\)/)
    assert.doesNotMatch(branch('burn'), /onBrowserBurnTabs|Alert/)
    assert.match(branch('bookmarks'), /setBrowserBookmarksVisible\(true\)/)
    assert.match(branch('clear-p2p-data'), /clearAllP2PData\(\{ onCallRpc: \(command\) => callRpc\(command, \{\}\), onRestartRequired \}\)/)
    assert.doesNotMatch(branch('clear-p2p-data'), /Alert/)
    // The worklet clears the data, so a cold start waits for it.
    assert.match(handled, /const waitsForWorklet = shortcut\?\.name === 'clear-p2p-data' \|\|/)
    assert.match(handled, /if \(waitsForWorklet && \(isBooting \|\| !rpcRef\.current\)\) return/)
    // The P2P sites page is neither an app nor a web or hyper:// address.
    const open = app.slice(app.indexOf('function openWidgetTarget'), app.indexOf('function onBrowserNewTab'))
    assert.match(open, /!isBrowserP2pUrl\(targetUrl\)\) return/)
  })

  // The PeerTunes widget names the song it shows, beside the address, so the
  // PeerTunes tab keeps its plain address and PeerTunes opens that song.
  test('read the song a PeerTunes widget tap asks for, and nothing else', () => {
    const peertunes = `peersky://shortcut/open?url=${encodeURIComponent('peersky://p2p/peertunes/')}`
    assert.deepEqual(parsePeerTunesWidgetTap(`${peertunes}&song=u15hrfys1q`), { song: 'u15hrfys1q' })
    // A song the widget had no id for: Now Playing with whatever is loaded.
    assert.deepEqual(parsePeerTunesWidgetTap(`${peertunes}&song=`), { song: '' })
    for (const url of [
      peertunes,
      `${peertunes}&song=u1%20x`,
      `${peertunes}&song=${'a'.repeat(65)}`,
      `${peertunes}&song=%E0%A4%A`,
      `peersky://shortcut/open?url=${encodeURIComponent('peersky://p2p/peerchat/')}&song=u1`,
      `peersky://shortcut/open?url=${encodeURIComponent('peersky://p2p/peertunes/#playlist=x')}&song=u1`,
      'peersky://shortcut/search?song=u1',
      'peersky://p2p/peertunes/?song=u1',
      null
    ]) {
      assert.equal(parsePeerTunesWidgetTap(url), null, String(url))
    }
  })

  test('are on the icon, at most the four iOS shows', async () => {
    assert.ok(appJson.expo.plugins.includes('./plugins/with-home-shortcuts'))
    assert.ok(HOME_SHORTCUTS.length <= 4)

    const config = plugin({ name: 'PeerSky', slug: 'peersky' })
    const { modResults } = await runMod(config.mods.ios.infoPlist, {})
    assert.deepEqual(
      modResults.UIApplicationShortcutItems.map((item) => item.UIApplicationShortcutItemType),
      HOME_SHORTCUTS.map((name) => `peersky.shortcut.${name}`)
    )
    for (const item of modResults.UIApplicationShortcutItems) {
      assert.ok(item.UIApplicationShortcutItemTitle)
      assert.ok(item.UIApplicationShortcutItemIconSymbolName)
      // A key, whose words each language's InfoPlist.strings gives.
      assert.ok(SHORTCUT_TEXT[item.UIApplicationShortcutItemTitle], item.UIApplicationShortcutItemTitle)
      for (const code of Object.keys(appJson.expo.locales)) {
        const native = JSON.parse(await readFile(new URL(`../../app/i18n/native/${code}.json`, import.meta.url), 'utf8'))
        assert.ok(native.ios[item.UIApplicationShortcutItemTitle], `${code} ${item.UIApplicationShortcutItemTitle}`)
      }
    }
    assert.deepEqual(plugin.SHORTCUTS.map((shortcut) => [shortcut.titleKey, shortcut.title]), Object.entries(SHORTCUT_TEXT))
  })

  test('reach the app whether it was running or not, and once', async () => {
    const template = await readTemplateAppDelegate()
    const config = plugin({ name: 'PeerSky', slug: 'peersky' })
    const { modResults } = await runMod(config.mods.ios.appDelegate, { language: 'swift', contents: template })
    const swift = modResults.contents

    // Not running: the link becomes the launch URL React Native reads, and
    // iOS is told not to send the action again.
    assert.match(swift, /reactLaunchOptions\[\.url\] = launchShortcutURL/)
    assert.match(swift, /launchOptions: reactLaunchOptions\)/)
    assert.match(swift, /guard let launchShortcutURL else \{ return finished \}/)
    assert.match(swift, /return false\n {2}\}/)
    // A development build holds it until a bundle loads, and hears of it only
    // as an opened link. Through super alone, so React Native gets it once.
    assert.match(swift, /_ = super\.application\(application, open: launchShortcutURL, options: \[:\]\)/)
    // Running: straight to React Native.
    assert.match(swift, /performActionFor shortcutItem: UIApplicationShortcutItem/)
    assert.match(swift, /completionHandler\(RCTLinkingManager\.application\(application, open: url, options: \[:\]\)\)/)
    assert.match(swift, /URL\(string: "peersky:\/\/shortcut\/" \+ type\.dropFirst\(peerSkyShortcutPrefix\.count\)\)/)

    // A second prebuild on the same file changes nothing.
    assert.equal(plugin.addShortcutsToAppDelegate(swift), swift)
    assert.throws(() => plugin.addShortcutsToAppDelegate('class AppDelegate {}'), /quick actions/)
  })

  // Any app or web page can open a peersky:// link: another app, a page in
  // another browser, a QR code, a link shared to PeerSky. Burn and Clear all
  // P2P data cannot be undone, so only their lock screen buttons, which add
  // this install's key, get them done. From anywhere else nothing happens.
  test('burn and clear all P2P data only with the lock screen buttons\' key', () => {
    const key = 'a1'.repeat(32)
    assert.deepEqual(KEYED_SHORTCUTS, ['burn', 'clear-p2p-data'])
    for (const name of KEYED_SHORTCUTS) {
      const link = `peersky://shortcut/${name}?key=${key}`
      assert.deepEqual(parseHomeShortcut(link), { name, key })
      assert.equal(canRunShortcut(parseHomeShortcut(link), key), true, name)
      // Without the key, with another, or with none kept: nothing.
      assert.equal(canRunShortcut(parseHomeShortcut(`peersky://shortcut/${name}`), key), false, name)
      assert.equal(canRunShortcut(parseHomeShortcut(`peersky://shortcut/${name}?key=${'b2'.repeat(32)}`), key), false, name)
      for (const kept of [null, undefined, '', 'short', key.toUpperCase()]) {
        assert.equal(canRunShortcut(parseHomeShortcut(link), kept), false, `${name} ${kept}`)
      }
      // A link with anything else in it is not a shortcut at all.
      for (const query of [`key=${key.slice(1)}`, `key=${key}&x=1`, `x=1&key=${key}`, `key=${key.toUpperCase()}`, 'key=']) {
        assert.equal(parseHomeShortcut(`peersky://shortcut/${name}?${query}`), null, query)
      }
    }
    // The others take no key, and run as they always have.
    for (const name of [...HOME_SHORTCUTS, 'search', 'private-search', 'bookmarks']) {
      assert.equal(parseHomeShortcut(`peersky://shortcut/${name}?key=${key}`), null, name)
      assert.equal(canRunShortcut(parseHomeShortcut(`peersky://shortcut/${name}`), null), true, name)
    }
    assert.equal(canRunShortcut(null, key), false)

    // Checked where every link comes in, with the key the widgets keep. A
    // link that may not run is done with, and goes nowhere else.
    assert.match(app, /const shortcut = parseHomeShortcut\(url\)\n\s+if \(shortcut\) \{\n\s+if \(canRunShortcut\(shortcut, readLockScreenKey\(\)\)\) setPendingHomeShortcutUrl\(url\)\n\s+else settleIncomingUrl\(url\)\n\s+return\n\s+\}/)
    assert.equal(app.match(/setPendingHomeShortcutUrl\(url\)/g).length, 1)
  })

  // Marked as something done in the app, a quick action that started it
  // opened the app without the tabs from last time.
  test('go on top of last time\'s tabs', () => {
    assert.match(app, /if \(canRunShortcut\(shortcut, readLockScreenKey\(\)\)\) setPendingHomeShortcutUrl\(url\)/)
    assert.match(app, /if \(!browserSessionReady \|\| !pendingHomeShortcutUrl\) return/)
  })

  test('each does what it says', () => {
    assert.match(app, /shortcut\?\.name === 'new-tab'\) \{\s+setBrowserSettingsVisible\(false\)\s+onBrowserNewTab\(\)/)
    assert.match(app, /shortcut\?\.name === 'incognito'\) \{\s+setBrowserSettingsVisible\(false\)\s+onBrowserNewIncognitoTab\(\)/)
    assert.match(app, /shortcut\?\.name === 'app-icon'\) \{[^}]*setBrowserSettingsInitialPage\('appearance'\)\s+setBrowserSettingsVisible\(true\)/)
    // The search widget: a start page tab will do, and the cursor goes in.
    assert.match(app, /shortcut\?\.name === 'search'\) \{[\s\S]{0,260}if \(browserSource\.kind !== 'home' \|\| isIncognitoTab\(browserTabsStateRef\.current\.activeTabId\)\) \{\s+onBrowserNewTab\(\)\s+\}\s+setBrowserAddressFocusRequest\(\(count\) => count \+ 1\)/)
    assert.match(app, /shortcut\?\.name === 'open' && shortcut\.target\) \{\s+setBrowserSettingsVisible\(false\)\s+openWidgetTarget\(shortcut\.target\)/)
    // The Local AI widget: AI Chat in its tab with the cursor in its message
    // box, by the app's own address for it, or Settings > Local AI while AI
    // is off, never a screen that can do nothing.
    assert.match(app, /shortcut\?\.name === 'local-ai'\) \{[^}]*if \(isAISettingOn\(\)\) \{\s+setBrowserSettingsVisible\(false\)\s+openWidgetTarget\(getRuntimeAppUrl\('ai'\)\)\s+setAiFocusRequest\(\(count\) => count \+ 1\)\s+\} else \{\s+setBrowserSettingsInitialPage\('ai'\)\s+setBrowserSettingsVisible\(true\)/)
    assert.match(app, /\(shortcut\?\.name === 'local-ai' && isAISettingOn\(\) && needsWorklet\(getRuntimeAppUrl\('ai'\)\)\)/)
    assert.match(app, /<AIChatScreen[\s\S]{0,900}focusRequest=\{aiFocusRequest\}/)
    // A new tab loads its address as given, so "example.com" failed to load
    // until it went through the address bar's rules first.
    assert.match(app, /const target = normalizeBrowserAddress\(\s+value,/)
    assert.match(app, /if \(!createBrowserTab\(target\)\) void loadBrowserUrl\(target\)/)
  })
})

// No page in PeerSky reaches a shortcut, any of them. A tab refuses a
// peersky:// address, by a link, a redirect, a form or a frame. What a WebView
// refuses must not then go to the phone to open: react-native-webview hands an
// address outside a WebView's originWhitelist to the phone, and the phone
// hands a peersky:// one straight back to PeerSky as a link from another app.
// Nor does an intent:// link to PeerSky go out, which Android opens the same
// way.
describe('a page in PeerSky', () => {
  const shortcuts = [...HOME_SHORTCUTS, 'search', 'open?url=https%3A%2F%2Fexample.com', 'private-search', 'burn', 'bookmarks', 'clear-p2p-data']

  test('cannot send a tab to a shortcut', () => {
    for (const name of shortcuts) {
      for (const request of [
        { navigationType: 'click', tapped: true },
        { navigationType: 'other' },
        { navigationType: 'formsubmit', tapped: true },
        { navigationType: 'other', isTopFrame: false }
      ]) {
        for (const currentSourceKind of ['web', 'hyper']) {
          const action = getBrowserRequestAction({ requestUrl: `peersky://shortcut/${name}`, currentSourceKind, appStoreLinks: true, ...request })
          assert.equal(action.action, 'block', `${name} ${currentSourceKind} ${JSON.stringify(request)}`)
        }
      }
      // A new window asks the same.
      assert.equal(getBrowserRequestAction({ requestUrl: `peersky://shortcut/${name}`, currentSourceKind: 'web' }).action, 'block', name)
    }
  })

  test('leaves no address for the phone to open by itself', async () => {
    const app = new URL('../../app/', import.meta.url)
    const files = (await readdir(app, { recursive: true })).filter((file) => file.endsWith('.tsx'))
    const webViews = []
    for (const file of files) {
      const source = await readFile(new URL(file, app), 'utf8')
      for (const [, , props] of source.matchAll(/^( *)<WebView\b([\s\S]*?)^\1\/>/gm)) webViews.push({ file, props })
    }
    // The tabs, P2PMD, the picture preview, the reader, the folder viewer,
    // PeerTunes, the picture check, the one that clears browser data and
    // AI Chat's site card.
    assert.equal(webViews.length, 9)
    for (const { file, props } of webViews) {
      assert.match(props, /\soriginWhitelist=\{\['\*'\]\}\n/, file)
    }
    // The picture preview shows web addresses only, as its list said.
    const sheet = webViews.find(({ file }) => file === 'BrowserMediaSheet.tsx').props
    assert.match(sheet, /onShouldStartLoadWithRequest=\{\(request\) => isWebUrl\(request\.url\)\}/)
  })

  test('cannot open PeerSky through an intent:// link', () => {
    for (const url of [
      'intent://shortcut/burn#Intent;scheme=peersky;end',
      'intent://shortcut/clear-p2p-data/#Intent;scheme=PeerSky;end',
      'intent://shortcut/paste#Intent;action=android.intent.action.VIEW;scheme=peer%73ky;end',
      'intent://shortcut/new-tab#Intent;scheme=https;scheme=peersky;end',
      'intent:peersky://shortcut/burn#Intent;end',
      'intent:PEERSKY://shortcut/burn#Intent;package=com.example;end',
      'intent://p2p/peerchat/#Intent;scheme=peersky;end',
      'intent://shortcut/burn#Intent;scheme=%E0%A4%A;end'
    ]) {
      assert.equal(parseAppLink(url), null, url)
    }
    // Another app's own, as before.
    for (const url of [
      'intent://scan/#Intent;scheme=zxing;package=com.example.scanner;end',
      'intent://example.com/peersky#Intent;scheme=https;package=com.example.app;end'
    ]) {
      assert.equal(parseAppLink(url)?.url, url, url)
    }
  })
})
