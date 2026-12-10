import { useEffect, useMemo, useRef, useState } from 'react'
import { type FlatList, Pressable, StyleSheet } from 'react-native'

import { t } from '../i18n/i18n.mjs'
import type { AIChatColors } from './ai-colors'
import { createListFollow, WRITING_LEAD } from './list-follow.mjs'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'

// A chat's message list that follows an answer down as it comes only while
// it is at its end, and Go to the latest (list-follow.mjs). AI Chat's own
// chats and agent chats both use it. writing: an answer is on its way, so
// the list follows it a little short of its end (WRITING_LEAD).

type ScrollView = { scrollToEnd?: (options: { animated: boolean }) => void, scrollTo?: (options: { y: number, animated: boolean }) => void }

export function useListFollow<T> (writing: boolean) {
  const listRef = useRef<FlatList<T>>(null)
  const [away, setAway] = useState(false)
  const list = useMemo(() => createListFollow({
    // To the scroll view's own end, from its native size. FlatList's
    // scrollToEnd guesses the end from the cells it has measured so far, so
    // it moved the list again each time they changed.
    scrollToEnd: () => {
      const scroll = listRef.current?.getNativeScrollRef() as unknown as ScrollView | null | undefined
      if (typeof scroll?.scrollToEnd === 'function') scroll.scrollToEnd({ animated: false })
      else listRef.current?.scrollToEnd({ animated: false })
    },
    scrollTo: (y) => {
      const scroll = listRef.current?.getNativeScrollRef() as unknown as ScrollView | null | undefined
      if (typeof scroll?.scrollTo === 'function') scroll.scrollTo({ y, animated: false })
      else listRef.current?.scrollToOffset({ offset: y, animated: false })
    },
    onAway: setAway
  }), [])
  useEffect(() => list.stop, [list])
  useEffect(() => list.setLead(writing ? WRITING_LEAD : 0), [list, writing])
  return { listRef, away, list }
}

/** Over the list while it is scrolled up: back to the newest. */
export function ToLatest ({ colors, onPress }: { colors: Pick<AIChatColors, 'surface' | 'border' | 'text'>, onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={t('Go to the latest')}
      accessibilityRole='button'
      hitSlop={8}
      style={({ pressed }) => [styles.button, { backgroundColor: colors.surface, borderColor: colors.border }, pressed ? styles.pressed : null]}
      onPress={onPress}
    >
      <ChevronRightIcon width={14} height={14} color={colors.text} style={styles.down} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', alignSelf: 'center', borderRadius: 18, borderWidth: 1, bottom: 10, elevation: 3, height: 36, justifyContent: 'center', position: 'absolute', shadowColor: '#000000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.15, shadowRadius: 6, width: 36 },
  pressed: { opacity: 0.65 },
  down: { transform: [{ rotate: '90deg' }] }
})
