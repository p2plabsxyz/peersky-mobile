#!/usr/bin/env node
// Puts the speech engine AI Chat's voice mode speaks with on Android in
// place: the official sherpa-onnx 2.0.1 AAR (Apache-2.0) from its GitHub
// release, checked against its SHA-256. It goes in
// modules/peersky-voice/android/libs (not in git), where the voice module's
// build.gradle finds it. Without it the app still builds, and voice mode
// says spoken answers are not in this build.
//
//   node scripts/fetch-voice-android.mjs
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const SHERPA_AAR = Object.freeze({
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.1/sherpa-onnx-2.0.1.aar',
  sha256: 'a8d09d1d32f3eb8520482c6d3d43fae674681c5b050385967c70a3c2c9bf0ee7',
  file: join(ROOT, 'modules/peersky-voice/android/libs/sherpa-onnx-2.0.1.aar')
})

async function sha256 (file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function main () {
  const { url, sha256: want, file } = SHERPA_AAR
  if (existsSync(file) && await sha256(file) === want) {
    console.log(`${file} is in place`)
    return
  }
  mkdirSync(dirname(file), { recursive: true })
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${url}`)
  const part = `${file}.part`
  await writeFile(part, Buffer.from(await res.arrayBuffer()))
  const got = await sha256(part)
  if (got !== want) {
    rmSync(part, { force: true })
    throw new Error(`The AAR does not match its SHA-256 (${got})`)
  }
  renameSync(part, file)
  console.log(`${file} is in place`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
}
