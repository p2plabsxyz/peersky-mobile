import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'

import { SHARE_EXTENSION_TEXT } from '../../app/i18n/native-strings.mjs'
import { LANGUAGES, SOURCE_LANGUAGE } from '../../app/i18n/languages.mjs'
import {
  MAX_SHARED_BATCH_BYTES,
  MAX_SHARED_FILE_BYTES,
  MAX_SHARED_FILES,
  MAX_SHARED_NAME_LENGTH,
  SHARE_INBOX_URL
} from '../../app/peerchat/shared-files.mjs'
import { shareExtensionCatalog } from '../../scripts/i18n.mjs'

// The native halves of sharing files to PeerSky: the iOS share extension
// (targets/share), the module that takes its files into the app on both
// platforms (modules/peersky-share-inbox), and Android's share activity.

const require = createRequire(import.meta.url)
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const appJson = require('../../app.json').expo
const targetConfig = require('../../targets/share/expo-target.config.js')

const extension = await read('targets/share/ShareViewController.swift')
const extensionFiles = await read('targets/share/SharedFiles.swift')
const iosModule = await read('modules/peersky-share-inbox/ios/PeerSkyShareInboxModule.swift')
const androidModule = await read('modules/peersky-share-inbox/android/src/main/java/xyz/p2plabs/peersky/shareinbox/PeerSkyShareInboxModule.kt')
const androidNames = await read('modules/peersky-share-inbox/android/src/main/java/xyz/p2plabs/peersky/shareinbox/SharedFileNames.kt')
const activity = await read('plugins/templates/ShareToOpenActivity.kt.template')

test('the share extension is its own target in the App Group the app is in', () => {
  const config = targetConfig(appJson)
  assert.equal(config.type, 'share')
  assert.equal(config.bundleIdentifier, '.share')
  assert.equal(config.displayName, 'PeerSky')
  // Not PeerSkyShare: that is the app's own share sheet module's folder.
  assert.equal(config.name, 'PeerSkyShareExtension')
  assert.equal(config.deploymentTarget, appJson.plugins.find((plugin) => plugin[0] === 'expo-build-properties')[1].ios.deploymentTarget)
  assert.deepEqual(
    config.entitlements['com.apple.security.application-groups'],
    appJson.ios.entitlements['com.apple.security.application-groups']
  )
  assert.ok(appJson.plugins.includes('@bacons/apple-targets'))
  const group = appJson.ios.entitlements['com.apple.security.application-groups'][0]
  assert.match(extensionFiles, new RegExp(`static let appGroup = "${group}"`))
  assert.match(iosModule, new RegExp(`static let appGroup = "${group}"`))
})

test('it is offered for files of any type, one or several, and not for links or words', async () => {
  const plist = await read('targets/share/Info.plist')
  assert.match(plist, /<string>com\.apple\.share-services<\/string>/)
  assert.match(plist, /<string>\$\(PRODUCT_MODULE_NAME\)\.ShareViewController<\/string>/)
  const rule = plist.match(/<key>NSExtensionActivationRule<\/key>\s*<string>([\s\S]*?)<\/string>/)[1]
  assert.doesNotMatch(rule, /TRUEPREDICATE/, 'App Review refuses an extension offered for everything')
  assert.match(rule, /UTI-CONFORMS-TO "public\.file-url"/)
  assert.match(rule, /UTI-CONFORMS-TO "public\.data"/)
  assert.match(rule, /AND NOT \(ANY \$attachment\.registeredTypeIdentifiers UTI-CONFORMS-TO "public\.url"\)/)
  assert.match(rule, /AND NOT \(ANY \$attachment\.registeredTypeIdentifiers UTI-CONFORMS-TO "public\.plain-text"\)/)
  // At least one file, and no more than PeerChat takes in one send. iOS
  // never matches a rule that uses BETWEEN, so the counts are compared.
  assert.doesNotMatch(rule, /BETWEEN/)
  assert.match(rule, new RegExp(`^extensionItems\\.@count &lt;= ${MAX_SHARED_FILES} AND SUBQUERY \\(`))
  assert.match(rule, new RegExp(`\\$extensionItem\\.attachments\\.@count &lt;= ${MAX_SHARED_FILES} AND SUBQUERY \\(`))
  assert.match(rule, /\)\.@count &gt;= 1\n\)\.@count &gt;= 1$/)
  // The same rule in code, for what the rule lets through.
  assert.match(extensionFiles, /type\.conforms\(to: \.data\) && !type\.conforms\(to: \.url\) && !type\.conforms\(to: \.plainText\)/)
})

