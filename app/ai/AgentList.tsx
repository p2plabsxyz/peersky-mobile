import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Clipboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { t } from '../i18n/i18n.mjs'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { isTablet } from '../tablet'
import { agentAbout, agentCanChange, agentToolLines, describeAgentInviteError } from './agent-words.mjs'
import { type Agent, agentCall, type AgentChatSummary, type AgentSummary } from './agents-client'
import type { AIChatColors } from './ai-colors'
import type { AICallRpc } from './ai-types'
import { AgentPicture } from './AgentParts'
import ChatIcon from '../../assets/icons/bootstrap/pencil-square.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import DownloadIcon from '../../assets/icons/bootstrap/download.svg'
import EditIcon from '../../assets/icons/bootstrap/sliders.svg'
import PlusIcon from '../../assets/icons/bootstrap/plus-lg.svg'
import RobotIcon from '../../assets/icons/robot.svg'
import TrashIcon from '../../assets/icons/bootstrap/trash.svg'

// The Agents part of AI Chat's list of chats: New agent, Add from an
// invite, and each agent with its chats under it. And the sheet an invite
// is pasted into, which shows everything the agent would be allowed to do
// before it is added.

/**
 * agents: null while they are read. current: the agent chat on screen now.
 * canMake: a chat is open that an agent can be made from. running: the
 * agent chats at work, by chat id (agent-runs.mjs). formatTime: a chat's
 * time, as Past chats say it.
 *
 * An agent's row shows or hides its chats and changes nothing else. Its
 * chats are shown to start with for the agent on screen and an agent with a
 * chat at work, so the others never push Past chats away.
 */
