import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Network from 'expo-network'
import { type ComponentType, useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  Clipboard,
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View
} from 'react-native'
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import type { SvgProps } from 'react-native-svg'
import {
  RPC_AI_CONFIGURE,
  RPC_AI_ENABLE,
  RPC_AI_JOIN,
  RPC_AI_LEAVE,
  RPC_AI_MODEL_CANCEL,
  RPC_AI_MODEL_DOWNLOAD,
  RPC_AI_MODEL_REMOVE
} from '../../backend/rpc/commands.mjs'
import { getAIChatHistory, getAIMemory } from '../ai/ai-memory-store'
import { aiEnablePayload, readAISettings, readAIStatus, saveAISetting, saveAISettings, sendAIConfig } from '../ai/ai-setting'
import type { AICallRpc, AIDevice, AIMesh, AIPhoneModel, AIPhoneSettings, AIRpcReply, AIStatus } from '../ai/ai-types'
import { BROWSER_PALETTES } from '../browser-appearance.mjs'
import { tapFeedback } from '../haptics'
import { t } from '../i18n/i18n.mjs'
import { getRuntimeAppUrl } from '../internal-apps-registry.mjs'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { AIModels, type ModelDownload } from './AIModels'
import { AIVoice } from './AIVoice'
import { SettingCopy, SettingsSection, useSettingsDarkMode } from './SettingsUI'
import {
  aiDeviceLabel,
  backendAISettings,
  describeAIDeviceConnection,
  describeAIDeviceModels,
  describeAIError,
  describeAILending,
  describeAIMeshCodeProblem,
  describeAIModelError,
  formatAIModelSize,
  parseAIMeshCode,
  shapeAIStatus
} from './ai-state.mjs'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import DisplayIcon from '../../assets/icons/bootstrap/display.svg'
import GlobeIcon from '../../assets/icons/bootstrap/globe.svg'
import HistoryIcon from '../../assets/icons/bootstrap/clock-history.svg'
import PhoneIcon from '../../assets/icons/bootstrap/phone.svg'
import QrScanIcon from '../../assets/icons/bootstrap/qr-code-scan.svg'
import RobotIcon from '../../assets/icons/bootstrap/robot.svg'
import TrashIcon from '../../assets/icons/bootstrap/trash.svg'

export type AISettingsProps = {
  // Bumped when the backend says a device came or went, or its models changed.
  aiRevision?: number
  // Told once the switch moved, so the rest of the app follows at once.
  onAISwitched?: () => void
  onCallRpc: (command: number, data?: object) => Promise<any>
  onOpenUrl: (url: string) => void
}

const AI_APP_URL = getRuntimeAppUrl('ai')
const ACCENT = '#1f6fd1'
const DANGER = '#c62f45'
// How often the list is read while the page is open, on top of the backend
// saying something changed.
const STATUS_REFRESH_MS = 5000

