/**
 * Whether PeerSky runs on a tablet: an iPad, or an Android device whose
 * short side is 600 dp or more, where Android counts a tablet from. There
 * the app names itself as a device, not a phone (app/tablet.ts, isTablet).
 * @param {{ os?: string, pad?: boolean, width?: number, height?: number }} screen
 */
export function onTablet ({ os, pad = false, width, height } = {}) {
  if (os === 'ios') return pad === true
  return os === 'android' && Number.isFinite(width) && Number.isFinite(height) && Math.min(width, height) >= 600
}
