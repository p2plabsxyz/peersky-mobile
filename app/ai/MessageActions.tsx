import { memo, useEffect, useState } from 'react'
import { Clipboard, Pressable, StyleSheet, View } from 'react-native'

import { t } from '../i18n/i18n.mjs'
import { useT } from '../i18n/useT'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import CopyIcon from '../../assets/icons/bootstrap/copy.svg'
import RetryIcon from '../../assets/icons/bootstrap/arrow-clockwise.svg'

// What an answer has under it, in AI Chat's own chats (AIChatScreen.tsx)
// and an agent's (AgentChat.tsx) alike: Copy, and Try again, which asks its
// question again in its place.

export const MessageActions = memo(function MessageActions ({
  colors,
  text,
  onRetry
}: {
  colors: { muted: string, accent: string }
  // The answer's words, as written.
  text: string
  onRetry: () => void
}) {
  // A new language draws it again.
  useT()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityLabel={copied ? t('Copied') : t('Copy')}
        accessibilityRole='button'
        hitSlop={6}
        style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}
        onPress={() => {
          Clipboard.setString(text)
          setCopied(true)
        }}
      >
        {copied ? <CheckIcon width={16} height={16} color={colors.accent} /> : <CopyIcon width={16} height={16} color={colors.muted} />}
      </Pressable>
      <Pressable
        accessibilityLabel={t('Try again')}
        accessibilityRole='button'
        hitSlop={6}
        style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}
        onPress={onRetry}
      >
        <RetryIcon width={16} height={16} color={colors.muted} />
      </Pressable>
    </View>
  )
})

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 4, marginTop: 2 },
  action: { alignItems: 'center', borderRadius: 16, height: 32, justifyContent: 'center', width: 32 },
  pressed: { opacity: 0.55 }
})
