import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  MAX_QUEUED_INCOMING_URLS,
  REPEATED_INCOMING_URL_MS,
  createIncomingUrlQueue
} from '../../app/incoming-url-queue.mjs'

const INVITE = 'peersky://p2p/peerchat/#room=3a893c0cc62c92857e00cc1896fafa9aa817b0a4e212ced6ca76e5ef3de539a6'

test('a link that arrives with nobody listening waits for the next screen', () => {
  const queue = createIncomingUrlQueue()
  queue.push(INVITE)

  const opened = []
  queue.subscribe((url) => opened.push(url))
  assert.deepEqual(opened, [INVITE])
})

// Tapping an invite in Notes sends expo-router to the unmatched route, which
// unmounts the browser and mounts a new one on the way back. The link used to
// be delivered to the screen on its way out and go nowhere.
test('a link delivered to a screen that goes away is replayed to the next one', () => {
  const queue = createIncomingUrlQueue()

  const leaving = []
  const unsubscribe = queue.subscribe((url) => leaving.push(url))
  queue.push(INVITE)
  assert.deepEqual(leaving, [INVITE])
  unsubscribe()

  const arriving = []
  queue.subscribe((url) => arriving.push(url))
  assert.deepEqual(arriving, [INVITE])
})

test('a link the browser loaded is not opened again on the next mount', () => {
  const queue = createIncomingUrlQueue()
  const unsubscribe = queue.subscribe(() => queue.settle(INVITE))
  queue.push(INVITE)
  unsubscribe()

  const reopened = []
  queue.subscribe((url) => reopened.push(url))
  assert.deepEqual(reopened, [])
  assert.deepEqual(queue.pending, [])
})

// A cold start reads the launch URL and hears the same one as an event.
test('the same link arriving twice opens one tab', () => {
  const queue = createIncomingUrlQueue()
  const opened = []
  queue.subscribe((url) => opened.push(url))

  queue.push(INVITE)
  queue.push(INVITE)
  assert.deepEqual(opened, [INVITE])
})

test('the same link can be opened again once it has been handled', () => {
  let clock = 1000
  const queue = createIncomingUrlQueue({ now: () => clock })
  const opened = []
  queue.subscribe((url) => {
    opened.push(url)
    queue.settle(url)
  })

  queue.push(INVITE)
  clock += REPEATED_INCOMING_URL_MS
  queue.push(INVITE)
  assert.deepEqual(opened, [INVITE, INVITE])
})

// Each link from another app opens a tab of its own now, so the same tap
// heard twice, after the first was already opened, would be two tabs.
test('the same link again a moment after it was opened is the same tap', () => {
  let clock = 1000
  const queue = createIncomingUrlQueue({ now: () => clock })
  const opened = []
  queue.subscribe((url) => {
    opened.push(url)
    queue.settle(url)
  })

  queue.push('https://example.com/a')
  clock += 500
  queue.push('https://example.com/a')
  queue.push('https://example.com/b')
  clock += REPEATED_INCOMING_URL_MS - 600
  queue.push('https://example.com/a')
  assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/b'])
  clock += 200
  queue.push('https://example.com/a')
  assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/b', 'https://example.com/a'])
})

test('the links it remembers for that stay few, however many come', () => {
  // All at the same moment, so only room lets one go.
  const queue = createIncomingUrlQueue({ now: () => 0 })
  const opened = []
  queue.subscribe((url) => {
    opened.push(url)
    queue.settle(url)
  })
  for (let index = 0; index < 100; index += 1) queue.push(`https://example.com/${index}`)
  assert.equal(opened.length, 100)
  // The first ones were let go to make room, so they open again.
  queue.push('https://example.com/0')
  assert.equal(opened.length, 101)
})

test('a burst of links cannot grow without bound', () => {
  const queue = createIncomingUrlQueue()
  for (let index = 0; index < MAX_QUEUED_INCOMING_URLS + 3; index += 1) {
    queue.push(`https://example.com/${index}`)
  }

  assert.equal(queue.pending.length, MAX_QUEUED_INCOMING_URLS)
  assert.equal(queue.pending.at(-1), `https://example.com/${MAX_QUEUED_INCOMING_URLS + 2}`)
})

test('nothing that is not a link is queued', () => {
  const queue = createIncomingUrlQueue()
  queue.push(null)
  queue.push('')
  queue.push('   ')
  queue.push(undefined)
  assert.deepEqual(queue.pending, [])
})

// With PeerSky as the default browser, every link from another app took the
// place of the page on screen. It opens in a tab of its own now.
test('a link from another app opens in a tab of its own', async () => {
  const { readFile } = await import('node:fs/promises')
  const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
  const effect = app.slice(app.indexOf('    if (!browserSessionReady || !pendingIncomingUrl) return'), app.indexOf('}, [browserSessionReady, isBooting, pendingIncomingUrl])'))
  assert.match(effect, /openIncomingUrl\(incomingUrl\)/)
  assert.doesNotMatch(effect, /loadBrowserUrl\(/)

  const open = app.slice(app.indexOf('  function openIncomingUrl ('), app.indexOf('  // A tab opened from another, by a link'))
  // An app already open in a tab is shown there, the invite in the link too.
  assert.match(open, /findBrowserTabShowingApp\(tabsState, app\)/)
  assert.match(open, /onBrowserSwitchTab\(appTab\.id\)\s+\/\/[^\n]*\n\s+setPendingRestoredUrl\(url\)/)
  // A tab with only the home page in it will do.
  assert.match(open, /if \(appTab \|\| isUntouchedHomeTab\(activeTab\)\) \{/)
  // Anything else gets a new tab, with no tab to go back to: Android's Back
  // goes back to the app the link came from.
  assert.match(open, /openBrowserUrlInNewTab\(url, \{ fromTab: false \}\)/)
  const newTab = app.slice(app.indexOf('  function openBrowserUrlInNewTab ('), app.indexOf('  function openIncomingUrl ('))
  assert.match(newTab, /if \(fromTab && openerTabId\) browserTabOpenersRef\.current\.set/)
})
