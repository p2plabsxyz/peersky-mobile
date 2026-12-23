import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  EXTERNAL_LINK_LAUNCH_COOLDOWN_MS,
  MAX_EXTERNAL_LINK_LENGTH,
  canPromptExternalLink,
  formatExternalLinkForPrompt,
  getAppStoreAppLink,
  getExternalAppName,
  getExternalLinkBehaviorAction,
  getExternalLinkTarget,
  getIntentFallbackUrl,
  isWalletSaveLink,
  parseAppLink,
  parseExternalAppLink
} from '../../app/browser-permissions.mjs'

describe('browser external app permissions', () => {
  test('accepts only explicitly supported external app schemes', () => {
    assert.deepEqual(parseExternalAppLink('mailto:test@example.com'), {
      scheme: 'mailto',
      url: 'mailto:test@example.com'
    })
    assert.deepEqual(parseExternalAppLink('tel:+123456789'), {
      scheme: 'tel',
      url: 'tel:+123456789'
    })
    assert.deepEqual(parseExternalAppLink('sms:+123456789?body=hello'), {
      scheme: 'sms',
      url: 'sms:+123456789?body=hello'
    })
    assert.deepEqual(parseExternalAppLink('geo:0,0?q=London'), {
      scheme: 'geo',
      url: 'geo:0,0?q=London'
    })
  })

  test('rejects dangerous arbitrary malformed and oversized schemes', () => {
    assert.equal(parseExternalAppLink('intent://scan/#Intent;scheme=zxing;end'), null)
    assert.equal(parseExternalAppLink('javascript:alert(1)'), null)
    assert.equal(parseExternalAppLink('file:///private/data'), null)
    assert.equal(parseExternalAppLink('custom-app://open'), null)
    assert.equal(parseExternalAppLink('not a url'), null)
    assert.equal(parseExternalAppLink(`mailto:${'a'.repeat(MAX_EXTERNAL_LINK_LENGTH)}`), null)
  })

  test('enforces the external link length boundary', () => {
    const prefix = 'mailto:'
    const atLimit = `${prefix}${'a'.repeat(MAX_EXTERNAL_LINK_LENGTH - prefix.length)}`
    assert.equal(parseExternalAppLink(atLimit)?.url.length, MAX_EXTERNAL_LINK_LENGTH)
    assert.equal(parseExternalAppLink(`${atLimit}a`), null)
  })

  test('provides bounded readable prompt details', () => {
    assert.equal(getExternalAppName('mailto'), 'your email app')
    assert.equal(getExternalAppName('unknown'), 'another app')
    assert.equal(formatExternalLinkForPrompt('tel:+123\n456'), 'tel:+123456')
    assert.equal(formatExternalLinkForPrompt(`mailto:${'a'.repeat(200)}`, 20).length, 20)
    assert.equal(formatExternalLinkForPrompt('mailto:aaaa😀bbbb', 13), 'mailto:aaa...')
    assert.equal(formatExternalLinkForPrompt('mailto:aaaa😀bbbb', 14), 'mailto:aaaa...')
  })

  test('maps persisted behavior to a safe browser action', () => {
    assert.equal(getExternalLinkBehaviorAction('ask'), 'prompt')
    assert.equal(getExternalLinkBehaviorAction('allow'), 'open')
    assert.equal(getExternalLinkBehaviorAction('block'), 'block')
    assert.equal(getExternalLinkBehaviorAction('unknown'), 'prompt')
  })

  test('rate limits repeated external link prompts', () => {
    const now = 10000
    assert.equal(canPromptExternalLink(0, now), true)
    assert.equal(canPromptExternalLink(now, now + EXTERNAL_LINK_LAUNCH_COOLDOWN_MS - 1), false)
    assert.equal(canPromptExternalLink(now, now + EXTERNAL_LINK_LAUNCH_COOLDOWN_MS), true)
    assert.equal(canPromptExternalLink(Number.NaN, now), false)
  })

  // A phone with no mail app answers "cannot open" to a perfectly good address.
  // Saying so and stopping leaves the person stuck, so hand them the address.
  test('reads the address out of a link no app could open', () => {
    assert.equal(
      getExternalLinkTarget('mailto:contact@p2plabs.xyz?subject=Some%20subject&body=Some%20body'),
      'contact@p2plabs.xyz'
    )
    assert.equal(getExternalLinkTarget('mailto:contact@p2plabs.xyz'), 'contact@p2plabs.xyz')
    assert.equal(getExternalLinkTarget('tel:+15550100'), '+15550100')
    assert.equal(getExternalLinkTarget('https://example.com'), null)
    assert.equal(getExternalLinkTarget(''), null)
  })
})

