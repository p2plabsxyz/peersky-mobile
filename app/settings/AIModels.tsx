import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { RPC_AI_MODEL_FIND } from '../../backend/rpc/commands.mjs'
import type { AICallRpc, AIPhoneModel } from '../ai/ai-types'
import { BROWSER_PALETTES } from '../browser-appearance.mjs'
import { t } from '../i18n/i18n.mjs'
import { isTablet } from '../tablet'
import { useSettingsDarkMode, useSettingsReveal } from './SettingsUI'
import {
  aiDeviceWords,
  aiDownloadPercent,
  aiModelSections,
  describeAIModelError,
  formatAIDownloads,
  formatAIModelSize,
  shapeAIModelFiles,
  shapeAIModelSearch
} from './ai-state.mjs'
import RobotIcon from '../../assets/icons/robot.svg'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import DownloadIcon from '../../assets/icons/bootstrap/download.svg'
import TrashIcon from '../../assets/icons/bootstrap/trash.svg'

const ACCENT = '#1f6fd1'
const DANGER = '#c62f45'
// Typing waits this long before it searches, as on the desktop.
const SEARCH_DELAY_MS = 350

type SearchResult = { repo: string, downloads: number, gated: boolean }
type RepoFile = { id: string, file: string, name: string, quant: string, bytes: number, fits: boolean, downloaded: boolean }
type RepoState = { open: boolean, loading: boolean, error: string, gated: boolean, files: RepoFile[] }

export type ModelDownload = { id: string } | { repo: string, file: string, name: string, bytes: number }

/**
 * Settings > Local AI's models, sized for a phone: the ones on it, with the
 * one new chats start with, the ones coming in with their progress, the
 * recommended ones it has the memory for, and a search of Hugging Face for
 * the rest, GGUF only. Each download is checked against its SHA-256 before
 * it is used (backend/ai/models.mjs).
 */
