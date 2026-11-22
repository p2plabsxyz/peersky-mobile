import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from 'react-native'
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'

import { RPC_AI_MEDIA } from '../../../backend/rpc/commands.mjs'
import { t } from '../../i18n/i18n.mjs'
import { MODAL_ORIENTATIONS } from '../../modal-orientations'
import { describeAIModelError, formatAIModelSize } from '../../settings/ai-state.mjs'
import type { AICallRpc } from '../ai-types'
import { readAIDeviceState } from '../device-state'
import { keepSpeechToText, missingForVoice, sttPackFor, voiceSetupPlan, voiceSetupProgress } from './speech-text.mjs'
import { createVoiceLoop } from './voice-loop.mjs'
import { releaseSpeechToText, transcribeFile, transcribeLive, voiceBuildInfo, voiceNative, voicePackFolder, warmSpeechToText } from './voice-native'
import { readVoicePacks, readVoiceSettings } from './voice-settings'
import MicIcon from '../../../assets/icons/mic.svg'
import MicOffIcon from '../../../assets/icons/mic-off.svg'

// Voice mode: a calm full screen over the chat where the person talks and
// AI Chat talks back. The circle follows how loud they are while it listens
// and how loud the answer is while it speaks, and breathes slowly while it
// thinks; with Reduce Motion on it only brightens and dims. Everything runs
// on this phone: speech to text, voice detection and the voice. The
// microphone is on only while this is open and PeerSky is on the screen.
//
// Without speech to text or a voice on the phone yet, the screen says which
// is missing and gets it with one button: the speech to text model that
// suits the phone's memory and the default voice, with their sizes. Voice
// mode starts once they are in. Voice detection ships with the app and is
// never downloaded. Settings > Local AI has the full list.

export type VoiceTap = {
  update: (content: string) => void
  end: (result: { answer?: string, aborted?: boolean }) => void
}

type Props = {
  visible: boolean
  isDark: boolean
  call: AICallRpc
  // Sends what was said as a typed question would go, and hands each piece
  // of its answer to tap. Resolves once it is on its way. again: in place
  // of the last question, stopped while it thought to add to it.
  ask: (words: string, tap: VoiceTap, options?: { again?: boolean }) => Promise<void>
  stopAnswer: () => void
  whenIdle: () => Promise<void>
  onClose: () => void
  onOpenSettings: () => void
}

type View_ = { state: string, heard: string, said: string, muted: boolean, error: string }
type SetupPlan = { missing: string[], get: Array<{ id: string, kind: string, name: string, bytes: number }>, bytes: number }
type SetupDownload = { ids: string[], percent: number, checking: boolean }

const DOWNLOAD_POLL_MS = 1000

const KEEP_AWAKE_TAG = 'peersky-ai-voice'
const ORB = 168

