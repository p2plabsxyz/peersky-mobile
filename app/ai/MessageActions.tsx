import { memo, useCallback, useEffect, useState } from 'react'
import {
  Clipboard,
  KeyboardAvoidingView,
  Modal,
  type NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputContentSizeChangeEventData,
  View
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { t } from '../i18n/i18n.mjs'
import { useT } from '../i18n/useT'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { createOpenedMessages, isLongMessage } from '../peerchat/read-more.mjs'
import type { AIChatColors } from './ai-colors'
import { AI_TEXT_ROOM } from './text-room.mjs'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import ChevronLeftIcon from '../../assets/icons/bootstrap/chevron-left.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import CopyIcon from '../../assets/icons/bootstrap/copy.svg'
import FullScreenIcon from '../../assets/icons/bootstrap/fullscreen.svg'
import FullScreenExitIcon from '../../assets/icons/bootstrap/fullscreen-exit.svg'
import EditIcon from '../../assets/icons/bootstrap/pencil.svg'
import RetryIcon from '../../assets/icons/bootstrap/arrow-clockwise.svg'
import XIcon from '../../assets/icons/bootstrap/x-lg.svg'
import FlagIcon from '../../assets/icons/flag.svg'
import SendIcon from '../../assets/icons/peerchat/send.svg'

// What a message has under it, in AI Chat's own chats (AIChatScreen.tsx)
// and an agent's (AgentChat.tsx) alike: Copy, then Edit under the person's
// own (onEdit), which puts its words in the message box to send again from
// there, or Try again under an answer (onRetry), which asks its question
// again in its place. Both wait while an answer is on its way (busy).
// Report under an answer (onReport) writes an email about it to the people
// who build PeerSky (report-send.ts). A picture has no words: no Copy.
// An edited question of AI Chat's own has "‹ 2/3 ›" first (version), to
// show another version (onVersion, none while it may not change).

export const MessageActions = memo(function MessageActions ({
  colors,
  text,
  busy = false,
  version = null,
  onVersion,
  onEdit,
  onRetry,
  onReport
}: {
  colors: { muted: string, accent: string }
  // The message's words, as written.
  text: string
  busy?: boolean
  version?: { at: number, of: number } | null
  onVersion?: (step: -1 | 1) => void
  onEdit?: () => void
  onRetry?: () => void
  onReport?: () => void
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
      {version && <VersionSwitch at={version.at} of={version.of} colors={colors} onStep={busy ? undefined : onVersion} />}
      {text !== '' && (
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
      )}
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
      {onReport && (
        <Pressable
          accessibilityLabel={t('Report')}
          accessibilityRole='button'
          hitSlop={6}
          style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}
          onPress={onReport}
        >
          <FlagIcon width={15} height={15} color={colors.muted} />
        </Pressable>
      )}
    </View>
  )
})

function VersionSwitch ({ at, of, colors, onStep }: { at: number, of: number, colors: { muted: string }, onStep?: (step: -1 | 1) => void }) {
  const step = (by: -1 | 1, label: string, Icon: typeof ChevronLeftIcon) => {
    const off = !onStep || at + by < 1 || at + by > of
    return (
      <Pressable
        accessibilityLabel={label}
        accessibilityRole='button'
        accessibilityState={{ disabled: off }}
        disabled={off}
        hitSlop={6}
        style={({ pressed }) => [styles.step, off ? styles.disabled : null, pressed ? styles.pressed : null]}
        onPress={() => onStep?.(by)}
      >
        <Icon width={13} height={13} color={colors.muted} />
      </Pressable>
    )
  }
  return (
    <View style={styles.versions}>
      {step(-1, t('Previous version'), ChevronLeftIcon)}
      <Text accessibilityLabel={t('Version {n} of {count}', { n: at, count: of })} style={[styles.versionText, { color: colors.muted }]}>{at}/{of}</Text>
      {step(1, t('Next version'), ChevronRightIcon)}
    </View>
  )
}

// Long messages of the person's opened with Read more, by id, while the app
// runs, so they stay open when the chat is drawn or opened again.
const openedQuestions = createOpenedMessages()

/**
 * The words of the person's own message in its bubble. A long one shows its
 * first lines and Read more, by PeerChat's rule (peerchat/read-more.mjs).
 * Answers never fold: they are what was asked for, read as they come. Copy
 * and Edit take the whole text, whatever shows.
 */
export const QuestionText = memo(function QuestionText ({ id, text, colors }: { id: string, text: string, colors: Pick<AIChatColors, 'text'> }) {
  // A new language draws it again.
  useT()
  const long = isLongMessage(text)
  const [opened, setOpened] = useState(() => openedQuestions.has(id))
  return (
    <>
      <View style={long && !opened ? styles.folded : null}>
        <Text selectable style={[styles.questionText, { color: colors.text }]}>{text}</Text>
      </View>
      {long && (
        <Pressable
          accessibilityRole='button'
          accessibilityState={{ expanded: opened }}
          hitSlop={8}
          style={({ pressed }) => [styles.readMore, pressed ? styles.pressed : null]}
          onPress={() => setOpened(openedQuestions.toggle(id))}
        >
          <Text style={[styles.readMoreText, { color: colors.text }]}>{opened ? t('Show less') : t('Read more')}</Text>
        </Pressable>
      )}
    </>
  )
})