test('the extension and both platforms keep the same limits as the app', () => {
  const gib = (count) => `${count} \\* 1024 \\* 1024 \\* 1024`
  assert.equal(MAX_SHARED_FILE_BYTES, 4 * 1024 ** 3)
  assert.equal(MAX_SHARED_BATCH_BYTES, 8 * 1024 ** 3)
  for (const source of [extensionFiles, iosModule]) {
    assert.match(source, new RegExp(`static let maxFiles = ${MAX_SHARED_FILES}\\b`))
    assert.match(source, new RegExp(`static let maxFileBytes: Int64 = ${gib(4)}`))
    assert.match(source, new RegExp(`static let maxBatchBytes: Int64 = ${gib(8)}`))
    assert.match(source, new RegExp(`static let maxNameLength = ${MAX_SHARED_NAME_LENGTH}\\b`))
  }
  assert.match(androidNames, new RegExp(`const val MAX_FILES = ${MAX_SHARED_FILES}\\b`))
  assert.match(androidNames, /const val MAX_FILE_BYTES = 4L \* 1024 \* 1024 \* 1024/)
  assert.match(androidNames, /const val MAX_BATCH_BYTES = 8L \* 1024 \* 1024 \* 1024/)
  assert.match(androidNames, new RegExp(`const val MAX_NAME_LENGTH = ${MAX_SHARED_NAME_LENGTH}\\b`))
  assert.match(activity, new RegExp(`const val MAX_FILES = ${MAX_SHARED_FILES}\\b`))
})

test('both platforms open the app with the same link and hand over the same extras', () => {
  assert.match(extension, new RegExp(`URL\\(string: "${SHARE_INBOX_URL}"\\)`))
  assert.match(activity, new RegExp(`const val WAKE_URL = "${SHARE_INBOX_URL}"`))
  assert.match(androidModule, new RegExp(`const val WAKE_URL = "${SHARE_INBOX_URL}"`))
  for (const name of ['EXTRA_SHARE_ID', 'EXTRA_SKIPPED', 'EXTRA_FAILED']) {
    const pattern = new RegExp(`const val ${name} = "([^"]+)"`)
    assert.equal(activity.match(pattern)[1], androidModule.match(pattern)[1], name)
  }
})

test('the extension copies before it opens the app, and cancel leaves nothing', () => {
  // The manifest goes last, so a half copied batch is never taken.
  const manifest = extension.indexOf('try data.write(to: folder.appendingPathComponent(SharedFiles.manifestName), options: .atomic)')
  const open = extension.indexOf('    openApp()\n  }')
  assert.ok(manifest > 0 && open > manifest)
  assert.match(extension, /cancelled = true\n {6}removeBatch\(\)\n {6}finish\(cancel: true\)/)
  // When the app does not open, the files wait and the card says so.
  assert.match(extension, /application\.open\(Self\.wakeURL, options: \[:\]\)/)
  assert.match(extension, /self\.show\(\.openApp\)/)
  // A folder, a link or an empty file is not one file to send.
  assert.match(extensionFiles, /guard values\.isRegularFile == true, values\.isSymbolicLink != true else \{ throw Failure\.unreadable \}/)
})

