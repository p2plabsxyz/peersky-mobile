import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  BROWSER_HOME_URL,
  commitBrowserEntryState,
  getBrowserBackState,
  getBrowserForwardState,
  formatBridgeSite,
  createBlankPageCheckScript,
  getFileHandoffAction,
  parseBlankPageMessage,
  getBrowserMessagePageUrl,
  getHyperBridgeSite,
  getBrowserRequestAction,
  getBrowserTraversal,
  getHttpsUpgradeUrl,
  getHyperSiteId,
  recordBrowserErrorState,
  getWebSiteId,
  isBridgeSiteId,
  getBrowserWebViewKey,
  getHyperDriveListingUrl,
  getSearchUrl,
  isHyperUrl,
  isStaleBrowserLoad,
  isUncommittedNavigationFinish,
  isWebUrl,
  MAX_BROWSER_HISTORY_ENTRIES,
  MAX_BROWSER_URL_LENGTH,
  normalizeBrowserAddress,
  recordBrowserWebNavigationState,
  normalizeCustomSearchUrl,
  replaceBrowserEntryState,
  syncBrowserEntryState,
  getBrowserWebViewSource,
  needsNewBrowserWebView
} from '../../app/browser-shell.mjs'
import {
  INTERNAL_APPS,
  canUseP2pAppPageActions,
  getRuntimeAppFromUrl,
  getRuntimeAppTitle,
  getRuntimeAppUrl
} from '../../app/internal-apps-registry.mjs'

