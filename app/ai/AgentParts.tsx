import { memo, type ReactNode, useEffect, useRef } from 'react'
import { ActivityIndicator, Animated, Easing, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { t } from '../i18n/i18n.mjs'
import { getRuntimeAppIconSource, type RuntimeTab } from '../internal-apps'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { agentPicture, agentStepMark, describeAgentAsk, describeAgentStep } from './agent-words.mjs'
import type { AgentAsk, AgentStep } from './agents-client'
import { AI_TEXT_ROOM } from './text-room.mjs'
import type { AIChatColors } from './ai-colors'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import XIcon from '../../assets/icons/bootstrap/x-lg.svg'

// The small parts the agent screens share: an agent's picture, the steps
// of a run in plain words, and the ask before a write.

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' })

// An agent's icon is one of the apps' own tiles.
const ICON_APPS: Record<string, RuntimeTab> = {
  'ai-chat': 'ai',
  p2pmd: 'p2pmd',
  hyperdrive: 'hyper',
  peerchat: 'peerchat',
  peertunes: 'peertunes'
}

/** An emoji on a soft tile, or one of the app icons. */
export function AgentPicture ({ picture, size = 36, colors }: { picture: string, size?: number, colors: AIChatColors }) {
  const shown = agentPicture(picture) as { icon: string, emoji: string }
  if (shown.emoji) {
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility='no-hide-descendants'
        style={[styles.tile, { backgroundColor: colors.accentSoft, borderRadius: Math.round(size * 0.26), height: size, width: size }]}
      >
        <Text allowFontScaling={false} style={{ fontSize: Math.round(size * 0.56), lineHeight: Math.round(size * 0.74) }}>{shown.emoji}</Text>
      </View>
    )
  }
  const source = getRuntimeAppIconSource(ICON_APPS[shown.icon] || 'ai')
  if (!source) return <View style={{ height: size, width: size }} />
  return (
    <Image
      accessibilityElementsHidden
      accessibilityIgnoresInvertColors
      importantForAccessibility='no-hide-descendants'
      source={source}
      style={{ borderRadius: Math.round(size * 0.22), height: size, width: size }}
    />
  )
}

/**
 * The steps of a run, one line each: what it did, does now or wants to do.
 * live: the run is going, so a step in progress turns. working: what it
 * does between steps ("Thinking…", a wait on a device), on the line the
 * next step takes, so that line changes in place as the step starts.
 * Drawn again only when one of these changed, not at each word.
 */
export const AgentSteps = memo(function AgentSteps ({ steps, colors, live = false, working = '' }: { steps: AgentStep[], colors: AIChatColors, live?: boolean, working?: string }) {
  if (steps.length === 0 && working === '') return null
  // One list, keyed by place: steps are only added or changed in place.
  const lines = steps.map((step, index) => (
    <StepLine key={index} mark={agentStepMark(step) as string} text={describeAgentStep(step) as string} colors={colors} live={live} />
  ))
  if (working !== '') lines.push(<StepLine key={steps.length} mark='running' text={working} colors={colors} live={live} />)
  return <View style={styles.steps}>{lines}</View>
})

function StepLine ({ mark, text, colors, live }: { mark: string, text: string, colors: AIChatColors, live: boolean }) {
  const working = live && (mark === 'running' || mark === 'asking')
  return (
    <View style={styles.step}>
      <Fade id={working ? 'working' : mark} on={live} style={styles.stepMark}>
        {working
          ? <ActivityIndicator size='small' color={colors.muted} style={styles.stepSpinner} />
          : mark === 'done'
            ? <CheckIcon width={13} height={13} color={colors.muted} />
            : mark === 'failed' || mark === 'denied'
              ? <XIcon width={10} height={10} color={colors.muted} />
              : <View style={[styles.stepDot, { backgroundColor: colors.muted }]} />}
      </Fade>
      <Fade id={text} on={live} style={styles.stepTextBox}>
        <Text style={[styles.stepText, { color: colors.muted }]}>{text}</Text>
      </Fade>
    </View>
  )
}

/**
 * While a run is going, what changes in a line comes in with a short fade,
 * so a line that turns from one step to the next reads as one line
 * changing, not a jump. Only opacity moves, on the native side.
 */
function Fade ({ id, on, style, children }: { id: string, on: boolean, style: ViewStyle, children: ReactNode }) {
  const opacity = useRef(new Animated.Value(on ? 0 : 1)).current
  const seen = useRef(false)
  useEffect(() => {
    const first = !seen.current
    seen.current = true
    if (!on) {
      opacity.setValue(1)
      return
    }
    if (!first) opacity.setValue(0.35)
    const fade = Animated.timing(opacity, { toValue: 1, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true })
    fade.start()
    return () => fade.stop()
  }, [id, on, opacity])
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>
}

/**
 * The ask before a write, over the chat: the question, the whole change (a
 * note's text, under the line it goes after when it goes in a list, or the
 * whole address), and two buttons. Nothing here says yes but Allow: the
 * back button is Don't allow, and a tap outside does nothing, so it is
 * never answered by accident.
 */