// Words this tall in the message box, about three lines, offer Full screen.
export const TALL_WORDS = 64

/** Whether the message box's words fill it, from its content size. */
export function useTallWords () {
  const [tall, setTall] = useState(false)
  const onContentSizeChange = useCallback((event: NativeSyntheticEvent<TextInputContentSizeChangeEventData>) => {
    setTall(event.nativeEvent.contentSize.height > TALL_WORDS)
  }, [])
  return { tall, onContentSizeChange }
}

// On the message box's corner once its words fill it, or while a message
// is edited in it: the box full screen.
export function FullScreenButton ({ colors, onPress }: { colors: Pick<AIChatColors, 'muted'>, onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={t('Full screen')}
      accessibilityRole='button'
      hitSlop={8}
      style={({ pressed }) => [styles.fullScreenButton, pressed ? styles.pressed : null]}
      onPress={onPress}
    >
      <FullScreenIcon width={14} height={14} color={colors.muted} />
    </Pressable>
  )
}

/**
 * The message box full screen, for long words: the same words, in a box as
 * big as the screen, with Send. Exit full screen, or Back, gives the small
 * box back with the words in it. While a message is edited its bar is here
 * too, with Cancel (EditingBar).
 */
export function FullScreenEditor ({
  visible,
  colors,
  value,
  placeholder,
  maxLength,
  editing,
  canSend,
  onChangeText,
  onSend,
  onCancelEdit,
  onClose
}: {
  visible: boolean
  colors: AIChatColors
  value: string
  placeholder: string
  maxLength: number
  // The words of the message edited, or null.
  editing: string | null
  canSend: boolean
  onChangeText: (text: string) => void
  onSend: () => void
  onCancelEdit: () => void
  onClose: () => void
}) {
  const insets = useSafeAreaInsets()
  return (
    <Modal
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType='slide'
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <KeyboardAvoidingView behavior='padding' style={[styles.full, { backgroundColor: colors.background, paddingBottom: insets.bottom, paddingTop: insets.top }]}>
        <View style={[styles.fullHeader, { borderBottomColor: colors.border, paddingLeft: Math.max(insets.left, 6), paddingRight: Math.max(insets.right, 10) }]}>
          <Pressable
            accessibilityLabel={t('Exit full screen')}
            accessibilityRole='button'
            hitSlop={6}
            style={({ pressed }) => [styles.fullClose, pressed ? styles.pressed : null]}
            onPress={onClose}
          >
            <FullScreenExitIcon width={18} height={18} color={colors.muted} />
          </Pressable>
          <Pressable
            accessibilityLabel={t('Send')}
            accessibilityRole='button'
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            style={({ pressed }) => [styles.fullSend, { backgroundColor: colors.accent }, canSend ? null : styles.disabled, pressed ? styles.pressed : null]}
            onPress={onSend}
          >
            <SendIcon width={18} height={18} color='#ffffff' />
          </Pressable>
        </View>
        {editing !== null && <EditingBar colors={colors} text={editing} onCancel={onCancelEdit} />}
        <TextInput
          accessibilityLabel={t('Message')}
          autoComplete='off'
          autoFocus
          importantForAutofill='no'
          maxLength={maxLength}
          multiline
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          style={[styles.fullInput, { color: colors.text, paddingLeft: Math.max(insets.left, 16), paddingRight: Math.max(insets.right, 16) }]}
          textAlignVertical='top'
          textContentType='none'
          value={value}
          onChangeText={onChangeText}
        />
      </KeyboardAvoidingView>
    </Modal>
  )
}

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
  versions: { alignItems: 'center', flexDirection: 'row' },
  step: { alignItems: 'center', height: 32, justifyContent: 'center', width: 26 },
  versionText: { fontSize: 13, fontVariant: ['tabular-nums'], minWidth: 26, textAlign: 'center' },
  pressed: { opacity: 0.55 },
  disabled: { opacity: 0.4 },
  editing: { alignItems: 'center', borderTopWidth: 1, flexDirection: 'row', gap: 10, paddingLeft: 14, paddingRight: 8, paddingVertical: 6 },
  editingCopy: { flex: 1, gap: 1 },
  editingTitle: { fontSize: 13, fontWeight: '700', paddingBottom: AI_TEXT_ROOM },
  editingText: { fontSize: 13, paddingBottom: AI_TEXT_ROOM },
  // The room under it so its last line is never lost (text-room.mjs).
  questionText: { fontSize: 15, lineHeight: 21, paddingBottom: AI_TEXT_ROOM },
  // As PeerChat folds a long message: about nine lines of it.
  folded: { maxHeight: 190, overflow: 'hidden' },
  readMore: { alignSelf: 'flex-start', justifyContent: 'center', marginTop: 4, minHeight: 24 },
  readMoreText: { fontSize: 13, fontWeight: '700', opacity: 0.85, textDecorationLine: 'underline' },
  fullScreenButton: { alignItems: 'center', height: 28, justifyContent: 'center', position: 'absolute', right: 6, top: 6, width: 28 },
  full: { flex: 1 },
  fullHeader: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-between', minHeight: 54 },
  fullClose: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  fullSend: { alignItems: 'center', borderRadius: 19, height: 38, justifyContent: 'center', width: 38 },
  fullInput: { flex: 1, fontSize: 16, lineHeight: 23, paddingBottom: 16, paddingTop: 14 }
})
