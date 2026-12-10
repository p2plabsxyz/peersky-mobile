// PeerSky in other apps' share sheets: files, photos and videos shared to it
// go to PeerChat's send screen. @bacons/apple-targets adds this folder to the
// Xcode project as its own target at prebuild, as it does targets/widgets.
// The extension copies what was shared into the App Group and opens the app,
// which takes the files from there (modules/peersky-share-inbox).

/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'share',
  name: 'PeerSkyShareExtension',
  displayName: 'PeerSky',
  bundleIdentifier: '.share',
  deploymentTarget: '16.0',
  frameworks: ['UIKit', 'UniformTypeIdentifiers'],
  entitlements: {
    'com.apple.security.application-groups':
      config.ios.entitlements['com.apple.security.application-groups']
  }
})
