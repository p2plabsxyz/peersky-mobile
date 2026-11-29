import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'

import { getLanguage, t } from '../i18n/i18n.mjs'
import { useT } from '../i18n/useT'
import { describeAIWait } from '../settings/ai-state.mjs'
import { agentAbout, describeAgentError, describeAgentModel } from './agent-words.mjs'
import { agentCall, type AgentAsk, type AgentMessage, type AgentModelPick, type AgentRunView, type AgentStep, type AgentSummary } from './agents-client'
import { AI_READ_PACE_MS } from './ai-chat.mjs'
import type { AIChatColors } from './ai-colors'
import { AIMarkdown } from './AIMarkdown'
import type { AICallRpc } from './ai-types'
import { AgentAskSheet, AgentPicture, AgentSteps } from './AgentParts'
import { agentDrafts, agentRuns } from './agent-run-watch'
import { agentDraftKey } from './agent-runs.mjs'
import { followAfterListScroll, listGap, mayScrollToEnd } from './list-follow.mjs'
import { AI_TEXT_ROOM } from './text-room.mjs'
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

const READ_WAIT_MS = 10000
const MAX_QUESTION = 32000
const MAX_READ_FAILURES = 3
const NO_STEPS: AgentStep[] = []
const NO_SOURCES: Array<{ n: number, url: string, title: string }> = []
const NO_DEVICES: string[] = []

// The run this screen reads, and what it shows of it so far.
type Live = {
  runId: string
  text: string
  steps: AgentStep[]
  device: string
  model: string
  retrying: boolean
  limit: number
  waiting: AgentRunView['waiting']
  memoryFrom?: string[]
}

type Row =
  | { key: string, kind: 'user', content: string }
  | { key: string, kind: 'answer', message: Extract<AgentMessage, { role: 'assistant' }>, last: boolean }
  | { key: string, kind: 'live', live: Live }

