import { useEffect, useState, useRef } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  Platform,
  Animated,
  Clipboard,
  Easing,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { pickUploadFolder, pickUploads, type UploadAsset } from '../media/upload-gate'
import { discardHeicPreview, makeHeicPreview } from './heic-preview'
import ArrowLeftIcon from '../../assets/icons/bootstrap/arrow-left.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import CopyIcon from '../../assets/icons/bootstrap/copy.svg'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import DownloadIcon from '../../assets/icons/bootstrap/download.svg'
import PauseIcon from '../../assets/icons/bootstrap/pause-fill.svg'
import UploadIcon from '../../assets/icons/bootstrap/arrow-bar-up.svg'
import ClearIcon from '../../assets/icons/bootstrap/x-lg.svg'
import TrashIcon from '../../assets/icons/bootstrap/trash.svg'

import {
  RPC_DEVICE_SYNC_STATUS,
  RPC_HYPER_LIBRARY_DELETE,
  RPC_HYPER_LIBRARY_LIST,
  RPC_HYPER_LIBRARY_UPLOAD,
  RPC_HYPER_OFFLINE_KEEP,
  RPC_HYPER_OFFLINE_LIST,
  RPC_HYPER_OFFLINE_PAUSE,
  RPC_HYPER_OFFLINE_REMOVE,
  RPC_HYPER_OFFLINE_RESUME
} from '../../backend/rpc/commands.mjs'
import {
  recordHyperdriveRecent,
  removeHyperdriveRecent
} from './recents.mjs'
import {
  loadHyperdriveRecents,
  onHyperdriveRecentsCleared,
  persistHyperdriveRecents
} from './recents-store'
import { onLocalSealKey } from '../privacy/local-seal-key'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { tapFeedback } from '../haptics'
import { PublishedLinkSheet } from '../PublishedLinkSheet'
import { hasLinkedIdentity } from './linked-identity'
import { describeDeviceFile, numberLinkedDevices } from '../linked-devices.mjs'
import { msg, t, tKey, tp } from '../i18n/i18n.mjs'
import { itemMatches, showsSearch } from './list-filter.mjs'
import { hyperErrorText, isDriveNotFoundYet } from './drive-errors.mjs'

const hyperdriveIcon = require('../../assets/images/hyperdrive.png')

type RecentSource = 'fetched' | 'uploaded'
type ItemKind = 'file' | 'folder'
type RecentFilter = 'all' | RecentSource | ItemKind
type FolderFilter = 'all' | ItemKind
type UploadVisibility = 'public' | 'private' | 'device'
type UploadSource = 'files' | 'folder'

const IOS_ALERT_CLOSE_MS = 400
const IOS_SHEET_CLOSE_FALLBACK_MS = 1000

type HyperdriveItem = {
  type: 'directory' | 'file'
  name: string
  url: string
  path?: string
  driveKey?: string
  byteLength?: number
  openedAt?: number
  source?: RecentSource
  visibility?: UploadVisibility
  localUri?: string
  children?: HyperdriveItem[]
  // On which of your other devices it is, for a file from one of them.
  device?: { type: string, number: number | null }
  // Added there since you last looked.
  isNew?: boolean
}

// A file or folder at the top of a private drive one of your other devices
// writes, as the backend last listed it.
type DeviceFile = {
  type: 'directory' | 'file'
  name: string
  path: string
  url: string
  byteLength: number
  deviceId: string
  deviceType: 'phone' | 'desktop'
  new?: boolean
}

// How many show above Recent before See all.
const DEVICE_FILES_SHOWN = 3
const DEVICE_FILES_URL = 'peersky://p2p/hyperdrive/#your-devices'

type HyperOfflineItem = {
  driveKey: string
  path: string
  status: 'available' | 'downloading' | 'error' | 'paused' | 'waiting-for-wifi'
  downloadedBytes?: number
  totalBytes?: number
  percentage?: number
  error?: string
  code?: string
}

// What Try again does: the same Fetch, or the offline download again.
type HyperRetry = { kind: 'fetch', url: string, recordRecent: boolean } | { kind: 'offline' }

type Props = {
  // Bumped when a linked device comes or goes, or one of its drives changes.
  deviceSyncRevision?: number
  offlineNetworkAllowed: boolean
  isDark: boolean
  onCallRpc: (command: number, data?: Record<string, unknown>) => Promise<any>
  onOpenItem: (item: HyperdriveItem) => void
  onOpenLinkDevice: () => void
  onOpenUrl: (url: string) => void
  onStatus: (message: string) => void
}

type Palette = typeof lightPalette

const RECENT_FILTERS: Array<{ id: RecentFilter, label: string }> = [
  { id: 'all', label: msg('All') },
  { id: 'uploaded', label: msg('Uploaded') },
  { id: 'fetched', label: msg('Fetched') },
  { id: 'file', label: msg('Files') },
  { id: 'folder', label: msg('Folders') }
]

// A folder, or everything from your devices, shows files, folders or both.
const FOLDER_FILTERS: Array<{ id: FolderFilter, label: string }> = [
  { id: 'all', label: msg('All') },
  { id: 'file', label: msg('Files') },
  { id: 'folder', label: msg('Folders') }
]

function kindOfItem (item: HyperdriveItem): ItemKind {
  return item.type === 'directory' ? 'folder' : 'file'
}

