import { memo, useEffect, useState } from 'react'
import { Clipboard, Pressable, StyleSheet, Text, View } from 'react-native'

import { t } from '../i18n/i18n.mjs'
import { useT } from '../i18n/useT'
import type { AIChatColors } from './ai-colors'
import { AI_TEXT_ROOM } from './text-room.mjs'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import CopyIcon from '../../assets/icons/bootstrap/copy.svg'
import EditIcon from '../../assets/icons/bootstrap/pencil.svg'
import RetryIcon from '../../assets/icons/bootstrap/arrow-clockwise.svg'
import XIcon from '../../assets/icons/bootstrap/x-lg.svg'

// What a message has under it, in AI Chat's own chats (AIChatScreen.tsx)
// and an agent's (AgentChat.tsx) alike: Copy, then Edit under the person's
// own (onEdit), which puts its words in the message box to send again from
// there, or Try again under an answer (onRetry), which asks its question
// again in its place. Both wait while an answer is on its way (busy).

export const MessageActions = memo(function MessageActions ({
  colors,
  text,
  busy = false,
  onEdit,
  onRetry
}: {
  colors: { muted: string, accent: string }
  // The message's words, as written.
  text: string
  busy?: boolean
  onEdit?: () => void
  onRetry?: () => void
}) {
  // A new language draws it again.
  useT()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(timer)
  }, [copied])
  const again = onEdit || onRetry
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
      {again && (
        <Pressable
          accessibilityLabel={onEdit ? t('Edit') : t('Try again')}
          accessibilityRole='button'
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          hitSlop={6}
          style={({ pressed }) => [styles.action, busy ? styles.disabled : null, pressed ? styles.pressed : null]}
          onPress={again}
        >
          {onEdit ? <EditIcon width={15} height={15} color={colors.muted} /> : <RetryIcon width={16} height={16} color={colors.muted} />}
        </Pressable>
      )}
    </View>
  )
})

// Above the message box while a message of the person's is edited in it:
// the words it had, and Cancel, which gives the box back as it was.
export function EditingBar ({ colors, text, onCancel }: { colors: AIChatColors, text: string, onCancel: () => void }) {
  return (
    <View style={[styles.editing, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
      <EditIcon width={15} height={15} color={colors.accent} />
      <View style={styles.editingCopy}>
        <Text style={[styles.editingTitle, { color: colors.accent }]}>{t('Edit')}</Text>
        <Text numberOfLines={1} style={[styles.editingText, { color: colors.muted }]}>{text}</Text>
      </View>
      <Pressable
        accessibilityLabel={t('Cancel')}
        accessibilityRole='button'
        hitSlop={8}
        style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}
        onPress={onCancel}
      >
        <XIcon width={16} height={16} color={colors.muted} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 4, marginTop: 2 },
  action: { alignItems: 'center', borderRadius: 16, height: 32, justifyContent: 'center', width: 32 },
  pressed: { opacity: 0.55 },
  disabled: { opacity: 0.4 },
  editing: { alignItems: 'center', borderTopWidth: 1, flexDirection: 'row', gap: 10, paddingLeft: 14, paddingRight: 8, paddingVertical: 6 },
  editingCopy: { flex: 1, gap: 1 },
  editingTitle: { fontSize: 13, fontWeight: '700', paddingBottom: AI_TEXT_ROOM },
  editingText: { fontSize: 13, paddingBottom: AI_TEXT_ROOM }
})
