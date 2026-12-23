import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'

import { getLanguage, t } from '../i18n/i18n.mjs'
import { isTablet } from '../tablet'
import { useT } from '../i18n/useT'
import { describeAIAnswerLine, describeAIWait } from '../settings/ai-state.mjs'
import { usePhoneSideways } from '../use-keyboard-visible'
import { agentAbout, agentChatRows, agentWorkingLine, describeAgentError, describeAgentModel } from './agent-words.mjs'
import { agentCall, type AgentAsk, type AgentMessage, type AgentModelPick, type AgentRunView, type AgentStep, type AgentSummary } from './agents-client'
import { AI_READ_PACE_MS } from './ai-chat.mjs'
import type { AIChatColors } from './ai-colors'
import { AIMarkdown } from './AIMarkdown'
import { AISiteCard } from './AISiteCard'
import type { AICallRpc } from './ai-types'
import { AgentAskSheet, AgentPicture, AgentSteps } from './AgentParts'
import { agentRuns, chatDrafts, loadChatDrafts } from './agent-run-watch'
import { agentDraftKey } from './chat-drafts.mjs'
import { ToLatest, useListFollow } from './ListFollow'
import { EditingBar, FullScreenButton, FullScreenEditor, MessageActions, QuestionText, useTallWords } from './MessageActions'
import { reportAIAnswer } from './report-send'
import { publishSiteToHyper, siteOf, siteRecord } from './site.mjs'
import { AI_TEXT_ROOM } from './text-room.mjs'
import { VoiceMode, type VoiceTap } from './voice/VoiceMode'
import SoundwaveIcon from '../../assets/icons/soundwave.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import GearIcon from '../../assets/icons/bootstrap/gear.svg'
import HistoryIcon from '../../assets/icons/bootstrap/clock-history.svg'
import NewChatIcon from '../../assets/icons/bootstrap/pencil-square.svg'
import SendIcon from '../../assets/icons/peerchat/send.svg'

// A chat with an agent. The agent runs in the backend, where the mesh is
// (backend/ai/agents.mjs): this screen sends the question, reads the run as
// it goes (its steps in plain words, then the answer), and shows each ask
// with Allow and Don't allow. A write happens only after Allow here.
// Leaving the chat for another chat, agent or tab does not stop the run nor
// answer an ask: the run goes on (agent-runs.mjs), and back in the chat its
// question, steps, words and ask are there. The message box keeps its draft.
// Under an answer, Copy and Try again, as in AI Chat's own chats
// (MessageActions.tsx): Try again asks for a better answer (the SDK's
// againChat). Under the person's own message, Copy and Edit: its words go
// into the message box, and sent from there they run from that message,
// what came after it gone. Voice mode is AI Chat's own: the agent's steps
// show under its circle, only its answer is read aloud, and an ask closes
// it, to be answered by hand. A site in an answer shows with AI Chat's own
// card (AISiteCard.tsx), and the links it was published to stay with it.

const READ_WAIT_MS = 10000
const MAX_QUESTION = 32000
const MAX_READ_FAILURES = 3
const NO_STEPS: AgentStep[] = []
const NO_SOURCES: Array<{ n: number, url: string, title: string }> = []
const NO_DEVICES: string[] = []
const NO_LINKS: Array<{ url: string, title: string }> = []

// The run this screen reads, and what it shows of it so far.
type Live = {
  runId: string
  text: string
  steps: AgentStep[]
  device: string
  // On this phone's own model.
  local: boolean
  model: string
  retrying: boolean
  limit: number
  waiting: AgentRunView['waiting']
  memoryFrom?: string[]
}

type Row =
  | { key: string, kind: 'user', content: string, at: number }
  | { key: string, kind: 'answer', message: Extract<AgentMessage, { role: 'assistant' }>, last: boolean }
  | { key: string, kind: 'live', live: Live }

