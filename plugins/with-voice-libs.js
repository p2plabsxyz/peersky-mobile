const { withAppBuildGradle } = require('@expo/config-plugins')

// The sherpa-onnx AAR (modules/peersky-voice) carries its C and C++ API
// libraries beside the JNI one voice mode uses. Nothing loads them, and a
// library module cannot drop them from the app's packaging, so the app does:
// about 4.5 MB per ABI.
const EXCLUDED_LIBRARIES = ['**/libsherpa-onnx-c-api.so', '**/libsherpa-onnx-cxx-api.so']

const MARKER = 'PeerSky voice libraries'

function addVoiceExcludes (contents) {
  if (contents.includes(MARKER)) return contents
  const block = [
    '',
    'android {',
    '    packagingOptions {',
    '        jniLibs {',
    `            // ${MARKER}: only the JNI library and onnxruntime are used.`,
    ...EXCLUDED_LIBRARIES.map((pattern) => `            excludes += '${pattern}'`),
    '        }',
    '    }',
    '}',
    ''
  ].join('\n')
  return `${contents.trimEnd()}\n${block}`
}

module.exports = function withVoiceLibs (config) {
  return withAppBuildGradle(config, (androidConfig) => {
    if (androidConfig.modResults.language !== 'groovy') {
      throw new Error('The voice libraries plugin expects a Groovy app/build.gradle.')
    }
    androidConfig.modResults.contents = addVoiceExcludes(androidConfig.modResults.contents)
    return androidConfig
  })
}

module.exports.addVoiceExcludes = addVoiceExcludes
module.exports.MARKER = MARKER
