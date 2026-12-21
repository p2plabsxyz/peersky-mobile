import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
  RPC_AI_CHAT_CANCEL,
  RPC_AI_CHAT_READ,
  RPC_AI_CHAT_START,
  RPC_AI_MEDIA,
  RPC_AI_WEB
} from '../../backend/rpc/commands.mjs'
import { getLanguage, t } from '../i18n/i18n.mjs'
import { isTablet } from '../tablet'
import { useT } from '../i18n/useT'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { useOnboardingTarget } from '../onboarding/OnboardingArrows'
import { usePhoneSideways } from '../use-keyboard-visible'
import {
  aiChatAvailability,
  aiModelLabel,
  aiNoRouteReason,
  describeAINeverUsed,
  aiPromptsLine,
  describeAIAnswerLine,
  describeAIError,
  describeAIWait,
  describeAIModelDevices,
  describeAIRecovery,
  describeAISplit,
  formatAIModelSize,
  isAIStopCode,
  shapeAIStatus
} from '../settings/ai-state.mjs'
import {
  AI_AUTOMATIC,
  AI_MAX_PROMPT_CHARS,
  AI_MAX_REQUEST_MESSAGES,
  AI_MAX_REQUEST_TOKENS,
  AI_PICTURE_WORDS,
  AI_READ_WAIT_MS,
  AI_REPEAT_CHECK_CHARS,
  AI_VOICE_MAX_TOKENS,
  aiAboutMeAnswer,
  aiAnswerModelIsSmall,
  aiAnswerNote,
  aiChatStaysOwn,
  aiExchanges,
  aiIconHosts,
  aiLinkLabel,
  aiLinksIn,
  aiNeedsDetails,
  aiPrivacyAnswer,
  aiQuestionOf,
  aiReadPause,
  aiRetryWithoutMemory,
  aiStartTitle,
  aiStatusFileName,
  aiStatusWords,
  aiSystemText,
  aiThinkingLabel,
  aiTrustLine,
  aiVoiceActionAnswer,
  applyAIChatRead,
  buildAIChatMessages,
  createAIAnswerMessage,
  createAIChatStore,
  createAIUserMessage,
  describeAIGenerate,
  describeAISearchNote,
  describeAIStatus,
  describeAIUnreadLinks,
  describeAIVoiceStatus,
  failAIAnswer,
  pickAIModel,
  pickAISuggestions,
  sameAIAnswerRow,
  setAIAnswerModel,
  shapeAIMap,
  stopAIAnswer,
  stopAIRepeat
} from './ai-chat.mjs'
import { aiChatTitle, createAIChatId, isIncognitoChat, restoreAIMessages } from './ai-chats.mjs'
import { aiAsksAboutMe, aiAsksMemory, aiMemoryAbout } from './ai-memory.mjs'
import { askDevicesMemory } from './ai-memory-devices'
import { getAIChatHistory, getAIMemory, isAIMemoryOn } from './ai-memory-store'
import { readAISettings, readAIStatus, saveAISettings } from './ai-setting'
import { AIMarkdown } from './AIMarkdown'
import { AI_CHAT_DARK, AI_CHAT_LIGHT, type AIChatColors } from './ai-colors'
import { AI_TEXT_ROOM } from './text-room.mjs'
import { agentStockWords, newAgentDraft } from './agent-words.mjs'
import { type Agent, agentCall, type AgentSummary } from './agents-client'
import { AgentChat } from './AgentChat'
import { EditingBar, FullScreenButton, FullScreenEditor, MessageActions, QuestionText, useTallWords } from './MessageActions'
import { AgentEditor, type AgentEditorTarget } from './AgentEditor'
import { AgentInviteSheet, AgentsSection } from './AgentList'
import { chatDrafts, loadChatDrafts, useAgentRuns } from './agent-run-watch'
import { agentDraftKey, aiChatDraftKey } from './chat-drafts.mjs'
import { AIFirstModels } from './AIFirstModels'
import { MapCard, SourceCards } from './AISources'
import { AISiteCard, type AISiteLink } from './AISiteCard'
import { SITE_MAX_TOKENS, asksForSite, publishSiteToHyper, siteOf, siteRecord } from './site.mjs'
import type { AIAvailability, AICallRpc, AIMessage, AIModel, AIPhoneModel, AIRpcReply, AIStatus } from './ai-types'
import { budgetFor, cleanAttached, KEPT_SIDE, MAX_ATTACHMENTS, messageContent, pictureRefusal, pictureRoom, picturesAgain, planSmaller, scaledSize, textTokens, THUMB_SIDE, unseenNote } from './attachments.mjs'
import { type Attachment, type AttachmentProblem, pickFiles, pickPictures } from './attachments-read'
import { type ChatFile, FilePreview, FileView, focusBack, type OpenedFile, type ShownFile, shownAttachment } from './AIFiles'
import { type LinkPage, type LinkProblem, readLinkPages } from './links-read'
import { aiPeerskyHelp } from './peersky-help.mjs'
import { editQuestion, questionVersion, showVersion } from './question-versions.mjs'
import { reportAIAnswer } from './report-send'
import { type MadePicture, makePicture, newPictureId, pictureCopy, pictureShare, type PictureStep, savePicture, stopPicture } from './pictures'
import { ToLatest, useListFollow } from './ListFollow'
import { isSlowAnswer } from './slow-note.mjs'
import { VoiceMode, type VoiceTap } from './voice/VoiceMode'
import AIChatLogo from '../../assets/icons/ai-chat.svg'
import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import GearIcon from '../../assets/icons/bootstrap/gear.svg'
import GlobeIcon from '../../assets/icons/bootstrap/globe.svg'
import HistoryIcon from '../../assets/icons/bootstrap/clock-history.svg'
import NewChatIcon from '../../assets/icons/bootstrap/pencil-square.svg'
import TrashIcon from '../../assets/icons/bootstrap/trash.svg'
import GhostIcon from '../../assets/icons/ghost.svg'
import SendIcon from '../../assets/icons/peerchat/send.svg'
import FileTextIcon from '../../assets/icons/bootstrap/file-text.svg'
import ImageIcon from '../../assets/icons/bootstrap/image.svg'
import PaperclipIcon from '../../assets/icons/bootstrap/paperclip.svg'
import SoundwaveIcon from '../../assets/icons/soundwave.svg'

type AIChatScreenProps = {
  isDark: boolean
  // Bumped by the backend when a device comes or goes, or its models change.
  revision: number
  onCallRpc: (command: number, data?: object) => Promise<any>
  // Settings > Local AI, where AI is turned on and models are found.
  onOpenSettings: () => void
  // The browser tab showing the app. Each tab keeps its own conversation.
  tabId?: string | null
  // A source's link, opened in a tab of its own so the chat stays.
  onOpenUrl: (url: string) => void
  // A question asked from the home screen's search bar, for this tab, sent
  // with the web search on once the screen can.
  pendingQuestion?: AIPendingQuestion | null
  onPendingQuestionHandled?: (id: number) => void
  // Counts taps on the Local AI widget: each new one puts the cursor in the
  // message box (index.tsx, the local-ai shortcut).
  focusRequest?: number
  // Counts reloads of an AI Chat tab (index.tsx reloadBrowserPage): each new
  // one ends a ghost chat, as a reload does on the desktop.
  reloadRequest?: number
  // What the tab is called: the chat's name, or '' for the app's own.
  onTitleChange?: (title: string) => void
  // Notes an agent made, for P2PMD's Recent notes: the keys it took.
  onAgentNotes?: (notes: Array<{ key: string, name: string }>) => Promise<string[]>
}

export type AIPendingQuestion = { id: number, text: string, tabId: string | null }

// A stream the screen is reading: the answer it fills, and the backend's
// stream once it has one.
type AnswerRun = {
  answerId: string
  streamId: string
  stopped: boolean
  // Sent with the globe off: the backend searches only a question that
  // clearly needs the web, and the globe goes on once it does.
  auto: boolean
  // What its map is of: the question, or the place a question for places
  // around the person is about, where they said they are (the backend's
  // nearbyAsk).
  question: string
  // The question answers AI Chat's own ("Where?"), after an ask-first turn,
  // or is such a place.
  reply: boolean
  // A picture asked of one of the person's desktops, once it has a job.
  pictureJob: string
  // The person left PeerSky while it came: cut off for that, it is stopped,
  // not failed (isAIStopCode).
  left: boolean
}

// What a message may carry past the text: the files that went with a
// question, and a picture an answer made (or why it was not shown).
type ChatMessage = AIMessage & {
  // A question that is a personal ask (a suggestion marked so): the model
  // asks what it needs first. And the answer that is that question.
  ask?: boolean
  asked?: boolean
  files?: ChatFile[]
  picture?: MadePicture | null
  pictureStep?: PictureStep | null
  // What it does before its words come, for its status line (ai-chat.mjs
  // describeAIStep). On screen only: a saved chat does not keep it.
  step?: AIStep | null
  // The links of its question that could not be read, when others could.
  unread?: LinkProblem[]
}

type AIStep = {
  kind: 'devices' | 'remember' | 'pictures' | 'files' | 'think' | 'link'
  // The question, in a few of its words (aiStatusWords).
  topic: string
  about?: string[]
  count?: number
  name?: string
}

type ChatSummary = { id: string, title: string, updatedAt: number, count: number }

// Every tab's conversation, in memory for as long as the app runs, so
// switching tabs and back finds it again. Past chats are kept apart, on
// disk, while memory is on (ai-chats.mjs).
const chatStore = createAIChatStore()
// And the agent's chat a tab is on, when it is on one: the agent, the chat
// (null for a new one), and what the list said of the agent when it opened.
type AgentView = { agentId: string, chatId: string | null, nonce: number, summary: AgentSummary }
const agentViews = new Map<string, AgentView>()
// A tab's chat while the app runs, past the screen. index.tsx draws the
// screen for the tab on show only, so going to another tab took the screen
// down and the answer on its way with it. The answer carries on now, shown or
// not, and is there when the tab is back: it stops on Stop, a new chat in the
// tab, the tab closing (forgetAIChatTab), or PeerSky quitting. Shared by the
// screens drawn for the tab and the answer that fills it (ask), and let go
// once neither needs it: the chat stays in chatStore.
type LiveScreen = { messages: (next: AIMessage[]) => void, answering: (on: boolean) => void, web: (on: boolean) => void }
type LiveChat = {
  messages: { current: AIMessage[] }
  modelId: { current: string }
  chatId: { current: string }
  run: { current: AnswerRun | null }
  // When each answer was asked for, for the note that local models take
  // longer, and the files each question went with, for Try again.
  askedAt: { current: Map<string, number> }
  files: { current: Map<string, Attachment[]> }
  savedAt: { current: number }
  // How the screen asks the backend, for the tab closing with no screen.
  call: AICallRpc | null
  // The screen on show for the tab, if one is: what it draws from.
  shown: LiveScreen | null
  // The tab closed: nothing of it is kept in memory any more.
  gone: boolean
}
const liveChats = new Map<string, LiveChat>()
// The sites' icons the backend fetched, while the app runs: null for a site
// without one.
const iconCache = new Map<string, string | null>()
const STATUS_REFRESH_MS = 5000
const KEEP_AWAKE_TAG = 'peersky-ai-chat'
// Reads that throw rather than answer (the backend restarting, say) before the
// answer is given up on.
const MAX_READ_FAILURES = 3
// A chat is saved this often while an answer comes, so what was written
// is there after the app is closed in the middle of it.
const SAVE_WHILE_ANSWERING_MS = 10000
// How long after a message is sent text coming into the box is iOS putting
// an autocorrection back, not the person typing.
const SENT_ECHO_MS = 400
// The widget tap last answered, kept past the screen: it is drawn again for
// each tab, and must not take the keyboard again for an old tap.
let focusHandled = 0
// The reload last answered, kept past the screen in the same way.
let reloadHandled = 0

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function liveChatOf (key: string): LiveChat {
  const kept = liveChats.get(key)
  if (kept) return kept
  const stored = chatStore.read(key)
  const live: LiveChat = {
    messages: { current: (stored ? stored.messages : []) as AIMessage[] },
    // A new chat starts with the model picked in Settings > Local AI.
    modelId: { current: stored ? stored.modelId : readAISettings().model },
    chatId: { current: stored?.chatId || createAIChatId({ incognito: stored?.incognito === true }) },
    run: { current: null },
    askedAt: { current: new Map() },
    files: { current: new Map() },
    savedAt: { current: 0 },
    call: null,
    shown: null,
    gone: false
  }
  liveChats.set(key, live)
  return live
}

// No screen shows it and nothing is on its way to it.
function letGoLiveChat (key: string, live: LiveChat) {
  if (!live.shown && !live.run.current && liveChats.get(key) === live) liveChats.delete(key)
}

// Saved among the past chats as it is now, while memory is on, and never
// an incognito chat.
function saveLiveChat (live: LiveChat) {
  const id = live.chatId.current
  if (!isAIMemoryOn() || isIncognitoChat(id) || live.messages.current.length === 0) return
  void getAIChatHistory().save({ id, messages: live.messages.current, model: live.modelId.current })
}

// A picture AI Chat made, kept with its chat as a copy (pictures.ts
// pictureCopy) while memory is on: the chat opened again shows it.
async function keepPicture (chatId: string, picture: MadePicture) {
  const url = await pictureCopy(picture)
  if (url) await getAIChatHistory().keepMadePicture(chatId, { id: picture.id, url, ...scaledSize(picture.width, picture.height, KEPT_SIDE) })
}

// An answer stopped on its way: the backend's stream, or the picture one of
// the person's desktops makes.
function cancelRun (run: AnswerRun, call: AICallRpc) {
  run.stopped = true
  if (run.streamId) void call(RPC_AI_CHAT_CANCEL, { streamId: run.streamId }).catch(() => {})
  if (run.pictureJob) stopPicture(call, run.pictureJob)
}

// What came of a stopped answer stays, marked stopped.
function stoppedAnswer (messages: AIMessage[], answerId: string) {
  return stopAIAnswer(messages, answerId).map((message: AIMessage) => message.id === answerId ? { ...message, pictureStep: null } : message) as AIMessage[]
}

/**
 * A browser tab closed (index.tsx forgetBrowserTabResources): its chat goes
 * from memory, and an answer still on its way to it stops, as on Stop, and
 * is saved among the past chats while memory is on.
 */
export function forgetAIChatTab (tabId: string) {
  const live = liveChats.get(tabId)
  liveChats.delete(tabId)
  agentViews.delete(tabId)
  chatStore.forget(tabId)
  if (!live) return
  live.gone = true
  const run = live.run.current
  if (!run || !live.call) return
  live.run.current = null
  cancelRun(run, live.call)
  live.messages.current = stoppedAnswer(live.messages.current, run.answerId)
  live.shown?.answering(false)
  saveLiveChat(live)
}

/**
 * AI Chat: chat with the models on this phone and the devices in your mesh.
 * The backend sends each question into the mesh and streams the answer
 * back; this reads it a piece at a time and draws its Markdown as it comes.
 * Past chats are listed in a sheet, to open again, carry on or delete. The
 * screen stays on while an answer comes, because iOS stops PeerSky soon
 * after it leaves the screen.
 */
