const { withDangerousMod } = require('@expo/config-plugins')

const { writeStamp } = require('./native-folder-stamp')

// Leaves a stamp of what ios/ and android/ were made from, which
// scripts/check-native-folder.mjs compares before `npm run ios` and
// `npm run android` (see native-folder-stamp.js).
module.exports = function withNativeFolderStamp (config) {
  for (const platform of ['ios', 'android']) {
    config = withDangerousMod(config, [platform, (platformConfig) => {
      writeStamp(platformConfig.modRequest.projectRoot, platformConfig.modRequest.platformProjectRoot)
      return platformConfig
    }])
  }
  return config
}
