import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

// `expo run:ios` makes ios/ only when it is missing, so an ios/ from an older
// prebuild kept the old native code: the PeerTunes volume fix in
// plugins/templates never reached an iPhone build. Prebuild now leaves a stamp
// and `npm run ios` and `npm run android` stop when it does not match.
const require = createRequire(import.meta.url)
const { STAMP_NAME, checkNativeFolder, nativeInputs, nativeInputsHash, staleMessage, writeStamp } = require('../../plugins/native-folder-stamp.js')
const withNativeFolderStamp = require('../../plugins/with-native-folder-stamp.js')
const root = fileURLToPath(new URL('../../', import.meta.url))
const packageJson = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
const appJson = JSON.parse(await readFile(new URL('../../app.json', import.meta.url), 'utf8'))

async function project () {
  const directory = await mkdtemp(path.join(tmpdir(), 'peersky-stamp-'))
  await writeFile(path.join(directory, 'app.json'), '{"expo":{"name":"PeerSky"}}\n')
  await mkdir(path.join(directory, 'plugins/templates'), { recursive: true })
  await writeFile(path.join(directory, 'plugins/with-audio-route.js'), 'module.exports = (c) => c\n')
  await writeFile(path.join(directory, 'plugins/templates/PeerSkyAudioRoute.m.template'), '// changeVolume\n')
  await writeFile(path.join(directory, 'plugins/.DS_Store'), 'finder')
  await mkdir(path.join(directory, 'targets/widgets'), { recursive: true })
  await writeFile(path.join(directory, 'targets/widgets/expo-target.config.js'), 'module.exports = {}\n')
  await writeFile(path.join(directory, 'targets/widgets/PeerTunesWidget.swift'), '// widget\n')
  return directory
}

test('a stamp covers app.json, the plugins and their templates, and the targets\' configs', async () => {
  const directory = await project()
  try {
    assert.deepEqual(nativeInputs(directory), [
      'app.json',
      'plugins/templates/PeerSkyAudioRoute.m.template',
      'plugins/with-audio-route.js',
      'targets/widgets/expo-target.config.js'
    ])
    assert.match(nativeInputsHash(directory), /^[0-9a-f]{64}$/)
    assert.ok(nativeInputs(root).includes('plugins/templates/PeerSkyAudioRoute.m.template'))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('a missing folder passes, an unstamped or older one stops the build, a current one passes', async () => {
  const directory = await project()
  try {
    assert.deepEqual(checkNativeFolder(directory, 'ios'), { ok: true, reason: 'missing' })
    await mkdir(path.join(directory, 'ios'))
    assert.deepEqual(checkNativeFolder(directory, 'ios'), { ok: false, reason: 'unstamped' })
    writeStamp(directory, path.join(directory, 'ios'))
    assert.deepEqual(checkNativeFolder(directory, 'ios'), { ok: true, reason: 'current' })
    // A Swift file of a target is read where it is, so it needs no prebuild.
    await writeFile(path.join(directory, 'targets/widgets/PeerTunesWidget.swift'), '// changed\n')
    assert.deepEqual(checkNativeFolder(directory, 'ios'), { ok: true, reason: 'current' })
    // A native template that changed after the prebuild, as the volume fix did.
    await writeFile(path.join(directory, 'plugins/templates/PeerSkyAudioRoute.m.template'), '// changeVolume, followVolume\n')
    assert.deepEqual(checkNativeFolder(directory, 'ios'), { ok: false, reason: 'stale' })
    // Android has its own stamp.
    await mkdir(path.join(directory, 'android'))
    assert.deepEqual(checkNativeFolder(directory, 'android'), { ok: false, reason: 'unstamped' })
    assert.throws(() => checkNativeFolder(directory, 'web'), /Unknown platform/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('the message says what to run', () => {
  for (const reason of ['stale', 'unstamped']) {
    assert.match(staleMessage('ios', reason), /npx expo prebuild --platform ios --clean/)
    assert.match(staleMessage('android', reason), /npx expo prebuild --platform android --clean/)
  }
})

test('npm run ios and npm run android check the folder before anything else', () => {
  assert.equal(packageJson.scripts.preios, 'node scripts/check-native-folder.mjs ios && npm run bundle:bare')
  assert.equal(packageJson.scripts.preandroid, 'node scripts/check-native-folder.mjs android && npm run bundle:bare')
  assert.ok(appJson.expo.plugins.includes('./plugins/with-native-folder-stamp'))
})

test('the check script stops with the command on a stale folder and passes a current one', async () => {
  const directory = await project()
  try {
    await mkdir(path.join(directory, 'scripts'))
    await cp(path.join(root, 'scripts/check-native-folder.mjs'), path.join(directory, 'scripts/check-native-folder.mjs'))
    await cp(path.join(root, 'plugins/native-folder-stamp.js'), path.join(directory, 'plugins/native-folder-stamp.js'))
    const run = (platform) => {
      try {
        execFileSync(process.execPath, [path.join(directory, 'scripts/check-native-folder.mjs'), platform], { encoding: 'utf8', stdio: 'pipe' })
        return { code: 0, stderr: '' }
      } catch (error) {
        return { code: error.status, stderr: error.stderr }
      }
    }
    assert.equal(run('ios').code, 0)
    await mkdir(path.join(directory, 'ios'))
    const stopped = run('ios')
    assert.equal(stopped.code, 1)
    assert.match(stopped.stderr, /npx expo prebuild --platform ios --clean/)
    writeStamp(directory, path.join(directory, 'ios'))
    assert.equal(run('ios').code, 0)
    assert.equal(run('web').code, 2)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('prebuild writes the stamp into both folders', async () => {
  const directory = await project()
  try {
    const config = withNativeFolderStamp({ name: 'PeerSky', slug: 'peersky' })
    for (const platform of ['ios', 'android']) {
      const platformProjectRoot = path.join(directory, platform)
      await mkdir(platformProjectRoot)
      await config.mods[platform].dangerous({
        modResults: {},
        modRequest: { platform, projectRoot: directory, platformProjectRoot, introspect: false }
      })
      assert.equal(await readFile(path.join(platformProjectRoot, STAMP_NAME), 'utf8'), `${nativeInputsHash(directory)}\n`)
      assert.deepEqual(checkNativeFolder(directory, platform), { ok: true, reason: 'current' })
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