export function AIChatScreen ({
  isDark,
  revision,
  onCallRpc,
  onOpenSettings,
  tabId = null,
  onOpenUrl,
  pendingQuestion = null,
  onPendingQuestionHandled,
  focusRequest = 0,
  reloadRequest = 0,
  onTitleChange,
  onAgentNotes
}: AIChatScreenProps) {
  const colors = isDark ? AI_CHAT_DARK : AI_CHAT_LIGHT
  // The screen is drawn again for each tab (index.tsx keys it by tab).
  const conversationKey = tabId || 'ai'
  // The tab's chat, and the answer on its way to it, if one is (liveChats).
  const [live] = useState(() => liveChatOf(conversationKey))
  const [messages, setMessages] = useState<AIMessage[]>(live.messages.current)
  const messagesRef = live.messages
  const [modelId, setModelId] = useState<string>(live.modelId.current)
  const modelIdRef = live.modelId
  const chatIdRef = live.chatId
  const [incognito, setIncognito] = useState<boolean>(() => isIncognitoChat(live.chatId.current))
  const [status, setStatus] = useState<AIStatus | null>(null)
  // The message box keeps each chat's draft, past a restart too
  // (chat-drafts.mjs): none in an incognito chat, or with memory off, which
  // keep nothing of a chat.
  const draftKeyOf = (id: string, started: boolean) => isAIMemoryOn() && !isIncognitoChat(id) ? aiChatDraftKey(id, { started }) : ''
  const [composer, setComposer] = useState(() => chatDrafts.get(draftKeyOf(chatIdRef.current, live.messages.current.length > 0)))
  // The message box full screen, and whether its words fill the small one.
  const [fullScreen, setFullScreen] = useState(false)
  const tallWords = useTallWords()
  // A question of the person's being edited in the message box, and what
  // the box held before, which it gets back after.
  const [editing, setEditing] = useState<{ id: string, draft: string } | null>(null)
  const editingRef = useRef(editing)
  editingRef.current = editing
  const [pickerVisible, setPickerVisible] = useState(false)
  const [historyVisible, setHistoryVisible] = useState(false)
  const [history, setHistory] = useState<ChatSummary[] | null>(null)
  // What is typed in Past chats' search box.
  const [historyQuery, setHistoryQuery] = useState('')
  const historyQueryRef = useRef('')
  const [openThinking, setOpenThinking] = useState<ReadonlySet<string>>(() => new Set())
  // Agents: the list, the agent's chat on screen, the editor and the invite
  // sheet (AgentChat.tsx, AgentEditor.tsx, AgentList.tsx).
  const [agents, setAgents] = useState<AgentSummary[] | null>(null)
  const [agentView, setAgentViewState] = useState<AgentView | null>(() => agentViews.get(tabId || 'ai') || null)
  const [editor, setEditor] = useState<AgentEditorTarget | null>(null)
  const [inviteVisible, setInviteVisible] = useState(false)
  const [making, setMaking] = useState(false)
  // Agent chats at work, here or in a chat not on screen (agent-runs.mjs).
  const agentRunState = useAgentRuns()
  // The search box of the list of chats has the focus: the list is the
  // past chats alone, so the box and what it finds sit above the keyboard.
  const [searchFocused, setSearchFocused] = useState(false)
  const [answering, setAnswering] = useState(() => live.run.current !== null)
  // Search the web: on to start with, and as the person last left it.
  const [webSearch, setWebSearch] = useState(() => readAISettings().web)
  const [icons, setIcons] = useState<ReadonlyMap<string, string | null>>(() => new Map(iconCache))
  const [suggestions] = useState(() => pickAISuggestions(4))
  const runRef = live.run
  const mountedRef = useRef(true)
  // A model picked in this chat's menu. Until then an empty chat follows
  // the one picked in Settings > Local AI, changed there or not.
  const pickedRef = useRef(live.messages.current.length > 0)
  // Files waiting in the message box, and a line about any that could not go.
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const attachmentsRef = useRef<Attachment[]>([])
  attachmentsRef.current = attachments
  const [fileNote, setFileNote] = useState('')
  // On a phone held sideways the two go side by side, and while the keyboard
  // is up the header and a new chat's welcome step aside: the message box
  // stays in view, with no cut piece of the welcome above it.
  const { sideways: filesBeside, typing: typingSideways } = usePhoneSideways()
  const [attachVisible, setAttachVisible] = useState(false)
  // A file opened bigger from its preview (AIFiles.tsx).
  const [openedFile, setOpenedFile] = useState<OpenedFile | null>(null)
  const [voiceVisible, setVoiceVisible] = useState(false)
  // The files each question went with, while the app runs, for Try again.
  const filesRef = live.files
  // Voice mode hears the answer to what it asked as it comes. The last
  // question it asked, and its answer, which a question added to replaces.
  const voiceTapRef = useRef<{ answerId: string, tap: VoiceTap } | null>(null)
  const voiceAskedRef = useRef<{ questionId: string, answerId: string } | null>(null)
  // When each answer was asked for, and a clock while one comes, for the
  // note that local models take longer.
  const askedAtRef = live.askedAt
  // What an answer's buttons do, as the screen is when one is pressed. An
  // answer is drawn again only when what it shows changed (AnswerBubble),
  // so the functions it was drawn with can be an earlier render's: they
  // call through here.
  const rowActionsRef = useRef({ retry, startEdit, pickVersion, toggleThinking, onOpenSettings, onOpenUrl, publishSite, report })
  rowActionsRef.current = { retry, startEdit, pickVersion, toggleThinking, onOpenSettings, onOpenUrl, publishSite, report }
  const openUrlFromRow = useCallback((url: string) => rowActionsRef.current.onOpenUrl(url), [])
  const [clock, setClock] = useState(() => Date.now())
  const composerRef = useRef<TextInput>(null)
  // What the first-run arrows point at (onboarding/onboarding-state.mjs).
  // They show over a new, empty chat only, never over an answer.
  const screenTargetRef = useOnboardingTarget('ai-screen')
  const headerTargetRef = useOnboardingTarget('ai-header')
  const composerTargetRef = useOnboardingTarget('ai-composer')
  const startTargetRef = useOnboardingTarget('ai-start')
  const historyTargetRef = useOnboardingTarget('ai-history')
  const modelTargetRef = useOnboardingTarget('ai-model')
  const settingsTargetRef = useOnboardingTarget('ai-settings')
  const webTargetRef = useOnboardingTarget('ai-web')
  const voiceTargetRef = useOnboardingTarget('ai-voice')
  // When a message was last sent. iOS may put a pending autocorrection
  // back into the box just after it is emptied ("pune" to "Pune", and the
  // whole question with it): what comes right then is not typing.
  const sentAtRef = useRef(0)
  // The list follows an answer as it comes only while it is at its end.
  // Scrolled up to read, it stays where it is, and a button leads back
  // (ListFollow.tsx).
  const { listRef, away, list } = useListFollow<AIMessage>(answering)
  const savedAtRef = live.savedAt

  // The parent builds a new onCallRpc on every render, so effects read it
  // through a ref rather than run again each time.
  const onCallRpcRef = useRef(onCallRpc)
  onCallRpcRef.current = onCallRpc
  const call = useCallback<AICallRpc>((command, data = {}) => onCallRpcRef.current(command, data), [])

  const remember = useCallback((next: AIMessage[]) => {
    if (!live.gone) chatStore.write(conversationKey, { messages: next, modelId: modelIdRef.current, chatId: chatIdRef.current, incognito: isIncognitoChat(chatIdRef.current) })
  }, [conversationKey, live])

  // Drawn by the screen on show for the tab, which may be a later one than
  // the screen an answer was asked on.
  const updateMessages = useCallback((update: (current: AIMessage[]) => AIMessage[]) => {
    const next = update(messagesRef.current)
    messagesRef.current = next
    remember(next)
    live.shown?.messages(next)
  }, [live, remember])

  const onAgentNotesRef = useRef(onAgentNotes)
  onAgentNotesRef.current = onAgentNotes

  function setAgentView (next: AgentView | null) {
    if (next) agentViews.set(conversationKey, next)
    else agentViews.delete(conversationKey)
    setAgentViewState(next)
  }

  // The agents and their chats, as the backend keeps them. The first read
  // makes the two PeerSky comes with, in the language shown. A note an agent
  // made goes to P2PMD's Recent notes, and the backend hears which were taken.
  const refreshAgents = useCallback(async () => {
    const reply = await agentCall(call, 'list', { words: agentStockWords() })
    if (!reply.ok || !Array.isArray(reply.agents)) {
      if (mountedRef.current) setAgents((current) => current || [])
      return
    }
    if (mountedRef.current) setAgents(reply.agents as AgentSummary[])
    const made = Array.isArray(reply.made) ? reply.made as Array<{ key: string, name: string }> : []
    if (made.length > 0 && onAgentNotesRef.current) {
      const taken = await onAgentNotesRef.current(made).catch(() => [])
      if (taken.length > 0) await agentCall(call, 'notes-taken', { keys: taken })
    }
  }, [call])

  // An agent chat that ended while another was shown: its time in the list
  // is read again, as when the chat on screen ends.
  useEffect(() => {
    if (agentRunState.ended > 0) void refreshAgents()
  }, [agentRunState.ended, refreshAgents])

  function openAgent (agentId: string, chatId: string | null) {
    const summary = (agents || []).find((agent) => agent.id === agentId) || (agentView?.agentId === agentId ? agentView.summary : null)
    setHistoryVisible(false)
    if (!summary) {
      // Just made or added: it opens once the list has it.
      void agentCall(call, 'list', { words: agentStockWords() }).then((reply) => {
        const found = reply.ok && Array.isArray(reply.agents) ? (reply.agents as AgentSummary[]).find((agent) => agent.id === agentId) : null
        if (!found || !mountedRef.current) return
        setAgents(reply.agents as AgentSummary[])
        setAgentView({ agentId, chatId, nonce: Date.now(), summary: found })
      })
      return
    }
    // The plain chat's answer carries on, as when the tab is left, and is
    // there when the chat is opened again from the list.
    setAgentView({ agentId, chatId, nonce: Date.now(), summary })
  }

  // The chat an agent's screen is on now, once the backend gave it an id.
  function setAgentChat (chatId: string) {
    const current = agentViews.get(conversationKey)
    if (!current || current.chatId === chatId) return
    const next = { ...current, chatId }
    agentViews.set(conversationKey, next)
    setAgentViewState(next)
  }

  function leaveAgent () {
    setAgentView(null)
  }

  // Back to a plain chat with no agent, new and empty, as the header's New
  // chat starts one: it asks first when the chat here is kept nowhere. Once
  // the list has gone, so the ask shows on iOS.
  function newPlainChat () {
    afterList(() => {
      leaveAgent()
      startNewChat()
    })
  }

  // The editor and the invite sheet open once the list of chats has gone:
  // on iOS a sheet shown while another closes does not show.
  const afterListRef = useRef<(() => void) | null>(null)
  function afterList (task: () => void) {
    if (Platform.OS === 'ios' && historyVisible) {
      afterListRef.current = task
      setHistoryVisible(false)
      return
    }
    setHistoryVisible(false)
    task()
  }

  function listGone () {
    const task = afterListRef.current
    afterListRef.current = null
    task?.()
  }

  function openEditor (target: AgentEditorTarget) {
    afterList(() => setEditor(target))
  }

  // "Make an agent from this chat": a model on the person's own devices
  // writes its name, instructions and starters from what they wrote here,
  // and the editor opens on it to check and save.
  async function makeAgentFromChat () {
    if (making) return
    setMaking(true)
    const said = messagesRef.current
      .filter((message) => message.content.trim() !== '' && (message.role === 'user' || message.status === 'done'))
      .slice(-AI_MAX_REQUEST_MESSAGES)
      .map((message) => ({ role: message.role, content: message.content.slice(0, 4000) }))
    const used = {
      search: messagesRef.current.some((message) => message.search?.searched === true),
      pages: messagesRef.current.some((message) => message.role === 'user' && aiLinksIn(message.content).length > 0)
    }
    const reply = await agentCall(call, 'draft', { messages: said, used, name: t('New agent') })
    if (!mountedRef.current) return
    setMaking(false)
    // With no model to write it, or a reply that could not be read, the
    // editor opens all the same, for the person to fill in.
    const drafted = reply.ok && reply.agent && String(reply.agent.instructions || '').trim() !== ''
    openEditor(drafted ? { mode: 'draft', agent: reply.agent } : { mode: 'draft', agent: newAgentDraft() as Agent, empty: true })
  }

  function confirmDeleteAgentChat (agentId: string, chatId: string) {
    Alert.alert(
      t('Delete this chat?'),
      isTablet() ? t('It is deleted from this device.') : t('It is deleted from this phone.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Delete'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await agentCall(call, 'chat-delete', { agentId, chatId })
              chatDrafts.delete(agentDraftKey(agentId, chatId))
              if (agentViews.get(conversationKey)?.chatId === chatId) openAgent(agentId, null)
              await refreshAgents()
            })()
          }
        }
      ]
    )
  }

  const saveChat = useCallback(() => saveLiveChat(live), [live])

  const refreshingRef = useRef(false)
  const refreshAgainRef = useRef(false)
  // AI on here but off in the backend is turned on again (readAIStatus). One
  // that failed to start is tried again once per visit, or on Try again.
  const retriedRef = useRef(false)
  const refreshStatus = useCallback(async () => {
    // Asked while a read is out: one more after it, so a change the backend
    // told of in between shows.
    if (refreshingRef.current) {
      refreshAgainRef.current = true
      return
    }
    refreshingRef.current = true
    try {
      do {
        refreshAgainRef.current = false
        // Read before the wait, so a Try again pressed during it is kept.
        const retry = !retriedRef.current
        const next = await readAIStatus(call, { retry })
        if (retry) retriedRef.current = true
        if (mountedRef.current) setStatus(next)
        if (mountedRef.current && !pickedRef.current && messagesRef.current.length === 0) {
          const wanted = readAISettings().model
          if (wanted !== modelIdRef.current) {
            modelIdRef.current = wanted
            setModelId(wanted)
          }
        }
      } while (refreshAgainRef.current && mountedRef.current)
    } catch {
      // The backend was not there to ask. What the screen shows stays.
      if (mountedRef.current) setStatus((current) => current || (shapeAIStatus(null) as AIStatus))
    } finally {
      refreshingRef.current = false
    }
  }, [call])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus, revision])

  // Asked for by the person: AI is turned on again too if it should be on.
  function tryAgain () {
    retriedRef.current = false
    void refreshStatus()
  }

  // Read again every few seconds while the app is on screen, so a device
  // that comes or goes shows without waiting.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null
    const start = () => {
      if (!timer) timer = setInterval(() => { void refreshStatus() }, STATUS_REFRESH_MS)
    }
    const stop = () => {
      if (timer) clearInterval(timer)
      timer = null
    }
    if (AppState.currentState === 'active') start()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshStatus()
        start()
      } else {
        stop()
      }
    })
    return () => {
      stop()
      subscription.remove()
    }
  }, [refreshStatus])

  // The chat's draft as the box changes; an edit is no draft. Drafts kept
  // before a restart come once their file is read.
  const draftKey = draftKeyOf(chatIdRef.current, messages.length > 0)
  const draftKeyRef = useRef(draftKey)
  draftKeyRef.current = draftKey
  useEffect(() => {
    if (draftKey && !editing) chatDrafts.set(draftKey, composer)
  }, [composer, draftKey, editing])
  useEffect(() => {
    void loadChatDrafts().then(() => {
      if (mountedRef.current && !editingRef.current) setComposer((typed) => typed || chatDrafts.get(draftKeyRef.current))
    })
  }, [])

  // The screen draws the tab's chat while it is on show. Left for another
  // tab, an answer on its way carries on, and shows here when the tab is
  // back, with what came meanwhile.
  useEffect(() => {
    mountedRef.current = true
    const screen: LiveScreen = { messages: setMessages, answering: setAnswering, web: setWebSearch }
    live.shown = screen
    live.call = call
    setMessages(live.messages.current)
    setAnswering(live.run.current !== null)
    return () => {
      mountedRef.current = false
      if (live.shown === screen) live.shown = null
      letGoLiveChat(conversationKey, live)
    }
  }, [call, conversationKey, live])

  // A tap on the Local AI widget: the message box takes the keyboard, once
  // the screen has it to show.
  useEffect(() => {
    if (focusRequest <= focusHandled || !status) return
    focusHandled = focusRequest
    // Not taken back when the status is read again a moment later, as it is
    // each time PeerSky comes to the front: the tap would then do nothing.
    setTimeout(() => { if (mountedRef.current) composerRef.current?.focus() }, 350)
  }, [focusRequest, status])

  // A reload of the tab ends a ghost chat, as on the desktop: it was kept
  // nowhere, and the ghost goes off with it. Any other chat stays.
  useEffect(() => {
    if (reloadRequest <= reloadHandled) return
    reloadHandled = reloadRequest
    if (isIncognitoChat(chatIdRef.current)) resetChat()
  }, [reloadRequest])

  // The tab is named after the chat on screen, as the past chats list it,
  // and after an agent's chat as the agents list it. A new chat, a ghost
  // chat and an agent's new chat leave it AI Chat, as on the desktop. Said
  // again after a reload, which names the tab after the app (index.tsx).
  const shownAgent = agentView ? (agents || []).find((agent) => agent.id === agentView.agentId) || agentView.summary : null
  const tabTitle = agentView
    ? shownAgent?.chats.find((chat) => chat.id === agentView.chatId)?.title || ''
    : incognito ? '' : aiChatTitle(messages)
  const onTitleChangeRef = useRef(onTitleChange)
  onTitleChangeRef.current = onTitleChange
  useEffect(() => {
    onTitleChangeRef.current?.(tabTitle)
  }, [tabTitle, reloadRequest])

  // A clock while an answer comes, so a slow first word gets its note.
  useEffect(() => {
    if (!answering) return
    setClock(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [answering])

  // The sites' icons for the sources on screen, asked of the backend once
  // per site (backend/ai/favicons.mjs).
  const askingIconsRef = useRef(new Set<string>())
  useEffect(() => {
    const sources = messages.flatMap((message) => message.search?.sources || [])
    const hosts = aiIconHosts(sources, iconCache).filter((host: string) => !askingIconsRef.current.has(host))
    if (hosts.length === 0) return
    for (const host of hosts) askingIconsRef.current.add(host)
    void (async () => {
      try {
        const reply = await call(RPC_AI_WEB, { op: 'icons', hosts })
        const found = reply?.ok && reply.icons && typeof reply.icons === 'object' ? reply.icons : {}
        for (const host of hosts) {
          const icon = found[host]
          iconCache.set(host, typeof icon === 'string' && /^data:image\/(png|jpeg|gif|webp|bmp|x-icon);base64,/.test(icon) ? icon : null)
        }
        if (mountedRef.current) setIcons(new Map(iconCache))
      } catch {
      } finally {
        for (const host of hosts) askingIconsRef.current.delete(host)
      }
    })()
  }, [call, messages])

  const availability = aiChatAvailability(status) as AIAvailability
  const models: AIModel[] = status?.models ?? []
  const devices = status?.devices ?? []
  // An iPad or an Android tablet says On this device where a phone says On this phone.
  const tablet = isTablet()
  // Automatic, unless a model the mesh has now was picked.
  const selectedModelId = pickAIModel(models, modelId)
  const selectedModel = models.find((model) => model.id === selectedModelId) || null
  const lastMessage = messages[messages.length - 1]

  function closePicker () {
    setPickerVisible(false)
  }

  function chooseModel (id: string) {
    setPickerVisible(false)
    pickedRef.current = true
    if (id === modelIdRef.current) return
    modelIdRef.current = id
    setModelId(id)
    remember(messagesRef.current)
  }

  function setWeb (on: boolean) {
    saveAISettings({ ...readAISettings(), web: on })
    live.shown?.web(on)
  }

  async function readAnswer (run: AnswerRun) {
    let from = 0
    let failures = 0
    // The web search's last step seen: a read returns as soon as it moves.
    let searchVersion = 0
    // How much of the answer, words and thinking, was last looked at for a loop.
    let checkedAt = 0
    while (!run.stopped) {
      let reply: AIRpcReply
      try {
        reply = await call(RPC_AI_CHAT_READ, { streamId: run.streamId, from, waitMs: AI_READ_WAIT_MS, searchVersion })
        failures = 0
      } catch {
        if (run.stopped) return
        failures += 1
        if (failures >= MAX_READ_FAILURES) {
          updateMessages((current) => failAIAnswer(current, run.answerId, '') as AIMessage[])
          return
        }
        await delay(500 * failures)
        continue
      }
      if (run.stopped) return
      const answer = messagesRef.current.find((message) => message.id === run.answerId)
      // Cleared by a new chat while it was on its way.
      if (!answer) return
      const result = applyAIChatRead(answer, reply, from, { left: run.left }) as { message: AIMessage, next: number, done: boolean, progressed: boolean }
      // A small model can write the same thing over and over until its
      // length runs out: it is stopped after the first copy, and the run on
      // the device with it (stopAIRepeat).
      const looked = result.message.content.length + result.message.reasoning.length
      if ((!result.done || result.message.finish === 'length') && looked - checkedAt >= AI_REPEAT_CHECK_CHARS) {
        checkedAt = looked
        const repeated = stopAIRepeat(result.message) as AIMessage | null
        if (repeated) {
          updateMessages((current) => current.map((message) => message.id === run.answerId ? repeated : message))
          if (!result.done) void call(RPC_AI_CHAT_CANCEL, { streamId: run.streamId }).catch(() => {})
          return
        }
      }
      updateMessages((current) => current.map((message) => message.id === run.answerId ? result.message : message))
      if (Date.now() - savedAtRef.current > SAVE_WHILE_ANSWERING_MS) {
        savedAtRef.current = Date.now()
        saveChat()
      }
      const voice = voiceTapRef.current
      if (voice?.answerId === run.answerId) voice.tap.update(result.message.content)
      // The question needed the web: the globe goes on, and stays on, and
      // a place in it gets its map. Not for one it did not search, whose
      // answer only says it may be out of date.
      if (run.auto && result.message.search && result.message.search.stale !== true) {
        run.auto = false
        setWeb(true)
        if (run.question) void findMap(run.answerId, run.question, run.reply)
      }
      from = result.next
      searchVersion = result.message.search?.version ?? searchVersion
      if (result.done) return
      // Paced, so the screen is drawn about 30 times a second while words
      // come, not as often as the phone can read (aiReadPause).
      await delay(aiReadPause(result))
    }
  }

  // A small map beside the answer, for a question about a place. Only with
  // the web search on: the place goes to OpenStreetMap. A map that did not
  // load still comes back as its place (shapeAIMap), so it is never just
  // missing. It is saved with the chat, pictures and all, so the chat
  // opened again shows it without asking OpenStreetMap again.
  async function findMap (answerId: string, question: string, answersWhere = false) {
    let map = null
    try {
      // answersWhere: the words reply to AI Chat's own question, so "Near
      // Pune, this Sunday" is a place.
      const reply = await call(RPC_AI_WEB, { op: 'map', question, locale: getLanguage(), ...(answersWhere ? { reply: true } : {}) })
      map = reply?.ok ? shapeAIMap(reply.map) : null
    } catch {}
    if (!map) return
    updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, map } : message))
    saveChat()
  }

  // model: the id picked, or undefined for Automatic, which the backend
  // asks the mesh for as model 'auto'. search: the web first. With it off,
  // a question that clearly needs the web turns it on (autoSearch).
  // voice: asked in voice mode, where the answer is read aloud. It is
  // short, with thinking off, and searched as a typed question is, by the
  // globe, as PeerSky Desktop does: never searched with the globe on, "find
  // a link to buy a notebook" got "I can't find it" in voice mode alone.
  async function ask (history: AIMessage[], answerId: string, model: string | undefined, search: boolean, files: Attachment[] = [], { voice = false } = {}) {
    // With any question before it that got no answer (aiQuestionOf).
    const question = aiQuestionOf(history)
    const run: AnswerRun = { answerId, streamId: '', stopped: false, auto: !search && files.length === 0, question, reply: false, pictureJob: '', left: false }
    runRef.current = run
    askedAtRef.current.set(answerId, Date.now())
    setAnswering(true)
    const back = await picturesBack(history, files, model || '')
    files = [...files, ...back.own]
    // Sending earlier pictures, it is about them as a question with files
    // is, and is never searched: searched for its words, the pages found
    // buried the picture.
    const withFiles = files.length > 0 || back.again.length > 0
    run.auto = !search && !withFiles
    // With memory on, the newest prompts and answers from AI Chat and P2PMD
    // go first, as PeerSky Desktop sends them (ai-memory.mjs). An incognito
    // chat neither reads nor writes memory.
    const chatId = chatIdRef.current
    const keep = isAIMemoryOn() && !isIncognitoChat(chatId)
    // A question about what the person did before is memory's: never
    // searched, where the pages found buried what memory had.
    const fromMemory = keep && files.length === 0 && aiAsksMemory(question)
    if (fromMemory) {
      search = false
      run.auto = false
    }
    // A personal ask with nothing to go on ("plan a hike trip"): the model
    // asks one short question first, and answers for what it is told in
    // the turn after (ai-chat.mjs aiNeedsDetails). Not searched: there is
    // nothing to search for yet.
    const asker = history[history.length - 1] as ChatMessage | undefined
    const before = history[history.length - 2] as ChatMessage | undefined
    const askMode = files.length > 0
      ? ''
      : before?.asked === true
        ? 'answer'
        : asker?.ask === true || aiNeedsDetails(question) ? 'first' : ''
    // The answer to its question: "plan a hike trip", then "near Pune this
    // Sunday". The first ask goes with it (about), so a reply that names a
    // place for going out is searched and gets its map, with the globe off
    // too. Only for this turn.
    const about = askMode === 'answer' ? (history[history.length - 3]?.content || '').slice(0, AI_MAX_PROMPT_CHARS) : ''
    run.reply = about !== ''
    if (askMode === 'first') {
      run.auto = false
      search = false
      updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, asked: true } as AIMessage : message))
    }
    // The step it is on, for its status line: from what it does now, never
    // guessed on a timer.
    const topic = aiStatusWords(question)
    const pictures = files.filter((file) => file.kind === 'image').length
    const doing: AIStep = files.length === 0
      ? { kind: 'think', topic }
      : pictures === files.length
        ? { kind: 'pictures', topic, count: pictures }
        : { kind: 'files', topic, count: files.length, name: aiStatusFileName(files.length === 1 ? files[0].name : '') }
    const step = (next: AIStep) => {
      if (!run.stopped) updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, step: next } as AIMessage : message))
    }
    // Kept on while it comes, on show or not: locked, iOS stops PeerSky and
    // the answer with it. Leaving PeerSky in the middle of it, what is
    // written so far is saved now, since iOS may stop the app before it is
    // back.
    const awake = `${KEEP_AWAKE_TAG}-${answerId}`
    void activateKeepAwakeAsync(awake).catch(() => {})
    const leaving = AppState.addEventListener('change', (state) => {
      if (run.stopped) return
      if (state === 'background') run.left = true
      if (state !== 'active') saveChat()
    })
    try {
      // "Show me the lighthouse picture again": a picture made in an earlier
      // chat shows here again, from the copy kept with it, and no model is
      // asked (ai-memory.mjs aiPicturesToShow), as on the desktop.
      if (fromMemory && await showPictureAgain(run, question, chatId)) return
      // Links in the question: the page at each one is read on this phone,
      // and the answer is from them, with the pages as its sources, in place
      // of a web search for its words (links-read.ts). A link needs the web
      // as news or weather does, so the globe goes on.
      let linked: { pages: LinkPage[], unread: LinkProblem[] } | null = null
      const links = aiLinksIn(question)
      if (links.length > 0) {
        step({ kind: 'link', topic, name: aiLinkLabel(links[0]) })
        const read = await readLinkPages(call, question, getLanguage())
        if (run.stopped) return
        if (read && read.pages.length === 0) {
          // Nothing to go on: AI Chat says why, and no model guesses.
          const content = describeAIUnreadLinks(read.unread)
          updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, status: 'done', content } : message))
          return
        }
        if (read) {
          linked = read
          run.auto = false
          if (!search) setWeb(true)
          if (read.unread.length > 0) updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, unread: read.unread } as AIMessage : message))
        }
      }
      // PeerSky's own answer, where a small model got it wrong whatever it
      // was told (ai-chat.mjs): how private AI Chat is, and in voice mode
      // "open P2PMD", which it can't do, with the steps.
      const own = files.length > 0 || linked ? '' : (voice ? aiVoiceActionAnswer(question) : '') || aiPrivacyAnswer(question, { publicMesh: status?.local?.settings?.publicUse === true, tablet })
      if (own) {
        updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, status: 'done', content: own } : message))
        return
      }
      // "What do you know about me?" on a small model: PeerSky lists what
      // the person said of themselves, in their own words. Such a model
      // took "my dog" for its own and said it had none. A larger one
      // answers it, from the same lines (ai-memory.mjs).
      if (keep && files.length === 0 && !linked && aiAnswerModelIsSmall(models.find((entry) => entry.id === model) || null, models)) {
        const mine = aiAboutMeAnswer(await getAIMemory().said(question))
        if (run.stopped) return
        if (mine) {
          updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, status: 'done', content: mine } : message))
          return
        }
      }
      // A question about PeerSky and its apps is answered from PeerSky's own
      // help, with this phone's steps (peersky-help.mjs), and never searched:
      // the web knows other projects by the same names. Not one with files or
      // links, nor one about the past. An earlier question that named an app
      // counts for a follow-up ("how do I leave it?").
      const asked = history.filter((message) => message.role === 'user')
      const help = files.length === 0 && !linked && !fromMemory ? aiPeerskyHelp(question, { context: asked.length > 1 ? asked[asked.length - 2].content : '', tablet }) : ''
      if (help) run.auto = false
      // Only the memory that bears on this question (ai-memory.mjs
      // aiMemoryContextFor): a reply to AI Chat's own question goes with
      // the ask it answers. With the person's other devices sharing their
      // memory, what they remember about it is picked from too, each line
      // marked with its device. The question picks the notes that go with
      // it: the facts about privacy, or the steps for something only the
      // person can do in the browser.
      const asking = [about, question].filter(Boolean).join('\n')
      // A question about the past is answered from memory: that is its
      // step until the words come.
      // A question about the person ("what's my dog's name?") names nothing
      // they said: its line is "Remembering what you said".
      const remember: AIStep = { kind: 'remember', topic, about: aiAsksAboutMe(question) ? [] : aiMemoryAbout(question) }
      step(fromMemory ? remember : doing)
      // Not for the help's questions, nor for links: an old answer led a
      // small model away from the help's steps, and from the page asked about.
      // Nor for a question with files, unless it points back at earlier
      // chats: two old story chats came with "what is the secret word in
      // this file?", and a small model wrote a story in place of reading the
      // file. PeerSky Desktop goes by the same rule.
      const memory = keep && !help && !linked && (!withFiles || aiAsksMemory(question))
        ? await getAIMemory().contextWith(asking, await askDevicesMemory(call, asking, () => step({ kind: 'devices', topic })), chatId)
        : { text: '', devices: [] }
      step(fromMemory && memory.text ? remember : doing)
      if (memory.devices.length > 0) updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, memoryFrom: memory.devices.slice(0, 4) } : message))
      const context = aiSystemText({
        ask: askMode,
        voice,
        question,
        publicMesh: status?.local?.settings?.publicUse === true,
        memory: memory.text,
        help
      })
      // Pictures keep their room before the chat's oldest turns, as on the
      // desktop (attachments.mjs pictureRoom): a long chat used to leave a
      // screenshot none, and it did not go.
      const room = pictureRoom({ now: files.filter((file) => file.kind === 'image'), earlier: back.again.map((again) => again.item) })
      const maxTokens = room > 0 ? Math.max(0, Math.min(AI_MAX_REQUEST_TOKENS, budgetFor({ usedTokens: textTokens(context) }).tokens - room)) : AI_MAX_REQUEST_TOKENS
      const messages = buildAIChatMessages(history, { answerTokens: asksForSite(question) ? SITE_MAX_TOKENS : 0, maxTokens }) as Array<{ role: string, content: unknown }>
      // The files go with the question they were attached to, as many as
      // the model reads at once (the desktop's limits, attachments.mjs), then
      // the earlier pictures that go again in what room is left, a picture
      // as its smaller copy before it is left out. What the model cannot
      // see is named to it, for its answer to say (unseenNote), and nothing
      // is shown under the question.
      if (withFiles || back.unsent.length > 0) {
        // A question of files alone has no text of its own, so the turns
        // have no place for it yet.
        const alone = !question.trim()
        const earlier = alone ? messages : messages.slice(0, -1)
        const usedTokens = earlier.reduce((sum, message) => sum + textTokens(String(message.content)), textTokens(context))
        const planned = planSmaller(files, budgetFor({ usedTokens }))
        const more = planSmaller(back.again.map((again) => again.item), planned.rest)
        const left = back.again.filter((_, i) => !more.went[i]).map((again) => again.file)
        const note = unseenNote({ now: planned.left.map((name) => ({ name, why: 'room' as const })), earlier: [...back.unsent, ...left] })
        const turn = { role: 'user', content: messageContent(question, [...planned.take, ...more.take], note) }
        if (alone) messages.push(turn)
        else messages[messages.length - 1] = turn
      }
      // Where the person said they live, among what they told AI Chat
      // before, counts for "near me" when the chat names no place.
      const said = keep && (linked || (!withFiles && askMode !== 'first' && !fromMemory && !help)) ? await getAIMemory().saidLately() : []
      if (run.stopped) return
      // own: the chat stays on the person's own devices, never the public
      // mesh (the backend's chatStart).
      const start = (system: string, own: boolean) => call(RPC_AI_CHAT_START, {
        messages: system ? [{ role: 'system', content: system }, ...messages] : messages,
        model,
        // Today's date, which the backend adds to the chat (backend/ai/mesh.mjs).
        today: true,
        ...(own ? { private: true } : {}),
        // Pages are asked for in the language PeerSky shows. A question with
        // files is about them, and is never searched: search words written
        // from a file would take some of it to the search engine.
        // The pages of its links: answered from them, and searched too when
        // it asks for what they cannot hold ("where can I get this?").
        // A reply to AI Chat's own question ("at home, 20 minutes a day") is
        // a few words about the person: searched as it is, a small model
        // listed the pages found in place of the plan asked for. With the
        // globe on too it is searched only when it clearly needs the web,
        // as a place to go does.
        ...(linked
          ? { pages: linked.pages, unread: linked.unread, locale: getLanguage() }
          : withFiles || askMode === 'first' || fromMemory || help ? {} : search && askMode !== 'answer' ? { search: true, locale: getLanguage() } : { autoSearch: true, locale: getLanguage() }),
        ...(said.length > 0 ? { said } : {}),
        // One about the past is never searched, and still makes a picture
        // when it asks for one ("draw the lighthouse picture again").
        ...(fromMemory && !linked ? { make: true } : {}),
        ...(about ? { about } : {}),
        // Which services to name, after the question, for this answer
        // alone: the web search never sees it (aiAnswerNote). PeerSky's own
        // help names its apps itself.
        ...(!help && aiAnswerNote(question) ? { note: aiAnswerNote(question) } : {}),
        ...(voice ? { maxTokens: AI_VOICE_MAX_TOKENS, think: false } : asksForSite(question) ? { maxTokens: SITE_MAX_TOKENS } : {})
      })
      // Files, pictures and what memory keeps stay on the person's own
      // devices (ai-chat.mjs aiChatStaysOwn).
      const staysOwn = aiChatStaysOwn({ files: files.length, memory: memory.text, history })
      let reply = await start(context, staysOwn)
      // None of their own devices can answer, and "Use public devices when
      // mine can't" is on: the question goes again without what memory
      // keeps, which never goes to a stranger's device. Not one with files,
      // nor one about the past, which only memory answers.
      if (!run.stopped && aiRetryWithoutMemory(reply, { files: files.length, memory: memory.text, fromMemory, publicMesh: status?.local?.settings?.publicUse === true, history })) {
        updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, memoryFrom: undefined } : message))
        reply = await start(aiSystemText({ ask: askMode, voice, question, publicMesh: true, memory: '', help }), false)
      } else if (staysOwn) {
        // The rest of the chat stays too: this answer tells of what it was given.
        updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, own: true } : message))
      }
      if (run.stopped) {
        // Stopped before the backend said which stream it made.
        if (reply?.ok && typeof reply.streamId === 'string') void call(RPC_AI_CHAT_CANCEL, { streamId: reply.streamId }).catch(() => {})
        return
      }
      // A picture: one of the person's own desktops makes it, when one can.
      if (reply?.ok && reply.generate === 'image') {
        await askForPicture(run, question, keep ? chatId : '')
        return
      }
      // Audio asked of a model that writes text: PeerSky answers, and
      // nothing goes to the model.
      if (reply?.ok && reply.generate === 'audio') {
        updateMessages((current) => current.map((message) => message.id === answerId
          ? { ...message, status: 'done', generate: reply.generate, content: describeAIGenerate({ tablet }) }
          : message))
        return
      }
      if (!reply?.ok || typeof reply.streamId !== 'string' || !reply.streamId) {
        failAnswer(run, reply?.code, aiNoRouteReason(reply), reply)
        return
      }
      run.streamId = reply.streamId
      if (typeof reply.place === 'string' && reply.place.trim()) {
        run.question = reply.place.slice(0, 200)
        run.reply = true
      }
      if (search && run.question && !withFiles && !linked && !help) void findMap(answerId, run.question, run.reply)
      // The model it was planned on, until the answer's route says.
      updateMessages((current) => setAIAnswerModel(current, answerId, reply.model) as AIMessage[])
      await readAnswer(run)
      const answer = messagesRef.current.find((message) => message.id === answerId)
      if (keep && askMode !== 'first' && !run.stopped && answer?.status === 'done' && answer.content.trim() && question) {
        void getAIMemory().add({ appId: 'ai-chat', sessionId: chatId, prompt: question, answer: answer.content, model: answer.model })
      }
    } catch {
      if (!run.stopped) updateMessages((current) => failAIAnswer(current, answerId, '') as AIMessage[])
    } finally {
      leaving.remove()
      void deactivateKeepAwake(awake).catch(() => {})
      if (runRef.current === run) {
        runRef.current = null
        live.shown?.answering(false)
      }
      askedAtRef.current.delete(answerId)
      const voice = voiceTapRef.current
      if (voice?.answerId === answerId) {
        voiceTapRef.current = null
        const answer = messagesRef.current.find((message) => message.id === answerId)
        // A picture shows small on the voice screen too, which says it is here.
        const picture = answer?.status === 'done' ? (answer as ChatMessage).picture : null
        voice.tap.end({
          answer: answer?.status === 'done' ? answer.content : '',
          aborted: run.stopped,
          picture: picture ? { uri: picture.uri, width: picture.width, height: picture.height, prompt: picture.prompt } : null
        })
      }
      if (chatIdRef.current === chatId) saveChat()
      letGoLiveChat(conversationKey, live)
    }
  }

  // A picture of what the question asks for, made by one of the person's
  // desktops, with how far it is while it comes. It is checked on this
  // phone before it shows (pictures.ts). With no desktop that makes
  // pictures, the answer says what would. keepIn: the chat it is kept
  // with, '' with memory off or in incognito.
  async function askForPicture (run: AnswerRun, question: string, keepIn: string) {
    const answerId = run.answerId
    const patch = (fields: Partial<ChatMessage>) => updateMessages((current) => current.map((message) => message.id === answerId ? { ...message, ...fields } as AIMessage : message))
    patch({ pictureStep: { phase: 'start', device: '' } })
    // Asked in voice mode: it says the picture is being made.
    const voice = voiceTapRef.current
    if (voice?.answerId === answerId) voice.tap.making?.()
    const outcome = await makePicture({
      call,
      question,
      onStep: (step) => { if (!run.stopped) patch({ pictureStep: step }) },
      onJob: (jobId) => { run.pictureJob = jobId },
      stopped: () => run.stopped
    })
    if (run.stopped) return
    switch (outcome.kind) {
      case 'shown':
        // Labeled as every answer is: "SDXS 512 · On Studio Mac".
        patch({ status: 'done', pictureStep: null, picture: outcome.picture, model: describeAIAnswerLine(outcome.picture.model, { executorName: outcome.picture.device }) })
        // Kept with its chat, and in memory as its words: opened again,
        // the chat shows it, and another chat can ask about it or to see
        // it again, after a restart too.
        if (keepIn && question.trim()) {
          void keepPicture(keepIn, outcome.picture)
          void getAIMemory().add({ appId: 'ai-chat', sessionId: keepIn, prompt: question, answer: AI_PICTURE_WORDS + outcome.picture.prompt, model: outcome.picture.model })
        }
        return
      case 'refused':
        patch({
          status: 'done',
          pictureStep: null,
          content: outcome.why === 'explicit'
            ? t('This picture looked explicit, so it was not shown.')
            : outcome.why === 'graphic'
              ? t('This picture looked violent or graphic, so it was not shown.')
              : tablet ? t('The picture could not be checked on this device, so it was not shown.') : t('The picture could not be checked on this phone, so it was not shown.')
        })
        return
      case 'none':
        patch({
          status: 'done',
          pictureStep: null,
          generate: 'image',
          content: describeAIGenerate({ tablet }) + '\n\n' + (tablet ? t('A computer with PeerSky and a picture model can make pictures for this device.') : t('A computer with PeerSky and a picture model can make pictures for this phone.'))
        } as Partial<ChatMessage>)
        return
      case 'stopped':
        updateMessages((current) => stopAIAnswer(current, answerId) as AIMessage[])
        return
      default:
        failAnswer(run, outcome.code)
    }
  }

  // A picture made before, shown again in this answer from the copy kept
  // with its chat. This chat keeps a copy of its own, as on the desktop: a
  // chat deleted takes its pictures with it. False when it is no such ask,
  // or none of the pictures it may be is kept any more: a model answers
  // from what memory keeps of them then.
  async function showPictureAgain (run: AnswerRun, question: string, chatId: string) {
    for (const made of await getAIMemory().picturesToShow(question) || []) {
      const kept = await getAIChatHistory().madePicture(made.sessionId, made.words)
      if (run.stopped) return true
      if (!kept) continue
      const picture: MadePicture = { ...kept, id: newPictureId() }
      const content = t('Here it is again: {prompt}', { prompt: picture.prompt || made.words })
      updateMessages((current) => current.map((message) => message.id === run.answerId
        ? { ...message, status: 'done', step: null, content, picture, model: describeAIAnswerLine(picture.model, { executorName: picture.device }) } as AIMessage
        : message))
      void getAIChatHistory().keepMadePicture(chatId, { id: picture.id, url: picture.uri, ...scaledSize(picture.width, picture.height, KEPT_SIDE) })
      void getAIMemory().add({ appId: 'ai-chat', sessionId: chatId, prompt: question, answer: content, model: picture.model })
      return true
    }
    return false
  }

  // An answer that could not go on, with the backend's code. Cut off because
  // the person left PeerSky while it came, it is stopped, as Stop leaves it:
  // leaving was their own act. Anything else says why it failed.
  function failAnswer (run: AnswerRun, code: unknown, reason: unknown = '', detail: AIRpcReply | null = null) {
    updateMessages((current) => (run.left && isAIStopCode(code, { left: true })
      ? stopAIAnswer(current, run.answerId)
      : failAIAnswer(current, run.answerId, code, reason, detail)) as AIMessage[])
  }

  // The ids of the models on the person's devices that read pictures.
  async function visionModels () {
    try {
      const reply = await call(RPC_AI_MEDIA, { op: 'picture-info' })
      return reply?.ok && Array.isArray(reply.vision) ? reply.vision as unknown[] : []
    } catch {
      return []
    }
  }

  // Pictures that go with a question again: its own once the app no longer
  // has them (Try again or an edit after a restart), and for a follow-up
  // the newest few of earlier questions (attachments.mjs picturesAgain),
  // from what the app read, the copy kept with the chat (ai-chats.mjs), or
  // the small copy it shows. unsent: earlier files that do not go, named to
  // the model.
  async function picturesBack (history: AIMessage[], files: Attachment[], model: string) {
    const asked = history[history.length - 1] as ChatMessage | undefined
    const earlier = history.slice(0, -1).filter((message) => message.role === 'user') as ChatMessage[]
    const again = picturesAgain(earlier.map((message) => message.files || [])) as Set<ChatFile>
    const own = files.length === 0 ? (asked?.files || []).filter((file) => file.kind === 'image') : []
    const none = { own: [] as Attachment[], again: [] as Array<{ file: ChatFile, item: Attachment }>, unsent: earlier.flatMap((message) => message.files || []) }
    if (own.length === 0 && again.size === 0) return none
    if (pictureRefusal(await visionModels(), model)) return none
    const read = new Map([...filesRef.current.values()].flat().map((file) => [file.id, file]))
    const kept = [...own, ...again].some((file) => !read.get(file.id || '')?.keep) ? await getAIChatHistory().pictures(chatIdRef.current) : new Map()
    const copy = (file: ChatFile, name: string): Attachment | null => {
      const session = read.get(file.id || '')
      const stored = kept.get(file.id || '')
      const url = session?.keep || stored?.url || session?.dataUrl || file.thumb
      if (!url) return null
      const size = session?.keep ? scaledSize(session.width || 0, session.height || 0, KEPT_SIDE) : stored || (session?.dataUrl ? session : { width: THUMB_SIDE, height: THUMB_SIDE })
      return { id: file.id || '', name, kind: 'image', dataUrl: url, width: size.width, height: size.height, thumb: url === file.thumb ? '' : file.thumb || '' }
    }
    const pairs = [...again].map((file) => ({ file, item: copy(file, `${file.name} (sent earlier)`) }))
    const going = pairs.filter((pair): pair is { file: ChatFile, item: Attachment } => pair.item !== null)
    const sent = new Set(going.map((pair) => pair.file))
    return {
      own: own.map((file) => copy(file, file.name)).filter((item): item is Attachment => item !== null),
      again: going,
      unsent: earlier.flatMap((message) => (message.files || []).filter((file) => !sent.has(file)))
    }
  }

  // The answer's id once it is asked, else ''. onAsked hears it first,
  // before the answer can come: PeerSky's own answer comes at once.
  function sendQuestion (question: string, search: boolean, files: Attachment[] = [], { askFirst = false, voice = false, onAsked }: { askFirst?: boolean, voice?: boolean, onAsked?: (answerId: string) => void } = {}) {
    if ((!question && files.length === 0) || runRef.current || models.length === 0) return ''
    const user = {
      ...createAIUserMessage(question),
      ...(askFirst ? { ask: true } : {}),
      ...(files.length > 0 ? { files: cleanAttached(files) } : {})
    } as AIMessage
    const answer = createAIAnswerMessage() as AIMessage
    const history = [...messagesRef.current, user]
    if (files.length > 0) filesRef.current.set(user.id, files)
    updateMessages(() => [...history, answer])
    // A new question is read from its end, wherever the list was. Saved at
    // once, so it is among the past chats even if the app is closed now.
    list.follow()
    savedAtRef.current = Date.now()
    saveChat()
    // Its pictures' copies are kept with the chat, while the chat is kept.
    const pictures = files.filter((file) => file.kind === 'image' && file.keep)
    if (pictures.length > 0 && isAIMemoryOn() && !isIncognitoChat(chatIdRef.current)) {
      void getAIChatHistory().keepPictures(chatIdRef.current, pictures.map((file) => ({ id: file.id, url: file.keep, ...scaledSize(file.width || 0, file.height || 0, KEPT_SIDE) })))
    }
    onAsked?.(answer.id)
    void ask(history, answer.id, selectedModel?.id, search, files, { voice })
    return answer.id
  }

  function clearComposer () {
    sentAtRef.current = Date.now()
    setComposer('')
    composerRef.current?.clear()
    // Sent: no draft any more, a new chat's included.
    chatDrafts.delete(draftKeyRef.current)
  }

  async function send () {
    const question = composer.trim()
    if (editingRef.current) {
      if (sendEdit(editingRef.current.id, question)) endEdit()
      return
    }
    const files = attachmentsRef.current
    if (files.length === 0) {
      if (sendQuestion(question, webSearch)) clearComposer()
      return
    }
    // Pictures go only to a model that reads them: said plainly, and
    // nothing is sent.
    if (files.some((file) => file.kind === 'image')) {
      const why = pictureRefusal(await visionModels(), selectedModel?.id || '')
      if (why) {
        setFileNote(why === 'model'
          ? t('This model reads text only, so it can\'t see pictures. Pick a model that reads pictures, or remove the picture.')
          : t('None of the models on your devices reads pictures. Remove the picture, or add a model that reads pictures in PeerSky Desktop.'))
        return
      }
    }
    if (sendQuestion(question, webSearch, files)) {
      clearComposer()
      setAttachments([])
      setFileNote('')
    }
  }

  // Files from the photo library or the Files app, into the message box.
  // On iOS the picker opens once the menu has gone, or it would not open.
  const pendingAttachRef = useRef<'photos' | 'files' | null>(null)
  function chooseAttach (source: 'photos' | 'files') {
    setAttachVisible(false)
    if (Platform.OS === 'ios') pendingAttachRef.current = source
    else void attach(source)
  }

  function afterAttachMenu () {
    const source = pendingAttachRef.current
    pendingAttachRef.current = null
    if (source) void attach(source)
  }

  async function attach (source: 'photos' | 'files') {
    const room = MAX_ATTACHMENTS - attachmentsRef.current.length
    try {
      const picked = source === 'photos' ? await pickPictures(room) : await pickFiles(room)
      if (!mountedRef.current) return
      if (picked.items.length > 0) setAttachments((current) => [...current, ...picked.items].slice(0, MAX_ATTACHMENTS))
      setFileNote(describeFileProblems(picked.problems))
    } catch {
      if (mountedRef.current) setFileNote(t('That file could not be read.'))
    }
  }

  function removeAttachment (id: string) {
    setAttachments((current) => current.filter((file) => file.id !== id))
    setFileNote('')
  }

  // Voice mode asks as a typed question goes, and hears the answer. again:
  // the person went on talking while the last answer was made or spoken,
  // so that question and its stopped answer give way to the one with both
  // parts: one question, one answer.
  function voiceAsk (words: string, tap: VoiceTap, { again = false }: { again?: boolean } = {}) {
    const last = voiceAskedRef.current
    const current = messagesRef.current
    if (again && last && !runRef.current && current.length >= 2 && current[current.length - 1].id === last.answerId && current[current.length - 2].id === last.questionId) {
      updateMessages((list) => list.slice(0, -2))
    }
    const id = sendQuestion(words.slice(0, AI_MAX_PROMPT_CHARS), webSearch, [], {
      voice: true,
      // Before it is asked: an answer of PeerSky's own ends at once.
      onAsked: (answerId) => {
        voiceTapRef.current = { answerId, tap }
        voiceAskedRef.current = { questionId: messagesRef.current[messagesRef.current.length - 2]?.id || '', answerId }
      }
    })
    if (!id) return Promise.reject(new Error('An answer is on its way'))
    return Promise.resolve()
  }

  function whenIdle () {
    return new Promise<void>((resolve) => {
      const check = () => {
        if (!runRef.current || !mountedRef.current) resolve()
        else setTimeout(check, 100)
      }
      check()
    })
  }

  // A question from the home screen's search bar: sent with the web search
  // on once there is a model to ask, else left in the box to send. Asked in
  // a new chat, as on the desktop: never in an agent's chat the tab showed,
  // where it would not show, nor under the questions of the chat it had
  // open. That chat is left for the new one, among the past chats when
  // memory keeps it, and the question goes once the new one shows. An
  // incognito chat is kept nowhere, so with messages in it the question
  // asks first, as New chat does; Cancel keeps that chat and leaves the
  // question in its box.
  const handledQuestionRef = useRef(0)
  const askedQuestionRef = useRef(0)
  useEffect(() => {
    if (!pendingQuestion || pendingQuestion.tabId !== tabId || handledQuestionRef.current === pendingQuestion.id) return
    if (availability === 'loading') return
    if (agentView) {
      leaveAgent()
      return
    }
    if (availability === 'ready' && messagesRef.current.length > 0) {
      if (!isIncognitoChat(chatIdRef.current)) {
        resetChat()
        return
      }
      // Once: this effect runs again while the ask is up.
      if (askedQuestionRef.current === pendingQuestion.id) return
      askedQuestionRef.current = pendingQuestion.id
      const { id, text } = pendingQuestion
      askToClear(t('Start a new chat?'), t('New chat'), () => resetChat(), () => {
        handledQuestionRef.current = id
        setWeb(true)
        setComposer(text.trim().slice(0, AI_MAX_PROMPT_CHARS))
        onPendingQuestionHandled?.(id)
      })
      return
    }
    handledQuestionRef.current = pendingQuestion.id
    setWeb(true)
    const question = pendingQuestion.text.trim().slice(0, AI_MAX_PROMPT_CHARS)
    if (availability !== 'ready' || !sendQuestion(question, true)) setComposer(question)
    onPendingQuestionHandled?.(pendingQuestion.id)
  })

  // The exchanges from the message at `from` on leave memory: Try again or
  // an edit replaces them.
  function forgetFrom (from: number) {
    const words = aiExchanges(messagesRef.current)
      .filter((exchange: { at: number }) => exchange.at > from)
      .flatMap(({ prompt, answer }: { prompt: string, answer: string }) => [{ role: 'user', content: prompt }, { role: 'assistant', content: answer }])
    if (words.length > 0) void getAIMemory().removeWords(chatIdRef.current, words)
  }

  // Ask an answer's question again, in its place: Try again under an answer,
  // or under the last one when it failed or was stopped. What it replaces
  // leaves memory.
  function retry (answerId: string) {
    if (runRef.current || models.length === 0) return
    const index = messagesRef.current.findIndex((message) => message.id === answerId)
    if (index < 0) return
    forgetFrom(index - 1)
    const history = messagesRef.current.slice(0, index)
    const asked = history[history.length - 1]
    const files = asked ? filesRef.current.get(asked.id) || [] : []
    const answer = createAIAnswerMessage() as AIMessage
    updateMessages((current) => [...current.slice(0, index), answer])
    list.follow()
    void ask(history, answer.id, selectedModel?.id, webSearch, files)
  }

  // Report under an answer: an email about it and the question it answered,
  // to read and send (report-send.ts).
  function report (answerId: string) {
    const index = messagesRef.current.findIndex((message) => message.id === answerId)
    const answer = messagesRef.current[index] as ChatMessage | undefined
    if (!answer || answer.role !== 'assistant') return
    const asked = messagesRef.current.slice(0, index).reverse().find((message) => message.role === 'user')
    reportAIAnswer({
      question: asked?.content || '',
      answer: answer.content,
      picture: !!answer.picture,
      model: answer.picture ? answer.picture.model : answer.model,
      route: answer.route,
      own: answer.own === true
    })
  }

  // Edit under a question: its words go into the message box, to send from
  // there. What the box held comes back after. The box is a new one for
  // each (its key): iOS sizes a box to words it is given only when it is
  // made, and nothing typed in the old box can come back into the new one.
  function startEdit (id: string) {
    const message = messagesRef.current.find((m) => m.id === id)
    if (runRef.current || message?.role !== 'user') return
    setEditing({ id, draft: editingRef.current ? editingRef.current.draft : composer })
    setComposer(message.content)
  }

  // The edited question asked from where it is, in place of it and all
  // after it, which leave memory and stay with its words before as a
  // version (question-versions.mjs). Its files go with it, as with Try again.
  function sendEdit (id: string, question: string) {
    if (runRef.current || models.length === 0) return false
    const index = messagesRef.current.findIndex((message) => message.id === id)
    const files = filesRef.current.get(id) || []
    const edited = editQuestion(messagesRef.current, index, question) as AIMessage[] | null
    if (!edited || (!question && files.length === 0)) return false
    forgetFrom(index)
    const { ask: _ask, ...kept } = edited[index] as AIMessage & { ask?: boolean }
    const history = [...edited.slice(0, index), kept]
    const answer = createAIAnswerMessage() as AIMessage
    updateMessages(() => [...history, answer])
    list.follow()
    savedAtRef.current = Date.now()
    saveChat()
    void ask(history, answer.id, selectedModel?.id, webSearch, files)
    return true
  }

  // Another version of an edited question, with what came after it: memory
  // keeps the one on screen, and the chat is saved as it shows.
  function pickVersion (id: string, step: -1 | 1) {
    if (runRef.current || editingRef.current) return
    const before = messagesRef.current
    const index = before.findIndex((message) => message.id === id)
    const next = showVersion(before, index, (before[index]?.version ?? 0) + step) as AIMessage[]
    if (next === before) return
    updateMessages(() => next)
    if (isAIMemoryOn() && !isIncognitoChat(chatIdRef.current)) {
      const after = (messages: AIMessage[]) => aiExchanges(messages).filter((exchange: { at: number }) => exchange.at > index)
      const gone = after(before).flatMap(({ prompt, answer }: { prompt: string, answer: string }) => [{ role: 'user', content: prompt }, { role: 'assistant', content: answer }])
      void getAIMemory().showWords(chatIdRef.current, gone, after(next))
    }
    saveChat()
  }

  // Edit is over, sent or not: the box gets back what it held.
  function endEdit () {
    const was = editingRef.current
    if (!was) return
    setEditing(null)
    setComposer(was.draft)
  }

  function stop () {
    const run = runRef.current
    if (!run) return
    runRef.current = null
    cancelRun(run, call)
    updateMessages((current) => stoppedAnswer(current, run.answerId))
    setAnswering(false)
    saveChat()
  }

  // A chat of its own: a new id, nothing on screen. An incognito one is
  // kept nowhere and reads no memory.
  // keepBox: the box keeps what is in it, as the ghost turns on or off.
  function resetChat ({ incognito: hidden = false, messages: next = [] as AIMessage[], id = '', model = '', keepBox = false } = {}) {
    stop()
    endEdit()
    chatIdRef.current = id || createAIChatId({ incognito: hidden })
    setIncognito(hidden)
    // The box shows the chat's own draft. Where none is kept, it keeps its words.
    const key = draftKeyOf(chatIdRef.current, next.length > 0)
    if (key && !keepBox) setComposer(chatDrafts.get(key))
    modelIdRef.current = model || readAISettings().model
    pickedRef.current = Boolean(model)
    setModelId(modelIdRef.current)
    setOpenThinking(new Set())
    setAttachments([])
    setFileNote('')
    list.follow()
    updateMessages(() => next)
  }

  // Another chat in place of the one on screen. One kept nowhere (memory
  // off, or incognito) asks first, as its messages go with it.
  function leaveChat (title: string, button: string, go: () => void) {
    // Kept among the past chats: nothing is lost.
    if (messagesRef.current.length === 0 || (isAIMemoryOn() && !isIncognitoChat(chatIdRef.current))) {
      go()
      return
    }
    askToClear(title, button, go)
  }

  // The ask before the messages here go. cancel: what Cancel does besides
  // keeping them.
  function askToClear (title: string, button: string, go: () => void, cancel?: () => void) {
    Alert.alert(
      title,
      t('This clears the messages here.'),
      [
        { text: t('Cancel'), style: 'cancel', onPress: cancel },
        { text: button, style: 'destructive', onPress: go }
      ]
    )
  }

  function startNewChat () {
    if (messagesRef.current.length === 0) return
    leaveChat(t('Start a new chat?'), t('New chat'), () => resetChat())
  }

  // The ghost: a new chat that is not saved and reads no memory, and back.
  // It stays lit all through a ghost chat; tapped there, it leaves for a new
  // chat, asking first as New chat does, since the chat is kept nowhere.
  function toggleIncognito () {
    if (messagesRef.current.length > 0) {
      if (incognito) startNewChat()
      return
    }
    // Into incognito, what is typed is no draft kept any more.
    if (!incognito) chatDrafts.delete(draftKeyRef.current)
    resetChat({ incognito: !incognito, keepBox: true })
  }

  async function openHistory () {
    setHistory(null)
    setHistoryQuery('')
    historyQueryRef.current = ''
    setSearchFocused(false)
    setHistoryVisible(true)
    void refreshAgents()
    if (!isAIMemoryOn()) return
    const list = await getAIChatHistory().list()
    if (mountedRef.current) setHistory(list || [])
  }

  // The past chats whose title or messages have the words typed.
  async function searchHistory (query: string) {
    setHistoryQuery(query)
    historyQueryRef.current = query
    const list = await getAIChatHistory().list(query)
    // A later letter may have been typed meanwhile: its list wins.
    if (mountedRef.current && historyQueryRef.current === query) setHistory(list || [])
  }

  // A past chat in place of the one on screen, once the list has gone: an
  // incognito chat asks first, as New chat does.
  function openChat (id: string) {
    afterList(() => {
      // From an agent's chat, back to the plain one.
      leaveAgent()
      if (id === chatIdRef.current) return
      leaveChat(t('Open this chat?'), t('Open'), () => { void showChat(id) })
    })
  }

  async function showChat (id: string) {
    const chat = await getAIChatHistory().get(id)
    // With the pictures AI Chat made in it, from their copies kept.
    const made = chat ? await getAIChatHistory().madePictures(chat.id) : null
    if (!chat || !made || !mountedRef.current) return
    resetChat({ id: chat.id, messages: restoreAIMessages(chat.messages, made) as AIMessage[], model: chat.model })
  }

  function confirmDelete (chat: ChatSummary) {
    Alert.alert(
      t('Delete this chat?'),
      tablet ? t('It is deleted from this device, with what memory kept of it.') : t('It is deleted from this phone, with what memory kept of it.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Delete'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await getAIChatHistory().remove(chat.id)
              await getAIMemory().removeSession('ai-chat', chat.id)
              chatDrafts.delete(aiChatDraftKey(chat.id, { started: true }))
              if (chat.id === chatIdRef.current) resetChat()
              if (mountedRef.current) setHistory((list) => (list || []).filter((item) => item.id !== chat.id))
            })()
          }
        }
      ]
    )
  }

  // A site in an answer, published to Hyper with the Hyperdrive app's own
  // upload, into a folder of its own (site.mjs). The link stays with the
  // answer, and with the chat when it is kept.
  async function publishSite (id: string, title: string) {
    const message = messagesRef.current.find((m) => m.id === id)
    const site = message ? siteOf(message.content) : null
    if (!site) throw new Error(t('Upload failed.'))
    const url = await publishSiteToHyper(call, site, title)
    updateMessages((current) => current.map((m) => m.id === id ? { ...m, site: siteRecord({ links: [...(m.site?.links || []), { url, title }] }) } : m))
    saveChat()
    return url
  }

  function toggleThinking (id: string) {
    setOpenThinking((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (availability === 'loading') {
    return (
      <View style={[styles.screen, styles.centered, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.muted} />
      </View>
    )
  }

  const notReady = availability !== 'ready'
  // An agent's chat shows while AI is on, whatever the mesh has just now:
  // it says itself when no model can run it.
  const agentShown = agentView !== null && shownAgent !== null && availability !== 'off'
  // What this phone could download, while AI is on and has nothing to ask.
  const firstModels = notReady && availability !== 'off' && availability !== 'error' && status?.local?.engine === true
    ? (status.local.models || []) as AIPhoneModel[]
    : []
  // The way to that list, at the start of the header: over a chat, and with
  // no model to ask yet.
  const pastChats = (
    <Pressable
      ref={historyTargetRef}
      accessibilityLabel={t('Past chats')}
      accessibilityRole='button'
      hitSlop={6}
      style={({ pressed }) => [styles.headerAction, pressed ? styles.pressed : null]}
      onPress={() => void openHistory()}
    >
      <HistoryIcon width={20} height={20} color={colors.accent} />
    </Pressable>
  )
  // The list of chats, over the plain chat and an agent's alike: a new plain
  // chat, the agents with their chats, then the past chats.
  const searchingChats = searchFocused || historyQuery.trim() !== ''
  const chatList = (
    <Modal
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType='fade'
      onDismiss={listGone}
      onRequestClose={() => setHistoryVisible(false)}
      statusBarTranslucent
      transparent
      visible={historyVisible}
    >
      {/* The sheet rides above the keyboard, so the search box and what it finds stay in view. */}
      <KeyboardAvoidingView accessibilityViewIsModal behavior='padding' style={styles.sheetRoot}>
        <Pressable
          accessibilityLabel={t('Close')}
          accessibilityRole='button'
          style={styles.sheetBackdrop}
          onPress={() => setHistoryVisible(false)}
        />
        <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.sheet, styles.historySheet, { backgroundColor: colors.surface }]}>
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>{t('Chats')}</Text>
            <Pressable accessibilityRole='button' hitSlop={10} onPress={() => setHistoryVisible(false)}>
              <Text style={[styles.sheetClose, { color: colors.muted }]}>{t('Close')}</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps='handled' style={styles.sheetList} contentContainerStyle={styles.chatListContent}>
            {/* A plain chat, with no agent: the way back from one. While a
                search is typed the list is the past chats it finds. */}
            {!searchingChats && (agentShown || messages.length > 0) && (
              <Pressable accessibilityRole='button' style={({ pressed }) => [styles.modelRow, styles.newChatRow, pressed ? styles.pressed : null]} onPress={newPlainChat}>
                <NewChatIcon width={18} height={18} color={colors.accent} />
                <Text style={[styles.modelRowName, { color: colors.accent }]}>{t('New chat')}</Text>
              </Pressable>
            )}
            {!searchingChats && (
              <AgentsSection
                agents={agents}
                colors={colors}
                current={agentShown && agentView ? { agentId: agentView.agentId, chatId: agentView.chatId } : null}
                canMake={!agentShown && !incognito && messages.some((message) => message.role === 'user') && !answering}
                making={making}
                running={agentRunState.runs}
                formatTime={formatChatTime}
                onNew={() => openEditor({ mode: 'new' })}
                onInvite={() => afterList(() => setInviteVisible(true))}
                onMakeFromChat={() => { void makeAgentFromChat() }}
                onOpenAgent={(agent) => openAgent(agent.id, null)}
                onOpenChat={(agent, chat) => openAgent(agent.id, chat.id)}
                onDeleteChat={(agent, chat) => confirmDeleteAgentChat(agent.id, chat.id)}
                onEdit={(agent) => openEditor({ mode: 'edit', id: agent.id })}
              />
            )}
            <Text accessibilityRole='header' style={[styles.listHeading, { color: colors.muted }]}>{t('Past chats')}</Text>
            {/* Found by a word of its title or of anything said in it. */}
            {isAIMemoryOn() && history !== null && (history.length > 0 || historyQuery !== '') && (
              <TextInput
                accessibilityLabel={t('Search chats')}
                autoCapitalize='none'
                autoCorrect={false}
                clearButtonMode='while-editing'
                maxLength={200}
                placeholder={t('Search chats')}
                placeholderTextColor={colors.muted}
                returnKeyType='search'
                style={[styles.historySearch, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
                value={historyQuery}
                onBlur={() => setSearchFocused(false)}
                onChangeText={(text) => void searchHistory(text)}
                onFocus={() => setSearchFocused(true)}
              />
            )}
            {!isAIMemoryOn()
              ? (
                <View style={styles.historyEmpty}>
                  <Text style={[styles.emptyBody, { color: colors.muted }]}>
                    {t('Turn on Remember prompts and answers in Settings > Local AI to keep your chats here.')}
                  </Text>
                  <Pressable
                    accessibilityRole='button'
                    hitSlop={8}
                    onPress={() => {
                      setHistoryVisible(false)
                      onOpenSettings()
                    }}
                  >
                    <Text style={[styles.retry, { color: colors.accent }]}>{t('Local AI settings')}</Text>
                  </Pressable>
                </View>
                )
              : history === null
                ? <ActivityIndicator style={styles.historySpinner} color={colors.muted} />
                : history.length === 0
                  ? <Text style={[styles.emptyBody, styles.historyEmpty, { color: colors.muted }]}>{historyQuery.trim() ? t('No matching chats or messages') : t('No chats yet.')}</Text>
                  : (
                    <View>
                      {history.map((chat) => {
                        const current = !agentShown && chat.id === chatIdRef.current
                        return (
                          <View key={chat.id} style={[styles.historyRow, { borderColor: current ? colors.accent : colors.border }, current ? { backgroundColor: colors.accentSoft } : null]}>
                            <Pressable
                              accessibilityRole='button'
                              style={({ pressed }) => [styles.historyOpen, pressed ? styles.pressed : null]}
                              onPress={() => openChat(chat.id)}
                            >
                              <Text numberOfLines={2} style={[styles.modelRowName, { color: colors.text }]}>{chat.title || t('Untitled')}</Text>
                              <Text numberOfLines={1} style={[styles.modelRowDetail, { color: colors.muted }]}>
                                {formatChatTime(chat.updatedAt)}
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityLabel={t('Delete {title}', { title: chat.title || t('Untitled') })}
                              accessibilityRole='button'
                              hitSlop={8}
                              style={({ pressed }) => [styles.historyDelete, pressed ? styles.pressed : null]}
                              onPress={() => confirmDelete(chat)}
                            >
                              <TrashIcon width={18} height={18} color={colors.danger} />
                            </Pressable>
                          </View>
                        )
                      })}
                    </View>
                    )}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  )

  // The agent editor and the invite sheet, over either as well.
  const agentSheets = (
    <>
      <AgentEditor
        target={editor}
        colors={colors}
        call={call}
        onClose={() => setEditor(null)}
        onSaved={(agent) => {
          const made = editor?.mode !== 'edit'
          setEditor(null)
          void refreshAgents().then(() => { if (made && agent.id) openAgent(agent.id, null) })
        }}
        onDeleted={(id) => {
          setEditor(null)
          chatDrafts.forget(id)
          if (agentView?.agentId === id) leaveAgent()
          void refreshAgents()
        }}
      />
      <AgentInviteSheet
        visible={inviteVisible}
        colors={colors}
        call={call}
        onClose={() => setInviteVisible(false)}
        onAdded={(agent) => {
          setInviteVisible(false)
          void refreshAgents().then(() => { if (agent.id) openAgent(agent.id, null) })
        }}
      />
    </>
  )

  // A chat with an agent takes the screen, with the same list of chats.
  if (agentShown && agentView && shownAgent) {
    return (
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        <AgentChat
          // Drawn again for another agent, chat or a new chat.
          key={`${agentView.agentId}:${agentView.nonce}`}
          colors={colors}
          isDark={isDark}
          call={call}
          agent={shownAgent}
          chatId={agentView.chatId}
          revision={revision}
          onOpenList={() => void openHistory()}
          onEditAgent={() => openEditor({ mode: 'edit', id: agentView.agentId })}
          onChatChanged={(chatId) => {
            setAgentChat(chatId)
            void refreshAgents()
          }}
          onNewChat={() => openAgent(agentView.agentId, null)}
          onNotesMade={() => { void refreshAgents() }}
          onOpenSettings={onOpenSettings}
          onOpenUrl={onOpenUrl}
        />
        {chatList}
        {agentSheets}
      </View>
    )
  }

  // With AI off, only the note and the way to the setting, even over a chat
  // from before. With AI on and no model to ask yet, the past chats and the
  // agents are still there, as on the desktop: an old chat opens, and an
  // agent added from an invite waits for a model.
  if (notReady && (messages.length === 0 || availability === 'off')) {
    const empty = describeEmptyState(availability, status, firstModels.length > 0)
    const aiOn = availability !== 'off'
    return (
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        {aiOn && (
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            {pastChats}
          </View>
        )}
        <ScrollView contentContainerStyle={styles.emptyContent} keyboardShouldPersistTaps='handled'>
          <AIChatLogo width={64} height={64} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>{empty.title}</Text>
          <Text style={[styles.emptyBody, { color: colors.muted }]}>{empty.body}</Text>
          {/* No model to ask yet: the ones that fit this phone, a tap away. */}
          {firstModels.length > 0 && (
            <AIFirstModels call={call} colors={colors} models={firstModels} onChanged={() => { void refreshStatus() }} />
          )}
          <Pressable
            accessibilityRole='button'
            style={({ pressed }) => [firstModels.length > 0 ? styles.emptyLink : styles.emptyButton, firstModels.length > 0 ? null : { backgroundColor: colors.accent }, pressed ? styles.pressed : null]}
            onPress={availability === 'error' ? tryAgain : onOpenSettings}
          >
            <Text style={firstModels.length > 0 ? [styles.retry, { color: colors.accent }] : styles.emptyButtonText}>{availability === 'error' ? t('Try again') : t('Local AI settings')}</Text>
          </Pressable>
          {availability !== 'off' && (
            <Text style={[styles.privacyLine, { color: colors.muted }]}>{aiPromptsLine({ publicMesh: status?.local?.settings?.publicUse === true, tablet })}</Text>
          )}
        </ScrollView>
        {aiOn && chatList}
        {aiOn && agentSheets}
      </View>
    )
  }

  // An edited question may be its files alone, as it was.
  const canSend = (composer.trim() !== '' || (editing ? (filesRef.current.get(editing.id) || []).length > 0 : attachments.length > 0)) && models.length > 0 && !answering
  // With nothing typed, the button beside the box opens voice mode.
  const offerVoice = !editing && composer.trim() === '' && attachments.length === 0 && !answering
  // Full screen by the box once its words fill it, and while a message is edited.
  const offerFullScreen = tallWords.tall || editing !== null
  const placeholder = incognito
    ? (webSearch ? t('Search or chat, incognito') : t('Message, incognito'))
    : (webSearch ? t('Search or chat') : t('Message'))
  // Words typed in the box, small or full screen. What the keyboard puts
  // back just after a send is not kept.
  const typeInBox = (text: string) => {
    if (text !== '' && Date.now() - sentAtRef.current < SENT_ECHO_MS) {
      composerRef.current?.clear()
      return
    }
    setComposer(text)
  }
  const modelTitle = selectedModel ? aiModelLabel(selectedModel) : t('Automatic')
  const modelPlace = selectedModel ? describeAIModelDevices(selectedModel, { tablet }) : models.length > 0 ? t('Picks a model for each question') : ''
  const notice = notReady ? describeNotice(availability, status) : ''
  const empty = messages.length === 0
  const publicMesh = status?.local?.settings?.publicUse === true
  // The answer voice mode waits for, for its note that local models take
  // longer, by the same rule as here.
  const voiceAnswer = voiceVisible && voiceTapRef.current ? messages.find((message) => message.id === voiceTapRef.current?.answerId) : undefined
  const voiceSlow = voiceAnswer ? isSlowAnswer(voiceAnswer as ChatMessage, askedAtRef.current.get(voiceAnswer.id), clock) : false
  // And what it does meanwhile, in the same words as here: a picture says how far it is.
  const voicePictureStep = voiceAnswer?.status === 'waiting' ? (voiceAnswer as ChatMessage).pictureStep : null
  const voiceTask = voicePictureStep ? describePictureStep(voicePictureStep) : voiceAnswer ? describeAIVoiceStatus(voiceAnswer) : ''
  // The sources of the answer it shows, until the next question: its [n]
  // open them there too.
  const voiceShown = voiceVisible && voiceAskedRef.current ? messages.find((message) => message.id === voiceAskedRef.current?.answerId) : undefined
  const voiceSources = answerSources(voiceShown?.search)

  return (
    <View ref={screenTargetRef} collapsable={false} style={[styles.screen, { backgroundColor: colors.background }]}>
      <View ref={headerTargetRef} collapsable={false} style={[styles.header, { borderBottomColor: colors.border }, typingSideways ? styles.aside : null]}>
        {pastChats}
        <Pressable
          ref={modelTargetRef}
          accessibilityHint={t('Choose a model')}
          accessibilityLabel={modelTitle}
          accessibilityRole='button'
          disabled={models.length === 0}
          style={({ pressed }) => [styles.modelButton, pressed ? styles.pressed : null]}
          onPress={() => setPickerVisible(true)}
        >
          <View style={styles.modelCopy}>
            <Text numberOfLines={1} style={[styles.modelName, { color: colors.text }]}>
              {modelTitle}
            </Text>
            {/* Two lines when one is too short: beside the ghost of a new
                chat, in a longer language or with large text, the line was
                cut off. */}
            {(incognito || modelPlace !== '') && (
              <Text numberOfLines={2} style={[styles.modelWhere, { color: colors.muted }]}>
                {incognito ? t('Incognito chat') : modelPlace}
              </Text>
            )}
          </View>
          {models.length > 0 && (
            <ChevronRightIcon width={14} height={14} color={colors.muted} style={styles.chevronDown} />
          )}
        </Pressable>
        {/* In a new, empty chat, and all through a ghost chat, so it is
            clear the chat is not kept, as on the desktop. */}
        {(empty || incognito) && (
          <Pressable
            accessibilityLabel={incognito ? t('Leave incognito') : t('Incognito chat')}
            accessibilityRole='switch'
            accessibilityState={{ checked: incognito }}
            hitSlop={6}
            style={({ pressed }) => [styles.headerAction, incognito ? { backgroundColor: colors.accentSoft } : null, pressed ? styles.pressed : null]}
            onPress={toggleIncognito}
          >
            <GhostIcon width={21} height={21} color={incognito ? colors.accent : colors.muted} />
          </Pressable>
        )}
        <Pressable
          accessibilityLabel={t('New chat')}
          accessibilityRole='button'
          disabled={empty}
          hitSlop={6}
          style={[styles.headerAction, empty ? styles.disabled : null]}
          onPress={startNewChat}
        >
          <NewChatIcon width={20} height={20} color={colors.accent} />
        </Pressable>
        <Pressable
          ref={settingsTargetRef}
          accessibilityLabel={t('Local AI settings')}
          accessibilityRole='button'
          hitSlop={6}
          style={({ pressed }) => [styles.headerAction, pressed ? styles.pressed : null]}
          onPress={onOpenSettings}
        >
          <GearIcon width={20} height={20} color={colors.muted} />
        </Pressable>
      </View>

      {empty
        ? (
          <ScrollView contentContainerStyle={[styles.welcome, typingSideways ? styles.aside : null]} keyboardShouldPersistTaps='handled'>
            {incognito
              ? <GhostIcon width={52} height={52} color={colors.accent} />
              : <AIChatLogo width={60} height={60} />}
            <Text ref={startTargetRef} style={[styles.startTitle, { color: colors.text }]}>{aiStartTitle({ incognito, web: webSearch })}</Text>
            <View style={styles.startGrid}>
              {suggestions.map((suggestion: { title: string, prompt: string, ask: boolean }) => (
                <Pressable
                  key={suggestion.prompt}
                  accessibilityHint={suggestion.prompt}
                  accessibilityRole='button'
                  disabled={models.length === 0 || answering}
                  style={({ pressed }) => [styles.startCard, { backgroundColor: colors.surface, borderColor: colors.border }, pressed ? styles.pressed : null]}
                  onPress={() => { sendQuestion(suggestion.prompt, webSearch, [], { askFirst: suggestion.ask }) }}
                >
                  {/* Two lines for a longer language or large text: one line cut the title off. */}
                  <Text numberOfLines={2} style={[styles.startCardTitle, { color: colors.text }]}>{suggestion.title}</Text>
                  <Text numberOfLines={2} style={[styles.startCardPrompt, { color: colors.muted }]}>{suggestion.prompt}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.privacyLine, { color: colors.muted }]}>
              {aiTrustLine({ incognito, web: webSearch, publicMesh })}
            </Text>
          </ScrollView>
          )
        : (
          <View style={styles.listWrap}>
          <FlatList
            ref={listRef}
            contentContainerStyle={styles.messageList}
            data={messages}
            extraData={{ devices, openThinking, icons, lastId: lastMessage?.id, clock, answering, editing }}
            // Oldest first, read from the end: it follows an answer as it
            // comes only while it is at its end. Upside down it could not
            // hold still while the answer under it grew.
            initialNumToRender={Math.min(Math.max(messages.length, 10), 60)}
            keyboardDismissMode='interactive'
            keyboardShouldPersistTaps='handled'
            keyExtractor={(item) => item.id}
            windowSize={41}
            {...list.props}
            renderItem={({ item }) => item.role === 'user'
              ? (
                <View style={[styles.messageRow, styles.messageRowSelf]}>
                  {((item as ChatMessage).files || []).length > 0 && (
                    <View style={styles.sentFiles}>
                      {((item as ChatMessage).files || []).map((file, index) => (
                        <FilePreview
                          key={`${file.name}-${index}`}
                          colors={colors}
                          file={file}
                          large
                          onOpen={(opened) => setOpenedFile({ ...opened, file: { ...file, read: filesRef.current.get(item.id)?.[index] } })}
                        />
                      ))}
                    </View>
                  )}
                  {item.content !== '' && (
                    <View style={[styles.bubble, { backgroundColor: colors.selfBubble }]}>
                      <QuestionText id={item.id} text={item.content} colors={colors} />
                    </View>
                  )}
                  {item.content !== '' && (
                    <MessageActions
                      busy={answering}
                      colors={colors}
                      text={item.content}
                      version={questionVersion(item)}
                      onVersion={editing ? undefined : (step) => rowActionsRef.current.pickVersion(item.id, step)}
                      onEdit={() => rowActionsRef.current.startEdit(item.id)}
                    />
                  )}
                </View>
                )
              : (
                <AnswerBubble
                  busy={answering || editing !== null}
                  canAsk={!notReady}
                  colors={colors}
                  icons={icons}
                  isLast={item.id === lastMessage?.id}
                  message={item as ChatMessage}
                  slow={isSlowAnswer(item as ChatMessage, askedAtRef.current.get(item.id), clock)}
                  moved={describeAIRecovery(item.recovered, devices)}
                  split={describeAISplit((item as ChatMessage).split)}
                  thinkingOpen={openThinking.has(item.id)}
                  where={describeAIAnswerLine(item.model, item.route, devices, { tablet })}
                  onOpenPicture={setOpenedFile}
                  onOpenSettings={() => rowActionsRef.current.onOpenSettings()}
                  onOpenUrl={openUrlFromRow}
                  onPublishSite={(title) => rowActionsRef.current.publishSite(item.id, title)}
                  onReport={() => rowActionsRef.current.report(item.id)}
                  onRetry={() => rowActionsRef.current.retry(item.id)}
                  onToggleThinking={() => rowActionsRef.current.toggleThinking(item.id)}
                />
                )}
          />
          {away && <ToLatest colors={colors} onPress={list.toEnd} />}
          </View>
          )}

      {notice !== '' && (
        <Pressable
          accessibilityRole='button'
          style={[styles.notice, { backgroundColor: colors.surface, borderTopColor: colors.border }]}
          onPress={availability === 'error' ? tryAgain : onOpenSettings}
        >
          <Text style={[styles.noticeText, { color: colors.muted }]}>{notice}</Text>
          <Text style={[styles.noticeAction, { color: colors.accent }]}>
            {availability === 'error' ? t('Try again') : t('Local AI settings')}
          </Text>
        </Pressable>
      )}

      {/* Files in the box wait for the next message, not for an edit. On a
          phone held sideways their note goes beside them, so the chat keeps
          its room. */}
      {((attachments.length > 0 && !editing) || fileNote !== '') && (
        <View style={filesBeside ? [styles.filesBeside, { borderTopColor: colors.border }] : null}>
          {attachments.length > 0 && !editing && (
            <ScrollView horizontal contentContainerStyle={styles.chips} keyboardShouldPersistTaps='handled' showsHorizontalScrollIndicator={false} style={[styles.chipsRow, filesBeside ? styles.chipsBeside : { borderTopColor: colors.border }]}>
              {attachments.map((file) => (
                <FilePreview key={file.id} colors={colors} file={shownAttachment(file)} onOpen={setOpenedFile} onRemove={() => removeAttachment(file.id)} />
              ))}
            </ScrollView>
          )}
          {fileNote !== '' && (
            <Text style={[styles.fileNote, filesBeside ? styles.fileNoteBeside : { borderTopColor: colors.border }, { color: colors.muted }]}>{fileNote}</Text>
          )}
        </View>
      )}

      {editing && <EditingBar colors={colors} text={messages.find((message) => message.id === editing.id)?.content || ''} onCancel={endEdit} />}

      <View ref={composerTargetRef} collapsable={false} style={[styles.composer, { borderTopColor: colors.border }]}>
        <Pressable
          ref={webTargetRef}
          accessibilityLabel={t('Search the web')}
          accessibilityRole='switch'
          accessibilityState={{ checked: webSearch }}
          hitSlop={4}
          style={({ pressed }) => [
            styles.webButton,
            webSearch
              ? { backgroundColor: colors.accentSoft, borderColor: colors.accent }
              : { backgroundColor: 'transparent', borderColor: colors.border },
            pressed ? styles.pressed : null
          ]}
          onPress={() => setWeb(!webSearch)}
        >
          <GlobeIcon width={20} height={20} color={webSearch ? colors.accent : colors.muted} />
        </Pressable>
        <Pressable
          accessibilityLabel={t('Attach')}
          accessibilityRole='button'
          disabled={answering || editing !== null || attachments.length >= MAX_ATTACHMENTS}
          hitSlop={4}
          style={({ pressed }) => [styles.webButton, { borderColor: colors.border }, answering || editing ? styles.disabled : null, pressed ? styles.pressed : null]}
          onPress={() => setAttachVisible(true)}
        >
          <PaperclipIcon width={19} height={19} color={colors.muted} />
        </Pressable>
        <View style={styles.composerBox}>
          <TextInput
            key={editing ? `edit-${editing.id}` : 'message'}
            ref={composerRef}
            accessibilityLabel={t('Message')}
            autoFocus={editing !== null}
            // A message box, never a login: Android otherwise offers saved
            // passwords over the keyboard.
            autoComplete='off'
            importantForAutofill='no'
            maxLength={AI_MAX_PROMPT_CHARS}
            multiline
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            style={[styles.composerInput, offerFullScreen ? styles.composerInputRoomy : null, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]}
            textContentType='none'
            value={composer}
            onChangeText={typeInBox}
            onContentSizeChange={tallWords.onContentSizeChange}
          />
          {offerFullScreen && <FullScreenButton colors={colors} onPress={() => setFullScreen(true)} />}
        </View>
        {answering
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
          : offerVoice
            ? (
              <Pressable
                ref={voiceTargetRef}
                accessibilityLabel={t('Talk with AI Chat')}
                accessibilityRole='button'
                accessibilityState={{ disabled: models.length === 0 }}
                disabled={models.length === 0}
                style={({ pressed }) => [styles.sendButton, { backgroundColor: colors.accent }, models.length === 0 ? styles.disabled : null, pressed ? styles.pressed : null]}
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
              style={({ pressed }) => [
                styles.sendButton,
                { backgroundColor: colors.accent },
                canSend ? null : styles.disabled,
                pressed ? styles.pressed : null
              ]}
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
        maxLength={AI_MAX_PROMPT_CHARS}
        editing={editing ? messages.find((message) => message.id === editing.id)?.content || '' : null}
        canSend={canSend}
        onChangeText={typeInBox}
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

      <FileView
        colors={colors}
        opened={openedFile}
        onClose={() => {
          focusBack(openedFile?.from)
          setOpenedFile(null)
        }}
      />

      {/* Where files come from, laid out as the models sheet. */}
      <Modal
        supportedOrientations={MODAL_ORIENTATIONS}
        animationType='fade'
        onDismiss={afterAttachMenu}
        onRequestClose={() => setAttachVisible(false)}
        statusBarTranslucent
        transparent
        visible={attachVisible}
      >
        <View accessibilityViewIsModal style={styles.sheetRoot}>
          <Pressable
            accessibilityLabel={t('Close')}
            accessibilityRole='button'
            style={styles.sheetBackdrop}
            onPress={() => setAttachVisible(false)}
          />
          <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.sheet, { backgroundColor: colors.surface }]}>
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: colors.text }]}>{t('Attach')}</Text>
              <Pressable accessibilityRole='button' hitSlop={10} onPress={() => setAttachVisible(false)}>
                <Text style={[styles.sheetClose, { color: colors.muted }]}>{t('Close')}</Text>
              </Pressable>
            </View>
            <Pressable accessibilityRole='button' style={({ pressed }) => [styles.modelRow, pressed ? styles.pressed : null]} onPress={() => chooseAttach('photos')}>
              <ImageIcon width={20} height={20} color={colors.accent} />
              <View style={styles.modelRowCopy}>
                <Text style={[styles.modelRowName, { color: colors.text }]}>{t('Photos')}</Text>
                <Text style={[styles.modelRowDetail, { color: colors.muted }]}>{t('For models that read pictures')}</Text>
              </View>
            </Pressable>
            <Pressable accessibilityRole='button' style={({ pressed }) => [styles.modelRow, pressed ? styles.pressed : null]} onPress={() => chooseAttach('files')}>
              <FileTextIcon width={20} height={20} color={colors.accent} />
              <View style={styles.modelRowCopy}>
                <Text style={[styles.modelRowName, { color: colors.text }]}>{t('Files')}</Text>
                <Text style={[styles.modelRowDetail, { color: colors.muted }]}>{t('Text, code, PDFs and pictures')}</Text>
              </View>
            </Pressable>
            <Text style={[styles.privacyLine, styles.attachPrivacy, { color: colors.muted }]}>{t('Files go only to the model this chat uses.')}</Text>
          </SafeAreaView>
        </View>
      </Modal>

      <VoiceMode
        visible={voiceVisible}
        isDark={isDark}
        call={call}
        ask={voiceAsk}
        stopAnswer={stop}
        whenIdle={whenIdle}
        slow={voiceSlow}
        task={voiceTask}
        sources={voiceSources}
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

      {/* Laid out as PeerChat's action sheets. */}
      <Modal
        supportedOrientations={MODAL_ORIENTATIONS}
        animationType='fade'
        onRequestClose={closePicker}
        statusBarTranslucent
        transparent
        visible={pickerVisible}
      >
        <View accessibilityViewIsModal style={styles.sheetRoot}>
          <Pressable
            accessibilityLabel={t('Close')}
            accessibilityRole='button'
            style={styles.sheetBackdrop}
            onPress={closePicker}
          />
          <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.sheet, { backgroundColor: colors.surface }]}>
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: colors.text }]}>{t('Models')}</Text>
              <Pressable accessibilityRole='button' hitSlop={10} onPress={closePicker}>
                <Text style={[styles.sheetClose, { color: colors.muted }]}>{t('Close')}</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.sheetList} keyboardShouldPersistTaps='handled'>
              <Pressable
                accessibilityRole='radio'
                accessibilityState={{ selected: selectedModelId === AI_AUTOMATIC }}
                style={({ pressed }) => [
                  styles.modelRow,
                  selectedModelId === AI_AUTOMATIC ? { backgroundColor: colors.accentSoft } : null,
                  pressed ? styles.pressed : null
                ]}
                onPress={() => chooseModel(AI_AUTOMATIC)}
              >
                <View style={styles.modelRowCopy}>
                  <Text numberOfLines={1} style={[styles.modelRowName, { color: colors.text }]}>{t('Automatic')}</Text>
                  <Text numberOfLines={1} style={[styles.modelRowDetail, { color: colors.muted }]}>{t('Picks a model for each question')}</Text>
                </View>
                {selectedModelId === AI_AUTOMATIC && <CheckIcon width={20} height={20} color={colors.accent} />}
              </Pressable>
              {models.map((model) => {
                const selected = model.id === selectedModelId
                const detail = [describeAIModelDevices(model, { tablet }), formatAIModelSize(model.bytes)].filter(Boolean).join(' · ')
                return (
                  <Pressable
                    key={model.id}
                    accessibilityRole='radio'
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      styles.modelRow,
                      selected ? { backgroundColor: colors.accentSoft } : null,
                      pressed ? styles.pressed : null
                    ]}
                    onPress={() => chooseModel(model.id)}
                  >
                    <View style={styles.modelRowCopy}>
                      <Text numberOfLines={1} style={[styles.modelRowName, { color: colors.text }]}>{aiModelLabel(model)}</Text>
                      {detail !== '' && (
                        <Text numberOfLines={1} style={[styles.modelRowDetail, { color: colors.muted }]}>{detail}</Text>
                      )}
                    </View>
                    {selected && <CheckIcon width={20} height={20} color={colors.accent} />}
                  </Pressable>
                )
              })}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>

      {chatList}
      {agentSheets}
    </View>
  )
}

