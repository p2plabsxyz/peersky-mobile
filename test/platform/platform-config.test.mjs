import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { addMulticastLock } = require('../../plugins/with-lan-discovery.js')

const ANDROID_LOOPBACK_CLEARTEXT_PLUGIN = './plugins/with-android-loopback-cleartext'
const LAN_DISCOVERY_PLUGIN = './plugins/with-lan-discovery'
const PEERCHAT_BACKGROUND_PLUGIN = './plugins/with-peerchat-background'
const EXPO_NOTIFICATIONS_PLUGIN = 'expo-notifications'
const EXPO_AUDIO_PLUGIN = 'expo-audio'
const REPO_ROOT = new URL('../../', import.meta.url)
const ANDROID_LOOPBACK_CLEARTEXT_PLUGIN_FILE = repoFile('plugins/with-android-loopback-cleartext.js')
const LAN_DISCOVERY_PLUGIN_FILE = repoFile('plugins/with-lan-discovery.js')

describe('mobile platform runtime configuration', () => {
  it('allows browser rotation according to the device orientation setting', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))

    assert.equal(appJson.expo?.orientation, 'default')
  })

  it('keeps Android cleartext scoped to loopback only', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const plugins = appJson.expo?.plugins || []
    const plugin = await readFile(ANDROID_LOOPBACK_CLEARTEXT_PLUGIN_FILE, 'utf8')

    assert.equal(hasExpoPlugin(plugins, ANDROID_LOOPBACK_CLEARTEXT_PLUGIN), true)
    assert.match(plugin, /android:networkSecurityConfig'] = '@xml\/network_security_config'/)
    assert.match(plugin, /delete applicationAttributes\['android:usesCleartextTraffic'\]/)
    assert.match(plugin, /<base-config cleartextTrafficPermitted="false" \/>/)
    assert.match(plugin, /<domain-config cleartextTrafficPermitted="true">/)
    assert.match(plugin, /<domain includeSubdomains="false">localhost<\/domain>/)
    assert.match(plugin, /<domain includeSubdomains="false">127\.0\.0\.1<\/domain>/)
    assert.doesNotMatch(plugin, /0\.0\.0\.0/)
    assert.doesNotMatch(plugin, /192\.168\./)
  })

  // Restoring a backup onto another phone gave it this phone's keys, and it
  // then wrote to the same feeds. iCloud also got every cached P2P store.
  it('keeps keys, chats and P2P stores out of OS backups', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    assert.equal(hasExpoPlugin(appJson.expo?.plugins || [], './plugins/with-no-device-backup'), true)

    const plugin = await readFile(repoFile('plugins/with-no-device-backup.js'), 'utf8')
    assert.match(plugin, /attributes\['android:allowBackup'\] = 'false'/)
    assert.match(plugin, /attributes\['android:dataExtractionRules'\] = '@xml\/data_extraction_rules'/)
    for (const section of ['cloud-backup', 'device-transfer']) {
      const rules = plugin.slice(plugin.indexOf(`<${section}>`), plugin.indexOf(`</${section}>`))
      for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) {
        assert.match(rules, new RegExp(`<exclude domain="${domain}" path="\\." />`), `${section} ${domain}`)
      }
    }

    const ios = await readFile(repoFile('plugins/templates/PeerSkyBackupExclusion.m.template'), 'utf8')
    assert.match(ios, /NSDocumentDirectory/)
    assert.match(ios, /setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey/)
    assert.match(ios, /UIApplicationDidFinishLaunchingNotification/)
  })

  // Apple refuses a build that uses a required-reason API without saying why.
  // Bare stats files and reads the clock, React Native keeps user defaults,
  // and a backup checks free space before it writes.
  it('declares why it uses each required-reason API, and that it collects nothing', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const manifest = appJson.expo?.ios?.privacyManifests
    const reasons = Object.fromEntries(manifest.NSPrivacyAccessedAPITypes.map((entry) => [
      entry.NSPrivacyAccessedAPIType.replace('NSPrivacyAccessedAPICategory', ''),
      entry.NSPrivacyAccessedAPITypeReasons
    ]))
    assert.deepEqual(reasons, {
      // Not 0A2A.1: Apple keeps that one for SDKs that wrap the API, and
      // expo-file-system declares it in its own manifest.
      FileTimestamp: ['C617.1', '3B52.1'],
      // 1C8F.1: the App Group defaults the home screen widgets read.
      UserDefaults: ['CA92.1', '1C8F.1'],
      DiskSpace: ['E174.1', '85F4.1'],
      SystemBootTime: ['35F9.1']
    })
    assert.deepEqual(manifest.NSPrivacyCollectedDataTypes, [])
    assert.equal(manifest.NSPrivacyTracking, false)
  })

  // A WebView cannot list audio outputs, so PeerTunes' Bluetooth mark never
  // showed on a phone. A native module reads the route instead, with no new
  // permission on either system.
  it('reads the audio route natively for the PeerTunes Bluetooth mark', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    assert.equal(hasExpoPlugin(appJson.expo?.plugins || [], './plugins/with-audio-route'), true)

    const ios = await readFile(repoFile('plugins/templates/PeerSkyAudioRoute.m.template'), 'utf8')
    assert.match(ios, /RCT_EXPORT_MODULE\(PeerSkyAudioRoute\)/)
    assert.match(ios, /AVAudioSessionPortBluetoothA2DP/)
    assert.match(ios, /currentRoute\.outputs/)

    const android = await readFile(repoFile('plugins/templates/PeerSkyAudioRouteModule.kt.template'), 'utf8')
    assert.match(android, /override fun getName\(\) = "PeerSkyAudioRoute"/)
    assert.match(android, /getDevices\(AudioManager\.GET_DEVICES_OUTPUTS\)/)
    assert.match(android, /TYPE_BLUETOOTH_A2DP/)
    assert.doesNotMatch(android, /BLUETOOTH_CONNECT/)

    const plugin = await readFile(repoFile('plugins/with-audio-route.js'), 'utf8')
    assert.match(plugin, /add\(PeerSkyAudioRoutePackage\(\)\)/)
  })

  it('keeps iOS local networking scoped to localhost support, not arbitrary HTTP', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const ats = appJson.expo?.ios?.infoPlist?.NSAppTransportSecurity

    assert.equal(ats?.NSAllowsLocalNetworking, true)
    assert.notEqual(ats?.NSAllowsArbitraryLoads, true)
  })

  it('declares browser permissions and Android web-link handling', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const android = appJson.expo?.android
    const infoPlist = appJson.expo?.ios?.infoPlist

    assert.deepEqual(android?.permissions, [
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_WIFI_STATE',
      'android.permission.CAMERA',
      'android.permission.CHANGE_WIFI_MULTICAST_STATE',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
      'android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING',
      'android.permission.RECORD_AUDIO'
    ])
    // Template and library permissions nothing in the app uses. Each one is a
    // question a store review asks.
    assert.deepEqual(android?.blockedPermissions, [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.REQUEST_INSTALL_PACKAGES',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.WRITE_EXTERNAL_STORAGE'
    ])
    assert.equal(android?.intentFilters?.length, 1)
    assert.deepEqual(android.intentFilters[0]?.category, ['BROWSABLE', 'DEFAULT'])
    assert.deepEqual(
      android.intentFilters[0]?.data?.map((entry) => entry.scheme),
      ['http', 'https']
    )
    assert.match(infoPlist?.NSCameraUsageDescription, /website you visit/i)
    assert.match(infoPlist?.NSLocationWhenInUseUsageDescription, /website you visit/i)
    assert.match(infoPlist?.NSMicrophoneUsageDescription, /website you visit/i)
    // Long-pressing a picture on a page and choosing Save to Photos asks only
    // to add to the library with this. Without it iOS asked for the whole
    // library, with the attach-a-picture reason, and the save did not happen.
    assert.match(infoPlist?.NSPhotoLibraryAddUsageDescription, /Save to Photos/)
    // Apple rejects a browser asking for the whole photo library, and the
    // picker needs no permission. expo-image-picker's plugin, which Expo adds
    // on its own, puts the key back unless told not to.
    assert.equal(infoPlist?.NSPhotoLibraryUsageDescription, undefined)
    assert.deepEqual(
      appJson.expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-image-picker')?.[1],
      { photosPermission: false }
    )
    // All of PeerSky's encryption is standard and published as open source,
    // which US export rules leave out. Saying true makes App Store Connect
    // refuse the upload (ITMS-90592) until it has approved documentation.
    assert.equal(infoPlist?.ITSAppUsesNonExemptEncryption, false)
  })

  // Apple granted the managed default browser entitlement for
  // xyz.p2plabs.peersky. It comes with rules: http and https in the
  // Info.plist, no Universal Links of its own, and none of the Info.plist keys
  // below, which Apple rejects a browser for.
  it('can be the default browser on iOS, within Apple\'s rules for one', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const ios = appJson.expo?.ios
    assert.equal(ios?.entitlements?.['com.apple.developer.web-browser'], true)
    assert.equal(ios?.entitlements?.['com.apple.developer.associated-domains'], undefined)
    assert.equal(ios?.associatedDomains, undefined)
    for (const key of [
      'NSPhotoLibraryUsageDescription',
      'NSLocationAlwaysUsageDescription',
      'NSLocationAlwaysAndWhenInUseUsageDescription',
      'NSHomeKitUsageDescription',
      'NSBluetoothAlwaysUsageDescription',
      'NSBluetoothPeripheralUsageDescription',
      'NSHealthShareUsageDescription',
      'NSHealthUpdateUsageDescription',
      'NSHealthClinicalHealthRecordsShareUsageDescription'
    ]) {
      assert.equal(ios?.infoPlist?.[key], undefined, key)
    }
    assert.ok(appJson.expo.plugins.includes('./plugins/with-hyper-links'))
    const { addWebSchemesToInfoPlist } = require('../../plugins/with-hyper-links.js')
    const schemes = addWebSchemesToInfoPlist({}).CFBundleURLTypes.flatMap((type) => type.CFBundleURLSchemes)
    assert.deepEqual(schemes, ['http', 'https'])

    // Settings > General > Default browser is on both phones. iOS has no
    // link to the choice itself, so the row opens the Settings app, where
    // Apps, Default Apps, Browser App lists PeerSky (checked on iOS 26.5).
    const general = await readFile(repoFile('app/settings/General.tsx'), 'utf8')
    assert.match(general, /\{\(Platform\.OS === 'android' \|\| Platform\.OS === 'ios'\) && \(\s*<SettingsSection title=\{t\('Default browser'\)\}>/)
    assert.match(general, /if \(Platform\.OS === 'ios'\) await Linking\.openSettings\(\)\s*else await Linking\.sendIntent\('android\.settings\.MANAGE_DEFAULT_APPS_SETTINGS'\)/)
  })

  it('includes store build profiles and user-facing policy links', async () => {
    const easJson = JSON.parse(await readFile(repoFile('eas.json'), 'utf8'))
    const settings = await readFile(repoFile('app/settings/SettingsScreen.tsx'), 'utf8')
    const privacySettings = await readFile(repoFile('app/settings/Privacy.tsx'), 'utf8')
    const privacyPolicy = await readFile(repoFile('PRIVACY.md'), 'utf8')
    const contentReport = await readFile(repoFile('.github/ISSUE_TEMPLATE/content-report.yml'), 'utf8')

    assert.equal(easJson.cli?.appVersionSource, 'remote')
    assert.equal(easJson.build?.production?.autoIncrement, true)
    assert.deepEqual(easJson.submit?.production, {})
    assert.match(privacySettings, /blob\/main\/PRIVACY[.]md/)
    // One address in the app, for feedback, a bug, or content that needs
    // taking down. The issue template is still the public route, linked from
    // the privacy policy, and it does not need a GitHub account to write in.
    assert.match(settings, /mailto:\$\{FEEDBACK_EMAIL\}/)
    assert.match(settings, /Send feedback/)
    assert.doesNotMatch(settings, /Report harmful content/)
    assert.match(privacyPolicy, /contact@p2plabs[.]xyz/)
    // Both store forms say nothing is collected, so the policy says scans stay
    // on the phone.
    assert.match(privacyPolicy, /QR codes are read on your phone, and nothing about a scan is sent anywhere/)
    assert.match(privacyPolicy, /issues\/new[?]template=content-report[.]yml/)
    assert.match(contentReport, /name: Report harmful content/)
  })

  it('reads QR codes with ZXing and keeps Google ML Kit out of the Android app', async () => {
    const packageJson = JSON.parse(await readFile(repoFile('package.json'), 'utf8'))
    const patchName = (await readdir(repoFile('patches/'))).find((name) => /^expo-camera\+[\d.]+[.]patch$/.test(name))
    assert.ok(patchName, 'patches/ has an expo-camera patch')
    const patch = await readFile(repoFile(`patches/${patchName}`), 'utf8')

    // ML Kit sends Google usage data and has no switch to stop it, so it must
    // not ship. Expo uses its prebuilt expo-camera, ML Kit and all, unless the
    // app asks for a build from source, and only that build has the patch.
    assert.ok(packageJson.expo?.autolinking?.android?.buildFromSource?.includes('expo-camera'))
    assert.match(patch, /^\+\s*compileOnly "com[.]google[.]mlkit:barcode-scanning:/m)
    assert.match(patch, /^\+\s*compileOnly "com[.]google[.]android[.]gms:play-services-code-scanner:/m)
    assert.match(patch, /^\+\s*implementation "com[.]google[.]zxing:core:/m)
    // Without this entry Google Play services never downloads ML Kit's scanner.
    assert.match(patch, /^-\s*android:name="com[.]google[.]mlkit[.]vision[.]DEPENDENCIES"$/m)
    assert.doesNotMatch(patch, /^\+.*android:name="com[.]google[.]mlkit/m)
    // The camera view attaches the ZXing reader, and nothing waits for ML Kit
    // before turning scanning on.
    assert.match(patch, /^\+\s*ZxingBarcodeAnalyzer[.]executor,$/m)
    assert.match(patch, /^-\s*if \(shouldScanBarcodes && CameraUtils[.]isMLKitBarcodeScannerAvailable\(\)\) \{$/m)
    assert.match(patch, /^-\s*if \(!CameraUtils[.]isMLKitBarcodeScannerAvailable\(\)\) \{\n-\s*view[.]setShouldScanBarcodes\(false\)$/m)
  })

  it('configures native local notifications for PeerChat', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const plugins = appJson.expo?.plugins || []
    const notificationPlugin = plugins.find((plugin) => (
      Array.isArray(plugin) && plugin[0] === EXPO_NOTIFICATIONS_PLUGIN
    ))

    assert.deepEqual(notificationPlugin, [
      EXPO_NOTIFICATIONS_PLUGIN,
      {
        color: '#1f6fd1',
        defaultChannel: 'peerchat-messages-v2',
        icon: './assets/images/notification-icon.png'
      }
    ])
    assert.equal(hasExpoPlugin(plugins, EXPO_AUDIO_PLUGIN), true)
    // PeerTunes plays through its WebView. iOS keeps it going with the audio
    // background mode, Android with PeerTunes' own playback service
    // (plugins/with-audio-route.js), so expo-audio's media service stays off.
    const audioPlugin = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === EXPO_AUDIO_PLUGIN)
    assert.equal(audioPlugin?.[1]?.enableBackgroundPlayback, false)
    assert.deepEqual(appJson.expo?.ios?.infoPlist?.UIBackgroundModes, ['audio'])
    assert.equal(hasExpoPlugin(plugins, PEERCHAT_BACKGROUND_PLUGIN), true)
    assert.equal(appJson.expo?.android?.softwareKeyboardLayoutMode, 'resize')
    const backgroundPlugin = await readFile(repoFile('plugins/with-peerchat-background.js'), 'utf8')
    const backgroundService = await readFile(
      repoFile('plugins/templates/PeerChatBackgroundService.kt.template'),
      'utf8'
    )
    const backgroundModule = await readFile(
      repoFile('plugins/templates/PeerChatBackgroundModule.kt.template'),
      'utf8'
    )
    assert.match(backgroundPlugin, /FOREGROUND_SERVICE_REMOTE_MESSAGING/)
    assert.match(backgroundPlugin, /foregroundServiceType': 'remoteMessaging'/)
    assert.match(backgroundService, /startForeground\(NOTIFICATION_ID, notification\)/)
    // Sticky, so one reclaim on a low-memory phone is not permanent.
    assert.match(backgroundService, /return START_STICKY/)
    assert.doesNotMatch(backgroundService, /START_NOT_STICKY/)
    assert.match(backgroundService, /onTaskRemoved/)
    // A one-minute sweep. Messages arrive over the live connection; a five
    // second wakeup loop is what an aggressive power manager kills first.
    const heartbeat = backgroundService.match(/HEARTBEAT_INTERVAL_MS = ([0-9_]+)L/)
    assert.ok(heartbeat, 'heartbeat interval not found')
    assert.ok(Number(heartbeat[1].replaceAll('_', '')) >= 60_000, 'heartbeat is too frequent')

    // A reboot or an app update must not end the background connection.
    assert.match(backgroundPlugin, /RECEIVE_BOOT_COMPLETED/)
    assert.match(backgroundPlugin, /PeerChatBootReceiver[.]kt/)
    const bootReceiver = await readFile(
      repoFile('plugins/templates/PeerChatBootReceiver.kt.template'),
      'utf8'
    )
    assert.match(bootReceiver, /ACTION_BOOT_COMPLETED/)
    assert.match(bootReceiver, /isWanted\(context\)/)
    // Android limits which service types may start from a boot broadcast, and
    // an uncaught refusal inside a receiver crashes the app at boot.
    assert.match(bootReceiver, /try \{[\s\S]*startForegroundService[\s\S]*catch \(error: Exception\)/)
    assert.match(backgroundService, /try \{[\s\S]*startForegroundService[\s\S]*catch \(error: Exception\)/)
    // The system broadcasts from its own uid, so a non-exported receiver never
    // runs. Both actions are protected broadcasts and cannot be forged.
    const { addPeerChatBackgroundManifest } = await import('../../plugins/with-peerchat-background.js')
    const manifest = addPeerChatBackgroundManifest({ application: [{}] })
    const receiver = manifest.application[0].receiver
      .find((entry) => entry.$['android:name'] === '.PeerChatBootReceiver')
    assert.equal(receiver.$['android:exported'], 'true')
    assert.deepEqual(
      receiver['intent-filter'][0].action.map((entry) => entry.$['android:name']),
      ['android.intent.action.BOOT_COMPLETED', 'android.intent.action.MY_PACKAGE_REPLACED']
    )

    // Samsung's sleeping apps layer sits above Doze, so this is asked for too.
    assert.match(backgroundModule, /isIgnoringBatteryOptimizations/)
    assert.match(backgroundModule, /ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS/)
    assert.match(backgroundModule, /SoundPool[.]Builder/)
    // Send and receive sounds follow the media volume, which the volume
    // buttons change; on the system stream they rode the ringer instead. On
    // silent or vibrate they stay quiet, as the ringer stream used to keep them.
    assert.match(backgroundModule, /setUsage\(AudioAttributes[.]USAGE_MEDIA\)/)
    assert.doesNotMatch(backgroundModule, /USAGE_ASSISTANCE_SONIFICATION/)
    assert.match(backgroundModule, /ringerMode != AudioManager[.]RINGER_MODE_NORMAL\) return/)
    assert.doesNotMatch(backgroundModule, /[.]play\(soundId, 1f, 1f/)
    assert.match(backgroundModule, /PeerChatBackgroundTick/)
    assert.doesNotMatch(backgroundModule, /MediaSession/)
  })

  it('configures local discovery on Android and iOS', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const plugins = appJson.expo?.plugins || []
    const infoPlist = appJson.expo?.ios?.infoPlist
    const plugin = await readFile(LAN_DISCOVERY_PLUGIN_FILE, 'utf8')
    const mainApplication = addMulticastLock(MAIN_APPLICATION_FIXTURE)

    assert.equal(hasExpoPlugin(plugins, LAN_DISCOVERY_PLUGIN), true)
    assert.equal(
      appJson.expo?.ios?.entitlements?.['com.apple.developer.networking.multicast'],
      true
    )
    assert.deepEqual(infoPlist?.NSBonjourServices, ['_hyperdht-mdns._udp'])
    assert.match(infoPlist?.NSLocalNetworkUsageDescription, /nearby PeerSky devices/)
    assert.match(plugin, /android\.permission\.CHANGE_WIFI_MULTICAST_STATE/)
    assert.match(plugin, /createMulticastLock\("peersky-hyperdht-mdns"\)/)
    assert.match(mainApplication, /import android\.content\.Context/)
    assert.match(mainApplication, /import android\.net\.wifi\.WifiManager/)
    assert.match(mainApplication, /private var lanMulticastLock: WifiManager\.MulticastLock\? = null/)
    assert.match(mainApplication, /createMulticastLock\("peersky-hyperdht-mdns"\)/)
    assert.match(mainApplication, /acquire\(\)/)
    assert.equal(addMulticastLock(mainApplication), mainApplication)
  })

  it('enables native WebView prompts for location and media capture', async () => {
    const indexSource = await readFile(repoFile('app/index.tsx'), 'utf8')

    assert.match(indexSource, /geolocationEnabled=\{true\}/)
    assert.match(indexSource, /mediaCapturePermissionGrantType='prompt'/)
  })

  it('enables native fullscreen video in user-facing WebViews', async () => {
    const indexSource = await readFile(repoFile('app/index.tsx'), 'utf8')

    assert.equal(indexSource.match(/allowsFullscreenVideo=\{true\}/g)?.length, 2)
  })

  it('stores P2PMD peer names outside the room WebView origin', async () => {
    const indexSource = await readFile(repoFile('app/index.tsx'), 'utf8')

    assert.match(indexSource, /new File\(Paths\.document, 'p2pmd-profile\.json'\)/)
    assert.match(indexSource, /action === 'peer-profile'/)
    assert.match(indexSource, /window\.__P2PMD_DISPLAY_NAME__/)
    assert.match(indexSource, /replace\(\/<\/g, '\\\\u003c'\)/)
  })

  it('opens incoming Android web and Hyper links after browser startup completes', async () => {
    const indexSource = await readFile(repoFile('app/index.tsx'), 'utf8')

    assert.match(indexSource, /subscribeToIncomingUrls\(\(url\) => \{/)
    assert.match(indexSource, /!isWebUrl\(url\) && !isHyperUrl\(url\)/)
    assert.match(indexSource, /if \(!browserSessionReady \|\| !pendingIncomingUrl\) return/)
    assert.match(indexSource, /openIncomingUrl\(incomingUrl\)/)
    // The browser says when it has dealt with one, so a link that arrived on
    // the way to expo-router's unmatched route is not lost with the screen.
    assert.match(indexSource, /settleIncomingUrl\(incomingUrl\)/)
  })

  // A link that started the app counted as something done in it, and the
  // restore skips last time's tabs once anything has been done. Opening a
  // link with PeerSky closed left one tab, and the next save lost the rest.
  it('keeps last time\'s tabs when a link starts the app, and opens the link beside them', async () => {
    const indexSource = await readFile(repoFile('app/index.tsx'), 'utf8')
    const subscriber = indexSource.slice(
      indexSource.indexOf('useEffect(() => subscribeToIncomingUrls('),
      indexSource.indexOf('if (!browserSessionReady || !pendingHomeShortcutUrl) return')
    )
    assert.doesNotMatch(subscriber, /browserUserInteractedRef\.current = true/)
    assert.match(subscriber, /setPendingIncomingUrl\(url\)/)
    // The link goes in a tab of its own, or in front of the restored page of
    // a tab it may take, and the page does not load over it afterwards.
    assert.match(indexSource, /setPendingRestoredUrl\(null\)\s+void loadBrowserUrl\(url\)/)
    assert.match(indexSource, /if \(!pendingRestoredUrl\) return\s+\/\/[^\n]*\n\s+\/\/[^\n]*\n\s+if \(pendingIncomingUrl\) return/)
    assert.match(indexSource, /\}, \[isBooting, pendingIncomingUrl, pendingRestoredUrl\]\)/)
  })

  // PeerChat opened by a link on a cold start asked the worklet for its chats
  // before it was running, and said "Worklet is not ready" until something was
  // tapped. A link, a widget and a notification now wait for it, as a
  // restored tab already did.
  it('opens a built-in app from a link, a widget or a notification once the worklet runs', async () => {
    const indexSource = await readFile(repoFile('app/index.tsx'), 'utf8')
    assert.match(indexSource, /if \(!browserSessionReady \|\| !pendingIncomingUrl\) return\n(?:\s+\/\/[^\n]*\n)+\s+if \(needsWorklet\(pendingIncomingUrl\) && \(isBooting \|\| !rpcRef\.current\)\) return/)
    assert.match(indexSource, /\}, \[browserSessionReady, isBooting, pendingIncomingUrl\]\)/)
    assert.match(indexSource, /const waitsForWorklet = [^\n]*\n\s+\(shortcut\?\.name === 'open' && !!shortcut\.target && needsWorklet\(shortcut\.target\)\) \|\|\n[^\n]+\n\s+if \(waitsForWorklet && \(isBooting \|\| !rpcRef\.current\)\) return\n\s+setPendingHomeShortcutUrl\(null\)/)
    assert.match(indexSource, /\}, \[browserSessionReady, isBooting, pendingHomeShortcutUrl\]\)/)
    const start = indexSource.indexOf('onOpenRoom: (roomKey) => {')
    const tap = indexSource.slice(start, indexSource.indexOf('\n    }', start))
    assert.match(tap, /setPendingIncomingUrl\('peersky:\/\/p2p\/peerchat\/'\)/)
    assert.doesNotMatch(tap, /loadBrowserUrl/)
  })

  // expo-router parsed every incoming link's query with a decoder a crafted
  // link could keep busy. The browser reads links itself, so the router is
  // only ever told to show "/".
  it('keeps system links away from expo-router', async () => {
    const intent = await readFile(repoFile('app/+native-intent.ts'), 'utf8')
    assert.match(intent, /export function redirectSystemPath \(\{ initial \}/)
    assert.match(intent, /return initial \? '\/' : null/)
  })

  // Only peersky:// was registered, so a hyper:// QR code scanned with the
  // camera, or a hyper:// link tapped in another app, never reached PeerSky.
  it('opens hyper:// links from the camera and other apps on both systems', async () => {
    const plugin = require('../../plugins/with-hyper-links')
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    assert.equal(hasExpoPlugin(appJson.expo.plugins, './plugins/with-hyper-links'), true)
    // One scheme in app.json: expo-linking warns on every start about a list.
    assert.equal(appJson.expo.scheme, 'peersky')

    const infoPlist = plugin.addHyperSchemeToInfoPlist({ CFBundleURLTypes: [{ CFBundleURLSchemes: ['peersky'] }] })
    assert.deepEqual(infoPlist.CFBundleURLTypes.map((type) => type.CFBundleURLSchemes), [['peersky'], ['hyper']])
    assert.deepEqual(plugin.addHyperSchemeToInfoPlist(infoPlist), infoPlist)
    // Apple's default browser entitlement asks for http and https there too.
    const webPlist = plugin.addWebSchemesToInfoPlist(infoPlist)
    assert.deepEqual(webPlist.CFBundleURLTypes.map((type) => type.CFBundleURLSchemes), [['peersky'], ['hyper'], ['http'], ['https']])
    assert.deepEqual(plugin.addWebSchemesToInfoPlist(webPlist), webPlist)

    const manifest = { manifest: { application: [{ activity: [{ $: { 'android:name': '.MainActivity' }, 'intent-filter': [] }] }] } }
    plugin.addHyperIntentFilter(manifest)
    plugin.addHyperIntentFilter(manifest)
    const filters = manifest.manifest.application[0].activity[0]['intent-filter']
    assert.equal(filters.length, 1)
    assert.deepEqual(filters[0].action.map((item) => item.$['android:name']), ['android.intent.action.VIEW'])
    assert.deepEqual(filters[0].category.map((item) => item.$['android:name']), ['android.intent.category.DEFAULT', 'android.intent.category.BROWSABLE'])
    assert.deepEqual(filters[0].data.map((item) => item.$['android:scheme']), ['hyper'])

    // And the app takes them once they arrive.
    const indexSource = await readFile(repoFile('app/index.tsx'), 'utf8')
    assert.match(indexSource, /\(!isWebUrl\(url\) && !isHyperUrl\(url\) && !isInternalAppUrl\)/)
  })

  it('listens for deep links outside the screen expo-router unmounts', async () => {
    const linksSource = await readFile(repoFile('app/incoming-links.ts'), 'utf8')

    assert.match(linksSource, /Linking\.getInitialURL\(\)/)
    assert.match(linksSource, /Linking\.addEventListener\('url'/)
    // Module scope, not inside a hook or a component, so it survives the
    // unmount and remount a peersky:// link causes.
    assert.doesNotMatch(linksSource, /useEffect|export default function/)
  })

  it('bundles the Bare backend before native Android/iOS runs', async () => {
    const packageJson = JSON.parse(await readFile(repoFile('package.json'), 'utf8'))
    const scripts = packageJson.scripts || {}

    // After the check that android/ and ios/ hold this checkout's native code.
    assert.equal(scripts.preandroid, 'node scripts/check-native-folder.mjs android && npm run bundle:bare')
    assert.equal(scripts.preios, 'node scripts/check-native-folder.mjs ios && npm run bundle:bare')
    assert.match(scripts['bundle:bare'], /bare-pack/)
    assert.match(scripts['bundle:bare'], /update:content-blocking-snapshot/)
    assert.match(scripts['bundle:bare'], /--host android-arm64/)
    assert.match(scripts['bundle:bare'], /--host android-x64/)
    assert.match(scripts['bundle:bare'], /--host ios-arm64/)
    assert.match(scripts['bundle:bare'], /--host ios-arm64-simulator/)
    assert.match(scripts['bundle:bare'], /--imports backend\/bare-imports\.json/)
    assert.match(scripts['bundle:bare'], /backend\/backend\.mjs/)
  })

  it('keeps required Bare import aliases explicit', async () => {
    const imports = JSON.parse(await readFile(repoFile('backend/bare-imports.json'), 'utf8'))

    assert.deepEqual(imports, {
      'bare-abort-controller': 'bare-abort-controller',
      buffer: 'bare-buffer',
      crypto: 'bare-crypto',
      dgram: 'bare-dgram',
      events: 'bare-events',
      fs: 'bare-fs',
      net: 'bare-net',
      'node:crypto': 'bare-crypto',
      'node:fs': 'bare-fs',
      'node:stream': 'bare-stream',
      'node:stream/promises': 'bare-stream/promises',
      'node:zlib': 'bare-zlib',
      os: 'bare-os'
    })
  })

  it('includes the LAN discovery runtime dependency', async () => {
    const packageJson = JSON.parse(await readFile(repoFile('package.json'), 'utf8'))

    assert.equal(packageJson.dependencies?.['@p2plabs/hyperdht-mdns'], '^2.0.1')
    // hyperdht-mdns 2 runs mDNS on it, over a Bare socket (mobile-mdns.mjs).
    assert.equal(typeof packageJson.dependencies?.['multicast-dns'], 'string')
    assert.equal(typeof packageJson.dependencies?.['bare-abort-controller'], 'string')
    assert.equal(typeof packageJson.dependencies?.['bare-buffer'], 'string')
    assert.equal(typeof packageJson.dependencies?.['bare-dgram'], 'string')
    assert.equal(typeof packageJson.dependencies?.['bare-net'], 'string')
    assert.equal(typeof packageJson.dependencies?.['expo-audio'], 'string')
    assert.equal(typeof packageJson.dependencies?.['bare-os'], 'string')
    assert.equal(typeof packageJson.dependencies?.['bare-process'], 'string')
  })

  it('installs Bare globals before loading Node-oriented dependencies', async () => {
    const backend = await readFile(repoFile('backend/backend.mjs'), 'utf8')
    const globals = await readFile(repoFile('backend/bare-globals.mjs'), 'utf8')

    assert.match(backend, /^import '\.\/bare-globals\.mjs'/)
    assert.match(backend, /import\('\.\/main\.mjs'\)/)
    assert.doesNotMatch(backend, /from '\.\/hyper\/runtime\.mjs'/)
    assert.match(globals, /import 'bare-process\/global'/)
  })

  // One backend for the whole run (app/backend.ts). A remount of the screen,
  // a swipe-away and back, or the screen opening over a backend the PeerChat
  // service started all take up the running one: a second would find the
  // stores' files locked.
  it('does not reopen Hyper storage during a React effect remount', async () => {
    const indexSource = await readFile(repoFile('app/index.tsx'), 'utf8')
    const backend = await readFile(repoFile('app/backend.ts'), 'utf8')

    assert.match(indexSource, /useEffect\(\(\) => \{\n\s+void startWorklet\(\)\n\s+\}, \[\]\)/)
    assert.doesNotMatch(indexSource, /\.terminate\(\)/)
    assert.doesNotMatch(indexSource, /new Worklet\(/)
    assert.match(indexSource, /const initResponse = await startBackend\(\{ allowNetwork: hyperOfflineNetworkAllowedRef\.current \}\)/)

    // The running one, or the start already under way.
    assert.match(backend, /if \(ready && rpc\) return Promise\.resolve\(ready\)\n\s+if \(!starting\) \{\n\s+starting = startOnce\(allowNetwork\)/)
    assert.match(backend, /if \(!worklet\) \{[\s\S]*const next = new Worklet\(\)/)
    // Stopped only for a new one after a clear or a restore.
    assert.match(backend, /if \(restartWanted && !starting\) \{\n\s+restartWanted = false\n\s+stopBackend\(\)/)
    assert.equal(backend.match(/\.terminate\(\)/g)?.length, 1)
  })

  it('logs backend cleanup failures during Bare shutdown', async () => {
    const backend = await readFile(repoFile('backend/main.mjs'), 'utf8')

    assert.match(backend, /Bare\.on\('beforeExit'/)
    assert.match(backend, /disconnectP2pmdRoom\(\)/)
    assert.match(backend, /stopHolesail\(\)/)
    assert.match(backend, /closeHyperRuntime\(\)/)
    assert.match(backend, /console\.error\('\[p2pmd\] Failed to disconnect room on beforeExit:'/)
    assert.match(backend, /console\.error\('\[holesail\] Failed to stop runtime on beforeExit:'/)
    assert.match(backend, /console\.error\('\[hyper\] Failed to close runtime on beforeExit:'/)
  })
})

function hasExpoPlugin (plugins, pluginName) {
  return plugins.some((plugin) => {
    if (plugin === pluginName) return true
    return Array.isArray(plugin) && plugin[0] === pluginName
  })
}

function repoFile (relativePath) {
  return new URL(relativePath, REPO_ROOT)
}

const MAIN_APPLICATION_FIXTURE = `package xyz.p2plabs.peersky

import android.app.Application
import com.facebook.react.ReactApplication

class MainApplication : Application(), ReactApplication {
  override fun onCreate() {
    super.onCreate()
  }
}
`

describe('android NDK', () => {
  // A library that named no NDK got the Android Gradle Plugin's default, which
  // Gradle downloaded by itself mid-build and CI once got cut short.
  it('builds every library with the app NDK', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const { pinLibraryNdk } = require('../../plugins/with-one-ndk.js')
    const root = 'apply plugin: "expo-root-project"\n'
    const once = pinLibraryNdk(root)

    assert.equal(hasExpoPlugin(appJson.expo?.plugins || [], './plugins/with-one-ndk'), true)
    assert.match(once, /plugins\.withId\('com\.android\.library'\)/)
    assert.match(once, /project\.android\.ndkVersion = rootProject\.ext\.ndkVersion/)
    assert.equal(pinLibraryNdk(once), once)
  })
})

describe('android release shrinking', () => {
  // Google Play flagged the app's code as barely optimized (2% obfuscated).
  // R8 now shrinks and renames release code, but native code and reflection
  // look these classes up by name, so they must keep theirs.
  it('shrinks release code and keeps what is found by name', async () => {
    const appJson = JSON.parse(await readFile(repoFile('app.json'), 'utf8'))
    const buildProperties = (appJson.expo?.plugins || [])
      .find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties')
    const android = buildProperties?.[1]?.android || {}

    assert.equal(android.enableMinifyInReleaseBuilds, true)
    for (const rule of [
      '-keep class to.holepunch.** { *; }',
      '-keep class xyz.p2plabs.peersky.PeerSkyAdBlockEngine { *; }',
      '-keep class me.leolin.shortcutbadger.ShortcutBadger { *; }',
      '-keep class expo.modules.notifications.badge.BadgeHelper { *; }',
      '-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }',
      '-dontwarn com.google.mlkit.**'
    ]) {
      assert.ok(android.extraProguardRules.includes(rule), rule)
    }
  })
})