export function HyperdriveScreen ({ deviceSyncRevision = 0, offlineNetworkAllowed, isDark, onCallRpc, onOpenItem, onOpenLinkDevice, onOpenUrl, onStatus }: Props) {
  const insets = useSafeAreaInsets()
  const [recents, setRecents] = useState<HyperdriveItem[]>(loadHyperdriveRecents)
  // Settings, P2P Data clears recents with this screen still open underneath.
  useEffect(() => onHyperdriveRecentsCleared(() => setRecents(loadHyperdriveRecents())), [])
  // Read again once the key that locks the list is known (privacy/local-seal-key.ts).
  useEffect(() => onLocalSealKey(() => setRecents(loadHyperdriveRecents())), [])
  const [items, setItems] = useState<HyperdriveItem[] | null>(null)
  const [location, setLocation] = useState<HyperdriveItem | null>(null)
  const [listingTruncated, setListingTruncated] = useState(false)
  const [recentFilter, setRecentFilter] = useState<RecentFilter>('all')
  const [filterVisible, setFilterVisible] = useState(false)
  // A folder's own filter and the search, both cleared for the next list.
  const [folderFilter, setFolderFilter] = useState<FolderFilter>('all')
  const [folderFilterVisible, setFolderFilterVisible] = useState(false)
  const [query, setQuery] = useState('')
  useEffect(() => {
    setQuery('')
    setFolderFilter('all')
    setFolderFilterVisible(false)
  }, [location?.url])
  const [fetchUrl, setFetchUrl] = useState('')
  const [busyAction, setBusyAction] = useState<'upload' | 'fetch' | 'delete' | null>(null)
  const [deletingUrl, setDeletingUrl] = useState<string | null>(null)
  // An error, and what Try again does beside it: only for a drive nobody who
  // has it answered for yet, which is how a new one looks for a minute.
  const [errorState, setErrorState] = useState<{ message: string, retry: HyperRetry | null } | null>(null)
  const error = errorState?.message ?? null
  const setError = (message: string | null, retry: HyperRetry | null = null) => {
    setErrorState(message === null ? null : { message, retry })
  }
  const [notice, setNotice] = useState<string | null>(null)
  const [isScanning, setIsScanning] = useState(false)
  // The last upload that can be shared, with where it went, so the sheet can
  // say who is able to open it.
  const [sharedUpload, setSharedUpload] = useState<{ item: HyperdriveItem, visibility: UploadVisibility, count: number } | null>(null)
  // iOS shows no share sheet over a sheet or an alert that is still closing:
  // Open it did nothing. An upload opened from one waits until it is gone.
  const openAfterSheet = useRef<HyperdriveItem | null>(null)
  function openOnceClosed (item: HyperdriveItem, fromSheet = false) {
    if (Platform.OS !== 'ios') {
      onOpenItem(item)
      return
    }
    if (fromSheet) openAfterSheet.current = item
    // The sheet says when it has closed (onDismiss); this is in case it never does.
    setTimeout(() => {
      if (fromSheet && openAfterSheet.current !== item) return
      openAfterSheet.current = null
      onOpenItem(item)
    }, fromSheet ? IOS_SHEET_CLOSE_FALLBACK_MS : IOS_ALERT_CLOSE_MS)
  }
  const [offlineItem, setOfflineItem] = useState<HyperOfflineItem | null>(null)
  const [offlineBusy, setOfflineBusy] = useState(false)
  const [offlineChecking, setOfflineChecking] = useState(false)
  const offlineRequestRef = useRef(0)
  const scanHandledRef = useRef(false)
  const [cameraPermission, requestCameraPermission] = useCameraPermissions()
  const palette = isDark ? darkPalette : lightPalette
  // The list before the search: a folder's, or Recent from where it came.
  const listedItems = items ?? recents.filter((item) => (
    recentFilter === 'all' || recentFilter === 'file' || recentFilter === 'folder' || item.source === recentFilter
  ))
  const kindFilter: FolderFilter = items
    ? folderFilter
    : recentFilter === 'file' || recentFilter === 'folder' ? recentFilter : 'all'
  // The search box comes up once the list passes ten, and stays while it
  // has something in it (list-filter.mjs).
  const searchShown = showsSearch(listedItems.length, query)
  const visibleItems = listedItems.filter((item) => itemMatches(
    { kind: kindOfItem(item), name: item.name },
    { kind: kindFilter, query: searchShown ? query : '' }
  ))
  const heading = items ? location?.name || t('Files') : t('Recent')
  const filterLabel = tKey(RECENT_FILTERS.find((filter) => filter.id === recentFilter)?.label || RECENT_FILTERS[0].label)
  const folderFilterLabel = tKey(FOLDER_FILTERS.find((filter) => filter.id === folderFilter)?.label || FOLDER_FILTERS[0].label)
  const offlineTarget = getOfflineTarget(location)

  // Private files from this person's other devices, which show up here on
  // their own once the devices have met. Read again whenever the backend says
  // a device or one of its drives changed.
  const [deviceFiles, setDeviceFiles] = useState<HyperdriveItem[]>([])
  const onCallRpcRef = useRef(onCallRpc)
  onCallRpcRef.current = onCallRpc
  // What your devices added since you last looked shows New, and keeps the
  // mark while this screen stays open once the backend has it as seen. Seen
  // only with the app in front: the screen stays put with PeerSky in the
  // background, and a file arriving then is not looked at.
  const seenNewFiles = useRef(new Set<string>())
  const [inFront, setInFront] = useState(0)
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') setInFront((value) => value + 1)
    })
    return () => listener.remove()
  }, [])
  useEffect(() => {
    let cancelled = false
    const markSeen = AppState.currentState === 'active'
    void onCallRpcRef.current(RPC_DEVICE_SYNC_STATUS, { markSeen }).then((response) => {
      if (cancelled || !response?.ok) return
      const numbered = numberLinkedDevices(Array.isArray(response.devices) ? response.devices : [])
      const files: DeviceFile[] = Array.isArray(response.files) ? response.files : []
      if (response.seen === true) {
        for (const file of files) if (file.new === true) seenNewFiles.current.add(file.url)
      }
      setDeviceFiles(files.map((file) => ({
        type: file.type,
        name: file.name,
        path: file.path,
        url: file.url,
        byteLength: file.byteLength,
        visibility: 'private',
        device: numbered.get(file.deviceId) || { type: file.deviceType === 'phone' ? 'phone' : 'desktop', number: null },
        isNew: file.new === true || seenNewFiles.current.has(file.url)
      })))
    }).catch(() => {})
    return () => { cancelled = true }
  }, [deviceSyncRevision, inFront])
  // The full list, open as if it were a folder, keeps up as files arrive.
  useEffect(() => {
    if (location?.url === DEVICE_FILES_URL) setItems(deviceFiles)
  }, [deviceFiles])

  function showAllDeviceFiles () {
    setLocation({ type: 'directory', name: t('From your devices'), url: DEVICE_FILES_URL })
    setItems(deviceFiles)
    setListingTruncated(false)
  }

  // A folder opens here, a file the way any other opens. Neither goes in Recent:
  // it is already listed above.
  async function openDeviceFile (item: HyperdriveItem) {
    if (item.type === 'directory') {
      await fetchLocation(item.url, false)
      return
    }
    onOpenItem(item)
  }

  useEffect(() => {
    const request = ++offlineRequestRef.current
    setOfflineItem(null)
    setOfflineBusy(false)
    if (!offlineTarget) {
      setOfflineChecking(false)
      return
    }

    setOfflineChecking(true)
    void loadOfflineState(offlineTarget, request, true)
    return () => { offlineRequestRef.current += 1 }
  }, [offlineTarget?.driveKey, offlineTarget?.path])

  useEffect(() => {
    if (!offlineTarget || (
      offlineItem?.status !== 'downloading' &&
      !(offlineNetworkAllowed && offlineItem?.status === 'waiting-for-wifi')
    )) return
    const request = offlineRequestRef.current
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const poll = async () => {
      await loadOfflineState(offlineTarget, request, false)
      if (!cancelled && request === offlineRequestRef.current) {
        timer = setTimeout(() => void poll(), 2000)
      }
    }

    timer = setTimeout(() => void poll(), 2000)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [offlineItem?.status, offlineNetworkAllowed, offlineTarget?.driveKey, offlineTarget?.path])

  async function loadOfflineState (target: { driveKey: string, path: string }, request: number, showLoading: boolean) {
    if (showLoading) setOfflineChecking(true)
    try {
      const response = await onCallRpc(RPC_HYPER_OFFLINE_LIST, target)
      if (request !== offlineRequestRef.current) return
      if (!response.ok) throw new Error(response.error || t('Unable to check offline availability.'))
      const match = (Array.isArray(response.items) ? response.items : []).find((item: HyperOfflineItem) => (
        item.driveKey === target.driveKey && item.path === target.path
      ))
      setOfflineItem(match || null)
      // A download that stopped while this page watched it says why.
      if (!showLoading && match?.status === 'error') {
        setError(hyperErrorText(match, t('Unable to update offline availability.')), isDriveNotFoundYet(match) ? { kind: 'offline' } : null)
      }
    } catch (offlineError) {
      if (request === offlineRequestRef.current) {
        setError(offlineError instanceof Error ? offlineError.message : String(offlineError))
      }
    } finally {
      if (showLoading && request === offlineRequestRef.current) setOfflineChecking(false)
    }
  }

  function updateOfflineFolder () {
    if (!offlineTarget || !location || offlineBusy) return
    if (offlineItem?.status === 'available') {
      Alert.alert(
        t('Remove offline copy?'),
        t('The folder will remain available from peers, but downloaded files will be removed from this device.'),
        [
          { text: t('Cancel'), style: 'cancel' },
          { text: t('Remove'), style: 'destructive', onPress: () => void runOfflineAction(RPC_HYPER_OFFLINE_REMOVE) }
        ]
      )
      return
    }

    const command = offlineItem?.status === 'downloading'
      ? RPC_HYPER_OFFLINE_PAUSE
      : offlineItem ? RPC_HYPER_OFFLINE_RESUME : RPC_HYPER_OFFLINE_KEEP
    void runOfflineAction(command)
  }

  async function runOfflineAction (command: number) {
    if (!offlineTarget || !location || offlineBusy) return
    const request = offlineRequestRef.current
    setOfflineBusy(true)
    setError(null)
    setNotice(null)

    try {
      const payload = command === RPC_HYPER_OFFLINE_KEEP
        ? { url: location.url, wait: false }
        : {
            driveKey: offlineTarget.driveKey,
            path: offlineTarget.path,
            // The progress row follows the download from here, and its end
            // (done, or nobody to download from) shows when it comes.
            ...(command === RPC_HYPER_OFFLINE_RESUME || command === RPC_HYPER_OFFLINE_KEEP ? { wait: false } : {})
          }
      const response = await onCallRpc(command, payload)
      if (request !== offlineRequestRef.current) return
      if (!response.ok) {
        setError(hyperErrorText(response, t('Unable to update offline availability.')), isDriveNotFoundYet(response) ? { kind: 'offline' } : null)
        return
      }
      setOfflineItem(response.item?.status === 'removed' ? null : response.item || null)
      if (response.warning) setNotice(response.warning)
      onStatus(response.item?.status === 'waiting-for-wifi'
        ? t('Offline download waiting for Wi-Fi')
        : getOfflineActionNotice(command))
    } catch (offlineError) {
      if (request === offlineRequestRef.current) {
        setError(offlineError instanceof Error ? offlineError.message : String(offlineError))
      }
    } finally {
      if (request === offlineRequestRef.current) setOfflineBusy(false)
    }
  }

  // Try again, for a drive not found yet: the same Fetch, or the offline
  // download picked up where it stopped.
  function retryAfterError () {
    const retry = errorState?.retry
    if (!retry) return
    if (retry.kind === 'fetch') void fetchLocation(retry.url, retry.recordRecent)
    else void runOfflineAction(offlineItem ? RPC_HYPER_OFFLINE_RESUME : RPC_HYPER_OFFLINE_KEEP)
  }

  function chooseUploadSource () {
    if (busyAction) return
    Alert.alert(
      t('Upload to Hyperdrive'),
      t('A folder keeps its files together. Everything in it is screened the same way single files are.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Files'), onPress: () => chooseUploadVisibility('files') },
        { text: t('Folder'), onPress: () => chooseUploadVisibility('folder') }
      ]
    )
  }

  function chooseUploadVisibility (source: UploadSource) {
    Alert.alert(
      t('Choose where to store the file'),
      t('Public files can be shared, and anyone with one public link may browse other files in your public drive. Private files are encrypted: they show up in Hyperdrive on your linked devices, the only ones that can open them, and the link is safe to share. This device only keeps files on this phone and never syncs.'),
      [
        // Android renders at most three buttons and silently drops the rest,
        // which is why Public was missing there. Back dismisses instead.
        ...(Platform.OS === 'android' ? [] : [{ text: t('Cancel'), style: 'cancel' as const }]),
        { text: t('Private'), onPress: () => choosePrivate(source) },
        { text: t('This device only'), onPress: () => void uploadFile('device', source) },
        { text: t('Public'), onPress: () => void uploadFile('public', source) }
      ],
      { cancelable: true }
    )
  }

  // Private files are encrypted with the key your desktop sends along with
  // your identity, so the desktop can open them too. Before that, the only
  // ways on are Link Device or Cancel: This device only is its own choice in
  // the list before, not a stand-in for Private.
  function choosePrivate (source: UploadSource) {
    if (hasLinkedIdentity()) {
      void uploadFile('private', source)
      return
    }
    Alert.alert(
      t('Link PeerSky Desktop first'),
      t('Private files are encrypted with your identity\'s key, so your desktop can open them too. Bring your identity over in Link Device, then upload again.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Link Device'), onPress: onOpenLinkDevice }
      ],
      { cancelable: true }
    )
  }

  async function uploadFile (visibility: UploadVisibility, source: UploadSource = 'files') {
    if (busyAction) return

    setError(null)
    setNotice(null)
    let assets: UploadAsset[] = []
    try {
      // Same gate as PeerChat and P2PMD either way: bounded batch, every file
      // screened before any of it is uploaded.
      assets = source === 'folder' ? await pickUploadFolder() : await pickUploads({ multiple: true })
    } catch (pickError) {
      setError(pickError instanceof Error ? pickError.message : String(pickError))
      return
    }
    if (assets.length === 0) return

    setBusyAction('upload')
    try {
      let lastItem = null
      // A folder gets its own link, which opens it whole.
      let folderItem: HyperdriveItem | null = null
      for (const [index, asset] of assets.entries()) {
        // A folder can carry fifty files. Without this the spinner is
        // indistinguishable from the app having hung.
        if (assets.length > 1) setNotice(t('Uploading {current} of {total}: {name}', { current: index + 1, total: assets.length, name: asset.name }))
        // An iPhone photo gets a JPEG copy in the drive for the viewer, which
        // cannot draw HEIC everywhere. If the copy fails the photo still goes.
        const preview = await makeHeicPreview(asset)
        let response
        try {
          response = await onCallRpc(RPC_HYPER_LIBRARY_UPLOAD, {
            name: asset.name,
            ...(asset.folder ? { folder: asset.folder } : {}),
            fileUri: asset.uri,
            byteLength: asset.size,
            visibility,
            ...(preview ? { previewUri: preview.uri, previewByteLength: preview.size } : {})
          })
        } finally {
          discardHeicPreview(preview)
        }
        if (!response.ok || !response.item) throw new Error(response.error || t('Upload failed.'))
        lastItem = { ...response.item, localUri: asset.uri }
        remember(lastItem, 'uploaded')
        if (!folderItem && asset.folder && typeof response.folderUrl === 'string') {
          folderItem = { type: 'directory', name: asset.folder.split('/')[0], url: response.folderUrl, visibility }
        }
      }
      if (!lastItem) return
      if (folderItem) {
        remember(folderItem, 'uploaded')
        lastItem = folderItem
      }

      onStatus(assets.length === 1
        ? t('Uploaded {name}', { name: lastItem.name })
        : tp({ one: 'Uploaded {count} file', other: 'Uploaded {count} files' }, assets.length))
      // A device-only file never leaves the phone, so there is no link to
      // pass on. Everything else gets the share sheet.
      if (visibility === 'device') {
        const openItem = lastItem
        Alert.alert(t('Saved on this phone'), getUploadSuccessMessage(visibility, lastItem), [
          { text: t('Done') },
          { text: t('Open'), onPress: () => openOnceClosed(openItem) }
        ])
      } else {
        setSharedUpload({ item: lastItem, visibility, count: assets.length })
      }
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : String(uploadError))
    } finally {
      setBusyAction(null)
    }
  }

  async function fetchLocation (targetUrl = fetchUrl, recordRecent = true) {
    if (busyAction) return
    const normalizedUrl = targetUrl.trim()
    if (!normalizedUrl.toLowerCase().startsWith('hyper://')) {
      setError(t('Enter a valid hyper:// URL.'))
      return
    }

    setBusyAction('fetch')
    setError(null)
    setNotice(null)
    try {
      const response = await onCallRpc(RPC_HYPER_LIBRARY_LIST, { url: normalizedUrl })
      if (!response.ok || !response.location) {
        setError(
          hyperErrorText(response, t('Unable to fetch Hyper data.')),
          isDriveNotFoundYet(response) ? { kind: 'fetch', url: normalizedUrl, recordRecent } : null
        )
        return
      }
      if (response.warning) setNotice(response.warning)
      const fetchedItems = Array.isArray(response.items) ? response.items : []
      if (recordRecent) {
        remember({
          ...response.location,
          children: response.location.type === 'directory' ? fetchedItems : undefined
        }, 'fetched')
      }
      setFetchUrl(response.location.url)
      if (response.location.type === 'directory') {
        setLocation(response.location)
        setItems(fetchedItems)
        setListingTruncated(response.truncated === true)
      } else {
        onOpenUrl(response.location.url)
      }
      onStatus(t('Fetched {name}', { name: response.location.name }))
    } catch (fetchError) {
      setError(fetchError instanceof Error ? fetchError.message : String(fetchError))
    } finally {
      setBusyAction(null)
    }
  }

  async function openItem (item: HyperdriveItem) {
    if (!items) {
      if (item.type === 'directory') {
        if (item.children) {
          remember(item, item.source || 'fetched')
          setLocation(item)
          setItems(item.children)
          setListingTruncated(false)
        } else {
          await fetchLocation(item.url)
        }
        return
      }
      remember(item, item.source || 'fetched')
      onOpenItem(item)
      return
    }

    if (item.type === 'directory') {
      await fetchLocation(item.url, false)
      return
    }
    onOpenItem(item)
  }

  function remember (item: HyperdriveItem, source: RecentSource) {
    setRecents((current) => {
      const next = recordHyperdriveRecent(current, { ...item, source }) as HyperdriveItem[]
      if (!persistHyperdriveRecents(next)) reportPersistenceFailure()
      return next
    })
  }

  function removeRecent (item: HyperdriveItem) {
    if (items) return
    Alert.alert(t('Remove from Recent?'), item.name, [
      { text: t('Cancel'), style: 'cancel' },
      {
        text: t('Remove'),
        style: 'destructive',
        onPress: () => setRecents((current) => {
          const next = removeHyperdriveRecent(current, item.url) as HyperdriveItem[]
          if (!persistHyperdriveRecents(next)) reportPersistenceFailure()
          return next
        })
      }
    ])
  }

  // Delete on an upload: it goes from the drive it was uploaded to, and from
  // Recent. Taking it off Recent alone is the long press.
  function deleteUpload (item: HyperdriveItem) {
    if (busyAction) return
    Alert.alert(t('Delete {name}?', { name: item.name }), deleteUploadMessage(item), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Delete'), style: 'destructive', onPress: () => void confirmDeleteUpload(item) }
    ])
  }

  async function confirmDeleteUpload (item: HyperdriveItem) {
    setBusyAction('delete')
    setDeletingUrl(item.url)
    setError(null)
    setNotice(null)
    try {
      const response = await onCallRpc(RPC_HYPER_LIBRARY_DELETE, { url: item.url })
      if (!response.ok) throw new Error(response.error)
      setRecents((current) => {
        const next = removeHyperdriveRecent(current, item.url) as HyperdriveItem[]
        if (!persistHyperdriveRecents(next)) reportPersistenceFailure()
        return next
      })
      setNotice(t('{name} was deleted.', { name: item.name }))
      onStatus(t('{name} was deleted.', { name: item.name }))
    } catch {
      setError(t('Unable to delete {name}.', { name: item.name }))
    } finally {
      setBusyAction(null)
      setDeletingUrl(null)
    }
  }

  async function openScanner () {
    const permission = cameraPermission?.granted ? cameraPermission : await requestCameraPermission()
    if (!permission.granted) {
      setError(t('Camera permission is required to scan a Hyper URL.'))
      return
    }
    scanHandledRef.current = false
    setIsScanning(true)
  }

  function reportPersistenceFailure () {
    setTimeout(() => setError(t('Recent items could not be saved on this device.')), 0)
  }

  function copyItemUrl (item: HyperdriveItem) {
    try {
      Clipboard.setString(item.url)
      setError(null)
      setNotice(t('Hyper URL copied.'))
      onStatus(t('Copied {name} URL', { name: item.name }))
    } catch (copyError) {
      setError(copyError instanceof Error ? copyError.message : String(copyError))
    }
  }

  const libraryItems = visibleItems.length > 0
    ? visibleItems.map((item) => (
      <View key={item.url} style={[styles.item, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel={withNew(item, item.type === 'directory'
            ? t('Folder {name}', { name: item.name })
            : t('File {name}', { name: item.name }))}
          onLongPress={() => {
            tapFeedback()
            removeRecent(item)
          }}
          onPress={() => void openItem(item)}
          style={({ pressed }) => [styles.itemOpen, pressed ? styles.pressed : null]}
        >
          {item.type === 'directory' ? <FolderIcon color={palette.folder} /> : <FilePreview item={item} palette={palette} />}
          <View style={styles.itemCopy}>
            <ItemName item={item} palette={palette} />
            <Text numberOfLines={1} style={[styles.itemMeta, { color: palette.muted }]}>
              {items ? formatItemMeta(item) : formatRecentMeta(item)}
            </Text>
          </View>
          <ChevronRightIcon
            width={18}
            height={18}
            color={palette.muted}
            style={item.visibility === 'private' ? styles.privateItemChevron : undefined}
          />
        </Pressable>
        {item.visibility !== 'private' && item.visibility !== 'device' && (
          <Pressable
            accessibilityLabel={t('Copy {name} Hyper URL', { name: item.name })}
            accessibilityRole='button'
            hitSlop={6}
            onPress={() => copyItemUrl(item)}
            style={({ pressed }) => [styles.copyButton, pressed ? styles.pressed : null]}
          >
            <CopyIcon width={18} height={18} color={palette.secondaryText} />
          </Pressable>
        )}
        {!items && item.source === 'uploaded' && (
          <Pressable
            accessibilityLabel={t('Delete {title}', { title: item.name })}
            accessibilityRole='button'
            disabled={Boolean(busyAction)}
            hitSlop={6}
            onPress={() => deleteUpload(item)}
            style={({ pressed }) => [styles.copyButton, pressed ? styles.pressed : null, busyAction ? styles.disabled : null]}
          >
            {deletingUrl === item.url ? <ActivityIndicator color={palette.danger} /> : <TrashIcon width={18} height={18} color={palette.danger} />}
          </Pressable>
        )}
      </View>
    ))
    : listedItems.length > 0
      ? (
        // Nothing left after the search or the filter, rather than nothing at all.
        <Text accessibilityLiveRegion='polite' style={[styles.noMatches, { color: palette.muted }]}>
          {searchShown && query.trim()
            ? t('Nothing here matches "{query}".', { query: query.trim() })
            : kindFilter === 'folder' ? t('No folders here.') : t('No files here.')}
        </Text>
        )
      : (
        <View style={styles.empty}>
          <Image source={hyperdriveIcon} style={styles.emptyIcon} />
          <Text style={[styles.emptyTitle, { color: palette.text }]}>{t('Nothing here yet')}</Text>
          <Text style={[styles.emptyCopy, { color: palette.muted }]}>{t('Upload a file or fetch a Hyper URL to get started.')}</Text>
        </View>
        )

  const pageContent = (
    <>
      <View style={styles.appHeader}>
        <Image source={hyperdriveIcon} style={styles.appIcon} />
        <View style={styles.appHeaderCopy}>
          <Text style={[styles.appTitle, { color: palette.text }]}>Hyperdrive</Text>
          <Text style={[styles.helperText, { color: palette.muted }]}>{t('Upload and fetch files over Hyper.')}</Text>
        </View>
      </View>

      <View style={styles.setupBlock}>
        <Text style={[styles.setupTitle, { color: palette.text }]}>{t('Upload a file')}</Text>
        <Text style={[styles.helperText, { color: palette.muted }]}>{t('Publish a file from this device.')}</Text>
        <Pressable
          accessibilityRole='button'
          disabled={Boolean(busyAction)}
          onPress={chooseUploadSource}
          style={({ pressed }) => [styles.primaryAction, { backgroundColor: palette.accent }, pressed ? styles.pressed : null, busyAction ? styles.disabled : null]}
        >
          {busyAction === 'upload' ? <ActivityIndicator color='#ffffff' /> : <UploadIcon width={20} height={20} color='#ffffff' />}
          <Text style={styles.primaryActionText}>{t('Choose file')}</Text>
        </Pressable>
      </View>

      <View style={styles.dividerRow}>
        <View style={[styles.dividerLine, { backgroundColor: palette.border }]} />
        <Text style={[styles.dividerText, { color: palette.muted }]}>{t('or fetch')}</Text>
        <View style={[styles.dividerLine, { backgroundColor: palette.border }]} />
      </View>

      <View style={styles.setupBlock}>
        <Text style={[styles.fieldLabel, { color: palette.muted }]}>{t('Hyper address')}</Text>
        <Text style={[styles.helperText, { color: palette.muted }]}>{t('Paste a hyper:// URL or scan one from another device.')}</Text>
        <TextInput
          autoCapitalize='none'
          autoCorrect={false}
          placeholder='hyper://...'
          placeholderTextColor={palette.placeholder}
          value={fetchUrl}
          onChangeText={setFetchUrl}
          onSubmitEditing={() => void fetchLocation()}
          style={[styles.input, { color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
        />
        <View style={styles.fetchActions}>
          <Pressable
            accessibilityRole='button'
            disabled={Boolean(busyAction)}
            style={({ pressed }) => [styles.secondaryAction, { borderColor: palette.border }, pressed ? styles.pressed : null, busyAction ? styles.disabled : null]}
            onPress={() => void openScanner()}
          >
            <Text style={[styles.secondaryActionText, { color: palette.secondaryText }]}>{t('Scan QR')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole='button'
            disabled={Boolean(busyAction) || !fetchUrl.trim()}
            style={({ pressed }) => [styles.fetchButton, { backgroundColor: palette.fetch }, pressed ? styles.pressed : null, busyAction || !fetchUrl.trim() ? styles.disabled : null]}
            onPress={() => void fetchLocation()}
          >
            {busyAction === 'fetch' ? <ActivityIndicator color={palette.fetchText} /> : <DownloadIcon width={19} height={19} color={palette.fetchText} />}
            <Text style={[styles.fetchButtonText, { color: palette.fetchText }]}>{t('Fetch')}</Text>
          </Pressable>
        </View>
      </View>

      {errorState && (
        <View style={styles.error}>
          <Text selectable style={styles.errorText}>{errorState.message}</Text>
          {errorState.retry && (
            <Pressable
              accessibilityRole='button'
              disabled={Boolean(busyAction) || offlineBusy}
              style={({ pressed }) => [styles.errorRetry, pressed ? styles.pressed : null, busyAction || offlineBusy ? styles.disabled : null]}
              onPress={retryAfterError}
            >
              <Text style={styles.errorRetryText}>{t('Try again')}</Text>
            </Pressable>
          )}
        </View>
      )}
      {notice && <Text style={[styles.notice, { color: palette.noticeText, backgroundColor: palette.notice }]}>{notice}</Text>}

      {!items && deviceFiles.length > 0 && (
        <View style={styles.deviceFiles}>
          <View style={styles.libraryHeader}>
            <Text numberOfLines={1} style={[styles.heading, { color: palette.text }]}>{t('From your devices')}</Text>
            {deviceFiles.length > DEVICE_FILES_SHOWN && (
              <Pressable
                accessibilityLabel={tp({ one: 'See all {count} file from your devices', other: 'See all {count} files from your devices' }, deviceFiles.length)}
                accessibilityRole='button'
                hitSlop={8}
                onPress={showAllDeviceFiles}
                style={({ pressed }) => [styles.seeAll, pressed ? styles.pressed : null]}
              >
                <Text style={[styles.seeAllText, { color: palette.accent }]}>{t('See all')}</Text>
              </Pressable>
            )}
          </View>
          {deviceFiles.slice(0, DEVICE_FILES_SHOWN).map((item) => (
            <View key={item.url} style={[styles.item, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={withNew(item, item.type === 'directory'
                  ? t('Folder {name}, {details}', { name: item.name, details: formatItemMeta(item) })
                  : t('File {name}, {details}', { name: item.name, details: formatItemMeta(item) }))}
                onPress={() => void openDeviceFile(item)}
                style={({ pressed }) => [styles.itemOpen, pressed ? styles.pressed : null]}
              >
                {item.type === 'directory' ? <FolderIcon color={palette.folder} /> : <FilePreview item={item} palette={palette} />}
                <View style={styles.itemCopy}>
                  <ItemName item={item} palette={palette} />
                  <Text numberOfLines={1} style={[styles.itemMeta, { color: palette.muted }]}>{formatItemMeta(item)}</Text>
                </View>
                <ChevronRightIcon width={18} height={18} color={palette.muted} style={styles.privateItemChevron} />
              </Pressable>
            </View>
          ))}
        </View>
      )}

      <View style={styles.libraryHeader}>
        {items && (
          <Pressable
            accessibilityLabel={t('Back to Recent')}
            accessibilityRole='button'
            hitSlop={8}
            onPress={() => {
              setItems(null)
              setLocation(null)
              setListingTruncated(false)
            }}
            style={({ pressed }) => [styles.backButton, pressed ? styles.pressed : null]}
          >
            <ArrowLeftIcon width={20} height={20} color={palette.text} />
          </Pressable>
        )}
        <Text numberOfLines={1} style={[styles.heading, { color: palette.text }]}>{heading}</Text>
        {items && offlineTarget && (items.length > 0 || offlineItem) && (
          <Pressable
            accessibilityLabel={getOfflineActionLabel(offlineItem)}
            accessibilityRole='button'
            disabled={offlineBusy || offlineChecking}
            onPress={updateOfflineFolder}
            style={({ pressed }) => [
              styles.offlineButton,
              { backgroundColor: palette.surface, borderColor: palette.border },
              pressed ? styles.pressed : null,
              offlineBusy || offlineChecking ? styles.disabled : null
            ]}
          >
            {offlineBusy || offlineChecking
              ? <ActivityIndicator color={palette.secondaryText} size='small' />
              : <OfflineActionIcon item={offlineItem} color={palette.secondaryText} />}
            <Text numberOfLines={1} style={[styles.offlineButtonText, { color: palette.secondaryText }]}>
              {getOfflineActionLabel(offlineItem)}
            </Text>
          </Pressable>
        )}
        {!items && recents.length > 0 && (
          <View style={styles.dropdownWrap}>
            <Pressable
              accessibilityLabel={t('Filter Recent, currently {filter}', { filter: filterLabel })}
              accessibilityRole='button'
              accessibilityState={{ expanded: filterVisible }}
              onPress={() => setFilterVisible((visible) => !visible)}
              style={({ pressed }) => [styles.filterButton, { backgroundColor: palette.surface, borderColor: palette.border }, pressed ? styles.pressed : null]}
            >
              <Text style={[styles.filterLabel, { color: palette.text }]}>{filterLabel}</Text>
              <ChevronRightIcon width={14} height={14} color={palette.muted} style={styles.dropdownChevron} />
            </Pressable>
            {filterVisible && (
              <View style={[styles.filterMenu, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                {RECENT_FILTERS.map((filter) => (
                  <Pressable
                    accessibilityRole='button'
                    key={filter.id}
                    onPress={() => {
                      setRecentFilter(filter.id)
                      setFilterVisible(false)
                    }}
                    style={({ pressed }) => [styles.filterOption, pressed ? styles.pressed : null]}
                  >
                    <Text style={[styles.filterOptionLabel, { color: filter.id === recentFilter ? palette.accent : palette.text }]}>{tKey(filter.label)}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        )}
      </View>
      {offlineItem?.status === 'downloading' && (
        <View style={styles.offlineProgressRow}>
          <OfflineProgressBar
            color={palette.accent}
            percentage={offlineItem.percentage}
            trackColor={palette.border}
          />
          <Text style={[styles.offlineProgressText, { color: palette.muted }]}>
            {Number.isFinite(offlineItem.percentage) ? t('{percent}%', { percent: Number(offlineItem.percentage) }) : t('Downloading')}
          </Text>
        </View>
      )}
      {((items && items.length > 0) || searchShown) && (
        <View style={styles.listTools}>
          {searchShown && (
            <View style={[styles.searchBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <TextInput
                accessibilityLabel={t('Search by name')}
                autoCapitalize='none'
                autoCorrect={false}
                clearButtonMode='never'
                onChangeText={setQuery}
                placeholder={t('Search by name')}
                placeholderTextColor={palette.placeholder}
                returnKeyType='search'
                style={[styles.searchInput, { color: palette.text }]}
                value={query}
              />
              {query.length > 0 && (
                <Pressable
                  accessibilityLabel={t('Clear search')}
                  accessibilityRole='button'
                  hitSlop={8}
                  onPress={() => setQuery('')}
                  style={({ pressed }) => [styles.clearSearch, pressed ? styles.pressed : null]}
                >
                  <ClearIcon width={14} height={14} color={palette.muted} />
                </Pressable>
              )}
            </View>
          )}
          {items && items.length > 0 && (
            <View style={[styles.dropdownWrap, searchShown ? null : styles.toolsEnd]}>
              <Pressable
                accessibilityLabel={t('Filter the list, currently {filter}', { filter: folderFilterLabel })}
                accessibilityRole='button'
                accessibilityState={{ expanded: folderFilterVisible }}
                onPress={() => setFolderFilterVisible((visible) => !visible)}
                style={({ pressed }) => [styles.filterButton, { backgroundColor: palette.surface, borderColor: palette.border }, pressed ? styles.pressed : null]}
              >
                <Text style={[styles.filterLabel, { color: palette.text }]}>{folderFilterLabel}</Text>
                <ChevronRightIcon width={14} height={14} color={palette.muted} style={styles.dropdownChevron} />
              </Pressable>
              {folderFilterVisible && (
                <View style={[styles.filterMenu, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  {FOLDER_FILTERS.map((filter) => (
                    <Pressable
                      accessibilityRole='button'
                      key={filter.id}
                      onPress={() => {
                        setFolderFilter(filter.id)
                        setFolderFilterVisible(false)
                      }}
                      style={({ pressed }) => [styles.filterOption, pressed ? styles.pressed : null]}
                    >
                      <Text style={[styles.filterOptionLabel, { color: filter.id === folderFilter ? palette.accent : palette.text }]}>{tKey(filter.label)}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>
      )}
      {listingTruncated && <Text style={[styles.limitNote, { color: palette.muted }]}>{t('Showing a partial directory listing.')}</Text>}

      <View style={styles.listContent}>{libraryItems}</View>

      <PublishedLinkSheet
        isDark={isDark}
        message={sharedUpload ? getUploadSuccessMessage(sharedUpload.visibility, sharedUpload.item) : ''}
        shareTitle={sharedUpload?.item.name || t('Hyperdrive file')}
        title={sharedUpload && sharedUpload.count > 1
          ? tp({ one: '{count} file uploaded', other: '{count} files uploaded' }, sharedUpload.count)
          : t('Uploaded')}
        url={sharedUpload?.item.url || null}
        visible={sharedUpload !== null}
        onClose={() => setSharedUpload(null)}
        onOpen={() => {
          const item = sharedUpload?.item
          setSharedUpload(null)
          if (item) openOnceClosed(item, true)
        }}
        onDismiss={() => {
          const item = openAfterSheet.current
          openAfterSheet.current = null
          if (item) onOpenItem(item)
        }}
      />

      <Modal supportedOrientations={MODAL_ORIENTATIONS} visible={isScanning} animationType='fade' onRequestClose={() => setIsScanning(false)}>
        {/* Its own root view on iOS: without a provider the overlay got no insets. */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <View style={styles.scanner}>
          {isScanning && (
            <CameraView
              style={StyleSheet.absoluteFillObject}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => {
                if (scanHandledRef.current) return
                scanHandledRef.current = true
                setIsScanning(false)
                setFetchUrl(data)
                void fetchLocation(data)
              }}
            />
          )}
          <SafeAreaView style={styles.scannerOverlay} edges={['top', 'right', 'bottom', 'left']}>
            <View pointerEvents='none' style={styles.scanGuide}>
              <View style={[styles.scanCorner, styles.scanTopLeft]} />
              <View style={[styles.scanCorner, styles.scanTopRight]} />
              <View style={[styles.scanCorner, styles.scanBottomLeft]} />
              <View style={[styles.scanCorner, styles.scanBottomRight]} />
            </View>
            <Text style={styles.scanHint}>{t('Align the Hyper QR code inside the frame')}</Text>
            {/* Placed absolutely, it ignores the safe area's padding, so the
                insets are added here or it sits on the status bar. */}
            <Pressable style={[styles.scannerClose, { right: 16 + insets.right, top: 12 + insets.top }]} onPress={() => setIsScanning(false)}>
              <Text style={styles.scannerCloseText}>{t('Cancel')}</Text>
            </Pressable>
          </SafeAreaView>
        </View>
        </SafeAreaProvider>
      </Modal>
    </>
  )

  // The whole page scrolls, in either orientation. Only Recent used to, below
  // everything else, and with files from your devices above it there was no
  // room left to scroll it in. The filter's menu hangs below its button, so
  // while it is open the page keeps room for it under the last file.
  return (
    <ScrollView
      contentContainerStyle={[styles.page, filterVisible || folderFilterVisible ? styles.pageMenuRoom : null]}
      keyboardDismissMode='on-drag'
      keyboardShouldPersistTaps='handled'
      style={[styles.pageScroll, { backgroundColor: palette.background }]}
    >
      {pageContent}
    </ScrollView>
  )
}

function FolderIcon ({ color }: { color: string }) {
  return (
    <View style={styles.folderWrap}>
      <View style={[styles.folderTab, { backgroundColor: color }]} />
      <View style={[styles.folderBody, { backgroundColor: color }]} />
    </View>
  )
}

function FilePreview ({ item, palette }: { item: HyperdriveItem, palette: Palette }) {
  const extension = item.name.includes('.') ? item.name.split('.').pop()?.slice(0, 5).toUpperCase() : t('FILE')
  return (
    <View style={[styles.filePreview, { backgroundColor: palette.file }]}>
      <View style={[styles.fileFold, { borderTopColor: palette.surface }]} />
      <Text style={[styles.fileExtension, { color: palette.text }]}>{extension}</Text>
    </View>
  )
}

function OfflineActionIcon ({ item, color }: { item: HyperOfflineItem | null, color: string }) {
  if (item?.status === 'available') return <CheckIcon width={16} height={16} color={color} />
  if (item?.status === 'downloading') return <PauseIcon width={16} height={16} color={color} />
  return <DownloadIcon width={16} height={16} color={color} />
}

function OfflineProgressBar ({ color, percentage, trackColor }: { color: string, percentage?: number, trackColor: string }) {
  const progress = useRef(new Animated.Value(0)).current
  const [trackWidth, setTrackWidth] = useState(0)
  const indicatorWidth = Math.max(48, trackWidth * 0.28)
  const determinatePercentage = Number.isFinite(percentage)
    ? Math.max(0, Math.min(100, Number(percentage)))
    : null

  useEffect(() => {
    if (determinatePercentage !== null) return
    const animation = Animated.loop(Animated.timing(progress, {
      duration: 1100,
      easing: Easing.inOut(Easing.ease),
      toValue: 1,
      useNativeDriver: true
    }))
    animation.start()
    return () => animation.stop()
  }, [determinatePercentage, progress])

  return (
    <View
      accessibilityLabel={t('Downloading for offline use')}
      accessibilityRole='progressbar'
      accessibilityValue={determinatePercentage === null ? undefined : { min: 0, max: 100, now: determinatePercentage }}
      onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}
      style={[styles.offlineProgressTrack, { backgroundColor: trackColor }]}
    >
      {determinatePercentage === null
        ? (
          <Animated.View
            style={[
              styles.offlineProgressIndicator,
              {
                backgroundColor: color,
                transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-indicatorWidth, trackWidth] }) }],
                width: indicatorWidth
              }
            ]}
          />
          )
        : (
          <View
            style={[
              styles.offlineProgressIndicator,
              { backgroundColor: color, width: `${determinatePercentage}%` }
            ]}
          />
          )}
    </View>
  )
}

function getOfflineActionLabel (item: HyperOfflineItem | null) {
  if (!item) return t('Keep offline')
  if (item.status === 'available') return t('Remove offline')
  if (item.status === 'downloading') return t('Pause')
  if (item.status === 'waiting-for-wifi') return t('Waiting for Wi-Fi')
  return t('Resume')
}

function getOfflineActionNotice (command: number) {
  if (command === RPC_HYPER_OFFLINE_PAUSE) return t('Offline download paused')
  if (command === RPC_HYPER_OFFLINE_REMOVE) return t('Offline copy removed')
  return t('Offline download started')
}

function getOfflineTarget (item: HyperdriveItem | null) {
  if (!item || item.type !== 'directory') return null
  let path = item.path === '/' || item.path?.endsWith('/') ? item.path : null
  let driveKey = item.driveKey?.toLowerCase()

  try {
    const parsed = new URL(item.url)
    if (!driveKey) {
      driveKey = parsed.hostname.toLowerCase()
    }
    if (!path) {
      const pathname = decodeURIComponent(parsed.pathname)
      path = pathname === '/' || pathname.endsWith('/') ? pathname : null
    }
  } catch {
    if (!driveKey || !path) return null
  }

  if (!path || !/^(?:[a-f0-9]{64}|[ybndrfg8ejkmcpqxot1uwisza345h769]{52})$/.test(driveKey)) return null
  return { driveKey, path }
}

// What a screen reader says of a row, with New after it when it is.
function withNew (item: HyperdriveItem, label: string) {
  return item.isNew ? `${label}${t(', ')}${t('New')}` : label
}

function ItemName ({ item, palette }: { item: HyperdriveItem, palette: Palette }) {
  return (
    <View style={styles.itemNameRow}>
      <Text numberOfLines={1} style={[styles.itemName, styles.itemNameText, { color: palette.text }]}>{item.name}</Text>
      {item.isNew && (
        <View style={[styles.newBadge, { backgroundColor: palette.accent }]}>
          <Text style={styles.newBadgeText}>{t('New')}</Text>
        </View>
      )}
    </View>
  )
}

function formatItemMeta (item: HyperdriveItem) {
  const size = item.type === 'directory' ? t('Folder') : formatBytes(item.byteLength || 0)
  return item.device ? describeDeviceFile(item.device, size) : size
}

function formatRecentMeta (item: HyperdriveItem) {
  const source = item.source === 'uploaded' ? t('Uploaded') : t('Fetched')
  const visibility = item.visibility === 'private'
    ? t('Private')
    : item.visibility === 'public' ? t('Public')
      : item.visibility === 'device' ? t('This device only') : null
  const details = visibility ? `${source} - ${visibility}` : source
  if (!item.openedAt) return details
  return `${details} - ${new Date(item.openedAt).toLocaleDateString()}`
}

function deleteUploadMessage (item: HyperdriveItem) {
  if (item.visibility === 'private') return t('It is deleted from this device and from your other devices, and its space is freed. This cannot be undone.')
  if (item.visibility === 'public') return t('It is deleted from this device and its space is freed. Copies other people already have stay with them. This cannot be undone.')
  return t('It is deleted from this device and its space is freed. This cannot be undone.')
}

function getUploadSuccessMessage (visibility: UploadVisibility, _item: HyperdriveItem) {
  if (visibility === 'device') return t('Stored on this device only. It never syncs. A backup from Settings > Link Device keeps a copy if this phone is lost.')
  if (visibility === 'private') return t('Encrypted. It shows up in Hyperdrive on your linked devices, the only ones that can open it, and the link is safe to share.')
  return t('Share it with other peers! Anyone with the link can open it, straight from this phone. Keep PeerSky open while they grab it.')
}

function formatBytes (bytes: number) {
  if (!bytes) return t('File')
  if (bytes < 1024) return t('{size} B', { size: bytes })
  if (bytes < 1024 * 1024) return t('{size} KB', { size: Math.round(bytes / 1024) })
  return t('{size} MB', { size: (bytes / (1024 * 1024)).toFixed(1) })
}

const lightPalette = {
  background: '#f5f7fb', surface: '#ffffff', border: '#dce3ee', text: '#172033', muted: '#68758a', placeholder: '#8b96a8', accent: '#2f80ed', secondaryText: '#286fc9', fetch: '#dff5e9', fetchText: '#226346', notice: '#e5f2ff', noticeText: '#245d9d', folder: '#68d7cb', file: '#e7edf6', danger: '#c62f45'
}
const darkPalette = {
  background: '#1f2027', surface: '#262832', border: '#383b46', text: '#f1f2f7', muted: '#a2a8bb', placeholder: '#6f7484', accent: '#2f80ed', secondaryText: '#9ec5ff', fetch: '#1d513d', fetchText: '#c6f6df', notice: '#203a56', noticeText: '#c7e2ff', folder: '#68d7cb', file: '#30333f', danger: '#ff8b9c'
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, gap: 18, paddingHorizontal: 18, paddingTop: 12 },
  pageMenuRoom: { paddingBottom: 140 },
  pageScroll: { flex: 1 },
  appHeader: { alignItems: 'flex-start', flexDirection: 'row', gap: 10 },
  appIcon: { borderRadius: 10, height: 44, width: 44 },
  appHeaderCopy: { flex: 1, gap: 3 },
  appTitle: { fontSize: 18, fontWeight: '700' },
  helperText: { fontSize: 13, lineHeight: 19 },
  setupBlock: { gap: 10 },
  setupTitle: { fontSize: 15, fontWeight: '700' },
  fieldLabel: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
  primaryAction: { alignItems: 'center', borderRadius: 10, flexDirection: 'row', gap: 9, justifyContent: 'center', minHeight: 48, paddingHorizontal: 14, paddingVertical: 12 },
  primaryActionText: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  dividerRow: { alignItems: 'center', flexDirection: 'row', gap: 10, marginVertical: 2 },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
  input: { borderRadius: 10, borderWidth: 1, fontSize: 14, paddingHorizontal: 12, paddingVertical: 11 },
  fetchActions: { flexDirection: 'row', gap: 10 },
  secondaryAction: { alignItems: 'center', borderRadius: 10, borderWidth: 1, flex: 1, justifyContent: 'center', minHeight: 46, paddingHorizontal: 14 },
  secondaryActionText: { fontSize: 13, fontWeight: '800' },
  fetchButton: { alignItems: 'center', borderRadius: 10, flex: 1, flexDirection: 'row', gap: 8, justifyContent: 'center', minHeight: 46, paddingHorizontal: 14 },
  fetchButtonText: { fontSize: 14, fontWeight: '800' },
  error: { backgroundColor: '#4b2430', borderColor: '#8f4c60', borderRadius: 10, borderWidth: 1, gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  errorText: { color: '#ffd6df', fontSize: 13, lineHeight: 18 },
  errorRetry: { alignSelf: 'flex-start', borderColor: '#ffd6df', borderRadius: 8, borderWidth: 1, minHeight: 34, justifyContent: 'center', paddingHorizontal: 12 },
  errorRetryText: { color: '#ffd6df', fontSize: 13, fontWeight: '700' },
  notice: { borderRadius: 10, fontSize: 13, fontWeight: '600', paddingHorizontal: 12, paddingVertical: 10 },
  libraryHeader: { alignItems: 'center', flexDirection: 'row', minHeight: 46, zIndex: 20 },
  heading: { flex: 1, fontSize: 20, fontWeight: '700' },
  offlineButton: { alignItems: 'center', borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: 5, minHeight: 38, paddingHorizontal: 9 },
  offlineButtonText: { fontSize: 11, fontWeight: '700' },
  offlineProgressRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  offlineProgressText: { fontSize: 11, fontVariant: ['tabular-nums'], minWidth: 34, textAlign: 'right' },
  offlineProgressTrack: { borderRadius: 2, flex: 1, height: 3, overflow: 'hidden' },
  offlineProgressIndicator: { borderRadius: 2, height: 3 },
  backButton: { alignItems: 'center', height: 40, justifyContent: 'center', marginRight: 6, width: 34 },
  dropdownWrap: { position: 'relative', zIndex: 30 },
  filterButton: { alignItems: 'center', borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: 9, minWidth: 112, paddingHorizontal: 12, paddingVertical: 9 },
  filterLabel: { flex: 1, fontSize: 13, fontWeight: '700' },
  dropdownChevron: { transform: [{ rotate: '90deg' }] },
  filterMenu: { borderRadius: 10, borderWidth: 1, elevation: 8, minWidth: 140, overflow: 'hidden', position: 'absolute', right: 0, shadowColor: '#000000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.25, shadowRadius: 10, top: 44, zIndex: 40 },
  filterOption: { justifyContent: 'center', minHeight: 44, paddingHorizontal: 14 },
  filterOptionLabel: { fontSize: 14, fontWeight: '600' },
  limitNote: { fontSize: 12, marginBottom: 4 },
  listContent: { gap: 8, paddingBottom: 36 },
  deviceFiles: { gap: 8, marginBottom: 6 },
  seeAll: { justifyContent: 'center', minHeight: 36, paddingHorizontal: 4 },
  seeAllText: { fontSize: 14, fontWeight: '700' },
  item: { alignItems: 'center', borderRadius: 10, borderWidth: 1, flexDirection: 'row', minHeight: 62 },
  itemOpen: { alignItems: 'center', flex: 1, flexDirection: 'row', minHeight: 60, paddingLeft: 12, paddingVertical: 8 },
  itemCopy: { flex: 1, gap: 4, marginHorizontal: 13 },
  itemName: { fontSize: 15, fontWeight: '600' },
  itemNameRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  itemNameText: { flexShrink: 1 },
  newBadge: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  newBadgeText: { color: '#ffffff', fontSize: 11, fontWeight: '800' },
  listTools: { alignItems: 'center', flexDirection: 'row', gap: 10, zIndex: 19 },
  toolsEnd: { marginLeft: 'auto' },
  searchBox: { alignItems: 'center', borderRadius: 10, borderWidth: 1, flex: 1, flexDirection: 'row', minHeight: 44, paddingLeft: 12 },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 10 },
  clearSearch: { alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingHorizontal: 12 },
  noMatches: { fontSize: 14, lineHeight: 20, paddingVertical: 24, textAlign: 'center' },
  itemMeta: { fontSize: 12 },
  privateItemChevron: { marginRight: 16 },
  copyButton: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  folderWrap: { height: 34, justifyContent: 'flex-end', width: 42 },
  folderTab: { borderTopLeftRadius: 4, borderTopRightRadius: 4, height: 8, left: 3, position: 'absolute', top: 1, width: 19 },
  folderBody: { borderRadius: 6, height: 28, width: 42 },
  filePreview: { alignItems: 'center', borderRadius: 6, height: 42, justifyContent: 'center', overflow: 'hidden', width: 40 },
  fileFold: { position: 'absolute', right: 0, top: 0, width: 0, height: 0, borderLeftWidth: 10, borderTopWidth: 10, borderLeftColor: 'transparent' },
  fileExtension: { fontSize: 9, fontWeight: '800' },
  empty: { alignItems: 'center', paddingHorizontal: 30, paddingTop: 48, width: '100%' },
  emptyIcon: { height: 58, width: 58, borderRadius: 14 },
  emptyTitle: { fontSize: 18, fontWeight: '700', marginTop: 13 },
  emptyCopy: { fontSize: 14, lineHeight: 20, marginTop: 5, textAlign: 'center' },
  scanner: { backgroundColor: '#000000', flex: 1 },
  scannerOverlay: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  scanGuide: { height: 240, width: 240 },
  scanCorner: { borderColor: '#ffffff', height: 42, position: 'absolute', width: 42 },
  scanTopLeft: { borderLeftWidth: 4, borderTopWidth: 4, left: 0, top: 0 },
  scanTopRight: { borderRightWidth: 4, borderTopWidth: 4, right: 0, top: 0 },
  scanBottomLeft: { borderBottomWidth: 4, borderLeftWidth: 4, bottom: 0, left: 0 },
  scanBottomRight: { borderBottomWidth: 4, borderRightWidth: 4, bottom: 0, right: 0 },
  scanHint: { color: '#ffffff', fontSize: 14, marginTop: 24, textAlign: 'center' },
  scannerClose: { backgroundColor: 'rgba(0,0,0,.65)', borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10, position: 'absolute', right: 16, top: 12 },
  scannerCloseText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  pressed: { opacity: 0.62 },
  disabled: { opacity: 0.5 }
})
