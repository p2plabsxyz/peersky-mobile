import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  FlatList,
  Image,
  KeyboardAvoidingView,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { loadHyperdriveRecents } from '../hyperdrive/recents-store'
import { t } from '../i18n/i18n.mjs'
import { getRuntimeAppIconSource, getRuntimeAppTitle, type RuntimeTab } from '../internal-apps'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { shareLink } from '../share'
import { isTablet } from '../tablet'
import {
  AGENT_EMOJI,
  AGENT_ICON_IDS,
  AGENT_LIMITS,
  AGENT_STYLE_KINDS,
  AGENT_SWITCHES,
  agentDriveItem,
  agentFromDraft,
  agentLinkFrom,
  agentPicture,
  agentStyleLabel,
  agentSwitchLabel,
  describeAgentKnows,
  describeAgentModel,
  describeAgentSaveError,
  newAgentDraft
} from './agent-words.mjs'
import { type Agent, agentCall, type AgentKnows, type AgentModelPick } from './agents-client'
import type { AIChatColors } from './ai-colors'
import type { AICallRpc } from './ai-types'
import { AgentPicture } from './AgentParts'
import { getAIMemory } from './ai-memory-store'
import { pickFiles } from './attachments-read'
import { agentEmojiEntries, emojiName, findAgentEmoji } from './agent-emoji.mjs'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import SmileIcon from '../../assets/icons/bootstrap/emoji-smile.svg'
import FileTextIcon from '../../assets/icons/bootstrap/file-text.svg'
import FolderIcon from '../../assets/icons/bootstrap/folder.svg'
import LinkIcon from '../../assets/icons/bootstrap/link-45deg.svg'
import PlusIcon from '../../assets/icons/bootstrap/plus-lg.svg'
import ShareIcon from '../../assets/icons/bootstrap/share.svg'
import TrashIcon from '../../assets/icons/bootstrap/trash.svg'
import XIcon from '../../assets/icons/bootstrap/x-lg.svg'

// The one screen an agent is made and changed on: its name and picture, its
// instructions, what it knows, what it may do, its model, memory, starters
// and answer style. Save sends it to the backend, which checks every field
// again (backend/ai/agents.mjs). Share gives an invite; Delete agent takes
// it off the phone with its chats and what it remembers.

// What opens the editor: a new agent, one to change by its id, or a draft
// to check and save (made from a chat).
export type AgentEditorTarget =
  | { mode: 'new' }
  | { mode: 'edit', id: string }
  // empty: no model could write it, so it is the person's to fill in.
  | { mode: 'draft', agent: Agent, empty?: boolean }

type Draft = Agent
type ToolModel = { name: string, label: string, local: boolean }
type Picker = '' | 'note' | 'drive' | 'link' | 'emoji'

const ICON_APPS: Record<string, RuntimeTab> = { 'ai-chat': 'ai', p2pmd: 'p2pmd', hyperdrive: 'hyper', peerchat: 'peerchat', peertunes: 'peertunes' }
const SWITCH_TRACK = { false: '#bac3d2', true: '#7eb2ee' }

// The top bar holds three things on one line: at the largest text sizes
// they grow a little and stay whole.
const HEADER_FONT_SCALE = 1.3

