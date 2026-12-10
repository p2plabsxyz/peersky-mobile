import { useEffect, useRef, useState } from 'react'
import { File, Paths } from 'expo-file-system'
import {
  DEFAULT_BROWSER_PREFERENCES,
  nextHyperdriveViewerEpoch,
  parseBrowserPreferences,
  serializeBrowserPreferences
} from './browser-preferences.mjs'
import { normalizeCustomSearchUrl } from '../browser-shell.mjs'
import { t } from '../i18n/i18n.mjs'
import { isAISettingOn } from '../ai/ai-setting'

export type SearchEngine =
  | 'duckduckgo'
  | 'duckduckgo-noai'
  | 'startpage'
  | 'ecosia'
  | 'kagi'
  | 'custom'
export type AddressBarPosition = 'top' | 'bottom'
export type BrowserTheme = 'system' | 'light' | 'dark'
export type ExternalLinkBehavior = 'ask' | 'allow' | 'block'
export type WebsiteTextScale = 80 | 100 | 120 | 150
export type PublishingDecision = 'allow' | 'block'
export type ToolbarButton =
  | 'bookmark'
  | 'favourite'
  | 'bookmarks'
  | 'burn'
  | 'downloads'
  | 'history'
  | 'home'
  | 'incognito'
  | 'new-tab'
  | 'settings'
  | 'share'
  | 'zoom'

export type AppLogoColor = string

export type AddressBarButton =
  | 'share'
  | 'bookmark'
  | 'favourite'
  | 'reader'
  | 'send'
  | 'zoom'
  | 'desktop'
  | 'print'
  | 'new-tab'
  | 'none'

export type BrowserPreferences = {
  addressBarButton: AddressBarButton
  addressBarPosition: AddressBarPosition
  appLogoColor: AppLogoColor
  contentBlockingEnabled: boolean
  customSearchUrl: string
  downloadOnlyOnWifi: boolean
  enforceManualPageZoom: boolean
  externalLinkBehavior: ExternalLinkBehavior
  forceDarkWebsites: boolean
  // See nextHyperdriveViewerEpoch in browser-preferences.mjs. 0 is none yet.
  hyperdriveViewerEpoch: number
  // 'system', or a code from LANGUAGES in i18n/languages.mjs.
  language: string
  publishingSites: Record<string, PublishingDecision>
  searchEngine: SearchEngine
  // '' | 'on' | 'off' | 'moved': what the engine was last set for, AI on or
  // off (searchEngineForAI in browser-preferences.mjs).
  searchEngineAI: string
  searchSuggestionsEnabled: boolean
  showFullAddress: boolean
  theme: BrowserTheme
  toolbarButton: ToolbarButton
  websiteTextScale: WebsiteTextScale
  youtubeAdBlockingEnabled: boolean
}