describe('browser shell navigation helpers', () => {
  test('on Android a finish for an address nothing committed is not the page on screen', () => {
    const page = 'https://phish.example/sign-in'
    const committed = new Set([page])
    // A 204 or a cancelled download reports a finish with the address it was going to.
    assert.equal(isUncommittedNavigationFinish({ platform: 'android', isLoadStart: false, committedUrls: committed, url: 'https://www.google.com/generate_204' }), true)
    // The page that did commit, or one it moved to with replaceState while loading, is.
    assert.equal(isUncommittedNavigationFinish({ platform: 'android', isLoadStart: false, committedUrls: committed, url: page }), false)
    assert.equal(isUncommittedNavigationFinish({ platform: 'android', isLoadStart: false, committedUrls: new Set([page, `${page}?clean`]), url: page }), false)
    // A start is a commit on Android, nothing known yet decides nothing, and iOS is unchanged.
    assert.equal(isUncommittedNavigationFinish({ platform: 'android', isLoadStart: true, committedUrls: committed, url: 'https://other.example/' }), false)
    assert.equal(isUncommittedNavigationFinish({ platform: 'android', isLoadStart: false, committedUrls: undefined, url: 'https://other.example/' }), false)
    assert.equal(isUncommittedNavigationFinish({ platform: 'ios', isLoadStart: false, committedUrls: committed, url: 'https://other.example/' }), false)
  })

  test('the browser keeps an aborted Android navigation out of the address bar', async () => {
    const { readFile } = await import('node:fs/promises')
    const source = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    assert.match(source, /committed\.add\(event\.nativeEvent\.url\)/)
    assert.match(source, /if \(isUncommittedNavigationFinish\(\{[\s\S]*?committedUrls: browserCommittedUrlsRef\.current\.get\(tab\.id\),[\s\S]*?\}\)\) return/)
    assert.match(source, /browserCommittedUrlsRef\.current\.set\(tab\.id, new Set\(\[navigationState\.url\]\)\)/)
  })

  test('normalizes address bar input before routing', () => {
    assert.equal(normalizeBrowserAddress(''), BROWSER_HOME_URL)
    assert.equal(normalizeBrowserAddress('  peersky://home  '), BROWSER_HOME_URL)
    assert.equal(normalizeBrowserAddress('hyper://akhilesh.art/'), 'hyper://akhilesh.art/')
    assert.equal(normalizeBrowserAddress('mailto:test@example.com'), 'mailto:test@example.com')
    assert.equal(normalizeBrowserAddress('https://example.com/path'), 'https://example.com/path')
    assert.equal(normalizeBrowserAddress('localhost:3000'), 'http://localhost:3000')
    assert.equal(normalizeBrowserAddress('127.0.0.1:9090/doc'), 'http://127.0.0.1:9090/doc')
    assert.equal(normalizeBrowserAddress('10.0.2.2:8080'), 'http://10.0.2.2:8080')
    assert.equal(normalizeBrowserAddress('akhilesh.art'), 'https://akhilesh.art')
    assert.equal(normalizeBrowserAddress('search words'), 'https://duckduckgo.com/?q=search%20words')
    assert.equal(normalizeBrowserAddress('peersky'), 'https://duckduckgo.com/?q=peersky')
    assert.equal(
      normalizeBrowserAddress('search words', 'custom', 'https://example.com/find?q=%s'),
      'https://example.com/find?q=search%20words'
    )
    assert.equal(getSearchUrl('unknown', 'fallback search'), 'https://duckduckgo.com/?q=fallback%20search')
  })

  test('validates custom search URLs and safely substitutes encoded queries', () => {
    assert.equal(
      normalizeCustomSearchUrl(' https://example.com/find?q=%s '),
      'https://example.com/find?q=%s'
    )
    assert.equal(
      getSearchUrl('custom', 'privacy & p2p', 'https://example.com/?q=%s'),
      'https://example.com/?q=privacy%20%26%20p2p'
    )
    assert.equal(
      getSearchUrl('custom', 'fallback', 'http://example.com/?q=%s'),
      'https://duckduckgo.com/?q=fallback'
    )
    assert.equal(normalizeCustomSearchUrl('https://example.com/search'), null)
    assert.equal(normalizeCustomSearchUrl('https://user:pass@example.com/?q=%s'), null)
  })

  test('detects supported web and hyper schemes only', () => {
    assert.equal(isWebUrl('https://example.com'), true)
    assert.equal(isWebUrl('http://example.com'), true)
    assert.equal(isWebUrl('hyper://example.com'), false)
    assert.equal(isHyperUrl('hyper://example.com'), true)
    assert.equal(isHyperUrl('https://example.com'), false)
  })

  test('isolates native WebView history across rendering modes', () => {
    assert.equal(getBrowserWebViewKey('tab-1', 'web'), 'tab-1:web')
    assert.equal(getBrowserWebViewKey('tab-1', 'hyper'), 'tab-1:hyper')
    assert.notEqual(
      getBrowserWebViewKey('tab-1', 'web'),
      getBrowserWebViewKey('tab-1', 'hyper')
    )
  })

  test('commits replaces and syncs active browser history entries', () => {
    const initial = {
      history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }],
      historyIndex: 0
    }

    const first = commitBrowserEntryState(initial, 'hyper://site/', {
      kind: 'hyper',
      html: '<h1>site</h1>',
      baseUrl: 'hyper://site/'
    })

    assert.equal(first.history.length, 2)
    assert.equal(first.historyIndex, 1)
    assert.equal(first.currentUrl, 'hyper://site/')
    assert.equal(first.address, 'hyper://site/')
    assert.equal(first.canGoBack, true)
    assert.equal(first.canGoForward, false)
    assert.equal(first.webCanGoBack, false)
    assert.equal(first.webCanGoForward, false)

    const replaced = replaceBrowserEntryState(first, 'hyper://site/index.html', {
      kind: 'hyper',
      html: '<h1>index</h1>',
      baseUrl: 'hyper://site/index.html'
    })

    assert.equal(replaced.history.length, 2)
    assert.equal(replaced.history[1].url, 'hyper://site/index.html')
    assert.equal(replaced.currentUrl, 'hyper://site/index.html')

    const synced = syncBrowserEntryState(replaced, 'https://example.com/final', {
      kind: 'web',
      uri: 'https://example.com/final'
    })

    assert.equal(synced.history.length, 2)
    assert.deepEqual(synced.history[1], {
      url: 'https://example.com/final',
      source: { kind: 'web', uri: 'https://example.com/final' }
    })
  })

  test('navigates back and forward across browser history state', () => {
    const initial = {
      history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }],
      historyIndex: 0
    }
    const withHyper = commitBrowserEntryState(initial, 'hyper://site/', { kind: 'hyper', html: '', baseUrl: 'hyper://site/' })
    const withWeb = commitBrowserEntryState(withHyper, 'https://example.com', { kind: 'web', uri: 'https://example.com' })

    const back = getBrowserBackState(withWeb)
    assert.equal(back.currentUrl, 'hyper://site/')
    assert.equal(back.canGoBack, true)
    assert.equal(back.canGoForward, true)

    const backHome = getBrowserBackState(back)
    assert.equal(backHome.currentUrl, BROWSER_HOME_URL)
    assert.equal(backHome.address, '')
    assert.equal(backHome.canGoBack, false)
    assert.equal(backHome.canGoForward, true)

    const forward = getBrowserForwardState(backHome)
    assert.equal(forward.currentUrl, 'hyper://site/')
    assert.equal(forward.canGoBack, true)
    assert.equal(forward.canGoForward, true)

    assert.equal(getBrowserBackState(initial), null)
    assert.equal(getBrowserForwardState(withWeb), null)
  })

  test('mirrors native web navigation into restorable browser history', () => {
    const initial = {
      history: [{ url: 'https://peersky.p2plabs.xyz/', source: { kind: 'web', uri: 'https://peersky.p2plabs.xyz/' } }],
      historyIndex: 0
    }
    const pageOne = recordBrowserWebNavigationState(initial, 'https://peersky.p2plabs.xyz/#features', {
      kind: 'web',
      uri: 'https://peersky.p2plabs.xyz/#features'
    })
    const pageTwo = recordBrowserWebNavigationState(pageOne, 'https://peersky.p2plabs.xyz/#downloads', {
      kind: 'web',
      uri: 'https://peersky.p2plabs.xyz/#downloads'
    })
    const back = recordBrowserWebNavigationState(pageTwo, 'https://peersky.p2plabs.xyz/#features', {
      kind: 'web',
      uri: 'https://peersky.p2plabs.xyz/#features'
    }, 'back')

    assert.equal(pageTwo.history.length, 3)
    assert.equal(pageTwo.historyIndex, 2)
    assert.equal(back.history.length, 3)
    assert.equal(back.historyIndex, 1)
    assert.equal(back.canGoForward, true)
  })

  test('repeated native back transitions terminate at the first web page', () => {
    let state = {
      history: [{ url: 'https://example.com/1', source: { kind: 'web', uri: 'https://example.com/1' } }],
      historyIndex: 0
    }
    for (let page = 2; page <= 7; page += 1) {
      state = recordBrowserWebNavigationState(state, `https://example.com/${page}`, {
        kind: 'web',
        uri: `https://example.com/${page}`
      })
    }

    for (let page = 6; page >= 1; page -= 1) {
      state = recordBrowserWebNavigationState(state, `https://example.com/${page}`, {
        kind: 'web',
        uri: `https://example.com/${page}`
      }, 'back')
    }

    assert.equal(state.history.length, 7)
    assert.equal(state.historyIndex, 0)
    assert.equal(state.currentUrl, 'https://example.com/1')
    assert.equal(state.canGoBack, false)
    assert.equal(state.canGoForward, true)
  })

  test('deep native back navigation still terminates at Home after history is bounded', () => {
    let state = {
      history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }],
      historyIndex: 0
    }

    for (let index = 0; index < MAX_BROWSER_HISTORY_ENTRIES + 10; index++) {
      const url = `https://example.com/page-${index}`
      state = recordBrowserWebNavigationState(state, url, { kind: 'web', uri: url })
    }

    for (let index = MAX_BROWSER_HISTORY_ENTRIES + 8; index >= 0; index--) {
      const url = `https://example.com/page-${index}`
      state = recordBrowserWebNavigationState(
        state,
        url,
        { kind: 'web', uri: url },
        'back',
        index > 0
      )
    }

    assert.equal(state.historyIndex, 1)
    assert.equal(state.currentUrl, 'https://example.com/page-0')
    assert.equal(getBrowserBackState(state).currentUrl, BROWSER_HOME_URL)
  })

  test('replaces a first-load redirect so Back returns to Home', () => {
    const initial = commitBrowserEntryState({
      history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }],
      historyIndex: 0
    }, 'http://peersky.p2plabs.xyz/', {
      kind: 'web',
      uri: 'http://peersky.p2plabs.xyz/'
    })

    const redirected = recordBrowserWebNavigationState(
      initial,
      'https://peersky.p2plabs.xyz/',
      { kind: 'web', uri: 'https://peersky.p2plabs.xyz/' },
      null,
      false
    )

    assert.equal(redirected.history.length, 2)
    assert.equal(getBrowserBackState(redirected).currentUrl, BROWSER_HOME_URL)
  })

  test('classifies WebView navigation requests from hyper-rendered pages', () => {
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'about:blank', currentSourceKind: 'hyper' }), { action: 'allow' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'data:text/html,ok', currentSourceKind: 'hyper' }), { action: 'block' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'hyper://next/', currentSourceKind: 'hyper' }), {
      action: 'load-hyper',
      url: 'hyper://next/'
    })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'mailto:test@example.com', currentSourceKind: 'hyper' }), {
      action: 'open-external',
      scheme: 'mailto',
      url: 'mailto:test@example.com'
    })
    assert.deepEqual(getBrowserRequestAction({
      requestUrl: 'mailto:test@example.com',
      currentSourceKind: 'web',
      isTopFrame: false
    }), { action: 'block' })
    assert.deepEqual(getBrowserRequestAction({
      requestUrl: 'https://frame.example.com',
      currentSourceKind: 'web',
      isTopFrame: false
    }), { action: 'allow' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'intent://scan/#Intent;end', currentSourceKind: 'web' }), { action: 'block' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'https://example.com', currentSourceKind: 'hyper' }), {
      action: 'commit-web',
      url: 'https://example.com',
      source: { kind: 'web', uri: 'https://example.com' }
    })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'https://example.com', currentSourceKind: 'web' }), { action: 'allow' })
  })

  test('a frame may show a document its page made, a tab may not', () => {
    // Agregore's scratchpad draws its live preview into a data: frame, which
    // stayed blank.
    for (const requestUrl of ['data:text/html;base64,PHA+b2s8L3A+', 'blob:https://agregore.mauve.moe/0b6f', 'about:srcdoc']) {
      for (const currentSourceKind of ['web', 'hyper']) {
        assert.deepEqual(getBrowserRequestAction({ requestUrl, currentSourceKind, isTopFrame: false }), { action: 'allow' })
      }
    }
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'data:text/html,ok', currentSourceKind: 'web', isTopFrame: true }), { action: 'block' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'about:srcdocx', currentSourceKind: 'web', isTopFrame: false }), { action: 'block' })
  })

  test('a hyper:// frame never takes the whole tab with it', () => {
    // An ad or embed pointing at hyper:// used to become a full navigation, so
    // any page could send the tab to a hyper site of its choosing.
    for (const currentSourceKind of ['web', 'hyper']) {
      assert.deepEqual(getBrowserRequestAction({
        requestUrl: 'hyper://somewhere/',
        currentSourceKind,
        isTopFrame: false
      }), { action: 'block' })
    }
  })

  // iOS reports a hyper:// page's own load, from the string the app fetched
  // under its address, as a navigation. Taken over, it loaded the page again,
  // and again.
  test('lets a hyper:// page load under its own address, and keeps links and reloads for the app', () => {
    const page = `hyper://${'ab'.repeat(32)}/docs/index.html`
    const own = (requestUrl, navigationType, more = {}) => getBrowserRequestAction({
      requestUrl,
      currentSourceKind: 'hyper',
      currentUrl: page,
      navigationType,
      ...more
    })
    assert.deepEqual(own(page, 'other'), { action: 'allow' })
    assert.deepEqual(own(`${page}#install`, 'other'), { action: 'allow' })
    // A link to it, a reload, a form or history still goes through the app.
    for (const navigationType of ['click', 'reload', 'formsubmit', 'backforward', undefined]) {
      assert.deepEqual(own(page, navigationType), { action: 'load-hyper', url: page })
    }
    // Another page, a web page's tab, or a frame never gets through.
    const other = `hyper://${'cd'.repeat(32)}/`
    assert.deepEqual(own(other, 'other'), { action: 'load-hyper', url: other })
    assert.deepEqual(own(page, 'other', { currentSourceKind: 'web' }), { action: 'load-hyper', url: page })
    assert.deepEqual(own(page, 'other', { currentUrl: '' }), { action: 'load-hyper', url: page })
    assert.deepEqual(own(page, 'other', { isTopFrame: false }), { action: 'block' })
  })

  test('knows a hyper site by its host, for the publishing permission', () => {
    const hex = 'ab'.repeat(32)
    const z32 = 'y'.repeat(52)
    assert.equal(getHyperSiteId(`hyper://${hex}/app/index.html`), hex)
    assert.equal(getHyperSiteId(`hyper://${z32.toUpperCase()}/`), z32)
    assert.equal(getHyperSiteId('hyper://localhost/?key=x'), null)
    assert.equal(getHyperSiteId('https://example.com/'), null)
    assert.equal(getHyperSiteId('about:blank'), null)
    assert.equal(formatBridgeSite(hex), `hyper://${hex.slice(0, 8)}…${hex.slice(-4)}`)
  })

  // The Agregore scratchpad, on the web and under its hyper:// name. Neither
  // could publish from the phone, though both can on desktop.
  test('knows a hyper site by its domain name and a web site by its origin', () => {
    assert.equal(getHyperSiteId('hyper://Agregore.Mauve.Moe/apps/scratchpad.html'), 'agregore.mauve.moe')
    assert.equal(getHyperSiteId('hyper://a%20b.com/'), null)
    assert.equal(getWebSiteId('https://agregore.mauve.moe/apps/scratchpad.html?x=1#y'), 'https://agregore.mauve.moe')
    assert.equal(getWebSiteId('https://Example.com:8443/'), 'https://example.com:8443')
    assert.equal(getWebSiteId('http://example.com/'), null)
    assert.equal(getWebSiteId('hyper://agregore.mauve.moe/'), null)
    assert.equal(formatBridgeSite('agregore.mauve.moe'), 'hyper://agregore.mauve.moe')
    assert.equal(formatBridgeSite('https://agregore.mauve.moe'), 'https://agregore.mauve.moe')

    for (const id of ['ab'.repeat(32), 'y'.repeat(52), 'agregore.mauve.moe', 'https://agregore.mauve.moe', 'https://example.com:8443']) {
      assert.equal(isBridgeSiteId(id), true, id)
    }
    for (const id of ['', 'localhost', 'http://example.com', 'https://example.com/', 'https://EXAMPLE.com', 'hyper://agregore.mauve.moe', 'not a site']) {
      assert.equal(isBridgeSiteId(id), false, id)
    }
  })

  // iOS hyper pages had no address at all before PeerSkyWebView handled
  // hyper://, and a build from before still says about:blank. Android names
  // only the origin a message came from. Only an address elsewhere means the
  // tab has left its site.
  test('lets a hyper tab use the bridge until it navigates somewhere else', () => {
    const site = 'ab'.repeat(32)
    const url = `hyper://${site}/index.html`
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'about:blank', isHyper: true }), site)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: '', isHyper: true }), site)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: `hyper://${site}/other#top`, isHyper: true }), site)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'about:blank#/route', isHyper: true }), site)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'https://evil.example/', isHyper: true }), null)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: `hyper://${'cd'.repeat(32)}/`, isHyper: true }), null)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'about:blank', isHyper: false }), null)
    assert.equal(getHyperBridgeSite({ url: 'https://example.com/', reportedUrl: '', isHyper: true }), null)

    const named = 'hyper://agregore.mauve.moe/apps/scratchpad.html'
    assert.equal(getHyperBridgeSite({ url: named, reportedUrl: 'hyper://', isHyper: true }), 'agregore.mauve.moe')
    assert.equal(getHyperBridgeSite({ url: named, reportedUrl: 'hyper://agregore.mauve.moe/docs/', isHyper: true }), 'agregore.mauve.moe')
    assert.equal(getHyperBridgeSite({ url: named, reportedUrl: 'hyper://other.example/', isHyper: true }), null)
  })

  // iOS reports a web page's address and Android its origin. An https:// page
  // gets the bridge as a site of its own, and only while the tab is on it.
  test('lets an https:// page use the bridge as its origin', () => {
    const url = 'https://agregore.mauve.moe/apps/scratchpad.html'
    const site = 'https://agregore.mauve.moe'
    assert.equal(getHyperBridgeSite({ url, reportedUrl: site, isHyper: false, isWeb: true }), site)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: `${url}#top`, isHyper: false, isWeb: true }), site)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'https://agregore.mauve.moe/docs/', isHyper: false, isWeb: true }), site)
    // A frame or a page the tab moved on to, and messages naming nowhere.
    for (const reportedUrl of ['https://ads.example', 'https://agregore.mauve.moe:8443', 'http://agregore.mauve.moe', 'null', 'about:blank', '']) {
      assert.equal(getHyperBridgeSite({ url, reportedUrl, isHyper: false, isWeb: true }), null, reportedUrl)
    }
    // Plain http, and the app's own pages, never.
    assert.equal(getHyperBridgeSite({ url: 'http://example.com/', reportedUrl: 'http://example.com', isHyper: false, isWeb: true }), null)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: site, isHyper: false, isWeb: false }), null)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: site, isHyper: false }), null)
  })

  // What Android hands over, as seen on a phone: "hyper://" for every hyper://
  // page, and the bare origin for a web page. Turning "hyper://" away refused
  // every hyper:// request a page made there.
  test('takes the origin Android reports for the page in the tab', () => {
    const site = 'ab'.repeat(32)
    const url = `hyper://${site}/notes/index.html`
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'hyper://', isHyper: true }), site)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'https://evil.example', isHyper: true }), null)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'null', isHyper: true }), null)
    assert.equal(getHyperBridgeSite({ url, reportedUrl: 'hyper://', isHyper: false }), null)

    const page = 'https://example.com/blog/post.html?x=1'
    assert.equal(getBrowserMessagePageUrl('https://example.com', page), page)
    assert.equal(getBrowserMessagePageUrl('hyper://', url), url)
    assert.equal(getBrowserMessagePageUrl('about:blank', page), page)
    assert.equal(getBrowserMessagePageUrl('', page), page)
    // iOS gives the address itself, which can be newer than the entry.
    assert.equal(getBrowserMessagePageUrl('https://example.com/blog/next.html', page), 'https://example.com/blog/next.html')
    // A message from somewhere else keeps its own origin.
    assert.equal(getBrowserMessagePageUrl('https://ads.example', page), 'https://ads.example')
    assert.equal(getBrowserMessagePageUrl('https://example.com:8443', page), 'https://example.com:8443')
    assert.equal(getBrowserMessagePageUrl('hyper://', page), 'hyper://')
  })

  test('guards stale async hyper loads by sequence number', () => {
    assert.equal(isStaleBrowserLoad(1, 2), true)
    assert.equal(isStaleBrowserLoad(2, 2), false)
  })

  test('bounds history and releases rendered Hyper pages once they are no longer current', () => {
    let state = {
      history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }],
      historyIndex: 0
    }

    for (let index = 0; index < MAX_BROWSER_HISTORY_ENTRIES + 5; index++) {
      state = commitBrowserEntryState(state, `hyper://site/${index}`, {
        kind: 'hyper',
        html: `<h1>${index}</h1>`,
        baseUrl: `hyper://site/${index}`
      })
    }

    assert.equal(state.history.length, MAX_BROWSER_HISTORY_ENTRIES)
    assert.equal(state.history[0].url, BROWSER_HOME_URL)
    assert.equal(state.history[0].source.kind, 'home')
    assert.equal(state.history.at(-1).source.kind, 'hyper')
    assert.equal(state.history.slice(1, -1).every((entry) => entry.source.kind === 'restore'), true)
  })

  test('blocks oversized WebView navigation URLs', () => {
    assert.deepEqual(getBrowserRequestAction({
      requestUrl: `https://example.com/${'a'.repeat(MAX_BROWSER_URL_LENGTH)}`,
      currentSourceKind: 'web'
    }), { action: 'block' })
  })
})

