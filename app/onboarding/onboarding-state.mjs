import { msg } from '../i18n/i18n.mjs'
import { WELCOME_FILE_NAME } from '../welcome-state.mjs'

/**
 * The first-run arrows: which screens still show theirs.
 *
 * Only somebody new to PeerSky sees them. Whether this phone is new is
 * decided once, on the first start of a version that has them, and kept in
 * a file of its own: a phone with files only an earlier PeerSky leaves (the
 * welcome marker, the tabs, the settings) is an update, and never sees them.
 * After that the file alone decides, so the welcome being seen during this
 * first start does not turn a new phone into an old one. Like the welcome
 * markers, the file stays on the phone it was made on and only clearing the
 * app's data brings the arrows back.
 */
export const ONBOARDING_FILE_NAME = 'onboarding-arrows.json'

// 'home-ai' is the home screen's AI search bar on its own, after the home
// screen's arrows were seen. AI is on for a new phone; turned off, the bar
// waits until AI is on again.
export const ONBOARDING_SCREENS = Object.freeze(['home', 'home-ai', 'ai-chat'])

// Files an earlier PeerSky writes on its first day, and a new install has
// none of before the welcome is done.
export const EARLIER_INSTALL_FILES = Object.freeze([
  WELCOME_FILE_NAME,
  'browser-tabs.json',
  'browser-preferences.json',
  'browser-history.json'
])

/**
 * What each screen points at, in the order that matters. id is the name a
 * control registers under (OnboardingArrows.tsx); parts, a prefix whose
 * registered pieces are lit instead of the whole control (each app's icon
 * with its name); clipped, that it scrolls with the area and is only
 * pointed at while all of it is in view. requires: what must be on screen
 * for the arrows to show at all. avoid: controls no label may sit on. area:
 * the screen the labels stay inside, off the browser's own bars. ai: the
 * screen is about AI, so it never shows while AI is off.
 */
export const ONBOARDING_MARKS = Object.freeze({
  home: Object.freeze({
    requires: ['address', 'apps', 'menu'],
    avoid: ['ai-search'],
    area: 'home-area',
    marks: [
      { id: 'address', label: msg('Search the web or type an address') },
      { id: 'apps', parts: 'apps.', label: msg('P2P apps that work device to device'), clipped: true },
      { id: 'nearby', label: msg('Nearby devices, no internet needed') },
      { id: 'burn', label: msg('Burn tabs, history and cache') },
      { id: 'menu', label: msg('Settings and more') }
    ]
  }),
  'home-ai': Object.freeze({
    ai: true,
    requires: ['ai-search'],
    avoid: ['apps'],
    area: 'home-area',
    marks: [
      { id: 'ai-search', label: msg('Ask AI that runs on your own devices'), clipped: true }
    ]
  }),
  'ai-chat': Object.freeze({
    ai: true,
    requires: ['ai-start', 'ai-history', 'ai-settings'],
    avoid: ['ai-header', 'ai-composer'],
    area: 'ai-screen',
    marks: [
      { id: 'ai-history', label: msg('Your past chats') },
      { id: 'ai-model', label: msg('Pick a model, or keep Automatic') },
      { id: 'ai-settings', label: msg('Models and AI settings') },
      { id: 'ai-web', label: msg('Web search on or off') },
      { id: 'ai-voice', label: msg('Talk instead of typing') }
    ]
  })
})

/**
 * The screens still to show, read once at start. file: the state file;
 * earlier: the files listed above. Each is a File from expo-file-system, or
 * anything with exists, textSync(), create() and write().
 */
export function loadOnboarding (file, earlier) {
  try {
    if (file.exists) return parseOnboarding(file.textSync())
  } catch {
    // Unreadable storage is not evidence of a new phone.
    return []
  }
  let updated = true
  try {
    updated = earlier.some((other) => other.exists === true)
  } catch {}
  const pending = updated ? [] : [...ONBOARDING_SCREENS]
  saveOnboarding(file, pending)
  return pending
}

export function parseOnboarding (text) {
  try {
    const value = JSON.parse(text)
    if (!Array.isArray(value?.pending)) return []
    return ONBOARDING_SCREENS.filter((screen) => value.pending.includes(screen))
  } catch {
    return []
  }
}

export function saveOnboarding (file, pending) {
  try {
    if (!file.exists) file.create()
    file.write(JSON.stringify({ version: 1, pending: ONBOARDING_SCREENS.filter((screen) => pending.includes(screen)) }))
    return true
  } catch {
    return false
  }
}

/**
 * Which screen's arrows to show now, or null. Never over anything else:
 * the caller passes blocked while a sheet, a menu, the keyboard or another
 * screen is up. After one screen's arrows go, the next waits until the
 * person has left that screen (resting).
 */
export function onboardingScreenFor ({ pending, place, aiOn, blocked = false, resting = false }) {
  if (blocked || resting || !Array.isArray(pending) || pending.length === 0) return null
  if (place === 'home') {
    if (pending.includes('home')) return 'home'
    if (aiOn && pending.includes('home-ai')) return 'home-ai'
    return null
  }
  if (place === 'ai-chat') return aiOn && pending.includes('ai-chat') ? 'ai-chat' : null
  return null
}

/** The screens left once a screen's arrows are dismissed. */
export function dismissOnboarding (pending, screen) {
  return pending.filter((entry) => entry !== screen)
}