// Settings > Local AI: turn AI on, find and download a model this phone
// runs itself and pick the one new chats start with, join the mesh a
// desktop made and see its devices, and say whether this phone lends its
// model to them, whether strangers come in, and what is remembered.
export function AISettings ({ aiRevision = 0, onAISwitched, onCallRpc, onOpenUrl }: AISettingsProps) {
  const isDark = useSettingsDarkMode()
  const [status, setStatus] = useState<AIStatus | null>(null)
  const [busy, setBusy] = useState<'enable' | 'join' | 'leave' | null>(null)
  const [phoneSettings, setPhoneSettings] = useState<AIPhoneSettings>(() => readAISettings())
  const [modelBusy, setModelBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  // The public mesh, folded away as on the desktop until it is opened.
  const [publicOpen, setPublicOpen] = useState(false)
  const scanHandledRef = useRef(false)
  const mountedRef = useRef(true)
  const [permission, requestPermission] = useCameraPermissions()

  // The parent builds a new onCallRpc on every render, so effects read it
  // through a ref rather than run again each time.
  const onCallRpcRef = useRef(onCallRpc)
  onCallRpcRef.current = onCallRpc
  const call = useCallback<AICallRpc>((command, data = {}) => onCallRpcRef.current(command, data), [])

  const refreshingRef = useRef(false)
  const refreshAgainRef = useRef(false)
  // AI on here but off in the backend is turned on again (readAIStatus). One
  // that failed to start is tried again once per visit, not on every read:
  // the page says why, and the switch is there.
  const retriedRef = useRef(false)
  const refresh = useCallback(async () => {
    // Asked while a read is out: one more after it, so a change made in
    // between, such as the switch, shows.
    if (refreshingRef.current) {
      refreshAgainRef.current = true
      return
    }
    refreshingRef.current = true
    try {
      do {
        refreshAgainRef.current = false
        const retry = !retriedRef.current
        const next = await readAIStatus(call, { retry })
        if (retry) retriedRef.current = true
        if (mountedRef.current) setStatus(next)
      } while (refreshAgainRef.current && mountedRef.current)
    } catch {
      // The backend was not there to ask. What the page shows stays.
      if (mountedRef.current) setStatus((current) => current || (shapeAIStatus(null) as AIStatus))
    } finally {
      refreshingRef.current = false
    }
  }, [call])

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    void refresh()
  }, [aiRevision, refresh])

  // Read again every few seconds while the page is on screen, and not while
  // the app is in the background.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null
    const start = () => {
      if (!timer) timer = setInterval(() => { void refresh() }, STATUS_REFRESH_MS)
    }
    const stop = () => {
      if (timer) clearInterval(timer)
      timer = null
    }
    if (AppState.currentState === 'active') start()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refresh()
        start()
      } else {
        stop()
      }
    })
    return () => {
      stop()
      subscription.remove()
    }
  }, [refresh])

  async function setEnabled (enabled: boolean) {
    if (busy) return
    setError(null)
    setNotice(null)
    setBusy('enable')
    // The switch moves at once; the next read puts it back if it failed.
    setStatus((current) => current ? { ...current, enabled } : current)
    // Off holds even if the backend does not hear it: it is not turned on
    // again at the next start.
    if (!enabled) saveAISetting(false)
    try {
      const reply = await call(RPC_AI_ENABLE, aiEnablePayload(enabled))
      if (reply?.ok && enabled) {
        saveAISetting(true)
        await sendAIConfig(call).catch(() => {})
      }
      if (!reply?.ok) setError(describeAIError(reply?.code))
    } catch {
      setError(describeAIError(''))
    } finally {
      onAISwitched?.()
      await refresh()
      if (mountedRef.current) setBusy(null)
    }
  }

  async function openScanner () {
    setError(null)
    setNotice(null)
    if (!permission?.granted) {
      const response = await requestPermission()
      if (!response.granted) {
        setError(t('PeerSky needs the camera to scan the other device\'s code. You can paste the code instead.'))
        return
      }
    }
    scanHandledRef.current = false
    setScanning(true)
  }

  async function pasteCode () {
    setError(null)
    setNotice(null)
    try {
      await join(await Clipboard.getString())
    } catch {
      setError(describeAIError(''))
    }
  }

  async function join (text: string) {
    const parsed = parseAIMeshCode(text) as { kind: string, code?: string }
    if (parsed.kind !== 'code' || !parsed.code) {
      setError(describeAIMeshCodeProblem(parsed.kind))
      return
    }
    if (busy) return
    setBusy('join')
    try {
      const reply: AIRpcReply = await call(RPC_AI_JOIN, { code: parsed.code })
      if (!reply?.ok) {
        setError(describeAIError(reply?.code, reply?.reason))
        return
      }
      tapFeedback()
      setNotice(t('You joined the mesh.'))
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setBusy(null)
    }
  }

  // A model is big: on mobile data it asks first. One on the list goes by
  // its id, one found on Hugging Face by its repo and file.
  async function download (target: ModelDownload) {
    setError(null)
    setNotice(null)
    let metered = false
    try {
      metered = (await Network.getNetworkStateAsync()).type === Network.NetworkStateType.CELLULAR
    } catch {}
    if (metered) {
      const known = 'id' in target ? phoneModels.find((model) => model.id === target.id) : null
      const name = 'id' in target ? known?.name || '' : target.name
      const bytes = 'id' in target ? known?.bytes || 0 : target.bytes
      Alert.alert(
        t('Download over mobile data?'),
        t('{name} is {size}.', { name, size: formatAIModelSize(bytes) }),
        [
          { text: t('Cancel'), style: 'cancel' },
          { text: t('Download'), onPress: () => { void startDownload(target) } }
        ]
      )
      return
    }
    await startDownload(target)
  }

  async function startDownload (target: ModelDownload) {
    setModelBusy('id' in target ? target.id : target.file)
    try {
      const reply = await call(RPC_AI_MODEL_DOWNLOAD, 'id' in target ? { id: target.id } : { repo: target.repo, file: target.file })
      if (!reply?.ok) setError(describeAIModelError(reply?.code))
    } catch {
      setError(describeAIModelError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setModelBusy(null)
    }
  }

  async function cancelDownload (id: string) {
    try {
      await call(RPC_AI_MODEL_CANCEL, { id })
    } catch {}
    await refresh()
  }

  function confirmRemove (model: AIPhoneModel) {
    Alert.alert(
      t('Remove {name}?', { name: model.name }),
      t('It is deleted from this phone. You can download it again.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Remove'), style: 'destructive', onPress: () => { void remove(model) } }
      ]
    )
  }

  async function remove (model: AIPhoneModel) {
    setModelBusy(model.id)
    try {
      const reply = await call(RPC_AI_MODEL_REMOVE, { id: model.id })
      if (!reply?.ok) setError(describeAIError(reply?.code))
      // Gone from the phone: new chats start on Automatic again.
      else if (phoneSettings.model === model.id) changeModel('')
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setModelBusy(null)
    }
  }

  // The model new chats start with: the app's alone.
  function changeModel (id: string) {
    const next = { ...readAISettings(), model: id }
    setPhoneSettings(next)
    saveAISettings(next)
  }

  // Kept by the app, and the backend told at once; memory stays with the app.
  async function changeSetting (key: Exclude<keyof AIPhoneSettings, 'model' | 'web'>, value: boolean) {
    // Read again: AI Chat keeps its globe in the same file.
    const next = { ...readAISettings(), ...phoneSettings, web: readAISettings().web, [key]: value }
    setPhoneSettings(next)
    saveAISettings(next)
    if (key === 'memory') return
    try {
      await call(RPC_AI_CONFIGURE, { settings: backendAISettings(next) })
    } catch {}
    await refresh()
  }

  function confirmClearMemory () {
    Alert.alert(
      t('Clear AI memory?'),
      t('The prompts, answers and past chats kept on this phone are deleted.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Clear'),
          style: 'destructive',
          onPress: () => {
            void getAIMemory().clear()
            void getAIChatHistory().clear()
          }
        }
      ]
    )
  }

  function confirmLeave (mesh: AIMesh) {
    Alert.alert(
      t('Leave this mesh?'),
      t('This phone stops using its devices. You can join again with the code from PeerSky Desktop.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Leave'), style: 'destructive', onPress: () => { void leave(mesh) } }
      ]
    )
  }

  async function leave (mesh: AIMesh) {
    if (busy) return
    setError(null)
    setNotice(null)
    setBusy('leave')
    try {
      const reply = await call(RPC_AI_LEAVE, { id: mesh.id })
      // Not in it any more is what leaving was for.
      if (!reply?.ok && !/NOT_FOUND$/.test(String(reply?.code))) setError(describeAIError(reply?.code))
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setBusy(null)
    }
  }

  const enabled = status?.enabled === true
  const meshes = status?.meshes ?? []
  const devices = status?.devices ?? []
  const local = status?.local
  const phoneModels = (local?.models ?? []) as AIPhoneModel[]
  const lendingNote = local ? describeAILending(local) : ''
  const statusError = status && !status.ok ? describeAIError(status.code) : null

  return (
    <View style={[styles.page, isDark ? darkStyles.page : null]}>
      {(error || statusError) && (
        <Banner kind='error' text={error || statusError || ''} onDismiss={error ? () => setError(null) : undefined} />
      )}
      {notice && <Banner kind='success' text={notice} onDismiss={() => setNotice(null)} />}

      <SettingsSection title={t('This phone')}>
        <View style={styles.switchRow}>
          <SettingCopy
            title={t('Use AI')}
            description={t('Chat with models on this phone and your other devices')}
          />
          {status === null || busy === 'enable'
            ? <ActivityIndicator size='small' />
            : null}
          <Switch
            accessibilityLabel={t('Use AI')}
            disabled={status === null || busy !== null}
            value={enabled}
            onValueChange={(value) => void setEnabled(value)}
            trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
            thumbColor={enabled ? ACCENT : '#ffffff'}
          />
        </View>
      </SettingsSection>

      {enabled && status?.ok && (
        <SettingsSection title={t('Models on this phone')}>
          {!local?.engine
            ? (
              <AIRow
                icon={RobotIcon}
                title={t('This version of PeerSky cannot run models.')}
              />
              )
            : (
              <AIModels
                call={call}
                models={phoneModels}
                budget={local.budget}
                busyId={modelBusy}
                chosen={phoneSettings.model}
                onChoose={changeModel}
                onDownload={(target) => void download(target)}
                onCancel={(id) => void cancelDownload(id)}
                onRemove={confirmRemove}
              />
              )}
          {/* Speech to text and a voice, for AI Chat's voice mode (AIVoice.tsx). */}
          <AIVoice call={call} onOpenUrl={onOpenUrl} />
        </SettingsSection>
      )}

      {enabled && (
        <SettingsSection title={t('Your mesh')}>
          {meshes.length === 0
            ? (
              <View style={styles.joinBlock}>
                <SettingCopy
                  title={t('Join your mesh')}
                  description={t('On PeerSky Desktop, open Settings > AI / LLMs, create a mesh and choose Add a device. Then scan its code here, or copy it and paste it.')}
                />
                <View style={styles.buttonRow}>
                  <Pressable
                    accessibilityRole='button'
                    disabled={busy !== null}
                    style={({ pressed }) => [styles.primaryButton, busy ? styles.disabled : null, pressed ? styles.pressed : null]}
                    onPress={() => void openScanner()}
                  >
                    <QrScanIcon width={18} height={18} color='#ffffff' />
                    <Text style={styles.primaryButtonText}>{t('Scan code')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole='button'
                    disabled={busy !== null}
                    style={({ pressed }) => [
                      styles.secondaryButton,
                      isDark ? darkStyles.secondaryButton : null,
                      busy ? styles.disabled : null,
                      pressed ? styles.pressed : null
                    ]}
                    onPress={() => void pasteCode()}
                  >
                    <Text style={[styles.secondaryButtonText, isDark ? darkStyles.text : null]}>{t('Paste code')}</Text>
                  </Pressable>
                </View>
                {busy === 'join' && <ActivityIndicator style={styles.joining} />}
              </View>
              )
            : (
              <>
                {devices.length === 0
                  ? (
                    <AIRow
                      icon={DisplayIcon}
                      title={t('No other device yet')}
                      description={t('Open PeerSky on your desktop with the AI mesh turned on.')}
                    />
                    )
                  : devices.map((device: AIDevice, index: number) => (
                    <AIRow
                      key={device.id}
                      divider={index > 0}
                      icon={device.phone ? PhoneIcon : DisplayIcon}
                      title={aiDeviceLabel(device)}
                      description={describeAIDeviceConnection(device)}
                      detail={device.phone || device.offline ? undefined : describeAIDeviceModels(device)}
                      online={!device.offline}
                      muted={device.offline === true}
                    />
                  ))}
                <AIRow
                  accent
                  chevron
                  divider
                  icon={RobotIcon}
                  title={t('Open Local AI Chat')}
                  onPress={() => onOpenUrl(AI_APP_URL)}
                />
                {meshes.map((mesh) => (
                  <AIRow
                    key={mesh.id}
                    danger
                    divider
                    busy={busy === 'leave'}
                    icon={TrashIcon}
                    title={t('Leave mesh')}
                    description={meshes.length > 1 && mesh.name ? mesh.name : undefined}
                    onPress={busy ? undefined : () => confirmLeave(mesh)}
                  />
                ))}
              </>
              )}
        </SettingsSection>
      )}

      {enabled && status?.ok && local?.engine && (
        <SettingsSection title={t('Lend to your devices')}>
          <View style={styles.switchRow}>
            <SettingCopy
              title={t('Lend this phone')}
              description={t('Your other devices can run prompts on the model here while PeerSky is open.')}
            />
            <Switch
              accessibilityLabel={t('Lend this phone')}
              value={phoneSettings.lend}
              onValueChange={(value) => void changeSetting('lend', value)}
              trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
              thumbColor={phoneSettings.lend ? ACCENT : '#ffffff'}
            />
          </View>
          <View style={[styles.switchRow, styles.rowDivider, isDark ? darkStyles.rowDivider : null]}>
            <SettingCopy
              title={t('Only while charging')}
              description={t('Running a model uses the battery fast.')}
            />
            <Switch
              accessibilityLabel={t('Only while charging')}
              disabled={!phoneSettings.lend}
              value={phoneSettings.onlyCharging}
              onValueChange={(value) => void changeSetting('onlyCharging', value)}
              trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
              thumbColor={phoneSettings.onlyCharging ? ACCENT : '#ffffff'}
            />
          </View>
          {phoneSettings.lend && lendingNote
            ? <Text style={[styles.sectionNote, isDark ? darkStyles.muted : null]}>{lendingNote}</Text>
            : null}
        </SettingsSection>
      )}

      {enabled && status?.ok && (
        <SettingsSection title={t('Strangers\' devices')}>
          {/* Folded away as on the desktop: opened only by who looks for it. */}
          <Pressable
            accessibilityRole='button'
            accessibilityState={{ expanded: publicOpen }}
            style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
            onPress={() => setPublicOpen((open) => !open)}
          >
            <GlobeIcon width={20} height={20} color={isDark ? '#8fc1ff' : ACCENT} />
            <View style={styles.rowCopy}>
              <Text style={[styles.rowTitle, { color: isDark ? BROWSER_PALETTES.dark.text : '#1f2a44' }]}>{t('Public mesh')}</Text>
              <Text style={[styles.rowDescription, isDark ? darkStyles.muted : null]}>
                {phoneSettings.publicUse || phoneSettings.publicServe ? t('On') : t('Off')}
              </Text>
            </View>
            <ChevronRightIcon
              width={16}
              height={16}
              color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'}
              style={publicOpen ? styles.chevronOpen : null}
            />
          </Pressable>
          {publicOpen && (
          <>
          <Text style={[styles.sectionNote, styles.warning]}>
            {t('Prompts you send to the public mesh are read by strangers\' devices.')}
          </Text>
          <View style={styles.switchRow}>
            <SettingCopy
              title={t('Use public devices when mine can\'t')}
              description={t('Only when no device of yours can answer.')}
            />
            <Switch
              accessibilityLabel={t('Use public devices when mine can\'t')}
              value={phoneSettings.publicUse}
              onValueChange={(value) => void changeSetting('publicUse', value)}
              trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
              thumbColor={phoneSettings.publicUse ? ACCENT : '#ffffff'}
            />
          </View>
          {local?.engine
            ? (
              <View style={[styles.switchRow, styles.rowDivider, isDark ? darkStyles.rowDivider : null]}>
                <SettingCopy
                  title={t('Run requests for others')}
                  description={t('Strangers\' requests run on this phone, with its models, only while it lends to your devices.')}
                />
                <Switch
                  accessibilityLabel={t('Run requests for others')}
                  value={phoneSettings.publicServe}
                  onValueChange={(value) => void changeSetting('publicServe', value)}
                  trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
                  thumbColor={phoneSettings.publicServe ? ACCENT : '#ffffff'}
                />
              </View>
              )
            : null}
          </>
          )}
        </SettingsSection>
      )}

      {enabled && (
        <SettingsSection title={t('Memory')}>
          <View style={styles.switchRow}>
            <SettingCopy
              title={t('Remember prompts and answers')}
              description={t('AI Chat and P2PMD keep them on this phone, locked, and use the newest as context. AI Chat lists your past chats while it is on.')}
            />
            <Switch
              accessibilityLabel={t('Remember prompts and answers')}
              value={phoneSettings.memory}
              onValueChange={(value) => void changeSetting('memory', value)}
              trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
              thumbColor={phoneSettings.memory ? ACCENT : '#ffffff'}
            />
          </View>
          <AIRow
            danger
            divider
            icon={HistoryIcon}
            title={t('Clear AI memory')}
            onPress={confirmClearMemory}
          />
        </SettingsSection>
      )}

      <Text style={[styles.footer, isDark ? darkStyles.muted : null]}>
        {t('Prompts run on this phone or on the devices in your mesh.')}
      </Text>

      <Modal
        supportedOrientations={MODAL_ORIENTATIONS}
        animationType='slide'
        visible={scanning}
        onRequestClose={() => setScanning(false)}
      >
        {/* Its own root view on iOS: without a provider the overlay got no insets. */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <View style={styles.scanner}>
            {scanning && (
              <CameraView
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                style={StyleSheet.absoluteFillObject}
                onBarcodeScanned={({ data }) => {
                  if (scanHandledRef.current) return
                  scanHandledRef.current = true
                  setScanning(false)
                  void join(data)
                }}
              />
            )}
            <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={styles.scannerOverlay}>
              <Text style={styles.scannerHint}>{t('Point the camera at the code on the other device')}</Text>
              <Pressable accessibilityRole='button' style={styles.scannerClose} onPress={() => setScanning(false)}>
                <Text style={styles.scannerCloseText}>{t('Cancel')}</Text>
              </Pressable>
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </Modal>
    </View>
  )
}

function AIRow ({
  icon: Icon,
  title,
  description,
  detail,
  accent = false,
  danger = false,
  chevron = false,
  divider = false,
  busy = false,
  online = false,
  muted = false,
  onPress
}: {
  icon: ComponentType<SvgProps>
  title: string
  description?: string
  // A second line under the description, for what a device runs.
  detail?: string
  accent?: boolean
  danger?: boolean
  chevron?: boolean
  divider?: boolean
  busy?: boolean
  // A green dot before the description, for a device that is connected.
  online?: boolean
  // Greyed, for a device that is offline.
  muted?: boolean
  onPress?: () => void
}) {
  const isDark = useSettingsDarkMode()
  const titleColor = danger ? DANGER : accent ? (isDark ? '#8fc1ff' : ACCENT) : muted ? (isDark ? '#9aa3b2' : '#6b7280') : isDark ? BROWSER_PALETTES.dark.text : '#1f2a44'
  const iconColor = danger ? DANGER : isDark ? '#8fc1ff' : ACCENT

  const content = (
    <>
      <Icon width={20} height={20} color={iconColor} />
      <View style={styles.rowCopy}>
        <Text style={[styles.rowTitle, { color: titleColor }]}>{title}</Text>
        {description
          ? (
            <View style={styles.rowDescriptionLine}>
              {online ? <View style={styles.onlineDot} /> : null}
              <Text style={[styles.rowDescription, isDark ? darkStyles.muted : null]}>{description}</Text>
            </View>
            )
          : null}
        {detail ? <Text style={[styles.rowDescription, isDark ? darkStyles.muted : null]}>{detail}</Text> : null}
      </View>
      {busy ? <ActivityIndicator size='small' /> : null}
      {chevron && !busy
        ? <ChevronRightIcon width={16} height={16} color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'} />
        : null}
    </>
  )

  const rowStyle = [styles.row, divider ? styles.rowDivider : null, divider && isDark ? darkStyles.rowDivider : null]
  if (!onPress) return <View style={rowStyle}>{content}</View>

  return (
    <Pressable
      accessibilityLabel={description ? t('{title}. {description}', { title, description }) : title}
      accessibilityRole='button'
      disabled={busy}
      style={({ pressed }) => [...rowStyle, pressed ? styles.pressed : null]}
      onPress={onPress}
    >
      {content}
    </Pressable>
  )
}

function Banner ({ kind, text, onDismiss }: { kind: 'error' | 'success', text: string, onDismiss?: () => void }) {
  return (
    <Pressable
      accessibilityRole={onDismiss ? 'button' : undefined}
      disabled={!onDismiss}
      style={[styles.banner, kind === 'error' ? styles.bannerError : styles.bannerSuccess]}
      onPress={onDismiss}
    >
      <Text style={kind === 'error' ? styles.bannerErrorText : styles.bannerSuccessText}>{text}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  page: {
    backgroundColor: '#f5f8fc',
    flexGrow: 1,
    paddingBottom: 32
  },
  switchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    padding: 16
  },
  joinBlock: {
    gap: 14,
    padding: 16
  },
  joining: {
    marginTop: 4
  },
  sectionNote: {
    color: '#687086',
    fontSize: 12,
    lineHeight: 17,
    paddingBottom: 12,
    paddingHorizontal: 20,
    paddingTop: 4
  },
  warning: {
    color: '#9a5b00',
    paddingTop: 12
  },
  errorText: {
    color: DANGER
  },
  progressTrack: {
    backgroundColor: '#e1e7f0',
    borderRadius: 3,
    height: 6,
    marginTop: 6,
    overflow: 'hidden'
  },
  progressBar: {
    backgroundColor: ACCENT,
    height: 6
  },
  smallButton: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#d5deeb',
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 36,
    paddingHorizontal: 14
  },
  smallButtonText: {
    color: '#1f2a44',
    fontSize: 14,
    fontWeight: '700'
  },
  smallButtonPrimary: {
    alignItems: 'center',
    backgroundColor: ACCENT,
    borderRadius: 10,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    minHeight: 36,
    paddingHorizontal: 14
  },
  smallButtonPrimaryText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '800'
  },
  footer: {
    color: '#687086',
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 20,
    paddingTop: 16,
    textAlign: 'center'
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 14,
    minHeight: 56,
    paddingHorizontal: 20,
    paddingVertical: 12
  },
  rowDivider: {
    borderTopColor: '#e1e7f0',
    borderTopWidth: 1
  },
  rowCopy: {
    flex: 1,
    gap: 3
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '700'
  },
  rowDescription: {
    color: '#687086',
    flexShrink: 1,
    fontSize: 12,
    lineHeight: 17
  },
  chevronOpen: {
    transform: [{ rotate: '90deg' }]
  },
  rowDescriptionLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6
  },
  onlineDot: {
    backgroundColor: '#2fb36d',
    borderRadius: 4,
    height: 8,
    width: 8
  },
  pressed: {
    opacity: 0.7
  },
  disabled: {
    opacity: 0.45
  },
  banner: {
    borderRadius: 12,
    marginHorizontal: 16,
    marginTop: 14,
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  bannerError: {
    backgroundColor: '#fde8ec'
  },
  bannerSuccess: {
    backgroundColor: '#e3f5ea'
  },
  bannerErrorText: {
    color: '#8f2740',
    fontSize: 13,
    lineHeight: 18
  },
  bannerSuccessText: {
    color: '#1d6b3f',
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10
  },
  primaryButton: {
    alignItems: 'center',
    backgroundColor: ACCENT,
    borderRadius: 12,
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: 16
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '800'
  },
  secondaryButton: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#d5deeb',
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: 16
  },
  secondaryButtonText: {
    color: '#1f2a44',
    fontSize: 15,
    fontWeight: '700'
  },
  scanner: {
    backgroundColor: '#000000',
    flex: 1
  },
  scannerOverlay: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'space-between',
    padding: 24
  },
  scannerHint: {
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderRadius: 10,
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    overflow: 'hidden',
    paddingHorizontal: 14,
    paddingVertical: 10,
    textAlign: 'center'
  },
  scannerClose: {
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    borderRadius: 24,
    paddingHorizontal: 28,
    paddingVertical: 12
  },
  scannerCloseText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700'
  }
})

const darkStyles = StyleSheet.create({
  page: {
    backgroundColor: BROWSER_PALETTES.dark.shell
  },
  text: {
    color: BROWSER_PALETTES.dark.text
  },
  muted: {
    color: BROWSER_PALETTES.dark.mutedText
  },
  rowDivider: {
    borderTopColor: BROWSER_PALETTES.dark.border
  },
  progressTrack: {
    backgroundColor: BROWSER_PALETTES.dark.border
  },
  secondaryButton: {
    backgroundColor: BROWSER_PALETTES.dark.surface,
    borderColor: BROWSER_PALETTES.dark.border
  }
})