export function AgentsSection ({
  agents,
  colors,
  current,
  canMake,
  making,
  running,
  formatTime,
  onNew,
  onInvite,
  onMakeFromChat,
  onOpenAgent,
  onOpenChat,
  onDeleteChat,
  onEdit
}: {
  agents: AgentSummary[] | null
  colors: AIChatColors
  current: { agentId: string, chatId: string | null } | null
  canMake: boolean
  // The draft is being written from the open chat.
  making: boolean
  running: ReadonlyMap<string, { agentId: string, asking: boolean }>
  formatTime: (ms: number) => string
  onNew: () => void
  onInvite: () => void
  onMakeFromChat: () => void
  onOpenAgent: (agent: AgentSummary) => void
  onOpenChat: (agent: AgentSummary, chat: AgentChatSummary) => void
  onDeleteChat: (agent: AgentSummary, chat: AgentChatSummary) => void
  onEdit: (agent: AgentSummary) => void
}) {
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set([...(current ? [current.agentId] : []), ...[...running.values()].map((run) => run.agentId)]))
  const toggle = (id: string) => setShown((was) => {
    const next = new Set(was)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  return (
    <View style={styles.section}>
      <Text accessibilityRole='header' style={[styles.heading, { color: colors.muted }]}>{t('Agents')}</Text>
      <View style={styles.entries}>
        <Entry icon={PlusIcon} label={t('New agent')} colors={colors} onPress={onNew} />
        <Entry icon={DownloadIcon} label={t('Add from an invite')} colors={colors} onPress={onInvite} />
        {canMake && <Entry icon={RobotIcon} label={t('Make an agent from this chat')} busy={making} colors={colors} onPress={onMakeFromChat} />}
      </View>
      {agents === null
        ? <ActivityIndicator color={colors.muted} style={styles.spinner} />
        : agents.length === 0
          ? (
            <Text style={[styles.empty, { color: colors.muted }]}>
              {t('Make a helper for a job you come back to. It keeps its instructions, reads what you give it, and asks before it changes anything.')}
            </Text>
            )
          : agents.map((agent) => {
            const open = current?.agentId === agent.id
            const about = agentAbout(agent) as string
            const expanded = shown.has(agent.id)
            // Hidden, its chats still say one of them is at work.
            const working = !expanded && agent.chats.some((chat) => running.has(chat.id))
            return (
              <View key={agent.id} style={[styles.agent, { borderColor: open ? colors.accent : colors.border }, open ? { backgroundColor: colors.accentSoft } : null]}>
                <View style={styles.agentRow}>
                  <Pressable
                    accessibilityLabel={working ? [agent.name, t('Working')].join(t(', ')) : agent.name}
                    accessibilityRole='button'
                    accessibilityState={{ expanded }}
                    style={({ pressed }) => [styles.agentOpen, pressed ? styles.pressed : null]}
                    onPress={() => toggle(agent.id)}
                  >
                    <AgentPicture picture={agent.picture} size={36} colors={colors} />
                    <View style={styles.agentCopy}>
                      <View style={styles.agentNameRow}>
                        <Text numberOfLines={1} style={[styles.agentName, { color: colors.text }]}>{agent.name}</Text>
                        {working && <View style={[styles.workingDot, { backgroundColor: colors.accent }]} />}
                      </View>
                      {about !== '' && <Text numberOfLines={2} style={[styles.agentAbout, { color: colors.muted }]}>{about}</Text>}
                    </View>
                    <ChevronRightIcon width={14} height={14} color={colors.muted} style={expanded ? styles.chevronOpen : null} />
                  </Pressable>
                  <Pressable
                    accessibilityLabel={t('Edit {name}', { name: agent.name })}
                    accessibilityRole='button'
                    hitSlop={6}
                    style={({ pressed }) => [styles.iconButton, pressed ? styles.pressed : null]}
                    onPress={() => onEdit(agent)}
                  >
                    <EditIcon width={18} height={18} color={colors.muted} />
                  </Pressable>
                </View>
                {expanded && (
                  // New chat first, as the sheet's own New chat is above it all.
                  <View style={[styles.chatRow, { borderTopColor: colors.border }]}>
                    <Pressable
                      accessibilityLabel={t('New chat with {name}', { name: agent.name })}
                      accessibilityRole='button'
                      accessibilityState={{ selected: open && current?.chatId === null }}
                      style={({ pressed }) => [styles.chatOpen, pressed ? styles.pressed : null]}
                      onPress={() => onOpenAgent(agent)}
                    >
                      <PlusIcon width={14} height={14} color={colors.accent} />
                      <Text numberOfLines={1} style={[styles.chatTitle, { color: colors.accent }, open && current?.chatId === null ? styles.chatShown : null]}>{t('New chat')}</Text>
                    </Pressable>
                  </View>
                )}
                {expanded && agent.chats.map((chat) => {
                  const onScreen = open && current?.chatId === chat.id
                  const run = running.get(chat.id)
                  // At work: the dot. An ask waiting in it says so in place of its time.
                  const said = run?.asking ? t('Waiting for you') : run ? t('Working') : ''
                  return (
                    <View key={chat.id} style={[styles.chatRow, { borderTopColor: colors.border }]}>
                      <Pressable
                        accessibilityLabel={[chat.title || t('Untitled'), said || formatTime(chat.updatedAt)].filter(Boolean).join(t(', '))}
                        accessibilityRole='button'
                        accessibilityState={{ selected: onScreen }}
                        style={({ pressed }) => [styles.chatOpen, pressed ? styles.pressed : null]}
                        onPress={() => onOpenChat(agent, chat)}
                      >
                        <ChatIcon width={14} height={14} color={onScreen ? colors.accent : colors.muted} />
                        <View style={styles.chatCopy}>
                          <Text numberOfLines={1} style={[styles.chatTitle, { color: colors.text }, onScreen ? styles.chatShown : null]}>{chat.title || t('Untitled')}</Text>
                          <View style={styles.chatWhenRow}>
                            {run && <View style={[styles.workingDot, { backgroundColor: colors.accent }]} />}
                            <Text numberOfLines={1} style={[styles.chatWhen, { color: run?.asking ? colors.accent : colors.muted }, run?.asking ? styles.strong : null]}>
                              {run?.asking ? t('Waiting for you') : formatTime(chat.updatedAt)}
                            </Text>
                          </View>
                        </View>
                      </Pressable>
                      <Pressable
                        accessibilityLabel={t('Delete {title}', { title: chat.title || t('Untitled') })}
                        accessibilityRole='button'
                        hitSlop={6}
                        style={({ pressed }) => [styles.iconButton, pressed ? styles.pressed : null]}
                        onPress={() => onDeleteChat(agent, chat)}
                      >
                        <TrashIcon width={16} height={16} color={colors.danger} />
                      </Pressable>
                    </View>
                  )
                })}
              </View>
            )
          })}
    </View>
  )
}

function Entry ({ icon: Icon, label, busy = false, colors, onPress }: { icon: React.FC<{ width: number, height: number, color: string }>, label: string, busy?: boolean, colors: AIChatColors, onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      style={({ pressed }) => [styles.entry, pressed ? styles.pressed : null]}
      onPress={onPress}
    >
      <View style={[styles.entryIcon, { backgroundColor: colors.accentSoft }]}>
        {busy ? <ActivityIndicator size='small' color={colors.accent} /> : <Icon width={16} height={16} color={colors.accent} />}
      </View>
      <Text style={[styles.entryText, { color: colors.accent }]}>{label}</Text>
    </Pressable>
  )
}

/**
 * Add from an invite: paste it, see the agent's name, picture, whole
 * instructions and what it will be able to do, then Add agent. The backend
 * adds what the invite's own text decodes to, every write on "Ask me first".
 */
export function AgentInviteSheet ({
  visible,
  colors,
  call,
  onClose,
  onAdded
}: {
  visible: boolean
  colors: AIChatColors
  call: AICallRpc
  onClose: () => void
  onAdded: (agent: Agent) => void
}) {
  const insets = useSafeAreaInsets()
  const [text, setText] = useState('')
  const [shown, setShown] = useState<Agent | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Only the answer for what is in the box now is shown.
  const readRef = useRef(0)

  useEffect(() => {
    if (visible) return
    readRef.current += 1
    setText('')
    setShown(null)
    setError('')
    setBusy(false)
  }, [visible])

  // What the invite holds, read by the backend. Nothing is added yet.
  async function read (value: string) {
    setText(value)
    setShown(null)
    setError('')
    const asked = ++readRef.current
    if (!value.trim()) return
    const reply = await agentCall(call, 'read-invite', { text: value })
    if (asked !== readRef.current) return
    if (reply.ok && reply.agent) setShown(reply.agent as Agent)
    else setError(describeAgentInviteError(reply, { tablet: isTablet() }))
  }

  async function add () {
    if (!shown || busy) return
    setBusy(true)
    const reply = await agentCall(call, 'add-invite', { text })
    setBusy(false)
    if (reply.ok && reply.agent) onAdded(reply.agent as Agent)
    else setError(describeAgentInviteError(reply, { tablet: isTablet() }))
  }

  const tools = shown ? agentToolLines(shown.tools) as string[] : []

  return (
    <Modal
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType='fade'
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <KeyboardAvoidingView behavior='padding' style={styles.sheetRoot}>
        <Pressable accessibilityLabel={t('Close')} accessibilityRole='button' style={styles.backdrop} onPress={onClose} />
        <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + 14, paddingLeft: Math.max(insets.left, 16), paddingRight: Math.max(insets.right, 16) }]}>
          <View style={styles.sheetHeader}>
            <Text accessibilityRole='header' style={[styles.sheetTitle, { color: colors.text }]}>{t('Add from an invite')}</Text>
            <Pressable accessibilityRole='button' hitSlop={10} onPress={onClose}>
              <Text style={[styles.sheetClose, { color: colors.muted }]}>{t('Cancel')}</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps='handled' style={styles.sheetBody} contentContainerStyle={styles.sheetContent}>
            <View style={styles.pasteRow}>
              <TextInput
                accessibilityLabel={t('Paste an invite')}
                autoCapitalize='none'
                autoCorrect={false}
                maxLength={80000}
                multiline
                placeholder={t('Paste an invite')}
                placeholderTextColor={colors.muted}
                style={[styles.paste, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]}
                value={text}
                onChangeText={(value) => { void read(value) }}
              />
              <Pressable
                accessibilityRole='button'
                style={({ pressed }) => [styles.pasteButton, { borderColor: colors.border }, pressed ? styles.pressed : null]}
                onPress={() => { void Clipboard.getString().then((value) => read(value.slice(0, 80000))).catch(() => {}) }}
              >
                <Text style={[styles.pasteText, { color: colors.accent }]}>{t('Paste')}</Text>
              </Pressable>
            </View>
            {error !== '' && <Text accessibilityLiveRegion='polite' style={[styles.note, { color: colors.danger }]}>{error}</Text>}
            {shown && (
              <View style={styles.shown}>
                <View style={styles.shownWho}>
                  <AgentPicture picture={shown.picture} size={40} colors={colors} />
                  <Text style={[styles.shownName, { color: colors.text }]}>{shown.name}</Text>
                </View>
                {shown.instructions !== '' && (
                  <Text selectable={Platform.OS === 'ios'} style={[styles.instructions, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]}>{shown.instructions}</Text>
                )}
                <View style={styles.tools}>
                  <Text style={[styles.note, styles.strong, { color: colors.text }]}>{t('It will be able to:')}</Text>
                  {(tools.length > 0 ? tools : [t('Answer in words only')]).map((line) => <Text key={line} style={[styles.note, { color: colors.text }]}>{`•  ${line}`}</Text>)}
                </View>
                {agentCanChange(shown.tools) && <Text style={[styles.note, { color: colors.muted }]}>{t('Every change will ask you first.')}</Text>}
                <Text style={[styles.note, { color: colors.muted }]}>{t('It does not use what PeerSky remembers about you until you turn that on.')}</Text>
              </View>
            )}
          </ScrollView>
          <Pressable
            accessibilityRole='button'
            accessibilityState={{ disabled: !shown || busy }}
            disabled={!shown || busy}
            style={({ pressed }) => [styles.addButton, { backgroundColor: colors.accent }, !shown || busy ? styles.disabled : null, pressed ? styles.pressed : null]}
            onPress={() => { void add() }}
          >
            <Text style={styles.addText}>{t('Add agent')}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.45 },
  section: { gap: 8, paddingBottom: 6 },
  heading: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, paddingHorizontal: 6, textTransform: 'uppercase' },
  entries: { gap: 2 },
  entry: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 46, paddingHorizontal: 6 },
  entryIcon: { alignItems: 'center', borderRadius: 16, height: 32, justifyContent: 'center', width: 32 },
  entryText: { flexShrink: 1, fontSize: 15, fontWeight: '700' },
  spinner: { marginVertical: 14 },
  empty: { fontSize: 13.5, lineHeight: 19, paddingHorizontal: 6, paddingVertical: 4 },
  agent: { borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  agentRow: { alignItems: 'center', flexDirection: 'row', gap: 4, minHeight: 60, paddingEnd: 2, paddingStart: 10 },
  agentOpen: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 11, paddingVertical: 9 },
  agentCopy: { flex: 1, gap: 2 },
  agentNameRow: { alignItems: 'center', flexDirection: 'row', gap: 7 },
  agentName: { flexShrink: 1, fontSize: 15, fontWeight: '700' },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  workingDot: { borderRadius: 3, height: 6, width: 6 },
  agentAbout: { fontSize: 12.5, lineHeight: 17 },
  iconButton: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 44 },
  chatRow: { alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', minHeight: 46, paddingEnd: 2, paddingStart: 14 },
  chatOpen: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 10, paddingVertical: 10 },
  chatTitle: { flexShrink: 1, fontSize: 14 },
  chatCopy: { flex: 1, gap: 2 },
  chatWhenRow: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  chatWhen: { flexShrink: 1, fontSize: 12 },
  chatShown: { fontWeight: '700' },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, gap: 12, maxHeight: '88%', paddingTop: 16 },
  sheetHeader: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between' },
  sheetTitle: { flexShrink: 1, fontSize: 18, fontWeight: '800' },
  sheetClose: { fontSize: 14, fontWeight: '700' },
  sheetBody: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { gap: 12 },
  pasteRow: { alignItems: 'flex-start', flexDirection: 'row', gap: 8 },
  paste: { borderRadius: 12, borderWidth: 1, flex: 1, fontSize: 14, maxHeight: 92, minHeight: 46, paddingHorizontal: 12, paddingVertical: 10 },
  pasteButton: { alignItems: 'center', borderRadius: 12, borderWidth: 1, justifyContent: 'center', minHeight: 46, paddingHorizontal: 14 },
  pasteText: { fontSize: 14, fontWeight: '700' },
  note: { fontSize: 14, lineHeight: 20 },
  strong: { fontWeight: '700' },
  shown: { gap: 10 },
  shownWho: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  shownName: { flexShrink: 1, fontSize: 17, fontWeight: '800' },
  instructions: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, fontSize: 14, lineHeight: 20, padding: 12 },
  tools: { gap: 3 },
  addButton: { alignItems: 'center', borderRadius: 12, justifyContent: 'center', minHeight: 50, paddingHorizontal: 16 },
  addText: { color: '#ffffff', fontSize: 16, fontWeight: '800' }
})
