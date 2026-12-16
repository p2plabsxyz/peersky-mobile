import { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View
} from 'react-native'
import {
  RPC_HYPER_ARCHIVE_REMOVE,
  RPC_HYPER_OFFLINE_LIST,
  RPC_HYPER_OFFLINE_PAUSE,
  RPC_HYPER_OFFLINE_REMOVE,
  RPC_HYPER_OFFLINE_RESUME,
  RPC_HYPER_STORAGE_CLEAR_CACHE,
  RPC_HYPER_STORAGE_DELETE_APP,
  RPC_HYPER_STORAGE_LIST,
  RPC_P2P_STORAGE_SUMMARY
} from '../../backend/rpc/commands.mjs'
import { BROWSER_PALETTES } from '../browser-appearance.mjs'
import { BROWSER_P2P_URL, getHyperDriveListingUrl } from '../browser-shell.mjs'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import CopyIcon from '../../assets/icons/bootstrap/copy.svg'
import RemoveIcon from '../../assets/icons/bootstrap/x-lg.svg'
import { hyperErrorText, isDriveNotFoundYet } from '../hyperdrive/drive-errors.mjs'
import { clearHyperdriveRecents } from '../hyperdrive/recents-store'
import { viewerUrlFor } from '../hyperdrive/viewer-route.mjs'
import { msg, t, tKey, tp } from '../i18n/i18n.mjs'
import { isTablet } from '../tablet'
import { clearAllP2PData } from './clear-all-p2p-data'
import { SettingsSection, useSettingsDarkMode } from './SettingsUI'

type P2pAppData = {
  id: string
  title: string
  url: string
  fileCount: number
  byteLength: number
  exists?: boolean
  truncated?: boolean
  drives?: Array<{
    id: string
    title: string
    url: string
    fileCount: number
    byteLength: number
    truncated?: boolean
    warning?: string
  }>
}

type P2pStorageResponse = {
  ok: boolean
  error?: string
  warning?: string
  items?: P2pAppData[]
  page?: number
  total?: number
  totalPages?: number
  clearedCores?: number
  cleared?: boolean
  archive?: {
    items: HyperArchiveItem[]
    page: number
    total: number
    totalPages: number
  }
}

type HyperArchiveSource = 'all' | 'published' | 'fetched'

type HyperArchiveItem = {
  url: string
  driveUrl: string
  name: string
  source: Exclude<HyperArchiveSource, 'all'>
  appId?: string
  updatedAt: number
}

type HyperOfflineItem = {
  driveKey: string
  path: string
  wantedAt: number
  status: 'available' | 'downloading' | 'error' | 'paused' | 'waiting-for-wifi'
  byteLength?: number
  sizeTruncated?: boolean
  sizeUnavailable?: boolean
  error?: string
  code?: string
}

// How much space P2P data takes on this phone, by part
// (backend/hyper/storage-summary.mjs).
type P2pStorageSummary = {
  ok: boolean
  error?: string
  total?: number
  parts?: Partial<Record<StoragePartId, number>>
}

type StoragePartId = 'hyper' | 'hyperPrivate' | 'deviceOnly' | 'other'

type HyperOfflineResponse = {
  ok: boolean
  error?: string
  code?: string
  warning?: string
  item?: HyperOfflineItem
  items?: HyperOfflineItem[]
}

type P2PStorageProps = {
  downloadOnlyOnWifi: boolean
  offlineNetworkAllowed: boolean
  onCallRpc: (command: number, data?: object) => Promise<P2pStorageResponse>
  onDownloadOnlyOnWifiChange: (enabled: boolean) => void
  // Offline folders were removed: PeerTunes drops the songs it took from them.
  onOfflineFoldersChanged: () => void
  onOpenItem: (item: { name: string, source: 'fetched' | 'published', url: string }) => void
  onOpenUrl: (url: string) => void
  // P2PMD's notes are gone from this device, so its Recent notes go too.
  // False when they could not be cleared.
  onP2pmdDataDeleted: () => boolean
  // Swaps the app for a screen asking for a restart. Clear all P2P data takes
  // this device's identity, and what is on screen still belongs to it.
  onRestartRequired: () => () => void
}

const PAGE_SIZE = 5
// The archive's filters, and the badge on each item, by source.
const ARCHIVE_SOURCE_TITLES: Record<HyperArchiveSource, string> = {
  all: msg('All'),
  published: msg('Published'),
  fetched: msg('Fetched')
}
// Long enough that a search settles while someone is still typing, short enough
// that it does not feel like a pause.
const ARCHIVE_SEARCH_DELAY_MS = 250
// The parts of Storage used, as on the desktop, as far as a phone has them.
const STORAGE_PARTS: Array<{ id: StoragePartId, title: string, about: string }> = [
  {
    id: 'hyper',
    title: msg('Public Hyper drives and PeerChat'),
    about: msg('Drives you share in public, Hyper sites and folders you open, PeerChat rooms with their files, and P2PMD notes')
  },
  {
    id: 'hyperPrivate',
    title: msg('Private Hyper drives'),
    about: msg('Your private uploads, and the private files from your other devices you opened')
  },
  {
    id: 'deviceOnly',
    title: msg('This device only'),
    about: msg('Files kept on this phone only, never synced')
  },
  {
    id: 'other',
    title: msg('Lists and keys'),
    about: msg('The lists on this page, what the apps remember, and the keys Link Device uses')
  }
]

