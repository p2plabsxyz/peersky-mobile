import Constants from 'expo-constants'
import {
  type ComponentType,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from 'react-native'
import type { ImageSourcePropType } from 'react-native'
import type { SvgProps } from 'react-native-svg'
import { BROWSER_PALETTES } from '../browser-appearance.mjs'
import { RPC_HYPER_LAN_STATUS } from '../../backend/rpc/commands.mjs'
import { msg, t, tKey, tp } from '../i18n/i18n.mjs'
import { LinkDeviceSettings } from './LinkDevice'
import { AISettings } from './AI'
import { Appearance } from './Appearance'
import { SettingsRevealProvider, type SettingsReveal } from './SettingsUI'
import { ToolbarButtonSettings } from './ToolbarButton'
import { Accessibility } from './Accessibility'
import { DataClearing } from './DataClearing'
import { General } from './General'
import { Permissions } from './Permissions'
import { Privacy } from './Privacy'
import { Licenses } from './Licenses'
import { P2PStorage } from './P2PStorage'
import { SiteData } from './SiteData'
import { AddressBarButtonSettings } from './AddressBarButton'
import { settingsBackTarget } from './settings-back.mjs'
import { isTablet } from '../tablet'
import {
  SettingCopy,
  SettingsSection,
  SettingsThemeProvider,
  useSettingsDarkMode
} from './SettingsUI'
import type {
  AddressBarButton,
  AddressBarPosition,
  BrowserTheme,
  ExternalLinkBehavior,
  PublishingDecision,
  SearchEngine,
  ToolbarButton,
  WebsiteTextScale
} from './useBrowserPreferences'
import ArrowLeftIcon from '../../assets/icons/bootstrap/arrow-left.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import InfoIcon from '../../assets/icons/bootstrap/info-circle.svg'
import PaletteIcon from '../../assets/icons/bootstrap/palette.svg'
import ShieldLockIcon from '../../assets/icons/bootstrap/shield-lock.svg'
import LinkIcon from '../../assets/icons/bootstrap/link-45deg.svg'
import SlidersIcon from '../../assets/icons/bootstrap/sliders.svg'
import TrashIcon from '../../assets/icons/bootstrap/trash.svg'
import UniversalAccessIcon from '../../assets/icons/bootstrap/universal-access-circle.svg'
import DisplayIcon from '../../assets/icons/bootstrap/display.svg'
import DatabaseIcon from '../../assets/icons/bootstrap/database.svg'
import RobotIcon from '../../assets/icons/robot.svg'
import { LAN_PERMISSION_HELP, LAN_PERMISSION_TITLE, offerPermissionSettings } from '../permission-prompt'

export type SettingsPage =
  | 'main'
  | 'general'
  | 'accessibility'
  | 'appearance'
  | 'data-clearing'
  | 'privacy'
  | 'p2p-storage'
  | 'permissions'
  | 'link-device'
  | 'ai'
  | 'lan-discovery'
  | 'about'
  | 'licenses'
  | 'toolbar-button'
  | 'address-bar-button'
  | 'site-data'

type StorageFileItem = {
  name: string
  type: 'file' | 'dir'
  size: number
  mtime: string | null
  content?: string | null
}

type RpcResponse = {
  ok: boolean
  error?: string
  encryptionPublicKey?: string
  restoredFiles?: number
  path?: string
  files?: StorageFileItem[]
  nonce?: string
  sas?: string
  lan?: LANDiscoveryStatus
  items?: Array<{
    id: string
    title: string
    url: string
    fileCount: number
    byteLength: number
    exists?: boolean
    truncated?: boolean
  }>
  page?: number
  total?: number
  totalPages?: number
  clearedCores?: number
  cleared?: boolean
  archive?: {
    items: Array<{
      url: string
      driveUrl: string
      name: string
      source: 'published' | 'fetched'
      appId?: string
      updatedAt: number
    }>
    page: number
    total: number
    totalPages: number
  }
}

type LANDiscoveryPeer = {
  publicKey: string
  host: string
  port: number | null
  reachable: boolean
  connected: boolean
  activeConnections: number
  sharedTopics: number
  lastConnected: number | null
  lastSeen: number
}

type LANDiscoveryStatus = {
  available: boolean
  error?: string
  host?: string
  port?: number | null
  publicKey?: string
  joinedTopics: number
  activeConnections: number
  peers: LANDiscoveryPeer[]
}

type SettingsScreenProps = {
  addressBarButton: AddressBarButton
  addressBarPosition: AddressBarPosition
  appLogoColor: string
  // Bumped when a linked device comes or goes, so Link Device lists it.
  deviceSyncRevision: number
  // Bumped when a device in the AI mesh comes or goes, or its models change.
  aiRevision?: number
  // AI was turned on or off in Settings > Local AI.
  onAISwitched?: () => void
  forceDarkWebsites: boolean
  initialPage?: SettingsPage
  // 'system', or the code of the language picked in PeerSky.
  language: string
  onLanguageChange: (language: string) => void
  // Lets the back gesture and the Android button step out of a subpage the way
  // its own back arrow does, instead of closing settings from inside one.
  registerGoBack?: (handler: (() => boolean) | null) => void
  // Settings opened straight onto a page from somewhere else, so there is no
  // settings list behind it to go back to.
  closeOnBack?: boolean
  contentBlockingEnabled: boolean
  customSearchUrl: string
  downloadOnlyOnWifi: boolean
  enforceManualPageZoom: boolean
  externalLinkBehavior: ExternalLinkBehavior
  isDark: boolean
  offlineNetworkAllowed: boolean
  persistenceError: string | null
  publishingSites: Record<string, PublishingDecision>
  searchEngine: SearchEngine
  searchSuggestionsEnabled: boolean
  showFullAddress: boolean
  theme: BrowserTheme
  toolbarButton: ToolbarButton
  websiteTextScale: WebsiteTextScale
  youtubeAdBlockingEnabled: boolean
  storagePath: string
  // The sites Android is asked about in Cookies and site data.
  getSiteDataHosts: () => string[]
  onAddressBarButtonChange: (button: AddressBarButton) => void
  onAddressBarPositionChange: (position: AddressBarPosition) => void
  onAppLogoColorChange: (color: string) => void
  onForceDarkWebsitesChange: (enabled: boolean) => void
  onCallRpc: (command: number, data?: object) => Promise<RpcResponse>
  onContentBlockingEnabledChange: (enabled: boolean) => Promise<void>
  onClose: () => void
  onClearBrowsingData: () => boolean
  onClearCachedData: () => boolean
  onCustomSearchSave: (url: string) => boolean
  onDownloadOnlyOnWifiChange: (enabled: boolean) => void
  onEnforceManualPageZoomChange: (enabled: boolean) => void
  onExternalLinkBehaviorChange: (behavior: ExternalLinkBehavior) => void
  onPublishingSiteChange: (siteId: string, decision: PublishingDecision | null) => void
  onFilterListsUpdated: () => void
  onSearchEngineChange: (searchEngine: SearchEngine) => void
  onSearchSuggestionsChange: (enabled: boolean) => void
  onShowFullAddressChange: (enabled: boolean) => void
  onThemeChange: (theme: BrowserTheme) => void
  onToolbarButtonChange: (button: ToolbarButton) => void
  onWebsiteTextScaleChange: (scale: WebsiteTextScale) => void
  onYoutubeAdBlockingEnabledChange: (enabled: boolean) => void
  onResetTabs: () => void
  // P2P Data deleted P2PMD's notes; false when Recent notes could not be cleared.
  onP2pmdDataDeleted: () => boolean
  // P2P Data removed offline folders, so PeerTunes drops songs from them.
  onOfflineFoldersChanged: () => void
  onOpenUrl: (url: string, fromPage?: SettingsPage) => void
  onOpenHyperItem: (item: { name: string, source: 'fetched' | 'published', url: string }) => void
  onRestartRequired: () => () => void
}

const REPOSITORY_URL = 'https://github.com/p2plabsxyz/peersky-mobile'
const FEEDBACK_EMAIL = 'contact@p2plabs.xyz'

const SETTINGS_PAGES: Array<{
  id: Exclude<SettingsPage, 'main'>
  title: string
  description: string
  // What an iPad or an Android tablet says instead, where the description
  // names a phone.
  tabletDescription?: string
  icon: ComponentType<SvgProps>
  // About wears the app's own mark, which is a bitmap rather than a tintable
  // glyph, so a row may carry one instead of drawing its icon.
  image?: ImageSourcePropType
}> = [
  {
    id: 'general',
    title: msg('General'),
    description: msg('Search, tabs and language'),
    icon: SlidersIcon
  },
  {
    id: 'accessibility',
    title: msg('Accessibility'),
    description: msg('Text size and page zoom'),
    icon: UniversalAccessIcon
  },
  {
    id: 'appearance',
    title: msg('Appearance'),
    description: msg('Theme and address bar layout'),
    icon: PaletteIcon
  },
  {
    id: 'data-clearing',
    title: msg('Data Clearing'),
    description: msg('Tabs and browsing data'),
    icon: TrashIcon
  },
  {
    id: 'privacy',
    title: msg('Privacy'),
    description: msg('Ad and tracker protection'),
    icon: ShieldLockIcon
  },
  {
    id: 'p2p-storage',
    title: msg('P2P Data'),
    description: msg('App storage and downloaded cache'),
    icon: DatabaseIcon
  },
  {
    id: 'permissions',
    title: msg('Permissions'),
    description: msg('Site access and device defaults'),
    icon: ShieldLockIcon
  },
  {
    id: 'link-device',
    title: msg('Link Device'),
    description: msg('Sync with another device, or save a backup'),
    icon: LinkIcon
  },
  {
    id: 'ai',
    title: msg('Local AI'),
    description: msg('Chat with models on this phone and your other devices'),
    tabletDescription: msg('Chat with models on this device and your other devices'),
    icon: RobotIcon
  },
  {
    id: 'lan-discovery',
    // Not "LAN Discovery Test": what it is for is using PeerSky with no
    // internet, and a screen called Test reads as something unfinished.
    title: msg('Offline'),
    description: msg('Use PeerSky with no internet, over local Wi-Fi'),
    icon: DisplayIcon
  },
  {
    id: 'about',
    title: msg('About'),
    description: msg('Version, source code, and licenses'),
    icon: InfoIcon,
    image: require('../../assets/images/logo.png')
  }
]

export function SettingsScreen(props: SettingsScreenProps) {
  const [page, setPage] = useState<SettingsPage>(props.initialPage || 'main')
  const [transitionDirection, setTransitionDirection] = useState(1)
  const reduceMotion = useReducedMotion()
  const transition = useRef(new Animated.Value(1)).current
  const pageRef = useRef(page)
  pageRef.current = page
  const { registerGoBack } = props
  let content
  // The arrow at the top of a page takes the same step as the edge swipe and
  // Android's button: up a page, or out of settings when it was opened
  // straight onto this page from somewhere else.
  const goBack = () => {
    if (!goBackOnePage()) props.onClose()
  }

  // Settings closes to show the link, so back has nothing of settings left to
  // return to. Naming the page it was opened from is what lets the browser put
  // it back instead of dropping the user wherever they were before.
  const openUrl = useCallback(
    (url: string) => props.onOpenUrl(url, pageRef.current),
    [props.onOpenUrl]
  )

  if (page === 'main') {
    content = (
      <SettingsHome
        onClose={props.onClose}
        onOpenPage={(nextPage) => changePage(nextPage, 1)}
      />
    )
  } else if (page === 'toolbar-button') {
    content = (
      <SettingsSubpage
        title={t('Toolbar Button')}
        onBack={goBack}
      >
        <ToolbarButtonSettings selected={props.toolbarButton} onSelect={props.onToolbarButtonChange} />
      </SettingsSubpage>
    )
  } else if (page === 'address-bar-button') {
    content = (
      <SettingsSubpage
        title={t('Address Bar Button')}
        onBack={goBack}
      >
        <AddressBarButtonSettings selected={props.addressBarButton} onSelect={props.onAddressBarButtonChange} />
      </SettingsSubpage>
    )
  } else if (page === 'site-data') {
    content = (
      <SettingsSubpage
        title={t('Cookies and site data')}
        onBack={goBack}
      >
        <SiteData getSiteDataHosts={props.getSiteDataHosts} />
      </SettingsSubpage>
    )
  } else if (page === 'licenses') {
    // A long list of its own, so it scrolls itself rather than inside the
    // page's ScrollView.
    content = (
      <SettingsSubpage
        title={t('Open-source licenses')}
        scrollable={false}
        onBack={goBack}
      >
        <Licenses onOpenUrl={openUrl} />
      </SettingsSubpage>
    )
  } else {
    content = (
      <SettingsSubpage
        title={getSettingsPageTitle(page)}
        onBack={goBack}
      >
        {page === 'general' && <General {...props} />}
        {page === 'accessibility' && <Accessibility {...props} />}
        {page === 'appearance' && (
          <Appearance
            {...props}
            onOpenAddressBarButton={() => changePage('address-bar-button', 1)}
            onOpenToolbarButton={() => changePage('toolbar-button', 1)}
          />
        )}
        {page === 'data-clearing' && (
          <DataClearing {...props} onOpenSiteData={() => changePage('site-data', 1)} />
        )}
        {page === 'privacy' && <Privacy {...props} onOpenUrl={openUrl} />}
        {page === 'p2p-storage' && (
          <P2PStorage
            downloadOnlyOnWifi={props.downloadOnlyOnWifi}
            offlineNetworkAllowed={props.offlineNetworkAllowed}
            onCallRpc={props.onCallRpc}
            onDownloadOnlyOnWifiChange={props.onDownloadOnlyOnWifiChange}
            onOfflineFoldersChanged={props.onOfflineFoldersChanged}
            onOpenItem={props.onOpenHyperItem}
            onOpenUrl={openUrl}
            onP2pmdDataDeleted={props.onP2pmdDataDeleted}
            onRestartRequired={props.onRestartRequired}
          />
        )}
        {page === 'permissions' && <Permissions {...props} />}
        {page === 'link-device' && (
          <LinkDeviceSettings
            deviceSyncRevision={props.deviceSyncRevision}
            onCallRpc={props.onCallRpc}
            onRestartRequired={props.onRestartRequired}
            onOpenUrl={openUrl}
          />
        )}
        {page === 'ai' && (
          <AISettings
            aiRevision={props.aiRevision}
            onCallRpc={props.onCallRpc}
            onOpenUrl={openUrl}
            onAISwitched={props.onAISwitched}
          />
        )}
        {page === 'lan-discovery' && <LANDiscoveryTest onCallRpc={props.onCallRpc} />}
        {page === 'about' && (
          <AboutSettings onOpenUrl={openUrl} onOpenLicenses={() => changePage('licenses', 1)} />
        )}
      </SettingsSubpage>
    )
  }

  useEffect(() => {
    if (reduceMotion) {
      transition.setValue(1)
      return
    }

    const animation = Animated.timing(transition, {
      duration: 180,
      easing: Easing.out(Easing.cubic),
      toValue: 1,
      useNativeDriver: true
    })
    animation.start()
    return () => animation.stop()
  }, [page, reduceMotion, transition])

  // P2P data and every other subpage sits inside this screen, so going back
  // from one used to close settings altogether and land on the page behind it.
  const goBackOnePage = useCallback(() => {
    const target = settingsBackTarget({ page: pageRef.current, initialPage: props.initialPage, closeOnBack: props.closeOnBack })
    if (target === null) return false
    transition.stopAnimation()
    transition.setValue(reduceMotion ? 1 : 0)
    setTransitionDirection(-1)
    setPage(target)
    return true
  }, [props.closeOnBack, props.initialPage, reduceMotion, transition])

  useEffect(() => {
    registerGoBack?.(goBackOnePage)
    return () => registerGoBack?.(null)
  }, [goBackOnePage, registerGoBack])

  function changePage(nextPage: SettingsPage, direction: number) {
    if (nextPage === page) return

    transition.stopAnimation()
    transition.setValue(reduceMotion ? 1 : 0)
    setTransitionDirection(direction)
    setPage(nextPage)
  }

  const transitionStyle = reduceMotion
    ? null
    : {
      opacity: transition,
      transform: [{
        translateX: transition.interpolate({
          inputRange: [0, 1],
          outputRange: [12 * transitionDirection, 0]
        })
      }]
    }

  return (
    <SettingsThemeProvider value={props.isDark}>
      <Animated.View style={[styles.transition, transitionStyle]}>
        {content}
      </Animated.View>
    </SettingsThemeProvider>
  )
}

function SettingsHome({
  onClose,
  onOpenPage
}: {
  onClose: () => void
  onOpenPage: (page: SettingsPage) => void
}) {
  const isDark = useSettingsDarkMode()
  const tablet = isTablet()

  return (
    <View style={[styles.screen, isDark ? darkStyles.screen : null]}>
      <View style={[styles.homeHeader, isDark ? darkStyles.header : null]}>
        <Pressable
          accessibilityLabel={t('Close Settings')}
          accessibilityRole='button'
          hitSlop={10}
          style={({ pressed }) => [styles.backButton, pressed ? styles.rowPressed : null]}
          onPress={onClose}
        >
          <ArrowLeftIcon
            width={22}
            height={22}
            color={isDark ? BROWSER_PALETTES.dark.text : '#1f2a44'}
          />
        </Pressable>
        <Text style={[styles.title, isDark ? darkStyles.primaryText : null]}>{t('Settings')}</Text>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <View style={[styles.menu, isDark ? darkStyles.surface : null]}>
          {SETTINGS_PAGES.map((page, index) => {
            const Icon = page.icon
            const image = page.image ?? null
            const title = tKey(page.title)
            const description = tKey(tablet && page.tabletDescription ? page.tabletDescription : page.description)

            return (
              <Pressable
                key={page.id}
                accessibilityLabel={t('{title}. {description}', { title, description })}
                accessibilityRole='button'
                style={({ pressed }) => [
                  styles.menuRow,
                  index > 0 ? styles.rowDivider : null,
                  index > 0 && isDark ? darkStyles.divider : null,
                  pressed ? styles.rowPressed : null
                ]}
                onPress={() => onOpenPage(page.id)}
              >
                <View style={[
                  styles.menuIcon,
                  isDark ? darkStyles.menuIcon : null
                ]}>
                  {image
                    ? <Image source={image} style={styles.menuIconImage} />
                    : (
                      <Icon
                        width={22}
                        height={22}
                        color={isDark ? '#8fc1ff' : '#1f6fd1'}
                      />
                      )}
                </View>
                <SettingCopy
                  title={title}
                  description={description}
                  prominent
                />
                <ChevronRightIcon
                  width={16}
                  height={16}
                  color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'}
                />
              </Pressable>
            )
          })}
        </View>
      </ScrollView>
    </View>
  )
}

function SettingsSubpage({
  title,
  onBack,
  scrollable = true,
  children
}: {
  title: string
  onBack: () => void
  scrollable?: boolean
  children: React.ReactNode
}) {
  const isDark = useSettingsDarkMode()
  const scrollRef = useRef<ScrollView>(null)
  const contentRef = useRef<View>(null)
  const reveal = useCallback<SettingsReveal>((target, { ifHidden = false } = {}) => {
    const content = contentRef.current
    if (!target || !content) return
    const scroll = () => target.measureLayout(content, (_x, y) => {
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true })
    }, () => {})
    const page = scrollRef.current?.getNativeScrollRef()
    if (!ifHidden || !page) {
      scroll()
      return
    }
    page.measureInWindow((_pageX, pageY, _pageWidth, pageHeight) => {
      target.measureInWindow((_x, y, _width, height) => {
        if (y < pageY || y + height > pageY + pageHeight) scroll()
      })
    })
  }, [])

  return (
    <View style={[styles.screen, isDark ? darkStyles.screen : null]}>
      <View style={[styles.subpageHeader, isDark ? darkStyles.header : null]}>
        <Pressable
          accessibilityLabel={t('Back to Settings')}
          accessibilityRole='button'
          hitSlop={10}
          style={({ pressed }) => [styles.backButton, pressed ? styles.rowPressed : null]}
          onPress={onBack}
        >
          <ArrowLeftIcon
            width={22}
            height={22}
            color={isDark ? BROWSER_PALETTES.dark.text : '#1f2a44'}
          />
        </Pressable>
        <Text style={[styles.subpageTitle, isDark ? darkStyles.primaryText : null]}>{title}</Text>
      </View>
      {/* A field stays above the keyboard, and a tap on a button with the
          keyboard up, such as a search engine offered under Custom, does what
          it says instead of only putting the keyboard away. */}
      {scrollable
        ? (
          <ScrollView
            automaticallyAdjustKeyboardInsets
            contentContainerStyle={styles.scrollContent}
            // Typed as never empty, though it is until the view mounts.
            innerViewRef={contentRef as React.RefObject<View>}
            keyboardShouldPersistTaps='handled'
            ref={scrollRef}
            style={styles.scroll}
          >
            <SettingsRevealProvider value={reveal}>
              {children}
            </SettingsRevealProvider>
          </ScrollView>
          )
        : <View style={styles.scroll}>{children}</View>}
    </View>
  )
}


