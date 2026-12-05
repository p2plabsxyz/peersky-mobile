import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import Constants from 'expo-constants'
import * as DocumentPicker from 'expo-document-picker'
import * as Sharing from 'expo-sharing'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { File, Paths } from 'expo-file-system'
import { type ComponentType, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Clipboard,
  KeyboardAvoidingView,
  Modal,
  NativeModules,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import type { SvgProps } from 'react-native-svg'
import {
  RPC_BACKUP_CREATE,
  RPC_BACKUP_ESTIMATE,
  RPC_BACKUP_INSPECT,
  RPC_BACKUP_RESTORE_FILE,
  RPC_DEVICE_SYNC_FORGET,
  RPC_DEVICE_SYNC_STATUS,
  RPC_HYPER_OFFLINE_RESUME_ALL,
  RPC_IDENTITY_CONFIRM_RESTORE,
  RPC_IDENTITY_DISCARD_RESTORE,
  RPC_IDENTITY_GET_KEY,
  RPC_IDENTITY_REMOVE,
  RPC_IDENTITY_RESTORE_FROM_HYPER,
  RPC_IDENTITY_SEND,
  RPC_IDENTITY_SEND_STATUS,
  RPC_IDENTITY_SEND_STOP
} from '../../backend/rpc/commands.mjs'
import { downloadedAIModelBytes } from '../ai/ai-setting'
import { BROWSER_PALETTES } from '../browser-appearance.mjs'
import { removeAllWebsiteData } from '../browser-data.mjs'
import { tapFeedback } from '../haptics'
import { t, tp } from '../i18n/i18n.mjs'
import { describeLinkedDevice, labelLinkedDevices, sortLinkedDevices } from '../linked-devices.mjs'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { isTablet } from '../tablet'
import { QrCodeView } from './QrCodeView'
import { SettingsSection, useSettingsDarkMode } from './SettingsUI'
import { classifyLinkDeviceCode, createMobilePairingCode } from './identity-pairing.mjs'
import {
  checkNewPassphrase,
  createBackupFileName,
  describeBackupContents,
  describeBackupOrigin,
  describePairingCodeLife,
  describeProgress,
  describeSendLinkLife,
  describeSendProgress,
  formatBackupSize,
  MIN_BACKUP_PASSPHRASE_LENGTH,
  removedAIModelsNote,
  toBareFsPath
} from './link-device-state.mjs'
import { type LinkDeviceProgress, subscribeLinkDeviceProgress } from './link-device-progress'
import { emitP2pmdNotesShared } from './p2pmd-shared-notes'
import { clearChatFileCopies } from '../peerchat/media-save'
import { bumpSavedHyperdriveViewerEpoch } from './useBrowserPreferences'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import DisplayIcon from '../../assets/icons/bootstrap/display.svg'
import DownloadIcon from '../../assets/icons/bootstrap/download.svg'
import LinkIcon from '../../assets/icons/bootstrap/link-45deg.svg'
import PhoneIcon from '../../assets/icons/bootstrap/phone.svg'
import QrScanIcon from '../../assets/icons/bootstrap/qr-code-scan.svg'
import TrashIcon from '../../assets/icons/bootstrap/trash.svg'
import UploadIcon from '../../assets/icons/bootstrap/arrow-bar-up.svg'

type RpcResult = {
  ok: boolean
  error?: string
  code?: string
  [key: string]: any
}

type CallRpc = (command: number, data?: object) => Promise<RpcResult>

export type LinkDeviceProps = {
  // Bumped when a linked device comes or goes.
  deviceSyncRevision?: number
  onCallRpc: (command: number, data?: object) => Promise<any>
  // Swaps the app for a screen asking for a restart. Called before a restore
  // or a removal lands, not after, see replaceData below. What it hands back
  // is called once it has landed.
  onRestartRequired: () => () => void
  onOpenUrl: (url: string) => void
}

type LinkedDevice = {
  id: string
  type: 'phone' | 'desktop'
  online: boolean
  firstSeen: number
  lastSeen: number
  // False for a device linked without private files: none go either way.
  files?: boolean
}

type PickedBackup = {
  uri: string
  path: string
  name: string
  needsPassphrase: boolean
  origin: string
  contents: string
  size: string
}

const PEERSKY_WEBSITE_URL = 'https://peersky.p2plabs.xyz'
const PEERSKY_VERSION = Constants.expoConfig?.version || ''
const ACCENT = '#1f6fd1'
const DANGER = '#c62f45'
const DONE = '#1f9d55'

// Link Device, laid out the way a sync screen in any browser is: this device,
// one way to sync with another, a backup for when this phone is gone, and the
// desktop app. Everything else stays out of the way.
export function LinkDeviceSettings ({ deviceSyncRevision = 0, onCallRpc, onRestartRequired, onOpenUrl }: LinkDeviceProps) {
  const isDark = useSettingsDarkMode()
  // An iPad or an Android tablet says this device where a phone says this phone.
  const tablet = isTablet()
  const [syncVisible, setSyncVisible] = useState(false)
  const [backupVisible, setBackupVisible] = useState(false)
  const [restoreFile, setRestoreFile] = useState<PickedBackup | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isPicking, setIsPicking] = useState(false)

  // The parent builds a new onCallRpc on every render. Keying effects on it
  // re-ran them on every render, so it is read through a ref instead.
  const onCallRpcRef = useRef(onCallRpc)
  onCallRpcRef.current = onCallRpc
  const call = useCallback<CallRpc>((command, data = {}) => onCallRpcRef.current(command, data), [])

  // This person's other devices: met under the private files key, so only the
  // devices that can open this phone's private files are ever listed.
  const [linkedDevices, setLinkedDevices] = useState<LinkedDevice[]>([])
  const [isLinked, setIsLinked] = useState(false)
  const [devicesLoaded, setDevicesLoaded] = useState(false)
  useEffect(() => {
    let cancelled = false
    void call(RPC_DEVICE_SYNC_STATUS).then((response) => {
      if (cancelled || !response?.ok) return
      setLinkedDevices(Array.isArray(response.devices) ? response.devices : [])
      setIsLinked(response.linked === true)
      setDevicesLoaded(true)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [call, deviceSyncRevision])
  // "Seen 5 min ago" moves on while the page is open.
  const [, setClock] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setClock((value) => value + 1), 60000)
    return () => clearInterval(timer)
  }, [])
  const deviceLabels = labelLinkedDevices(linkedDevices)

  function showLinkedDevice (device: LinkedDevice) {
    const label = deviceLabels.get(device.id) || t('Device')
    Alert.alert(
      label,
      device.files === false
        ? t('{device}. Linked without private files, so none are shared between the two.', { device: describeLinkedDevice(device) })
        : t('{device}. Its private files show in Hyperdrive here, and this phone\'s show there.', { device: describeLinkedDevice(device) }),
      [
        { text: t('OK'), style: 'cancel' },
        {
          text: t('Remove from list'),
          style: 'destructive',
          onPress: () => {
            void call(RPC_DEVICE_SYNC_FORGET, { id: device.id }).then(() => {
              setLinkedDevices((current) => current.filter((entry) => entry.id !== device.id))
            }).catch(() => {})
          }
        }
      ]
    )
  }

  // Everything that replaces or deletes data goes through here. The restart
  // screen replaces the app first, because the screens on show hold the old
  // data and PeerChat writes what it holds as it closes, over restored files.
  // It stays up until a relaunch: iOS cannot quit (exitApp is a no-op, and
  // exit() reads as a crash to Apple) and newer Android only backgrounds.
  const replaceData = useCallback(async (command: number, data: object, failureTitle: string) => {
    // The sheet goes first. On iOS a sheet still up when the screens under it
    // are swapped for the restart screen can stay stuck over it.
    setSyncVisible(false)
    setBackupVisible(false)
    await new Promise((resolve) => setTimeout(resolve, 450))
    // It says to close PeerSky only once this is done: closed while the
    // stores were still closing, a restore was thrown away on the next start.
    const ready = onRestartRequired()
    await new Promise((resolve) => setTimeout(resolve, 300))
    // The chats the copies came from are going.
    clearChatFileCopies()
    try {
      const response = await call(command, data)
      if (!response.ok) throw new Error(response.error || t('It did not go through'))
      // Websites keep their cookies and storage outside PeerSky's own files,
      // and without this whoever had the phone stayed signed in everywhere.
      try {
        await removeAllWebsiteData(NativeModules.PeerSkyBrowserData)
      } catch {}
      // A restore brings its own preferences, with the Hyperdrive viewer's
      // epoch from wherever they were saved. It moves on from there, so the
      // viewer empties what it kept for the data that was replaced.
      if (command === RPC_IDENTITY_CONFIRM_RESTORE) bumpSavedHyperdriveViewerEpoch()
      ready()
      if (Platform.OS === 'android') BackHandler.exitApp()
    } catch (replaceError) {
      ready()
      Alert.alert(
        failureTitle,
        t('{error}\n\nNothing on this phone was changed. Close PeerSky and open it again.', { error: errorMessage(replaceError) }),
        [{ text: t('OK') }]
      )
    }
  }, [call, onRestartRequired])

  const commitRestore = useCallback((restoreId: string) => {
    void replaceData(RPC_IDENTITY_CONFIRM_RESTORE, { restoreId }, t('The restore did not go through'))
  }, [replaceData])

  async function pickBackupFile () {
    if (isPicking) return
    setError(null)
    setIsPicking(true)
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false
      })
      if (result.canceled || !result.assets?.[0]) return

      const asset = result.assets[0]
      const path = toBareFsPath(asset.uri)
      const info = await call(RPC_BACKUP_INSPECT, { path })
      if (!info.ok) {
        deleteCachedFile(asset.uri)
        setError(info.error || t('That file is not a PeerSky backup.'))
        return
      }

      setRestoreFile({
        uri: asset.uri,
        path,
        name: asset.name || t('Backup'),
        needsPassphrase: info.needsPassphrase !== false,
        origin: describeBackupOrigin({ createdAt: info.createdAt, platform: info.platform, tablet: info.tablet === true }),
        contents: describeBackupContents(info.contents),
        size: formatBackupSize(info.sizeBytes)
      })
      setBackupVisible(true)
    } catch (pickError) {
      setError(errorMessage(pickError))
    } finally {
      setIsPicking(false)
    }
  }

  // The other half of moving to a new phone. Two phones with the same
  // profile write the same chats and split them, so the old one lets go.
  function removeData () {
    // The AI models downloaded here go too, and can take gigabytes.
    const models = removedAIModelsNote(downloadedAIModelBytes())
    Alert.alert(
      tablet ? t('Remove your data from this device?') : t('Remove your data from this phone?'),
      [
        tablet
          ? t('This deletes everything PeerSky keeps here: tabs, bookmarks, history, settings, chats, notes and files. Anything that is only on this device is gone for good. Save a backup first if you need one.')
          : t('This deletes everything PeerSky keeps here: tabs, bookmarks, history, settings, chats, notes and files. Anything that is only on this phone is gone for good. Save a backup first if you need one.'),
        models
      ].filter(Boolean).join('\n\n'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Remove'),
          style: 'destructive',
          onPress: () => {
            void replaceData(RPC_IDENTITY_REMOVE, {}, t('Your data was not removed'))
          }
        }
      ]
    )
  }

  return (
    <View style={[styles.page, isDark ? darkStyles.page : null]}>
      <View style={styles.hero}>
        <View style={styles.heroIcons}>
          <View style={[styles.heroIcon, isDark ? darkStyles.heroIcon : null]}>
            <PhoneIcon width={26} height={26} color={isDark ? '#8fc1ff' : ACCENT} />
          </View>
          <LinkIcon width={22} height={22} color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'} />
          <View style={[styles.heroIcon, isDark ? darkStyles.heroIcon : null]}>
            <DisplayIcon width={26} height={26} color={isDark ? '#8fc1ff' : ACCENT} />
          </View>
        </View>
        <Text style={[styles.heroTitle, isDark ? darkStyles.text : null]}>{t('Your data, on your devices')}</Text>
        <Text style={[styles.heroBody, isDark ? darkStyles.muted : null]}>
          {t('Move your tabs, bookmarks, chats and files to another device, or keep a backup. It goes straight across, end-to-end encrypted, with no server in between.')}
        </Text>
      </View>

      {error && <Banner kind='error' text={error} onDismiss={() => setError(null)} />}

      <SettingsSection title={t('My devices')}>
        <LinkRow
          icon={PhoneIcon}
          title={Platform.OS === 'ios' ? (Platform.isPad ? 'iPad' : 'iPhone') : tablet ? t('Android tablet') : t('Android phone')}
          trailing={t('This device')}
        />
        {sortLinkedDevices(linkedDevices).map((device: LinkedDevice) => (
          <LinkRow
            key={device.id}
            divider
            icon={device.type === 'phone' ? PhoneIcon : DisplayIcon}
            title={deviceLabels.get(device.id) || t('Device')}
            description={describeLinkedDevice(device)}
            online={device.online}
            onPress={() => showLinkedDevice(device)}
          />
        ))}
        {devicesLoaded && isLinked && linkedDevices.length === 0 && (
          <LinkRow
            divider
            icon={DisplayIcon}
            title={t('No other device yet')}
            description={t('Your desktop shows here once the latest PeerSky is open on it and both are online.')}
          />
        )}
        <LinkRow
          accent
          divider
          icon={QrScanIcon}
          title={t('Sync with another device')}
          onPress={() => setSyncVisible(true)}
        />
      </SettingsSection>

      <SettingsSection title={t('Backup')}>
        <LinkRow
          chevron
          icon={DownloadIcon}
          title={t('Save a backup file')}
          description={tablet
            ? t('For when this device is lost or broken. Keep it somewhere that is not this device.')
            : t('For when this phone is lost or broken. Keep it somewhere that is not this phone.')}
          onPress={() => {
            setRestoreFile(null)
            setBackupVisible(true)
          }}
        />
        <LinkRow
          chevron
          divider
          busy={isPicking}
          icon={UploadIcon}
          title={t('Restore from a backup file')}
          description={tablet ? t('Bring a backup back, here or on a new device.') : t('Bring a backup back, here or on a new phone.')}
          onPress={() => void pickBackupFile()}
        />
      </SettingsSection>

      <SettingsSection title={t('Download')}>
        <LinkRow
          chevron
          icon={DisplayIcon}
          title={t('Get the desktop browser')}
          description={t('PeerSky for Mac, Windows and Linux.')}
          onPress={() => onOpenUrl(PEERSKY_WEBSITE_URL)}
        />
      </SettingsSection>

      <SettingsSection title={tablet ? t('This device') : t('This phone')}>
        <LinkRow
          danger
          icon={TrashIcon}
          title={tablet ? t('Remove my data from this device') : t('Remove my data from this phone')}
          description={tablet ? t('When you link to a new device or give this one away.') : t('When you link to a new phone or give this one away.')}
          onPress={removeData}
        />
      </SettingsSection>

      <Text style={[styles.footer, isDark ? darkStyles.muted : null]}>
        {t('Nothing goes through a server. Your devices talk to each other directly, and only they can open what they send.')}
      </Text>

      <SyncSheet
        call={call}
        visible={syncVisible}
        onClose={() => setSyncVisible(false)}
        onConfirmRestore={commitRestore}
      />
      <BackupSheet
        call={call}
        restoreFile={restoreFile}
        visible={backupVisible}
        onClose={() => {
          setBackupVisible(false)
          if (restoreFile) deleteCachedFile(restoreFile.uri)
          setRestoreFile(null)
        }}
        onConfirmRestore={commitRestore}
      />
    </View>
  )
}