export function P2PStorage ({ downloadOnlyOnWifi, offlineNetworkAllowed, onCallRpc, onDownloadOnlyOnWifiChange, onOfflineFoldersChanged, onOpenItem, onOpenUrl, onP2pmdDataDeleted, onRestartRequired }: P2PStorageProps) {
  const isDark = useSettingsDarkMode()
  const requestSequence = useRef(0)
  const offlineRequestSequence = useRef(0)
  const activeActionRef = useRef<string | null>(null)
  const appDataLoadedRef = useRef(false)
  const mountedRef = useRef(true)
  const [items, setItems] = useState<P2pAppData[]>([])
  const [archiveItems, setArchiveItems] = useState<HyperArchiveItem[]>([])
  const [archivePage, setArchivePage] = useState(1)
  const [archiveTotalPages, setArchiveTotalPages] = useState(1)
  const [archiveSource, setArchiveSource] = useState<HyperArchiveSource>('all')
  const [archiveSearch, setArchiveSearch] = useState('')
  // What the list was actually loaded with, so typing does not fire a request
  // per keystroke.
  const [archiveQuery, setArchiveQuery] = useState('')
  const [archiveTotal, setArchiveTotal] = useState(0)
  const [offlineItems, setOfflineItems] = useState<HyperOfflineItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isOfflineLoading, setIsOfflineLoading] = useState(true)
  const [activeAction, setActiveAction] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [offlineError, setOfflineError] = useState<string | null>(null)
  const summaryRequestSequence = useRef(0)
  const [summary, setSummary] = useState<P2pStorageSummary | null>(null)
  const [summaryError, setSummaryError] = useState<string | null>(null)

  useEffect(() => {
    void loadPage(archivePage, archiveSource, undefined, archiveQuery)
    return () => { requestSequence.current += 1 }
  }, [archivePage, archiveSource, archiveQuery])

  useEffect(() => {
    if (archiveSearch.trim().toLowerCase() === archiveQuery) return
    const timer = setTimeout(() => {
      setArchivePage(1)
      setArchiveQuery(archiveSearch.trim().toLowerCase())
    }, ARCHIVE_SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [archiveQuery, archiveSearch])

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    void loadOfflineItems()
    return () => { offlineRequestSequence.current += 1 }
  }, [])

  useEffect(() => {
    void loadSummary()
    return () => { summaryRequestSequence.current += 1 }
  }, [])

  useEffect(() => {
    if (!offlineItems.some((item) => (
      item.status === 'downloading' ||
      (offlineNetworkAllowed && item.status === 'waiting-for-wifi')
    ))) return
    const timer = setTimeout(() => void loadOfflineItems(false), 2000)
    return () => clearTimeout(timer)
  }, [offlineItems, offlineNetworkAllowed])

  async function loadPage (
    nextPage: number,
    nextSource = archiveSource,
    includeAppData = !appDataLoadedRef.current,
    nextQuery = archiveQuery
  ) {
    const sequence = ++requestSequence.current
    setIsLoading(true)
    setError(null)

    try {
      const response = await onCallRpc(RPC_HYPER_STORAGE_LIST, {
        page: 1,
        pageSize: 10,
        archivePage: nextPage,
        archivePageSize: PAGE_SIZE,
        archiveSource: nextSource,
        archiveQuery: nextQuery,
        includeAppData
      })
      if (sequence !== requestSequence.current) return
      if (!response.ok) throw new Error(response.error || t('Unable to read P2P data.'))

      if (response.items) {
        setItems(response.items)
        appDataLoadedRef.current = true
      }
      setArchiveItems(response.archive?.items || [])
      setArchivePage(response.archive?.page || nextPage)
      setArchiveTotalPages(Math.max(1, response.archive?.totalPages || 1))
      setNotice(response.warning || null)
      setArchiveTotal(response.archive?.total || 0)
    } catch (loadError) {
      if (sequence !== requestSequence.current) return
      setError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      if (sequence === requestSequence.current) setIsLoading(false)
    }
  }

  async function loadOfflineItems (showLoading = true) {
    const sequence = ++offlineRequestSequence.current
    if (showLoading) setIsOfflineLoading(true)
    setOfflineError(null)

    try {
      const response = await onCallRpc(RPC_HYPER_OFFLINE_LIST) as HyperOfflineResponse
      if (sequence !== offlineRequestSequence.current) return
      if (!response.ok) throw new Error(response.error || t('Unable to read offline folders.'))
      setOfflineItems(response.items || [])
    } catch (loadError) {
      if (sequence !== offlineRequestSequence.current) return
      setOfflineError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      if (sequence === offlineRequestSequence.current) setIsOfflineLoading(false)
    }
  }

  // Adds up the folders, which takes a moment on a big store: the numbers from
  // before stay on screen until the new ones come. An answer to an older
  // request never replaces a newer one.
  async function loadSummary () {
    const sequence = ++summaryRequestSequence.current
    setSummaryError(null)
    try {
      const response = await onCallRpc(RPC_P2P_STORAGE_SUMMARY) as P2pStorageSummary
      if (sequence !== summaryRequestSequence.current || !mountedRef.current) return
      if (!response.ok) throw new Error(response.error || t('Unable to measure P2P data.'))
      setSummary(response)
    } catch (summaryLoadError) {
      if (sequence !== summaryRequestSequence.current || !mountedRef.current) return
      setSummaryError(summaryLoadError instanceof Error ? summaryLoadError.message : String(summaryLoadError))
    }
  }

  function confirmRemoveOffline (item: HyperOfflineItem) {
    Alert.alert(
      t('Remove offline copy?'),
      t('{name} will remain available from peers, but its downloaded files will be removed from this device, and any songs PeerTunes took from it leave PeerTunes.', { name: formatOfflineName(item) }),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Remove'),
          style: 'destructive',
          onPress: () => void runOfflineAction(item, RPC_HYPER_OFFLINE_REMOVE)
        }
      ]
    )
  }

  async function runOfflineAction (item: HyperOfflineItem, command: number) {
    if (activeActionRef.current) return
    const actionId = `offline:${item.driveKey}:${item.path}`
    activeActionRef.current = actionId
    setActiveAction(actionId)
    setOfflineError(null)
    setNotice(null)

    try {
      const payload = command === RPC_HYPER_OFFLINE_RESUME
        ? { driveKey: item.driveKey, path: item.path, wait: false }
        : { driveKey: item.driveKey, path: item.path }
      const response = await onCallRpc(command, payload) as HyperOfflineResponse
      if (!response.ok) throw new Error(hyperErrorText(response, t('Unable to update the offline folder.')))
      if (command === RPC_HYPER_OFFLINE_REMOVE) onOfflineFoldersChanged()
      if (mountedRef.current) {
        if (command === RPC_HYPER_OFFLINE_REMOVE) void loadSummary()
        setNotice(response.item?.status === 'waiting-for-wifi'
          ? t('Offline download is waiting for Wi-Fi.')
          : response.warning || null)
        await loadOfflineItems(false)
      }
    } catch (actionError) {
      if (mountedRef.current) {
        setOfflineError(actionError instanceof Error ? actionError.message : String(actionError))
      }
    } finally {
      activeActionRef.current = null
      if (mountedRef.current) setActiveAction(null)
    }
  }

  function confirmDeleteApp (item: P2pAppData) {
    Alert.alert(
      t('Delete {app} P2P data?', { app: item.title }),
      t('This permanently removes locally owned files for this app. Published copies may remain available from other peers.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Delete'),
          style: 'destructive',
          onPress: () => void deleteApp(item)
        }
      ]
    )
  }

  async function deleteApp (item: P2pAppData) {
    if (activeActionRef.current) return
    activeActionRef.current = item.id
    setActiveAction(item.id)
    setError(null)
    setNotice(null)

    try {
      const response = await onCallRpc(RPC_HYPER_STORAGE_DELETE_APP, { appId: item.id })
      if (!response.ok) throw new Error(response.error || t('Unable to delete {app} data.', { app: item.title }))
      const recentWarning = item.id === 'hyperdrive' && !clearHyperdriveRecents('uploaded')
        ? t('App data was deleted, but Hyperdrive Recent could not be updated.')
        : item.id === 'p2pmd' && !onP2pmdDataDeleted()
          ? t('App data was deleted, but P2PMD Recent notes could not be cleared.')
          : null
      if (mountedRef.current) {
        setNotice(joinNotices(response.warning, recentWarning))
        void loadSummary()
        await refreshArchive()
      }
    } catch (deleteError) {
      if (mountedRef.current) {
        setError(deleteError instanceof Error ? deleteError.message : String(deleteError))
      }
    } finally {
      activeActionRef.current = null
      if (mountedRef.current) setActiveAction(null)
    }
  }

  function confirmClearCache () {
    Alert.alert(
      t('Clear downloaded P2P cache?'),
      t('This removes Hyper data downloaded from other peers. Locally owned P2PMD and Hyperdrive files, PeerChat rooms, and message history are kept.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Clear'), style: 'destructive', onPress: () => void clearCache() }
      ]
    )
  }

  async function clearCache () {
    if (activeActionRef.current) return
    activeActionRef.current = 'cache'
    setActiveAction('cache')
    setError(null)
    setNotice(null)

    try {
      const response = await onCallRpc(RPC_HYPER_STORAGE_CLEAR_CACHE)
      if (!response.ok) throw new Error(response.error || t('Unable to clear downloaded P2P cache.'))
      const recentWarning = !clearHyperdriveRecents('fetched')
        ? t('Downloaded data was cleared, but Hyperdrive Recent could not be updated.')
        : null
      if (mountedRef.current) {
        setNotice(joinNotices(response.warning, recentWarning))
        Alert.alert(
          t('P2P cache cleared'),
          // The English has always said "stores", whatever the count.
          tp({ one: '{count} cached data stores removed.', other: '{count} cached data stores removed.' }, response.clearedCores || 0)
        )
        void loadSummary()
        await refreshArchive()
      }
    } catch (clearError) {
      if (mountedRef.current) {
        setError(clearError instanceof Error ? clearError.message : String(clearError))
      }
    } finally {
      activeActionRef.current = null
      if (mountedRef.current) setActiveAction(null)
    }
  }

  function confirmClearAllData () {
    Alert.alert(
      t('Clear all P2P data and this device\'s identity?'),
      [
        t('This permanently removes locally owned P2PMD and Hyperdrive files, PeerChat rooms and message history, downloaded Hyper data, folders kept offline, and signing keys from this device. You will permanently lose the ability to update previously shared Hyper URLs, leaving them frozen unless another peer retains their signing keys.'),
        // Named as Link Device names it on this device. AI chats and models
        // are not P2P data, and stay with the browser's own.
        [
          isTablet()
            ? t('This device\'s identity goes too: your PeerChat profile and keys, the key your private files are encrypted with, and this device\'s links to your other devices. Link Device forgets them and they stop syncing with this device, as after Remove my data from this device. Your tabs, bookmarks, history, downloads and settings stay.')
            : t('This device\'s identity goes too: your PeerChat profile and keys, the key your private files are encrypted with, and this phone\'s links to your other devices. Link Device forgets them and they stop syncing with this phone, as after Remove my data from this phone. Your tabs, bookmarks, history, downloads and settings stay.'),
          t('AI chats and downloaded AI models stay too.')
        ].join(' '),
        t('PeerSky needs a fresh start afterwards.')
      ].join('\n\n'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Clear all'), style: 'destructive', onPress: () => void clearAllData() }
      ]
    )
  }

  // The steps themselves are shared with the lock screen button
  // (clear-all-p2p-data.ts). Nothing here is updated after: the restart
  // screen has replaced it by then.
  async function clearAllData () {
    if (activeActionRef.current) return
    activeActionRef.current = 'all'
    setActiveAction('all')
    setError(null)
    setNotice(null)

    // Time for the dialog to close before the screens under it go.
    await new Promise((resolve) => setTimeout(resolve, 450))
    await clearAllP2PData({ onCallRpc, onRestartRequired })
  }

  async function refreshArchive () {
    if (!mountedRef.current) return
    appDataLoadedRef.current = false
    if (archivePage === 1) {
      await loadPage(1, archiveSource, true)
    } else {
      setArchivePage(1)
    }
  }

  function changeArchiveSource (source: HyperArchiveSource) {
    setNotice(null)
    setArchivePage(1)
    setArchiveSource(source)
  }

  // One entry off the archive. Only the entry goes: the drive and its files
  // stay, so a tap that missed Copy costs nothing it asks first.
  function confirmRemoveArchiveEntry (item: HyperArchiveItem) {
    Alert.alert(
      t('Remove {name} from the list?', { name: item.name }),
      t('Only this entry goes. The drive and its files stay on this phone.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Remove'), style: 'destructive', onPress: () => void removeArchiveEntry(item) }
      ]
    )
  }

  async function removeArchiveEntry (item: HyperArchiveItem) {
    if (activeActionRef.current) return
    const actionId = `archive:${item.url}`
    activeActionRef.current = actionId
    setActiveAction(actionId)
    setError(null)
    setNotice(null)

    try {
      const response = await onCallRpc(RPC_HYPER_ARCHIVE_REMOVE, { url: item.url })
      if (!response.ok) throw new Error(response.error || t('Unable to remove it from the list.'))
      // The same page, which the backend moves back one if this was its last
      // entry.
      if (mountedRef.current) await loadPage(archivePage, archiveSource, false, archiveQuery)
    } catch (removeError) {
      if (mountedRef.current) {
        setError(removeError instanceof Error ? removeError.message : String(removeError))
      }
    } finally {
      activeActionRef.current = null
      if (mountedRef.current) setActiveAction(null)
    }
  }

  function copyArchiveUrl (item: HyperArchiveItem) {
    try {
      Clipboard.setString(item.url)
      setError(null)
      setNotice(t('Hyper URL copied.'))
    } catch (copyError) {
      setError(copyError instanceof Error ? copyError.message : String(copyError))
    }
  }

  return (
    <>
      {/* Every part adds up to what Clear all P2P data would free. */}
      <SettingsSection title={t('Storage used')}>
        <View style={styles.storageTotalRow}>
          <Text style={[styles.description, styles.storageTotalAbout, isDark ? darkStyles.secondaryText : null]}>
            {t('All P2P data on this phone, public and private.')}
          </Text>
          <Text style={[styles.storageTotal, isDark ? darkStyles.primaryText : null]}>
            {summary ? formatBytes(summary.total || 0) : t('Calculating...')}
          </Text>
        </View>
        {STORAGE_PARTS.map((part) => (
          <View key={part.id} style={[styles.storagePartRow, styles.divider, isDark ? darkStyles.divider : null]}>
            <View style={styles.copy}>
              <Text style={[styles.title, isDark ? darkStyles.primaryText : null]}>{tKey(part.title)}</Text>
              <Text style={[styles.description, isDark ? darkStyles.secondaryText : null]}>{tKey(part.about)}</Text>
            </View>
            <Text style={[styles.storagePartSize, isDark ? darkStyles.primaryText : null]}>
              {summary ? formatBytes(summary.parts?.[part.id] || 0) : '-'}
            </Text>
          </View>
        ))}
        {summaryError && <Text accessibilityRole='alert' style={styles.error}>{summaryError}</Text>}
      </SettingsSection>

      {/* The list at peersky://p2p, which nothing else in Settings led to. */}
      <SettingsSection title={t('P2P sites')}>
        <Pressable
          accessibilityHint={t('Opens the list of hyper:// sites you have opened')}
          accessibilityRole='link'
          onPress={() => onOpenUrl(BROWSER_P2P_URL)}
          style={({ pressed }) => [styles.sitesRow, pressed ? styles.buttonPressed : null]}
        >
          <View style={styles.copy}>
            <Text style={[styles.title, isDark ? darkStyles.primaryText : null]}>{t('Sites you opened')}</Text>
            <Text style={[styles.description, isDark ? darkStyles.secondaryText : null]}>
              {t('The hyper:// sites you opened, by title. Their pages stay on this phone, so they open without a connection.')}
            </Text>
          </View>
          <ChevronRightIcon
            width={16}
            height={16}
            color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'}
          />
        </Pressable>
      </SettingsSection>

      <SettingsSection title={t('App data')}>
        {isLoading && items.length === 0
          ? <ActivityIndicator style={styles.loading} />
          : items.map((item, index) => (
            <View
              key={item.id}
              style={[
                styles.appRow,
                index > 0 ? styles.divider : null,
                index > 0 && isDark ? darkStyles.divider : null
              ]}
            >
              <View style={styles.copy}>
                <Text style={[styles.title, isDark ? darkStyles.primaryText : null]}>{item.title}</Text>
                <Text style={[styles.description, isDark ? darkStyles.secondaryText : null]}>
                  {item.exists
                    ? t('{files} - {size} file content', { files: formatFileCount(item.fileCount, item.truncated), size: formatBytes(item.byteLength) })
                    : t('No local data')}
                </Text>
                {item.exists && item.url && (
                  <Pressable
                    accessibilityHint={t('Lists the files in this drive')}
                    accessibilityRole='link'
                    onPress={() => onOpenUrl(driveFilesUrl(item.url))}
                  >
                    <Text numberOfLines={1} style={[styles.url, styles.urlLink, isDark ? darkStyles.urlLink : null]}>
                      {item.url}
                    </Text>
                  </Pressable>
                )}
                {item.drives?.map((drive) => (
                  <View key={drive.id} style={styles.driveRow}>
                    <Text style={[styles.driveTitle, isDark ? darkStyles.primaryText : null]}>
                      {drive.title}
                    </Text>
                    <View style={styles.driveDetails}>
                      <Text style={[styles.driveSize, isDark ? darkStyles.secondaryText : null]}>
                        {formatFileCount(drive.fileCount, drive.truncated)} - {formatBytes(drive.byteLength)}
                      </Text>
                      <Pressable
                        accessibilityHint={t('Lists the files in this drive')}
                        accessibilityRole='link'
                        onPress={() => onOpenUrl(driveFilesUrl(drive.url))}
                      >
                        <Text numberOfLines={1} style={[styles.driveUrl, styles.urlLink, isDark ? darkStyles.urlLink : null]}>
                          {drive.url}
                        </Text>
                      </Pressable>
                      {drive.warning && (
                        <Text style={[styles.driveWarning, isDark ? darkStyles.warningText : null]}>
                          {drive.warning}
                        </Text>
                      )}
                    </View>
                  </View>
                ))}
              </View>
              <Pressable
                accessibilityLabel={t('Delete {app} P2P data', { app: item.title })}
                accessibilityRole='button'
                accessibilityState={{ disabled: activeAction !== null || !item.exists }}
                disabled={activeAction !== null || !item.exists}
                onPress={() => confirmDeleteApp(item)}
                style={({ pressed }) => [
                  styles.deleteButton,
                  pressed ? styles.buttonPressed : null,
                  activeAction !== null || !item.exists ? styles.disabled : null
                ]}
              >
                <Text style={styles.deleteText}>{activeAction === item.id ? t('Deleting...') : t('Delete')}</Text>
              </Pressable>
            </View>
          ))}

      </SettingsSection>

      <SettingsSection title={t('Offline Hyper folders')}>
        <View style={[styles.offlinePreference, isDark ? darkStyles.divider : null]}>
          <View style={styles.copy}>
            <Text style={[styles.title, isDark ? darkStyles.primaryText : null]}>{t('Download only on Wi-Fi')}</Text>
            <Text style={[styles.description, isDark ? darkStyles.secondaryText : null]}>
              {t('Wait for Wi-Fi before saving Hyper folders for offline use.')}
            </Text>
          </View>
          <Switch
            accessibilityLabel={t('Download offline Hyper folders only on Wi-Fi')}
            value={downloadOnlyOnWifi}
            onValueChange={onDownloadOnlyOnWifiChange}
            trackColor={{ false: '#bac3d2', true: '#7eb2ee' }}
            thumbColor={downloadOnlyOnWifi ? '#1f6fd1' : '#ffffff'}
          />
        </View>
        {isOfflineLoading && offlineItems.length === 0
          ? <ActivityIndicator style={styles.loading} />
          : offlineItems.length === 0
            ? <Text style={[styles.empty, isDark ? darkStyles.secondaryText : null]}>{t('No folders are kept offline.')}</Text>
            : offlineItems.map((item, index) => {
              const actionId = `offline:${item.driveKey}:${item.path}`
              const isActive = activeAction === actionId
              const canResume = item.status === 'paused' || item.status === 'waiting-for-wifi' || item.status === 'error'

              return (
                <View
                  key={`${item.driveKey}:${item.path}`}
                  style={[
                    styles.offlineRow,
                    index > 0 ? styles.divider : null,
                    index > 0 && isDark ? darkStyles.divider : null
                  ]}
                >
                  <View style={styles.copy}>
                    <Text numberOfLines={1} style={[styles.title, isDark ? darkStyles.primaryText : null]}>
                      {formatOfflineName(item)}
                    </Text>
                    <Text numberOfLines={1} style={[styles.url, isDark ? darkStyles.secondaryText : null]}>
                      {shortOfflineUrl(item)}
                    </Text>
                    <Text style={[styles.description, isDark ? darkStyles.secondaryText : null]}>
                      {formatOfflineStatus(item)}
                    </Text>
                  </View>
                  <View style={styles.offlineActions}>
                    {item.status === 'downloading' && (
                      <Pressable
                        accessibilityLabel={t('Pause {name} offline download', { name: formatOfflineName(item) })}
                        accessibilityRole='button'
                        disabled={activeAction !== null}
                        onPress={() => void runOfflineAction(item, RPC_HYPER_OFFLINE_PAUSE)}
                        style={({ pressed }) => [styles.offlineAction, pressed ? styles.buttonPressed : null, activeAction !== null ? styles.disabled : null]}
                      >
                        <Text style={[styles.clearText, isDark ? darkStyles.actionText : null]}>{isActive ? t('Pausing...') : t('Pause')}</Text>
                      </Pressable>
                    )}
                    {canResume && (
                      <Pressable
                        accessibilityLabel={t('Resume {name} offline download', { name: formatOfflineName(item) })}
                        accessibilityRole='button'
                        disabled={activeAction !== null}
                        onPress={() => void runOfflineAction(item, RPC_HYPER_OFFLINE_RESUME)}
                        style={({ pressed }) => [styles.offlineAction, pressed ? styles.buttonPressed : null, activeAction !== null ? styles.disabled : null]}
                      >
                        <Text style={[styles.clearText, isDark ? darkStyles.actionText : null]}>
                          {isActive ? t('Starting...') : isDriveNotFoundYet(item) ? t('Try again') : t('Resume')}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      accessibilityLabel={t('Remove {name} offline copy', { name: formatOfflineName(item) })}
                      accessibilityRole='button'
                      disabled={activeAction !== null}
                      onPress={() => confirmRemoveOffline(item)}
                      style={({ pressed }) => [styles.offlineAction, pressed ? styles.buttonPressed : null, activeAction !== null ? styles.disabled : null]}
                    >
                      <Text style={styles.deleteText}>{isActive ? t('Working...') : t('Remove')}</Text>
                    </Pressable>
                  </View>
                </View>
              )
            })}
      </SettingsSection>

      {offlineError && <Text accessibilityRole='alert' style={styles.error}>{offlineError}</Text>}

      {notice && <Text accessibilityRole='alert' style={styles.notice}>{notice}</Text>}

      <SettingsSection title={t('Hyper archive')}>
        <TextInput
          accessibilityLabel={t('Search the Hyper archive')}
          autoCapitalize='none'
          autoCorrect={false}
          clearButtonMode='while-editing'
          onChangeText={setArchiveSearch}
          placeholder={t('Search by name or address')}
          placeholderTextColor={isDark ? '#7b8494' : '#6f7484'}
          style={[styles.search, isDark ? darkStyles.search : null]}
          value={archiveSearch}
        />
        <View style={[styles.filters, isDark ? darkStyles.divider : null]}>
          {(['all', 'published', 'fetched'] as HyperArchiveSource[]).map((source) => (
            <Pressable
              key={source}
              accessibilityRole='button'
              accessibilityState={{ selected: archiveSource === source }}
              onPress={() => changeArchiveSource(source)}
              style={[
                styles.filter,
                archiveSource === source ? styles.filterSelected : null,
                archiveSource === source && isDark ? darkStyles.filterSelected : null
              ]}
            >
              <Text style={[
                styles.filterText,
                isDark ? darkStyles.secondaryText : null,
                archiveSource === source ? styles.filterTextSelected : null,
                archiveSource === source && isDark ? darkStyles.filterTextSelected : null
              ]}>
                {tKey(ARCHIVE_SOURCE_TITLES[source])}
              </Text>
            </Pressable>
          ))}
        </View>

        {isLoading && archiveItems.length === 0
          ? <ActivityIndicator style={styles.loading} />
          : archiveItems.length === 0
            ? (
              <Text style={[styles.empty, isDark ? darkStyles.secondaryText : null]}>
                {archiveQuery ? t('Nothing here matches "{query}".', { query: archiveQuery }) : t('No Hyper activity yet.')}
              </Text>
              )
            : archiveItems.map((item, index) => (
              <View
                key={`${item.source}:${item.url}`}
                style={[
                  styles.archiveRow,
                  index > 0 ? styles.divider : null,
                  index > 0 && isDark ? darkStyles.divider : null
                ]}
              >
                <Pressable
                  accessibilityLabel={t('Open {name}', { name: item.name })}
                  accessibilityRole='button'
                  onPress={() => onOpenItem(item)}
                  style={({ pressed }) => [styles.copy, pressed ? styles.buttonPressed : null]}
                >
                  <View style={styles.archiveTitleRow}>
                    <Text numberOfLines={1} style={[styles.title, styles.archiveTitle, isDark ? darkStyles.primaryText : null]}>
                      {item.name}
                    </Text>
                    <Text style={[
                      styles.source,
                      item.source === 'published' ? styles.published : styles.fetched
                    ]}>
                      {tKey(ARCHIVE_SOURCE_TITLES[item.source])}
                    </Text>
                  </View>
                  <Text numberOfLines={1} style={[styles.url, isDark ? darkStyles.secondaryText : null]}>{item.url}</Text>
                  <Text style={[styles.timestamp, isDark ? darkStyles.secondaryText : null]}>{formatTimestamp(item.updatedAt)}</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel={t('Copy {name} Hyper URL', { name: item.name })}
                  accessibilityRole='button'
                  hitSlop={6}
                  onPress={() => copyArchiveUrl(item)}
                  style={({ pressed }) => [styles.archiveAction, pressed ? styles.buttonPressed : null]}
                >
                  <CopyIcon width={18} height={18} color={isDark ? BROWSER_PALETTES.dark.selectedControl : BROWSER_PALETTES.light.selectedControl} />
                </Pressable>
                <Pressable
                  accessibilityLabel={t('Remove {name} from the list', { name: item.name })}
                  accessibilityRole='button'
                  accessibilityState={{ disabled: activeAction !== null }}
                  disabled={activeAction !== null}
                  hitSlop={6}
                  onPress={() => confirmRemoveArchiveEntry(item)}
                  style={({ pressed }) => [styles.archiveAction, pressed ? styles.buttonPressed : null, activeAction !== null ? styles.disabled : null]}
                >
                  <RemoveIcon width={16} height={16} color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'} />
                </Pressable>
              </View>
            ))}

        {archiveTotalPages > 1 && (
          <View style={[styles.pagination, isDark ? darkStyles.divider : null]}>
            <PageButton isDark={isDark} title={t('Previous')} disabled={archivePage <= 1 || isLoading} onPress={() => setArchivePage((value) => value - 1)} />
            <Text style={[styles.pageText, isDark ? darkStyles.secondaryText : null]}>
              {t('{page} of {pages} ({total})', { page: archivePage, pages: archiveTotalPages, total: archiveTotal })}
            </Text>
            <PageButton isDark={isDark} title={t('Next')} disabled={archivePage >= archiveTotalPages || isLoading} onPress={() => setArchivePage((value) => value + 1)} />
          </View>
        )}
      </SettingsSection>

      <SettingsSection title={t('Downloaded cache')}>
        <View style={styles.cacheRow}>
          <View style={styles.copy}>
            <Text style={[styles.title, isDark ? darkStyles.primaryText : null]}>{t('Clear P2P cache')}</Text>
            <Text style={[styles.description, isDark ? darkStyles.secondaryText : null]}>
              {t('Remove downloaded Hyper data while keeping files owned by your apps.')}
            </Text>
          </View>
          <Pressable
            accessibilityRole='button'
            accessibilityState={{ disabled: activeAction !== null }}
            disabled={activeAction !== null}
            onPress={confirmClearCache}
            style={({ pressed }) => [
              styles.clearButton,
              pressed ? styles.buttonPressed : null,
              activeAction !== null ? styles.disabled : null
            ]}
          >
            <Text style={[styles.clearText, isDark ? darkStyles.actionText : null]}>{activeAction === 'cache' ? t('Clearing...') : t('Clear')}</Text>
          </Pressable>
        </View>
      </SettingsSection>

      <SettingsSection title={t('All P2P data')}>
        <View style={styles.cacheRow}>
          <View style={styles.copy}>
            <Text style={[styles.title, isDark ? darkStyles.primaryText : null]}>{t('Clear all P2P data')}</Text>
            <Text style={[styles.description, isDark ? darkStyles.secondaryText : null]}>
              {t('Permanently remove owned app files and downloaded Hyper data from this device.')}
            </Text>
            <Text style={[styles.dangerNote, isDark ? darkStyles.dangerNote : null]}>
              {isTablet()
                ? t("This device's identity goes too: your PeerChat profile and keys, and this device's links to your other devices in Link Device. Your chats, notes and files go as they would with Remove my data from this device, but tabs, bookmarks, history, downloads and settings stay.")
                : t("This device's identity goes too: your PeerChat profile and keys, and this phone's links to your other devices in Link Device. Your chats, notes and files go as they would with Remove my data from this phone, but tabs, bookmarks, history, downloads and settings stay.")}
              {' '}{t('AI chats and downloaded AI models stay too.')}
            </Text>
          </View>
          <Pressable
            accessibilityRole='button'
            accessibilityState={{ disabled: activeAction !== null }}
            disabled={activeAction !== null}
            onPress={confirmClearAllData}
            style={({ pressed }) => [
              styles.clearButton,
              pressed ? styles.buttonPressed : null,
              activeAction !== null ? styles.disabled : null
            ]}
          >
            <Text style={styles.deleteText}>{activeAction === 'all' ? t('Clearing...') : t('Clear all')}</Text>
          </Pressable>
        </View>
      </SettingsSection>

      {error && <Text accessibilityRole='alert' style={styles.error}>{error}</Text>}
    </>
  )
}

function PageButton ({
  title,
  disabled,
  isDark,
  onPress
}: {
  title: string
  disabled: boolean
  isDark: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.pageButton, disabled ? styles.disabled : null]}
    >
      <Text style={[styles.pageButtonText, isDark ? darkStyles.actionText : null]}>{title}</Text>
    </Pressable>
  )
}

