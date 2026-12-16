import { t } from '../i18n/i18n.mjs'

// The backend's code for a drive nobody who has it answered for, which is how
// a drive made a moment ago on another device looks for a minute or so.
const NO_PEERS = 'no-peers'

/**
 * Whether the backend could not find anyone with the drive yet, which Try
 * again may well fix.
 *
 * @param {{ code?: string } | null | undefined} response
 */
export function isDriveNotFoundYet (response) {
  return response?.code === NO_PEERS
}

/**
 * What a drive not found yet says, in the person's language. It reads the
 * same in Hyperdrive, P2P data, the drive viewer and the browser.
 */
export function driveNotFoundYetText () {
  return t('Still looking for this drive. New drives can take a minute to show up, so try again shortly.')
}

/**
 * What to say when Fetch or Keep offline did not work, in the person's
 * language.
 *
 * @param {{ code?: string, error?: string } | null | undefined} response
 * @param {string} fallback
 */
export function hyperErrorText (response, fallback) {
  if (isDriveNotFoundYet(response)) return driveNotFoundYetText()
  return response?.error || fallback
}
