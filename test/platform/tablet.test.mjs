import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { onTablet } from '../../app/tablet.mjs'

// On an iPad, Settings said "This phone" and Link Device "Android phone" on
// an Android tablet.
test('an iPad or an Android tablet, by the screen it has', () => {
  assert.equal(onTablet({ os: 'ios', pad: true, width: 1024, height: 1366 }), true)
  assert.equal(onTablet({ os: 'ios', pad: false, width: 440, height: 956 }), false)
  // An iPhone held sideways, or a big one, is still a phone.
  assert.equal(onTablet({ os: 'ios', width: 956, height: 956 }), false)
  // Android counts a tablet from a short side of 600 dp, either way up.
  assert.equal(onTablet({ os: 'android', width: 1280, height: 800 }), true)
  assert.equal(onTablet({ os: 'android', width: 600, height: 960 }), true)
  assert.equal(onTablet({ os: 'android', width: 412, height: 915 }), false)
  assert.equal(onTablet({ os: 'android', width: 915, height: 412 }), false)
  assert.equal(onTablet({ os: 'android', pad: true, width: 412, height: 915 }), false)
  for (const odd of [undefined, {}, { os: 'android' }, { os: 'android', width: NaN, height: 900 }, { os: 'android', width: '800', height: '1280' }, { os: 'web', width: 1280, height: 800 }]) {
    assert.equal(onTablet(odd), false)
  }
})

// An iPad by what iOS says it is, an Android tablet by its whole screen, so
// a split window on a tablet still counts as one.
test('isTablet reads the platform and the whole screen', async () => {
  const source = await readFile(new URL('../../app/tablet.ts', import.meta.url), 'utf8')
  assert.match(source, /export function isTablet \(\): boolean \{\n\s+const \{ width, height \} = Dimensions\.get\('screen'\)\n\s+return onTablet\(\{ os: Platform\.OS, pad: Platform\.OS === 'ios' && Platform\.isPad, width, height \}\)/)
})
