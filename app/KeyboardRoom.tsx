import { KeyboardAvoidingView, Platform, type ViewProps } from 'react-native'
import { useKeyboardVisible } from './use-keyboard-visible'

/**
 * Keeps a sheet or a box above the keyboard. Android reports a keyboard that
 * has gone away a little above the bottom, so the room for it stayed: a gap
 * under the sheet, and a strip beside a box where a tap did nothing. There is
 * room only while the keyboard is up. It sets its own paddingBottom, so a gap
 * for the home bar goes on what is inside.
 */
export function KeyboardRoom (props: ViewProps) {
  const keyboardVisible = useKeyboardVisible()
  return <KeyboardAvoidingView {...props} behavior='padding' enabled={Platform.OS === 'ios' || keyboardVisible} />
}
