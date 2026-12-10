import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'

import { RPC_AI_MEDIA } from '../../backend/rpc/commands.mjs'
import { readAIDeviceState } from '../ai/device-state'
import type { AICallRpc } from '../ai/ai-types'
import { recommendedStt, sttPackFor } from '../ai/voice/speech-text.mjs'
import { voiceBuildInfo } from '../ai/voice/voice-native'
import { VOICE_NAMES, readVoicePacks, readVoiceSettings, saveVoiceSettings, type VoicePack } from '../ai/voice/voice-settings'
import { BROWSER_PALETTES } from '../browser-appearance.mjs'
import { t } from '../i18n/i18n.mjs'
import { isTablet } from '../tablet'
import { useSettingsDarkMode } from './SettingsUI'
import { aiDeviceWords, aiDownloadPercent, describeAIModelError, formatAIModelSize } from './ai-state.mjs'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import SoundwaveIcon from '../../assets/icons/soundwave.svg'

const ACCENT = '#1f6fd1'
const DANGER = '#c62f45'
const POLL_MS = 1000

/**
 * Settings > Local AI's Voice, folded away until opened: the speech to text
 * model and the voice AI Chat's voice mode uses, each with its size and
 * license, to download, pick and remove. Whisper base is the default; small
 * is recommended on a phone with room for it. Voice detection ships with
 * the app, so it is never listed. Everything runs on this phone
 * (backend/ai/voice.mjs).
 */
export function AIVoice ({ call, onOpenUrl }: { call: AICallRpc, onOpenUrl?: (url: string) => void }) {
  const isDark = useSettingsDarkMode()
  const text = isDark ? BROWSER_PALETTES.dark.text : '#1f2a44'
  const muted = isDark ? BROWSER_PALETTES.dark.mutedText : '#687086'
  const accent = isDark ? '#8fc1ff' : ACCENT
  const [open, setOpen] = useState(false)
  const [packs, setPacks] = useState<VoicePack[] | null>(null)
  const [settings, setSettings] = useState(readVoiceSettings)
  const [recommended, setRecommended] = useState('whisper-base')
  const [error, setError] = useState('')
  const mounted = useRef(true)
  const speech = voiceBuildInfo().speech

  const refresh = useCallback(async () => {
    const next = await readVoicePacks(call)
    if (mounted.current && next) setPacks(next)
  }, [call])

  useEffect(() => {
    mounted.current = true
    void readAIDeviceState().then((state) => { if (mounted.current) setRecommended(recommendedStt(state?.total)) })
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!open) return
    void refresh()
  }, [open, refresh])

  // Downloads move on while it is open.
  const downloading = packs?.some((pack) => pack.download && pack.download.state !== 'failed') === true
  useEffect(() => {
    if (!open || !downloading) return
    const timer = setInterval(() => { void refresh() }, POLL_MS)
    return () => clearInterval(timer)
  }, [open, downloading, refresh])

  async function act (op: 'voice-download' | 'voice-cancel' | 'voice-remove', id: string) {
    setError('')
    try {
      const reply = await call(RPC_AI_MEDIA, { op, id })
      if (!reply?.ok) setError(describeAIModelError(reply?.code))
    } catch {
      setError(describeAIModelError(''))
    }
    await refresh()
  }

  function choose (next: Partial<typeof settings>) {
    const merged = { ...settings, ...next }
    setSettings(merged)
    saveVoiceSettings(merged)
  }

  const stt = (packs || []).filter((pack) => pack.kind === 'stt')
  const tts = (packs || []).filter((pack) => pack.kind === 'tts')
  // The one voice mode uses: the one picked when it is here, else one that is.
  const chosenStt = sttPackFor(stt, settings.stt)
  const ready = stt.some((pack) => pack.installed) && tts.some((pack) => pack.installed)
  const words = aiDeviceWords(isTablet())

  return (
    <View>
      <Pressable
        accessibilityRole='button'
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.header, pressed ? styles.pressed : null]}
        onPress={() => setOpen(!open)}
      >
        <SoundwaveIcon width={20} height={20} color={accent} />
        <View style={styles.headerCopy}>
          <Text style={[styles.title, { color: text }]}>{t('Voice')}</Text>
          <Text style={[styles.detail, { color: muted }]}>
            {!speech ? t('Voice mode is not in this build of PeerSky.') : ready ? t('Ready for voice mode in AI Chat') : words.talk}
          </Text>
        </View>
        <ChevronRightIcon width={14} height={14} color={muted} style={open ? styles.chevronOpen : null} />
      </Pressable>

      {open && (
        <View style={styles.body}>
          {packs === null
            ? <ActivityIndicator style={styles.spinner} color={muted} />
            : (
              <>
                <Text style={[styles.group, { color: muted }]}>{t('Speech to text')}</Text>
                {stt.map((pack) => (
                  <PackRow
                    key={pack.id}
                    accent={accent}
                    chosen={pack.installed && pack.id === chosenStt}
                    muted={muted}
                    note={pack.id === recommended ? words.recommended : pack.id === 'whisper-base' ? t('Fast, good for clear speech in English') : t('Better in most languages, and still quick')}
                    pack={pack}
                    text={text}
                    onCancel={() => void act('voice-cancel', pack.id)}
                    onChoose={() => choose({ stt: pack.id })}
                    onDownload={() => void act('voice-download', pack.id)}
                    onLicense={onOpenUrl}
                    onRemove={() => void act('voice-remove', pack.id)}
                  />
                ))}
                <Text style={[styles.group, { color: muted }]}>{t('Voice for answers')}</Text>
                {tts.map((pack) => (
                  <PackRow
                    key={pack.id}
                    accent={accent}
                    chosen={pack.installed}
                    muted={muted}
                    note={t('Natural voices in 31 languages')}
                    pack={pack}
                    text={text}
                    onCancel={() => void act('voice-cancel', pack.id)}
                    onDownload={() => void act('voice-download', pack.id)}
                    onLicense={onOpenUrl}
                    onRemove={() => void act('voice-remove', pack.id)}
                  />
                ))}
                {tts.some((pack) => pack.installed) && (
                  <View style={styles.voices}>
                    {VOICE_NAMES.map((name, index) => {
                      const selected = settings.voice === index
                      return (
                        <Pressable
                          key={name}
                          accessibilityRole='radio'
                          accessibilityState={{ selected }}
                          style={({ pressed }) => [styles.voice, { borderColor: selected ? accent : isDark ? '#3d414d' : '#d8dce5' }, pressed ? styles.pressed : null]}
                          onPress={() => choose({ voice: index })}
                        >
                          <Text style={[styles.voiceText, { color: selected ? accent : text }]}>
                            {index < 5 ? t('Female {number}', { number: index + 1 }) : t('Male {number}', { number: index - 4 })}
                          </Text>
                        </Pressable>
                      )
                    })}
                  </View>
                )}
                {error !== '' && <Text style={[styles.error]}>{error}</Text>}
              </>
              )}
        </View>
      )}
    </View>
  )
}