export function AgentEditor ({
  target,
  colors,
  call,
  onClose,
  onSaved,
  onDeleted
}: {
  // null: closed.
  target: AgentEditorTarget | null
  colors: AIChatColors
  call: AICallRpc
  onClose: () => void
  onSaved: (agent: Agent) => void
  onDeleted: (id: string) => void
}) {
  const insets = useSafeAreaInsets()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [emoji, setEmoji] = useState('')
  const [remembers, setRemembers] = useState(0)
  const [models, setModels] = useState<ToolModel[]>([])
  const [pick, setPick] = useState<AgentModelPick | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [picker, setPicker] = useState<Picker>('')
  const [notes, setNotes] = useState<string[] | null>(null)
  const [link, setLink] = useState('')
  const [invite, setInvite] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [emojiQuery, setEmojiQuery] = useState('')
  // The text of files dropped on it since the editor opened, by name.
  const filesRef = useRef(new Map<string, string>())
  const scrollRef = useRef<ScrollView>(null)
  const openRef = useRef(0)

  // Opened on a target: its fields, read from the backend for an agent
  // that is kept.
  useEffect(() => {
    const opened = ++openRef.current
    setError('')
    setBusy(false)
    setPicker('')
    setInvite(null)
    setCopied(false)
    setRemembers(0)
    filesRef.current = new Map()
    if (!target) {
      setDraft(null)
      return
    }
    const show = (agent: Draft) => {
      setDraft(agent)
      // An emoji that is not one of the ones to pick from was typed.
      const shown = agentPicture(agent.picture) as { emoji: string }
      setEmoji(shown.emoji && !(AGENT_EMOJI as string[]).includes(shown.emoji) ? shown.emoji : '')
    }
    if (target.mode === 'new') show(newAgentDraft() as Draft)
    else if (target.mode === 'draft') show({ ...(newAgentDraft() as Draft), ...target.agent })
    else {
      setDraft(null)
      void agentCall(call, 'get', { id: target.id }).then(async (reply) => {
        if (opened !== openRef.current) return
        if (!reply.ok || !reply.agent) {
          setError(describeAgentSaveError(reply, { tablet: isTablet() }))
          return
        }
        show(reply.agent as Draft)
        // Its own memory, and what it added to what PeerSky remembers: Forget takes both.
        const added = await getAIMemory().agentCount(target.id)
        if (opened === openRef.current) setRemembers((Number(reply.remembers) || 0) + added)
      })
    }
  }, [call, target])

  // The models it can be given by name, and a note about the one picked.
  const modelKind = draft?.model.kind
  const modelName = draft?.model.kind === 'name' ? draft.model.name : ''
  useEffect(() => {
    if (!modelKind) return
    let current = true
    void agentCall(call, 'model', { model: modelKind === 'name' ? { kind: 'name', name: modelName } : { kind: modelKind } }).then((reply) => {
      if (!current || !reply.ok) return
      setModels(Array.isArray(reply.models) ? reply.models as ToolModel[] : [])
      setPick(reply.pick as AgentModelPick)
    })
    return () => { current = false }
  }, [call, modelKind, modelName])

  function change (fields: Partial<Draft>) {
    setError('')
    setDraft((current) => current ? { ...current, ...fields } : current)
  }

  function pickPicture (picture: string) {
    setEmoji('')
    change({ picture })
  }

  // An emoji from the picker, as if it were typed.
  function pickEmoji (value: string) {
    setEmoji(value)
    change({ picture: value })
    setPicker('')
  }

  function addKnows (item: AgentKnows) {
    if (!draft) return
    if (draft.knows.length >= AGENT_LIMITS.knows) return
    const same = (other: AgentKnows) => JSON.stringify(describeAgentKnows(other)) === JSON.stringify(describeAgentKnows(item)) && other.kind === item.kind
    if (draft.knows.some(same)) return
    change({ knows: [...draft.knows, item] })
  }

  async function openNotes () {
    setNotes(null)
    setPicker('note')
    const reply = await agentCall(call, 'notes')
    setNotes(reply.ok && Array.isArray(reply.notes) ? reply.notes.map((note: { name: string }) => String(note.name)) : [])
  }

  async function addFile () {
    if (!draft) return
    const room = AGENT_LIMITS.files - draft.knows.filter((item) => item.kind === 'file').length
    if (room <= 0) return
    try {
      const picked = await pickFiles(room)
      const texts = picked.items.filter((file) => file.kind === 'text' && typeof file.text === 'string' && file.text.trim() !== '')
      if (texts.length === 0) {
        if (picked.problems.length > 0 || picked.items.length > 0) setError(t('That file could not be read.'))
        return
      }
      const added: AgentKnows[] = []
      for (const file of texts) {
        if (draft.knows.some((item) => item.kind === 'file' && item.name === file.name)) continue
        filesRef.current.set(file.name, file.text as string)
        added.push({ kind: 'file', name: file.name })
      }
      if (added.length > 0) change({ knows: [...draft.knows, ...added].slice(0, AGENT_LIMITS.knows) })
    } catch {
      setError(t('That file could not be read.'))
    }
  }

  function addLink () {
    const url = agentLinkFrom(link) as string
    if (!url) {
      setError(t('One of the things it knows cannot be used. A link must be a public web address.'))
      return
    }
    addKnows({ kind: 'link', url })
    setLink('')
    setPicker('')
  }

  async function save () {
    if (!draft || busy) return
    setBusy(true)
    setError('')
    const agent = agentFromDraft(draft)
    const files = agent.knows
      .filter((item: AgentKnows) => item.kind === 'file' && filesRef.current.has(item.name))
      .map((item: AgentKnows) => ({ name: (item as { name: string }).name, text: filesRef.current.get((item as { name: string }).name) }))
    const reply = await agentCall(call, 'save', { agent, files })
    setBusy(false)
    if (!reply.ok || !reply.agent) {
      setError(describeAgentSaveError(reply, { tablet: isTablet() }))
      scrollRef.current?.scrollTo({ y: 0, animated: true })
      return
    }
    onSaved(reply.agent as Agent)
  }

  function confirmForget () {
    if (!draft?.id) return
    const id = draft.id
    Alert.alert(t('Forget what this agent remembers?'), undefined, [
      { text: t('Cancel'), style: 'cancel' },
      {
        text: t('Forget'),
        style: 'destructive',
        onPress: () => {
          void agentCall(call, 'forget', { id }).then((reply) => { if (reply.ok) setRemembers(0) })
        }
      }
    ])
  }

  function confirmDelete () {
    if (!draft?.id) return
    const id = draft.id
    Alert.alert(t('Delete this agent, its chats and what it remembers?'), undefined, [
      { text: t('Cancel'), style: 'cancel' },
      {
        text: t('Delete'),
        style: 'destructive',
        onPress: () => {
          void agentCall(call, 'delete', { id }).then((reply) => {
            if (reply.ok) onDeleted(id)
            else setError(describeAgentSaveError(reply, { tablet: isTablet() }))
          })
        }
      }
    ])
  }

  async function openShare () {
    if (!draft?.id) return
    setCopied(false)
    const reply = await agentCall(call, 'invite', { id: draft.id })
    if (!reply.ok || typeof reply.invite !== 'string') {
      setError(describeAgentSaveError(reply, { tablet: isTablet() }))
      return
    }
    setInvite(reply.invite)
  }

  const isNew = target?.mode !== 'edit'
  // Read once the picker first opens.
  const foundEmoji = useMemo(() => picker === 'emoji'
    ? findAgentEmoji(agentEmojiEntries(() => require('../../assets/peerchat/emojilib-emoji-en-US.json')), emojiQuery) as Array<{ emoji: string, keywords: string[] }>
    : [], [picker, emojiQuery])
  const input = [styles.input, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]
  const drives = picker === 'drive'
    ? (loadHyperdriveRecents<{ url?: string, name?: string, type?: string }>().map(agentDriveItem).filter(Boolean) as Array<Extract<AgentKnows, { kind: 'drive' }>>)
    : []

  return (
    <Modal
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType='slide'
      onRequestClose={() => (picker ? setPicker('') : invite !== null ? setInvite(null) : onClose())}
      statusBarTranslucent
      transparent
      visible={target !== null}
    >
      <KeyboardAvoidingView behavior='padding' style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        <View style={[styles.header, { borderBottomColor: colors.border, paddingLeft: Math.max(insets.left, 8), paddingRight: Math.max(insets.right, 8) }]}>
          <Pressable accessibilityRole='button' hitSlop={8} style={({ pressed }) => [styles.headerButton, pressed ? styles.pressed : null]} onPress={onClose}>
            <Text maxFontSizeMultiplier={HEADER_FONT_SCALE} numberOfLines={1} style={[styles.headerButtonText, { color: colors.muted }]}>{t('Cancel')}</Text>
          </Pressable>
          <Text accessibilityRole='header' maxFontSizeMultiplier={HEADER_FONT_SCALE} numberOfLines={1} style={[styles.title, { color: colors.text }]}>{isNew ? t('New agent') : t('Edit agent')}</Text>
          <Pressable
            accessibilityRole='button'
            accessibilityState={{ disabled: !draft || busy }}
            disabled={!draft || busy}
            hitSlop={8}
            style={({ pressed }) => [styles.headerButton, styles.headerSave, pressed ? styles.pressed : null, !draft || busy ? styles.disabled : null]}
            onPress={() => { void save() }}
          >
            <Text maxFontSizeMultiplier={HEADER_FONT_SCALE} numberOfLines={1} style={[styles.headerButtonText, styles.headerSaveText, { color: colors.accent }]}>{t('Save')}</Text>
          </Pressable>
        </View>

        {!draft
          ? (
            <View style={styles.centered}>
              {error !== '' ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : <ActivityIndicator color={colors.muted} />}
            </View>
            )
          : (
            <ScrollView
              ref={scrollRef}
              contentContainerStyle={[styles.form, { paddingBottom: insets.bottom + 28, paddingLeft: Math.max(insets.left, 16), paddingRight: Math.max(insets.right, 16) }]}
              keyboardDismissMode='on-drag'
              keyboardShouldPersistTaps='handled'
            >
              {error !== '' && <Text accessibilityLiveRegion='polite' style={[styles.error, { color: colors.danger }]}>{error}</Text>}
              {target?.mode === 'draft' && (
                <Text style={[styles.hint, { color: colors.muted }]}>
                  {target.empty ? t('No model could write a draft now. Fill it in, then save.') : t('Made from your chat. Check it, then save.')}
                </Text>
              )}

              <Field label={t('Name')} colors={colors}>
                <TextInput
                  accessibilityLabel={t('Name')}
                  maxLength={AGENT_LIMITS.name}
                  placeholderTextColor={colors.muted}
                  style={input}
                  value={draft.name}
                  onChangeText={(name) => change({ name })}
                />
              </Field>

              <Field label={t('Picture')} hint={t('An emoji or an icon.')} colors={colors}>
                <View style={styles.pictures}>
                  {(AGENT_EMOJI as string[]).map((choice) => {
                    const selected = draft.picture === choice
                    return (
                      <Pressable
                        key={choice}
                        accessibilityLabel={choice}
                        accessibilityRole='radio'
                        accessibilityState={{ selected }}
                        style={({ pressed }) => [styles.pictureChoice, { backgroundColor: selected ? colors.accentSoft : 'transparent', borderColor: selected ? colors.accent : 'transparent' }, pressed ? styles.pressed : null]}
                        onPress={() => pickPicture(choice)}
                      >
                        <Text allowFontScaling={false} style={styles.pictureEmoji}>{choice}</Text>
                      </Pressable>
                    )
                  })}
                  {(AGENT_ICON_IDS as string[]).map((id) => {
                    const selected = draft.picture === `icon:${id}`
                    const source = getRuntimeAppIconSource(ICON_APPS[id])
                    return (
                      <Pressable
                        key={id}
                        accessibilityLabel={getRuntimeAppTitle(ICON_APPS[id])}
                        accessibilityRole='radio'
                        accessibilityState={{ selected }}
                        style={({ pressed }) => [styles.pictureChoice, { backgroundColor: selected ? colors.accentSoft : 'transparent', borderColor: selected ? colors.accent : 'transparent' }, pressed ? styles.pressed : null]}
                        onPress={() => pickPicture(`icon:${id}`)}
                      >
                        {source ? <Image accessibilityIgnoresInvertColors source={source} style={styles.iconImage} /> : null}
                      </Pressable>
                    )
                  })}
                </View>
                <View style={styles.emojiRow}>
                  <TextInput
                    accessibilityLabel={t('Or type an emoji')}
                    autoCapitalize='none'
                    autoCorrect={false}
                    maxLength={32}
                    placeholder={t('Or type an emoji')}
                    placeholderTextColor={colors.muted}
                    style={[...input, styles.emojiInput]}
                    value={emoji}
                    onChangeText={(value) => {
                      setEmoji(value)
                      // What is typed is the picture, once there is something.
                      if (value.trim()) change({ picture: value.trim() })
                    }}
                  />
                  {/* Every emoji PeerChat has, found by its words. */}
                  <Pressable
                    accessibilityLabel={t('Choose emoji')}
                    accessibilityRole='button'
                    style={({ pressed }) => [styles.emojiButton, { backgroundColor: colors.input, borderColor: colors.border }, pressed ? styles.pressed : null]}
                    onPress={() => {
                      setEmojiQuery('')
                      setPicker('emoji')
                    }}
                  >
                    <SmileIcon width={20} height={20} color={colors.accent} />
                  </Pressable>
                </View>
              </Field>

              <Field label={t('Instructions')} colors={colors}>
                <TextInput
                  accessibilityLabel={t('Instructions')}
                  maxLength={AGENT_LIMITS.instructions}
                  multiline
                  placeholder={t('What it is for, how it should answer, what it should never do.')}
                  placeholderTextColor={colors.muted}
                  style={[...input, styles.multiline]}
                  textAlignVertical='top'
                  value={draft.instructions}
                  onChangeText={(instructions) => change({ instructions })}
                />
              </Field>

              <Field label={t('What it knows')} hint={t('Notes, files and links it can read.')} colors={colors}>
                {draft.knows.map((item, index) => {
                  const shown = describeAgentKnows(item) as { kind: string, title: string, detail: string }
                  const Icon = shown.kind === 'link' ? LinkIcon : shown.kind === 'drive' ? FolderIcon : FileTextIcon
                  return (
                    <View key={`${shown.kind}-${shown.title}-${index}`} style={[styles.knows, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                      <Icon width={16} height={16} color={colors.muted} />
                      <View style={styles.knowsCopy}>
                        <Text numberOfLines={1} style={[styles.knowsTitle, { color: colors.text }]}>{shown.title}</Text>
                        {shown.detail !== '' && <Text numberOfLines={1} style={[styles.hint, { color: colors.muted }]}>{shown.detail}</Text>}
                      </View>
                      <Pressable
                        accessibilityLabel={t('Remove {name}', { name: shown.title })}
                        accessibilityRole='button'
                        hitSlop={10}
                        style={styles.knowsRemove}
                        onPress={() => change({ knows: draft.knows.filter((_, at) => at !== index) })}
                      >
                        <XIcon width={12} height={12} color={colors.muted} />
                      </Pressable>
                    </View>
                  )
                })}
                {picker === 'link' && (
                  <View style={styles.linkRow}>
                    <TextInput
                      accessibilityLabel={t('Add a link')}
                      autoCapitalize='none'
                      autoCorrect={false}
                      autoFocus
                      keyboardType='url'
                      maxLength={2048}
                      placeholder='https://example.com'
                      placeholderTextColor={colors.muted}
                      returnKeyType='done'
                      style={[...input, styles.linkInput]}
                      value={link}
                      onChangeText={setLink}
                      onSubmitEditing={addLink}
                    />
                    <Pressable accessibilityLabel={t('Add a link')} accessibilityRole='button' style={({ pressed }) => [styles.linkAdd, { backgroundColor: colors.accent }, pressed ? styles.pressed : null]} onPress={addLink}>
                      <PlusIcon width={18} height={18} color='#ffffff' />
                    </Pressable>
                  </View>
                )}
                <View style={styles.addRow}>
                  <AddButton label={t('Add a note')} colors={colors} onPress={() => { void openNotes() }} />
                  <AddButton label={t('Add from a drive')} colors={colors} onPress={() => setPicker('drive')} />
                  <AddButton label={t('Add a file')} colors={colors} onPress={() => { void addFile() }} />
                  <AddButton label={t('Add a link')} colors={colors} onPress={() => setPicker(picker === 'link' ? '' : 'link')} />
                </View>
              </Field>

              <Field label={t('What it may do')} colors={colors}>
                <View style={[styles.group, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  {(AGENT_SWITCHES as Array<keyof Agent['tools']>).map((name, index) => (
                    <View key={name}>
                      <View style={[styles.switchRow, index > 0 ? [styles.divider, { borderTopColor: colors.border }] : null]}>
                        <Text style={[styles.rowLabel, { color: colors.text }]}>{agentSwitchLabel(name)}</Text>
                        <Switch
                          accessibilityLabel={agentSwitchLabel(name)}
                          thumbColor={draft.tools[name] ? colors.accent : '#ffffff'}
                          trackColor={SWITCH_TRACK}
                          value={draft.tools[name]}
                          onValueChange={(value) => change({ tools: { ...draft.tools, [name]: value } })}
                        />
                      </View>
                      {name === 'writeNotes' && draft.tools.writeNotes && (
                        <View style={styles.sub}>
                          <Choice label={t('Ask me first')} selected={draft.ask.writeNotes !== 'own'} colors={colors} onPress={() => change({ ask: { writeNotes: 'ask' } })} />
                          <Choice label={t('Don\'t ask for notes it made')} selected={draft.ask.writeNotes === 'own'} colors={colors} onPress={() => change({ ask: { writeNotes: 'own' } })} />
                          <Text style={[styles.hint, styles.subHint, { color: colors.muted }]}>{t('Adding to a note it made needs no ask. Anything else always asks.')}</Text>
                        </View>
                      )}
                    </View>
                  ))}
                </View>
              </Field>

              <Field label={t('Model')} colors={colors}>
                <View style={[styles.group, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Choice label={t('Auto')} hint={t('The strongest model in your mesh that can use tools.')} selected={draft.model.kind === 'auto'} colors={colors} onPress={() => change({ model: { kind: 'auto' } })} />
                  {models.map((model) => (
                    <Choice
                      key={model.name}
                      divider
                      label={model.label}
                      selected={draft.model.kind === 'name' && draft.model.name === model.name}
                      colors={colors}
                      onPress={() => change({ model: { kind: 'name', name: model.name } })}
                    />
                  ))}
                  {draft.model.kind === 'name' && !models.some((model) => model.name === modelName) && (
                    <Choice divider label={modelName} selected colors={colors} onPress={() => {}} />
                  )}
                  <Choice divider label={t('Only this device')} hint={t('It never runs on another device.')} selected={draft.model.kind === 'device'} colors={colors} onPress={() => change({ model: { kind: 'device' } })} />
                </View>
                {describeAgentModel(pick) !== '' && <Text style={[styles.hint, { color: colors.muted }]}>{describeAgentModel(pick)}</Text>}
              </Field>

              <Field label={t('Memory')} colors={colors}>
                <View style={[styles.group, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={styles.switchRow}>
                    <Text style={[styles.rowLabel, { color: colors.text }]}>{t('Remember past chats with this agent')}</Text>
                    <Switch
                      accessibilityLabel={t('Remember past chats with this agent')}
                      thumbColor={draft.memory ? colors.accent : '#ffffff'}
                      trackColor={SWITCH_TRACK}
                      value={draft.memory}
                      // Memory off turns what PeerSky remembers off for it too.
                      onValueChange={(memory) => change(memory ? { memory } : { memory, aboutMe: false })}
                    />
                  </View>
                  <View style={[styles.switchRow, styles.divider, { borderTopColor: colors.border }, draft.memory ? null : styles.disabled]}>
                    <Text style={[styles.rowLabel, { color: colors.text }]}>{t('Use what PeerSky remembers about me')}</Text>
                    <Switch
                      accessibilityLabel={t('Use what PeerSky remembers about me')}
                      disabled={!draft.memory}
                      thumbColor={draft.memory && draft.aboutMe !== false ? colors.accent : '#ffffff'}
                      trackColor={SWITCH_TRACK}
                      value={draft.memory && draft.aboutMe !== false}
                      onValueChange={(aboutMe) => change({ aboutMe })}
                    />
                  </View>
                  <Text style={[styles.hint, styles.sub, styles.subHint, { color: colors.muted }]}>{t('What you said in other chats and on your other devices. What you tell this agent is remembered there too.')}</Text>
                  {!isNew && (
                    <Pressable
                      accessibilityRole='button'
                      accessibilityState={{ disabled: remembers === 0 }}
                      disabled={remembers === 0}
                      style={({ pressed }) => [styles.switchRow, styles.divider, { borderTopColor: colors.border }, remembers === 0 ? styles.disabled : null, pressed ? styles.pressed : null]}
                      onPress={confirmForget}
                    >
                      <Text style={[styles.rowLabel, { color: colors.danger }]}>{t('Forget')}</Text>
                    </Pressable>
                  )}
                </View>
              </Field>

              <Field label={t('Starters')} hint={t('Up to four prompts shown when a chat with it starts.')} colors={colors}>
                {[...draft.starters, ''].slice(0, AGENT_LIMITS.starters).map((starter, index) => (
                  <TextInput
                    key={index}
                    accessibilityLabel={t('Starters')}
                    maxLength={AGENT_LIMITS.starter}
                    placeholderTextColor={colors.muted}
                    style={input}
                    value={starter}
                    onChangeText={(value) => {
                      const starters = draft.starters.slice()
                      starters[index] = value
                      change({ starters: starters.filter((text, at) => text !== '' || at < index) })
                    }}
                  />
                ))}
              </Field>

              <Field label={t('Answer style')} colors={colors}>
                <View style={[styles.group, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  {(AGENT_STYLE_KINDS as Array<Agent['style']['kind']>).map((kind, index) => (
                    <Choice
                      key={kind}
                      divider={index > 0}
                      label={agentStyleLabel(kind)}
                      selected={draft.style.kind === kind}
                      colors={colors}
                      onPress={() => change({ style: { kind, text: kind === 'custom' ? draft.style.text : '' } })}
                    />
                  ))}
                </View>
                {draft.style.kind === 'custom' && (
                  <TextInput
                    accessibilityLabel={t('Your own')}
                    maxLength={AGENT_LIMITS.style}
                    multiline
                    placeholder={t('Always end with a checklist')}
                    placeholderTextColor={colors.muted}
                    style={input}
                    value={draft.style.text}
                    onChangeText={(text) => change({ style: { kind: 'custom', text } })}
                  />
                )}
              </Field>

              <Text style={[styles.footer, { color: colors.muted }]}>{t('Agents run on your own devices. They never use the public mesh.')}</Text>

              {!isNew && (
                <View style={styles.actions}>
                  <Pressable accessibilityRole='button' style={({ pressed }) => [styles.action, { borderColor: colors.border }, pressed ? styles.pressed : null]} onPress={() => { void openShare() }}>
                    <ShareIcon width={17} height={17} color={colors.accent} />
                    <Text style={[styles.actionText, { color: colors.accent }]}>{t('Share')}</Text>
                  </Pressable>
                  <Pressable accessibilityRole='button' style={({ pressed }) => [styles.action, { borderColor: colors.border }, pressed ? styles.pressed : null]} onPress={confirmDelete}>
                    <TrashIcon width={17} height={17} color={colors.danger} />
                    <Text style={[styles.actionText, { color: colors.danger }]}>{t('Delete agent')}</Text>
                  </Pressable>
                </View>
              )}
            </ScrollView>
            )}

        {/* A note or a drive to add, picked from what the phone has. */}
        {(picker === 'note' || picker === 'drive') && (
          <View style={styles.overlay}>
            <Pressable accessibilityLabel={t('Close')} accessibilityRole='button' style={styles.backdrop} onPress={() => setPicker('')} />
            <View style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + 14 }]}>
              <View style={styles.sheetHeader}>
                <Text accessibilityRole='header' style={[styles.sheetTitle, { color: colors.text }]}>{picker === 'note' ? t('Add a note') : t('Add from a drive')}</Text>
                <Pressable accessibilityRole='button' hitSlop={10} onPress={() => setPicker('')}>
                  <Text style={[styles.sheetClose, { color: colors.muted }]}>{t('Close')}</Text>
                </Pressable>
              </View>
              {picker === 'note' && notes === null
                ? <ActivityIndicator color={colors.muted} style={styles.sheetEmpty} />
                : (
                  <ScrollView style={styles.sheetList} keyboardShouldPersistTaps='handled'>
                    {picker === 'note' && (notes || []).map((name) => (
                      <Pressable
                        key={name}
                        accessibilityRole='button'
                        style={({ pressed }) => [styles.sheetRow, pressed ? styles.pressed : null]}
                        onPress={() => {
                          addKnows({ kind: 'note', name })
                          setPicker('')
                        }}
                      >
                        <FileTextIcon width={17} height={17} color={colors.muted} />
                        <Text numberOfLines={2} style={[styles.rowLabel, { color: colors.text }]}>{name}</Text>
                      </Pressable>
                    ))}
                    {picker === 'drive' && drives.map((item) => (
                      <Pressable
                        key={`${item.drive}${item.path}`}
                        accessibilityRole='button'
                        style={({ pressed }) => [styles.sheetRow, pressed ? styles.pressed : null]}
                        onPress={() => {
                          addKnows(item)
                          setPicker('')
                        }}
                      >
                        {item.path.endsWith('/') ? <FolderIcon width={17} height={17} color={colors.muted} /> : <FileTextIcon width={17} height={17} color={colors.muted} />}
                        <View style={styles.knowsCopy}>
                          <Text numberOfLines={1} style={[styles.rowLabel, { color: colors.text }]}>{item.name}</Text>
                          {item.path !== '/' && <Text numberOfLines={1} style={[styles.hint, { color: colors.muted }]}>{item.path}</Text>}
                        </View>
                      </Pressable>
                    ))}
                    {picker === 'note' && (notes || []).length === 0 && (
                      <Text style={[styles.hint, styles.sheetEmpty, { color: colors.muted }]}>{isTablet() ? t('No notes on this device yet. Make one in P2PMD first.') : t('No notes on this phone yet. Make one in P2PMD first.')}</Text>
                    )}
                    {picker === 'drive' && drives.length === 0 && (
                      <Text style={[styles.hint, styles.sheetEmpty, { color: colors.muted }]}>{t('Open a file or a folder in Hyperdrive first. It is listed here after.')}</Text>
                    )}
                  </ScrollView>
                  )}
            </View>
          </View>
        )}

        {/* Over the keyboard while its search is typed in. */}
        {picker === 'emoji' && (
          <KeyboardAvoidingView behavior='padding' style={styles.overlay}>
            <Pressable accessibilityLabel={t('Close')} accessibilityRole='button' style={styles.backdrop} onPress={() => setPicker('')} />
            <View style={[styles.sheet, styles.emojiSheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + 14 }]}>
              <View style={styles.sheetHeader}>
                <Text accessibilityRole='header' style={[styles.sheetTitle, { color: colors.text }]}>{t('Choose emoji')}</Text>
                <Pressable accessibilityRole='button' hitSlop={10} onPress={() => setPicker('')}>
                  <Text style={[styles.sheetClose, { color: colors.muted }]}>{t('Close')}</Text>
                </Pressable>
              </View>
              <TextInput
                accessibilityLabel={t('Search emoji, e.g. cat')}
                autoCapitalize='none'
                autoCorrect={false}
                maxLength={64}
                placeholder={t('Search emoji, e.g. cat')}
                placeholderTextColor={colors.muted}
                style={[...input, styles.emojiSearch]}
                value={emojiQuery}
                onChangeText={setEmojiQuery}
              />
              <FlatList
                data={foundEmoji}
                initialNumToRender={64}
                keyboardShouldPersistTaps='handled'
                keyExtractor={(item) => item.emoji}
                ListEmptyComponent={<Text style={[styles.hint, styles.sheetEmpty, { color: colors.muted }]}>{t('No emoji found')}</Text>}
                maxToRenderPerBatch={64}
                numColumns={8}
                renderItem={({ item }) => {
                  const selected = draft?.picture === item.emoji
                  return (
                    <Pressable
                      accessibilityLabel={emojiName(item)}
                      accessibilityRole='button'
                      accessibilityState={{ selected }}
                      style={({ pressed }) => [styles.emojiCell, selected ? { backgroundColor: colors.accentSoft } : null, pressed ? styles.pressed : null]}
                      onPress={() => pickEmoji(item.emoji)}
                    >
                      <Text allowFontScaling={false} style={styles.emojiCellText}>{item.emoji}</Text>
                    </Pressable>
                  )
                }}
                style={styles.emojiGrid}
                windowSize={5}
              />
            </View>
          </KeyboardAvoidingView>
        )}

        {/* The invite, to copy or hand to another app. */}
        {invite !== null && (
          <View style={styles.overlay}>
            <Pressable accessibilityLabel={t('Close')} accessibilityRole='button' style={styles.backdrop} onPress={() => setInvite(null)} />
            <View style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + 14 }]}>
              <View style={styles.sheetHeader}>
                <Text accessibilityRole='header' style={[styles.sheetTitle, { color: colors.text }]}>{t('Share')}</Text>
                <Pressable accessibilityRole='button' hitSlop={10} onPress={() => setInvite(null)}>
                  <Text style={[styles.sheetClose, { color: colors.muted }]}>{t('Close')}</Text>
                </Pressable>
              </View>
              <Text style={[styles.shareText, { color: colors.text }]}>
                {t('Anyone with this invite can add this agent. It carries the name, picture, instructions, what it may do, starters and answer style. It never carries memory, notes, files or chats.')}
              </Text>
              <Text numberOfLines={2} selectable={Platform.OS === 'ios'} style={[styles.invite, { backgroundColor: colors.input, borderColor: colors.border, color: colors.muted }]}>{invite}</Text>
              <View style={styles.actions}>
                <Pressable
                  accessibilityRole='button'
                  style={({ pressed }) => [styles.action, { borderColor: colors.border }, pressed ? styles.pressed : null]}
                  onPress={() => {
                    Clipboard.setString(invite)
                    setCopied(true)
                  }}
                >
                  {copied && <CheckIcon width={17} height={17} color={colors.accent} />}
                  <Text accessibilityLiveRegion='polite' style={[styles.actionText, { color: colors.accent }]}>{copied ? t('Copied') : t('Copy invite')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole='button'
                  style={({ pressed }) => [styles.action, styles.actionPrimary, { backgroundColor: colors.accent, borderColor: colors.accent }, pressed ? styles.pressed : null]}
                  onPress={() => { void shareLink({ message: invite, plain: true }).catch(() => {}) }}
                >
                  <ShareIcon width={17} height={17} color='#ffffff' />
                  <Text style={[styles.actionText, styles.actionPrimaryText]}>{t('Share')}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  )
}

function Field ({ label, hint = '', colors, children }: { label: string, hint?: string, colors: AIChatColors, children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text accessibilityRole='header' style={[styles.label, { color: colors.text }]}>{label}</Text>
      {hint !== '' && <Text style={[styles.hint, { color: colors.muted }]}>{hint}</Text>}
      {children}
    </View>
  )
}

function AddButton ({ label, colors, onPress }: { label: string, colors: AIChatColors, onPress: () => void }) {
  return (
    <Pressable accessibilityRole='button' style={({ pressed }) => [styles.add, { borderColor: colors.border }, pressed ? styles.pressed : null]} onPress={onPress}>
      <PlusIcon width={13} height={13} color={colors.accent} />
      <Text style={[styles.addText, { color: colors.accent }]}>{label}</Text>
    </Pressable>
  )
}

function Choice ({ label, hint = '', selected, divider = false, colors, onPress }: { label: string, hint?: string, selected: boolean, divider?: boolean, colors: AIChatColors, onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole='radio'
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.choice, divider ? [styles.divider, { borderTopColor: colors.border }] : null, pressed ? styles.pressed : null]}
      onPress={onPress}
    >
      <View style={styles.knowsCopy}>
        <Text style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
        {hint !== '' && <Text style={[styles.hint, { color: colors.muted }]}>{hint}</Text>}
      </View>
      <View style={styles.check}>{selected && <CheckIcon width={19} height={19} color={colors.accent} />}</View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.45 },
  centered: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 24 },
  header: { alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 6, minHeight: 54 },
  headerButton: { justifyContent: 'center', minHeight: 44, minWidth: 64, paddingHorizontal: 8 },
  headerSave: { alignItems: 'flex-end' },
  headerButtonText: { fontSize: 16, fontWeight: '600' },
  headerSaveText: { fontWeight: '800' },
  title: { flex: 1, fontSize: 17, fontWeight: '800', textAlign: 'center' },
  form: { gap: 22, paddingTop: 18 },
  error: { fontSize: 14, lineHeight: 20 },
  field: { gap: 8 },
  label: { fontSize: 15, fontWeight: '800' },
  hint: { fontSize: 13, lineHeight: 18 },
  input: { borderRadius: 12, borderWidth: 1, fontSize: 15, minHeight: 46, paddingHorizontal: 12, paddingVertical: 10 },
  multiline: { minHeight: 120 },
  pictures: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  pictureChoice: { alignItems: 'center', borderRadius: 12, borderWidth: 1.5, height: 46, justifyContent: 'center', width: 46 },
  pictureEmoji: { fontSize: 24 },
  emojiInput: { flex: 1, maxWidth: 260 },
  emojiRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  emojiButton: { alignItems: 'center', borderRadius: 12, borderWidth: 1, height: 46, justifyContent: 'center', width: 46 },
  emojiSheet: { flexShrink: 1, height: '75%' },
  emojiSearch: { minHeight: 42, paddingVertical: 8 },
  emojiGrid: { flex: 1 },
  emojiCell: { alignItems: 'center', borderRadius: 10, flex: 1, height: 44, justifyContent: 'center' },
  emojiCellText: { fontSize: 24 },
  iconImage: { borderRadius: 7, height: 30, width: 30 },
  knows: { alignItems: 'center', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 10, minHeight: 46, paddingLeft: 12, paddingRight: 4 },
  knowsCopy: { flex: 1, gap: 1 },
  knowsTitle: { fontSize: 14, fontWeight: '600' },
  knowsRemove: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 40 },
  linkRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  linkInput: { flex: 1 },
  linkAdd: { alignItems: 'center', borderRadius: 12, height: 46, justifyContent: 'center', width: 46 },
  addRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  add: { alignItems: 'center', borderRadius: 18, borderWidth: 1, flexDirection: 'row', gap: 6, minHeight: 38, paddingHorizontal: 12, paddingVertical: 7 },
  addText: { fontSize: 13.5, fontWeight: '700' },
  group: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  switchRow: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between', minHeight: 52, paddingHorizontal: 14, paddingVertical: 8 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  rowLabel: { flexShrink: 1, fontSize: 15 },
  sub: { paddingBottom: 6, paddingStart: 14 },
  subHint: { paddingBottom: 6, paddingEnd: 14, paddingTop: 2 },
  choice: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 50, paddingHorizontal: 14, paddingVertical: 9 },
  check: { alignItems: 'center', height: 22, justifyContent: 'center', width: 22 },
  footer: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { alignItems: 'center', borderRadius: 12, borderWidth: 1, flexBasis: 130, flexDirection: 'row', flexGrow: 1, gap: 8, justifyContent: 'center', minHeight: 48, paddingHorizontal: 12, paddingVertical: 9 },
  actionText: { fontSize: 15, fontWeight: '700' },
  actionPrimary: {},
  actionPrimaryText: { color: '#ffffff' },
  overlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, gap: 12, maxHeight: '75%', paddingHorizontal: 16, paddingTop: 16 },
  sheetHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  sheetTitle: { fontSize: 18, fontWeight: '800' },
  sheetClose: { fontSize: 14, fontWeight: '700' },
  sheetList: { flexGrow: 0 },
  sheetRow: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 50, paddingVertical: 8 },
  sheetEmpty: { paddingVertical: 20, textAlign: 'center' },
  shareText: { fontSize: 14, lineHeight: 20 },
  invite: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, fontSize: 12, paddingHorizontal: 10, paddingVertical: 8 }
})
