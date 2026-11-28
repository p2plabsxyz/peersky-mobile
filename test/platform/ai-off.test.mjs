import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'
import { parseBrowserPreferences, searchEngineForAI } from '../../app/settings/browser-preferences.mjs'

// AI off in Settings > Local AI means off: no AI option shows, the search
// engine leaves DuckDuckGo's AI, and the backend answers no AI request.

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const index = await read('app/index.tsx')
const chat = await read('app/ai/AIChatScreen.tsx')
const settings = await read('app/settings/AI.tsx')
const settingsScreen = await read('app/settings/SettingsScreen.tsx')
const preferencesHook = await read('app/settings/useBrowserPreferences.ts')
const p2pmd = await read('backend/p2pmd/server.mjs')

describe('the search engine with AI off', () => {
  test('a new phone, with AI off, searches DuckDuckGo without AI', () => {
    const fresh = parseBrowserPreferences(null)
    assert.equal(fresh.searchEngine, 'duckduckgo')
    assert.deepEqual(searchEngineForAI(fresh, false), { searchEngine: 'duckduckgo-noai', searchEngineAI: 'moved' })
  })

  test('goes back to DuckDuckGo with AI only when AI off moved it', () => {
    assert.deepEqual(searchEngineForAI({ searchEngine: 'duckduckgo-noai', searchEngineAI: 'moved' }, true), { searchEngine: 'duckduckgo', searchEngineAI: 'on' })
    assert.deepEqual(searchEngineForAI({ searchEngine: 'duckduckgo-noai', searchEngineAI: 'off' }, true), { searchEngineAI: 'on' })
    assert.deepEqual(searchEngineForAI({ searchEngine: 'duckduckgo', searchEngineAI: 'on' }, true), {})
    assert.deepEqual(searchEngineForAI({ searchEngine: 'duckduckgo', searchEngineAI: 'on' }, false), { searchEngine: 'duckduckgo-noai', searchEngineAI: 'moved' })
  })

  test('leaves an engine the person picked', () => {
    for (const searchEngine of ['startpage', 'ecosia', 'kagi', 'custom']) {
      assert.deepEqual(searchEngineForAI({ searchEngine, searchEngineAI: 'on' }, false), { searchEngineAI: 'off' }, searchEngine)
    }
    // DuckDuckGo with AI picked while AI was off stays, through a restart.
    assert.deepEqual(searchEngineForAI({ searchEngine: 'duckduckgo', searchEngineAI: 'off' }, false), {})
    // Picking says what AI was then.
    assert.match(preferencesHook, /setSearchEngine: \(searchEngine: SearchEngine\) => \{\s+return updatePreferences\(\{ searchEngine, searchEngineAI: pickedFor\(\) \}\)/)
    assert.match(preferencesHook, /searchEngine: 'custom',\s+searchEngineAI: pickedFor\(\)/)
    assert.match(preferencesHook, /function pickedFor \(\) \{\s+return isAISettingOn\(\) \? 'on' : 'off'/)
  })

  test('follows the switch as soon as it moves', () => {
    assert.match(index, /if \(!browserPreferencesReady\) return\s+setSearchEngineForAI\(searchEngineForAI\(browserPreferences, aiSettingOn\)\)\s+\}, \[browserPreferencesReady, aiSettingOn\]\)/)
    assert.match(index, /onAISwitched=\{\(\) => setAiRevision\(\(value\) => value \+ 1\)\}/)
    assert.match(settingsScreen, /<AISettings[^>]*onAISwitched=\{props\.onAISwitched\}/)
    assert.match(settings, /\} finally \{\s+onAISwitched\?\.\(\)\s+await refresh\(\)/)
  })
})

describe('the screens with AI off', () => {
  test('AI Chat opened directly shows only the note and the way to the setting', () => {
    assert.match(chat, /if \(notReady && \(messages\.length === 0 \|\| availability === 'off'\)\) \{/)
    assert.match(chat, /\{availability !== 'off' && \(\s+<Text style=\{\[styles\.privacyLine/)
    // No welcome first: it shows once AI is on.
    assert.match(index, /: activeTab === 'ai' && showAiWelcome && aiSettingOn\n/)
  })

  test('P2PMD has no Local AI, and an open panel closes', () => {
    // And the notice of what it put in the note, with its Undo.
    assert.match(p2pmd, /html\[data-peersky-ai="off"\] #ai-open,\s+html\[data-peersky-ai="off"\] #ai-open-divider,\s+html\[data-peersky-ai="off"\] #ai-backdrop,\s+html\[data-peersky-ai="off"\] #ai-news,\s+html\[data-peersky-ai="off"\] #ai-done \{ display: none !important; \}/)
    // The line that set the button apart goes with it: it led to nothing.
    assert.match(p2pmd, /<div class="toolbar-divider" id="ai-open-divider" aria-hidden="true"><\/div>\n\s+<button type="button" id="ai-open"/)
    assert.match(p2pmd, /document\.addEventListener\('peersky-ai-change', \(\) => \{\s+if \(!aiOff\(\)\) return\s+closeAiPanel\(\)/)
    assert.match(p2pmd, /if \(aiJob \|\| input\.readOnly \|\| !input\.value\.trim\(\) \|\| aiOff\(\)\) return/)
    // The app marks the editor before it draws, and again when AI changes.
    assert.match(index, /injectedJavaScriptBeforeContentLoaded=\{`\$\{createServerTokenScript\(p2pmdRoom\.token\)\}\\n\$\{p2pmdThemeScript\(browserIsDark\)\}\\n\$\{p2pmdAiScript\(aiSettingOn\)\}`\}/)
    assert.match(index, /p2pmdWebViewRef\.current\?\.injectJavaScript\(p2pmdAiScript\(aiSettingOn\)\)\s+\}, \[aiSettingOn\]\)/)
  })

  test('P2PMD reads, writes and lists nothing of AI memory while AI is off', async () => {
    const host = await read('app/ai/p2pmd-ai.ts')
    assert.match(host, /function memoryOn \(\) \{\s+return isAISettingOn\(\) && isAIMemoryOn\(\)\s+\}/)
    // Every memory action of the note's page asks it, and none asks memory alone.
    assert.equal(host.match(/isAIMemoryOn\(\)/g).length, 1)
    for (const action of ['ai-save', 'ai-memory-news', 'ai-memory-dismiss', 'ai-history', 'ai-history-remove']) {
      const at = host.indexOf(`case '${action}':`)
      assert.ok(at > 0, action)
      assert.match(host.slice(at, host.indexOf('return {', at)), /memoryOn\(\)/, action)
    }
    assert.match(host, /memory: memoryOn\(\)/)
  })

  test('the editor mark is set once, and the page hears only a change', () => {
    const start = index.indexOf('function p2pmdAiScript (on: boolean) {')
    const body = index.slice(start, index.indexOf('\n  }\n', start))
    const make = (on) => new Function('on', body.slice(body.indexOf('{') + 1))(on) // eslint-disable-line no-new-func
    const run = (script, root) => {
      const events = []
      const document = { documentElement: root, dispatchEvent: (event) => events.push(event.type) }
      new Function('document', 'Event', script)(document, class { constructor (type) { this.type = type } }) // eslint-disable-line no-new-func
      return events
    }
    const root = { dataset: {} }
    assert.deepEqual(run(make(false), root), [])
    assert.equal(root.dataset.peerskyAi, 'off')
    assert.deepEqual(run(make(true), root), ['peersky-ai-change'])
    assert.deepEqual(run(make(true), root), [])
    assert.equal(root.dataset.peerskyAi, 'on')
    assert.deepEqual(run(make(false), null), [])
  })
})
