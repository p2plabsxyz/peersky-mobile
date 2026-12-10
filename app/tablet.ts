import { Dimensions, Platform } from 'react-native'

import { onTablet } from './tablet.mjs'

/** Whether this is an iPad or an Android tablet (onTablet), by its whole screen. */
export function isTablet (): boolean {
  const { width, height } = Dimensions.get('screen')
  return onTablet({ os: Platform.OS, pad: Platform.OS === 'ios' && Platform.isPad, width, height })
}