describe('internal app route registry', () => {
  test('keeps local apps on stable peersky routes', () => {
    assert.deepEqual(INTERNAL_APPS.map((app) => app.url), [
      'peersky://p2p/hyperdrive/',
      'peersky://p2p/p2pmd/',
      'peersky://p2p/peerchat/',
      'peersky://p2p/peertunes/',
      'peersky://p2p/ai-chat/',
      'peersky://holesail/'
    ])

    assert.equal(getRuntimeAppUrl('p2pmd'), 'peersky://p2p/p2pmd/')
    assert.equal(getRuntimeAppUrl('peerchat'), 'peersky://p2p/peerchat/')
    assert.equal(getRuntimeAppUrl('holesail'), 'peersky://holesail/')
    assert.equal(getRuntimeAppUrl('hyper'), 'peersky://p2p/hyperdrive/')
    assert.equal(getRuntimeAppUrl('peertunes'), 'peersky://p2p/peertunes/')
    assert.equal(getRuntimeAppUrl('unknown'), 'peersky://p2p/p2pmd/')
  })

  test('matches internal routes case-insensitively and without trailing slash sensitivity', () => {
    assert.equal(getRuntimeAppFromUrl('peersky://p2p/p2pmd'), 'p2pmd')
    assert.equal(getRuntimeAppFromUrl('peersky://p2p/p2pmd/'), 'p2pmd')
    assert.equal(getRuntimeAppFromUrl('PEERSKY://P2P/PEERCHAT////'), 'peerchat')
    // Holesail is a development tool: a release build does not answer it.
    assert.equal(getRuntimeAppFromUrl('PEERSKY://HOLESAIL////'), null)
    assert.equal(getRuntimeAppFromUrl('PEERSKY://HOLESAIL////', { devApps: true }), 'holesail')
    assert.equal(getRuntimeAppFromUrl('peersky://p2p/hyperdrive'), 'hyper')
    assert.equal(getRuntimeAppFromUrl('peersky://hyperdrive'), 'hyper')
    assert.equal(getRuntimeAppFromUrl('peersky://hyper'), 'hyper')
    assert.equal(getRuntimeAppFromUrl('peersky://unknown'), null)
  })

  test('returns display titles for local runtime apps', () => {
    assert.equal(getRuntimeAppTitle('p2pmd'), 'P2PMD')
    assert.equal(getRuntimeAppTitle('peerchat'), 'PeerChat')
    assert.equal(getRuntimeAppTitle('holesail'), 'Holesail')
    assert.equal(getRuntimeAppTitle('hyper'), 'Hyperdrive')
    assert.equal(getRuntimeAppTitle('peertunes'), 'PeerTunes')
  })

  test('enables page actions only for registered p2p app routes', () => {
    assert.equal(canUseP2pAppPageActions('hyper', 'peersky://p2p/hyperdrive'), true)
    assert.equal(canUseP2pAppPageActions('p2pmd', 'peersky://p2p/p2pmd/'), true)
    assert.equal(canUseP2pAppPageActions('peerchat', 'peersky://p2p/peerchat/'), true)
    assert.equal(canUseP2pAppPageActions('holesail', 'peersky://holesail/'), false)
    assert.equal(canUseP2pAppPageActions('p2pmd', 'peersky://p2p/peerchat/'), false)
    assert.equal(canUseP2pAppPageActions('p2pmd', 'peersky://settings/'), false)
  })
})

test('keeps subframe web requests inside a Hyper page instead of navigating', () => {
  // An embed on a hyper site used to replace the page the user was reading.
  assert.deepEqual(getBrowserRequestAction({
    requestUrl: 'https://pixelfed.social/akhileshthite/embed',
    currentSourceKind: 'hyper',
    isTopFrame: false
  }), { action: 'allow' })

  // A real click still takes the tab to the web.
  assert.deepEqual(getBrowserRequestAction({
    requestUrl: 'https://example.com/',
    currentSourceKind: 'hyper',
    isTopFrame: true
  }), {
    action: 'commit-web',
    url: 'https://example.com/',
    source: { kind: 'web', uri: 'https://example.com/' }
  })
})

// P2PMD publishes a note as index.html, and hypercore-fetch serves that for a
// directory that has one, so opening its app data opened the note instead of
// the files behind it.
test('a drive address can ask for its listing instead of its page', () => {
  assert.equal(
    getHyperDriveListingUrl(`hyper://${'a'.repeat(52)}/`),
    `hyper://${'a'.repeat(52)}/?noResolve`
  )
  assert.equal(
    getHyperDriveListingUrl(`hyper://${'a'.repeat(52)}/?version=3`),
    `hyper://${'a'.repeat(52)}/?version=3&noResolve`
  )
  assert.equal(
    getHyperDriveListingUrl(`hyper://${'a'.repeat(52)}/#top`),
    `hyper://${'a'.repeat(52)}/?noResolve#top`
  )
})

test('asking twice does not stack up', () => {
  const once = getHyperDriveListingUrl(`hyper://${'a'.repeat(52)}/`)
  assert.equal(getHyperDriveListingUrl(once), once)
})

test('only hyper addresses are rewritten', () => {
  assert.equal(getHyperDriveListingUrl('https://example.com/'), 'https://example.com/')
  assert.equal(getHyperDriveListingUrl(''), '')
  assert.equal(getHyperDriveListingUrl(null), '')
})

// A note key tapped in PeerChat opens a new tab, and a new tab goes through the
// restored path rather than loadBrowserUrl, so the link that already worked
// from the address bar came back as "Unsupported restored URL scheme".
test('a note key opens P2PMD however the tab was opened', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')

  const restored = index.slice(
    index.indexOf('async function loadRestoredBrowserUrl'),
    index.indexOf('async function loadHyperBrowserUrl')
  )
  assert.match(restored, /parseP2pmdNoteLink\(url\)/)
  assert.match(restored, /setP2pmdJoinKey\(noteKey\)/)
  // Ahead of the error it used to fall through to.
  assert.ok(restored.indexOf('parseP2pmdNoteLink') < restored.indexOf('Unsupported restored URL scheme'))

  // And the address bar path still does it too.
  const typed = index.slice(index.indexOf('const noteKey = parseP2pmdNoteLink(nextUrl)'))
  assert.match(typed.slice(0, 400), /openInternalApp\('p2pmd'\)/)
})

