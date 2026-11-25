import { useEffect, useRef, useState } from 'react'
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native'

import { t } from '../i18n/i18n.mjs'
import { useOnboardingTarget } from '../onboarding/OnboardingArrows'
import { dimWhenPressed, ICON_RIPPLE, ROUND_PRESS } from '../press-feedback'
import RobotIcon from '../../assets/icons/bootstrap/robot.svg'
import SendIcon from '../../assets/icons/peerchat/send.svg'
import { AI_MAX_PROMPT_CHARS } from './ai-chat.mjs'

// A light bar on either home screen, lifted by a soft shadow, with no line
// around it. On a dark home screen it is a step lighter than the page.
const BAR = {
  light: { backgroundColor: '#ffffff', shadowColor: '#1f2a44', shadowOpacity: 0.12 },
  dark: { backgroundColor: '#323236', shadowColor: '#000000', shadowOpacity: 0.4 }
}

/**
 * The home screen's search bar, in the middle where the AI app's tile was:
 * a question typed here opens AI Chat with it, the web search on. The plain
 * robot of Settings > Local AI at the start, in the grey of the placeholder,
 * opens AI Chat itself, with nothing asked, as the app's own page does.
 * Shown only while AI is on (index.tsx).
 */
export function AIHomeSearch ({
  palette,
  isDark = false,
  onAsk,
  onOpenChat,
  onFocusChange
}: {
  palette: { accent: string, address: string, border: string, mutedText: string, text: string }
  isDark?: boolean
  onAsk: (question: string) => void
  onOpenChat: () => void
  onFocusChange?: (focused: boolean) => void
}) {
  const [text, setText] = useState('')
  const inputRef = useRef<TextInput>(null)
  const targetRef = useOnboardingTarget('ai-search')
  const question = text.trim()
  // Gone while it had the keyboard, as when AI is turned off: the home
  // screen hears that it no longer has it.
  const onFocusChangeRef = useRef(onFocusChange)
  onFocusChangeRef.current = onFocusChange
  useEffect(() => () => onFocusChangeRef.current?.(false), [])

  // Return asks with the words in the box as it saw them. The text kept
  // here can be a render behind: typed fast and sent at once, the question
  // went out cut short ("What is" of "What is a peer to peer network?").
  function ask (typed: string = text) {
    const words = typed.trim()
    if (!words) return
    inputRef.current?.blur()
    setText('')
    onAsk(words)
  }

  return (
    <View ref={targetRef} collapsable={false} style={[styles.bar, isDark ? BAR.dark : BAR.light]}>
      {/* The app, not the box: a way into AI Chat for when there is nothing
          to ask yet, where tapping it only brought up the keyboard. */}
      <Pressable
        accessibilityLabel={t('Open Local AI Chat')}
        accessibilityRole='button'
        android_ripple={ICON_RIPPLE}
        hitSlop={8}
        style={({ pressed }) => [styles.icon, ROUND_PRESS, dimWhenPressed(pressed)]}
        onPress={() => {
          inputRef.current?.blur()
          onOpenChat()
        }}
      >
        <RobotIcon width={22} height={22} color={palette.mutedText} />
      </Pressable>
      <TextInput
        ref={inputRef}
        accessibilityLabel={t('Search or chat with local AI')}
        // A question, never a login: Android otherwise offers saved
        // passwords over the keyboard.
        autoComplete='off'
        importantForAutofill='no'
        maxLength={AI_MAX_PROMPT_CHARS}
        placeholder={t('Search or chat with local AI')}
        placeholderTextColor={palette.mutedText}
        returnKeyType={Platform.OS === 'ios' ? 'search' : 'send'}
        style={[styles.input, { color: palette.text }]}
        textContentType='none'
        value={text}
        onBlur={() => onFocusChange?.(false)}
        onChangeText={setText}
        onFocus={() => onFocusChange?.(true)}
        onSubmitEditing={(event) => ask(event.nativeEvent.text)}
      />
      {question !== '' && (
        <Pressable
          accessibilityLabel={t('Send')}
          accessibilityRole='button'
          hitSlop={6}
          style={({ pressed }) => [styles.send, { backgroundColor: palette.accent }, pressed ? styles.pressed : null]}
          onPress={() => ask()}
        >
          <SendIcon width={18} height={18} color='#ffffff' />
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    alignItems: 'center',
    borderRadius: 28,
    elevation: 3,
    flexDirection: 'row',
    gap: 8,
    marginTop: 32,
    minHeight: 56,
    paddingLeft: 16,
    paddingRight: 8,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 12,
    width: '100%'
  },
  icon: { alignItems: 'center', height: 40, justifyContent: 'center', width: 28 },
  input: { flex: 1, fontSize: 17, minHeight: 50, paddingVertical: 10 },
  send: { alignItems: 'center', borderRadius: 19, height: 38, justifyContent: 'center', width: 38 },
  pressed: { opacity: 0.65 }
})