function LANDiscoveryTest({
  onCallRpc
}: {
  onCallRpc: SettingsScreenProps['onCallRpc']
}) {
  const isDark = useSettingsDarkMode()
  const [lanStatus, setLANStatus] = useState<LANDiscoveryStatus | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const onCallRpcRef = useRef(onCallRpc)
  const refreshInFlightRef = useRef(false)

  useEffect(() => {
    onCallRpcRef.current = onCallRpc
  }, [onCallRpc])

  // The poll behind this runs every couple of seconds. Showing its spinner
  // put a flicker beside the connection count for as long as the page was
  // open, which reads as something going wrong rather than something working.
  // Only a refresh somebody asked for says so.
  const refreshStatus = useCallback(async ({ silent = false } = {}) => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true
    if (!silent) setIsRefreshing(true)

    try {
      const response = await withTimeout(
        onCallRpcRef.current(RPC_HYPER_LAN_STATUS, {}),
        5000
      )
      if (!response.ok || !response.lan) {
        throw new Error(response.error || t('Unable to read LAN discovery status'))
      }

      setLANStatus(response.lan)
      setError(null)
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : String(refreshError))
    } finally {
      refreshInFlightRef.current = false
      if (!silent) setIsRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void refreshStatus()
    const timer = setInterval(() => void refreshStatus({ silent: true }), 2000)
    return () => clearInterval(timer)
  }, [refreshStatus])

  const peers = lanStatus?.peers || []
  // Each count is its own part, so it can take its own form. The English
  // has always read "topics" and "connections", whatever the count.
  const lanAddress = `${lanStatus?.host || t('unknown')}:${lanStatus?.port || t('unknown')}`
  const lanSummary = lanStatus?.available
    ? [
        t('Listening at {address}', { address: lanAddress }),
        tp({ one: '{count} joined topics', other: '{count} joined topics' }, lanStatus.joinedTopics),
        tp({ one: '{count} active connections', other: '{count} active connections' }, lanStatus.activeConnections)
      ].join(' · ')
    : lanStatus?.error || t('Waiting for LAN discovery to start')

  return (
    <View style={[styles.pageContent, isDark ? darkStyles.page : null]}>
      {error && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
      <SettingsSection title={t('Local LAN discovery')}>
        <View style={styles.lanSummary}>
          <View style={styles.lanTitleRow}>
            <SettingCopy
              title={lanStatus?.available ? t('mDNS is active') : t('mDNS is unavailable')}
              description={lanSummary}
            />
            {isRefreshing && <ActivityIndicator size='small' />}
          </View>
          {/* This page is where somebody comes when nearby devices are not
              showing up, so when discovery has genuinely failed it says why and
              offers the one place the answer can be changed. A refusal of the
              local network is the usual reason, and no app can ask for it a
              second time. */}
          {lanStatus && !lanStatus.available && (
            <View style={styles.lanHelp}>
              <Text style={[styles.lanHelpText, isDark ? darkStyles.secondaryText : null]}>
                {tKey(LAN_PERMISSION_HELP)}
              </Text>
              <Pressable
                accessibilityRole='button'
                style={({ pressed }) => [
                  styles.secondaryButton,
                  pressed ? styles.rowPressed : null
                ]}
                onPress={() => offerPermissionSettings(tKey(LAN_PERMISSION_TITLE), tKey(LAN_PERMISSION_HELP))}
              >
                <Text style={[
                  styles.secondaryButtonText,
                  isDark ? darkStyles.primaryText : null
                ]}>
                  {t('Open settings')}
                </Text>
              </Pressable>
            </View>
          )}
          {lanStatus?.publicKey && (
            <Text style={[styles.keyText, isDark ? darkStyles.primaryText : null]}>
              {t('Local peer: {key}', { key: lanStatus.publicKey })}
            </Text>
          )}
          <Pressable
            accessibilityRole='button'
            style={({ pressed }) => [
              styles.secondaryButton,
              pressed ? styles.rowPressed : null
            ]}
            onPress={() => void refreshStatus()}
          >
            <Text style={[
              styles.secondaryButtonText,
              isDark ? darkStyles.primaryText : null
            ]}>
              {t('Refresh peers')}
            </Text>
          </Pressable>
        </View>
      </SettingsSection>

      <SettingsSection title={t('Discoverable peers ({count})', { count: peers.length })}>
        {peers.length === 0 ? (
          <View style={styles.lanEmptyState}>
            <Text style={[styles.placeholderTitle, isDark ? darkStyles.primaryText : null]}>
              {t('No peers discovered yet')}
            </Text>
            <Text style={[styles.helperText, isDark ? darkStyles.secondaryText : null]}>
              {t('Open PeerSky on another device connected to the same Wi-Fi network. Neither one needs the internet: you can chat and share files with both of them offline.')}
            </Text>
          </View>
        ) : peers.map((peer, index) => (
          <View
            key={peer.publicKey}
            style={[
              styles.lanPeer,
              index > 0 ? styles.rowDivider : null,
              index > 0 && isDark ? darkStyles.divider : null
            ]}
          >
            <View style={styles.lanTitleRow}>
              <Text style={[styles.lanPeerTitle, isDark ? darkStyles.primaryText : null]}>
                {peer.host}:{peer.port || t('unknown')}
              </Text>
              <Text style={peer.connected || peer.reachable ? styles.lanReachable : styles.lanDiscovered}>
                {peer.connected ? t('Connected') : peer.reachable ? t('Reachable') : t('Discovered')}
              </Text>
            </View>
            <Text style={[styles.keyText, isDark ? darkStyles.primaryText : null]}>
              {peer.publicKey}
            </Text>
            <Text style={[styles.helperText, isDark ? darkStyles.secondaryText : null]}>
              {t('Shared topics: {topics} | Connections: {connections} | Last seen: {time}', {
                topics: peer.sharedTopics,
                connections: peer.activeConnections,
                time: new Date(peer.lastSeen).toLocaleTimeString()
              })}
            </Text>
          </View>
        ))}
      </SettingsSection>
    </View>
  )
}


