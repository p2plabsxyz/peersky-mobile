import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Network from 'expo-network'
import { type ComponentType, useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  Clipboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View
} from 'react-native'
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import type { SvgProps } from 'react-native-svg'
import {
  RPC_AI_CONFIGURE,
  RPC_AI_CREATE,
  RPC_AI_ENABLE,
  RPC_AI_INVITE,
  RPC_AI_JOIN,
  RPC_AI_LEAVE,
  RPC_AI_MODEL_CANCEL,
  RPC_AI_MODEL_DOWNLOAD,
  RPC_AI_MODEL_REMOVE
} from '../../backend/rpc/commands.mjs'
import { chatDrafts } from '../ai/agent-run-watch'
import { agentCall } from '../ai/agents-client'
import { getAIChatHistory, getAIMemory } from '../ai/ai-memory-store'
import { aiEnablePayload, readAISettings, readAIStatus, saveAISetting, saveAISettings, sendAIConfig } from '../ai/ai-setting'
import type { AICallRpc, AIDevice, AILeftMesh, AIListView, AIMesh, AIPhoneModel, AIPhoneSettings, AIRpcReply, AIStatus, AIStranger } from '../ai/ai-types'
import { BROWSER_PALETTES } from '../browser-appearance.mjs'
import { tapFeedback } from '../haptics'
import { t } from '../i18n/i18n.mjs'
import { isTablet } from '../tablet'
import { getRuntimeAppUrl } from '../internal-apps-registry.mjs'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { shareLink } from '../share'
import { AIModels, type ModelDownload } from './AIModels'
import { AIVoice } from './AIVoice'
import { QrCodeView } from './QrCodeView'
import { ChoiceGroup, SettingCopy, SettingsSection, useSettingsDarkMode, useSettingsReveal } from './SettingsUI'
import {
  AI_LIST_LONG,
  AI_MESH_NAME_MAX,
  aiDefaultMeshName,
  aiDeviceLabel,
  aiDeviceWords,
  aiListView,
  aiDeviceMarkChoices,
  aiStrangerLabel,
  aiMeshDevices,
  aiMeshMemoryText,
  aiMeshName,
  backendAISettings,
  describeAILeft,
  describeAIListFound,
  describeAIListShown,
  describeAIDeviceConnection,
  describeAIDeviceMark,
  describeAIDeviceModels,
  describeAIPublicMesh,
  describeAIStranger,
  aiPromptsLine,
  cleanText,
  describeAIError,
  describeAILending,
  describeAIMeshCodeProblem,
  describeAIModelError,
  formatAIModelSize,
  parseAIMeshCode,
  shapeAIStatus
} from './ai-state.mjs'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import CopyIcon from '../../assets/icons/bootstrap/copy.svg'
import DisplayIcon from '../../assets/icons/bootstrap/display.svg'
import GlobeIcon from '../../assets/icons/bootstrap/globe.svg'
import HistoryIcon from '../../assets/icons/bootstrap/clock-history.svg'
import ListIcon from '../../assets/icons/bootstrap/list-ul.svg'
import PhoneIcon from '../../assets/icons/bootstrap/phone.svg'
import PlusIcon from '../../assets/icons/bootstrap/plus-lg.svg'
import QrScanIcon from '../../assets/icons/bootstrap/qr-code-scan.svg'
import RobotIcon from '../../assets/icons/robot.svg'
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
// runs itself and pick the one new chats start with, make a mesh or join one
// another device made, add devices to it and see them, and say whether this
// phone lends its model to them, whether strangers come in, and what is
// remembered.
export function AISettings ({ aiRevision = 0, onAISwitched, onCallRpc, onOpenUrl }: AISettingsProps) {
  // A device on the local network is on Wi-Fi only when this phone is.
  const onWifi = Network.useNetworkState().type === Network.NetworkStateType.WIFI
  const isDark = useSettingsDarkMode()
  // On an iPad or an Android tablet the page says this device, not this phone.
  const tablet = isTablet()
  const words = aiDeviceWords(tablet)
  const [status, setStatus] = useState<AIStatus | null>(null)
  const [busy, setBusy] = useState<'enable' | 'create' | 'join' | 'invite' | 'leave' | 'rename' | null>(null)
  // Another mesh to join, with one joined already: the scan and paste row.
  const [joinOpen, setJoinOpen] = useState(false)
  // Another mesh to make, with one joined already, and the name typed for it.
  const [createOpen, setCreateOpen] = useState(false)
  const [newMeshName, setNewMeshName] = useState('')
  // Add a device, open: the mesh's name and code. Whoever has the code can
  // join, so it is held only while it shows, as on the desktop.
  const [invite, setInvite] = useState<{ name: string, code: string } | null>(null)
  const [inviteCopied, setInviteCopied] = useState(false)
  // A code pasted from the clipboard, shown before anything joins: Join
  // joins it. Another app, or a web page in a tab, can have put a code of
  // its own there, and the devices of a mesh this phone joins can be given
  // its prompts.
  const [pastedCode, setPastedCode] = useState<string | null>(null)
  // The mesh being renamed, and what is typed so far.
  const [renaming, setRenaming] = useState<{ id: string, name: string } | null>(null)
  const [phoneSettings, setPhoneSettings] = useState<AIPhoneSettings>(() => readAISettings())
  const [modelBusy, setModelBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // What went wrong shows at the top of a long page: it is brought into
  // view, or a wrong code under Join, far down the page, seemed to do nothing
  // at all. What went well shows where it was done (the mesh lists its
  // devices), so the page stays where it is.
  const reveal = useSettingsReveal()
  const bannerRef = useRef<View>(null)
  useEffect(() => {
    if (error) reveal(bannerRef.current)
  }, [error, reveal])
  const [scanning, setScanning] = useState(false)
  // The public mesh, folded away as on the desktop until it is opened, or
  // open when it is on, with what this phone sees there.
  const [publicOpen, setPublicOpen] = useState(() => phoneSettings.publicUse || phoneSettings.publicServe)
  // The device whose Prefer, Auto and Never use are open under its row.
  const [marking, setMarking] = useState<string | null>(null)
  // What is typed in each long device list's search, and how many of its
  // rows show: by mesh id, and 'public' for the strangers' devices.
  const [lists, setLists] = useState<Record<string, { query: string, shown: number }>>({})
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
      const parsed = parseAIMeshCode(await Clipboard.getString()) as { kind: string, code?: string }
      if (parsed.kind !== 'code' || !parsed.code) {
        setPastedCode(null)
        setError(describeAIMeshCodeProblem(parsed.kind))
        return
      }
      // Only shown: Join joins it.
      setPastedCode(parsed.code)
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
    // The last try's line goes first, so the same words said again show again.
    setError(null)
    setNotice(null)
    try {
      const reply: AIRpcReply = await call(RPC_AI_JOIN, { code: parsed.code })
      if (!reply?.ok) {
        setError(describeAIError(reply?.code, reply?.reason))
        return
      }
      tapFeedback()
      setJoinOpen(false)
      setPastedCode(null)
      setNotice(t('You joined the mesh.'))
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setBusy(null)
    }
  }

  // A mesh made here, named as typed or as the desktop names one. Add a
  // device opens with its code at once, as on the desktop.
  async function createMesh () {
    if (busy) return
    setError(null)
    setNotice(null)
    setBusy('create')
    try {
      const name = newMeshName.trim().slice(0, AI_MESH_NAME_MAX) || aiDefaultMeshName(meshes)
      const reply: AIRpcReply = await call(RPC_AI_CREATE, { name })
      if (!reply?.ok) {
        setError(describeAIError(reply?.code))
        return
      }
      tapFeedback()
      setCreateOpen(false)
      setNewMeshName('')
      showInvite(cleanText(reply.name, AI_MESH_NAME_MAX) || name, reply.invite)
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setBusy(null)
    }
  }

  // Add a device for a mesh this phone is in: its code, from the backend.
  async function openInvite (mesh: AIMesh, name: string) {
    if (busy) return
    setError(null)
    setNotice(null)
    setBusy('invite')
    try {
      const reply: AIRpcReply = await call(RPC_AI_INVITE, { id: mesh.id })
      if (reply?.ok) showInvite(name, reply.invite)
      // Not in it any more: the next read takes it off the page.
      else if (!/NOT_FOUND$/.test(String(reply?.code))) setError(describeAIError(reply?.code))
      else await refresh()
    } catch {
      setError(describeAIError(''))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  // Only a well formed code shows, as the QR code and the text under it.
  function showInvite (name: string, code: unknown) {
    const parsed = parseAIMeshCode(code) as { kind: string, code?: string }
    if (parsed.kind !== 'code' || !parsed.code) {
      setError(describeAIError(''))
      return
    }
    setInviteCopied(false)
    setInvite({ name, code: parsed.code })
  }

  // The code goes with the sheet.
  function closeInvite () {
    setInvite(null)
    setInviteCopied(false)
  }

  function copyInvite () {
    if (!invite) return
    Clipboard.setString(invite.code)
    tapFeedback()
    setInviteCopied(true)
  }

  // The code alone, so that pasting it on the other device joins.
  function shareInvite () {
    if (!invite) return
    shareLink({ message: invite.code, plain: true }).catch(() => {})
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
      words.removed,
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

  // Kept by the app, and the backend told at once; memory stays with the
  // app, and the backend hears only whether it is shared.
  async function changeSetting (key: Exclude<keyof AIPhoneSettings, 'model' | 'web'>, value: boolean) {
    // Read again: AI Chat keeps its globe in the same file.
    const next = { ...readAISettings(), ...phoneSettings, web: readAISettings().web, [key]: value }
    // Only what memory keeps can be shared: memory off takes sharing with it.
    if (key === 'memory' && !value) next.shareMemory = false
    setPhoneSettings(next)
    saveAISettings(next)
    try {
      await call(RPC_AI_CONFIGURE, { settings: backendAISettings(next) })
    } catch {}
    await refresh()
  }

  function confirmClearMemory () {
    Alert.alert(
      t('Clear AI memory?'),
      words.clearMemory,
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Clear'),
          style: 'destructive',
          onPress: () => {
            void getAIMemory().clear()
            void getAIChatHistory().clear()
            chatDrafts.clear()
            // What each agent remembers, and its chats, with them. The
            // agents themselves stay (backend/ai/agents.mjs).
            void agentCall(call, 'clear')
          }
        }
      ]
    )
  }

  function confirmLeave (mesh: AIMesh) {
    Alert.alert(
      t('Leave this mesh?'),
      t('It stays under Left meshes, so you can join it again without a code.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Leave'), style: 'destructive', onPress: () => { void leave(mesh) } }
      ]
    )
  }

  // A name for this phone only: the other devices keep theirs.
  async function saveName () {
    if (!renaming || busy) return
    setError(null)
    setBusy('rename')
    try {
      const reply = await call(RPC_AI_CONFIGURE, { rename: { id: renaming.id, name: renaming.name.trim().slice(0, AI_MESH_NAME_MAX) } })
      if (!reply?.ok) setError(describeAIError(reply?.code))
      else setRenaming(null)
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setBusy(null)
    }
  }

  // Prefer, Auto or Never use for another device, kept on this phone only.
  async function markDevice (id: string, mark: string) {
    setError(null)
    setMarking(null)
    try {
      const reply = await call(RPC_AI_CONFIGURE, { mark: { id, mark } })
      if (!reply?.ok) setError(describeAIError(reply?.code))
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
    }
  }

  // An offline device off this phone's list, as one that made new keys never
  // comes back. It shows again if it connects.
  async function forgetDevice (id: string) {
    setError(null)
    setMarking(null)
    try {
      const reply = await call(RPC_AI_CONFIGURE, { forget: { id } })
      if (!reply?.ok) setError(describeAIError(reply?.code))
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
    }
  }

  // A device's row: a tap opens its choices under it, and for an offline
  // device of the person's, Remove from list.
  function markableRow (device: AIDevice | AIStranger, row: { icon: ComponentType<SvgProps>, title: string, description: string, detail?: string, divider: boolean, forget?: boolean }) {
    const open = marking === device.id
    return (
      <View key={device.id}>
        <AIRow
          {...row}
          chevron
          online={device.offline !== true}
          muted={device.offline === true}
          onPress={() => setMarking(open ? null : device.id)}
        />
        {open && (
          <ChoiceGroup
            options={aiDeviceMarkChoices({ tablet })}
            selected={device.mark || 'normal'}
            onSelect={(mark) => { void markDevice(device.id, mark) }}
          />
        )}
        {open && row.forget === true && (
          <AIRow
            danger
            divider
            icon={TrashIcon}
            title={t('Remove from list')}
            description={t('It shows again if it connects.')}
            onPress={() => { void forgetDevice(device.id) }}
          />
        )}
      </View>
    )
  }

  // A device list as searched and shown now.
  function listView<T extends { id: string }> (key: string, devices: T[], name: (device: T) => string): AIListView<T> {
    return aiListView(devices, { ...lists[key], name }) as AIListView<T>
  }

  function setList (key: string, query: string, shown: number) {
    setLists((all) => ({ ...all, [key]: { query, shown } }))
  }

  // A long list's search box, above its rows, and what it found.
  function listSearch (key: string, view: AIListView<unknown>) {
    if (!view.long) return null
    const found = describeAIListFound(view)
    return (
      <View style={styles.listSearch}>
        <TextInput
          accessibilityLabel={t('Search by name or model')}
          autoCapitalize='none'
          autoComplete='off'
          autoCorrect={false}
          clearButtonMode='while-editing'
          importantForAutofill='no'
          maxLength={64}
          placeholder={t('Search by name or model')}
          placeholderTextColor={isDark ? '#7b8494' : '#6f7484'}
          returnKeyType='search'
          style={[styles.search, isDark ? darkStyles.search : null]}
          textContentType='none'
          value={lists[key]?.query ?? ''}
          onChangeText={(query) => setList(key, query, AI_LIST_LONG)}
        />
        {found !== '' && <Text accessibilityLiveRegion='polite' style={[styles.listFound, isDark ? darkStyles.muted : null]}>{found}</Text>}
      </View>
    )
  }

  // Under a long list with rows not shown yet: as many again.
  function listMore (key: string, view: AIListView<unknown>) {
    if (!view.long || view.more <= 0) return null
    return (
      <AIRow
        accent
        divider
        icon={ListIcon}
        title={t('Show more')}
        description={describeAIListShown(view)}
        onPress={() => setList(key, lists[key]?.query ?? '', view.rows.length + AI_LIST_LONG)}
      />
    )
  }

  // Back in a mesh this phone left, with the secret it kept: no code.
  async function rejoin (mesh: AILeftMesh) {
    if (busy) return
    setError(null)
    setNotice(null)
    setBusy('join')
    try {
      const reply: AIRpcReply = await call(RPC_AI_JOIN, { id: mesh.id })
      if (!reply?.ok) setError(describeAIError(reply?.code))
      else {
        tapFeedback()
        setNotice(t('You joined the mesh.'))
      }
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setBusy(null)
    }
  }

  function confirmForget (mesh: AILeftMesh) {
    Alert.alert(
      t('Forget this mesh?'),
      t('To join it again, you will need a code from one of its devices.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Forget'), style: 'destructive', onPress: () => { void forget(mesh) } }
      ]
    )
  }

  async function forget (mesh: AILeftMesh) {
    if (busy) return
    setError(null)
    setBusy('leave')
    try {
      const reply = await call(RPC_AI_LEAVE, { id: mesh.id, forget: true })
      if (!reply?.ok) setError(describeAIError(reply?.code))
    } catch {
      setError(describeAIError(''))
    } finally {
      await refresh()
      if (mountedRef.current) setBusy(null)
    }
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
  const leftMeshes = status?.left ?? []
  const devices = status?.devices ?? []
  const strangers = listView('public', status?.strangers ?? [], aiStrangerLabel)
  const local = status?.local
  const phoneModels = (local?.models ?? []) as AIPhoneModel[]
  const lendingNote = local ? describeAILending(local, { inMesh: meshes.length > 0, tablet }) : ''
  const statusError = status && !status.ok ? describeAIError(status.code) : null

  return (
    <View style={[styles.page, isDark ? darkStyles.page : null]}>
      <View ref={bannerRef} collapsable={false}>
        {(error || statusError) && (
          <Banner kind='error' text={error || statusError || ''} onDismiss={error ? () => setError(null) : undefined} />
        )}
        {notice && <Banner kind='success' text={notice} onDismiss={() => setNotice(null)} />}
      </View>

      <SettingsSection title={words.section}>
        <View style={styles.switchRow}>
          <SettingCopy
            title={t('Use AI')}
            description={words.use}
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
        <SettingsSection title={words.title}>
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
          {(meshes.length === 0 || joinOpen) && (
            <View style={styles.joinBlock}>
              <SettingCopy
                title={meshes.length === 0 ? t('Join your mesh') : t('Join another mesh')}
                description={t('On a device already in your mesh, open its AI settings and choose Add a device. Then scan its code here, or copy it and paste it.')}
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
              {pastedCode !== null && (
                <View style={styles.pastedBlock}>
                  <Text style={[styles.pastedHint, isDark ? darkStyles.muted : null]}>{t('Does the other device show this code?')}</Text>
                  <Text
                    accessibilityLabel={t('Code')}
                    selectable
                    style={[styles.pastedCode, isDark ? [darkStyles.text, darkStyles.secondaryButton] : null]}
                  >
                    {pastedCode}
                  </Text>
                  <View style={styles.buttonRow}>
                    <Pressable
                      accessibilityRole='button'
                      disabled={busy !== null}
                      style={({ pressed }) => [styles.primaryButton, busy ? styles.disabled : null, pressed ? styles.pressed : null]}
                      onPress={() => void join(pastedCode)}
                    >
                      <Text style={styles.primaryButtonText}>{t('Join')}</Text>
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
                      onPress={() => setPastedCode(null)}
                    >
                      <Text style={[styles.secondaryButtonText, isDark ? darkStyles.text : null]}>{t('Cancel')}</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              {meshes.length > 0 && pastedCode === null && (
                <Pressable accessibilityRole='button' hitSlop={8} onPress={() => setJoinOpen(false)}>
                  <Text style={[styles.textButtonLabel, isDark ? darkStyles.muted : null]}>{t('Cancel')}</Text>
                </Pressable>
              )}
              {busy === 'join' && <ActivityIndicator style={styles.joining} />}
            </View>
          )}
          {/* A mesh made here, for a phone with no desktop too: other phones
              join it as they join a desktop's. */}
          {(meshes.length === 0 || createOpen) && (
            <View style={[styles.joinBlock, meshes.length === 0 || joinOpen ? [styles.meshBlock, isDark ? darkStyles.rowDivider : null] : null]}>
              <SettingCopy
                title={meshes.length === 0 ? t('Create a mesh') : t('Create another mesh')}
                description={t('Start a new mesh here, then add your other phones and computers to it.')}
              />
              <TextInput
                accessibilityLabel={t('Name of the new mesh')}
                autoCorrect={false}
                maxLength={AI_MESH_NAME_MAX}
                placeholder={t('Name, like {name}', { name: aiDefaultMeshName(meshes) })}
                placeholderTextColor={isDark ? BROWSER_PALETTES.dark.mutedText : '#8a93a6'}
                returnKeyType='done'
                style={[styles.nameInput, styles.newMeshName, isDark ? [darkStyles.text, darkStyles.secondaryButton] : null]}
                value={newMeshName}
                onChangeText={setNewMeshName}
                onSubmitEditing={() => void createMesh()}
              />
              <View style={styles.buttonRow}>
                <Pressable
                  accessibilityRole='button'
                  disabled={busy !== null}
                  style={({ pressed }) => [styles.primaryButton, busy ? styles.disabled : null, pressed ? styles.pressed : null]}
                  onPress={() => void createMesh()}
                >
                  <PlusIcon width={18} height={18} color='#ffffff' />
                  <Text style={styles.primaryButtonText}>{t('Create')}</Text>
                </Pressable>
              </View>
              {meshes.length > 0 && (
                <Pressable accessibilityRole='button' hitSlop={8} onPress={() => { setCreateOpen(false); setNewMeshName('') }}>
                  <Text style={[styles.textButtonLabel, isDark ? darkStyles.muted : null]}>{t('Cancel')}</Text>
                </Pressable>
              )}
              {busy === 'create' && <ActivityIndicator style={styles.joining} />}
            </View>
          )}
          {/* Each mesh: its name on this phone, its devices, Add a device and
              Leave. */}
          {meshes.map((mesh, meshIndex) => {
            const meshDevices = aiMeshDevices(devices, mesh.id) as AIDevice[]
            const view = listView(mesh.id, meshDevices, aiDeviceLabel)
            const editing = renaming?.id === mesh.id
            return (
              <View key={mesh.id} style={meshIndex > 0 || joinOpen || createOpen ? [styles.meshBlock, isDark ? darkStyles.rowDivider : null] : null}>
                <View style={styles.meshHeader}>
                  {editing
                    ? (
                      <TextInput
                        accessibilityLabel={t('Mesh name')}
                        autoFocus
                        maxLength={AI_MESH_NAME_MAX}
                        placeholder={t('Mesh name')}
                        placeholderTextColor={isDark ? BROWSER_PALETTES.dark.mutedText : '#8a93a6'}
                        returnKeyType='done'
                        style={[styles.nameInput, isDark ? [darkStyles.text, darkStyles.secondaryButton] : null]}
                        value={renaming.name}
                        onChangeText={(name) => setRenaming({ id: mesh.id, name })}
                        onSubmitEditing={() => void saveName()}
                      />
                      )
                    : (
                      <Text numberOfLines={1} style={[styles.meshTitle, isDark ? darkStyles.text : null]}>
                        {aiMeshName(mesh, meshIndex, meshes.length)}
                      </Text>
                      )}
                  {editing
                    ? (
                      <>
                        <Pressable accessibilityRole='button' disabled={busy !== null} hitSlop={8} onPress={() => void saveName()}>
                          <Text style={styles.textButtonLabel}>{t('Save')}</Text>
                        </Pressable>
                        <Pressable accessibilityRole='button' hitSlop={8} onPress={() => setRenaming(null)}>
                          <Text style={[styles.textButtonLabel, isDark ? darkStyles.muted : null]}>{t('Cancel')}</Text>
                        </Pressable>
                      </>
                      )
                    : (
                      <Pressable accessibilityRole='button' hitSlop={8} onPress={() => setRenaming({ id: mesh.id, name: mesh.name })}>
                        <Text style={styles.textButtonLabel}>{t('Rename')}</Text>
                      </Pressable>
                      )}
                </View>
                {meshDevices.length === 0
                  ? (
                    <AIRow
                      icon={DisplayIcon}
                      title={t('No other device yet')}
                      description={t('Open PeerSky on your other devices with AI turned on, or add one with Add a device.')}
                    />
                    )
                  : (
                    <>
                      {listSearch(mesh.id, view)}
                      {view.rows.map((device: AIDevice, index: number) => markableRow(device, {
                        divider: index > 0 || view.long,
                        icon: device.phone ? PhoneIcon : DisplayIcon,
                        title: aiDeviceLabel(device),
                        description: describeAIDeviceConnection(device, { wifi: onWifi }),
                        // A phone with no model says nothing of models: most have none.
                        detail: [device.peerLlm ? 'peer-llm' : '', device.offline || (device.phone && device.models.length === 0) ? '' : describeAIDeviceModels(device), describeAIDeviceMark(device)].filter(Boolean).join(t(', ')) || undefined,
                        forget: device.offline === true
                      }))}
                      {listMore(mesh.id, view)}
                    </>
                    )}
                <AIRow
                  accent
                  divider
                  busy={busy === 'invite'}
                  icon={PlusIcon}
                  title={t('Add a device')}
                  onPress={busy ? undefined : () => { void openInvite(mesh, aiMeshName(mesh, meshIndex, meshes.length)) }}
                />
                <AIRow
                  danger
                  divider
                  busy={busy === 'leave'}
                  icon={TrashIcon}
                  title={t('Leave mesh')}
                  onPress={busy ? undefined : () => confirmLeave(mesh)}
                />
              </View>
            )
          })}
          {meshes.length > 0 && (
            <AIRow
              accent
              chevron
              divider
              icon={RobotIcon}
              title={t('Open Local AI Chat')}
              onPress={() => onOpenUrl(AI_APP_URL)}
            />
          )}
          {meshes.length > 0 && !joinOpen && (
            <AIRow
              accent
              divider
              icon={QrScanIcon}
              title={t('Join another mesh')}
              onPress={() => { setError(null); setJoinOpen(true) }}
            />
          )}
          {meshes.length > 0 && !createOpen && (
            <AIRow
              accent
              divider
              icon={PlusIcon}
              title={t('Create another mesh')}
              onPress={() => { setError(null); setCreateOpen(true) }}
            />
          )}
        </SettingsSection>
      )}

      {/* Meshes this phone left: back in one tap, or forgotten for good. */}
      {enabled && leftMeshes.length > 0 && (
        <SettingsSection title={t('Left meshes')}>
          {leftMeshes.map((mesh: AILeftMesh, index: number) => (
            <View key={mesh.id} style={[styles.leftRow, index > 0 ? [styles.leftDivider, isDark ? darkStyles.rowDivider : null] : null]}>
              <View style={styles.leftCopy}>
                <Text numberOfLines={1} style={[styles.meshTitle, isDark ? darkStyles.text : null]}>{aiMeshName(mesh, index, 2)}</Text>
                {mesh.leftAt > 0 && <Text style={[styles.leftDate, isDark ? darkStyles.muted : null]}>{describeAILeft(mesh.leftAt)}</Text>}
              </View>
              <Pressable accessibilityRole='button' disabled={busy !== null} hitSlop={8} onPress={() => void rejoin(mesh)}>
                <Text style={styles.textButtonLabel}>{t('Rejoin')}</Text>
              </Pressable>
              <Pressable accessibilityRole='button' disabled={busy !== null} hitSlop={8} onPress={() => confirmForget(mesh)}>
                <Text style={[styles.textButtonLabel, styles.dangerLabel]}>{t('Forget')}</Text>
              </Pressable>
            </View>
          ))}
        </SettingsSection>
      )}

      {enabled && status?.ok && local?.engine && (
        <SettingsSection title={t('Lend to your devices')}>
          <View style={styles.switchRow}>
            <SettingCopy
              title={words.lend}
              description={t('Your other devices can run prompts on the model here while PeerSky is open.')}
            />
            <Switch
              accessibilityLabel={words.lend}
              value={phoneSettings.lend}
              onValueChange={(value) => void changeSetting('lend', value)}
              trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
              thumbColor={phoneSettings.lend ? ACCENT : '#ffffff'}
            />
          </View>
          <View style={[styles.switchRow, styles.rowDivider, isDark ? darkStyles.rowDivider : null]}>
            {/* Off to start with, as on the desktop, which warns the
                same way while it is off. */}
            <SettingCopy
              title={t('Only while charging')}
              description={phoneSettings.lend && !phoneSettings.onlyCharging
                ? `\u26A0\uFE0F ${t('Lends on battery too, which may drain your battery.')}`
                : t('Running a model uses the battery fast.')}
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
                  description={words.strangers}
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
          {/* With it on: how many devices this phone sees there, and each of
              them, to prefer or never use. */}
          {status.publicMesh.connected && (
            <>
              <Text style={[styles.sectionNote, isDark ? darkStyles.muted : null]}>{describeAIPublicMesh(status.publicMesh)}</Text>
              {listSearch('public', strangers)}
              {strangers.rows.map((device: AIStranger) => markableRow(device, {
                divider: true,
                icon: GlobeIcon,
                title: aiStrangerLabel(device),
                description: describeAIStranger(device),
                detail: describeAIDeviceMark(device) || undefined
              }))}
              {listMore('public', strangers)}
            </>
          )}
          </>
          )}
        </SettingsSection>
      )}

      {enabled && (
        <SettingsSection title={t('Memory')}>
          <View style={styles.switchRow}>
            <SettingCopy
              title={t('Remember prompts and answers')}
              description={words.remember}
            />
            <Switch
              accessibilityLabel={t('Remember prompts and answers')}
              value={phoneSettings.memory}
              onValueChange={(value) => void changeSetting('memory', value)}
              trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
              thumbColor={phoneSettings.memory ? ACCENT : '#ffffff'}
            />
          </View>
          {phoneSettings.memory && (
            <View style={[styles.switchRow, styles.rowDivider, isDark ? darkStyles.rowDivider : null]}>
              <SettingCopy
                title={t('Share memory with my meshes')}
                description={aiMeshMemoryText(status, { on: phoneSettings.shareMemory, tablet })}
              />
              <Switch
                accessibilityLabel={t('Share memory with my meshes')}
                value={phoneSettings.shareMemory}
                onValueChange={(value) => void changeSetting('shareMemory', value)}
                trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
                thumbColor={phoneSettings.shareMemory ? ACCENT : '#ffffff'}
              />
            </View>
          )}
          <AIRow
            danger
            divider
            icon={HistoryIcon}
            title={t('Clear AI memory')}
            onPress={confirmClearMemory}
          />
        </SettingsSection>
      )}

      {/* With AI off no prompt runs anywhere, so the page says nothing of where. */}
      {enabled && (
        <Text style={[styles.footer, isDark ? darkStyles.muted : null]}>
          {aiPromptsLine({ publicMesh: phoneSettings.publicUse === true, reach: true, tablet })}
        </Text>
      )}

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

      <AddDeviceSheet invite={invite} copied={inviteCopied} onCopy={copyInvite} onShare={shareInvite} onClose={closeInvite} />
    </View>
  )
}

