// Pages opened from another page, which back returns to: the licenses from
// About, the toolbar button from Appearance, and site data from Data Clearing.
export const SETTINGS_PARENT_PAGES = Object.freeze({
  licenses: 'about',
  'toolbar-button': 'appearance',
  'address-bar-button': 'appearance',
  'site-data': 'data-clearing'
})

/**
 * Where back goes from a settings page, or null to leave settings. One answer
 * for the arrow at the top, the edge swipe and Android's button. closeOnBack:
 * settings was opened straight onto initialPage from somewhere else (AI Chat's
 * gear, the P2P apps), so back from it leaves, not "up to a list the person
 * never came through".
 */
export function settingsBackTarget ({ page, initialPage, closeOnBack = false }) {
  if (page === 'main') return null
  if (closeOnBack && page === initialPage) return null
  return SETTINGS_PARENT_PAGES[page] || 'main'
}
