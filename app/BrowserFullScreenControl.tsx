import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text } from 'react-native'

import { t } from './i18n/i18n.mjs'
import { dimWhenPressed } from './press-feedback'
import FullScreenExitIcon from '../assets/icons/bootstrap/fullscreen-exit.svg'

/**
 * The way out of full screen: a small button in the top corner, clear of the
 * notch. It shows when full screen starts and on a tap on the page, then
 * fades, so it does not sit over what is being read or watched. With a
 * screen reader on it stays, since a faded button cannot be found by touch.
 */
export function BrowserFullScreenControl ({
  insets,
  visible,
  onExit
}: {
  insets: { left: number, right: number, top: number }
  visible: boolean
  onExit: () => void
}) {
  const opacity = useRef(new Animated.Value(0)).current
  const [screenReader, setScreenReader] = useState(false)
  const shown = visible || screenReader

  useEffect(() => {
    let live = true
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (live) setScreenReader(enabled)
    })
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader)
    return () => {
      live = false
      subscription.remove()
    }
  }, [])

  useEffect(() => {
    const animation = Animated.timing(opacity, {
      duration: shown ? 140 : 260,
      toValue: shown ? 1 : 0,
      useNativeDriver: true
    })
    animation.start()
    return () => animation.stop()
  }, [opacity, shown])

  return (
    <Animated.View
      pointerEvents={shown ? 'box-none' : 'none'}
      style={[
        styles.wrap,
        {
          opacity,
          right: 12 + insets.right,
          top: 12 + insets.top
        }
      ]}
    >
      <Pressable
        accessibilityLabel={t('Exit full screen')}
        accessibilityRole='button'
        hitSlop={8}
        style={({ pressed }) => [styles.button, dimWhenPressed(pressed)]}
        onPress={onExit}
      >
        <FullScreenExitIcon width={16} height={16} color='#ffffff' />
        <Text numberOfLines={1} style={styles.label}>{t('Exit full screen')}</Text>
      </Pressable>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    zIndex: 20
  },
  button: {
    alignItems: 'center',
    backgroundColor: 'rgba(20, 22, 28, 0.72)',
    borderRadius: 20,
    columnGap: 8,
    flexDirection: 'row',
    minHeight: 40,
    paddingHorizontal: 14
  },
  label: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600'
  }
})