export function AIModels ({
  call,
  models,
  budget,
  busyId,
  chosen,
  onChoose,
  onDownload,
  onCancel,
  onRemove
}: {
  call: AICallRpc
  models: AIPhoneModel[]
  budget: number
  busyId: string | null
  // The model new chats start with, '' for Automatic.
  chosen: string
  onChoose: (id: string) => void
  onDownload: (model: ModelDownload) => void
  onCancel: (id: string) => void
  onRemove: (model: AIPhoneModel) => void
}) {
  const isDark = useSettingsDarkMode()
  const sections = aiModelSections({ models }) as { onPhone: AIPhoneModel[], coming: AIPhoneModel[], recommended: AIPhoneModel[] }
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [results, setResults] = useState<SearchResult[] | null>(null)
  const [repos, setRepos] = useState<Record<string, RepoState>>({})
  const searchRef = useRef(0)
  const repoRef = useRef(0)
  const mountedRef = useRef(true)
  useEffect(() => () => { mountedRef.current = false }, [])
  // The model just asked for. Once its row is up under Downloading, the page
  // goes to it, as on the desktop, unless it is all on screen already.
  const reveal = useSettingsReveal()
  const downloadsRef = useRef<View>(null)
  const showDownloadRef = useRef<string | null>(null)

  // Live, a moment after typing stops: the newest search wins.
  useEffect(() => {
    const id = ++searchRef.current
    const text = query.trim()
    if (text.length < 2) {
      setResults(null)
      setSearching(false)
      setSearchError('')
      return
    }
    setSearching(true)
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const reply = await call(RPC_AI_MODEL_FIND, { op: 'search', query: text })
          if (!mountedRef.current || id !== searchRef.current) return
          if (!reply?.ok) {
            setSearchError(t('Hugging Face could not be reached. Try again.'))
            setResults([])
          } else {
            setSearchError('')
            setResults(shapeAIModelSearch(reply) as SearchResult[])
            setRepos({})
          }
        } catch {
          if (mountedRef.current && id === searchRef.current) setSearchError(t('Hugging Face could not be reached. Try again.'))
        } finally {
          if (mountedRef.current && id === searchRef.current) setSearching(false)
        }
      })()
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [call, query])

  async function toggleRepo (repo: string) {
    const current = repos[repo]
    if (current && !current.loading) {
      setRepos((all) => ({ ...all, [repo]: { ...current, open: !current.open } }))
      if (current.open || !current.error) return
    }
    const id = ++repoRef.current
    setRepos((all) => ({ ...all, [repo]: { open: true, loading: true, error: '', gated: false, files: [] } }))
    let next: RepoState
    try {
      const reply = await call(RPC_AI_MODEL_FIND, { op: 'files', repo })
      const shaped = shapeAIModelFiles(reply) as { gated: boolean, files: RepoFile[] }
      next = reply?.ok
        ? { open: true, loading: false, error: '', gated: shaped.gated, files: shaped.files }
        : { open: true, loading: false, error: t('Hugging Face could not be reached. Try again.'), gated: false, files: [] }
    } catch {
      next = { open: true, loading: false, error: t('Hugging Face could not be reached. Try again.'), gated: false, files: [] }
    }
    if (!mountedRef.current || id !== repoRef.current) return
    setRepos((all) => ({ ...all, [repo]: next }))
  }

  function startDownload (target: ModelDownload, id: string) {
    showDownloadRef.current = id
    // The keyboard of a search would cover the page it goes back up.
    Keyboard.dismiss()
    onDownload(target)
  }

  function download (repo: string, file: RepoFile) {
    startDownload({ repo, file: file.file, name: [file.name, file.quant].filter(Boolean).join(' '), bytes: file.bytes }, file.id)
    // The search has done its job: it clears, ready for the next one.
    setQuery('')
    setResults(null)
    setRepos({})
  }

  // Called as each row under Downloading is laid out, the new one first.
  function showDownload (model: AIPhoneModel) {
    // One that failed at once says why at the top of the page instead.
    if (showDownloadRef.current !== model.id || model.download?.state === 'failed') return
    showDownloadRef.current = null
    reveal(downloadsRef.current, { ifHidden: true })
  }

  const text = isDark ? BROWSER_PALETTES.dark.text : '#1f2a44'
  const muted = isDark ? BROWSER_PALETTES.dark.mutedText : '#687086'
  const accent = isDark ? '#8fc1ff' : ACCENT
  const divider = isDark ? darkStyles.divider : null
  const onPhone = sections.onPhone
  const words = aiDeviceWords(isTablet())

  return (
    <View>
      {onPhone.length > 0 && (
        <>
          <Text style={[styles.subhead, { color: muted }]}>{words.on}</Text>
          <ChoiceRow
            title={t('Automatic')}
            detail={t('Picks a model for each question')}
            selected={!onPhone.some((model) => model.id === chosen)}
            onPress={() => onChoose('')}
          />
          {onPhone.map((model) => (
            <ChoiceRow
              key={model.id}
              title={modelTitle(model)}
              detail={[formatAIModelSize(model.bytes), model.repo].filter(Boolean).join(' · ')}
              selected={model.id === chosen}
              busy={busyId === model.id}
              onPress={() => onChoose(model.id)}
              onRemove={() => onRemove(model)}
            />
          ))}
        </>
      )}

      {sections.coming.length > 0 && (
        <View ref={downloadsRef} collapsable={false}>
          <Text style={[styles.subhead, { color: muted }]}>{t('Downloading')}</Text>
          {sections.coming.map((model, index) => {
            const job = model.download
            const failed = job?.state === 'failed'
            const detail = job?.state === 'checking'
              ? t('Checking the file')
              : failed
                ? describeAIModelError(job?.error)
                : t('Downloading, {percent}%', { percent: aiDownloadPercent(job) })
            return (
              <View key={model.id} style={[styles.row, index > 0 ? [styles.divider, divider] : null]} onLayout={() => showDownload(model)}>
                <View style={styles.copy}>
                  <Text style={[styles.title, { color: text }]}>{modelTitle(model)}</Text>
                  <Text style={[styles.detail, { color: failed ? DANGER : muted }]}>{[formatAIModelSize(model.bytes), detail].filter(Boolean).join(' · ')}</Text>
                  {job?.state === 'downloading' && (
                    <View style={[styles.track, isDark ? darkStyles.track : null]}>
                      <View style={[styles.bar, { width: `${aiDownloadPercent(job)}%` }]} />
                    </View>
                  )}
                </View>
                {job?.state === 'checking'
                  ? <ActivityIndicator size='small' />
                  : failed
                    ? (
                      <View style={styles.actions}>
                        <SmallButton primary label={t('Try again')} onPress={() => onDownload({ id: model.id })} />
                        <Pressable accessibilityLabel={t('Remove')} accessibilityRole='button' hitSlop={8} onPress={() => onRemove(model)}>
                          <TrashIcon width={18} height={18} color={DANGER} />
                        </Pressable>
                      </View>
                      )
                    : <SmallButton label={t('Stop')} onPress={() => onCancel(model.id)} />}
              </View>
            )
          })}
        </View>
      )}

      <Text style={[styles.subhead, { color: muted }]}>{words.recommended}</Text>
      {budget > 0 && (
        <Text style={[styles.note, { color: muted }]}>{words.memory(formatAIModelSize(budget))}</Text>
      )}
      {sections.recommended.length === 0
        ? (
          <Text style={[styles.note, { color: muted }]}>
            {onPhone.length > 0 || sections.coming.length > 0
              ? words.haveAll
              : words.noneFits}
          </Text>
          )
        : sections.recommended.map((model, index) => (
          <View key={model.id} style={[styles.row, index > 0 ? [styles.divider, divider] : null]}>
            <RobotIcon width={20} height={20} color={muted} />
            <View style={styles.copy}>
              <Text style={[styles.title, { color: text }]}>{modelTitle(model)}</Text>
              <Text style={[styles.detail, { color: muted }]}>
                {[formatAIModelSize(model.bytes), model.recommended ? words.bestFit : words.fits].join(' · ')}
              </Text>
            </View>
            {busyId === model.id
              ? <ActivityIndicator size='small' />
              : <SmallButton primary icon label={t('Download')} onPress={() => startDownload({ id: model.id }, model.id)} />}
          </View>
        ))}

      <Text style={[styles.subhead, { color: muted }]}>{t('Search Hugging Face')}</Text>
      <TextInput
        accessibilityLabel={t('Search Hugging Face')}
        autoCapitalize='none'
        autoComplete='off'
        autoCorrect={false}
        clearButtonMode='while-editing'
        importantForAutofill='no'
        maxLength={100}
        placeholder={t('Model name, such as qwen or gemma')}
        placeholderTextColor={isDark ? '#7b8494' : '#6f7484'}
        returnKeyType='search'
        style={[styles.search, isDark ? darkStyles.search : null]}
        textContentType='none'
        value={query}
        onChangeText={setQuery}
      />
      <Text style={[styles.note, { color: muted }]}>{words.searchNote}</Text>
      {searching && <ActivityIndicator style={styles.spinner} />}
      {!searching && searchError !== '' && <Text style={[styles.note, styles.error]}>{searchError}</Text>}
      {!searching && searchError === '' && results !== null && results.length === 0 && (
        <Text style={[styles.note, { color: muted }]}>{t('No GGUF models found.')}</Text>
      )}
      {!searching && results !== null && results.map((result, index) => {
        const repo = repos[result.repo]
        const open = repo?.open === true
        return (
          <View key={result.repo} style={index > 0 ? [styles.divider, divider] : null}>
            <Pressable
              accessibilityRole='button'
              accessibilityState={{ expanded: open }}
              style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
              onPress={() => void toggleRepo(result.repo)}
            >
              <View style={styles.copy}>
                <Text numberOfLines={2} style={[styles.title, { color: text }]}>{result.repo}</Text>
                <Text style={[styles.detail, { color: muted }]}>
                  {[formatAIDownloads(result.downloads), result.gated ? t('Needs a Hugging Face login') : ''].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <ChevronRightIcon width={14} height={14} color={muted} style={open ? styles.chevronOpen : null} />
            </Pressable>
            {open && repo?.loading && <ActivityIndicator style={styles.spinner} />}
            {open && repo && !repo.loading && repo.error !== '' && <Text style={[styles.note, styles.error]}>{repo.error}</Text>}
            {open && repo && !repo.loading && repo.error === '' && repo.files.length === 0 && (
              <Text style={[styles.note, { color: muted }]}>{words.noGguf}</Text>
            )}
            {open && repo && !repo.loading && repo.files.map((file) => {
              const coming = models.some((model) => model.id === file.id && model.download && model.download.state !== 'failed')
              const have = file.downloaded || models.some((model) => model.id === file.id && model.downloaded)
              return (
                <View key={file.id} style={[styles.row, styles.fileRow]}>
                  <View style={styles.copy}>
                    <Text style={[styles.title, { color: text }]}>{file.quant || file.name}</Text>
                    <Text style={[styles.detail, { color: muted }]}>{formatAIModelSize(file.bytes)}</Text>
                    <Text style={[styles.fit, file.fits ? styles.fitGood : styles.fitBad]}>
                      {file.fits ? words.fits : words.tooBig}
                    </Text>
                  </View>
                  {have
                    ? <CheckIcon width={18} height={18} color={accent} accessibilityLabel={words.on} />
                    : coming
                      ? <ActivityIndicator size='small' />
                      : (
                        <SmallButton
                          primary
                          icon
                          disabled={!file.fits || repo.gated || budget <= 0}
                          label={t('Download')}
                          onPress={() => download(result.repo, file)}
                        />
                        )}
                </View>
              )
            })}
          </View>
        )
      })}
    </View>
  )
}