type MarkdownColors = Pick<AIChatColors, 'text' | 'muted' | 'accent' | 'accentSoft' | 'border' | 'code'>

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function AgentChat ({
  colors,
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
  const [loading, setLoading] = useState(chatId !== null)
  const [live, setLive] = useState<Live | null>(null)
  const [ask, setAsk] = useState<AgentAsk | null>(null)
  // What was typed here before, in this chat or this agent's new chat.
  const [composer, setComposer] = useState<string>(() => agentDrafts.get(agentDraftKey(agent.id, chatId)))
  const [note, setNote] = useState('')
  const [pick, setPick] = useState<AgentModelPick | null>(null)
  const [away, setAway] = useState(false)
  const chatIdRef = useRef<string | null>(chatId)
  const runRef = useRef<{ runId: string, stopped: boolean } | null>(null)
  const mountedRef = useRef(true)
  const composerRef = useRef<TextInput>(null)
  const sendingRef = useRef(false)
  const draftKeyRef = useRef(agentDraftKey(agent.id, chatId))
  const listRef = useRef<FlatList<Row>>(null)
  const followRef = useRef(true)
  const touchingRef = useRef(false)
  const releaseRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastYRef = useRef(0)
  const madeRef = useRef(new Set<string>())
  const callRef = useRef(call)
  callRef.current = call
  const handlers = useRef({ onChatChanged, onNotesMade })
  handlers.current = { onChatChanged, onNotesMade }

  // The chat as it is kept, read when the screen opens on it.
  const load = useCallback(async (id: string) => {
    const reply = await agentCall(callRef.current, 'chat', { agentId: agent.id, chatId: id })
    if (!mountedRef.current) return ''
    if (reply.ok && Array.isArray(reply.chat?.messages)) setMessages(reply.chat.messages as AgentMessage[])
    setLoading(false)
    return reply.ok && typeof reply.running === 'string' ? reply.running : ''
  }, [agent.id])

  useEffect(() => {
    mountedRef.current = true
    if (chatId) {
      void load(chatId).then((running) => {
        // An answer still coming, as when the person comes back to a chat
        // that went on while they were elsewhere: read on from it.
        if (!running) return
        agentRuns.watch((payload: object) => agentCall(callRef.current, 'read', payload), { runId: running, agentId: agent.id, chatId })
        if (mountedRef.current && !runRef.current) void follow(running)
      })
    }
    return () => {
      mountedRef.current = false
      if (releaseRef.current) clearTimeout(releaseRef.current)
      releaseRef.current = null
      // This screen stops reading; the run goes on, and an ask in it waits
      // for the person to come back (agent-runs.mjs).
      const run = runRef.current
      runRef.current = null
      if (run) run.stopped = true
    }
    // Once for the chat the screen opened on: it is drawn again for another.
  }, [])

  // The message box of this chat keeps its draft while another is shown.
  useEffect(() => {
    agentDrafts.set(draftKeyRef.current, composer)
  }, [composer])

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

  function scrollToEnd () {
    const scroll = listRef.current?.getNativeScrollRef() as unknown as { scrollToEnd?: (options: { animated: boolean }) => void } | null | undefined
    if (typeof scroll?.scrollToEnd === 'function') scroll.scrollToEnd({ animated: false })
    else listRef.current?.scrollToEnd({ animated: false })
  }

  function keepAtEnd () {
    if (mayScrollToEnd({ follow: followRef.current, touching: touchingRef.current })) scrollToEnd()
  }

  // The finger is off and the list has stopped: back on the very end if
  // it follows.
  function releaseList () {
    if (releaseRef.current) clearTimeout(releaseRef.current)
    releaseRef.current = null
    touchingRef.current = false
    keepAtEnd()
  }

  function setFollow (on: boolean) {
    if (followRef.current === on) return
    followRef.current = on
    setAway(!on)
  }

  // Reads a run to its end: its steps and words as they come, and each ask.
  async function follow (runId: string) {
    const run = { runId, stopped: false }
    runRef.current = run
    let version = 0
    let turn = 0
    let from = 0
    let stepsVersion = 0
    let failures = 0
    let text = ''
    let steps: AgentStep[] = NO_STEPS
    setLive({ runId, text: '', steps, device: '', model: '', retrying: false, limit: 0, waiting: null })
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
      setLive({
        runId,
        text,
        steps,
        device: view.device || '',
        model: view.model?.name || '',
        retrying: view.retry !== null,
        limit: view.limit || 0,
        waiting: view.waiting,
        memoryFrom: Array.isArray(view.memoryFrom) ? view.memoryFrom : undefined
      })
      // The keyboard steps aside for an ask, and does not jump back after it.
      if (view.ask) Keyboard.dismiss()
      setAsk(view.ask)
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
    const id = chatIdRef.current
    if (id) await load(id)
    if (!mountedRef.current) return
    setLive(null)
    if (id) handlers.current.onChatChanged(id)
  }

  async function start (op: 'send' | 'resume', text = '') {
    if (runRef.current || live) return false
    setNote('')
    const reply = await agentCall(call, op, { agentId: agent.id, ...(chatIdRef.current ? { chatId: chatIdRef.current } : {}), ...(op === 'send' ? { text } : {}), locale: getLanguage() })
    const taken = reply.ok && typeof reply.runId === 'string' && typeof reply.chatId === 'string'
    if (taken) {
      // Followed whatever is on screen from now on; and sent, what was typed
      // for it is no draft any more.
      agentRuns.watch((payload: object) => agentCall(callRef.current, 'read', payload), { runId: reply.runId, agentId: agent.id, chatId: reply.chatId })
      if (op === 'send') agentDrafts.delete(draftKeyRef.current)
      draftKeyRef.current = agentDraftKey(agent.id, reply.chatId)
    }
    if (!mountedRef.current) return false
    if (!taken) {
      setNote(describeAgentError(reply.code, reply.reason, reply))
      return false
    }
    chatIdRef.current = reply.chatId
    setFollow(true)
    setMessages((current) => {
      // The stopped answer gives way to the one that goes on from it.
      const kept = current.slice()
      if (op === 'resume') while (kept.length > 0 && kept[kept.length - 1].role === 'assistant') kept.pop()
      else kept.push({ role: 'user', content: text })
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
    try {
      if (!(await start('send', text)) || !mountedRef.current) return
      setComposer('')
      composerRef.current?.clear()
    } finally {
      sendingRef.current = false
    }
  }

  function stop () {
    const run = runRef.current
    if (run) void agentCall(call, 'stop', { runId: run.runId })
  }

  // Only the ask on screen is answered, and only by its two buttons.
  function answer (allow: boolean) {
    const pending = ask
    const run = runRef.current
    if (!pending || !run) return
    setAsk(null)
    void agentCall(call, 'answer', { runId: run.runId, askId: pending.id, allow })
  }

  const rows: Row[] = []
  messages.forEach((message, index) => {
    if (message.role === 'user') rows.push({ key: `u${index}`, kind: 'user', content: message.content })
    else rows.push({ key: `a${index}`, kind: 'answer', message, last: index === messages.length - 1 && !live })
  })
  if (live) rows.push({ key: 'live', kind: 'live', live })

  const modelNote = describeAgentModel(pick) as string
  const where = pick?.ok ? [pick.name, pick.local ? t('Only this device') : ''].filter(Boolean).join(' · ') : ''
  const empty = rows.length === 0 && !loading
  const canSend = composer.trim() !== '' && !running
  // The same from one draw to the next, so a word arriving in the answer on
  // its way draws that answer alone, not the ones above it.
  const markdownColors = useMemo(() => ({ text: colors.text, muted: colors.muted, accent: colors.accent, accentSoft: colors.accentSoft, border: colors.border, code: colors.code }), [colors])
  const rowActionsRef = useRef({ start, onOpenUrl })
  rowActionsRef.current = { start, onOpenUrl }
  const goOnFromRow = useCallback(() => { void rowActionsRef.current.start('resume') }, [])
  const openUrlFromRow = useCallback((url: string) => rowActionsRef.current.onOpenUrl(url), [])

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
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
            <ScrollView contentContainerStyle={styles.welcome} keyboardShouldPersistTaps='handled'>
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
                scrollEventThrottle={32}
                onContentSizeChange={keepAtEnd}
                onLayout={keepAtEnd}
                // As in the plain chat: only the person's own scrolling
                // leaves the end. A drag that stops lets go after a moment,
                // a swipe when its glide ends.
                onScrollBeginDrag={() => {
                  if (releaseRef.current) clearTimeout(releaseRef.current)
                  releaseRef.current = null
                  touchingRef.current = true
                }}
                onScrollEndDrag={() => {
                  if (releaseRef.current) clearTimeout(releaseRef.current)
                  releaseRef.current = setTimeout(releaseList, 120)
                }}
                onMomentumScrollBegin={() => {
                  if (releaseRef.current) clearTimeout(releaseRef.current)
                  releaseRef.current = null
                  touchingRef.current = true
                }}
                // Only the end of a glide from the person's swipe. A scroll
                // made in code ends with this too: answering that one with
                // another scroll never rests, and a list that never rests
                // takes every tap meant for the buttons in it.
                onMomentumScrollEnd={() => { if (touchingRef.current) releaseList() }}
                onScroll={(event) => {
                  const y = event.nativeEvent.contentOffset.y
                  setFollow(followAfterListScroll(followRef.current, { y, lastY: lastYRef.current, gap: listGap(event.nativeEvent), touching: touchingRef.current }))
                  lastYRef.current = y
                }}
                renderItem={({ item }) => item.kind === 'user'
                  ? <QuestionRow colors={colors} content={item.content} />
                  : (
                    <AnswerRow
                      colors={colors}
                      last={item.kind === 'answer' && item.last}
                      live={item.kind === 'live' ? item.live : null}
                      markdownColors={markdownColors}
                      message={item.kind === 'answer' ? item.message : null}
                      onGoOn={goOnFromRow}
                      onOpenUrl={openUrlFromRow}
                    />
                    )}
              />
              {away && (
                <Pressable
                  accessibilityLabel={t('Go to the latest')}
                  accessibilityRole='button'
                  hitSlop={8}
                  style={({ pressed }) => [styles.toLatest, { backgroundColor: colors.surface, borderColor: colors.border }, pressed ? styles.pressed : null]}
                  onPress={() => {
                    setFollow(true)
                    scrollToEnd()
                  }}
                >
                  <ChevronRightIcon width={14} height={14} color={colors.text} style={styles.chevronDown} />
                </Pressable>
              )}
            </View>
            )}

      {(note !== '' || modelNote !== '') && (
        <Text accessibilityLiveRegion='polite' style={[styles.notice, { backgroundColor: colors.surface, borderTopColor: colors.border, color: note !== '' ? colors.danger : colors.muted }]}>
          {note || modelNote}
        </Text>
      )}

      <View style={[styles.composer, { borderTopColor: colors.border }]}>
        <TextInput
          ref={composerRef}
          accessibilityLabel={t('Message')}
          autoComplete='off'
          importantForAutofill='no'
          maxLength={MAX_QUESTION}
          multiline
          placeholder={t('Message {name}', { name: agent.name })}
          placeholderTextColor={colors.muted}
          style={[styles.composerInput, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]}
          textContentType='none'
          value={composer}
          onChangeText={setComposer}
        />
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

      <AgentAskSheet ask={ask} agentName={agent.name} picture={agent.picture} colors={colors} onAnswer={answer} />
    </View>
  )
}

