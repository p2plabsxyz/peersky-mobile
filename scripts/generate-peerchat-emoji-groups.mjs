#!/usr/bin/env node
// Writes assets/peerchat/emoji-groups.json, the picker's groups in Unicode's
// order, from emoji-test.txt and assets/peerchat/emojilib-emoji-en-US.json:
//   node scripts/generate-peerchat-emoji-groups.mjs <emoji-test.txt>
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const GROUPS = {
  'Smileys & Emotion': 'smileys',
  'People & Body': 'people',
  'Animals & Nature': 'animals',
  'Food & Drink': 'food',
  'Travel & Places': 'travel',
  Activities: 'activities',
  Objects: 'objects',
  Symbols: 'symbols',
  Flags: 'flags'
}

const source = process.argv[2]
if (!source) {
  console.error('usage: node scripts/generate-peerchat-emoji-groups.mjs <emoji-test.txt>')
  process.exit(1)
}

const assets = new URL('../assets/peerchat/', import.meta.url)
const known = new Set(Object.keys(JSON.parse(readFileSync(new URL('emojilib-emoji-en-US.json', assets), 'utf8'))))
const groups = Object.fromEntries(Object.values(GROUPS).map((id) => [id, []]))
let group = null
for (const line of readFileSync(source, 'utf8').split('\n')) {
  const heading = line.match(/^# group: (.+)$/)
  if (heading) {
    group = GROUPS[heading[1]] || null
    continue
  }
  const listed = line.match(/^([0-9A-F ]+?)\s*;\s*fully-qualified\s*#/)
  if (!group || !listed) continue
  const emoji = String.fromCodePoint(...listed[1].split(' ').map((hex) => parseInt(hex, 16)))
  if (known.delete(emoji)) groups[group].push(emoji)
}
if (known.size) {
  console.error(`Not in ${source}: ${[...known].join(' ')}`)
  process.exit(1)
}

const lines = Object.entries(groups).map(([id, list]) => `  ${JSON.stringify(id)}: ${JSON.stringify(list)}`)
const target = fileURLToPath(new URL('emoji-groups.json', assets))
writeFileSync(target, `{\n${lines.join(',\n')}\n}\n`)
console.log(`Wrote ${target}`)
