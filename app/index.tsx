import { type ComponentRef, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Animated,
  Appearance,
  AppState,
  BackHandler,
  Button,
  Clipboard,
  DeviceEventEmitter,
  Image,
  Keyboard,
  LayoutAnimation,
  PanResponder,
  KeyboardAvoidingView,
  Linking,
  Modal,
  NativeModules,
  PixelRatio,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View
} from 'react-native'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import * as Crypto from 'expo-crypto'
import { CameraView, useCameraPermissions } from 'expo-camera'
import CookieManager from '@preeternal/react-native-cookie-manager'
import { File, Paths } from 'expo-file-system'
import { useNetworkState } from 'expo-network'
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import b4a from 'b4a'
import type RPC from 'bare-rpc'
import { WebView } from 'react-native-webview'
import {
  BROWSER_HOME_URL,
  BROWSER_P2P_URL,
  isBrowserP2pUrl,
  commitBrowserEntryState,
  getBrowserBackState,
  getBrowserForwardState,
  createBlankPageCheckScript,
  getFileHandoffAction,
  formatBridgeSite,
  getBrowserMessagePageUrl,
  getHyperBridgeSite,
  getBrowserRequestAction,
  getBrowserTraversal,
  getBrowserWebViewKey,
  getBrowserWebViewSource,
  getHttpsUpgradeUrl,
  getSearchUrl,
  isHyperUrl,
  isStaleBrowserLoad,
  isUncommittedNavigationFinish,
  isWebUrl,
  MAX_BROWSER_URL_LENGTH,
  needsNewBrowserWebView,
  normalizeBrowserAddress,
  parseBlankPageMessage,
  recordBrowserErrorState,
  recordBrowserWebNavigationState,
  replaceBrowserEntryState,
  settleLateBrowserPageMove
} from './browser-shell.mjs'
import {
  classifyBrowserPageMove,
  createBrowserPageMoveScript,
  parseBrowserPageMoveMessage
} from './browser-page-moves.mjs'
import {
  addBackgroundBrowserTabState,
  addBrowserTabState,
  addOpeningBrowserTabState,
  appendIncomingBrowserTabs,
  BROWSER_PAGE_ZOOMS,
  closeBrowserTabState,
  closeBrowserTabsState,
  createBrowserTabsState,
  DEFAULT_BROWSER_PAGE_ZOOM,
  findBrowserTabShowingApp,
  forgetClosedBrowserTab,
  getBrowserTabUrls,
  isAppInBrowserTabs,
  isCurrentBrowserTabEntry,
  isInactiveBrowserTab,
  isUntouchedHomeTab,
  MAX_BROWSER_TABS,
  moveBrowserTabState,
  normalizeBrowserPageZoom,
  normalizeBrowserTabTitle,
  parseRecentlyClosedBrowserTabs,
  createPauseTabMediaScript,
  rememberClosedBrowserTabs,
  reopenClosedBrowserTabState,
  setBrowserTabViewModeState,
  serializeBrowserTabsState,
  serializeRecentlyClosedBrowserTabs,
  snapshotClosedBrowserTab,
  suspendInactiveBrowserTabsState,
  switchBrowserTabState,
  touchLiveBrowserTabIds,
  updateBrowserTabState
} from './browser-tabs.mjs'
import {
  createBrowserResetSession,
  getListReturnScreen,
  getSettingsReturnPage,
  resolveBrowserStartupSession
} from './browser-session.mjs'
import {
  createBrowserErrorHtml,
  createHyperBrowserHtml,
  createHyperMediaHtml
} from './browser-html.mjs'
import { browserThemeFiles, createBrowserThemeScript } from './browser-theme.mjs'
import {
  BROWSER_PALETTES,
  getBrowserPalette,
  getBrowserStatusBarStyle,
  getWebsiteColorScheme,
  resolveBrowserDarkMode
} from './browser-appearance.mjs'
import { createBrowserAccessibilityScript } from './browser-accessibility.mjs'
import { createForceDarkScript } from './browser-force-dark.mjs'
import { clearWebsiteData } from './browser-data.mjs'
import {
  canPromptExternalLink,
  formatExternalLinkForPrompt,
  getAppStoreAppLink,
  getExternalAppName,
  getExternalLinkTarget,
  parseAppLink,
  getExternalLinkBehaviorAction,
  parseExternalAppLink
} from './browser-permissions.mjs'
import { getBrowserShortcutTitleFontSize } from './browser-home-layout.mjs'
import { createHyperBridgeScript, withHyperBridgeScript } from './hyper-bridge.mjs'
import {
  createHyperBridgeReply,
  createHyperBridgeSettleScript,
  readHyperBridgeMessage
} from './hyper-bridge-host.mjs'
import {
  backSwipeProgress,
  forwardSwipeProgress,
  isBackEdgeSwipe,
  isForwardEdgeSwipe,
  shouldCompleteBackSwipe,
  shouldCompleteForwardSwipe
} from './browser-back-gesture.mjs'
import {
  canUseBrowserFullScreen,
  FULL_SCREEN_CONTROL_MS,
  isFullScreenTap,
  keepsBrowserFullScreen
} from './browser-full-screen.mjs'
import {
  BROWSER_HOME_ICON,
  P2P_APPS,
  type RuntimeTab,
  canUseP2pAppPageActions,
  getRuntimeAppFromUrl,
  getRuntimeAppLaunchSuffix,
  getRuntimeAppIconSource,
  getRuntimeAppTitle,
  getRuntimeAppUrl
} from './internal-apps'
import { SettingsScreen } from './settings/SettingsScreen'
import type { SettingsPage } from './settings/SettingsScreen'
import { BrowserOverflowMenu } from './settings/BrowserOverflowMenu'
import { useBrowserPreferences } from './settings/useBrowserPreferences'
import { searchEngineForAI } from './settings/browser-preferences.mjs'
import { applyLanguageSetting, resolveLanguage } from './i18n/apply-language'
import { t, tp } from './i18n/i18n.mjs'
import { languageNamed } from './i18n/languages.mjs'
import { useT } from './i18n/useT'
import { getOneOffSearchEngines } from './search/search-suggestions.mjs'
import { getSiteDataHosts } from './privacy/site-data.mjs'
import { BrowserToolbar, type AddressBarAction } from './BrowserToolbar'
import { BrowserNavBar } from './BrowserNavBar'
import { BrowserBackSwipe } from './BrowserBackSwipe'
import { BrowserFullScreenControl } from './BrowserFullScreenControl'
import { BrowserPullRefresh } from './BrowserPullRefresh'
import {
  createPullRefreshScript,
  parsePullRefreshMessage,
  pullRefreshOffset,
  shouldReloadOnRelease
} from './browser-pull-refresh.mjs'
import { BrowserZoomSheet } from './BrowserZoomSheet'
import { PublishedLinkSheet } from './PublishedLinkSheet'
import { hasLinkedIdentity } from './hyperdrive/linked-identity'
import { P2pmdNewNoteSheet } from './P2pmdNewNoteSheet'
import { P2pmdShareSheet } from './P2pmdShareSheet'
import {
  createP2pmdShareInfoScript,
  P2PMD_SHARE_INFO_TYPE,
  createP2pmdPaperScript,
  P2PMD_PAPER_TYPE,
  p2pmdExportFileName,
  readP2pmdPaper,
  readP2pmdShareInfo,
  shareP2pmdExport
} from './p2pmd-export'
import { getP2pmdSyncDisplay } from './p2pmd-sync-status.mjs'
import PencilSquareIcon from '../assets/icons/bootstrap/pencil-square.svg'
import ShareIcon from '../assets/icons/bootstrap/share.svg'
import GlobeIcon from '../assets/icons/bootstrap/globe.svg'
import ShieldLockIcon from '../assets/icons/bootstrap/shield-lock.svg'
import { WelcomeScreen } from './WelcomeScreen'
import { RestartRequiredScreen } from './RestartRequiredScreen'
import { emitLinkDeviceProgress } from './settings/link-device-progress'
import { clearAllP2PData } from './settings/clear-all-p2p-data'
import { BrowserHomeBackground } from './BrowserHomeBackground'
import { BurnAnimation } from './BurnAnimation'
import { applyAppIcon } from './app-icon'
import { useKeyboardVisible } from './use-keyboard-visible'
import {
  canPrintBrowserUrl,
  createBrowserPrintScript,
  parseBrowserPrintMessage,
  printBrowserPage
} from './browser-print'
import { StartupScreen } from './StartupScreen'
import { AppLoading } from './AppLoading'
import { BrowserWaitPage } from './BrowserWaitPage'
import { BrowserSiteInfoSheet } from './BrowserSiteInfoSheet'
import { APP_WELCOME_FILE_NAMES, hasSeenWelcome, markWelcomeSeen, WELCOME_FILE_NAME } from './welcome-state.mjs'
import { OnboardingArrows, OnboardingTargets, OnboardingTargetsProvider } from './onboarding/OnboardingArrows'
import {
  dismissOnboarding,
  EARLIER_INSTALL_FILES,
  loadOnboarding,
  ONBOARDING_FILE_NAME,
  ONBOARDING_MARKS,
  onboardingScreenFor,
  saveOnboarding
} from './onboarding/onboarding-state.mjs'
import { AppWelcome } from './AppWelcome'
import { AI_WELCOME, HYPERDRIVE_WELCOME, P2PMD_WELCOME } from './app-welcomes'
import { createFunPeerName } from '../backend/p2pmd/peer-names.mjs'
import { tapFeedback } from './haptics'
import {
  BrowserMediaSheet,
  type BrowserMediaTarget
} from './BrowserMediaSheet'
import {
  BROWSER_MEDIA_TOKEN_LENGTH,
  PAUSE_ALL_MEDIA_SCRIPT,
  createBrowserMediaToken,
  createBrowserMediaLongPressScript,
  parseBrowserLinkActionMessage,
  parseBrowserMediaMessage
} from './browser-media.mjs'
import {
  BROWSER_VIDEO_KEEP_AWAKE_TAG,
  createBrowserVideoAwake,
  createBrowserVideoScript,
  parseBrowserVideoMessage
} from './browser-video-awake.mjs'
import { BookmarksScreen } from './bookmarks/BookmarksScreen'
import { canBookmarkBrowserPage } from './bookmarks/browser-bookmarks.mjs'
import {
  combineBrowserInjectedScripts,
  createBrowserFaviconScript,
  parseBrowserFaviconMessage
} from './bookmarks/browser-favicon.mjs'
import { useBrowserBookmarks } from './bookmarks/useBrowserBookmarks'
import { BookmarkFolderSheet } from './bookmarks/BookmarkFolderSheet'
import { canUseReaderView, createReaderScript, parseReaderMessage } from './reader/reader-mode.mjs'
import { ReaderView, type ReaderArticle } from './reader/ReaderView'
import { useBrowserFavourites } from './favourites/useBrowserFavourites'
import { BrowserFavourites } from './favourites/BrowserFavourites'
import { MAX_BROWSER_FAVOURITES } from './favourites/browser-favourites.mjs'
import { HistoryScreen } from './history/HistoryScreen'
import { isInBrowserHistoryRange } from './history/history-filters.mjs'
import { getBrowserHistoryDocumentTitle } from './history/browser-history.mjs'
import { useBrowserHistory } from './history/useBrowserHistory'
import { P2pSitesPage } from './P2pSitesPage'
import { DownloadsScreen } from './downloads/DownloadsScreen'
import {
  describeBrowserDownload,
  findCompletedHyperDownload,
  getProxiedHyperUrl
} from './downloads/browser-downloads.mjs'
import { HyperdriveScreen } from './hyperdrive/HyperdriveScreen'
import {
  DriveViewerScreen,
  type DriveViewerHistory,
  type DriveViewerNavigation,
  type DriveViewerServer
} from './hyperdrive/DriveViewerScreen'
import {
  DRIVE_VIEWER_LOCAL_URL,
  isDriveViewerDownloadUrl,
  isRunToken,
  parseDriveViewerDownloadUrl
} from './hyperdrive/drive-viewer.mjs'
import { getFolderViewerRedirect, normalizeViewerUrl, parseViewerUrl, viewerTitle } from './hyperdrive/viewer-route.mjs'
import { canUseNetworkForOfflineHyper } from './hyperdrive/offline-network.mjs'
import { isMeteredNetwork } from './linked-devices.mjs'
import { PeerChatScreen, type PeerChatResponse } from './peerchat/PeerChatScreen'
import { AIChatScreen, forgetAIChatTab, type AIPendingQuestion } from './ai/AIChatScreen'
import { AIHomeSearch } from './ai/AIHomeSearch'
import { installAgentHost, isAgentTabUrl, setAgentTabOpener } from './ai/agent-host'
import { installAIEngineHost } from './ai/ai-engine-host'
import { installAIMemoryHost } from './ai/ai-memory-host'
import { createLlmPageHost } from './ai/llm-page-host'
import { handleP2pmdAIRequest, stopP2pmdAIJobs } from './ai/p2pmd-ai'
import { createLlmBridgeScript, withLlmBridgeScript } from './llm-bridge.mjs'
import { isAISettingOn, restoreAISetting, watchAIDevice } from './ai/ai-setting'
import { settleIncomingUrl, subscribeToIncomingUrls } from './incoming-links'
import { discardSharedFiles, takeSharedFiles, type SharedBatch } from './share-inbox'
import { isShareInboxUrl } from './peerchat/shared-files.mjs'
import { canRunShortcut, parseHomeShortcut } from './home-shortcuts.mjs'
import { idlePeerTunesWidget, readLockScreenKey, redrawKeyedLockScreenButtons, updateBrowserWidget, updateLocalAIWidget } from './widgets'
import {
  buildPeerChatInviteUrl,
  parsePeerChatDirectInvite,
  parsePeerChatInvite,
  parsePeerChatRoomInvite
} from './peerchat/peerchat-invite.mjs'
import { screenUploadBytes } from './media/upload-gate'
import { isUsableImageType, sniffBase64ImageType } from './media/media-moderation.mjs'
import { NsfwScanner } from './media/NsfwScanner'
import { usePeerChatNotifications } from './peerchat/usePeerChatNotifications'
import { stopPeerChatNotifier } from './peerchat/notifier'
import { startPeerChatChecks } from './peerchat/background-task'
import { watchPeerChatAttachmentCache } from './peerchat/attachment-cache'
import { forgetPictureFiles } from './ai/pictures'
import {
  callBackend,
  getBackendRpc,
  getIdentityStoragePath,
  onBackendRequest,
  requireBackendRestart,
  startBackend,
  syncChatSealKey
} from './backend'
import { PeerTunesScreen } from './peertunes/PeerTunesScreen'
import { keptFolderState } from './peertunes/peertunes-screen.mjs'
import { peerSkyWebViewNativeConfig } from './downloads/PeerSkyWebView'
import { WEBVIEW_DECELERATION_RATE } from './webview-scroll.mjs'
import {
  initializeContentBlocking,
  setContentBlockingEnabled as applyContentBlockingEnabled,
  setYoutubeAdBlockingEnabled as applyYoutubeAdBlockingEnabled
} from './privacy/contentBlocking'
import {
  useBrowserDownloads,
  type BrowserDownload
} from './downloads/useBrowserDownloads'
import { createBrowserContentBlockingScript } from './privacy/browserContentBlockingScript.mjs'
import { BrowserTabsScreen } from './tabs/BrowserTabsScreen'
import { useBrowserTabPreviews } from './tabs/useBrowserTabPreviews'
import { isBrowserTabPreviewForPage } from './tabs/browser-tab-preview.mjs'
import {
  filterP2pmdRoomHistory,
  formatP2pmdRoomHistoryKey,
  isPrivateP2pmdNoteKey,
  markP2pmdRoomsShared,
  mergeP2pmdRoomsFromDevice,
  normalizeP2pmdRoomKey,
  parseP2pmdNoteLink,
  P2PMD_RECENT_SEARCH_AFTER,
  pageOfP2pmdRooms,
  parseP2pmdRoomHistory,
  recordP2pmdRoom,
  serializeP2pmdRoomHistory
} from './p2pmd-room-history.mjs'
import { subscribeP2pmdNotesShared } from './settings/p2pmd-shared-notes'
import { describeP2pmdNote } from './p2pmd-note-title.mjs'
import {
  createP2pmdEditorUrl,
  createP2pmdNonce,
  getP2pmdEditorRequestAction,
  isP2pmdEditorMessage,
  isP2pmdLandscapeTypingLayout
} from './p2pmd-editor.mjs'
import { createServerTokenScript } from './server-token.mjs'
import { MODAL_ORIENTATIONS } from './modal-orientations'
import { shareLink } from './share'
import { BrowserToast, type BrowserToastMessage } from './BrowserToast'
import { p2pmdLight, styles } from './styles'
import {
  RPC_HOLESAIL_CONNECT,
  RPC_HOLESAIL_START_LIVE,
  RPC_HOLESAIL_STATUS,
  RPC_HOLESAIL_STOP,
  RPC_HYPER_FETCH,
  RPC_HYPER_INIT,
  RPC_HYPER_OFFLINE_KEEP,
  RPC_HYPER_OFFLINE_LIST,
  RPC_HYPER_OFFLINE_RESUME,
  RPC_HYPER_OFFLINE_RESUME_ALL,
  RPC_HYPER_REFRESH,
  RPC_P2PMD_ROOM_CREATE,
  RPC_P2PMD_ROOM_DISCONNECT,
  RPC_P2PMD_EDITOR_PAGE,
  RPC_P2PMD_IMAGE_UPLOAD,
  RPC_P2PMD_PREVIEW,
  RPC_P2PMD_ROOM_JOIN,
  RPC_P2PMD_EXPORT,
  RPC_P2PMD_ROOM_PUBLISH,
  RPC_P2PMD_ROOM_STATUS,
  RPC_P2PMD_TAKE_NOTES,
  RPC_APP_AI_CHANGED,
  RPC_APP_BACKUP_PROGRESS,
  RPC_APP_DEVICE_SYNC_CHANGED,
  RPC_DEVICE_SYNC_NETWORK,
  RPC_DEVICE_SYNC_STATUS,
  RPC_PEERCHAT_PRESENCE,
  RPC_PEERCHAT_SEND_TO_DEVICES,
  RPC_PEERTUNES_START,
  RPC_HYPERDRIVE_VIEWER_DOWNLOAD,
  RPC_HYPERDRIVE_VIEWER_START,
  RPC_PRIVATE_APP_FILE_READ,
  RPC_PRIVATE_APP_FILE_WRITE
} from '../backend/rpc/commands.mjs'

type P2pmdRoom = {
  key: string
  role: 'host' | 'client'
  localUrl: string
  host: string
  port: number
  secure: boolean
  udp: boolean
  // What the room's local port answers to. Only the editor's WebView gets it.
  token: string
}

type P2pmdViewMode = 'edit' | 'preview' | 'slides'
// The editor's layout for Export PDF (readP2pmdPaper in p2pmd-export.mjs).
type P2pmdPrintLayout = { html: string | null, tableZooms: number[] | null }

const PEERTUNES_START_TIMEOUT_MS = 15000
const DRIVE_VIEWER_START_TIMEOUT_MS = 15000
// A long research paper takes the editor a while to lay out page by page.
const P2PMD_PAPER_TIMEOUT_MS = 30000

const HYPER_OFFLINE_NETWORK_COMMANDS = new Set([
  RPC_HYPER_INIT,
  RPC_HYPER_OFFLINE_KEEP,
  RPC_HYPER_OFFLINE_LIST,
  RPC_HYPER_OFFLINE_RESUME,
  RPC_HYPER_OFFLINE_RESUME_ALL
])

type P2pmdRoomHistoryEntry = {
  key: string
  role: 'host' | 'client'
  label: string
  lastOpenedAt: number
  // On another of the person's devices too: joined there first, hosted here
  // from this phone's copy only when nobody has it open.
  shared?: boolean
}

type RpcResponse = {
  ok: boolean
  error?: string
  status?: number
  statusText?: string
  url?: string
  body?: string
  downloadName?: string
  downloadUrl?: string
  mediaName?: string
  mediaType?: 'image' | 'audio' | 'video'
  mediaUrl?: string
  // The file came from a private drive.
  private?: boolean
  html?: string
  storagePath?: string
  encryptionPublicKey?: string
  restoredFiles?: number
  headers?: Record<string, string>
  running?: boolean
  host?: string
  port?: number
  localUrl?: string
  room?: P2pmdRoom | null
  noHost?: boolean
  notes?: P2pmdRoomHistoryEntry[]
  // Offline folders, from RPC_HYPER_OFFLINE_LIST, and the ones removed.
  items?: unknown[]
  removed?: unknown[]
  name?: string
}

type BrowserSource =
  | { kind: 'home' }
  | { kind: 'p2p' }
  | { kind: 'app', app: RuntimeTab }
  // view: the native tag of the WebView the page was seen in, which is the
  // WebView that can go back or forward to it (browser-shell.mjs,
  // getBrowserTraversal). Never saved: a WebView does not outlive the app.
  | { kind: 'web', uri: string, view?: number }
  // private: from a private drive, so no picture of it is kept for the tab list.
  | { kind: 'hyper', html: string, baseUrl: string, private?: boolean }
  // A hyper:// folder's Files, Photos or Videos view, under its
  // peersky://p2p/hyperdrive/... address (hyperdrive/viewer-route.mjs).
  | { kind: 'viewer' }
  | { kind: 'error', html: string }
  // opening: a tab just opened for a link, blank until the page is there.
  | { kind: 'restore', url: string, opening?: boolean }

type BrowserHistoryEntry = {
  url: string
  source: BrowserSource
}

type BrowserTab = {
  id: string
  title: string
  desktopView: boolean
  history: BrowserHistoryEntry[]
  historyIndex: number
  lastOpenedAt?: number
  pageZoom: number
  webCanGoBack: boolean
  webCanGoForward: boolean
  incognito?: boolean
}

// A closed tab as Recently closed keeps it. See browser-tabs.mjs.
type ClosedBrowserTab = {
  key: string
  closedAt: number
  title: string
  url: string
  history: BrowserHistoryEntry[]
  historyIndex: number
  desktopView: boolean
  pageZoom: number
  index?: number
  wasActive?: boolean
}

type BrowserTabsState = {
  tabs: BrowserTab[]
  activeTabId: string
  nextTabIndex: number
  viewMode: 'grid' | 'list'
}

// A page's report of what it did to its own address (browser-page-moves.mjs).
type BrowserPageMoveReport = {
  kind: 'document' | 'push' | 'replace' | 'traverse'
  url: string
  from: string | null
  length: number
  navigation: string
}

// What a report means for the tab (classifyBrowserPageMove): this address in
// the place of the one at `from`, or a step back or forward.
type BrowserPageMoveKind = {
  move: 'replace' | 'traverse'
  from: string | null
}

type BrowserPageMove = BrowserPageMoveKind & {
  url: string
  generation: number
  expiresAt: number
}

// A report about a change within a page comes a moment before or after the
// WebView's, and one about a new page while it loads.
const PAGE_MOVE_TTL_MS = 3000
const DOCUMENT_PAGE_MOVE_TTL_MS = 30000
const LATE_PAGE_MOVE_MS = 1500
const MAX_PENDING_PAGE_MOVES = 8

// Back or Forward asked of a tab's WebView, until the WebView says where it
// went. One that has not moved at all by BROWSER_TRAVERSAL_FALLBACK_MS never
// will, and the step is built again from the tab's history instead. One that
// started but never landed is let go after BROWSER_TRAVERSAL_TTL_MS, so it
// can't be taken for whatever the page does next. Presses that come before it
// lands wait in queued, and go once it has: asked for at once, a second step
// started before the tab drew the first, and the WebView loaded the first
// page again over it as a new one.
type BrowserTraversal = {
  direction: 'back' | 'forward'
  generation: number
  startedAt: number
  moved: boolean
  // Android: the WebView has the page now. A link the page started before
  // that came from the page being left.
  started: boolean
  queued: Array<'back' | 'forward'>
  timer: ReturnType<typeof setTimeout> | null
}
const BROWSER_TRAVERSAL_FALLBACK_MS = 2500
const BROWSER_TRAVERSAL_TTL_MS = 60000

// A tab's WebView: its key and native tag, which no WebView built since
// shares, and what it last said it can go back or forward to.
type BrowserWebHistory = {
  key: string
  view: number | null
  canGoBack: boolean
  canGoForward: boolean
}

// How long an http:// address tried over https:// is remembered, so one sent
// straight back to http:// is not tried again and again.
const HTTPS_UPGRADE_LOOP_MS = 10000
// Long enough for a load a page's redirect stopped to settle before the page
// is asked whether anything of it is on screen.
const BLANK_PAGE_CHECK_DELAY_MS = 300
// The words each system uses for a page refused for being plain http://,
// which the error page knows (browser-error-copy.mjs).
const INSECURE_PAGE_MESSAGE = Platform.OS === 'ios'
  ? 'The resource could not be loaded because the App Transport Security policy requires the use of a secure connection.'
  : 'net::ERR_CLEARTEXT_NOT_PERMITTED'

const DESKTOP_BROWSER_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 PeerSkyMobile/1.0'
export default function App () {
  // Every screen hangs off this one, so a new language re-renders them all.
  useT()
  const systemColorScheme = useColorScheme()
  const browserInsets = useSafeAreaInsets()
  const { height: browserWindowHeight, width: browserWindowWidth } = useWindowDimensions()
  // The backend's connection once it is up (app/backend.ts), which the
  // screen waits for before anything that talks to it.
  const rpcRef = useRef<RPC | null>(null)
  const appStateRef = useRef(AppState.currentState)
  const browserWebViewRefs = useRef(new Map<string, ComponentRef<typeof WebView>>())
  // The WebViews that have finished a page, by native view tag. One that
  // hands a file over before that has nothing on screen.
  const browserWebViewsShowingPageRef = useRef(new Set<number>())
  // The tab that a page's new window was opened from.
  const browserTabOpenersRef = useRef(new Map<string, string>())
  // What a WebView reports as a page starts to load.
  const browserLoadStartsRef = useRef(new WeakSet<object>())
  // The step a tab was on when a page sent it to the App Store, while the
  // app asks that page whether anything of it is on screen.
  const browserBlankPageChecksRef = useRef(new Map<string, string>())
  // The tab each WebView is, by native view tag, for what native code reports.
  const browserWebViewTabsRef = useRef(new Map<number, string>())
  // On Android, the addresses each tab committed since its last finished page.
  // See isUncommittedNavigationFinish.
  const browserCommittedUrlsRef = useRef(new Map<string, Set<string>>())
  const browserFaviconsRef = useRef(new Map<string, string>())
  const browserLastRecordedUrlsRef = useRef(new Map<string, string>())
  const browserMediaTokensRef = useRef(new Map<string, string>())
  // What each tab's page said it did to its address (browser-page-moves.mjs),
  // waiting for the WebView to report the same change, and the page its last
  // web navigation added, so a report that came after the WebView's can fold
  // that page back.
  const browserPageMovesRef = useRef(new Map<string, BrowserPageMove[]>())
  const browserAddedPagesRef = useRef(new Map<string, { url: string, index: number, at: number }>())
  const browserWebHistoryRef = useRef(new Map<string, BrowserWebHistory>())
  // The address each tab's WebView was last sent to, under the key of the
  // WebView it was sent to. See getBrowserWebViewUri.
  const browserWebViewUrisRef = useRef(new Map<string, { key: string, uri: string }>())
  const browserTraversalsRef = useRef(new Map<string, BrowserTraversal>())
  // Back and Forward pressed while one was on its way, by tab, for once the
  // tab has drawn the step it landed on.
  const browserQueuedStepsRef = useRef(new Map<string, Array<'back' | 'forward'>>())
  // The address the app sent each tab's WebView to, until a page lands. The
  // first page it lands on takes that step's place, so google.com sending the
  // tab on to www.google.com, or http:// to https://, is one step, as in
  // Safari and Chrome, where it was two and Back had to be pressed twice.
  const browserStartedLoadsRef = useRef(new Map<string, string>())
  // The http:// address each tab was last sent to over https:// instead, so a
  // failed https:// page says why the http:// one did not open, and the same
  // address sent back to http:// is not tried again.
  const browserHttpsUpgradesRef = useRef(new Map<string, { httpUrl: string, httpsUrl: string, at: number }>())
  const browserIncognitoSessionRef = useRef<string | null>(null)
  const p2pmdWebViewRef = useRef<ComponentRef<typeof WebView> | null>(null)
  const p2pmdPublishInFlightRef = useRef(false)
  const p2pmdPublishNonceRef = useRef<string | null>(null)
  const p2pmdShareNonceRef = useRef<string | null>(null)
  const p2pmdShareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A research paper's pages asked of the editor for Export PDF.
  const p2pmdPaperRequestRef = useRef<{ nonce: string, finish: (paper: P2pmdPrintLayout | null) => void } | null>(null)
  const p2pmdExportInFlightRef = useRef(false)
  const p2pmdShareSheetActionRef = useRef<(() => void) | null>(null)
  const p2pmdPublishVisibilityRef = useRef<'public' | 'private'>('public')
  const browserLoadSeqRef = useRef(0)
  const browserWebViewGenerationsRef = useRef(new Map<string, number>())
  const externalLinkPromptOpenRef = useRef(false)
  const lastExternalLinkPromptAtRef = useRef(0)
  const [isBooting, setIsBooting] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  // The status line shows only on the Holesail screen, which only development
  // builds have, so its text stays in English.
  const [status, setStatus] = useState('Starting Hyper runtime...')
  const [identityStoragePath, setIdentityStoragePath] = useState('')
  const [browserAddress, setBrowserAddress] = useState('')
  // Read once, synchronously, so the first frame is either the welcome screen
  // or the browser rather than one flashing into the other.
  const [showWelcome, setShowWelcome] = useState(() => !hasSeenWelcome(getWelcomeFile()))
  const [showP2pmdWelcome, setShowP2pmdWelcome] = useState(() => !hasSeenWelcome(getAppWelcomeFile('p2pmd')))
  const [showHyperdriveWelcome, setShowHyperdriveWelcome] = useState(() => !hasSeenWelcome(getAppWelcomeFile('hyperdrive')))
  const [showAiWelcome, setShowAiWelcome] = useState(() => !hasSeenWelcome(getAppWelcomeFile('ai')))
  // The first-run arrows still to show, decided on this version's first start
  // before anything else writes a file (onboarding/onboarding-state.mjs).
  const [onboardingPending, setOnboardingPending] = useState<string[]>(() => loadOnboarding(
    getOnboardingFile(),
    EARLIER_INSTALL_FILES.map((name) => new File(Paths.document, name))
  ))
  // Where arrows were just put away: the next screen's wait until the person
  // has moved on, so two sets never come one straight after the other.
  const [onboardingResting, setOnboardingResting] = useState<string | null>(null)
  const [onboardingTargets] = useState(() => new OnboardingTargets())
  const [restartRequired, setRestartRequired] = useState(false)
  // The restart screen says to close PeerSky only once the work it went up
  // for is done. Closed before, a restore was thrown away on the next start.
  const [restartReady, setRestartReady] = useState(false)
  const [siteInfoVisible, setSiteInfoVisible] = useState(false)
  const isKeyboardVisible = useKeyboardVisible()
  // Where a link opened from settings came from, so back can go back there.
  const settingsReturnRef = useRef<{
    page: SettingsPage
    tabId: string
    url: string
  } | null>(null)
  // The same for a page opened from Bookmarks or History.
  const listReturnRef = useRef<{
    screen: 'bookmarks' | 'history'
    tabId: string
    historyIndex: number
  } | null>(null)
  const [browserCurrentUrl, setBrowserCurrentUrl] = useState(BROWSER_HOME_URL)
  const [browserTitle, setBrowserTitle] = useState(t('New tab'))
  const [browserFavicon, setBrowserFavicon] = useState<string | null>(null)
  const [browserSource, setBrowserSource] = useState<BrowserSource>({ kind: 'home' })
  const [browserHistory, setBrowserHistory] = useState<BrowserHistoryEntry[]>([
    { url: BROWSER_HOME_URL, source: { kind: 'home' } }
  ])
  const [browserHistoryIndex, setBrowserHistoryIndex] = useState(0)
  const [browserTabsState, setBrowserTabsState] = useState<BrowserTabsState>(
    () => createBrowserTabsState() as BrowserTabsState
  )
  const [browserWebViewGenerations, setBrowserWebViewGenerations] = useState<Record<string, number>>({})
  const {
    isReady: browserPreferencesReady,
    persistenceError: browserPreferencesError,
    preferences: browserPreferences,
    setAddressBarPosition,
    setAppLogoColor,
    bumpHyperdriveViewerEpoch,
    setForceDarkWebsites,
    setLanguage: setLanguagePreference,
    setSearchSuggestionsEnabled,
    setAddressBarButton,
    setContentBlockingEnabled: setContentBlockingPreference,
    setCustomSearchEngine,
    setDownloadOnlyOnWifi,
    setEnforceManualPageZoom,
    setExternalLinkBehavior,
    setPublishingSite,
    setSearchEngine,
    setSearchEngineForAI,
    setShowFullAddress,
    setTheme,
    setToolbarButton,
    setWebsiteTextScale,
    setYoutubeAdBlockingEnabled
  } = useBrowserPreferences()
  // The text is in the language picked from the first frame (i18n/setup.ts).
  // Once the preferences are read, which way the screens are laid out follows
  // it too, from the next start.
  useEffect(() => {
    if (browserPreferencesReady) applyLanguageSetting(browserPreferences.language)
  }, [browserPreferencesReady])

  function changeLanguage (language: string) {
    if (!setLanguagePreference(language)) return
    if (!applyLanguageSetting(language)) return
    const name = languageNamed(resolveLanguage(language))?.native || ''
    Alert.alert(
      t('Restart PeerSky'),
      t('Close PeerSky and open it again to finish switching to {language}.', { language: name }),
      [{ text: t('OK') }]
    )
  }

  const networkState = useNetworkState()
  const hyperOfflineNetworkAllowed = browserPreferencesReady && canUseNetworkForOfflineHyper({
    downloadOnlyOnWifi: browserPreferences.downloadOnlyOnWifi,
    isConnected: networkState.isConnected,
    type: networkState.type
  })
  const hyperOfflineNetworkAllowedRef = useRef(false)
  hyperOfflineNetworkAllowedRef.current = hyperOfflineNetworkAllowed
  const {
    bookmarks: browserBookmarks,
    createFolder: createBrowserBookmarkFolder,
    deleteFolder: deleteBrowserBookmarkFolder,
    findBookmark: findBrowserBookmark,
    folders: browserBookmarkFolders,
    isReady: browserBookmarksReady,
    isBookmarked: isBrowserPageBookmarked,
    moveBookmark: moveBrowserBookmark,
    persistenceError: browserBookmarksError,
    removeBookmark: removeBrowserBookmark,
    renameFolder: renameBrowserBookmarkFolder,
    restoreBookmark: restoreBrowserBookmark,
    toggleBookmark: toggleBrowserBookmark
  } = useBrowserBookmarks()
  // A bookmark just made, being put in a folder from its toast.
  const [bookmarkFolderUrl, setBookmarkFolderUrl] = useState<string | null>(null)
  // The large home screen widget lists the newest few.
  useEffect(() => {
    if (browserBookmarksReady) updateBrowserWidget(browserBookmarks)
  }, [browserBookmarks, browserBookmarksReady])
  // A fresh start has no player page yet, whatever the widget showed last.
  // The lock screen's Burn and Clear all P2P data are drawn again, so a
  // button drawn before they carried the key has it now.
  useEffect(() => {
    idlePeerTunesWidget()
    redrawKeyedLockScreenButtons()
  }, [])
  const {
    favourites: browserFavourites,
    isReady: browserFavouritesReady,
    isFavourited: isBrowserPageFavourited,
    removeFavourite: removeBrowserFavourite,
    toggleFavourite: toggleBrowserFavourite
  } = useBrowserFavourites()
  const {
    clearHistory: clearBrowserHistory,
    clearHistoryRange: clearBrowserHistoryRange,
    getSuggestions: getBrowserHistorySuggestions,
    isReady: browserHistoryReady,
    items: browserVisitHistory,
    persistenceError: browserHistoryError,
    recordVisit: recordBrowserVisit,
    removeHistoryItem: removeBrowserHistoryItem
  } = useBrowserHistory()
  const [browserDownloadsVisible, setBrowserDownloadsVisible] = useState(false)
  // What just happened, said near the bottom, with Undo where it can be.
  const [browserToast, setBrowserToast] = useState<BrowserToastMessage | null>(null)
  // The article Reader view is showing, from the page it came from.
  const [readerPage, setReaderPage] = useState<{ article: ReaderArticle, pageUrl: string, incognito: boolean } | null>(null)
  const [readerTextScale, setReaderTextScale] = useState(100)
  // Tabs closed lately, to open again. Kept across restarts, cleared with
  // history and by Burn.
  const [recentlyClosedTabs, setRecentlyClosedTabs] = useState<ClosedBrowserTab[]>([])
  const recentlyClosedTabsRef = useRef<ClosedBrowserTab[]>([])
  useEffect(() => {
    try {
      const file = getRecentlyClosedTabsFile()
      if (!file.exists) return
      void file.text().then((text) => {
        const restored = parseRecentlyClosedBrowserTabs(text) as ClosedBrowserTab[]
        // Anything closed before the file was read stays on top.
        const merged = rememberClosedBrowserTabs(restored, [...recentlyClosedTabsRef.current].reverse()) as ClosedBrowserTab[]
        recentlyClosedTabsRef.current = merged
        setRecentlyClosedTabs(merged)
      }).catch((error) => console.warn('Unable to read recently closed tabs:', error))
    } catch (error) {
      console.warn('Unable to read recently closed tabs:', error)
    }
  }, [])
  function updateRecentlyClosedTabs (next: ClosedBrowserTab[]) {
    recentlyClosedTabsRef.current = next
    setRecentlyClosedTabs(next)
    writeRecentlyClosedTabs(next)
  }
  // iOS always can. Android needs a System WebView with profiles.
  const [privateBrowsingSupported, setPrivateBrowsingSupported] = useState(Platform.OS === 'ios')
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const downloads = NativeModules.BrowserDownloads as { isPrivateBrowsingSupported?: () => Promise<boolean> } | undefined
    void downloads?.isPrivateBrowsingSupported?.()
      .then((supported) => setPrivateBrowsingSupported(supported === true))
      .catch(() => setPrivateBrowsingSupported(false))
  }, [])
  const {
    downloads: browserDownloads,
    error: browserDownloadsError,
    isReady: browserDownloadsReady,
    openDownload: openBrowserDownload,
    openLocalFile: openBrowserLocalFile,
    pauseDownload: pauseBrowserDownload,
    refresh: refreshBrowserDownloads,
    removeDownload: removeBrowserDownload,
    requestDownload: requestBrowserDownload,
    retryDownload: retryBrowserDownloadFromSource,
    saveToFiles: saveBrowserDownloadToFiles
  } = useBrowserDownloads({ enabled: browserDownloadsVisible })
  const browserTabsStateRef = useRef(browserTabsState)
  const browserSessionReadyRef = useRef(false)
  const browserSessionRestoreStartedRef = useRef(false)
  const browserUserInteractedRef = useRef(false)
  const [browserLiveTabIds, setBrowserLiveTabIds] = useState(['tab-1'])
  const [contentBlockingGeneration, setContentBlockingGeneration] = useState(0)
  const [contentBlockingReady, setContentBlockingReady] = useState(
    !['android', 'ios'].includes(Platform.OS)
  )
  const [browserSessionReady, setBrowserSessionReady] = useState(false)
  const [browserTabsVisible, setBrowserTabsVisible] = useState(false)
  const [browserMenuVisible, setBrowserMenuVisible] = useState(false)
  const [browserZoomVisible, setBrowserZoomVisible] = useState(false)
  const [browserMediaTarget, setBrowserMediaTarget] = useState<(BrowserMediaTarget & { tabId: string }) | null>(null)
  const [browserSettingsVisible, setBrowserSettingsVisible] = useState(false)
  const [browserBookmarksVisible, setBrowserBookmarksVisible] = useState(false)
  const [browserHistoryVisible, setBrowserHistoryVisible] = useState(false)
  // The tab whose page has the whole screen, or null (browser-full-screen.mjs),
  // and when the way out last showed, or 0 while it is out of sight.
  const [browserFullScreenTabId, setBrowserFullScreenTabId] = useState<string | null>(null)
  const [browserFullScreenControlAt, setBrowserFullScreenControlAt] = useState(0)
  const browserFullScreenTouchRef = useRef<{ x: number, y: number, at: number } | null>(null)
  const [pendingRestoredUrl, setPendingRestoredUrl] = useState<string | null>(null)
  const [pendingHomeShortcutUrl, setPendingHomeShortcutUrl] = useState<string | null>(null)
  // Counts up each time the search widget asks for the cursor in the box.
  const [browserAddressFocusRequest, setBrowserAddressFocusRequest] = useState(0)
  // The Local AI widget was tapped: AI Chat puts the cursor in its message
  // box, once for each count.
  const [aiFocusRequest, setAiFocusRequest] = useState(0)
  // An AI Chat tab was reloaded: a ghost chat in it ends, once for each count.
  const [aiReloadRequest, setAiReloadRequest] = useState(0)
  const [pendingIncomingUrl, setPendingIncomingUrl] = useState<string | null>(null)
  const [browserCanGoBack, setBrowserCanGoBack] = useState(false)
  const [browserCanGoForward, setBrowserCanGoForward] = useState(false)
  const [browserIsLoading, setBrowserIsLoading] = useState(false)
  const browserIsLoadingRef = useRef(false)
  browserIsLoadingRef.current = browserIsLoading
  const [activeTab, setActiveTab] = useState<RuntimeTab>('hyper')
  const [requestedPeerChatRoomKey, setRequestedPeerChatRoomKey] = useState<string | null>(null)
  const [requestedPeerChatPeerId, setRequestedPeerChatPeerId] = useState<string | null>(null)
  // Files another app shared to PeerSky, waiting for PeerChat's send screen.
  const [peerChatShare, setPeerChatShare] = useState<SharedBatch | null>(null)
  const peerChatShareRef = useRef<SharedBatch | null>(null)
  const peerChatNotifications = usePeerChatNotifications({
    isPeerChatVisible: browserSource.kind === 'app' && activeTab === 'peerchat',
    isRuntimeReady: Boolean(identityStoragePath),
    onOpenRoom: (roomKey) => {
      setRequestedPeerChatRoomKey(roomKey)
      // The way a link opens it, so a tap that started the app waits for the
      // worklet and goes in front of last time's tabs.
      setPendingIncomingUrl('peersky://p2p/peerchat/')
    }
  })
  const [hsLivePort, setHsLivePort] = useState('8989')
  const [hsLiveHost, setHsLiveHost] = useState('127.0.0.1')
  const [hsConnector, setHsConnector] = useState('')
  const [hsConnectKey, setHsConnectKey] = useState('')
  const [hsConnectPort, setHsConnectPort] = useState('8989')
  const [hsConnectHost, setHsConnectHost] = useState('127.0.0.1')
  const [p2pmdUrl, setP2pmdUrl] = useState<string | null>(null)
  const [peertunesUrl, setPeertunesUrl] = useState<string | null>(null)
  const [peertunesToken, setPeertunesToken] = useState<string | null>(null)
  const [peertunesResetId, setPeertunesResetId] = useState('')
  const [peertunesLaunchSuffix, setPeertunesLaunchSuffix] = useState('')
  const [peertunesError, setPeertunesError] = useState<string | null>(null)
  // The Hyperdrive viewer's server, and where back and forward stand in the
  // viewer on screen.
  const [driveViewerServer, setDriveViewerServer] = useState<DriveViewerServer | null>(null)
  const [driveViewerError, setDriveViewerError] = useState<string | null>(null)
  const [driveViewerHistory, setDriveViewerHistory] = useState<DriveViewerHistory>({ canGoBack: false, canGoForward: false })
  const driveViewerNavigationRef = useRef<DriveViewerNavigation | null>(null)
  const registerDriveViewerNavigation = useCallback((navigation: DriveViewerNavigation | null) => {
    driveViewerNavigationRef.current = navigation
  }, [])
  // Goes up when folders are removed in Settings, P2P Data, so PeerTunes
  // drops the songs that came from them.
  const [offlineFoldersVersion, setOfflineFoldersVersion] = useState(0)
  const [peertunesMounted, setPeertunesMounted] = useState(false)
  // Closing PeerTunes' tab, or burning the lot, is closing PeerTunes: the
  // player out of sight goes with it, and so does the music.
  if (peertunesMounted && !isAppInBrowserTabs(browserTabsState, 'peertunes')) setPeertunesMounted(false)
  const [browserHomeMounted, setBrowserHomeMounted] = useState(false)
  const [browserBurning, setBrowserBurning] = useState(false)
  // Mounted the first time home shows and kept from then on.
  if (browserSource.kind === 'home' && !browserHomeMounted) setBrowserHomeMounted(true)
  // Bumped when the backend says a linked device came or went, or one of its
  // private drives changed, so Hyperdrive and Link Device read again.
  const [deviceSyncRevision, setDeviceSyncRevision] = useState(0)
  // Bumped when the backend says a device in the AI mesh came or went, or the
  // models it runs changed, so the AI app and Settings > AI read again.
  const [aiRevision, setAiRevision] = useState(0)
  // A question from the home screen's search bar, on its way to AI Chat.
  const [aiPendingQuestion, setAiPendingQuestion] = useState<AIPendingQuestion | null>(null)
  // The home screen's search bar has the keyboard: a touch on the page must
  // not take it away, as it does elsewhere on the home screen.
  const [homeSearchFocused, setHomeSearchFocused] = useState(false)
  const [p2pmdRoom, setP2pmdRoom] = useState<P2pmdRoom | null>(null)
  const [p2pmdEditorHtml, setP2pmdEditorHtml] = useState<string | null>(null)
  const [p2pmdJoinKey, setP2pmdJoinKey] = useState('')
  const [isP2pmdScanning, setIsP2pmdScanning] = useState(false)
  const [p2pmdCameraPermission, requestP2pmdCameraPermission] = useCameraPermissions()
  const p2pmdScanHandledRef = useRef(false)
  const [browserSettingsInitialPage, setBrowserSettingsInitialPage] = useState<SettingsPage | undefined>(undefined)
  // Opened from the navigation bar rather than through the settings list, so
  // back has to leave rather than climb to a list nobody came through.
  const [browserSettingsCloseOnBack, setBrowserSettingsCloseOnBack] = useState(false)
  // Empty until the backend has read it (loadP2pmdRoomHistory).
  const [p2pmdRoomHistory, setP2pmdRoomHistory] = useState<P2pmdRoomHistoryEntry[]>([])
  const p2pmdRoomHistoryRef = useRef(p2pmdRoomHistory)
  const p2pmdRoomHistoryLoadRef = useRef<Promise<void> | null>(null)
  const [p2pmdParticipants, setP2pmdParticipants] = useState<number | null>(null)
  const [p2pmdViewMode, setP2pmdViewMode] = useState<P2pmdViewMode>('edit')
  const [p2pmdPeerDisplayName, setP2pmdPeerDisplayName] = useState<string | null>(loadP2pmdPeerDisplayName)
  // Picking a name is the first thing P2PMD asks, the way the desktop app
  // does. The field starts on a fun one so "Get started" is one tap.
  const [p2pmdNameDraft, setP2pmdNameDraft] = useState(() => loadP2pmdPeerDisplayName() || createFunPeerName())
  const [isEditingP2pmdName, setIsEditingP2pmdName] = useState(false)
  const [p2pmdNewNoteVisible, setP2pmdNewNoteVisible] = useState(false)
  const [p2pmdRecentQuery, setP2pmdRecentQuery] = useState('')
  // The page of recent notes in sight, from 1.
  const [p2pmdRecentPage, setP2pmdRecentPage] = useState(1)

  // Opening P2PMD picks up a note the backend is still running, so a note that
  // outlived the screen is never left hosting where nobody can see it.
  useEffect(() => {
    if (activeTab !== 'p2pmd' || browserSource.kind !== 'app' || p2pmdRoom || isBooting || !rpcRef.current) return
    void reattachRunningP2pmdRoom()
  }, [activeTab, browserSource.kind, isBooting])
  const isP2pmdLandscapeSlides = p2pmdViewMode === 'slides' && browserWindowWidth > browserWindowHeight
  // Typing on a phone held sideways, the keyboard leaves room for a line or
  // two under the note's two header rows, and the line being typed went
  // behind the keyboard. The rows step aside while the keyboard is up.
  const isP2pmdLandscapeTyping = isP2pmdLandscapeTypingLayout({ keyboardVisible: isKeyboardVisible, width: browserWindowWidth, height: browserWindowHeight })
  const isP2pmdHeaderHidden = isP2pmdLandscapeSlides || isP2pmdLandscapeTyping
  const [p2pmdSyncStatus, setP2pmdSyncStatus] = useState('Ready')
  // The editor says when a joined note's host has been gone a moment; until
  // it is back the note is read only.
  const [p2pmdHostAway, setP2pmdHostAway] = useState(false)
  // A join waits up to 15 seconds for the host, and the button says so
  // rather than sitting there greyed out.
  const [isP2pmdJoining, setIsP2pmdJoining] = useState(false)
  const [p2pmdSetupError, setP2pmdSetupError] = useState<string | null>(null)
  const [p2pmdPublishUrl, setP2pmdPublishUrl] = useState<string | null>(null)
  const [isP2pmdPublishing, setIsP2pmdPublishing] = useState(false)
  // The note as it was when the share button was tapped, for Export PDF and
  // Export slides. Null while the share sheet is closed.
  const [p2pmdShareNote, setP2pmdShareNote] = useState<{ content: string, slides: boolean, latexModeEnabled: boolean } | null>(null)
  const [p2pmdPublishSheet, setP2pmdPublishSheet] = useState<'note' | 'slides' | null>(null)
  const p2pmdPublishedModeRef = useRef<'note' | 'slides'>('note')
  const [p2pmdPublishedVisibility, setP2pmdPublishedVisibility] = useState<'public' | 'private'>('public')
  const shouldShowRuntimeStatus = activeTab === 'holesail'
  const {
    clearAllPreviews: clearAllBrowserTabPreviews,
    clearCachedPreviews: clearCachedBrowserTabPreviews,
    clearPreview: clearBrowserTabPreview,
    previews: browserTabPreviews,
    removePreview: removeBrowserTabPreview,
    restorePreviews: restoreBrowserTabPreviews,
    schedulePreview: scheduleBrowserTabPreview,
    setCaptureLayout: setBrowserPreviewLayout,
    setCaptureView: setBrowserPreviewView
  } = useBrowserTabPreviews<BrowserHistoryEntry>({
    // Only the tab in front is drawn.
    canCapture: (tabId) => browserTabsStateRef.current.activeTabId === tabId,
    getEntryKey: (entry) => entry.url,
    isCurrentEntry: (tabId, entry) => {
      const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
      // No picture of an incognito page is ever written to disk.
      if (tab?.incognito) return false
      const currentEntry = tab?.history[tab.historyIndex]
      // Nor of a file from a private drive.
      if (currentEntry?.source.kind === 'hyper' && currentEntry.source.private) return false
      return Boolean(
        currentEntry &&
        currentEntry.source.kind === entry.source.kind &&
        isBrowserTabPreviewForPage(currentEntry.url, entry.url)
      )
    }
  })

  // The backend outlives the screen. Android runs PeerSky without one, both
  // when its PeerChat service starts the backend on its own and once PeerSky
  // is swiped away from Recents, where PeerChat stays connected and goes on
  // showing new messages. The screen takes it up again as it opens
  // (app/backend.ts).
  // The phone's AI engine answers the backend from the start (llama.rn),
  // and so does its memory, for the person's other devices that ask.
  useEffect(() => {
    installAIEngineHost()
    installAIMemoryHost()
    installAgentHost()
  }, [])

  useEffect(() => {
    void startWorklet()
  }, [])

  // What the backend tells the app as it happens.
  useEffect(() => onBackendRequest((request) => {
    if (request.command === RPC_APP_DEVICE_SYNC_CHANGED) {
      setDeviceSyncRevision((value) => value + 1)
    }
    if (request.command === RPC_APP_AI_CHANGED) {
      setAiRevision((value) => value + 1)
    }
    if (request.command === RPC_APP_BACKUP_PROGRESS && request.data) {
      emitLinkDeviceProgress(typeof request.data === 'string'
        ? request.data
        : b4a.toString(request.data as Uint8Array))
    }
  }), [])

  // Starts meeting this person's other devices once the backend is up, and
  // tells them when the phone is on a cellular connection, so a desktop waits
  // for Wi-Fi before copying the phone's private files.
  const deviceSyncMetered = isMeteredNetwork(networkState)
  useEffect(() => {
    if (!identityStoragePath) return
    void callRpc(RPC_DEVICE_SYNC_NETWORK, { metered: deviceSyncMetered }).catch((error) => {
      console.warn('[device sync] Unable to report the network:', error)
    })
  }, [deviceSyncMetered, identityStoragePath])

  // AI goes on again if it was on. The backend forgets it at every start
  // (backend/ai/README.md).
  useEffect(() => {
    if (!identityStoragePath) return
    void restoreAISetting((command, data = {}) => callRpc(command, data))
    // Charging, Low Power Mode, heat and memory decide whether the phone
    // lends its model (backend/ai/engine.mjs).
    return watchAIDevice((command, data = {}) => callRpc(command, data))
  }, [identityStoragePath])

  // The note was left, or another opened: its Local AI run stops,
  // and what it wrote stays with that note. Only leaving the note does
  // this: a run goes on while the note's page is away (Settings, the tab
  // list, a reload) and shows again when it is back.
  useEffect(() => {
    if (p2pmdEditorHtml) return
    stopP2pmdAIJobs()
  }, [p2pmdEditorHtml])

  // What this person's other devices added in Hyperdrive since the Hyperdrive
  // screen last showed it, counted on its shortcut like PeerChat's unread.
  // Read again whenever the backend says something changed, the screen
  // showing the files included; an older answer never replaces a newer one.
  const [hyperdriveNewCount, setHyperdriveNewCount] = useState(0)
  const hyperdriveCountRequest = useRef(0)
  useEffect(() => {
    if (!identityStoragePath) return
    const request = ++hyperdriveCountRequest.current
    void callRpc(RPC_DEVICE_SYNC_STATUS, {}).then((response) => {
      if (request !== hyperdriveCountRequest.current || !response?.ok) return
      const count = Number(response.newCount)
      setHyperdriveNewCount(Number.isSafeInteger(count) && count > 0 ? count : 0)
    }).catch(() => {})
  }, [deviceSyncRevision, identityStoragePath])

  useEffect(() => {
    if (!browserPreferencesReady || !identityStoragePath) return
    void callRpc(RPC_HYPER_OFFLINE_RESUME_ALL, {
      allowNetwork: hyperOfflineNetworkAllowed
    }).catch((error) => {
      console.error('[hyper] Failed applying offline download network policy:', error)
    })
  }, [browserPreferencesReady, hyperOfflineNetworkAllowed, identityStoragePath])

  useEffect(() => {
    if (!browserPreferencesReady) return

    let cancelled = false
    const protectionEnabled = browserPreferences.contentBlockingEnabled
    if (!protectionEnabled) {
      applyContentBlockingEnabled(false)
      setContentBlockingReady(true)
      return
    }

    void initializeContentBlocking({
      enabled: protectionEnabled,
      onReady: () => {
        if (!cancelled) setContentBlockingReady(true)
      }
    })
      .then((initialized) => {
        if (!initialized && ['android', 'ios'].includes(Platform.OS)) {
          console.warn('Native content blocker is unavailable; continuing without protection.')
          if (protectionEnabled && !cancelled) {
            setStatus('Browsing without ad and tracker protection')
          }
        }
        if (!cancelled) setContentBlockingReady(true)
      })
      .catch((error) => {
        console.error('Unable to initialize content blocking:', error)
        if (!cancelled) {
          setContentBlockingReady(true)
          if (protectionEnabled) {
            setStatus('Browsing without ad and tracker protection')
          }
        }
      })

    return () => {
      cancelled = true
    }
  }, [browserPreferencesReady])

  // Tabs come back without waiting for the filter rules: compiling them can
  // take a minute after a list update, and no page loads before they are
  // ready anyway, since web views wait for contentBlockingReady.
  useEffect(() => {
    if (!browserPreferencesReady || browserSessionRestoreStartedRef.current) return
    browserSessionRestoreStartedRef.current = true
    let cancelled = false

    async function restoreBrowserSession () {
      try {
        const sessionFile = getBrowserSessionFile()
        const serializedSession = sessionFile.exists ? await sessionFile.text() : null
        if (cancelled) return

        const restored = resolveBrowserStartupSession({
          serializedSession,
          userInteracted: browserUserInteractedRef.current
        }) as BrowserTabsState | null
        // Tabs from the desktop, left by a Link Device restore. They join the
        // tabs already open rather than replacing them, and are saved before
        // the file that brought them is removed.
        const incoming = await readIncomingTabs()
        if (cancelled) return
        if (!restored && !incoming) return

        const base = restored || browserTabsStateRef.current
        const next = incoming
          ? appendIncomingBrowserTabs(base, incoming) as BrowserTabsState
          : base
        updateBrowserTabsState(next)
        if (restored) {
          const tab = next.tabs.find((item) => item.id === next.activeTabId)
          if (tab) applyBrowserTab(tab)
        }
        if (incoming && writeBrowserSession(next)) {
          removeIncomingTabs()
          setStatus(`Added ${next.tabs.length - base.tabs.length} tabs from your other device`)
        }
      } catch (error) {
        console.error('Failed restoring browser tabs:', error)
      } finally {
        if (!cancelled) {
          browserSessionReadyRef.current = true
          setBrowserSessionReady(true)
        }
      }
    }

    void restoreBrowserSession()

    return () => {
      cancelled = true
    }
  }, [browserPreferencesReady])

  // The recent notes, read once the backend is up. A read that fails, as when
  // the chat key can no longer be read, is tried again by the next caller.
  function readP2pmdRoomHistoryOnce () {
    if (!p2pmdRoomHistoryLoadRef.current) {
      p2pmdRoomHistoryLoadRef.current = loadP2pmdRoomHistory().then((rooms) => {
        if (!rooms) {
          p2pmdRoomHistoryLoadRef.current = null
          return
        }
        p2pmdRoomHistoryRef.current = rooms
        setP2pmdRoomHistory(rooms)
      })
    }
    return p2pmdRoomHistoryLoadRef.current
  }

  useEffect(() => {
    if (identityStoragePath) void readP2pmdRoomHistoryOnce()
  }, [identityStoragePath])

  // P2PMD notes another of this person's devices sent, left here by a Link
  // Device restore. The backend keeps the text of each hosted one as this
  // phone's copy first. The file goes only once the list is saved, so nothing
  // is lost if the app stops in between.
  useEffect(() => {
    if (!identityStoragePath) return
    const file = new File(Paths.document, 'p2pmd-incoming.json')
    if (!file.exists) return
    let cancelled = false

    async function takeNotesFromDevice () {
      try {
        // Merged into the list on disk, so not before it is read.
        await readP2pmdRoomHistoryOnce()
        const response = await callRpc(RPC_P2PMD_TAKE_NOTES, {})
        if (cancelled) return
        const notes = response.ok && Array.isArray(response.notes) ? response.notes : []
        if (notes.length > 0) {
          const rooms = mergeP2pmdRoomsFromDevice(p2pmdRoomHistoryRef.current, notes) as P2pmdRoomHistoryEntry[]
          if (!saveP2pmdRoomHistory(rooms)) return
          p2pmdRoomHistoryRef.current = rooms
          setP2pmdRoomHistory(rooms)
        }
        // The screen read the name when it mounted, so it is told too, or it
        // asks for a name the other device already gave.
        if (response.ok && response.name && !loadP2pmdPeerDisplayName() && saveP2pmdPeerDisplayName(response.name).ok) {
          const name = loadP2pmdPeerDisplayName()
          setP2pmdPeerDisplayName(name)
          if (name) setP2pmdNameDraft(name)
        }
        file.delete()
        if (notes.length > 0) {
          setStatus(`Added ${notes.length} ${notes.length === 1 ? 'note' : 'notes'} from your other device`)
        }
      } catch (error) {
        console.error('Failed taking notes from another device:', error)
      }
    }

    void takeNotesFromDevice()
    return () => {
      cancelled = true
    }
  }, [identityStoragePath])

  // Notes that just went to a desktop with their text (Link Device).
  useEffect(() => subscribeP2pmdNotesShared((keys) => {
    const rooms = markP2pmdRoomsShared(p2pmdRoomHistoryRef.current, keys) as P2pmdRoomHistoryEntry[]
    if (rooms === p2pmdRoomHistoryRef.current || !saveP2pmdRoomHistory(rooms)) return
    p2pmdRoomHistoryRef.current = rooms
    setP2pmdRoomHistory(rooms)
  }), [])

  useEffect(() => {
    if (!browserPreferencesReady) return
    applyYoutubeAdBlockingEnabled(browserPreferences.youtubeAdBlockingEnabled)
  }, [browserPreferencesReady, browserPreferences.youtubeAdBlockingEnabled])

  // Android's WebView tells pages the theme of the app around it, as Chrome
  // tells them its own, so the app takes the theme picked in Settings: dark
  // or light, or the system's for System. iOS tells each tab instead.
  useEffect(() => {
    if (Platform.OS !== 'android') return
    Appearance.setColorScheme(getWebsiteColorScheme(browserPreferences.theme))
  }, [browserPreferences.theme])

  useEffect(() => {
    if (!browserSessionReady) return

    const timer = setTimeout(() => writeBrowserSession(browserTabsState), 200)
    return () => clearTimeout(timer)
  }, [browserSessionReady, browserTabsState])

  useEffect(() => {
    if (!browserSessionReady) return

    restoreBrowserTabPreviews(browserTabsStateRef.current.tabs.flatMap((tab) => {
      const entry = tab.history[tab.historyIndex]
      return entry ? [{ entry, tabId: tab.id }] : []
    }))
  }, [browserSessionReady])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = appStateRef.current
      appStateRef.current = nextState
      if (nextState !== 'active' && browserSessionReadyRef.current) {
        writeBrowserSession(browserTabsStateRef.current)
      }
      // Android's WebView writes cookies to disk on its own only about every
      // half a minute, so a sign-in made just before PeerSky went to the
      // background was gone if Android then stopped the app for memory.
      // Chrome writes them out as it goes to the background, and so does this.
      if (Platform.OS === 'android' && nextState === 'background') {
        void CookieManager.flush().catch((error: unknown) => {
          console.warn('Unable to write cookies to disk:', error)
        })
      }
      if (nextState === 'active' && previousState !== 'active' && rpcRef.current) {
        void callRpc(RPC_HYPER_REFRESH, {}).catch((error) => {
          console.warn('Unable to refresh Hyper networking:', error)
        })
        // The phone is unlocked with the app in front, so a chat key the
        // backend still waits for can be read now (app/backend.ts).
        void syncChatSealKey().catch((error) => {
          console.warn('Unable to hand the chat key over:', error)
        })
      }
      // People in a PeerChat room see this phone as away while the app is in
      // the background, a yellow dot and Idle. Not on inactive: iOS passes
      // through it for Control Center or the app switcher, and comes back.
      if ((nextState === 'background' || nextState === 'active') && rpcRef.current) {
        void callRpc(RPC_PEERCHAT_PRESENCE, { idle: nextState === 'background' }).catch(() => {})
      }
    })

    return () => subscription.remove()
  }, [])

  // Files shared from another app arrive with peersky://share-inbox, which
  // wakes the app, and are taken whenever it comes to the front as well: on
  // iOS the share extension cannot always open the app, and then they wait
  // until it is opened. They go to PeerChat's send screen, the way a
  // notification opens PeerChat, and a newer share takes the place of one
  // not sent yet.
  const checkSharedFiles = useCallback(() => {
    void takeSharedFiles().then((batch) => {
      if (!batch) return
      if (peerChatShareRef.current) discardSharedFiles(peerChatShareRef.current)
      peerChatShareRef.current = batch
      setPeerChatShare(batch)
      setPendingIncomingUrl('peersky://p2p/peerchat/')
    }).catch((error) => {
      console.warn('Unable to take shared files:', error)
    })
  }, [])

  const takePeerChatShare = useCallback((batch: SharedBatch) => {
    if (peerChatShareRef.current !== batch) return
    peerChatShareRef.current = null
    setPeerChatShare(null)
  }, [])

  useEffect(() => {
    checkSharedFiles()
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') checkSharedFiles()
    })
    return () => subscription.remove()
  }, [checkSharedFiles])

  // The pictures and files PeerChat opened to show them go before the phone
  // locks (peerchat/attachment-cache.ts).
  useEffect(() => watchPeerChatAttachmentCache(), [])

  // The pictures AI Chat showed were kept as plain files by builds before;
  // they stay in memory now (ai/pictures.ts).
  useEffect(() => forgetPictureFiles(), [])

  useEffect(() => subscribeToIncomingUrls((url) => {
    // Files shared from another app (see checkSharedFiles). The link itself
    // holds nothing.
    if (isShareInboxUrl(url)) {
      settleIncomingUrl(url)
      checkSharedFiles()
      return
    }

    // A quick action from the app icon, or a tap on a widget. It waits for
    // last time's tabs and goes on top of them. Counted as something done in
    // the app, it opened the app without them. Burn and Clear all P2P data
    // only from their lock screen buttons, which add this install's key: any
    // other app or web page can make the link too (home-shortcuts.mjs).
    const shortcut = parseHomeShortcut(url)
    if (shortcut) {
      if (canRunShortcut(shortcut, readLockScreenKey())) setPendingHomeShortcutUrl(url)
      else settleIncomingUrl(url)
      return
    }

    // peersky:// is our own scheme and is registered for deep links, so a
    // shared link like peersky://p2p/peertunes/#playlist=... arrives here.
    // Only accept the ones that name a built-in app or a folder's view, not
    // any peersky:// text.
    const isInternalAppUrl = getRuntimeAppFromUrl(url) !== null || parseViewerUrl(url) !== null
    if (
      (!isWebUrl(url) && !isHyperUrl(url) && !isInternalAppUrl) ||
      url.length > MAX_BROWSER_URL_LENGTH
    ) {
      // Nothing more will come of it, so it should not be replayed.
      settleIncomingUrl(url)
      return
    }

    // It waits for last time's tabs, like a quick action. Counted as
    // something done in the app, a link that started it opened the app with
    // every tab from last time gone.
    setPendingIncomingUrl(url)
  }), [])

  useEffect(() => {
    if (!browserSessionReady || !pendingHomeShortcutUrl) return
    const shortcutUrl = pendingHomeShortcutUrl
    const shortcut = parseHomeShortcut(shortcutUrl)
    // A widget opening PeerChat, PeerTunes or a drive waits for the worklet,
    // as a link does, and so does clearing all P2P data, which the worklet
    // does.
    const waitsForWorklet = shortcut?.name === 'clear-p2p-data' ||
      (shortcut?.name === 'open' && !!shortcut.target && needsWorklet(shortcut.target)) ||
      (shortcut?.name === 'local-ai' && isAISettingOn() && needsWorklet(getRuntimeAppUrl('ai')))
    if (waitsForWorklet && (isBooting || !rpcRef.current)) return
    setPendingHomeShortcutUrl(null)
    settleIncomingUrl(shortcutUrl)
    setBrowserBookmarksVisible(false)
    setBrowserDownloadsVisible(false)
    setBrowserHistoryVisible(false)
    setBrowserMenuVisible(false)
    setBrowserTabsVisible(false)
    if (shortcut?.name === 'new-tab') {
      setBrowserSettingsVisible(false)
      onBrowserNewTab()
    } else if (shortcut?.name === 'search') {
      setBrowserSettingsVisible(false)
      // A tab already on the start page will do, unless it is incognito.
      // Anything else stays as it was, under a new tab.
      if (browserSource.kind !== 'home' || isIncognitoTab(browserTabsStateRef.current.activeTabId)) {
        onBrowserNewTab()
      }
      setBrowserAddressFocusRequest((count) => count + 1)
    } else if (shortcut?.name === 'local-ai') {
      // The Local AI widget. AI Chat in its tab, ready to type in, or, with
      // AI off, Settings > Local AI where it is turned on.
      if (isAISettingOn()) {
        setBrowserSettingsVisible(false)
        openWidgetTarget(getRuntimeAppUrl('ai'))
        setAiFocusRequest((count) => count + 1)
      } else {
        setBrowserSettingsInitialPage('ai')
        setBrowserSettingsVisible(true)
      }
    } else if (shortcut?.name === 'open' && shortcut.target) {
      setBrowserSettingsVisible(false)
      openWidgetTarget(shortcut.target)
    } else if (shortcut?.name === 'incognito') {
      setBrowserSettingsVisible(false)
      onBrowserNewIncognitoTab()
    } else if (shortcut?.name === 'private-search') {
      setBrowserSettingsVisible(false)
      onBrowserNewIncognitoTab()
      setBrowserAddressFocusRequest((count) => count + 1)
    } else if (shortcut?.name === 'burn') {
      // Straight to the flames: the lock screen button is there to burn
      // without a question, where the menu's Burn asks first. Only its link
      // gets here, with this install's key (above).
      setBrowserSettingsVisible(false)
      setBrowserBurning(true)
    } else if (shortcut?.name === 'bookmarks') {
      setBrowserSettingsVisible(false)
      setBrowserBookmarksVisible(true)
    } else if (shortcut?.name === 'clear-p2p-data') {
      // The lock screen's emergency button: no question, as with Burn, and
      // only from that button.
      setBrowserSettingsVisible(false)
      void clearAllP2PData({ onCallRpc: (command) => callRpc(command, {}), onRestartRequired })
    } else if (shortcut?.name === 'app-icon') {
      // Where the colours of the logo, and so of the app icon, are picked.
      setBrowserSettingsInitialPage('appearance')
      setBrowserSettingsVisible(true)
    } else if (shortcut?.name === 'paste') {
      setBrowserSettingsVisible(false)
      // The copied address or words, in a new tab. A new tab loads what it is
      // given as it is, so they become an address or a search first, as the
      // address bar does.
      void Clipboard.getString().then((text) => {
        const value = text.trim()
        if (!value) {
          setStatus('Nothing to paste')
          onBrowserNewTab()
          return
        }
        const target = normalizeBrowserAddress(
          value,
          browserPreferences.searchEngine,
          browserPreferences.customSearchUrl
        )
        if (target.length > MAX_BROWSER_URL_LENGTH) {
          setStatus('That is too long to open')
          return
        }
        if (!createBrowserTab(target)) void loadBrowserUrl(target)
      }).catch(() => setStatus('Unable to read what was copied'))
    }
  }, [browserSessionReady, isBooting, pendingHomeShortcutUrl])

  useEffect(() => {
    if (!browserSessionReady || !pendingIncomingUrl) return
    // It waits for the worklet the way a restored tab does. PeerChat opened by
    // a link on a cold start asked for its chats before the worklet was
    // running, and said "Worklet is not ready" until something was tapped.
    if (needsWorklet(pendingIncomingUrl) && (isBooting || !rpcRef.current)) return

    const incomingUrl = pendingIncomingUrl
    setPendingIncomingUrl(null)
    settleIncomingUrl(incomingUrl)
    setBrowserBookmarksVisible(false)
    setBrowserDownloadsVisible(false)
    setBrowserHistoryVisible(false)
    setBrowserMenuVisible(false)
    setBrowserSettingsVisible(false)
    setBrowserSettingsInitialPage(undefined)
    setBrowserTabsVisible(false)
    openIncomingUrl(incomingUrl)
  }, [browserSessionReady, isBooting, pendingIncomingUrl])

  useEffect(() => {
    if (!isBrowserWebViewSource(browserSource)) return

    setBrowserLiveTabIds((tabIds) => touchLiveBrowserTabIds(
      tabIds,
      browserTabsState.activeTabId
    ))
  }, [browserSource.kind, browserTabsState.activeTabId])

  // The screen stays on while the tab in front plays a video with sound. On
  // iOS WebKit does it only for a video that does not loop, so YouTube Shorts
  // let the phone sleep; the page says what plays and the app holds the
  // screen with a tag of its own (app/browser-video-awake.mjs). Android's
  // WebView does it by itself.
  const browserVideoAwakeRef = useRef<ReturnType<typeof createBrowserVideoAwake> | null>(null)
  if (Platform.OS === 'ios' && !browserVideoAwakeRef.current) {
    browserVideoAwakeRef.current = createBrowserVideoAwake({
      activate: () => { void activateKeepAwakeAsync(BROWSER_VIDEO_KEEP_AWAKE_TAG).catch(() => {}) },
      deactivate: () => { void deactivateKeepAwake(BROWSER_VIDEO_KEEP_AWAKE_TAG).catch(() => {}) }
    })
  }
  useEffect(() => {
    browserVideoAwakeRef.current?.setFront(browserTabsState.activeTabId, isBrowserWebViewSource(browserSource))
  }, [browserTabsState.activeTabId, browserSource])
  useEffect(() => {
    browserVideoAwakeRef.current?.keepTabs(browserTabsState.tabs.map((tab) => tab.id))
  }, [browserTabsState.tabs])
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      browserVideoAwakeRef.current?.setActive(nextState === 'active')
    })
    return () => {
      subscription.remove()
      browserVideoAwakeRef.current?.close()
    }
  }, [])

  // The tab you leave stays loaded behind the new one, so its media is paused
  // here the way the browser would pause a hidden tab's: its videos, while
  // its sound plays on.
  const frontBrowserTabIdRef = useRef(browserTabsState.activeTabId)
  useEffect(() => {
    const leftTabId = frontBrowserTabIdRef.current
    frontBrowserTabIdRef.current = browserTabsState.activeTabId
    if (leftTabId === browserTabsState.activeTabId) return
    browserWebViewRefs.current.get(leftTabId)?.injectJavaScript(createPauseTabMediaScript(Platform.OS))
  }, [browserTabsState.activeTabId])

  useEffect(() => {
    updateBrowserTabsState((state) => suspendInactiveBrowserTabsState(
      state,
      browserLiveTabIds
    ) as BrowserTabsState)
    // A tab no longer kept loaded has lost its WebView, and its back list.
    for (const tabId of [...browserWebHistoryRef.current.keys()]) {
      if (!browserLiveTabIds.includes(tabId)) browserWebHistoryRef.current.delete(tabId)
    }
    for (const tabId of [...browserWebViewUrisRef.current.keys()]) {
      if (!browserLiveTabIds.includes(tabId)) browserWebViewUrisRef.current.delete(tabId)
    }
  }, [browserLiveTabIds])

  useEffect(() => {
    if (!pendingRestoredUrl) return
    // A link that opened the app goes in front of the restored page, not
    // under it. Loaded after the link, the page took the link's place.
    if (pendingIncomingUrl) return
    // Built-in apps talk to the Bare worklet as soon as they open, so they have
    // to wait for it exactly like hyper:// does. Without this a restored
    // PeerTunes tab hit "Worklet is not ready" on every cold start.
    if (needsWorklet(pendingRestoredUrl) && (isBooting || !rpcRef.current)) return

    const restoredUrl = pendingRestoredUrl
    setPendingRestoredUrl(null)
    void loadRestoredBrowserUrl(restoredUrl)
  }, [isBooting, pendingIncomingUrl, pendingRestoredUrl])

  function updateBrowserTabsState (
    update: BrowserTabsState | ((state: BrowserTabsState) => BrowserTabsState)
  ) {
    const previousState = browserTabsStateRef.current
    const nextState = typeof update === 'function'
      ? update(previousState)
      : update
    // The tab list shows each tab as it was left, so a tab going behind
    // another is pictured now, while it is still on screen.
    if (
      nextState.activeTabId !== previousState.activeTabId &&
      nextState.tabs.some((tab) => tab.id === previousState.activeTabId)
    ) {
      captureBrowserTabPreview(previousState.activeTabId)
    }
    browserTabsStateRef.current = nextState
    setBrowserTabsState(nextState)
  }

  // A picture of the tab for the tab list, taken as the list opens and as the
  // tab is left. It was taken while the page scrolled, about once a second,
  // and drawing a page into a picture on the main thread made Android's
  // scrolling stutter.
  function captureBrowserTabPreview (tabId: string) {
    const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
    const entry = tab?.history[tab.historyIndex]
    if (entry && isBrowserWebViewSource(entry.source)) scheduleBrowserTabPreview(tabId, entry, 0)
  }

  // Only handed to the WebViews while the keyboard is up.
  function onBrowserPageScroll () {
    Keyboard.dismiss()
  }

  function openBrowserTabList () {
    browserUserInteractedRef.current = true
    captureBrowserTabPreview(browserTabsStateRef.current.activeTabId)
    setBrowserTabsVisible(true)
  }

  async function startWorklet () {
    if (rpcRef.current) return

    setIsBooting(true)
    setStatus('Starting Bare worklet...')

    try {
      // The one already running when the PeerChat service started it, or a
      // new one (app/backend.ts).
      const initResponse = await startBackend({ allowNetwork: hyperOfflineNetworkAllowedRef.current })
      rpcRef.current = getBackendRpc()
      // A backend the PeerChat service started with the phone locked has no
      // chat key yet. The screen is up, so the phone is unlocked now.
      await syncChatSealKey().catch((error) => {
        console.warn('Unable to hand the chat key over:', error)
      })
      // Looking for new PeerChat messages, which goes on without the screen.
      void startPeerChatChecks()
      // A backend started with the app already behind another one starts away.
      void callRpc(RPC_PEERCHAT_PRESENCE, { idle: appStateRef.current === 'background' }).catch(() => {})

      setIdentityStoragePath(getIdentityStoragePath())
      const lanStatus = initResponse.lan?.available
        ? `; LAN ${initResponse.lan.host}:${initResponse.lan.port}`
        : '; LAN unavailable'
      setStatus(`Hyper ready (${initResponse.storagePath || getIdentityStoragePath()})${lanStatus}`)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setIsBooting(false)
    }
  }

  async function callRpc (command: number, payload: object) {
    const requestPayload = HYPER_OFFLINE_NETWORK_COMMANDS.has(command)
      ? { ...payload, allowNetwork: hyperOfflineNetworkAllowedRef.current }
      : payload
    return callBackend(command, requestPayload)
  }

  function commitBrowserEntry (url: string, source: BrowserSource) {
    applyBrowserState(commitBrowserEntryState(getBrowserState(), url, source))
  }

  function replaceBrowserEntry (url: string, source: BrowserSource) {
    applyBrowserState(replaceBrowserEntryState(getBrowserState(), url, source))
  }

  function syncBrowserEntry (
    url: string,
    source: BrowserSource,
    webNavigation?: { canGoBack: boolean, canGoForward: boolean, loading?: boolean },
    tabId?: string,
    pageMove: BrowserPageMoveKind | null = null,
    traversal: BrowserTraversal['direction'] | null = null
  ) {
    const targetTabId = tabId || browserTabsStateRef.current.activeTabId
    const targetTab = browserTabsStateRef.current.tabs.find((tab) => tab.id === targetTabId)
    const before = targetTab
      ? { history: targetTab.history, historyIndex: targetTab.historyIndex }
      : getBrowserState()
    const nextState = recordBrowserWebNavigationState(
      before,
      url,
      source,
      traversal,
      webNavigation?.canGoBack,
      webNavigation?.loading,
      pageMove
    )
    noteBrowserAddedPage(targetTabId, before, nextState, url)
    applyBrowserState({
      ...nextState,
      webCanGoBack: webNavigation?.canGoBack,
      webCanGoForward: webNavigation?.canGoForward
    }, targetTabId)
  }

  function getBrowserState () {
    return {
      history: browserHistory,
      historyIndex: browserHistoryIndex
    }
  }

  // The page a web navigation just added to a tab, if it added one: the step
  // after the page that was on screen, as the newest step.
  function noteBrowserAddedPage (
    tabId: string,
    before: { history: BrowserHistoryEntry[], historyIndex: number },
    after: { history: BrowserHistoryEntry[], historyIndex: number },
    url: string
  ) {
    const left = before.history[before.historyIndex]?.url
    const added = left !== url &&
      after.history[after.historyIndex]?.url === url &&
      after.historyIndex === after.history.length - 1 &&
      after.history[after.historyIndex - 1]?.url === left
    if (added) browserAddedPagesRef.current.set(tabId, { url, index: after.historyIndex, at: Date.now() })
  }

  // A page's report of what it did to its address. Most come before the
  // WebView's report of the same change, and wait for it; one that comes after
  // folds back the page the tab took it for.
  function onBrowserPageMove (tabId: string, generation: number, report: BrowserPageMoveReport) {
    const kind = classifyBrowserPageMove(report) as BrowserPageMoveKind | null
    if (!kind) return

    const now = Date.now()
    const added = browserAddedPagesRef.current.get(tabId)
    const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
    if (tab && added && now - added.at < LATE_PAGE_MOVE_MS) {
      const settled = settleLateBrowserPageMove(
        { history: tab.history, historyIndex: tab.historyIndex },
        { ...kind, url: report.url },
        added
      )
      if (settled) {
        browserAddedPagesRef.current.delete(tabId)
        if (browserTabsStateRef.current.activeTabId === tabId) {
          applyBrowserState(settled, tabId)
        } else {
          updateBrowserTabsState((state) => updateBrowserTabState(state, tabId, {
            history: settled.history,
            historyIndex: settled.historyIndex
          }) as BrowserTabsState)
        }
        return
      }
    }

    // A new page waits for its load to finish, a change within a page only a moment.
    const ttl = report.kind === 'document' ? DOCUMENT_PAGE_MOVE_TTL_MS : PAGE_MOVE_TTL_MS
    const pending = (browserPageMovesRef.current.get(tabId) || [])
      .filter((item) => item.generation === generation && now < item.expiresAt)
    pending.push({ ...kind, url: report.url, generation, expiresAt: now + ttl })
    browserPageMovesRef.current.set(tabId, pending.slice(-MAX_PENDING_PAGE_MOVES))
  }

  function takeBrowserPageMove (tabId: string, generation: number, url: string) {
    const pending = browserPageMovesRef.current.get(tabId)
    if (!pending?.length) return null
    const now = Date.now()
    const live = pending.filter((item) => item.generation === generation && now < item.expiresAt)
    let found: BrowserPageMove | null = null
    for (let index = live.length - 1; index >= 0; index--) {
      if (live[index].url === url) {
        found = live[index]
        live.splice(index, 1)
        break
      }
    }
    browserPageMovesRef.current.set(tabId, live)
    return found ? { move: found.move, from: found.from } : null
  }

  function applyBrowserState (nextState: {
    history: BrowserHistoryEntry[]
    historyIndex: number
    currentUrl: string
    address: string
    source: BrowserSource
    canGoBack: boolean
    canGoForward: boolean
    webCanGoBack?: boolean
    webCanGoForward?: boolean
  }, tabId = browserTabsStateRef.current.activeTabId) {
    setBrowserHistory(nextState.history)
    setBrowserHistoryIndex(nextState.historyIndex)
    setBrowserCurrentUrl(nextState.currentUrl)
    setBrowserAddress(nextState.address)
    setBrowserSource(nextState.source)
    setBrowserCanGoBack(nextState.canGoBack)
    setBrowserCanGoForward(nextState.canGoForward)
    if (
      nextState.source.kind !== 'web' &&
      nextState.source.kind !== 'hyper'
    ) {
      browserFaviconsRef.current.delete(tabId)
      if (browserTabsStateRef.current.activeTabId === tabId) {
        setBrowserFavicon(null)
      }
    }
    setPendingRestoredUrl(
      nextState.source.kind === 'restore' ? nextState.currentUrl : null
    )
    updateBrowserTabsState((state) => {
      const activeTab = state.tabs.find((tab) => tab.id === tabId)
      return updateBrowserTabState(state, tabId, {
        title: getBrowserEntryTitle({
          url: nextState.currentUrl,
          source: nextState.source
        }),
        history: nextState.history,
        historyIndex: nextState.historyIndex,
        webCanGoBack: typeof nextState.webCanGoBack === 'boolean'
          ? nextState.webCanGoBack
          : activeTab?.webCanGoBack || false,
        webCanGoForward: typeof nextState.webCanGoForward === 'boolean'
          ? nextState.webCanGoForward
          : activeTab?.webCanGoForward || false
      }) as BrowserTabsState
    })
  }

  // A PeerChat tab is named after the chat it is on, and an AI Chat tab after
  // the chat it shows, so two of them can be told apart in the tab list. On
  // PeerChat's list of chats, and for a new or ghost AI chat, it is the app's
  // own name again.
  function showAppTabTitle (app: RuntimeTab, name: string | null) {
    const title = normalizeBrowserTabTitle(name || getRuntimeAppTitle(app))
    setBrowserTitle(title)
    const { activeTabId, tabs } = browserTabsStateRef.current
    if (tabs.find((tab) => tab.id === activeTabId)?.title !== title) updateBrowserTabTitle(activeTabId, title)
  }

  function showPeerChatRoomTitle (roomName: string | null) {
    showAppTabTitle('peerchat', roomName)
  }

  function updateBrowserTabTitle (tabId: string, title: string) {
    updateBrowserTabsState((state) => updateBrowserTabState(
      state,
      tabId,
      { title: normalizeBrowserTabTitle(title) }
    ) as BrowserTabsState)
  }

  function syncBackgroundBrowserTab (
    tabId: string,
    expectedEntry: BrowserHistoryEntry,
    navigationState: {
      url: string
      title?: string
      canGoBack: boolean
      canGoForward: boolean
    },
    pageMove: BrowserPageMoveKind | null = null,
    traversal: BrowserTraversal['direction'] | null = null
  ) {
    if (!isWebUrl(navigationState.url) || navigationState.url.length > MAX_BROWSER_URL_LENGTH) return

    updateBrowserTabsState((state) => {
      const tab = state.tabs.find((item) => item.id === tabId)
      if (!tab || !isCurrentBrowserTabEntry(state, tabId, expectedEntry)) return state

      const before = { history: tab.history, historyIndex: tab.historyIndex }
      const view = getNativeViewTag({ nativeEvent: navigationState })
      const nextState = recordBrowserWebNavigationState(
        before,
        navigationState.url,
        { kind: 'web', uri: navigationState.url, ...(view !== null ? { view } : {}) },
        traversal,
        true,
        false,
        pageMove
      )
      noteBrowserAddedPage(tabId, before, nextState, navigationState.url)

      return updateBrowserTabState(state, tabId, {
        title: navigationState.title || navigationState.url,
        history: nextState.history,
        historyIndex: nextState.historyIndex,
        webCanGoBack: navigationState.canGoBack,
        webCanGoForward: navigationState.canGoForward
      }) as BrowserTabsState
    })
  }

  function updateBackgroundBrowserEntry (
    tabId: string,
    expectedEntry: BrowserHistoryEntry,
    url: string,
    source: BrowserSource,
    replace = false
  ) {
    updateBrowserTabsState((state) => {
      const tab = state.tabs.find((item) => item.id === tabId)
      const entryMatches = replace
        ? isCurrentBrowserTabEntry(state, tabId, expectedEntry)
        : tab?.history[tab.historyIndex] === expectedEntry
      if (!tab || !entryMatches) return state

      const nextState = (replace ? replaceBrowserEntryState : commitBrowserEntryState)(
        { history: tab.history, historyIndex: tab.historyIndex },
        url,
        source
      )

      return updateBrowserTabState(state, tabId, {
        title: getBrowserEntryTitle({ url, source }),
        history: nextState.history,
        historyIndex: nextState.historyIndex,
        webCanGoBack: false,
        webCanGoForward: false
      }) as BrowserTabsState
    })
  }

  function cancelPendingBrowserLoad () {
    browserLoadSeqRef.current += 1
    setBrowserIsLoading(false)
  }

  async function onBrowserSubmit () {
    await loadBrowserUrl(browserAddress)
  }

  async function loadBrowserUrl (rawUrl: string) {
    browserUserInteractedRef.current = true
    // What the last page said about its address is no use to the next one,
    // and nor is a Back or Forward still on its way.
    browserPageMovesRef.current.delete(browserTabsStateRef.current.activeTabId)
    clearBrowserTraversal(browserTabsStateRef.current.activeTabId)
    const nextUrl = normalizeBrowserAddress(
      rawUrl,
      browserPreferences.searchEngine,
      browserPreferences.customSearchUrl
    )

    if (nextUrl.length > MAX_BROWSER_URL_LENGTH) {
      cancelPendingBrowserLoad()
      showBrowserError(BROWSER_HOME_URL, t('URL is too long'))
      return
    }

    if (nextUrl === BROWSER_HOME_URL) {
      cancelPendingBrowserLoad()
      openBrowserHome()
      return
    }

    const viewerUrl = normalizeViewerUrl(nextUrl)
    if (viewerUrl) {
      openDriveViewer(viewerUrl)
      return
    }

    const internalApp = getRuntimeAppFromUrl(nextUrl)
    if (internalApp) {
      openInternalApp(internalApp, true, getRuntimeAppLaunchSuffix(nextUrl))
      return
    }

    const externalLink = parseExternalAppLink(nextUrl)
    if (externalLink) {
      openExternalAppLink(externalLink.url)
      return
    }

    // Typed in, or opened from Settings, a chat or another app.
    const appStoreLink = getBrowserAppStoreLink(nextUrl)
    if (appStoreLink) {
      openExternalAppLink(appStoreLink)
      return
    }

    // hs:// is a P2PMD note key, not a page to fetch. It used to come back as
    // "Unsupported URL scheme", so a note shared in a chat had to be copied out
    // of the message by hand. Opening one fills the join field in, leaving the
    // one deliberate step: pressing Join.
    if (isBrowserP2pUrl(nextUrl)) {
      cancelPendingBrowserLoad()
      commitBrowserEntry(BROWSER_P2P_URL, { kind: 'p2p' })
      setBrowserTitle(t('P2P sites'))
      return
    }

    const noteKey = parseP2pmdNoteLink(nextUrl)
    if (noteKey) {
      cancelPendingBrowserLoad()
      openInternalApp('p2pmd')
      setP2pmdJoinKey(noteKey)
      setP2pmdSetupError(null)
      setStatus('Note key ready. Press Join to open it.')
      return
    }

    if (isHyperUrl(nextUrl)) {
      await loadHyperBrowserUrl(nextUrl)
      return
    }

    if (isWebUrl(nextUrl)) {
      cancelPendingBrowserLoad()
      const tabId = browserTabsStateRef.current.activeTabId
      const webUrl = upgradeBrowserUrl(tabId, nextUrl)
      prepareBrowserWebViewLoad(tabId, webUrl)
      commitBrowserEntry(webUrl, {
        kind: 'web',
        uri: webUrl
      })
      browserStartedLoadsRef.current.set(tabId, webUrl)
      setBrowserTitle(webUrl)
      return
    }

    cancelPendingBrowserLoad()
    showBrowserError(nextUrl, t('Unsupported URL scheme'))
  }

  async function loadRestoredBrowserUrl (url: string) {
    const internalApp = getRuntimeAppFromUrl(url)

    if (url === BROWSER_HOME_URL) {
      replaceBrowserEntry(BROWSER_HOME_URL, { kind: 'home' })
      setBrowserTitle(t('New tab'))
      return
    }

    const viewerUrl = normalizeViewerUrl(url)
    if (viewerUrl) {
      openDriveViewer(viewerUrl, false)
      return
    }

    if (internalApp) {
      openInternalApp(internalApp, false, getRuntimeAppLaunchSuffix(url))
      return
    }

    if (isBrowserP2pUrl(url)) {
      replaceBrowserEntry(BROWSER_P2P_URL, { kind: 'p2p' })
      setBrowserTitle(t('P2P sites'))
      return
    }

    // A note key tapped in PeerChat opens a new tab, and a new tab lands here
    // rather than in loadBrowserUrl, so without this the link that already
    // worked from the address bar came back as an error page.
    const noteKey = parseP2pmdNoteLink(url)
    if (noteKey) {
      openInternalApp('p2pmd', false)
      setP2pmdJoinKey(noteKey)
      setP2pmdSetupError(null)
      setStatus('Note key ready. Press Join to open it.')
      return
    }

    if (isHyperUrl(url)) {
      await loadHyperBrowserUrl(url, false, false)
      return
    }

    if (isWebUrl(url)) {
      const tabId = browserTabsStateRef.current.activeTabId
      const webUrl = upgradeBrowserUrl(tabId, url)
      replaceBrowserEntry(webUrl, { kind: 'web', uri: webUrl })
      browserStartedLoadsRef.current.set(tabId, webUrl)
      setBrowserTitle(webUrl)
      return
    }

    showBrowserError(url, t('Unsupported restored URL scheme'))
  }

  async function loadHyperBrowserUrl (
    nextUrl: string,
    shouldCommit = true,
    allowDownload = true
  ) {
    const loadSeq = ++browserLoadSeqRef.current
    setBrowserIsLoading(true)
    setBrowserTitle(t('Loading Hyper...'))
    setStatus(`Loading ${nextUrl}`)

    try {
      const response = await callRpc(RPC_HYPER_FETCH, {
        url: nextUrl,
        method: 'GET',
        inlineAssets: true
      })
      if (isStaleBrowserLoad(loadSeq, browserLoadSeqRef.current)) return

      if (!response.ok) {
        // With the backend's code, so a drive not found yet says so.
        throw Object.assign(
          new Error(response.error || response.statusText || t('Unable to load Hyper page')),
          { code: typeof response.code === 'string' ? response.code : undefined }
        )
      }

      const responseUrl = response.url &&
        response.url.length <= MAX_BROWSER_URL_LENGTH &&
        isHyperUrl(response.url)
        ? response.url
        : nextUrl

      // A folder that is not a website opens in the Hyperdrive viewer
      // instead, in this tab, under the viewer's address: one that came back
      // as a list of names, or as its README or another index file that is
      // not a web page, which the viewer shows under the list. Before a
      // download, since a folder is never one. History keeps the hyper://
      // address, as it did for the list.
      const viewerUrl = getFolderViewerRedirect(nextUrl, response)
      if (viewerUrl) {
        recordCompletedBrowserVisit(
          browserTabsStateRef.current.activeTabId,
          responseUrl,
          getBrowserHistoryDocumentTitle(response.body, responseUrl)
        )
        openDriveViewer(viewerUrl, shouldCommit)
        return
      }

      if (response.downloadUrl) {
        if (!allowDownload) {
          throw new Error(t('Open this Hyper file from the address bar to download it.'))
        }

        const accepted = await requestBrowserDownload(response.downloadUrl)
        if (isStaleBrowserLoad(loadSeq, browserLoadSeqRef.current)) return

        const currentState = browserTabsStateRef.current
        const currentTab = currentState.tabs.find(({ id }) => id === currentState.activeTabId)
        if (currentTab) applyBrowserTab(currentTab)
        setStatus(
          accepted
            ? `Downloading ${response.downloadName || 'Hyper file'}`
            : 'Unable to start Hyper download'
        )
        return
      }

      const isMedia = Boolean(response.mediaType && response.mediaUrl)
      const html = isMedia
        ? createHyperMediaHtml(response)
        : createHyperBrowserHtml(response, nextUrl, browserIsDark)
      const source: BrowserSource = {
        kind: 'hyper',
        // Android runs the before-load script after a page loaded from a
        // string has run its own, so there the bridge comes in the page itself.
        html: Platform.OS === 'android' && !isMedia
          ? withLlmBridgeScript(
            withHyperBridgeScript(html, getBrowserTabToken(browserTabsStateRef.current.activeTabId)),
            getBrowserTabToken(browserTabsStateRef.current.activeTabId)
          )
          : html,
        baseUrl: nextUrl,
        ...(response.private ? { private: true } : {})
      }

      if (shouldCommit) {
        commitBrowserEntry(responseUrl, source)
      } else {
        replaceBrowserEntry(responseUrl, source)
      }

      const pageTitle = response.mediaName || getBrowserHistoryDocumentTitle(response.body, responseUrl)
      setBrowserTitle(pageTitle)
      updateBrowserTabTitle(browserTabsStateRef.current.activeTabId, pageTitle)
      recordCompletedBrowserVisit(
        browserTabsStateRef.current.activeTabId,
        responseUrl,
        pageTitle
      )
      setStatus(`Loaded ${response.status || 200} ${response.statusText || 'OK'}`)
    } catch (error) {
      if (isStaleBrowserLoad(loadSeq, browserLoadSeqRef.current)) return

      const message = error instanceof Error ? error.message : String(error)
      const code = (error as { code?: unknown } | null)?.code
      const source: BrowserSource = {
        kind: 'error',
        html: createBrowserErrorHtml(nextUrl, message, browserIsDark, typeof code === 'string' ? code : undefined)
      }

      if (shouldCommit) {
        commitBrowserEntry(nextUrl, source)
      } else {
        replaceBrowserEntry(nextUrl, source)
      }

      setBrowserTitle(t('Page failed'))
      setStatus(message)
    } finally {
      if (loadSeq === browserLoadSeqRef.current) {
        setBrowserIsLoading(false)
      }
    }
  }

  function openBrowserHome () {
    commitBrowserEntry(BROWSER_HOME_URL, { kind: 'home' })
    setBrowserTitle(t('New tab'))
    setStatus('Browser home')
  }

  function openInternalApp (app: RuntimeTab, shouldCommit = true, launchSuffix = '') {
    // A PeerChat invite is read here and handed to the chat, then left out of
    // the tab's address. Kept there, its room key sat in the address bar, and
    // the tab opened the invite again after a restart, over whichever chat the
    // tab had moved on to. The desktop clears it from the address the same way.
    const invitedRoom = app === 'peerchat' ? parsePeerChatInvite(launchSuffix) : ''
    const invitedPeer = app === 'peerchat' ? parsePeerChatDirectInvite(launchSuffix) : ''
    // A shared PeerTunes playlist (#playlist=...) goes to the page once, the
    // same way. Kept in the address, every restart opened that playlist again,
    // over the song the page had saved, which is where a tap on the widget
    // should land.
    const appUrl = `${getRuntimeAppUrl(app)}${invitedRoom || invitedPeer || app === 'peertunes' ? '' : launchSuffix}`
    cancelPendingBrowserLoad()
    setActiveTab(app)
    setBrowserTitle(getRuntimeAppTitle(app))
    setStatus(`${getRuntimeAppTitle(app)} opened`)

    if (shouldCommit) {
      commitBrowserEntry(appUrl, { kind: 'app', app })
    } else {
      replaceBrowserEntry(appUrl, { kind: 'app', app })
    }

    if (app === 'peerchat') {
      // The whole invite, so who made the room comes with it. See
      // peerchat/peerchat-invite.mjs.
      if (invitedRoom) {
        const invite = parsePeerChatRoomInvite(launchSuffix)
        setRequestedPeerChatRoomKey(buildPeerChatInviteUrl(invitedRoom, invite?.creatorKey, invite?.creatorProof))
      }
      // A personal invite names a person rather than a room, so it asks them
      // rather than joining anything.
      if (invitedPeer) setRequestedPeerChatPeerId(invitedPeer)
    }

    if (app === 'peertunes') {
      setPeertunesMounted(true)
      setPeertunesLaunchSuffix(launchSuffix)
      void ensurePeerTunesServer()
    }
  }

  // The same download the Hyperdrive screen starts, asked for by the PeerTunes
  // page. An imported playlist is a list of hyper:// urls and nothing more
  // until the folder behind it is on the device.
  async function keepPeerTunesFolderOffline (url: string) {
    try {
      const response = await callRpc(RPC_HYPER_OFFLINE_KEEP, { url, wait: false })
      if (!response.ok) return { ok: false, error: response.error || 'Unable to keep this offline.' }
      const status = (response.item as { status?: string } | undefined)?.status
      if (status === 'waiting-for-wifi') setStatus('Offline download waiting for Wi-Fi')
      return { ok: true, status }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  // Which of the PeerTunes page's folders are still kept on the device, and
  // which were removed in Settings, P2P Data: only those lose their songs.
  async function peerTunesKeptFolders (urls: string[]) {
    try {
      const response = await callRpc(RPC_HYPER_OFFLINE_LIST, {})
      if (!response.ok) return { ok: false, error: response.error || 'Unable to read offline folders.' }
      const items = Array.isArray(response.items) ? response.items as { driveKey?: string, path?: string }[] : []
      const removed = Array.isArray(response.removed) ? response.removed as { driveKey?: string, path?: string }[] : []
      return { ok: true, ...keptFolderState(urls, items, removed) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async function ensurePeerTunesServer () {
    setPeertunesError(null)

    try {
      // Starting the loopback server is quick. callRpc itself never times out,
      // which is right for a long hyper read but means a wedged worklet would
      // leave this screen spinning with no way back, so bound this one call.
      const response = await Promise.race([
        callRpc(RPC_PEERTUNES_START, {}),
        new Promise<never>((_resolve, reject) => {
          setTimeout(
            () => reject(new Error(t('PeerTunes took too long to start. Try again.'))),
            PEERTUNES_START_TIMEOUT_MS
          )
        })
      ])

      if (!response.ok || !response.localUrl || !response.token) {
        const message = response.error || t('Failed starting PeerTunes')
        setPeertunesError(message)
        setStatus(message)
        return
      }

      setPeertunesUrl(response.localUrl)
      setPeertunesResetId(typeof response.resetId === 'string' ? response.resetId : '')
      // Only the PeerTunes view gets it. A restarted server has a new one,
      // and the view loads the page again with it.
      setPeertunesToken(response.token)

      // The library lives in this origin's IndexedDB, so a different port means
      // an empty library. Say so rather than letting the music look lost.
      if (response.usingFallbackPort) {
        setStatus('PeerTunes started on a temporary port, so your saved library is not available')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setPeertunesError(message)
      setStatus(message)
    }
  }

  // A hyper:// folder's Files, Photos or Videos view, in this tab. A new
  // address for the viewer is a new page, so the viewer loads again even in
  // a tab that already showed it.
  function openDriveViewer (viewerUrl: string, shouldCommit = true) {
    const route = parseViewerUrl(viewerUrl)
    if (!route) return
    cancelPendingBrowserLoad()
    // A phone with no epoch yet, a new one or one Remove my data emptied,
    // gets one before the viewer first opens, so a cache left from before is
    // never taken for this one's.
    if (browserPreferencesReady && !browserPreferences.hyperdriveViewerEpoch) bumpHyperdriveViewerEpoch()
    const tabId = browserTabsStateRef.current.activeTabId
    setActiveTab('hyper')
    if (shouldCommit) {
      commitBrowserEntry(viewerUrl, { kind: 'viewer' })
    } else {
      replaceBrowserEntry(viewerUrl, { kind: 'viewer' })
    }
    remountBrowserWebView(tabId)
    setBrowserTitle(viewerTitle(route))
    setStatus(`Opened ${viewerUrl}`)
  }

  // Starts the viewer's server, or finds it running, and says where it is and
  // this run's secret. The secret goes to the viewer's page, nowhere else.
  async function ensureDriveViewerServer (): Promise<{ localUrl: string, token: string } | null> {
    setDriveViewerError(null)

    try {
      // As for PeerTunes: quick to start, and bounded, so a wedged worklet
      // shows Try again rather than a spinner for good.
      const response = await Promise.race([
        callRpc(RPC_HYPERDRIVE_VIEWER_START, {}),
        new Promise<never>((_resolve, reject) => {
          setTimeout(
            () => reject(new Error(t('This folder took too long to open. Try again.'))),
            DRIVE_VIEWER_START_TIMEOUT_MS
          )
        })
      ])

      if (!response.ok || !response.localUrl || !isRunToken(response.token)) {
        const message = response.error || t('This folder could not be opened.')
        setDriveViewerError(message)
        setStatus(message)
        return null
      }

      const running = { localUrl: String(response.localUrl), token: String(response.token) }
      // A server started again has a new secret, and the viewer loads again
      // with it.
      setDriveViewerServer((current) => current && current.localUrl === running.localUrl && current.token === running.token
        ? current
        : { ...running, run: (current?.run || 0) + 1 })
      if (response.usingFallbackPort) {
        setStatus('The Hyperdrive viewer started on a temporary port, so its saved pictures are not available')
      }
      return running
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setDriveViewerError(message)
      setStatus(message)
      return null
    }
  }

  // The viewer moved to another folder or view. The tab's address and title
  // follow it in the entry it has, so back still leaves the viewer.
  function onDriveViewerRoute (url: string, title: string) {
    const { activeTabId, tabs } = browserTabsStateRef.current
    const tab = tabs.find((item) => item.id === activeTabId)
    const entry = tab?.history[tab.historyIndex]
    if (!tab || !entry || entry.source.kind !== 'viewer') return
    if (entry.url !== url) replaceBrowserEntry(url, entry.source)
    setBrowserTitle(normalizeBrowserTabTitle(title))
    updateBrowserTabTitle(tab.id, title)
  }

  // Saved through the viewer's own server, under the name the file has in
  // the drive, and listed in Downloads like any other. The server signs the
  // address for that one file, so what Downloads keeps opens nothing else.
  async function onDriveViewerDownload (hyperUrl: string, name: string) {
    const tabId = browserTabsStateRef.current.activeTabId
    try {
      const response = await callRpc(RPC_HYPERDRIVE_VIEWER_DOWNLOAD, { url: hyperUrl, name })
      if (!response.ok || typeof response.downloadUrl !== 'string') {
        setStatus(response.error || 'Unable to start this download')
        return
      }
      startBrowserDownload(response.downloadUrl, tabId)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    }
  }

  function showBrowserError (targetUrl: string, message: string) {
    const source: BrowserSource = {
      kind: 'error',
      html: createBrowserErrorHtml(targetUrl, message, browserIsDark)
    }

    commitBrowserEntry(targetUrl, source)
    setBrowserTitle(t('Page failed'))
    setStatus(message)
  }

  function onBrowserBack () {
    browserUserInteractedRef.current = true
    cancelPendingBrowserLoad()
    Keyboard.dismiss()

    const tabsState = browserTabsStateRef.current
    const tabId = tabsState.activeTabId
    const activeBrowserTab = tabsState.tabs.find((tab) => tab.id === tabId)
    const currentEntry = activeBrowserTab?.history[activeBrowserTab.historyIndex]
    if (!activeBrowserTab || !currentEntry) return

    if (queueBrowserStep(tabId, 'back')) return

    const traversal = getBrowserTraversal(
      { history: activeBrowserTab.history, historyIndex: activeBrowserTab.historyIndex },
      'back',
      getLiveBrowserWebHistory(tabId),
      // Android's WebView says rightly when it cannot go there.
      Platform.OS === 'android'
    )
    const stepBack = () => {
      if (traversal?.mode === 'webview' && startBrowserWebViewTraversal(tabId, 'back')) return
      const nextState = traversal?.mode === 'rebuild'
        ? traversal.state
        : getBrowserBackState({ history: activeBrowserTab.history, historyIndex: activeBrowserTab.historyIndex })
      if (nextState) rebuildBrowserStep(tabId, nextState)
    }

    // Settings, Bookmarks and History are sheets over the tab, not entries in
    // it. Back from a page one of them opened shows it again, and the tab
    // steps back under it too, so closing it lands where it was opened from.
    // Left on the page, closing Bookmarks showed that page again and it took
    // another back to get home. Only while that page is still the one on
    // screen, in the tab it opened in: navigate on, or switch tabs, and back is
    // ordinary again.
    const settingsReturnPage = getSettingsReturnPage(settingsReturnRef.current, {
      tabId,
      url: currentEntry.url
    })
    if (settingsReturnPage) {
      settingsReturnRef.current = null
      stepBack()
      setBrowserSettingsInitialPage(settingsReturnPage)
      setBrowserSettingsVisible(true)
      return
    }
    const listReturnScreen = getListReturnScreen(listReturnRef.current, {
      tabId,
      historyIndex: activeBrowserTab.historyIndex
    })
    if (listReturnScreen) {
      listReturnRef.current = null
      stepBack()
      if (listReturnScreen === 'bookmarks') setBrowserBookmarksVisible(true)
      else setBrowserHistoryVisible(true)
      return
    }

    stepBack()
  }

  // Android hands a file over in native code and the page does not change, so
  // native code says so (PeerSkyFileDownload in PeerSkyWebViewManager), and a
  // tab sent to a file from the address bar steps back, as on iOS.
  const leaveFileHandoffRef = useRef<typeof leaveFileHandoff | null>(null)
  leaveFileHandoffRef.current = leaveFileHandoff
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const subscription = DeviceEventEmitter.addListener('PeerSkyFileDownload', (event: { url?: unknown, viewTag?: unknown }) => {
      if (typeof event?.url !== 'string') return
      const viewTag = typeof event.viewTag === 'number' ? event.viewTag : null
      const tabId = (viewTag !== null && browserWebViewTabsRef.current.get(viewTag)) || browserTabsStateRef.current.activeTabId
      if (!tabId) return
      if (browserTabsStateRef.current.activeTabId === tabId) setBrowserIsLoading(false)
      leaveFileHandoffRef.current?.(tabId, event.url, viewTag)
    })
    return () => subscription.remove()
  }, [])

  // Android keeps the app running for PeerChat after a swipe away, and a tab
  // went on playing with nothing left on screen to stop it.
  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener('PeerSkyTaskRemoved', () => {
      for (const webView of browserWebViewRefs.current.values()) {
        webView?.injectJavaScript(PAUSE_ALL_MEDIA_SCRIPT)
      }
    })
    return () => subscription.remove()
  }, [])

  // Half-sent uploads, per tab. A body crosses the bridge in pieces because
  // postMessage carries text, so the pieces are held until the last one lands.
  const hyperBridgePendingRef = useRef(new Map<string, Map<number, string>>())

  /**
   * A page asking for a hyper:// address its WebView cannot fetch for itself.
   *
   * @returns true when the message was ours, so nothing else tries to read it.
   */
  // One question per site at a time: a page that fires several writes at
  // once waits on the same answer.
  const publishingPromptsRef = useRef(new Map<string, Promise<boolean>>())

  function decidePublishing (siteId: string) {
    const decided = browserPreferences.publishingSites[siteId]
    if (decided) return Promise.resolve(decided === 'allow')
    const pending = publishingPromptsRef.current.get(siteId)
    if (pending) return pending

    const prompt = new Promise<boolean>((resolve) => {
      Alert.alert(
        t('Let this site publish?'),
        t('{site} wants to create hyper:// drives on this phone and save files to them. Anyone with the link can read what it publishes.', { site: formatBridgeSite(siteId) }),
        [
          { text: t('Don\'t allow'), style: 'cancel', onPress: () => { setPublishingSite(siteId, 'block'); resolve(false) } },
          { text: t('Allow'), onPress: () => { setPublishingSite(siteId, 'allow'); resolve(true) } }
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      )
    }).finally(() => publishingPromptsRef.current.delete(siteId))
    publishingPromptsRef.current.set(siteId, prompt)
    return prompt
  }

  function handleHyperBridgeMessage (
    tabId: string,
    data: string,
    token: string,
    page: { url: string, reportedUrl: string, isHyper: boolean, isWeb: boolean }
  ) {
    let pending = hyperBridgePendingRef.current.get(tabId)
    if (!pending) {
      pending = new Map<number, string>()
      hyperBridgePendingRef.current.set(tabId, pending)
    }

    const message = readHyperBridgeMessage(data, { token, pending })
    if (message.kind === 'ignore') return false
    if (message.kind === 'buffered') return true

    const settle = (reply: object) => {
      browserWebViewRefs.current.get(tabId)?.injectJavaScript(
        createHyperBridgeSettleScript(token, message.id, reply)
      )
    }

    if (message.kind === 'error') {
      settle({ error: message.error })
      return true
    }

    // Only hyper:// and https:// pages may use the bridge, each as a site of
    // its own.
    const siteId = getHyperBridgeSite(page)
    if (!siteId) {
      settle({ error: 'hyper:// requests only work from a hyper:// or https:// page' })
      return true
    }

    const forward = () => {
      void callRpc(RPC_HYPER_FETCH, {
        url: message.url,
        method: message.method,
        headers: message.headers,
        body: message.body,
        page: page.url
      })
        .then((response) => settle(createHyperBridgeReply(response)))
        .catch((error) => settle({
          error: error instanceof Error ? error.message : String(error)
        }))
    }

    if (message.method === 'GET' || message.method === 'HEAD') {
      forward()
      return true
    }

    // An incognito tab keeps nothing, and both the answer and the drives
    // would outlive it.
    if (isIncognitoTab(tabId)) {
      settle({ error: 'Sites cannot publish from an incognito tab' })
      return true
    }

    // A write puts files on this phone and shares them, so the person decides,
    // once per site. A tab in the background cannot ask.
    if (browserTabsStateRef.current.activeTabId !== tabId) {
      settle({ error: 'Open this tab to let it publish' })
      return true
    }
    void decidePublishing(siteId).then((allowed) => {
      if (allowed) forward()
      else settle({ error: 'Publishing from this site is off. You can change that in Settings, under Permissions.' })
    })
    return true
  }

  // window.llm on hyper:// pages (app/llm-bridge.mjs): asks the person each
  // time a page loads before its prompts go anywhere.
  const llmPageHostRef = useRef<ReturnType<typeof createLlmPageHost> | null>(null)
  if (!llmPageHostRef.current) {
    llmPageHostRef.current = createLlmPageHost({
      call: (command, data = {}) => callRpc(command, data),
      inject: (tabId, script) => { browserWebViewRefs.current.get(tabId)?.injectJavaScript(script) },
      isActiveTab: (tabId) => browserTabsStateRef.current.activeTabId === tabId
    })
  }

  function remountBrowserWebView (tabId: string) {
    llmPageHostRef.current?.forgetTab(tabId)
    const generation = (browserWebViewGenerationsRef.current.get(tabId) || 0) + 1
    browserWebViewGenerationsRef.current.set(tabId, generation)
    setBrowserWebViewGenerations((current) => ({ ...current, [tabId]: generation }))
    // The new WebView has a list of its own, empty, and nothing it was asked.
    browserWebHistoryRef.current.delete(tabId)
    browserWebViewUrisRef.current.delete(tabId)
    browserStartedLoadsRef.current.delete(tabId)
    clearBrowserTraversal(tabId)
  }

  // The address a tab's WebView is given to load (getBrowserWebViewSource).
  // A WebView that is not built yet has nothing in browserWebViewRefs: its
  // ref is let go as it is taken down.
  function getBrowserWebViewUri (tabId: string, key: string, source: { uri: string, view?: number }) {
    const sent = getBrowserWebViewSource(
      browserWebViewUrisRef.current.get(tabId),
      key,
      source,
      browserWebViewRefs.current.has(tabId)
    )
    browserWebViewUrisRef.current.set(tabId, sent)
    return sent.uri
  }

  // Before the app sends a tab's WebView somewhere (needsNewBrowserWebView).
  function prepareBrowserWebViewLoad (tabId: string, url: string) {
    const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
    if (needsNewBrowserWebView(browserWebViewUrisRef.current.get(tabId), tab?.history[tab.historyIndex], url)) {
      remountBrowserWebView(tabId)
    }
  }

  // The WebView key a tab's step is shown with. A WebView built under another
  // key, for another kind of page, a new desktop view setting, new blocking
  // rules or a step built again, is a new WebView with an empty back list.
  function getBrowserWebViewInstanceKey (tab: BrowserTab, entry: BrowserHistoryEntry, generation: number) {
    return `${getBrowserWebViewKey(tab.id, entry.source.kind)}:${tab.desktopView === true ? 'desktop' : 'mobile'}:${contentBlockingGeneration}:${generation}`
  }

  // What the tab's WebView on screen said it can go back or forward to, or
  // null when that WebView has said nothing yet.
  function getLiveBrowserWebHistory (tabId: string) {
    const record = browserWebHistoryRef.current.get(tabId)
    const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
    const entry = tab?.history[tab.historyIndex]
    if (!record || !tab || !entry || !browserWebViewRefs.current.has(tabId)) return null
    const generation = browserWebViewGenerationsRef.current.get(tabId) || 0
    return record.key === getBrowserWebViewInstanceKey(tab, entry, generation) ? record : null
  }

  // A step built again from the tab's history, in a new WebView, which loads
  // its page as new. For anything the WebView on screen does not have.
  function rebuildBrowserStep (tabId: string, nextState: ReturnType<typeof getBrowserBackState>) {
    if (!nextState) return
    const entry = nextState.history[nextState.historyIndex]
    remountBrowserWebView(tabId)
    if (entry.source.kind === 'web') browserStartedLoadsRef.current.set(tabId, entry.url)
    applyBrowserState({ ...nextState, webCanGoBack: false, webCanGoForward: false }, tabId)
    setBrowserTitle(getBrowserEntryTitle(entry))
    setActiveTab(entry.source.kind === 'app' ? entry.source.app : 'hyper')
  }

  // Back or Forward in the tab's own WebView, which has the page as it was
  // left. The tab's history moves when the WebView says where it went, in
  // onNavigationStateChange. A WebView that does not move at all never had
  // the page, and the step is built again after all.
  function startBrowserWebViewTraversal (tabId: string, direction: BrowserTraversal['direction']) {
    const webView = browserWebViewRefs.current.get(tabId)
    if (!webView) return false
    clearBrowserTraversal(tabId)
    browserStartedLoadsRef.current.delete(tabId)
    const traversal: BrowserTraversal = {
      direction,
      generation: browserWebViewGenerationsRef.current.get(tabId) || 0,
      startedAt: Date.now(),
      moved: false,
      started: false,
      queued: [],
      timer: null
    }
    traversal.timer = setTimeout(() => {
      if (browserTraversalsRef.current.get(tabId) !== traversal || traversal.moved) return
      browserTraversalsRef.current.delete(tabId)
      browserWebHistoryRef.current.delete(tabId)
      const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
      if (!tab || browserTabsStateRef.current.activeTabId !== tabId) return
      const state = { history: tab.history, historyIndex: tab.historyIndex }
      rebuildBrowserStep(tabId, direction === 'back' ? getBrowserBackState(state) : getBrowserForwardState(state))
    }, BROWSER_TRAVERSAL_FALLBACK_MS)
    browserTraversalsRef.current.set(tabId, traversal)
    if (direction === 'back') webView.goBack()
    else webView.goForward()
    return true
  }

  // Let go of a Back or Forward on its way, and of any pressed after it.
  function clearBrowserTraversal (tabId: string) {
    const traversal = browserTraversalsRef.current.get(tabId)
    if (traversal?.timer) clearTimeout(traversal.timer)
    browserTraversalsRef.current.delete(tabId)
    browserQueuedStepsRef.current.delete(tabId)
  }

  // An http:// page on the web, tried over https:// first, as Safari and
  // Chrome do. Plain http:// is not opened at all, so it showed "This page is
  // not secure" for sites that had https:// all along. The same address back
  // as http:// within a moment, from a site that sends https:// back to
  // http://, goes as it is, to that page.
  function upgradeBrowserUrl (tabId: string, url: string) {
    const httpsUrl = getHttpsUpgradeUrl(url)
    if (!httpsUrl) return url
    const last = browserHttpsUpgradesRef.current.get(tabId)
    if (last && last.httpUrl === url && Date.now() - last.at < HTTPS_UPGRADE_LOOP_MS) return url
    browserHttpsUpgradesRef.current.set(tabId, { httpUrl: url, httpsUrl, at: Date.now() })
    return httpsUrl
  }

  // The load the app started in this tab, once a page has landed: that page
  // takes the step the load made.
  function takeBrowserStartedLoad (tabId: string) {
    const url = browserStartedLoadsRef.current.get(tabId)
    browserStartedLoadsRef.current.delete(tabId)
    return url ? { move: 'replace' as const, from: url } : null
  }

  // A press while a step is on its way waits for it.
  function queueBrowserStep (tabId: string, direction: BrowserTraversal['direction']) {
    const traversal = browserTraversalsRef.current.get(tabId)
    if (!traversal || Date.now() - traversal.startedAt > BROWSER_TRAVERSAL_TTL_MS) return false
    traversal.queued.push(direction)
    return true
  }

  // The Back or Forward this tab's WebView was asked for, once its page has
  // landed: the report that says where it went. A page on its way only says
  // the WebView moved. Presses that waited for it go once the tab has drawn
  // where it landed.
  function takeBrowserTraversal (tabId: string, generation: number, loading: boolean) {
    const traversal = browserTraversalsRef.current.get(tabId)
    if (!traversal) return null
    if (traversal.generation !== generation || Date.now() - traversal.startedAt > BROWSER_TRAVERSAL_TTL_MS) {
      clearBrowserTraversal(tabId)
      return null
    }
    traversal.moved = true
    if (loading) return null
    clearBrowserTraversal(tabId)
    if (traversal.queued.length > 0) browserQueuedStepsRef.current.set(tabId, traversal.queued)
    return traversal.direction
  }

  function noteBrowserTraversalMoved (tabId: string, started = false) {
    const traversal = browserTraversalsRef.current.get(tabId)
    if (!traversal) return
    traversal.moved = true
    if (started) traversal.started = true
  }

  function onBrowserForward () {
    browserUserInteractedRef.current = true
    cancelPendingBrowserLoad()
    Keyboard.dismiss()

    const tabsState = browserTabsStateRef.current
    const tabId = tabsState.activeTabId
    const activeBrowserTab = tabsState.tabs.find((tab) => tab.id === tabId)
    const currentEntry = activeBrowserTab?.history[activeBrowserTab.historyIndex]
    if (!activeBrowserTab || !currentEntry) return

    if (queueBrowserStep(tabId, 'forward')) return

    const traversal = getBrowserTraversal(
      { history: activeBrowserTab.history, historyIndex: activeBrowserTab.historyIndex },
      'forward',
      getLiveBrowserWebHistory(tabId),
      // Android's WebView says rightly when it cannot go there.
      Platform.OS === 'android'
    )
    if (traversal?.mode === 'webview' && startBrowserWebViewTraversal(tabId, 'forward')) return
    rebuildBrowserStep(tabId, traversal?.mode === 'rebuild'
      ? traversal.state
      : getBrowserForwardState({ history: activeBrowserTab.history, historyIndex: activeBrowserTab.historyIndex }))
  }

  function onBrowserReload () {
    browserUserInteractedRef.current = true
    if (browserIsLoading && (browserSource.kind === 'web' || browserSource.kind === 'error')) {
      cancelPendingBrowserLoad()
      browserWebViewRefs.current.get(browserTabsState.activeTabId)?.stopLoading()
      return
    }

    reloadBrowserPage()
  }

  // Reloads whatever the tab shows. The address bar's button stops a page that
  // is still loading instead; a pull always reloads.
  function reloadBrowserPage () {
    if (browserSource.kind === 'web') {
      cancelPendingBrowserLoad()
      browserWebViewRefs.current.get(browserTabsState.activeTabId)?.reload()
      return
    }

    if (browserSource.kind === 'hyper') {
      void loadHyperBrowserUrl(browserCurrentUrl, false)
      return
    }

    // The viewer loads again where it is, and lists the folder again.
    if (browserSource.kind === 'viewer') {
      remountBrowserWebView(browserTabsState.activeTabId)
      return
    }

    if (browserSource.kind === 'app') {
      openInternalApp(browserSource.app, false)
      if (browserSource.app === 'ai') setAiReloadRequest((count) => count + 1)
    }
  }

  useEffect(() => {
    if (!browserPreferencesReady) return
    const script = createForceDarkScript(browserPreferences.forceDarkWebsites)
    for (const webView of browserWebViewRefs.current.values()) {
      webView?.injectJavaScript(script)
    }
  }, [browserPreferencesReady, browserPreferences.forceDarkWebsites])

  async function onContentBlockingEnabledChange (enabled: boolean) {
    const previousEnabled = browserPreferences.contentBlockingEnabled

    if (enabled) {
      try {
        const rulesReady = applyContentBlockingEnabled(true)
        if (!rulesReady) {
          const initialized = await initializeContentBlocking({ enabled: true })
          if (!initialized) throw new Error('Native content blocker is unavailable.')
        }
        if (!setContentBlockingPreference(true)) {
          throw new Error('Unable to save the content-blocking preference.')
        }
      } catch (error) {
        applyContentBlockingEnabled(previousEnabled)
        throw error
      }
    } else {
      if (!setContentBlockingPreference(false)) {
        throw new Error('Unable to save the content-blocking preference.')
      }
      applyContentBlockingEnabled(false)
    }

    refreshContentBlockedPages()
  }

  function onYoutubeAdBlockingEnabledChange (enabled: boolean) {
    if (!setYoutubeAdBlockingEnabled(enabled)) return
    applyYoutubeAdBlockingEnabled(enabled)
    refreshContentBlockedPages()
  }

  function refreshContentBlockedPages () {
    if (Platform.OS === 'ios') {
      setContentBlockingGeneration((generation) => generation + 1)
      return
    }

    for (const webView of browserWebViewRefs.current.values()) {
      webView.reload()
    }
  }

  function applyBrowserTab (tab: BrowserTab) {
    const entry = tab.history[tab.historyIndex]
    if (!entry) return

    setBrowserHistory(tab.history)
    setBrowserHistoryIndex(tab.historyIndex)
    setBrowserCurrentUrl(entry.url)
    setBrowserAddress(entry.url === BROWSER_HOME_URL ? '' : entry.url)
    setBrowserSource(entry.source)
    setBrowserCanGoBack(tab.historyIndex > 0)
    setBrowserCanGoForward(tab.history.length > tab.historyIndex + 1)
    setBrowserTitle(normalizeBrowserTabTitle(tab.title || getBrowserEntryTitle(entry)))
    setBrowserFavicon(
      entry.source.kind === 'web' || entry.source.kind === 'hyper'
        ? browserFaviconsRef.current.get(tab.id) || null
        : null
    )

    if (entry.source.kind === 'app') {
      setActiveTab(entry.source.app)
      if (entry.source.app === 'peertunes') {
        setPeertunesMounted(true)
        setPeertunesLaunchSuffix(getRuntimeAppLaunchSuffix(entry.url))
        // A PeerTunes tab coming back, after a restart or from the tab list,
        // needs its server as much as one just opened. Nothing asked for it,
        // so it spun until reloaded. Asking again for a running one is free.
        void ensurePeerTunesServer()
      }
    } else {
      setActiveTab('hyper')
    }

    setPendingRestoredUrl(
      entry.source.kind === 'restore' ? entry.url : null
    )
  }

  function createBrowserTab (targetUrl: string | null = null, { incognito = false }: { incognito?: boolean } = {}) {
    if (browserTabsStateRef.current.tabs.length >= MAX_BROWSER_TABS) {
      setStatus('Maximum number of tabs reached')
      return false
    }

    browserUserInteractedRef.current = true
    cancelPendingBrowserLoad()
    const nextState = (targetUrl
      ? addOpeningBrowserTabState(browserTabsStateRef.current, targetUrl, { incognito })
      : addBrowserTabState(browserTabsStateRef.current, { incognito })) as BrowserTabsState
    const tab = nextState.tabs.find((item) => item.id === nextState.activeTabId)

    updateBrowserTabsState(nextState)
    if (tab) applyBrowserTab(tab)
    if (targetUrl) setPendingRestoredUrl(targetUrl)
    setBrowserTabsVisible(false)
    setBrowserMenuVisible(false)
    setBrowserMediaTarget(null)
    setBrowserTitle(t('New tab'))
    return true
  }

  // A question typed in the home screen's search bar: AI Chat opens in this
  // tab and asks it with the web search on. AI is on, so the welcome that
  // leads to turning it on is not needed in between.
  function askAIFromHome (question: string) {
    const text = question.trim()
    if (!text) return
    if (showAiWelcome) {
      markWelcomeSeen(getAppWelcomeFile('ai'))
      setShowAiWelcome(false)
    }
    setHomeSearchFocused(false)
    setAiPendingQuestion({ id: Date.now(), text, tabId: browserTabsStateRef.current.activeTabId })
    void loadBrowserUrl(getRuntimeAppUrl('ai'))
  }

  // The robot at the start of the bar: AI Chat in this tab as the app's own
  // page opens it, past chats a tap away, with nothing asked or sent.
  function openAIFromHome () {
    setHomeSearchFocused(false)
    void loadBrowserUrl(getRuntimeAppUrl('ai'))
  }

  // A shortcut or a favourite tapped while the AI bar has the keyboard up.
  // The home page stays mounted underneath, and so would its keyboard.
  function openFromHome (targetUrl: string) {
    Keyboard.dismiss()
    void loadBrowserUrl(targetUrl)
  }

  // A link tapped inside one of the built-in apps is leaving that app. Opening
  // it over the top loses the chat you were reading or stops the music, so it
  // gets its own tab and the app stays where it was.
  function openBrowserUrlInNewTab (targetUrl: string, { fromTab = true }: { fromTab?: boolean } = {}) {
    // Not a tab left blank behind the App Store.
    const appStoreLink = getBrowserAppStoreLink(targetUrl)
    if (appStoreLink) {
      openExternalAppLink(appStoreLink)
      return
    }
    const openerTabId = browserTabsStateRef.current.activeTabId
    if (createBrowserTab(targetUrl)) {
      // Back from it, with nowhere further back in it, returns to this tab:
      // a link tapped in a chat went back to the home screen instead.
      if (fromTab && openerTabId) browserTabOpenersRef.current.set(browserTabsStateRef.current.activeTabId, openerTabId)
      return
    }
    void loadBrowserUrl(targetUrl)
  }

  // A link from another app, with PeerSky as the default browser, or a
  // notification: in a tab of its own, as other browsers do, and the tab on
  // screen stays as it was. It took that tab's place. An app open in a tab
  // already is shown there, and a tab with only the home page in it will do.
  // Android's Back from it goes back to the app the link came from.
  function openIncomingUrl (url: string) {
    const tabsState = browserTabsStateRef.current
    const app = getRuntimeAppFromUrl(url)
    const appTab = app ? findBrowserTabShowingApp(tabsState, app) as BrowserTab | null : null
    const activeTab = tabsState.tabs.find((tab) => tab.id === tabsState.activeTabId)
    if (appTab && appTab.id !== tabsState.activeTabId) {
      onBrowserSwitchTab(appTab.id)
      // Once the tab is on screen, so an invite in the link still opens.
      setPendingRestoredUrl(url)
      return
    }
    if (appTab || isUntouchedHomeTab(activeTab)) {
      // In front of whatever this tab was about to bring back, which stays
      // behind it in the tab's history.
      setPendingRestoredUrl(null)
      void loadBrowserUrl(url)
      return
    }
    openBrowserUrlInNewTab(url, { fromTab: false })
  }

  // A tab opened from another, by a link or a page's new window, closes back
  // to it once there is nowhere further back in it, as other browsers do.
  function closeTabToOpener () {
    const tabsState = browserTabsStateRef.current
    const openerTabId = browserTabOpenersRef.current.get(tabsState.activeTabId)
    if (!openerTabId || !tabsState.tabs.some((tab) => tab.id === openerTabId)) return false
    onBrowserCloseTab(tabsState.activeTabId, openerTabId)
    return true
  }

  // A tap on a home screen widget. An app goes back to the tab it is open in,
  // if there is one. Anything else opens in a new tab over what was there.
  function openWidgetTarget (targetUrl: string) {
    const app = getRuntimeAppFromUrl(targetUrl)
    if (!app && !isWebUrl(targetUrl) && !isHyperUrl(targetUrl) && !isBrowserP2pUrl(targetUrl)) return
    const tab = app ? findBrowserTabShowingApp(browserTabsStateRef.current, app) : null
    if (tab) {
      onBrowserSwitchTab(tab.id)
      return
    }
    openBrowserUrlInNewTab(targetUrl)
  }

  function onBrowserNewTab () {
    if (!createBrowserTab()) return
    setStatus('New tab')
  }

  function onBrowserNewIncognitoTab () {
    if (!privateBrowsingSupported) {
      Alert.alert(
        t('Incognito needs a newer WebView'),
        t('Update Android System WebView from Google Play, then try again.'),
        [{ text: t('OK') }]
      )
      return
    }
    if (!createBrowserTab(null, { incognito: true })) return
    setStatus('New incognito tab')
  }

  function isIncognitoTab (tabId: string) {
    return browserTabsStateRef.current.tabs.some((tab) => tab.id === tabId && tab.incognito === true)
  }

  function onBrowserToggleBookmark () {
    const page = { url: browserCurrentUrl, title: browserTitle, favicon: browserFavicon }
    // Undo puts it back where it was, in its folder.
    const place = findBrowserBookmark(page.url)
    const result = toggleBrowserBookmark(page)

    if (result === 'limit-reached') {
      const message = t('Delete a bookmark before adding another.')
      setStatus(`Maximum of 200 bookmarks reached. ${message}`)
      Alert.alert(t('Bookmark limit reached'), message, [{ text: t('OK') }])
    } else if (result) {
      setStatus(result === 'added' ? 'Bookmark added' : 'Bookmark removed')
      // A new bookmark can go straight into a folder. A removed one can come
      // back: the star is a toggle, so adding needs no Undo of its own.
      setBrowserToast(result === 'added'
        ? {
            id: Date.now(),
            message: t('Bookmarked'),
            actionLabel: t('Add to folder'),
            onAction: () => setBookmarkFolderUrl(page.url)
          }
        : {
            id: Date.now(),
            message: t('Bookmark removed'),
            actionLabel: t('Undo'),
            onAction: () => { if (place) restoreBrowserBookmark(place) }
          })
    } else {
      setStatus('Unable to update bookmark')
    }
  }

  // The home screen keeps eight, so a ninth is a choice rather than a queue:
  // say which one has to go instead of quietly dropping the oldest.
  function onBrowserToggleFavourite () {
    const result = toggleBrowserFavourite({
      url: browserCurrentUrl,
      title: browserTitle,
      favicon: browserFavicon
    })

    if (result === 'limit-reached') {
      Alert.alert(
        t('Home is full'),
        tp({ one: 'Remove one of your {count} favourites to add this one.', other: 'Remove one of your {count} favourites to add this one.' }, MAX_BROWSER_FAVOURITES),
        [{ text: t('OK') }]
      )
    } else if (result) {
      setStatus(result === 'added' ? 'Added to home' : 'Removed from home')
    } else {
      setStatus('Unable to update favourites')
    }
  }

  function onBrowserRemoveFavourite (favourite: { title: string, url: string }) {
    Alert.alert(
      favourite.title,
      t('Remove this from the home screen?'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Remove'),
          style: 'destructive',
          onPress: () => {
            if (removeBrowserFavourite(favourite.url)) setStatus('Removed from home')
          }
        }
      ]
    )
  }

  async function onBrowserSharePage () {
    if (!browserShareActionAvailable) return

    try {
      await shareLink({ title: browserTitle, message: browserCurrentUrl })
      setStatus('Page shared')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    }
  }

  function onBrowserMediaOpenInNewTab (targetUrl: string) {
    Keyboard.dismiss()
    if (!createBrowserTab(targetUrl, { incognito: isIncognitoTab(browserTabsStateRef.current.activeTabId) })) return
    setStatus('Opened in new tab')
  }

  function onBrowserMediaOpenInBackgroundTab (targetUrl: string, title: string) {
    if (browserTabsStateRef.current.tabs.length >= MAX_BROWSER_TABS) {
      setStatus('Maximum number of tabs reached')
      return
    }

    browserUserInteractedRef.current = true
    updateBrowserTabsState((state) => addBackgroundBrowserTabState(
      state,
      targetUrl,
      title || t('Media'),
      { incognito: isIncognitoTab(state.activeTabId) }
    ) as BrowserTabsState)
    setBrowserMediaTarget(null)
    setStatus('Opened in background tab')
  }

  // A tab an agent opens, once the person pressed Allow on its address
  // (ai/agent-host.ts): behind AI Chat, so the agent goes on working.
  function openAgentTab (targetUrl: string) {
    if (!isAgentTabUrl(targetUrl)) return false
    if (browserTabsStateRef.current.tabs.length >= MAX_BROWSER_TABS) {
      setStatus('Maximum number of tabs reached')
      return false
    }
    const host = /^[a-z]+:\/\/([^/?#]+)/i.exec(targetUrl)?.[1] || targetUrl
    updateBrowserTabsState((state) => addBackgroundBrowserTabState(
      state,
      targetUrl,
      host.slice(0, 80),
      { incognito: isIncognitoTab(state.activeTabId) }
    ) as BrowserTabsState)
    setStatus('Opened in background tab')
    return true
  }
  const openAgentTabRef = useRef(openAgentTab)
  openAgentTabRef.current = openAgentTab
  useEffect(() => {
    setAgentTabOpener((targetUrl) => openAgentTabRef.current(targetUrl))
    return () => setAgentTabOpener(null)
  }, [])

  // Notes an agent made (backend/ai/agent-notes.mjs), into Recent notes as
  // notes this phone hosts from its copy. The keys kept go back, so the
  // backend stops offering them.
  async function takeAgentNotes (notes: Array<{ key: string, name: string }>) {
    await readP2pmdRoomHistoryOnce()
    if (!p2pmdRoomHistoryRead) return []
    let rooms = p2pmdRoomHistoryRef.current
    const taken: string[] = []
    for (const note of notes) {
      const next = recordP2pmdRoom(rooms, { key: note.key, role: 'host', label: describeP2pmdNote(`# ${note.name}`).label }) as P2pmdRoomHistoryEntry[]
      if (next === rooms) continue
      rooms = next
      taken.push(note.key)
    }
    if (taken.length === 0) return []
    try {
      const response = await callBackend(RPC_PRIVATE_APP_FILE_WRITE, { name: P2PMD_ROOM_HISTORY_FILE, text: serializeP2pmdRoomHistory(rooms) })
      if (!response.ok) return []
    } catch {
      return []
    }
    p2pmdRoomHistoryRef.current = rooms
    setP2pmdRoomHistory(rooms)
    return taken
  }

  // A page can start a download without a tap, so nothing is saved until the
  // person says yes. iOS asks here; Android asks in PeerSkyWebViewManager.
  // A file, not a page: the WebView hands it over and loads nothing more, so
  // the tab stops showing a page on its way. Once the file is wanted, Downloads
  // opens on it, where its progress shows, rather than leaving a tab that looks
  // stuck loading. A pass for Wallet is in the system's own Add sheet by now,
  // with nothing left to ask (PeerSkyWalletPass).
  function confirmPageDownload (
    { downloadUrl, walletPass }: { downloadUrl: string, walletPass?: boolean },
    tabId: string,
    webViewTag: number | null
  ) {
    setBrowserIsLoading(false)
    leaveFileHandoff(tabId, downloadUrl, webViewTag)
    if (walletPass) return
    const { name, host } = describeBrowserDownload(downloadUrl)
    Alert.alert(
      t('Download this file?'),
      host ? t('{name}\nfrom {host}', { name, host }) : name,
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Download'), onPress: () => startBrowserDownload(downloadUrl, tabId) }
      ]
    )
  }

  // A link that opens in a new tab, or an address typed in, can turn out to be
  // a file, and the tab was left blank. See getFileHandoffAction.
  function leaveFileHandoff (tabId: string, fileUrl: string, webViewTag: number | null) {
    const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
    if (!tab) return
    const handoff = getFileHandoffAction({
      history: tab.history,
      historyIndex: tab.historyIndex,
      fileUrl,
      // Not knowing which WebView it was, take it that a page is showing.
      showedPage: webViewTag === null || browserWebViewsShowingPageRef.current.has(webViewTag)
    })
    if (handoff.action === 'close-tab') {
      onBrowserCloseTab(tabId, browserTabOpenersRef.current.get(tabId))
    } else if (handoff.state && browserTabsStateRef.current.activeTabId === tabId) {
      const entry = handoff.state.history[handoff.state.historyIndex]
      remountBrowserWebView(tabId)
      applyBrowserState(handoff.state)
      setBrowserTitle(getBrowserEntryTitle(entry))
      setActiveTab(entry.source.kind === 'app' ? entry.source.app : 'hyper')
    }
  }

  function startBrowserDownload (downloadUrl: string, tabId: string | null) {
    void requestBrowserDownload(downloadUrl, { incognito: tabId !== null && isIncognitoTab(tabId) })
    setBrowserMenuVisible(false)
    setBrowserDownloadsVisible(true)
  }

  function onBrowserMediaDownload (targetUrl: string, tabId: string | null) {
    startBrowserDownload(targetUrl, tabId)
  }

  async function retryBrowserDownload (download: BrowserDownload) {
    let retryUrl = download.sourceUrl
    const hyperUrl = getProxiedHyperUrl(retryUrl)

    // One the Hyperdrive viewer started comes from its own server, which
    // saves any kind of file. Its signature was for the run it started in,
    // so the server signs it again for the run going now.
    const viewerDownload = hyperUrl && isDriveViewerDownloadUrl(retryUrl, driveViewerServer?.localUrl || DRIVE_VIEWER_LOCAL_URL)
      ? parseDriveViewerDownloadUrl(retryUrl)
      : null
    if (viewerDownload) {
      try {
        const response = await callRpc(RPC_HYPERDRIVE_VIEWER_DOWNLOAD, viewerDownload)
        if (!response.ok || typeof response.downloadUrl !== 'string') {
          throw new Error(response.error || `Unable to retry ${download.name}`)
        }
        retryUrl = response.downloadUrl
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error))
        return false
      }
    } else if (hyperUrl) {
      try {
        const response = await callRpc(RPC_HYPER_FETCH, {
          url: hyperUrl,
          method: 'GET'
        })
        const proxyUrl = response.downloadUrl || response.mediaUrl
        if (!response.ok || !proxyUrl) {
          throw new Error(response.error || response.statusText || 'Hyper peer is unavailable')
        }
        retryUrl = proxyUrl
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setStatus(message)
        return false
      }
    }

    const retried = await retryBrowserDownloadFromSource(download, retryUrl)
    setStatus(retried ? `Retrying ${download.name}` : `Unable to retry ${download.name}`)
    return retried
  }

  async function openHyperdriveItem (item: {
    name: string
    source?: 'fetched' | 'published' | 'uploaded'
    type?: 'directory' | 'file'
    url: string
    localUri?: string
  }) {
    if (item.type !== 'directory') {
      if (item.localUri) {
        // A copy that is gone, or that no app takes, falls through to the
        // download or the file's own address rather than doing nothing.
        const opened = await openBrowserLocalFile(item.localUri, item.name).catch(() => false)
        if (opened) {
          setStatus(`Opened ${item.name}`)
          return false
        }
      }

      const downloads = await refreshBrowserDownloads()
      const existing = findCompletedHyperDownload(downloads, item)
      if (existing) {
        const opened = await openBrowserDownload(existing.id)
        if (opened) {
          setStatus(`Opened ${existing.name}`)
          return false
        }

        setStatus('No app is available to open this downloaded file')
        return false
      }
    }

    await loadBrowserUrl(item.url)
    return true
  }

  async function onBrowserMediaShare (targetUrl: string, title: string) {
    try {
      await shareLink({ title: title || browserTitle, message: targetUrl })
      setStatus('Shared')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    }
  }

  // A link held on iOS, picked from the menu PeerSkyWebViewManager shows for
  // it: the long-press sheet's buttons, and a tap on the held link opens it in
  // its tab. WebKit gives the menu the address and not the link's text, so the
  // address names the link, rather than the title of the page it is on.
  function onBrowserLinkAction (tabId: string, action: string, targetUrl: string) {
    if (action === 'open') void loadBrowserUrl(targetUrl)
    else if (action === 'new-tab') onBrowserMediaOpenInNewTab(targetUrl)
    else if (action === 'background-tab') onBrowserMediaOpenInBackgroundTab(targetUrl, targetUrl)
    else if (action === 'download') onBrowserMediaDownload(targetUrl, tabId)
    else if (action === 'share') void onBrowserMediaShare(targetUrl, targetUrl)
  }

  function updateActiveBrowserZoom (nextZoom: number) {
    const activeTabId = browserTabsStateRef.current.activeTabId
    const activeTab = browserTabsStateRef.current.tabs.find((tab) => tab.id === activeTabId)
    const zoom = normalizeBrowserPageZoom(nextZoom)

    updateBrowserTabsState((state) => updateBrowserTabState(
      state,
      activeTabId,
      { pageZoom: zoom }
    ) as BrowserTabsState)
    browserWebViewRefs.current.get(activeTabId)?.injectJavaScript(createBrowserAccessibilityScript({
      applyTextScale: Platform.OS === 'ios',
      desktopView: activeTab?.desktopView === true,
      enforceManualPageZoom: browserPreferences.enforceManualPageZoom,
      pageZoom: zoom,
      websiteTextScale: browserPreferences.websiteTextScale
    }))
    setStatus(`Zoom set to ${zoom}%`)
  }

  function onBrowserZoomIn () {
    const currentIndex = BROWSER_PAGE_ZOOMS.indexOf(activeBrowserPageZoom)
    if (currentIndex < 0 || currentIndex >= BROWSER_PAGE_ZOOMS.length - 1) return
    updateActiveBrowserZoom(BROWSER_PAGE_ZOOMS[currentIndex + 1])
  }

  function onBrowserZoomOut () {
    const currentIndex = BROWSER_PAGE_ZOOMS.indexOf(activeBrowserPageZoom)
    if (currentIndex <= 0) return
    updateActiveBrowserZoom(BROWSER_PAGE_ZOOMS[currentIndex - 1])
  }

  function onBrowserResetZoom () {
    updateActiveBrowserZoom(DEFAULT_BROWSER_PAGE_ZOOM)
  }

  function onBrowserToggleDesktopView () {
    const activeTabId = browserTabsStateRef.current.activeTabId
    const activeTab = browserTabsStateRef.current.tabs.find((tab) => tab.id === activeTabId)
    const nextDesktopView = activeTab?.desktopView !== true

    browserWebViewRefs.current.get(activeTabId)?.injectJavaScript(
      createBrowserAccessibilityScript({
        applyTextScale: Platform.OS === 'ios',
        desktopView: nextDesktopView,
        enforceManualPageZoom: browserPreferences.enforceManualPageZoom,
        pageZoom: normalizeBrowserPageZoom(activeTab?.pageZoom),
        websiteTextScale: browserPreferences.websiteTextScale
      })
    )
    updateBrowserTabsState((state) => updateBrowserTabState(
      state,
      activeTabId,
      { desktopView: nextDesktopView }
    ) as BrowserTabsState)

    setStatus(nextDesktopView ? 'Desktop View enabled' : 'Desktop View disabled')
  }

  function onBrowserOpenBookmarks () {
    setBrowserMenuVisible(false)
    setBrowserBookmarksVisible(true)
  }

  // A page opened from Bookmarks or History goes into the entry after this
  // one, and back from it returns to the list it came from first.
  function openFromList (screen: 'bookmarks' | 'history', targetUrl: string) {
    const tabsState = browserTabsStateRef.current
    const tab = tabsState.tabs.find((candidate) => candidate.id === tabsState.activeTabId)
    settingsReturnRef.current = null
    listReturnRef.current = tab
      ? { screen, tabId: tab.id, historyIndex: tab.historyIndex + 1 }
      : null
    void loadBrowserUrl(targetUrl)
  }

  function onBrowserOpenDownloads () {
    setBrowserMenuVisible(false)
    setBrowserDownloadsVisible(true)
  }

  function onBrowserOpenHistory () {
    setBrowserMenuVisible(false)
    setBrowserHistoryVisible(true)
  }

  function onBrowserSwitchTab (tabId: string) {
    if (tabId === browserTabsStateRef.current.activeTabId) {
      setBrowserTabsVisible(false)
      return
    }

    browserUserInteractedRef.current = true
    cancelPendingBrowserLoad()
    const nextState = switchBrowserTabState(browserTabsStateRef.current, tabId) as BrowserTabsState
    const tab = nextState.tabs.find((item) => item.id === nextState.activeTabId)

    updateBrowserTabsState(nextState)
    if (tab) applyBrowserTab(tab)
    setBrowserTabsVisible(false)
    if (tab) {
      const entry = tab.history[tab.historyIndex]
      if (entry && isBrowserWebViewSource(entry.source)) {
        scheduleBrowserTabPreview(tab.id, entry, 400)
      }
    }
    setStatus('Tab switched')
  }

  function onBrowserCloseTab (tabId: string, returnTo?: string): string | null {
    browserUserInteractedRef.current = true
    const currentTabsState = browserTabsStateRef.current
    const isClosingActive = tabId === currentTabsState.activeTabId
    if (isClosingActive) cancelPendingBrowserLoad()
    const closingIndex = currentTabsState.tabs.findIndex((item) => item.id === tabId)
    const closed = snapshotClosedBrowserTab(currentTabsState.tabs[closingIndex], Date.now(), {
      index: closingIndex,
      wasActive: isClosingActive
    }) as ClosedBrowserTab | null
    if (closed) updateRecentlyClosedTabs(rememberClosedBrowserTabs(recentlyClosedTabsRef.current, [closed]) as ClosedBrowserTab[])

    const nextState = closeBrowserTabState(currentTabsState, tabId, returnTo) as BrowserTabsState
    const tab = nextState.tabs.find((item) => item.id === nextState.activeTabId)

    // Closing the active tab next to a live note lands on the note, and that
    // swaps the whole screen: the tab list, its modal and every web view come
    // down in one commit. A layout animation configured for that commit is
    // animating views that are being freed underneath it, which took the app
    // with it. Animate the ordinary case, and get out of the way of this one.
    const entersNoteWorkspace = isClosingActive &&
      p2pmdWorkspaceReady &&
      isP2pmdWorkspaceTab(tab)

    if (entersNoteWorkspace) {
      setBrowserTabsVisible(false)
    } else {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
    }

    updateBrowserTabsState(nextState)
    forgetBrowserTabResources(tabId)
    if (isClosingActive && tab) applyBrowserTab(tab)
    setStatus('Tab closed')
    return closed ? closed.key : null
  }

  // What the app kept for a tab that is gone.
  function forgetBrowserTabResources (tabId: string) {
    removeBrowserTabPreview(tabId)
    browserFaviconsRef.current.delete(tabId)
    browserLastRecordedUrlsRef.current.delete(tabId)
    browserCommittedUrlsRef.current.delete(tabId)
    for (const [tag, id] of browserWebViewTabsRef.current) {
      if (id === tabId) browserWebViewTabsRef.current.delete(tag)
    }
    browserMediaTokensRef.current.delete(tabId)
    browserPageMovesRef.current.delete(tabId)
    browserAddedPagesRef.current.delete(tabId)
    browserWebHistoryRef.current.delete(tabId)
    browserWebViewUrisRef.current.delete(tabId)
    browserStartedLoadsRef.current.delete(tabId)
    clearBrowserTraversal(tabId)
    browserTabOpenersRef.current.delete(tabId)
    hyperBridgePendingRef.current.delete(tabId)
    llmPageHostRef.current?.forgetTab(tabId)
    // An AI Chat answer on its way to the tab stops with it, and is saved.
    forgetAIChatTab(tabId)
    browserWebViewGenerationsRef.current.delete(tabId)
    setBrowserWebViewGenerations((current) => {
      if (!(tabId in current)) return current
      const next = { ...current }
      delete next[tabId]
      return next
    })
    setBrowserLiveTabIds((tabIds) => tabIds.filter((id) => id !== tabId))
  }

  // Several tabs picked in the tab list, closed together and kept together in
  // Recently closed, so one Undo brings them all back.
  function onBrowserCloseTabs (tabIds: string[]): string[] {
    const currentTabsState = browserTabsStateRef.current
    const ids = tabIds.filter((tabId) => currentTabsState.tabs.some((item) => item.id === tabId))
    if (ids.length === 0) return []
    browserUserInteractedRef.current = true
    const isClosingActive = ids.includes(currentTabsState.activeTabId)
    if (isClosingActive) cancelPendingBrowserLoad()

    const closedAt = Date.now()
    const closed = ids
      .map((tabId, order) => {
        const index = currentTabsState.tabs.findIndex((item) => item.id === tabId)
        return snapshotClosedBrowserTab(currentTabsState.tabs[index], closedAt + order, {
          index,
          wasActive: tabId === currentTabsState.activeTabId
        })
      })
      .filter(Boolean) as ClosedBrowserTab[]
    if (closed.length > 0) {
      updateRecentlyClosedTabs(rememberClosedBrowserTabs(recentlyClosedTabsRef.current, closed) as ClosedBrowserTab[])
    }

    const nextState = closeBrowserTabsState(currentTabsState, ids) as BrowserTabsState
    const tab = nextState.tabs.find((item) => item.id === nextState.activeTabId)
    // As for one tab: landing on a live note swaps the whole screen.
    if (isClosingActive && p2pmdWorkspaceReady && isP2pmdWorkspaceTab(tab)) setBrowserTabsVisible(false)
    updateBrowserTabsState(nextState)
    for (const tabId of ids) forgetBrowserTabResources(tabId)
    if (isClosingActive && tab) applyBrowserTab(tab)
    setStatus(ids.length === 1 ? 'Tab closed' : `${ids.length} tabs closed`)
    return closed.map((item) => item.key)
  }

  // Closing every tab in the tab list lands on the home page, as closing the
  // last one does anywhere else: the list stayed open on one empty new tab.
  // Undo is on the home page then, since the list is gone.
  function onBrowserTabsScreenCloseTab (tabId: string): string | null {
    if (browserTabsStateRef.current.tabs.length > 1) return onBrowserCloseTab(tabId)
    const key = onBrowserCloseTab(tabId)
    showHomeAfterClosingEveryTab(key ? [key] : [])
    return null
  }

  function onBrowserTabsScreenCloseTabs (tabIds: string[]): string[] {
    const closingEvery = browserTabsStateRef.current.tabs.every((tab) => tabIds.includes(tab.id))
    const keys = onBrowserCloseTabs(tabIds)
    if (!closingEvery) return keys
    showHomeAfterClosingEveryTab(keys)
    return []
  }

  function showHomeAfterClosingEveryTab (keys: string[]) {
    setBrowserTabsVisible(false)
    if (keys.length === 0) return
    const emptyTabId = browserTabsStateRef.current.activeTabId
    setBrowserToast({
      id: Date.now(),
      message: keys.length === 1
        ? t('Tab closed')
        : tp({ one: '{count} tab closed', other: '{count} tabs closed' }, keys.length),
      actionLabel: t('Undo'),
      onAction: () => onBrowserReopenClosedTabs(keys, emptyTabId)
    })
  }

  // Undo for several at once: each back in its place, in the order they were.
  // After closing every tab, they take the place of the empty one left.
  function onBrowserReopenClosedTabs (keys: string[], replacing?: string) {
    const wanted = keys
      .map((key) => recentlyClosedTabsRef.current.find((item) => item.key === key))
      .filter(Boolean) as ClosedBrowserTab[]
    wanted.sort((left, right) => (left.index ?? 0) - (right.index ?? 0))
    const currentTabsState = browserTabsStateRef.current
    let nextState = currentTabsState
    const reopened: string[] = []
    for (const closed of wanted) {
      const state = reopenClosedBrowserTabState(nextState, closed, Date.now(), { restorePlace: true, replacing }) as BrowserTabsState
      if (state === nextState) continue
      nextState = state
      reopened.push(closed.key)
    }
    if (reopened.length === 0) return
    browserUserInteractedRef.current = true
    updateRecentlyClosedTabs(recentlyClosedTabsRef.current.filter((item) => !reopened.includes(item.key)))
    const activeChanged = nextState.activeTabId !== currentTabsState.activeTabId
    if (activeChanged) cancelPendingBrowserLoad()
    updateBrowserTabsState(nextState)
    if (replacing && !nextState.tabs.some((item) => item.id === replacing)) forgetBrowserTabResources(replacing)
    const tab = nextState.tabs.find((item) => item.id === nextState.activeTabId)
    if (activeChanged && tab) applyBrowserTab(tab)
  }

  // A tab dragged to where another one is, in the tab list.
  function onBrowserMoveTab (tabId: string, toTabId: string) {
    const currentTabsState = browserTabsStateRef.current
    const toIndex = currentTabsState.tabs.findIndex((item) => item.id === toTabId)
    if (toIndex < 0) return
    const nextState = moveBrowserTabState(currentTabsState, tabId, toIndex) as BrowserTabsState
    if (nextState === currentTabsState) return
    browserUserInteractedRef.current = true
    updateBrowserTabsState(nextState)
    setStatus('Tab moved')
  }

  // The picked tabs' addresses, one per line.
  function onBrowserCopyTabLinks (tabIds: string[]) {
    const urls = getBrowserTabUrls(browserTabsStateRef.current, tabIds) as string[]
    if (urls.length > 0) Clipboard.setString(urls.join('\n'))
    return urls.length
  }

  function onBrowserShareTabLinks (tabIds: string[]) {
    const urls = getBrowserTabUrls(browserTabsStateRef.current, tabIds) as string[]
    if (urls.length === 0) return
    // One link gets the sheet with PeerSky's icon; a list goes as plain text.
    void shareLink({ message: urls.join('\n'), plain: urls.length > 1 })
      .catch((error) => console.warn('Unable to share tab links:', error))
  }

  // From Recently closed: in a tab of its own, on screen. From Undo: back where
  // it was, with the tab list still open.
  function onBrowserReopenClosedTab (key: string, { restorePlace = false }: { restorePlace?: boolean } = {}) {
    const closed = recentlyClosedTabsRef.current.find((item) => item.key === key)
    if (!closed) return
    const currentTabsState = browserTabsStateRef.current
    if (currentTabsState.tabs.length >= MAX_BROWSER_TABS) {
      Alert.alert(t('Too many tabs'), tp({ one: 'Close a tab first. PeerSky keeps up to {count} open.', other: 'Close a tab first. PeerSky keeps up to {count} open.' }, MAX_BROWSER_TABS), [{ text: t('OK') }])
      return
    }
    browserUserInteractedRef.current = true
    const nextState = reopenClosedBrowserTabState(currentTabsState, closed, Date.now(), { restorePlace }) as BrowserTabsState
    if (nextState === currentTabsState) return
    updateRecentlyClosedTabs(forgetClosedBrowserTab(recentlyClosedTabsRef.current, key) as ClosedBrowserTab[])
    const activeChanged = nextState.activeTabId !== currentTabsState.activeTabId
    if (activeChanged) cancelPendingBrowserLoad()
    updateBrowserTabsState(nextState)
    const tab = nextState.tabs.find((item) => item.id === nextState.activeTabId)
    if (activeChanged && tab) applyBrowserTab(tab)
    if (!restorePlace) setBrowserTabsVisible(false)
    setStatus('Tab reopened')
  }

  function onBrowserResetTabs (clearPreviews = true) {
    browserUserInteractedRef.current = true
    cancelPendingBrowserLoad()
    // The new tab may take an old one's id: no AI Chat of the old tabs
    // carries on into it.
    for (const { id } of browserTabsStateRef.current.tabs) forgetAIChatTab(id)
    const reset = createBrowserResetSession(
      browserWebViewRefs.current,
      browserTabsStateRef.current.viewMode
    ) as {
      tabsState: BrowserTabsState
      liveTabIds: string[]
    }
    const nextState = reset.tabsState
    const tab = nextState.tabs[0]

    browserWebViewGenerationsRef.current.clear()
    browserPageMovesRef.current.clear()
    browserAddedPagesRef.current.clear()
    browserWebHistoryRef.current.clear()
    browserStartedLoadsRef.current.clear()
    for (const id of [...browserTraversalsRef.current.keys()]) clearBrowserTraversal(id)
    setBrowserWebViewGenerations({})
    updateBrowserTabsState(nextState)
    const previewCacheCleared = clearPreviews
      ? clearAllBrowserTabPreviews()
      : true
    browserFaviconsRef.current.clear()
    browserLastRecordedUrlsRef.current.clear()
    browserMediaTokensRef.current.clear()
    hyperBridgePendingRef.current.clear()
    setBrowserLiveTabIds(reset.liveTabIds)
    if (tab) applyBrowserTab(tab)
    const sessionSaved = writeBrowserSession(nextState)
    setStatus(
      !sessionSaved
        ? 'Tab session reset, but could not be saved'
        : !previewCacheCleared
          ? 'Tab session reset, but preview cache could not be cleared'
          : 'Tab session reset'
    )
    return { previewCacheCleared, sessionSaved }
  }

  // Clear all P2P data, Remove my data and a restore all start here, from
  // Settings or the lock screen button. What the Hyperdrive viewer made of
  // the drives goes too, the next time it opens. Hands back what to call once
  // the work is done, so the screen can say to close PeerSky.
  function onRestartRequired () {
    browserSessionReadyRef.current = false
    setBrowserSessionReady(false)
    setRestartReady(false)
    setRestartRequired(true)
    bumpHyperdriveViewerEpoch()
    // The backend outlives the screen, so it is made again as PeerSky opens
    // next. Nothing asks PeerChat for its chats meanwhile, which would open
    // it on the data going, and its service stops: its notice would say
    // connected for a PeerChat that is gone.
    requireBackendRestart()
    stopPeerChatNotifier({ disableService: true })
    return () => setRestartReady(true)
  }

  // Like DuckDuckGo's Fire Button and Firefox Focus, history goes too, so
  // nothing is left to say where you have been or what you searched for.
  function onBrowserBurnTabs () {
    Alert.alert(
      t('Burn tabs, history and cached data?'),
      t('This closes every tab and deletes your browsing and search history and cached website files. Bookmarks and downloads stay.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Burn'),
          style: 'destructive',
          onPress: () => {
            // The flames go up first and the tabs go under their cover.
            setBrowserTabsVisible(false)
            setBrowserBurning(true)
          }
        }
      ]
    )
  }

  function burnBrowserTabs () {
    // Every website's data, never the app's own pages: see clearWebsiteData.
    clearWebsiteData({
      platform: Platform.OS,
      browserData: NativeModules.PeerSkyBrowserData,
      webViews: browserWebViewRefs.current.values()
    })
    // The Hyperdrive viewer is one of those pages. What it made of the drives
    // opened here goes the next time it opens.
    bumpHyperdriveViewerEpoch()
    const { previewCacheCleared, sessionSaved } = onBrowserResetTabs()
    const historyCleared = clearBrowserHistory()
    updateRecentlyClosedTabs([])
    setBrowserTabsVisible(false)
    setBrowserTitle(t('New tab'))
    setStatus(
      !sessionSaved
        ? 'Tabs burned, but the fresh session could not be saved'
        : !historyCleared
          ? 'Tabs burned, but history could not be cleared'
          : !previewCacheCleared
            ? 'Tabs burned, but preview cache could not be cleared'
            : 'Tabs, history and cached data cleared'
    )
  }

  function onBrowserCloseAllTabs () {
    Alert.alert(
      t('Close all tabs?'),
      t('This closes every open tab without clearing cached website data.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Close all'),
          style: 'destructive',
          onPress: () => {
            const closedAt = Date.now()
            const closed = browserTabsStateRef.current.tabs
              .map((tab, index) => snapshotClosedBrowserTab(tab, closedAt + index, { index }))
              .filter(Boolean) as ClosedBrowserTab[]
            updateRecentlyClosedTabs(rememberClosedBrowserTabs(recentlyClosedTabsRef.current, closed) as ClosedBrowserTab[])
            const { previewCacheCleared, sessionSaved } = onBrowserResetTabs()
            setBrowserTabsVisible(false)
            setBrowserTitle(t('New tab'))
            setStatus(
              !sessionSaved
                ? 'All tabs closed, but the fresh session could not be saved'
                : !previewCacheCleared
                  ? 'All tabs closed, but preview cache could not be cleared'
                  : 'All tabs closed'
            )
          }
        }
      ]
    )
  }

  function recordCompletedBrowserVisit (tabId: string, url: string, title: string) {
    if (isIncognitoTab(tabId)) return
    if (browserLastRecordedUrlsRef.current.get(tabId) === url) return

    browserLastRecordedUrlsRef.current.set(tabId, url)
    recordBrowserVisit({ url, title })
  }

  function onBrowserToggleTabView () {
    const nextViewMode = browserTabsStateRef.current.viewMode === 'grid'
      ? 'list'
      : 'grid'
    updateBrowserTabsState((state) =>
      setBrowserTabViewModeState(state, nextViewMode) as BrowserTabsState
    )
    setStatus(`Tab ${nextViewMode} view enabled`)
  }

  function onBrowserShouldStartLoad (
    tabId: string,
    expectedEntry: BrowserHistoryEntry,
    webViewGeneration: number,
    request: { url?: string, isTopFrame?: boolean, navigationType?: string, hasGesture?: boolean, target?: number }
  ) {
    // Only the tab's own WebView, the one built for this step. A page that
    // moves on as soon as it has loaded asks before the tab is drawn again
    // with the step its load just recorded, and asking for that very step
    // refused it: a redirect right after load left the page blank. Its other
    // callbacks already take any web step of the tab as its own.
    if (
      (browserWebViewGenerationsRef.current.get(tabId) || 0) !== webViewGeneration ||
      !isCurrentBrowserTabEntry(browserTabsStateRef.current, tabId, expectedEntry)
    ) return false

    // A link or a form the person used while Back or Forward was on its way
    // takes its place, as in Safari. iOS names the kind of navigation, and a
    // page sending itself on can be the page Back went to. Android names
    // none, and tells no navigation of Back or Forward here, so one from a
    // page before Back's page is there came from the page being left.
    const traversal = browserTraversalsRef.current.get(tabId)
    if (
      traversal &&
      request.isTopFrame !== false &&
      (Platform.OS === 'android'
        ? !traversal.started
        : ['click', 'formsubmit', 'formresubmit', 'reload'].includes(request.navigationType || ''))
    ) clearBrowserTraversal(tabId)

    const action = getBrowserRequestAction({
      requestUrl: request.url,
      currentSourceKind: expectedEntry.source.kind,
      currentUrl: expectedEntry.source.kind === 'hyper' ? expectedEntry.source.baseUrl : '',
      navigationType: request.navigationType,
      isTopFrame: request.isTopFrame !== false,
      // A link the person tapped: iOS calls it a click, and Android says a
      // gesture came with it (PeerSkyWebViewClient).
      tapped: request.navigationType === 'click' || request.hasGesture === true,
      // Not the tab's own step loading, as a tab brought back on start: it
      // shows the store's page rather than ask about the App Store unasked.
      appStoreLinks: canOpenAppStoreLinks() && request.url !== expectedEntry.url,
      walletLinks: request.hasGesture === true && canOpenWalletLinks()
    })
    const isActive = browserTabsStateRef.current.activeTabId === tabId

    if (action.action === 'open-app-store' && action.url) {
      if (isActive) {
        openAppStoreLink(action.url, action.tapped === true)
        // Nothing is left blank behind it. A tab only ever on its way there
        // goes as it would for a file. A page that sent the tab on by itself
        // is asked whether any of it is on screen, since one that did it
        // while loading is blank now, and that page goes too.
        const handoffUrl = request.url || ''
        const webViewTag = getNativeViewTag({ nativeEvent: request })
        const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
        const stepUrl = tab?.history[tab.historyIndex]?.url
        setTimeout(() => {
          leaveFileHandoff(tabId, handoffUrl, webViewTag)
          if (action.tapped || !stepUrl || !isCurrentBrowserTabEntry(browserTabsStateRef.current, tabId, expectedEntry)) return
          browserBlankPageChecksRef.current.set(tabId, stepUrl)
          browserWebViewRefs.current.get(tabId)?.injectJavaScript(createBlankPageCheckScript(getBrowserTabToken(tabId)))
        }, BLANK_PAGE_CHECK_DELAY_MS)
      }
      return false
    }

    if (action.action === 'allow') {
      const requestUrl = request.url || ''
      // An http:// page whose https:// address sent the tab straight back to
      // it has no https:// page. It shows why it does not open, in the step
      // that tried, rather than going to plain http:// as a load that hangs
      // or is refused.
      const upgrade = browserHttpsUpgradesRef.current.get(tabId)
      if (
        request.isTopFrame !== false &&
        expectedEntry.source.kind === 'web' &&
        upgrade?.httpUrl === requestUrl &&
        Date.now() - upgrade.at < HTTPS_UPGRADE_LOOP_MS
      ) {
        const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
        if (!tab) return false
        const stepUrl = tab.history[tab.historyIndex]?.url
        const tryingStep = stepUrl === upgrade.httpsUrl || browserStartedLoadsRef.current.get(tabId) === stepUrl
        browserStartedLoadsRef.current.delete(tabId)
        const errorSource: BrowserSource = {
          kind: 'error',
          html: createBrowserErrorHtml(requestUrl, INSECURE_PAGE_MESSAGE, browserIsDark)
        }
        if (isActive) {
          const state = { history: tab.history, historyIndex: tab.historyIndex }
          applyBrowserState((tryingStep ? replaceBrowserEntryState : commitBrowserEntryState)(state, requestUrl, errorSource), tabId)
          setBrowserTitle(t('Page failed'))
        } else {
          updateBackgroundBrowserEntry(tabId, expectedEntry, requestUrl, errorSource, tryingStep)
        }
        return false
      }

      // A link or a redirect to an http:// page, over https:// first. The
      // WebView is sent there in its place, as a step of its own, or as this
      // step when this is the WebView loading the step itself.
      const webUrl = request.isTopFrame !== false && expectedEntry.source.kind === 'web'
        ? upgradeBrowserUrl(tabId, requestUrl)
        : requestUrl
      if (webUrl === requestUrl) return true
      // A redirect in a load the app started is that load's step.
      const tab = browserTabsStateRef.current.tabs.find((item) => item.id === tabId)
      const stepUrl = tab?.history[tab.historyIndex]?.url
      const sameStep = stepUrl === requestUrl || (Boolean(stepUrl) && browserStartedLoadsRef.current.get(tabId) === stepUrl)
      prepareBrowserWebViewLoad(tabId, webUrl)
      browserStartedLoadsRef.current.set(tabId, webUrl)
      if (isActive) {
        if (sameStep) replaceBrowserEntry(webUrl, { kind: 'web', uri: webUrl })
        else commitBrowserEntry(webUrl, { kind: 'web', uri: webUrl })
        setBrowserTitle(webUrl)
      } else {
        updateBackgroundBrowserEntry(tabId, expectedEntry, webUrl, { kind: 'web', uri: webUrl }, sameStep)
      }
      return false
    }

    if (
      action.action === 'open-external' &&
      action.url &&
      'scheme' in action &&
      action.scheme
    ) {
      if (isActive) openExternalAppLink(action.url)
      return false
    }

    if (action.action === 'open-wallet' && action.url) {
      const passUrl = action.url
      if (isActive) openWalletLink(passUrl, () => void loadBrowserUrl(passUrl))
      return false
    }

    // An intent:// link's own web page, in this tab.
    if (action.action === 'load-fallback' && action.url) {
      if (isActive) void loadBrowserUrl(action.url)
      return false
    }

    if (action.action === 'load-hyper' && action.url) {
      if (isActive) {
        // Try again on a page that would not load is that page again, in its
        // own step: not one more step of it to go back past.
        if (expectedEntry.source.kind === 'error' && expectedEntry.url === action.url) {
          void loadHyperBrowserUrl(action.url, false)
        } else {
          void loadBrowserUrl(action.url)
        }
      } else {
        updateBackgroundBrowserEntry(tabId, expectedEntry, action.url, {
          kind: 'restore',
          url: action.url
        })
      }
      return false
    }

    if (action.action === 'commit-web' && action.url && action.source) {
      const webUrl = upgradeBrowserUrl(tabId, action.url)
      const webSource: BrowserSource = { kind: 'web', uri: webUrl }
      prepareBrowserWebViewLoad(tabId, webUrl)
      browserStartedLoadsRef.current.set(tabId, webUrl)
      if (isActive) {
        cancelPendingBrowserLoad()
        commitBrowserEntry(webUrl, webSource)
        setBrowserTitle(webUrl)
      } else {
        updateBackgroundBrowserEntry(
          tabId,
          expectedEntry,
          webUrl,
          webSource
        )
      }
      return false
    }

    return false
  }

  function onBrowserOpenWindow (
    tabId: string,
    expectedEntry: BrowserHistoryEntry,
    targetUrl: string
  ) {
    const currentTab = browserTabsStateRef.current.tabs.find((tab) => tab.id === tabId)
    if (
      !currentTab ||
      !isCurrentBrowserTabEntry(browserTabsStateRef.current, tabId, expectedEntry) ||
      browserTabsStateRef.current.activeTabId !== tabId
    ) return

    const action = getBrowserRequestAction({
      requestUrl: targetUrl,
      currentSourceKind: expectedEntry.source.kind,
      // Android lets a page open a window only for a tap.
      walletLinks: canOpenWalletLinks(),
      // A tapped one went to the App Store before this, on iOS's own say.
      appStoreLinks: canOpenAppStoreLinks()
    })

    if (action.action === 'open-app-store' && action.url) {
      openAppStoreLink(action.url, false)
      return
    }

    if (action.action === 'open-wallet' && action.url) {
      openWalletLink(action.url, () => openPopupTab(targetUrl, tabId))
      return
    }

    if (action.action === 'open-external' && action.url) {
      openExternalAppLink(action.url)
      return
    }

    if (
      (action.action === 'load-hyper' || action.action === 'commit-web') &&
      action.url
    ) {
      openPopupTab(action.url, tabId)
      return
    }

    if (action.action === 'allow' && (isWebUrl(targetUrl) || isHyperUrl(targetUrl))) {
      openPopupTab(targetUrl, tabId)
    }
  }

  // The new tab remembers its opener, to go back to if it was only for a file.
  function openPopupTab (targetUrl: string, openerTabId: string) {
    if (!createBrowserTab(targetUrl, { incognito: isIncognitoTab(openerTabId) })) return
    browserTabOpenersRef.current.set(browserTabsStateRef.current.activeTabId, openerTabId)
    setStatus('Popup opened in new tab')
  }

  // An App Store app page goes to the App Store app on iOS, as in Safari
  // (getAppStoreAppLink), unless links to other apps are off in Settings,
  // which leaves it a web page.
  function canOpenAppStoreLinks () {
    return Platform.OS === 'ios' &&
      getExternalLinkBehaviorAction(browserPreferences.externalLinkBehavior) !== 'block'
  }

  function getBrowserAppStoreLink (url: string) {
    return canOpenAppStoreLinks() ? getAppStoreAppLink(url) : null
  }

  function canOpenWalletLinks () {
    return Platform.OS === 'android' &&
      getExternalLinkBehaviorAction(browserPreferences.externalLinkBehavior) !== 'block'
  }

  // The wallet app shows the pass and asks. Without one, the link is a page.
  function openWalletLink (passUrl: string, openPage: () => void) {
    const openAppLink = (NativeModules.PeerSkyBrowserData as { openAppLink?: (url: string) => Promise<boolean> } | undefined)?.openAppLink
    void Promise.resolve(openAppLink?.(passUrl))
      .catch(() => false)
      .then((opened) => { if (!opened) openPage() })
  }

  // A link the person tapped opens the App Store, as a tapped App Store link
  // always has. A page sending the tab there by itself asks first.
  function openAppStoreLink (appStoreUrl: string, tapped: boolean) {
    if (tapped) launchExternalAppLink(appStoreUrl)
    else openExternalAppLink(appStoreUrl)
  }

  // Mail, phone, messages and maps, which Settings can let open without
  // asking, or another app's own link, which always asks. iOS has no use for
  // an intent:// link.
  function openExternalAppLink (targetUrl: string) {
    const knownLink = parseExternalAppLink(targetUrl)
    const externalLink = knownLink || parseAppLink(targetUrl)
    if (!externalLink || (Platform.OS === 'ios' && externalLink.scheme === 'intent')) {
      setStatus('Unsupported external app link')
      return
    }

    const behaviorAction = getExternalLinkBehaviorAction(browserPreferences.externalLinkBehavior)
    if (behaviorAction === 'block') {
      setStatus('External app link blocked')
      return
    }

    const now = Date.now()
    if (
      externalLinkPromptOpenRef.current ||
      !canPromptExternalLink(lastExternalLinkPromptAtRef.current, now)
    ) {
      setStatus('External app link temporarily blocked')
      return
    }

    lastExternalLinkPromptAtRef.current = now

    if (behaviorAction === 'open' && knownLink) {
      launchExternalAppLink(externalLink.url)
      return
    }

    externalLinkPromptOpenRef.current = true

    const resetPrompt = () => {
      externalLinkPromptOpenRef.current = false
    }

    Alert.alert(
      t('Open another app?'),
      t('This page wants to open {app}:\n\n{link}', {
        app: getExternalAppName(externalLink.scheme),
        link: formatExternalLinkForPrompt(externalLink.url)
      }),
      [
        { text: t('Cancel'), style: 'cancel', onPress: resetPrompt },
        {
          text: t('Open'),
          onPress: () => launchExternalAppLink(externalLink.url)
        }
      ],
      { cancelable: true, onDismiss: resetPrompt }
    )
  }

  function launchExternalAppLink (targetUrl: string) {
    const knownLink = parseExternalAppLink(targetUrl)
    const externalLink = knownLink || parseAppLink(targetUrl)
    if (!externalLink) {
      externalLinkPromptOpenRef.current = false
      setStatus('Unsupported external app link')
      return
    }

    externalLinkPromptOpenRef.current = true
    // On Android another app's link opens as Chrome opens one, an intent://
    // link included, which Linking cannot read (openAppLink in
    // PeerSkyBrowserDataModule).
    const openAppLink = Platform.OS === 'android' && !knownLink
      ? (NativeModules.PeerSkyBrowserData as { openAppLink?: (url: string) => Promise<boolean> } | undefined)?.openAppLink
      : undefined
    const opened = openAppLink
      ? openAppLink(externalLink.url).then((done) => {
        if (!done) throw new Error('No app takes this link')
      })
      : Linking.openURL(externalLink.url)
    void opened
      .catch(() => offerExternalLinkFallback(externalLink.scheme, externalLink.url))
      .finally(() => {
        externalLinkPromptOpenRef.current = false
      })
  }

  // A device with no mail app, or no phone, is not a broken link. Telling
  // somebody there is nothing to open leaves them stuck; handing them the
  // address lets them write from wherever they read mail.
  function offerExternalLinkFallback (scheme: string, targetUrl: string) {
    const target = getExternalLinkTarget(targetUrl)
    if (!target) {
      Alert.alert(t('Unable to open link'), t('No app on this device can open this link.'), [{ text: t('OK') }])
      return
    }

    Alert.alert(
      t('No app for {app}', { app: getExternalAppName(scheme) }),
      target,
      [
        { text: t('Close'), style: 'cancel' },
        {
          text: t('Copy'),
          onPress: () => {
            Clipboard.setString(target)
            setStatus('Copied')
          }
        }
      ]
    )
  }


  // One for each run of incognito tabs: kept while any is open, new once the
  // last one has closed. The native side keeps one store per session, so a
  // WebView built again for the same tab, as going back does, keeps the tab's
  // cookies instead of starting empty.
  function getBrowserIncognitoSession (tabs: BrowserTab[]) {
    if (!tabs.some((tab) => tab.incognito === true)) {
      browserIncognitoSessionRef.current = null
    } else if (!browserIncognitoSessionRef.current) {
      browserIncognitoSessionRef.current = createBrowserMediaToken(
        Crypto.getRandomValues(new Uint8Array(BROWSER_MEDIA_TOKEN_LENGTH / 2))
      )
    }
    return browserIncognitoSessionRef.current
  }

  function getBrowserTabToken (tabId: string) {
    let token = browserMediaTokensRef.current.get(tabId)
    if (!token) {
      token = createBrowserMediaToken(Crypto.getRandomValues(new Uint8Array(BROWSER_MEDIA_TOKEN_LENGTH / 2)))
      browserMediaTokensRef.current.set(tabId, token)
    }
    return token
  }

  // expo-print takes markup, not a page address, so printing is a round trip:
  // ask the tab for what it rendered, then hand that to the dialog.
  function onBrowserPrintPage () {
    const tabId = browserTabsStateRef.current.activeTabId
    const token = browserMediaTokensRef.current.get(tabId)
    const webView = browserWebViewRefs.current.get(tabId)

    if (!token || !webView) {
      Alert.alert(t('Unable to print'), t('This page cannot be printed'), [{ text: t('OK') }])
      return
    }
    webView.injectJavaScript(createBrowserPrintScript(token))
  }

  // The same round trip as printing: ask the tab for its article, and show
  // what comes back in Reader view.
  function onBrowserReaderView () {
    const tabId = browserTabsStateRef.current.activeTabId
    const token = browserMediaTokensRef.current.get(tabId)
    const webView = browserWebViewRefs.current.get(tabId)

    if (!token || !webView) {
      setBrowserToast({ id: Date.now(), message: t('Reader view is not available on this page') })
      return
    }
    webView.injectJavaScript(createReaderScript(token))
  }

  // Into your PeerChat chat with yourself, where your other devices see it
  // and can open it. The title goes first, since a hyper:// address alone
  // says nothing about the page.
  async function onBrowserSendToDevices () {
    const url = browserCurrentUrl
    const title = browserTitle.trim()
    const message = title && title !== url ? `${title}\n${url}` : url
    try {
      const response = await callRpc(RPC_PEERCHAT_SEND_TO_DEVICES, { message })
      if (!response.ok) throw new Error(response.error || 'Unable to send')
      if (response.noDevices) {
        setBrowserToast({
          id: Date.now(),
          message: t('Link another device to send pages to it'),
          actionLabel: t('Link Device'),
          onAction: () => {
            setBrowserSettingsInitialPage('link-device')
            setBrowserSettingsCloseOnBack(true)
            setBrowserSettingsVisible(true)
          }
        })
      } else {
        setBrowserToast({
          id: Date.now(),
          message: response.waiting ? t('It goes to your other device once that is online') : t('Sent to your devices')
        })
      }
    } catch {
      setBrowserToast({ id: Date.now(), message: t('This page could not be sent to your devices') })
    }
  }

  // The page as a shortcut on Android's home screen, through the launcher's
  // own prompt. Not from an incognito tab, where nothing is meant to stay.
  async function onBrowserAddToHomeScreen () {
    const homeScreen = NativeModules.PeerSkyHomeScreen as
      | { addPage?: (url: string, title: string, iconUrl: string | null) => Promise<boolean> }
      | undefined
    if (typeof homeScreen?.addPage !== 'function') return
    const icon = browserFavicon && /^https?:\/\//i.test(browserFavicon) ? browserFavicon : null
    try {
      if (!await homeScreen.addPage(browserCurrentUrl, browserTitle, icon)) {
        setBrowserToast({ id: Date.now(), message: t('This home screen does not take shortcuts') })
      }
    } catch {
      setBrowserToast({ id: Date.now(), message: t('This page could not be added to the home screen') })
    }
  }

  async function onHolesailStartLive () {
    setIsLoading(true)
    setStatus('Starting Holesail live tunnel...')

    try {
      const livePortValue = hsLivePort.trim()
      const response = await callRpc(RPC_HOLESAIL_START_LIVE, {
        port: livePortValue === '' ? undefined : Number(livePortValue),
        host: hsLiveHost.trim(),
        connector: hsConnector.trim() || undefined,
        secure: true
      })

      if (!response.ok) {
        setStatus(response.error || 'Failed starting Holesail live mode')
        return
      }

      setStatus('Holesail live tunnel started')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setIsLoading(false)
    }
  }

  async function onHolesailConnect () {
    setIsLoading(true)
    setStatus('Connecting Holesail client...')

    try {
      const connectPortValue = hsConnectPort.trim()
      const response = await callRpc(RPC_HOLESAIL_CONNECT, {
        key: hsConnectKey.trim(),
        port: connectPortValue === '' ? undefined : Number(connectPortValue),
        host: hsConnectHost.trim()
      })

      if (!response.ok) {
        setStatus(response.error || 'Failed connecting Holesail client')
        return
      }

      setStatus('Holesail client connected')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setIsLoading(false)
    }
  }

  async function onHolesailStatus () {
    setIsLoading(true)
    setStatus('Reading Holesail status...')

    try {
      const response = await callRpc(RPC_HOLESAIL_STATUS, {})
      setStatus(response.ok ? 'Holesail status loaded' : (response.error || 'Holesail status failed'))
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setIsLoading(false)
    }
  }

  async function onHolesailStop () {
    setIsLoading(true)
    setStatus('Stopping Holesail session...')

    try {
      const response = await callRpc(RPC_HOLESAIL_STOP, {})
      setStatus(response.ok ? 'Holesail stopped' : (response.error || 'Failed stopping Holesail'))
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setIsLoading(false)
    }
  }

  function applyP2pmdJoinKey (value: string) {
    const roomKey = normalizeP2pmdRoomKey(value)
    if (!roomKey) {
      setP2pmdSetupError(t('Invalid note key. Use an hs:// note key.'))
      return false
    }

    setP2pmdJoinKey(roomKey)
    setP2pmdSetupError(null)
    return true
  }

  async function onP2pmdPasteRoomKey () {
    try {
      const clipboardValue = await Clipboard.getString()
      if (!clipboardValue.trim()) {
        setP2pmdSetupError(t('The clipboard does not contain a note key.'))
        return
      }
      applyP2pmdJoinKey(clipboardValue)
    } catch (error) {
      setP2pmdSetupError(error instanceof Error ? error.message : t('Unable to read the clipboard.'))
    }
  }

  async function onP2pmdOpenScanner () {
    const permission = p2pmdCameraPermission?.granted
      ? p2pmdCameraPermission
      : await requestP2pmdCameraPermission()
    if (!permission.granted) {
      setP2pmdSetupError(t('Camera permission is required to scan a note key.'))
      return
    }

    p2pmdScanHandledRef.current = false
    setIsP2pmdScanning(true)
  }

  function onP2pmdRoomKeyScanned (value: string) {
    if (p2pmdScanHandledRef.current) return
    p2pmdScanHandledRef.current = true
    setIsP2pmdScanning(false)
    applyP2pmdJoinKey(value)
  }

  function onP2pmdNameSave () {
    const saved = saveP2pmdPeerDisplayName(p2pmdNameDraft)
    if (!saved.ok) {
      setP2pmdSetupError(t('Pick a name first. Anything up to 32 characters works.'))
      return
    }
    tapFeedback()
    const name = loadP2pmdPeerDisplayName()
    setP2pmdPeerDisplayName(name)
    setP2pmdNameDraft(name || p2pmdNameDraft)
    setIsEditingP2pmdName(false)
    setP2pmdSetupError(null)
  }

  // A note can be reached without passing the name card, from a recent note
  // or a link. Nobody should show up in the room as a blank, so they get a
  // fun name they can change from the peers panel.
  function ensureP2pmdPeerName () {
    if (loadP2pmdPeerDisplayName()) return
    saveP2pmdPeerDisplayName(createFunPeerName())
    setP2pmdPeerDisplayName(loadP2pmdPeerDisplayName())
  }

  // requireCopy: hosting a shared note nobody else has open, which only ever
  // goes up from this phone's copy of it.
  // A note this phone made reopens the way it was made: the backend can tell
  // a public key from a private one, so only a new note says which it is.
  async function onP2pmdRoomCreate (
    roomKey: string | null = null,
    { requireCopy = false, secure = true }: { requireCopy?: boolean, secure?: boolean } = {}
  ) {
    const isReopening = Boolean(roomKey)
    ensureP2pmdPeerName()
    setIsLoading(true)
    setStatus(isReopening ? 'Reopening P2PMD room...' : 'Creating P2PMD room...')
    setP2pmdRoom(null)
    setP2pmdUrl(null)
    setP2pmdParticipants(null)
    setP2pmdViewMode('edit')
    setP2pmdPublishUrl(null)
    setP2pmdEditorHtml(null)
    setP2pmdSetupError(null)
    setP2pmdSyncStatus(isReopening ? t('Restoring room...') : t('Creating room...'))

    try {
      const response = await callRpc(RPC_P2PMD_ROOM_CREATE, {
        ...(roomKey ? { connector: roomKey } : {}),
        ...(requireCopy ? { requireCopy: true } : {}),
        secure,
        udp: false
      })

      if (!response.ok || !response.room) {
        const message = response.error || t('Failed creating P2PMD room')
        setP2pmdSetupError(message)
        setP2pmdSyncStatus('Ready')
        setStatus(message)
        return
      }

      setP2pmdSetupError(null)
      await loadP2pmdEditorHtml()
      setP2pmdPeerDisplayName(loadP2pmdPeerDisplayName())
      setP2pmdRoom(response.room)
      setP2pmdUrl(response.room.localUrl)
      rememberP2pmdRoom(response.room.key, 'host')
      setStatus(isReopening ? 'P2PMD room reopened' : 'P2PMD room created')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setP2pmdSetupError(message)
      setP2pmdSyncStatus('Ready')
      setStatus(message)
    } finally {
      setIsLoading(false)
    }
  }

  async function onP2pmdRoomJoin (roomKey = p2pmdJoinKey) {
    const requestedKey = roomKey.trim()
    ensureP2pmdPeerName()
    setP2pmdJoinKey(requestedKey)
    setIsLoading(true)
    setStatus('Joining P2PMD room...')
    setP2pmdRoom(null)
    setP2pmdUrl(null)
    setP2pmdParticipants(null)
    setP2pmdViewMode('edit')
    setP2pmdPublishUrl(null)
    setP2pmdEditorHtml(null)
    setP2pmdSetupError(null)
    setP2pmdSyncStatus(t('Joining room...'))
    setIsP2pmdJoining(true)

    try {
      const response = await callRpc(RPC_P2PMD_ROOM_JOIN, {
        key: requestedKey,
        udp: false
      })

      if (!response.ok || !response.room) {
        const message = response.noHost
          ? t('Nobody has this note open right now. Try again when its host opens it.')
          : response.error || t('Failed joining P2PMD room')
        setP2pmdSetupError(message)
        setP2pmdSyncStatus('Ready')
        setStatus(message)
        return
      }

      setP2pmdSetupError(null)
      await loadP2pmdEditorHtml()
      setP2pmdPeerDisplayName(loadP2pmdPeerDisplayName())
      // The key has done its job. Leaving it in the field meant coming back
      // to the list with the last room you joined still typed into it.
      setP2pmdJoinKey('')
      setP2pmdRoom(response.room)
      setP2pmdUrl(response.room.localUrl)
      rememberP2pmdRoom(response.room.key, 'client')
      setP2pmdSyncStatus(t('Joining room page...'))
      setStatus('P2PMD room joined')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setP2pmdSetupError(message)
      setP2pmdSyncStatus('Ready')
      setStatus(message)
    } finally {
      setIsLoading(false)
      setIsP2pmdJoining(false)
    }
  }

  // A note on another of this person's devices too. It is joined there when
  // that device has it open, so both edit the same note, and hosted from this
  // phone's copy only when nobody answers.
  async function onP2pmdSharedNoteOpen (roomKey: string) {
    const looking = t('Looking for this note on your other devices...')
    ensureP2pmdPeerName()
    setIsLoading(true)
    setStatus(looking)
    setP2pmdRoom(null)
    setP2pmdUrl(null)
    setP2pmdParticipants(null)
    setP2pmdViewMode('edit')
    setP2pmdPublishUrl(null)
    setP2pmdEditorHtml(null)
    setP2pmdSetupError(null)
    setP2pmdSyncStatus(looking)

    let hostCopy = false
    try {
      const response = await callRpc(RPC_P2PMD_ROOM_JOIN, { key: roomKey, udp: false, probe: true })
      if (response.ok && response.room) {
        setP2pmdSetupError(null)
        await loadP2pmdEditorHtml()
        setP2pmdPeerDisplayName(loadP2pmdPeerDisplayName())
        setP2pmdRoom(response.room)
        setP2pmdUrl(response.room.localUrl)
        rememberP2pmdRoom(response.room.key, 'host')
        setP2pmdSyncStatus(t('Joining room page...'))
        setStatus('Joined the note on your other device')
        return
      }
      if (response.noHost) {
        hostCopy = true
      } else {
        const message = response.error || t('Failed opening the note')
        setP2pmdSetupError(message)
        setP2pmdSyncStatus('Ready')
        setStatus(message)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setP2pmdSetupError(message)
      setP2pmdSyncStatus('Ready')
      setStatus(message)
    } finally {
      setIsLoading(false)
    }

    if (hostCopy) await onP2pmdRoomCreate(roomKey, { requireCopy: true })
  }

  // Settings, P2P Data deleted P2PMD's notes from this device, so its Recent
  // notes would only lead to notes that are gone.
  function forgetP2pmdRecents () {
    if (!saveP2pmdRoomHistory([])) return false
    p2pmdRoomHistoryRef.current = []
    setP2pmdRoomHistory([])
    return true
  }

  function rememberP2pmdRoom (key: string, role: P2pmdRoomHistoryEntry['role'], label = '') {
    const rooms = recordP2pmdRoom(p2pmdRoomHistoryRef.current, { key, role, label }) as P2pmdRoomHistoryEntry[]
    if (rooms === p2pmdRoomHistoryRef.current) return

    if (!saveP2pmdRoomHistory(rooms)) return
    p2pmdRoomHistoryRef.current = rooms
    setP2pmdRoomHistory(rooms)
  }

  // Recent notes is the only list of what you have opened, so it needs a way
  // to take something off it. The note itself lives in the room and in P2P
  // Data; this only drops the shortcut.
  // The settings screen holds its own page state and is unmounted when it
  // closes, so the chosen landing page has to be cleared or the next open
  // returns to it instead of the top.
  function closeBrowserSettings () {
    setBrowserSettingsVisible(false)
    setBrowserSettingsInitialPage(undefined)
    setBrowserSettingsCloseOnBack(false)
  }

  function forgetP2pmdRoom (key: string) {
    const rooms = p2pmdRoomHistoryRef.current.filter((room) => room.key !== key)
    if (rooms.length === p2pmdRoomHistoryRef.current.length) return
    if (!saveP2pmdRoomHistory(rooms)) {
      setStatus('Could not remove the note')
      return
    }
    p2pmdRoomHistoryRef.current = rooms
    setP2pmdRoomHistory(rooms)
    setStatus('Note removed from recents')
  }

  function confirmForgetP2pmdRoom (room: P2pmdRoomHistoryEntry) {
    const name = room.label || formatP2pmdRoomHistoryKey(room.key)
    Alert.alert(
      t('Remove from recents?'),
      t('"{name}" goes off this list. The note itself stays in the room and in Settings > P2P Data.', { name }),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Remove'), style: 'destructive', onPress: () => forgetP2pmdRoom(room.key) }
      ]
    )
  }

  // A key tells you nothing about which note it is. The editor sends the top
  // of the document with every save, so the list can show what the note is
  // called instead. Display only: the key is still what opens it.
  function rememberP2pmdNoteName (head: unknown, slides: boolean) {
    const room = p2pmdRoom
    if (!room?.key || typeof head !== 'string') return
    const { label } = describeP2pmdNote(head, { slides })
    const known = p2pmdRoomHistoryRef.current.find((item) => item.key === room.key)
    if (known?.label === label) return
    rememberP2pmdRoom(room.key, known?.role || room.role, label)
  }

  // A note the backend still runs after the screen lost track of it comes
  // back by itself when P2PMD opens. It used to wait for a Refresh button.
  async function reattachRunningP2pmdRoom () {
    try {
      const response = await callRpc(RPC_P2PMD_ROOM_STATUS, {})
      if (!response.running || !response.room) return

      await loadP2pmdEditorHtml()
      setP2pmdPeerDisplayName(loadP2pmdPeerDisplayName())
      setP2pmdRoom(response.room)
      setP2pmdUrl(response.room.localUrl)
      setP2pmdParticipants(null)
      setP2pmdViewMode('edit')
      setP2pmdPublishUrl(null)
      setP2pmdSetupError(null)
      setP2pmdSyncStatus('Ready')
    } catch (error) {
      console.warn('[p2pmd] Could not check for a running note:', error)
    }
  }

  async function onP2pmdRoomDisconnect () {
    setIsLoading(true)
    setStatus('Disconnecting P2PMD room...')

    try {
      const response = await callRpc(RPC_P2PMD_ROOM_DISCONNECT, {})
      setP2pmdUrl(null)
      setP2pmdRoom(null)
      setP2pmdParticipants(null)
      setP2pmdViewMode('edit')
      setP2pmdPublishUrl(null)
      setP2pmdEditorHtml(null)
      setP2pmdSetupError(null)
      setP2pmdSyncStatus('Ready')
      setStatus(response.ok ? 'P2PMD room disconnected' : (response.error || 'Failed disconnecting P2PMD room'))
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setIsLoading(false)
    }
  }

  // The share sheet offers Export slides only for a deck, and exports the note
  // as it is now, so the page is asked for it first. A page that does not
  // answer, as one still loading, gets the invite straight away, as before.
  function onP2pmdSharePress () {
    if (!p2pmdRoom) return
    const nonce = createP2pmdNonce(Crypto.getRandomValues(new Uint8Array(16)))
    p2pmdShareNonceRef.current = nonce
    if (p2pmdShareTimerRef.current) clearTimeout(p2pmdShareTimerRef.current)
    p2pmdShareTimerRef.current = setTimeout(() => {
      p2pmdShareTimerRef.current = null
      if (p2pmdShareNonceRef.current !== nonce) return
      p2pmdShareNonceRef.current = null
      void onP2pmdShareRoom()
    }, 1500)
    p2pmdWebViewRef.current?.injectJavaScript(createP2pmdShareInfoScript(nonce))
  }

  function onP2pmdShareInfo (message: Record<string, unknown>) {
    const note = readP2pmdShareInfo(message, p2pmdShareNonceRef.current)
    if (!note) return
    p2pmdShareNonceRef.current = null
    if (p2pmdShareTimerRef.current) {
      clearTimeout(p2pmdShareTimerRef.current)
      p2pmdShareTimerRef.current = null
    }
    setP2pmdShareNote(note)
  }

  // iOS will not present the share sheet over a modal that is still fading
  // out, and fails without a word, so the sheet's actions wait for it to
  // finish leaving, as the browser menu's do. Android runs them straight away.
  function afterP2pmdShareSheetCloses (action: () => void) {
    if (Platform.OS === 'ios') p2pmdShareSheetActionRef.current = action
    setP2pmdShareNote(null)
    if (Platform.OS !== 'ios') action()
  }

  function exportP2pmdNote (kind: 'pdf' | 'slides') {
    const note = p2pmdShareNote
    if (!note) return
    afterP2pmdShareSheetCloses(() => { void runP2pmdExport(note, kind) })
  }

  // How the editor lays a note out for Export PDF: a research paper's pages,
  // or for any other note how much smaller each table prints to fit the page.
  // null from an editor too old to answer, or one that takes too long, and
  // the export goes on without it.
  function requestP2pmdPaper (): Promise<P2pmdPrintLayout | null> {
    p2pmdPaperRequestRef.current?.finish(null)
    const nonce = createP2pmdNonce(Crypto.getRandomValues(new Uint8Array(16)))
    return new Promise((resolve) => {
      const finish = (paper: P2pmdPrintLayout | null) => {
        clearTimeout(timer)
        if (p2pmdPaperRequestRef.current?.nonce === nonce) p2pmdPaperRequestRef.current = null
        resolve(paper)
      }
      const timer = setTimeout(() => finish(null), P2PMD_PAPER_TIMEOUT_MS)
      p2pmdPaperRequestRef.current = { nonce, finish }
      p2pmdWebViewRef.current?.injectJavaScript(createP2pmdPaperScript(nonce))
    })
  }

  // The page a publish makes, with its pictures inside, as a PDF or as a
  // slides file, handed to the share sheet to save or send.
  async function runP2pmdExport (note: { content: string, latexModeEnabled: boolean }, kind: 'pdf' | 'slides') {
    if (!p2pmdRoom || p2pmdExportInFlightRef.current) return
    p2pmdExportInFlightRef.current = true
    const statusBefore = p2pmdSyncStatus
    setP2pmdSyncStatus(t('Exporting...'))
    try {
      const layout = kind === 'pdf' ? await requestP2pmdPaper() : null
      const response = await callRpc(RPC_P2PMD_EXPORT, {
        content: note.content,
        mode: kind === 'slides' ? 'slides' : 'note',
        latexModeEnabled: note.latexModeEnabled,
        ...(layout?.html && { paperHtml: layout.html }),
        ...(layout?.tableZooms && { tableZooms: layout.tableZooms })
      })
      if (!response.ok || typeof response.html !== 'string') {
        throw new Error(response.error || t('Unable to export the note'))
      }
      const error = await shareP2pmdExport(
        response.html,
        p2pmdExportFileName(note.content, kind),
        kind,
        response.paper === 'a4' ? 'a4' : undefined
      )
      if (error) throw new Error(error)
      setP2pmdSyncStatus(statusBefore)
    } catch (error) {
      setP2pmdSyncStatus(t('Export failed: {error}', { error: error instanceof Error ? error.message : String(error) }))
    } finally {
      p2pmdExportInFlightRef.current = false
    }
  }

  async function onP2pmdShareRoom () {
    if (!p2pmdRoom) return

    try {
      await shareLink({
        title: t('Join my P2PMD note'),
        message: t('Join my P2PMD note:\n{key}', { key: p2pmdRoom.key })
      })
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    }
  }

  async function loadP2pmdEditorHtml () {
    const response = await callRpc(RPC_P2PMD_EDITOR_PAGE, {})
    if (!response.ok || typeof response.html !== 'string') {
      throw new Error(response.error || t('Unable to load P2PMD editor page'))
    }

    setP2pmdEditorHtml(response.html)
  }

  function onP2pmdTogglePreview () {
    p2pmdWebViewRef.current?.injectJavaScript(
      'window.__p2pmdTogglePreview && window.__p2pmdTogglePreview(); true;'
    )
  }

  // Repeated rather than shared with the page's own media query: the browser
  // has a light/dark/system setting of its own, and a phone set to dark would
  // otherwise win over someone asking P2PMD for light.
  function p2pmdThemeScript (isDark: boolean) {
    return `document.documentElement.dataset.theme = ${JSON.stringify(isDark ? 'dark' : 'light')}; true;`
  }

  // Whether AI is on, for the editor's Local AI (backend/p2pmd/
  // server.mjs hides it while off), with an event when it changes.
  function p2pmdAiScript (on: boolean) {
    return `(function () { var v = ${JSON.stringify(on ? 'on' : 'off')}; var r = document.documentElement; if (r && r.dataset.peerskyAi !== v) { var told = !!r.dataset.peerskyAi; r.dataset.peerskyAi = v; if (told) document.dispatchEvent(new Event('peersky-ai-change')) } })(); true;`
  }

  function onP2pmdOpenPeerDashboard () {
    p2pmdWebViewRef.current?.injectJavaScript(
      'window.__p2pmdTogglePeerDashboard && window.__p2pmdTogglePeerDashboard(true); true;'
    )
  }

  function onP2pmdPublishToHyper () {
    if (p2pmdPublishInFlightRef.current) return
    Alert.alert(
      t('Who can open it?'),
      t('Public: anyone with the link can open it, straight from this phone.\n\nPrivate: encrypted, so only your linked devices, the ones that share your identity, can open it.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Private'), onPress: chooseP2pmdPrivatePublish },
        { text: t('Public'), onPress: () => requestP2pmdPublish('public') }
      ],
      { cancelable: true }
    )
  }

  // Same rule as Hyperdrive's private files: the note is encrypted with the
  // key the desktop sends with your identity. Before that, no other device
  // could open it, so there is nothing private to publish to yet.
  function chooseP2pmdPrivatePublish () {
    if (hasLinkedIdentity()) {
      requestP2pmdPublish('private')
      return
    }
    Alert.alert(
      t('Link PeerSky Desktop first'),
      t('A private note is encrypted with your identity\'s key, so only your linked devices can open it. Bring your identity over in Link Device, then publish again.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Link Device'),
          onPress: () => {
            setBrowserSettingsInitialPage('link-device')
            setBrowserSettingsCloseOnBack(true)
            setBrowserSettingsVisible(true)
          }
        }
      ],
      { cancelable: true }
    )
  }

  function requestP2pmdPublish (visibility: 'public' | 'private') {
    if (p2pmdPublishInFlightRef.current) return
    setP2pmdSyncStatus(t('Publishing to Hyper...'))
    const nonce = createP2pmdNonce(Crypto.getRandomValues(new Uint8Array(16)))
    p2pmdPublishNonceRef.current = nonce
    p2pmdPublishVisibilityRef.current = visibility
    p2pmdWebViewRef.current?.injectJavaScript(
      `window.__p2pmdPublishToHyper && window.__p2pmdPublishToHyper(${JSON.stringify(nonce)}); true;`
    )
  }

  async function publishP2pmdContentToHyper (
    content: unknown,
    mode: unknown,
    latexModeEnabled: unknown,
    visibility: 'public' | 'private'
  ) {
    if (p2pmdPublishInFlightRef.current) return

    if (typeof content !== 'string') {
      setP2pmdSyncStatus(t('Publish failed'))
      setStatus('Unable to publish P2PMD document: invalid document content')
      return
    }

    p2pmdPublishInFlightRef.current = true
    setIsP2pmdPublishing(true)

    try {
      const response = await callRpc(RPC_P2PMD_ROOM_PUBLISH, {
        content,
        mode: mode === 'slides' ? 'slides' : 'note',
        latexModeEnabled: latexModeEnabled === true,
        visibility
      })

      if (!response.ok || typeof response.url !== 'string') {
        throw new Error(response.error || t('Unable to publish document to Hyper'))
      }

      setP2pmdPublishedVisibility(visibility)
      setP2pmdPublishUrl(response.url)
      setP2pmdSyncStatus(t('Published to Hyper'))
      setStatus(`P2PMD published: ${response.url}`)
      promptPublishedLink(response.url, mode === 'slides')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setP2pmdSyncStatus(t('Publish failed: {error}', { error: message }))
      setStatus(message)
    } finally {
      p2pmdPublishInFlightRef.current = false
      setIsP2pmdPublishing(false)
    }
  }

  // Publishing hands back a link that is worth nothing if it is not kept. It
  // used to be an alert: Copy or Done and it was gone. The sheet says what to
  // do with it, and the Published row in the note bar opens it again.
  function promptPublishedLink (_url: string, isSlides: boolean) {
    p2pmdPublishedModeRef.current = isSlides ? 'slides' : 'note'
    setP2pmdPublishSheet(p2pmdPublishedModeRef.current)
  }

  // A name changed in a note's people panel is kept for every note after it,
  // and the P2PMD screen shows it at once rather than after the next note.
  function saveP2pmdPeerDisplayNameFromNote (value: unknown): RpcResponse {
    const saved = saveP2pmdPeerDisplayName(value)
    if (saved.ok) {
      const name = loadP2pmdPeerDisplayName()
      setP2pmdPeerDisplayName(name)
      if (name) setP2pmdNameDraft(name)
    }
    return saved
  }

  async function handleP2pmdBridgeRequest (request: Record<string, unknown>) {
    const requestId = typeof request.requestId === 'string' ? request.requestId : ''
    const action = typeof request.action === 'string' ? request.action : ''
    const payload = request.payload && typeof request.payload === 'object'
      ? request.payload
      : {}
    const peerProfileName = (payload as Record<string, unknown>).name

    if (!requestId) return

    // Local AI in the editor (ai/p2pmd-ai.ts).
    if (action.startsWith('ai-')) {
      try {
        const response = await handleP2pmdAIRequest(
          (command, data = {}) => callRpc(command, data),
          action,
          payload as Record<string, unknown>,
          {
            openSettings: () => {
              setBrowserSettingsInitialPage('ai')
              setBrowserSettingsCloseOnBack(true)
              setBrowserSettingsVisible(true)
            },
            // The note open now, for what AI wrote in it from memory.
            noteKey: p2pmdRoom?.key || ''
          }
        )
        resolveP2pmdBridgeRequest(requestId, (response as { ok: boolean } | null) || { ok: false, error: `Unsupported P2PMD bridge action: ${action}` })
      } catch (error) {
        resolveP2pmdBridgeRequest(requestId, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
      return
    }

    try {
      const response = action === 'preview'
        ? await callRpc(RPC_P2PMD_PREVIEW, payload)
        : action === 'hyper-image'
          ? await uploadP2pmdImage(payload as Record<string, unknown>)
          : action === 'peer-profile'
            ? saveP2pmdPeerDisplayNameFromNote(peerProfileName)
          : { ok: false, error: `Unsupported P2PMD bridge action: ${action}` }
      resolveP2pmdBridgeRequest(requestId, response)
    } catch (error) {
      resolveP2pmdBridgeRequest(requestId, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  // P2PMD hands its images over as base64 from inside the WebView, so there is
  // no file to point the picker at. It still goes through the same gate, or
  // that becomes the way around it.
  async function uploadP2pmdImage (payload: Record<string, unknown>) {
    const base64 = typeof payload.contentBase64 === 'string' ? payload.contentBase64 : ''
    // P2PMD sends bare base64 with no type. 'image/*' is not a type a decoder
    // accepts, so the scan used to fail and wave the picture through; the
    // magic bytes are what the backend reads too.
    const declared = typeof payload.mimeType === 'string' ? payload.mimeType : ''
    await screenUploadBytes({
      base64,
      name: typeof payload.name === 'string' ? payload.name : 'image',
      // Decoded length, not the base64 length. Base64 runs a third longer, so
      // measuring the string made a large photo look oversized and skip the
      // scan on a size guard it never actually crossed.
      size: Math.floor((base64.length * 3) / 4),
      mimeType: isUsableImageType(declared) ? declared : sniffBase64ImageType(base64)
    })
    return await callRpc(RPC_P2PMD_IMAGE_UPLOAD, payload)
  }

  function resolveP2pmdBridgeRequest (requestId: string, response: RpcResponse | { ok: boolean, error?: string }) {
    p2pmdWebViewRef.current?.injectJavaScript(
      `window.__p2pmdResolveBridgeRequest && window.__p2pmdResolveBridgeRequest(${JSON.stringify(requestId)}, ${JSON.stringify(response)}); true;`
    )
  }

  function onP2pmdWebViewMessage (message: string) {
    try {
      const parsed = JSON.parse(message)

      switch (parsed.type) {
        case 'p2pmd-bridge-request':
          void handleP2pmdBridgeRequest(parsed)
          break
        case 'p2pmd-peers':
          if (Number.isInteger(parsed.count) && parsed.count >= 0) {
            setP2pmdParticipants(parsed.count)
          }
          break
        case 'p2pmd-host-away':
          setP2pmdHostAway(parsed.away === true)
          break
        case 'p2pmd-document-loaded':
          setP2pmdSyncStatus('Loaded')
          setStatus('P2PMD document loaded')
          if (typeof parsed.head === 'string' && parsed.head.trim()) rememberP2pmdNoteName(parsed.head, parsed.slides === true)
          break
        case 'p2pmd-document-pending':
          setP2pmdSyncStatus('Unsaved changes')
          break
        case 'p2pmd-document-syncing':
          setP2pmdSyncStatus('Syncing...')
          break
        case 'p2pmd-document-saved':
          setP2pmdSyncStatus('Saved')
          setStatus(`P2PMD saved (${parsed.contentLength} characters)`)
          rememberP2pmdNoteName(parsed.head, parsed.slides === true)
          break
        case 'p2pmd-document-updated':
          setP2pmdSyncStatus('Remote update')
          setStatus(`P2PMD remote update received (${parsed.contentLength} characters)`)
          break
        case 'p2pmd-document-error':
          setP2pmdSyncStatus(parsed.error ? t('Error: {error}', { error: parsed.error }) : t('Sync error'))
          setStatus(parsed.error || 'P2PMD document request failed')
          break
        case 'p2pmd-view-mode':
          if (parsed.mode === 'edit' || parsed.mode === 'preview' || parsed.mode === 'slides') {
            setP2pmdViewMode(parsed.mode)
            setStatus(`P2PMD ${parsed.mode} mode`)
          }
          break
        case 'p2pmd-image-uploaded':
          setP2pmdSyncStatus('Image uploaded')
          break
        case P2PMD_SHARE_INFO_TYPE:
          onP2pmdShareInfo(parsed)
          break
        case P2PMD_PAPER_TYPE: {
          const request = p2pmdPaperRequestRef.current
          const paper = request ? readP2pmdPaper(parsed, request.nonce) : null
          if (request && paper) request.finish(paper)
          break
        }
        case 'p2pmd-publish-requested':
          if (!parsed.nonce || parsed.nonce !== p2pmdPublishNonceRef.current) break
          p2pmdPublishNonceRef.current = null
          void publishP2pmdContentToHyper(
            parsed.content,
            parsed.mode,
            parsed.latexModeEnabled,
            p2pmdPublishVisibilityRef.current
          )
          break
        default:
          setStatus('P2PMD editor connected')
      }
    } catch {
      setStatus('P2PMD editor connected')
    }
  }

  // The Hyperdrive viewer's own folders come first, as a page's history does.
  const driveViewerCanGoBack = browserSource.kind === 'viewer' && driveViewerHistory.canGoBack
  const driveViewerCanGoForward = browserSource.kind === 'viewer' && driveViewerHistory.canGoForward
  // A web page's WebView can have more behind or ahead of it than the tab
  // keeps, such as a menu a page opened under its own address, which Back
  // closes in Safari and Chrome.
  const activeBrowserWebHistory = getLiveBrowserWebHistory(browserTabsState.activeTabId)
  const canBrowserGoBack = browserCanGoBack || activeBrowserWebHistory?.canGoBack === true
  const canBrowserGoForward = browserCanGoForward || driveViewerCanGoForward || activeBrowserWebHistory?.canGoForward === true
  const browserIncognitoSession = getBrowserIncognitoSession(browserTabsState.tabs)
  const browserIsDark = resolveBrowserDarkMode(browserPreferences.theme, systemColorScheme)
  // What browser://theme/ answers in the tabs (browser-theme.mjs), made again
  // only when the app goes light or dark.
  const browserThemeFilesForTabs = useMemo(() => browserThemeFiles(browserIsDark), [browserIsDark])
  const browserThemeScript = useMemo(() => createBrowserThemeScript(browserIsDark), [browserIsDark])
  const browserStatusBarStyle = getBrowserStatusBarStyle(Platform.OS, browserPreferences.theme, browserIsDark)
  const browserChrome = getBrowserPalette(browserIsDark)
  // P2PMD is written dark, so light is a set of overrides laid on top. Null
  // in dark mode means the arrays below collapse to the base style.
  const p2pmdTheme = browserIsDark ? null : p2pmdLight
  const p2pmdPageColor = browserIsDark ? '#1f2027' : '#f5f8ff'
  // The search box shows once the list is long enough to need one, and a
  // query left in it while the list was shorter does not hide anything.
  const p2pmdRecentShown = filterP2pmdRoomHistory(
    p2pmdRoomHistory,
    p2pmdRoomHistory.length > P2PMD_RECENT_SEARCH_AFTER ? p2pmdRecentQuery : ''
  ) as P2pmdRoomHistoryEntry[]
  // Ten at a time past ten, with Previous and Next, rather than a long list.
  const p2pmdRecentView = pageOfP2pmdRooms(p2pmdRecentShown, p2pmdRecentPage) as { rooms: P2pmdRoomHistoryEntry[], page: number, pages: number }
  // The name keeps its own style wherever the language puts it in the sentence.
  const [p2pmdNameBefore, p2pmdNameAfter = ''] = t('You are {name}').split('{name}')
  // The Hyperdrive screen's own page colour, so its welcome sits on the same.
  const hyperdrivePageColor = browserIsDark ? '#1f2027' : '#f5f7fb'

  // Push the change into a page that is already open, since the setting can
  // be flipped while the editor is on screen.
  useEffect(() => {
    p2pmdWebViewRef.current?.injectJavaScript(p2pmdThemeScript(browserIsDark))
  }, [browserIsDark])
  // Back on the note from another tab or Settings: whether AI memory has
  // something new about it is asked again (ai/p2pmd-ai.ts).
  const p2pmdNoteShown = !browserTabsVisible && !browserSettingsVisible && activeTab === 'p2pmd'
  useEffect(() => {
    if (!p2pmdNoteShown) return
    const timer = setTimeout(() => {
      p2pmdWebViewRef.current?.injectJavaScript('window.__p2pmdCheckAiNews && window.__p2pmdCheckAiNews(); true;')
    }, 1500)
    return () => clearTimeout(timer)
  }, [p2pmdNoteShown])
  // A new token, from a room opened again, means a new nonce too, so the
  // editor loads again and is handed the new token.
  const p2pmdEditorNonce = useMemo(
    () => createP2pmdNonce(Crypto.getRandomValues(new Uint8Array(16))),
    [p2pmdRoom?.key, p2pmdRoom?.role, p2pmdUrl, p2pmdRoom?.token]
  )
  // Starts the editor over from its own page. A reload would ask the room's
  // server for it instead.
  const [p2pmdEditorMount, setP2pmdEditorMount] = useState(0)
  // The name the editor page starts with, kept while the page is open. A name
  // changed in the note's people panel is already in the page, and a new name
  // here would be new html, which loads the note again and closes the panel.
  const p2pmdEditorDisplayName = useMemo(
    () => p2pmdPeerDisplayName,
    [p2pmdRoom?.key, p2pmdRoom?.role, p2pmdUrl, p2pmdRoom?.token, p2pmdEditorMount]
  )
  // A new editor page starts out knowing nothing of the host, and says so.
  useEffect(() => {
    setP2pmdHostAway(false)
  }, [p2pmdRoom?.key, p2pmdRoom?.role, p2pmdUrl, p2pmdEditorMount])
  const browserBookmarkActionAvailable = canBookmarkBrowserPage(
    browserSource.kind,
    browserCurrentUrl
  )
  const browserPageActionAvailable = browserBookmarkActionAvailable || (
    browserSource.kind === 'app' &&
    canUseP2pAppPageActions(browserSource.app, browserCurrentUrl)
  ) || browserSource.kind === 'viewer' || (
    // A tab opened for a link spins where reload goes until its page is there.
    browserSource.kind === 'restore' && browserSource.opening === true && browserIsLoading
  ) || (
    // So does a page that would not load, while Try again loads it again.
    browserSource.kind === 'error' && browserIsLoading
  )
  // A web page gets its edge swipe from WKWebView. peersky:// pages are React
  // Native screens with no web history behind them, so the same gesture is
  // recognised here and walks the browser's own history instead. Scoped to the
  // left edge so it never fights a list or the horizontal toolbars.
  const browserBackSwipe = useRef(new Animated.Value(0)).current
  const browserForwardSwipe = useRef(new Animated.Value(0)).current
  // How far the page in front has loaded, for the line along the address bar.
  const browserLoadProgress = useRef(new Animated.Value(0)).current
  // Which way the swipe under the finger goes, decided by the edge it began at.
  const browserSwipeDirectionRef = useRef<'back' | 'forward'>('back')
  const browserCanGoForwardRef = useRef(false)
  const browserWindowWidthRef = useRef(browserWindowWidth)
  browserWindowWidthRef.current = browserWindowWidth
  const peerChatGoBackRef = useRef<(() => boolean) | null>(null)
  const browserSettingsGoBackRef = useRef<(() => boolean) | null>(null)
  const [peerChatRoomOpen, setPeerChatRoomOpen] = useState(false)
  const browserBackGestureStartRef = useRef(0)
  const browserCanGoBackRef = useRef(false)
  const goBrowserBackRef = useRef(goBrowserBack)
  // Something over the page that back closes first.
  const browserOverPage =
    Boolean(browserMediaTarget) ||
    browserZoomVisible ||
    browserMenuVisible ||
    browserTabsVisible ||
    browserBookmarksVisible ||
    browserHistoryVisible ||
    browserDownloadsVisible ||
    browserSettingsVisible ||
    peerChatRoomOpen
  // A tab a link opened goes back to the tab that opened it once there is
  // nowhere further back in it (closeTabToOpener). Counted only by the
  // Android button, the arrow and the edge swipe did nothing on iOS, where
  // Safari's Back closes the tab and shows the page that opened it.
  const browserOpenerTabId = browserTabOpenersRef.current.get(browserTabsState.activeTabId)
  const browserCanCloseToOpener = Boolean(browserOpenerTabId) &&
    browserTabsState.tabs.some((tab) => tab.id === browserOpenerTabId)
  const browserBackAvailable = browserOverPage || canBrowserGoBack || driveViewerCanGoBack || browserCanCloseToOpener
  browserCanGoBackRef.current = browserBackAvailable
  goBrowserBackRef.current = goBrowserBack
  // Forward only ever means the page you came back from. With a sheet or a
  // screen open over the browser there is nothing ahead to go to.
  browserCanGoForwardRef.current = canBrowserGoForward && !browserOverPage
  const goBrowserForwardRef = useRef(goBrowserForward)
  goBrowserForwardRef.current = goBrowserForward
  const claimBrowserEdgeSwipe = (gesture: { dx: number, dy: number }) => {
    const startX = browserBackGestureStartRef.current
    if (browserCanGoBackRef.current && isBackEdgeSwipe({ startX, dx: gesture.dx, dy: gesture.dy })) {
      browserSwipeDirectionRef.current = 'back'
      return true
    }
    if (browserCanGoForwardRef.current && isForwardEdgeSwipe({ startX, width: browserWindowWidthRef.current, dx: gesture.dx, dy: gesture.dy })) {
      browserSwipeDirectionRef.current = 'forward'
      return true
    }
    return false
  }
  const browserBackGesture = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: (event) => {
      browserBackGestureStartRef.current = event.nativeEvent.pageX
      return false
    },
    // Claimed on capture, before the touch reaches whatever is underneath. A
    // WebView takes every touch it is given, which is why the swipe worked on
    // the React Native screens and nowhere else.
    onMoveShouldSetPanResponderCapture: (_event, gesture) => claimBrowserEdgeSwipeRef.current(gesture),
    onMoveShouldSetPanResponder: (_event, gesture) => claimBrowserEdgeSwipeRef.current(gesture),
    // A scroll view underneath asks for the gesture back the moment the finger
    // drifts; letting it have one halfway through a swipe is what made it
    // need two or three tries elsewhere.
    onPanResponderTerminationRequest: () => false,
    // A chip left over from the last swipe would otherwise animate away under
    // the new one.
    onPanResponderGrant: () => {
      browserBackSwipe.stopAnimation()
      browserForwardSwipe.stopAnimation()
    },
    onPanResponderMove: (_event, gesture) => {
      if (browserSwipeDirectionRef.current === 'forward') {
        browserForwardSwipe.setValue(forwardSwipeProgress(gesture.dx))
      } else {
        browserBackSwipe.setValue(backSwipeProgress(gesture.dx))
      }
    },
    onPanResponderRelease: (_event, gesture) => {
      // The step happens now and the chip fades over the page that follows,
      // rather than the page waiting on an animation to finish.
      if (browserSwipeDirectionRef.current === 'forward') {
        if (shouldCompleteForwardSwipe(gesture)) goBrowserForwardRef.current()
      } else if (shouldCompleteBackSwipe(gesture)) {
        goBrowserBackRef.current()
      }
      settleBrowserBackSwipe()
    },
    onPanResponderTerminate: settleBrowserBackSwipe
  }), [browserBackSwipe, browserForwardSwipe])
  const claimBrowserEdgeSwipeRef = useRef(claimBrowserEdgeSwipe)
  claimBrowserEdgeSwipeRef.current = claimBrowserEdgeSwipe

  // Always lands on nothing, whether the fade ran or something cut it short.
  // Skipping the reset on an interrupted animation is what used to leave the
  // browser sitting to the right of where it belonged.
  function settleBrowserBackSwipe () {
    for (const chip of [browserBackSwipe, browserForwardSwipe]) {
      Animated.timing(chip, {
        duration: 160,
        toValue: 0,
        useNativeDriver: true
      }).start(() => chip.setValue(0))
    }
  }

  // The note workspace replaces the entire browser when it renders, so the
  // close handler has to know the same thing the render branch does.
  const p2pmdWorkspaceReady = Boolean(p2pmdRoom && p2pmdUrl && p2pmdEditorHtml)
  // Sharing a peersky:// address is a dead end: nobody outside this phone can
  // open it, so the button did nothing. Offer it only for addresses that travel.
  const browserShareActionAvailable = browserBookmarkActionAvailable
  const browserPageIsBookmarked = browserBookmarkActionAvailable &&
    isBrowserPageBookmarked(browserCurrentUrl)
  // Four shortcuts to a row, so each label gets a quarter of the grid minus its
  // own padding. At a fixed 14pt "Hyperdrive" wrapped onto a second line on a
  // 13 mini and left the row ragged, so the type follows the width instead.
  const browserShortcutTitleFontSize = getBrowserShortcutTitleFontSize(
    browserWindowWidth,
    BROWSER_HOME_SHORTCUTS.reduce((longest, app) => Math.max(longest, app.title.length), 0)
  )
  // With AI on, the search bar in the middle of the home screen takes the
  // AI app's place. With it off, the home screen shows no AI at all: it is
  // turned on in Settings > Local AI. Read again when the backend says AI
  // went on or off, and when Settings closes.
  const aiSettingOn = useMemo(() => isAISettingOn(), [aiRevision, browserSettingsVisible])
  // The Local AI widget shows its bar only while AI is on.
  useEffect(() => {
    updateLocalAIWidget(aiSettingOn)
  }, [aiSettingOn])
  // Arrows show on the home screen and in AI Chat, and only with nothing
  // else over them: a sheet, a menu, another screen, the keyboard, a welcome.
  const onboardingPlace = browserSource.kind === 'home'
    ? 'home'
    : browserSource.kind === 'app' && activeTab === 'ai' ? 'ai-chat' : null
  const onboardingBlocked = browserBookmarksVisible || browserHistoryVisible || browserDownloadsVisible ||
    browserSettingsVisible || browserTabsVisible || browserMenuVisible || siteInfoVisible ||
    browserZoomVisible || browserMediaTarget !== null || bookmarkFolderUrl !== null || readerPage !== null ||
    browserBurning || isKeyboardVisible || (onboardingPlace === 'ai-chat' && showAiWelcome)
  useEffect(() => {
    if (onboardingBlocked || onboardingPlace !== onboardingResting) setOnboardingResting(null)
  }, [onboardingBlocked, onboardingPlace])
  const onboardingScreen = onboardingScreenFor({
    pending: onboardingPending,
    place: onboardingPlace,
    aiOn: aiSettingOn,
    blocked: onboardingBlocked,
    resting: onboardingResting !== null && onboardingResting === onboardingPlace
  }) as keyof typeof ONBOARDING_MARKS | null

  function finishOnboarding (screen: string) {
    const next = dismissOnboarding(onboardingPending, screen)
    saveOnboarding(getOnboardingFile(), next)
    setOnboardingPending(next)
    setOnboardingResting(onboardingPlace)
  }
  // An open note hears it too: Local AI goes or comes back.
  useEffect(() => {
    p2pmdWebViewRef.current?.injectJavaScript(p2pmdAiScript(aiSettingOn))
  }, [aiSettingOn])
  // With AI off DuckDuckGo searches without AI, and goes back to DuckDuckGo
  // with AI when AI is on again, if that was what moved it. An engine the
  // person picked stays (searchEngineForAI).
  useEffect(() => {
    if (!browserPreferencesReady) return
    setSearchEngineForAI(searchEngineForAI(browserPreferences, aiSettingOn))
  }, [browserPreferencesReady, aiSettingOn])
  const homeShortcuts = BROWSER_HOME_SHORTCUTS.filter((app) => app.id !== 'ai')
  const activeBrowserPageZoom = normalizeBrowserPageZoom(
    browserTabsState.tabs.find((tab) => tab.id === browserTabsState.activeTabId)?.pageZoom
  )
  const activeBrowserDesktopView = browserTabsState.tabs
    .find((tab) => tab.id === browserTabsState.activeTabId)?.desktopView === true

  // Android's pull to refresh: the page reports the pull (browser-pull-refresh)
  // and this moves the card and reloads. iOS does it in the WebView.
  const browserPullOffset = useRef(new Animated.Value(0)).current
  const [browserPullRefreshing, setBrowserPullRefreshing] = useState(false)
  const browserPullSawLoadingRef = useRef(false)
  const browserPullTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  function settleBrowserPull () {
    if (browserPullTimerRef.current) clearTimeout(browserPullTimerRef.current)
    browserPullTimerRef.current = null
    setBrowserPullRefreshing(false)
    Animated.timing(browserPullOffset, { duration: 200, toValue: 0, useNativeDriver: true }).start()
  }

  function onBrowserPull (pull: { phase: string, distance: number }) {
    if (browserPullRefreshing) return
    if (pull.phase === 'move') {
      browserPullOffset.setValue(pullRefreshOffset(pull.distance))
      return
    }
    if (pull.phase !== 'end' || !shouldReloadOnRelease(pull.distance)) {
      settleBrowserPull()
      return
    }
    browserUserInteractedRef.current = true
    browserPullSawLoadingRef.current = false
    setBrowserPullRefreshing(true)
    Animated.timing(browserPullOffset, { duration: 150, toValue: pullRefreshOffset(80), useNativeDriver: true }).start()
    reloadBrowserPage()
    // Gone once the page has loaded again, or after a while if it never says.
    browserPullTimerRef.current = setTimeout(settleBrowserPull, 8000)
  }

  useEffect(() => {
    if (!browserPullRefreshing) return
    if (browserIsLoading) {
      browserPullSawLoadingRef.current = true
      return
    }
    if (!browserPullSawLoadingRef.current) return
    const timer = setTimeout(settleBrowserPull, 250)
    return () => clearTimeout(timer)
  }, [browserIsLoading, browserPullRefreshing])

  // Forward, through the viewer's own folders first, as back does.
  function goBrowserForward () {
    if (browserSource.kind === 'viewer' && driveViewerNavigationRef.current?.goForward()) return
    onBrowserForward()
  }

  // Full screen, offered from the menu with the phone on its side and a page
  // open. It ends once the phone is upright again, the tab leaves the page for
  // the home screen or an app, another screen comes up or another tab is
  // picked, and does not come back by itself.
  const browserFullScreenAvailable = canUseBrowserFullScreen({
    width: browserWindowWidth,
    height: browserWindowHeight,
    sourceKind: browserSource.kind
  })
  const browserFullScreenActive = browserFullScreenTabId !== null && keepsBrowserFullScreen({
    width: browserWindowWidth,
    height: browserWindowHeight,
    sourceKind: browserSource.kind,
    covered: browserTabsVisible || browserSettingsVisible || browserBookmarksVisible ||
      browserHistoryVisible || browserDownloadsVisible,
    tabChanged: browserFullScreenTabId !== browserTabsState.activeTabId
  })

  function enterBrowserFullScreen () {
    if (!browserFullScreenAvailable) return
    Keyboard.dismiss()
    setBrowserFullScreenTabId(browserTabsStateRef.current.activeTabId)
    // The way out shows first, so it is plain where it is.
    setBrowserFullScreenControlAt(Date.now())
  }

  function exitBrowserFullScreen () {
    setBrowserFullScreenTabId(null)
    setBrowserFullScreenControlAt(0)
  }

  useEffect(() => {
    if (browserFullScreenTabId !== null && !browserFullScreenActive) exitBrowserFullScreen()
  }, [browserFullScreenActive, browserFullScreenTabId])

  useEffect(() => {
    if (!browserFullScreenActive || browserFullScreenControlAt === 0) return
    const timer = setTimeout(() => setBrowserFullScreenControlAt(0), FULL_SCREEN_CONTROL_MS)
    return () => clearTimeout(timer)
  }, [browserFullScreenActive, browserFullScreenControlAt])

  // Android's own bars go too, and a swipe in from an edge brings them back
  // for a moment. iOS hides its status bar through StatusBar below.
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const browserData = NativeModules.PeerSkyBrowserData as { setSystemBarsHidden?: (hidden: boolean) => void } | undefined
    const setSystemBarsHidden = browserData?.setSystemBarsHidden
    if (typeof setSystemBarsHidden !== 'function') return
    setSystemBarsHidden(browserFullScreenActive)
    if (!browserFullScreenActive) return
    // Back from another app, Android draws them again.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setSystemBarsHidden(true)
    })
    return () => subscription.remove()
  }, [browserFullScreenActive])

  function onBrowserContentTouchStart (event: { nativeEvent: { pageX: number, pageY: number } }) {
    browserFullScreenTouchRef.current = browserFullScreenActive
      ? { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, at: Date.now() }
      : null
    // PeerChat and AI Chat keep their message box up, and so does Home while
    // its search box has the focus.
    if (!(
      (browserSource.kind === 'app' && (activeTab === 'peerchat' || activeTab === 'ai')) ||
      (browserSource.kind === 'home' && homeSearchFocused)
    )) Keyboard.dismiss()
  }

  // A tap on the page in full screen brings the way out back for a while.
  function onBrowserContentTouchEnd (event: { nativeEvent: { pageX: number, pageY: number, touches?: unknown[] } }) {
    const start = browserFullScreenTouchRef.current
    browserFullScreenTouchRef.current = null
    if (!browserFullScreenActive || !isFullScreenTap(start, {
      x: event.nativeEvent.pageX,
      y: event.nativeEvent.pageY,
      at: Date.now(),
      touches: event.nativeEvent.touches?.length ?? 0
    })) return
    setBrowserFullScreenControlAt(Date.now())
  }

  // One definition of "back", so the Android button, the toolbar arrow and the
  // edge swipe cannot disagree about what the step before this one was.
  function goBrowserBack () {
    if (browserMediaTarget) setBrowserMediaTarget(null)
    else if (browserZoomVisible) setBrowserZoomVisible(false)
    else if (browserMenuVisible) setBrowserMenuVisible(false)
    // Android's Back leaves full screen before it leaves the page.
    else if (browserFullScreenActive) exitBrowserFullScreen()
    else if (browserTabsVisible) setBrowserTabsVisible(false)
    else if (browserBookmarksVisible) setBrowserBookmarksVisible(false)
    else if (browserHistoryVisible) setBrowserHistoryVisible(false)
    else if (browserDownloadsVisible) setBrowserDownloadsVisible(false)
    // A subpage is somewhere you can be. Going back from P2P data lands on the
    // settings list, not on whatever was behind settings.
    else if (browserSettingsVisible && browserSettingsGoBackRef.current?.()) return true
    else if (browserSettingsVisible) closeBrowserSettings()
    // An open chat is a place you can be, so leaving it lands on the room list
    // rather than dropping the whole app back to the home screen.
    else if (peerChatGoBackRef.current?.()) return true
    // So is a folder in the Hyperdrive viewer, or a photo open in it.
    else if (browserSource.kind === 'viewer' && driveViewerNavigationRef.current?.goBack()) return true
    else if (canBrowserGoBack) onBrowserBack()
    else if (closeTabToOpener()) return true
    else return false

    return true
  }

  useEffect(() => {
    if (Platform.OS !== 'android') return

    const subscription = BackHandler.addEventListener('hardwareBackPress', goBrowserBack)

    return () => subscription.remove()
  }, [
    browserBookmarksVisible,
    browserDownloadsVisible,
    browserFullScreenActive,
    browserHistory,
    browserHistoryIndex,
    browserHistoryVisible,
    browserMenuVisible,
    browserMediaTarget,
    browserSettingsVisible,
    browserSource.kind,
    browserTabsState.activeTabId,
    browserTabsVisible,
    browserZoomVisible,
    canBrowserGoBack
  ])

  // A Back or Forward pressed while the last one was on its way goes now that
  // the tab has drawn the step it landed on.
  useEffect(() => {
    const tabId = browserTabsState.activeTabId
    const queued = browserQueuedStepsRef.current.get(tabId)
    if (!queued?.length || browserTraversalsRef.current.has(tabId)) return
    browserQueuedStepsRef.current.delete(tabId)
    const [direction, ...rest] = queued
    if (direction === 'back') onBrowserBack()
    else onBrowserForward()
    if (rest.length === 0) return
    const traversal = browserTraversalsRef.current.get(tabId)
    if (traversal) traversal.queued.push(...rest)
    else browserQueuedStepsRef.current.set(tabId, rest)
  }, [browserHistory, browserHistoryIndex, browserTabsState.activeTabId])

  // Before every other screen. Link Device lives in Settings, and when this
  // came after the Settings screen the restart screen never showed: the old
  // page stayed up, under a sheet that could not be closed.
  if (restartRequired) {
    return <RestartRequiredScreen isDark={browserIsDark} ready={restartReady} />
  }

  // Full-screen pages sit on top of the browser instead of replacing it, so
  // every tab, PeerTunes and an open note stay alive underneath.
  let browserOverlay: ReactNode = null
  if (browserBookmarksVisible) {
    browserOverlay = (
      <SafeAreaView
        {...browserBackGesture.panHandlers}
        style={[styles.browserShell, { backgroundColor: browserChrome.shell }]}
        edges={['top', 'left', 'right', 'bottom']}
      >
        <StatusBar
          backgroundColor={browserChrome.shell}
          barStyle={browserStatusBarStyle}
        />
        <View style={styles.browserShellContent}>
          <BookmarksScreen
            bookmarks={browserBookmarks}
            folders={browserBookmarkFolders}
            isDark={browserIsDark}
            isReady={browserBookmarksReady}
            persistenceError={browserBookmarksError}
            onClose={() => setBrowserBookmarksVisible(false)}
            onCreateFolder={createBrowserBookmarkFolder}
            onDeleteFolder={deleteBrowserBookmarkFolder}
            onMoveBookmark={moveBrowserBookmark}
            onRenameFolder={renameBrowserBookmarkFolder}
            onOpen={(targetUrl) => {
              setBrowserBookmarksVisible(false)
              openFromList('bookmarks', targetUrl)
            }}
            onRemove={(targetUrl) => {
              if (removeBrowserBookmark(targetUrl)) setStatus('Bookmark removed')
            }}
          />
        </View>
        <BrowserBackSwipe
          background={browserChrome.surface}
          color={browserChrome.text}
          progress={browserBackSwipe}
        />
      </SafeAreaView>
    )
  }

  if (!browserOverlay && browserHistoryVisible) {
    browserOverlay = (
      <SafeAreaView
        {...browserBackGesture.panHandlers}
        style={[styles.browserShell, { backgroundColor: browserChrome.shell }]}
        edges={['top', 'left', 'right', 'bottom']}
      >
        <StatusBar
          backgroundColor={browserChrome.shell}
          barStyle={browserStatusBarStyle}
        />
        <View style={styles.browserShellContent}>
          <HistoryScreen
            error={browserHistoryError}
            isDark={browserIsDark}
            isReady={browserHistoryReady}
            items={browserVisitHistory}
            onClear={() => {
              if (clearBrowserHistory()) setStatus('Browsing history cleared')
              updateRecentlyClosedTabs([])
            }}
            onClearRange={(range) => {
              if (clearBrowserHistoryRange(range)) setStatus('Browsing history cleared')
              // Tabs closed in that time go too, as all of them go with all of it.
              const kept = recentlyClosedTabsRef.current.filter((tab) => !isInBrowserHistoryRange(tab.closedAt, range))
              if (kept.length !== recentlyClosedTabsRef.current.length) updateRecentlyClosedTabs(kept)
            }}
            onClose={() => setBrowserHistoryVisible(false)}
            onOpen={(targetUrl) => {
              setBrowserHistoryVisible(false)
              setActiveTab('hyper')
              openFromList('history', targetUrl)
            }}
            onRemove={(item) => {
              if (removeBrowserHistoryItem(item)) setStatus('History entry removed')
            }}
          />
        </View>
        <BrowserBackSwipe
          background={browserChrome.surface}
          color={browserChrome.text}
          progress={browserBackSwipe}
        />
      </SafeAreaView>
    )
  }

  if (!browserOverlay && browserDownloadsVisible) {
    browserOverlay = (
      <SafeAreaView
        {...browserBackGesture.panHandlers}
        style={[styles.browserShell, { backgroundColor: browserChrome.shell }]}
        edges={['top', 'left', 'right', 'bottom']}
      >
        <StatusBar
          backgroundColor={browserChrome.shell}
          barStyle={browserStatusBarStyle}
        />
        <View style={styles.browserShellContent}>
          <DownloadsScreen
            downloads={browserDownloads}
            error={browserDownloadsError}
            isDark={browserIsDark}
            isReady={browserDownloadsReady}
            onClose={() => setBrowserDownloadsVisible(false)}
            onOpen={(downloadId) => void openBrowserDownload(downloadId)}
            onPause={(download) => pauseBrowserDownload(download)}
            onRefresh={() => void refreshBrowserDownloads()}
            onRemove={(downloadId) => void removeBrowserDownload(downloadId)}
            onRetry={retryBrowserDownload}
            onSaveToFiles={(downloadId) => void saveBrowserDownloadToFiles(downloadId)}
          />
        </View>
        <BrowserBackSwipe
          background={browserChrome.surface}
          color={browserChrome.text}
          progress={browserBackSwipe}
        />
      </SafeAreaView>
    )
  }

  if (!browserOverlay && browserSettingsVisible) {
    // The screen keeps its own page state, so it has to be remounted to land
    // somewhere other than the top.
    browserOverlay = (
      <SafeAreaView
        {...browserBackGesture.panHandlers}
        style={[styles.browserShell, { backgroundColor: browserChrome.shell }]}
        edges={['left', 'right', 'bottom']}
      >
        <StatusBar
          backgroundColor={browserIsDark ? browserChrome.surface : browserChrome.shell}
          barStyle={browserStatusBarStyle}
        />
        <SafeAreaView
          edges={['top']}
          style={[
            styles.browserSystemInset,
            { backgroundColor: browserIsDark ? browserChrome.surface : browserChrome.shell }
          ]}
        />
        <View style={styles.browserShellContent}>
          <SettingsScreen
            initialPage={browserSettingsInitialPage}
            closeOnBack={browserSettingsCloseOnBack}
            registerGoBack={(handler) => { browserSettingsGoBackRef.current = handler }}
            addressBarButton={browserPreferences.addressBarButton}
            addressBarPosition={browserPreferences.addressBarPosition}
            appLogoColor={browserPreferences.appLogoColor}
            deviceSyncRevision={deviceSyncRevision}
            aiRevision={aiRevision}
            forceDarkWebsites={browserPreferences.forceDarkWebsites}
            language={browserPreferences.language}
            onLanguageChange={changeLanguage}
            contentBlockingEnabled={browserPreferences.contentBlockingEnabled}
            customSearchUrl={browserPreferences.customSearchUrl}
            downloadOnlyOnWifi={browserPreferences.downloadOnlyOnWifi}
            enforceManualPageZoom={browserPreferences.enforceManualPageZoom}
            externalLinkBehavior={browserPreferences.externalLinkBehavior}
            isDark={browserIsDark}
            offlineNetworkAllowed={hyperOfflineNetworkAllowed}
            persistenceError={browserPreferencesError}
            publishingSites={browserPreferences.publishingSites}
            searchEngine={browserPreferences.searchEngine}
            searchSuggestionsEnabled={browserPreferences.searchSuggestionsEnabled}
            showFullAddress={browserPreferences.showFullAddress}
            theme={browserPreferences.theme}
            toolbarButton={browserPreferences.toolbarButton}
            websiteTextScale={browserPreferences.websiteTextScale}
            youtubeAdBlockingEnabled={browserPreferences.youtubeAdBlockingEnabled}
            storagePath={identityStoragePath}
            getSiteDataHosts={() => getSiteDataHosts([
              ...browserVisitHistory.map((item) => item.url),
              ...browserTabsStateRef.current.tabs.map((tab) => tab.history[tab.historyIndex]?.url),
              ...browserBookmarks.map((bookmark) => bookmark.url)
            ])}
            onAISwitched={() => setAiRevision((value) => value + 1)}
            onAddressBarButtonChange={setAddressBarButton}
            onAddressBarPositionChange={setAddressBarPosition}
            onAppLogoColorChange={(color) => {
              // The in-app logo changes either way; the home screen icon is a
              // best effort, because a device can refuse an alternate icon.
              if (!setAppLogoColor(color)) return
              void applyAppIcon(color)
            }}
            onForceDarkWebsitesChange={setForceDarkWebsites}
            onSearchSuggestionsChange={setSearchSuggestionsEnabled}
            onToolbarButtonChange={setToolbarButton}
            onCallRpc={(command, data = {}) => callRpc(command, data)}
            onContentBlockingEnabledChange={onContentBlockingEnabledChange}
            onClose={closeBrowserSettings}
            onClearBrowsingData={() => {
              const { sessionSaved } = onBrowserResetTabs(false)
              const historyCleared = clearBrowserHistory()
              updateRecentlyClosedTabs([])
              if (sessionSaved && historyCleared) closeBrowserSettings()
              return sessionSaved && historyCleared
            }}
            onClearCachedData={clearCachedBrowserTabPreviews}
            onCustomSearchSave={setCustomSearchEngine}
            onDownloadOnlyOnWifiChange={setDownloadOnlyOnWifi}
            onEnforceManualPageZoomChange={setEnforceManualPageZoom}
            onExternalLinkBehaviorChange={setExternalLinkBehavior}
            onPublishingSiteChange={setPublishingSite}
            onFilterListsUpdated={refreshContentBlockedPages}
            onSearchEngineChange={setSearchEngine}
            onShowFullAddressChange={setShowFullAddress}
            onThemeChange={setTheme}
            onWebsiteTextScaleChange={setWebsiteTextScale}
            onYoutubeAdBlockingEnabledChange={onYoutubeAdBlockingEnabledChange}
            onResetTabs={onBrowserResetTabs}
            onP2pmdDataDeleted={forgetP2pmdRecents}
            onOfflineFoldersChanged={() => setOfflineFoldersVersion((version) => version + 1)}
            onOpenUrl={(targetUrl, fromPage) => {
              closeBrowserSettings()
              listReturnRef.current = null
              settingsReturnRef.current = !fromPage || fromPage === 'main'
                ? null
                : {
                    page: fromPage,
                    tabId: browserTabsStateRef.current.activeTabId,
                    url: targetUrl
                  }
              void loadBrowserUrl(targetUrl)
            }}
            onOpenHyperItem={(item) => {
              void openHyperdriveItem(item).then((didNavigate) => {
                if (didNavigate) closeBrowserSettings()
              })
            }}
            onRestartRequired={onRestartRequired}
          />
        </View>
        <BrowserBackSwipe
          background={browserChrome.surface}
          color={browserChrome.text}
          progress={browserBackSwipe}
        />
      </SafeAreaView>
    )
  }

  // The tab list is drawn in the browser underneath, so the note steps aside
  // while it is open, as it does for any other tab.
  if (!browserOverlay && !browserTabsVisible && activeTab === 'p2pmd' && p2pmdWorkspaceReady && p2pmdRoom && p2pmdUrl && p2pmdEditorHtml) {
    const p2pmdEditorRoomBaseUrl = p2pmdUrl.replace(/\/$/, '')
    const p2pmdSyncDisplay = getP2pmdSyncDisplay(p2pmdSyncStatus)
    // The same colour as the menu's dots beside it.
    const p2pmdHeaderIconColor = browserIsDark ? BROWSER_PALETTES.dark.mutedText : '#1f2a44'
    const p2pmdEditorBaseUrl = createP2pmdEditorUrl(p2pmdEditorRoomBaseUrl, p2pmdRoom.role, p2pmdEditorNonce)
    const p2pmdEditorHtmlWithRoomBase = p2pmdEditorHtml.replace(
      '<head>',
      `<head><script>window.__P2PMD_ROOM_BASE_URL__=${serializeInlineScriptValue(p2pmdEditorRoomBaseUrl)};window.__P2PMD_ROOM_KEY__=${serializeInlineScriptValue(p2pmdRoom.key)};window.__P2PMD_DISPLAY_NAME__=${serializeInlineScriptValue(p2pmdEditorDisplayName)};</script>`
    )

    browserOverlay = (
      <SafeAreaView style={[styles.p2pmdWorkspace, p2pmdTheme?.p2pmdWorkspace]} edges={['top', 'left', 'right', 'bottom']}>
        <StatusBar
          hidden={isP2pmdLandscapeSlides}
          backgroundColor={browserIsDark ? '#1f2027' : '#ffffff'}
          barStyle={browserStatusBarStyle}
        />
        {!isP2pmdHeaderHidden && <View style={[styles.p2pmdWorkspaceHeader, p2pmdTheme?.p2pmdWorkspaceHeader]}>
          <Text style={[styles.p2pmdWorkspaceTitle, p2pmdTheme?.p2pmdWorkspaceTitle]}>P2PMD</Text>
          <Pressable
            accessibilityRole='button'
            accessibilityLabel={t('Peers: {count}', { count: p2pmdParticipants ?? t('unknown') })}
            accessibilityHint={t('Open the room peer dashboard')}
            style={[styles.p2pmdWorkspaceParticipants, p2pmdTheme?.p2pmdWorkspaceParticipants]}
            onPress={onP2pmdOpenPeerDashboard}
          >
            <Text
              numberOfLines={1}
              style={[styles.p2pmdWorkspaceParticipantsText, p2pmdTheme?.p2pmdWorkspaceParticipantsText]}
            >
              {t('Peers: {count}', { count: p2pmdParticipants ?? '-' })}
            </Text>
          </Pressable>
          <Pressable
            style={styles.p2pmdPreviewButton}
            onPress={onP2pmdTogglePreview}
            disabled={isBooting || isLoading}
          >
            <View style={styles.p2pmdPreviewButtonContent}>
              {p2pmdViewMode !== 'edit'
                ? (
                  <View style={styles.p2pmdPencilIcon}>
                    <View style={styles.p2pmdPencilBody} />
                    <View style={styles.p2pmdPencilTip} />
                  </View>
                  )
                : (
                  <View style={styles.p2pmdEyeIcon}>
                    <View style={styles.p2pmdEyeIconDot} />
                  </View>
                  )}
              <Text style={styles.p2pmdPreviewButtonText}>
                {p2pmdViewMode === 'edit' ? t('Preview') : t('Edit')}
              </Text>
            </View>
          </Pressable>
          {/* The tabs, as on the toolbar. A note fills the screen, and the way
              to another tab was the menu's New tab and then the tab list. */}
          <Pressable
            accessibilityLabel={tp({ one: 'Open tabs, {count} open', other: 'Open tabs, {count} open' }, browserTabsState.tabs.length)}
            accessibilityRole='button'
            style={styles.p2pmdTabsButton}
            onPress={openBrowserTabList}
          >
            <View style={[styles.browserTabCountIcon, { borderColor: p2pmdHeaderIconColor }]}>
              <Text style={[styles.browserTabCountText, { color: p2pmdHeaderIconColor }]}>{browserTabsState.tabs.length}</Text>
            </View>
          </Pressable>
          <BrowserOverflowMenu
            bookmarkActionAvailable={false}
            bookmarksDisabled={!browserBookmarksReady}
            isBookmarked={false}
            isDark={browserIsDark}
            newTabDisabled={browserTabsState.tabs.length >= MAX_BROWSER_TABS}
            visible={browserMenuVisible}
            onClose={() => setBrowserMenuVisible(false)}
            onNewTab={onBrowserNewTab}
            onNewIncognitoTab={onBrowserNewIncognitoTab}
            onOpenBookmarks={onBrowserOpenBookmarks}
            onOpenDownloads={onBrowserOpenDownloads}
            onOpenHistory={onBrowserOpenHistory}
            onShow={() => setBrowserMenuVisible(true)}
            onOpenSettings={() => {
              setBrowserMenuVisible(false)
              setBrowserSettingsVisible(true)
            }}
          />
        </View>}

        {!isP2pmdHeaderHidden && <View style={[styles.p2pmdWorkspaceMeta, p2pmdTheme?.p2pmdWorkspaceMeta]}>
          <View style={styles.p2pmdRoomIdentity}>
            <View style={styles.p2pmdWorkspaceKeyRow}>
              <Text style={[styles.p2pmdWorkspaceKeyLabel, p2pmdTheme?.p2pmdWorkspaceKeyLabel]}>{t('Key')}</Text>
              <Text numberOfLines={1} ellipsizeMode='middle' style={[styles.p2pmdWorkspaceKey, p2pmdTheme?.p2pmdWorkspaceKey]}>
                {p2pmdRoom.key}
              </Text>
              {p2pmdSyncDisplay.kind === 'dot' && (
                <View accessible accessibilityLabel={t('Unsaved changes')} style={styles.p2pmdUnsavedDot} />
              )}
            </View>
            <View style={styles.p2pmdWorkspaceUrlRow}>
              <Text numberOfLines={1} ellipsizeMode='middle' style={[styles.p2pmdWorkspaceUrl, p2pmdTheme?.p2pmdWorkspaceUrl]}>
                {p2pmdRoom.localUrl}
              </Text>
              <Text style={[styles.p2pmdWorkspaceRole, styles.p2pmdWorkspaceRoleInline, p2pmdTheme?.p2pmdWorkspaceRole, p2pmdRoom.role === 'host' ? [styles.p2pmdWorkspaceRoleHost, p2pmdTheme?.p2pmdWorkspaceRoleHost] : null]}>
                {p2pmdRoom.role === 'host' ? t('host') : t('client')}
              </Text>
            </View>
            {p2pmdPublishUrl && (
              <Pressable
                accessibilityHint={t('Shows the published link to share or copy')}
                accessibilityRole='button'
                onPress={() => setP2pmdPublishSheet(p2pmdPublishedModeRef.current)}
                style={styles.p2pmdPublishedUrlRow}
              >
                <Text style={[styles.p2pmdPublishedUrlLabel, p2pmdTheme?.p2pmdPublishedUrlLabel]}>{t('Published')}</Text>
                <Text numberOfLines={1} ellipsizeMode='middle' style={[styles.p2pmdPublishedUrl, p2pmdTheme?.p2pmdPublishedUrl]}>
                  {p2pmdPublishUrl}
                </Text>
                <Text style={[styles.p2pmdPublishedUrlAction, p2pmdTheme?.p2pmdPublishedUrlAction]}>{t('Share')}</Text>
              </Pressable>
            )}
            {p2pmdSyncDisplay.kind === 'text' && (
              <Text numberOfLines={1} style={[styles.p2pmdWorkspaceSyncStatus, p2pmdTheme?.p2pmdWorkspaceSyncStatus]}>
                {p2pmdSyncDisplay.text}
              </Text>
            )}
          </View>
          <Pressable
            accessibilityLabel={t('Share note')}
            accessibilityRole='button'
            style={[styles.p2pmdMetaButton, p2pmdTheme?.p2pmdMetaButton, styles.p2pmdMetaIconButton]}
            onPress={onP2pmdSharePress}
            disabled={isBooting || isLoading}
          >
            <ShareIcon width={16} height={16} color={browserIsDark ? '#f1f2f7' : '#1f2a44'} />
          </Pressable>
          <Pressable
            style={[styles.p2pmdMetaButton, p2pmdTheme?.p2pmdMetaButton]}
            onPress={onP2pmdPublishToHyper}
            disabled={isBooting || isLoading || isP2pmdPublishing}
          >
            <Text style={[styles.p2pmdMetaButtonText, p2pmdTheme?.p2pmdMetaButtonText]}>{t('Publish')}</Text>
          </Pressable>
          <Pressable
            style={[styles.p2pmdMetaButton, p2pmdTheme?.p2pmdMetaButton, styles.p2pmdMetaButtonDanger, p2pmdTheme?.p2pmdMetaButtonDanger]}
            onPress={() => void onP2pmdRoomDisconnect()}
            disabled={isBooting || isLoading}
          >
            <Text style={[styles.p2pmdMetaButtonText, p2pmdTheme?.p2pmdMetaButtonText]}>{t('Leave')}</Text>
          </Pressable>
        </View>}
        {p2pmdHostAway && p2pmdRoom.role !== 'host' && !isP2pmdLandscapeSlides && (
          <View accessibilityLiveRegion='polite' style={[styles.p2pmdHostAway, p2pmdTheme?.p2pmdHostAway]}>
            <Text style={[styles.p2pmdHostAwayText, p2pmdTheme?.p2pmdHostAwayText]}>
              {t('The host is away. You can read the note, and editing comes back when they return.')}
            </Text>
          </View>
        )}
        <View style={styles.p2pmdWorkspaceEditor}>
          <WebView
            key={`${p2pmdEditorBaseUrl}:${p2pmdEditorHtml.length}:${p2pmdEditorMount}`}
            ref={p2pmdWebViewRef}
            source={{
              html: p2pmdEditorHtmlWithRoomBase,
              baseUrl: p2pmdEditorBaseUrl
            }}
            // Only the editor's own page loads here. A link in a note opens in
            // a browser tab, and nothing is handed to another app unasked.
            originWhitelist={['*']}
            onShouldStartLoadWithRequest={(request) => {
              const action = getP2pmdEditorRequestAction(request, p2pmdEditorBaseUrl)
              if (action === 'open') openBrowserUrlInNewTab(request.url)
              return action === 'load'
            }}
            onOpenWindow={(event) => {
              const { targetUrl } = event.nativeEvent
              if (getP2pmdEditorRequestAction({ url: targetUrl }, p2pmdEditorBaseUrl) === 'open') {
                openBrowserUrlInNewTab(targetUrl)
              }
            }}
            // The page cannot see the browser's own light/dark/system setting,
            // so it is told. Set before first paint so the editor never flashes
            // the wrong theme on the way in. The room's token goes in the same
            // way, so only this view has it.
            injectedJavaScriptBeforeContentLoaded={`${createServerTokenScript(p2pmdRoom.token)}\n${p2pmdThemeScript(browserIsDark)}\n${p2pmdAiScript(aiSettingOn)}`}
            allowsFullscreenVideo={true}
            // The slide styles lay out <video>, which WKWebView will not play
            // inline on iPhone without this.
            allowsInlineMediaPlayback={true}
            // Left unset, a swipe stops dead on iOS (see the browser WebView).
            decelerationRate={WEBVIEW_DECELERATION_RATE}
            cacheEnabled={false}
            textZoom={100}
            // iOS puts a bar of its own over the keyboard for a web page
            // (arrows and a check mark). It lay on top of the note's own
            // Markdown bar and of Generate in Local AI, so it is not shown:
            // the note's bar has the check mark that puts the keyboard away.
            hideKeyboardAccessoryView
            style={[styles.p2pmdWorkspaceWebView, p2pmdTheme?.p2pmdWorkspaceWebView]}
            onMessage={(event) => {
              if (!isP2pmdEditorMessage(event.nativeEvent.url, p2pmdEditorBaseUrl)) return
              onP2pmdWebViewMessage(event.nativeEvent.data)
            }}
            // iOS kills a backgrounded WKWebView's content process to reclaim
            // memory. The view comes back blank and stays blank, which is why an
            // open note looked empty after the phone had been locked and left
            // leaving and rejoining the room as the only way out. Reload instead;
            // the document lives in the room, not in the view.
            onContentProcessDidTerminate={() => {
              setStatus('Reloading the note after iOS reclaimed it')
              setP2pmdEditorMount((count) => count + 1)
            }}
            onRenderProcessGone={() => {
              setStatus('Reloading the note after the system reclaimed it')
              setP2pmdEditorMount((count) => count + 1)
            }}
            onError={(event) => {
              setStatus(`P2PMD WebView failed: ${event.nativeEvent.description}`)
            }}
            onLoad={() => {
              if (p2pmdRoom.role === 'client') {
                setStatus('P2PMD joined room page loaded')
              }
            }}
          />
          {(isBooting || isLoading) && (
            <View style={[styles.p2pmdWorkspaceLoader, p2pmdTheme?.p2pmdWorkspaceLoader]}>
              <AppLoading app='p2pmd' isDark={browserIsDark} />
            </View>
          )}
        </View>

        <PublishedLinkSheet
          isDark={browserIsDark}
          message={p2pmdPublishedVisibility === 'private'
            ? t('Only your linked devices can open it. It is encrypted, and loads straight from this phone, so keep PeerSky open while they open it.')
            : t('Share it with other peers! It loads straight from this phone, so keep PeerSky open while they open it.')}
          shareTitle={p2pmdPublishSheet === 'slides' ? t('Published P2PMD presentation') : t('Published P2PMD note')}
          title={p2pmdPublishedVisibility === 'private'
            ? (p2pmdPublishSheet === 'slides' ? t('Your private slides are ready') : t('Your private note is ready'))
            : (p2pmdPublishSheet === 'slides' ? t('Your slides are live') : t('Your note is live'))}
          url={p2pmdPublishUrl}
          visible={p2pmdPublishSheet !== null}
          onClose={() => setP2pmdPublishSheet(null)}
          onOpen={(url) => {
            setP2pmdPublishSheet(null)
            openBrowserUrlInNewTab(url)
          }}
        />
        <P2pmdShareSheet
          visible={p2pmdShareNote !== null}
          isDark={browserIsDark}
          slides={p2pmdShareNote?.slides === true}
          onClose={() => setP2pmdShareNote(null)}
          onDismissed={() => {
            const action = p2pmdShareSheetActionRef.current
            p2pmdShareSheetActionRef.current = null
            action?.()
          }}
          onShareInvite={() => afterP2pmdShareSheetCloses(() => { void onP2pmdShareRoom() })}
          onExportPdf={() => exportP2pmdNote('pdf')}
          onExportSlides={() => exportP2pmdNote('slides')}
        />
      </SafeAreaView>
    )
  }

  // The button after reload, as chosen in Settings, or none where it has
  // nothing to act on.
  const browserAddressBarAction = ((): AddressBarAction | null => {
    const pageAvailable = canUseReaderView(browserCurrentUrl)
    switch (browserPreferences.addressBarButton) {
      case 'share':
        return browserShareActionAvailable
          ? { id: 'share', label: t('Share page'), onPress: () => void onBrowserSharePage() }
          : null
      case 'bookmark':
        return browserBookmarkActionAvailable && browserBookmarksReady
          ? {
              id: 'bookmark',
              label: browserPageIsBookmarked ? t('Remove bookmark') : t('Bookmark page'),
              active: browserPageIsBookmarked,
              onPress: onBrowserToggleBookmark
            }
          : null
      case 'favourite': {
        const favourited = isBrowserPageFavourited(browserCurrentUrl)
        return browserBookmarkActionAvailable && browserFavouritesReady
          ? {
              id: 'favourite',
              label: favourited ? t('Remove favourite') : t('Add favourite'),
              active: favourited,
              onPress: onBrowserToggleFavourite
            }
          : null
      }
      case 'reader':
        return pageAvailable ? { id: 'reader', label: t('Reader view'), onPress: onBrowserReaderView } : null
      case 'send':
        return pageAvailable
          ? { id: 'send', label: t('Send to your devices'), onPress: () => void onBrowserSendToDevices() }
          : null
      case 'zoom':
        return browserShareActionAvailable
          ? { id: 'zoom', label: t('Zoom'), onPress: () => setBrowserZoomVisible(true) }
          : null
      case 'desktop':
        return browserShareActionAvailable
          ? {
              id: 'desktop',
              label: t('Desktop view'),
              active: activeBrowserDesktopView,
              onPress: onBrowserToggleDesktopView
            }
          : null
      case 'print':
        return canPrintBrowserUrl(browserCurrentUrl)
          ? { id: 'print', label: t('Print'), onPress: onBrowserPrintPage }
          : null
      case 'new-tab':
        return browserTabsState.tabs.length < MAX_BROWSER_TABS
          ? { id: 'new-tab', label: t('New tab'), onPress: onBrowserNewTab }
          : null
      default:
        return null
    }
  })()

  const browserToolbar = (
    <BrowserToolbar
      activeTabId={browserTabsState.activeTabId}
      address={browserAddress}
      addressBarAction={browserAddressBarAction}
      currentUrl={browserCurrentUrl}
      focusRequest={browserAddressFocusRequest}
      hidden={browserFullScreenActive}
      isDark={browserIsDark}
      isIncognito={browserTabsState.tabs.some((tab) => tab.id === browserTabsState.activeTabId && tab.incognito === true)}
      isLoading={browserIsLoading}
      loadProgress={browserLoadProgress}
      historySuggestions={getBrowserHistorySuggestions(browserAddress)}
      navigationKey={`${browserTabsState.activeTabId}:${browserHistoryIndex}`}
      pageActionAvailable={browserPageActionAvailable}
      palette={browserChrome}
      position={browserPreferences.addressBarPosition}
      searchEngine={browserPreferences.searchEngine}
      searchEngines={getOneOffSearchEngines(browserPreferences.searchEngine, browserPreferences.customSearchUrl)}
      searchSuggestionsEnabled={browserPreferences.searchSuggestionsEnabled}
      showFullAddress={browserPreferences.showFullAddress}
      onAddressChange={(value) => {
        browserUserInteractedRef.current = true
        setBrowserAddress(value)
      }}
      onCloseMenu={() => setBrowserMenuVisible(false)}
      onOpenSiteInfo={() => setSiteInfoVisible(true)}
      onReload={onBrowserReload}
      onSearch={(text, searchEngine) => {
        const targetUrl = getSearchUrl(
          searchEngine || browserPreferences.searchEngine,
          text,
          browserPreferences.customSearchUrl
        )
        setBrowserAddress(targetUrl)
        void loadBrowserUrl(targetUrl)
      }}
      onSubmit={() => void onBrowserSubmit()}
      onSuggestionPress={(targetUrl) => {
        setBrowserAddress(targetUrl)
        void loadBrowserUrl(targetUrl)
      }}
    />
  )
  const browserNavBar = (
    <BrowserNavBar
      bookmarkActionAvailable={browserBookmarkActionAvailable}
      bookmarksDisabled={!browserBookmarksReady}
      favouritesDisabled={!browserFavouritesReady}
      isFavourited={isBrowserPageFavourited(browserCurrentUrl)}
      // The same back as the Android button and the edge swipe. Wired to page
      // history alone, the arrow left an open chat for the page behind it.
      canGoBack={browserBackAvailable}
      canGoForward={canBrowserGoForward}
      desktopView={activeBrowserDesktopView}
      fullScreenAvailable={browserFullScreenAvailable}
      isBookmarked={browserPageIsBookmarked}
      isDark={browserIsDark}
      isHome={browserSource.kind === 'home'}
      menuVisible={browserMenuVisible}
      // Both systems print from a URL the printer fetches itself, so there is
      // nothing to offer on a hyper:// page or one of our own screens.
      printActionAvailable={canPrintBrowserUrl(browserCurrentUrl)}
      readerActionAvailable={canUseReaderView(browserCurrentUrl)}
      homeScreenActionAvailable={
        Platform.OS === 'android' &&
        canUseReaderView(browserCurrentUrl) &&
        !browserTabsState.tabs.some((tab) => tab.id === browserTabsState.activeTabId && tab.incognito === true)
      }
      newTabDisabled={browserTabsState.tabs.length >= MAX_BROWSER_TABS}
      palette={browserChrome}
      shareActionAvailable={browserShareActionAvailable}
      // The address bar's own top edge is the seam when it sits directly
      // above, so the navigation bar does not draw a second one.
      showTopBorder={browserPreferences.addressBarPosition === 'top'}
      tabCount={browserTabsState.tabs.length}
      toolbarButton={browserPreferences.toolbarButton}
      onBack={goBrowserBack}
      onBurnTabs={onBrowserBurnTabs}
      onCloseMenu={() => setBrowserMenuVisible(false)}
      onEnterFullScreen={enterBrowserFullScreen}
      onForward={goBrowserForward}
      onGoHome={() => {
        browserUserInteractedRef.current = true
        cancelPendingBrowserLoad()
        openBrowserHome()
      }}
      onNewTab={onBrowserNewTab}
      onNewIncognitoTab={onBrowserNewIncognitoTab}
      onOpenBookmarks={onBrowserOpenBookmarks}
      onOpenDownloads={onBrowserOpenDownloads}
      onOpenHistory={onBrowserOpenHistory}
      onOpenMenu={() => setBrowserMenuVisible(true)}
      onOpenNearby={() => {
        setBrowserSettingsInitialPage('lan-discovery')
        setBrowserSettingsCloseOnBack(true)
        setBrowserSettingsVisible(true)
      }}
      onOpenSettings={() => {
        setBrowserMenuVisible(false)
        setBrowserSettingsCloseOnBack(false)
        setBrowserSettingsVisible(true)
      }}
      onOpenTabs={openBrowserTabList}
      onOpenZoom={() => setBrowserZoomVisible(true)}
      onPrintPage={onBrowserPrintPage}
      onReaderView={onBrowserReaderView}
      onSendToDevices={() => void onBrowserSendToDevices()}
      onAddToHomeScreen={() => void onBrowserAddToHomeScreen()}
      onSharePage={() => void onBrowserSharePage()}
      onToggleBookmark={onBrowserToggleBookmark}
      onToggleDesktopView={onBrowserToggleDesktopView}
      onToggleFavourite={onBrowserToggleFavourite}
    />
  )
  const runtimeInputTheme = {
    backgroundColor: browserChrome.address,
    borderColor: browserChrome.border,
    color: browserChrome.text
  }
  const browserTabManagerNow = Date.now()
  const browserTabManagerItems = browserTabsState.tabs.map((tab) => {
    const entry = tab.history[tab.historyIndex]
    const storedPreview = browserTabPreviews.get(tab.id)
    const preview = storedPreview && entry &&
      isBrowserTabPreviewForPage(storedPreview.pageKey, entry.url)
      ? storedPreview
      : null

    return {
      favicon: browserFaviconsRef.current.get(tab.id) || (
        entry?.source.kind === 'app'
          ? getRuntimeAppIconSource(entry.source.app)
          : entry?.source.kind === 'viewer'
          ? getRuntimeAppIconSource('hyper')
          : entry?.source.kind === 'home'
            ? BROWSER_HOME_ICON
            : null
      ),
      id: tab.id,
      isActive: tab.id === browserTabsState.activeTabId,
      isInactive: isInactiveBrowserTab(tab, browserTabsState.activeTabId, browserTabManagerNow),
      label: tab.incognito ? t('Incognito · {title}', { title: getBrowserTabLabel(tab) }) : getBrowserTabLabel(tab),
      preview
    }
  })

  const browserToolbarColor = browserIsDark ? browserChrome.surface : browserChrome.shell
  const browserIsPortrait = browserWindowHeight >= browserWindowWidth
  const browserTopInsetColor = browserIsPortrait && browserPreferences.addressBarPosition === 'top'
    ? browserToolbarColor
    : browserChrome.shell
  // The navigation bar is the last thing on screen now, whatever is above it,
  // so the strip under the home indicator is always its colour. Nothing else
  // can reach the bottom edge any more.
  const browserBottomInsetColor = browserToolbarColor

  // Shown once, before anything else, on a phone that has never opened PeerSky.
  // Not a tour: one screen, four things, one button.
  if (!browserSessionReady) {
    return <StartupScreen isDark={browserIsDark} />
  }

  if (showWelcome) {
    return (
      <WelcomeScreen
        isDark={browserIsDark}
        onDone={() => {
          markWelcomeSeen(getWelcomeFile())
          setShowWelcome(false)
        }}
      />
    )
  }

  const browser = (
    // No left or right safe-area edge on purpose. Insetting the whole shell
    // left the toolbar stopping short of both screen edges in landscape, with
    // the page colour showing beside it. The chrome fills the screen and keeps
    // its own contents clear of the notch instead.
    <View
      accessibilityElementsHidden={browserOverlay !== null}
      importantForAccessibility={browserOverlay ? 'no-hide-descendants' : 'auto'}
      style={[styles.browserShell, { backgroundColor: browserChrome.shell }]}
    >
        <StatusBar
          backgroundColor={browserTopInsetColor}
          barStyle={browserStatusBarStyle}
          hidden={browserFullScreenActive}
        />
        {!browserFullScreenActive && (
          <SafeAreaView
            edges={['top']}
            style={[styles.browserSystemInset, { backgroundColor: browserTopInsetColor }]}
          />
        )}
        <KeyboardAvoidingView
          behavior='padding'
          enabled={
            // Android reports a keyboard that has gone away a little above the
            // bottom, so the padding stayed: a band of page colour under the
            // navigation bar until the next keyboard. Off while there is none.
            (Platform.OS === 'ios' || isKeyboardVisible) &&
            (
              browserPreferences.addressBarPosition === 'bottom' ||
              (browserSource.kind === 'app' && (activeTab === 'peerchat' || activeTab === 'ai'))
            )
          }
          style={styles.browserShellContent}
        >
        {browserPreferences.addressBarPosition === 'top' && browserToolbar}

        <BrowserTabsScreen
          isDark={browserIsDark}
          items={browserTabManagerItems}
          newTabDisabled={browserTabsState.tabs.length >= MAX_BROWSER_TABS}
          palette={browserChrome}
          recentlyClosed={recentlyClosedTabs}
          viewMode={browserTabsState.viewMode}
          visible={browserTabsVisible}
          onBurnTabs={onBrowserBurnTabs}
          onClearRecentlyClosed={() => updateRecentlyClosedTabs([])}
          onCloseAllTabs={onBrowserCloseAllTabs}
          onClose={() => setBrowserTabsVisible(false)}
          onCloseTab={onBrowserTabsScreenCloseTab}
          onCloseTabs={onBrowserTabsScreenCloseTabs}
          onCopyTabLinks={onBrowserCopyTabLinks}
          onNewTab={onBrowserNewTab}
          onPreviewError={clearBrowserTabPreview}
          onReopenClosedTab={onBrowserReopenClosedTab}
          onReopenClosedTabs={onBrowserReopenClosedTabs}
          onMoveTab={onBrowserMoveTab}
          onShareTabLinks={onBrowserShareTabLinks}
          onSwitchTab={onBrowserSwitchTab}
          onToggleView={onBrowserToggleTabView}
        />

        <View
          {...browserBackGesture.panHandlers}
          style={[
            styles.browserContent,
            {
              backgroundColor: browserChrome.shell,
              // The chrome around this reaches the screen edges; the page does
              // not, so nothing lands under the notch in landscape.
              paddingLeft: browserInsets.left,
              paddingRight: browserInsets.right
            }
          ]}
          onTouchStart={onBrowserContentTouchStart}
          onTouchEnd={onBrowserContentTouchEnd}
        >
        {browserHomeMounted && (
          // Kept once drawn and hidden while anything else is open. Built
          // again on every return, the wallpaper and the icons flashed in.
          <View
            ref={onboardingTargets.ref('home-area')}
            accessibilityElementsHidden={browserSource.kind !== 'home'}
            collapsable={false}
            importantForAccessibility={browserSource.kind === 'home' ? 'auto' : 'no-hide-descendants'}
            pointerEvents={browserSource.kind === 'home' ? 'auto' : 'none'}
            style={[styles.browserHomeLayer, browserSource.kind === 'home' ? null : styles.browserHomeLayerHidden]}
          >
            <BrowserHomeBackground isDark={browserIsDark} keyboardVisible={isKeyboardVisible}>
              <ScrollView
                style={styles.browserContentPage}
                contentContainerStyle={[
                  styles.browserHome,
                  // The layer reaches the glass, so the shortcuts step in
                  // themselves to clear the notch in landscape.
                  {
                    paddingLeft: BROWSER_HOME_PADDING + browserInsets.left,
                    paddingRight: BROWSER_HOME_PADDING + browserInsets.right
                  }
                ]}
                keyboardDismissMode='on-drag'
                // The AI bar's send button, a shortcut or a favourite works
                // on the first tap with the keyboard up. That tap only put the
                // keyboard away, so asking took two. A tap on nothing still
                // puts it away.
                keyboardShouldPersistTaps='handled'
              >
                <View ref={onboardingTargets.ref('apps')} collapsable={false} style={styles.browserShortcutGrid}>
                  {homeShortcuts.map((app, index) => (
                    <Pressable
                      key={app.id}
                      style={styles.browserShortcut}
                      onPress={() => openFromHome(app.url)}
                    >
                      <View
                        ref={onboardingTargets.ref(`apps.${index}`, 'icon')}
                        collapsable={false}
                        style={styles.browserShortcutIconFrame}
                      >
                        <View style={[
                          styles.browserShortcutIcon,
                          app.iconSource ? null : getRuntimeAppIconStyle(app.id)
                        ]}>
                          {app.iconSource
                            ? <Image source={app.iconSource} style={styles.browserShortcutIconImage} />
                            : <Text style={styles.browserShortcutIconText}>{app.icon}</Text>}
                        </View>
                        {app.id === 'peerchat' && peerChatNotifications.unreadTotal > 0 && (
                          <View style={styles.browserShortcutBadge}>
                            <Text style={styles.browserShortcutBadgeText}>
                              {peerChatNotifications.unreadTotal > 99 ? '99+' : peerChatNotifications.unreadTotal}
                            </Text>
                          </View>
                        )}
                        {app.id === 'hyper' && hyperdriveNewCount > 0 && (
                          <View style={styles.browserShortcutBadge}>
                            <Text style={styles.browserShortcutBadgeText}>
                              {hyperdriveNewCount > 99 ? '99+' : hyperdriveNewCount}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text
                        ref={onboardingTargets.ref(`apps.${index}`, 'title')}
                        numberOfLines={2}
                        style={[
                          styles.browserShortcutTitle,
                          // The labels carry their own contrast now, so the
                          // wallpaper does not have to be washed out to hold
                          // them.
                          browserIsDark ? styles.browserShortcutTitleOnDark : styles.browserShortcutTitleOnLight,
                          { color: browserChrome.text, fontSize: browserShortcutTitleFontSize }
                        ]}
                      >
                        {app.title}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {aiSettingOn && (
                  <AIHomeSearch
                    palette={browserChrome}
                    isDark={browserIsDark}
                    onAsk={askAIFromHome}
                    onOpenChat={openAIFromHome}
                    onFocusChange={setHomeSearchFocused}
                  />
                )}
                <BrowserFavourites
                  favourites={browserFavourites}
                  palette={browserChrome}
                  titleStyle={browserIsDark ? styles.browserShortcutTitleOnDark : styles.browserShortcutTitleOnLight}
                  onOpen={openFromHome}
                  onRemove={onBrowserRemoveFavourite}
                />
              </ScrollView>
            </BrowserHomeBackground>
          </View>
        )}

        {browserSource.kind === 'p2p'
          ? (
            <P2pSitesPage
              history={browserVisitHistory}
              palette={browserChrome}
              onOpen={(targetUrl) => void loadBrowserUrl(targetUrl)}
            />
            )
          : browserSource.kind === 'home'
          ? null
          : browserSource.kind === 'viewer'
          ? (
            <DriveViewerScreen
              key={`${browserTabsState.activeTabId}:${browserWebViewGenerations[browserTabsState.activeTabId] || 0}`}
              url={browserCurrentUrl}
              server={driveViewerServer}
              error={driveViewerError}
              isDark={browserIsDark}
              incognito={browserTabsState.tabs.some((tab) => tab.id === browserTabsState.activeTabId && tab.incognito === true)}
              epoch={browserPreferences.hyperdriveViewerEpoch}
              backgroundColor={browserChrome.surface}
              textColor={browserChrome.text}
              onEnsureServer={() => void ensureDriveViewerServer()}
              onRoute={onDriveViewerRoute}
              onDownload={(hyperUrl, name) => void onDriveViewerDownload(hyperUrl, name)}
              // A file, a site or a link from a README, in a tab of its own:
              // nothing from a drive renders inside the viewer.
              onOpen={onBrowserMediaOpenInNewTab}
              onCopy={(text) => Clipboard.setString(text)}
              onShare={(targetUrl, name) => void onBrowserMediaShare(targetUrl, name)}
              onHistoryChange={(history) => setDriveViewerHistory((current) => (
                current.canGoBack === history.canGoBack && current.canGoForward === history.canGoForward ? current : history
              ))}
              registerNavigation={registerDriveViewerNavigation}
            />
            )
          : browserSource.kind === 'app'
            ? activeTab === 'hyper' && showHyperdriveWelcome
              ? (
                <AppWelcome
                  content={HYPERDRIVE_WELCOME}
                  isDark={browserIsDark}
                  backgroundColor={hyperdrivePageColor}
                  onDone={() => {
                    markWelcomeSeen(getAppWelcomeFile('hyperdrive'))
                    setShowHyperdriveWelcome(false)
                  }}
                />
                )
              : activeTab === 'hyper'
              ? (
                <HyperdriveScreen
                  deviceSyncRevision={deviceSyncRevision}
                  offlineNetworkAllowed={hyperOfflineNetworkAllowed}
                  isDark={browserIsDark}
                  onCallRpc={(command, data = {}) => callRpc(command, data)}
                  onOpenItem={(item) => void openHyperdriveItem(item)}
                  onOpenLinkDevice={() => {
                    setBrowserSettingsInitialPage('link-device')
                    setBrowserSettingsCloseOnBack(true)
                    setBrowserSettingsVisible(true)
                  }}
                  onOpenUrl={(targetUrl) => void loadBrowserUrl(targetUrl)}
                  onStatus={setStatus}
                />
                )
              : activeTab === 'peerchat'
              ? (
                <PeerChatScreen
                  isDark={browserIsDark}
                  notificationPreferencesReady={peerChatNotifications.isReady}
                  notificationsEnabled={peerChatNotifications.notificationsEnabled}
                  onCallRpc={(command, data = {}) => callRpc(command, data) as Promise<PeerChatResponse>}
                  onNotificationsEnabledChange={peerChatNotifications.setNotificationsEnabled}
                  onOpenLocalFile={openBrowserLocalFile}
                  onRequestedRoomHandled={() => setRequestedPeerChatRoomKey(null)}
                  onRoomOpenChange={setPeerChatRoomOpen}
                  registerGoBack={(handler) => { peerChatGoBackRef.current = handler }}
                  onOpenUrl={(targetUrl) => openBrowserUrlInNewTab(targetUrl)}
                  onSoundsEnabledChange={peerChatNotifications.setSoundsEnabled}
                  onStatus={setStatus}
                  requestedRoomKey={requestedPeerChatRoomKey}
                  requestedPeerId={requestedPeerChatPeerId}
                  onRequestedPeerHandled={() => setRequestedPeerChatPeerId(null)}
                  soundsEnabled={peerChatNotifications.soundsEnabled}
                  tabId={browserTabsState.activeTabId}
                  onRoomTitleChange={showPeerChatRoomTitle}
                  sharedFiles={peerChatShare}
                  onSharedFilesTaken={takePeerChatShare}
                />
                )
              : activeTab === 'ai' && showAiWelcome && aiSettingOn
              ? (
                <AppWelcome
                  content={AI_WELCOME}
                  isDark={browserIsDark}
                  backgroundColor={browserIsDark ? '#18181b' : '#f5f8ff'}
                  onDone={() => {
                    markWelcomeSeen(getAppWelcomeFile('ai'))
                    setShowAiWelcome(false)
                    // Straight on to Settings > AI, to get a model or join
                    // the mesh, unless that is done already.
                    if (!isAISettingOn()) {
                      setBrowserSettingsInitialPage('ai')
                      setBrowserSettingsCloseOnBack(true)
                      setBrowserSettingsVisible(true)
                    }
                  }}
                />
                )
              : activeTab === 'ai'
              ? (
                <AIChatScreen
                  // One conversation per tab, kept in memory (ai/ai-chat.mjs).
                  key={browserTabsState.activeTabId}
                  isDark={browserIsDark}
                  revision={aiRevision}
                  onCallRpc={(command, data = {}) => callRpc(command, data)}
                  onOpenSettings={() => {
                    setBrowserSettingsInitialPage('ai')
                    setBrowserSettingsCloseOnBack(true)
                    setBrowserSettingsVisible(true)
                  }}
                  onOpenUrl={(targetUrl) => openBrowserUrlInNewTab(targetUrl)}
                  focusRequest={aiFocusRequest}
                  pendingQuestion={aiPendingQuestion}
                  onPendingQuestionHandled={(id) => setAiPendingQuestion((current) => current?.id === id ? null : current)}
                  onAgentNotes={takeAgentNotes}
                  tabId={browserTabsState.activeTabId}
                  reloadRequest={aiReloadRequest}
                  onTitleChange={(title) => showAppTabTitle('ai', title)}
                />
                )
              : activeTab === 'peertunes'
                // PeerTunes lives in the persistent layer below so music keeps
                // playing when the user switches tabs. Nothing to draw here.
                ? null
                : activeTab === 'p2pmd' && showP2pmdWelcome
                  ? (
                    <AppWelcome
                      content={P2PMD_WELCOME}
                      isDark={browserIsDark}
                      backgroundColor={p2pmdPageColor}
                      onDone={() => {
                        markWelcomeSeen(getAppWelcomeFile('p2pmd'))
                        setShowP2pmdWelcome(false)
                      }}
                    />
                    )
                  : (
              <ScrollView
                style={[
                  styles.browserContentPage,
                  // P2PMD paints its own page, so it gets that colour rather
                  // than the browser surface. Skipping it entirely left the
                  // scroll view transparent and the shell showed through as a
                  // dark frame around the light content.
                  { backgroundColor: activeTab === 'p2pmd' ? p2pmdPageColor : browserChrome.surface }
                ]}
                contentContainerStyle={[
                  styles.content,
                  activeTab === 'p2pmd' ? [styles.p2pmdAppContent, p2pmdTheme?.p2pmdAppContent] : null
                ]}
                keyboardDismissMode='on-drag'
                // A button under a field, as Join under a note key, works on
                // the first tap with the keyboard up.
                keyboardShouldPersistTaps='handled'
              >
                {activeTab !== 'p2pmd' && (
                  <View style={styles.runtimeHeader}>
                    <Text style={[styles.title, { color: browserChrome.text }]}>
                      {getRuntimeAppTitle(activeTab)}
                    </Text>
                  </View>
                )}
                {shouldShowRuntimeStatus && (
                  <Text style={[styles.status, { color: browserChrome.text }]}>{status}</Text>
                )}

                {activeTab === 'holesail' && (
                  <View style={[styles.section, { borderColor: browserChrome.border }]}>
                    <Text style={[styles.sectionTitle, { color: browserChrome.text }]}>Holesail Runtime Check</Text>
                    <TextInput
                      style={[styles.input, runtimeInputTheme]}
                      autoCapitalize='none'
                      autoCorrect={false}
                      keyboardType='numeric'
                      value={hsLivePort}
                      onChangeText={setHsLivePort}
                      placeholder='Live port (for --live)'
                      placeholderTextColor={browserChrome.mutedText}
                    />
                    <TextInput
                      style={[styles.input, runtimeInputTheme]}
                      autoCapitalize='none'
                      autoCorrect={false}
                      value={hsLiveHost}
                      onChangeText={setHsLiveHost}
                      placeholder='Live host (default 127.0.0.1)'
                      placeholderTextColor={browserChrome.mutedText}
                    />
                    <TextInput
                      style={[styles.input, runtimeInputTheme]}
                      autoCapitalize='none'
                      autoCorrect={false}
                      value={hsConnector}
                      onChangeText={setHsConnector}
                      placeholder='Optional custom connection string'
                      placeholderTextColor={browserChrome.mutedText}
                    />
                    <View style={styles.buttons}>
                      <Button
                        title='Start Live'
                        onPress={() => void onHolesailStartLive()}
                        disabled={isBooting || isLoading}
                      />
                      <Button
                        title='Status'
                        onPress={() => void onHolesailStatus()}
                        disabled={isBooting || isLoading}
                      />
                    </View>

                    <TextInput
                      style={[styles.input, runtimeInputTheme]}
                      autoCapitalize='none'
                      autoCorrect={false}
                      value={hsConnectKey}
                      onChangeText={setHsConnectKey}
                      placeholder='hs://... connection key'
                      placeholderTextColor={browserChrome.mutedText}
                    />
                    <TextInput
                      style={[styles.input, runtimeInputTheme]}
                      autoCapitalize='none'
                      autoCorrect={false}
                      keyboardType='numeric'
                      value={hsConnectPort}
                      onChangeText={setHsConnectPort}
                      placeholder='Client bind port (default 8989)'
                      placeholderTextColor={browserChrome.mutedText}
                    />
                    <TextInput
                      style={[styles.input, runtimeInputTheme]}
                      autoCapitalize='none'
                      autoCorrect={false}
                      value={hsConnectHost}
                      onChangeText={setHsConnectHost}
                      placeholder='Client bind host (default 127.0.0.1)'
                      placeholderTextColor={browserChrome.mutedText}
                    />
                    <View style={styles.buttons}>
                      <Button
                        title='Connect'
                        onPress={() => void onHolesailConnect()}
                        disabled={isBooting || isLoading}
                      />
                      <Button
                        title='Stop'
                        onPress={() => void onHolesailStop()}
                        disabled={isBooting || isLoading}
                      />
                    </View>
                  </View>
                )}
                {activeTab === 'p2pmd' && (
                  <View style={[styles.p2pmdSection, p2pmdTheme?.p2pmdSection]}>
                    <View style={styles.p2pmdHeader}>
                      <View style={styles.p2pmdHeaderCopy}>
                        <Text style={[styles.sectionTitle, p2pmdTheme?.sectionTitle, styles.p2pmdTitle, p2pmdTheme?.p2pmdTitle]}>P2PMD</Text>
                        <Text style={[styles.helperText, p2pmdTheme?.helperText]}>
                          {t('A real-time peer-to-peer Markdown editor for writing notes and collaboration.')}
                        </Text>
                      </View>
                    </View>
                    {!p2pmdPeerDisplayName || isEditingP2pmdName
                      ? (
                        <View style={styles.p2pmdSetupBlock}>
                          <Text style={[styles.emptyRoomTitle, p2pmdTheme?.emptyRoomTitle]}>
                            {p2pmdPeerDisplayName ? t('Change your name') : t('Choose a name to get started')}
                          </Text>
                          <Text style={[styles.helperText, p2pmdTheme?.helperText]}>
                            {t('People in a note see it next to your edits. Keep this fun one, shuffle for another, or type your own.')}
                          </Text>
                          <View style={styles.p2pmdNameRow}>
                            <TextInput
                              accessibilityLabel={t('Your name')}
                              autoCorrect={false}
                              maxLength={32}
                              placeholder={t('Your name')}
                              placeholderTextColor='#6f7484'
                              returnKeyType='done'
                              style={[styles.input, styles.p2pmdInput, styles.p2pmdNameInput, p2pmdTheme?.p2pmdInput]}
                              value={p2pmdNameDraft}
                              onChangeText={(value) => {
                                setP2pmdNameDraft(value)
                                if (p2pmdSetupError) setP2pmdSetupError(null)
                              }}
                              onSubmitEditing={onP2pmdNameSave}
                            />
                            <Pressable
                              accessibilityLabel={t('Suggest another name')}
                              accessibilityRole='button'
                              onPress={() => {
                                tapFeedback()
                                setP2pmdNameDraft(createFunPeerName())
                              }}
                              style={({ pressed }) => [
                                styles.p2pmdJoinTool,
                                styles.p2pmdNameShuffle,
                                p2pmdTheme?.p2pmdJoinTool,
                                pressed ? [styles.p2pmdRecentRoomPressed, p2pmdTheme?.p2pmdRecentRoomPressed] : null
                              ]}
                            >
                              <Text style={[styles.p2pmdTextActionText, p2pmdTheme?.p2pmdTextActionText]}>{t('Shuffle')}</Text>
                            </Pressable>
                          </View>
                          {p2pmdSetupError && (
                            <Text selectable={true} style={[styles.p2pmdSetupError, p2pmdTheme?.p2pmdSetupError]}>
                              {p2pmdSetupError}
                            </Text>
                          )}
                          <View style={styles.p2pmdActionRow}>
                            <Pressable
                              accessibilityRole='button'
                              disabled={!p2pmdNameDraft.trim()}
                              onPress={onP2pmdNameSave}
                              style={[styles.p2pmdPrimaryAction, !p2pmdNameDraft.trim() ? styles.p2pmdActionDisabled : null]}
                            >
                              <Text style={styles.p2pmdPrimaryActionText}>
                                {p2pmdPeerDisplayName ? t('Save') : t('Get Started')}
                              </Text>
                            </Pressable>
                            {p2pmdPeerDisplayName && (
                              <Pressable
                                accessibilityRole='button'
                                onPress={() => {
                                  setP2pmdNameDraft(p2pmdPeerDisplayName)
                                  setIsEditingP2pmdName(false)
                                  setP2pmdSetupError(null)
                                }}
                                style={[styles.p2pmdTextAction, p2pmdTheme?.p2pmdTextAction]}
                              >
                                <Text style={[styles.p2pmdTextActionText, p2pmdTheme?.p2pmdTextActionText]}>{t('Cancel')}</Text>
                              </Pressable>
                            )}
                          </View>
                        </View>
                        )
                      : (
                        <>
                      {!p2pmdRoom && (
                        <View style={styles.p2pmdSetupBlock}>
                          <Text style={[styles.emptyRoomTitle, p2pmdTheme?.emptyRoomTitle]}>{t('Start a collaborative note')}</Text>
                          <Text style={[styles.helperText, p2pmdTheme?.helperText]}>
                            {t('Create a note to host from this phone, or paste an hs:// key to join a note hosted elsewhere.')}
                          </Text>
                          <View style={styles.p2pmdActionRow}>
                            <Pressable
                              style={[styles.p2pmdPrimaryAction, styles.p2pmdCreateAction, isBooting || isLoading ? styles.p2pmdActionDisabled : null]}
                              onPress={() => setP2pmdNewNoteVisible(true)}
                              disabled={isBooting || isLoading}
                            >
                              <PencilSquareIcon width={18} height={18} color='#ffffff' />
                              <Text style={styles.p2pmdPrimaryActionText}>{t('Create Note')}</Text>
                            </Pressable>
                          </View>
                          <P2pmdNewNoteSheet
                            visible={p2pmdNewNoteVisible}
                            isDark={browserIsDark}
                            onClose={() => setP2pmdNewNoteVisible(false)}
                            onCreate={(isPrivate) => {
                              setP2pmdNewNoteVisible(false)
                              void onP2pmdRoomCreate(null, { secure: isPrivate })
                            }}
                          />
                          <View style={styles.p2pmdNameSummary}>
                            <Text numberOfLines={1} style={[styles.helperText, p2pmdTheme?.helperText, styles.p2pmdNameSummaryText]}>
                              {p2pmdNameBefore}<Text style={styles.p2pmdNameSummaryName}>{p2pmdPeerDisplayName}</Text>{p2pmdNameAfter}
                            </Text>
                            <Pressable
                              accessibilityLabel={t('Change your name')}
                              accessibilityRole='button'
                              hitSlop={8}
                              onPress={() => {
                                setP2pmdNameDraft(p2pmdPeerDisplayName || createFunPeerName())
                                setIsEditingP2pmdName(true)
                              }}
                            >
                              <Text style={[styles.p2pmdTextActionText, p2pmdTheme?.p2pmdTextActionText]}>{t('Change')}</Text>
                            </Pressable>
                          </View>
                        </View>
                      )}

                      <View style={styles.p2pmdDividerRow}>
                        <View style={[styles.p2pmdDividerLine, p2pmdTheme?.p2pmdDividerLine]} />
                        <Text style={[styles.p2pmdDividerText, p2pmdTheme?.p2pmdDividerText]}>{t('or join')}</Text>
                        <View style={[styles.p2pmdDividerLine, p2pmdTheme?.p2pmdDividerLine]} />
                      </View>

                      <View style={styles.p2pmdSetupBlock}>
                        <Text style={[styles.fieldLabel, p2pmdTheme?.fieldLabel]}>{t('Join existing note')}</Text>
                        <TextInput
                          style={[styles.input, styles.p2pmdInput, p2pmdTheme?.p2pmdInput]}
                          autoCapitalize='none'
                          autoCorrect={false}
                          value={p2pmdJoinKey}
                          onChangeText={(value) => {
                            setP2pmdJoinKey(value)
                            if (p2pmdSetupError) setP2pmdSetupError(null)
                          }}
                          placeholderTextColor='#6f7484'
                          placeholder={t('hs://... note key')}
                        />
                        <View style={styles.p2pmdJoinTools}>
                          <Pressable
                            accessibilityRole='button'
                            disabled={isBooting || isLoading}
                            onPress={() => void onP2pmdPasteRoomKey()}
                            style={({ pressed }) => [
                              styles.p2pmdJoinTool,
                              p2pmdTheme?.p2pmdJoinTool,
                              pressed ? [styles.p2pmdRecentRoomPressed, p2pmdTheme?.p2pmdRecentRoomPressed] : null,
                              isBooting || isLoading ? styles.p2pmdActionDisabled : null
                            ]}
                          >
                            <Text style={[styles.p2pmdTextActionText, p2pmdTheme?.p2pmdTextActionText]}>{t('Paste')}</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole='button'
                            disabled={isBooting || isLoading}
                            onPress={() => void onP2pmdOpenScanner()}
                            style={({ pressed }) => [
                              styles.p2pmdJoinTool,
                              p2pmdTheme?.p2pmdJoinTool,
                              pressed ? [styles.p2pmdRecentRoomPressed, p2pmdTheme?.p2pmdRecentRoomPressed] : null,
                              isBooting || isLoading ? styles.p2pmdActionDisabled : null
                            ]}
                          >
                            <Text style={[styles.p2pmdTextActionText, p2pmdTheme?.p2pmdTextActionText]}>{t('Scan QR')}</Text>
                          </Pressable>
                        </View>
                        {p2pmdSetupError && (
                          <Text selectable={true} style={[styles.p2pmdSetupError, p2pmdTheme?.p2pmdSetupError]}>
                            {p2pmdSetupError}
                          </Text>
                        )}
                        <Pressable
                          style={[
                            styles.p2pmdJoinAction,
                            p2pmdTheme?.p2pmdJoinAction,
                            isBooting || isLoading || !p2pmdJoinKey.trim() ? styles.p2pmdActionDisabled : null
                          ]}
                          onPress={() => void onP2pmdRoomJoin()}
                          disabled={isBooting || isLoading || !p2pmdJoinKey.trim()}
                        >
                          <Text style={[styles.p2pmdJoinActionText, p2pmdTheme?.p2pmdJoinActionText]}>{isP2pmdJoining ? t('Looking for the host...') : t('Join Note')}</Text>
                        </Pressable>
                      </View>

                      {p2pmdRoomHistory.length > 0 && (
                        <View style={styles.p2pmdRecentRooms}>
                          <Text style={[styles.fieldLabel, p2pmdTheme?.fieldLabel]}>{t('Recent notes')}</Text>
                          {p2pmdRoomHistory.length > P2PMD_RECENT_SEARCH_AFTER && (
                            <TextInput
                              accessibilityLabel={t('Search recent notes')}
                              autoCapitalize='none'
                              autoCorrect={false}
                              clearButtonMode='while-editing'
                              onChangeText={(text) => {
                                // A new search starts on its first page.
                                setP2pmdRecentQuery(text)
                                setP2pmdRecentPage(1)
                              }}
                              placeholder={t('Search notes')}
                              placeholderTextColor='#6f7484'
                              returnKeyType='search'
                              style={[styles.input, styles.p2pmdInput, p2pmdTheme?.p2pmdInput]}
                              value={p2pmdRecentQuery}
                            />
                          )}
                          {p2pmdRecentShown.length === 0 && (
                            <Text style={[styles.helperText, p2pmdTheme?.helperText]}>{t('No notes by that name.')}</Text>
                          )}
                          {p2pmdRecentView.rooms.map((room) => {
                            const isPrivate = isPrivateP2pmdNoteKey(room.key)
                            const PrivacyIcon = isPrivate ? ShieldLockIcon : GlobeIcon
                            const roomName = room.label || formatP2pmdRoomHistoryKey(room.key)
                            return (
                            <Pressable
                              key={room.key}
                              accessibilityLabel={isPrivate ? t('Reopen private P2PMD note {name}', { name: roomName }) : t('Reopen public P2PMD note {name}', { name: roomName })}
                              accessibilityRole='button'
                              disabled={isBooting || isLoading}
                              accessibilityHint={t('Press and hold to remove this note from the list')}
                              onLongPress={() => {
                                tapFeedback()
                                confirmForgetP2pmdRoom(room)
                              }}
                              onPress={() => void (room.role !== 'host'
                                ? onP2pmdRoomJoin(room.key)
                                : room.shared
                                  ? onP2pmdSharedNoteOpen(room.key)
                                  : onP2pmdRoomCreate(room.key))}
                              style={({ pressed }) => [
                                styles.p2pmdRecentRoom,
                                p2pmdTheme?.p2pmdRecentRoom,
                                pressed ? [styles.p2pmdRecentRoomPressed, p2pmdTheme?.p2pmdRecentRoomPressed] : null,
                                isBooting || isLoading ? styles.p2pmdActionDisabled : null
                              ]}
                            >
                              <PrivacyIcon width={16} height={16} color={browserIsDark ? '#9aa3b8' : '#687086'} />
                              <Text numberOfLines={1} style={[styles.p2pmdRecentRoomKey, p2pmdTheme?.p2pmdRecentRoomKey]}>
                                {room.label || formatP2pmdRoomHistoryKey(room.key)}
                              </Text>
                              <Text style={[styles.p2pmdRecentRoomAction, p2pmdTheme?.p2pmdRecentRoomAction]}>
                                {room.role === 'host' ? t('Reopen') : t('Join')}
                              </Text>
                            </Pressable>
                            )
                          })}
                          {p2pmdRecentView.pages > 1 && (
                            <View style={styles.p2pmdRecentPages}>
                              <Pressable
                                accessibilityRole='button'
                                accessibilityState={{ disabled: p2pmdRecentView.page <= 1 }}
                                disabled={p2pmdRecentView.page <= 1}
                                hitSlop={6}
                                onPress={() => setP2pmdRecentPage(p2pmdRecentView.page - 1)}
                                style={({ pressed }) => [styles.p2pmdRecentPageButton, p2pmdTheme?.p2pmdRecentPageButton, pressed ? styles.p2pmdRecentRoomPressed : null, p2pmdRecentView.page <= 1 ? styles.p2pmdActionDisabled : null]}
                              >
                                <Text style={[styles.p2pmdRecentRoomAction, p2pmdTheme?.p2pmdRecentRoomAction]}>{t('Previous')}</Text>
                              </Pressable>
                              <Text accessibilityLiveRegion='polite' style={[styles.p2pmdRecentPageText, p2pmdTheme?.p2pmdRecentPageText]}>
                                {t('{page} of {pages} ({total})', { page: p2pmdRecentView.page, pages: p2pmdRecentView.pages, total: p2pmdRecentShown.length })}
                              </Text>
                              <Pressable
                                accessibilityRole='button'
                                accessibilityState={{ disabled: p2pmdRecentView.page >= p2pmdRecentView.pages }}
                                disabled={p2pmdRecentView.page >= p2pmdRecentView.pages}
                                hitSlop={6}
                                onPress={() => setP2pmdRecentPage(p2pmdRecentView.page + 1)}
                                style={({ pressed }) => [styles.p2pmdRecentPageButton, p2pmdTheme?.p2pmdRecentPageButton, pressed ? styles.p2pmdRecentRoomPressed : null, p2pmdRecentView.page >= p2pmdRecentView.pages ? styles.p2pmdActionDisabled : null]}
                              >
                                <Text style={[styles.p2pmdRecentRoomAction, p2pmdTheme?.p2pmdRecentRoomAction]}>{t('Next')}</Text>
                              </Pressable>
                            </View>
                          )}
                          <Pressable
                            accessibilityLabel={t('Manage stored note data')}
                            accessibilityRole='button'
                            onPress={() => {
                              setBrowserSettingsInitialPage('p2p-storage')
                              setBrowserSettingsVisible(true)
                            }}
                            style={({ pressed }) => [
                              styles.p2pmdRecentRoom,
                              p2pmdTheme?.p2pmdRecentRoom,
                              pressed ? [styles.p2pmdRecentRoomPressed, p2pmdTheme?.p2pmdRecentRoomPressed] : null
                            ]}
                          >
                            <Text numberOfLines={1} style={[styles.p2pmdRecentRoomKey, p2pmdTheme?.p2pmdRecentRoomKey]}>
                              {t('Stored note data')}
                            </Text>
                            <Text style={[styles.p2pmdRecentRoomAction, p2pmdTheme?.p2pmdRecentRoomAction]}>
                              {t('Manage')}
                            </Text>
                          </Pressable>
                        </View>
                      )}
                        </>
                        )}
                    <Modal
                      supportedOrientations={MODAL_ORIENTATIONS}
                      animationType='fade'
                      onRequestClose={() => setIsP2pmdScanning(false)}
                      visible={isP2pmdScanning}
                    >
                      {/* Its own root view on iOS: without a provider the overlay got no insets. */}
                      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
                      <View style={styles.p2pmdScanner}>
                        <CameraView
                          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                          onBarcodeScanned={({ data }) => onP2pmdRoomKeyScanned(data)}
                          style={StyleSheet.absoluteFill}
                        />
                        <SafeAreaView
                          edges={['top', 'right', 'bottom', 'left']}
                          style={styles.p2pmdScannerOverlay}
                        >
                          <View pointerEvents='none' style={styles.p2pmdScanGuide}>
                            <View style={[styles.p2pmdScanCorner, styles.p2pmdScanTopLeft]} />
                            <View style={[styles.p2pmdScanCorner, styles.p2pmdScanTopRight]} />
                            <View style={[styles.p2pmdScanCorner, styles.p2pmdScanBottomLeft]} />
                            <View style={[styles.p2pmdScanCorner, styles.p2pmdScanBottomRight]} />
                          </View>
                          <Text style={styles.p2pmdScanHint}>{t('Align the P2PMD room QR code inside the frame')}</Text>
                          {/* Placed absolutely, it ignores the safe area's padding, so the
                              insets are added here or it sits on the status bar. */}
                          <Pressable
                            accessibilityRole='button'
                            onPress={() => setIsP2pmdScanning(false)}
                            style={[styles.p2pmdScannerClose, { right: 16 + browserInsets.right, top: 12 + browserInsets.top }]}
                          >
                            <Text style={styles.p2pmdScannerCloseText}>{t('Cancel')}</Text>
                          </Pressable>
                        </SafeAreaView>
                      </View>
                      </SafeAreaProvider>
                    </Modal>
                  </View>
                )}
              </ScrollView>
              )
          : browserSource.kind === 'restore'
            ? browserSource.opening
              // A page on its way: blank, with the address bar showing it load.
              ? <View style={[styles.browserRestorePage, { backgroundColor: browserChrome.surface }]} />
              : <BrowserWaitPage label={t('Restoring tab...')} palette={browserChrome} />
            : !contentBlockingReady && isBrowserWebViewSource(browserSource)
                ? <BrowserWaitPage label={t('Turning on tracker protection...')} palette={browserChrome} />
                : null}

        {peertunesMounted && (
          <View
            pointerEvents={activeTab === 'peertunes' && browserSource.kind === 'app' ? 'auto' : 'none'}
            style={[
              styles.browserWebViewLayer,
              activeTab === 'peertunes' && browserSource.kind === 'app'
                ? null
                : styles.browserWebViewLayerOffscreen
            ]}
          >
            <PeerTunesScreen
              error={peertunesError}
              isDark={browserIsDark}
              visible={activeTab === 'peertunes' && browserSource.kind === 'app'}
              launchSuffix={peertunesLaunchSuffix}
              localUrl={peertunesUrl}
              serverToken={peertunesToken}
              resetId={peertunesResetId}
              onEnsureServer={() => void ensurePeerTunesServer()}
              onKeepOffline={keepPeerTunesFolderOffline}
              onKeptFolders={peerTunesKeptFolders}
              offlineFoldersVersion={offlineFoldersVersion}
              onOpenUrl={(targetUrl) => openBrowserUrlInNewTab(targetUrl)}
              onStatus={setStatus}
            />
          </View>
        )}

        {/*
          Registers itself as the upload gate's classifier, so PeerChat,
          Hyperdrive and P2PMD all get screened without knowing it is here.
        */}
        <NsfwScanner />

        {browserTabsState.tabs.map((tab) => {
          if (!contentBlockingReady) return null
          const entry = tab.history[tab.historyIndex]
          if (!entry || !isBrowserWebViewSource(entry.source)) return null
          if (!browserLiveTabIds.includes(tab.id)) return null

          const isActive = tab.id === browserTabsState.activeTabId
          const tabPageZoom = normalizeBrowserPageZoom(tab.pageZoom)
          const tabDesktopView = tab.desktopView === true
          const browserMediaToken = getBrowserTabToken(tab.id)
          const tabIncognito = tab.incognito === true
          const browserNativeConfig = peerSkyWebViewNativeConfig
            ? {
                ...peerSkyWebViewNativeConfig,
                props: Object.assign({}, peerSkyWebViewNativeConfig.props, {
                  contentBlockingToken: browserPreferences.contentBlockingEnabled
                    ? browserMediaToken
                    : null,
                  mediaLongPressToken: browserMediaToken,
                  // browser://theme/ and agregore://theme/, in the app's colours.
                  themeFiles: browserThemeFilesForTabs
                },
                // Incognito cookies live apart from normal tabs, in one store
                // (on Android a WebView profile) for each run of incognito tabs.
                tabIncognito && browserIncognitoSession ? { incognitoSession: browserIncognitoSession } : {},
                // Pages are told the theme picked in PeerSky, and dark while
                // Force dark mode is on, so a site's own dark theme wins over
                // the inverting script.
                Platform.OS === 'ios'
                  ? {
                      colorScheme: getWebsiteColorScheme(browserPreferences.theme),
                      forceDarkScheme: browserPreferences.forceDarkWebsites
                    }
                  : {},
                // A hyper:// page keeps what it stores for as long as the app
                // runs, apart from websites, so burning the tabs clears it too.
                Platform.OS === 'ios' && entry.source.kind === 'hyper' ? { hyperSession: true } : {})
              }
            : undefined
          const browserAccessibilityScript = createBrowserAccessibilityScript({
            applyTextScale: Platform.OS === 'ios',
            desktopView: tabDesktopView,
            enforceManualPageZoom: browserPreferences.enforceManualPageZoom,
            pageZoom: tabPageZoom,
            websiteTextScale: browserPreferences.websiteTextScale
          })
          const browserContentBlockingScript = createBrowserContentBlockingScript({
            bridgeToken: browserMediaToken,
            enabled: Platform.OS === 'android' &&
              Boolean(peerSkyWebViewNativeConfig) &&
              browserPreferences.contentBlockingEnabled,
            youtubeAdBlockingEnabled: browserPreferences.youtubeAdBlockingEnabled
          })
          const browserMediaScript = createBrowserMediaLongPressScript({
            token: browserMediaToken
          })
          const browserInjectedScript = combineBrowserInjectedScripts(
            browserAccessibilityScript,
            browserMediaScript,
            browserContentBlockingScript,
            Platform.OS === 'android' ? createPullRefreshScript(browserMediaToken) : '',
            // After the page has drawn, so the check for a site that is already
            // dark reads the site's own background rather than an empty one.
            createForceDarkScript(browserPreferences.forceDarkWebsites),
            createBrowserFaviconScript()
          )
          const browserBeforeContentScript = combineBrowserInjectedScripts(
            // First, and on every page rather than only hyper:// ones. A WebView
            // is built once and reused as a tab navigates, so a script that only
            // appears when the source changes to hyper can arrive after the page
            // it was meant for. It forwards every address that is not hyper://
            // to the real fetch, and the app answers only hyper:// and https://
            // pages, each as a site of its own.
            createHyperBridgeScript(browserMediaToken),
            createLlmBridgeScript(browserMediaToken),
            // After the bridge, whose sealed sender it uses.
            Platform.OS === 'ios' ? createBrowserVideoScript({ token: browserMediaToken }) : '',
            // Before the page's own scripts, so it sees the page's first
            // rewrite of its address too.
            createBrowserPageMoveScript(browserMediaToken),
            browserAccessibilityScript,
            browserContentBlockingScript,
            browserMediaScript,
            // browser://theme/ for https:// pages, which WebKit will not load
            // it into (browser-theme.mjs).
            browserThemeScript
          )

          const webViewGeneration = browserWebViewGenerations[tab.id] || 0
          const webViewKey = getBrowserWebViewInstanceKey(tab, entry, webViewGeneration)

          // On iOS a tab behind another is moved out of sight, not set to
          // display: 'none'. Hidden that way, its WebView was taken down and
          // built again, so every switch reloaded the page and lost the place
          // in it: a PDF went back to page 1. Android keeps the WebView and
          // stops drawing it, which a tab out of sight would not.
          return (
            <View
              key={tab.id}
              pointerEvents={isActive ? 'auto' : 'none'}
              style={[
                styles.browserWebViewLayer,
                isActive
                  // Placed from the edges of the glass, which the padding
                  // around it does not move, so it steps in itself: in
                  // landscape the page sat under the notch, and on Android
                  // under the buttons on that side.
                  ? { left: browserInsets.left, right: browserInsets.right }
                  : Platform.OS === 'ios' ? styles.browserWebViewLayerOffscreen : styles.browserWebViewLayerHidden
              ]}
            >
            <View
              ref={(ref) => {
                setBrowserPreviewView(tab.id, ref)
              }}
              onLayout={(event) => {
                const { height, width } = event.nativeEvent.layout
                setBrowserPreviewLayout(tab.id, width, height)
              }}
              collapsable={false}
              style={styles.browserWebViewCapture}
            >
            <WebView
              key={webViewKey}
              ref={(ref) => {
                if (ref) {
                  browserWebViewRefs.current.set(tab.id, ref)
                } else {
                  browserWebViewRefs.current.delete(tab.id)
                }
              }}
              source={entry.source.kind === 'web'
                ? { uri: getBrowserWebViewUri(tab.id, webViewKey, entry.source) }
                : {
                    html: entry.source.html,
                    // A hyper:// page is shown under its own address, so its
                    // location, links and storage are its own. iOS renders it
                    // only because PeerSkyWebView handles hyper:// (see
                    // PeerSkyWebViewManager.m.template); before that it was
                    // about:blank there.
                    baseUrl: entry.source.kind === 'hyper' ? entry.source.baseUrl : undefined
                  }}
              allowsFullscreenVideo={true}
              // WKWebView refuses inline HTML5 video on iPhone unless this is
              // set, and YouTube's player is inline, so the video area stayed
              // black no matter what the content blocker was doing.
              allowsInlineMediaPlayback={true}
              // Safari's glide. Left unset, react-native-webview hands iOS a
              // rate of 0 at the start of every drag, so a swipe stopped dead
              // the moment the finger lifted.
              decelerationRate={WEBVIEW_DECELERATION_RATE}
              // The edge swipe is recognised by the app, not WKWebView, so
              // that one gesture walks the browser's own history everywhere.
              // WKWebView only knows the page's history, which is why a search
              // result could not be swiped back to the home screen.
              allowsBackForwardNavigationGestures={false}
              // Pull down at the top to reload, with the system's own spinner.
              // Android's WebView has none, so its page reports the pull.
              pullToRefreshEnabled={Platform.OS === 'ios'}
              cacheEnabled={!tabIncognito}
              // iOS gives each incognito tab a data store that is never
              // written to disk.
              incognito={Platform.OS === 'ios' && tabIncognito}
              geolocationEnabled={true}
              mediaCapturePermissionGrantType='prompt'
              nativeConfig={browserNativeConfig}
              injectedJavaScript={browserInjectedScript}
              injectedJavaScriptBeforeContentLoaded={browserBeforeContentScript}
              originWhitelist={['*']}
              scalesPageToFit={true}
              setBuiltInZoomControls={true}
              setDisplayZoomControls={false}
              textZoom={Math.round(browserPreferences.websiteTextScale * tabPageZoom / 100)}
              userAgent={tabDesktopView ? DESKTOP_BROWSER_USER_AGENT : undefined}
              // react-native-webview gives iOS this colour for the scroll view
              // too, the colour above the top of a page pulled down. White, it
              // showed a white band over a page Force dark mode had darkened.
              style={[
                styles.browserWebView,
                Platform.OS === 'ios' && browserPreferences.forceDarkWebsites ? styles.browserWebViewForceDark : null
              ]}
              // Same reclaim as the note editor: a backgrounded tab comes back
              // blank unless it is reloaded when its content process is killed.
              onContentProcessDidTerminate={() => {
                browserVideoAwakeRef.current?.forgetTab(tab.id)
                browserWebViewRefs.current.get(tab.id)?.reload()
              }}
              onRenderProcessGone={() => {
                browserWebViewRefs.current.get(tab.id)?.reload()
              }}
              onShouldStartLoadWithRequest={(request) => onBrowserShouldStartLoad(tab.id, entry, webViewGeneration, request)}
              onOpenWindow={(event) => onBrowserOpenWindow(tab.id, entry, event.nativeEvent.targetUrl)}
              onFileDownload={(event) => confirmPageDownload(event.nativeEvent, tab.id, getNativeViewTag(event))}
              // A scroll puts the keyboard away. The WebView reports scrolls
              // only while it is up: on Android each one, about once a frame,
              // crossed to JavaScript for nothing the rest of the time.
              scrollEventThrottle={200}
              onScroll={isKeyboardVisible ? onBrowserPageScroll : undefined}
              onLoadStart={(event) => {
                browserLoadStartsRef.current.add(event.nativeEvent)
                // Another page: what the last one was allowed to ask the AI,
                // and the answers it was reading, end with it, and so does
                // the video it was playing.
                llmPageHostRef.current?.forgetTab(tab.id)
                browserVideoAwakeRef.current?.forgetTab(tab.id)
                noteBrowserTraversalMoved(tab.id, true)
                const startTag = getNativeViewTag(event)
                if (startTag !== null) browserWebViewTabsRef.current.set(startTag, tab.id)
                // Android starts a load only for a navigation that committed.
                if (Platform.OS === 'android' && typeof event.nativeEvent.url === 'string') {
                  const committed = browserCommittedUrlsRef.current.get(tab.id) || new Set<string>()
                  committed.add(event.nativeEvent.url)
                  browserCommittedUrlsRef.current.set(tab.id, committed)
                }
                browserFaviconsRef.current.delete(tab.id)
                setBrowserMediaTarget((current) => current?.tabId === tab.id ? null : current)
                if (
                  browserTabsStateRef.current.activeTabId === tab.id &&
                  isCurrentBrowserTabEntry(browserTabsStateRef.current, tab.id, entry)
                ) {
                  setBrowserFavicon(null)
                  setBrowserIsLoading(true)
                  // A new page starts its line from the left again.
                  browserLoadProgress.stopAnimation()
                  browserLoadProgress.setValue(0.08)
                }
              }}
              onLoadProgress={(event) => {
                if (browserTabsStateRef.current.activeTabId !== tab.id) return
                const progress = Math.min(1, event.nativeEvent.progress)
                // Android says nothing else of a step back until its page
                // answers, which can take a while.
                if (progress < 1) noteBrowserTraversalMoved(tab.id)
                // Android's WebView tells the start of a load only once the
                // server answers, so a slow site showed nothing for seconds
                // after Go. Its progress starts at once, and is what says it.
                if (isCurrentBrowserTabEntry(browserTabsStateRef.current, tab.id, entry)) {
                  const loading = progress < 1
                  if (loading !== browserIsLoadingRef.current) {
                    browserIsLoadingRef.current = loading
                    setBrowserIsLoading(loading)
                  }
                }
                Animated.timing(browserLoadProgress, {
                  duration: 160,
                  toValue: Math.max(0.08, progress),
                  useNativeDriver: false
                }).start()
              }}
              onLoadEnd={(event) => {
                const webViewTag = getNativeViewTag(event)
                if (webViewTag !== null) browserWebViewsShowingPageRef.current.add(webViewTag)
                if (
                  browserTabsStateRef.current.activeTabId === tab.id &&
                  isCurrentBrowserTabEntry(browserTabsStateRef.current, tab.id, entry)
                ) {
                  setBrowserIsLoading(false)
                  scheduleBrowserTabPreview(tab.id, entry)
                }
              }}
              onNavigationStateChange={(navigationState) => {
                if ((browserWebViewGenerationsRef.current.get(tab.id) || 0) !== webViewGeneration) return
                if (entry.source.kind !== 'web') return
                if (!isCurrentBrowserTabEntry(browserTabsStateRef.current, tab.id, entry)) return
                if (!isWebUrl(navigationState.url) || navigationState.url.length > MAX_BROWSER_URL_LENGTH) return
                // Which WebView this is, so Back and Forward can step in it.
                const view = getNativeViewTag({ nativeEvent: navigationState })
                browserWebHistoryRef.current.set(tab.id, {
                  key: webViewKey,
                  view,
                  canGoBack: navigationState.canGoBack === true,
                  canGoForward: navigationState.canGoForward === true
                })
                const isLoadStart = browserLoadStartsRef.current.has(navigationState)
                if (isUncommittedNavigationFinish({
                  platform: Platform.OS,
                  isLoadStart,
                  committedUrls: browserCommittedUrlsRef.current.get(tab.id),
                  url: navigationState.url
                })) return
                if (Platform.OS === 'android' && !isLoadStart) {
                  browserCommittedUrlsRef.current.set(tab.id, new Set([navigationState.url]))
                }
                // A page that has only started to load is not there yet. iOS
                // reports the start with loading false, since the page being
                // left is done, and read as a page that had landed, a link on
                // the first page in a tab looked like that page redirecting:
                // the new page took its place, and back skipped it. Android
                // says loading true for a real start, and sends a page that
                // moves on its own, like a video picked on YouTube, as a start
                // with loading false that no load end follows; taken as a
                // start too, it was never recorded and back went past it.
                const loading = navigationState.loading ||
                  (Platform.OS === 'ios' && browserLoadStartsRef.current.has(navigationState))

                if (!loading) {
                  recordCompletedBrowserVisit(
                    tab.id,
                    navigationState.url,
                    navigationState.title || navigationState.url
                  )
                }

                // What the page said it did to its address, if it said, or
                // the load the app started here landing, which takes its step.
                const reportedMove = loading ? null : takeBrowserPageMove(tab.id, webViewGeneration, navigationState.url)
                const landedLoad = loading ? null : takeBrowserStartedLoad(tab.id)
                const pageMove = reportedMove || landedLoad
                // Where Back or Forward went, when this is the page it went to.
                const traversal = takeBrowserTraversal(tab.id, webViewGeneration, loading)

                if (browserTabsStateRef.current.activeTabId === tab.id) {
                  syncBrowserEntry(navigationState.url, {
                    kind: 'web',
                    uri: navigationState.url,
                    ...(view !== null ? { view } : {})
                  }, {
                    canGoBack: navigationState.canGoBack,
                    canGoForward: navigationState.canGoForward,
                    loading
                  }, tab.id, pageMove, traversal)
                  const title = normalizeBrowserTabTitle(navigationState.title || navigationState.url)
                  setBrowserTitle(title)
                  updateBrowserTabTitle(tab.id, title)
                  setBrowserIsLoading(loading)
                } else {
                  syncBackgroundBrowserTab(tab.id, entry, navigationState, pageMove, traversal)
                }
              }}
              onMessage={(event) => {
                if ((browserWebViewGenerationsRef.current.get(tab.id) || 0) !== webViewGeneration) return
                if (!isCurrentBrowserTabEntry(browserTabsStateRef.current, tab.id, entry)) return

                if (Platform.OS === 'ios') {
                  const video = parseBrowserVideoMessage(event.nativeEvent.data, browserMediaToken)
                  if (video) {
                    browserVideoAwakeRef.current?.report(tab.id, video.playing)
                    return
                  }
                }

                if (Platform.OS === 'android') {
                  const pull = parsePullRefreshMessage(event.nativeEvent.data, browserMediaToken, PixelRatio.get())
                  if (pull) {
                    if (browserTabsStateRef.current.activeTabId === tab.id) onBrowserPull(pull)
                    return
                  }
                }

                const pageMove = parseBrowserPageMoveMessage(event.nativeEvent.data, browserMediaToken) as BrowserPageMoveReport | null
                if (pageMove) {
                  if (entry.source.kind === 'web') onBrowserPageMove(tab.id, webViewGeneration, pageMove)
                  return
                }

                if (handleHyperBridgeMessage(
                  tab.id,
                  event.nativeEvent.data,
                  browserMediaToken,
                  {
                    url: entry.url,
                    reportedUrl: event.nativeEvent.url || '',
                    isHyper: entry.source.kind === 'hyper',
                    isWeb: entry.source.kind === 'web'
                  }
                )) return

                if (llmPageHostRef.current?.handle(
                  tab.id,
                  event.nativeEvent.data,
                  browserMediaToken,
                  {
                    url: entry.url,
                    reportedUrl: event.nativeEvent.url || '',
                    isHyper: entry.source.kind === 'hyper',
                    isWeb: entry.source.kind === 'web'
                  }
                )) return

                const pageUrl = getBrowserMessagePageUrl(event.nativeEvent.url, entry.url)
                const mediaTarget = parseBrowserMediaMessage(
                  event.nativeEvent.data,
                  pageUrl,
                  browserMediaToken
                ) as BrowserMediaTarget | null
                if (mediaTarget) {
                  if (browserTabsStateRef.current.activeTabId === tab.id) {
                    setBrowserMediaTarget({ ...mediaTarget, tabId: tab.id })
                  }
                  return
                }

                const linkAction = parseBrowserLinkActionMessage(
                  event.nativeEvent.data,
                  pageUrl,
                  browserMediaToken
                )
                if (linkAction) {
                  if (browserTabsStateRef.current.activeTabId === tab.id) {
                    onBrowserLinkAction(tab.id, linkAction.action, linkAction.url)
                  }
                  return
                }

                const printHtml = parseBrowserPrintMessage(
                  event.nativeEvent.data,
                  browserMediaToken
                )
                if (printHtml) {
                  void printBrowserPage(printHtml, pageUrl)
                    .then((problem) => {
                      if (problem) Alert.alert(t('Unable to print'), problem, [{ text: t('OK') }])
                    })
                  return
                }

                const readerArticle = parseReaderMessage(
                  event.nativeEvent.data,
                  browserMediaToken
                ) as ReaderArticle | null
                if (readerArticle) {
                  if (browserTabsStateRef.current.activeTabId !== tab.id) return
                  if (readerArticle.ok) {
                    setReaderPage({ article: readerArticle, pageUrl, incognito: tabIncognito })
                  } else {
                    setBrowserToast({ id: Date.now(), message: t('This page has no article to show in Reader view') })
                  }
                  return
                }

                const blankPage = parseBlankPageMessage(event.nativeEvent.data, browserMediaToken)
                if (blankPage !== null) {
                  const checkedStep = browserBlankPageChecksRef.current.get(tab.id)
                  browserBlankPageChecksRef.current.delete(tab.id)
                  const current = browserTabsStateRef.current.tabs.find((item) => item.id === tab.id)
                  if (blankPage && checkedStep && current?.history[current.historyIndex]?.url === checkedStep) {
                    leaveFileHandoff(tab.id, checkedStep, null)
                  }
                  return
                }

                const favicon = parseBrowserFaviconMessage(event.nativeEvent.data, pageUrl)
                if (favicon === undefined) return

                // The tab list loads icons through the shared image cache, which
                // is on disk, so an incognito page's icon is never handed to it.
                if (favicon && !tab.incognito) {
                  browserFaviconsRef.current.set(tab.id, favicon)
                } else {
                  browserFaviconsRef.current.delete(tab.id)
                }

                if (browserTabsStateRef.current.activeTabId === tab.id) {
                  setBrowserFavicon(favicon)
                }
              }}
              onError={(event) => {
                if (!isCurrentBrowserTabEntry(browserTabsStateRef.current, tab.id, entry)) return
                // Back or Forward that failed failed at the page it went to,
                // and a load the app started, redirected or not, at its step.
                const direction = browserTraversalsRef.current.get(tab.id)?.direction ?? null
                const startedUrl = browserStartedLoadsRef.current.get(tab.id)
                clearBrowserTraversal(tab.id)
                browserStartedLoadsRef.current.delete(tab.id)

                // The address that failed. iOS says it apart, as failingUrl
                // (patches/react-native-webview): its url is the page still on
                // screen when a link fails, which the error page then named.
                const failingUrl = (event.nativeEvent as { failingUrl?: unknown }).failingUrl
                const candidateUrl = (typeof failingUrl === 'string' && failingUrl) || event.nativeEvent.url || entry.url
                const failedUrl = candidateUrl.length <= MAX_BROWSER_URL_LENGTH
                  ? candidateUrl
                  : entry.url
                // An http:// page tried over https:// that would not load
                // that way is the http:// page, and why it does not open.
                const upgrade = browserHttpsUpgradesRef.current.get(tab.id)
                const insecureUrl = upgrade?.httpsUrl === failedUrl ? upgrade.httpUrl : null
                const shownUrl = insecureUrl || failedUrl
                const errorSource: BrowserSource = {
                  kind: 'error',
                  html: createBrowserErrorHtml(
                    shownUrl,
                    insecureUrl ? INSECURE_PAGE_MESSAGE : event.nativeEvent.description,
                    browserIsDark,
                    // The https:// attempt's own error would name the wrong
                    // page: what is shown is the http:// page, not secure.
                    insecureUrl ? undefined : event.nativeEvent.code
                  )
                }

                const placeUrl = (tabState: { history: BrowserHistoryEntry[], historyIndex: number }) =>
                  startedUrl && tabState.history[tabState.historyIndex]?.url === startedUrl ? startedUrl : failedUrl

                if (browserTabsStateRef.current.activeTabId === tab.id) {
                  const current = browserTabsStateRef.current.tabs.find((item) => item.id === tab.id)
                  if (!current) return
                  applyBrowserState(recordBrowserErrorState(
                    { history: current.history, historyIndex: current.historyIndex },
                    placeUrl(current),
                    errorSource,
                    direction,
                    shownUrl
                  ), tab.id)
                  setBrowserTitle(t('Page failed'))
                  setStatus(event.nativeEvent.description)
                } else {
                  updateBrowserTabsState((state) => {
                    const background = state.tabs.find((item) => item.id === tab.id)
                    if (!background || !isCurrentBrowserTabEntry(state, tab.id, entry)) return state
                    const nextState = recordBrowserErrorState(
                      { history: background.history, historyIndex: background.historyIndex },
                      placeUrl(background),
                      errorSource,
                      direction,
                      shownUrl
                    )
                    return updateBrowserTabState(state, tab.id, {
                      title: getBrowserEntryTitle({ url: shownUrl, source: errorSource }),
                      history: nextState.history,
                      historyIndex: nextState.historyIndex,
                      webCanGoBack: false,
                      webCanGoForward: false
                    }) as BrowserTabsState
                  })
                }
              }}
            />
            </View>
            </View>
          )
        })}

        {Platform.OS === 'android' && (browserSource.kind === 'web' || browserSource.kind === 'hyper') && (
          <BrowserPullRefresh
            background={browserChrome.surface}
            color={browserChrome.text}
            offset={browserPullOffset}
            refreshing={browserPullRefreshing}
          />
        )}
        {/* At the bottom of the page, so above whichever bars are below it. */}
        <BrowserToast
          bottom={12}
          isDark={browserIsDark}
          toast={browserToast}
          onHide={() => setBrowserToast(null)}
        />
        <BookmarkFolderSheet
          currentFolder={browserBookmarks.find((bookmark) => bookmark.url === bookmarkFolderUrl)?.folder || null}
          folders={browserBookmarkFolders}
          isDark={browserIsDark}
          visible={bookmarkFolderUrl !== null}
          onClose={() => setBookmarkFolderUrl(null)}
          onCreateFolder={createBrowserBookmarkFolder}
          onPick={(folderId, title) => {
            if (bookmarkFolderUrl && moveBrowserBookmark(bookmarkFolderUrl, folderId)) {
              setBrowserToast({ id: Date.now(), message: t('Saved in {folder}', { folder: title }) })
            }
          }}
        />
        <ReaderView
          article={readerPage?.article || null}
          incognitoSession={readerPage?.incognito ? browserIncognitoSession : null}
          isDark={browserIsDark}
          pageUrl={readerPage?.pageUrl || ''}
          textScale={readerTextScale}
          onClose={() => setReaderPage(null)}
          onOpenLink={(url) => {
            setReaderPage(null)
            setBrowserAddress(url)
            void loadBrowserUrl(url)
          }}
          onTextScaleChange={setReaderTextScale}
        />
        </View>
        <BrowserBackSwipe
          background={browserChrome.surface}
          color={browserChrome.text}
          progress={browserBackSwipe}
        />
        <BrowserBackSwipe
          background={browserChrome.surface}
          color={browserChrome.text}
          direction='forward'
          progress={browserForwardSwipe}
        />

        {browserPreferences.addressBarPosition === 'bottom' && browserToolbar}
        {/* Out of the way while typing. It is worth a row of the screen when
            you are reading and worth nothing when you are filling in a
            field, which on a short screen is the difference between seeing
            that field and not. */}
        {!isKeyboardVisible && !browserFullScreenActive && browserNavBar}

        <BrowserSiteInfoSheet
          blockingEnabled={browserPreferences.contentBlockingEnabled}
          isDark={browserIsDark}
          url={browserCurrentUrl}
          visible={siteInfoVisible}
          onClose={() => setSiteInfoVisible(false)}
          onOpenPrivacySettings={() => {
            setSiteInfoVisible(false)
            setBrowserSettingsInitialPage('privacy')
            setBrowserSettingsVisible(true)
          }}
        />
        <BrowserZoomSheet
          isDark={browserIsDark}
          pageZoom={activeBrowserPageZoom}
          visible={browserZoomVisible}
          onClose={() => setBrowserZoomVisible(false)}
          onReset={onBrowserResetZoom}
          onZoomIn={onBrowserZoomIn}
          onZoomOut={onBrowserZoomOut}
        />

        <BrowserMediaSheet
          isDark={browserIsDark}
          target={browserMediaTarget}
          onClose={() => setBrowserMediaTarget(null)}
          onDownload={(targetUrl) => void onBrowserMediaDownload(targetUrl, browserMediaTarget?.tabId ?? null)}
          onOpenInBackgroundTab={onBrowserMediaOpenInBackgroundTab}
          onOpenInNewTab={onBrowserMediaOpenInNewTab}
          onShare={(targetUrl, title) => void onBrowserMediaShare(targetUrl, title)}
        />

        </KeyboardAvoidingView>
        {/* Painted in the navigation bar's colour so the two read as one bar
            that happens to be taller where the home indicator is. In full
            screen the page goes down to the edge, as a video does. */}
        {!browserFullScreenActive && (
          <SafeAreaView
            edges={['bottom']}
            style={[styles.browserSystemInset, { backgroundColor: browserBottomInsetColor }]}
          />
        )}
        {browserFullScreenActive && (
          <BrowserFullScreenControl
            insets={browserInsets}
            visible={browserFullScreenControlAt !== 0}
            onExit={exitBrowserFullScreen}
          />
        )}
    </View>
  )

  // One shape whether a page is open or not, so opening one never remounts
  // the browser underneath.
  return (
    <OnboardingTargetsProvider value={onboardingTargets}>
      <View style={styles.browserShellContent}>
        {browser}
        {browserOverlay && <View style={StyleSheet.absoluteFill}>{browserOverlay}</View>}
        {browserBurning && (
          <BurnAnimation onBurn={burnBrowserTabs} onDone={() => setBrowserBurning(false)} />
        )}
        {onboardingScreen && (
          <OnboardingArrows
            key={onboardingScreen}
            isDark={browserIsDark}
            spec={ONBOARDING_MARKS[onboardingScreen]}
            onDismiss={() => finishOnboarding(onboardingScreen)}
          />
        )}
      </View>
    </OnboardingTargetsProvider>
  )
}

function getP2pmdProfileFile () {
  return new File(Paths.document, 'p2pmd-profile.json')
}

// The recent notes, with each note's key, are locked with the chat key in the
// backend (backend/hyper/private-app-files.mjs). The list is read once the
// backend is up, and nothing is written before that read, so a list not read
// yet never goes over the one on disk.
const P2PMD_ROOM_HISTORY_FILE = 'p2pmd-room-history.json'
let p2pmdRoomHistoryRead = false

async function loadP2pmdRoomHistory (): Promise<P2pmdRoomHistoryEntry[] | null> {
  try {
    const response = await callBackend(RPC_PRIVATE_APP_FILE_READ, { name: P2PMD_ROOM_HISTORY_FILE })
    if (!response.ok) throw new Error(response.error || 'Unable to read the recent notes.')
    p2pmdRoomHistoryRead = true
    return parseP2pmdRoomHistory(response.text ?? '') as P2pmdRoomHistoryEntry[]
  } catch (error) {
    console.error('Failed loading P2PMD room history:', error)
    return null
  }
}

function saveP2pmdRoomHistory (rooms: P2pmdRoomHistoryEntry[]) {
  if (!p2pmdRoomHistoryRead) return false
  void callBackend(RPC_PRIVATE_APP_FILE_WRITE, { name: P2PMD_ROOM_HISTORY_FILE, text: serializeP2pmdRoomHistory(rooms) })
    .then((response) => {
      if (!response.ok) throw new Error(response.error || 'Unable to save the recent notes.')
    })
    .catch((error) => {
      console.error('Failed saving P2PMD room history:', error)
    })
  return true
}

function normalizeP2pmdPeerDisplayName (value: unknown) {
  if (typeof value !== 'string') return ''
  return Array.from(value.trim().replace(/\s+/g, ' ')).slice(0, 32).join('')
}

function loadP2pmdPeerDisplayName () {
  try {
    const file = getP2pmdProfileFile()
    if (!file.exists) return null
    const parsed = JSON.parse(file.textSync())
    return normalizeP2pmdPeerDisplayName(parsed?.name) || null
  } catch (error) {
    console.error('Failed loading P2PMD profile:', error)
    return null
  }
}

function saveP2pmdPeerDisplayName (value: unknown): RpcResponse {
  const name = normalizeP2pmdPeerDisplayName(value)
  if (!name) return { ok: false, error: 'Invalid P2PMD peer name.' }

  try {
    const file = getP2pmdProfileFile()
    if (!file.exists) file.create({ intermediates: true })
    file.write(JSON.stringify({ name }))
    return { ok: true }
  } catch (error) {
    console.error('Failed saving P2PMD profile:', error)
    return { ok: false, error: 'Unable to save the P2PMD peer name.' }
  }
}

function serializeInlineScriptValue (value: string | null) {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

function getWelcomeFile () {
  return new File(Paths.document, WELCOME_FILE_NAME)
}

function getOnboardingFile () {
  return new File(Paths.document, ONBOARDING_FILE_NAME)
}

function getAppWelcomeFile (app: keyof typeof APP_WELCOME_FILE_NAMES) {
  return new File(Paths.document, APP_WELCOME_FILE_NAMES[app])
}

function getBrowserSessionFile () {
  return new File(Paths.document, 'browser-tabs.json')
}

function getIncomingTabsFile () {
  return new File(Paths.document, 'incoming-tabs.json')
}

async function readIncomingTabs () {
  try {
    const file = getIncomingTabsFile()
    if (!file.exists) return null
    const parsed = JSON.parse(await file.text())
    return parsed && Array.isArray(parsed.tabs) ? parsed : null
  } catch (error) {
    console.error('Failed reading tabs from another device:', error)
    removeIncomingTabs()
    return null
  }
}

function removeIncomingTabs () {
  try {
    const file = getIncomingTabsFile()
    if (file.exists) file.delete()
  } catch {}
}

function getRecentlyClosedTabsFile () {
  return new File(Paths.document, 'browser-closed-tabs.json')
}

function writeRecentlyClosedTabs (list: ClosedBrowserTab[]) {
  try {
    const file = getRecentlyClosedTabsFile()
    if (list.length === 0) {
      if (file.exists) file.delete()
      return
    }
    if (!file.exists) file.create({ intermediates: true })
    file.write(serializeRecentlyClosedBrowserTabs(list))
  } catch (error) {
    console.warn('Unable to save recently closed tabs:', error)
  }
}

function writeBrowserSession (state: BrowserTabsState) {
  try {
    const sessionFile = getBrowserSessionFile()
    if (!sessionFile.exists) sessionFile.create({ intermediates: true })
    sessionFile.write(serializeBrowserTabsState(state))
    return true
  } catch (error) {
    console.error('Failed saving browser tabs:', error)
    return false
  }
}

// Built-in apps, hyper:// pages and a folder's views call the Bare worklet the
// moment they open, so whatever opens one waits until it is running.
function needsWorklet (url: string) {
  return isHyperUrl(url) || getRuntimeAppFromUrl(url) !== null || parseViewerUrl(url) !== null
}

function isBrowserWebViewSource (
  source: BrowserSource
): source is Extract<BrowserSource, { kind: 'web' | 'hyper' | 'error' }> {
  return source.kind === 'web' || source.kind === 'hyper' || source.kind === 'error'
}

// The native view an event came from. React Native adds its tag to every
// event, and a view keeps its tag for as long as it lives. A ref will not do:
// the WebView hands out a new one as it renders.
function getNativeViewTag (event: { nativeEvent: object }) {
  const tag = (event.nativeEvent as { target?: unknown }).target
  return typeof tag === 'number' ? tag : null
}

function getBrowserEntryTitle (entry: BrowserHistoryEntry) {
  if (entry.source.kind === 'app') return getRuntimeAppTitle(entry.source.app)
  if (entry.source.kind === 'viewer') {
    const route = parseViewerUrl(entry.url)
    return route ? viewerTitle(route) : entry.url
  }
  return entry.url === BROWSER_HOME_URL ? t('New tab') : entry.url
}

function getBrowserTabLabel (tab: BrowserTab) {
  const entry = tab.history[tab.historyIndex]
  if (entry?.url === BROWSER_HOME_URL) return t('New tab')
  if (tab.title && tab.title !== BROWSER_HOME_URL) return tab.title

  if (!entry) return t('New tab')

  return getBrowserEntryTitle(entry)
}

const BROWSER_HOME_SHORTCUTS = P2P_APPS
// Matches browserHome's own paddingHorizontal.
const BROWSER_HOME_PADDING = 18

/** Whether selecting this tab would hand the screen to the note workspace. */
function isP2pmdWorkspaceTab (tab: BrowserTab | undefined) {
  const entry = tab?.history[tab.historyIndex]
  return entry?.source.kind === 'app' && entry.source.app === 'p2pmd'
}

function getRuntimeAppIconStyle (app: RuntimeTab) {
  if (app === 'hyper') return styles.browserShortcutIconHyper
  if (app === 'holesail') return styles.browserShortcutIconHolesail
  if (app === 'peerchat') return styles.browserShortcutIconPeerchat
  return styles.browserShortcutIconP2pmd
}
