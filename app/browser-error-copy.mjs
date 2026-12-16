import { driveNotFoundYetText, isDriveNotFoundYet } from './hyperdrive/drive-errors.mjs'
import { t } from './i18n/i18n.mjs'

/**
 * What a failed page says.
 *
 * "Page failed" over a raw error string is a status line, not a sentence. The
 * version people can act on names the site, says what probably happened, and
 * suggests the one thing worth trying. The raw message stays, underneath and
 * out of the way, because when it does matter it matters a lot.
 *
 * code: the WebView's error code, a number that names a certificate error on
 * iOS, or the backend's for a hyper:// page ('no-peers'). retry: the page
 * offers Try again, which loads the same address again.
 *
 * @param {string} targetUrl
 * @param {string} message
 * @param {number | string} [code]
 * @returns {{ title: string, body: string, retry?: boolean }}
 */
export function describeBrowserError (targetUrl, message, code) {
  const { host, drive } = describeSite(targetUrl)
  // A host stays as written: "example.com answered". The page or the drive is
  // said one way inside a sentence and another at its start: "This drive
  // answered", not "this".
  const site = host || (drive ? t('this drive') : t('this page'))
  const Site = host || (drive ? t('This drive') : t('This page'))
  const detail = String(message || '').trim()

  // A drive nobody who has it answered for, which is how one made a moment
  // ago on another device looks for a minute or so. The backend's code says
  // so whatever the words with it, so it goes before them.
  if (isDriveUrl(targetUrl) && isDriveNotFoundYet({ code })) return driveNotFoundYet()

  // WebKit's words for a filter on the device itself: Screen Time's Content
  // and Privacy Restrictions, or one a school or workplace installed. It stops
  // the page in Safari too, and nothing in PeerSky can let it through, so the
  // page says where the switch is instead of "check your connection".
  if (/blocked by a content filter/i.test(detail)) {
    return {
      title: t('This device blocked this page'),
      body: t('A content filter on this device stopped {site}, the same one Safari follows. It is set in Settings, Screen Time, Content & Privacy Restrictions, or by whoever manages this device.', { site })
    }
  }

  // And for PeerSky's own ad and tracker lists.
  if (/blocked by a content blocker/i.test(detail)) {
    return {
      title: t('Tracker protection blocked this page'),
      body: t('{site} is on the ad and tracker lists PeerSky blocks. You can turn tracker protection off in Settings, Privacy.', { site: Site })
    }
  }

  // A plain http:// page, which the app refuses everywhere but on this device
  // (Android's network security config, iOS App Transport Security). "Check
  // your connection" sent people looking for a fault that was not there.
  if (/ERR_CLEARTEXT_NOT_PERMITTED|App Transport Security/i.test(detail)) {
    return {
      title: t('This page is not secure'),
      body: t('{site} uses plain http://, which anyone on the network can read or change, so PeerSky does not open it. If it has an https:// address, use that instead.', { site: Site })
    }
  }

  // A certificate the phone could not trust: expired, made out to another
  // name, or from nobody it knows. Safari and Chrome say the connection is
  // not private, and PeerSky said to check the connection. iOS gives these
  // codes in any language; Android's come through react-native-webview as
  // "SSL error: ..." in English.
  const errorCode = Number(code)
  if (CLIENT_CERTIFICATE_ERRORS.has(errorCode)) {
    return {
      title: t('This site asks for a certificate'),
      body: t('{site} only opens on devices that have a certificate it gave out, which PeerSky cannot send.', { site: Site })
    }
  }
  if (SERVER_CERTIFICATE_ERRORS.has(errorCode) || /^SSL error:|\bERR_CERT_/i.test(detail)) {
    return {
      title: t('This connection is not private'),
      body: t('{site} sent a certificate that has expired or is not trusted, so PeerSky cannot tell this is the real site. Someone may be pretending to be it, so the page was not opened.', { site: Site })
    }
  }

  if (/\b(404|not found)\b/i.test(detail)) {
    return {
      title: t('This page is missing'),
      body: t('{site} answered, but there is nothing at this address. The page may have moved or been deleted.', { site: Site })
    }
  }

  if (/\b(403|forbidden|unauthori[sz]ed|401)\b/i.test(detail)) {
    return {
      title: t('This page is not open to you'),
      body: t('{site} refused the request. You may need to sign in, or the page may be private.', { site: Site })
    }
  }

  if (/\b(5\d\d|server error|internal error|bad gateway|unavailable)\b/i.test(detail)) {
    return {
      title: t('This site is having trouble'),
      body: t('Something went wrong at {site}, not here. Trying again in a moment usually works.', { site })
    }
  }

  if (/timed? ?out|timeout/i.test(detail)) {
    return {
      title: t('This site took too long'),
      body: t('{site} did not answer in time. It may be busy, or your connection may be slow.', { site: Site })
    }
  }

  if (/peer|swarm|no one|nobody|not found on the network|offline/i.test(detail) && isPeerUrl(targetUrl)) {
    if (isDriveUrl(targetUrl)) return driveNotFoundYet()
    return {
      title: t('Nobody is sharing this yet'),
      body: t('This address is held by other people’s devices, and none of them are online right now. It will load as soon as one is.')
    }
  }

  return {
    title: t('This page would not load'),
    body: t('PeerSky could not reach {site}. Check your connection, then try again.', { site })
  }
}

// NSURLErrorDomain: the server's certificate has a bad date, is untrusted,
// has an unknown root or is not yet valid (-1201 to -1204), or the server
// rejected or asked for a certificate from the device (-1205, -1206).
const SERVER_CERTIFICATE_ERRORS = new Set([-1201, -1202, -1203, -1204])
const CLIENT_CERTIFICATE_ERRORS = new Set([-1205, -1206])

function isPeerUrl (targetUrl) {
  return /^(?:hyper|hs|ipfs|ipns):\/\//i.test(String(targetUrl || ''))
}

function isDriveUrl (targetUrl) {
  return /^hyper:\/\//i.test(String(targetUrl || '').trim())
}

// What Hyperdrive and the drive viewer say, with no title over it, and
// Try again under it.
function driveNotFoundYet () {
  return { title: '', body: driveNotFoundYetText(), retry: true }
}

// The host on its own, because that is the part somebody recognises. A peer
// address has a key for a host, which nobody recognises, so those say what it
// is instead of showing sixty four characters of hex, or the fifty two of
// z-base-32 that the desktop and most shared links write a drive key in.
// Neither means the page.
function describeSite (targetUrl) {
  const value = String(targetUrl || '').trim()
  if (!value) return {}

  try {
    const { host } = new URL(value)
    if (!host) return {}
    if (isPeerUrl(value) && /^(?:[0-9a-f]{32,}|[a-z0-9]{52})$/i.test(host)) return { drive: true }
    return { host: host.replace(/^www\./i, '') }
  } catch {
    return {}
  }
}