// Add a device: a mesh's code as a QR code to scan, and as text to copy or
// share, as PeerSky Desktop shows it.
function AddDeviceSheet ({
  invite,
  copied,
  onCopy,
  onShare,
  onClose
}: {
  invite: { name: string, code: string } | null
  copied: boolean
  onCopy: () => void
  onShare: () => void
  onClose: () => void
}) {
  const isDark = useSettingsDarkMode()

  return (
    <Modal
      animationType='slide'
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      supportedOrientations={MODAL_ORIENTATIONS}
      visible={invite !== null}
      onRequestClose={onClose}
    >
      <SafeAreaView
        edges={Platform.OS === 'ios' ? ['left', 'right', 'bottom'] : ['top', 'left', 'right', 'bottom']}
        style={[styles.sheet, isDark ? darkStyles.page : null]}
      >
        <View style={[styles.sheetHeader, isDark ? darkStyles.sheetHeader : null]}>
          <Text style={[styles.sheetTitle, isDark ? darkStyles.text : null]}>{t('Add a device')}</Text>
          <Pressable accessibilityRole='button' hitSlop={10} onPress={onClose}>
            <Text style={styles.textButtonLabel}>{t('Close')}</Text>
          </Pressable>
        </View>
        {invite && (
          <ScrollView contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps='handled'>
            <Text numberOfLines={1} style={[styles.sheetMesh, isDark ? darkStyles.text : null]}>{invite.name}</Text>
            <Text style={[styles.sheetText, isDark ? darkStyles.muted : null]}>
              {t('On the other device, turn on AI and join a mesh: scan this code, or copy it and paste it there.')}
            </Text>
            <QrCodeView value={invite.code} size={220} />
            <Text
              accessibilityLabel={t('Code')}
              selectable
              style={[styles.pastedCode, isDark ? [darkStyles.text, darkStyles.secondaryButton] : null]}
            >
              {invite.code}
            </Text>
            <View style={styles.buttonRow}>
              <Pressable
                accessibilityRole='button'
                style={({ pressed }) => [styles.primaryButton, pressed ? styles.pressed : null]}
                onPress={onCopy}
              >
                <CopyIcon width={18} height={18} color='#ffffff' />
                <Text style={styles.primaryButtonText}>{copied ? t('Code copied') : t('Copy code')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole='button'
                style={({ pressed }) => [styles.secondaryButton, isDark ? darkStyles.secondaryButton : null, pressed ? styles.pressed : null]}
                onPress={onShare}
              >
                <Text style={[styles.secondaryButtonText, isDark ? darkStyles.text : null]}>{t('Share')}</Text>
              </Pressable>
            </View>
            <Text style={[styles.sheetText, styles.sheetWarning, isDark ? darkStyles.sheetWarning : null]}>
              {t('Anyone with this code can join your mesh. Share it only with your own devices.')}
            </Text>
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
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
  meshBlock: {
    borderTopColor: '#e3e8f0',
    borderTopWidth: StyleSheet.hairlineWidth
  },
  meshHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 16,
    paddingHorizontal: 16,
    paddingTop: 14
  },
  meshTitle: {
    color: '#1f2a44',
    flex: 1,
    fontSize: 16,
    fontWeight: '600'
  },
  nameInput: {
    backgroundColor: '#ffffff',
    borderColor: '#cdd5e1',
    borderRadius: 8,
    borderWidth: 1,
    color: '#1f2a44',
    flex: 1,
    fontSize: 16,
    paddingHorizontal: 10,
    paddingVertical: 6
  },
  newMeshName: {
    flex: 0,
    minHeight: 44,
    paddingVertical: 10
  },
  textButtonLabel: {
    color: ACCENT,
    fontSize: 15,
    fontWeight: '600'
  },
  dangerLabel: {
    color: DANGER
  },
  leftRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 16,
    paddingHorizontal: 16,
    paddingVertical: 14
  },
  leftDivider: {
    borderTopColor: '#e3e8f0',
    borderTopWidth: StyleSheet.hairlineWidth
  },
  leftCopy: {
    flex: 1,
    gap: 2
  },
  leftDate: {
    color: '#687086',
    fontSize: 13
  },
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
  pastedBlock: {
    gap: 10
  },
  pastedHint: {
    color: '#687086',
    fontSize: 13,
    lineHeight: 18
  },
  pastedCode: {
    backgroundColor: '#ffffff',
    borderColor: '#cdd5e1',
    borderRadius: 8,
    borderWidth: 1,
    color: '#1f2a44',
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 10,
    paddingVertical: 8
  },
  joining: {
    marginTop: 4
  },
  listSearch: {
    paddingBottom: 8,
    paddingHorizontal: 16,
    paddingTop: 10
  },
  search: {
    backgroundColor: '#f7f9fc',
    borderColor: '#c3cddb',
    borderRadius: 10,
    borderWidth: 1,
    color: '#1f2a44',
    fontSize: 16,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  listFound: {
    color: '#687086',
    fontSize: 12,
    paddingHorizontal: 4,
    paddingTop: 6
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
  sheetContent: {
    gap: 14,
    paddingBottom: 40,
    paddingHorizontal: 20,
    paddingTop: 18
  },
  sheetMesh: {
    color: '#1f2a44',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center'
  },
  sheetText: {
    color: '#687086',
    fontSize: 14,
    lineHeight: 20
  },
  sheetWarning: {
    color: '#9a5b00'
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
  },
  sheetHeader: {
    borderBottomColor: BROWSER_PALETTES.dark.border
  },
  // The light amber, as P2P Data's warnings have it on the dark page.
  sheetWarning: {
    color: '#e0b030'
  },
  search: {
    backgroundColor: BROWSER_PALETTES.dark.button,
    borderColor: '#52525b',
    color: BROWSER_PALETTES.dark.text
  }
})