test('the app takes only plain files from a finished batch, into its own cache', () => {
  assert.match(iosModule, /static let stagingFolder = "peersky-share"/)
  assert.match(iosModule, /\.urls\(for: \.cachesDirectory, in: \.userDomainMask\)/)
  // A stored file is a number, never a path.
  assert.match(iosModule, /stored\.range\(of: "\^\[0-9\]\{1,2\}\$", options: \.regularExpression\) != nil/)
  assert.match(iosModule, /values\.isRegularFile == true, values\.isSymbolicLink != true/)
  assert.match(iosModule, /var name = cleanName\(entry\["name"\] as\? String \?\? ""\)/)
  // Sizes are the files' own, not what the manifest says.
  assert.doesNotMatch(iosModule, /entry\["size"\]/)
  assert.match(iosModule, /isBatchId\(id\), values\?\.isDirectory == true, values\?\.isSymbolicLink != true/)

  assert.match(androidModule, /private const val STAGING_FOLDER = "peersky-share"/)
  assert.match(androidModule, /File\(context\.cacheDir, STAGING_FOLDER\)/)
  // Never a file path, and never one of PeerSky's own providers.
  assert.match(androidModule, /if \(uri\.scheme != "content" \|\| isOwnProvider\(context, uri\)\) \{/)
  assert.match(androidModule, /provider\?\.packageName == context\.packageName/)
  // The limit holds however long the stream runs.
  assert.match(androidModule, /if \(written > limit\) throw TooBig\(\)/)
  assert.match(androidModule, /SharedFileNames\.clean\(shownName\)/)
  assert.match(androidModule, /intent\.removeExtra\(EXTRA_SHARE_ID\)/)
})

// Android starts PeerSky again with the intent that first opened it: from
// Recents, or after it ended PeerSky in the background. A share that opened
// it came back on the send screen with files already sent. Each is taken once.
test('an Android share is taken once, in this run or a later one', () => {
  assert.match(androidModule, /if \(!takeOnce\(context, id!!\)\) return\n {6}pending\.add\(/)
  assert.match(androidModule, /SharedFileNames\.takenWith\(store\.getString\(TAKEN_KEY, null\), id\) \?: return false/)
  assert.match(androidModule, /context\.getSharedPreferences\(TAKEN_STORE, Context\.MODE_PRIVATE\)/)
  assert.doesNotMatch(androidModule, /seen\.add/)
  assert.match(androidNames, /val taken = \(stored \?: ""\)\.split\(','\)\.filter \{ isBatchId\(it\) \}/)
  assert.match(androidNames, /return \(taken \+ id\)\.takeLast\(MAX_TAKEN\)/)
})

test('the module is built on both platforms', async () => {
  const config = JSON.parse(await read('modules/peersky-share-inbox/expo-module.config.json'))
  assert.deepEqual(config.platforms, ['apple', 'android'])
  assert.deepEqual(config.apple.modules, ['PeerSkyShareInboxModule'])
  assert.deepEqual(config.android.modules, ['xyz.p2plabs.peersky.shareinbox.PeerSkyShareInboxModule'])
  const podspec = await read('modules/peersky-share-inbox/ios/PeerSkyShareInbox.podspec')
  // The pod's Swift module must not answer to the extension's name.
  assert.match(podspec, /s\.name {11}= 'PeerSkyShareInbox'/)
  const gradle = await read('modules/peersky-share-inbox/android/build.gradle')
  assert.match(gradle, /namespace "xyz\.p2plabs\.peersky\.shareinbox"/)
  assert.match(gradle, /testImplementation 'junit:junit:4\.13\.2'/)
  const tests = await readdir(new URL('../../modules/peersky-share-inbox/android/src/test/java/xyz/p2plabs/peersky/shareinbox/', import.meta.url))
  assert.deepEqual(tests, ['SharedFileNamesTest.kt'])
})

test('the extension\'s words are in every language', async () => {
  assert.equal(await read('targets/share/Localizable.xcstrings'), shareExtensionCatalog(), 'run node scripts/i18n.mjs --write')
  const catalog = JSON.parse(await read('targets/share/Localizable.xcstrings'))
  for (const text of SHARE_EXTENSION_TEXT) {
    for (const { code } of LANGUAGES) {
      if (code === SOURCE_LANGUAGE) continue
      assert.ok(catalog.strings[text]?.localizations?.[code]?.stringUnit?.value, `${code}: ${text}`)
    }
  }
  // Every text the extension shows is one of those, or its name.
  const shown = new Set([...extension.matchAll(/String\(localized: "([^"]+)"\)/g)].map((match) => match[1]))
  assert.ok(shown.size >= 6)
  for (const text of shown) assert.ok(SHARE_EXTENSION_TEXT.includes(text), text)
  for (const text of SHARE_EXTENSION_TEXT) assert.ok(shown.has(text), text)
  assert.match(extension, /titleLabel\.text = "PeerSky"/)
})