// When a past chat was last added to, in the phone's own words.
function formatChatTime (ms: number) {
  if (!(ms > 0)) return ''
  try {
    return new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return new Date(ms).toLocaleString()
  }
}

type ChatColors = AIChatColors

// An answer with no web search has no sources: the same empty list every
// time, so its Markdown is not drawn again for a new one.
const NO_SOURCES: NonNullable<ChatMessage['search']>['sources'] = []
const NO_LINKS: AISiteLink[] = []

// A web answer's sources, once its pages are read: cards in the chat, and
// what its [n] open, in the chat and in voice mode.
function answerSources (search: ChatMessage['search'] | undefined) {
  return search && (search.step === 'reading' || search.step === 'answering' || search.step === 'done') ? search.sources : NO_SOURCES
}

// Drawn again only when what it shows changed (sameAIAnswerRow): a word
// arriving in the last answer does not draw the answers above it again.
const AnswerBubble = memo(function AnswerBubble ({
  busy,
  canAsk,
  colors,
  icons,
  isLast,
  message,
  moved,
  slow,
  split,
  thinkingOpen,
  where,
  onOpenPicture,
  onOpenSettings,
  onOpenUrl,
  onPublishSite,
  onReport,
  onRetry,
  onToggleThinking
}: {
  // An answer is on its way, or a question is edited: Try again waits.
  busy: boolean
  // A model can answer now. Try again shows only then: with none, it did
  // nothing. The bar under the chat says why while it is hidden
  // (describeNotice).
  canAsk: boolean
  colors: ChatColors
  icons: ReadonlyMap<string, string | null>
  isLast: boolean
  message: ChatMessage
  // Where it went on when the device running it stopped, or ''.
  moved: string
  // No words yet for a while: a note says why it can take longer.
  slow: boolean
  // A split answer: the layers each device ran, or ''.
  split: string
  thinkingOpen: boolean
  // The model that answered and where it ran, once the mesh says.
  where: string
  // The picture it made, bigger over the chat (AIFiles.tsx).
  onOpenPicture: (opened: OpenedFile) => void
  onOpenSettings: () => void
  onOpenUrl: (url: string) => void
  onPublishSite: (title: string) => Promise<string>
  onReport: () => void
  onRetry: () => void
  onToggleThinking: () => void
}) {
  // A new language draws it again, though nothing it shows changed.
  useT()
  // Still thinking: nothing to read yet but the reasoning, which stays
  // folded away unless asked for.
  const thinking = message.reasoning !== '' && message.content === '' && message.status === 'streaming'
  const search = message.search
  const searchNote = describeAISearchNote(search)
  const sources = answerSources(search)
  // Still coming, or cut off before its end (stopped, the device went
  // away, it hit the length limit or kept repeating itself): what the model
  // opened and never closed is closed for it, so a cut answer shows no "**"
  // either.
  const cut = message.finish === 'length' || message.finish === 'repeat'
  const streaming = message.status !== 'done' || cut
  const pictureStep = message.pictureStep && message.status === 'waiting' ? message.pictureStep : null
  const picture = message.picture || null
  const pictureRef = useRef<View>(null)
  const [saveNote, setSaveNote] = useState('')
  const markdownColors = useMemo(() => ({ text: colors.text, muted: colors.muted, accent: colors.accent, accentSoft: colors.accentSoft, border: colors.border, code: colors.code }), [colors])
  // A site in a finished answer shows under it (site.mjs).
  const site = useMemo(() => message.status === 'done' && !cut ? siteOf(message.content) : null, [message.status, cut, message.content])

  return (
    <View style={styles.messageRow}>
      {where !== '' && <Text style={[styles.where, { color: colors.muted }]}>{where}</Text>}
      {/* As wide as it may be: Markdown's lists, sources and maps would
          otherwise be measured at one width and drawn at another, and run
          out of the bubble. A short wait stays small, and a longer one
          grows to fit its status line. */}
      <View style={[styles.bubble, styles.answerBubble, message.content !== '' || search || message.map || picture || pictureStep ? styles.answerBubbleWide : message.status === 'waiting' ? styles.answerBubbleWaiting : null, { backgroundColor: colors.peerBubble }]}>
        {/* A chat opened again whose picture's copy is no longer kept (the
            oldest go when they no longer fit): what it showed. */}
        {picture && !picture.uri && (
          <View style={styles.picture}>
            {picture.prompt !== '' && <Text style={[styles.note, { color: colors.text }]}>{picture.prompt}</Text>}
            <Text style={[styles.note, { color: colors.muted }]}>{t('Only its name is kept with the chat.')}</Text>
          </View>
        )}
        {picture && picture.uri !== '' && (
          <View style={styles.picture}>
            {/* Tapped, it opens over the chat to pinch to zoom, with Save,
                as on the desktop. */}
            <Pressable
              ref={pictureRef}
              accessibilityLabel={t('Open {name}', { name: picture.prompt || t('Picture') })}
              accessibilityRole='button'
              onPress={() => onOpenPicture({ file: madePictureFile(picture), from: pictureRef, save: async () => (await savePicture(picture))?.message || '' })}
              style={({ pressed }) => (pressed ? styles.pressed : null)}
            >
              <Image
                accessibilityIgnoresInvertColors
                resizeMode='contain'
                source={{ uri: picture.uri }}
                style={[styles.pictureImage, { aspectRatio: picture.width > 0 && picture.height > 0 ? picture.width / picture.height : 1 }]}
              />
            </Pressable>
            <View style={styles.pictureBar}>
              <Text numberOfLines={1} style={[styles.note, styles.pictureCaption, { color: colors.muted }]}>
                {picture.ms > 0 ? `${Math.max(1, Math.round(picture.ms / 1000))} s` : ''}
              </Text>
              <Pressable
                accessibilityRole='button'
                hitSlop={8}
                onPress={() => {
                  void savePicture(picture).then((saved) => setSaveNote(saved?.message || '')).catch((error) => setSaveNote(error instanceof Error ? error.message : ''))
                }}
              >
                <Text style={[styles.retry, { color: colors.accent }]}>{t('Save')}</Text>
              </Pressable>
            </View>
            {saveNote !== '' && <Text style={[styles.note, { color: colors.muted }]}>{saveNote}</Text>}
          </View>
        )}
        {pictureStep && (
          <View style={styles.pictureProgress}>
            <View style={styles.waitingRow}>
              <ActivityIndicator size='small' color={colors.muted} />
              <Text style={[styles.note, styles.waitingText, { color: colors.muted }]}>{describePictureStep(pictureStep)}</Text>
            </View>
            <View accessibilityElementsHidden importantForAccessibility='no-hide-descendants' style={[styles.progressTrack, { backgroundColor: colors.border }]}>
              <View style={[styles.progressFill, { backgroundColor: colors.accent, width: `${Math.round(pictureShare(pictureStep) * 100)}%` }]} />
            </View>
          </View>
        )}
        {sources.length > 0 && (
          <SourceCards colors={colors} icons={icons} sources={sources} onOpenUrl={onOpenUrl} />
        )}
        {message.map && <MapCard colors={colors} map={message.map} onOpenUrl={onOpenUrl} />}
        {message.reasoning !== '' && (
          <Pressable
            accessibilityRole='button'
            accessibilityState={{ expanded: thinkingOpen }}
            hitSlop={6}
            style={styles.thinkingToggle}
            onPress={onToggleThinking}
          >
            {thinking
              ? <ActivityIndicator size='small' color={colors.muted} />
              : (
                <ChevronRightIcon
                  width={12}
                  height={12}
                  color={colors.muted}
                  style={thinkingOpen ? styles.chevronDown : null}
                />
                )}
            <Text numberOfLines={1} style={[styles.thinkingLabel, { color: colors.muted }]}>
              {thinking ? aiThinkingLabel(message.step?.topic, { live: true }) : thinkingOpen ? t('Hide thinking') : t('Show thinking')}
            </Text>
          </Pressable>
        )}
        {message.reasoning !== '' && thinkingOpen && (
          <Text selectable style={[styles.reasoningText, { borderLeftColor: colors.border, color: colors.muted }]}>
            {message.reasoning}
          </Text>
        )}
        {message.content !== '' && (
          <AIMarkdown
            colors={markdownColors}
            sources={sources}
            streaming={streaming}
            text={message.content}
            onOpenUrl={onOpenUrl}
          />
        )}
        {message.generate && (
          <Pressable accessibilityRole='button' hitSlop={8} onPress={onOpenSettings}>
            <Text style={[styles.retry, { color: colors.accent }]}>{t('Local AI settings')}</Text>
          </Pressable>
        )}
        {searchNote !== '' && message.status !== 'waiting' && (
          <Text style={[styles.note, { color: colors.muted }]}>{searchNote}</Text>
        )}
        {Array.isArray(message.unread) && message.unread.length > 0 && message.status !== 'waiting' && (
          <Text style={[styles.note, { color: colors.muted }]}>{describeAIUnreadLinks(message.unread)}</Text>
        )}
        {moved !== '' && (
          <Text style={[styles.note, { color: colors.muted }]}>{moved}</Text>
        )}
        {split !== '' && message.status !== 'waiting' && (
          <Text style={[styles.note, { color: colors.muted }]}>{split}</Text>
        )}
        {Array.isArray(message.memoryFrom) && message.memoryFrom.length > 0 && message.status !== 'waiting' && (
          <Text style={[styles.note, { color: colors.muted }]}>{t('From what {device} remembers', { device: message.memoryFrom.join(t(', ')) })}</Text>
        )}
        {message.status === 'waiting' && !pictureStep && (
          <View style={styles.waitingRow}>
            <ActivityIndicator size='small' color={colors.muted} />
            {/* What it does now: a wait on a device, the web search, or
                its own step (ai-chat.mjs describeAIStatus). */}
            <Text numberOfLines={1} style={[styles.note, styles.waitingText, { color: colors.muted }]}>{describeAIStatus(message)}</Text>
          </View>
        )}
        {message.status === 'streaming' && message.waiting?.reason === 'silent' && (
          // The device writing it went quiet: what it wrote stays, and
          // this says the mesh is still trying (ai-state.mjs describeAIWait).
          <Text style={[styles.note, { color: colors.muted }]}>{describeAIWait(message.waiting)}</Text>
        )}
        {slow && !pictureStep && (
          <Text style={[styles.note, styles.slowNote, { color: colors.muted }]}>
            {t('Local models run on your devices, so this can take a little longer. Thanks for waiting.')}
          </Text>
        )}
        {message.status === 'stopped' && (
          // What was written stays. Quietly marked, never an error, with
          // the way to ask again while it is the last one and a model can
          // answer.
          <View style={styles.stoppedRow}>
            <Text style={[styles.note, { color: colors.muted }]}>{t('Stopped')}</Text>
            {isLast && canAsk && (
              <Pressable accessibilityRole='button' hitSlop={8} onPress={onRetry}>
                <Text style={[styles.retry, styles.stoppedRetry, { color: colors.accent }]}>{t('Try again')}</Text>
              </Pressable>
            )}
          </View>
        )}
        {message.status === 'done' && message.finish === 'length' && (
          // The most one answer may be, counting the thinking too.
          <Text style={[styles.note, { color: colors.muted }]}>{t('This answer hit the length limit.')}</Text>
        )}
        {message.status === 'done' && message.finish === 'repeat' && (
          // Stopped for writing the same thing over and over: what came
          // before stays, and with no words to ask again under, the way to.
          <View style={styles.stoppedRow}>
            <Text style={[styles.note, { color: colors.muted }]}>{t('Stopped: the model kept repeating itself.')}</Text>
            {message.content === '' && isLast && canAsk && (
              <Pressable accessibilityRole='button' hitSlop={8} onPress={onRetry}>
                <Text style={[styles.retry, styles.stoppedRetry, { color: colors.accent }]}>{t('Try again')}</Text>
              </Pressable>
            )}
          </View>
        )}
        {message.status === 'error' && (
          <View style={styles.errorBlock}>
            <Text style={[styles.note, { color: colors.danger }]}>{describeAIError(message.error, message.reason, message)}</Text>
            {isLast && canAsk && (
              <Pressable accessibilityRole='button' hitSlop={8} onPress={onRetry}>
                <Text style={[styles.retry, { color: colors.accent }]}>{t('Try again')}</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
      {/* A site in it, under the answer and above what the answer has under it. */}
      {site && <AISiteCard colors={colors} links={(message.site?.links || NO_LINKS) as AISiteLink[]} site={site} onOpenUrl={onOpenUrl} onPublish={onPublishSite} />}
      {/* Under a picture, with no words to copy or ask again, Report alone. */}
      {message.status === 'done' && (message.content !== '' || picture) && <MessageActions busy={busy || !canAsk} colors={colors} text={message.content} onReport={onReport} onRetry={message.content !== '' ? onRetry : undefined} />}
    </View>
  )
}, sameAIAnswerRow)

// A picture AI Chat made, as the picture view shows it: named for what it
// was asked for, with the model and how long it took under it, as on the
// desktop (media.js pictureCaption).
function madePictureFile (picture: MadePicture): ShownFile {
  return {
    name: picture.prompt || t('Picture'),
    kind: 'image',
    meta: [picture.model, picture.ms > 0 ? `${Math.max(1, Math.round(picture.ms / 1000))} s` : ''].filter(Boolean).join(' · '),
    read: { id: '', name: picture.prompt, kind: 'image', dataUrl: picture.uri, width: picture.width, height: picture.height }
  }
}

// How far a picture is: "Generating… step 3 of 8 · Studio".
function describePictureStep (step: PictureStep) {
  let text = t('Generating…')
  if (step.waiting) text = t('Waiting for a device that makes pictures…')
  else if (step.phase === 'load') text = t('Generating… loading the model')
  else if (step.phase === 'steps' && step.steps) text = t('Generating… step {step} of {steps}', { step: Math.min(step.step || 0, step.steps), steps: step.steps })
  else if (step.phase === 'decode' || step.phase === 'save' || step.phase === 'done') text = t('Generating… finishing')
  // The phone's own picture check, before it shows.
  else if (step.phase === 'check') return t('Checking the picture…')
  return step.device ? `${text} · ${step.device}` : text
}

// Why files were not attached, the first one named.
function describeFileProblems (problems: AttachmentProblem[]) {
  const first = problems[0]
  if (!first) return ''
  const name = first.name
  switch (first.reason) {
    case 'too-big': return t('{name} is too big to attach.', { name })
    case 'empty': return t('{name} is empty.', { name })
    case 'unsupported': return t('AI Chat can\'t read {name}. It reads pictures, text, code and PDFs.', { name })
    case 'pdf-unsupported': return isTablet() ? t('This device can\'t read the text of {name}.', { name }) : t('This phone can\'t read the text of {name}.', { name })
    case 'pdf-locked': return t('{name} is locked with a password.', { name })
    case 'too-many': return t('Up to {count} files go with one question.', { count: MAX_ATTACHMENTS })
    default: return t('{name} could not be read.', { name })
  }
}

// Where to get a model: on an iPad or an Android tablet, this device.
function describeDownloadHere () {
  return isTablet()
    ? t('Download a model to this device in Settings, or add one in PeerSky Desktop under Settings > AI / LLMs.')
    : t('Download a model to this phone in Settings, or add one in PeerSky Desktop under Settings > AI / LLMs.')
}

// What the screen says before there is anything to chat with.
function describeEmptyState (availability: AIAvailability, status: AIStatus | null, picks = false) {
  // Models to download are listed right under: the text only says so.
  if (picks && (availability === 'no-mesh' || availability === 'no-models')) {
    return { title: t('No models yet'), body: t('Download one here, or create or join a mesh in Settings.') }
  }
  switch (availability) {
    case 'off':
      return { title: t('AI is off'), body: t('Turn it on in Settings, then download a model, or create or join a mesh.') }
    case 'no-mesh':
      return { title: t('No models yet'), body: describeDownloadHere() }
    case 'waiting':
      return { title: t('No other device is online'), body: t('Open PeerSky on your other devices with AI turned on, or add one under Settings > Local AI.') }
    case 'not-lending':
      return {
        title: t('No device is lending its models'),
        body: t('Open PeerSky on the device with the model, and turn on lending in its AI settings. Some devices lend only while they charge.')
      }
    case 'never-used':
      return { title: describeAINeverUsed(status), body: '' }
    case 'no-models':
      return { title: t('No models yet'), body: describeDownloadHere() }
    default: {
      const reason = describeAIError(status?.code)
      return { title: t('Something went wrong'), body: reason === t('Something went wrong') ? '' : reason }
    }
  }
}

// The same, as one line above the composer, once a chat has started.
function describeNotice (availability: AIAvailability, status: AIStatus | null) {
  switch (availability) {
    case 'off':
      return t('Turn on AI in Settings first.')
    case 'no-mesh':
      return t('No models yet')
    case 'waiting':
      return t('No other device is online')
    case 'not-lending':
      return t('No device is lending its models')
    case 'never-used':
      return describeAINeverUsed(status)
    case 'no-models':
      return t('No models yet')
    default:
      return describeAIError(status?.code)
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  centered: { alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.45 },
  // Room above and under the model's name and the line under it, which
  // wraps to two lines in a longer language or with large text.
  header: { alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 2, minHeight: 58, paddingHorizontal: 6, paddingVertical: 6 },
  // What steps aside while typing on a phone held sideways (usePhoneSideways).
  aside: { display: 'none' },
  modelButton: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 8, minHeight: 44, paddingHorizontal: 6 },
  modelCopy: { flexShrink: 1, gap: 2 },
  modelName: { fontSize: 16, fontWeight: '800' },
  modelWhere: { fontSize: 12, fontWeight: '600', lineHeight: 16 },
  chevronDown: { transform: [{ rotate: '90deg' }] },
  headerAction: { alignItems: 'center', borderRadius: 22, justifyContent: 'center', minHeight: 44, minWidth: 44 },
  emptyContent: { alignItems: 'center', flexGrow: 1, gap: 12, justifyContent: 'center', paddingHorizontal: 28, paddingVertical: 32 },
  emptyTitle: { fontSize: 20, fontWeight: '800', textAlign: 'center' },
  emptyBody: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  emptyButton: { alignItems: 'center', borderRadius: 12, justifyContent: 'center', marginTop: 8, minHeight: 48, paddingHorizontal: 22 },
  emptyButtonText: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  privacyLine: { fontSize: 12, lineHeight: 17, marginTop: 4, maxWidth: 420, textAlign: 'center' },
  welcome: { alignItems: 'center', flexGrow: 1, gap: 14, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 24 },
  startTitle: { fontSize: 21, fontWeight: '800', textAlign: 'center' },
  startGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center', maxWidth: 560, width: '100%' },
  startCard: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, flexBasis: '47%', flexGrow: 1, gap: 4, minHeight: 84, paddingHorizontal: 12, paddingVertical: 11 },
  startCardTitle: { fontSize: 14, fontWeight: '700' },
  startCardPrompt: { fontSize: 12.5, lineHeight: 17 },
  listWrap: { flex: 1 },
  // A short chat sits at the end, by the message box.
  messageList: { flexGrow: 1, justifyContent: 'flex-end', padding: 14, paddingBottom: 8 },
  messageRow: { alignItems: 'flex-start', marginBottom: 12 },
  messageRowSelf: { alignItems: 'flex-end' },
  bubble: { borderRadius: 15, maxWidth: '86%', paddingHorizontal: 12, paddingVertical: 9 },
  answerBubble: { gap: 8, minWidth: 120 },
  answerBubbleWide: { width: '92%', maxWidth: '92%' },
  answerBubbleWaiting: { maxWidth: '92%' },
  // The room under a text of a chat row, so its last line is never lost
  // (text-room.mjs): the thinking and the notes, as the answer's own blocks
  // and the question (MessageActions.tsx) have it.
  where: { fontSize: 11, fontWeight: '700', marginBottom: 4, marginHorizontal: 4 },
  thinkingToggle: { alignItems: 'center', flexDirection: 'row', gap: 6, minHeight: 24 },
  thinkingLabel: { flexShrink: 1, fontSize: 13, fontWeight: '700' },
  reasoningText: { borderLeftWidth: 2, fontSize: 13, lineHeight: 19, paddingBottom: AI_TEXT_ROOM, paddingLeft: 10 },
  waitingRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  waitingText: { flexShrink: 1 },
  note: { fontSize: 13, lineHeight: 18, paddingBottom: AI_TEXT_ROOM },
  errorBlock: { gap: 6 },
  retry: { fontSize: 14, fontWeight: '800' },
  stoppedRow: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  stoppedRetry: { fontSize: 13 },
  notice: { alignItems: 'center', borderTopWidth: 1, flexDirection: 'row', gap: 10, justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10 },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 18 },
  noticeAction: { fontSize: 13, fontWeight: '800' },
  composer: { alignItems: 'flex-end', borderTopWidth: 1, flexDirection: 'row', gap: 8, padding: 10 },
  composerBox: { flex: 1 },
  composerInput: { borderRadius: 18, borderWidth: 1, fontSize: 15, maxHeight: 132, minHeight: 42, paddingHorizontal: 13, paddingVertical: 9 },
  composerInputRoomy: { paddingRight: 36 },
  sendButton: { alignItems: 'center', borderRadius: 21, height: 42, justifyContent: 'center', width: 42 },
  webButton: { alignItems: 'center', borderRadius: 21, borderWidth: 1, height: 42, justifyContent: 'center', width: 42 },
  stopGlyph: { backgroundColor: '#ffffff', borderRadius: 3, height: 14, width: 14 },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  sheetBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, gap: 12, maxHeight: '75%', paddingBottom: 18, paddingHorizontal: 12, paddingTop: 16 },
  historySheet: { maxHeight: '86%', minHeight: '40%' },
  historySearch: { borderRadius: 10, borderWidth: 1, fontSize: 16, marginHorizontal: 2, paddingHorizontal: 12, paddingVertical: 10 },
  sheetHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 6 },
  sheetTitle: { fontSize: 18, fontWeight: '800' },
  sheetClose: { fontSize: 14, fontWeight: '700' },
  sheetList: { flexGrow: 0 },
  modelRow: { alignItems: 'center', borderRadius: 12, flexDirection: 'row', gap: 12, minHeight: 56, paddingHorizontal: 12, paddingVertical: 8 },
  modelRowCopy: { flex: 1, gap: 2 },
  modelRowName: { fontSize: 15, fontWeight: '700' },
  modelRowDetail: { fontSize: 12 },
  // Each chat in a box of its own, so one ends where the next begins.
  historyRow: { alignItems: 'center', borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 8, marginBottom: 8, minHeight: 60, paddingLeft: 12, paddingRight: 4 },
  historyOpen: { flex: 1, gap: 2, paddingVertical: 8 },
  historyDelete: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 44 },
  historyEmpty: { alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 24 },
  chatListContent: { gap: 10, paddingBottom: 6 },
  newChatRow: { minHeight: 46, paddingHorizontal: 6 },
  listHeading: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, paddingHorizontal: 6, paddingTop: 8, textTransform: 'uppercase' },
  historySpinner: { marginVertical: 24 },
  emptyLink: { alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingHorizontal: 12 },
  slowNote: { fontStyle: 'italic' },
  sentFiles: { alignItems: 'flex-end', flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end', marginBottom: 4, maxWidth: '86%' },
  chipsRow: { borderTopWidth: StyleSheet.hairlineWidth, flexGrow: 0, flexShrink: 0 },
  // A phone held sideways: the files, then their note beside them, which
  // always keeps half the row.
  filesBeside: { alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row' },
  chipsBeside: { borderTopWidth: 0, flexShrink: 1, maxWidth: '50%' },
  fileNoteBeside: { borderTopWidth: 0, flex: 1 },
  chips: { alignItems: 'flex-end', gap: 8, paddingHorizontal: 10, paddingBottom: 8, paddingTop: 2 },
  fileNote: { borderTopWidth: StyleSheet.hairlineWidth, fontSize: 13, lineHeight: 18, paddingHorizontal: 14, paddingVertical: 8 },
  attachPrivacy: { alignSelf: 'center', paddingHorizontal: 12 },
  picture: { gap: 6 },
  pictureImage: { borderRadius: 10, maxHeight: 420, width: '100%' },
  pictureBar: { alignItems: 'center', flexDirection: 'row', gap: 10, justifyContent: 'space-between' },
  pictureCaption: { flexShrink: 1 },
  pictureProgress: { gap: 8 },
  progressTrack: { borderRadius: 2, height: 4, overflow: 'hidden', width: '100%' },
  progressFill: { borderRadius: 2, height: 4 }
})