// The person's own message.
const QuestionRow = memo(function QuestionRow ({ colors, content }: { colors: AIChatColors, content: string }) {
  return (
    <View style={[styles.messageRow, styles.messageRowSelf]}>
      <View style={[styles.bubble, { backgroundColor: colors.selfBubble }]}>
        <Text selectable style={[styles.messageText, { color: colors.text }]}>{content}</Text>
      </View>
    </View>
  )
})

// An answer: one the chat keeps (message), or the one on its way (live).
// Drawn again only when what it is given changed. A kept answer is the same
// object from one read of the run to the next, and its buttons reach the
// screen through functions that never change (rowActionsRef), so the words
// arriving in the answer on its way draw that answer alone.
const AnswerRow = memo(function AnswerRow ({
  colors,
  last,
  live,
  markdownColors,
  message,
  onGoOn,
  onOpenUrl
}: {
  colors: AIChatColors
  last: boolean
  live: Live | null
  markdownColors: MarkdownColors
  message: Extract<AgentMessage, { role: 'assistant' }> | null
  onGoOn: () => void
  onOpenUrl: (url: string) => void
}) {
  // A new language draws it again, though nothing it was given changed.
  useT()
  const steps = live ? live.steps : message?.steps || NO_STEPS
  const content = live ? live.text : message?.content || ''
  const model = live ? live.model : message?.model || ''
  const device = live ? live.device : message?.device || ''
  const limit = live ? live.limit : message?.limit || 0
  // As AI Chat says it above an answer that used another device's memory.
  const memoryFrom = (live ? live.memoryFrom : message?.memoryFrom) || NO_DEVICES
  const thinking = live !== null && content === '' && !steps.some((step) => step.status === 'running' || step.status === 'asking')
  const waiting = live ? describeAIWait(live.waiting, { model }) as string : ''
  return (
    <View style={styles.messageRow}>
      {(model !== '' || device !== '') && (
        <Text style={[styles.where, { color: colors.muted }]}>{[model, device].filter(Boolean).join(' · ')}</Text>
      )}
      {memoryFrom.length > 0 && (
        <Text style={[styles.where, { color: colors.muted }]}>{t('From what {device} remembers', { device: memoryFrom.join(t(', ')) })}</Text>
      )}
      <View style={[styles.bubble, styles.answerBubble, { backgroundColor: colors.peerBubble }]}>
        <AgentSteps steps={steps} colors={colors} live={live !== null} />
        {live?.retrying === true && (
          <Text style={[styles.note, { color: colors.muted }]}>{t('Trying again on another device')}</Text>
        )}
        {limit > 0 && (
          <Text style={[styles.note, { color: colors.muted }]}>{t('It stopped after {n} steps', { n: limit })}</Text>
        )}
        {content !== '' && (
          <AIMarkdown colors={markdownColors} sources={NO_SOURCES} streaming={live !== null} text={content} onOpenUrl={onOpenUrl} />
        )}
        {/* Before its first words, and whenever a device makes it wait:
            short of memory, busy, or gone quiet. */}
        {(thinking || waiting !== '') && (
          <View style={styles.waitingRow}>
            <ActivityIndicator size='small' color={colors.muted} />
            <Text numberOfLines={2} style={[styles.note, styles.waitingText, { color: colors.muted }]}>{waiting || t('Thinking…')}</Text>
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
    </View>
  )
})

const styles = StyleSheet.create({
  screen: { flex: 1 },
  centered: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.45 },
  header: { alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 2, minHeight: 58, paddingHorizontal: 6 },
  headerAction: { alignItems: 'center', borderRadius: 22, justifyContent: 'center', minHeight: 44, minWidth: 44 },
  agentButton: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 9, minHeight: 44, paddingHorizontal: 6 },
  agentCopy: { flexShrink: 1, gap: 1 },
  agentName: { fontSize: 16, fontWeight: '800' },
  agentWhere: { fontSize: 12, fontWeight: '600' },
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
  messageText: { fontSize: 15, lineHeight: 21, paddingBottom: AI_TEXT_ROOM },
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
  composerInput: { borderRadius: 18, borderWidth: 1, flex: 1, fontSize: 15, maxHeight: 132, minHeight: 42, paddingHorizontal: 13, paddingVertical: 9 },
  sendButton: { alignItems: 'center', borderRadius: 21, height: 42, justifyContent: 'center', width: 42 },
  stopGlyph: { backgroundColor: '#ffffff', borderRadius: 3, height: 14, width: 14 },
  toLatest: { alignItems: 'center', alignSelf: 'center', borderRadius: 18, borderWidth: 1, bottom: 10, elevation: 3, height: 36, justifyContent: 'center', position: 'absolute', shadowColor: '#000000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.15, shadowRadius: 6, width: 36 }
})