// A drive's files, in the Hyperdrive viewer's Files view, rather than the page
// its index.html makes of it: P2PMD publishes a note as one. The list of
// names, if the address cannot be the viewer's.
function driveFilesUrl (url: string) {
  return viewerUrlFor(url, { view: 'files', auto: false }) || getHyperDriveListingUrl(url)
}

function formatBytes (bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return t('{size} B', { size: 0 })
  if (bytes < 1024) return t('{size} B', { size: bytes })
  if (bytes < 1024 * 1024) return t('{size} KB', { size: (bytes / 1024).toFixed(1) })
  if (bytes < 1024 * 1024 * 1024) return t('{size} MB', { size: (bytes / (1024 * 1024)).toFixed(1) })
  return t('{size} GB', { size: (bytes / (1024 * 1024 * 1024)).toFixed(2) })
}

// A count that was cut short is at least that many, and says so with a plus.
function formatFileCount (count: number, truncated?: boolean) {
  return truncated
    ? tp({ one: '{count}+ file', other: '{count}+ files' }, count)
    : tp({ one: '{count} file', other: '{count} files' }, count)
}

function formatTimestamp (timestamp: number) {
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return ''
  return new Date(timestamp).toLocaleString()
}

function formatOfflineName (item: HyperOfflineItem) {
  if (item.path === '/') return t('Entire drive')
  const parts = item.path.split('/').filter(Boolean)
  const name = parts[parts.length - 1] || item.path
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

function shortOfflineUrl (item: HyperOfflineItem) {
  const key = item.driveKey.length > 16
    ? `${item.driveKey.slice(0, 8)}...${item.driveKey.slice(-6)}`
    : item.driveKey
  return `hyper://${key}${item.path}`
}

function formatOfflineStatus (item: HyperOfflineItem) {
  if (item.status === 'available') {
    if (item.sizeUnavailable) return t('Available offline - size unavailable')
    const suffix = item.sizeTruncated ? '+' : ''
    return t('Available offline - {size}', { size: `${formatBytes(item.byteLength || 0)}${suffix}` })
  }
  if (item.status === 'downloading') return t('Downloading for offline use')
  if (item.status === 'waiting-for-wifi') return t('Waiting for Wi-Fi')
  // In the person's language, as Hyperdrive words it, not the backend's English.
  if (item.status === 'error') return hyperErrorText(item, t('Download failed'))
  return t('Paused')
}

function joinNotices (...notices: Array<string | null | undefined>) {
  return notices.filter(Boolean).join(' ') || null
}

const styles = StyleSheet.create({
  sitesRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 18,
    paddingVertical: 12
  },
  appRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    minHeight: 86,
    paddingHorizontal: 18,
    paddingVertical: 12
  },
  cacheRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    minHeight: 78,
    paddingHorizontal: 18,
    paddingVertical: 14
  },
  offlineRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    minHeight: 82,
    paddingHorizontal: 18,
    paddingVertical: 11
  },
  offlinePreference: {
    alignItems: 'center',
    borderBottomColor: '#e6ecf5',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14
  },
  offlineActions: {
    alignItems: 'flex-end',
    gap: 2
  },
  offlineAction: {
    paddingHorizontal: 4,
    paddingVertical: 5
  },
  archiveRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    minHeight: 82,
    paddingHorizontal: 18,
    paddingVertical: 11
  },
  archiveTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 7
  },
  archiveTitle: {
    flexShrink: 1
  },
  archiveAction: {
    alignItems: 'center',
    height: 42,
    justifyContent: 'center',
    width: 36
  },
  storageTotalRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 16
  },
  storageTotalAbout: {
    flex: 1
  },
  storageTotal: {
    color: '#1f2a44',
    fontSize: 22,
    fontVariant: ['tabular-nums'],
    fontWeight: '800'
  },
  storagePartRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 12
  },
  storagePartSize: {
    color: '#1f2a44',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    fontWeight: '700'
  },
  copy: {
    flex: 1,
    gap: 3
  },
  title: {
    color: '#1f2a44',
    fontSize: 14,
    fontWeight: '700'
  },
  description: {
    color: '#687086',
    fontSize: 12,
    lineHeight: 17
  },
  // What cannot be undone, in the red of the delete buttons.
  dangerNote: {
    color: '#bd3552',
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    marginTop: 2
  },
  driveRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 8,
    marginTop: 4
  },
  driveTitle: {
    fontSize: 11,
    fontWeight: '700',
    width: 44
  },
  driveDetails: {
    flex: 1
  },
  driveSize: {
    color: '#687086',
    fontSize: 10
  },
  driveUrl: {
    color: '#687086',
    fontFamily: 'monospace',
    fontSize: 9
  },
  driveWarning: {
    color: '#a97400',
    fontSize: 10,
    marginTop: 2
  },
  url: {
    color: '#687086',
    fontFamily: 'monospace',
    fontSize: 10
  },
  // Reads as an address you can open rather than one you can only squint at.
  urlLink: {
    color: '#1f6fd1',
    textDecorationLine: 'underline'
  },
  timestamp: {
    color: '#687086',
    fontSize: 10
  },
  source: {
    borderRadius: 8,
    fontSize: 9,
    fontWeight: '800',
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 2,
    textTransform: 'uppercase'
  },
  published: {
    backgroundColor: '#dff6e9',
    color: '#1b7045'
  },
  fetched: {
    backgroundColor: '#e6f1ff',
    color: '#1f6fd1'
  },
  search: {
    backgroundColor: '#f2f5fa',
    borderRadius: 10,
    color: '#1f2a44',
    fontSize: 14,
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  filters: {
    borderBottomColor: '#e1e7f0',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9
  },
  filter: {
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6
  },
  filterSelected: {
    backgroundColor: '#e6f1ff'
  },
  filterText: {
    color: '#687086',
    fontSize: 11,
    fontWeight: '700'
  },
  filterTextSelected: {
    color: '#1f6fd1'
  },
  empty: {
    color: '#687086',
    fontSize: 12,
    paddingHorizontal: 18,
    paddingVertical: 24,
    textAlign: 'center'
  },
  divider: {
    borderTopColor: '#e1e7f0',
    borderTopWidth: 1
  },
  loading: {
    marginVertical: 28
  },
  deleteButton: {
    paddingHorizontal: 4,
    paddingVertical: 10
  },
  deleteText: {
    color: '#bd3552',
    fontSize: 13,
    fontWeight: '700'
  },
  clearButton: {
    paddingHorizontal: 4,
    paddingVertical: 10
  },
  clearText: {
    color: '#1f6fd1',
    fontSize: 13,
    fontWeight: '700'
  },
  buttonPressed: {
    opacity: 0.65
  },
  disabled: {
    opacity: 0.45
  },
  pagination: {
    alignItems: 'center',
    borderTopColor: '#e1e7f0',
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 10
  },
  pageButton: {
    paddingVertical: 6
  },
  pageButtonText: {
    color: '#1f6fd1',
    fontSize: 12,
    fontWeight: '700'
  },
  pageText: {
    color: '#687086',
    fontSize: 11
  },
  error: {
    color: '#bd3552',
    fontSize: 12,
    paddingHorizontal: 20,
    paddingVertical: 12
  },
  notice: {
    color: '#1b7045',
    fontSize: 12,
    paddingHorizontal: 20,
    paddingVertical: 12
  }
})

const darkStyles = StyleSheet.create({
  primaryText: {
    color: BROWSER_PALETTES.dark.text
  },
  search: {
    backgroundColor: BROWSER_PALETTES.dark.button,
    color: BROWSER_PALETTES.dark.text
  },
  urlLink: {
    color: BROWSER_PALETTES.dark.accent
  },
  secondaryText: {
    color: BROWSER_PALETTES.dark.mutedText
  },
  divider: {
    borderTopColor: BROWSER_PALETTES.dark.border
  },
  filterSelected: {
    backgroundColor: BROWSER_PALETTES.dark.selectedBackground
  },
  filterTextSelected: {
    color: BROWSER_PALETTES.dark.text
  },
  actionText: {
    color: BROWSER_PALETTES.dark.selectedControl
  },
  warningText: {
    color: '#e0b030'
  },
  // The light red is too dark to read on the dark rows, so PeerChat's dark
  // red is used there.
  dangerNote: {
    color: '#ff8278'
  }
})
