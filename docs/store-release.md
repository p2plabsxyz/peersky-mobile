# Releasing to the App Store and Google Play

The code covers what the stores check in the binary. This page is what only a
person can do, in App Store Connect and the Play Console. Go through it once per
release.

## Before building

- Run `npx expo prebuild --clean`. An `ios/` or `android/` folder left from an
  older prebuild keeps old settings: the display name, the iPad app icons, the
  backup rules and the removed Android permissions all come from a clean one.
- Build iOS with Xcode 26. Apps built with the iOS 27 SDK must use the UIScene
  life cycle, which this Expo version does not, so stay on Xcode 26 until the
  Expo upgrade that brings it. On EAS, pin an Xcode 26 image.
- If `pod install` stops with "ReactNativeDependencies is missing", run it
  again. React Native's prebuilt core needs its prebuilt dependencies, and when
  the check for them on Maven fails, it builds them from source without saying
  so; the app then dies at launch with "Library not loaded:
  ReactNativeDependencies.framework", as 0.1.2 build 3 did.
  `plugins/with-ios-prebuilt-deps-guard.js` stops the install instead. Before
  uploading, the archive's `Products/Applications/PeerSky.app/Frameworks` should
  list `ReactNativeDependencies.framework`.
- Bump `version` in `app.json` for a new store version. EAS increments build
  numbers.
- After adding or removing a dependency, run
  `node scripts/generate-third-party-notices.mjs` to refresh the list under
  Settings, About, Open-source licenses. Its header says when it also needs
  fresh source maps or an inventory of native libraries.

## App Store Connect