export function VoiceMode ({ visible, isDark, call, ask, stopAnswer, whenIdle, onClose, onOpenSettings }: Props) {
  const colors = isDark ? dark : light
  const [view, setView] = useState<View_>({ state: 'starting', heard: '', said: '', muted: false, error: '' })
  const [reduceMotion, setReduceMotion] = useState(false)
  // What is missing and what to get for it, the download once it runs, and
  // a count that starts voice mode again when the download is in.
  const [plan, setPlan] = useState<SetupPlan | null>(null)
  const [download, setDownload] = useState<SetupDownload | null>(null)
  const [downloadError, setDownloadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const loopRef = useRef<ReturnType<typeof createVoiceLoop> | null>(null)
  const level = useRef(new Animated.Value(0)).current
  const breath = useRef(new Animated.Value(0)).current
  const stateRef = useRef('starting')
  stateRef.current = view.state
  const mutedRef = useRef(false)
  mutedRef.current = view.muted
  // The parent's callbacks change on every render: the loop reads them here.
  const hooks = useRef({ ask, stopAnswer, whenIdle, onClose })
  hooks.current = { ask, stopAnswer, whenIdle, onClose }

  useEffect(() => {
    let alive = true
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => { if (alive) setReduceMotion(on) }).catch(() => {})
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    return () => {
      alive = false
      subscription.remove()
    }
  }, [])

  // Starts as it opens, and lets everything go as it closes.
  useEffect(() => {
    if (!visible) return
    let cancelled = false
    setView({ state: 'starting', heard: '', said: '', muted: false, error: '' })
    setPlan(null)
    setDownload(null)
    setDownloadError('')
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {})
    void (async () => {
      const build = voiceBuildInfo()
      const packs = await readVoicePacks(call)
      if (cancelled) return
      const missing: string[] = voiceNative ? missingForVoice({ packs: (packs || []) as never[], speech: build.speech }) : ['engine']
      if (missing.includes('engine')) {
        setView((current) => ({ ...current, state: 'setup', error: 'engine' }))
        return
      }
      if (missing.length > 0) {
        const device = await readAIDeviceState()
        if (cancelled) return
        const next = voiceSetupPlan({ packs: (packs || []) as never[], totalMemory: device?.total }) as SetupPlan
        setPlan(next)
        // A download started here before, or in Settings, is followed on.
        const ids = next.get.map((pack) => pack.id)
        const coming = (packs || []).some((pack) => ids.includes(pack.id) && pack.download && pack.download.state !== 'failed')
        setDownload(coming ? { ids, ...voiceSetupProgress(packs || [], ids) } : null)
        setView((current) => ({ ...current, state: 'setup', error: 'models' }))
        return
      }
      let permission = await getRecordingPermissionsAsync().catch(() => null)
      if (permission && !permission.granted && permission.canAskAgain) permission = await requestRecordingPermissionsAsync().catch(() => null)
      if (cancelled) return
      if (!permission?.granted) {
        setView((current) => ({ ...current, state: 'error', error: 'permission' }))
        return
      }
      const settings = readVoiceSettings()
      const stt = sttPackFor(packs || [], settings.stt)
      const keep = keepSpeechToText((await readAIDeviceState())?.total)
      if (cancelled) return
      warmSpeechToText(stt)
      const loop = createVoiceLoop({
        native: voiceNative,
        voiceDir: voicePackFolder('supertonic-3'),
        sid: settings.voice,
        // On a phone with little memory it is let go while the answer is
        // made and spoken (keepSpeechToText).
        transcribe: async (path: string) => {
          try {
            return await transcribeFile(stt, path, 'auto')
          } finally {
            if (!keep) void releaseSpeechToText()
          }
        },
        // What is said so far, shown as it is said.
        transcribeLive: (path: string) => transcribeLive(stt, path, 'auto'),
        ask: (words: string, tap: VoiceTap, options?: { again?: boolean }) => hooks.current.ask(words, tap, options),
        stopAnswer: () => hooks.current.stopAnswer(),
        whenIdle: () => hooks.current.whenIdle(),
        onChange: (next: View_) => {
          if (!cancelled) setView(next)
        }
      })
      loopRef.current = loop
      const started = await loop.start()
      // Closed while it started: what it opened is let go.
      if (cancelled) loop.close()
      else if (!started && loop.state !== 'error') hooks.current.onClose()
    })()
    return () => {
      cancelled = true
      loopRef.current?.close()
      loopRef.current = null
      // Speech to text goes with voice mode: it stayed loaded beside the
      // model that answers until PeerSky quit, memory a 4 GB phone needs.
      void releaseSpeechToText()
      level.setValue(0)
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {})
    }
  }, [visible, call, level, attempt])

  // Short of memory, the phone gets speech to text back at once; the next
  // thing said loads it again. The model that answers is let go too
  // (ai-engine-host.ts), so nothing is left for iOS to stop PeerSky for.
  useEffect(() => {
    if (!visible) return
    const subscription = AppState.addEventListener('memoryWarning', () => { void releaseSpeechToText() })
    return () => subscription.remove()
  }, [visible])

  // The download, read every second while it runs: voice mode starts when
  // every part is in and checked.
  const downloading = download !== null
  const downloadIds = download?.ids.join(',') || ''
  useEffect(() => {
    if (!visible || !downloading) return
    const ids = downloadIds.split(',').filter(Boolean)
    let alive = true
    const timer = setInterval(() => {
      void readVoicePacks(call).then((packs) => {
        if (!alive || !packs) return
        const progress = voiceSetupProgress(packs, ids)
        if (progress.failed) {
          setDownload(null)
          setDownloadError(describeAIModelError(progress.failed))
        } else if (progress.done) {
          setDownload(null)
          setAttempt((count) => count + 1)
        } else {
          setDownload({ ids, percent: progress.percent, checking: progress.checking })
        }
      })
    }, DOWNLOAD_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [visible, call, downloading, downloadIds])

  // How loud it is, to the circle.
  useEffect(() => {
    if (!visible || !voiceNative) return
    const subscription = voiceNative.addListener('onLevel', ({ level: value, output }) => {
      const state = stateRef.current
      const wanted = output ? state === 'speaking' : (state === 'listening' || state === 'hearing') && !mutedRef.current
      Animated.timing(level, {
        toValue: wanted ? Math.max(0, Math.min(1, value)) : 0,
        duration: 90,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true
      }).start()
    })
    return () => subscription.remove()
  }, [visible, level])

  // Slow breathing while it thinks.
  useEffect(() => {
    if (!visible || view.state !== 'thinking' || reduceMotion) {
      breath.stopAnimation()
      breath.setValue(0)
      return
    }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(breath, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(breath, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: true })
    ]))
    loop.start()
    return () => loop.stop()
  }, [visible, view.state, reduceMotion, breath])

  // Behind another app the microphone goes, and so does voice mode.
  useEffect(() => {
    if (!visible) return
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') hooks.current.onClose()
    })
    return () => subscription.remove()
  }, [visible])

  const state = view.state
  const listening = state === 'listening' || state === 'hearing'
  const quiet = state === 'thinking' || state === 'muted' || state === 'starting'
  const orbScale = reduceMotion
    ? 1
    : Animated.add(
      level.interpolate({ inputRange: [0, 1], outputRange: [1, 1.32] }),
      breath.interpolate({ inputRange: [0, 1], outputRange: [0, 0.05] })
    )
  const haloScale = reduceMotion ? 1.18 : level.interpolate({ inputRange: [0, 1], outputRange: [1.08, 1.7] })
  const orbOpacity = reduceMotion
    ? level.interpolate({ inputRange: [0, 1], outputRange: [quiet ? 0.55 : 0.8, 1] })
    : breath.interpolate({ inputRange: [0, 1], outputRange: [quiet ? 0.6 : 0.95, quiet ? 0.8 : 1] })
  const haloOpacity = level.interpolate({ inputRange: [0, 1], outputRange: [quiet ? 0.08 : 0.16, 0.42] })
  const orbColor = state === 'muted' || state === 'setup' || state === 'error' ? colors.idle : state === 'speaking' ? colors.speak : colors.listen

  const setup = state === 'setup' || state === 'error'
  const message = describeProblem(view.error, state)

  function toggleMute () {
    loopRef.current?.setMuted(!view.muted)
  }

  // One button gets what is missing. Each part is asked of the backend,
  // which downloads it from Hugging Face and checks it (backend/ai/voice.mjs).
  async function startDownload () {
    if (!plan || plan.get.length === 0 || download) return
    const ids = plan.get.map((pack) => pack.id)
    setDownloadError('')
    setDownload({ ids, percent: 0, checking: false })
    for (const id of ids) {
      let code = ''
      try {
        const reply = await call(RPC_AI_MEDIA, { op: 'voice-download', id })
        if (!reply?.ok) code = typeof reply?.code === 'string' ? reply.code : 'ERR_FAILED'
      } catch {
        code = 'ERR_FAILED'
      }
      if (code) {
        cancelDownload(ids)
        setDownloadError(describeAIModelError(code))
        return
      }
    }
  }

  function cancelDownload (ids = download?.ids || []) {
    setDownload(null)
    for (const id of ids) void call(RPC_AI_MEDIA, { op: 'voice-cancel', id }).catch(() => {})
  }

  function stop () {
    loopRef.current?.interrupt({ listen: true })
  }

  return (
    <Modal
      animationType='fade'
      onRequestClose={onClose}
      presentationStyle='fullScreen'
      statusBarTranslucent
      supportedOrientations={MODAL_ORIENTATIONS}
      visible={visible}
    >
      {/* A Modal is its own root on iOS: the insets come with it. */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <SafeAreaView accessibilityViewIsModal style={[styles.root, { backgroundColor: colors.background }]}>
        <View style={styles.top}>
          <Text accessibilityRole='header' style={[styles.title, { color: colors.text }]}>{t('Voice mode')}</Text>
        </View>

        <View style={styles.stage}>
          <View accessibilityElementsHidden importantForAccessibility='no-hide-descendants' style={styles.orbBox}>
            <Animated.View style={[styles.halo, { backgroundColor: orbColor, opacity: haloOpacity, transform: [{ scale: haloScale }] }]} />
            <Animated.View style={[styles.orb, { backgroundColor: orbColor, opacity: orbOpacity, transform: [{ scale: orbScale }] }]}>
              <View style={[styles.core, { backgroundColor: colors.core }]} />
            </Animated.View>
          </View>
          <Text accessibilityLiveRegion='polite' accessibilityRole='text' style={[styles.state, { color: colors.muted }]}>
            {stateText(state)}
          </Text>
        </View>

        <ScrollView style={styles.captions} contentContainerStyle={styles.captionsContent}>
          {view.heard !== '' && <Text style={[styles.heard, { color: colors.muted }]}>{view.heard}</Text>}
          {view.said !== '' && <Text numberOfLines={8} style={[styles.said, { color: colors.text }]}>{view.said}</Text>}
          {message !== '' && <Text style={[styles.setup, { color: colors.text }]}>{message}</Text>}
          {setup && view.error === 'models' && plan && (
            <View style={styles.getVoice}>
              <Text accessibilityRole='header' style={[styles.getTitle, { color: colors.text }]}>{setupTitle(plan.missing)}</Text>
              {plan.get.map((pack) => (
                <View key={pack.id} style={styles.getRow}>
                  <Text style={[styles.getKind, { color: colors.muted }]}>{pack.kind === 'stt' ? t('Speech to text') : t('Voice for answers')}</Text>
                  <Text style={[styles.getName, { color: colors.text }]}>{`${pack.name} · ${formatAIModelSize(pack.bytes)}`}</Text>
                </View>
              ))}
              {download
                ? (
                  <View style={styles.getProgress}>
                    <View accessibilityElementsHidden importantForAccessibility='no-hide-descendants' style={[styles.track, { backgroundColor: colors.button }]}>
                      <View style={[styles.fill, { backgroundColor: colors.accent, width: `${download.percent}%` }]} />
                    </View>
                    <View style={styles.getProgressRow}>
                      <Text accessibilityLiveRegion='polite' style={[styles.getHint, { color: colors.muted }]}>
                        {download.checking ? t('Checking the download…') : t('Downloading, {percent}%', { percent: download.percent })}
                      </Text>
                      <Pressable accessibilityRole='button' hitSlop={10} style={({ pressed }) => [pressed ? styles.pressed : null]} onPress={() => cancelDownload()}>
                        <Text style={[styles.linkText, { color: colors.accent }]}>{t('Cancel')}</Text>
                      </Pressable>
                    </View>
                  </View>
                  )
                : (
                  <Pressable
                    accessibilityRole='button'
                    style={({ pressed }) => [styles.getButton, { backgroundColor: colors.accent }, pressed ? styles.pressed : null]}
                    onPress={() => { void startDownload() }}
                  >
                    <Text style={styles.getButtonText}>{t('Download voice ({size})', { size: formatAIModelSize(plan.bytes) })}</Text>
                  </Pressable>
                  )}
              {downloadError !== '' && <Text style={[styles.getHint, { color: colors.end }]}>{downloadError}</Text>}
              <Text style={[styles.getHint, { color: colors.muted }]}>{t('Voice mode starts when the download is done.')}</Text>
              <Pressable accessibilityRole='button' style={({ pressed }) => [styles.link, pressed ? styles.pressed : null]} onPress={onOpenSettings}>
                <Text style={[styles.linkText, { color: colors.accent }]}>{t('Local AI settings')}</Text>
              </Pressable>
            </View>
          )}
          {setup && view.error === 'permission' && (
            <Pressable accessibilityRole='button' style={({ pressed }) => [styles.link, pressed ? styles.pressed : null]} onPress={() => { void Linking.openSettings().catch(() => {}) }}>
              <Text style={[styles.linkText, { color: colors.accent }]}>{t('Open settings')}</Text>
            </Pressable>
          )}
        </ScrollView>

        <View style={styles.controls}>
          <ControlButton
            colors={colors}
            disabled={setup || state === 'starting'}
            label={view.muted ? t('Unmute') : t('Mute')}
            pressed={view.muted}
            onPress={toggleMute}
          >
            {view.muted
              ? <MicOffIcon width={24} height={24} color={colors.text} />
              : <MicIcon width={24} height={24} color={colors.text} />}
          </ControlButton>
          <ControlButton
            colors={colors}
            disabled={!(state === 'speaking' || state === 'thinking')}
            label={t('Stop')}
            onPress={stop}
          >
            <View style={[styles.stopGlyph, { backgroundColor: colors.text }]} />
          </ControlButton>
          <ControlButton colors={colors} end label={t('End')} onPress={onClose}>
            <Text style={styles.endGlyph}>×</Text>
          </ControlButton>
        </View>
        {!setup && listening && (
          <Text style={[styles.privacy, { color: colors.muted }]}>{t('What you say is turned into text on this phone.')}</Text>
        )}
      </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  )
}

