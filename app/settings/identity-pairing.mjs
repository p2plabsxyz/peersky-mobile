import { createPairingCode, parsePairingCode, parseTransferLink } from '../../backend/backup/pairing-code.mjs'
import { t } from '../i18n/i18n.mjs'

export { parsePairingCode }

export function createMobilePairingCode (encryptionPublicKey, nonce) {
  return createPairingCode(encryptionPublicKey, nonce, 'mobile')
}

/**
 * What a scanned or pasted code is for. A pairing code means "send your data
 * here"; a hyper:// link is a transfer another device has ready for this one.
 */
export function classifyLinkDeviceCode (text) {
  const value = String(text || '').trim()
  if (!value) return { kind: 'empty' }

  let pairing = null
  try {
    pairing = parsePairingCode(value)
  } catch {}
  if (pairing) return { kind: 'pairing', ...pairing, code: value }

  const url = parseTransferLink(value)
  if (url) return { kind: 'transfer', url }

  return { kind: 'invalid', error: t('This code is not valid.') }
}