- **Multicast entitlement.** `com.apple.developer.networking.multicast` is in
  `app.json` for finding PeerSky devices on the same Wi-Fi. Apple has to grant
  it to the team first ([request it here](https://developer.apple.com/contact/request/networking-multicast)),
  or signing fails.
- **App Group, the widgets and the share extension.** The home screen widgets
  (`targets/widgets`) are their own target, `xyz.p2plabs.peersky.widgets`, and
  read what the app leaves for them in the App Group `group.xyz.p2plabs.peersky`.
  The share extension (`targets/share`), `xyz.p2plabs.peersky.share`, leaves
  files shared from other apps there for the app to take. All three bundle IDs
  need the App Groups capability with that group, under team `PP6D6HB667`
  (`ios.appleTeamId` in `app.json`). A build that lets Xcode change
  provisioning registers them: from Xcode, or with `-allowProvisioningUpdates`
  (the command is in the README). `npx expo run:ios` does not, because Expo
  only allows that when it picks the team itself. Or add them in the developer
  portal. The widgets need iOS 17.
- **App Privacy.** Data Not Collected. There are no analytics, no accounts and
  no servers. Peers see each other's IP address because devices connect
  directly; that is not collection by us. AI keeps it so: models run on the
  person's own devices, and what AI sends goes only where the person sends it,
  to be used then: their own devices, strangers' devices only with the public
  mesh turned on, DuckDuckGo for web search, OpenStreetMap for a place, Hugging
  Face for a model they download. None of them is ours or works for us, and
  `PRIVACY.md` names each one.
- **Export compliance.** `ITSAppUsesNonExemptEncryption` is `false`. PeerSky
  uses standard encryption (Noise and libsodium for connections, AES-GCM for
  attachments, Argon2id for backup passphrases), no proprietary algorithms, and
  all of it is published as open source. The US export rules leave publicly
  available encryption out
  ([BIS](https://www.bis.gov/learn-support/encryption-controls/encryption-items-not-subject-to-ear)),
  and only non-standard cryptography needs a notice to BIS, so there is nothing
  to file. With `true`, App Store Connect refuses the upload (ITMS-90592) until
  it has approved encryption documentation and the build carries its code as
  `ITSEncryptionExportComplianceCode`.
- **Age rating.** Unrestricted web access and user-generated content (PeerChat)
  both get answered yes, which makes PeerSky 16+. AI Chat answers whatever it
  is asked, so Profanity or Crude Humor, Horror/Fear Themes, Alcohol, Tobacco,
  or Drug Use or References, Medical or Treatment Information, Health or
  Wellness Topics and Mature or Suggestive Themes are Infrequent; it stays
  16+. Dating and Relationships and Shared Location are No: AI Chat is no
  companion, and nothing in PeerSky shares where the person is with others.
- **AI answers.** Apps that make content with AI need the same safeguards as
  chat: a way to report, to block and to reach us. **Report** under each AI
  answer and picture, and beside what Local AI wrote in a P2PMD note, writes
  an email to contact@p2plabs.xyz. A stranger's
  device on the public mesh can be set to Never use, the public mesh is off
  until the person turns it on, and made pictures are checked on the phone
  before they show.
- **Review notes for AI.** AI needs no account and no other device. In
  Settings > Local AI, under Recommended for this phone (Recommended for this
  device on an iPad), download Qwen3.5 0.8B (508 MB), quick on Wi-Fi, then
  ask anything in AI Chat (the robot in the home screen's search bar).
  AI Chat's own list starts with bigger models,
  which answer better but take longer to download. Agents work best with
  Qwen3.5 4B (2.6 GB); with a smaller model they say they may not work well.
  The public mesh stays off until it is turned on in Settings > Local AI >
  Public mesh, where the line above its switch says strangers' devices read
  what is sent there. Report, under each answer and beside what Local AI
  wrote in a P2PMD note (the robot in the note's toolbar), writes an email to
  us.
- **Wallet.** The app links Apple's PassKit only to show the system's Add to
  Wallet sheet for a pass a website sends (`PeerSkyWalletPass`). It has no Apple
  Pay, which App Review looks for in an app with PassKit in it, so the review
  notes say so.
- **URLs.** Privacy policy: `PRIVACY.md` on GitHub. Support: the repository, or
  contact@p2plabs.xyz.

## Google Play Console

- **Foreground service.** The app declares `FOREGROUND_SERVICE_REMOTE_MESSAGING`
  for PeerChat's background service. Declare it under App content, Foreground
  service permissions, as messaging, with a short video: notifications on in
  PeerChat, the app in the background, a message arriving, and the ongoing
  notification. Nothing else declares a foreground service type: the media
  playback one is blocked, because PeerTunes plays through its WebView.
- **Data safety.** Answer No to collecting or sharing user data: the app
  collects nothing, as App Privacy says on iOS. The Android QR scanner reads
  codes on the phone with ZXing. `patches/expo-camera+55.0.21.patch` swaps
  expo-camera's ML Kit scanner for ZXing and keeps ML Kit out of the build, and
  `expo.autolinking.android.buildFromSource` in `package.json` makes Expo
  compile expo-camera from that patched source instead of its prebuilt copy.
  If either goes, ML Kit comes back with the diagnostics it sends Google
  ([ML Kit data disclosure](https://developers.google.com/ml-kit/android-data-disclosure)),
  and this form would have to declare them. Firebase Messaging ships inside
  expo-notifications but never starts, since there is no
  `google-services.json`. People can delete their data in the app (Delete
  PeerChat profile, and Settings, P2P Data, Clear all P2P data).
- **Child safety standards.** Social apps have to publish them. Point to
  `TERMS.md` (PeerChat rules) and the Children section of `PRIVACY.md`, with
  contact@p2plabs.xyz as the point of contact.
- **Content rating.** Answer yes to users interacting, user-generated content
  and unrestricted internet access.
- **AI-generated content.** Play asks apps that make text or pictures with AI
  for a way to report what it made from inside the app. **Report** under each
  AI answer and picture (`app/ai/report-send.ts`) says what it sends, then
  opens an email to contact@p2plabs.xyz with the question and the answer, as
  PeerChat's report does. Local AI in P2PMD has the same Report beside what it
  wrote, with the prompt and the text. Read them with PeerChat's. Data safety
  stays No: the models run on the person's own devices, the public mesh and
  web search are theirs to turn on or off with what they send said in the app,
  and a report leaves only when they send it from their email app.
- **Target API and page size.** Expo builds target API 36, and
  `plugins/with-android-16kb-libs.js` keeps native libraries 16 KB aligned.
- **Sensitive permissions.** None that need a declaration form. Camera,
  microphone and location are asked for only when a website or a QR scan needs
  them. `REQUEST_INSTALL_PACKAGES`, storage access, overlays and the media
  playback service are blocked in `app.json`.

## APK on GitHub releases

`.github/workflows/release-apk.yml` builds the Android app when a `v*` tag is
pushed (or a release is made with a new tag on GitHub), signs it, and attaches
`PeerSky-<tag>.apk` (64-bit ARM, which every recent phone is) and its SHA-256
to the release. The tag has to match
`version` in `app.json`, so `v0.1.0` for 0.1.0, or the run stops. Gradle runs
through `scripts/gradle-retry.sh`, as in CI: a download Maven Central turns
away (429 Too Many Requests) is tried again a minute later, three tries in all,
and a compile error stops the run at once.

The release notes start with that checksum and the command to check a
download against it, `openssl sha256 PeerSky-<tag>.apk`. A release made by
hand on GitHub keeps its own notes under the checksum, and running the workflow
again replaces the checksum and nothing else.

```mermaid
flowchart LR
  tag["Push tag v0.1.0"] --> checks["Tag matches app.json,<br/>signing secrets are set"]
  checks --> build["bundle:bare, expo prebuild,<br/>gradle assembleRelease"]
  build --> sign["apksigner,<br/>the release key"]
  sign --> release["GitHub release<br/>PeerSky-v0.1.0.apk and .sha256"]
```

Phones only install an update signed with the same key as the copy they have,
so the key is made once and kept:

```bash
keytool -genkeypair -v -keystore peersky-release.keystore -alias peersky -keyalg RSA -keysize 4096 -validity 10000
```

Add four repository secrets: `ANDROID_KEYSTORE_BASE64` (the output of
`base64 -i peersky-release.keystore`), `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS` (`peersky` above) and `ANDROID_KEY_PASSWORD`. Without them
the run stops before building. Back the keystore up somewhere safe: losing it
means every APK user has to uninstall to move to the next one.

Google Play re-signs with its own key, so a phone cannot switch between the
Play copy and the GitHub APK without uninstalling first.

## After review

- App Review's rejection text for apps with chat asks that reports are acted on
  within 24 hours. The terms only promise that every report is read, so if
  review asks, say in the notes that reports are acted on within a day, and
  check contact@p2plabs.xyz daily. Copyright notices have no deadline.
- Remove people from P2P Republic from the device that runs it when they break
  the rules.
- A valid copyright notice for a `hyper://` address goes on the list in
  `backend/hyper/blocked-drives.mjs` in the next release.
- Keep `PRIVACY.md` and `TERMS.md` in step with what the app does. The app links
  to both on GitHub.
