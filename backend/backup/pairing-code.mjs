// The code a receiving device shows so another device can send to it:
//
//   peersky-identity:<encryption public key>?nonce=<16 bytes>&deviceType=mobile&chat=1&notes=1&link=1
//
// The desktop writes the same thing with the parameters the other way round,
// so the query is parsed rather than matched. chat=1 says the device takes
// PeerChat in a transfer, notes=1 that it takes P2PMD notes, and link=1 that
// it takes a device link in place of the private drive key and says in its
// hello when it took a send (device-link.mjs). One that does not say so
// refuses files it does not know, so it is sent none.
export const PAIRING_CODE_PREFIX = 'peersky-identity:'

const HEX_KEY = /^[0-9a-f]{64}$/
const HEX_NONCE = /^[0-9a-f]{32}$/
const DEVICE_TYPES = new Set(['mobile', 'desktop'])

export function createPairingCode (encryptionPublicKey, nonce, deviceType = 'mobile') {
  const key = String(encryptionPublicKey || '').toLowerCase()
  const value = String(nonce || '').toLowerCase()
  if (!HEX_KEY.test(key) || !HEX_NONCE.test(value) || !DEVICE_TYPES.has(deviceType)) return ''
  return `${PAIRING_CODE_PREFIX}${key}?nonce=${value}&deviceType=${deviceType}&chat=1&notes=1&link=1`
}

// A code sent by mail comes back changed: "&not" in "&notes=1" is the HTML
// name of the sign ¬, so the mail shows "¬es=1", and a long code is broken
// over lines. Read as it is, the code no longer asks for PeerChat or notes,
// and the send goes without them. No code holds ¬ or a space of its own, so
// both are put back as they were.
export function repairPairingCode (text) {
  return String(text || '').replace(/\s+/g, '').replace(/¬/g, '&not')
}

/**
 * Returns { encryptionPublicKey, nonce, deviceType, chat, notes, link }, or null when the text is
 * not a pairing code at all. Throws when it is one but something in it is off,
 * so the person hears what is wrong rather than "not a PeerSky code".
 */
export function parsePairingCode (text) {
  const value = repairPairingCode(text)
  if (!value.toLowerCase().startsWith(PAIRING_CODE_PREFIX)) return null

  const rest = value.slice(PAIRING_CODE_PREFIX.length)
  const queryStart = rest.indexOf('?')
  const encryptionPublicKey = (queryStart === -1 ? rest : rest.slice(0, queryStart)).toLowerCase()
  const params = new URLSearchParams(queryStart === -1 ? '' : rest.slice(queryStart + 1))
  const nonce = String(params.get('nonce') || '').toLowerCase()
  // Codes from before the device type was added came from phones.
  const deviceType = String(params.get('deviceType') || 'mobile').toLowerCase()

  if (!HEX_KEY.test(encryptionPublicKey) || !HEX_NONCE.test(nonce) || !DEVICE_TYPES.has(deviceType)) {
    throw new Error('That pairing code is damaged. Show a fresh one on the other device and scan it again.')
  }

  return {
    encryptionPublicKey,
    nonce,
    deviceType,
    chat: params.get('chat') === '1',
    notes: params.get('notes') === '1',
    link: params.get('link') === '1'
  }
}

// A link another device is sending from: hyper://, the drive's key, in
// z-base-32 (52 characters) or hex (64), and the file on it. Anything else,
// hyper://abcd say, would only fail once fetched.
const TRANSFER_LINK = /^hyper:\/\/(?:[ybndrfg8ejkmcpqxot1uwisza345h769]{52}|[0-9a-f]{64})(?:\/\S*)?$/i
const MAX_TRANSFER_LINK = 4096

/** The link, trimmed, or null when it is not one. */
export function parseTransferLink (text) {
  const value = String(text || '').trim()
  return value.length <= MAX_TRANSFER_LINK && TRANSFER_LINK.test(value) ? value : null
}