export function useBrowserPreferences () {
  const [preferences, setPreferences] = useState<BrowserPreferences>(
    DEFAULT_BROWSER_PREFERENCES as BrowserPreferences
  )
  const preferencesRef = useRef(preferences)
  const [isReady, setIsReady] = useState(false)
  const [persistenceError, setPersistenceError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function loadPreferences () {
      try {
        const file = getPreferencesFile()
        if (!file.exists) return

        const restored = parseBrowserPreferences(await file.text()) as BrowserPreferences
        if (!cancelled) {
          preferencesRef.current = restored
          setPreferences(restored)
        }
      } catch (error) {
        console.error('Failed loading browser preferences:', error)
        if (!cancelled) setPersistenceError(t('Unable to load browser preferences. Defaults are being used.'))
      } finally {
        if (!cancelled) setIsReady(true)
      }
    }

    void loadPreferences()
    return () => {
      cancelled = true
    }
  }, [])

  function updatePreferences (patch: Partial<BrowserPreferences>) {
    if (!isReady) {
      setPersistenceError(t('Browser preferences are still loading. Try again in a moment.'))
      return false
    }

    const nextPreferences = { ...preferencesRef.current, ...patch }
    try {
      writePreferences(nextPreferences)
      preferencesRef.current = nextPreferences
      setPreferences(nextPreferences)
      setPersistenceError(null)
      return true
    } catch (error) {
      console.error('Failed saving browser preferences:', error)
      setPersistenceError(t('Unable to save this preference. Your previous setting is unchanged.'))
      return false
    }
  }

  return {
    isReady,
    persistenceError,
    preferences,
    setAddressBarPosition: (addressBarPosition: AddressBarPosition) => {
      return updatePreferences({ addressBarPosition })
    },
    setContentBlockingEnabled: (contentBlockingEnabled: boolean) => {
      return updatePreferences({ contentBlockingEnabled })
    },
    setCustomSearchEngine: (customSearchUrl: string) => {
      const normalizedUrl = normalizeCustomSearchUrl(customSearchUrl)
      if (!normalizedUrl) return false
      return updatePreferences({
        customSearchUrl: normalizedUrl,
        searchEngine: 'custom',
        searchEngineAI: pickedFor()
      })
    },
    setDownloadOnlyOnWifi: (downloadOnlyOnWifi: boolean) => {
      return updatePreferences({ downloadOnlyOnWifi })
    },
    setEnforceManualPageZoom: (enforceManualPageZoom: boolean) => {
      return updatePreferences({ enforceManualPageZoom })
    },
    setExternalLinkBehavior: (externalLinkBehavior: ExternalLinkBehavior) => {
      return updatePreferences({ externalLinkBehavior })
    },
    setForceDarkWebsites: (forceDarkWebsites: boolean) => {
      return updatePreferences({ forceDarkWebsites })
    },
    setLanguage: (language: string) => {
      return updatePreferences({ language })
    },
    setAddressBarButton: (addressBarButton: AddressBarButton) => {
      return updatePreferences({ addressBarButton })
    },
    setSearchSuggestionsEnabled: (searchSuggestionsEnabled: boolean) => {
      return updatePreferences({ searchSuggestionsEnabled })
    },
    // null forgets the answer, so the site asks again next time.
    setPublishingSite: (siteId: string, decision: PublishingDecision | null) => {
      const publishingSites = { ...preferencesRef.current.publishingSites }
      if (decision) publishingSites[siteId] = decision
      else delete publishingSites[siteId]
      return updatePreferences({ publishingSites })
    },
    setAppLogoColor: (appLogoColor: AppLogoColor) => {
      return updatePreferences({ appLogoColor })
    },
    // The Hyperdrive viewer empties its cache the next time it opens.
    bumpHyperdriveViewerEpoch: () => {
      return updatePreferences({
        hyperdriveViewerEpoch: nextHyperdriveViewerEpoch(preferencesRef.current.hyperdriveViewerEpoch)
      })
    },
    // Picked by the person: AI going on or off leaves it as it is.
    setSearchEngine: (searchEngine: SearchEngine) => {
      return updatePreferences({ searchEngine, searchEngineAI: pickedFor() })
    },
    // AI went on or off: the engine follows (searchEngineForAI).
    setSearchEngineForAI: (patch: { searchEngine?: string, searchEngineAI?: string }) => {
      return Object.keys(patch).length > 0 ? updatePreferences(patch as Partial<BrowserPreferences>) : true
    },
    setShowFullAddress: (showFullAddress: boolean) => {
      return updatePreferences({ showFullAddress })
    },
    setTheme: (theme: BrowserTheme) => {
      return updatePreferences({ theme })
    },
    setToolbarButton: (toolbarButton: ToolbarButton) => {
      return updatePreferences({ toolbarButton })
    },
    setWebsiteTextScale: (websiteTextScale: WebsiteTextScale) => {
      return updatePreferences({ websiteTextScale })
    },
    setYoutubeAdBlockingEnabled: (youtubeAdBlockingEnabled: boolean) => {
      return updatePreferences({ youtubeAdBlockingEnabled })
    }
  }
}

function pickedFor () {
  return isAISettingOn() ? 'on' : 'off'
}

function getPreferencesFile () {
  return new File(Paths.document, 'browser-preferences.json')
}

/**
 * A restore puts its own copy of the preferences in place, after the screen
 * holding the old ones has gone, so the viewer's epoch moves on in the file
 * itself. Only the epoch changes: the rest is what the restore brought.
 */
export function bumpSavedHyperdriveViewerEpoch () {
  try {
    const file = getPreferencesFile()
    const saved = parseBrowserPreferences(file.exists ? file.textSync() : null) as BrowserPreferences
    writePreferences({
      ...saved,
      hyperdriveViewerEpoch: nextHyperdriveViewerEpoch(saved.hyperdriveViewerEpoch)
    })
    return true
  } catch (error) {
    console.error('Failed moving the Hyperdrive viewer on after a restore:', error)
    return false
  }
}

function writePreferences (preferences: BrowserPreferences) {
  const file = getPreferencesFile()
  if (!file.exists) file.create({ intermediates: true })
  file.write(serializeBrowserPreferences(preferences))
}