type MarkdownColors = Pick<AIChatColors, 'text' | 'muted' | 'accent' | 'accentSoft' | 'border' | 'code'>
type AnswerMessage = Extract<AgentMessage, { role: 'assistant' }>

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function AgentChat ({
  colors,
  isDark,
  call,
  agent,
  chatId,
  revision,
  onOpenList,
  onEditAgent,
  onChatChanged,
  onNewChat,
  onNotesMade,
  onOpenSettings,
  onOpenUrl
}: {
  colors: AIChatColors
  isDark: boolean
  call: AICallRpc
  agent: AgentSummary
  // The chat shown, or null for a new one.
  chatId: string | null
  // Moves when the mesh's devices or models change.
  revision: number
  onOpenList: () => void
  onEditAgent: () => void
  // The chat this screen is on now, once it has an id, and when it changed.
  onChatChanged: (chatId: string) => void
  onNewChat: () => void
  // The agent made a note: Recent notes takes it.
  onNotesMade: () => void
  onOpenSettings: () => void
  onOpenUrl: (url: string) => void
}) {
  const [messages, setMessages] = useState<AgentMessage[]>([])
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const [loading, setLoading] = useState(chatId !== null)
  const [live, setLive] = useState<Live | null>(null)
  const [ask, setAsk] = useState<AgentAsk | null>(null)
  // What was typed here before, in this chat or this agent's new chat.
  const [composer, setComposer] = useState<string>(() => chatDrafts.get(agentDraftKey(agent.id, chatId)))
  // The message box full screen, and whether its words fill the small one.
  const [fullScreen, setFullScreen] = useState(false)
  const tallWords = useTallWords()
  // Typing on a phone held sideways, the header and a new chat's welcome
  // step aside, as AI Chat's do, so the message box stays in view.
  const { typing: typingSideways } = usePhoneSideways()
  // A message of the person's being edited in the box: where it is in the
  // chat, and what the box held before, which it gets back after.
  const [editing, setEditing] = useState<{ at: number, draft: string } | null>(null)
  const editingRef = useRef(editing)
  editingRef.current = editing
  const [note, setNote] = useState('')
  const [pick, setPick] = useState<AgentModelPick | null>(null)
  const chatIdRef = useRef<string | null>(chatId)
  const runRef = useRef<{ runId: string, stopped: boolean } | null>(null)
  // From a message sent to the end of reading its run, kept chat included:
  // voice mode asks the next one only then, from a draw that may be old.
  const busyRef = useRef(false)
  const mountedRef = useRef(true)
  const composerRef = useRef<TextInput>(null)
  const sendingRef = useRef(false)
  const draftKeyRef = useRef(agentDraftKey(agent.id, chatId))
  // As in the plain chat: only the person's own scrolling leaves the end
  // (ListFollow.tsx).
  const { listRef, away, list } = useListFollow<Row>(live !== null)
  const madeRef = useRef(new Set<string>())
  const [voiceVisible, setVoiceVisible] = useState(false)
  // The answer voice mode reads aloud: its run, and the words it was given.
  const voiceTapRef = useRef<{ runId: string, tap: VoiceTap, said: string } | null>(null)
  // The question last asked in voice mode, so words said after it can join it.
  const voiceAskedRef = useRef<string>('')
  const callRef = useRef(call)
  callRef.current = call
  const handlers = useRef({ onChatChanged, onNotesMade })
  handlers.current = { onChatChanged, onNotesMade }

  // The chat as it is kept: its messages, and the run still on its way in it.
  const readChat = useCallback(async (id: string) => {
    const reply = await agentCall(callRef.current, 'chat', { agentId: agent.id, chatId: id })
    return {
      messages: reply.ok && Array.isArray(reply.chat?.messages) ? reply.chat.messages as AgentMessage[] : null,
      running: reply.ok && typeof reply.running === 'string' ? reply.running : ''
    }
  }, [agent.id])

  useEffect(() => {
    mountedRef.current = true
    if (chatId) {
      void readChat(chatId).then(({ messages: kept, running }) => {
        if (!mountedRef.current) return
        if (kept) setMessages(kept)
        setLoading(false)
        // An answer still coming, as when the person comes back to a chat
        // that went on while they were elsewhere: read on from it.
        if (!running) return
        agentRuns.watch((payload: object) => agentCall(callRef.current, 'read', payload), { runId: running, agentId: agent.id, chatId })
        if (mountedRef.current && !runRef.current) void follow(running)
      })
    }
    return () => {
      mountedRef.current = false
      // This screen stops reading; the run goes on, and an ask in it waits
      // for the person to come back (agent-runs.mjs).
      const run = runRef.current
      runRef.current = null
      if (run) run.stopped = true
    }
    // Once for the chat the screen opened on: it is drawn again for another.
  }, [])

  // The message box of this chat keeps its draft while another is shown,
  // and past a restart. An edit is not a draft.
  useEffect(() => {
    if (!editing) chatDrafts.set(draftKeyRef.current, composer)
  }, [composer, editing])
  useEffect(() => {
    void loadChatDrafts().then(() => {
      if (mountedRef.current && !editingRef.current) setComposer((typed) => typed || chatDrafts.get(draftKeyRef.current))
    })
  }, [])

  // The model it would run on now, for the line under its name and the
  // note when only a small one, or none, can use tools.
  useEffect(() => {
    let current = true
    // What a refused send said of the model it had then is not said of this one.
    setNote('')
    void agentCall(call, 'model', { id: agent.id }).then((reply) => {
      if (current && reply.ok && reply.pick) setPick(reply.pick as AgentModelPick)
    })
    return () => { current = false }
  }, [agent.id, agent.model, call, revision])

  // The screen stays on while a run is at work, here or elsewhere
  // (agent-run-watch.ts).
  const running = live !== null

  // Reads a run to its end: its steps and words as they come, and each ask.
  async function follow (runId: string) {
    const run = { runId, stopped: false }
    runRef.current = run
    busyRef.current = true
    let version = 0
    let turn = 0
    let from = 0
    let stepsVersion = 0
    let failures = 0
    let text = ''
    let steps: AgentStep[] = NO_STEPS
    setLive({ runId, text: '', steps, device: '', local: false, model: '', retrying: false, limit: 0, waiting: null })
    while (!run.stopped) {
      const readAt = Date.now()
      const reply = await agentCall(callRef.current, 'read', { runId, version, turn, from, stepsVersion, waitMs: READ_WAIT_MS })
      if (run.stopped || !mountedRef.current) return
      if (!reply.ok) {
        failures += 1
        // Gone, or AI went off: the kept chat says how it ended.
        if (reply.code === 'ERR_NOT_FOUND' || reply.code === 'ERR_AI_DISABLED' || reply.code === 'ERR_BAD_REQUEST' || failures >= MAX_READ_FAILURES) break
        await delay(400 * failures)
        continue
      }
      failures = 0
      const view = reply as unknown as AgentRunView
      // A long read that ended with nothing new draws nothing.
      const moved = view.version !== version
      text = view.turn === turn ? text.slice(0, view.from) + view.text : view.text
      if (Array.isArray(view.steps)) steps = view.steps
      version = view.version
      turn = view.turn
      from = view.next
      stepsVersion = view.stepsVersion
      // A note it made shows in P2PMD's Recent notes at once.
      for (const step of steps) {
        const key = `${runId}:${step.n}`
        if (step.status === 'done' && step.mode === 'create' && !madeRef.current.has(key)) {
          madeRef.current.add(key)
          handlers.current.onNotesMade()
        }
      }
      // The note is about the model it really runs on.
      const ran = view.model
      if (ran?.name) setPick((shown) => shown?.ok && shown.name === ran.name && shown.weak === ran.weak && shown.local === ran.local ? shown : { ok: true, name: ran.name, weak: ran.weak === true, local: ran.local === true })
      if (moved) {
        setLive({
          runId,
          text,
          steps,
          device: view.device || '',
          local: view.local === true,
          model: view.model?.name || '',
          retrying: view.retry !== null,
          limit: view.limit || 0,
          waiting: view.waiting,
          memoryFrom: Array.isArray(view.memoryFrom) ? view.memoryFrom : undefined
        })
      }
      // Voice mode reads the answer as it comes. Words of a turn that went
      // on to use a tool were not the answer: what is not said yet goes.
      const voice = voiceTapRef.current
      if (voice?.runId === runId && view.ask) {
        voice.tap.end({ answer: '' })
        voiceTapRef.current = null
        setVoiceVisible(false)
      } else if (voice?.runId === runId && text !== voice.said) {
        if (!text.startsWith(voice.said)) voice.tap.restart()
        voice.tap.update(text)
        voice.said = text
      }
      // The keyboard steps aside for an ask, and does not jump back after it.
      if (view.ask) Keyboard.dismiss()
      setAsk((shown) => shown?.id === view.ask?.id ? shown : view.ask)
      if (view.done) break
      // Read at most as often as the plain chat reads an answer: the words
      // that came meanwhile are drawn together, about once a frame.
      const early = AI_READ_PACE_MS - (Date.now() - readAt)
      if (early > 0) await delay(early)
    }
    if (runRef.current === run) runRef.current = null
    if (!mountedRef.current) return
    setAsk(null)
    // The chat as the backend kept it: the answer, its steps, how it ended.
    // It takes the place of the answer on its way in the same draw, in the
    // same row, so the answer is never shown twice nor drawn anew.
    const id = chatIdRef.current
    const kept = id ? await readChat(id) : null
    if (!mountedRef.current) return
    if (kept?.messages) setMessages(kept.messages)
    setLive(null)
    busyRef.current = false
    // Voice mode reads the answer to its end, or listens again.
    const voice = voiceTapRef.current
    if (voice?.runId === runId) {
      voiceTapRef.current = null
      const last = kept?.messages?.at(-1)
      voice.tap.end(last?.role === 'assistant' && last.status !== 'stopped' ? { answer: last.status === 'done' ? last.content : '' } : { aborted: true })
    }
    if (id) handlers.current.onChatChanged(id)
  }

  // send: a message. resume: Go on. again: Try again on the answer at `at`,
  // or the question there with new words (text). voice: said in voice mode,
  // whose tap reads the answer aloud.
  async function start (op: 'send' | 'resume' | 'again', text = '', { at = -1, voice = null }: { at?: number, voice?: VoiceTap | null } = {}) {
    if (runRef.current || busyRef.current) return false
    busyRef.current = true
    setNote('')
    const reply = await agentCall(call, op, {
      agentId: agent.id,
      ...(chatIdRef.current ? { chatId: chatIdRef.current } : {}),
      ...(text ? { text } : {}),
      ...(op === 'again' ? { at } : {}),
      ...(voice ? { voice: true } : {}),
      locale: getLanguage()
    })
    const taken = reply.ok && typeof reply.runId === 'string' && typeof reply.chatId === 'string'
    if (taken) {
      // Followed whatever is on screen from now on; sent from the box, what
      // was typed for it is no draft any more, and a draft goes with its chat.
      agentRuns.watch((payload: object) => agentCall(callRef.current, 'read', payload), { runId: reply.runId, agentId: agent.id, chatId: reply.chatId })
      const key = agentDraftKey(agent.id, reply.chatId)
      if (op === 'send' && !voice) chatDrafts.delete(draftKeyRef.current)
      else if (key !== draftKeyRef.current) {
        chatDrafts.set(key, chatDrafts.get(draftKeyRef.current))
        chatDrafts.delete(draftKeyRef.current)
      }
      draftKeyRef.current = key
      if (voice) voiceTapRef.current = { runId: reply.runId, tap: voice, said: '' }
    }
    if (!taken) busyRef.current = false
    if (!mountedRef.current) return false
    if (!taken) {
      setNote(describeAgentError(reply.code, reply.reason, reply))
      return false
    }
    chatIdRef.current = reply.chatId
    list.follow()
    setMessages((current) => {
      // The stopped answer gives way to the one that goes on from it; one
      // asked again, with what came after it, to its new answer.
      const kept = current.slice()
      if (op === 'resume') while (kept.length > 0 && kept[kept.length - 1].role === 'assistant') kept.pop()
      else if (op === 'again') {
        let question = Math.min(at, kept.length - 1)
        while (question > 0 && kept[question].role !== 'user') question--
        kept.length = question + 1
        if (text) kept[question] = { role: 'user', content: text }
      } else kept.push({ role: 'user', content: text })
      return kept
    })
    handlers.current.onChatChanged(reply.chatId)
    void follow(reply.runId)
    return true
  }

  // The message box is emptied only once the send was taken. Emptied first
  // and filled again after a refusal that came at once ("This device has no
  // model that can use tools."), an iPhone sometimes kept the box empty, and
  // what the person typed was gone.
  async function send () {
    const text = composer.trim()
    if (!text || running || sendingRef.current) return
    sendingRef.current = true
    const edit = editingRef.current
    try {
      if (!(await (edit ? start('again', text, { at: edit.at }) : start('send', text))) || !mountedRef.current) return
      if (edit) endEdit()
      else {
        setComposer('')
        composerRef.current?.clear()
      }
    } finally {
      sendingRef.current = false
    }
  }

  function stop () {
    const run = runRef.current
    if (run) void agentCall(call, 'stop', { runId: run.runId })
  }

  // Edit under a message of the person's: its words go into the box, a new
  // one for each, as in AI Chat's own chats (AIChatScreen.tsx startEdit).
  function startEdit (at: number) {
    const message = messagesRef.current[at]
    if (runRef.current || busyRef.current || message?.role !== 'user') return
    setEditing({ at, draft: editingRef.current ? editingRef.current.draft : composer })
    setComposer(message.content)
  }

  // A site in an answer, published to Hyper as from AI Chat's own chats
  // (site.mjs). The backend keeps the link with the answer.
  async function publishSite (message: AnswerMessage, title: string) {
    const at = messagesRef.current.indexOf(message)
    const site = siteOf(message.content)
    const id = chatIdRef.current
    if (at === -1 || !site || !id) throw new Error(t('Upload failed.'))
    const url = await publishSiteToHyper(call, site, title)
    const kept = siteRecord({ links: [...(message.site?.links || []), { url, title }] })
    void agentCall(call, 'site', { agentId: agent.id, chatId: id, at, site: kept })
    if (mountedRef.current) setMessages((current) => current.map((m) => m === message ? { ...message, site: kept } : m))
    return url
  }

  // Sent or not, the box gets back what it held.
  function endEdit () {
    const was = editingRef.current
    if (!was) return
    setEditing(null)
    setComposer(was.draft)
  }

  // Voice mode asks as a typed message goes. again: the person went on
  // talking, so the question asked last in voice mode takes these words in
  // its place, and its answer cut short goes.
  async function voiceAsk (words: string, tap: VoiceTap, { again = false }: { again?: boolean } = {}) {
    const text = words.slice(0, MAX_QUESTION)
    const last = messagesRef.current.map((message) => message.role).lastIndexOf('user')
    const joins = again && last !== -1 && messagesRef.current[last].content === voiceAskedRef.current
    if (!(await start(joins ? 'again' : 'send', text, { at: last, voice: tap }))) throw new Error('Not sent')
    voiceAskedRef.current = text
  }

  function whenIdle () {
    return new Promise<void>((resolve) => {
      const check = () => {
        if (!busyRef.current || !mountedRef.current) resolve()
        else setTimeout(check, 100)
      }
      check()
    })
  }

  // Only the ask on screen is answered, and only by its two buttons.
  function answer (allow: boolean) {
    const pending = ask
    const run = runRef.current
    if (!pending || !run) return
    setAsk(null)
    void agentCall(call, 'answer', { runId: run.runId, askId: pending.id, allow })
  }

  const rows = agentChatRows(messages, live) as Row[]

  const modelNote = describeAgentModel(pick) as string
  const where = pick?.ok ? [pick.name, pick.local ? t('Only this device') : ''].filter(Boolean).join(' · ') : ''
  const empty = rows.length === 0 && !loading
  const canSend = composer.trim() !== '' && !running
  // Full screen by the box once its words fill it, and while a message is edited.
  const offerFullScreen = tallWords.tall || editing !== null
  const placeholder = t('Message {name}', { name: agent.name })
  const busy = running || editing !== null
  // The same from one draw to the next, so a word arriving in the answer on
  // its way draws that answer alone, not the ones above it.
  const markdownColors = useMemo(() => ({ text: colors.text, muted: colors.muted, accent: colors.accent, accentSoft: colors.accentSoft, border: colors.border, code: colors.code }), [colors])
  const rowActionsRef = useRef({ start, startEdit, publishSite, onOpenUrl, messages })
  rowActionsRef.current = { start, startEdit, publishSite, onOpenUrl, messages }
  const goOnFromRow = useCallback(() => { void rowActionsRef.current.start('resume') }, [])
  const openUrlFromRow = useCallback((url: string) => rowActionsRef.current.onOpenUrl(url), [])
  const editFromRow = useCallback((at: number) => rowActionsRef.current.startEdit(at), [])
  const publishFromRow = useCallback((message: AnswerMessage, title: string) => rowActionsRef.current.publishSite(message, title), [])
  const retryFromRow = useCallback((message: AnswerMessage) => {
    const at = rowActionsRef.current.messages.indexOf(message)
    if (at !== -1) void rowActionsRef.current.start('again', '', { at })
  }, [])
  // An agent runs on the person's own devices only, never a stranger's.
  const reportFromRow = useCallback((message: AnswerMessage) => {
    const said = rowActionsRef.current.messages
    const asked = said.slice(0, Math.max(0, said.indexOf(message))).reverse().find((m) => m.role === 'user')
    reportAIAnswer({ question: asked?.content || '', answer: message.content, model: message.model || '', own: true })
  }, [])
  // What the answer voice mode waits for is doing, as its row says it.
  const voiceTask = voiceVisible && live ? agentWorkingLine(live.steps, { text: live.text, wait: describeAIWait(live.waiting, { model: live.model }) }) as string : ''

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.border }, typingSideways ? styles.aside : null]}>
        <Pressable
          accessibilityLabel={t('Past chats')}
          accessibilityRole='button'
          hitSlop={6}
          style={({ pressed }) => [styles.headerAction, pressed ? styles.pressed : null]}
          onPress={onOpenList}
        >
          <HistoryIcon width={20} height={20} color={colors.accent} />
        </Pressable>
        <Pressable
          accessibilityHint={t('Edit agent')}
          accessibilityLabel={agent.name}
          accessibilityRole='button'
          style={({ pressed }) => [styles.agentButton, pressed ? styles.pressed : null]}
          onPress={onEditAgent}
        >
          <AgentPicture picture={agent.picture} size={30} colors={colors} />
          <View style={styles.agentCopy}>
            <Text numberOfLines={1} style={[styles.agentName, { color: colors.text }]}>{agent.name}</Text>
            {where !== '' && <Text numberOfLines={1} style={[styles.agentWhere, { color: colors.muted }]}>{where}</Text>}
          </View>
          <ChevronRightIcon width={14} height={14} color={colors.muted} style={styles.chevronDown} />
        </Pressable>
        <Pressable
          accessibilityLabel={t('New chat')}
          accessibilityRole='button'
          disabled={rows.length === 0}
          hitSlop={6}
          style={[styles.headerAction, rows.length === 0 ? styles.disabled : null]}
          onPress={onNewChat}
        >
          <NewChatIcon width={20} height={20} color={colors.accent} />
        </Pressable>
        <Pressable
          accessibilityLabel={t('Local AI settings')}
          accessibilityRole='button'
          hitSlop={6}
          style={({ pressed }) => [styles.headerAction, pressed ? styles.pressed : null]}
          onPress={onOpenSettings}
        >
          <GearIcon width={20} height={20} color={colors.muted} />
        </Pressable>
      </View>

      {loading
        ? <View style={styles.centered}><ActivityIndicator color={colors.muted} /></View>
        : empty
          ? (
            <ScrollView contentContainerStyle={[styles.welcome, typingSideways ? styles.aside : null]} keyboardShouldPersistTaps='handled'>
              <AgentPicture picture={agent.picture} size={60} colors={colors} />
              <Text style={[styles.startTitle, { color: colors.text }]}>{agent.name}</Text>
              {agentAbout(agent) !== '' && (
                <Text numberOfLines={4} style={[styles.startAbout, { color: colors.muted }]}>{agentAbout(agent)}</Text>
              )}
              {agent.starters.length > 0 && (
                <View style={styles.starters}>
                  {agent.starters.map((starter) => (
                    <Pressable
                      key={starter}
                      accessibilityRole='button'
                      style={({ pressed }) => [styles.starter, { backgroundColor: colors.surface, borderColor: colors.border }, pressed ? styles.pressed : null]}
                      // Into the box, to finish and send: a starter is often
                      // the start of a sentence.
                      onPress={() => {
                        // What the person has typed is never lost to a tap
                        // on a starter: it goes after the starter's words.
                        setComposer((typed) => {
                          const kept = typed.trim()
                          if (!kept) return starter
                          return kept.startsWith(starter) ? typed : `${starter} ${kept}`
                        })
                        composerRef.current?.focus()
                      }}
                    >
                      <Text numberOfLines={3} style={[styles.starterText, { color: colors.text }]}>{starter}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              <Text style={[styles.privacyLine, { color: colors.muted }]}>{t('Agents run on your own devices. They never use the public mesh.')}</Text>
            </ScrollView>
            )
          : (
            <View style={styles.listWrap}>
              <FlatList
                ref={listRef}
                contentContainerStyle={styles.messageList}
                data={rows}
                keyboardDismissMode='interactive'
                keyboardShouldPersistTaps='handled'
                keyExtractor={(row) => row.key}
                {...list.props}
                renderItem={({ item }) => item.kind === 'user'
                  ? <QuestionRow at={item.at} busy={running} chatId={chatId} colors={colors} content={item.content} onEdit={editFromRow} />
                  : (
                    <AnswerRow
                      busy={busy}
                      colors={colors}
                      last={item.kind === 'answer' && item.last}
                      live={item.kind === 'live' ? item.live : null}
                      markdownColors={markdownColors}
                      message={item.kind === 'answer' ? item.message : null}
                      onGoOn={goOnFromRow}
                      onOpenUrl={openUrlFromRow}
                      onPublishSite={publishFromRow}
                      onReport={reportFromRow}
                      onRetry={retryFromRow}
                    />
                    )}
              />
              {away && <ToLatest colors={colors} onPress={list.toEnd} />}
            </View>
            )}

      {(note !== '' || modelNote !== '') && (
        <Text accessibilityLiveRegion='polite' style={[styles.notice, { backgroundColor: colors.surface, borderTopColor: colors.border, color: note !== '' ? colors.danger : colors.muted }]}>
          {note || modelNote}
        </Text>
      )}

      {editing && <EditingBar colors={colors} text={messages[editing.at]?.content || ''} onCancel={endEdit} />}

      <View style={[styles.composer, { borderTopColor: colors.border }]}>
        <View style={styles.composerBox}>
          <TextInput
            key={editing ? `edit-${editing.at}` : 'message'}
            ref={composerRef}
            accessibilityLabel={t('Message')}
            autoFocus={editing !== null}
            autoComplete='off'
            importantForAutofill='no'
            maxLength={MAX_QUESTION}
            multiline
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            style={[styles.composerInput, offerFullScreen ? styles.composerInputRoomy : null, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]}
            textContentType='none'
            value={composer}
            onChangeText={setComposer}
            onContentSizeChange={tallWords.onContentSizeChange}
          />
          {offerFullScreen && <FullScreenButton colors={colors} onPress={() => setFullScreen(true)} />}
        </View>
        {running
          ? (
            <Pressable
              accessibilityLabel={t('Stop')}
              accessibilityRole='button'
              style={({ pressed }) => [styles.sendButton, { backgroundColor: colors.accent }, pressed ? styles.pressed : null]}
              onPress={stop}
            >
              <View style={styles.stopGlyph} />
            </Pressable>
            )
          : composer.trim() === '' && !editing
            ? (
              <Pressable
                accessibilityLabel={t('Voice mode')}
                accessibilityRole='button'
                accessibilityState={{ disabled: pick?.ok === false }}
                disabled={pick?.ok === false}
                style={({ pressed }) => [styles.sendButton, { backgroundColor: colors.accent }, pick?.ok === false ? styles.disabled : null, pressed ? styles.pressed : null]}
                onPress={() => setVoiceVisible(true)}
              >
                <SoundwaveIcon width={21} height={21} color='#ffffff' />
              </Pressable>
              )
            : (
            <Pressable
              accessibilityLabel={t('Send')}
              accessibilityRole='button'
              accessibilityState={{ disabled: !canSend }}
              disabled={!canSend}
              style={({ pressed }) => [styles.sendButton, { backgroundColor: colors.accent }, canSend ? null : styles.disabled, pressed ? styles.pressed : null]}
              onPress={() => { void send() }}
            >
              <SendIcon width={20} height={20} color='#ffffff' />
            </Pressable>
            )}
      </View>

      <FullScreenEditor
        visible={fullScreen}
        colors={colors}
        value={composer}
        placeholder={placeholder}
        maxLength={MAX_QUESTION}
        editing={editing ? messages[editing.at]?.content || '' : null}
        canSend={canSend}
        onChangeText={setComposer}
        onSend={() => {
          setFullScreen(false)
          void send()
        }}
        onCancelEdit={() => {
          setFullScreen(false)
          endEdit()
        }}
        onClose={() => setFullScreen(false)}
      />

      <AgentAskSheet ask={ask} agentName={agent.name} picture={agent.picture} colors={colors} onAnswer={answer} />

      <VoiceMode
        visible={voiceVisible}
        isDark={isDark}
        call={call}
        ask={voiceAsk}
        stopAnswer={stop}
        whenIdle={whenIdle}
        slow={false}
        task={voiceTask}
        onClose={() => setVoiceVisible(false)}
        onOpenSettings={() => {
          setVoiceVisible(false)
          onOpenSettings()
        }}
        // A link in a spoken answer: the call ends and the link opens.
        onOpenUrl={(url) => {
          setVoiceVisible(false)
          onOpenUrl(url)
        }}
      />
    </View>
  )
}

// The person's own message, at `at` in the chat, with Copy and Edit.
const QuestionRow = memo(function QuestionRow ({ at, busy, chatId, colors, content, onEdit }: { at: number, busy: boolean, chatId: string | null, colors: AIChatColors, content: string, onEdit: (at: number) => void }) {
  return (
    <View style={[styles.messageRow, styles.messageRowSelf]}>
      <View style={[styles.bubble, { backgroundColor: colors.selfBubble }]}>
        <QuestionText id={`${chatId || ''}:${at}`} text={content} colors={colors} />
      </View>
      <MessageActions busy={busy} colors={colors} text={content} onEdit={() => onEdit(at)} />
    </View>
  )
})

// An answer: one the chat keeps (message), or the one on its way (live).
// Drawn again only when what it is given changed. A kept answer is the same
// object from one read of the run to the next, and its buttons reach the
// screen through functions that never change (rowActionsRef), so the words
// arriving in the answer on its way draw that answer alone.
const AnswerRow = memo(function AnswerRow ({
  busy,
  colors,
  last,
  live,
  markdownColors,
  message,
  onGoOn,
  onOpenUrl,
  onPublishSite,
  onReport,
  onRetry
}: {
  // A run is on its way, or a message is edited: Try again waits.
  busy: boolean
  colors: AIChatColors
  last: boolean
  live: Live | null
  markdownColors: MarkdownColors
  message: AnswerMessage | null
  onGoOn: () => void
  onOpenUrl: (url: string) => void
  onPublishSite: (message: AnswerMessage, title: string) => Promise<string>
  onReport: (message: AnswerMessage) => void
  onRetry: (message: AnswerMessage) => void
}) {
  // A new language draws it again, though nothing it was given changed.
  useT()
  const steps = live ? live.steps : message?.steps || NO_STEPS
  const content = live ? live.text : message?.content || ''
  const model = live ? live.model : message?.model || ''
  // The model and where it ran, as AI Chat says it above its own answers.
  const where = describeAIAnswerLine(model, {
    local: live ? live.local : message?.local === true,
    executorName: live ? live.device : message?.device || ''
  }, [], { tablet: isTablet() })
  const limit = live ? live.limit : message?.limit || 0
  // As AI Chat says it above an answer that used another device's memory.
  const memoryFrom = (live ? live.memoryFrom : message?.memoryFrom) || NO_DEVICES
  const waiting = live ? describeAIWait(live.waiting, { model }) as string : ''
  // On the step list's next line, which the next step takes over.
  const working = live ? agentWorkingLine(steps, { text: content, wait: waiting }) as string : ''
  // A site in a finished answer shows under it, as in AI Chat's own (site.mjs).
  const site = useMemo(() => message?.status === 'done' && message.finish !== 'length' ? siteOf(message.content) : null, [message])
  return (
    <View style={styles.messageRow}>
      {where !== '' && <Text style={[styles.where, { color: colors.muted }]}>{where}</Text>}
      {memoryFrom.length > 0 && (
        <Text style={[styles.where, { color: colors.muted }]}>{t('From what {device} remembers', { device: memoryFrom.join(t(', ')) })}</Text>
      )}
      <View style={[styles.bubble, styles.answerBubble, { backgroundColor: colors.peerBubble }]}>
        <AgentSteps steps={steps} colors={colors} live={live !== null} working={working} />
        {live?.retrying === true && (
          <Text style={[styles.note, { color: colors.muted }]}>{t('Trying again on another device')}</Text>
        )}
        {limit > 0 && (
          <Text style={[styles.note, { color: colors.muted }]}>{t('It stopped after {n} steps', { n: limit })}</Text>
        )}
        {content !== '' && (
          <AIMarkdown colors={markdownColors} sources={NO_SOURCES} streaming={live !== null} text={content} onOpenUrl={onOpenUrl} />
        )}
        {/* A device that makes it wait once it writes: short of memory,
            busy, or gone quiet. */}
        {content !== '' && waiting !== '' && (
          <View style={styles.waitingRow}>
            <ActivityIndicator size='small' color={colors.muted} />
            <Text numberOfLines={2} style={[styles.note, styles.waitingText, { color: colors.muted }]}>{waiting}</Text>
          </View>
        )}
        {message?.status === 'done' && steps.some((step) => step.status === 'denied') && (
          // A small model sometimes says it did it anyway.
          <Text style={[styles.note, { color: colors.muted }]}>{t('What you did not allow was not done.')}</Text>
        )}
        {message?.status === 'stopped' && (
          <View style={styles.stoppedRow}>
            <Text style={[styles.note, styles.stoppedText, { color: colors.muted }]}>{message.cut ? t('It stopped before it finished.') : t('Stopped')}</Text>
            {last && (
              <Pressable accessibilityRole='button' hitSlop={8} onPress={onGoOn}>
                <Text style={[styles.retry, { color: colors.accent }]}>{t('Go on')}</Text>
              </Pressable>
            )}
          </View>
        )}
        {message?.status === 'done' && message.finish === 'length' && (
          <Text style={[styles.note, { color: colors.muted }]}>{t('This answer hit the length limit.')}</Text>
        )}
        {message?.status === 'error' && (
          <View style={styles.errorBlock}>
            <Text style={[styles.note, { color: colors.danger }]}>{describeAgentError(message.error)}</Text>
            {last && (
              <Pressable accessibilityRole='button' hitSlop={8} onPress={onGoOn}>
                <Text style={[styles.retry, { color: colors.accent }]}>{t('Go on')}</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
      {site && message && <AISiteCard colors={colors} links={message.site?.links || NO_LINKS} site={site} onOpenUrl={onOpenUrl} onPublish={(title) => onPublishSite(message, title)} />}
      {message?.status === 'done' && content !== '' && <MessageActions busy={busy} colors={colors} text={content} onReport={() => onReport(message)} onRetry={() => onRetry(message)} />}
    </View>
  )
})

const styles = StyleSheet.create({
  screen: { flex: 1 },
  centered: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.45 },
  // Room above and under the model's name and the line under it, which
  // wraps to two lines in a longer language or with large text.
  header: { alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 2, minHeight: 58, paddingHorizontal: 6, paddingVertical: 6 },
  // What steps aside while typing on a phone held sideways (usePhoneSideways).
  aside: { display: 'none' },
  headerAction: { alignItems: 'center', borderRadius: 22, justifyContent: 'center', minHeight: 44, minWidth: 44 },
  agentButton: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 9, minHeight: 44, paddingHorizontal: 6 },
  agentCopy: { flexShrink: 1, gap: 2 },
  agentName: { fontSize: 16, fontWeight: '800' },
  agentWhere: { fontSize: 12, fontWeight: '600', lineHeight: 16 },
  chevronDown: { transform: [{ rotate: '90deg' }] },
  welcome: { alignItems: 'center', flexGrow: 1, gap: 12, justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 24 },
  startTitle: { fontSize: 21, fontWeight: '800', textAlign: 'center' },
  startAbout: { fontSize: 14, lineHeight: 20, maxWidth: 440, textAlign: 'center' },
  starters: { gap: 8, maxWidth: 520, paddingTop: 4, width: '100%' },
  starter: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center', minHeight: 48, paddingHorizontal: 14, paddingVertical: 11 },
  starterText: { fontSize: 14, lineHeight: 19 },
  privacyLine: { fontSize: 12, lineHeight: 17, marginTop: 4, maxWidth: 420, textAlign: 'center' },
  listWrap: { flex: 1 },
  messageList: { flexGrow: 1, justifyContent: 'flex-end', padding: 14, paddingBottom: 8 },
  messageRow: { alignItems: 'flex-start', marginBottom: 12 },
  messageRowSelf: { alignItems: 'flex-end' },
  bubble: { borderRadius: 15, maxWidth: '86%', paddingHorizontal: 12, paddingVertical: 9 },
  answerBubble: { gap: 8, maxWidth: '92%', minWidth: 120, width: '92%' },
  where: { fontSize: 11, fontWeight: '700', marginBottom: 4, marginHorizontal: 4, paddingBottom: AI_TEXT_ROOM },
  // Each text of an answer has room under it, so iOS never drops its last
  // line far down a long chat (text-room.mjs).
  note: { fontSize: 13, lineHeight: 18, paddingBottom: AI_TEXT_ROOM },
  waitingRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  waitingText: { flexShrink: 1 },
  stoppedRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  stoppedText: { flexShrink: 1 },
  retry: { fontSize: 13, fontWeight: '800' },
  errorBlock: { gap: 6 },
  notice: { borderTopWidth: 1, fontSize: 13, lineHeight: 18, paddingHorizontal: 14, paddingVertical: 9 },
  composer: { alignItems: 'flex-end', borderTopWidth: 1, flexDirection: 'row', gap: 8, padding: 10 },
  composerBox: { flex: 1 },
  composerInput: { borderRadius: 18, borderWidth: 1, fontSize: 15, maxHeight: 132, minHeight: 42, paddingHorizontal: 13, paddingVertical: 9 },
  composerInputRoomy: { paddingRight: 36 },
  sendButton: { alignItems: 'center', borderRadius: 21, height: 42, justifyContent: 'center', width: 42 },
  stopGlyph: { backgroundColor: '#ffffff', borderRadius: 3, height: 14, width: 14 },
})
