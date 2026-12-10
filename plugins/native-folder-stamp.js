const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// ios/ and android/ are made by `npx expo prebuild` from app.json and the
// plugins, and `expo run:ios` or `expo run:android` makes them only when they
// are missing. An older folder stays as it was, so native code changed in
// plugins/ since then never reaches a build: the PeerTunes volume fix of
// 2026-11-15 missed every iPhone build that way. Prebuild leaves a stamp of
// what it was made from, and `npm run ios` and `npm run android` stop when
// the stamp is missing or different.

const STAMP_NAME = '.peersky-prebuild'
const PLATFORMS = ['ios', 'android']

function listFiles (directory) {
  if (!fs.existsSync(directory)) return []
  const found = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) found.push(...listFiles(full))
    else if (entry.isFile()) found.push(full)
  }
  return found
}

/** The files a native folder is made from, relative to the project, sorted. */
function nativeInputs (projectRoot) {
  const files = [path.join(projectRoot, 'app.json'), ...listFiles(path.join(projectRoot, 'plugins'))]
  const targets = path.join(projectRoot, 'targets')
  if (fs.existsSync(targets)) {
    for (const entry of fs.readdirSync(targets, { withFileTypes: true })) {
      const config = path.join(targets, entry.name, 'expo-target.config.js')
      if (entry.isDirectory() && fs.existsSync(config)) files.push(config)
    }
  }
  return files
    .map((file) => path.relative(projectRoot, file).split(path.sep).join('/'))
    .sort()
}

/** One hash over the names and contents of those files. */
function nativeInputsHash (projectRoot) {
  const hash = crypto.createHash('sha256')
  for (const name of nativeInputs(projectRoot)) {
    hash.update(`${name}\0`)
    hash.update(fs.readFileSync(path.join(projectRoot, name)))
    hash.update('\0')
  }
  return hash.digest('hex')
}

function writeStamp (projectRoot, platformRoot) {
  fs.writeFileSync(path.join(platformRoot, STAMP_NAME), `${nativeInputsHash(projectRoot)}\n`)
}

/**
 * Whether a platform's folder was made from this checkout. A missing folder
 * is fine: expo run makes it.
 */
function checkNativeFolder (projectRoot, platform) {
  if (!PLATFORMS.includes(platform)) throw new Error(`Unknown platform: ${platform}`)
  const folder = path.join(projectRoot, platform)
  if (!fs.existsSync(folder)) return { ok: true, reason: 'missing' }
  let stamp = null
  try {
    stamp = fs.readFileSync(path.join(folder, STAMP_NAME), 'utf8').trim()
  } catch {}
  if (!stamp) return { ok: false, reason: 'unstamped' }
  return stamp === nativeInputsHash(projectRoot) ? { ok: true, reason: 'current' } : { ok: false, reason: 'stale' }
}

function staleMessage (platform, reason) {
  const why = reason === 'unstamped'
    ? `${platform}/ has no record of what it was made from, so it may be older than the native code in plugins/ and app.json.`
    : `${platform}/ was made before the latest changes to plugins/ or app.json.`
  return [
    why,
    'A build from it would leave those changes out. Make it again, then build:',
    '',
    `  npx expo prebuild --platform ${platform} --clean`,
    ''
  ].join('\n')
}

module.exports = {
  STAMP_NAME,
  checkNativeFolder,
  nativeInputs,
  nativeInputsHash,
  staleMessage,
  writeStamp
}
