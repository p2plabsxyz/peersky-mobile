import * as Network from 'expo-network'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { RPC_AI_MODEL_CANCEL, RPC_AI_MODEL_DOWNLOAD } from '../../backend/rpc/commands.mjs'
import { t } from '../i18n/i18n.mjs'
import { aiDownloadPercent, aiFirstModels, aiModelListWords, describeAIModelError, formatAIModelSize } from '../settings/ai-state.mjs'
import type { AICallRpc, AIPhoneModel } from './ai-types'
import { isAITablet } from './device-state'
import DownloadIcon from '../../assets/icons/bootstrap/download.svg'

type Colors = { text: string, muted: string, accent: string, border: string, surface: string, danger: string }

/**
 * AI Chat with no model to ask yet: the recommended models that fit this
 * phone, best first, each one tap from downloading, with how far it is.
 * The same downloads as Settings > Local AI (backend/ai/models.mjs): from
 * Hugging Face, checked before use, and asked about first on mobile data.
 * Once one is in, the chat opens by itself.
 */
export function AIFirstModels ({
  call,
  colors,
  models,
  onChanged
}: {
  call: AICallRpc
  colors: Colors
  // The phone's models as the status lists them (status.local.models).
  models: AIPhoneModel[]
  // Read the status again: a download began, moved or stopped.
  onChanged: () => void
}) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const mountedRef = useRef(true)
  useEffect(() => () => { mountedRef.current = false }, [])
  const list = aiFirstModels({ models }) as AIPhoneModel[]
  const coming = list.some((model) => model.download && model.download.state !== 'failed')

  // While one comes in, the status is read again every second for its bar.
  useEffect(() => {
    if (!coming) return
    const timer = setInterval(onChanged, 1000)
    return () => clearInterval(timer)
  }, [coming, onChanged])

  if (list.length === 0) return null

  async function start (model: AIPhoneModel) {
    setBusy(model.id)
    setError('')
    try {
      const reply = await call(RPC_AI_MODEL_DOWNLOAD, { id: model.id })
      if (!reply?.ok && mountedRef.current) setError(describeAIModelError(reply?.code))
    } catch {
      if (mountedRef.current) setError(describeAIModelError(''))
    } finally {
      onChanged()
      if (mountedRef.current) setBusy('')
    }
  }

  async function download (model: AIPhoneModel) {
    let metered = false
    try {
      metered = (await Network.getNetworkStateAsync()).type === Network.NetworkStateType.CELLULAR
    } catch {}
    if (!metered) return start(model)
    Alert.alert(
      t('Download over mobile data?'),
      t('{name} is {size}.', { name: model.name, size: formatAIModelSize(model.bytes) }),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Download'), onPress: () => { void start(model) } }
      ]
    )
  }

  async function stop (model: AIPhoneModel) {
    try {
      await call(RPC_AI_MODEL_CANCEL, { id: model.id })
    } catch {}
    onChanged()
  }

  const words = aiModelListWords(isAITablet())

  return (
    <View style={[styles.box, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.head, { color: colors.text }]}>{t('Get a model to start')}</Text>
      <Text style={[styles.note, { color: colors.muted }]}>{words.downloadsOnce}</Text>
      {list.map((model, index) => {
        const job = model.download
        const failed = job?.state === 'failed'
        const percent = aiDownloadPercent(job)
        const detail = job?.state === 'checking'
          ? t('Checking the file')
          : failed
            ? describeAIModelError(job?.error)
            : job
              ? t('Downloading, {percent}%', { percent })
              : model.recommended ? words.bestFit : words.fits
        return (
          <View key={model.id} style={[styles.row, index > 0 ? { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth } : null]}>
            <View style={styles.copy}>
              <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>{model.name}</Text>
              <Text style={[styles.detail, { color: failed ? colors.danger : colors.muted }]}>{[formatAIModelSize(model.bytes), detail].filter(Boolean).join(' · ')}</Text>
              {job?.state === 'downloading' && (
                <View accessibilityElementsHidden importantForAccessibility='no-hide-descendants' style={[styles.track, { backgroundColor: colors.border }]}>
                  <View style={[styles.bar, { backgroundColor: colors.accent, width: `${percent}%` }]} />
                </View>
              )}
            </View>
            {busy === model.id || job?.state === 'checking'
              ? <ActivityIndicator size='small' color={colors.muted} />
              : job && !failed
                ? (
                  <Pressable accessibilityRole='button' hitSlop={8} style={({ pressed }) => [styles.button, { borderColor: colors.border }, pressed ? styles.pressed : null]} onPress={() => void stop(model)}>
                    <Text style={[styles.buttonText, { color: colors.text }]}>{t('Stop')}</Text>
                  </Pressable>
                  )
                : (
                  <Pressable
                    accessibilityLabel={t('Download {name}', { name: model.name })}
                    accessibilityRole='button'
                    hitSlop={8}
                    style={({ pressed }) => [styles.button, styles.primary, { backgroundColor: colors.accent, borderColor: colors.accent }, pressed ? styles.pressed : null]}
                    onPress={() => void download(model)}
                  >
                    <DownloadIcon width={14} height={14} color='#ffffff' />
                    <Text style={[styles.buttonText, styles.primaryText]}>{failed ? t('Try again') : t('Download')}</Text>
                  </Pressable>
                  )}
          </View>
        )
      })}
      {error !== '' && <Text style={[styles.note, { color: colors.danger }]}>{error}</Text>}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { alignSelf: 'stretch', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, marginTop: 18, paddingHorizontal: 14, paddingVertical: 12 },
  head: { fontSize: 15, fontWeight: '800' },
  note: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 10, marginTop: 10, paddingTop: 10 },
  copy: { flex: 1, gap: 2 },
  name: { fontSize: 15, fontWeight: '700' },
  detail: { fontSize: 12, lineHeight: 17 },
  track: { borderRadius: 3, height: 6, marginTop: 6, overflow: 'hidden' },
  bar: { height: 6 },
  button: { alignItems: 'center', borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 6, minHeight: 32, paddingHorizontal: 12 },
  primary: {},
  buttonText: { fontSize: 13, fontWeight: '700' },
  primaryText: { color: '#ffffff' },
  pressed: { opacity: 0.65 }
})
