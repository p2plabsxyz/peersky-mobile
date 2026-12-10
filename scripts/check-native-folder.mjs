#!/usr/bin/env node
// Stops `npm run ios` or `npm run android` when ios/ or android/ was made
// from older native code than this checkout has (plugins/native-folder-stamp.js).
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { checkNativeFolder, staleMessage } = require('../plugins/native-folder-stamp.js')

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const platform = process.argv[2]
if (platform !== 'ios' && platform !== 'android') {
  console.error('Usage: node scripts/check-native-folder.mjs ios|android')
  process.exit(2)
}

const { ok, reason } = checkNativeFolder(projectRoot, platform)
if (!ok) {
  console.error(staleMessage(platform, reason))
  process.exit(1)
}