// While a transfer goes out, or one is packed or comes in, the screen stays
// on. iOS stops PeerSky sending once the phone locks, and the desktop then sat
// on Connecting with nothing coming.
const LINK_DEVICE_KEEP_AWAKE = 'peersky-link-device'

// A transfer this phone is sending, as the sheet shows it.
type OutgoingSend = {
  url: string
  code: string
  toDesktop: boolean
  expiresAt: number
  // How much of it the other device has taken, 0 to 1.
  sent: number
}

function readOutgoingSend (response: RpcResult): OutgoingSend | null {
  const sending = response?.ok ? response.sending : null
  if (!sending || typeof sending.url !== 'string') return null
  return {
    url: sending.url,
    code: String(sending.verificationCode || ''),
    toDesktop: sending.deviceType === 'desktop',
    expiresAt: Number(sending.expiresAt) || 0,
    sent: Number(sending.sent) || 0
  }
}

// One sheet for both directions, the way sync works in other browsers: show
// your code, or scan theirs. What the camera sees decides what happens: a
// pairing code means send this phone there, a transfer code means bring it
// here. Each tab only takes its own kind, so the wrong one is explained.
function SyncSheet ({
  call,
  visible,
  onClose,
  onConfirmRestore
}: {
  call: CallRpc
  visible: boolean
  onClose: () => void
  onConfirmRestore: (restoreId: string) => void
}) {
  const isDark = useSettingsDarkMode()
  const [direction, setDirection] = useState<'receive' | 'send'>('receive')
  const [pairingCode, setPairingCode] = useState('')
  const [pairingNonce, setPairingNonce] = useState('')
  const [pairingExpiresAt, setPairingExpiresAt] = useState(0)
  const [pairingRenewed, setPairingRenewed] = useState(false)
  const [clock, setClock] = useState(() => Date.now())
  const [busy, setBusy] = useState<string | null>(null)
  const [progress, setProgress] = useState<LinkDeviceProgress | null>(null)
  const [sending, setSending] = useState<OutgoingSend | null>(null)
  const [sendEnded, setSendEnded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A code or link that is not one, said right above Scan code and Paste code.
  const [codeError, setCodeError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)
  const [scanning, setScanning] = useState(false)
  // Receive here moves to its second step once the person copies the code or
  // goes to scan or paste what the other device shows: this phone cannot see
  // the other device take its code. It stays there while that code works.
  const [receiveScan, setReceiveScan] = useState(false)
  // The first step, done, opened again to show the code.
  const [codeShownAgain, setCodeShownAgain] = useState(false)
  // The code check on screen for something that came in, and a send waiting
  // for its yes.
  const [checking, setChecking] = useState<string | null>(null)
  const [sendAsked, setSendAsked] = useState(false)
  const scanHandledRef = useRef(false)
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const [permission, requestPermission] = useCameraPermissions()

  useEffect(() => subscribeLinkDeviceProgress(setProgress), [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    setDirection('receive')
    setSending(null)
    setSendEnded(false)
    setError(null)
    setCodeError(null)
    setCopied(false)
    setReceiveScan(false)
    setCodeShownAgain(false)
    setChecking(null)
    setSendAsked(false)
    setPairingCode('')
    setPairingNonce('')
    setPairingExpiresAt(0)
    setPairingRenewed(false)

    // A transfer this phone is still sending shows again, with the same link
    // and code, until it runs out or is stopped. Closing the sheet used to
    // stop it, and a desktop given the link then had nothing to download.
    void call(RPC_IDENTITY_SEND_STATUS).then((response) => {
      const current = readOutgoingSend(response)
      if (cancelled || !current) return
      setDirection('send')
      setSending(current)
      setClock(Date.now())
    }).catch(() => {})

    void (async () => {
      try {
        const response = await call(RPC_IDENTITY_GET_KEY)
        if (cancelled) return
        if (!response.ok) throw new Error(response.error || t('Unable to load this phone\'s code'))
        setPairingCode(createMobilePairingCode(response.encryptionPublicKey, response.nonce))
        setPairingNonce(String(response.nonce || ''))
        setPairingExpiresAt(Number(response.expiresAt) || 0)
        // The code was given to the other device before, and still works.
        if (response.taken === true) setReceiveScan(true)
        setClock(Date.now())
      } catch (loadError) {
        if (!cancelled) setError(errorMessage(loadError))
      }
    })()

    return () => {
      cancelled = true
    }
  }, [call, visible])

  // The code works for 15 minutes from when this phone first showed it, so the
  // sheet says how long is left. When it runs out the phone makes a new one
  // and says so: a desktop still holding the old code would build a transfer
  // this phone then refuses.
  useEffect(() => {
    if (!visible || direction !== 'receive' || sending || busy || !pairingExpiresAt) return
    let cancelled = false
    let renewing = false
    const tick = () => {
      const now = Date.now()
      setClock(now)
      if (now < pairingExpiresAt || renewing) return
      renewing = true
      call(RPC_IDENTITY_GET_KEY)
        .then((response) => {
          if (cancelled) return
          if (!response.ok) {
            renewing = false
            return
          }
          setPairingCode(createMobilePairingCode(response.encryptionPublicKey, response.nonce))
          setPairingNonce(String(response.nonce || ''))
          setPairingExpiresAt(Number(response.expiresAt) || 0)
          setPairingRenewed(true)
          setCopied(false)
          // The new code shows under the first step again, for the other
          // device to take.
          setReceiveScan(false)
          setCodeShownAgain(false)
        })
        .catch(() => { renewing = false })
    }
    tick()
    const timer = setInterval(tick, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [busy, call, direction, pairingExpiresAt, sending, visible])

  // While a transfer is out, how much the other device has taken and how
  // long the link has left, and back to the start once it is over. Asked even
  // with the sheet closed, so the screen is let go once the other device has
  // it.
  useEffect(() => {
    if (!sending) return
    let cancelled = false
    const tick = () => {
      setClock(Date.now())
      call(RPC_IDENTITY_SEND_STATUS).then((response) => {
        if (cancelled) return
        const current = readOutgoingSend(response)
        if (!current) {
          setSending(null)
          setSendEnded(true)
          return
        }
        setSending((previous) => previous && previous.url === current.url && previous.sent === current.sent ? previous : current)
      }).catch(() => {})
    }
    const timer = setInterval(tick, 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [call, sending, visible])

  const sendingUrl = sending?.url || ''
  const sendDone = (sending?.sent ?? 0) >= 1
  const sendExpiresAt = sending?.expiresAt ?? 0
  useEffect(() => {
    const out = sendingUrl !== '' && !sendDone
    if (!out && !busy) return
    void activateKeepAwakeAsync(LINK_DEVICE_KEEP_AWAKE).catch(() => {})
    // A transfer runs out by itself, and the screen is let go then too.
    const timer = out && !busy && sendExpiresAt > 0
      ? setTimeout(() => { void deactivateKeepAwake(LINK_DEVICE_KEEP_AWAKE).catch(() => {}) }, Math.max(0, sendExpiresAt - Date.now()) + 60 * 1000)
      : null
    return () => {
      if (timer) clearTimeout(timer)
      void deactivateKeepAwake(LINK_DEVICE_KEEP_AWAKE).catch(() => {})
    }
  }, [busy, sendDone, sendExpiresAt, sendingUrl])

  // Closing leaves a transfer going, so the other device can still download
  // it. Stop sending is what takes it down.
  function close () {
    onClose()
  }

  function stopSending () {
    void call(RPC_IDENTITY_SEND_STOP).catch(() => {})
    tapFeedback()
    setSending(null)
  }

  // Once the other device has it all, nothing more goes from here.
  function finishSending () {
    stopSending()
    close()
  }

  // The code went to the other device: its step is done, and stays done
  // while the code works, the sheet closed or PeerSky restarted.
  function codeTaken () {
    setReceiveScan(true)
    if (pairingNonce) void call(RPC_IDENTITY_GET_KEY, { taken: pairingNonce }).catch(() => {})
  }

  // Going to scan or paste the other device's link means this phone's code
  // was taken. iOS asks first, before the camera or a paste, and the screen
  // under its question does not change while it asks: the list showed step 1
  // as the step to do now behind it. So it moves on, and draws, first.
  async function toReceiveStepTwo () {
    if (direction !== 'receive' || receiveScan) return
    codeTaken()
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  }

  async function openScanner () {
    setError(null)
    setCodeError(null)
    await toReceiveStepTwo()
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
    setCodeError(null)
    await toReceiveStepTwo()
    try {
      await handleCode(await Clipboard.getString())
    } catch (pasteError) {
      setError(errorMessage(pasteError))
    }
  }

  async function handleCode (text: string) {
    const result = classifyLinkDeviceCode(text) as {
      kind: string
      error?: string
      url?: string
      code?: string
      deviceType?: string
      encryptionPublicKey?: string
    }
    if (result.kind === 'empty') {
      setError(t('There is no code on the clipboard.'))
      return
    }
    if (result.kind === 'invalid') {
      setCodeError(result.error || t('This code is not valid.'))
      return
    }
    // A code meant for the other way: a pairing code on Receive here is the
    // other device's code for receiving, and a transfer on Send from here is
    // something to receive. Asked first, and switched only on a yes.
    if (result.kind === 'pairing' && result.code) {
      // This phone's own code, pasted back, is for the other device.
      if (pairingCode && result.encryptionPublicKey === (classifyLinkDeviceCode(pairingCode) as { encryptionPublicKey?: string }).encryptionPublicKey) {
        setCodeError(t('That is your own code'))
        return
      }
      const code = result.code
      const toDesktop = result.deviceType === 'desktop'
      if (direction === 'receive') {
        askSwitch('send', () => confirmSend(code, toDesktop), toDesktop)
        return
      }
      confirmSend(code, toDesktop)
      return
    }
    if (result.kind === 'transfer' && result.url) {
      const url = result.url
      if (direction === 'send') {
        askSwitch('receive', () => {
          codeTaken()
          void receive(url)
        })
        return
      }
      await receive(url)
    }
  }

  // A desktop's code on Receive here is the one way round that brings
  // nothing back: the desktop takes this phone's pages and bookmarks, and its
  // own chats and files reach a phone only when the desktop sends. So that
  // is said before switching.
  function askSwitch (to: 'receive' | 'send', then: () => void, toDesktop = false) {
    Alert.alert(
      to === 'send' ? t('Looks like you want to send from this device') : t('Looks like you want to receive on this device'),
      to === 'send'
        ? toDesktop
          ? t('That is the desktop\'s code for receiving. Switch to Send from here to send it this phone\'s open pages and bookmarks? To get your chats and files from the desktop on this phone, choose Send from here on the desktop and scan this phone\'s code instead.')
          : t('That is the other device\'s code for receiving. Switch to Send from here to send to it?')
        : t('That code is something the other device is sending. Switch to Receive here to get it?'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Switch'),
          onPress: () => {
            setDirection(to)
            setError(null)
            then()
          }
        }
      ]
    )
  }

  async function receive (url: string) {
    setError(null)
    setProgress(null)
    setBusy(t('Getting your data'))
    try {
      const response = await call(RPC_IDENTITY_RESTORE_FROM_HYPER, { hyperUrl: url })
      if (!response.ok) throw new Error(response.error || t('The transfer did not come through.'))
      if (!visibleRef.current) {
        void call(RPC_IDENTITY_DISCARD_RESTORE, { restoreId: response.restoreId }).catch(() => {})
        return
      }
      setBusy(null)
      confirmRestore(response)
    } catch (receiveError) {
      setBusy(null)
      setError(errorMessage(receiveError))
    }
  }

  function confirmRestore (response: RpcResult) {
    const what = describeBackupContents(response.contents)
    const fromDesktop = response.source === 'desktop'
    // The code the other device shows comes first, above what happens next.
    const code = response.sas
    setChecking(String(code || ''))
    Alert.alert(
      t('Does the other device show this code?'),
      fromDesktop
        ? what
          ? t('{code}\n\n{what} from the desktop will be added to this phone. PeerSky restarts to finish.', { code, what })
          : t('{code}\n\nYour data from the desktop will be added to this phone. PeerSky restarts to finish.', { code })
        : what
          ? t('{code}\n\n{what} from the other phone will replace what is on this one. PeerSky restarts to finish.', { code, what })
          : t('{code}\n\nEverything from the other phone will replace what is on this one. PeerSky restarts to finish.', { code }),
      [
        {
          text: t('Cancel'),
          style: 'cancel',
          onPress: () => {
            setChecking(null)
            void call(RPC_IDENTITY_DISCARD_RESTORE, { restoreId: response.restoreId }).catch(() => {})
          }
        },
        {
          text: t('It matches'),
          style: fromDesktop ? 'default' : 'destructive',
          onPress: () => onConfirmRestore(response.restoreId)
        }
      ]
    )
  }

  function confirmSend (code: string, toDesktop: boolean) {
    const toDesktopMessage = [
      t('It gets the pages open on this phone and your bookmarks, added to its own, and can open your private files.'),
      // A desktop says in its code whether it takes PeerChat and P2PMD notes.
      /[?&]chat=1(&|$)/.test(code) ? t('PeerChat there takes your name and rooms.') : '',
      /[?&]notes=1(&|$)/.test(code) ? t('P2PMD there gets your recent notes.') : '',
      t('Nothing passes through a server.')
    ].filter(Boolean).join(' ')
    setSendAsked(true)
    Alert.alert(
      toDesktop ? t('Send to PeerSky Desktop?') : t('Send this phone to the other one?'),
      toDesktop
        ? toDesktopMessage
        : t('It gets everything on this phone: tabs, bookmarks, history, settings, chats, notes and files. Nothing passes through a server.'),
      [
        { text: t('Cancel'), style: 'cancel', onPress: () => setSendAsked(false) },
        { text: t('Send'), onPress: () => void send(code, toDesktop) }
      ]
    )
  }

  async function send (code: string, toDesktop: boolean) {
    setError(null)
    setProgress(null)
    setLinkCopied(false)
    setBusy(toDesktop ? t('Getting your tabs and bookmarks ready') : t('Packing up your data'))
    try {
      const response = await call(RPC_IDENTITY_SEND, {
        pairingCode: code,
        peerskyVersion: PEERSKY_VERSION,
        platform: Platform.OS
      })
      if (!response.ok) throw new Error(response.error || t('Could not send'))
      // Kept even if the sheet was closed while packing: it shows the next
      // time the sheet opens.
      if (toDesktop) emitP2pmdNotesShared(response.sharedNotes)
      if (visibleRef.current) tapFeedback()
      setSendEnded(false)
      setSending({
        url: response.url,
        code: response.verificationCode,
        toDesktop,
        expiresAt: Number(response.expiresAt) || 0,
        sent: 0
      })
    } catch (sendError) {
      setError(errorMessage(sendError))
    } finally {
      setBusy(null)
      setSendAsked(false)
      // Offline downloads stop while the stores are packed. Only the app knows
      // whether it is on Wi-Fi, so it is the one that starts them again.
      void call(RPC_HYPER_OFFLINE_RESUME_ALL).catch(() => {})
    }
  }

  // Copying the code is giving it to the other device: that step is done.
  function copyCode () {
    if (!pairingCode) return
    Clipboard.setString(pairingCode)
    tapFeedback()
    setCopied(true)
    codeTaken()
  }

  // A desktop scans with its webcam, which is fiddly; pasting the link is the
  // usual way there, and on Apple devices the copy reaches the Mac by itself.
  function copyLink () {
    if (!sending) return
    Clipboard.setString(sending.url)
    tapFeedback()
    setLinkCopied(true)
  }

  // Each way is four steps, the same as on PeerSky Desktop: a step that is
  // done turns green with a check, the one to do now is marked and shows what
  // to do, and the rest wait.
  const midway = busy !== null || sending !== null || checking !== null || sendAsked
  const receiveStep = checking !== null ? 4 : busy !== null && direction === 'receive' ? 3 : receiveScan ? 2 : 1
  const sendStep = sending ? (sendDone ? 4 : 3) : busy !== null || sendAsked ? 2 : 1
  const wantsCode = direction === 'receive' ? receiveStep <= 2 : sendStep === 1
  const codeBox = sending
    ? (
      <View style={[styles.codeBox, isDark ? darkStyles.codeBox : null]}>
        <Text style={[styles.codeLabel, isDark ? darkStyles.muted : null]}>
          {sending.toDesktop ? t('Both screens show') : t('Both phones show')}
        </Text>
        <Text style={[styles.codeValue, isDark ? darkStyles.text : null]}>{sending.code}</Text>
      </View>
      )
    : null
  const movingNote = sending && !sending.toDesktop
    ? (
      <Text style={[styles.sheetNote, isDark ? darkStyles.muted : null]}>
        {t('Moving for good? Once the new phone has everything, remove your data from this one, so the two are not using the same chats.')}
      </Text>
      )
    : null

  return (
    <SheetFrame title={t('Sync with another device')} visible={visible} onClose={close} closeLabel={t('Close')}>
      {error && <Banner kind='error' text={error} onDismiss={() => setError(null)} />}

      <View style={styles.sheetBlock}>
        {!midway && (
          <Segmented
            options={[
              { id: 'receive', title: t('Receive here') },
              { id: 'send', title: t('Send from here') }
            ]}
            selected={direction}
            onSelect={(value) => {
              setDirection(value as 'receive' | 'send')
              setError(null)
              setCodeError(null)
            }}
          />
        )}

        {sendEnded && direction === 'send' && (
          <Text style={[styles.sheetNote, isDark ? darkStyles.muted : null]}>
            {t('The last link ran out, so it no longer works. Scan the other device\'s code again to send a new one.')}
          </Text>
        )}

        {direction === 'receive'
          ? (
            <Steps
              current={receiveStep}
              // The code stays while it works: its step, done, opens again to
              // copy it or show it to scan, until the other device's code is in.
              reopen={receiveStep === 2 ? { step: 1, open: codeShownAgain, onToggle: () => setCodeShownAgain((open) => !open) } : undefined}
              titles={[
                t('Scan this code with the other device'),
                t('Scan the code it shows back'),
                t('Get your data'),
                t('Check that both show the same code')
              ]}
              renderStep={(step) => {
                if (step === 1) {
                  return (
                    <>
                      <Text style={[styles.stepText, isDark ? darkStyles.text : null]}>
                        {t('On the phone that has your data, open Link Device and tap Sync with another device. On PeerSky Desktop, open Link Device in Settings and choose Send from here.')}
                      </Text>
                      <Text style={[styles.stepText, isDark ? darkStyles.text : null]}>{t('Scan this code with it, or paste it there.')}</Text>
                      {pairingCode
                        ? <QrCodeView value={pairingCode} size={200} />
                        : <ActivityIndicator style={styles.qrLoading} />}
                      <Pressable accessibilityRole='button' disabled={!pairingCode} hitSlop={8} onPress={copyCode}>
                        <Text style={styles.linkText}>{copied ? t('Code copied') : t('Copy code instead')}</Text>
                      </Pressable>
                      {pairingCode !== '' && pairingExpiresAt > 0 && (
                        <Text style={[styles.sheetNote, isDark ? darkStyles.muted : null]}>
                          {describePairingCodeLife(pairingExpiresAt - clock)}
                        </Text>
                      )}
                      {pairingRenewed && (
                        <Text style={[styles.sheetNote, isDark ? darkStyles.muted : null]}>
                          {t('The last code ran out, so this is a new one. If the other device has the old code, scan this one there instead.')}
                        </Text>
                      )}
                    </>
                  )
                }
                if (step === 2) {
                  return (
                    <Text style={[styles.stepText, isDark ? darkStyles.text : null]}>
                      {t('It then shows a code of its own. Scan that one here.')}
                    </Text>
                  )
                }
                if (step === 3) return <Working compact title={busy || t('Getting your data')} progress={progress} />
                return (
                  <>
                    <Text style={[styles.stepText, isDark ? darkStyles.text : null]}>{t('Does the other device show this code?')}</Text>
                    <View style={[styles.codeBox, isDark ? darkStyles.codeBox : null]}>
                      <Text style={[styles.codeValue, isDark ? darkStyles.text : null]}>{checking}</Text>
                    </View>
                  </>
                )
              }}
            />
            )
          : (
            <Steps
              current={sendStep}
              titles={[
                t('Scan the other device\'s code'),
                t('Send'),
                t('Let the other device scan this'),
                t('Check that both show the same code')
              ]}
              renderStep={(step) => {
                if (step === 1) {
                  return (
                    <>
                      <Text style={[styles.stepText, isDark ? darkStyles.text : null]}>
                        {t('On the other phone, open Link Device and tap Sync with another device. On PeerSky Desktop, open Link Device in Settings.')}
                      </Text>
                      <Text style={[styles.stepText, isDark ? darkStyles.text : null]}>
                        {t('Scan the code it shows. A phone gets everything on this one. The desktop gets your open pages, bookmarks, PeerChat rooms and recent notes.')}
                      </Text>
                    </>
                  )
                }
                if (step === 2) return busy ? <Working compact title={busy} progress={progress} /> : null
                if (!sending) return null
                if (step === 3) {
                  return (
                    <>
                      <Text style={[styles.sheetHeading, isDark ? darkStyles.text : null]}>
                        {sending.toDesktop ? t('Open this on the desktop') : t('Scan this on the other phone')}
                      </Text>
                      <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>
                        {sending.toDesktop
                          ? t('In PeerSky Desktop, under Receive here, paste this link or scan it.')
                          : t('In Sync with another device on the other phone, tap Scan code and point it here.')}
                      </Text>
                      <QrCodeView value={sending.url} size={220} />
                      <Pressable accessibilityRole='button' hitSlop={8} onPress={copyLink}>
                        <Text style={styles.linkText}>{linkCopied ? t('Link copied') : t('Copy link')}</Text>
                      </Pressable>
                      {codeBox}
                      {describeSendProgress(sending.sent, sending.toDesktop) !== '' && (
                        <Text style={[styles.sheetText, isDark ? darkStyles.text : null]}>
                          {describeSendProgress(sending.sent, sending.toDesktop)}
                        </Text>
                      )}
                      <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>
                        {sending.toDesktop
                          ? t('Keep PeerSky open on this phone until the desktop has it. The screen stays on meanwhile. You can close this; the link keeps working until it runs out or you stop it.')
                          : t('Keep PeerSky open on both phones until it finishes. The screen stays on meanwhile. You can close this; the link keeps working until it runs out or you stop it.')}
                      </Text>
                      {sending.expiresAt > 0 && (
                        <Text style={[styles.sheetNote, isDark ? darkStyles.muted : null]}>
                          {describeSendLinkLife(sending.expiresAt - clock)}
                        </Text>
                      )}
                      <Pressable
                        accessibilityRole='button'
                        style={({ pressed }) => [styles.secondaryButton, isDark ? darkStyles.secondaryButton : null, pressed ? styles.pressed : null]}
                        onPress={stopSending}
                      >
                        <Text style={[styles.secondaryButtonText, isDark ? darkStyles.text : null]}>{t('Stop sending')}</Text>
                      </Pressable>
                      {movingNote}
                    </>
                  )
                }
                // The other device has every part of it: the code is all that
                // is left to check, on that device. The QR stayed up before,
                // and a send that had worked looked as if it had not.
                return (
                  <>
                    <Text style={[styles.sheetText, isDark ? darkStyles.text : null]}>
                      {describeSendProgress(sending.sent, sending.toDesktop)}
                    </Text>
                    {codeBox}
                    <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>{t('On the other device, tap It matches.')}</Text>
                    <Pressable
                      accessibilityRole='button'
                      style={({ pressed }) => [styles.primaryButton, pressed ? styles.pressed : null]}
                      onPress={finishSending}
                    >
                      <Text style={styles.primaryButtonText}>{t('Done')}</Text>
                    </Pressable>
                    {movingNote}
                  </>
                )
              }}
            />
            )}

        {wantsCode && !midway && codeError && <Banner kind='error' text={codeError} onDismiss={() => setCodeError(null)} />}
        {wantsCode && !midway && (
          <View style={styles.buttonRow}>
            <Pressable
              accessibilityRole='button'
              style={({ pressed }) => [styles.primaryButton, pressed ? styles.pressed : null]}
              onPress={() => void openScanner()}
            >
              <QrScanIcon width={18} height={18} color='#ffffff' />
              <Text style={styles.primaryButtonText}>{t('Scan code')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole='button'
              style={({ pressed }) => [styles.secondaryButton, isDark ? darkStyles.secondaryButton : null, pressed ? styles.pressed : null]}
              onPress={() => void pasteCode()}
            >
              <Text style={[styles.secondaryButtonText, isDark ? darkStyles.text : null]}>{t('Paste code')}</Text>
            </Pressable>
          </View>
        )}
      </View>

      <Modal
        animationType='slide'
        supportedOrientations={MODAL_ORIENTATIONS}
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
                void handleCode(data)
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
    </SheetFrame>
  )
}

// Saving a backup, or putting one back. A backup is encrypted with a
// passphrase, because it carries the keys to everything, and it goes wherever
// the person sends it: Files, iCloud Drive, Google Drive, email, another phone.
function BackupSheet ({
  call,
  restoreFile,
  visible,
  onClose,
  onConfirmRestore
}: {
  call: CallRpc
  restoreFile: PickedBackup | null
  visible: boolean
  onClose: () => void
  onConfirmRestore: (restoreId: string) => void
}) {
  const isDark = useSettingsDarkMode()
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [estimate, setEstimate] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [progress, setProgress] = useState<LinkDeviceProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savedFile, setSavedFile] = useState<{ uri: string, size: string } | null>(null)
  const savedFileRef = useRef<string | null>(null)
  // Work outlives the sheet: it can be closed while a backup is still being
  // packed. Whatever comes back after that is cleaned up, not acted on.
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const isRestore = restoreFile !== null

  useEffect(() => subscribeLinkDeviceProgress(setProgress), [])

  useEffect(() => {
    if (!visible) return
    setPassphrase('')
    setConfirmation('')
    setShowPassphrase(false)
    setError(null)
    setSavedFile(null)
    setEstimate(null)
    if (isRestore) return

    let cancelled = false
    void call(RPC_BACKUP_ESTIMATE).then((response) => {
      if (!cancelled && response.ok) setEstimate(Number(response.bytes) || 0)
    }).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [call, isRestore, visible])

  function close () {
    // The file only needs to live until it has been handed to the share
    // sheet. It is encrypted, but there is no reason to leave a copy behind.
    if (savedFileRef.current) deleteCachedFile(savedFileRef.current)
    savedFileRef.current = null
    setBusy(null)
    onClose()
  }

  async function createBackup () {
    const problem = checkNewPassphrase(passphrase, confirmation)
    if (problem) {
      setError(problem)
      return
    }

    setError(null)
    setProgress(null)
    setBusy(t('Packing up your data'))
    const file = new File(Paths.cache, createBackupFileName())
    try {
      if (file.exists) file.delete()
      const response = await call(RPC_BACKUP_CREATE, {
        outPath: toBareFsPath(file.uri),
        passphrase,
        peerskyVersion: PEERSKY_VERSION,
        platform: Platform.OS,
        // So a restore can say it was made on an iPad or an Android tablet.
        tablet: isTablet()
      })
      if (!response.ok) throw new Error(response.error || t('Could not make the backup'))
      if (!visibleRef.current) {
        deleteCachedFile(file.uri)
        return
      }
      savedFileRef.current = file.uri
      setSavedFile({ uri: file.uri, size: formatBackupSize(response.bytes) })
      setPassphrase('')
      setConfirmation('')
      tapFeedback()
      await shareBackup(file.uri)
    } catch (createError) {
      setError(errorMessage(createError))
    } finally {
      setBusy(null)
      void call(RPC_HYPER_OFFLINE_RESUME_ALL).catch(() => {})
    }
  }

  async function shareBackup (uri: string) {
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error(t('Sharing is not available on this phone'))
      await Sharing.shareAsync(uri, {
        dialogTitle: t('Save your PeerSky backup'),
        mimeType: 'application/octet-stream',
        UTI: 'public.data'
      })
    } catch (shareError) {
      setError(errorMessage(shareError))
    }
  }

  async function restoreBackup () {
    if (!restoreFile) return
    if (restoreFile.needsPassphrase && !passphrase) {
      setError(t('Enter the passphrase for this backup.'))
      return
    }

    setError(null)
    setProgress(null)
    setBusy(t('Unpacking your backup'))
    try {
      const response = await call(RPC_BACKUP_RESTORE_FILE, { path: restoreFile.path, passphrase })
      if (!response.ok) throw new Error(response.error || t('Could not open the backup'))
      if (!visibleRef.current) {
        void call(RPC_IDENTITY_DISCARD_RESTORE, { restoreId: response.restoreId }).catch(() => {})
        return
      }
      setBusy(null)
      const what = describeBackupContents(response.contents)
      Alert.alert(
        t('Replace what is on this phone?'),
        what
          ? t('{what} from the backup will replace what is on this phone. PeerSky restarts to finish.', { what })
          : t('Everything from the backup will replace what is on this phone. PeerSky restarts to finish.'),
        [
          {
            text: t('Cancel'),
            style: 'cancel',
            onPress: () => void call(RPC_IDENTITY_DISCARD_RESTORE, { restoreId: response.restoreId }).catch(() => {})
          },
          {
            text: t('Restore'),
            style: 'destructive',
            onPress: () => onConfirmRestore(response.restoreId)
          }
        ]
      )
    } catch (restoreError) {
      setBusy(null)
      setError(errorMessage(restoreError))
    }
  }

  const passphraseProblem = isRestore ? null : checkNewPassphrase(passphrase, confirmation)

  return (
    <SheetFrame
      title={isRestore ? t('Restore from a backup') : t('Save a backup file')}
      visible={visible}
      onClose={close}
      closeLabel={savedFile ? t('Done') : t('Close')}
    >
      {error && <Banner kind='error' text={error} onDismiss={() => setError(null)} />}

      {busy
        ? <Working title={busy} progress={progress} />
        : savedFile
          ? (
            <View style={styles.sheetBlock}>
              <Banner kind='success' text={t('Your backup is ready ({size}).', { size: savedFile.size })} />
              <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>
                {t('Keep the file somewhere that is not this phone, like iCloud Drive, Google Drive or your computer, and keep the passphrase with it. PeerSky cannot open the file without it.')}
              </Text>
              <Pressable
                accessibilityRole='button'
                style={({ pressed }) => [styles.primaryButton, pressed ? styles.pressed : null]}
                onPress={() => void shareBackup(savedFile.uri)}
              >
                <Text style={styles.primaryButtonText}>{t('Save or send it again')}</Text>
              </Pressable>
            </View>
            )
          : (
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetBlock}>
              {isRestore
                ? (
                  <View style={[styles.fileCard, isDark ? darkStyles.codeBox : null]}>
                    <Text numberOfLines={1} style={[styles.fileName, isDark ? darkStyles.text : null]}>{restoreFile.name}</Text>
                    <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>
                      {restoreFile.origin} · {restoreFile.size}
                    </Text>
                    {restoreFile.contents
                      ? <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>{restoreFile.contents}</Text>
                      : null}
                  </View>
                  )
                : (
                  <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>
                    {estimate !== null
                      ? t('One file with your tabs, bookmarks, history, settings, chats, notes and files, about {size}. It is locked with a passphrase you choose, and you will need it to restore.', { size: formatBackupSize(estimate) })
                      : t('One file with your tabs, bookmarks, history, settings, chats, notes and files. It is locked with a passphrase you choose, and you will need it to restore.')}
                  </Text>
                  )}

              {(!isRestore || restoreFile.needsPassphrase) && (
                <>
                  <TextInput
                    accessibilityLabel={t('Passphrase')}
                    autoCapitalize='none'
                    autoComplete='off'
                    autoCorrect={false}
                    placeholder={isRestore
                      ? t('Passphrase')
                      : tp({ one: 'Passphrase, at least {count} character', other: 'Passphrase, at least {count} characters' }, MIN_BACKUP_PASSPHRASE_LENGTH)}
                    placeholderTextColor={isDark ? '#6f7b91' : '#8a96a8'}
                    secureTextEntry={!showPassphrase}
                    style={[styles.input, isDark ? darkStyles.input : null]}
                    textContentType={isRestore ? 'password' : 'newPassword'}
                    value={passphrase}
                    onChangeText={(value) => {
                      setPassphrase(value)
                      if (error) setError(null)
                    }}
                  />
                  {!isRestore && (
                    <TextInput
                      accessibilityLabel={t('Confirm passphrase')}
                      autoCapitalize='none'
                      autoComplete='off'
                      autoCorrect={false}
                      placeholder={t('Type it again')}
                      placeholderTextColor={isDark ? '#6f7b91' : '#8a96a8'}
                      secureTextEntry={!showPassphrase}
                      style={[styles.input, isDark ? darkStyles.input : null]}
                      textContentType='newPassword'
                      value={confirmation}
                      onChangeText={(value) => {
                        setConfirmation(value)
                        if (error) setError(null)
                      }}
                    />
                  )}
                  <Pressable accessibilityRole='button' hitSlop={8} onPress={() => setShowPassphrase((value) => !value)}>
                    <Text style={styles.linkText}>{showPassphrase ? t('Hide passphrase') : t('Show passphrase')}</Text>
                  </Pressable>
                  {!isRestore && (
                    <Text style={[styles.sheetNote, isDark ? darkStyles.muted : null]}>
                      {t('PeerSky cannot recover a forgotten passphrase. Write it down.')}
                    </Text>
                  )}
                </>
              )}

              <Pressable
                accessibilityRole='button'
                disabled={Boolean(passphraseProblem)}
                style={({ pressed }) => [
                  styles.primaryButton,
                  isRestore ? styles.dangerButton : null,
                  passphraseProblem ? styles.disabled : null,
                  pressed ? styles.pressed : null
                ]}
                onPress={() => void (isRestore ? restoreBackup() : createBackup())}
              >
                <Text style={styles.primaryButtonText}>{isRestore ? t('Restore') : t('Create backup')}</Text>
              </Pressable>
            </KeyboardAvoidingView>
            )}
    </SheetFrame>
  )
}

function SheetFrame ({
  title,
  visible,
  closeLabel,
  onClose,
  children
}: {
  title: string
  visible: boolean
  closeLabel: string
  onClose: () => void
  children: ReactNode
}) {
  const isDark = useSettingsDarkMode()

  return (
    <Modal
      animationType='slide'
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      supportedOrientations={MODAL_ORIENTATIONS}
      visible={visible}
      onRequestClose={onClose}
    >
      <SafeAreaView
        edges={Platform.OS === 'ios' ? ['left', 'right', 'bottom'] : ['top', 'left', 'right', 'bottom']}
        style={[styles.sheet, isDark ? darkStyles.page : null]}
      >
        <View style={[styles.sheetHeader, isDark ? darkStyles.sheetHeader : null]}>
          <Text style={[styles.sheetTitle, isDark ? darkStyles.text : null]}>{title}</Text>
          <Pressable accessibilityRole='button' hitSlop={10} onPress={onClose}>
            <Text style={styles.sheetClose}>{closeLabel}</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps='handled'>
          {children}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  )
}

function LinkRow ({
  icon: Icon,
  title,
  description,
  trailing,
  accent = false,
  danger = false,
  chevron = false,
  divider = false,
  busy = false,
  online = false,
  onPress
}: {
  icon: ComponentType<SvgProps>
  title: string
  description?: string
  trailing?: string
  accent?: boolean
  danger?: boolean
  chevron?: boolean
  divider?: boolean
  busy?: boolean
  // A green dot before the description, for a linked device that is connected.
  online?: boolean
  onPress?: () => void
}) {
  const isDark = useSettingsDarkMode()
  const titleColor = danger ? DANGER : accent ? (isDark ? '#8fc1ff' : ACCENT) : isDark ? BROWSER_PALETTES.dark.text : '#1f2a44'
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
      </View>
      {trailing ? <Text style={[styles.rowTrailing, isDark ? darkStyles.muted : null]}>{trailing}</Text> : null}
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

function Segmented ({
  options,
  selected,
  onSelect
}: {
  options: Array<{ id: string, title: string }>
  selected: string
  onSelect: (id: string) => void
}) {
  const isDark = useSettingsDarkMode()

  return (
    <View style={[styles.segmented, isDark ? darkStyles.segmented : null]}>
      {options.map((option) => {
        const isSelected = option.id === selected
        return (
          <Pressable
            key={option.id}
            accessibilityRole='tab'
            accessibilityState={{ selected: isSelected }}
            style={[styles.segment, isSelected ? styles.segmentSelected : null, isSelected && isDark ? darkStyles.segmentSelected : null]}
            onPress={() => onSelect(option.id)}
          >
            <Text style={[
              styles.segmentText,
              isDark ? darkStyles.muted : null,
              isSelected ? styles.segmentTextSelected : null,
              isSelected && isDark ? darkStyles.text : null
            ]}>
              {option.title}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

// A list of steps: a finished one is green with a check, the one to do now
// is marked and shows what to do under it, and the rest wait in grey.
function Steps ({
  titles,
  current,
  renderStep,
  reopen
}: {
  titles: string[]
  current: number
  renderStep: (step: number) => ReactNode
  // A done step a tap shows again, and hides.
  reopen?: { step: number, open: boolean, onToggle: () => void }
}) {
  const isDark = useSettingsDarkMode()

  return (
    <View>
      {titles.map((title, index) => {
        const step = index + 1
        const state = step < current ? 'done' : step === current ? 'current' : 'waiting'
        const last = step === titles.length
        const toggle = state === 'done' && reopen?.step === step ? reopen : null
        return (
          <View key={step} style={styles.stepRow}>
            <View style={styles.stepRail}>
              <Pressable accessible={false} disabled={!toggle} hitSlop={8} onPress={toggle?.onToggle}>
                <View
                  style={[
                    styles.stepMark,
                    isDark ? darkStyles.stepMark : null,
                    state === 'current' ? (isDark ? darkStyles.stepMarkCurrent : styles.stepMarkCurrent) : null,
                    state === 'done' ? styles.stepMarkDone : null
                  ]}
                >
                  {state === 'done'
                    ? <CheckIcon width={14} height={14} color='#ffffff' />
                    : <Text style={[styles.stepMarkText, isDark ? darkStyles.muted : null, state === 'current' ? (isDark ? darkStyles.stepMarkTextCurrent : styles.stepMarkTextCurrent) : null]}>{step}</Text>}
                </View>
              </Pressable>
              {!last && <View style={[styles.stepLine, isDark ? darkStyles.stepLine : null, state === 'done' ? styles.stepLineDone : null]} />}
            </View>
            <View style={[styles.stepContent, last ? null : styles.stepContentSpaced]}>
              <Text
                accessibilityLabel={state === 'done'
                  ? t('Done: {title}', { title })
                  : state === 'current' ? t('Now: {title}', { title }) : t('Next: {title}', { title })}
                accessibilityRole={toggle ? 'button' : 'header'}
                accessibilityState={toggle ? { expanded: toggle.open } : undefined}
                onPress={toggle?.onToggle}
                suppressHighlighting
                style={[
                  styles.stepTitle,
                  isDark ? darkStyles.muted : null,
                  state === 'current' ? [styles.stepTitleCurrent, isDark ? darkStyles.text : null] : null,
                  state === 'done' ? (isDark ? darkStyles.stepTitleDone : styles.stepTitleDone) : null
                ]}
              >
                {title}
              </Text>
              {(state === 'current' || toggle?.open) && <View style={styles.stepBody}>{renderStep(step)}</View>}
            </View>
          </View>
        )
      })}
    </View>
  )
}

function Working ({ title, progress, compact = false }: { title: string, progress: LinkDeviceProgress | null, compact?: boolean }) {
  const isDark = useSettingsDarkMode()
  const described = progress ? describeProgress(progress) : null

  return (
    <View style={[styles.working, compact ? styles.workingCompact : null]}>
      <ActivityIndicator size='large' />
      <Text style={[styles.sheetHeading, isDark ? darkStyles.text : null]}>{described?.label || title}</Text>
      {described?.fraction != null && (
        <View style={[styles.progressTrack, isDark ? darkStyles.progressTrack : null]}>
          <View style={[styles.progressFill, { width: `${Math.round(described.fraction * 100)}%` }]} />
        </View>
      )}
      {described?.detail ? <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>{described.detail}</Text> : null}
      <Text style={[styles.sheetNote, isDark ? darkStyles.muted : null]}>{t('Keep PeerSky open until this finishes.')}</Text>
    </View>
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

function deleteCachedFile (uri: string) {
  try {
    const file = new File(uri)
    if (file.exists) file.delete()
  } catch {}
}

function errorMessage (error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

const styles = StyleSheet.create({
  page: {
    backgroundColor: '#f5f8fc',
    paddingBottom: 32
  },
  hero: {
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 28,
    paddingTop: 24
  },
  heroIcons: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 14,
    marginBottom: 6
  },
  heroIcon: {
    alignItems: 'center',
    backgroundColor: '#e3eefc',
    borderRadius: 28,
    height: 56,
    justifyContent: 'center',
    width: 56
  },
  heroTitle: {
    color: '#1f2a44',
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center'
  },
  heroBody: {
    color: '#687086',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center'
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
  rowTrailing: {
    color: '#8190a7',
    fontSize: 14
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
  sheet: {
    backgroundColor: '#f5f8fc',
    flex: 1
  },
  sheetHeader: {
    alignItems: 'center',
    borderBottomColor: '#e1e7f0',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16
  },
  sheetTitle: {
    color: '#1f2a44',
    flex: 1,
    fontSize: 17,
    fontWeight: '800'
  },
  sheetClose: {
    color: ACCENT,
    fontSize: 16,
    fontWeight: '700'
  },
  sheetContent: {
    paddingBottom: 40
  },
  sheetBlock: {
    gap: 14,
    paddingHorizontal: 20,
    paddingTop: 18
  },
  sheetHeading: {
    color: '#1f2a44',
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center'
  },
  sheetText: {
    color: '#687086',
    fontSize: 14,
    lineHeight: 20
  },
  sheetNote: {
    color: '#687086',
    fontSize: 12,
    lineHeight: 17
  },
  segmented: {
    backgroundColor: '#e7edf5',
    borderRadius: 10,
    flexDirection: 'row',
    padding: 3
  },
  segment: {
    alignItems: 'center',
    borderRadius: 8,
    flex: 1,
    paddingVertical: 9
  },
  segmentSelected: {
    backgroundColor: '#ffffff'
  },
  segmentText: {
    color: '#687086',
    fontSize: 14,
    fontWeight: '700'
  },
  segmentTextSelected: {
    color: '#1f2a44'
  },
  stepRow: {
    flexDirection: 'row',
    gap: 12
  },
  stepRail: {
    alignItems: 'center',
    width: 24
  },
  stepMark: {
    alignItems: 'center',
    borderColor: '#c3ccda',
    borderRadius: 12,
    borderWidth: 1.5,
    height: 24,
    justifyContent: 'center',
    width: 24
  },
  stepMarkCurrent: {
    backgroundColor: '#e3eefc',
    borderColor: ACCENT,
    borderWidth: 2
  },
  stepMarkDone: {
    backgroundColor: DONE,
    borderColor: DONE
  },
  stepMarkText: {
    color: '#8190a7',
    fontSize: 12,
    fontWeight: '800'
  },
  stepMarkTextCurrent: {
    color: ACCENT
  },
  stepLine: {
    backgroundColor: '#dfe6f1',
    borderRadius: 1,
    flex: 1,
    marginVertical: 3,
    minHeight: 10,
    width: 2
  },
  stepLineDone: {
    backgroundColor: DONE
  },
  stepContent: {
    flex: 1,
    minWidth: 0
  },
  stepContentSpaced: {
    paddingBottom: 16
  },
  stepTitle: {
    color: '#8190a7',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 22
  },
  stepTitleCurrent: {
    color: '#1f2a44',
    fontWeight: '800'
  },
  stepTitleDone: {
    color: '#187a43',
    fontWeight: '700'
  },
  stepBody: {
    gap: 12,
    paddingTop: 10
  },
  stepText: {
    color: '#1f2a44',
    flex: 1,
    fontSize: 14,
    lineHeight: 20
  },
  qrLoading: {
    marginVertical: 60
  },
  linkText: {
    color: ACCENT,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center'
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4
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
  dangerButton: {
    backgroundColor: DANGER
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
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: 16
  },
  secondaryButtonText: {
    color: '#1f2a44',
    fontSize: 15,
    fontWeight: '700'
  },
  codeBox: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 12,
    gap: 4,
    paddingVertical: 12
  },
  codeLabel: {
    color: '#687086',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase'
  },
  codeValue: {
    color: '#1f2a44',
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: 6
  },
  fileCard: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    gap: 4,
    padding: 14
  },
  fileName: {
    color: '#1f2a44',
    fontSize: 15,
    fontWeight: '800'
  },
  input: {
    backgroundColor: '#ffffff',
    borderColor: '#d5deeb',
    borderRadius: 12,
    borderWidth: 1,
    color: '#1f2a44',
    fontSize: 16,
    minHeight: 50,
    paddingHorizontal: 14
  },
  working: {
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 28,
    paddingTop: 60
  },
  workingCompact: {
    paddingHorizontal: 0,
    paddingTop: 6
  },
  progressTrack: {
    backgroundColor: '#dfe6f1',
    borderRadius: 4,
    height: 8,
    overflow: 'hidden',
    width: '100%'
  },
  progressFill: {
    backgroundColor: ACCENT,
    height: '100%'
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
  heroIcon: {
    backgroundColor: '#23324a'
  },
  rowDivider: {
    borderTopColor: BROWSER_PALETTES.dark.border
  },
  sheetHeader: {
    borderBottomColor: BROWSER_PALETTES.dark.border
  },
  segmented: {
    backgroundColor: BROWSER_PALETTES.dark.surface
  },
  segmentSelected: {
    backgroundColor: BROWSER_PALETTES.dark.selectedBackground
  },
  secondaryButton: {
    backgroundColor: BROWSER_PALETTES.dark.surface,
    borderColor: BROWSER_PALETTES.dark.border
  },
  codeBox: {
    backgroundColor: BROWSER_PALETTES.dark.surface
  },
  input: {
    backgroundColor: BROWSER_PALETTES.dark.surface,
    borderColor: BROWSER_PALETTES.dark.border,
    color: BROWSER_PALETTES.dark.text
  },
  progressTrack: {
    backgroundColor: BROWSER_PALETTES.dark.button
  },
  stepMark: {
    borderColor: BROWSER_PALETTES.dark.border
  },
  stepMarkCurrent: {
    backgroundColor: '#23324a',
    borderColor: '#8fc1ff',
    borderWidth: 2
  },
  stepMarkTextCurrent: {
    color: '#8fc1ff'
  },
  stepLine: {
    backgroundColor: BROWSER_PALETTES.dark.border
  },
  stepTitleDone: {
    color: '#4cc983',
    fontWeight: '700'
  }
})
