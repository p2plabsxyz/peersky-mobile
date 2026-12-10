import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'

const MODULES = new URL('../../modules/', import.meta.url)
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8').catch(() => '')

// An Android build leaves Gradle's output inside each local module
// (modules/<name>/android/build, hundreds of files). Committed with
// `git add -A`, it would go into the repository.
test('no local module leaves its Android build output to be committed', async () => {
  const root = await read('.gitignore')
  const names = (await readdir(MODULES, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
  let checked = 0
  for (const name of names) {
    const android = await readdir(new URL(`${name}/android/`, MODULES)).catch(() => null)
    if (!android) continue
    checked++
    const own = await read(`modules/${name}/.gitignore`)
    const ignored = /^\/?android\/build\/?$/m.test(own) ||
      new RegExp(`^/?modules/(?:\\*|${name})/android/build/?$`, 'm').test(root)
    assert.ok(ignored, `modules/${name}/android/build is not ignored`)
  }
  assert.ok(checked > 0)
})
