import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { describe, test } from 'node:test'
import { gunzipSync } from 'node:zlib'

import { HOME_SHORTCUTS, parseHomeShortcut, parsePeerTunesWidgetTap } from '../../app/home-shortcuts.mjs'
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

  // Marked as something done in the app, a quick action that started it
  // opened the app without the tabs from last time.
  test('go on top of last time\'s tabs', () => {
    assert.match(app, /if \(parseHomeShortcut\(url\)\) \{\s+setPendingHomeShortcutUrl\(url\)\s+return\s+\}/)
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
