const { withAndroidManifest, withDangerousMod, withMainActivity } = require('@expo/config-plugins')
const fs = require('node:fs')
const path = require('node:path')

// What another app shares to PeerSky. Files, photos and videos, one or many
// and of any type, go to PeerChat's send screen; a link opens in PeerSky, the
// way other browsers take one from the share sheet. A small activity with no
// window takes the share and opens the app: with the files, which
// modules/peersky-share-inbox copies in, or with the link as if it had been
// tapped, which app/incoming-links.ts already handles. One activity for both,
// so PeerSky is in the share sheet once.
//
// Android only. On iOS the share extension in targets/share takes files.
const ACTIVITY_NAME = '.ShareToOpenActivity'
const TEMPLATE_DIRECTORY = path.join(__dirname, 'templates')
const SOURCE_FILE = 'ShareToOpenActivity.kt'
const TEST_FILE = 'ShareToOpenActivityTest.kt'
const SHARE_ACTIONS = ['android.intent.action.SEND', 'android.intent.action.SEND_MULTIPLE']

// A share or a link that comes while Android starts PeerSky again, after it
// ended PeerSky in the background, reaches MainActivity before React Native is
// up, and React Native drops it. Kept as the activity's intent, the app reads
// it once it is up (modules/peersky-share-inbox and the launch link).
const NEW_INTENT_MARKER = '// PeerSky: a share or link that comes while PeerSky starts is kept'
const NEW_INTENT_OVERRIDE = `  ${NEW_INTENT_MARKER} (plugins/with-share-to-open.js).
  override fun onNewIntent(intent: Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }`

function addShareToOpenActivity (manifest) {
  const application = manifest.manifest.application?.[0]
  if (!application) throw new Error('Unable to find the application to open shared links in.')
  application.activity = application.activity || []
  application.activity = application.activity.filter((activity) => activity.$?.['android:name'] !== ACTIVITY_NAME)

  application.activity.push({
    $: {
      'android:name': ACTIVITY_NAME,
      'android:exported': 'true',
      'android:excludeFromRecents': 'true',
      'android:noHistory': 'true',
      'android:taskAffinity': '',
      'android:theme': '@android:style/Theme.Translucent.NoTitleBar'
    },
    'intent-filter': SHARE_ACTIONS.map((action) => ({
      action: [{ $: { 'android:name': action } }],
      category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
      data: [{ $: { 'android:mimeType': '*/*' } }]
    }))
  })
  return manifest
}

/** MainActivity.kt keeping each new intent as its own, once. */
function keepNewIntent (source) {
  if (source.includes(NEW_INTENT_MARKER)) return source
  if (source.includes('fun onNewIntent(')) throw new Error('with-share-to-open: MainActivity already has onNewIntent')
  const end = source.lastIndexOf('}')
  if (!/^package [^\n]+\n/.test(source) || end === -1) throw new Error('with-share-to-open: MainActivity class not found')
  const body = source.includes('import android.content.Intent\n')
    ? source.slice(0, end)
    : source.slice(0, end).replace(/^package [^\n]+\n/, (line) => `${line}import android.content.Intent\n`)
  return `${body.trimEnd()}\n\n${NEW_INTENT_OVERRIDE}\n}\n`
}

module.exports = function withShareToOpen (config) {
  config = withAndroidManifest(config, (androidConfig) => {
    androidConfig.modResults = addShareToOpenActivity(androidConfig.modResults)
    return androidConfig
  })

  config = withMainActivity(config, (androidConfig) => {
    if (androidConfig.modResults.language !== 'kt') {
      throw new Error('with-share-to-open: MainActivity is expected in Kotlin')
    }
    androidConfig.modResults.contents = keepNewIntent(androidConfig.modResults.contents)
    return androidConfig
  })

  return withDangerousMod(config, ['android', async (androidConfig) => {
    const packageName = androidConfig.android?.package
    if (!packageName) throw new Error('Android package name is required to open shared links.')
    const sourceDirectory = path.join(
      androidConfig.modRequest.platformProjectRoot,
      'app/src/main/java',
      ...packageName.split('.')
    )
    const testDirectory = path.join(
      androidConfig.modRequest.platformProjectRoot,
      'app/src/test/java',
      ...packageName.split('.')
    )
    writeFromTemplate(sourceDirectory, SOURCE_FILE, packageName)
    writeFromTemplate(testDirectory, TEST_FILE, packageName)
    return androidConfig
  }])
}

function writeFromTemplate (directory, filename, packageName) {
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(
    path.join(directory, filename),
    fs.readFileSync(path.join(TEMPLATE_DIRECTORY, `${filename}.template`), 'utf8')
      .replaceAll('__PACKAGE_NAME__', packageName)
  )
}

module.exports.addShareToOpenActivity = addShareToOpenActivity
module.exports.keepNewIntent = keepNewIntent
module.exports.NEW_INTENT_MARKER = NEW_INTENT_MARKER
