import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { createBrowserErrorHtml } from '../../app/browser-html.mjs'
import { hyperErrorText, isDriveNotFoundYet } from '../../app/hyperdrive/drive-errors.mjs'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const STILL_LOOKING = 'Still looking for this drive. New drives can take a minute to show up, so try again shortly.'

// A drive made a moment ago on another device is not found for a minute or
// so. Hyperdrive, P2P Data, the drive viewer and the browser said nobody who
// has it was online, as if it would not come, with no Try again.
describe('a drive not found yet', () => {
  test('says to try again shortly, and keeps every other error as it was', () => {
    assert.equal(hyperErrorText({ code: 'no-peers', error: 'Nobody who has this drive could be reached.' }, 'Fallback'), STILL_LOOKING)
    assert.equal(hyperErrorText({ code: 'timeout', error: 'The drive did not answer.' }, 'Fallback'), 'The drive did not answer.')
    assert.equal(hyperErrorText({ ok: false }, 'Fallback'), 'Fallback')
    assert.equal(hyperErrorText(null, 'Fallback'), 'Fallback')
    assert.equal(isDriveNotFoundYet({ code: 'no-peers' }), true)
    for (const response of [{ code: 'private' }, { error: 'no-peers' }, {}, null, undefined]) {
      assert.equal(isDriveNotFoundYet(response), false)
    }
  })

  test('Hyperdrive puts Try again beside it, which fetches the same address again', () => {
    const screen = read('app/hyperdrive/HyperdriveScreen.tsx')
    const fetch = screen.slice(screen.indexOf('async function fetchLocation'), screen.indexOf('async function openItem'))
    assert.match(fetch, /isDriveNotFoundYet\(response\) \? \{ kind: 'fetch', url: normalizedUrl, recordRecent \} : null/)
    const offline = screen.slice(screen.indexOf('async function runOfflineAction'), screen.indexOf('function chooseUploadSource'))
    assert.match(offline, /isDriveNotFoundYet\(response\) \? \{ kind: 'offline' \} : null/)
    // A download this page watches that stops for it too.
    assert.match(screen, /if \(!showLoading && match\?\.status === 'error'\) \{\s+setError\(hyperErrorText\(match, [^\n]+\), isDriveNotFoundYet\(match\) \? \{ kind: 'offline' \} : null\)/)

    const retry = screen.slice(screen.indexOf('function retryAfterError'), screen.indexOf('function chooseUploadSource'))
    assert.match(retry, /if \(retry\.kind === 'fetch'\) void fetchLocation\(retry\.url, retry\.recordRecent\)/)
    assert.match(retry, /else void runOfflineAction\(offlineItem \? RPC_HYPER_OFFLINE_RESUME : RPC_HYPER_OFFLINE_KEEP\)/)

    const view = screen.slice(screen.indexOf('{errorState && ('), screen.indexOf('{notice && <Text'))
    assert.match(view, /\{errorState\.retry && \(/)
    assert.match(view, /onPress=\{retryAfterError\}/)
    assert.match(view, /\{t\('Try again'\)\}/)
    // Only the shared wording, not a copy of it.
    assert.doesNotMatch(screen, /function hyperErrorText/)
    assert.doesNotMatch(screen, /Nobody who has this drive is online/)
  })

  test('the drive viewer says it in the same words, beside its Try again', () => {
    const viewer = read('assets/hyperdrive-viewer/app.js')
    assert.match(viewer, /'no-peers': \{ icon: 'drive', text: msg\('Still looking for this drive\. New drives can take a minute to show up, so try again shortly\.'\) \}/)
    assert.match(viewer, /if \(code !== 'private'\) actions\.push\(button\(\{ label: t\('Try again'\)/)
    // The copy the app serves is made from it.
    assert.ok(read('backend/hyperdrive-viewer/viewer-runtime.mjs').includes(STILL_LOOKING))
    assert.ok(JSON.parse(read('app/i18n/viewer-strings.json')).strings.includes(STILL_LOOKING))
  })

  test('a hyper:// link opened in the browser says it too, and Try again loads it again in place', () => {
    const key = 'hyper://a7a86104abd0e6032dd21c72d4f660aefc674962aebe4e9fb3115c479cd03ed1/'
    const html = createBrowserErrorHtml(key, 'Nobody who has this drive could be reached.', false, 'no-peers')
    assert.ok(html.includes(`<p class="lead alone">${STILL_LOOKING}</p>`))
    assert.ok(html.includes(`<a class="retry" href="${key}">Try again</a>`))
    assert.ok(html.includes(`<title>${STILL_LOOKING}</title>`))
    assert.doesNotMatch(html, /<h1>/)

    // The backend's code comes with the error to the page that shows it.
    const app = read('app/index.tsx')
    const load = app.slice(app.indexOf('async function loadHyperBrowserUrl'), app.indexOf('function openBrowserHome'))
    assert.match(load, /code: typeof response\.code === 'string' \? response\.code : undefined/)
    assert.match(load, /createBrowserErrorHtml\(nextUrl, message, browserIsDark, typeof code === 'string' \? code : undefined\)/)
    // Try again is the page's own address, loaded again in its step.
    const hyperLink = app.slice(app.indexOf("if (action.action === 'load-hyper' && action.url) {"), app.indexOf("if (action.action === 'commit-web'"))
    assert.match(hyperLink, /if \(expectedEntry\.source\.kind === 'error' && expectedEntry\.url === action\.url\) \{\s+void loadHyperBrowserUrl\(action\.url, false\)/)
    // It spins where reload goes meanwhile, and that stops it.
    assert.match(app, /\) \|\| \(\n\s+\/\/ So does a page that would not load, [^\n]+\n\s+browserSource\.kind === 'error' && browserIsLoading\n\s+\)/)
    assert.match(app, /if \(browserIsLoading && \(browserSource\.kind === 'web' \|\| browserSource\.kind === 'error'\)\) \{\s+cancelPendingBrowserLoad\(\)/)
  })
})