function ControlButton ({ colors, label, disabled = false, pressed = false, end = false, onPress, children }: {
  colors: typeof light
  label: string
  disabled?: boolean
  pressed?: boolean
  end?: boolean
  onPress: () => void
  children: ReactNode
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole='button'
      accessibilityState={{ disabled, ...(pressed ? { selected: true } : {}) }}
      disabled={disabled}
      style={({ pressed: down }) => [styles.control, disabled ? styles.disabled : null, down ? styles.pressed : null]}
      onPress={onPress}
    >
      <View style={[styles.controlCircle, { backgroundColor: end ? colors.end : pressed ? colors.accentSoft : colors.button }]}>
        {children}
      </View>
      <Text style={[styles.controlText, { color: colors.muted }]}>{label}</Text>
    </Pressable>
  )
}

/** The words under the circle for a state. */
export function stateText (state: string) {
  switch (state) {
    case 'starting': return t('Starting…')
    case 'listening':
    case 'hearing': return t('Listening…')
    case 'thinking': return t('Thinking…')
    case 'speaking': return t('Speaking…')
    case 'muted': return t('Microphone off')
    default: return ''
  }
}

/** What to get, said for exactly what is missing. */
export function setupTitle (missing: string[]) {
  const stt = missing.includes('stt')
  const tts = missing.includes('tts')
  if (stt && tts) return t('Get speech to text and a voice for answers')
  if (tts) return t('Get a voice for answers')
  return t('Get speech to text')
}