// App Store, WhatsApp, Spotify, Maps and Play Store links went nowhere, with no
// word: only mail, phone, messages and maps were let through.
describe('links to other apps', () => {
  test('knows an app\'s own link from the browser\'s schemes', () => {
    for (const url of [
      'itms-apps://apps.apple.com/app/id284882215',
      'whatsapp://send?text=hello',
      'spotify:track:4uLU6hMCjMI75M1A2tKUQC',
      'maps://?q=coffee',
      'market://details?id=org.mozilla.firefox',
      'intent://scan/#Intent;scheme=zxing;package=com.google.zxing.client.android;end'
    ]) {
      assert.equal(parseAppLink(url)?.url, url, url)
    }
    assert.deepEqual(parseAppLink('Spotify:track:1'), { scheme: 'spotify', url: 'Spotify:track:1' })
    assert.deepEqual(parseAppLink('mailto:a@example.com'), { scheme: 'mailto', url: 'mailto:a@example.com' })
    for (const url of [
      'https://example.com', 'http://example.com', 'hyper://site/', 'hs://key', 'peersky://p2p',
      'javascript:alert(1)', 'data:text/html,hi', 'blob:https://example.com/x', 'about:blank',
      'file:///etc/hosts', 'content://media/external/images/1', 'browser://theme/vars.css',
      'whatsapp://send?text=two words', 'whats app://x', 'not a link', '', null,
      `whatsapp://send?text=${'a'.repeat(MAX_EXTERNAL_LINK_LENGTH)}`
    ]) {
      assert.equal(parseAppLink(url), null, String(url))
    }
  })

  test('reads an intent:// link\'s web page to fall back on', () => {
    const fallback = 'https://example.com/scan?x=1'
    const link = `intent://scan/#Intent;scheme=zxing;package=com.example;S.browser_fallback_url=${encodeURIComponent(fallback)};end`
    assert.equal(getIntentFallbackUrl(link), fallback)
    assert.equal(getIntentFallbackUrl('intent://scan/#Intent;scheme=zxing;end'), null)
    assert.equal(getIntentFallbackUrl(`intent://x/#Intent;S.browser_fallback_url=${encodeURIComponent('javascript:alert(1)')};end`), null)
    assert.equal(getIntentFallbackUrl(`intent://x/#Intent;S.browser_fallback_url=${encodeURIComponent('market://details?id=x')};end`), null)
    assert.equal(getIntentFallbackUrl(`spotify:x#Intent;S.browser_fallback_url=${encodeURIComponent(fallback)};end`), null)
  })
})

// The install page sends an iPhone to the App Store with a script. Inside
// PeerSky that only loaded the store's web page, where nothing installs.
describe('an App Store app page', () => {
  test('becomes the App Store app\'s own link, query and all', () => {
    assert.equal(getAppStoreAppLink('https://apps.apple.com/app/peersky/id6819919591'), 'itms-apps://apps.apple.com/app/peersky/id6819919591')
    assert.equal(getAppStoreAppLink('https://apps.apple.com/us/app/peersky/id6819919591?pt=1&ct=site#top'), 'itms-apps://apps.apple.com/us/app/peersky/id6819919591?pt=1&ct=site')
    assert.equal(getAppStoreAppLink('https://APPS.apple.com/app/id6819919591/'), 'itms-apps://apps.apple.com/app/id6819919591/')
    assert.equal(getAppStoreAppLink('http://itunes.apple.com/gb/app/id6819919591?mt=8'), 'itms-apps://itunes.apple.com/gb/app/id6819919591?mt=8')
    assert.equal(getAppStoreAppLink('itms-apps://apps.apple.com/app/id6819919591'), 'itms-apps://apps.apple.com/app/id6819919591')
    assert.equal(getAppStoreAppLink('itms-appss://apps.apple.com/us/app/peersky/id6819919591'), 'itms-apps://apps.apple.com/us/app/peersky/id6819919591')
  })

  test('is only an app\'s page on Apple\'s own store hosts', () => {
    for (const url of [
      'https://apps.apple.com/us/story/id1234567890',
      'https://apps.apple.com/us/developer/example/id123',
      'https://apps.apple.com/',
      'https://apps.apple.com/app/peersky',
      'https://apps.apple.com.example.com/app/id1',
      'https://example.com/apps.apple.com/app/id1',
      'https://evil@apps.apple.com/app/id1',
      'https://apps.apple.com:8443/app/id1',
      'https://www.apple.com/app/id1',
      'ftp://apps.apple.com/app/id1',
      'javascript:alert(1)//apps.apple.com/app/id1',
      `https://apps.apple.com/app/id1?${'a'.repeat(MAX_EXTERNAL_LINK_LENGTH)}`,
      '',
      null
    ]) {
      assert.equal(getAppStoreAppLink(url), null, String(url))
    }
  })

  test('names the App Store in the prompt', () => {
    assert.equal(getExternalAppName('itms-apps'), 'the App Store')
  })
})

// The button on a ticket's page that adds it to an Android phone's wallet app.
// The tab showed the web page behind it, which asks for a sign-in.
describe('a link that adds a pass to the wallet app', () => {
  const pass = 'eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJ4In0.c2ln-_9'

  test('has the signed pass in its address', () => {
    assert.equal(isWalletSaveLink(`https://wallet.example.com/gp/v/save/${pass}`), true)
    assert.equal(isWalletSaveLink(`HTTPS://wallet.example.com/gp/v/save/${pass}/?from=mail#top`), true)
    // Longer than a mail or phone link may be: a whole ticket is in it.
    assert.equal(isWalletSaveLink(`https://wallet.example.com/gp/v/save/a.${'b'.repeat(5000)}.c`), true)
  })

  test('is no other link', () => {
    for (const url of [
      'https://wallet.example.com/gp/v/save/',
      'https://wallet.example.com/gp/v/save/only.two',
      `https://wallet.example.com/gp/v/save/${pass}/more`,
      `https://wallet.example.com/x/gp/v/save/${pass}`,
      `https://wallet.example.com/?next=/gp/v/save/${pass}`,
      `http://wallet.example.com/gp/v/save/${pass}`,
      `https://name@wallet.example.com/gp/v/save/${pass}`,
      `https://wallet.example.com:8443/gp/v/save/${pass}`,
      `intent://wallet.example.com/gp/v/save/${pass}`,
      `javascript:alert(1)//gp/v/save/${pass}`,
      '',
      null
    ]) {
      assert.equal(isWalletSaveLink(url), false, String(url))
    }
  })
})
