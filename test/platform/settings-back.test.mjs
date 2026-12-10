import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'

import { SETTINGS_PARENT_PAGES, settingsBackTarget } from '../../app/settings/settings-back.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('back in Settings', () => {
  it('goes up a page, to the list, or out of Settings', () => {
    assert.equal(settingsBackTarget({ page: 'main' }), null)
    assert.equal(settingsBackTarget({ page: 'ai' }), 'main')
    assert.equal(settingsBackTarget({ page: 'licenses' }), 'about')
    assert.equal(settingsBackTarget({ page: 'site-data', initialPage: 'data-clearing', closeOnBack: true }), 'data-clearing')
    // Opened straight onto Local AI from AI Chat's gear: back leaves.
    assert.equal(settingsBackTarget({ page: 'ai', initialPage: 'ai', closeOnBack: true }), null)
    assert.equal(settingsBackTarget({ page: 'ai', initialPage: 'ai', closeOnBack: false }), 'main')
    assert.equal(Object.isFrozen(SETTINGS_PARENT_PAGES), true)
  })

  it('takes the same step from the arrow at the top as from the swipe and Android\'s button', async () => {
    const source = await read('app/settings/SettingsScreen.tsx')
    // The arrow on Local AI opened from AI Chat went to the Settings list,
    // while the swipe went back to AI Chat.
    assert.doesNotMatch(source, /onBack=\{\(\) => changePage\(/)
    assert.match(source, /const goBack = \(\) => \{\s*if \(!goBackOnePage\(\)\) props\.onClose\(\)\s*\}/)
    assert.match(source, /settingsBackTarget\(\{ page: pageRef\.current, initialPage: props\.initialPage, closeOnBack: props\.closeOnBack \}\)/)
  })
})