// The button offers what pressing it does, not what you are looking at. Naming
// it after the current view is the easy mistake, and it reads backwards.
test('the P2PMD button names the view it takes you to', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
  const server = await readFile(new URL('../../backend/p2pmd/server.mjs', import.meta.url), 'utf8')

  const button = index.slice(
    index.indexOf('onPress={onP2pmdTogglePreview}'),
    index.indexOf('<BrowserOverflowMenu')
  )
  // Editing offers Preview; anything else offers Edit.
  assert.match(button, /p2pmdViewMode === 'edit' \? t\('Preview'\) : t\('Edit'\)/)
  // And the icon agrees with the words: a pencil to go and edit, an eye to go
  // and look.
  assert.ok(button.indexOf('p2pmdViewMode !== \'edit\'') < button.indexOf('p2pmdPencilIcon'))
  assert.ok(button.indexOf('p2pmdPencilIcon') < button.indexOf('p2pmdEyeIcon'))

  // The label follows the page rather than guessing: every change of view is
  // announced, and both sides start in the same one.
  assert.match(server, /notifyNative\('p2pmd-view-mode', \{ mode: viewMode \}\)/)
  assert.match(server, /let viewMode = 'edit'/)
  assert.match(index, /useState<P2pmdViewMode>\('edit'\)/)
  // A page that loads again, back from the home screen, starts in edit while
  // the app still held Preview: it says so before anything else.
  assert.match(server, /async function initializeEditor\(\) \{(?:\s*\/\/[^\n]*)*\s+notifyNative\('p2pmd-view-mode', \{ mode: viewMode \}\)\s+updateEditable\(\)/)
})

// peersky://p2p is an address the app hands out, and it used to resolve to
// nothing and come back as an unsupported scheme.
test('the p2p address lists the P2P sites this phone has opened', async () => {
  const { BROWSER_P2P_URL, isBrowserP2pUrl } = await import('../../app/browser-shell.mjs')
  const { P2P_APPS } = await import('../../app/internal-apps-registry.mjs')

  assert.equal(BROWSER_P2P_URL, 'peersky://p2p')
  assert.equal(isBrowserP2pUrl('peersky://p2p'), true)
  assert.equal(isBrowserP2pUrl('peersky://p2p/'), true)
  assert.equal(isBrowserP2pUrl('PEERSKY://P2P/'), true)
  // Not the apps themselves, which have screens of their own.
  assert.equal(isBrowserP2pUrl('peersky://p2p/peerchat/'), false)
  assert.equal(isBrowserP2pUrl('peersky://home'), false)
  assert.equal(isBrowserP2pUrl(''), false)

  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
  // Typed, restored with the tab, or opened by the lock screen button: all
  // land on the same screen.
  assert.equal((index.match(/isBrowserP2pUrl\(/g) || []).length, 3)
  // The hyper:// sites from history, searchable by title. The apps are on the
  // home screen, where Holesail, a development tool, is not listed.
  const p2pStart = index.indexOf("browserSource.kind === 'p2p'")
  const screen = index.slice(p2pStart, index.indexOf("browserSource.kind === 'home'", p2pStart))
  assert.ok(p2pStart > 0 && screen.length > 0)
  assert.match(screen, /<P2pSitesPage\s+history=\{browserVisitHistory\}/)
  assert.equal((index.match(/setBrowserTitle\(t\('P2P sites'\)\)/g) || []).length, 2)
  assert.ok(!P2P_APPS.some((app) => app.id === 'holesail'))

  test('following a search result keeps the search behind it', () => {
    const web = (url) => ({ kind: 'web', uri: url })
    const search = 'https://duckduckgo.com/?q=jj'
    const result = 'https://example.com/article'

    let state = commitBrowserEntryState(
      { history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }], historyIndex: 0 },
      search,
      web(search)
    )
    // The search settles with nothing behind it in the WebView's own list.
    state = recordBrowserWebNavigationState(state, search, web(search), null, false, false)
    // Tapping a result fires once while it is still loading, when the WebView
    // has not added it to that list yet, and again when it lands.
    state = recordBrowserWebNavigationState(state, result, web(result), null, false, true)
    state = recordBrowserWebNavigationState(state, result, web(result), null, true, false)

    assert.deepEqual(state.history.map((entry) => entry.url), [BROWSER_HOME_URL, search, result])
    assert.equal(getBrowserBackState(state).currentUrl, search)
  })
})

// iOS reports a link's page as it starts with loading false, since the page
// being left is done, and with no back entry when that page is the first in
// the tab. Taken as a page that had landed, it looked like the first page
// redirecting: the new page took its place, and back skipped it.
test('a link on the first page in a tab keeps that page behind it on iOS', async () => {
  const { readFile } = await import('node:fs/promises')
  const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
  assert.match(app, /onLoadStart=\{\(event\) => \{\s+browserLoadStartsRef\.current\.add\(event\.nativeEvent\)/)
  const start = app.indexOf('onNavigationStateChange={(navigationState) => {')
  const change = app.slice(start, app.indexOf('onMessage={(event) => {', start))
  assert.match(change, /const loading = navigationState\.loading \|\|\s+\(Platform\.OS === 'ios' && browserLoadStartsRef\.current\.has\(navigationState\)\)/)
  assert.doesNotMatch(change, /navigationState\.loading(?! \|\|)/)
  assert.match(change, /canGoForward: navigationState\.canGoForward,\s+loading\s+\}, tab\.id, pageMove, traversal\)/)
})

// Android sends a page that moves on its own (history.pushState: a video
// picked on YouTube, most single page sites) as a load start with loading
// false, and no load end follows. Taken as a start, as iOS needs, it was never
// recorded: back went past every page of the site, straight to Home.
test('a page that moves on its own is a step back on Android', () => {
  const web = (url) => ({ kind: 'web', uri: url })
  const youtube = 'https://m.youtube.com/'
  const video = 'https://m.youtube.com/watch?v=abc'
  let state = commitBrowserEntryState(
    { history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }], historyIndex: 0 },
    youtube,
    web(youtube)
  )
  // The pushState: loading false, the WebView has the page before it.
  state = recordBrowserWebNavigationState(state, video, web(video), null, true, false)
  assert.deepEqual(state.history.map((entry) => entry.url), [BROWSER_HOME_URL, youtube, video])
  assert.equal(getBrowserBackState(state).currentUrl, youtube)
})