function PackRow ({ pack, chosen, note, text, muted, accent, onDownload, onCancel, onRemove, onChoose, onLicense }: {
  pack: VoicePack
  chosen: boolean
  note: string
  text: string
  muted: string
  accent: string
  onDownload: () => void
  onCancel: () => void
  onRemove: () => void
  onChoose?: () => void
  onLicense?: (url: string) => void
}) {
  const job = pack.download && pack.download.state !== 'failed' ? pack.download : null
  const failed = pack.download?.state === 'failed' ? pack.download : null
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole={onChoose ? 'radio' : undefined}
        accessibilityState={onChoose ? { selected: chosen } : undefined}
        disabled={!onChoose || !pack.installed}
        style={styles.rowCopy}
        onPress={onChoose}
      >
        <View style={styles.rowTitle}>
          <Text style={[styles.name, { color: text }]}>{pack.name}</Text>
          {chosen && <CheckIcon width={16} height={16} color={accent} />}
        </View>
        <Text style={[styles.detail, { color: muted }]}>{note}</Text>
        <Text style={[styles.detail, { color: muted }]}>
          {formatAIModelSize(pack.bytes)}
          {' · '}
          <Text accessibilityRole='link' style={{ color: accent }} onPress={() => onLicense?.(pack.licenseUrl)}>{t('License: {license}', { license: pack.license })}</Text>
        </Text>
        {job && (
          <Text style={[styles.detail, { color: muted }]}>
            {job.state === 'checking' ? t('Checking the download…') : t('Downloading, {percent}%', { percent: aiDownloadPercent(job) })}
          </Text>
        )}
        {failed && <Text style={styles.error}>{describeAIModelError(failed.error)}</Text>}
      </Pressable>
      {job
        ? <SmallButton color={muted} label={t('Cancel')} onPress={onCancel} />
        : pack.installed
          ? <SmallButton color={DANGER} label={t('Remove')} onPress={onRemove} />
          : <SmallButton color={accent} label={t('Download')} onPress={onDownload} />}
    </View>
  )
}

function SmallButton ({ label, color, onPress }: { label: string, color: string, onPress: () => void }) {
  return (
    <Pressable accessibilityRole='button' hitSlop={8} style={({ pressed }) => [styles.small, pressed ? styles.pressed : null]} onPress={onPress}>
      <Text style={[styles.smallText, { color }]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10 },
  headerCopy: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '600' },
  detail: { fontSize: 13, lineHeight: 18 },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  body: { gap: 4, paddingBottom: 12, paddingHorizontal: 16 },
  spinner: { marginVertical: 12 },
  group: { fontSize: 12, fontWeight: '700', marginTop: 8, textTransform: 'uppercase' },
  row: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingVertical: 8 },
  rowCopy: { flex: 1, gap: 2 },
  rowTitle: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  name: { fontSize: 15, fontWeight: '600' },
  voices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 6 },
  voice: { borderRadius: 14, borderWidth: 1, minHeight: 32, justifyContent: 'center', paddingHorizontal: 12 },
  voiceText: { fontSize: 13, fontWeight: '600' },
  small: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  smallText: { fontSize: 14, fontWeight: '700' },
  error: { color: DANGER, fontSize: 13, lineHeight: 18 },
  pressed: { opacity: 0.65 }
})
