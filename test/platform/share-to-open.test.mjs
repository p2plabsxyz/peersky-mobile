import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'

// A link shared to PeerSky from another app on Android opens in a tab, and
// files go to PeerChat's send screen, through the same activity.

const require = createRequire(import.meta.url)
const { addShareToOpenActivity, keepNewIntent, NEW_INTENT_MARKER } = require('../../plugins/with-share-to-open.js')
const { keepAppOnBack } = require('../../plugins/with-android-back-keeps-app.js')
const read = (file) => readFile(new URL(`../../${file}`, import.meta.url), 'utf8')

const manifest = () => ({
  manifest: { application: [{ activity: [{ $: { 'android:name': '.MainActivity' } }] }] }
})

test('a windowless activity takes what is shared to PeerSky, once', () => {
  const once = addShareToOpenActivity(manifest())
  const twice = addShareToOpenActivity(once)
  const activities = twice.manifest.application[0].activity.filter((activity) => activity.$['android:name'] === '.ShareToOpenActivity')
  assert.equal(activities.length, 1)
  const [activity] = activities
  assert.equal(activity.$['android:exported'], 'true')
  assert.equal(activity.$['android:noHistory'], 'true')
  assert.equal(activity.$['android:theme'], '@android:style/Theme.Translucent.NoTitleBar')
  // One file or many, of any type, and text as before. One activity, so
  // PeerSky is in the share sheet once.
  const filters = activity['intent-filter']
  assert.deepEqual(filters.map((filter) => filter.action[0].$['android:name']), [
    'android.intent.action.SEND',
    'android.intent.action.SEND_MULTIPLE'
  ])
  for (const filter of filters) {
    assert.equal(filter.category[0].$['android:name'], 'android.intent.category.DEFAULT')
    assert.equal(filter.data[0].$['android:mimeType'], '*/*')
  }
})

test('a prebuild over an older one leaves the activity with the new filters', () => {
  const old = manifest()
  old.manifest.application[0].activity.push({
    $: { 'android:name': '.ShareToOpenActivity' },
    'intent-filter': [{ data: [{ $: { 'android:mimeType': 'text/plain' } }] }]
  })
  const [activity] = addShareToOpenActivity(old).manifest.application[0].activity.filter((item) => item.$['android:name'] === '.ShareToOpenActivity')
  assert.equal(activity['intent-filter'].length, 2)
})

test('shared files go to the app with leave to read them, and nothing else does', async () => {
  const activity = await read('plugins/templates/ShareToOpenActivity.kt.template')
  // Read nowhere here: MainActivity is handed the uris, with the link that
  // tells the app to look and leave to read them.
  assert.match(activity, /Intent\(Intent\.ACTION_VIEW, Uri\.parse\(WAKE_URL\), this, MainActivity::class\.java\)/)
  assert.match(activity, /intent\.clipData = clip\n {4}return intent\.addFlags\(Intent\.FLAG_GRANT_READ_URI_PERMISSION\)/)
  // Only what the other app gave leave to read is passed on: passing on one
  // it did not threw, and that ended PeerSky. The rest are counted.
  assert.match(activity, /\.filter \{ canRead\(it\) \}/)
  assert.match(activity, /checkUriPermission\(uri, Process\.myPid\(\), Process\.myUid\(\), Intent\.FLAG_GRANT_READ_URI_PERMISSION\)/)
  assert.match(activity, /\} catch \(_: SecurityException\) \{\n {8}startActivity\(filesIntent\(emptyList\(\), files\.size\)\)/)
  assert.match(activity, /\.putExtra\(EXTRA_FAILED, unreadable\)/)
  assert.match(activity, /val kept = files\.take\(MAX_FILES\)/)
  assert.doesNotMatch(activity, /openInputStream|contentResolver/)
  // Only content:// uris: a file:// path could name one of PeerSky's own files.
  assert.match(activity, /streams\.filter \{ it\.first\.equals\("content", ignoreCase = true\) \}/)
  assert.match(activity, /Intent\.ACTION_SEND_MULTIPLE -> /)
  const test = await read('plugins/templates/ShareToOpenActivityTest.kt.template')
  assert.match(test, /fun takesOnlyFilesAnotherAppHandsOver\(\)/)
})

test('it opens the link in the app as a tapped link would, and is in the build', async () => {
  const activity = await read('plugins/templates/ShareToOpenActivity.kt.template')
  assert.match(activity, /Intent\(Intent\.ACTION_VIEW, Uri\.parse\(link\), this, MainActivity::class\.java\)/)
  assert.match(activity, /Regex\("\(\?:https\?\|hyper\|peersky\):\/\/\[\^\\\\s<>\\"\]\+"/)
  assert.match(activity, /finish\(\)/)
  const app = JSON.parse(await read('app.json'))
  assert.ok(app.expo.plugins.includes('./plugins/with-share-to-open'))
})

// A file shared after Android ended PeerSky in the background reached
// MainActivity as a new intent before React Native was up, which dropped it:
// the send screen showed nothing, or the share that first opened PeerSky.
// MainActivity now keeps each new intent as its own, for the app to read.
test('a share or link that comes while PeerSky starts is kept', () => {
  const template = 'package xyz.p2plabs.peersky\nimport android.os.Bundle\n\nclass MainActivity : ReactActivity() {\n  override fun getMainComponentName(): String = "main"\n}\n'
  const source = keepNewIntent(keepAppOnBack(template))
  assert.ok(source.startsWith('package xyz.p2plabs.peersky\nimport android.content.Intent\nimport android.os.Bundle\n'))
  assert.ok(source.includes(NEW_INTENT_MARKER))
  assert.match(source, /override fun onNewIntent\(intent: Intent\) \{\n {4}setIntent\(intent\)\n {4}super\.onNewIntent\(intent\)\n {2}\}\n\}\n$/)
  assert.match(source, /override fun invokeDefaultOnBackPressed\(\)/)
  assert.equal(keepNewIntent(source), source)
  assert.equal(source.split('import android.content.Intent').length, 2)
  assert.throws(() => keepNewIntent(template.replace('}\n', '  override fun onNewIntent(intent: Intent) {}\n}\n')), /already has onNewIntent/)
})