// Back and Forward loaded the page again in a new WebView every time, so a
// page came back at the top, with what was typed in it gone, its own history
// gone and a form's result posted again. Safari and Chrome bring the page back
// as it was left. The tab's WebView does that when it has the page.
describe('Back and Forward in the tab\'s own WebView', () => {
  const VIEW = 41
  const page = (url, view = VIEW) => ({ url, source: { kind: 'web', uri: url, ...(view === null ? {} : { view }) } })
  const home = { url: BROWSER_HOME_URL, source: { kind: 'home' } }
  const hyper = { url: 'hyper://site/', source: { kind: 'restore', url: 'hyper://site/' } }
  const A = 'https://example.com/a'
  const B = 'https://example.com/b'
  const C = 'https://example.com/c'
  const said = (canGoBack = false, canGoForward = false, view = VIEW) => ({ view, canGoBack, canGoForward })

  test('steps in the WebView to a page it showed', () => {
    const state = { history: [home, page(A), page(B), page(C)], historyIndex: 2 }
    assert.deepEqual(getBrowserTraversal(state, 'back', said()), { mode: 'webview' })
    assert.deepEqual(getBrowserTraversal(state, 'forward', said()), { mode: 'webview' })
  })

  test('builds the page again when the WebView never had it', () => {
    // After a restart the steps are there and the WebView is new: none of
    // them came from it.
    const restored = { history: [page(A, null), page(B, null), page(C)], historyIndex: 2 }
    const back = getBrowserTraversal(restored, 'back', said())
    assert.equal(back.mode, 'rebuild')
    assert.equal(back.state.currentUrl, B)
    // A WebView built again since, for a step built again or a hyper:// page
    // in between, is another WebView with a list of its own.
    const rebuilt = { history: [page(A, 7), page(B, 7), page(C)], historyIndex: 1 }
    assert.equal(getBrowserTraversal({ ...rebuilt, historyIndex: 2 }, 'back', said()).mode, 'rebuild')
    // Home, a hyper:// site and a page of the app's own are never in it.
    assert.equal(getBrowserTraversal({ history: [home, page(A)], historyIndex: 1 }, 'back', said()).mode, 'rebuild')
    assert.equal(getBrowserTraversal({ history: [hyper, page(A)], historyIndex: 1 }, 'back', said()).mode, 'rebuild')
    assert.equal(getBrowserTraversal({ history: [page(A), hyper], historyIndex: 1 }, 'back', said(true)).mode, 'rebuild')
    // A WebView that has said nothing yet, or another tab's, has nothing.
    assert.equal(getBrowserTraversal({ history: [page(A), page(B)], historyIndex: 1 }, 'back', null).mode, 'rebuild')
    assert.equal(getBrowserTraversal({ history: [page(A), page(B)], historyIndex: 1 }, 'back', said(true, false, 9)).mode, 'rebuild')
    assert.equal(getBrowserTraversal({ history: [page(A, null), page(B, null)], historyIndex: 1 }, 'back', said(true, false, null)).mode, 'rebuild')
    // Nowhere to go at all.
    assert.equal(getBrowserTraversal({ history: [page(A)], historyIndex: 0 }, 'back', said()), null)
  })

  test('takes the WebView\'s yes for a step only it has', () => {
    // A menu a page opened under its own address: the tab kept one step, the
    // WebView two, and Back closes the menu.
    const state = { history: [home, page(A)], historyIndex: 1 }
    assert.deepEqual(getBrowserTraversal(state, 'back', said(true)), { mode: 'webview' })
    assert.deepEqual(getBrowserTraversal({ history: [hyper, page(A)], historyIndex: 1 }, 'back', said(true)), { mode: 'webview' })
    // Its no is not believed over the tab on iOS: WKWebView has said it
    // cannot go forward with a page ahead of it. Android's is.
    assert.deepEqual(getBrowserTraversal({ history: [page(A), page(B)], historyIndex: 0 }, 'forward', said(false, false)), { mode: 'webview' })
    const believed = getBrowserTraversal({ history: [page(A), page(B)], historyIndex: 0 }, 'forward', said(false, false), true)
    assert.equal(believed.mode, 'rebuild')
    assert.equal(believed.state.currentUrl, B)
  })

  test('lands on the page the WebView went to, past steps it did not keep', () => {
    // A page that sent the tab on before it loaded stayed a step in the tab,
    // and the WebView, like Safari, went past it.
    const state = { history: [page(A), page('https://example.com/refresh'), page(C)], historyIndex: 2 }
    const back = recordBrowserWebNavigationState(state, A, { kind: 'web', uri: A, view: VIEW }, 'back')
    assert.equal(back.historyIndex, 0)
    assert.equal(back.history.length, 3)
    assert.equal(back.history[2].url, C)
    const forward = recordBrowserWebNavigationState(back, C, { kind: 'web', uri: C, view: VIEW }, 'forward')
    assert.equal(forward.historyIndex, 2)
    assert.equal(forward.history.length, 3)
  })

  test('takes the address as the WebView has it', () => {
    // Typed without its slash: handed to the WebView as it was, it would go
    // there again as a new page.
    const state = { history: [page('https://example.com', null), page(B)], historyIndex: 1 }
    const back = recordBrowserWebNavigationState(state, 'https://example.com/', { kind: 'web', uri: 'https://example.com/', view: VIEW }, 'back')
    assert.equal(back.historyIndex, 0)
    assert.deepEqual(back.history[0], { url: 'https://example.com/', source: { kind: 'web', uri: 'https://example.com/', view: VIEW } })
    // The same page as it was stays the same step.
    const same = { history: [page(A), page(B)], historyIndex: 1 }
    assert.equal(recordBrowserWebNavigationState(same, A, page(A).source, 'back').history[0], same.history[0])
  })

  test('puts a page only the WebView kept next to the step it came from', () => {
    const back = recordBrowserWebNavigationState({ history: [page(A), page(C)], historyIndex: 1 }, B, page(B).source, 'back')
    assert.deepEqual(back.history.map((entry) => entry.url), [A, B, C])
    assert.equal(back.historyIndex, 1)
    const forward = recordBrowserWebNavigationState({ history: [page(A), page(C)], historyIndex: 0 }, B, page(B).source, 'forward')
    assert.deepEqual(forward.history.map((entry) => entry.url), [A, B, C])
    assert.equal(forward.historyIndex, 1)
    // The WebView's list starts after the tab's last page that was not on
    // the web, so an older step with the address is not the one, and nor is
    // one another WebView showed.
    const across = recordBrowserWebNavigationState({ history: [page(A), hyper, page(C)], historyIndex: 2 }, A, page(A).source, 'back')
    assert.deepEqual(across.history.map((entry) => entry.url), [A, 'hyper://site/', A, C])
    assert.equal(across.historyIndex, 2)
    const other = recordBrowserWebNavigationState({ history: [page(A, 9), page(C)], historyIndex: 1 }, A, page(A).source, 'back')
    assert.deepEqual(other.history.map((entry) => [entry.url, entry.source.view]), [[A, 9], [A, VIEW], [C, VIEW]])
    assert.equal(other.historyIndex, 1)
  })

  test('a step back to the same address closes what the page opened, and stays', () => {
    const state = { history: [home, page(A)], historyIndex: 1 }
    const back = recordBrowserWebNavigationState(state, A, page(A).source, 'back')
    assert.equal(back.historyIndex, 1)
    assert.equal(back.history.length, 2)
  })

  test('keeps to the bound, dropping the step furthest from the new one', () => {
    let history = [home]
    for (let index = 1; index < MAX_BROWSER_HISTORY_ENTRIES; index++) history.push(page(`https://example.com/${index}`))
    const back = recordBrowserWebNavigationState({ history, historyIndex: 1 }, 'https://example.com/0', page('https://example.com/0').source, 'back')
    assert.equal(back.history.length, MAX_BROWSER_HISTORY_ENTRIES)
    assert.equal(back.historyIndex, 1)
    assert.equal(back.currentUrl, 'https://example.com/0')
    assert.equal(back.history.at(-1).url, `https://example.com/${MAX_BROWSER_HISTORY_ENTRIES - 2}`)

    history = [home]
    for (let index = 1; index < MAX_BROWSER_HISTORY_ENTRIES; index++) history.push(page(`https://example.com/${index}`))
    const forward = recordBrowserWebNavigationState({ history, historyIndex: history.length - 1 }, 'https://example.com/next', page('https://example.com/next').source, 'forward')
    assert.equal(forward.history.length, MAX_BROWSER_HISTORY_ENTRIES)
    assert.equal(forward.currentUrl, 'https://example.com/next')
    assert.equal(forward.history[0].url, BROWSER_HOME_URL)
    assert.equal(forward.historyIndex, MAX_BROWSER_HISTORY_ENTRIES - 1)
  })

  test('the app steps in the WebView and keeps the tab in step with it', async () => {
    const { readFile } = await import('node:fs/promises')
    const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    const body = (name) => app.slice(app.indexOf(`function ${name} (`), app.indexOf('\n  }\n', app.indexOf(`function ${name} (`)))
    for (const [name, direction] of [['onBrowserBack', 'back'], ['onBrowserForward', 'forward']]) {
      const step = body(name)
      assert.match(step, new RegExp(`if \\(queueBrowserStep\\(tabId, '${direction}'\\)\\) return`))
      assert.match(step, new RegExp(`getBrowserTraversal\\([\\s\\S]*?'${direction}',\\s+getLiveBrowserWebHistory\\(tabId\\),[^\\n]*\\n[^\\n]*\\n\\s+Platform\\.OS === 'android'`))
      assert.match(step, new RegExp(`traversal\\?\\.mode === 'webview' && startBrowserWebViewTraversal\\(tabId, '${direction}'\\)`))
      assert.match(step, /rebuildBrowserStep\(tabId, /)
      assert.doesNotMatch(step, /remountBrowserWebView\(/)
    }
    // Only a step built again gets a new WebView.
    assert.match(body('rebuildBrowserStep'), /remountBrowserWebView\(tabId\)/)
    const start = body('startBrowserWebViewTraversal')
    assert.match(start, /if \(direction === 'back'\) webView\.goBack\(\)\s+else webView\.goForward\(\)/)
    assert.match(start, /setTimeout\(\(\) => \{[\s\S]*?traversal\.moved\) return[\s\S]*?rebuildBrowserStep\(/)
    // Where it went comes from the WebView, with the WebView it was seen in.
    const change = app.slice(app.indexOf('onNavigationStateChange={(navigationState) => {'), app.indexOf('onMessage={(event) => {', app.indexOf('onNavigationStateChange={(navigationState) => {')))
    assert.match(change, /const view = getNativeViewTag\(\{ nativeEvent: navigationState \}\)\s+browserWebHistoryRef\.current\.set\(tab\.id, \{\s+key: webViewKey,\s+view,/)
    assert.match(change, /const traversal = takeBrowserTraversal\(tab\.id, webViewGeneration, loading\)/)
    assert.match(change, /uri: navigationState\.url,\s+\.\.\.\(view !== null \? \{ view \} : \{\}\)/)
    assert.match(change, /syncBackgroundBrowserTab\(tab\.id, entry, navigationState, pageMove, traversal\)/)
    // The WebView is known by the key it is drawn with.
    assert.match(app, /const webViewKey = getBrowserWebViewInstanceKey\(tab, entry, webViewGeneration\)/)
    assert.match(app, /<WebView\s+key=\{webViewKey\}/)
    assert.match(body('getLiveBrowserWebHistory'), /record\.key === getBrowserWebViewInstanceKey\(tab, entry, generation\)/)
    // A step only the WebView has can be taken too.
    assert.match(app, /const canBrowserGoBack = browserCanGoBack \|\| activeBrowserWebHistory\?\.canGoBack === true/)
  })

  // WebKit ends a page Back brings back from its cache in another process
  // with a cancelled load, and react-native-webview said nothing of it: the
  // page was back and the app still named the one left.
  test('on iOS a page that fails once it is on screen is heard as finished', async () => {
    const { readFile } = await import('node:fs/promises')
    const template = await readFile(new URL('../../plugins/templates/PeerSkyWebViewManager.m.template', import.meta.url), 'utf8')
    assert.match(template, /- \(void\)webView:\(WKWebView \*\)webView didFailNavigation:\(WKNavigation \*\)navigation withError:\(NSError \*\)error\n\{\n {2}if \(self\.onLoadingFinish\) self\.onLoadingFinish\(\[self baseEvent\]\);\n\}/)
  })

  test('a page\'s WebView is never saved with its tab', async () => {
    const { restoreBrowserTabsState, serializeBrowserTabsState } = await import('../../app/browser-tabs.mjs')
    const state = {
      tabs: [{ id: 'tab-1', title: 'A', desktopView: false, history: [page(A), page(B)], historyIndex: 1, pageZoom: 100, webCanGoBack: true, webCanGoForward: false }],
      activeTabId: 'tab-1',
      nextTabIndex: 2,
      viewMode: 'grid'
    }
    const restored = restoreBrowserTabsState(serializeBrowserTabsState(state))
    assert.deepEqual(restored.tabs[0].history.map((entry) => entry.source), [{ kind: 'web', uri: A }, { kind: 'web', uri: B }])
  })
})

// Typed google.com lands on www.google.com, and http:// on https://: two steps
// in the tab where the WebView had one, so Back had to be pressed twice, and
// after a restart it went to google.com, which sent the tab on again.
describe('a load the app started', () => {
  const web = (url) => ({ kind: 'web', uri: url })
  const typed = 'https://google.com'
  const landed = 'https://www.google.com/?zx=1'

  test('is one step, under the address it lands on', () => {
    let state = commitBrowserEntryState(
      { history: [{ url: 'https://example.com/', source: web('https://example.com/') }], historyIndex: 0 },
      typed,
      web(typed)
    )
    // The WebView has the page before it, so this is no first page.
    state = recordBrowserWebNavigationState(state, landed, web(landed), null, true, false, { move: 'replace', from: typed })
    assert.deepEqual(state.history.map((entry) => entry.url), ['https://example.com/', landed])
    assert.equal(getBrowserBackState(state).currentUrl, 'https://example.com/')
  })

  test('only takes the step it made', () => {
    // A link tapped on the page still on screen landed first: the typed
    // step is gone, and the link is a step of its own.
    const state = { history: [{ url: 'https://example.com/', source: web('https://example.com/') }], historyIndex: 0 }
    const linked = recordBrowserWebNavigationState(state, landed, web(landed), null, true, false, { move: 'replace', from: typed })
    assert.deepEqual(linked.history.map((entry) => entry.url), ['https://example.com/', landed])
  })

  test('the app marks the load it started and takes it as the first page lands', async () => {
    const { readFile } = await import('node:fs/promises')
    const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    const typedLoad = app.slice(app.indexOf('    if (isWebUrl(nextUrl)) {'), app.indexOf('    cancelPendingBrowserLoad()\n    showBrowserError(nextUrl'))
    assert.match(typedLoad, /browserStartedLoadsRef\.current\.set\(/)
    const take = app.slice(app.indexOf('function takeBrowserStartedLoad ('), app.indexOf('\n  }\n', app.indexOf('function takeBrowserStartedLoad (')))
    assert.match(take, /browserStartedLoadsRef\.current\.delete\(tabId\)/)
    assert.match(take, /return url \? \{ move: 'replace' as const, from: url \} : null/)
    const change = app.slice(app.indexOf('onNavigationStateChange={(navigationState) => {'), app.indexOf('onMessage={(event) => {', app.indexOf('onNavigationStateChange={(navigationState) => {')))
    assert.match(change, /const landedLoad = loading \? null : takeBrowserStartedLoad\(tab\.id\)/)
    // Back, Forward and a WebView built again leave nothing of it behind.
    assert.match(app.slice(app.indexOf('function startBrowserWebViewTraversal ('), app.indexOf('function clearBrowserTraversal (')), /browserStartedLoadsRef\.current\.delete\(tabId\)/)
    assert.match(app.slice(app.indexOf('function remountBrowserWebView ('), app.indexOf('function getBrowserWebViewInstanceKey (')), /browserStartedLoadsRef\.current\.delete\(tabId\)/)
  })
})

// A search typed in a site's own search box landed on the page the box was
// on. The box pushes an entry of its own as it opens; Go steps back off it and
// starts the search a moment later. Following that step back, the tab gave
// the WebView the page's address again, which arrived after the search had
// started and sent the WebView back there.
describe('a page that moves itself', () => {
  const key = 'tab-1:web:mobile:0:0'
  const view = 41
  const app = (url) => ({ kind: 'web', uri: url })
  const page = (url) => ({ kind: 'web', uri: url, view })
  const typed = 'https://example.com'
  const home = 'https://www.example.com/'
  const box = 'https://www.example.com/#search'
  const search = 'https://www.example.com/search?q=weather'

  test('keeps the address its WebView was given through a search box that steps back', () => {
    const given = []
    const stepUris = []
    let sent
    const show = (state, built = true) => {
      const source = state.history[state.historyIndex].source
      sent = getBrowserWebViewSource(sent, key, source, built)
      given.push(sent.uri)
      stepUris.push(source.uri)
      return state
    }

    let state = show(commitBrowserEntryState({ history: [{ url: BROWSER_HOME_URL, source: { kind: 'home' } }], historyIndex: 0 }, typed, app(typed)), false)
    state = show(recordBrowserWebNavigationState(state, home, page(home), null, false, false, { move: 'replace', from: typed }))
    state = show(recordBrowserWebNavigationState(state, box, page(box), null, true, false, null))
    // The step back: the tab is on the page again, as the page is.
    state = show(recordBrowserWebNavigationState(state, home, page(home), null, true, false, { move: 'traverse', from: null }))
    assert.equal(state.history[state.historyIndex].url, home)
    state = show(recordBrowserWebNavigationState(state, search, page(search), null, true, false, null))

    // Given each step's own address, the WebView was sent to the page
    // again at the step back: the load that beat the search.
    assert.deepEqual(stepUris.slice(2, 4), [box, home])
    // Now it was given one address, the one the app sent it to.
    assert.deepEqual([...new Set(given)], [typed])
    assert.deepEqual(state.history.map((entry) => entry.url), [BROWSER_HOME_URL, home, search])
    assert.equal(getBrowserBackState(state).currentUrl, home)
  })

  test('a step the app sends the tab to is given its own address', () => {
    const sent = { key, uri: typed }
    assert.deepEqual(getBrowserWebViewSource(sent, key, app(search), true), { key, uri: search })
  })

  test('a WebView built again, or not built yet, is given the step\'s address', () => {
    const sent = { key, uri: typed }
    assert.deepEqual(getBrowserWebViewSource(sent, 'tab-1:web:desktop:0:0', page(search), true), { key: 'tab-1:web:desktop:0:0', uri: search })
    assert.deepEqual(getBrowserWebViewSource(sent, key, page(search), false), { key, uri: search })
    assert.deepEqual(getBrowserWebViewSource(undefined, key, page(search), true), { key, uri: search })
  })

  test('the address the WebView was given, asked for again from elsewhere, needs a new WebView', () => {
    const sent = { key, uri: typed }
    assert.equal(needsNewBrowserWebView(sent, { url: search, source: page(search) }, typed), true)
    // Somewhere else, or where the page already is, the address given does the work.
    assert.equal(needsNewBrowserWebView(sent, { url: search, source: page(search) }, 'https://example.com/'), false)
    assert.equal(needsNewBrowserWebView(sent, { url: typed, source: page(typed) }, typed), false)
    // A step that is not a web page has no WebView of that kind on screen.
    assert.equal(needsNewBrowserWebView(sent, { url: BROWSER_HOME_URL, source: { kind: 'home' } }, typed), false)
  })

  test('the app gives each WebView its address through them', async () => {
    const { readFile } = await import('node:fs/promises')
    const source = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    assert.match(source, /\? \{ uri: getBrowserWebViewUri\(tab\.id, webViewKey, entry\.source\) \}/)
    assert.doesNotMatch(source, /\? \{ uri: entry\.source\.uri \}/)
    const typedLoad = source.slice(source.indexOf('    if (isWebUrl(nextUrl)) {'), source.indexOf('    cancelPendingBrowserLoad()\n    showBrowserError(nextUrl'))
    assert.match(typedLoad, /prepareBrowserWebViewLoad\(tabId, webUrl\)\s+commitBrowserEntry\(webUrl/)
    const start = source.slice(source.indexOf('function onBrowserShouldStartLoad ('), source.indexOf('function onBrowserOpenWindow ('))
    assert.equal(start.match(/prepareBrowserWebViewLoad\(tabId, webUrl\)/g)?.length, 2)
    for (const name of ['function remountBrowserWebView (', 'function forgetBrowserTabResources (']) {
      const body = source.slice(source.indexOf(name), source.indexOf('\n  }\n', source.indexOf(name)))
      assert.match(body, /browserWebViewUrisRef\.current\.delete\(tabId\)/, name)
    }
  })
})

// A link to a site that is not there took the place of the page it was on,
// and the error page named that page: "could not reach" the page still open.
describe('a page that would not load', () => {
  const web = (url) => ({ url, source: { kind: 'web', uri: url } })
  const error = { kind: 'error', html: '<p>failed</p>' }
  const page = 'https://example.com/'
  const dead = 'https://does-not-exist.example/'

  test('is a step of its own after the page a link left', () => {
    const state = recordBrowserErrorState({ history: [web('https://start.example/'), web(page)], historyIndex: 1 }, dead, error)
    assert.deepEqual(state.history.map((entry) => entry.url), ['https://start.example/', page, dead])
    assert.equal(state.history[2].source, error)
    assert.equal(getBrowserBackState(state).currentUrl, page)
  })

  test('is the step itself when that step failed', () => {
    // An address typed, or a reload.
    const state = recordBrowserErrorState({ history: [web(page), web(dead)], historyIndex: 1 }, dead, error)
    assert.deepEqual(state.history.map((entry) => entry.url), [page, dead])
    assert.equal(state.history[1].source, error)
  })

  test('is the step Back or Forward was going to', () => {
    const state = recordBrowserErrorState({ history: [web(dead), web(page)], historyIndex: 1 }, dead, error, 'back')
    assert.equal(state.historyIndex, 0)
    assert.deepEqual(state.history.map((entry) => entry.url), [dead, page])
    assert.equal(state.history[0].source, error)
    assert.equal(state.canGoForward, true)
  })

  test('names the address that failed, which iOS gives apart', async () => {
    const { readFile } = await import('node:fs/promises')
    const patch = await readFile(new URL('../../patches/react-native-webview+13.16.0.patch', import.meta.url), 'utf8')
    assert.match(patch, /\+ {4}id failingURL = error\.userInfo\[NSURLErrorFailingURLErrorKey\];/)
    assert.match(patch, /\+ {6}event\[@"failingUrl"\] = failingUrl;/)
    const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    const onError = app.slice(app.indexOf('              onError={(event) => {'), app.indexOf('            />', app.indexOf('              onError={(event) => {')))
    assert.match(onError, /const failingUrl = \(event\.nativeEvent as \{ failingUrl\?: unknown \}\)\.failingUrl/)
    assert.match(onError, /const candidateUrl = \(typeof failingUrl === 'string' && failingUrl\) \|\| event\.nativeEvent\.url \|\| entry\.url/)
    assert.match(onError, /applyBrowserState\(recordBrowserErrorState\(/)
    assert.doesNotMatch(onError, /replaceBrowserEntry\(failedUrl/)
  })
})

// Another app's link goes to the "Open another app?" prompt only when the
// person tapped it, never on a page's say alone.
describe('a link to another app', () => {
  const spotify = 'spotify:track:4uLU6hMCjMI75M1A2tKUQC'

  test('is offered to the app when tapped, and blocked otherwise', () => {
    assert.deepEqual(getBrowserRequestAction({ requestUrl: spotify, currentSourceKind: 'web', tapped: true }), {
      action: 'open-external',
      scheme: 'spotify',
      url: spotify
    })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: spotify, currentSourceKind: 'web' }), { action: 'block' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: spotify, currentSourceKind: 'web', tapped: true, isTopFrame: false }), { action: 'block' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'itms-apps://apps.apple.com/app/id1', currentSourceKind: 'hyper', tapped: true }).action, 'open-external')
    // Mail and the phone go as they did.
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'tel:+15550100', currentSourceKind: 'web' }).action, 'open-external')
  })

  test('opens an intent:// link\'s own web page in the tab when it names one', () => {
    const fallback = 'https://example.com/app'
    const link = `intent://open/#Intent;package=com.example;S.browser_fallback_url=${encodeURIComponent(fallback)};end`
    assert.deepEqual(getBrowserRequestAction({ requestUrl: link, currentSourceKind: 'web', tapped: true }), { action: 'load-fallback', url: fallback })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: link, currentSourceKind: 'web' }), { action: 'block' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'intent://open/#Intent;package=com.example;end', currentSourceKind: 'web', tapped: true }).action, 'open-external')
  })

  test('an App Store app page goes to the App Store, asking unless it was tapped', () => {
    const page = 'https://apps.apple.com/app/peersky/id6819919591'
    const store = 'itms-apps://apps.apple.com/app/peersky/id6819919591'
    // The install page's script, and a tapped link.
    assert.deepEqual(getBrowserRequestAction({ requestUrl: page, currentSourceKind: 'web', navigationType: 'other', appStoreLinks: true }), { action: 'open-app-store', url: store, tapped: false })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: page, currentSourceKind: 'web', tapped: true, appStoreLinks: true }), { action: 'open-app-store', url: store, tapped: true })
    // A script sending the tab to the store's own link asks too, rather than
    // going nowhere.
    assert.deepEqual(getBrowserRequestAction({ requestUrl: store, currentSourceKind: 'hyper', appStoreLinks: true }), { action: 'open-app-store', url: store, tapped: false })
    // Off where it does not apply: Android, links to other apps blocked, a frame.
    assert.deepEqual(getBrowserRequestAction({ requestUrl: page, currentSourceKind: 'web' }), { action: 'allow' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: page, currentSourceKind: 'web', appStoreLinks: true, isTopFrame: false }), { action: 'allow' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: store, currentSourceKind: 'web' }), { action: 'block' })
    // The store's other pages stay pages.
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'https://apps.apple.com/us/story/id1', currentSourceKind: 'web', appStoreLinks: true }), { action: 'allow' })
  })

  test('a link that adds a pass goes to the wallet app, where there can be one', () => {
    const pass = 'https://wallet.example.com/gp/v/save/aaa.bbb.ccc'
    assert.deepEqual(getBrowserRequestAction({ requestUrl: pass, currentSourceKind: 'web', walletLinks: true }), { action: 'open-wallet', url: pass })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: pass, currentSourceKind: 'hyper', walletLinks: true }), { action: 'open-wallet', url: pass })
    // No tap, an iPhone, or links to other apps blocked: a page as before.
    assert.deepEqual(getBrowserRequestAction({ requestUrl: pass, currentSourceKind: 'web', tapped: true }), { action: 'allow' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: pass, currentSourceKind: 'web', walletLinks: true, isTopFrame: false }), { action: 'allow' })
    assert.deepEqual(getBrowserRequestAction({ requestUrl: 'https://wallet.example.com/', currentSourceKind: 'web', walletLinks: true }), { action: 'allow' })
  })

  test('the wallet app is asked only on Android, for a tap, and the page opens without it', async () => {
    const { readFile } = await import('node:fs/promises')
    const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    assert.match(app, /return Platform\.OS === 'android' &&\s+getExternalLinkBehaviorAction\(browserPreferences\.externalLinkBehavior\) !== 'block'/)
    assert.match(app, /walletLinks: request\.hasGesture === true && canOpenWalletLinks\(\)/)
    assert.match(app, /if \(isActive\) openWalletLink\(passUrl, \(\) => void loadBrowserUrl\(passUrl\)\)/)
    assert.match(app, /openWalletLink\(action\.url, \(\) => openPopupTab\(targetUrl, tabId\)\)/)
    assert.match(app, /\.then\(\(opened\) => \{ if \(!opened\) openPage\(\) \}\)/)
    // Never another browser, which could be PeerSky itself, over and over.
    const module = await readFile(new URL('../../plugins/templates/PeerSkyBrowserDataModule.kt.template', import.meta.url), 'utf8')
    assert.match(module, /if \(webLink\) intent\.addFlags\(Intent\.FLAG_ACTIVITY_REQUIRE_NON_BROWSER\)/)
    assert.match(module, /if \(webLink && Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.R\) \{\s+promise\.resolve\(false\)/)
  })

  test('the App Store is reached from every way into a tab, on iOS only', async () => {
    const { readFile } = await import('node:fs/promises')
    const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    assert.match(app, /return Platform\.OS === 'ios' &&\s+getExternalLinkBehaviorAction\(browserPreferences\.externalLinkBehavior\) !== 'block'/)
    // The page itself, but not a tab's own step coming back on start.
    assert.match(app, /appStoreLinks: canOpenAppStoreLinks\(\) && request\.url !== expectedEntry\.url/)
    // A new window, an address typed in, and a chat's link.
    assert.match(app, /appStoreLinks: canOpenAppStoreLinks\(\)\n/)
    const load = app.slice(app.indexOf('async function loadBrowserUrl ('), app.indexOf('async function loadRestoredBrowserUrl ('))
    assert.match(load, /const appStoreLink = getBrowserAppStoreLink\(nextUrl\)/)
    const newTab = app.slice(app.indexOf('function openBrowserUrlInNewTab ('), app.indexOf('function closeTabToOpener ('))
    assert.match(newTab, /const appStoreLink = getBrowserAppStoreLink\(targetUrl\)/)
    // A tap opens it, a page asks; a tab left with nothing goes as for a file.
    assert.match(app, /if \(tapped\) launchExternalAppLink\(appStoreUrl\)\s+else openExternalAppLink\(appStoreUrl\)/)
    assert.match(app, /setTimeout\(\(\) => \{\s+leaveFileHandoff\(tabId, handoffUrl, webViewTag\)/)
    // A page that sent the tab there by itself is asked whether it is blank.
    assert.match(app, /if \(action\.tapped \|\| !stepUrl \|\| !isCurrentBrowserTabEntry\(browserTabsStateRef\.current, tabId, expectedEntry\)\) return/)
    assert.match(app, /injectJavaScript\(createBlankPageCheckScript\(getBrowserTabToken\(tabId\)\)\)/)
    assert.match(app, /if \(blankPage && checkedStep && current\?\.history\[current\.historyIndex\]\?\.url === checkedStep\) \{\s+leaveFileHandoff\(tab\.id, checkedStep, null\)/)
  })

  // The install page sends an iPhone on from a script in its head, and
  // WebKit stops loading a page there, so once the App Store had the address
  // the tab was left on a blank page.
  test('a page left blank behind the App Store says so, and goes as a file\'s step does', async () => {
    const { runInNewContext } = await import('node:vm')
    const token = 'a'.repeat(32)
    const run = (body) => {
      const posted = []
      runInNewContext(createBlankPageCheckScript(token), {
        document: { body },
        window: { ReactNativeWebView: { postMessage: (message) => posted.push(message) } }
      })
      return parseBlankPageMessage(posted[0], token)
    }
    // Stopped in its head: no body at all, or an empty one.
    assert.equal(run(null), true)
    assert.equal(run({ innerText: ' \n ', querySelector: () => null }), true)
    // Anything to read or look at stays.
    assert.equal(run({ innerText: 'Install PeerSky', querySelector: () => null }), false)
    assert.equal(run({ innerText: '', querySelector: () => ({}) }), false)
    // Only the app's own question, with this tab's token, is an answer.
    assert.equal(parseBlankPageMessage(JSON.stringify({ type: 'peersky-blank-page', token: 'b'.repeat(32), blank: true }), token), null)
    assert.equal(parseBlankPageMessage(JSON.stringify({ type: 'peersky-blank-page', token, blank: 'yes' }), token), null)
    assert.equal(parseBlankPageMessage('{', token), null)
    assert.match(createBlankPageCheckScript('not a token'), /"token":""/)

    // The blank page goes, and the tab is back on the page before it.
    const install = 'https://peersky.p2plabs.xyz/install/'
    const handoff = getFileHandoffAction({ history: [{ url: 'https://example.com/', source: { kind: 'web' } }, { url: install, source: { kind: 'web' } }], historyIndex: 1, fileUrl: install, showedPage: true })
    assert.equal(handoff.action, 'back')
    assert.equal(handoff.state.currentUrl, 'https://example.com/')
  })

  test('typed into the address bar, a host and port is still a page', () => {
    assert.equal(normalizeBrowserAddress('localhost:3000'), 'http://localhost:3000')
    assert.equal(normalizeBrowserAddress('example.com:8080'), 'https://example.com:8080')
  })

  // http://HP489EBD862B70.local. opened on the desktop and not on the phone,
  // which sent it to https:// for the dot at the end of the name.
  test('a device on the local network opens over http://, however it is typed', () => {
    for (const [typed, url] of [
      ['HP489EBD862B70.local.', 'http://HP489EBD862B70.local.'],
      ['printer.local', 'http://printer.local'],
      ['nas.local.:5000/files', 'http://nas.local.:5000/files'],
      ['homeassistant.local:8123', 'http://homeassistant.local:8123'],
      ['router.home', 'http://router.home'],
      ['app.localhost:3000', 'http://app.localhost:3000'],
      ['box.home.arpa/', 'http://box.home.arpa/'],
      ['router:8080', 'http://router:8080'],
      ['nas/', 'http://nas/'],
      ['localhost', 'http://localhost'],
      ['192.168.1.20', 'http://192.168.1.20'],
      ['10.0.0.40:21480/a?b=1', 'http://10.0.0.40:21480/a?b=1'],
      ['172.20.0.4', 'http://172.20.0.4'],
      ['169.254.1.1', 'http://169.254.1.1'],
      ['0.0.0.0:8080', 'http://0.0.0.0:8080'],
      ['[::1]:3000', 'http://[::1]:3000'],
      ['[fe80::1]', 'http://[fe80::1]'],
      ['[fd00::5]:8080/', 'http://[fd00::5]:8080/']
    ]) {
      assert.equal(normalizeBrowserAddress(typed), url, typed)
    }
  })

  test('a site on the web still opens over https://, a dot at the end too', () => {
    for (const [typed, url] of [
      ['example.com.', 'https://example.com.'],
      ['example.com/a/', 'https://example.com/a/'],
      ['93.184.215.14', 'https://93.184.215.14'],
      ['[2606:4700::1111]', 'https://[2606:4700::1111]'],
      ['bücher.example', 'https://bücher.example']
    ]) {
      assert.equal(normalizeBrowserAddress(typed), url, typed)
    }
  })

  test('words, numbers and mail addresses are searched, not opened', () => {
    for (const typed of [
      'peersky', 'router', '3.14', '1.2.3', 'user@example.com', 'a..b', '.', 'note: buy milk',
      'router:99999', 'router:', '0.1.2.3', '[not an address]', 'javascript:alert(1)'
    ]) {
      assert.match(normalizeBrowserAddress(typed), /^https:\/\/duckduckgo\.com\/\?q=/, typed)
    }
  })

  test('the app asks first, and Android opens it as Chrome does', async () => {
    const { readFile } = await import('node:fs/promises')
    const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    assert.match(app, /tapped: request\.navigationType === 'click' \|\| request\.hasGesture === true/)
    assert.match(app, /if \(action\.action === 'load-fallback' && action\.url\) \{\s+if \(isActive\) void loadBrowserUrl\(action\.url\)/)
    const open = app.slice(app.indexOf('function openExternalAppLink ('), app.indexOf('function launchExternalAppLink ('))
    // Settings can let mail and the phone open without asking; another app
    // is always asked about.
    assert.match(open, /if \(behaviorAction === 'open' && knownLink\) \{/)
    const launch = app.slice(app.indexOf('function launchExternalAppLink ('), app.indexOf('function offerExternalLinkFallback ('))
    assert.match(launch, /Platform\.OS === 'android' && !knownLink/)
    assert.match(launch, /NativeModules\.PeerSkyBrowserData/)

    const client = await readFile(new URL('../../plugins/templates/PeerSkyWebViewClient.kt.template', import.meta.url), 'utf8')
    // A site that answers the tapped link with a redirect to the app's link.
    assert.match(client, /navigationGesture = request\.hasGesture\(\) \|\| \(request\.isRedirect && navigationGesture\)\s+requestGesture = navigationGesture/)
    assert.match(client.slice(client.indexOf('override fun onPageStarted('), client.indexOf('super.onPageStarted(')), /navigationGesture = false/)
    assert.match(client, /requestGesture\?\.let \{ event\.putBoolean\("hasGesture", it\) \}/)
    const module = await readFile(new URL('../../plugins/templates/PeerSkyBrowserDataModule.kt.template', import.meta.url), 'utf8')
    const openAppLink = module.slice(module.indexOf('fun openAppLink('), module.indexOf('private fun siteHosts('))
    assert.match(openAppLink, /Intent\.parseUri\(url, Intent\.URI_INTENT_SCHEME\)/)
    assert.match(openAppLink, /intent\.addCategory\(Intent\.CATEGORY_BROWSABLE\)/)
    assert.match(openAppLink, /intent\.component = null/)
    assert.match(openAppLink, /intent\.selector = null/)
    assert.match(openAppLink, /intent\.flags = \(intent\.flags and URI_GRANTS\.inv\(\)\)/)
    assert.match(openAppLink, /intent\.`package` == reactApplicationContext\.packageName/)
  })
})

// Plain http:// is never opened, and a typed or linked http:// address showed
// "This page is not secure" for sites that answer over https:// too.
describe('an http:// page', () => {
  test('is tried over https:// first, on the web', () => {
    assert.equal(getHttpsUpgradeUrl('http://example.com/'), 'https://example.com/')
    assert.equal(getHttpsUpgradeUrl('http://example.com:80/a?b=1#c'), 'https://example.com/a?b=1#c')
    assert.equal(getHttpsUpgradeUrl('http://neverssl.com'), 'https://neverssl.com/')
    assert.equal(getHttpsUpgradeUrl('http://93.184.215.14/'), 'https://93.184.215.14/')
    assert.equal(getHttpsUpgradeUrl('http://example.com./'), 'https://example.com./')
  })

  test('is left as it is on this phone and the local network', () => {
    for (const url of [
      'https://example.com/', 'hyper://site/', 'http://localhost:3000/', 'http://localhost/',
      'http://127.0.0.1:18777/a', 'http://10.0.2.2/', 'http://192.168.1.1/', 'http://172.20.0.4/',
      'http://169.254.1.1/', 'http://100.64.0.1/', 'http://[::1]/', 'http://[fd00::1]/', 'http://[fe80::1]/',
      'http://router/', 'http://printer.local/', 'http://nas.lan/', 'http://box.home.arpa/', 'http://app.localhost/',
      'http://HP489EBD862B70.local./', 'http://printer.local.:631/', 'http://router.home/', 'http://localhost./',
      'http://example.com:8080/', 'http://user:pass@example.com/', 'not a url', ''
    ]) {
      assert.equal(getHttpsUpgradeUrl(url), null, url)
    }
  })

  test('that would not load over https:// shows why the http:// page is not opened', () => {
    const web = (url) => ({ url, source: { kind: 'web', uri: url } })
    const error = { kind: 'error', html: '<p>not secure</p>' }
    const state = recordBrowserErrorState(
      { history: [web('https://start.example/'), web('https://neverssl.com/')], historyIndex: 1 },
      'https://neverssl.com/',
      error,
      null,
      'http://neverssl.com/'
    )
    assert.deepEqual(state.history.map((entry) => entry.url), ['https://start.example/', 'http://neverssl.com/'])
    assert.equal(state.history[1].source, error)
    assert.equal(state.address, 'http://neverssl.com/')
  })

  test('the app sends the WebView to https:// in its place, typed, restored or linked', async () => {
    const { readFile } = await import('node:fs/promises')
    const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
    const typedLoad = app.slice(app.indexOf('    if (isWebUrl(nextUrl)) {'), app.indexOf('    cancelPendingBrowserLoad()\n    showBrowserError(nextUrl'))
    assert.match(typedLoad, /const webUrl = upgradeBrowserUrl\(tabId, nextUrl\)/)
    const restored = app.slice(app.indexOf('async function loadRestoredBrowserUrl'), app.indexOf('async function loadHyperBrowserUrl'))
    assert.match(restored, /const webUrl = upgradeBrowserUrl\(tabId, url\)/)
    const start = app.slice(app.indexOf('  function onBrowserShouldStartLoad ('), app.indexOf('  function onBrowserOpenWindow ('))
    assert.match(start, /if \(action\.action === 'allow'\) \{[\s\S]*?upgradeBrowserUrl\(tabId, requestUrl\)[\s\S]*?browserStartedLoadsRef\.current\.set\(tabId, webUrl\)[\s\S]*?return false\s+\}/)
    assert.match(start, /const webUrl = upgradeBrowserUrl\(tabId, action\.url\)/)
    // A redirect to http:// in a load the app started, a step built again
    // included, is that step, not one of its own.
    assert.match(start, /const sameStep = stepUrl === requestUrl \|\| \(Boolean\(stepUrl\) && browserStartedLoadsRef\.current\.get\(tabId\) === stepUrl\)/)
    assert.match(app.slice(app.indexOf('function rebuildBrowserStep ('), app.indexOf('function startBrowserWebViewTraversal (')), /if \(entry\.source\.kind === 'web'\) browserStartedLoadsRef\.current\.set\(tabId, entry\.url\)/)
    assert.match(restored, /browserStartedLoadsRef\.current\.set\(tabId, webUrl\)/)
    const upgrade = app.slice(app.indexOf('function upgradeBrowserUrl ('), app.indexOf('\n  }\n', app.indexOf('function upgradeBrowserUrl (')))
    // Sent straight back to http://, it is not tried again.
    assert.match(upgrade, /if \(last && last\.httpUrl === url && Date\.now\(\) - last\.at < HTTPS_UPGRADE_LOOP_MS\) return url/)
    // https:// that sends the page straight back to http:// shows why it
    // does not open, at once, in the step that tried.
    assert.match(start, /upgrade\?\.httpUrl === requestUrl &&\s+Date\.now\(\) - upgrade\.at < HTTPS_UPGRADE_LOOP_MS/)
    assert.match(start, /createBrowserErrorHtml\(requestUrl, INSECURE_PAGE_MESSAGE, browserIsDark\)/)
    assert.match(start, /\(tryingStep \? replaceBrowserEntryState : commitBrowserEntryState\)\(state, requestUrl, errorSource\)/)
    const onError = app.slice(app.indexOf('              onError={(event) => {'), app.indexOf('            />', app.indexOf('              onError={(event) => {')))
    assert.match(onError, /const insecureUrl = upgrade\?\.httpsUrl === failedUrl \? upgrade\.httpUrl : null/)
    // A load the app started that failed after a redirect fails in its step.
    assert.match(onError, /startedUrl && tabState\.history\[tabState\.historyIndex\]\?\.url === startedUrl \? startedUrl : failedUrl/)
    assert.match(onError, /insecureUrl \? INSECURE_PAGE_MESSAGE : event\.nativeEvent\.description/)
    // The words the error page knows for a plain http:// page.
    const { describeBrowserError } = await import('../../app/browser-error-copy.mjs')
    for (const message of ['net::ERR_CLEARTEXT_NOT_PERMITTED', 'The resource could not be loaded because the App Transport Security policy requires the use of a secure connection.']) {
      assert.equal(describeBrowserError('http://neverssl.com/', message).title, 'This page is not secure')
      assert.ok(app.includes(message), message)
    }
  })
})

// react-native-webview made a WebView for every window.open on Android to
// catch the address, and never let it go.
test('the WebView Android makes for a new window goes once it has the address', async () => {
  const { readFile } = await import('node:fs/promises')
  const patch = await readFile(new URL('../../patches/react-native-webview+13.16.0.patch', import.meta.url), 'utf8')
  const created = patch.slice(patch.indexOf('public boolean onCreateWindow('))
  assert.match(created, /\+ {12}newWebView\.destroy\(\);/)
  assert.match(created, /\+ {16}handler\.post\(destroy\);\n {17}return true;/)
  assert.match(created, /\+ {8}handler\.postDelayed\(destroy, NEW_WINDOW_TIMEOUT_MS\);/)
})