export function AgentAskSheet ({
  ask,
  agentName,
  picture,
  colors,
  onAnswer
}: {
  ask: AgentAsk | null
  agentName: string
  picture: string
  colors: AIChatColors
  onAnswer: (allow: boolean) => void
}) {
  const said = ask ? describeAgentAsk(ask) as { title: string, detail: string, warning: string, again: string, body: string, address: boolean, diff?: string[] } : null
  return (
    <Modal
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType='fade'
      onRequestClose={() => onAnswer(false)}
      statusBarTranslucent
      transparent
      visible={ask !== null}
    >
      <View accessibilityViewIsModal style={styles.askRoot}>
        <View style={styles.askBackdrop} />
        {said && (
          <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.askSheet, { backgroundColor: colors.surface }]}>
            <View style={styles.askWho}>
              <AgentPicture picture={picture} size={24} colors={colors} />
              <Text numberOfLines={1} style={[styles.askName, { color: colors.muted }]}>{agentName}</Text>
            </View>
            <Text accessibilityRole='header' style={[styles.askTitle, { color: colors.text }]}>{said.title}</Text>
            {said.detail !== '' && <Text style={[styles.askDetail, { color: colors.text }]}>{said.detail}</Text>}
            {said.warning !== '' && <Text style={[styles.askDetail, { color: colors.danger }]}>{said.warning}</Text>}
            {said.again !== '' && <Text style={[styles.askDetail, { color: colors.danger }]}>{said.again}</Text>}
            <ScrollView style={[styles.askBox, { backgroundColor: colors.input, borderColor: colors.border }]} contentContainerStyle={styles.askBoxContent}>
              {/* Selectable on iOS only: on Android a selectable text in a new window takes the focus and is drawn with a grey block over it. */}
              {said.diff
                ? said.diff.map((line, at) => (
                  // Lines put in a list: the line they go after, then them,
                  // each marked by its sign, and the new ones tinted.
                  <Text key={at} selectable={Platform.OS === 'ios'} style={[styles.askDiff, { color: colors.text }, line[0] === '+' ? { backgroundColor: colors.accentSoft } : null]}>{line}</Text>
                ))
                : <Text selectable={Platform.OS === 'ios'} style={[said.address ? styles.askAddress : styles.askText, { color: colors.text }]}>{said.body}</Text>}
            </ScrollView>
            <View style={styles.askButtons}>
              <Pressable
                accessibilityRole='button'
                style={({ pressed }) => [styles.askButton, { borderColor: colors.border }, pressed ? styles.pressed : null]}
                onPress={() => onAnswer(false)}
              >
                <Text style={[styles.askButtonText, { color: colors.text }]}>{t('Don\'t allow')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole='button'
                style={({ pressed }) => [styles.askButton, styles.askAllow, { backgroundColor: colors.accent, borderColor: colors.accent }, pressed ? styles.pressed : null]}
                onPress={() => onAnswer(true)}
              >
                <Text style={[styles.askButtonText, styles.askAllowText]}>{t('Allow')}</Text>
              </Pressable>
            </View>
          </SafeAreaView>
        )}
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.65 },
  tile: { alignItems: 'center', justifyContent: 'center' },
  steps: { gap: 5 },
  step: { alignItems: 'flex-start', flexDirection: 'row', gap: 7 },
  stepMark: { alignItems: 'center', height: 18, justifyContent: 'center', width: 16 },
  stepSpinner: { transform: [{ scale: 0.7 }] },
  stepDot: { borderRadius: 2, height: 4, width: 4 },
  stepTextBox: { flex: 1 },
  stepText: { fontSize: 13, lineHeight: 18, paddingBottom: AI_TEXT_ROOM },
  askRoot: { flex: 1, justifyContent: 'flex-end' },
  askBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  askSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, gap: 10, maxHeight: '88%', paddingBottom: 16, paddingHorizontal: 18, paddingTop: 18 },
  askWho: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  askName: { flexShrink: 1, fontSize: 13, fontWeight: '700' },
  askTitle: { fontSize: 19, fontWeight: '800', lineHeight: 25 },
  askDetail: { fontSize: 14, lineHeight: 20 },
  askBox: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, flexGrow: 0, flexShrink: 1, minHeight: 43 },
  askBoxContent: { padding: 12 },
  askText: { fontSize: 14, lineHeight: 20, paddingBottom: AI_TEXT_ROOM },
  askAddress: { fontFamily: MONO, fontSize: 13, lineHeight: 19, paddingBottom: AI_TEXT_ROOM },
  askDiff: { fontFamily: MONO, fontSize: 13, lineHeight: 19, paddingBottom: AI_TEXT_ROOM },
  askButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingTop: 4 },
  askButton: { alignItems: 'center', borderRadius: 12, borderWidth: 1, flexBasis: 130, flexGrow: 1, justifyContent: 'center', minHeight: 50, paddingHorizontal: 14, paddingVertical: 10 },
  askAllow: {},
  askButtonText: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  askAllowText: { color: '#ffffff' }
})