function modelTitle (model: { name: string, quant: string }) {
  return [model.name, model.quant].filter(Boolean).join(' ')
}

function ChoiceRow ({
  title,
  detail,
  selected,
  busy = false,
  onPress,
  onRemove
}: {
  title: string
  detail: string
  selected: boolean
  busy?: boolean
  onPress: () => void
  onRemove?: () => void
}) {
  const isDark = useSettingsDarkMode()
  const text = isDark ? BROWSER_PALETTES.dark.text : '#1f2a44'
  const muted = isDark ? BROWSER_PALETTES.dark.mutedText : '#687086'
  return (
    <View style={[styles.row, styles.divider, isDark ? darkStyles.divider : null]}>
      <Pressable
        accessibilityRole='radio'
        accessibilityState={{ selected }}
        style={({ pressed }) => [styles.choice, pressed ? styles.pressed : null]}
        onPress={onPress}
      >
        <View style={[styles.radio, selected ? styles.radioOn : null]}>
          {selected && <View style={styles.radioDot} />}
        </View>
        <View style={styles.copy}>
          <Text style={[styles.title, { color: text }]}>{title}</Text>
          {detail !== '' && <Text numberOfLines={1} style={[styles.detail, { color: muted }]}>{detail}</Text>}
        </View>
      </Pressable>
      {busy
        ? <ActivityIndicator size='small' />
        : onRemove
          ? (
            <Pressable accessibilityLabel={t('Remove')} accessibilityRole='button' hitSlop={8} onPress={onRemove}>
              <TrashIcon width={18} height={18} color={DANGER} />
            </Pressable>
            )
          : null}
    </View>
  )
}