async function withTimeout<T> (promise: Promise<T>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null

  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(t('LAN status request timed out'))), timeoutMs)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}


function AboutSettings({
  onOpenUrl,
  onOpenLicenses
}: {
  onOpenUrl: (url: string) => void
  onOpenLicenses: () => void
}) {
  const isDark = useSettingsDarkMode()
  // One address for everything: feedback, a bug, or content that needs taking
  // down. A GitHub account is not a fair thing to ask for any of those. The
  // version rides in the subject so a report says which build it came from.
  const feedbackMailUrl = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(
    `Feedback for PeerSky ${Constants.expoConfig?.version || 'unknown'}`
  )}`

  return (
    <View style={[styles.pageContent, isDark ? darkStyles.page : null]}>
      <SettingsSection title='PeerSky Mobile'>
        <View style={styles.aboutRow}>
          <SettingCopy
            title='PeerSky'
            description={t('Version {version}', { version: Constants.expoConfig?.version || t('unknown') })}
          />
        </View>
        <Pressable accessibilityRole='link' style={styles.linkRow} onPress={() => onOpenUrl(REPOSITORY_URL)}>
          <Text style={[styles.linkText, isDark ? darkStyles.primaryText : null]}>{t('Source code')}</Text>
          <ChevronRightIcon
            width={16}
            height={16}
            color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'}
          />
        </Pressable>
        <Pressable accessibilityRole='button' style={styles.linkRow} onPress={onOpenLicenses}>
          <Text style={[styles.linkText, isDark ? darkStyles.primaryText : null]}>{t('Open-source licenses')}</Text>
          <ChevronRightIcon
            width={16}
            height={16}
            color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'}
          />
        </Pressable>
        <Pressable accessibilityRole='link' style={styles.linkRow} onPress={() => onOpenUrl(feedbackMailUrl)}>
          <Text style={[styles.linkText, isDark ? darkStyles.primaryText : null]}>{t('Send feedback')}</Text>
          <ChevronRightIcon
            width={16}
            height={16}
            color={isDark ? BROWSER_PALETTES.dark.mutedText : '#8190a7'}
          />
        </Pressable>
      </SettingsSection>
    </View>
  )
}

function getSettingsPageTitle(page: Exclude<SettingsPage, 'main'>) {
  const entry = SETTINGS_PAGES.find((item) => item.id === page)
  return entry ? tKey(entry.title) : t('Settings')
}

function useReducedMotion() {
  const [reduceMotion, setReduceMotion] = useState(true)

  useEffect(() => {
    let active = true
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(enabled)
      })
      .catch((error) => {
        console.warn('Failed reading reduced-motion preference:', error)
      })
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion
    )

    return () => {
      active = false
      subscription.remove()
    }
  }, [])

  return reduceMotion
}

const styles = StyleSheet.create({
  transition: {
    flex: 1
  },
  screen: {
    backgroundColor: '#ffffff',
    flex: 1
  },
  scroll: {
    flex: 1
  },
  scrollContent: {
    flexGrow: 1
  },
  homeHeader: {
    alignItems: 'center',
    borderBottomColor: '#dbe3ef',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 12
  },
  title: {
    color: '#151821',
    fontSize: 20,
    fontWeight: '800'
  },
  menu: {
    backgroundColor: '#ffffff',
    overflow: 'hidden'
  },
  menuRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 13,
    minHeight: 74,
    paddingHorizontal: 16,
    paddingVertical: 11
  },
  menuIcon: {
    alignItems: 'center',
    backgroundColor: '#edf5ff',
    borderRadius: 12,
    height: 42,
    justifyContent: 'center',
    width: 42
  },
  lanHelp: {
    gap: 10,
    marginTop: 4
  },
  lanHelpText: {
    color: '#657086',
    fontSize: 13,
    lineHeight: 19
  },
  menuIconImage: {
    height: 26,
    width: 26
  },
  rowDivider: {
    borderTopColor: '#e7ebf1',
    borderTopWidth: 1
  },
  rowPressed: {
    opacity: 0.65
  },
  subpageHeader: {
    alignItems: 'center',
    borderBottomColor: '#dbe3ef',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 12
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 12,
    height: 42,
    justifyContent: 'center',
    width: 42
  },
  subpageTitle: {
    color: '#151821',
    fontSize: 18,
    fontWeight: '800'
  },
  pageContent: {
    backgroundColor: '#f5f8fc',
    flexGrow: 1
  },
  aboutRow: {
    padding: 16
  },
  // The top border is the line between one row and the next, so the first row
  // in a card leaves it off: the card's own edge is already there and two of
  // them read as a thick rule.
  linkRow: {
    alignItems: 'center',
    borderTopColor: '#e6ecf5',
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 16
  },
  linkText: {
    color: '#1f2a44',
    fontSize: 14,
    fontWeight: '600'
  },
  keyText: {
    color: '#1f2a44',
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 18
  },
  secondaryButton: {
    alignItems: 'center',
    backgroundColor: 'transparent',
    borderColor: '#d8e0ec',
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: 14
  },
  secondaryButtonText: {
    color: '#1f2a44',
    fontSize: 14,
    fontWeight: '800'
  },
  // Reads the same in both themes: it sits on the secondary button, which
  // stays light, and this is a destructive action either way.
  helperText: {
    color: '#687086',
    fontSize: 12,
    lineHeight: 17
  },
  lanSummary: {
    gap: 12,
    padding: 16
  },
  lanTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between'
  },
  lanEmptyState: {
    gap: 7,
    padding: 20
  },
  lanPeer: {
    gap: 8,
    padding: 16
  },
  lanPeerTitle: {
    color: '#1f2a44',
    fontSize: 15,
    fontWeight: '800'
  },
  lanReachable: {
    color: '#24713a',
    fontSize: 12,
    fontWeight: '800'
  },
  lanDiscovered: {
    color: '#9a6200',
    fontSize: 12,
    fontWeight: '800'
  },
  placeholderTitle: {
    color: '#1f2a44',
    fontSize: 16,
    fontWeight: '800'
  },
  errorBanner: {
    backgroundColor: '#fff1f3',
    borderBottomColor: '#efb8c2',
    borderBottomWidth: 1,
    paddingHorizontal: 20,
    paddingVertical: 12
  },
  errorText: {
    color: '#8f2940',
    fontSize: 13,
    lineHeight: 18
  },
})

const darkStyles = StyleSheet.create({
  screen: {
    backgroundColor: BROWSER_PALETTES.dark.shell
  },
  page: {
    backgroundColor: BROWSER_PALETTES.dark.shell
  },
  surface: {
    backgroundColor: BROWSER_PALETTES.dark.surface
  },
  menuIcon: {
    backgroundColor: BROWSER_PALETTES.dark.selectedBackground
  },
  header: {
    backgroundColor: BROWSER_PALETTES.dark.surface,
    borderBottomColor: BROWSER_PALETTES.dark.border
  },
  divider: {
    borderTopColor: BROWSER_PALETTES.dark.border
  },
  primaryText: {
    color: BROWSER_PALETTES.dark.text
  },
  secondaryText: {
    color: BROWSER_PALETTES.dark.mutedText
  },
})