function describeProblem (error: string, state: string) {
  switch (error) {
    case 'engine': return t('Voice mode is not in this build of PeerSky.')
    case 'permission': return t('PeerSky may not use the microphone. Allow it in the Settings app, under PeerSky.')
    case 'mic': return state === 'error' ? t('The microphone did not start.') : ''
    case 'voice': return t('The voice did not load. Answers are shown here instead.')
    case 'stt': return t('That was not understood. Try again.')
    default: return ''
  }
}

const dark = {
  background: '#101217',
  text: '#f2f3f7',
  muted: '#9ca2b2',
  accent: '#62a5ff',
  accentSoft: '#243b5c',
  listen: '#5b9dff',
  speak: '#8f7dff',
  idle: '#5a6070',
  core: 'rgba(255, 255, 255, 0.22)',
  button: '#23252c',
  end: '#d6453b'
}

const light = {
  background: '#f5f8ff',
  text: '#171a21',
  muted: '#687083',
  accent: '#1f6fd1',
  accentSoft: '#d8e8ff',
  listen: '#2f7ff0',
  speak: '#6f5cf0',
  idle: '#a3a9b8',
  core: 'rgba(255, 255, 255, 0.35)',
  button: '#e6eaf2',
  end: '#d6453b'
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  top: { alignItems: 'center', paddingTop: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  stage: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: ORB * 2 },
  orbBox: { alignItems: 'center', height: ORB * 1.8, justifyContent: 'center', width: ORB * 1.8 },
  halo: { borderRadius: ORB, height: ORB, position: 'absolute', width: ORB },
  orb: { alignItems: 'center', borderRadius: ORB / 2, height: ORB, justifyContent: 'center', width: ORB },
  core: { borderRadius: ORB / 4, height: ORB / 2, width: ORB / 2 },
  state: { fontSize: 16, fontWeight: '600', marginTop: 8 },
  captions: { flexGrow: 0, maxHeight: 320, paddingHorizontal: 24 },
  captionsContent: { gap: 10, paddingBottom: 8 },
  heard: { fontSize: 15, fontStyle: 'italic', lineHeight: 21, textAlign: 'center' },
  said: { fontSize: 16, lineHeight: 23, textAlign: 'center' },
  setup: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  getVoice: { alignItems: 'stretch', gap: 10 },
  getTitle: { fontSize: 17, fontWeight: '700', textAlign: 'center' },
  getRow: { alignItems: 'baseline', flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  getKind: { fontSize: 13 },
  getName: { fontSize: 15, fontWeight: '600' },
  getButton: { alignItems: 'center', alignSelf: 'center', borderRadius: 12, justifyContent: 'center', minHeight: 48, paddingHorizontal: 22 },
  getButtonText: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  getProgress: { gap: 8 },
  getProgressRow: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between' },
  getHint: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  track: { borderRadius: 3, height: 6, overflow: 'hidden', width: '100%' },
  fill: { borderRadius: 3, height: 6 },
  link: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  linkText: { fontSize: 15, fontWeight: '800' },
  controls: { flexDirection: 'row', gap: 28, justifyContent: 'center', paddingBottom: 12, paddingTop: 16 },
  control: { alignItems: 'center', gap: 6, minWidth: 64 },
  controlCircle: { alignItems: 'center', borderRadius: 30, height: 60, justifyContent: 'center', width: 60 },
  controlText: { fontSize: 13, fontWeight: '600' },
  stopGlyph: { borderRadius: 3, height: 16, width: 16 },
  endGlyph: { color: '#ffffff', fontSize: 30, fontWeight: '500', lineHeight: 32 },
  privacy: { fontSize: 12, paddingBottom: 8, paddingHorizontal: 24, textAlign: 'center' },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.4 }
})