function SmallButton ({ label, primary = false, icon = false, disabled = false, onPress }: { label: string, primary?: boolean, icon?: boolean, disabled?: boolean, onPress: () => void }) {
  const isDark = useSettingsDarkMode()
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed }) => [
        primary ? styles.buttonPrimary : [styles.button, isDark ? darkStyles.button : null],
        disabled ? styles.disabled : null,
        pressed ? styles.pressed : null
      ]}
      onPress={onPress}
    >
      {icon && <DownloadIcon width={14} height={14} color='#ffffff' />}
      <Text style={primary ? styles.buttonPrimaryText : [styles.buttonText, isDark ? darkStyles.text : null]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  // Room under each heading, so it does not sit on the first row's line.
  subhead: { fontSize: 12, fontWeight: '800', letterSpacing: 0.3, paddingBottom: 8, paddingHorizontal: 20, paddingTop: 14, textTransform: 'uppercase' },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 56, paddingHorizontal: 20, paddingVertical: 10 },
  fileRow: { paddingLeft: 32 },
  divider: { borderTopColor: '#e1e7f0', borderTopWidth: 1 },
  copy: { flex: 1, gap: 3 },
  choice: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 12 },
  title: { fontSize: 15, fontWeight: '700' },
  detail: { fontSize: 12, lineHeight: 17 },
  note: { fontSize: 12, lineHeight: 17, paddingBottom: 6, paddingHorizontal: 20, paddingTop: 6 },
  error: { color: DANGER },
  fit: { alignSelf: 'flex-start', borderRadius: 6, fontSize: 11, fontWeight: '800', overflow: 'hidden', paddingHorizontal: 6, paddingVertical: 2 },
  fitGood: { backgroundColor: '#e3f5ea', color: '#1d6b3f' },
  fitBad: { backgroundColor: '#fde8ec', color: '#8f2740' },
  // A border that shows on the white page, so the box reads as a box.
  search: { backgroundColor: '#f7f9fc', borderColor: '#c3cddb', borderRadius: 10, borderWidth: 1, color: '#1f2a44', fontSize: 16, marginHorizontal: 16, marginTop: 8, paddingHorizontal: 12, paddingVertical: 10 },
  spinner: { marginVertical: 12 },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  track: { backgroundColor: '#e1e7f0', borderRadius: 3, height: 6, marginTop: 6, overflow: 'hidden' },
  bar: { backgroundColor: ACCENT, height: 6 },
  actions: { alignItems: 'center', flexDirection: 'row', gap: 14 },
  radio: { alignItems: 'center', borderColor: '#9aa7ba', borderRadius: 10, borderWidth: 2, height: 20, justifyContent: 'center', width: 20 },
  radioOn: { borderColor: ACCENT },
  radioDot: { backgroundColor: ACCENT, borderRadius: 5, height: 10, width: 10 },
  button: { alignItems: 'center', backgroundColor: '#ffffff', borderColor: '#d5deeb', borderRadius: 10, borderWidth: 1, justifyContent: 'center', minHeight: 36, paddingHorizontal: 14 },
  buttonText: { color: '#1f2a44', fontSize: 14, fontWeight: '700' },
  buttonPrimary: { alignItems: 'center', backgroundColor: ACCENT, borderRadius: 10, flexDirection: 'row', gap: 6, justifyContent: 'center', minHeight: 36, paddingHorizontal: 14 },
  buttonPrimaryText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 }
})

const darkStyles = StyleSheet.create({
  divider: { borderTopColor: BROWSER_PALETTES.dark.border },
  track: { backgroundColor: BROWSER_PALETTES.dark.border },
  search: { backgroundColor: BROWSER_PALETTES.dark.button, borderColor: '#52525b', color: BROWSER_PALETTES.dark.text },
  button: { backgroundColor: BROWSER_PALETTES.dark.surface, borderColor: BROWSER_PALETTES.dark.border },
  text: { color: BROWSER_PALETTES.dark.text }
})
