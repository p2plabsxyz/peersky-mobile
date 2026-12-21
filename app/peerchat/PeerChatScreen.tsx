import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Constants from 'expo-constants'
import * as Crypto from 'expo-crypto'
import { File, Paths } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { useVideoPlayer, VideoView } from 'expo-video'
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Clipboard,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'

import {
  parsePeerChatIntroState,
  PEERCHAT_INTRO_MAX_BYTES,
  PEERCHAT_INTRO_POINTS,
  PEERCHAT_RULES,
  PEERCHAT_TERMS_URL,
  serializePeerChatIntroState
} from './intro-state.mjs'
import { PEERCHAT_QUESTIONS, PEERCHAT_WELCOME_QUESTIONS } from './questions.mjs'
import { buildPeerChatReport, PEERCHAT_REPORT_EMAIL } from './report.mjs'
import {
  parsePeerChatUiState,
  PEERCHAT_UI_STATE_MAX_BYTES,
  peerChatDraftPreview,
  peerChatRoomForTab,
  recordRecentEmoji,
  serializePeerChatUiState,
  setPeerChatDraft,
  setPeerChatReply,
  setPeerChatTabRoom
} from './ui-state.mjs'
import { createPicturePick, profileDraftChanged, roomDraftChanged } from './drafts.mjs'
import { assessLink, describeLinkRisk, extractFirstLink, LINK_SUSPICIOUS } from './link-safety.mjs'
import { shareLink } from '../share'
import {
  filterPeerChatMembers,
  filterPeerChatMessages,
  filterPeerChatRooms,
  formatPeerChatDateLabel,
  formatPeerChatMessageDetails,
  PEERCHAT_SEARCH_QUERY_MAX_CHARACTERS,
  splitPeerChatSearchMatch
} from './message-search.mjs'
import { holdPeerChatMemberOrder, peerChatMemberKey } from './member-order.mjs'
import { messageFromMentioned, normalizePeerChatMentionSpacing, peerChatMentionNames, splitPeerChatMessageParts } from './message-text.mjs'
import { createOpenedMessages, isLongMessage } from './read-more.mjs'
import {
  dismissPeerChatRoomNotifications,
  isPeerChatNotificationBlocked,
  openPeerChatNotificationSettings
} from './notifications'
import {
  isPeerChatBatteryUnrestricted,
  openPeerChatBatterySettings
} from './background-service'
import { playPeerChatSound } from './sounds'
import { formatPeerChatMessage } from './message-format.mjs'
import {
  createPeerChatEmojiEntries,
  filterPeerChatEmojiEntries,
  groupPeerChatEmojiEntries,
  PEERCHAT_EMOJI_SEARCH_MAX_CHARACTERS
} from './emoji-search.mjs'
import { EmojiPicker } from './EmojiPicker'
import { mergePeerChatProfile } from './profile-state.mjs'
import {
  createPeerChatAvatarDataUrl,
  MAX_PEERCHAT_AVATAR_FILE_BYTES
} from './avatar.mjs'
import { describeForwarding, forwardGapMs, forwardItems, isForwardable } from './forwarding.mjs'
import { sendSharedFiles, sharedMediaChecks, shareTargets } from './shared-files.mjs'
import { ROOM_CHECKS, roomChecksOf, type RoomChecks } from './room-checks.mjs'
import { PeerChatShareScreen, type PeerChatShareProgress } from './PeerChatShareScreen'
import { discardSharedFiles, type SharedBatch } from '../share-inbox'
import { groupPeerChatMessages } from './message-groups.mjs'
import { fitPeerChatMedia } from './media-fit.mjs'
import { canSavePeerChatMedia, peerChatMediaType } from './media-save.mjs'
import { savePeerChatMedia } from './media-save'
import { PressPop } from './PressPop'
import {
  RPC_APP_PEERCHAT_CHANGED,
  RPC_HYPER_FETCH,
  RPC_PEERCHAT_ATTACHMENT_FORWARD,
  RPC_PEERCHAT_ATTACHMENT_OPEN,
  RPC_PEERCHAT_ATTACHMENT_UPLOAD,
  RPC_PEERCHAT_DM_ACCEPT,
  RPC_PEERCHAT_DM_CREATE,
  RPC_PEERCHAT_DM_REJECT,
  RPC_PEERCHAT_DELETE_PROFILE,
  RPC_PEERCHAT_INIT,
  RPC_PEERCHAT_BLOCK,
  RPC_PEERCHAT_ONBOARD,
  RPC_PEERCHAT_PROFILE_SET,
  RPC_PEERCHAT_ROOM_CREATE,
  RPC_PEERCHAT_ROOM_JOIN,
  RPC_PEERCHAT_ROOM_LEAVE,
  RPC_PEERCHAT_ROOM_MUTE,
  RPC_PEERCHAT_ROOM_PIN,
  RPC_PEERCHAT_ROOM_REMOVE_MEMBER,
  RPC_PEERCHAT_ROOM_UPDATE,
  RPC_PEERCHAT_ROOMS,
  RPC_PEERCHAT_REACT,
  RPC_PEERCHAT_SEARCH,
  RPC_PEERCHAT_SET_ACTIVE,
  RPC_PEERCHAT_SEND,
  RPC_PEERCHAT_SNAPSHOT,
  RPC_PEERCHAT_UNBLOCK,
  RPC_PRIVATE_APP_FILE_READ,
  RPC_PRIVATE_APP_FILE_WRITE
} from '../../backend/rpc/commands.mjs'
import { callBackend, onBackendRequest } from '../backend'
import { AI_CHAT_DARK, AI_CHAT_LIGHT } from '../ai/ai-colors'
import { ToLatest } from '../ai/ListFollow'
import { usePeerChatAttachmentGeneration } from './attachment-cache'
import BackIcon from '../../assets/icons/bootstrap/arrow-left.svg'
import CopyIcon from '../../assets/icons/bootstrap/copy.svg'
import DownloadIcon from '../../assets/icons/bootstrap/download.svg'
import SmileIcon from '../../assets/icons/bootstrap/emoji-smile.svg'
import FileTextIcon from '../../assets/icons/bootstrap/file-text.svg'
import GearIcon from '../../assets/icons/bootstrap/gear.svg'
import LinkIcon from '../../assets/icons/bootstrap/link-45deg.svg'
import PaperclipIcon from '../../assets/icons/bootstrap/paperclip.svg'
import PlayIcon from '../../assets/icons/bootstrap/play-fill.svg'
import PlusIcon from '../../assets/icons/bootstrap/plus-lg.svg'
import ChevronRightIcon from '../../assets/icons/bootstrap/chevron-right.svg'
import ShareIcon from '../../assets/icons/bootstrap/share.svg'
import CloseIcon from '../../assets/icons/bootstrap/x-lg.svg'
import QrScanIcon from '../../assets/icons/bootstrap/qr-code-scan.svg'
import MuteIcon from '../../assets/icons/peerchat/mute.svg'
import PinIcon from '../../assets/icons/peerchat/pin.svg'
import SearchIcon from '../../assets/icons/peerchat/search.svg'
import SendIcon from '../../assets/icons/peerchat/send.svg'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { getPeerChatUploadTimeout } from './attachment-timeout.mjs'
import {
  buildPeerChatAppInviteMessage,
  buildPeerChatDirectInviteUrl,
  buildPeerChatInviteUrl,
  isPeerChatDirectRoomFor,
  parsePeerChatDirectInvite,
  parsePeerChatInvite,
  parsePeerChatRoomInvite,
  peerChatJoinRequest,
  splitPeerChatDirectPeer
} from './peerchat-invite.mjs'
import { PRE_JOINED_PEERCHAT_ROOM_KEY } from '../../backend/peerchat/rooms.mjs'
import { mentionQueryStart, orderMentionCandidates, personName } from '../../backend/peerchat/mentions.mjs'
import { QrCodeView } from '../settings/QrCodeView'
import { pickUploads, screenUploadBytes, screenUploads } from '../media/upload-gate'
import type { UploadAsset, UploadSource } from '../media/upload-gate'
import { deleteChatPictureCopies, prepareChatPictures } from '../media/chat-picture-copies'
import { scanMedia } from '../media/NsfwScanner'
import { isRefusedMedia, MEDIA_GRAPHIC, mediaChecksFor, MEDIA_UNSCANNED } from '../media/media-moderation.mjs'
import { AppLoading } from '../AppLoading'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { tapFeedback } from '../haptics'
import { t, tKey, tp } from '../i18n/i18n.mjs'

type PeerChatMessage = {
  id: string
  sender: string
  senderName: string
  message: string
  timestamp: number
  self: boolean
  replyTo?: PeerChatReply | null
  reactions?: PeerChatReactionSummary[]
  fileName?: string
  fileSize?: number
  fileEnc?: boolean
  // The file's own key, in a room whose keys rotate.
  fileKey?: string
  preview?: PeerChatLinkPreview | null
  system?: boolean
  // Sent on from another chat, and shown so.
  forwarded?: boolean
  // From a room this one moved from, whose key opens its files. See
  // backend/peerchat/room-move.mjs.
  roomKey?: string
}

type PeerChatModeration = RoomChecks & {
  spamRateLimit: number
}

type PeerChatLinkPreview = {
  url: string
  host?: string
  title?: string
  description?: string
}

type PeerChatReactionSummary = {
  emoji: string
  count: number
  self: boolean
  // Who put it there, first first. See summarizeReactions.
  people?: { id: string, name: string, self?: boolean }[]
}

type PeerChatMessageSpan = {
  text: string
  bold: boolean
  italic: boolean
  strike: boolean
  code: boolean
  link: string | null
  mention: boolean
}

type PeerChatMessageBlock =
  | { type: 'code', text: string }
  | { type: 'heading', level: 1 | 2 | 3, spans: PeerChatMessageSpan[] }
  | { type: 'paragraph', spans: PeerChatMessageSpan[] }

function countOthersReactions (message: { reactions?: PeerChatReactionSummary[] }) {
  return (message.reactions || []).reduce((total, reaction) => total + reaction.count - (reaction.self ? 1 : 0), 0)
}

type PeerChatReply = {
  id: string
  sender: string
  sn: string
  text: string
}

type PeerChatLastMessage = {
  sender: string
  senderName: string
  message: string
  timestamp: number
}

type PeerChatRoom = {
  roomKey: string
  name: string
  bio: string
  link: string
  avatar: string | null
  isDM: boolean
  dmWith: string | null
  // The whole key of the person a direct message is with, once known.
  dmWithKey?: string | null
  pendingAcceptance: boolean
  rejected: boolean
  blockedByPeer: boolean
  // The other person in a direct message left it, as whom.
  leftByPeer?: boolean
  leftByName?: string
  isHost: boolean
  isPinned: boolean
  isMuted: boolean
  createdAt: number
  createdBy: string
  createdByName: string
  // Who made the room, for its invite: the key, and the secret behind the
  // room key when this phone has it. Neither for a direct message or P2P
  // Republic. See peerchat-invite.mjs.
  creatorKey?: string
  creatorProof?: string
  isCreator: boolean
  removedByCreator: boolean
  moderation: PeerChatModeration
  lastMessage: PeerChatLastMessage | null
  peerCount: number
  // A direct message's other person, connected at all.
  dmOnline?: boolean
  // And away: their app in the background, or their computer idle.
  dmIdle?: boolean
  unreadCount: number
  unreadMentions: number
  lastReadTs: number
  members: PeerChatMember[]
  connectionState: 'connecting' | 'syncing' | 'connected' | 'waiting'
}

// A room in a list comes without its people: only the open room has them.
type PeerChatListedRoom = Omit<PeerChatRoom, 'members'> & { members?: PeerChatMember[] }

type PeerChatMember = {
  id: string
  username: string
  bio: string
  avatar: string | null
  self: boolean
  // Another of your devices.
  own?: boolean
  online: boolean
  // Online but away: their app in the background, or their computer idle.
  idle?: boolean
  // When they joined the room, from their own join.
  joinedAt?: number
}

type PeerChatMediaTarget = {
  kind: 'image' | 'video'
  label: string
  uri: string
  // A picture or video from a message, which can be saved. A profile or room
  // picture has none.
  fileName?: string
}

// A message the chat list's search found, in any chat. See searchMessages in
// backend/peerchat/service.mjs.
type PeerChatSearchResult = {
  roomKey: string
  roomName: string
  isDM: boolean
  id: string
  sender: string
  senderName: string
  self: boolean
  message: string
  fileName?: string
  timestamp: number
}

// A file or picture to forward, and how it was sealed. See forwarding.mjs.
type PeerChatForwardFile = {
  url: string
  fileName: string
  fileSize: number
  fileKey: string
  roomKey: string
}

type PeerChatForwardItem = { text: string, file?: undefined } | { file: PeerChatForwardFile, text?: undefined }

// A row of the chat list: a chat, or while searching, a heading or a message
// found in one.
type PeerChatListItem =
  | { kind: 'room', key: string, room: PeerChatListedRoom }
  | { kind: 'heading', key: string, title: string }
  | { kind: 'message', key: string, result: PeerChatSearchResult }

// The room's details as the person who made it is changing them.
type PeerChatRoomDraft = {
  roomKey: string
  name: string
  bio: string
  link: string
  avatar: string | null
  checks: RoomChecks
  spamRateLimit: number
}

type PeerChatProfile = {
  id: string
  // The whole key the id is the start of, for this person's own link.
  key?: string
  username: string
  bio: string
  avatar: string | null
  linkPreview: boolean
  // This device's fixed label after the name, as 'mobile', when the name
  // came from the person's desktop. Empty on the device the name was made on.
  device?: string
  displayName?: string
}

type PeerChatDirectInvite = {
  roomKey: string
  fromId: string
  fromUsername: string
  fromBio: string
  fromAvatar: string | null
  receivedAt: number
}

export type PeerChatResponse = {
  movedRooms?: Record<string, string>
  ok: boolean
  error?: string
  profile?: PeerChatProfile
  room?: PeerChatRoom | null
  rooms?: PeerChatListedRoom[]
  messages?: PeerChatMessage[] | null
  // What the open room's snapshot already held: the messages, and its
  // people's pictures by id. See getSnapshot in backend/peerchat/service.mjs.
  messagesTag?: string
  pictures?: Record<string, string>
  picturesTag?: string
  version?: number
  sent?: PeerChatMessage
  item?: { name: string, url: string, byteLength?: number, fileKey?: string }
  pendingDirectMessages?: PeerChatDirectInvite[]
  blockedPeers?: PeerChatBlockedPeer[]
  unreadTotal?: number
  // A desktop's PeerChat a restore brought did not come through.
  missedTransfer?: boolean
  mediaType?: 'image' | 'video' | 'audio'
  mediaUrl?: string
  localUri?: string
  // An attachment that did not open: still coming in, or there and unreadable.
  waiting?: boolean
  unreadable?: boolean
  // Whether a chat has more before the first message sent.
  hasOlder?: boolean
  results?: PeerChatSearchResult[]
}

type PeerChatScreenProps = {
  isDark: boolean
  notificationPreferencesReady: boolean
  notificationsEnabled: boolean
  onCallRpc: (command: number, data?: object) => Promise<PeerChatResponse>
  onNotificationsEnabledChange: (enabled: boolean) => Promise<boolean>
  onOpenLocalFile: (uri: string, name: string) => Promise<boolean>
  onRequestedRoomHandled: () => void
  onOpenUrl: (url: string) => void
  // The browser's back gesture and the Android button both come through here,
  // so leaving a chat lands on the room list instead of the home screen.
  onRoomOpenChange?: (open: boolean) => void
  registerGoBack?: (handler: (() => boolean) | null) => void
  onSoundsEnabledChange: (enabled: boolean) => boolean
  onStatus: (message: string) => void
  soundsEnabled: boolean
  // A room key, or a whole invite link that may also say who made the room.
  requestedRoomKey: string | null
  // The person a link names: their whole key, or the short id of an older link.
  requestedPeerId?: string | null
  onRequestedPeerHandled?: () => void
  // The browser tab showing PeerChat. Each tab keeps its own chat.
  tabId?: string | null
  // The open chat's name, for the tab's title, or null on the list.
  onRoomTitleChange?: (title: string | null) => void
  // Files another app shared to PeerSky, for the send screen. Shown once
  // PeerChat is set up; taken off the browser's hands when they are sent or
  // cancelled, which also removes the copies.
  sharedFiles?: SharedBatch | null
  onSharedFilesTaken?: (batch: SharedBatch) => void
}

const POLL_INTERVAL_MS = 1500
const CHANGE_READ_GAP_MS = 250
const ROOM_LIST_POLL_INTERVAL_MS = 3000
// How many messages a chat reads when it opens, and how far it reads back to
// reach an older one a reply quotes or a search found: as far as a room keeps.
const DEFAULT_HISTORY_MESSAGES = 200
const MAX_HISTORY_MESSAGES = 5000
// How long a message reached that way stays marked.
const HIGHLIGHT_MS = 2000
// A line in the chat about what just happened.
const CHAT_NOTE_MS = 5000
// The chat list's search over messages waits for typing to pause.
const MESSAGE_SEARCH_DELAY_MS = 250
// Join takes a room key or a whole invite link, which says who made the room
// too and runs to about 240 characters.
const MAX_JOIN_INPUT_LENGTH = 512
const MAX_PEERCHAT_AVATAR_SOURCE_BYTES = 25 * 1024 * 1024
type PeerChatBlockedPeer = {
  peerId: string
  username: string
  blockedAt: number
}

// A refused upload or a failed send has to survive long enough to be read.
const ERROR_MIN_VISIBLE_MS = 5000
// A large video streams slowly, so this is generous. It is only here so a
// stalled upload cannot lock the composer for the rest of the session.


const PEERCHAT_SOURCE_URL = 'https://github.com/p2plabsxyz/peerchat'

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥']
const PEERCHAT_EMOJI_ENTRIES = createPeerChatEmojiEntries(
  require('../../assets/peerchat/emojilib-emoji-en-US.json')
)
const PEERCHAT_EMOJI_GROUPS = groupPeerChatEmojiEntries(
  PEERCHAT_EMOJI_ENTRIES,
  require('../../assets/peerchat/emoji-groups.json')
)
const PEERCHAT_ICON = require('../../assets/images/peerchat.png')
const PEERCHAT_INTRO_FILE = new File(Paths.document, 'peerchat-intro.json')

type LandingAction = 'create' | 'join' | null

type PeerChatUiState = {
  activeRoomKey: string | null
  // What you had typed and not sent, per chat.
  drafts: Record<string, string>
  recentEmojis: string[]
  // The chat each browser tab is on. Null in a file from before tabs had one.
  tabRooms: Record<string, string> | null
  // What each chat's unsent message replies to, kept with its draft.
  replies: Record<string, PeerChatReply>
}

const EMPTY_UI_STATE: PeerChatUiState = {
  activeRoomKey: null,
  drafts: {},
  recentEmojis: [],
  tabRooms: null,
  replies: {}
}

// What was typed and not sent in each chat, and the chat each tab is on,
// locked with the chat key in the backend (backend/hyper/private-app-files.mjs).
// Written only once it has been read, so a state not read yet never goes over
// the one on disk.
const PEERCHAT_UI_STATE_FILE = 'peerchat-ui-state.json'
let uiStateRead = false
const UI_STATE_PERSIST_DELAY_MS = 300
// How long iOS takes to finish dismissing one sheet before it will present
// another. Shared by the modal handover below and by the attach picker.
const SHEET_HANDOVER_MS = 450
// How long after the chat last moved a new message may move it.
const MESSAGES_SETTLE_MS = 300
// Up the chat, what is being read stays put as messages come in or grow below it.
const KEEP_MESSAGES_PLACE = { minIndexForVisible: 0 }
const CHAT_HEADER_ICON_SIZE = 20
const ROOM_STATE_ICON_SIZE = 13
const AUTO_INLINE_MEDIA_MAX_BYTES = 100 * 1024 * 1024
/**
 * Pictures the reader has chosen to see despite the screen hiding them.
 *
 * Outside the component on purpose. A row scrolling out of the list unmounts
 * it, and the decision has to outlive that, otherwise the picture comes back
 * hidden and has to be revealed again. Keyed by the attachment address, which
 * is unique per file and is what the screen ran against.
 */
const revealedAttachments = new Set<string>()
/**
 * Each picture's and video's own size once it has loaded, by address, so a row
 * drawn again as the list scrolls has its shape at once instead of growing
 * into it. Outside the component for the same reason as above.
 */
const inlineMediaSizes = new Map<string, { width: number, height: number }>()
const MAX_REMEMBERED_MEDIA_SIZES = 500

// Long messages opened with Read more, so they stay open when the chat is
// drawn again, and when it is opened again while the app runs.
const openedLongMessages = createOpenedMessages()

function rememberMediaSize (address: string, size: { width: number, height: number }) {
  inlineMediaSizes.delete(address)
  inlineMediaSizes.set(address, size)
  if (inlineMediaSizes.size > MAX_REMEMBERED_MEDIA_SIZES) {
    const oldest = inlineMediaSizes.keys().next().value
    if (oldest !== undefined) inlineMediaSizes.delete(oldest)
  }
}

// The copy of a picked picture that goes to everyone in a room.
async function makeAvatar (uri: string) {
  const manipulation = ImageManipulator.manipulate(uri)
  let resizedImage = null
  try {
    const dimensions = await Image.getSize(uri)
    if (Math.max(dimensions.width, dimensions.height) > 512) {
      manipulation.resize(dimensions.width >= dimensions.height ? { width: 512 } : { height: 512 })
    }
    resizedImage = await manipulation.renderAsync()
    for (const compress of [0.8, 0.65, 0.5, 0.35]) {
      const result = await resizedImage.saveAsync({
        base64: true,
        compress,
        format: SaveFormat.JPEG
      })
      const resizedFile = new File(result.uri)
      if (resizedFile.size > MAX_PEERCHAT_AVATAR_FILE_BYTES) continue
      return createPeerChatAvatarDataUrl({
        name: 'peerchat-avatar.jpg',
        mimeType: 'image/jpeg',
        size: resizedFile.size,
        base64: result.base64
      })
    }
  } finally {
    resizedImage?.release()
    manipulation.release()
  }
  throw new Error(t('Unable to reduce the selected image below 143 KB.'))
}

export function PeerChatScreen ({
  isDark,
  notificationPreferencesReady,
  notificationsEnabled,
  onCallRpc,
  onNotificationsEnabledChange,
  onOpenLocalFile,
  onRequestedRoomHandled,
  onOpenUrl,
  onRoomOpenChange,
  registerGoBack,
  onSoundsEnabledChange,
  onStatus,
  soundsEnabled,
  requestedRoomKey,
  requestedPeerId,
  onRequestedPeerHandled,
  tabId = null,
  onRoomTitleChange,
  sharedFiles = null,
  onSharedFilesTaken
}: PeerChatScreenProps) {
  const colors = isDark ? darkColors : lightColors
  const callRpcRef = useRef(onCallRpc)
  const messageListRef = useRef<FlatList<PeerChatMessage> | null>(null)
  const versionRef = useRef(-1)
  // Where each room that moved to a new key went, so a tab still on the old
  // key carries on in the new one. See backend/peerchat/room-move.mjs.
  const movedRoomsRef = useRef<Record<string, string>>({})
  const activeRoomRef = useRef<PeerChatRoom | null>(null)
  const pollInFlightRef = useRef(false)
  const refreshAgainRef = useRef<boolean | 'poll'>(false)
  // What the open room's last read brought, so the next one sends only what
  // changed: the messages' tag, and its people's pictures by id with theirs.
  const messagesTagRef = useRef('')
  const picturesRef = useRef<{ roomKey: string, tag: string, pictures: Record<string, string> }>({ roomKey: '', tag: '', pictures: {} })
  const changeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastChangeReadRef = useRef(0)
  // How many of our own messages have gone out, so a snapshot read before one
  // of them is known for stale.
  const sentCountRef = useRef(0)
  const roomListPollInFlightRef = useRef(false)
  const actionInFlightRef = useRef(false)
  const isNearMessageBottomRef = useRef(true)
  // A finger on the chat, and when it last moved, so a new message does not
  // pull it from under the finger or out of a fling.
  const isHoldingMessagesRef = useRef(false)
  const messagesMovedAtRef = useRef(0)
  const observedMessageIdsRef = useRef<Set<string> | null>(null)
  // Other people's reactions on each message, so a new one on yours can pop.
  const observedReactionsRef = useRef<Map<string, number>>(new Map())
  const roomOpenedAtRef = useRef(0)
  const mountedRef = useRef(true)
  const composerRoomKeyRef = useRef<string | null>(null)
  const draftsRef = useRef<Record<string, string>>({})
  // What each chat's unsent message replies to, by the same key as its draft.
  // Opening another chat used to drop it and keep only the words.
  const repliesRef = useRef<Record<string, PeerChatReply>>({})
  const uiStateRef = useRef<PeerChatUiState>(EMPTY_UI_STATE)
  const uiStateRestoredRef = useRef(false)
  // The tab whose chat this screen is showing. One screen serves every
  // PeerChat tab, so switching tabs changes it rather than mounting another.
  const shownTabIdRef = useRef<string | null>(null)
  const onRoomTitleChangeRef = useRef(onRoomTitleChange)
  onRoomTitleChangeRef.current = onRoomTitleChange
  const [isIntroReady, setIsIntroReady] = useState(false)
  const [showIntro, setShowIntro] = useState(false)
  const [isReady, setIsReady] = useState(false)
  const [isInitialized, setIsInitialized] = useState(false)
  // A desktop's PeerChat that a restore brought did not come through.
  const [missedTransfer, setMissedTransfer] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [moderationWarning, setModerationWarning] = useState<string | null>(null)
  const [profile, setProfile] = useState<PeerChatProfile | null>(null)
  const [profileName, setProfileName] = useState('')
  const [profileBio, setProfileBio] = useState('')
  const [profileAvatar, setProfileAvatar] = useState<string | null>(null)
  const [linkPreviewsEnabled, setLinkPreviewsEnabled] = useState(true)
  const [roomName, setRoomName] = useState('')
  const [roomBio, setRoomBio] = useState('')
  const [roomLink, setRoomLink] = useState('')
  const [roomAvatar, setRoomAvatar] = useState<string | null>(null)
  const [roomChecks, setRoomChecks] = useState(() => roomChecksOf(null))
  const [roomSpamRateLimit, setRoomSpamRateLimit] = useState(10)
  const [joinKey, setJoinKey] = useState('')
  const [isScanningInvite, setIsScanningInvite] = useState(false)
  const [blockedPeers, setBlockedPeers] = useState<PeerChatBlockedPeer[]>([])
  const [cameraPermission, requestCameraPermission] = useCameraPermissions()
  const inviteScanHandledRef = useRef(false)
  const [rooms, setRooms] = useState<PeerChatListedRoom[]>([])
  const [pendingDirectMessages, setPendingDirectMessages] = useState<PeerChatDirectInvite[]>([])
  const [activeRoom, setActiveRoom] = useState<PeerChatRoom | null>(null)
  const [messages, setMessages] = useState<PeerChatMessage[]>([])
  const [showScrollToLatest, setShowScrollToLatest] = useState(false)
  const [composer, setComposer] = useState('')
  const [replyTarget, setReplyTarget] = useState<PeerChatReply | null>(null)
  const [messageActionTarget, setMessageActionTarget] = useState<PeerChatMessage | null>(null)
  // Every emoji, in place of the message's actions, to react with any of them.
  const [isReactionPickerOpen, setIsReactionPickerOpen] = useState(false)
  // A reaction held, to see who put it there.
  const [reactorsTarget, setReactorsTarget] = useState<{ messageId: string, emoji: string } | null>(null)
  // Messages picked to forward, by id, or null when nothing is being picked.
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string> | null>(null)
  const [isForwardOpen, setIsForwardOpen] = useState(false)
  const [forwardQuery, setForwardQuery] = useState('')
  const [linkActionTarget, setLinkActionTarget] = useState<string | null>(null)
  const [isAttachSheetOpen, setIsAttachSheetOpen] = useState(false)
  const [isRequestsOpen, setIsRequestsOpen] = useState(false)
  const [isDiscoverOpen, setIsDiscoverOpen] = useState(false)
  // P2P Republic's people, read when finding someone opens. See directory.
  const [directoryMembers, setDirectoryMembers] = useState<PeerChatMember[]>([])
  const [discoverQuery, setDiscoverQuery] = useState('')
  const [roomActionTarget, setRoomActionTarget] = useState<PeerChatListedRoom | null>(null)
  const [profileTarget, setProfileTarget] = useState<PeerChatMember | null>(null)
  // A refresh clears the error, and refreshes now arrive the moment anything
  // changes, so a message could be gone before it had been read.
  const errorShownAtRef = useRef(0)
  const [mediaTarget, setMediaTarget] = useState<PeerChatMediaTarget | null>(null)
  const [isConfirmingRoomLeave, setIsConfirmingRoomLeave] = useState(false)
  const [isMessageInfoVisible, setIsMessageInfoVisible] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [roomSearchQuery, setRoomSearchQuery] = useState('')
  const [showPeerChatSettings, setShowPeerChatSettings] = useState(false)
  // A page swap inside the same sheet, not a second modal. iOS crashes when one
  // modal is presented over another, and a back button reads better anyway.
  const [settingsPage, setSettingsPage] = useState<'main' | 'about'>('main')
  const [showRoomInfo, setShowRoomInfo] = useState(false)
  // The order Room info's people had when it opened, for the room it opened
  // on. See member-order.mjs.
  const roomInfoOrderRef = useRef<{ roomKey: string, keys: string[] } | null>(null)
  const roomInfoMembersRef = useRef<{ members: PeerChatMember[], keys: string[] }>({ members: [], keys: [] })
  const pendingModalRef = useRef<(() => void) | null>(null)
  const pendingModalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [memberSearchQuery, setMemberSearchQuery] = useState('')
  const [showComposerEmoji, setShowComposerEmoji] = useState(false)
  const [emojiSearchQuery, setEmojiSearchQuery] = useState('')
  const [landingAction, setLandingAction] = useState<LandingAction>(null)
  const [restoredUiState, setRestoredUiState] = useState<PeerChatUiState | null>(null)
  const [recentEmojis, setRecentEmojis] = useState<string[]>([])
  // The person who made the room, changing it. See openEditRoom.
  const [roomDraft, setRoomDraft] = useState<PeerChatRoomDraft | null>(null)
  const savedRoomDraftRef = useRef<PeerChatRoomDraft | null>(null)
  const [pictures] = useState(createPicturePick)
  // What to save as soon as nothing else is going on (askToSave).
  const [saveNext, setSaveNext] = useState<'profile' | 'room' | null>(null)
  // A line in the chat about what is going on, such as messages being
  // forwarded a moment apart. Errors have their own line.
  const [chatNote, setChatNote] = useState<string | null>(null)
  const chatNoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Shared files going out, and how far they have got. They stay on the send
  // screen until every one has gone.
  const [sharing, setSharing] = useState<{ batch: SharedBatch, progress: PeerChatShareProgress | null } | null>(null)
  const shareStopRef = useRef(false)
  const cancelShareRef = useRef<(() => boolean) | null>(null)
  // The message request being accepted, until its chat opens.
  const [acceptingRoomKey, setAcceptingRoomKey] = useState<string | null>(null)
  // The request being accepted, kept on screen with its spinner until the chat
  // opens: the backend takes it off the waiting list as soon as it starts.
  const acceptingInviteRef = useRef<PeerChatDirectInvite | null>(null)
  const acceptingInvite = acceptingRoomKey ? acceptingInviteRef.current : null
  const shownRequests = acceptingInvite && !pendingDirectMessages.some((invite) => invite.roomKey === acceptingInvite.roomKey)
    ? [acceptingInvite, ...pendingDirectMessages]
    : pendingDirectMessages
  // A message to show once it is loaded: one a reply quotes, or one the chat
  // list's search found. Older messages are read in until it is there.
  const jumpTargetRef = useRef<{ roomKey: string, messageId: string } | null>(null)
  const historyLimitRef = useRef(DEFAULT_HISTORY_MESSAGES)
  const hasOlderRef = useRef(false)
  const historyLoadedRef = useRef(false)
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null)
  // Moves on with each Read more or Show less, so the list is drawn again.
  const [, setOpenedRevision] = useState(0)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollAttemptsRef = useRef(0)
  // The message being scrolled to, found again in the list as it is when the
  // scroll happens, which may not be the list it was asked for in.
  const scrollTargetRef = useRef<string | null>(null)
  const displayedMessagesRef = useRef<PeerChatMessage[]>([])
  // Bumped to look for the message to show again, even when nothing loaded.
  const [jumpRequest, setJumpRequest] = useState(0)
  // The chat list's search over what was said in every chat.
  const [messageResults, setMessageResults] = useState<PeerChatSearchResult[]>([])
  const [isSearchingMessages, setIsSearchingMessages] = useState(false)
  // Each message's sender, looked up by id. Searching the member list for
  // every message drawn took a big room's thousands of people each time.
  const membersById = useMemo(
    () => new Map((activeRoom?.members || []).map((member) => [member.id, member])),
    [activeRoom?.members]
  )
  const mentionNames = useMemo(
    () => peerChatMentionNames(profile?.username, activeRoom?.members, messages),
    [profile?.username, activeRoom?.members, messages]
  )
  const mentionCandidates = getMentionCandidates(
    composer,
    activeRoom?.members || [],
    messages,
    profile?.id || '',
    activeRoom?.isDM === true
  )
  const visibleMessages = useMemo(
    () => filterPeerChatMessages(messages, isSearching ? searchQuery : '') as PeerChatMessage[],
    [isSearching, messages, searchQuery]
  )
  const displayedMessages = useMemo(() => [...visibleMessages].reverse(), [visibleMessages])
  displayedMessagesRef.current = displayedMessages
  // A new message is followed from near the newest, unless the list is held.
  // Nothing else moves it: anything growing in it (older messages, a picture, a
  // reaction) used to pull a chat moved up a little back down.
  const newestMessageId = displayedMessages[0]?.id
  useEffect(() => {
    if (!newestMessageId || !isNearMessageBottomRef.current) return
    if (isHoldingMessagesRef.current || Date.now() - messagesMovedAtRef.current < MESSAGES_SETTLE_MS) return
    messageListRef.current?.scrollToOffset({ animated: true, offset: 0 })
  }, [newestMessageId])
  // Who put a held reaction there, as it is now. Gone, the sheet goes too.
  const reactors = reactorsTarget
    ? messages.find((message) => message.id === reactorsTarget.messageId)?.reactions?.find((reaction) => reaction.emoji === reactorsTarget.emoji) || null
    : null
  useEffect(() => {
    if (reactorsTarget && !reactors) setReactorsTarget(null)
  }, [reactorsTarget, reactors])
  // Back-to-back messages from one person, under one name. See
  // message-groups.mjs.
  const messagePlaces = useMemo(() => {
    const places = groupPeerChatMessages(visibleMessages, (message: PeerChatMessage) => formatMessageTime(message.timestamp))
    return new Map(visibleMessages.map((message, index) => [message.id, places[index]]))
  }, [visibleMessages])
  const visibleRooms = filterPeerChatRooms(rooms, roomSearchQuery) as PeerChatListedRoom[]
  // Searching, the chats whose name matches come first, then the messages
  // found in any chat, the newest first, as other chat apps list them.
  const isSearchingList = roomSearchQuery.trim() !== ''
  const showMessageResults = isSearchingList && (messageResults.length > 0 || isSearchingMessages)
  const landingItems: PeerChatListItem[] = [
    ...(showMessageResults && visibleRooms.length > 0 ? [{ kind: 'heading' as const, key: 'heading:chats', title: t('Chats') }] : []),
    ...visibleRooms.map((room) => ({ kind: 'room' as const, key: room.roomKey, room })),
    ...(showMessageResults
      ? [{ kind: 'heading' as const, key: 'heading:messages', title: messageResults.length > 0 ? t('Messages') : t('Searching messages...') }]
      : []),
    ...(isSearchingList ? messageResults : []).map((result) => ({ kind: 'message' as const, key: `message:${result.roomKey}:${result.id}`, result }))
  ]
  // The welcome room is the only place everyone is, so its member list is the
  // nearest thing PeerChat has to a directory. Nothing is uploaded anywhere for
  // this: it is the same list the room already keeps.
  // Someone blocked is not offered as a person to find. Nobody is listed
  // until a name is typed: finding one person needs no list of everyone.
  const directory = discoverQuery.trim()
    ? filterPeerChatMembers(
      directoryMembers
        .filter((member) => !member.self && !blockedPeers.some((blocked) => blocked.peerId === member.id)),
      discoverQuery
    ) as PeerChatMember[]
    : []
  const myInviteUrl = buildPeerChatDirectInviteUrl(profile?.key || '')
  // Only while Room info is open: a big room's thousands of people were
  // sorted again on every render of the chat. Closing, it keeps the last list,
  // so the sheet does not empty as it goes.
  if (showRoomInfo) {
    const heldOrder = activeRoom && roomInfoOrderRef.current?.roomKey === activeRoom.roomKey
      ? roomInfoOrderRef.current.keys
      : null
    roomInfoMembersRef.current = holdPeerChatMemberOrder(heldOrder, activeRoom?.members || [])
    roomInfoOrderRef.current = activeRoom ? { roomKey: activeRoom.roomKey, keys: roomInfoMembersRef.current.keys } : null
  }
  const roomInfoMembers = roomInfoMembersRef.current
  const visibleMembers = filterPeerChatMembers(
    roomInfoMembers.members,
    memberSearchQuery
  ) as PeerChatMember[]
  const visibleEmoji = useMemo(
    () => filterPeerChatEmojiEntries(PEERCHAT_EMOJI_ENTRIES, emojiSearchQuery),
    [emojiSearchQuery]
  )
  // Messaging someone offline is allowed. There is no server holding the
  // message, so it only moves while both sides are running.
  const offlineDirectPeer = activeRoom?.isDM && activeRoom.dmWith
    ? activeRoom.members.find((member) => member.id === activeRoom.dmWith && !member.online) || null
    : null
  // A block closes the conversation both ways, so the composer is shut whether
  // we blocked them or they blocked us.
  const blockedTheDirectMessage = Boolean(
    activeRoom?.isDM && activeRoom.dmWith &&
    blockedPeers.some((blocked) => blocked.peerId === activeRoom.dmWith)
  )
  const isDirectMessageBlocked = Boolean(
    activeRoom?.isDM && (activeRoom.blockedByPeer || blockedTheDirectMessage)
  )
  // The other person left the chat, so nothing sent here would reach them.
  const isDirectMessageLeft = Boolean(activeRoom?.isDM && activeRoom.leftByPeer && !isDirectMessageBlocked)
  const isDirectMessageClosed = isDirectMessageBlocked || isDirectMessageLeft
  // Nothing sent from here would be passed on, so the composer says so rather
  // than letting messages go nowhere.
  const isRemovedFromRoom = activeRoom?.removedByCreator === true
  // Files another app shared, once PeerChat is set up: the rules agreed to and
  // a name chosen. Until then the usual welcome comes first, and they wait.
  const shownShare = sharing?.batch ||
    (sharedFiles && isIntroReady && !showIntro && isInitialized && profile?.username ? sharedFiles : null)
  cancelShareRef.current = shownShare
    ? () => {
        cancelShare()
        return true
      }
    : null

  useEffect(() => {
    callRpcRef.current = onCallRpc
  }, [onCallRpc])

  useEffect(() => {
    let cancelled = false

    async function loadIntroState () {
      let completed = false
      try {
        if (PEERCHAT_INTRO_FILE.exists && PEERCHAT_INTRO_FILE.size <= PEERCHAT_INTRO_MAX_BYTES) {
          completed = parsePeerChatIntroState(await PEERCHAT_INTRO_FILE.text())
        }
      } catch (cause) {
        console.warn('Unable to load PeerChat intro state:', cause)
      }

      if (!cancelled) {
        setShowIntro(!completed)
        setIsIntroReady(true)
      }
    }

    void loadIntroState()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadUiState () {
      let restored = EMPTY_UI_STATE
      try {
        const response = await callBackend(RPC_PRIVATE_APP_FILE_READ, { name: PEERCHAT_UI_STATE_FILE })
        if (!response.ok) throw new Error(response.error || 'Unable to read the PeerChat UI state.')
        uiStateRead = true
        if (typeof response.text === 'string' && response.text.length <= PEERCHAT_UI_STATE_MAX_BYTES) {
          restored = parsePeerChatUiState(response.text) as PeerChatUiState
        }
      } catch (cause) {
        console.warn('Unable to load PeerChat UI state:', cause)
      }
      if (!cancelled) setRestoredUiState(restored)
    }

    void loadUiState()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      if (uiStateRestoredRef.current) persistPeerChatUiState(uiStateRef.current)
      void callRpcRef.current(RPC_PEERCHAT_SET_ACTIVE, { roomKey: null }).catch(() => {})
      mountedRef.current = false
      activeRoomRef.current = null
      if (pendingModalTimerRef.current) clearTimeout(pendingModalTimerRef.current)
      pendingModalTimerRef.current = null
      pendingModalRef.current = null
      for (const timer of [chatNoteTimerRef, highlightTimerRef, scrollRetryRef]) {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
      }
    }
  }, [])

  const callRpc = useCallback((command: number, data: object = {}) => {
    return callRpcRef.current(command, data)
  }, [])

  useEffect(() => {
    activeRoomRef.current = activeRoom
  }, [activeRoom])

  // Back to the chat list. Android keeps the keyboard up once the message box
  // it was typing into is gone, so it is put away first, while the box is
  // still there to let go of it.
  const showChatList = useCallback(() => {
    Keyboard.dismiss()
    setActiveRoom(null)
  }, [])

  // Leaving a chat is a back step of its own. The browser owns the gesture and
  // the Android button, so it is handed a way to take that step first.
  const leaveActiveRoom = useCallback(() => {
    // The send screen for shared files is a step of its own, over the list or
    // a chat, and back cancels it.
    if (cancelShareRef.current?.()) return true
    if (!activeRoomRef.current) return false
    setReplyTarget(null)
    setIsSearching(false)
    setSearchQuery('')
    showChatList()
    return true
  }, [showChatList])

  useEffect(() => {
    registerGoBack?.(leaveActiveRoom)
    return () => registerGoBack?.(null)
  }, [leaveActiveRoom, registerGoBack])

  useEffect(() => {
    onRoomOpenChange?.(Boolean(activeRoom) || Boolean(shownShare))
  }, [activeRoom, onRoomOpenChange, shownShare])

  // A tab on a chat is named after it, so two PeerChat tabs can be told apart.
  useEffect(() => {
    onRoomTitleChangeRef.current?.(activeRoom ? activeRoom.name : null)
  }, [activeRoom?.roomKey, activeRoom?.name])

  useEffect(() => () => onRoomOpenChange?.(false), [onRoomOpenChange])

  useEffect(() => {
    if (!moderationWarning) return
    const timer = setTimeout(() => setModerationWarning(null), 6000)
    return () => clearTimeout(timer)
  }, [moderationWarning])

  useEffect(() => {
    let cancelled = false
    const roomKey = activeRoom?.roomKey || null
    void callRpc(RPC_PEERCHAT_SET_ACTIVE, { roomKey })
      .then((response) => {
        if (!cancelled && mountedRef.current && response.ok && response.rooms) setRooms(response.rooms)
        if (roomKey && response.ok) return dismissPeerChatRoomNotifications(roomKey)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [activeRoom?.roomKey, callRpc])

  useEffect(() => {
    if (!uiStateRestoredRef.current) return

    if (composerRoomKeyRef.current) {
      draftsRef.current = setPeerChatDraft(draftsRef.current, composerRoomKeyRef.current, composer)
    }
    const nextState = {
      activeRoomKey: activeRoom?.roomKey || null,
      drafts: draftsRef.current,
      recentEmojis,
      tabRooms: setPeerChatTabRoom(uiStateRef.current.tabRooms, shownTabIdRef.current, activeRoom?.roomKey || null),
      replies: repliesRef.current
    }
    uiStateRef.current = nextState
    const timer = setTimeout(() => persistPeerChatUiState(nextState), UI_STATE_PERSIST_DELAY_MS)
    return () => clearTimeout(timer)
  }, [activeRoom?.roomKey, composer, recentEmojis, replyTarget])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && uiStateRestoredRef.current) {
        persistPeerChatUiState(uiStateRef.current)
      }
      const roomKey = state === 'active' ? activeRoomRef.current?.roomKey || null : null
      void callRpcRef.current(RPC_PEERCHAT_SET_ACTIVE, { roomKey })
        .then((response) => {
          if (roomKey && response?.ok) return dismissPeerChatRoomNotifications(roomKey)
        })
        .catch(() => {})
    })
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (!activeRoom) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectedMessageIds) {
        setSelectedMessageIds(null)
        return true
      }
      showChatList()
      setIsSearching(false)
      setSearchQuery('')
      return true
    })
    return () => subscription.remove()
  }, [activeRoom, selectedMessageIds, showChatList])

  // Picking belongs to the room it started in.
  useEffect(() => {
    setSelectedMessageIds(null)
    setIsForwardOpen(false)
  }, [activeRoom?.roomKey])

  // Switching to another PeerChat tab moves this screen to the chat that tab
  // was on, or to the list. Every tab used to show the last chat opened in any
  // of them. Before the saved state is read, the restore below does this.
  useEffect(() => {
    if (!uiStateRestoredRef.current || shownTabIdRef.current === tabId) return
    shownTabIdRef.current = tabId
    const roomKey = peerChatRoomForTab(uiStateRef.current, tabId)
    // A room that moved to a new key is where it went now.
    const shown = roomKey ? movedRoomsRef.current[roomKey] || roomKey : null
    const room = shown ? rooms.find((item) => item.roomKey === shown) || null : null
    if (room) {
      if (activeRoomRef.current?.roomKey !== room.roomKey) openRoom(room)
    } else {
      leaveActiveRoom()
    }
  }, [leaveActiveRoom, rooms, tabId])

  useEffect(() => {
    // Same wait as a room invite: a request cannot be sent without a name.
    if (!requestedPeerId || !isInitialized || !profile?.username) return
    onRequestedPeerHandled?.()
    const existing = rooms.find((room) => isPeerChatDirectRoomFor(room, requestedPeerId))
    if (existing) {
      openRoom(existing)
      return
    }
    // A link can come from anywhere, and a request shows them who you are.
    Alert.alert(
      t('Send a message request?'),
      t('They will see your name, bio and photo, and can accept it, decline it or block you.'),
      [
        { text: t('Not now'), style: 'cancel' },
        { text: t('Send request'), onPress: () => { void requestDirectMessage(requestedPeerId) } }
      ]
    )
  }, [isInitialized, onRequestedPeerHandled, profile?.username, requestedPeerId, rooms])

  useEffect(() => {
    // A profile is needed to join anything, so an invite tapped by somebody who
    // has not set a name waits for the welcome screen rather than being thrown
    // away. It used to clear the request and then fail the join, which left the
    // link doing nothing once they were finally through.
    if (!requestedRoomKey || !isInitialized || !profile?.username) return
    // A room key from a notification, or a whole invite from a link, which may
    // say who made the room. A room that moved is where it went now.
    const invite = parsePeerChatRoomInvite(requestedRoomKey)
    const shownKey = invite ? movedRoomsRef.current[invite.roomKey] || invite.roomKey : ''
    const room = rooms.find((item) => item.roomKey === shownKey)
    if (room) {
      openRoom(room)
      onRequestedRoomHandled()
      // In it already, and who made it still counts: PeerChat takes the
      // creator when it has none, and a proof over one it took on somebody's
      // word.
      if (invite?.creatorKey) void callRpcRef.current(RPC_PEERCHAT_ROOM_JOIN, peerChatJoinRequest(requestedRoomKey)).catch(() => {})
      return
    }

    // An invite to a room we are not in yet. Joining shows everyone there your
    // name, bio and photo, and a link can come from anywhere, so it asks.
    onRequestedRoomHandled()
    Alert.alert(
      t('Join this chat?'),
      t('Everyone in it will see your name, bio and photo, and can message you.'),
      [
        { text: t('Not now'), style: 'cancel' },
        { text: t('Join'), onPress: () => { void joinRoomByKey(requestedRoomKey) } }
      ]
    )
  }, [isInitialized, onRequestedRoomHandled, profile?.username, requestedRoomKey, rooms])

  useEffect(() => {
    let cancelled = false

    void callRpc(RPC_PEERCHAT_INIT, {})
      .then((response) => {
        if (cancelled) return
        if (!response.ok) throw new Error(response.error || t('Unable to start PeerChat.'))
        const nextProfile = response.profile || null
        setProfile(nextProfile)
        setProfileName(nextProfile?.username || '')
        setProfileBio(nextProfile?.bio || '')
        setProfileAvatar(nextProfile?.avatar || null)
        setLinkPreviewsEnabled(nextProfile?.linkPreview !== false)
        setRooms(response.rooms || [])
        movedRoomsRef.current = response.movedRooms || {}
        setPendingDirectMessages(response.pendingDirectMessages || [])
        setBlockedPeers(response.blockedPeers || [])
        versionRef.current = Number.isSafeInteger(response.version) ? response.version as number : -1
        setMissedTransfer(response.missedTransfer === true)
        setIsInitialized(true)
        setIsReady(true)
      })
      .catch((cause) => {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : String(cause))
        setIsReady(true)
      })

    return () => {
      cancelled = true
    }
  }, [callRpc])

  useEffect(() => {
    if (!isInitialized || !restoredUiState || uiStateRestoredRef.current) return

    const roomKeys = new Set(rooms.map((room) => room.roomKey))
    // A room that moved keeps its draft and its tabs, under its new key.
    const shownKey = (roomKey: string) => movedRoomsRef.current[roomKey] || roomKey
    const drafts = Object.fromEntries(
      Object.entries(restoredUiState.drafts || {})
        .map(([roomKey, draft]) => [shownKey(roomKey), draft])
        .filter(([roomKey]) => roomKeys.has(roomKey))
    )
    const replies: Record<string, PeerChatReply> = Object.fromEntries(
      Object.entries(restoredUiState.replies || {})
        .map(([roomKey, reply]) => [shownKey(roomKey), reply] as const)
        .filter(([roomKey]) => roomKeys.has(roomKey))
    )
    // The chat this tab was on. An invite being opened comes first.
    const savedRoomKey = requestedRoomKey ? null : peerChatRoomForTab(restoredUiState, tabId)
    const restoredRoomKey = savedRoomKey ? shownKey(savedRoomKey) : null
    const restoredRoom = restoredRoomKey
      ? rooms.find((room) => room.roomKey === restoredRoomKey) || null
      : null

    draftsRef.current = drafts
    repliesRef.current = replies
    composerRoomKeyRef.current = restoredRoom?.roomKey || null
    setComposer(restoredRoom ? drafts[restoredRoom.roomKey] || '' : '')
    setReplyTarget(restoredRoom ? replies[restoredRoom.roomKey] || null : null)
    if (restoredRoom) {
      versionRef.current = -1
      observedMessageIdsRef.current = null
      roomOpenedAtRef.current = Date.now()
      setMessages([])
      resetMessageScrollState()
      setActiveRoom({ members: [], ...restoredRoom })
    }
    setRecentEmojis(restoredUiState.recentEmojis || [])
    shownTabIdRef.current = tabId
    uiStateRef.current = {
      activeRoomKey: restoredRoom?.roomKey || null,
      drafts,
      recentEmojis: restoredUiState.recentEmojis || [],
      tabRooms: restoredUiState.tabRooms || {},
      replies
    }
    uiStateRestoredRef.current = true
  }, [isInitialized, restoredUiState, rooms])

  const refreshRoom = useCallback(async (force = false) => {
    const room = activeRoomRef.current
    if (!room) return
    // One already running may have read the room before a message was sent,
    // so this one runs again after it rather than being dropped.
    if (pollInFlightRef.current) {
      refreshAgainRef.current = refreshAgainRef.current || force || 'poll'
      return
    }
    pollInFlightRef.current = true
    const sentBefore = sentCountRef.current
    // Further back than a chat opens with only while reaching for an older
    // message, and from then on while the chat is open.
    const limit = historyLimitRef.current

    const held = picturesRef.current.roomKey === room.roomKey ? picturesRef.current : null
    try {
      const response = await callRpc(RPC_PEERCHAT_SNAPSHOT, {
        roomKey: room.roomKey,
        version: force ? -1 : versionRef.current,
        ...(limit > DEFAULT_HISTORY_MESSAGES && { limit }),
        ...(!force && messagesTagRef.current && { messagesTag: messagesTagRef.current }),
        ...(held && { picturesTag: held.tag })
      })
      if (!response.ok) throw new Error(response.error || t('Unable to refresh PeerChat room.'))
      if (!mountedRef.current || activeRoomRef.current?.roomKey !== room.roomKey) return

      // A room that moved answers as the room it went to, so this is where the
      // tab goes on.
      if (response.movedRooms) movedRoomsRef.current = response.movedRooms
      if (response.rooms) setRooms(response.rooms)
      // Gone from this phone while open: left on another of your devices, or
      // given up for the copy the other person offered of the same chat.
      if (response.room === null) {
        showChatList()
        setMessages([])
        setReplyTarget(null)
        setIsSearching(false)
        setSearchQuery('')
        clearReadError()
        return
      }
      if (response.pictures && response.picturesTag) {
        picturesRef.current = { roomKey: room.roomKey, tag: response.picturesTag, pictures: response.pictures }
      }
      if (response.room) {
        const pictures = picturesRef.current.roomKey === room.roomKey ? picturesRef.current.pictures : {}
        setActiveRoom({
          ...response.room,
          members: response.room.members.map((member) => (pictures[member.id] ? { ...member, avatar: pictures[member.id] } : member))
        })
      }
      // A snapshot read before our own message went out would take that
      // message off the screen until the next poll. The refresh queued by the
      // send brings a newer one.
      const stale = sentCountRef.current !== sentBefore
      if (Array.isArray(response.messages) && !stale) {
        const previousIds = observedMessageIdsRef.current
        if (previousIds && soundsEnabled) {
          const hasNewRemoteMessage = response.messages.some((message) => (
            !message.self &&
            !message.system &&
            !previousIds.has(message.id) &&
            message.timestamp >= roomOpenedAtRef.current
          ))
          // Someone reacting to one of your messages pops. Reactions to
          // other people's messages make no sound.
          const previousReactions = observedReactionsRef.current
          const hasNewReaction = response.messages.some((message) => (
            message.self && (previousReactions.get(message.id) ?? Infinity) < countOthersReactions(message)
          ))
          if (hasNewRemoteMessage) {
            playPeerChatSound('receive', require('../../assets/sounds/peerchat/receive.mp3'))
          } else if (hasNewReaction) {
            playPeerChatSound('pop', require('../../assets/sounds/peerchat/pop.mp3'))
          }
        }
        observedMessageIdsRef.current = new Set(response.messages.map((message) => message.id))
        observedReactionsRef.current = new Map(response.messages.map((message) => [message.id, countOthersReactions(message)]))
        hasOlderRef.current = response.hasOlder === true
        // Read as far back as asked, and not by a refresh that started before.
        historyLoadedRef.current = limit === historyLimitRef.current
        messagesTagRef.current = response.messagesTag || ''
        setMessages(response.messages)
      }
      if (Number.isSafeInteger(response.version)) versionRef.current = response.version as number
      clearReadError()
    } catch (cause) {
      if (mountedRef.current && activeRoomRef.current?.roomKey === room.roomKey) {
        showError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      pollInFlightRef.current = false
      const again = refreshAgainRef.current
      refreshAgainRef.current = false
      if (again && mountedRef.current) void refreshRoomRef.current(again === true)
    }
  }, [callRpc, soundsEnabled])
  const refreshRoomRef = useRef(refreshRoom)
  refreshRoomRef.current = refreshRoom

  useEffect(() => {
    if (!activeRoom) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const poll = async () => {
      if (cancelled) return
      if (AppState.currentState === 'active') await refreshRoom()
      if (!cancelled) timer = setTimeout(poll, POLL_INTERVAL_MS)
    }
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshRoom(true)
    })
    void refreshRoom(true).finally(() => {
      if (!cancelled) timer = setTimeout(poll, POLL_INTERVAL_MS)
    })

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      appStateSubscription.remove()
    }
  }, [activeRoom?.roomKey, refreshRoom])

  // The backend says the moment anything changes, so a message shows up
  // straight away rather than on the next poll. Polling stays as the fallback.
  // Heard here, not through the app's root, which drew the whole browser again
  // each time. A big room changes many times a second, so it is read at most
  // once each CHANGE_READ_GAP_MS, the first change at once.
  useEffect(() => {
    const stop = onBackendRequest((request) => {
      if (request.command !== RPC_APP_PEERCHAT_CHANGED || changeTimerRef.current) return
      changeTimerRef.current = setTimeout(() => {
        changeTimerRef.current = null
        lastChangeReadRef.current = Date.now()
        void refreshRoomRef.current()
      }, Math.max(0, lastChangeReadRef.current + CHANGE_READ_GAP_MS - Date.now()))
    })
    return () => {
      stop()
      if (changeTimerRef.current) clearTimeout(changeTimerRef.current)
      changeTimerRef.current = null
    }
  }, [])

  // A message to show: scrolled to and marked once it is loaded, with twice as
  // many older messages read in each time it is not, as far back as a room
  // keeps. See jumpToMessage.
  useEffect(() => {
    const target = jumpTargetRef.current
    if (!target || target.roomKey !== activeRoom?.roomKey || !historyLoadedRef.current) return
    const index = displayedMessages.findIndex((message) => message.id === target.messageId)
    if (index >= 0) {
      jumpTargetRef.current = null
      showMessageAt(index, target.messageId)
      return
    }
    if (hasOlderRef.current && historyLimitRef.current < MAX_HISTORY_MESSAGES) {
      historyLimitRef.current = Math.min(MAX_HISTORY_MESSAGES, historyLimitRef.current * 2)
      historyLoadedRef.current = false
      void refreshRoom(true)
      return
    }
    jumpTargetRef.current = null
    showChatNote(t('That message is not on this phone.'))
  }, [activeRoom?.roomKey, displayedMessages, jumpRequest, refreshRoom])

  useEffect(() => {
    if (!isReady || activeRoom) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const refreshRooms = async () => {
      if (cancelled || roomListPollInFlightRef.current || AppState.currentState !== 'active') return
      roomListPollInFlightRef.current = true
      try {
        // Nothing comes back when nothing changed since that version.
        const response = await callRpc(RPC_PEERCHAT_ROOMS, { version: versionRef.current })
        if (!response.ok) throw new Error(response.error || t('Unable to refresh PeerChat rooms.'))
        if (cancelled || !mountedRef.current) return
        if (Number.isSafeInteger(response.version)) versionRef.current = response.version as number
        if (!response.rooms) return
        if (response.profile) setProfile((current) => mergePeerChatProfile(current, response.profile))
        setMissedTransfer(response.missedTransfer === true)
        setRooms(response.rooms)
        setPendingDirectMessages(response.pendingDirectMessages || [])
        setBlockedPeers(response.blockedPeers || [])
      } catch (cause) {
        if (!cancelled && mountedRef.current) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      } finally {
        roomListPollInFlightRef.current = false
      }
    }

    const schedule = () => {
      if (!cancelled) timer = setTimeout(async () => {
        await refreshRooms()
        schedule()
      }, ROOM_LIST_POLL_INTERVAL_MS)
    }
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshRooms()
    })
    schedule()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      appStateSubscription.remove()
    }
  }, [activeRoom, callRpc, isReady])

  // The chat list's search reads what was said in every chat too, from what
  // this phone keeps, once typing pauses. Nothing is sent to anyone.
  const isRoomOpen = Boolean(activeRoom)
  useEffect(() => {
    const query = roomSearchQuery.trim()
    if (isRoomOpen || !query) {
      setMessageResults([])
      setIsSearchingMessages(false)
      return
    }
    let cancelled = false
    setIsSearchingMessages(true)
    const timer = setTimeout(() => {
      void callRpc(RPC_PEERCHAT_SEARCH, { query })
        .then((response) => {
          if (!cancelled && mountedRef.current) setMessageResults(response.ok ? response.results || [] : [])
        })
        .catch(() => {
          if (!cancelled && mountedRef.current) setMessageResults([])
        })
        .finally(() => {
          if (!cancelled && mountedRef.current) setIsSearchingMessages(false)
        })
    }, MESSAGE_SEARCH_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [callRpc, isRoomOpen, roomSearchQuery])

  // Opens the chat a found message is in, at that message.
  function openSearchResult (result: PeerChatSearchResult) {
    const room = rooms.find((candidate) => candidate.roomKey === result.roomKey)
    if (!room) return
    openRoom(room)
    jumpTargetRef.current = { roomKey: room.roomKey, messageId: result.id }
    setJumpRequest((current) => current + 1)
  }

  async function saveProfile () {
    const response = await callRpc(RPC_PEERCHAT_PROFILE_SET, {
      username: profileName,
      bio: profileBio,
      avatar: profileAvatar,
      linkPreview: linkPreviewsEnabled
    })
    if (!response.ok || !response.profile) {
      throw new Error(response.error || t('Unable to save PeerChat name.'))
    }
    if (!mountedRef.current) return
    setProfile(response.profile)
    setProfileName(response.profile.username)
    setProfileBio(response.profile.bio || '')
    setProfileAvatar(response.profile.avatar || null)
    setLinkPreviewsEnabled(response.profile.linkPreview !== false)
  }

  const profileDraft = { name: profileName, bio: profileBio, avatar: profileAvatar, linkPreview: linkPreviewsEnabled }

  function resetProfileDraft () {
    if (!profile) return
    setProfileName(profile.username)
    setProfileBio(profile.bio || '')
    setProfileAvatar(profile.avatar || null)
    setLinkPreviewsEnabled(profile.linkPreview !== false)
  }

  function openPeerChatSettings () {
    resetProfileDraft()
    setSettingsPage('main')
    setShowPeerChatSettings(true)
  }

  function saveSettings () {
    void runAction(async () => {
      await saveProfile()
      setShowPeerChatSettings(false)
    })
  }

  // Closing settings or Edit room with something changed asks first, so a new
  // picture is not lost to a tap beside the sheet. One still on its way from
  // the photo library counts, and Save waits for it.
  function askToSave (what: 'profile' | 'room', discard: () => void) {
    Alert.alert(t('Save your changes?'), undefined, [
      { text: t('Discard'), style: 'destructive', onPress: () => { pictures.drop(); discard() } },
      { text: t('Save'), onPress: () => setSaveNext(what) }
    ], { cancelable: true })
  }

  useEffect(() => {
    if (!saveNext || isBusy) return
    setSaveNext(null)
    if (saveNext === 'profile' && showPeerChatSettings) saveSettings()
    if (saveNext === 'room') saveRoomDraft()
  }, [isBusy, saveNext])

  function closePeerChatSettings () {
    if (!pictures.coming() && (!profile || !profileDraftChanged(profile, profileDraft))) {
      setShowPeerChatSettings(false)
      return
    }
    askToSave('profile', () => {
      resetProfileDraft()
      setShowPeerChatSettings(false)
    })
  }

  function closeRoomDraft () {
    if (!pictures.coming() && !roomDraftChanged(savedRoomDraftRef.current, roomDraft)) {
      setRoomDraft(null)
      return
    }
    askToSave('room', () => setRoomDraft(null))
  }

  function showError (message: string) {
    errorShownAtRef.current = Date.now()
    setError(message)
  }

  function clearReadError () {
    if (Date.now() - errorShownAtRef.current < ERROR_MIN_VISIBLE_MS) return
    setError(null)
  }

  async function runAction (action: () => Promise<void>) {
    if (actionInFlightRef.current) return
    actionInFlightRef.current = true
    setIsBusy(true)
    setError(null)
    try {
      await action()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      if (mountedRef.current) {
        if (message.startsWith('Message blocked:')) {
          setModerationWarning(message.replace(/^Message blocked:\s*/, ''))
        } else {
          showError(message)
        }
        onStatus(message)
      }
    } finally {
      actionInFlightRef.current = false
      if (mountedRef.current) setIsBusy(false)
    }
  }

  function changeNotifications () {
    void runAction(async () => {
      const enabled = !notificationsEnabled
      if (await onNotificationsEnabledChange(enabled)) {
        onStatus(enabled ? t('PeerChat notifications enabled') : t('PeerChat notifications disabled'))
        if (enabled) await offerBatteryExemption()
        return
      }
      if (!enabled) throw new Error(t('Unable to save notification preference.'))
      if (!await isPeerChatNotificationBlocked()) {
        onStatus(t('PeerChat notifications stay off'))
        return
      }
      Alert.alert(
        t('Notifications are turned off'),
        t('{system} is blocking alerts for PeerSky, so PeerChat cannot tell you about new messages. You can turn them back on in Settings.', { system: Platform.OS === 'ios' ? 'iOS' : 'Android' }),
        [
          { text: t('Not now'), style: 'cancel' },
          { text: t('Open settings'), onPress: () => void openPeerChatNotificationSettings() }
        ]
      )
    })
  }

  // Android only. Without the exemption the system puts PeerSky to sleep after
  // a day or two of not opening it, and the peer silently drops offline.
  async function offerBatteryExemption () {
    if (Platform.OS !== 'android') return
    if (await isPeerChatBatteryUnrestricted()) return

    // Samsung layers its own sleeping-apps list on top of Android's, in a
    // different place, so that sentence only earns its space on a Samsung.
    const isSamsung = /samsung/i.test(Platform.constants?.Manufacturer || '')
    const samsungHint = isSamsung
      ? `\n\n${t('On this phone also open Battery, Background usage limits, and take PeerSky out of Sleeping apps.')}`
      : ''

    Alert.alert(
      t('Keep PeerChat reachable'),
      `${t('Android puts apps it thinks are unused to sleep, which takes you offline for everyone. Setting PeerSky to unrestricted keeps messages arriving.')}${samsungHint}`,
      [
        { text: t('Not now'), style: 'cancel' },
        {
          text: t('Open settings'),
          onPress: () => void openPeerChatBatterySettings().catch(() => onStatus(t('Unable to open battery settings')))
        }
      ]
    )
  }

  function changeNotificationSounds () {
    const enabled = !soundsEnabled
    if (!onSoundsEnabledChange(enabled)) {
      setError(t('Unable to save notification sound preference.'))
      return
    }
    onStatus(enabled ? t('PeerChat notification sound enabled') : t('PeerChat notification sound disabled'))
  }

  function chooseAvatar (current: string | null, onChange: (avatar: string | null) => void) {
    if (isBusy) return
    const select = (source: UploadSource) => void runAction(() => pictures.run({
      // A profile picture is broadcast to everyone in your rooms, so it goes
      // through the same gate as an attachment.
      choose: async () => {
        const [asset] = await pickUploads({ source, type: 'image/*' })
        if (asset && asset.size > MAX_PEERCHAT_AVATAR_SOURCE_BYTES) {
          throw new Error(t('Choose an image smaller than 25 MB.'))
        }
        return asset?.uri
      },
      makeSmaller: makeAvatar,
      current,
      onChange: (avatar: string | null) => { if (mountedRef.current) onChange(avatar) }
    }))

    // From the photo library, the camera or a file, as an attachment can be.
    // Only files were offered, so a picture had to be saved to Files first.
    // Android shows at most three buttons and drops the rest, so there Back is
    // the way out instead of Cancel.
    const chooseSource = () => Alert.alert(t('Chat image'), undefined, [
      ...(Platform.OS === 'android' ? [] : [{ text: t('Cancel'), style: 'cancel' as const }]),
      { text: t('Photo library'), onPress: () => select('library') },
      { text: t('Take a photo'), onPress: () => select('camera') },
      { text: t('Choose file'), onPress: () => select('files') }
    ], { cancelable: true })

    if (!current) {
      chooseSource()
      return
    }
    Alert.alert(t('Chat image'), t('Choose a new image or remove the current one.'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Remove'), style: 'destructive', onPress: () => onChange(null) },
      { text: t('Choose image'), onPress: chooseSource }
    ])
  }

  function openRoom (room: PeerChatListedRoom) {
    // Whatever was over the list belongs to the list. A sheet left open sat on
    // top of the room you had just opened.
    setIsRequestsOpen(false)
    // Each chat keeps what you had typed in it until you send it.
    if (composerRoomKeyRef.current !== room.roomKey) setComposer(draftsRef.current[room.roomKey] || '')
    composerRoomKeyRef.current = room.roomKey
    // And what it replies to.
    setReplyTarget(repliesRef.current[room.roomKey] || null)
    versionRef.current = -1
    observedMessageIdsRef.current = null
    roomOpenedAtRef.current = Date.now()
    // With its newest messages. A message to show in it is set after this,
    // by whatever opened it.
    jumpTargetRef.current = null
    historyLimitRef.current = DEFAULT_HISTORY_MESSAGES
    hasOlderRef.current = false
    historyLoadedRef.current = false
    setHighlightedMessageId(null)
    setMessages([])
    setIsSearching(false)
    setSearchQuery('')
    setShowRoomInfo(false)
    setMemberSearchQuery('')
    setShowComposerEmoji(false)
    setEmojiSearchQuery('')
    resetMessageScrollState()
    // From the list it has no people yet: they come with its first read.
    setActiveRoom({ members: [], ...room })
    setRooms((current) => current.map((item) => item.roomKey === room.roomKey
      ? { ...item, unreadCount: 0, unreadMentions: 0 }
      : item))
    setError(null)
    onStatus(t('Opened PeerChat room {name}', { name: room.name }))
  }

  function insertComposerEmoji (emoji: string) {
    setComposer((current) => `${current}${emoji}`)
    setRecentEmojis((current) => recordRecentEmoji(current, emoji))
    setEmojiSearchQuery('')
    setShowComposerEmoji(false)
  }

  function resetMessageScrollState () {
    isNearMessageBottomRef.current = true
    setShowScrollToLatest(false)
  }

  function showLatestMessages () {
    resetMessageScrollState()
    messageListRef.current?.scrollToOffset({ animated: true, offset: 0 })
  }

  // Where the chat is, at every move and where each one ends: scroll events
  // come a tenth of a second apart, and the last may not come at all.
  function noteMessageScroll (offset: number) {
    messagesMovedAtRef.current = Date.now()
    if (isSearching) return
    const nearBottom = offset <= 80
    if (nearBottom === isNearMessageBottomRef.current) return
    isNearMessageBottomRef.current = nearBottom
    setShowScrollToLatest(!nearBottom)
  }

  /**
   * Asking one person for a direct message, from a scanned code or a link.
   *
   * A code names their whole key, and the request goes to that key alone. An
   * older one has only the short id, which the request goes by instead.
   *
   * Their name comes from whatever the welcome room already knows, and falls
   * back to the id, because a code can be scanned before their profile has
   * reached this device.
   */
  async function requestDirectMessage (peer: string) {
    const { id: peerId, key: peerKey } = splitPeerChatDirectPeer(peer)
    if (!peerId) return
    if (peerId === profile?.id) {
      onStatus(t('That is your own code'))
      return
    }
    await runAction(async () => {
      // Their name, bio and picture from wherever this phone has met them.
      const response = await callRpc(RPC_PEERCHAT_DM_CREATE, { peerId, peerKey })
      if (!response.ok || !response.room || !response.rooms) {
        throw new Error(response.error || t('Unable to send that message request.'))
      }
      if (!mountedRef.current) return
      setRooms(response.rooms)
      openRoom(response.room)
      onStatus(t('Message request sent to {name}', { name: response.room.name || peerId }))
    })
  }

  function openDiscover () {
    setDiscoverQuery('')
    setIsDiscoverOpen(true)
    // Lists leave each room's people out, so the welcome room's are asked
    // for here, once.
    void callRpc(RPC_PEERCHAT_ROOMS, { members: PRE_JOINED_PEERCHAT_ROOM_KEY })
      .then((response) => {
        if (!mountedRef.current) return
        setDirectoryMembers(response.rooms?.find((room) => room.roomKey === PRE_JOINED_PEERCHAT_ROOM_KEY)?.members || [])
      })
      .catch(() => {})
  }

  function startDirectMessageFromDiscover (member: PeerChatMember) {
    replaceModal(() => setIsDiscoverOpen(false), () => startDirectMessage(member))
  }

  function startDirectMessage (member: PeerChatMember) {
    if (member.self || isBusy) return
    void runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_DM_CREATE, {
        peerId: member.id,
        username: member.username,
        bio: member.bio,
        avatar: member.avatar
      })
      if (!response.ok || !response.room || !response.rooms) {
        throw new Error(response.error || t('Unable to start direct message.'))
      }
      if (!mountedRef.current) return
      setRooms(response.rooms)
      openRoom(response.room)
      // Another device of someone you already talk to opens that chat instead.
      if (response.room.pendingAcceptance) onStatus(t('Message request sent to {name}', { name: member.username }))
    })
  }

  // iOS presents every React Native Modal as its own view controller, so
  // opening a second one while the first is still on screen throws
  // "Attempt to present ... which is already presenting" and then takes the
  // Fabric view registry down with it. Hand over only once the first sheet has
  // finished dismissing. Android stacks modals fine and goes straight through.
  function flushPendingModal () {
    if (pendingModalTimerRef.current) {
      clearTimeout(pendingModalTimerRef.current)
      pendingModalTimerRef.current = null
    }
    const open = pendingModalRef.current
    pendingModalRef.current = null
    if (open) open()
  }

  function replaceModal (close: () => void, open: () => void) {
    close()
    if (Platform.OS !== 'ios') {
      open()
      return
    }
    pendingModalRef.current = open
    // onDismiss never fires if the sheet was closed before it finished
    // presenting, so do not rely on it alone.
    pendingModalTimerRef.current = setTimeout(flushPendingModal, SHEET_HANDOVER_MS)
  }

  function openMessageSenderProfile (message: PeerChatMessage) {
    const member = activeRoom?.members.find((candidate) => candidate.id === message.sender)
    setProfileTarget(member || {
      id: message.sender,
      username: message.senderName,
      bio: activeRoom?.isDM && activeRoom.dmWith === message.sender ? activeRoom.bio : '',
      avatar: activeRoom?.isDM && activeRoom.dmWith === message.sender ? activeRoom.avatar : null,
      self: message.self,
      online: false
    })
  }

  // A mention opens the profile of whoever it names, as a sender's name does.
  // "@ada@mobile" is ada's phone; "@ada" with no such member finds ada on any
  // of their devices.
  function openMentionProfile (mention: string) {
    if (!activeRoom) return
    const name = mention.replace(/^@/, '').toLowerCase()
    const members = activeRoom.members
    const member = members.find((candidate) => candidate.username.toLowerCase() === name) ||
      members.find((candidate) => personName(candidate.username).toLowerCase() === personName(name))
    if (member) {
      setProfileTarget(member)
      return
    }
    if (profile && profile.username.toLowerCase() === name) {
      setProfileTarget({ id: profile.id, username: profile.username, bio: profile.bio || '', avatar: profile.avatar || null, self: true, online: true })
      return
    }
    // Someone past the member list's first 100 who wrote here.
    const written = messageFromMentioned(messages, mention)
    if (written) openMessageSenderProfile(written)
  }

  function viewProfileAvatar (member: PeerChatMember) {
    if (!member.avatar) return
    const avatar = member.avatar
    replaceModal(
      () => setProfileTarget(null),
      () => setMediaTarget({ kind: 'image', label: t("{name}'s avatar", { name: member.username }), uri: avatar })
    )
  }

  // A room's picture was only ever shown small in Room info, with no way to
  // see it full size as desktop does.
  function viewRoomPicture (name: string, picture: string | null) {
    if (!picture) return
    replaceModal(
      () => setShowRoomInfo(false),
      () => setMediaTarget({ kind: 'image', label: name, uri: picture })
    )
  }

  /**
   * Changing a room, which only the person who made it can do: its picture,
   * name, description, link and moderation. The change is signed and goes to
   * everyone in the room, who all see it. See backend/peerchat/room-details.mjs.
   */
  function openEditRoom () {
    const room = activeRoomRef.current
    if (!room || !canEditRoom(room)) return
    const draft: PeerChatRoomDraft = {
      roomKey: room.roomKey,
      name: room.name || '',
      bio: room.bio || '',
      link: room.link || '',
      avatar: room.avatar || null,
      checks: roomChecksOf(room.moderation),
      spamRateLimit: room.moderation?.spamRateLimit || 10
    }
    savedRoomDraftRef.current = draft
    replaceModal(() => setShowRoomInfo(false), () => setRoomDraft(draft))
  }

  // A room's check switches, in the create form and Edit room. P2P Republic
  // keeps its link and picture checks on, so its Edit room leaves them out.
  function renderRoomChecks (checks: RoomChecks, onChange: (checks: RoomChecks) => void, republic = false) {
    const shown = ROOM_CHECKS.filter((check) => !(republic && check.keptOnInRepublic))
    return (
      <>
        {shown.map((check) => (
          <Pressable
            key={check.key}
            accessibilityRole='switch'
            accessibilityState={{ checked: checks[check.key] }}
            onPress={() => onChange({ ...checks, [check.key]: !checks[check.key] })}
            style={[styles.preferenceRow, { backgroundColor: colors.input }]}
          >
            <View style={styles.preferenceCopy}>
              <Text style={[styles.memberName, { color: colors.text }]}>{tKey(check.label)}</Text>
              <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{tKey(check.detail)}</Text>
            </View>
            <Text style={[styles.preferenceState, { color: checks[check.key] ? colors.accent : colors.muted }]}>{checks[check.key] ? t('On') : t('Off')}</Text>
          </Pressable>
        ))}
        {!republic && (
          <Text style={[styles.helper, { color: colors.muted }]}>
            {t('Off lets people send them here. Pictures that look explicit, violent or graphic still arrive hidden, with Show anyway.')}
          </Text>
        )}
      </>
    )
  }

  function changeRoomDraft (change: Partial<PeerChatRoomDraft>) {
    setRoomDraft((current) => (current ? { ...current, ...change } : current))
  }

  function saveRoomDraft () {
    const draft = roomDraft
    if (!draft || !draft.name.trim() || isBusy) return
    void runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_ROOM_UPDATE, {
        roomKey: draft.roomKey,
        name: draft.name,
        bio: draft.bio,
        link: draft.link,
        avatar: draft.avatar,
        moderation: {
          ...draft.checks,
          spamRateLimit: draft.spamRateLimit
        }
      })
      if (!response.ok || !response.room) throw new Error(response.error || t('Unable to save the room.'))
      if (!mountedRef.current) return
      // Straight from the answer, so the header, Room info and the chat list
      // show it at once.
      const saved = response.room
      if (activeRoomRef.current?.roomKey === saved.roomKey) setActiveRoom(saved)
      if (response.rooms) setRooms(response.rooms)
      setRoomDraft(null)
      onStatus(t('Room saved'))
    })
  }

  // Sorted afresh each time it opens, and held while it is open.
  function openRoomInfo () {
    roomInfoOrderRef.current = null
    setShowRoomInfo(true)
  }

  function openHeaderDetails () {
    if (!activeRoom?.isDM) {
      openRoomInfo()
      return
    }
    const peer = activeRoom.members.find((member) => !member.self && (
      !activeRoom.dmWith || member.id === activeRoom.dmWith
    ))
    if (peer) {
      setProfileTarget(peer)
      return
    }
    if (activeRoom.dmWith) {
      setProfileTarget({
        id: activeRoom.dmWith,
        username: activeRoom.name,
        bio: activeRoom.bio,
        avatar: activeRoom.avatar,
        self: false,
        online: false
      })
      return
    }
    openRoomInfo()
  }

  /**
   * Blocking whoever is asking, from the request itself.
   *
   * Declining only answers this one request, so somebody determined just asks
   * again. Blocking drops the request and stops the next one, which is the
   * thing you actually want when it is the third time.
   */
  function blockDirectMessageRequest (invite: PeerChatDirectInvite) {
    if (isBusy) return
    Alert.alert(
      t('Block {name}?', { name: invite.fromUsername }),
      t('Their request goes away and they cannot send another. You can unblock them in settings.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Block'),
          style: 'destructive',
          onPress: () => void runAction(async () => {
            const response = await callRpc(RPC_PEERCHAT_BLOCK, {
              peerId: invite.fromId,
              username: invite.fromUsername
            })
            if (!response.ok) throw new Error(response.error || t('Unable to block this person.'))
            if (!mountedRef.current) return
            setPendingDirectMessages(response.pendingDirectMessages || [])
            if (response.blockedPeers) setBlockedPeers(response.blockedPeers)
            onStatus(t('{name} blocked', { name: invite.fromUsername }))
          })
        }
      ]
    )
  }

  function respondToDirectMessage (invite: PeerChatDirectInvite, accept: boolean) {
    if (isBusy) return
    void runAction(async () => {
      // Accepting joins the conversation, which takes a moment. The button
      // shows it is working until the chat opens.
      if (accept) {
        acceptingInviteRef.current = invite
        setAcceptingRoomKey(invite.roomKey)
      }
      try {
        const response = await callRpc(accept ? RPC_PEERCHAT_DM_ACCEPT : RPC_PEERCHAT_DM_REJECT, {
          roomKey: invite.roomKey
        })
        if (!response.ok) throw new Error(response.error || t('Unable to respond to message request.'))
        if (!mountedRef.current) return
        setPendingDirectMessages(response.pendingDirectMessages || [])
        if (response.rooms) setRooms(response.rooms)
        if (accept && response.room) openRoom(response.room)
        onStatus(accept ? t('Message request accepted') : t('Message request declined'))
      } finally {
        if (accept) acceptingInviteRef.current = null
        if (accept && mountedRef.current) setAcceptingRoomKey(null)
      }
    })
  }

  function createRoom () {
    void runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_ROOM_CREATE, {
        name: roomName,
        bio: roomBio,
        link: roomLink,
        avatar: roomAvatar,
        moderation: {
          ...roomChecks,
          spamRateLimit: roomSpamRateLimit
        }
      })
      if (!response.ok || !response.room) {
        throw new Error(response.error || t('Unable to create PeerChat room.'))
      }
      if (!mountedRef.current) return
      // In the backend's order, pinned rooms first. Put at the very top, the
      // new room moved down on the next refresh, under a finger reaching for it.
      setRooms((current) => response.rooms || [response.room as PeerChatRoom, ...current])
      setRoomName('')
      setRoomBio('')
      setRoomLink('')
      setRoomAvatar(null)
      setRoomChecks(roomChecksOf(null))
      setRoomSpamRateLimit(10)
      // The form has done its job. Leaving it open means coming back from the
      // room to a half-filled panel that looks like nothing happened.
      setLandingAction(null)
      openRoom(response.room)
      onStatus(t('PeerChat room created'))
    })
  }

  // Shared by the Join button, an invite link and a scanned QR code. A function
  // declaration so the invite effect above can call it. Takes a room key or a
  // whole invite, which may say who made the room.
  async function joinRoomByKey (invite: string) {
    await runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_ROOM_JOIN, peerChatJoinRequest(invite))
      if (!response.ok || !response.room) {
        throw new Error(response.error || t('Unable to join PeerChat room.'))
      }
      if (!mountedRef.current) return
      setRooms((current) => response.rooms || [
        response.room as PeerChatRoom,
        ...current.filter((room) => room.roomKey !== response.room?.roomKey)
      ])
      setJoinKey('')
      setLandingAction(null)
      openRoom(response.room)
      onStatus(t('PeerChat room joined'))
    })
  }

  // The person on the other end of a direct message, as a member, so the block
  // and report the profile already has work from the chat list too.
  function directMessagePeer (room: PeerChatListedRoom | null): PeerChatMember | null {
    if (!room?.isDM || !room.dmWith) return null
    return {
      id: room.dmWith,
      username: room.name || room.dmWith,
      bio: room.bio || '',
      avatar: room.avatar || null,
      self: false,
      online: false
    }
  }

  function isMemberBlocked (member: PeerChatMember | null) {
    if (!member) return false
    return blockedPeers.some((blocked) => blocked.peerId === member.id)
  }

  // A block takes everything they send out of view at once. Blocking and
  // reporting together is one tap, since someone worth blocking is often
  // worth telling us about.
  function confirmBlockPeer (
    member: PeerChatMember,
    from: PeerChatListedRoom | null = activeRoom,
    message: PeerChatMessage | null = null
  ) {
    setProfileTarget(null)
    Alert.alert(
      t('Block {name}?', { name: member.username }),
      t('You will not see anything they send, in any chat, and they cannot message you directly. You can unblock them in PeerChat settings.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Block and report'),
          onPress: () => {
            void blockMember(member)
            void reportMember(member, from, message)
          }
        },
        { text: t('Block'), style: 'destructive', onPress: () => void blockMember(member) }
      ]
    )
  }

  async function blockMember (member: PeerChatMember) {
    setProfileTarget(null)
    await runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_BLOCK, { peerId: member.id, username: member.username })
      if (!response.ok) throw new Error(response.error || t('Unable to block this person.'))
      if (!mountedRef.current) return
      setBlockedPeers(response.blockedPeers || [])
      setPendingDirectMessages(response.pendingDirectMessages || [])
      versionRef.current = -1
      onStatus(t('Blocked {name}', { name: member.username }))
    })
  }

  async function unblockPeerId (peerId: string, username: string) {
    setProfileTarget(null)
    await runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_UNBLOCK, { peerId })
      if (!response.ok) throw new Error(response.error || t('Unable to unblock this person.'))
      if (!mountedRef.current) return
      setBlockedPeers(response.blockedPeers || [])
      versionRef.current = -1
      onStatus(t('Unblocked {name}', { name: username }))
    })
  }

  async function unblockMember (member: PeerChatMember) {
    await unblockPeerId(member.id, member.username)
  }

  // There is no account on a server, but a profile made here can be unmade
  // here, everything that came with it included.
  function confirmDeleteProfile () {
    Alert.alert(
      t('Delete your PeerChat profile?'),
      t('This removes your name, bio and photo, every chat with its messages and files, and your blocks from this device. Each room sees you leave. Messages you already sent stay with the people who got them. This cannot be undone.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Delete'), style: 'destructive', onPress: () => void deleteProfile() }
      ]
    )
  }

  async function deleteProfile () {
    await runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_DELETE_PROFILE, {})
      if (!response.ok) throw new Error(response.error || t('Unable to delete your PeerChat profile.'))
      const fresh = await callRpc(RPC_PEERCHAT_INIT, {})
      if (!mountedRef.current) return
      setShowPeerChatSettings(false)
      showChatList()
      setProfile(fresh.profile || null)
      setProfileName('')
      setProfileBio('')
      setProfileAvatar(null)
      setRooms(fresh.rooms || [])
      setPendingDirectMessages(fresh.pendingDirectMessages || [])
      setBlockedPeers(fresh.blockedPeers || [])
      draftsRef.current = {}
      repliesRef.current = {}
      composerRoomKeyRef.current = null
      setComposer('')
      setReplyTarget(null)
      // The chat every tab was on, kept by its key, goes with the rest.
      uiStateRef.current = { ...uiStateRef.current, activeRoomKey: null, drafts: {}, tabRooms: {}, replies: {} }
      persistPeerChatUiState(uiStateRef.current)
      versionRef.current = -1
      onStatus(t('Your PeerChat profile was deleted from this device'))
    })
  }

  async function reportMember (
    member: PeerChatMember,
    from: PeerChatListedRoom | null = activeRoom,
    message: PeerChatMessage | null = null
  ) {
    setProfileTarget(null)
    const roomId = from?.roomKey
      ? (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, from.roomKey)).slice(0, 16)
      : ''
    const report = buildPeerChatReport({
      member,
      roomName: from?.name,
      roomId,
      message: message ? { text: message.message, ts: message.timestamp } : null
    })
    Linking.openURL(report.url).catch(() => {
      // No mail app set up. The report still has to be able to leave.
      Alert.alert(
        t('No email app'),
        t('Send this report to {email} from any email app.', { email: PEERCHAT_REPORT_EMAIL }),
        [
          { text: t('Close'), style: 'cancel' },
          {
            text: t('Copy report'),
            onPress: () => Clipboard.setString(`To: ${PEERCHAT_REPORT_EMAIL}\nSubject: ${report.subject}\n\n${report.body}`)
          }
        ]
      )
    })
  }

  async function openInviteScanner () {
    const permission = cameraPermission?.granted ? cameraPermission : await requestCameraPermission()
    if (!permission?.granted) {
      onStatus(t('Camera access is needed to scan an invite'))
      return
    }
    inviteScanHandledRef.current = false
    setIsScanningInvite(true)
  }

  function handleScannedInvite (value: string) {
    if (inviteScanHandledRef.current) return
    inviteScanHandledRef.current = true
    setIsScanningInvite(false)

    // A room QR and a personal one look the same to a camera, so both are
    // tried. A personal one sends a request rather than joining anything.
    const peer = parsePeerChatDirectInvite(value)
    if (peer) {
      void requestDirectMessage(peer)
      return
    }

    // Accepts an invite link or a bare room key, so either kind of QR works.
    const roomKey = parsePeerChatInvite(value)
    if (!roomKey) {
      onStatus(t('That QR code is not a PeerChat invite'))
      return
    }
    setJoinKey(roomKey)
    // The whole invite, so who made the room comes with it.
    void joinRoomByKey(value)
  }

  function joinRoom () {
    void runAction(async () => {
      // A room key or a whole invite pasted in, which may say who made the
      // room.
      const response = await callRpc(RPC_PEERCHAT_ROOM_JOIN, peerChatJoinRequest(joinKey))
      if (!response.ok || !response.room) {
        throw new Error(response.error || t('Unable to join PeerChat room.'))
      }
      if (!mountedRef.current) return
      setRooms((current) => response.rooms || [
        response.room as PeerChatRoom,
        ...current.filter((room) => room.roomKey !== response.room?.roomKey)
      ])
      setJoinKey('')
      setLandingAction(null)
      openRoom(response.room)
      onStatus(t('PeerChat room joined'))
    })
  }

  function showRoomActions (room: PeerChatListedRoom) {
    setIsConfirmingRoomLeave(false)
    setRoomActionTarget(room)
  }

  async function updateRoomPreference (room: PeerChatListedRoom, preference: 'muted' | 'pinned') {
    await runAction(async () => {
      const isMuted = preference === 'muted'
      const response = await callRpc(isMuted ? RPC_PEERCHAT_ROOM_MUTE : RPC_PEERCHAT_ROOM_PIN, {
        roomKey: room.roomKey,
        [preference]: isMuted ? !room.isMuted : !room.isPinned
      })
      if (!response.ok || !response.rooms) {
        throw new Error(response.error || t('Unable to update the chat preference.'))
      }
      if (!mountedRef.current) return
      setRooms(response.rooms)
      const enabled = isMuted ? !room.isMuted : !room.isPinned
      onStatus(isMuted
        ? (enabled ? t('PeerChat room muted') : t('PeerChat room unmuted'))
        : (enabled ? t('PeerChat room pinned') : t('PeerChat room unpinned')))
    })
  }

  function sendMessage () {
    const message = activeRoom
      ? normalizePeerChatMentionSpacing(
          composer.trim(),
          activeRoom.members.map((member) => member.username)
        )
      : ''
    if (!activeRoom || !message || isBusy) return
    const selectedReply = replyTarget
    const replyKey = composerRoomKeyRef.current

    void runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_SEND, {
        roomKey: activeRoom.roomKey,
        message,
        replyTo: selectedReply
      })
      if (!response.ok) throw new Error(response.error || t('Unable to send PeerChat message.'))
      if (!mountedRef.current) return
      setComposer('')
      if (replyKey) setRoomReply(replyKey, null)
      if (response.sent) {
        // What you send is shown, wherever the chat was.
        showLatestMessages()
        sentCountRef.current += 1
        setMessages((current) => current.some((item) => item.id === response.sent?.id)
          ? current
          : [...current, response.sent as PeerChatMessage])
      }
      versionRef.current = -1
      await refreshRoom(true)
      if (soundsEnabled) playPeerChatSound('send', require('../../assets/sounds/peerchat/send.mp3'))
      onStatus(t('PeerChat message sent'))
    })
  }

  async function withUploadTimeout (
    work: Promise<PeerChatResponse>,
    fileName: string,
    byteLength: number
  ) {
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      return await Promise.race([
        work,
        new Promise<PeerChatResponse>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(t('{name} is taking too long to upload. It may be too large to share here.', { name: fileName }))),
            getPeerChatUploadTimeout(byteLength)
          )
        })
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  // A mailto: goes to the mail app; everything else is a scheme the browser
  // serves, so it opens in a tab rather than being handed to the system.
  function openMessageLink (url: string) {
    if (url.startsWith('mailto:')) {
      Linking.openURL(url).catch(() => onStatus(t('Unable to open your email app')))
      return
    }
    onOpenUrl(url)
  }

  // Attaching used to open Files and nothing else, which on iOS cannot reach
  // the camera roll at all. Same three choices P2PMD gets from its web file
  // input, offered here because a native picker has to ask for them.
  function attachFile () {
    if (!activeRoom || isBusy) return
    setIsAttachSheetOpen(true)
  }

  /**
   * iOS drops a picker presented while the sheet that asked is still closing,
   * and its promise never settles, which left the attach button disabled. So
   * the picker waits for the sheet to finish, as the profile and room sheets
   * do. Android stacks them fine and goes straight through.
   */
  function attachFrom (source: UploadSource) {
    if (!activeRoom || isBusy) return
    replaceModal(() => setIsAttachSheetOpen(false), () => startAttach(source))
  }

  function startAttach (source: UploadSource) {
    if (!activeRoom || isBusy) return
    void runAction(async () => {
      // pickUploads bounds the batch and screens every file before any of it
      // is uploaded, so a refusal never leaves half a send in the room.
      const picked = await pickUploads({
        multiple: true,
        source,
        // A room shows a picture to everyone at once, so it is screened, with
        // the checks its creator left on. A direct message reaches one
        // person, who can block the sender.
        screen: mediaChecksFor(activeRoom),
        // The check takes a moment, and with nothing said the screen looked
        // stuck between the picker closing and the upload starting.
        onPicked: (picked) => onStatus(picked.length === 1
          ? t('Checking {name}', { name: picked[0].name })
          : tp({ one: 'Checking {count} file', other: 'Checking {count} files' }, picked.length))
      })
      if (picked.length === 0) return

      // Photos go as clean copies: no location from their EXIF, and no HEIC
      // that a desktop cannot show. See app/media/chat-picture.mjs.
      const { assets, copies } = await prepareChatPictures(picked, source)
      try {
        await sendAttachments(assets)
      } finally {
        deleteChatPictureCopies(copies)
      }

      versionRef.current = -1
      await refreshRoom(true)
      if (soundsEnabled) playPeerChatSound('send', require('../../assets/sounds/peerchat/send.mp3'))
      onStatus(assets.length === 1
        ? t('Sent {name}', { name: assets[0].name })
        : tp({ one: 'Sent {count} file', other: 'Sent {count} files' }, assets.length))
    })
  }

  async function sendAttachments (assets: UploadAsset[]) {
    if (!activeRoom) return
    for (const [index, asset] of assets.entries()) {
      // A video takes a while to encrypt and write, and without this the
      // spinner is indistinguishable from the app having hung.
      onStatus(assets.length === 1
        ? t('Uploading {name}', { name: asset.name })
        : t('Uploading {number} of {count}: {name}', { number: index + 1, count: assets.length, name: asset.name }))
      await sendAttachmentTo(activeRoom.roomKey, asset)
      if (mountedRef.current) showLatestMessages()
    }
  }

  // One file into one chat: sealed for it, then sent as a message there.
  async function sendAttachmentTo (roomKey: string, asset: UploadAsset) {
    const upload = await withUploadTimeout(callRpc(RPC_PEERCHAT_ATTACHMENT_UPLOAD, {
      roomKey,
      fileUri: asset.uri,
      byteLength: asset.size
    }), asset.name, asset.size)
    if (!upload.ok || !upload.item) throw new Error(upload.error || t('Unable to upload attachment.'))

    const response = await callRpc(RPC_PEERCHAT_SEND, {
      roomKey,
      message: upload.item.url,
      fileName: asset.name,
      fileSize: upload.item.byteLength ?? asset.size,
      fileEnc: true,
      ...(upload.item.fileKey && { fileKey: upload.item.fileKey })
    })
    if (!response.ok) throw new Error(response.error || t('Unable to send attachment.'))
  }

  /**
   * Files another app shared, sent into every chat picked, the way a file
   * picked in that chat goes: screened first when a group is among them,
   * photos as clean copies, and a moment apart under each chat's spam limit.
   * The copies go once it is over, sent, stopped or refused.
   */
  function sendSharedFilesTo (roomKeys: string[]) {
    const batch = sharedFiles
    if (!batch || sharing || actionInFlightRef.current) return
    const picked = new Set(roomKeys)
    const targets = shareTargets(rooms, blockedPeers.map((blocked) => blocked.peerId))
      .filter((room: PeerChatListedRoom) => picked.has(room.roomKey)) as PeerChatListedRoom[]
    if (!targets.length || !batch.files.length) return
    onSharedFilesTaken?.(batch)
    shareStopRef.current = false
    setSharing({ batch, progress: null })
    void runAction(async () => {
      let copies: string[] = []
      let result: Awaited<ReturnType<typeof sendSharedFiles>> | null = null
      try {
        let assets: UploadAsset[] = batch.files.map((file) => ({ uri: file.uri, name: file.name, size: file.size, mimeType: file.mimeType }))
        const checks = sharedMediaChecks(targets)
        if (checks) {
          onStatus(assets.length === 1
            ? t('Checking {name}', { name: assets[0].name })
            : tp({ one: 'Checking {count} file', other: 'Checking {count} files' }, assets.length))
          assets = await screenUploads(assets, checks)
        }
        // Photos go as clean copies, as one picked from the photo library
        // does: no location from their EXIF, and no HEIC a desktop cannot
        // show. See app/media/chat-picture.mjs.
        const prepared = await prepareChatPictures(assets, 'library')
        copies = prepared.copies
        result = await sendSharedFiles({
          files: prepared.assets,
          targets,
          send: (asset: UploadAsset, target: PeerChatListedRoom) => sendAttachmentTo(target.roomKey, asset),
          gapFor: (target: PeerChatListedRoom) => forwardGapMs(target.moderation?.spamRateLimit),
          sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
          now: () => Date.now(),
          onProgress: ({ file, number, total }: { file: UploadAsset, number: number, total: number }) => {
            if (mountedRef.current) setSharing((current) => current && { ...current, progress: { number, total, name: file.name } })
            onStatus(t('Uploading {number} of {count}: {name}', { number, count: total, name: file.name }))
          },
          isCancelled: () => shareStopRef.current || !mountedRef.current
        })
      } finally {
        deleteChatPictureCopies(copies)
        discardSharedFiles(batch)
        if (mountedRef.current) setSharing(null)
      }
      const outcome = result
      if (!mountedRef.current || !outcome) return
      const reached = targets.filter((target) => !outcome.failed.has(target.roomKey))
      if (outcome.sent > 0 && soundsEnabled) playPeerChatSound('send', require('../../assets/sounds/peerchat/send.mp3'))
      // One chat opens, as a forward does; several leave the list in view.
      if (targets.length === 1 && reached.length === 1) openRoom(reached[0])
      else showChatList()
      versionRef.current = -1
      void refreshRoom(true)
      const failures = targets.filter((target) => outcome.failed.has(target.roomKey)).map((target) => {
        const cause = outcome.failed.get(target.roomKey)
        return t('Could not send to {name}: {reason}', {
          name: target.name,
          reason: cause instanceof Error ? cause.message : String(cause)
        })
      })
      if (failures.length) throw new Error(failures.join(' '))
      if (outcome.cancelled) return
      onStatus(targets.length === 1
        ? tp({ one: 'Sent {count} file', other: 'Sent {count} files' }, batch.files.length)
        : tp({ one: 'Sent to {count} chat', other: 'Sent to {count} chats' }, targets.length))
    })
  }

  // Cancel before anything goes leaves nothing behind. While they go out, it
  // stops after the one going, and what went stays in the chat.
  function cancelShare () {
    if (sharing) {
      shareStopRef.current = true
      return
    }
    if (!sharedFiles) return
    onSharedFilesTaken?.(sharedFiles)
    discardSharedFiles(sharedFiles)
  }

  /**
   * Removing somebody from a room you made.
   *
   * Permanent, and it is the room's decision rather than a private one, which
   * is why it asks first. Blocking is the private version and stays separate.
   */
  function confirmRemoveMember (member: PeerChatMember) {
    if (!activeRoom || isBusy) return
    // Every room but P2P Republic, whose key ships with the app, moves to a
    // new key when somebody is removed. See backend/peerchat/room-move.mjs.
    // The new key goes to everyone who proved the room to this phone before,
    // and a person's other devices are members of their own, so it says to
    // remove those too.
    const movesKey = activeRoom.roomKey !== PRE_JOINED_PEERCHAT_ROOM_KEY
    Alert.alert(
      t('Remove {name}?', { name: member.username }),
      t('They will not be able to come back to this room. Everyone running PeerChat will stop passing their messages on.') +
        (movesKey ? ` ${t('The room also moves to a new key for the people still in it, so invites from before stop working. If they use PeerChat on another device too, remove that one as well.')}` : ''),
      [
        { text: t('Cancel'), style: 'cancel' },
        {
          text: t('Remove'),
          style: 'destructive',
          onPress: () => void runAction(async () => {
            const response = await callRpc(RPC_PEERCHAT_ROOM_REMOVE_MEMBER, {
              roomKey: activeRoom.roomKey,
              peerId: member.id
            })
            if (!response.ok) throw new Error(response.error || t('Unable to remove this person.'))
            if (!mountedRef.current) return
            // Straight from the answer. Waiting on the next poll meant the
            // person you just removed sat there until it came round.
            if (response.room) setActiveRoom(response.room)
            if (response.rooms) setRooms(response.rooms)
            versionRef.current = -1
            await refreshRoom(true)
            onStatus(t('{name} was removed from the room', { name: member.username }))
          })
        }
      ]
    )
  }

  function leaveRoom (room: PeerChatListedRoom) {
    setRoomActionTarget(null)
    setIsConfirmingRoomLeave(false)
    void runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_ROOM_LEAVE, {
        roomKey: room.roomKey
      })
      if (!response.ok) throw new Error(response.error || t('Unable to leave PeerChat room.'))
      if (!mountedRef.current) return
      setRooms((current) => current.filter((item) => item.roomKey !== room.roomKey))
      draftsRef.current = setPeerChatDraft(draftsRef.current, room.roomKey, '')
      repliesRef.current = setPeerChatReply(repliesRef.current, room.roomKey, null)
      if (composerRoomKeyRef.current === room.roomKey) {
        composerRoomKeyRef.current = null
        setComposer('')
      }
      if (activeRoomRef.current?.roomKey === room.roomKey) {
        showChatList()
        setMessages([])
        setReplyTarget(null)
        setIsSearching(false)
        setSearchQuery('')
      }
      onStatus(t('PeerChat room removed'))
    })
  }

  async function shareRoom () {
    if (!activeRoom) return
    try {
      // The link, not the bare key. Tapping it joins the room; a 64 character
      // key has to be copied into Join Room by hand. It says who made the
      // room too, so whoever joins knows from the start.
      await shareLink({
        title: t('Join {name} on PeerChat', { name: activeRoom.name }),
        message: buildPeerChatInviteUrl(activeRoom.roomKey, activeRoom.creatorKey, activeRoom.creatorProof) || activeRoom.roomKey
      })
    } catch (cause) {
      if (!mountedRef.current) return
      const message = cause instanceof Error ? cause.message : String(cause)
      setError(message)
      onStatus(message)
    }
  }

  // A link to install PeerSky, sent through any app: Messages, Mail, WhatsApp.
  // Your own link comes with it, so opening it once they are set up sends you
  // a message request. Plain text: see shareLink.
  async function inviteFriends () {
    try {
      await shareLink({ title: t('Invite friends to PeerChat'), message: buildPeerChatAppInviteMessage(myInviteUrl), plain: true })
    } catch (cause) {
      if (!mountedRef.current) return
      const message = cause instanceof Error ? cause.message : String(cause)
      setError(message)
      onStatus(message)
    }
  }

  function showMessageActions (message: PeerChatMessage) {
    setIsMessageInfoVisible(false)
    setIsReactionPickerOpen(false)
    setMessageActionTarget(message)
  }

  // Forwarding: messages are picked in the open chat, then sent on to another
  // as new messages of yours, each marked as forwarded, the same as on the
  // desktop. Words go as they are; a file or picture is opened and sealed
  // again for the chat it goes to.
  function startSelectingMessages (message: PeerChatMessage) {
    setMessageActionTarget(null)
    setSelectedMessageIds(new Set(isForwardable(message) ? [message.id] : []))
    // Picked from search results, the search stays open with the message in
    // view, rather than the whole chat coming back somewhere else.
    if (isSearching) scrollToMessage(message.id)
  }

  function toggleSelectedMessage (message: PeerChatMessage) {
    if (!isForwardable(message)) {
      showChatNote(t('Notices from the app cannot be forwarded.'))
      return
    }
    tapFeedback()
    setSelectedMessageIds((current) => {
      const next = new Set(current || [])
      if (next.has(message.id)) next.delete(message.id)
      else next.add(message.id)
      return next
    })
  }

  function forwardSelectedMessages (target: PeerChatListedRoom) {
    const fromRoom = activeRoomRef.current
    const items = forwardItems(messages, selectedMessageIds || new Set()) as PeerChatForwardItem[]
    setIsForwardOpen(false)
    setSelectedMessageIds(null)
    if (!fromRoom || !items.length || isBusy) return
    openRoom(target)
    // A moment apart, under the chat's spam limit, so many at once never get
    // you removed for spam. The same rule as the desktop.
    const gap = forwardGapMs(target.moderation?.spamRateLimit)
    const note = describeForwarding(items.length)
    if (note) showChatNote(note, true)
    void runAction(async () => {
      try {
        for (const [index, item] of items.entries()) {
          if (index > 0) await new Promise((resolve) => setTimeout(resolve, gap))
          if (!mountedRef.current) return
          if (item.file) {
            await forwardFile(item.file, fromRoom.roomKey, target)
          } else {
            const response = await callRpc(RPC_PEERCHAT_SEND, {
              roomKey: target.roomKey,
              message: item.text,
              forwarded: true
            })
            // A chat's filters apply to what is forwarded into it, as to
            // anything typed there. The rest wait rather than arrive out of
            // order.
            if (!response.ok) throw new Error(response.error || t('Unable to forward that message.'))
          }
          sentCountRef.current += 1
          // Each one shows as it goes, the slower ones a moment apart.
          if (activeRoomRef.current?.roomKey === target.roomKey) {
            versionRef.current = -1
            void refreshRoom(true)
          }
        }
        if (!mountedRef.current) return
        if (soundsEnabled) playPeerChatSound('send', require('../../assets/sounds/peerchat/send.mp3'))
        if (note) showChatNote(tp({ one: '{count} message forwarded.', other: '{count} messages forwarded.' }, items.length))
        onStatus(items.length === 1
          ? t('Message forwarded')
          : tp({ one: '{count} message forwarded', other: '{count} messages forwarded' }, items.length))
      } catch (cause) {
        if (note && mountedRef.current) showChatNote('')
        throw cause
      }
    })
  }

  /**
   * A picture or file from the chat it was sent to, opened with its key and
   * sealed again for the one it goes to, then sent there as forwarded. A
   * picture or video going to a group is screened first, the same as one
   * picked on this phone: a group shows it to everyone at once.
   */
  async function forwardFile (file: PeerChatForwardFile, fromRoomKey: string, target: PeerChatListedRoom) {
    const sourceRoomKey = file.roomKey || fromRoomKey
    const sealedWith = file.fileKey ? { fileKey: file.fileKey } : {}
    const checks = mediaChecksFor(target)
    if (checks && getPeerChatAttachmentMediaKind(file.fileName, file.url)) {
      const opened = await callRpc(RPC_PEERCHAT_ATTACHMENT_OPEN, {
        roomKey: sourceRoomKey,
        url: file.url,
        fileName: file.fileName,
        fileSize: file.fileSize,
        encrypted: true,
        ...sealedWith
      })
      if (!opened.ok || !opened.localUri) throw new Error(opened.error || t('{name} could not be opened to forward it.', { name: file.fileName }))
      await screenUploadBytes({
        uri: opened.localUri,
        name: file.fileName,
        size: file.fileSize,
        mimeType: peerChatMediaType(file.fileName)
      }, checks)
    }
    onStatus(t('Forwarding {name}', { name: file.fileName }))
    const upload = await withUploadTimeout(callRpc(RPC_PEERCHAT_ATTACHMENT_FORWARD, {
      roomKey: target.roomKey,
      fromRoomKey: sourceRoomKey,
      url: file.url,
      fileName: file.fileName,
      fileSize: file.fileSize,
      ...sealedWith
    }), file.fileName, file.fileSize)
    if (!upload.ok || !upload.item) throw new Error(upload.error || t('{name} could not be forwarded.', { name: file.fileName }))
    const response = await callRpc(RPC_PEERCHAT_SEND, {
      roomKey: target.roomKey,
      message: upload.item.url,
      fileName: file.fileName,
      fileSize: upload.item.byteLength ?? file.fileSize,
      fileEnc: true,
      ...(upload.item.fileKey && { fileKey: upload.item.fileKey }),
      forwarded: true
    })
    if (!response.ok) throw new Error(response.error || t('{name} could not be forwarded.', { name: file.fileName }))
  }

  // A line in the chat that goes by itself, or stays while what it describes
  // is still going on. An empty one takes it away.
  function showChatNote (note: string, hold = false) {
    if (chatNoteTimerRef.current) clearTimeout(chatNoteTimerRef.current)
    chatNoteTimerRef.current = null
    setChatNote(note || null)
    if (!note || hold) return
    chatNoteTimerRef.current = setTimeout(() => {
      chatNoteTimerRef.current = null
      setChatNote(null)
    }, CHAT_NOTE_MS)
  }

  // A message picked from the results stays in view once the whole chat
  // comes back.
  function closeMessageSearch () {
    setIsSearching(false)
    setSearchQuery('')
    const picked = selectedMessageIds ? messages.filter((message) => selectedMessageIds.has(message.id)) : []
    const last = picked[picked.length - 1]
    if (!last) return
    const index = messages.length - 1 - messages.findIndex((message) => message.id === last.id)
    isNearMessageBottomRef.current = index < 3
    setShowScrollToLatest(index >= 3)
    scrollToMessage(last.id)
  }

  // Shows a message: the one a reply quotes, or one the chat list's search
  // found. The whole chat comes back if a search is open, and older messages
  // are read in until it is there. See the effect that follows jumpRequest.
  function jumpToMessage (messageId: string) {
    const room = activeRoomRef.current
    if (!room || !messageId) return
    setIsSearching(false)
    setSearchQuery('')
    jumpTargetRef.current = { roomKey: room.roomKey, messageId }
    setJumpRequest((current) => current + 1)
  }

  function showMessageAt (index: number, messageId: string) {
    // Away from the newest, so new messages do not pull the chat back down.
    isNearMessageBottomRef.current = index < 3
    setShowScrollToLatest(index >= 3)
    scrollToMessage(messageId)
    setHighlightedMessageId(messageId)
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null
      setHighlightedMessageId((current) => (current === messageId ? null : current))
    }, HIGHLIGHT_MS)
  }

  // Into the middle of the list, once it has drawn what just changed, found
  // by id in the list as it is then. A message far up is not drawn yet, so the
  // list goes near it first and tries again: see onScrollToIndexFailed.
  function scrollToMessage (messageId: string, again = false) {
    if (!again) scrollAttemptsRef.current = 0
    scrollTargetRef.current = messageId
    if (scrollRetryRef.current) clearTimeout(scrollRetryRef.current)
    scrollRetryRef.current = setTimeout(() => {
      scrollRetryRef.current = null
      const index = displayedMessagesRef.current.findIndex((message) => message.id === messageId)
      if (index >= 0) messageListRef.current?.scrollToIndex({ animated: true, index, viewPosition: 0.5 })
    }, 60)
  }

  // A picture or video this phone can open, which is what a save copies.
  function canSaveMessageMedia (message: PeerChatMessage) {
    return message.fileEnc === true && !message.system &&
      getPeerChatAttachmentMediaKind(message.fileName || '', message.message) !== null &&
      Boolean(peerChatMediaType(message.fileName))
  }

  // The sheet closes first: iOS shows its own sheet to save to Photos, and one
  // cannot open while another is still closing.
  function saveMessageMedia (message: PeerChatMessage) {
    const room = activeRoomRef.current
    if (!room || !message.fileName) return
    const fileName = message.fileName
    replaceModal(() => setMessageActionTarget(null), () => {
      void (async () => {
        try {
          const opened = await callRpc(RPC_PEERCHAT_ATTACHMENT_OPEN, {
            roomKey: message.roomKey || room.roomKey,
            url: message.message,
            fileName,
            fileSize: message.fileSize,
            encrypted: true,
            ...(message.fileKey && { fileKey: message.fileKey })
          })
          if (!opened.ok || !opened.localUri) throw new Error(opened.error || t('{name} could not be opened to save it.', { name: fileName }))
          const saved = await savePeerChatMedia({ uri: opened.localUri, fileName })
          if (saved?.message && mountedRef.current) showChatNote(saved.message)
        } catch (cause) {
          if (mountedRef.current) showError(cause instanceof Error ? cause.message : String(cause))
        }
      })()
    })
  }

  function replyToMessage (message: PeerChatMessage) {
    setMessageActionTarget(null)
    const roomKey = composerRoomKeyRef.current
    if (!roomKey) return
    setRoomReply(roomKey, {
      id: message.id,
      sender: message.sender,
      sn: message.senderName,
      text: messagePreviewText(message)
    })
  }

  // A chat's reply, set or cancelled (null), kept until it is sent. Shown when
  // it is the chat being typed in.
  function setRoomReply (roomKey: string, reply: PeerChatReply | null) {
    repliesRef.current = setPeerChatReply(repliesRef.current, roomKey, reply)
    if (composerRoomKeyRef.current === roomKey) setReplyTarget(repliesRef.current[roomKey] || null)
  }

  function copyMessageCode (code: string) {
    Clipboard.setString(code)
    tapFeedback()
    onStatus(t('Code copied'))
  }

  function copyMessageText (message: PeerChatMessage) {
    Clipboard.setString(message.message)
    setMessageActionTarget(null)
    onStatus(t('Message copied'))
  }

  function copyMessageLink (url: string) {
    Clipboard.setString(url)
    setLinkActionTarget(null)
    onStatus(t('Link copied'))
  }

  function showMessageInfo () {
    setIsMessageInfoVisible(true)
  }

  // Who sent a message, as a member, so it can be reported or blocked from
  // the message itself.
  function messageSender (message: PeerChatMessage): PeerChatMember {
    const known = activeRoom?.members?.find((member) => member.id === message.sender)
    return known || {
      id: message.sender,
      username: message.senderName || message.sender,
      bio: '',
      avatar: null,
      self: false,
      online: false
    }
  }

  function reportMessage (message: PeerChatMessage) {
    setMessageActionTarget(null)
    void reportMember(messageSender(message), activeRoom, message)
  }

  function blockMessageSender (message: PeerChatMessage) {
    setMessageActionTarget(null)
    confirmBlockPeer(messageSender(message), activeRoom, message)
  }

  function sendReaction (messageId: string, emoji: string) {
    if (!activeRoom || isBusy) return
    const message = messages.find((item) => item.id === messageId)
    if (!message) return
    const currentEmoji = message.reactions?.find((reaction) => reaction.self)?.emoji

    void runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_REACT, {
        roomKey: activeRoom.roomKey,
        msgId: messageId,
        emoji: currentEmoji === emoji ? '' : emoji
      })
      if (!response.ok) throw new Error(response.error || t('Unable to update PeerChat reaction.'))
      if (!mountedRef.current) return
      if (soundsEnabled && currentEmoji !== emoji) {
        playPeerChatSound('pop', require('../../assets/sounds/peerchat/pop.mp3'))
      }
      versionRef.current = -1
      await refreshRoom(true)
    })
  }

  function sendMessageActionReaction (messageId: string, emoji: string) {
    setMessageActionTarget(null)
    sendReaction(messageId, emoji)
  }

  // One picked from every emoji, kept with the recent ones.
  function sendPickedReaction (messageId: string, emoji: string) {
    setRecentEmojis((current) => recordRecentEmoji(current, emoji))
    sendMessageActionReaction(messageId, emoji)
  }

  function continueFromIntro () {
    try {
      if (!PEERCHAT_INTRO_FILE.exists) PEERCHAT_INTRO_FILE.create({ intermediates: true })
      PEERCHAT_INTRO_FILE.write(serializePeerChatIntroState())
    } catch (cause) {
      console.warn('Unable to save PeerChat intro state:', cause)
      onStatus(t('PeerChat will show the introduction again next time.'))
    }
    setShowIntro(false)
  }

  function completeProfileOnboarding () {
    if (!profileName.trim() || isBusy) return
    void runAction(async () => {
      const response = await callRpc(RPC_PEERCHAT_ONBOARD, {
        username: profileName,
        bio: profileBio,
        avatar: profileAvatar,
        linkPreview: linkPreviewsEnabled
      })
      if (!response.ok || !response.profile || !response.rooms) {
        throw new Error(response.error || t('Unable to create PeerChat profile.'))
      }
      if (!mountedRef.current) return
      setProfile(response.profile)
      setProfileName(response.profile.username)
      setProfileBio(response.profile.bio || '')
      setProfileAvatar(response.profile.avatar || null)
      setLinkPreviewsEnabled(response.profile.linkPreview !== false)
      setRooms(response.rooms)
      const notificationsAllowed = await onNotificationsEnabledChange(true)
      onStatus(notificationsAllowed
        ? t('PeerChat profile created and notifications enabled')
        : t('PeerChat profile created; notifications remain disabled'))
    })
  }

  if (!isReady || !isIntroReady) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background }]}>
        <AppLoading app='peerchat' isDark={isDark} />
      </View>
    )
  }

  // Said on both first screens, where the person looks for the desktop's
  // chats after a restore.
  const missedTransferNote = missedTransfer && !profile?.username
    ? (
      <Text accessibilityRole='alert' style={[styles.missedTransfer, { color: colors.danger }]}>
        {t('PeerChat did not come over from the desktop. Send it again from the desktop.')}
      </Text>
      )
    : null

  if (showIntro) {
    // The link sits wherever the language puts it in the sentence.
    const [termsBefore, termsAfter] = textAround(
      t('There is no tolerance for objectionable content or abusive users. Tapping I understand means you agree to these rules and the {terms}.'),
      '{terms}'
    )
    return (
      <View style={[styles.introScreen, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.introContent} keyboardShouldPersistTaps='handled'>
          <Image source={PEERCHAT_ICON} style={styles.introLogo} />
          <Text style={[styles.introTitle, { color: colors.text }]}>{t('Chat directly with your peers')}</Text>
          {missedTransferNote}
          <View style={styles.introPoints}>
            {PEERCHAT_INTRO_POINTS.map((point, index) => (
              <View key={point} style={styles.introPointRow}>
                <View style={[styles.introPointNumber, { backgroundColor: colors.accentSoft }]}>
                  <Text style={[styles.introPointNumberText, { color: colors.accent }]}>{index + 1}</Text>
                </View>
                <Text style={[styles.introPointText, { color: colors.text }]}>{tKey(point)}</Text>
              </View>
            ))}
          </View>
          {/*
            What people ask, folded so the screen stays short. The button comes
            after them, so whoever agrees has scrolled past every one.
          */}
          <Text style={[styles.introQuestionsTitle, { color: colors.text }]}>{t('Questions people ask')}</Text>
          <PeerChatQuestions colors={colors} questions={PEERCHAT_WELCOME_QUESTIONS} />
          {/* Right above the button, so agreeing means having seen them. */}
          <Text style={[styles.introQuestionsTitle, { color: colors.text }]}>{t('The rules')}</Text>
          <View style={[styles.introRules, { backgroundColor: colors.input }]}>
            {PEERCHAT_RULES.map((rule) => (
              <View key={rule} style={styles.introRuleRow}>
                <Text style={[styles.introRuleText, { color: colors.text }]}>{'\u2022'}</Text>
                <Text style={[styles.introRuleText, styles.introRuleBody, { color: colors.text }]}>{tKey(rule)}</Text>
              </View>
            ))}
            <Text style={[styles.introRuleText, { color: colors.muted }]}>
              {termsBefore}
              <Text
                accessibilityRole='link'
                onPress={() => onOpenUrl(PEERCHAT_TERMS_URL)}
                style={[styles.introRuleLink, { color: colors.accent }]}
              >
                {t('full terms')}
              </Text>
              {termsAfter}
            </Text>
          </View>
          <Pressable
            accessibilityRole='button'
            onPress={continueFromIntro}
            style={[styles.introContinue, styles.introAgree, { backgroundColor: colors.accent }]}
          >
            <Text style={styles.introContinueText}>{t('I understand')}</Text>
          </Pressable>
        </ScrollView>
      </View>
    )
  }

  if (isInitialized && !profile?.username) {
    return (
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[styles.onboardingScreen, { backgroundColor: colors.background }]}
      >
        <ScrollView
          contentContainerStyle={styles.onboardingContent}
          keyboardShouldPersistTaps='handled'
        >
          <Image source={PEERCHAT_ICON} style={styles.onboardingLogo} />
          <Text style={[styles.onboardingTitle, { color: colors.text }]}>{t('Set up your profile')}</Text>
          {missedTransferNote}
          <Text style={[styles.onboardingHelper, { color: colors.muted }]}>{t('Choose the name other peers will see in rooms and direct messages.')}</Text>
          {/* PeerChat comes to a phone only when a desktop sends to it, not
              when the phone sends: a name made here would be a second person. */}
          <Text style={[styles.onboardingHelper, { color: colors.muted }]}>{t('Using PeerChat on PeerSky Desktop? To have the same name and chats here, open Link Device on the desktop, choose Send from here and scan this phone\'s code.')}</Text>
          <View style={styles.onboardingFields}>
            <Text style={[styles.onboardingLabel, { color: colors.text }]}>{t('Name')}</Text>
            <TextInput
              autoCapitalize='words'
              autoCorrect={false}
              autoFocus
              maxLength={50}
              onChangeText={setProfileName}
              placeholder={t('Your display name')}
              placeholderTextColor={colors.muted}
              returnKeyType='next'
              style={[styles.input, { backgroundColor: colors.input, color: colors.text }]}
              value={profileName}
            />
            <Text style={[styles.onboardingLabel, { color: colors.text }]}>{t('Bio')}</Text>
            <TextInput
              maxLength={300}
              multiline
              onChangeText={setProfileBio}
              placeholder={t('A short bio (optional)')}
              placeholderTextColor={colors.muted}
              style={[styles.input, styles.onboardingBio, { backgroundColor: colors.input, color: colors.text }]}
              value={profileBio}
            />
          </View>
          {!!error && <Text style={[styles.error, { color: colors.danger }]}>{error}</Text>}
        </ScrollView>
        <Pressable
          accessibilityRole='button'
          disabled={!profileName.trim() || isBusy}
          onPress={completeProfileOnboarding}
          style={[
            styles.introContinue,
            { backgroundColor: colors.accent },
            !profileName.trim() || isBusy ? styles.disabled : null
          ]}
        >
          {isBusy
            ? <ActivityIndicator color='#ffffff' />
            : <Text style={styles.introContinueText}>{t('Continue')}</Text>}
        </Pressable>
      </KeyboardAvoidingView>
    )
  }

  if (shownShare) {
    return (
      <PeerChatShareScreen
        batch={shownShare}
        busy={isBusy && !sharing}
        colors={colors}
        onCancel={cancelShare}
        onSend={sendSharedFilesTo}
        progress={sharing?.progress ?? null}
        sending={Boolean(sharing)}
        targets={shareTargets(rooms, blockedPeers.map((blocked) => blocked.peerId)) as PeerChatListedRoom[]}
      />
    )
  }

  if (activeRoom) {
    const headerDot = roomDotColor(activeRoom, colors)
    const whoReacted = t('See who reacted')
    // Whether this room takes new messages from this phone right now.
    const canWrite = !(isBusy || activeRoom.pendingAcceptance || activeRoom.rejected || isDirectMessageClosed || isRemovedFromRoom)
    const canSend = canWrite && !!composer.trim()
    return (
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        {/* Laid out as AI Chat's header: round buttons, and the title on the
            left with how the room is doing under it in grey, after a dot when
            someone is there. A direct message has no link to share, so search
            has the corner to itself. */}
        <View style={[styles.chatHeader, { borderBottomColor: colors.border }]}>
          <Pressable
            accessibilityLabel={t('Back')}
            accessibilityRole='button'
            hitSlop={6}
            onPress={leaveActiveRoom}
            style={({ pressed }) => [styles.headerAction, pressed ? styles.pressed : null]}
          >
            <BackIcon width={CHAT_HEADER_ICON_SIZE} height={CHAT_HEADER_ICON_SIZE} color={colors.accent} />
          </Pressable>
          {/* Named outright: Android hands a reused view's old label (the
              list's "Find people") to a button that has none of its own. */}
          <Pressable
            accessibilityHint={activeRoom.isDM ? t('Opens peer profile') : t('Opens room information')}
            accessibilityLabel={`${activeRoom.name}, ${formatRoomConnection(activeRoom)}`}
            accessibilityRole='button'
            onPress={openHeaderDetails}
            style={({ pressed }) => [styles.chatHeaderCopy, pressed ? styles.pressed : null]}
          >
            {/* The group's or the person's picture, as in the chat list. */}
            {activeRoom.avatar
              ? <Image source={{ uri: activeRoom.avatar }} style={styles.headerAvatar} />
              : (
                <View style={[styles.headerAvatar, styles.profileAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                  <Text style={[styles.headerAvatarText, { color: colors.accent }]}>{getRoomInitials(activeRoom.name)}</Text>
                </View>
                )}
            <View style={styles.chatHeaderText}>
              <Text numberOfLines={1} style={[styles.chatTitle, { color: colors.text }]}>{activeRoom.name}</Text>
              <View style={styles.connectionRow}>
                {headerDot && <View style={[styles.connectionDot, { backgroundColor: headerDot }]} />}
                <Text numberOfLines={1} style={[styles.connectionText, { color: colors.muted }]}>
                  {formatRoomConnection(activeRoom)}
                </Text>
              </View>
            </View>
          </Pressable>
          <Pressable
            accessibilityLabel={isSearching ? t('Close message search') : t('Find messages')}
            accessibilityRole='button'
            hitSlop={6}
            onPress={() => {
              if (isSearching) closeMessageSearch()
              else setIsSearching(true)
            }}
            style={({ pressed }) => [styles.headerAction, isSearching ? { backgroundColor: colors.accentSoft } : null, pressed ? styles.pressed : null]}
          >
            {isSearching
              ? <CloseIcon width={CHAT_HEADER_ICON_SIZE} height={CHAT_HEADER_ICON_SIZE} color={colors.accent} />
              : <SearchIcon width={CHAT_HEADER_ICON_SIZE} height={CHAT_HEADER_ICON_SIZE} color={colors.muted} />}
          </Pressable>
          {!activeRoom.isDM && (
            <Pressable
              accessibilityHint={t('Shares a link that joins this room')}
              accessibilityLabel={t('Share room')}
              accessibilityRole='button'
              hitSlop={6}
              onPress={() => void shareRoom()}
              style={({ pressed }) => [styles.headerAction, pressed ? styles.pressed : null]}
            >
              <ShareIcon width={CHAT_HEADER_ICON_SIZE} height={CHAT_HEADER_ICON_SIZE} color={colors.muted} />
            </Pressable>
          )}
        </View>

        <Modal
          supportedOrientations={MODAL_ORIENTATIONS}
          animationType='fade'
          onDismiss={flushPendingModal}
          onRequestClose={() => setShowRoomInfo(false)}
          statusBarTranslucent
          transparent
          visible={showRoomInfo}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.roomInfoModalRoot}
          >
            <Pressable
              accessibilityLabel={t('Close room information')}
              accessibilityRole='button'
              onPress={() => setShowRoomInfo(false)}
              style={styles.roomInfoBackdrop}
            />
            <SafeAreaView
              edges={['bottom', 'left', 'right']}
              style={[styles.roomInfoPanel, { backgroundColor: colors.surface }]}
            >
              <View style={[styles.roomInfoHeader, { borderBottomColor: colors.border }]}>
                <Text style={[styles.roomInfoHeading, { color: colors.text }]}>{t('Room info')}</Text>
                <Pressable
                  accessibilityLabel={t('Close room information')}
                  accessibilityRole='button'
                  hitSlop={8}
                  onPress={() => setShowRoomInfo(false)}
                  style={styles.roomInfoClose}
                >
                  <CloseIcon width={18} height={18} color={colors.muted} />
                </Pressable>
              </View>
              <ScrollView
                keyboardShouldPersistTaps='handled'
                contentContainerStyle={styles.roomInfo}
              >
            {/* Its name, picture, description and link, the same for
                everyone. Only the person who made the room changes them, with
                Edit room, and everyone in it sees the change. */}
            <View style={styles.roomInfoIdentity}>
              {activeRoom.avatar
                ? (
                  <Pressable
                    accessibilityHint={t('Shows the picture full size')}
                    accessibilityLabel={t('Picture of {name}', { name: activeRoom.name })}
                    accessibilityRole='imagebutton'
                    onPress={() => viewRoomPicture(activeRoom.name, activeRoom.avatar)}
                  >
                    <Image source={{ uri: activeRoom.avatar }} style={styles.roomInfoAvatar} />
                  </Pressable>
                  )
                : (
                  <View style={[styles.roomInfoAvatar, styles.roomInfoAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                    <Text style={[styles.roomInfoAvatarText, { color: colors.accent }]}>{getRoomInitials(activeRoom.name)}</Text>
                  </View>
                  )}
              <Text style={[styles.roomInfoTitle, { color: colors.text }]}>{activeRoom.name}</Text>
            </View>
            {!!activeRoom.bio && <Text style={[styles.helper, { color: colors.muted }]}>{activeRoom.bio}</Text>}
            {!!activeRoom.link && (
              <Pressable accessibilityRole='link' onPress={() => onOpenUrl(activeRoom.link)}>
                <Text numberOfLines={1} style={[styles.roomInfoLink, { color: colors.accent }]}>{activeRoom.link}</Text>
              </Pressable>
            )}
            {!activeRoom.bio && !activeRoom.link && (
              <Text style={[styles.helper, { color: colors.muted }]}>{t('No room details shared.')}</Text>
            )}
            {canEditRoom(activeRoom) && (
              <Pressable
                accessibilityHint={t('Changes the room picture, name, description, link and moderation for everyone in it')}
                accessibilityRole='button'
                disabled={isBusy}
                onPress={openEditRoom}
                style={[styles.roomInfoSave, { backgroundColor: colors.accentSoft }, isBusy ? styles.disabled : null]}
              >
                <Text style={[styles.memberMessage, { color: colors.accent }]}>{t('Edit room')}</Text>
              </Pressable>
            )}
            {!activeRoom.isDM && (
              <View style={styles.roomProvenance}>
                <Text style={[styles.helper, { color: colors.muted }]}>
                  {formatRoomCreator(activeRoom)}
                </Text>
                <Pressable
                  accessibilityRole='button'
                  onPress={() => {
                    Clipboard.setString(activeRoom.roomKey)
                    onStatus(t('PeerChat room key copied'))
                  }}
                >
                  <Text style={[styles.memberMessage, { color: colors.accent }]}>{t('Copy room key')}</Text>
                </Pressable>
                <Text style={[styles.roomInfoTitle, { color: colors.text }]}>{t('Moderation')}</Text>
                {ROOM_CHECKS.map((check) => (
                  <Text key={check.key} style={[styles.helper, { color: colors.muted }]}>
                    {tKey(activeRoom.moderation[check.key] === false ? check.off : check.on)}
                  </Text>
                ))}
                {/* The English has always read "messages", whatever the count. */}
                <Text style={[styles.helper, { color: colors.muted }]}>
                  {tp({ one: 'Spam limit: {count} messages / 10 seconds', other: 'Spam limit: {count} messages / 10 seconds' }, activeRoom.moderation.spamRateLimit)}
                </Text>
              </View>
            )}
            {activeRoom.members.length > 0 && (
              <View style={styles.memberList}>
                <Text style={[styles.roomInfoTitle, { color: colors.text }]}>
                  {t('People ({count})', { count: activeRoom.members.length })}
                </Text>
                <TextInput
                  autoCapitalize='none'
                  autoCorrect={false}
                  maxLength={PEERCHAT_SEARCH_QUERY_MAX_CHARACTERS}
                  onChangeText={setMemberSearchQuery}
                  placeholder={t('Search people')}
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { backgroundColor: colors.input, color: colors.text }]}
                  value={memberSearchQuery}
                />
                {visibleMembers.map((member) => (
                  <Pressable
                    accessibilityHint={t('Opens peer profile')}
                    accessibilityRole='button'
                    key={peerChatMemberKey(member)}
                    onPress={() => replaceModal(() => setShowRoomInfo(false), () => setProfileTarget(member))}
                    style={[styles.memberRow, { backgroundColor: colors.input }]}
                  >
                    <View style={styles.memberAvatarWrap}>
                      {member.avatar
                        ? <Image source={{ uri: member.avatar }} style={styles.memberAvatar} />
                        : (
                          <View style={[styles.memberAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                            <Text style={[styles.memberAvatarText, { color: colors.accent }]}>{getRoomInitials(member.username)}</Text>
                          </View>
                          )}
                      <View style={[styles.onlineDot, { backgroundColor: memberDotColor(member, colors) }]} />
                    </View>
                    <View style={styles.memberCopy}>
                      <Text style={[styles.memberName, { color: colors.text }]}>{member.username}</Text>
                      <Text numberOfLines={1} style={[styles.attachmentMeta, { color: colors.muted }]}>
                        {member.bio || formatMemberPresence(member)}
                      </Text>
                    </View>
                    <Text style={[styles.memberMessage, { color: member.self ? colors.muted : colors.accent }]}>
                      {member.self ? t('You') : t('Message')}
                    </Text>
                    {activeRoom.isCreator && !member.self && (
                      <Pressable
                        accessibilityHint={t('Removes {name} from this room', { name: member.username })}
                        accessibilityRole='button'
                        hitSlop={6}
                        onPress={() => confirmRemoveMember(member)}
                        style={styles.memberRemove}
                      >
                        <Text style={[styles.memberMessage, { color: colors.danger }]}>{t('Remove')}</Text>
                      </Pressable>
                    )}
                  </Pressable>
                ))}
                {visibleMembers.length === 0 && (
                  <Text style={[styles.helper, { color: colors.muted }]}>{t('No matching people.')}</Text>
                )}
              </View>
            )}
              </ScrollView>
            </SafeAreaView>
          </KeyboardAvoidingView>
        </Modal>

        <Modal
          supportedOrientations={MODAL_ORIENTATIONS}
          animationType='fade'
          onDismiss={flushPendingModal}
          onRequestClose={closeRoomDraft}
          statusBarTranslucent
          transparent
          visible={roomDraft !== null}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.roomInfoModalRoot}
          >
            <Pressable
              accessibilityLabel={t('Close edit room')}
              accessibilityRole='button'
              onPress={closeRoomDraft}
              style={styles.roomInfoBackdrop}
            />
            <SafeAreaView
              edges={['bottom', 'left', 'right']}
              style={[styles.roomInfoPanel, { backgroundColor: colors.surface }]}
            >
              <View style={[styles.roomInfoHeader, { borderBottomColor: colors.border }]}>
                <Text style={[styles.roomInfoHeading, { color: colors.text }]}>{t('Edit room')}</Text>
                <Pressable
                  accessibilityLabel={t('Close edit room')}
                  accessibilityRole='button'
                  hitSlop={8}
                  onPress={closeRoomDraft}
                  style={styles.roomInfoClose}
                >
                  <CloseIcon width={18} height={18} color={colors.muted} />
                </Pressable>
              </View>
              {roomDraft && (
                <ScrollView keyboardShouldPersistTaps='handled' contentContainerStyle={styles.roomInfo}>
                  <Pressable
                    accessibilityRole='button'
                    disabled={isBusy}
                    onPress={() => chooseAvatar(roomDraft.avatar, (avatar) => changeRoomDraft({ avatar }))}
                    style={styles.avatarEditor}
                  >
                    {roomDraft.avatar
                      ? <Image source={{ uri: roomDraft.avatar }} style={styles.avatarEditorImage} />
                      : <View style={[styles.avatarEditorImage, { backgroundColor: colors.accentSoft }]} />}
                    <Text style={[styles.memberMessage, { color: colors.accent }]}>
                      {roomDraft.avatar ? t('Change room picture') : t('Add room picture')}
                    </Text>
                  </Pressable>
                  <TextInput
                    value={roomDraft.name}
                    onChangeText={(name) => changeRoomDraft({ name })}
                    maxLength={80}
                    placeholder={t('Room name')}
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { backgroundColor: colors.input, color: colors.text }]}
                  />
                  <TextInput
                    value={roomDraft.bio}
                    onChangeText={(bio) => changeRoomDraft({ bio })}
                    maxLength={300}
                    multiline
                    placeholder={t('Description (optional)')}
                    placeholderTextColor={colors.muted}
                    style={[styles.input, styles.bioInput, { backgroundColor: colors.input, color: colors.text }]}
                  />
                  <TextInput
                    value={roomDraft.link}
                    onChangeText={(link) => changeRoomDraft({ link })}
                    autoCapitalize='none'
                    autoCorrect={false}
                    maxLength={512}
                    placeholder={t('https:// link (optional)')}
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { backgroundColor: colors.input, color: colors.text }]}
                  />
                  <Text style={[styles.actionSectionTitle, { color: colors.text }]}>{t('Room moderation')}</Text>
                  {renderRoomChecks(roomDraft.checks, (checks) => changeRoomDraft({ checks }), roomDraft.roomKey === PRE_JOINED_PEERCHAT_ROOM_KEY)}
                  <Pressable
                    accessibilityHint={t('Cycles between 5, 10, and 15 messages per 10 seconds')}
                    accessibilityRole='button'
                    onPress={() => changeRoomDraft({ spamRateLimit: nextSpamRateLimit(roomDraft.spamRateLimit) })}
                    style={[styles.preferenceRow, { backgroundColor: colors.input }]}
                  >
                    <View style={styles.preferenceCopy}>
                      <Text style={[styles.memberName, { color: colors.text }]}>{t('Spam limit')}</Text>
                      <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{t('Per peer, within 10 seconds')}</Text>
                    </View>
                    <Text style={[styles.preferenceState, { color: colors.accent }]}>{roomDraft.spamRateLimit}</Text>
                  </Pressable>
                  <Text style={[styles.helper, { color: colors.muted }]}>{t('Everyone in the room sees the change.')}</Text>
                  {error && <Text accessibilityRole='alert' style={[styles.modalError, { color: colors.danger }]}>{error}</Text>}
                  <Pressable
                    accessibilityRole='button'
                    disabled={!roomDraft.name.trim() || isBusy}
                    onPress={saveRoomDraft}
                    style={[styles.actionSubmit, { backgroundColor: colors.accent }, !roomDraft.name.trim() || isBusy ? styles.disabled : null]}
                  >
                    {isBusy
                      ? <ActivityIndicator color='#ffffff' />
                      : <Text style={styles.actionSubmitText}>{t('Save')}</Text>}
                  </Pressable>
                </ScrollView>
              )}
            </SafeAreaView>
          </KeyboardAvoidingView>
        </Modal>

        {activeRoom.removedByCreator && (
          <Text style={[styles.dmStatus, { color: colors.danger, backgroundColor: colors.surface }]}>
            {t('You were removed from this room by {name}.', { name: activeRoom.createdByName || t('whoever made it') })}
          </Text>
        )}

        {activeRoom.isDM && activeRoom.pendingAcceptance && (
          <Text style={[styles.dmStatus, { color: colors.muted, backgroundColor: colors.surface }]}>{t('Waiting for this peer to accept your message request.')}</Text>
        )}

        {moderationWarning && (
          <View style={[styles.moderationWarning, { backgroundColor: colors.surface, borderColor: colors.danger }]}>
            <Text numberOfLines={2} style={[styles.moderationWarningText, { color: colors.text }]}>
              {t('Message blocked: {reason}', { reason: moderationWarning })}
            </Text>
            <Pressable
              accessibilityLabel={t('Dismiss moderation warning')}
              accessibilityRole='button'
              hitSlop={8}
              onPress={() => setModerationWarning(null)}
              style={styles.moderationWarningClose}
            >
              <CloseIcon width={16} height={16} color={colors.muted} />
            </Pressable>
          </View>
        )}
        {activeRoom.isDM && activeRoom.rejected && (
          <Text style={[styles.dmStatus, { color: colors.danger, backgroundColor: colors.surface }]}>{t('This peer declined the message request.')}</Text>
        )}

        {offlineDirectPeer && !isDirectMessageClosed && !activeRoom.rejected && (
          <Text style={[styles.dmStatus, { color: colors.muted, backgroundColor: colors.surface }]}>
            {Platform.OS === 'ios'
              ? t('{name} is offline. Your message arrives the next time you are both online, and iOS suspends apps in the background, so keep PeerSky open.', { name: offlineDirectPeer.username })
              : t('{name} is offline. Your message arrives the next time you are both online, so keep PeerSky running in the background.', { name: offlineDirectPeer.username })}
          </Text>
        )}

        {isDirectMessageLeft && (
          <Text style={[styles.dmStatus, { color: colors.danger, backgroundColor: colors.surface }]}>
            {t('{name} left this chat.', { name: activeRoom.leftByName || activeRoom.name })}
          </Text>
        )}

        {isDirectMessageBlocked && (
          <Text style={[styles.dmStatus, { color: colors.danger, backgroundColor: colors.surface }]}>
            {blockedTheDirectMessage
              ? t('You blocked this person. Unblock them in PeerChat settings to message them again.')
              : t('This peer blocked your direct messages.')}
          </Text>
        )}

        {isSearching && (
          <View style={[styles.searchRow, { borderBottomColor: colors.border }]}>
            <TextInput
              autoFocus
              maxLength={PEERCHAT_SEARCH_QUERY_MAX_CHARACTERS}
              onChangeText={setSearchQuery}
              placeholder={t('Search messages')}
              placeholderTextColor={colors.muted}
              returnKeyType='search'
              style={[styles.searchInput, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]}
              value={searchQuery}
            />
            <Text style={[styles.searchCount, { color: colors.muted }]}>
              {searchQuery.trim() ? visibleMessages.length : messages.length}
            </Text>
          </View>
        )}

        <View style={styles.messageListContainer}>
          <FlatList
          ref={messageListRef}
          data={displayedMessages}
          inverted
          // A tap in the chat puts the keyboard away before a link or a
          // picture in it opens, so the keyboard is not left up over them.
          // Send is under the list, and takes the first tap.
          keyboardShouldPersistTaps='never'
          keyExtractor={(item) => item.id}
          contentContainerStyle={displayedMessages.length > 0 ? styles.messageList : styles.emptyMessageList}
          maintainVisibleContentPosition={showScrollToLatest && !isSearching ? KEEP_MESSAGES_PLACE : undefined}
          onMomentumScrollEnd={({ nativeEvent }) => noteMessageScroll(nativeEvent.contentOffset.y)}
          onScrollBeginDrag={() => { isHoldingMessagesRef.current = true }}
          onScrollEndDrag={({ nativeEvent }) => {
            isHoldingMessagesRef.current = false
            noteMessageScroll(nativeEvent.contentOffset.y)
          }}
          onScroll={({ nativeEvent }) => noteMessageScroll(nativeEvent.contentOffset.y)}
          scrollEventThrottle={100}
          onScrollToIndexFailed={({ averageItemLength, index }) => {
            messageListRef.current?.scrollToOffset({
              animated: false,
              offset: Math.max(0, averageItemLength * index)
            })
            // Near it now, so it has been drawn: once more, to land on it.
            const target = scrollTargetRef.current
            if (!target || scrollAttemptsRef.current >= 5) return
            scrollAttemptsRef.current += 1
            scrollToMessage(target, true)
          }}
          renderItem={({ item, index }) => {
            const dateLabel = formatPeerChatDateLabel(item.timestamp)
            const previousDateLabel = index < displayedMessages.length - 1
              ? formatPeerChatDateLabel(displayedMessages[index + 1].timestamp)
              : ''
            const senderMember = !item.self && !item.system ? membersById.get(item.sender) : null
            // Back to back from one person: one name, close together.
            const place = messagePlaces.get(item.id)
            // A picture or video shown in the chat gets a bubble that fits it.
            const media = isInlinePeerChatMedia(item)
            const long = !item.fileName && !item.system && isLongMessage(item.message)
            const opened = long && openedLongMessages.has(item.id)
            const marked = selectedMessageIds?.has(item.id) === true || highlightedMessageId === item.id
            const pickHint = selectedMessageIds
              ? selectedMessageIds.has(item.id) ? t('Picked to forward. Tap to leave it out') : t('Tap to pick it to forward')
              : ''
            const holdMessage = () => {
              tapFeedback()
              showMessageActions(item)
            }
            return (
              <View>
              {!!dateLabel && dateLabel !== previousDateLabel && (
                <Text accessibilityRole='text' style={[styles.dateDivider, { color: colors.muted }]}>{dateLabel}</Text>
              )}
              <View style={[
                styles.messageRow,
                item.self ? styles.messageRowSelf : null,
                item.system ? styles.systemMessageRow : null,
                place?.followed ? styles.messageRowFollowed : null
              ]}
              >
              {/* Who sent it goes over the bubble, in grey, as AI Chat names
                  the model over an answer. While picking, a tap on it picks. */}
              {!item.self && !item.system && !place?.grouped && (
                <Pressable
                  accessibilityHint={pickHint || t("Opens {name}'s profile", { name: item.senderName })}
                  accessibilityRole='button'
                  hitSlop={4}
                  onPress={() => {
                    if (selectedMessageIds) toggleSelectedMessage(item)
                    else openMessageSenderProfile(item)
                  }}
                  style={({ pressed }) => [styles.messageSenderRow, pressed ? styles.pressed : null]}
                >
                  {senderMember?.avatar
                    ? <Image source={{ uri: senderMember.avatar }} style={styles.messageSenderAvatar} />
                    : (
                      <View style={[styles.messageSenderAvatar, styles.messageSenderAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                        <Text style={[styles.messageSenderAvatarText, { color: colors.accent }]}>{getRoomInitials(item.senderName)}</Text>
                      </View>
                      )}
                  <Text numberOfLines={1} style={[styles.senderName, { color: colors.muted }]}>{item.senderName}</Text>
                </Pressable>
              )}
              <PressPop
                accessibilityHint={pickHint || t('Long press for message actions')}
                accessibilityRole={item.system ? 'text' : 'button'}
                accessibilityState={selectedMessageIds ? { selected: selectedMessageIds.has(item.id) } : undefined}
                disabled={item.system}
                onPress={selectedMessageIds ? () => toggleSelectedMessage(item) : undefined}
                onLongPress={() => {
                  if (item.system) return
                  if (selectedMessageIds) {
                    toggleSelectedMessage(item)
                    return
                  }
                  tapFeedback()
                  showMessageActions(item)
                }}
                // While picking, a tap picks: links, names and files in the
                // message wait until picking ends.
                pointerEvents={selectedMessageIds ? 'box-only' : 'auto'}
                style={[
                  styles.messageBubble,
                  item.system ? styles.systemMessage : null,
                  media ? styles.messageBubbleMedia : null,
                  place?.followed ? (item.self ? styles.messageBubbleFollowedSelf : styles.messageBubbleFollowed) : null,
                  // A notice such as who joined is a quiet line, not a bubble.
                  { backgroundColor: item.system ? 'transparent' : item.self ? colors.selfBubble : colors.peerBubble },
                  // Picked to forward, or the message a reply or a search led to.
                  marked ? [styles.messageBubblePicked, { borderColor: colors.accent }] : null
                ]}
              >
                {item.forwarded && (
                  <Text style={[styles.forwardedLabel, media ? styles.messageBubbleMediaInset : null, { color: colors.muted }]}>{t('Forwarded')}</Text>
                )}
                {item.replyTo && (
                  // Tapping the quote goes to the message it quotes.
                  <Pressable
                    accessibilityHint={t('Shows the message this replies to')}
                    accessibilityRole='button'
                    onLongPress={holdMessage}
                    onPress={() => jumpToMessage(item.replyTo?.id || '')}
                    style={[styles.quotedReply, media ? styles.quotedReplyMedia : null, { borderLeftColor: colors.accent, backgroundColor: colors.input }]}
                  >
                    <Text numberOfLines={1} style={[styles.quotedReplySender, { color: colors.accent }]}>
                      {item.replyTo.sn || item.replyTo.sender}
                    </Text>
                    <Text numberOfLines={2} style={[styles.quotedReplyText, { color: colors.muted }]}>
                      {item.replyTo.text}
                    </Text>
                  </Pressable>
                )}
                {item.fileName
                  ? (
                    <PeerChatAttachment
                      colors={colors}
                      item={item}
                      onCallRpc={callRpc}
                      onOpenLocalFile={onOpenLocalFile}
                      onOpenUrl={onOpenUrl}
                      onShowActions={holdMessage}
                      onStatus={onStatus}
                      roomKey={activeRoom.roomKey}
                      onViewMedia={setMediaTarget}
                    />
                    )
                  : (
                    <>
                      {/* A long text shows its first lines and Read more.
                          Files and media are never cut, so nothing sent is
                          hidden behind it. */}
                      <View style={long && !opened ? styles.messageCollapsed : null}>
                        {/* A notice such as who joined reads as plain grey text. */}
                        {item.system
                          ? <Text style={[styles.systemMessageText, { color: colors.muted }]}>{item.message}</Text>
                          : renderMessageText(
                            item.message,
                            mentionNames,
                            colors,
                            {
                              onCopyCode: copyMessageCode,
                              onHold: () => {
                                tapFeedback()
                                showMessageActions(item)
                              },
                              onHoldLink: setLinkActionTarget,
                              onOpenLink: openMessageLink,
                              onOpenMention: openMentionProfile
                            }
                          )}
                      </View>
                      {long && (
                        <Pressable
                          accessibilityRole='button'
                          accessibilityState={{ expanded: opened }}
                          hitSlop={8}
                          onLongPress={holdMessage}
                          onPress={() => {
                            openedLongMessages.toggle(item.id)
                            setOpenedRevision((value) => value + 1)
                          }}
                          style={({ pressed }) => [styles.readMore, pressed ? styles.disabled : null]}
                        >
                          <Text style={[styles.readMoreText, { color: colors.text }]}>
                            {opened ? t('Show less') : t('Read more')}
                          </Text>
                        </Pressable>
                      )}
                      <PeerChatLinkCard
                        colors={colors}
                        message={item.message}
                        onOpenUrl={onOpenUrl}
                        onShowActions={holdMessage}
                        preview={item.preview}
                      />
                    </>
                    )}
              </PressPop>
              {item.reactions && item.reactions.length > 0 && (
                <View style={[styles.reactionRow, item.self ? styles.reactionRowSelf : null]}>
                  {item.reactions.map((reaction) => (
                    <Pressable
                      accessibilityActions={[{ name: Platform.OS === 'ios' ? whoReacted : 'longpress', label: whoReacted }]}
                      accessibilityLabel={tp({ one: '{emoji}, {count} reaction', other: '{emoji}, {count} reactions' }, reaction.count, { emoji: reaction.emoji })}
                      accessibilityRole='button'
                      disabled={isBusy}
                      key={reaction.emoji}
                      onAccessibilityAction={() => setReactorsTarget({ messageId: item.id, emoji: reaction.emoji })}
                      onLongPress={() => {
                        tapFeedback()
                        setReactorsTarget({ messageId: item.id, emoji: reaction.emoji })
                      }}
                      onPress={() => sendReaction(item.id, reaction.emoji)}
                      style={[
                        styles.reactionBubble,
                        {
                          backgroundColor: reaction.self ? colors.accentSoft : colors.surface,
                          borderColor: reaction.self ? colors.accent : colors.border
                        },
                        isBusy ? styles.disabled : null
                      ]}
                    >
                      <Text style={[styles.reactionText, { color: colors.text }]}>{reaction.emoji} {reaction.count}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {/* Left off when the next one in the group says the same, so the
                  last of a group always has its time. */}
              {!place?.sameTime && (
                <Text style={[styles.messageTime, item.system ? styles.systemMessageTime : null, { color: colors.muted }]}>
                  {formatMessageTime(item.timestamp)}
                </Text>
              )}
              </View>
              </View>
            )
          }}
          ListEmptyComponent={(
            <View style={styles.emptyState}>
              <Text style={[styles.emptyTitle, { color: colors.text }]}>
                {isSearching && searchQuery.trim() ? t('No matching messages') : t('No messages yet')}
              </Text>
              <Text style={[styles.helper, styles.emptyHelper, { color: colors.muted }]}>
                {isSearching && searchQuery.trim()
                  ? t('Try another search term.')
                  : t('Share the room key, then start the conversation.')}
              </Text>
            </View>
          )}
          />
          {/* AI Chat's own button back to the newest. */}
          {showScrollToLatest && !isSearching && (
            <ToLatest colors={colors} onPress={showLatestMessages} />
          )}
        </View>

        {error && <Text style={[styles.inlineError, { color: colors.danger }]}>{error}</Text>}
        {chatNote && (
          <Text accessibilityLiveRegion='polite' style={[styles.chatNote, { color: colors.muted }]}>{chatNote}</Text>
        )}

        {/* As AI Chat's bar over a question being edited. */}
        {replyTarget && (
          <View style={[styles.replyComposer, { borderTopColor: colors.border, backgroundColor: colors.surface }]}>
            <View style={[styles.replyComposerCopy, { borderLeftColor: colors.accent }]}>
              <Text numberOfLines={1} style={[styles.replyComposerTitle, { color: colors.accent }]}>
                {t('Replying to {name}', { name: replyTarget.sn || replyTarget.sender })}
              </Text>
              <Text numberOfLines={1} style={[styles.replyComposerText, { color: colors.muted }]}>
                {replyTarget.text}
              </Text>
            </View>
            <Pressable
              accessibilityLabel={t('Cancel reply')}
              accessibilityRole='button'
              hitSlop={8}
              onPress={() => { if (composerRoomKeyRef.current) setRoomReply(composerRoomKeyRef.current, null) }}
              style={({ pressed }) => [styles.cancelReply, pressed ? styles.pressed : null]}
            >
              <CloseIcon width={16} height={16} color={colors.muted} />
            </Pressable>
          </View>
        )}
        {mentionCandidates.length > 0 && (
          <View style={[styles.mentionSuggestions, { borderTopColor: colors.border, backgroundColor: colors.surface }]}>
            <ScrollView horizontal keyboardShouldPersistTaps='handled' showsHorizontalScrollIndicator={false}>
              <View style={styles.mentionSuggestionRow}>
                {mentionCandidates.map((member) => (
                  <Pressable
                    accessibilityLabel={t('Mention {name}', { name: member.username })}
                    accessibilityRole='button'
                    key={member.id}
                    onPress={() => setComposer((current) => insertMention(current, member.username))}
                    style={[styles.mentionSuggestion, { backgroundColor: colors.accentSoft }]}
                  >
                    <Text style={[styles.mentionSuggestionText, { color: colors.accent }]}>@{member.username}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          </View>
        )}
        {showComposerEmoji && (
          <View style={[styles.emojiPanel, { borderTopColor: colors.border, backgroundColor: colors.surface }]}>
            <View style={styles.emojiQuickRow}>
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  accessibilityLabel={t('Insert {emoji}', { emoji })}
                  accessibilityRole='button'
                  key={emoji}
                  onPress={() => insertComposerEmoji(emoji)}
                  style={styles.reactionPickerButton}
                >
                  <Text style={styles.reactionPickerEmoji}>{emoji}</Text>
                </Pressable>
              ))}
            </View>
            {recentEmojis.length > 0 && !emojiSearchQuery.trim() && (
              <View>
                <Text style={[styles.emojiSectionLabel, { color: colors.muted }]}>{t('Recent')}</Text>
                <ScrollView
                  horizontal
                  keyboardShouldPersistTaps='handled'
                  showsHorizontalScrollIndicator={false}
                >
                  {recentEmojis.map((emoji) => (
                    <Pressable
                      accessibilityLabel={t('Insert {emoji}', { emoji })}
                      accessibilityRole='button'
                      key={emoji}
                      onPress={() => insertComposerEmoji(emoji)}
                      style={styles.emojiGridButton}
                    >
                      <Text style={styles.reactionPickerEmoji}>{emoji}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}
            <TextInput
              autoCapitalize='none'
              autoCorrect={false}
              maxLength={PEERCHAT_EMOJI_SEARCH_MAX_CHARACTERS}
              onChangeText={setEmojiSearchQuery}
              placeholder={t('Search emoji, e.g. cat')}
              placeholderTextColor={colors.muted}
              style={[styles.emojiSearch, { backgroundColor: colors.input, color: colors.text }]}
              value={emojiSearchQuery}
            />
            <FlatList
              contentContainerStyle={styles.emojiGrid}
              data={visibleEmoji}
              initialNumToRender={64}
              keyboardShouldPersistTaps='handled'
              keyExtractor={(item) => item.emoji}
              ListEmptyComponent={<Text style={[styles.emojiEmpty, { color: colors.muted }]}>{t('No emoji found')}</Text>}
              maxToRenderPerBatch={64}
              numColumns={8}
              renderItem={({ item }) => (
                <Pressable
                  accessibilityLabel={t('Insert {emoji}', { emoji: item.keywords[0]?.replaceAll('_', ' ') || item.emoji })}
                  accessibilityRole='button'
                  onPress={() => insertComposerEmoji(item.emoji)}
                  style={styles.emojiGridButton}
                >
                  <Text style={styles.reactionPickerEmoji}>{item.emoji}</Text>
                </Pressable>
              )}
              style={styles.emojiGridList}
              windowSize={4}
            />
          </View>
        )}
        {selectedMessageIds
          ? (
            <View style={[styles.composer, { borderTopColor: colors.border }]}>
              <Pressable
                accessibilityRole='button'
                onPress={() => setSelectedMessageIds(null)}
                style={[styles.selectBarButton, { backgroundColor: colors.input }]}
              >
                <Text style={[styles.selectBarButtonText, { color: colors.text }]}>{t('Cancel')}</Text>
              </Pressable>
              <Text accessibilityLiveRegion='polite' style={[styles.selectBarCount, { color: colors.muted }]}>
                {tp({ one: '{count} selected', other: '{count} selected' }, selectedMessageIds.size)}
              </Text>
              <Pressable
                accessibilityRole='button'
                disabled={selectedMessageIds.size === 0 || isBusy}
                onPress={() => {
                  setForwardQuery('')
                  setIsForwardOpen(true)
                }}
                style={[styles.selectBarButton, { backgroundColor: colors.accent }, selectedMessageIds.size === 0 || isBusy ? styles.disabled : null]}
              >
                <Text style={[styles.selectBarButtonText, { color: '#ffffff' }]}>{t('Forward')}</Text>
              </Pressable>
            </View>
            )
          : (
        // AI Chat's box: round outlined buttons, a pill to type in and a round
        // send button. The emoji button lights up while its panel is open.
        <View style={[styles.composer, { borderTopColor: colors.border }]}>
          <Pressable
            accessibilityLabel={t('Choose emoji')}
            accessibilityRole='button'
            accessibilityState={{ disabled: !canWrite, expanded: showComposerEmoji }}
            disabled={!canWrite}
            hitSlop={2}
            onPress={() => {
              setEmojiSearchQuery('')
              setShowComposerEmoji((current) => !current)
            }}
            style={({ pressed }) => [
              styles.composerButton,
              showComposerEmoji
                ? { backgroundColor: colors.accentSoft, borderColor: colors.accent }
                : { borderColor: colors.border },
              !canWrite ? styles.disabled : pressed ? styles.pressed : null
            ]}
          >
            <SmileIcon width={20} height={20} color={showComposerEmoji ? colors.accent : colors.muted} />
          </Pressable>
          <Pressable
            accessibilityLabel={t('Attach file')}
            accessibilityRole='button'
            accessibilityState={{ disabled: !canWrite }}
            disabled={!canWrite}
            hitSlop={2}
            onPress={attachFile}
            style={({ pressed }) => [
              styles.composerButton,
              { borderColor: colors.border },
              !canWrite ? styles.disabled : pressed ? styles.pressed : null
            ]}
          >
            <PaperclipIcon width={19} height={19} color={colors.muted} />
          </Pressable>
          <TextInput
            value={composer}
            onChangeText={setComposer}
            placeholder={t('Message')}
            placeholderTextColor={colors.muted}
            multiline
            // A message box, never a login. Without these, Android took it for
            // one once a message was sent and offered saved passwords over the
            // keyboard.
            autoComplete='off'
            importantForAutofill='no'
            textContentType='none'
            editable={!activeRoom.pendingAcceptance && !activeRoom.rejected && !isDirectMessageClosed}
            maxLength={64 * 1024}
            style={[
              styles.composerInput,
              { backgroundColor: colors.input, color: colors.text, borderColor: colors.border }
            ]}
          />
          <Pressable
            accessibilityLabel={t('Send')}
            accessibilityRole='button'
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            hitSlop={2}
            onPress={sendMessage}
            style={({ pressed }) => [
              styles.sendButton,
              { backgroundColor: colors.accent },
              !canSend ? styles.disabled : pressed ? styles.pressed : null
            ]}
          >
            <SendIcon width={20} height={20} color='#ffffff' />
          </Pressable>
        </View>
            )}
        <Modal
          supportedOrientations={MODAL_ORIENTATIONS}
          animationType='fade'
          onRequestClose={() => setIsForwardOpen(false)}
          statusBarTranslucent
          transparent
          visible={isForwardOpen}
        >
          <KeyboardAvoidingView behavior='padding' style={styles.roomInfoModalRoot}>
            <Pressable
              accessibilityLabel={t('Close forward')}
              accessibilityRole='button'
              onPress={() => setIsForwardOpen(false)}
              style={styles.roomInfoBackdrop}
            />
            <SafeAreaView
              edges={['bottom', 'left', 'right']}
              style={[styles.roomInfoPanel, { backgroundColor: colors.surface }]}
            >
              <View style={[styles.roomInfoHeader, { borderBottomColor: colors.border }]}>
                <Text style={[styles.roomInfoHeading, { color: colors.text }]}>{t('Forward to')}</Text>
                <Pressable
                  accessibilityLabel={t('Close forward')}
                  accessibilityRole='button'
                  hitSlop={8}
                  onPress={() => setIsForwardOpen(false)}
                >
                  <CloseIcon width={18} height={18} color={colors.muted} />
                </Pressable>
              </View>
              <ScrollView keyboardShouldPersistTaps='handled' contentContainerStyle={styles.discoverBody}>
                <TextInput
                  autoCapitalize='none'
                  autoCorrect={false}
                  maxLength={PEERCHAT_SEARCH_QUERY_MAX_CHARACTERS}
                  onChangeText={setForwardQuery}
                  placeholder={t('Search chats')}
                  placeholderTextColor={colors.muted}
                  returnKeyType='search'
                  style={[styles.input, { backgroundColor: colors.input, color: colors.text }]}
                  value={forwardQuery}
                />
                {rooms
                  .filter((room) => !room.pendingAcceptance && !room.rejected &&
                    (!forwardQuery.trim() || room.name.toLowerCase().includes(forwardQuery.trim().toLowerCase())))
                  .map((room) => (
                    <Pressable
                      accessibilityHint={t('Forwards the picked messages to {name}', { name: room.name })}
                      accessibilityRole='button'
                      key={room.roomKey}
                      onPress={() => forwardSelectedMessages(room)}
                      style={[styles.memberRow, { backgroundColor: colors.input }]}
                    >
                      <View style={styles.memberAvatarWrap}>
                        {room.avatar
                          ? <Image source={{ uri: room.avatar }} style={styles.memberAvatar} />
                          : (
                            <View style={[styles.memberAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                              <Text style={[styles.memberAvatarText, { color: colors.accent }]}>{getRoomInitials(room.name)}</Text>
                            </View>
                            )}
                      </View>
                      <View style={styles.memberCopy}>
                        <Text numberOfLines={1} style={[styles.memberName, { color: colors.text }]}>{room.name}</Text>
                      </View>
                    </Pressable>
                  ))}
              </ScrollView>
            </SafeAreaView>
          </KeyboardAvoidingView>
        </Modal>
        <Modal
          supportedOrientations={MODAL_ORIENTATIONS}
          animationType='fade'
          onDismiss={flushPendingModal}
          onRequestClose={() => setMessageActionTarget(null)}
          statusBarTranslucent
          transparent
          visible={messageActionTarget !== null}
        >
          {/* Raised over the keyboard while every emoji is searched. */}
          <KeyboardAvoidingView
            accessibilityViewIsModal
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.actionSheetRoot}
          >
            <Pressable
              accessibilityLabel={t('Close message actions')}
              accessibilityRole='button'
              onPress={() => setMessageActionTarget(null)}
              style={styles.actionSheetBackdrop}
            />
            {messageActionTarget && isReactionPickerOpen && (
              <SafeAreaView
                edges={['bottom', 'left', 'right']}
                style={[styles.actionSheet, styles.pickerSheet, { backgroundColor: colors.surface }]}
              >
                <View style={styles.actionSheetHeader}>
                  <Pressable
                    accessibilityLabel={t('Back')}
                    accessibilityRole='button'
                    hitSlop={8}
                    onPress={() => setIsReactionPickerOpen(false)}
                    style={({ pressed }) => [styles.actionSheetBack, pressed ? styles.pressed : null]}
                  >
                    <BackIcon width={CHAT_HEADER_ICON_SIZE} height={CHAT_HEADER_ICON_SIZE} color={colors.accent} />
                  </Pressable>
                  <Text accessibilityRole='header' numberOfLines={1} style={[styles.actionSheetTitle, { color: colors.text }]}>
                    {t('Choose emoji')}
                  </Text>
                </View>
                <EmojiPicker
                  colors={colors}
                  entries={PEERCHAT_EMOJI_ENTRIES}
                  groups={PEERCHAT_EMOJI_GROUPS}
                  label={(emoji) => t('React with {emoji}', { emoji })}
                  onPick={(emoji) => sendPickedReaction(messageActionTarget.id, emoji)}
                  recent={recentEmojis}
                  selected={messageActionTarget.reactions?.find((reaction) => reaction.self)?.emoji}
                />
              </SafeAreaView>
            )}
            {messageActionTarget && !isReactionPickerOpen && (
              <SafeAreaView
                edges={['bottom', 'left', 'right']}
                style={[styles.actionSheet, { backgroundColor: colors.surface }]}
              >
                <Text numberOfLines={1} style={[styles.actionSheetTitle, { color: colors.text }]}>
                  {messageActionTarget.self ? t('You') : messageActionTarget.senderName}
                </Text>
                <Text numberOfLines={2} style={[styles.actionSheetPreview, { color: colors.muted }]}>
                  {Array.from(messagePreviewText(messageActionTarget)).slice(0, 200).join('')}
                </Text>
                {!isMessageInfoVisible && (
                  <View style={[styles.actionSheetReactionRow, { backgroundColor: colors.input }]}>
                    {QUICK_REACTIONS.map((emoji) => (
                      <Pressable
                        accessibilityLabel={t('React with {emoji}', { emoji })}
                        accessibilityRole='button'
                        disabled={isBusy}
                        key={emoji}
                        onPress={() => sendMessageActionReaction(messageActionTarget.id, emoji)}
                        style={[styles.reactionPickerButton, isBusy ? styles.disabled : null]}
                      >
                        <Text style={styles.reactionPickerEmoji}>{emoji}</Text>
                      </Pressable>
                    ))}
                    {/* Any other emoji, from every one there is. */}
                    <Pressable
                      accessibilityLabel={t('More reactions')}
                      accessibilityRole='button'
                      disabled={isBusy}
                      onPress={() => setIsReactionPickerOpen(true)}
                      style={({ pressed }) => [styles.reactionPickerButton, isBusy ? styles.disabled : pressed ? styles.pressed : null]}
                    >
                      <PlusIcon width={20} height={20} color={colors.muted} />
                    </Pressable>
                  </View>
                )}
                <View style={[styles.actionSheetDivider, { backgroundColor: colors.border }]} />
                {isMessageInfoVisible
                  ? (
                    <>
                      <Text style={[styles.actionSheetDetails, { color: colors.text }]}>
                        {formatPeerChatMessageDetails(messageActionTarget.timestamp)}
                      </Text>
                      <Pressable accessibilityRole='button' onPress={() => setIsMessageInfoVisible(false)} style={styles.actionSheetAction}>
                        <Text style={[styles.actionSheetActionText, { color: colors.accent }]}>{t('Back')}</Text>
                      </Pressable>
                    </>
                    )
                  : (
                    <>
                      <Pressable accessibilityRole='button' onPress={() => replyToMessage(messageActionTarget)} style={styles.actionSheetAction}>
                        <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Reply')}</Text>
                      </Pressable>
                      <Pressable accessibilityRole='button' onPress={() => copyMessageText(messageActionTarget)} style={styles.actionSheetAction}>
                        <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Copy text')}</Text>
                      </Pressable>
                      <Pressable accessibilityRole='button' onPress={() => startSelectingMessages(messageActionTarget)} style={styles.actionSheetAction}>
                        <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Select')}</Text>
                      </Pressable>
                      {canSaveMessageMedia(messageActionTarget) && (
                        <Pressable accessibilityRole='button' onPress={() => saveMessageMedia(messageActionTarget)} style={styles.actionSheetAction}>
                          <Text style={[styles.actionSheetActionText, { color: colors.text }]}>
                            {Platform.OS === 'ios' ? t('Save to Photos') : t('Save to gallery')}
                          </Text>
                        </Pressable>
                      )}
                      <Pressable accessibilityRole='button' onPress={showMessageInfo} style={styles.actionSheetAction}>
                        <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Info')}</Text>
                      </Pressable>
                      {!messageActionTarget.self && !messageActionTarget.system && (
                        <>
                          <Pressable accessibilityRole='button' onPress={() => reportMessage(messageActionTarget)} style={styles.actionSheetAction}>
                            <Text style={[styles.actionSheetActionText, { color: colors.danger }]}>{t('Report')}</Text>
                          </Pressable>
                          <Pressable accessibilityRole='button' onPress={() => blockMessageSender(messageActionTarget)} style={styles.actionSheetAction}>
                            <Text style={[styles.actionSheetActionText, { color: colors.danger }]}>
                              {t('Block {name}', { name: messageActionTarget.senderName })}
                            </Text>
                          </Pressable>
                        </>
                      )}
                      <Pressable accessibilityRole='button' onPress={() => setMessageActionTarget(null)} style={styles.actionSheetAction}>
                        <Text style={[styles.actionSheetActionText, { color: colors.accent }]}>{t('Cancel')}</Text>
                      </Pressable>
                    </>
                    )}
              </SafeAreaView>
            )}
          </KeyboardAvoidingView>
        </Modal>
        <Modal
          supportedOrientations={MODAL_ORIENTATIONS}
          animationType='fade'
          onRequestClose={() => setReactorsTarget(null)}
          statusBarTranslucent
          transparent
          visible={reactors !== null}
        >
          <View accessibilityViewIsModal style={styles.actionSheetRoot}>
            <Pressable
              accessibilityLabel={t('Close')}
              accessibilityRole='button'
              onPress={() => setReactorsTarget(null)}
              style={styles.actionSheetBackdrop}
            />
            {reactors && (
              <SafeAreaView
                edges={['bottom', 'left', 'right']}
                style={[styles.actionSheet, { backgroundColor: colors.surface }]}
              >
                <Text accessibilityRole='header' style={[styles.actionSheetTitle, { color: colors.text }]}>
                  {t('Reacted with {emoji}', { emoji: reactors.emoji })}
                </Text>
                <View style={[styles.actionSheetDivider, { backgroundColor: colors.border }]} />
                <ScrollView keyboardShouldPersistTaps='handled' style={styles.reactorList}>
                  {(reactors.people || []).map((person) => {
                    const member = membersById.get(person.id)
                    const name = person.self ? t('You') : member?.username || person.name
                    return (
                      <View accessibilityLabel={name} accessible key={person.id} style={styles.reactorRow}>
                        {member?.avatar
                          ? <Image source={{ uri: member.avatar }} style={styles.reactorAvatar} />
                          : (
                            <View style={[styles.reactorAvatar, styles.profileAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                              <Text style={[styles.reactorAvatarText, { color: colors.accent }]}>{getRoomInitials(person.name)}</Text>
                            </View>
                            )}
                        <Text numberOfLines={1} style={[styles.reactorName, { color: colors.text }]}>{name}</Text>
                      </View>
                    )
                  })}
                  {reactors.count > (reactors.people || []).length && (
                    <Text style={[styles.reactorMore, { color: colors.muted }]}>
                      {tp({ one: '(+{count} more)', other: '(+{count} more)' }, reactors.count - (reactors.people || []).length)}
                    </Text>
                  )}
                </ScrollView>
                <Pressable accessibilityRole='button' onPress={() => setReactorsTarget(null)} style={styles.actionSheetAction}>
                  <Text style={[styles.actionSheetActionText, { color: colors.accent }]}>{t('Close')}</Text>
                </Pressable>
              </SafeAreaView>
            )}
          </View>
        </Modal>


        <Modal
          supportedOrientations={MODAL_ORIENTATIONS}
          animationType='fade'
          onDismiss={flushPendingModal}
          onRequestClose={() => setIsAttachSheetOpen(false)}
          statusBarTranslucent
          transparent
          visible={isAttachSheetOpen}
        >
          <View accessibilityViewIsModal style={styles.actionSheetRoot}>
            <Pressable
              accessibilityLabel={t('Close the attachment choices')}
              accessibilityRole='button'
              onPress={() => setIsAttachSheetOpen(false)}
              style={styles.actionSheetBackdrop}
            />
            <SafeAreaView
              edges={['bottom', 'left', 'right']}
              style={[styles.actionSheet, { backgroundColor: colors.surface }]}
            >
              <Text style={[styles.actionSheetTitle, { color: colors.text }]}>{t('Attachments')}</Text>
              <View style={[styles.actionSheetDivider, { backgroundColor: colors.border }]} />
              <Pressable
                accessibilityRole='button'
                onPress={() => attachFrom('library')}
                style={styles.actionSheetAction}
              >
                <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Photo library')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole='button'
                onPress={() => attachFrom('camera')}
                style={styles.actionSheetAction}
              >
                <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Take a photo')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole='button'
                onPress={() => attachFrom('files')}
                style={styles.actionSheetAction}
              >
                <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Choose files')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole='button'
                onPress={() => setIsAttachSheetOpen(false)}
                style={styles.actionSheetAction}
              >
                <Text style={[styles.actionSheetActionText, { color: colors.accent }]}>{t('Cancel')}</Text>
              </Pressable>
            </SafeAreaView>
          </View>
        </Modal>
        <Modal
          supportedOrientations={MODAL_ORIENTATIONS}
          animationType='fade'
          onRequestClose={() => setLinkActionTarget(null)}
          statusBarTranslucent
          transparent
          visible={linkActionTarget !== null}
        >
          <View accessibilityViewIsModal style={styles.actionSheetRoot}>
            <Pressable
              accessibilityLabel={t('Close link actions')}
              accessibilityRole='button'
              onPress={() => setLinkActionTarget(null)}
              style={styles.actionSheetBackdrop}
            />
            {linkActionTarget && (
              <SafeAreaView
                edges={['bottom', 'left', 'right']}
                style={[styles.actionSheet, { backgroundColor: colors.surface }]}
              >
                <Text numberOfLines={1} style={[styles.actionSheetTitle, { color: colors.text }]}>{t('Link')}</Text>
                <Text numberOfLines={3} style={[styles.actionSheetPreview, { color: colors.muted }]}>
                  {linkActionTarget}
                </Text>
                <View style={[styles.actionSheetDivider, { backgroundColor: colors.border }]} />
                <Pressable
                  accessibilityRole='button'
                  onPress={() => copyMessageLink(linkActionTarget)}
                  style={styles.actionSheetAction}
                >
                  <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Copy link')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole='button'
                  onPress={() => {
                    setLinkActionTarget(null)
                    openMessageLink(linkActionTarget)
                  }}
                  style={styles.actionSheetAction}
                >
                  <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Open link')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole='button'
                  onPress={() => setLinkActionTarget(null)}
                  style={styles.actionSheetAction}
                >
                  <Text style={[styles.actionSheetActionText, { color: colors.accent }]}>{t('Cancel')}</Text>
                </Pressable>
              </SafeAreaView>
            )}
          </View>
        </Modal>
        <PeerProfileModal
          colors={colors}
          isBlocked={isMemberBlocked(profileTarget)}
          member={profileTarget}
          onBlock={(member) => confirmBlockPeer(member)}
          onClose={() => setProfileTarget(null)}
          onDismiss={flushPendingModal}
          onMessage={(member) => {
            setProfileTarget(null)
            startDirectMessage(member)
          }}
          onReport={reportMember}
          onUnblock={unblockMember}
          onViewAvatar={viewProfileAvatar}
        />
        <PeerChatMediaViewer
          onClose={() => setMediaTarget(null)}
          target={mediaTarget}
        />
      </View>
    )
  }

  // One chat in the list.
  function renderRoomRow (item: PeerChatListedRoom) {
    // Words typed and not sent show in place of the last message, as in other
    // chat apps, until they are sent or cleared. The chat opened last has its
    // words in the message box still, so they are read from there.
    const draft = peerChatDraftPreview(item.roomKey === composerRoomKeyRef.current ? composer : draftsRef.current[item.roomKey])
    const [draftBefore, draftAfter] = textAround(t('Draft: {message}'), '{message}')
    const dot = roomDotColor(item, colors)
    return (
      <Pressable
        accessibilityHint={t('Long press for chat options')}
        accessibilityRole='button'
        onLongPress={() => {
          tapFeedback()
          showRoomActions(item)
        }}
        onPress={() => openRoom(item)}
        style={({ pressed }) => [styles.roomRow, pressed ? { backgroundColor: colors.input } : null]}
      >
        {item.avatar
          ? <Image source={{ uri: item.avatar }} style={styles.roomAvatarImage} />
          : (
            <View style={[styles.roomAvatar, { backgroundColor: colors.accentSoft }]}>
              <Text style={[styles.roomAvatarText, { color: colors.accent }]}>{getRoomInitials(item.name)}</Text>
            </View>
            )}
        <View style={styles.roomCopy}>
          <View style={styles.roomTitleRow}>
            <Text numberOfLines={1} style={[styles.roomTitle, { color: colors.text }]}>{item.name}</Text>
          </View>
          <Text numberOfLines={1} style={[styles.roomPreview, { color: colors.muted }]}>
            {/* A room with nothing in it yet says so, as the desktop does.
                It used to show the start of the room key, which is the
                room's secret in an older room. */}
            {draft
              ? (
                <>
                  <Text style={{ color: colors.accent }}>{draftBefore}</Text>
                  {draft}
                  <Text style={{ color: colors.accent }}>{draftAfter}</Text>
                </>
                )
              : item.lastMessage
                ? t('{name}: {message}', { name: item.lastMessage.senderName, message: item.lastMessage.message })
                : t('No messages yet')}
          </Text>
        </View>
        <View style={styles.roomMeta}>
          <Text style={[styles.roomTime, { color: colors.muted }]}>{formatRoomTime(item)}</Text>
          <View style={styles.roomStateRow}>
            {/* Mentions and messages in bubbles of their own, "1 @" then
                "2". A muted chat greys its count, as most apps do, and
                still shows a mention. */}
            {item.unreadMentions > 0 && (
              <View
                accessibilityLabel={tp({ one: '{count} unread mention', other: '{count} unread mentions' }, item.unreadMentions)}
                style={[styles.unreadBadge, { backgroundColor: colors.accent }]}
              >
                <Text style={styles.unreadBadgeText}>{item.unreadMentions} @</Text>
              </View>
            )}
            {item.unreadCount > 0 && (
              <View
                accessibilityLabel={tp({ one: '{count} unread message', other: '{count} unread messages' }, item.unreadCount)}
                style={[styles.unreadBadge, { backgroundColor: item.isMuted ? colors.muted : colors.accent }]}
              >
                <Text style={styles.unreadBadgeText}>{item.unreadCount}</Text>
              </View>
            )}
            {item.isMuted && (
              <MuteIcon width={ROOM_STATE_ICON_SIZE} height={ROOM_STATE_ICON_SIZE} color={colors.muted} />
            )}
            {item.isPinned && (
              <PinIcon width={ROOM_STATE_ICON_SIZE} height={ROOM_STATE_ICON_SIZE} color={colors.accent} />
            )}
          </View>
          {/* Who is there, in grey after a dot, as in the chat's own bar. */}
          <View style={styles.connectionRow}>
            {dot && <View style={[styles.connectionDot, { backgroundColor: dot }]} />}
            <Text style={[styles.roomPeerCount, { color: colors.muted }]}>
              {formatRoomConnection(item, true)}
            </Text>
          </View>
        </View>
      </Pressable>
    )
  }

  // A message the search found, under the chat it is in, with the words that
  // matched in bold. Tapping it opens the chat at that message.
  function renderSearchResult (result: PeerChatSearchResult) {
    const room = rooms.find((candidate) => candidate.roomKey === result.roomKey)
    // A direct message is named after the other person, so only your own
    // words need a name in front of them, as in a notification.
    const sender = result.self ? t('You') : result.isDM ? '' : result.senderName
    // The name goes where the language puts it, before or after the words.
    const [beforeMessage, afterMessage] = textAround(t('{name}: {message}'), '{message}')
      .map((part) => part.split('{name}').join(sender))
    return (
      <Pressable
        accessibilityHint={t('Opens {name} at this message', { name: result.roomName })}
        accessibilityRole='button'
        onPress={() => openSearchResult(result)}
        style={({ pressed }) => [styles.roomRow, pressed ? { backgroundColor: colors.input } : null]}
      >
        {room?.avatar
          ? <Image source={{ uri: room.avatar }} style={styles.roomAvatarImage} />
          : (
            <View style={[styles.roomAvatar, { backgroundColor: colors.accentSoft }]}>
              <Text style={[styles.roomAvatarText, { color: colors.accent }]}>{getRoomInitials(result.roomName)}</Text>
            </View>
            )}
        <View style={styles.roomCopy}>
          <View style={styles.roomTitleRow}>
            <Text numberOfLines={1} style={[styles.roomTitle, { color: colors.text }]}>{result.roomName}</Text>
          </View>
          <Text numberOfLines={2} style={[styles.roomPreview, { color: colors.muted }]}>
            {sender ? beforeMessage : ''}
            {splitPeerChatSearchMatch(result.message, roomSearchQuery).map((part, index) => (
              <Text key={index} style={part.match ? [styles.searchMatch, { color: colors.text }] : null}>{part.text}</Text>
            ))}
            {sender ? afterMessage : ''}
          </Text>
        </View>
        <Text style={[styles.searchResultTime, { color: colors.muted }]}>{formatListTime(result.timestamp)}</Text>
      </Pressable>
    )
  }

  const profileLine = profileName ? `${profileName}${profile?.device ? `@${profile.device}` : ''}` : t('Set up your profile')
  return (
    <>
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {/* A bar that stays put, as AI Chat's does: who you are on the left,
          under PeerChat's name, and round buttons on the right. Its button
          is named outright, as the room's title is: Android hands a reused
          view's old label (the room's "Back") to a button with none. No
          line under it, as on the desktop: in the chat list only the two
          buttons have an outline. */}
      <View style={[styles.chatHeader, styles.listBar]}>
        <Pressable
          accessibilityHint={t('Opens your PeerChat profile')}
          accessibilityLabel={`PeerChat, ${profileLine}`}
          accessibilityRole='button'
          onPress={() => {
            if (!profile?.username) {
              openPeerChatSettings()
              return
            }
            setProfileTarget({
              id: profile.id,
              username: profile.displayName || profile.username,
              bio: profile.bio || '',
              avatar: profile.avatar || null,
              self: true,
              online: true
            })
          }}
          style={({ pressed }) => [styles.profileSummary, pressed ? styles.pressed : null]}
        >
          {profileAvatar
            ? <Image source={{ uri: profileAvatar }} style={styles.headerAvatar} />
            : (
              <View style={[styles.headerAvatar, styles.profileAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                <Text style={[styles.headerAvatarText, { color: colors.accent }]}>{getRoomInitials(profileName)}</Text>
              </View>
              )}
          <View style={styles.profileSummaryCopy}>
            <Text numberOfLines={1} style={[styles.chatTitle, { color: colors.text }]}>PeerChat</Text>
            <Text numberOfLines={1} style={[styles.connectionText, { color: colors.muted }]}>{profileLine}</Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityHint={t('Shows your invite code and finds people to message')}
          accessibilityLabel={t('Find people')}
          accessibilityRole='button'
          hitSlop={6}
          onPress={openDiscover}
          style={({ pressed }) => [styles.headerAction, pressed ? styles.pressed : null]}
        >
          <SearchIcon width={CHAT_HEADER_ICON_SIZE} height={CHAT_HEADER_ICON_SIZE} color={colors.muted} />
        </Pressable>
        <Pressable
          accessibilityLabel={t('PeerChat settings')}
          accessibilityRole='button'
          hitSlop={6}
          onPress={openPeerChatSettings}
          style={({ pressed }) => [styles.headerAction, pressed ? styles.pressed : null]}
        >
          <GearIcon width={CHAT_HEADER_ICON_SIZE} height={CHAT_HEADER_ICON_SIZE} color={colors.muted} />
        </Pressable>
      </View>
      <FlatList
      style={styles.screen}
      contentContainerStyle={styles.landingContent}
      data={landingItems}
      keyExtractor={(entry) => entry.key}
      keyboardShouldPersistTaps='handled'
      ListHeaderComponent={(
        <View style={styles.landingHeader}>
          <Modal
            supportedOrientations={MODAL_ORIENTATIONS}
            animationType='fade'
            onRequestClose={() => {
              if (settingsPage === 'about') {
                setSettingsPage('main')
                return
              }
              closePeerChatSettings()
            }}
            statusBarTranslucent
            transparent
            visible={showPeerChatSettings}
          >
            <KeyboardAvoidingView
              behavior='padding'
              style={styles.roomInfoModalRoot}
            >
              <Pressable
                accessibilityLabel={t('Close PeerChat settings')}
                accessibilityRole='button'
                onPress={closePeerChatSettings}
                style={styles.roomInfoBackdrop}
              />
              <SafeAreaView
                edges={['bottom', 'left', 'right']}
                style={[styles.roomInfoPanel, { backgroundColor: colors.surface }]}
              >
                <View style={[styles.roomInfoHeader, { borderBottomColor: colors.border }]}>
                  {settingsPage === 'about' && (
                    <Pressable
                      accessibilityLabel={t('Back to PeerChat settings')}
                      accessibilityRole='button'
                      hitSlop={8}
                      onPress={() => setSettingsPage('main')}
                      style={styles.aboutBack}
                    >
                      <BackIcon width={18} height={18} color={colors.accent} />
                    </Pressable>
                  )}
                  <Text style={[styles.roomInfoHeading, { color: colors.text }]}>
                    {settingsPage === 'about' ? t('About PeerChat') : t('PeerChat settings')}
                  </Text>
                  <Pressable
                    accessibilityLabel={t('Close PeerChat settings')}
                    accessibilityRole='button'
                    hitSlop={8}
                    onPress={closePeerChatSettings}
                    style={styles.roomInfoClose}
                  >
                    <CloseIcon width={18} height={18} color={colors.muted} />
                  </Pressable>
                </View>
                {settingsPage === 'about' && (
                  <PeerChatAboutPage colors={colors} />
                )}
                {settingsPage === 'main' && (
                <ScrollView keyboardShouldPersistTaps='handled' contentContainerStyle={styles.profileSettings}>
                  <View style={styles.profileRow}>
                    <Pressable
                      accessibilityLabel={t('Change profile image')}
                      accessibilityRole='button'
                      onPress={() => chooseAvatar(profileAvatar, setProfileAvatar)}
                    >
                      {profileAvatar
                        ? <Image source={{ uri: profileAvatar }} style={styles.profileAvatar} />
                        : (
                          <View style={[styles.profileAvatar, styles.profileAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                            <Text style={[styles.roomAvatarText, { color: colors.accent }]}>{getRoomInitials(profileName)}</Text>
                          </View>
                          )}
                    </Pressable>
                    <TextInput
                      value={profileName}
                      onChangeText={setProfileName}
                      autoCapitalize='words'
                      autoCorrect={false}
                      maxLength={50}
                      placeholder={t('Your display name')}
                      placeholderTextColor={colors.muted}
                      style={[styles.input, styles.profileInput, { backgroundColor: colors.input, color: colors.text }]}
                    />
                    {profile?.device
                      ? (
                        <Text
                          accessibilityLabel={t('This device shows as {device}. That stays the same when the name changes.', { device: profile.device })}
                          style={[styles.profileDevice, { color: colors.muted }]}
                        >
                          @{profile.device}
                        </Text>
                        )
                      : null}
                  </View>
                  <TextInput
                    maxLength={300}
                    multiline
                    onChangeText={setProfileBio}
                    placeholder={t('Bio (optional)')}
                    placeholderTextColor={colors.muted}
                    style={[styles.input, styles.bioInput, { backgroundColor: colors.input, color: colors.text }]}
                    value={profileBio}
                  />
                  <Pressable
                    accessibilityRole='switch'
                    accessibilityState={{ checked: linkPreviewsEnabled }}
                    onPress={() => setLinkPreviewsEnabled((enabled) => !enabled)}
                    style={[styles.preferenceRow, { backgroundColor: colors.input }]}
                  >
                    <View style={styles.preferenceCopy}>
                      <Text style={[styles.memberName, { color: colors.text }]}>{t('Link previews')}</Text>
                      <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{t('Fetch page details only when you send a link')}</Text>
                    </View>
                    <Text style={[styles.preferenceState, { color: linkPreviewsEnabled ? colors.accent : colors.muted }]}>
                      {linkPreviewsEnabled ? t('On') : t('Off')}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole='switch'
                    accessibilityState={{ checked: notificationsEnabled, disabled: !notificationPreferencesReady || isBusy }}
                    disabled={!notificationPreferencesReady || isBusy}
                    onPress={changeNotifications}
                    style={[styles.preferenceRow, { backgroundColor: colors.input }, !notificationPreferencesReady || isBusy ? styles.disabled : null]}
                  >
                    <View style={styles.preferenceCopy}>
                      <Text style={[styles.memberName, { color: colors.text }]}>{t('Message notifications')}</Text>
                      <Text style={[styles.attachmentMeta, { color: colors.muted }]}>
                        {Platform.OS === 'ios'
                          ? t('Background delivery is best effort and stops when iOS suspends PeerSky')
                          : t('Keep PeerChat connected and notify for unread messages in the background')}
                      </Text>
                    </View>
                    <Text style={[styles.preferenceState, { color: notificationsEnabled ? colors.accent : colors.muted }]}>
                      {notificationsEnabled ? t('On') : t('Off')}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole='switch'
                    accessibilityState={{ checked: soundsEnabled, disabled: isBusy }}
                    disabled={isBusy}
                    onPress={changeNotificationSounds}
                    style={[styles.preferenceRow, { backgroundColor: colors.input }, isBusy ? styles.disabled : null]}
                  >
                    <View style={styles.preferenceCopy}>
                      <Text style={[styles.memberName, { color: colors.text }]}>{t('Chat sounds')}</Text>
                      <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{t('Play a sound when messages are sent or received')}</Text>
                    </View>
                    <Text style={[styles.preferenceState, { color: soundsEnabled ? colors.accent : colors.muted }]}>
                      {soundsEnabled ? t('On') : t('Off')}
                    </Text>
                  </Pressable>
                  {blockedPeers.length > 0 && (
                    <View style={styles.settingsSection}>
                      <Text style={[styles.settingsSectionTitle, { color: colors.muted }]}>{t('Blocked people')}</Text>
                      {blockedPeers.map((blocked) => (
                        <View key={blocked.peerId} style={[styles.preferenceRow, { backgroundColor: colors.input }]}>
                          <View style={styles.preferenceCopy}>
                            <Text numberOfLines={1} style={[styles.memberName, { color: colors.text }]}>{blocked.username}</Text>
                            <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{t('Hidden everywhere, and cannot message you')}</Text>
                          </View>
                          <Pressable
                            accessibilityRole='button'
                            disabled={isBusy}
                            onPress={() => void unblockPeerId(blocked.peerId, blocked.username)}
                          >
                            <Text style={[styles.preferenceState, { color: colors.accent }]}>{t('Unblock')}</Text>
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  )}
                  <Pressable
                    accessibilityHint={t('Explains how PeerChat works')}
                    accessibilityRole='button'
                    onPress={() => setSettingsPage('about')}
                    style={[styles.preferenceRow, { backgroundColor: colors.input }]}
                  >
                    <View style={styles.preferenceCopy}>
                      <Text style={[styles.memberName, { color: colors.text }]}>{t('About PeerChat')}</Text>
                      <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{t('How it works, in plain words')}</Text>
                    </View>
                    <Text style={[styles.preferenceState, { color: colors.muted }]}>›</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole='link'
                    onPress={() => onOpenUrl(PEERCHAT_SOURCE_URL)}
                    style={[styles.preferenceRow, { backgroundColor: colors.input }]}
                  >
                    <View style={styles.preferenceCopy}>
                      <Text style={[styles.memberName, { color: colors.text }]}>{t('Source code')}</Text>
                      <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{t('Anyone can read how this works')}</Text>
                    </View>
                    <Text style={[styles.preferenceState, { color: colors.accent }]}>{t('Open')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole='button'
                    disabled={isBusy}
                    onPress={confirmDeleteProfile}
                    style={[styles.preferenceRow, { backgroundColor: colors.input }, isBusy ? styles.disabled : null]}
                  >
                    <View style={styles.preferenceCopy}>
                      <Text style={[styles.memberName, { color: colors.danger }]}>{t('Delete PeerChat profile')}</Text>
                      <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{t('Your name, chats and files, gone from this device')}</Text>
                    </View>
                  </Pressable>
                  {error && <Text accessibilityRole='alert' style={[styles.modalError, { color: colors.danger }]}>{error}</Text>}
                  {profileDraftChanged(profile, profileDraft) && (
                    <Pressable
                      accessibilityRole='button'
                      disabled={!profileName.trim() || isBusy}
                      onPress={saveSettings}
                      style={[styles.profileSaveButton, { backgroundColor: colors.accent }, !profileName.trim() || isBusy ? styles.disabled : null]}
                    >
                      <Text style={styles.profileSaveText}>{t('Save changes')}</Text>
                    </Pressable>
                  )}
                </ScrollView>
                )}
              </SafeAreaView>
            </KeyboardAvoidingView>
          </Modal>

          {/* Outlined like AI Chat's round buttons, and lit the same way
              while their form is open. */}
          <View style={styles.quickActions}>
            <Pressable
              accessibilityRole='button'
              accessibilityState={{ expanded: landingAction === 'create' }}
              onPress={() => setLandingAction((current) => current === 'create' ? null : 'create')}
              style={({ pressed }) => [
                styles.quickAction,
                landingAction === 'create'
                  ? { backgroundColor: colors.accentSoft, borderColor: colors.accent }
                  : { backgroundColor: colors.surface, borderColor: colors.border },
                pressed ? styles.pressed : null
              ]}
            >
              <PlusIcon width={16} height={16} color={colors.accent} />
              <Text style={[styles.quickActionText, { color: landingAction === 'create' ? colors.accent : colors.text }]}>{t('Create group')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole='button'
              accessibilityState={{ expanded: landingAction === 'join' }}
              onPress={() => setLandingAction((current) => current === 'join' ? null : 'join')}
              style={({ pressed }) => [
                styles.quickAction,
                landingAction === 'join'
                  ? { backgroundColor: colors.accentSoft, borderColor: colors.accent }
                  : { backgroundColor: colors.surface, borderColor: colors.border },
                pressed ? styles.pressed : null
              ]}
            >
              <LinkIcon width={17} height={17} color={colors.accent} />
              <Text style={[styles.quickActionText, { color: landingAction === 'join' ? colors.accent : colors.text }]}>{t('Join group')}</Text>
            </Pressable>
          </View>

          {landingAction === 'create' && (
            <View style={[styles.actionPanel, styles.createActionPanel, { backgroundColor: colors.surface }]}>
              <Pressable
                accessibilityRole='button'
                onPress={() => chooseAvatar(roomAvatar, setRoomAvatar)}
                style={styles.avatarEditor}
              >
                {roomAvatar
                  ? <Image source={{ uri: roomAvatar }} style={styles.avatarEditorImage} />
                  : <View style={[styles.avatarEditorImage, { backgroundColor: colors.accentSoft }]} />}
                <Text style={[styles.memberMessage, { color: colors.accent }]}>{t('Add group image')}</Text>
              </Pressable>
              <TextInput
                value={roomName}
                onChangeText={setRoomName}
                maxLength={80}
                placeholder={t('Group name')}
                placeholderTextColor={colors.muted}
                style={[styles.input, styles.createActionInput, { backgroundColor: colors.input, color: colors.text }]}
              />
              <TextInput
                value={roomBio}
                onChangeText={setRoomBio}
                maxLength={300}
                placeholder={t('Group description (optional)')}
                placeholderTextColor={colors.muted}
                style={[styles.input, styles.createActionInput, { backgroundColor: colors.input, color: colors.text }]}
              />
              <TextInput
                value={roomLink}
                onChangeText={setRoomLink}
                autoCapitalize='none'
                autoCorrect={false}
                maxLength={512}
                placeholder={t('https:// link (optional)')}
                placeholderTextColor={colors.muted}
                style={[styles.input, styles.createActionInput, { backgroundColor: colors.input, color: colors.text }]}
              />
              <Text style={[styles.helper, { color: colors.muted }]}>
                {t('You can change these later, and everyone in the room sees the change.')}
              </Text>
              <Text style={[styles.actionSectionTitle, { color: colors.text }]}>{t('Room moderation')}</Text>
              <Text style={[styles.helper, { color: colors.muted }]}>
                {t('You can change these later too.')}
              </Text>
              {renderRoomChecks(roomChecks, setRoomChecks)}
              <Pressable
                accessibilityHint={t('Cycles between 5, 10, and 15 messages per 10 seconds')}
                accessibilityRole='button'
                onPress={() => setRoomSpamRateLimit(nextSpamRateLimit)}
                style={[styles.preferenceRow, { backgroundColor: colors.input }]}
              >
                <View style={styles.preferenceCopy}>
                  <Text style={[styles.memberName, { color: colors.text }]}>{t('Spam limit')}</Text>
                  <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{t('Per peer, within 10 seconds')}</Text>
                </View>
                <Text style={[styles.preferenceState, { color: colors.accent }]}>{roomSpamRateLimit}</Text>
              </Pressable>
              <Pressable
                accessibilityRole='button'
                disabled={!profileName.trim() || isBusy}
                onPress={createRoom}
                style={[styles.actionSubmit, { backgroundColor: colors.accent }, !profileName.trim() || isBusy ? styles.disabled : null]}
              >
                <Text style={styles.actionSubmitText}>{t('Create')}</Text>
              </Pressable>
            </View>
          )}

          {/* One row could not hold a room key field next to a button labelled
              "Scan invite or room QR": the buttons took their text width first
              and the field, which starts at zero and only grows into what is
              left, collapsed to a sliver. The key gets its own line, the same
              way the create panel does it. It takes a whole invite link too,
              which may also say who made the room. */}
          {landingAction === 'join' && (
            <View style={[styles.actionPanel, styles.createActionPanel, { backgroundColor: colors.surface }]}>
              <TextInput
                value={joinKey}
                onChangeText={setJoinKey}
                autoCapitalize='none'
                autoCorrect={false}
                maxLength={MAX_JOIN_INPUT_LENGTH}
                placeholder={t('Room key or invite link')}
                placeholderTextColor={colors.muted}
                style={[styles.input, styles.createActionInput, styles.roomKeyInput, { backgroundColor: colors.input, color: colors.text }]}
              />
              <View style={styles.actionPanelRow}>
                <Pressable
                  accessibilityRole='button'
                  disabled={isBusy}
                  onPress={() => void openInviteScanner()}
                  style={[styles.actionSubmit, styles.actionSubmitGrow, { backgroundColor: colors.input }, isBusy ? styles.disabled : null]}
                >
                  <Text style={[styles.actionSubmitText, { color: colors.text }]}>{t('Scan invite or room QR')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole='button'
                  disabled={!profileName.trim() || !parsePeerChatInvite(joinKey) || isBusy}
                  onPress={joinRoom}
                  style={[styles.actionSubmit, { backgroundColor: colors.accent }, !profileName.trim() || !parsePeerChatInvite(joinKey) || isBusy ? styles.disabled : null]}
                >
                  <Text style={styles.actionSubmitText}>{t('Join')}</Text>
                </Pressable>
              </View>
            </View>
          )}

          {error && <Text style={[styles.error, { color: colors.danger }]}>{error}</Text>}
          {isBusy && <ActivityIndicator color={colors.accent} />}
          <View style={styles.sectionHeading}>
            <Text accessibilityRole='header' style={[styles.sectionTitle, { color: colors.muted }]}>{t('Recent chats')}</Text>
            {/* A line of text rather than a list. Requests used to sit open
                above the chats and push them down, which with more than one or
                two left the chats you actually use off the bottom. */}
            {pendingDirectMessages.length > 0 && (
              <Pressable
                accessibilityHint={t('Opens the people asking to message you')}
                accessibilityRole='button'
                onPress={() => setIsRequestsOpen(true)}
                style={styles.requestsButton}
              >
                <Text style={[styles.requestsButtonText, { color: colors.accent }]}>
                  {t('Requests ({count})', { count: pendingDirectMessages.length })}
                </Text>
              </Pressable>
            )}
          </View>
          {rooms.length > 0 && (
            <TextInput
              autoCapitalize='none'
              autoCorrect={false}
              maxLength={PEERCHAT_SEARCH_QUERY_MAX_CHARACTERS}
              onChangeText={setRoomSearchQuery}
              placeholder={t('Search rooms and messages')}
              placeholderTextColor={colors.muted}
              returnKeyType='search'
              style={[styles.roomSearchInput, { backgroundColor: colors.input, color: colors.text }]}
              value={roomSearchQuery}
            />
          )}
        </View>
      )}
      renderItem={({ item: entry }) => {
        if (entry.kind === 'heading') {
          return <Text style={[styles.searchHeading, { color: colors.muted }]}>{entry.title}</Text>
        }
        if (entry.kind === 'message') return renderSearchResult(entry.result)
        return renderRoomRow(entry.room)
      }}
      ListEmptyComponent={(
        <View style={styles.emptyState}>
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            {roomSearchQuery.trim() ? t('No matching chats or messages') : t('No rooms yet')}
          </Text>
          <Text style={[styles.helper, { color: colors.muted }]}>
            {roomSearchQuery.trim()
              ? t('Try another name or word.')
              : t('Create a room or join one shared from PeerSky Desktop.')}
          </Text>
        </View>
      )}
      />
      </View>
      <PeerProfileModal
        colors={colors}
        isBlocked={isMemberBlocked(profileTarget)}
        member={profileTarget}
        onBlock={(member) => confirmBlockPeer(member)}
        onClose={() => setProfileTarget(null)}
        onDismiss={flushPendingModal}
        onMessage={(member) => {
          setProfileTarget(null)
          startDirectMessage(member)
        }}
        onReport={reportMember}
        onUnblock={unblockMember}
        onViewAvatar={viewProfileAvatar}
      />
      <PeerChatMediaViewer
        onClose={() => setMediaTarget(null)}
        target={mediaTarget}
      />
      <Modal
        supportedOrientations={MODAL_ORIENTATIONS}
        animationType='fade'
        onDismiss={flushPendingModal}
        onRequestClose={() => setIsDiscoverOpen(false)}
        statusBarTranslucent
        transparent
        visible={isDiscoverOpen}
      >
        <KeyboardAvoidingView behavior='padding' style={styles.roomInfoModalRoot}>
          <Pressable
            accessibilityLabel={t('Close find people')}
            accessibilityRole='button'
            onPress={() => setIsDiscoverOpen(false)}
            style={styles.roomInfoBackdrop}
          />
          <SafeAreaView
            edges={['bottom', 'left', 'right']}
            style={[styles.roomInfoPanel, { backgroundColor: colors.surface }]}
          >
            <View style={[styles.roomInfoHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.roomInfoHeading, { color: colors.text }]}>{t('Find people')}</Text>
              <Pressable
                accessibilityLabel={t('Close find people')}
                accessibilityRole='button'
                hitSlop={8}
                onPress={() => setIsDiscoverOpen(false)}
              >
                <CloseIcon width={18} height={18} color={colors.muted} />
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps='handled' contentContainerStyle={styles.discoverBody}>
              {myInviteUrl
                ? (
                  <>
                    <View style={styles.discoverQr}>
                      <QrCodeView value={myInviteUrl} size={190} />
                    </View>
                    <Text style={[styles.helper, { color: colors.muted }]}>
                      {t('Your code. Anyone who scans it sends you a message request, which you can accept, decline or block. It is not a way in: nothing happens until you say so.')}
                    </Text>
                  </>
                  )
                : (
                  <Text style={[styles.helper, { color: colors.muted }]}>
                    {t('Set a display name first and your code appears here.')}
                  </Text>
                  )}

              <Text style={[styles.roomInfoTitle, { color: colors.text }]}>{t('Search people')}</Text>
              <Text style={[styles.helper, { color: colors.muted }]}>
                {t("Type a name to find someone in Peer-to-Peer Republic, the room everyone joins. No directory is kept anywhere: this searches the room's own member list.")}
              </Text>
              <View style={styles.discoverSearchRow}>
                <TextInput
                  autoCapitalize='none'
                  autoCorrect={false}
                  maxLength={PEERCHAT_SEARCH_QUERY_MAX_CHARACTERS}
                  onChangeText={setDiscoverQuery}
                  placeholder={t('Search by name')}
                  placeholderTextColor={colors.muted}
                  returnKeyType='search'
                  style={[styles.input, styles.discoverSearchInput, { backgroundColor: colors.input, color: colors.text }]}
                  value={discoverQuery}
                />
                {/* Someone's code, scanned: a message request to them. A room's
                    code joins the room, the same as from Join. */}
                <Pressable
                  accessibilityHint={t('Scans a PeerChat code: a person gets a message request, a room is joined')}
                  accessibilityLabel={t('Scan a code')}
                  accessibilityRole='button'
                  disabled={isBusy}
                  hitSlop={6}
                  onPress={() => replaceModal(() => setIsDiscoverOpen(false), () => { void openInviteScanner() })}
                  style={[styles.discoverScanButton, { backgroundColor: colors.input }, isBusy ? styles.disabled : null]}
                >
                  <QrScanIcon width={20} height={20} color={colors.accent} />
                </Pressable>
              </View>
              <Pressable
                accessibilityHint={t('Opens the share sheet with a link to install PeerChat')}
                accessibilityRole='button'
                onPress={() => { void inviteFriends() }}
                style={({ pressed }) => [styles.discoverInviteRow, { backgroundColor: pressed ? colors.accentSoft : colors.input }]}
              >
                <ShareIcon width={17} height={17} color={colors.accent} />
                <Text style={[styles.discoverInviteText, { color: colors.accent }]}>{t('Invite friends to PeerChat')}</Text>
              </Pressable>
              {directory.map((member) => (
                <Pressable
                  accessibilityHint={t('Sends {name} a message request', { name: member.username })}
                  accessibilityRole='button'
                  key={member.id}
                  onPress={() => startDirectMessageFromDiscover(member)}
                  style={[styles.memberRow, { backgroundColor: colors.input }]}
                >
                  <View style={styles.memberAvatarWrap}>
                    {member.avatar
                      ? <Image source={{ uri: member.avatar }} style={styles.memberAvatar} />
                      : (
                        <View style={[styles.memberAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                          <Text style={[styles.memberAvatarText, { color: colors.accent }]}>{getRoomInitials(member.username)}</Text>
                        </View>
                        )}
                    <View style={[styles.onlineDot, { backgroundColor: memberDotColor(member, colors) }]} />
                  </View>
                  <View style={styles.memberCopy}>
                    <Text style={[styles.memberName, { color: colors.text }]}>{member.username}</Text>
                    <Text numberOfLines={1} style={[styles.attachmentMeta, { color: colors.muted }]}>
                      {member.bio || formatMemberPresence(member)}
                    </Text>
                  </View>
                  <Text style={[styles.memberMessage, { color: colors.accent }]}>{t('Message')}</Text>
                </Pressable>
              ))}
              {directory.length === 0 && discoverQuery.trim() !== '' && (
                <Text style={[styles.helper, { color: colors.muted }]}>{t('Nobody by that name.')}</Text>
              )}
            </ScrollView>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </Modal>
      <Modal
        supportedOrientations={MODAL_ORIENTATIONS}
        animationType='fade'
        onDismiss={flushPendingModal}
        onRequestClose={() => setIsRequestsOpen(false)}
        statusBarTranslucent
        transparent
        visible={isRequestsOpen}
      >
        <View accessibilityViewIsModal style={styles.actionSheetRoot}>
          <Pressable
            accessibilityLabel={t('Close message requests')}
            accessibilityRole='button'
            onPress={() => setIsRequestsOpen(false)}
            style={styles.actionSheetBackdrop}
          />
          <SafeAreaView
            edges={['bottom', 'left', 'right']}
            style={[styles.actionSheet, { backgroundColor: colors.surface }]}
          >
            <Text style={[styles.actionSheetTitle, { color: colors.text }]}>{t('Message requests')}</Text>
            <Text style={[styles.actionSheetPreview, { color: colors.muted }]}>
              {t('Somebody has to ask before they can message you. Blocking one stops them asking again.')}
            </Text>
            <View style={[styles.actionSheetDivider, { backgroundColor: colors.border }]} />
            <ScrollView
              contentContainerStyle={styles.requestsListContent}
              keyboardShouldPersistTaps='handled'
              style={styles.requestsList}
            >
              {/* Name above, answers below. Squeezed onto one row the three
                  buttons were 27 points tall and a long name pushed them off
                  the right edge, where Android clips rather than overflows, so
                  there was nothing left to press. */}
              {shownRequests.map((invite) => (
                <View key={invite.roomKey} style={[styles.directRequest, { backgroundColor: colors.input }]}>
                  <View style={styles.directRequestWho}>
                    {invite.fromAvatar
                      ? <Image source={{ uri: invite.fromAvatar }} style={styles.roomAvatarImage} />
                      : (
                        <View style={[styles.roomAvatar, { backgroundColor: colors.accentSoft }]}>
                          <Text style={[styles.roomAvatarText, { color: colors.accent }]}>{getRoomInitials(invite.fromUsername)}</Text>
                        </View>
                        )}
                    <View style={styles.memberCopy}>
                      <Text numberOfLines={1} style={[styles.memberName, { color: colors.text }]}>{invite.fromUsername}</Text>
                      <Text numberOfLines={1} style={[styles.attachmentMeta, { color: colors.muted }]}>{t('wants to message you')}</Text>
                    </View>
                  </View>
                  <View style={styles.directRequestActions}>
                    <Pressable accessibilityRole='button' disabled={isBusy} onPress={() => blockDirectMessageRequest(invite)} style={[styles.requestAction, { backgroundColor: colors.surface }]}>
                      <Text style={[styles.requestActionText, { color: colors.danger }]}>{t('Block')}</Text>
                    </Pressable>
                    <Pressable accessibilityRole='button' disabled={isBusy} onPress={() => respondToDirectMessage(invite, false)} style={[styles.requestAction, { backgroundColor: colors.surface }]}>
                      <Text style={[styles.requestActionText, { color: colors.muted }]}>{t('Decline')}</Text>
                    </Pressable>
                    {/* Joining the conversation takes a moment, so Accept
                        shows it is working until the chat opens. */}
                    <Pressable
                      accessibilityLabel={acceptingRoomKey === invite.roomKey ? t('Accepting') : t('Accept')}
                      accessibilityRole='button'
                      accessibilityState={{ busy: acceptingRoomKey === invite.roomKey }}
                      disabled={isBusy}
                      onPress={() => respondToDirectMessage(invite, true)}
                      style={[styles.requestAction, { backgroundColor: colors.accent }]}
                    >
                      {acceptingRoomKey === invite.roomKey
                        ? <ActivityIndicator color='#ffffff' />
                        : <Text style={[styles.requestActionText, { color: '#ffffff' }]}>{t('Accept')}</Text>}
                    </Pressable>
                  </View>
                </View>
              ))}
              {shownRequests.length === 0 && (
                <Text style={[styles.helper, { color: colors.muted }]}>{t('Nobody is waiting.')}</Text>
              )}
              {error && <Text accessibilityRole='alert' style={[styles.modalError, { color: colors.danger }]}>{error}</Text>}
            </ScrollView>
            <Pressable
              accessibilityRole='button'
              onPress={() => setIsRequestsOpen(false)}
              style={styles.actionSheetAction}
            >
              <Text style={[styles.actionSheetActionText, { color: colors.accent }]}>{t('Close')}</Text>
            </Pressable>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        supportedOrientations={MODAL_ORIENTATIONS}
        animationType='fade'
        onRequestClose={() => setIsScanningInvite(false)}
        visible={isScanningInvite}
      >
        {/* Its own root view on iOS: without a provider the overlay got no insets. */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <View style={styles.peerchatScanner}>
          {isScanningInvite && (
            <CameraView
              style={StyleSheet.absoluteFillObject}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => handleScannedInvite(data)}
            />
          )}
          <SafeAreaView style={styles.peerchatScannerOverlay} edges={['top', 'right', 'bottom', 'left']}>
            <Text style={styles.peerchatScanHint}>{t('Scan an invite link or a room key QR code')}</Text>
            <Pressable
              accessibilityRole='button'
              onPress={() => setIsScanningInvite(false)}
              style={styles.peerchatScannerClose}
            >
              <Text style={styles.peerchatScannerCloseText}>{t('Cancel')}</Text>
            </Pressable>
          </SafeAreaView>
        </View>
        </SafeAreaProvider>
      </Modal>
      <Modal
        supportedOrientations={MODAL_ORIENTATIONS}
        animationType='fade'
        onRequestClose={() => {
          setRoomActionTarget(null)
          setIsConfirmingRoomLeave(false)
        }}
        statusBarTranslucent
        transparent
        visible={roomActionTarget !== null}
      >
        <View accessibilityViewIsModal style={styles.actionSheetRoot}>
          <Pressable
            accessibilityLabel={t('Close chat actions')}
            accessibilityRole='button'
            onPress={() => {
              setRoomActionTarget(null)
              setIsConfirmingRoomLeave(false)
            }}
            style={styles.actionSheetBackdrop}
          />
          {roomActionTarget && (
            <SafeAreaView
              edges={['bottom', 'left', 'right']}
              style={[styles.actionSheet, { backgroundColor: colors.surface }]}
            >
              <Text numberOfLines={1} style={[styles.actionSheetTitle, { color: colors.text }]}>
                {roomActionTarget.name}
              </Text>
              <Text numberOfLines={2} style={[styles.actionSheetPreview, { color: colors.muted }]}>
                {isConfirmingRoomLeave
                  ? t('Remove this chat and its local history from this device?')
                  : t('Manage this chat on this device.')}
              </Text>
              <View style={[styles.actionSheetDivider, { backgroundColor: colors.border }]} />
              {isConfirmingRoomLeave
                ? (
                  <>
                    <Pressable
                      accessibilityRole='button'
                      onPress={() => leaveRoom(roomActionTarget)}
                      style={styles.actionSheetAction}
                    >
                      <Text style={[styles.actionSheetActionText, { color: colors.danger }]}>{t('Leave chat')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole='button'
                      onPress={() => setIsConfirmingRoomLeave(false)}
                      style={styles.actionSheetAction}
                    >
                      <Text style={[styles.actionSheetActionText, { color: colors.accent }]}>{t('Cancel')}</Text>
                    </Pressable>
                  </>
                  )
                : (
                  <>
                    <Pressable
                      accessibilityRole='button'
                      onPress={() => {
                        const room = roomActionTarget
                        setRoomActionTarget(null)
                        void updateRoomPreference(room, 'pinned')
                      }}
                      style={styles.actionSheetAction}
                    >
                      <Text style={[styles.actionSheetActionText, { color: colors.text }]}>
                        {roomActionTarget.isPinned ? t('Unpin chat') : t('Pin chat')}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole='button'
                      onPress={() => {
                        const room = roomActionTarget
                        setRoomActionTarget(null)
                        void updateRoomPreference(room, 'muted')
                      }}
                      style={styles.actionSheetAction}
                    >
                      <Text style={[styles.actionSheetActionText, { color: colors.text }]}>
                        {roomActionTarget.isMuted ? t('Unmute notifications') : t('Mute notifications')}
                      </Text>
                    </Pressable>
                    {/* A room key is the way into a room, so it is a room
                        thing. A direct message has no way in to hand out: the
                        person is reached by their own code, from Find. What a
                        conversation with one person does need is the two
                        answers to that person behaving badly. */}
                    {roomActionTarget.isDM
                      ? (
                        <>
                          <Pressable
                            accessibilityRole='button'
                            onPress={() => {
                              const peer = directMessagePeer(roomActionTarget)
                              if (!peer) return
                              setRoomActionTarget(null)
                              if (isMemberBlocked(peer)) {
                                void unblockMember(peer)
                                return
                              }
                              confirmBlockPeer(peer)
                            }}
                            style={styles.actionSheetAction}
                          >
                            <Text style={[styles.actionSheetActionText, { color: colors.danger }]}>
                              {isMemberBlocked(directMessagePeer(roomActionTarget)) ? t('Unblock') : t('Block')}
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole='button'
                            onPress={() => {
                              const peer = directMessagePeer(roomActionTarget)
                              const from = roomActionTarget
                              if (!peer) return
                              setRoomActionTarget(null)
                              reportMember(peer, from)
                            }}
                            style={styles.actionSheetAction}
                          >
                            <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Report')}</Text>
                          </Pressable>
                        </>
                        )
                      : (
                        <>
                          <Pressable
                            accessibilityRole='button'
                            onPress={() => {
                              Clipboard.setString(roomActionTarget.roomKey)
                              setRoomActionTarget(null)
                              onStatus(t('PeerChat room key copied'))
                            }}
                            style={styles.actionSheetAction}
                          >
                            <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Copy room key')}</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole='button'
                            onPress={() => {
                              // A link anyone can tap to join, same shape as
                              // desktop, saying who made the room.
                              Clipboard.setString(buildPeerChatInviteUrl(roomActionTarget.roomKey, roomActionTarget.creatorKey, roomActionTarget.creatorProof))
                              setRoomActionTarget(null)
                              onStatus(t('PeerChat invite link copied'))
                            }}
                            style={styles.actionSheetAction}
                          >
                            <Text style={[styles.actionSheetActionText, { color: colors.text }]}>{t('Copy invite link')}</Text>
                          </Pressable>
                        </>
                        )}
                    <Pressable
                      accessibilityRole='button'
                      onPress={() => setIsConfirmingRoomLeave(true)}
                      style={styles.actionSheetAction}
                    >
                      <Text style={[styles.actionSheetActionText, { color: colors.danger }]}>{t('Leave chat')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole='button'
                      onPress={() => setRoomActionTarget(null)}
                      style={styles.actionSheetAction}
                    >
                      <Text style={[styles.actionSheetActionText, { color: colors.accent }]}>{t('Cancel')}</Text>
                    </Pressable>
                  </>
                  )}
            </SafeAreaView>
          )}
        </View>
      </Modal>
    </>
  )
}

// The preview, plus a plain warning when the link looks like a scam. Worked
// out here at render time rather than trusted from the sender, and shown on
// its own when there is no preview, since previews can be off or fail and
// neither makes the link any safer.
function PeerChatLinkCard ({
  colors,
  message,
  onOpenUrl,
  onShowActions,
  preview
}: {
  colors: typeof lightColors
  message: string
  onOpenUrl: (url: string) => void
  onShowActions: () => void
  preview?: PeerChatLinkPreview | null
}) {
  const url = preview?.url || extractFirstLink(message)
  const assessment = assessLink(url)
  const warning = describeLinkRisk(assessment)
  const warningColor = assessment.level === LINK_SUSPICIOUS ? colors.danger : colors.muted

  if (!preview) {
    if (!warning) return null
    return <Text style={[styles.linkWarning, { color: warningColor }]}>{warning}</Text>
  }

  return (
    <Pressable
      accessibilityHint={t('Opens the linked page')}
      accessibilityRole='link'
      // A long press is the message's, as on a file: without it, holding
      // the card opened the page.
      onLongPress={onShowActions}
      onPress={() => onOpenUrl(preview.url || '')}
      // As AI Chat shows a source: a white card with the site in grey.
      style={[
        styles.linkPreview,
        { backgroundColor: colors.surface, borderColor: assessment.level === LINK_SUSPICIOUS ? colors.danger : colors.border }
      ]}
    >
      {!!warning && (
        <Text style={[styles.linkPreviewWarning, { color: warningColor }]}>{warning}</Text>
      )}
      <Text numberOfLines={1} style={[styles.linkPreviewHost, { color: colors.muted }]}>
        {preview.host || preview.url}
      </Text>
      {!!preview.title && (
        <Text numberOfLines={2} style={[styles.linkPreviewTitle, { color: colors.text }]}>{preview.title}</Text>
      )}
      {!!preview.description && (
        <Text numberOfLines={2} style={[styles.linkPreviewDescription, { color: colors.muted }]}>{preview.description}</Text>
      )}
    </Pressable>
  )
}

function PeerChatAttachment ({
  colors,
  item,
  onCallRpc,
  onOpenLocalFile,
  onOpenUrl,
  onShowActions,
  onStatus,
  roomKey,
  onViewMedia
}: {
  colors: typeof lightColors
  item: PeerChatMessage
  onCallRpc: (command: number, data?: object) => Promise<PeerChatResponse>
  onOpenLocalFile: (uri: string, name: string) => Promise<boolean>
  onOpenUrl: (url: string) => void
  // A picture fills its bubble and claims the touch, so holding it has to
  // open the message's actions itself. Only the bubble's thin edge did.
  onShowActions: () => void
  onStatus: (message: string) => void
  roomKey: string
  onViewMedia: (target: PeerChatMediaTarget) => void
}) {
  const mediaKind = getPeerChatAttachmentMediaKind(item.fileName || '', item.message)
  const canPreview = isInlinePeerChatMedia(item)
  const [mediaUrl, setMediaUrl] = useState<string | null>(null)
  // The copy opened to show it goes before the phone locks, and is opened
  // again when the app comes back (attachment-cache.ts).
  const attachmentGeneration = usePeerChatAttachmentGeneration()
  // Shown at its own shape, which it says once it loads. See media-fit.mjs.
  const [mediaSize, setMediaSize] = useState(() => inlineMediaSizes.get(item.message) || null)
  const fit = fitPeerChatMedia(mediaSize)
  const noteMediaSize = useCallback((size: { width: number, height: number }) => {
    if (!(size?.width > 0 && size?.height > 0)) return
    rememberMediaSize(item.message, { width: size.width, height: size.height })
    setMediaSize((current) => (current?.width === size.width && current?.height === size.height
      ? current
      : { width: size.width, height: size.height }))
  }, [item.message])
  const [isOpening, setIsOpening] = useState(false)
  // A picture or video not here yet is asked for again, further apart each
  // time, until it comes. One that cannot be opened shows as a file again.
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [cannotShow, setCannotShow] = useState(false)
  // The verdict a picture is hidden for, explicit or violent or graphic.
  const [hiddenAs, setHiddenAs] = useState<string | null>(null)
  const [isScreening, setIsScreening] = useState(false)
  // Hiding it is a warning, not a verdict. The classifier is wrong often
  // enough that someone who wants to look has to be able to.
  const [isRevealed, setIsRevealed] = useState(() => revealedAttachments.has(item.message))

  // Screening what arrived, not only what is sent. The sending side can be
  // stripped out by anyone running a modified build, which is exactly why the
  // text filters check inbound messages too.
  useEffect(() => {
    // Images only. A video has no frame decoder here, so screening it always
    // came back unscanned anyway, and flipping isScreening tore the video
    // player down and rebuilt it mid-render: "Cannot use shared object that
    // was already released".
    if (!mediaUrl || item.self || mediaKind !== 'image') return
    // Already asked for and answered. Running it again only puts "Checking
    // this picture" back over a picture the reader is looking at.
    if (revealedAttachments.has(item.message)) return
    let cancelled = false
    setIsScreening(true)
    // Whatever happens to the check, the picture leaves "Checking this
    // picture": one that never answered kept it there for good.
    void scanMedia({ uri: mediaUrl, mimeType: getPeerChatAttachmentMimeType(item.fileName || ''), size: item.fileSize })
      .catch(() => MEDIA_UNSCANNED)
      .then((verdict) => {
        if (cancelled) return
        setHiddenAs(isRefusedMedia(verdict) ? verdict : null)
        setIsScreening(false)
      })
    return () => { cancelled = true }
  }, [mediaUrl, item.self, item.message, item.fileName, item.fileSize, mediaKind])

  useEffect(() => {
    if (!canPreview || !mediaKind) return
    let cancelled = false
    const command = item.fileEnc === true ? RPC_PEERCHAT_ATTACHMENT_OPEN : RPC_HYPER_FETCH
    const request = item.fileEnc === true
      ? {
          roomKey: item.roomKey || roomKey,
          url: item.message,
          fileName: item.fileName,
          fileSize: item.fileSize,
          encrypted: true,
          ...(item.fileKey && { fileKey: item.fileKey })
        }
      : { url: item.message }
    let retry: ReturnType<typeof setTimeout> | null = null
    void onCallRpc(command, request)
      .then((response) => {
        if (cancelled) return
        const resolvedMediaUrl = item.fileEnc === true ? response.localUri : response.mediaUrl
        if (response.ok && typeof resolvedMediaUrl === 'string') {
          setMediaUrl(resolvedMediaUrl)
          return
        }
        if (item.fileEnc === true && !response.waiting) {
          setCannotShow(true)
          return
        }
        retry = setTimeout(() => setLoadAttempt((current) => current + 1), attachmentRetryDelay(loadAttempt))
      })
      .catch(() => {
        if (!cancelled) retry = setTimeout(() => setLoadAttempt((current) => current + 1), attachmentRetryDelay(loadAttempt))
      })
    return () => {
      cancelled = true
      if (retry) clearTimeout(retry)
    }
  }, [attachmentGeneration, canPreview, item.fileEnc, item.fileKey, item.fileName, item.fileSize, item.message, item.roomKey, loadAttempt, mediaKind, onCallRpc, roomKey])

  async function openAttachment () {
    if (isOpening) return
    if (item.fileEnc !== true) {
      onOpenUrl(item.message)
      return
    }
    setIsOpening(true)
    try {
      const response = await onCallRpc(RPC_PEERCHAT_ATTACHMENT_OPEN, {
        roomKey: item.roomKey || roomKey,
        url: item.message,
        fileName: item.fileName,
        fileSize: item.fileSize,
        encrypted: true,
        ...(item.fileKey && { fileKey: item.fileKey })
      })
      if (!response.ok || !response.localUri) {
        throw new Error(response.waiting
          ? t('This file has not come in yet. Try again in a moment.')
          : response.unreadable
            ? t('This file cannot be opened. It may be damaged.')
            : response.error || t('Unable to open encrypted attachment.'))
      }
      if (!await onOpenLocalFile(response.localUri, item.fileName || 'PeerChat attachment')) {
        throw new Error(t('No app is available to open this attachment.'))
      }
    } catch (error) {
      onStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setIsOpening(false)
    }
  }

  // A picture or video fills its bubble, which keeps only a thin edge, and
  // shows no name and size: it shows itself.
  if (mediaUrl && mediaKind === 'image' && (isScreening || (hiddenAs && !isRevealed))) {
    return (
      <View style={[styles.inlineMedia, styles.mediaNotice, { backgroundColor: colors.input, width: fit.width }]}>
        <Text style={[styles.mediaNoticeText, { color: hiddenAs ? colors.danger : colors.muted }]}>
          {!hiddenAs
            ? t('Checking this picture')
            : hiddenAs === MEDIA_GRAPHIC ? t('Hidden: this looks violent or graphic') : t('Hidden: this looks explicit')}
        </Text>
        {hiddenAs && (
          <Pressable
            accessibilityHint={t('Shows a picture the check hid')}
            accessibilityRole='button'
            onLongPress={onShowActions}
            onPress={() => {
              revealedAttachments.add(item.message)
              setIsRevealed(true)
            }}
            style={({ pressed }) => [styles.mediaNoticeAction, pressed ? styles.disabled : null]}
          >
            <Text style={[styles.mediaNoticeActionText, { color: colors.accent }]}>{t('Show anyway')}</Text>
          </Pressable>
        )}
      </View>
    )
  }

  if (mediaUrl && mediaKind === 'image') {
    return (
      <Pressable
        accessibilityHint={t('Opens this image full screen. Long press for message actions')}
        accessibilityLabel={item.fileName || t('Image attachment')}
        accessibilityRole='imagebutton'
        onLongPress={onShowActions}
        onPress={() => onViewMedia({
          kind: 'image',
          label: item.fileName || t('Image attachment'),
          uri: mediaUrl,
          fileName: item.fileName
        })}
        style={[styles.inlineMediaFrame, fit]}
      >
        <Image
          onLoad={({ nativeEvent }) => noteMediaSize(nativeEvent.source)}
          resizeMode='cover'
          source={{ uri: mediaUrl }}
          style={[styles.inlineMediaFrame, fit]}
        />
      </Pressable>
    )
  }

  if (mediaUrl && mediaKind === 'video') {
    return (
      <View style={[styles.inlineMedia, fit]}>
        <PeerChatVideo mediaUrl={mediaUrl} onSize={noteMediaSize} />
        {/* Over the video, which has no controls of its own here: a tap
            plays it full screen, and holding it opens the message's actions,
            as on a picture. */}
        <Pressable
          accessibilityHint={t('Plays this video full screen. Long press for message actions')}
          accessibilityLabel={item.fileName || t('Video attachment')}
          accessibilityRole='button'
          onLongPress={onShowActions}
          onPress={() => onViewMedia({
            kind: 'video',
            label: item.fileName || t('Video attachment'),
            uri: mediaUrl,
            fileName: item.fileName
          })}
          style={styles.inlineVideoCover}
        >
          <View style={styles.inlineVideoPlay}>
            <PlayIcon width={22} height={22} color='#ffffff' />
          </View>
        </Pressable>
      </View>
    )
  }

  // Still coming in: it holds its place in the chat, and shows once here.
  if (canPreview && mediaKind && !cannotShow) {
    const loading = mediaKind === 'image' ? t('Loading picture') : t('Loading video')
    return (
      <Pressable
        accessibilityHint={t('Long press for message actions')}
        accessibilityLabel={loading}
        onLongPress={onShowActions}
        style={[styles.inlineMedia, styles.mediaNotice, { backgroundColor: colors.input }, fit]}
      >
        <ActivityIndicator color={colors.muted} />
        <Text style={[styles.mediaNoticeText, { color: colors.muted }]}>{loading}</Text>
      </Pressable>
    )
  }

  const status = isOpening ? t('Opening...') : cannotShow ? t('Cannot be opened') : undefined
  return (
    <Pressable
      accessibilityHint={t('Opens this Hyperdrive attachment. Long press for message actions')}
      accessibilityRole='link'
      disabled={isOpening}
      onLongPress={onShowActions}
      onPress={() => void openAttachment()}
      style={[styles.attachmentCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      {/* As AI Chat shows a file. */}
      <View style={[styles.attachmentIcon, { backgroundColor: colors.accentSoft }]}>
        <FileTextIcon width={16} height={16} color={colors.accent} />
      </View>
      <AttachmentCaption colors={colors} item={item} status={status} />
    </Pressable>
  )
}

// 3, 6, 12 and 24 seconds, then every 30.
function attachmentRetryDelay (attempt: number) {
  return Math.min(30_000, 3000 * 2 ** Math.min(attempt, 4))
}

function PeerChatVideo ({
  fullScreen = false,
  mediaUrl,
  onSize
}: {
  fullScreen?: boolean
  mediaUrl: string
  // Its size once known, so the chat can show it at its own shape.
  onSize?: (size: { width: number, height: number }) => void
}) {
  const player = useVideoPlayer(mediaUrl)
  useEffect(() => {
    if (!onSize) return
    const report = (size?: { width: number, height: number } | null) => {
      if (size && size.width > 0 && size.height > 0) onSize(size)
    }
    report(player.videoTrack?.size)
    const subscriptions = [
      player.addListener('sourceLoad', ({ availableVideoTracks }) => report(availableVideoTracks[0]?.size)),
      player.addListener('videoTrackChange', ({ videoTrack }) => report(videoTrack?.size))
    ]
    return () => subscriptions.forEach((subscription) => subscription.remove())
  }, [onSize, player])
  return (
    <VideoView
      contentFit='contain'
      // In the chat it plays full screen, from a tap on it.
      nativeControls={fullScreen}
      player={player}
      style={fullScreen ? styles.fullScreenMedia : styles.inlineMediaVideo}
      surfaceType={Platform.OS === 'android' ? 'textureView' : undefined}
    />
  )
}

function PeerProfileModal ({
  colors,
  isBlocked,
  member,
  onBlock,
  onClose,
  onDismiss,
  onMessage,
  onReport,
  onUnblock,
  onViewAvatar
}: {
  colors: typeof lightColors
  isBlocked: boolean
  member: PeerChatMember | null
  onBlock: (member: PeerChatMember) => void
  onClose: () => void
  onDismiss: () => void
  onMessage: (member: PeerChatMember) => void
  onReport: (member: PeerChatMember) => void
  onUnblock: (member: PeerChatMember) => void
  onViewAvatar: (member: PeerChatMember) => void
}) {
  return (
    <Modal
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType='fade'
      onDismiss={onDismiss}
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={member !== null}
    >
      <View accessibilityViewIsModal style={styles.profileModalRoot}>
        <Pressable
          accessibilityLabel={t('Close peer profile')}
          accessibilityRole='button'
          onPress={onClose}
          style={styles.roomInfoBackdrop}
        />
        {member && (
          <SafeAreaView
            edges={['bottom', 'left', 'right']}
            style={[styles.peerProfileCard, { backgroundColor: colors.surface }]}
          >
            <Pressable
              accessibilityLabel={t('Close peer profile')}
              accessibilityRole='button'
              hitSlop={8}
              onPress={onClose}
              style={styles.peerProfileClose}
            >
              <CloseIcon width={18} height={18} color={colors.muted} />
            </Pressable>
            <Pressable
              accessibilityHint={member.avatar ? t('Opens avatar full screen') : undefined}
              accessibilityRole={member.avatar ? 'imagebutton' : 'image'}
              disabled={!member.avatar}
              onPress={() => onViewAvatar(member)}
            >
              {member.avatar
                ? <Image source={{ uri: member.avatar }} style={styles.peerProfileAvatar} />
                : (
                  <View style={[styles.peerProfileAvatar, styles.profileAvatarFallback, { backgroundColor: colors.accentSoft }]}>
                    <Text style={[styles.peerProfileInitials, { color: colors.accent }]}>{getRoomInitials(member.username)}</Text>
                  </View>
                  )}
            </Pressable>
            <Text style={[styles.peerProfileName, { color: colors.text }]}>{member.username}</Text>
            {/* Names are not unique, so two people can both be Alice. The ID is
                the start of their key, the same one PeerChat on the desktop
                knows them by, and it is what tells them apart. */}
            <Text
              accessibilityLabel={t('ID {id}', { id: member.id.split('').join(' ') })}
              selectable
              style={[styles.peerProfileId, { color: colors.muted }]}
            >
              {t('ID {id}', { id: member.id })}
            </Text>
            <Text style={[styles.peerProfileStatus, { color: member.self ? colors.success : memberTextColor(member, colors) }]}>
              {member.self ? t('You') : formatMemberPresence(member)}
            </Text>
            <Text style={[styles.peerProfileBio, { color: colors.muted }]}>
              {member.bio || t('No bio shared.')}
            </Text>
            {!member.self && (
              <>
                <Pressable
                  // Offline is fine: the invite is re-sent the moment they
                  // reconnect, so the room opens now and the note in it
                  // explains the wait.
                  accessibilityRole='button'
                  disabled={isBlocked}
                  onPress={() => onMessage(member)}
                  style={[
                    styles.peerProfileMessage,
                    { backgroundColor: isBlocked ? colors.input : colors.accent }
                  ]}
                >
                  <Text style={[styles.profileSaveText, isBlocked ? { color: colors.muted } : null]}>
                    {isBlocked ? t('Blocked') : t('Message')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityHint={isBlocked
                    ? t('Shows what this person sends again, and lets them message you')
                    : t('Hides everything this person sends, in every chat, and stops their direct messages')}
                  accessibilityRole='button'
                  onPress={() => (isBlocked ? onUnblock(member) : onBlock(member))}
                  style={styles.peerProfileSecondary}
                >
                  <Text style={[styles.peerProfileSecondaryText, { color: colors.danger }]}>
                    {isBlocked ? t('Unblock') : t('Block')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole='button'
                  onPress={() => onReport(member)}
                  style={styles.peerProfileSecondary}
                >
                  <Text style={[styles.peerProfileSecondaryText, { color: colors.muted }]}>{t('Report')}</Text>
                </Pressable>
              </>
            )}
          </SafeAreaView>
        )}
      </View>
    </Modal>
  )
}

// Folded, one open at a time, so a long list stays a short screen. The list
// itself is in questions.mjs, shared by the welcome screen and About.
function PeerChatQuestions ({
  colors,
  questions = PEERCHAT_QUESTIONS
}: {
  colors: typeof lightColors
  questions?: Array<{ q: string, a: string }>
}) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <View style={styles.questions}>
      {questions.map((entry) => {
        const expanded = open === entry.q
        return (
          <View key={entry.q} style={[styles.question, { backgroundColor: colors.input }]}>
            <Pressable
              accessibilityRole='button'
              accessibilityState={{ expanded }}
              onPress={() => setOpen(expanded ? null : entry.q)}
              style={styles.questionHeader}
            >
              <Text style={[styles.questionText, { color: colors.text }]}>{tKey(entry.q)}</Text>
              <ChevronRightIcon
                width={14}
                height={14}
                color={colors.muted}
                style={expanded ? styles.questionChevronOpen : null}
              />
            </Pressable>
            {expanded && <Text style={[styles.questionAnswer, { color: colors.muted }]}>{tKey(entry.a)}</Text>}
          </View>
        )
      })}
    </View>
  )
}

function PeerChatAboutPage ({ colors }: { colors: typeof lightColors }) {
  return (
    <ScrollView contentContainerStyle={styles.profileSettings} keyboardShouldPersistTaps='handled'>
      <Text style={[styles.aboutLead, { color: colors.text }]}>
        {t('PeerChat is chat straight between devices. No accounts, no servers, works without internet, and every message is end to end encrypted.')}
      </Text>

      <PeerChatQuestions colors={colors} />

      <Text style={[styles.aboutVersion, { color: colors.muted }]}>
        {t('Version {version}', { version: Constants.expoConfig?.version || t('unknown') })}
      </Text>
    </ScrollView>
  )
}

function PeerChatMediaViewer ({
  onClose,
  target
}: {
  onClose: () => void
  target: PeerChatMediaTarget | null
}) {
  const [isSaving, setIsSaving] = useState(false)
  const [saveNote, setSaveNote] = useState('')
  const canSave = canSavePeerChatMedia(target)

  useEffect(() => {
    setIsSaving(false)
    setSaveNote('')
  }, [target?.uri])

  useEffect(() => {
    if (!saveNote) return
    const timer = setTimeout(() => setSaveNote(''), CHAT_NOTE_MS)
    return () => clearTimeout(timer)
  }, [saveNote])

  // To Photos on iOS, from its share sheet, and to the gallery on Android. See
  // media-save.ts.
  async function save () {
    if (!target?.fileName || isSaving) return
    setIsSaving(true)
    setSaveNote('')
    try {
      const saved = await savePeerChatMedia({ uri: target.uri, fileName: target.fileName })
      if (saved?.message) setSaveNote(saved.message)
    } catch (cause) {
      setSaveNote(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Modal
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType='fade'
      onRequestClose={onClose}
      statusBarTranslucent
      visible={target !== null}
    >
      {/*
        A Modal is its own root view on iOS, so a bare SafeAreaView inside it
        reports zero top inset and the close button lands under the Dynamic
        Island, leaving no way back. Its own provider gives it real insets.
      */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.mediaViewer}>
        <View style={styles.mediaViewerHeader}>
          <Text numberOfLines={1} style={styles.mediaViewerTitle}>{target?.label}</Text>
          {canSave && (
            <Pressable
              accessibilityLabel={Platform.OS === 'ios' ? t('Save to Photos') : t('Save to gallery')}
              accessibilityRole='button'
              disabled={isSaving}
              hitSlop={8}
              onPress={() => void save()}
              style={styles.mediaViewerClose}
            >
              {isSaving
                ? <ActivityIndicator color='#f2f3f7' />
                : <DownloadIcon width={20} height={20} color='#f2f3f7' />}
            </Pressable>
          )}
          <Pressable
            accessibilityLabel={t('Close media viewer')}
            accessibilityRole='button'
            hitSlop={8}
            onPress={onClose}
            style={styles.mediaViewerClose}
          >
            <CloseIcon width={22} height={22} color='#f2f3f7' />
          </Pressable>
        </View>
        {!!saveNote && (
          <Text accessibilityLiveRegion='polite' style={styles.mediaViewerNote}>{saveNote}</Text>
        )}
        <View style={styles.mediaViewerContent}>
          {target?.kind === 'image' && (
            <Image resizeMode='contain' source={{ uri: target.uri }} style={styles.fullScreenMedia} />
          )}
          {target?.kind === 'video' && <PeerChatVideo fullScreen mediaUrl={target.uri} />}
        </View>
      </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  )
}

function AttachmentCaption ({
  colors,
  item,
  status
}: {
  colors: typeof lightColors
  item: PeerChatMessage
  status?: string
}) {
  return (
    <View style={styles.attachmentCopy}>
      <Text numberOfLines={1} style={[styles.attachmentName, { color: colors.text }]}>{item.fileName}</Text>
      <Text style={[styles.attachmentMeta, { color: colors.muted }]}>{status || formatFileSize(item.fileSize)}</Text>
    </View>
  )
}

// A message in a line of its own, as a reply quotes it: a file by its name,
// never its hyper:// address, the same as the desktop's replies.
function messagePreviewText (message: PeerChatMessage) {
  return message.fileName ? `\u{1F4CE} ${message.fileName}` : message.message
}

// A picture or video small enough to show in the chat by itself. Bigger ones
// wait for a tap, as a file does.
function isInlinePeerChatMedia (message: PeerChatMessage) {
  return Boolean(message.fileName) && !message.system &&
    getPeerChatAttachmentMediaKind(message.fileName || '', message.message) !== null &&
    Number.isFinite(message.fileSize) && Number(message.fileSize) > 0 &&
    Number(message.fileSize) <= AUTO_INLINE_MEDIA_MAX_BYTES
}

function getPeerChatAttachmentMediaKind (fileName: string, url: string): 'image' | 'video' | null {
  const source = `${fileName} ${url.split(/[?#]/, 1)[0]}`.toLocaleLowerCase()
  // heic and heif are what an iPhone camera writes by default, so leaving them
  // out meant the commonest photo on the platform was not treated as one.
  if (/\.(?:avif|gif|heic|heif|jpe?g|png|webp)(?:\s|$)/.test(source)) return 'image'
  if (/\.(?:3gp|avi|m4v|mkv|mov|mp4|webm)(?:\s|$)/.test(source)) return 'video'
  return null
}

// The classifier decides from the bytes, but it needs a type to build a data
// url the page can decode. Only the still formats matter: video is not
// screened yet.
function getPeerChatAttachmentMimeType (fileName: string) {
  const extension = fileName.toLocaleLowerCase().split('.').pop() || ''
  const byExtension: Record<string, string> = {
    avif: 'image/avif',
    gif: 'image/gif',
    heic: 'image/heic',
    heif: 'image/heif',
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp'
  }
  return byExtension[extension] || ''
}

// Only the person who made a room changes it. A direct message has nothing of
// the kind, and a device the room removed has no say in it.
function canEditRoom (room: PeerChatRoom | null) {
  return Boolean(room?.isCreator && !room.isDM && !room.removedByCreator)
}

// Translated text with a placeholder for something drawn on its own, such as
// a link: the text before it and the text after it.
function textAround (text: string, placeholder: string) {
  const at = text.indexOf(placeholder)
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + placeholder.length)]
}

// The spam limits a room offers, one tap to the next.
function nextSpamRateLimit (limit: number) {
  return limit === 5 ? 10 : limit === 10 ? 15 : 5
}

function getRoomInitials (name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'PC'
}

// # is the largest. Kept close to the message size: a chat bubble is not a page.
const HEADING_STYLES = {
  1: { fontSize: 19, fontWeight: '800' as const, lineHeight: 24 },
  2: { fontSize: 17, fontWeight: '800' as const, lineHeight: 22 },
  3: { fontSize: 15, fontWeight: '800' as const, lineHeight: 20 }
}

// Paragraphs and headings are runs of styled text. Code is set apart and can
// be copied: a fenced block has its own button, and a tap on inline code
// copies it. A long press anywhere still opens the message's actions.
function renderMessageText (
  message: string,
  usernames: string[],
  colors: typeof lightColors,
  handlers: {
    onCopyCode: (code: string) => void
    onHold: () => void
    onHoldLink: (url: string) => void
    onOpenLink: (url: string) => void
    onOpenMention: (mention: string) => void
  }
) {
  const blocks = formatPeerChatMessage(message, usernames) as PeerChatMessageBlock[]
  return (
    <View style={styles.messageBody}>
      {blocks.map((block, index) => {
        if (block.type === 'code') {
          return (
            <View key={`code-${index}`} style={[styles.codeBlock, { backgroundColor: colors.input, borderColor: colors.border }]}>
              <View style={styles.codeBlockHeader}>
                <Text style={[styles.codeBlockLabel, { color: colors.muted }]}>{t('Code')}</Text>
                <Pressable
                  accessibilityLabel={t('Copy code')}
                  accessibilityRole='button'
                  hitSlop={8}
                  onLongPress={handlers.onHold}
                  onPress={() => handlers.onCopyCode(block.text)}
                  style={({ pressed }) => [styles.codeBlockCopy, pressed ? styles.disabled : null]}
                >
                  <CopyIcon width={13} height={13} color={colors.accent} />
                  <Text style={[styles.codeBlockCopyText, { color: colors.accent }]}>{t('Copy')}</Text>
                </Pressable>
              </View>
              <Text selectable style={[styles.codeText, { color: colors.text }]}>{block.text}</Text>
            </View>
          )
        }
        return (
          <Text
            key={`${block.type}-${index}`}
            style={[
              styles.messageText,
              block.type === 'heading' ? HEADING_STYLES[block.level] : null,
              { color: colors.text }
            ]}
          >
            {block.spans.map((span, spanIndex) => renderMessageSpan(span, spanIndex, colors, handlers))}
          </Text>
        )
      })}
    </View>
  )
}

function renderMessageSpan (
  span: PeerChatMessageSpan,
  index: number,
  colors: typeof lightColors,
  handlers: {
    onCopyCode: (code: string) => void
    onHold: () => void
    onHoldLink: (url: string) => void
    onOpenLink: (url: string) => void
    onOpenMention: (mention: string) => void
  }
) {
  const style = [
    span.bold || span.mention ? styles.messageBold : null,
    span.italic ? styles.messageItalic : null,
    span.strike ? styles.messageStrike : null
  ]
  if (span.code) {
    return (
      <Text
        key={`${index}-code`}
        accessibilityHint={t('Copies this code. Long press for message actions')}
        accessibilityRole='button'
        onLongPress={handlers.onHold}
        onPress={() => handlers.onCopyCode(span.text)}
        style={[style, styles.inlineCode, { backgroundColor: colors.input, color: colors.text }]}
      >
        {span.text}
      </Text>
    )
  }
  if (span.link) {
    const link = span.link
    return (
      <Text
        key={`${index}-link`}
        accessibilityHint={t('Long press to copy this link')}
        accessibilityRole='link'
        style={[style, { color: colors.accent, textDecorationLine: span.strike ? 'underline line-through' : 'underline' }]}
        onPress={() => handlers.onOpenLink(link)}
        // A link claims the touch, so the bubble underneath never sees a
        // long press on it. Without this, holding a link opened it.
        onLongPress={() => {
          tapFeedback()
          handlers.onHoldLink(link)
        }}
      >
        {span.text}
      </Text>
    )
  }
  if (span.mention) {
    const mention = span.text
    return (
      <Text
        key={`${index}-mention`}
        accessibilityHint={t("Opens this person's profile")}
        accessibilityRole='button'
        style={[style, { color: colors.accent }]}
        onPress={() => handlers.onOpenMention(mention)}
        // Claims the touch like a link, so holding it still offers the
        // message's actions.
        onLongPress={handlers.onHold}
      >
        {span.text}
      </Text>
    )
  }
  return (
    <Text key={`${index}-text`} style={style}>
      {span.text}
    </Text>
  )
}

function getMentionCandidates (
  composer: string,
  members: PeerChatMember[],
  messages: PeerChatMessage[],
  localId: string,
  isDM = false
) {
  // Past a device label's "@", so "@Ada@mo" still offers Ada@mobile.
  const atIndex = mentionQueryStart(composer)
  if (atIndex < 0) return []
  const query = composer.slice(atIndex + 1)
  if (query.includes('\n') || Array.from(query).length > 50) return []

  // Never you, on this device or another of yours. A direct chat's members
  // are the other person's devices and yours, so it offers only theirs.
  const candidates = new Map<string, PeerChatMember>()
  for (const member of members) {
    if (!member.self && !member.own && member.id !== localId) candidates.set(member.id, member)
  }
  for (const message of messages) {
    if (isDM) break
    // A notice such as "Ana joined" is from PeerChat, not from someone to name.
    if (message.system || !message.sender) continue
    if (message.self || message.sender === localId || candidates.has(message.sender)) continue
    // Only seen writing here, so not taken to be online.
    candidates.set(message.sender, {
      id: message.sender,
      username: message.senderName,
      bio: '',
      avatar: null,
      self: false,
      online: false
    })
  }

  // Closer matches first, then whoever is online or away, the newest in the
  // room first. Desktop offers them in the same order.
  const normalizedQuery = query.toLocaleLowerCase()
  return (orderMentionCandidates(
    [...candidates.values()].filter((member) => member.username.toLocaleLowerCase().includes(normalizedQuery)),
    query
  ) as PeerChatMember[]).slice(0, 5)
}

function insertMention (composer: string, username: string) {
  const atIndex = mentionQueryStart(composer)
  if (atIndex < 0) return composer
  return `${composer.slice(0, atIndex)}@${username}  `
}

function formatMessageTime (timestamp: number) {
  if (!Number.isFinite(timestamp)) return ''
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatFileSize (value?: number) {
  if (!Number.isFinite(value) || Number(value) < 0) return t('Hyperdrive attachment')
  if (Number(value) < 1024) return t('{size} B', { size: Number(value) })
  if (Number(value) < 1024 * 1024) return t('{size} KB', { size: (Number(value) / 1024).toFixed(1) })
  return t('{size} MB', { size: (Number(value) / (1024 * 1024)).toFixed(1) })
}

function formatRoomTime (room: PeerChatListedRoom) {
  return formatListTime(room.lastMessage?.timestamp || room.createdAt)
}

// The time today, or the day before that.
function formatListTime (timestamp: number) {
  if (!Number.isFinite(timestamp)) return ''
  const date = new Date(timestamp)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleDateString([], { day: '2-digit', month: 'short' })
}

// Who made a room, and when, if that is known.
function formatRoomCreator (room: PeerChatListedRoom) {
  const name = room.createdByName || t('Unknown')
  if (!Number.isSafeInteger(room.createdAt) || room.createdAt <= 0) return t('Created by {name}', { name })
  const date = new Date(room.createdAt).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
  return t('Created by {name} on {date}', { name, date })
}

function isRoomOnline (room: PeerChatListedRoom) {
  return room.isDM && typeof room.dmOnline === 'boolean'
    ? room.dmOnline
    : room.connectionState === 'connected'
}

// A direct message's other person is online but away. A group only counts who
// is online, away or not.
function isRoomIdle (room: PeerChatListedRoom) {
  return room.isDM && room.dmIdle === true && isRoomOnline(room)
}

// The dot by a chat while someone is there, yellow when they are away, or
// null: the words say the rest, in grey.
function roomDotColor (room: PeerChatListedRoom, colors: typeof lightColors) {
  if (!isRoomOnline(room)) return null
  return isRoomIdle(room) ? colors.idle : colors.success
}

function formatMemberPresence (member: PeerChatMember) {
  if (!member.online) return t('Offline')
  return member.idle ? t('Idle') : t('Online')
}

function memberDotColor (member: PeerChatMember, colors: typeof lightColors) {
  if (!member.online) return colors.muted
  return member.idle ? colors.idle : colors.success
}

function memberTextColor (member: PeerChatMember, colors: typeof lightColors) {
  if (!member.online) return colors.muted
  return member.idle ? colors.idleText : colors.success
}

function formatRoomConnection (room: PeerChatListedRoom, compact = false) {
  if (room.connectionState === 'connecting') return t('Connecting...')
  if (room.connectionState === 'syncing') return t('Syncing...')
  // A direct message has exactly one other person in it, so counting them
  // reads as a stray number. Either they are there or they are not, the same
  // as their dot in any room.
  if (room.isDM) return isRoomIdle(room) ? t('Idle') : isRoomOnline(room) ? t('Online') : t('Offline')
  if (room.connectionState === 'connected') {
    return compact
      ? tp({ one: '{count} online', other: '{count} online' }, room.peerCount)
      : tp({ one: '{count} peer connected', other: '{count} peers connected' }, room.peerCount)
  }
  return compact ? t('No peers') : t('Waiting for peers')
}

function persistPeerChatUiState (state: PeerChatUiState) {
  if (!uiStateRead) return
  void callBackend(RPC_PRIVATE_APP_FILE_WRITE, { name: PEERCHAT_UI_STATE_FILE, text: serializePeerChatUiState(state) })
    .then((response) => {
      if (!response.ok) throw new Error(response.error || 'Unable to save the PeerChat UI state.')
    })
    .catch((cause) => {
      console.warn('Unable to save PeerChat UI state:', cause)
    })
}

// AI Chat's colors, so the two read as one app. They match the browser shell
// (browser-appearance.mjs) on purpose: PeerChat fills the content area while
// the shell paints the bottom safe area behind the home indicator, and two
// greys a few values apart showed up as a band across the bottom of the
// screen. PeerChat adds its own for who is online.
const darkColors = {
  ...AI_CHAT_DARK,
  success: '#6fd5a5',
  // Away: a yellow dot, and the same yellow for the word.
  idle: '#f0b232',
  idleText: '#f0b232'
}

const lightColors = {
  ...AI_CHAT_LIGHT,
  success: '#23845d',
  // Away: a yellow dot, and a darker yellow for the word so it reads on white.
  idle: '#e5a50a',
  idleText: '#9a6700'
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  centered: { alignItems: 'center', flex: 1, gap: 12, justifyContent: 'center' },
  introScreen: { flex: 1 },
  introContent: { flexGrow: 1, paddingHorizontal: 22, paddingVertical: 24 },
  introLogo: { alignSelf: 'center', borderRadius: 18, height: 72, marginBottom: 18, width: 72 },
  introTitle: { fontSize: 25, fontWeight: '900', lineHeight: 31, marginBottom: 24, textAlign: 'center' },
  introPoints: { gap: 20 },
  introPointRow: { alignItems: 'flex-start', flexDirection: 'row', gap: 13 },
  introPointNumber: { alignItems: 'center', borderRadius: 15, height: 30, justifyContent: 'center', width: 30 },
  introPointNumberText: { fontSize: 13, fontWeight: '900' },
  introPointText: { flex: 1, fontSize: 14, lineHeight: 20 },
  introContinue: {
    alignItems: 'center',
    borderRadius: 12,
    justifyContent: 'center',
    // On the button rather than the screen around it: with
    // behavior='padding' the keyboard overwrites the container's own
    // paddingBottom, which left this sitting flush on whatever was
    // below it.
    marginBottom: 28,
    marginHorizontal: 22,
    minHeight: 50
  },
  introContinueText: { color: '#ffffff', fontSize: 15, fontWeight: '900' },
  introQuestionsTitle: { fontSize: 16, fontWeight: '900', marginBottom: 12, marginTop: 30 },
  // Inside the scroll, under the rules, rather than pinned to the bottom.
  introAgree: { marginBottom: 0, marginHorizontal: 0, marginTop: 26 },
  introRules: { borderRadius: 12, gap: 10, padding: 14 },
  introRuleRow: { flexDirection: 'row', gap: 8 },
  introRuleText: { fontSize: 13, lineHeight: 19 },
  introRuleBody: { flex: 1 },
  introRuleLink: { fontWeight: '700' },
  questions: { gap: 8 },
  question: { borderRadius: 12, overflow: 'hidden' },
  questionHeader: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingVertical: 13 },
  questionText: { flex: 1, fontSize: 14, fontWeight: '700', lineHeight: 19 },
  questionAnswer: { fontSize: 13, lineHeight: 19, paddingBottom: 14, paddingHorizontal: 14 },
  questionChevronOpen: { transform: [{ rotate: '90deg' }] },
  onboardingScreen: { flex: 1 },
  onboardingContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 28 },
  onboardingLogo: { alignSelf: 'center', borderRadius: 18, height: 72, marginBottom: 16, width: 72 },
  onboardingTitle: { fontSize: 25, fontWeight: '900', textAlign: 'center' },
  onboardingHelper: { alignSelf: 'center', fontSize: 13, lineHeight: 19, marginTop: 8, maxWidth: 340, textAlign: 'center' },
  onboardingFields: { gap: 8, marginTop: 26 },
  onboardingLabel: { fontSize: 12, fontWeight: '800', marginTop: 4 },
  onboardingBio: { maxHeight: 110, minHeight: 76, textAlignVertical: 'top' },
  landingContent: { paddingBottom: 28 },
  // The space under the search box keeps a pressed chat's grey off it, as
  // on the desktop.
  landingHeader: { gap: 12, paddingBottom: 8, paddingHorizontal: 16, paddingTop: 14 },
  helper: { fontSize: 13, lineHeight: 19 },
  profileRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  profileAvatar: { borderRadius: 21, height: 42, width: 42 },
  profileAvatarFallback: { alignItems: 'center', justifyContent: 'center' },
  profileSummary: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 10, minHeight: 44, paddingHorizontal: 6 },
  profileSummaryCopy: { flex: 1, gap: 2 },
  headerAvatar: { borderRadius: 18, height: 36, width: 36 },
  headerAvatarText: { fontSize: 13, fontWeight: '900' },
  profileInput: { flex: 1 },
  profileDevice: { fontSize: 15, fontWeight: '700' },
  profileSettings: { gap: 10, padding: 16 },
  bioInput: { maxHeight: 92, minHeight: 52, textAlignVertical: 'top' },
  profileSaveButton: { alignItems: 'center', borderRadius: 10, justifyContent: 'center', minHeight: 42, paddingHorizontal: 14 },
  profileSaveText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  modalError: { fontSize: 12, lineHeight: 17, textAlign: 'center' },
  input: { borderRadius: 10, borderWidth: 0, fontSize: 14, minHeight: 42, paddingHorizontal: 12, paddingVertical: 9 },
  roomKeyInput: { fontFamily: 'monospace', fontSize: 13 },
  quickActions: { flexDirection: 'row', gap: 10 },
  quickAction: { alignItems: 'center', borderRadius: 22, borderWidth: 1, flex: 1, flexDirection: 'row', gap: 7, justifyContent: 'center', minHeight: 44, paddingHorizontal: 10 },
  quickActionText: { fontSize: 14, fontWeight: '700' },
  actionPanel: { alignItems: 'center', borderRadius: 12, flexDirection: 'row', gap: 8, padding: 8 },
  createActionPanel: { alignItems: 'stretch', flexDirection: 'column' },
  createActionInput: { width: '100%' },
  actionPanelRow: { alignItems: 'center', flexDirection: 'row', gap: 8, width: '100%' },
  actionSubmitGrow: { flex: 1 },
  peerchatScanner: { backgroundColor: '#000000', flex: 1 },
  peerchatScannerOverlay: { alignItems: 'center', flex: 1, justifyContent: 'flex-end', padding: 24 },
  peerchatScanHint: { color: '#ffffff', fontSize: 15, marginBottom: 16, textAlign: 'center' },
  peerchatScannerClose: { alignItems: 'center', backgroundColor: '#ffffff', borderRadius: 10, justifyContent: 'center', minHeight: 44, paddingHorizontal: 28 },
  peerchatScannerCloseText: { color: '#1f2027', fontSize: 15, fontWeight: '700' },
  peerProfileSecondary: { alignItems: 'center', justifyContent: 'center', marginTop: 8, minHeight: 40, paddingHorizontal: 24 },
  peerProfileSecondaryText: { fontSize: 15, fontWeight: '700' },
  actionSubmit: { alignItems: 'center', borderRadius: 9, justifyContent: 'center', minHeight: 42, minWidth: 72, paddingHorizontal: 14 },
  actionSubmitText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.65 },
  error: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  missedTransfer: { alignSelf: 'center', fontSize: 14, fontWeight: '700', lineHeight: 20, marginBottom: 16, marginTop: 8, maxWidth: 340, textAlign: 'center' },
  sectionHeading: { alignItems: 'center', columnGap: 10, flexDirection: 'row', justifyContent: 'space-between', marginTop: 5 },
  requestsButton: { marginLeft: 'auto', paddingVertical: 2 },
  requestsButtonText: { fontSize: 13, fontWeight: '700' },
  directRequest: { borderRadius: 12, gap: 10, padding: 10 },
  directRequestWho: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  directRequestActions: { flexDirection: 'row', gap: 8 },
  // Full width and 44 points tall: a thumb target, and one that cannot be
  // pushed off the edge by a long name.
  requestAction: { alignItems: 'center', borderRadius: 8, flex: 1, justifyContent: 'center', minHeight: 44, paddingHorizontal: 10 },
  requestsList: { maxHeight: 360 },
  requestsListContent: { gap: 8 },
  discoverBody: { gap: 8, padding: 14 },
  discoverQr: { alignItems: 'center', paddingVertical: 6 },
  requestActionText: { fontSize: 13, fontWeight: '800' },
  sectionTitle: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  roomSearchInput: { borderRadius: 21, fontSize: 15, minHeight: 42, paddingHorizontal: 15, paddingVertical: 9 },
  searchHeading: { fontSize: 12, fontWeight: '800', letterSpacing: 0.4, paddingBottom: 4, paddingHorizontal: 16, paddingTop: 14, textTransform: 'uppercase' },
  searchMatch: { fontWeight: '800' },
  searchResultTime: { alignSelf: 'flex-start', fontSize: 11, marginTop: 3 },
  // Rounded rows with no lines between them, as AI Chat lists things.
  roomRow: { alignItems: 'center', borderRadius: 12, flexDirection: 'row', gap: 12, marginHorizontal: 6, minHeight: 68, paddingHorizontal: 10, paddingVertical: 9 },
  roomAvatar: { alignItems: 'center', borderRadius: 22, height: 44, justifyContent: 'center', width: 44 },
  roomAvatarImage: { borderRadius: 22, height: 44, width: 44 },
  roomAvatarText: { fontSize: 14, fontWeight: '900' },
  roomCopy: { flex: 1, gap: 4 },
  roomTitleRow: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  roomTitle: { flexShrink: 1, fontSize: 15, fontWeight: '700' },
  roomPreview: { fontSize: 13 },
  roomMeta: { alignItems: 'flex-end', gap: 5 },
  // Under the time: the unread count, then mute, then pin. Its height is kept
  // when it is empty and the pin comes last, so every row ends the same and
  // pins line up down the list whatever the time or count beside them.
  roomStateRow: { alignItems: 'center', flexDirection: 'row', gap: 5, minHeight: 18 },
  roomTime: { fontSize: 11, lineHeight: ROOM_STATE_ICON_SIZE, minHeight: ROOM_STATE_ICON_SIZE },
  roomPeerCount: { fontSize: 11, fontWeight: '600' },
  unreadBadge: { alignItems: 'center', borderRadius: 10, justifyContent: 'center', minWidth: 20, paddingHorizontal: 6, paddingVertical: 2 },
  unreadBadgeText: { color: '#ffffff', fontSize: 10, fontWeight: '900' },
  emptyState: { alignItems: 'center', gap: 5, justifyContent: 'center', paddingHorizontal: 28, paddingVertical: 36 },
  emptyTitle: { fontSize: 16, fontWeight: '800', textAlign: 'center' },
  emptyHelper: { textAlign: 'center' },
  chatHeader: { alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 2, minHeight: 58, paddingHorizontal: 6, paddingVertical: 6 },
  listBar: { borderBottomWidth: 0 },
  chatHeaderCopy: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 10, minHeight: 44, paddingHorizontal: 6 },
  chatHeaderText: { flex: 1, gap: 2, justifyContent: 'center' },
  roomInfoModalRoot: { flex: 1, justifyContent: 'center', paddingHorizontal: 18 },
  roomInfoBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.56)' },
  roomInfoPanel: { alignSelf: 'center', borderRadius: 16, elevation: 12, maxHeight: '82%', maxWidth: 440, overflow: 'hidden', width: '100%' },
  roomInfoHeader: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', minHeight: 50, paddingHorizontal: 16 },
  roomInfoHeading: { flex: 1, fontSize: 17, fontWeight: '900' },
  roomInfoClose: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
  roomInfo: { gap: 10, padding: 16 },
  roomProvenance: { alignItems: 'stretch', gap: 7 },
  roomInfoTitle: { fontSize: 15, fontWeight: '800' },
  roomInfoIdentity: { alignItems: 'center', gap: 10, paddingVertical: 6 },
  roomInfoAvatar: { borderRadius: 40, height: 80, width: 80 },
  roomInfoAvatarFallback: { alignItems: 'center', justifyContent: 'center' },
  roomInfoAvatarText: { fontSize: 28, fontWeight: '800' },
  roomInfoLink: { fontSize: 12, textDecorationLine: 'underline' },
  roomInfoSave: { alignItems: 'center', alignSelf: 'center', borderRadius: 9, minHeight: 38, justifyContent: 'center', paddingHorizontal: 14 },
  profileModalRoot: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingHorizontal: 24 },
  peerProfileCard: { alignItems: 'center', borderRadius: 18, elevation: 12, maxWidth: 360, padding: 24, width: '100%' },
  peerProfileClose: { alignItems: 'center', height: 36, justifyContent: 'center', position: 'absolute', right: 8, top: 8, width: 36 },
  peerProfileAvatar: { borderRadius: 48, height: 96, width: 96 },
  peerProfileInitials: { fontSize: 27, fontWeight: '900' },
  peerProfileName: { fontSize: 20, fontWeight: '900', marginTop: 13, textAlign: 'center' },
  peerProfileId: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12, marginTop: 3 },
  peerProfileStatus: { fontSize: 12, fontWeight: '700', marginTop: 3 },
  peerProfileBio: { fontSize: 13, lineHeight: 19, marginTop: 10, textAlign: 'center' },
  peerProfileMessage: { alignItems: 'center', borderRadius: 10, justifyContent: 'center', marginTop: 18, minHeight: 42, paddingHorizontal: 28 },
  avatarEditor: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: 8, minHeight: 38 },
  avatarEditorImage: { borderRadius: 18, height: 36, width: 36 },
  memberList: { gap: 6, marginTop: 2 },
  memberRemove: { paddingLeft: 10 },
  memberRow: { alignItems: 'center', borderRadius: 10, flexDirection: 'row', gap: 8, minHeight: 46, paddingHorizontal: 9, paddingVertical: 6 },
  memberAvatar: { borderRadius: 16, height: 32, width: 32 },
  memberAvatarWrap: { height: 32, width: 32 },
  memberAvatarFallback: { alignItems: 'center', borderRadius: 16, height: 32, justifyContent: 'center', width: 32 },
  memberAvatarText: { fontSize: 10, fontWeight: '900' },
  onlineDot: { borderColor: '#ffffff', borderRadius: 5, borderWidth: 2, bottom: -1, height: 10, position: 'absolute', right: -1, width: 10 },
  memberCopy: { flex: 1 },
  memberName: { fontSize: 13, fontWeight: '800' },
  memberMessage: { fontSize: 12, fontWeight: '800' },
  dmStatus: { fontSize: 12, paddingHorizontal: 12, paddingVertical: 8, textAlign: 'center' },
  moderationWarning: { alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  moderationWarningText: { flex: 1, fontSize: 12, lineHeight: 17 },
  moderationWarningClose: { alignItems: 'center', height: 28, justifyContent: 'center', width: 28 },
  chatTitle: { fontSize: 16, fontWeight: '800', maxWidth: '100%' },
  connectionRow: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  connectionDot: { borderRadius: 4, height: 8, width: 8 },
  connectionText: { flexShrink: 1, fontSize: 12, fontWeight: '600', lineHeight: 16 },
  headerAction: { alignItems: 'center', borderRadius: 22, justifyContent: 'center', minHeight: 44, minWidth: 44 },
  searchRow: { alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 8, paddingHorizontal: 10, paddingVertical: 7 },
  searchInput: { borderRadius: 20, borderWidth: 1, flex: 1, fontSize: 15, minHeight: 40, paddingHorizontal: 13, paddingVertical: 8 },
  searchCount: { fontSize: 11, minWidth: 24, textAlign: 'center' },
  messageListContainer: { flex: 1 },
  messageList: { padding: 14, paddingBottom: 8 },
  emptyMessageList: { flexGrow: 1, justifyContent: 'center' },
  dateDivider: { fontSize: 12, fontWeight: '700', marginBottom: 12, marginTop: 4, textAlign: 'center' },
  messageRow: { alignItems: 'flex-start', marginBottom: 12 },
  messageRowSelf: { alignItems: 'flex-end' },
  // Followed by another from the same person: close together, and the bubbles
  // joined along the sender's side, as on the desktop.
  messageRowFollowed: { marginBottom: 2 },
  // The name over a bubble, the size of AI Chat's line over an answer.
  messageSenderRow: { alignItems: 'center', flexDirection: 'row', gap: 5, marginBottom: 4, marginHorizontal: 4, maxWidth: '86%' },
  messageSenderAvatar: { borderRadius: 8, height: 16, width: 16 },
  messageSenderAvatarFallback: { alignItems: 'center', justifyContent: 'center' },
  messageSenderAvatarText: { fontSize: 7, fontWeight: '900' },
  systemMessageRow: { alignItems: 'center' },
  messageBubble: { borderRadius: 15, maxWidth: '86%', paddingHorizontal: 12, paddingVertical: 9 },
  messageBubbleFollowed: { borderBottomLeftRadius: 5 },
  messageBubbleFollowedSelf: { borderBottomRightRadius: 5 },
  // A picture or video on its own: the bubble fits it, with a thin edge.
  messageBubbleMedia: { minWidth: 0, paddingHorizontal: 4, paddingVertical: 4 },
  // What sits above the picture in such a bubble keeps off its edge.
  messageBubbleMediaInset: { marginHorizontal: 6, marginTop: 2 },
  systemMessage: { maxWidth: '92%', paddingVertical: 2 },
  systemMessageText: { fontSize: 12, fontWeight: '600', lineHeight: 17, textAlign: 'center' },
  systemMessageTime: { alignSelf: 'center' },
  quotedReply: { borderLeftWidth: 3, borderRadius: 8, marginBottom: 6, paddingHorizontal: 9, paddingVertical: 5 },
  quotedReplyMedia: { marginHorizontal: 4, marginTop: 2 },
  quotedReplySender: { fontSize: 12, fontWeight: '700' },
  quotedReplyText: { fontSize: 12, lineHeight: 16 },
  // Desktop hangs reactions under the bubble instead of inside it, so a long
  // reaction list never squeezes the message text.
  reactionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4, maxWidth: '86%', paddingHorizontal: 4 },
  reactionRowSelf: { justifyContent: 'flex-end' },
  reactionBubble: { alignItems: 'center', borderRadius: 14, borderWidth: 1, justifyContent: 'center', minHeight: 28, paddingHorizontal: 9 },
  reactionText: { fontSize: 13 },
  senderName: { flexShrink: 1, fontSize: 11, fontWeight: '700' },
  messageText: { fontSize: 15, lineHeight: 21 },
  messageBody: { gap: 6 },
  // Ten lines of text, as the desktop shows about as much. 'scroll' and not
  // 'hidden': it clips the same, and the text is laid out whole first, so
  // the last line shown is not cut short at the side.
  messageCollapsed: { maxHeight: 210, overflow: 'scroll' },
  readMore: { alignSelf: 'flex-start', marginTop: 4, minHeight: 24, justifyContent: 'center' },
  readMoreText: { fontSize: 13, fontWeight: '700', opacity: 0.85, textDecorationLine: 'underline' },
  messageBold: { fontWeight: '800' },
  messageItalic: { fontStyle: 'italic' },
  messageStrike: { textDecorationLine: 'line-through' },
  inlineCode: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 13 },
  codeBlock: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, gap: 4, paddingBottom: 8, paddingHorizontal: 10, paddingTop: 6 },
  codeBlockHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  codeBlockLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase' },
  codeBlockCopy: { alignItems: 'center', flexDirection: 'row', gap: 4, paddingVertical: 2 },
  codeBlockCopyText: { fontSize: 12, fontWeight: '800' },
  codeText: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12.5, lineHeight: 18 },
  attachmentCard: { alignItems: 'center', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 10, minWidth: 190, padding: 8 },
  // Sized from the picture or video itself. See media-fit.mjs.
  inlineMedia: { borderRadius: 12, overflow: 'hidden' },
  // Rounded by the picture itself rather than clipped by its parent: on
  // Android a picture clipped by a rounded parent was never painted.
  inlineMediaFrame: { borderRadius: 12 },
  mediaNotice: { alignItems: 'center', gap: 4, justifyContent: 'center', minHeight: 110, padding: 12 },
  mediaNoticeText: { fontSize: 13, fontWeight: '600' },
  mediaNoticeAction: { marginTop: 8, paddingVertical: 4 },
  mediaNoticeActionText: { fontSize: 13, fontWeight: '700' },
  inlineMediaVideo: { height: '100%', width: '100%' },
  inlineVideoCover: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  inlineVideoPlay: { alignItems: 'center', backgroundColor: 'rgba(0, 0, 0, 0.5)', borderRadius: 22, height: 44, justifyContent: 'center', paddingLeft: 3, width: 44 },
  mediaViewer: { backgroundColor: '#090a0d', flex: 1 },
  mediaViewerHeader: { alignItems: 'center', flexDirection: 'row', minHeight: 52, paddingHorizontal: 12 },
  mediaViewerTitle: { color: '#f2f3f7', flex: 1, fontSize: 14, fontWeight: '700' },
  mediaViewerClose: { alignItems: 'center', height: 40, justifyContent: 'center', width: 40 },
  mediaViewerContent: { flex: 1 },
  mediaViewerNote: { color: '#c9ccd6', fontSize: 13, paddingBottom: 8, paddingHorizontal: 14, textAlign: 'center' },
  fullScreenMedia: { height: '100%', width: '100%' },
  attachmentIcon: { alignItems: 'center', borderRadius: 8, height: 32, justifyContent: 'center', width: 32 },
  attachmentCopy: { flex: 1 },
  attachmentName: { fontSize: 13, fontWeight: '700' },
  attachmentMeta: { fontSize: 12, marginTop: 2 },
  linkPreview: { borderRadius: 12, borderWidth: 1, gap: 3, marginTop: 8, padding: 10 },
  linkPreviewHost: { fontSize: 12, fontWeight: '600' },
  linkPreviewTitle: { fontSize: 14, fontWeight: '700', lineHeight: 19 },
  linkPreviewDescription: { fontSize: 12, lineHeight: 16 },
  linkPreviewWarning: { fontSize: 11, fontWeight: '700' },
  linkWarning: { fontSize: 11, fontWeight: '700', marginTop: 6 },
  preferenceRow: { alignItems: 'center', borderRadius: 12, flexDirection: 'row', gap: 10, padding: 11 },
  settingsSection: { gap: 8, marginTop: 6 },
  aboutBack: { marginRight: 10, padding: 4 },
  aboutLead: { fontSize: 14, lineHeight: 21, marginBottom: 2 },
  aboutVersion: { fontSize: 12, marginTop: 2, textAlign: 'center' },
  settingsSectionTitle: { fontSize: 12, fontWeight: '600', letterSpacing: 0.4, textTransform: 'uppercase' },
  preferenceCopy: { flex: 1 },
  preferenceState: { fontSize: 12, fontWeight: '900' },
  actionSectionTitle: { fontSize: 13, fontWeight: '900', marginTop: 2 },
  // No alignSelf: the row already aligns left for a peer and right for you, and
  // pinning the time to the right put a peer's timestamp across the screen from
  // the message it belonged to.
  messageTime: { fontSize: 11, marginHorizontal: 4, marginTop: 4 },
  inlineError: { fontSize: 12, paddingHorizontal: 14, paddingVertical: 5, textAlign: 'center' },
  chatNote: { fontSize: 12, lineHeight: 17, paddingHorizontal: 14, paddingVertical: 5, textAlign: 'center' },
  reactionPickerButton: { alignItems: 'center', borderRadius: 18, height: 36, justifyContent: 'center', width: 36 },
  reactionPickerEmoji: { fontSize: 22 },
  emojiPanel: { borderTopWidth: 1, gap: 7, maxHeight: 300, paddingHorizontal: 10, paddingVertical: 8 },
  emojiSectionLabel: { fontSize: 11, fontWeight: '800', marginBottom: 2, textTransform: 'uppercase' },
  emojiQuickRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-around' },
  emojiSearch: { borderRadius: 10, fontSize: 14, minHeight: 38, paddingHorizontal: 12, paddingVertical: 7 },
  emojiGridList: { flexGrow: 0, height: 150 },
  emojiGrid: { paddingBottom: 8 },
  emojiGridButton: { alignItems: 'center', flex: 1, height: 42, justifyContent: 'center' },
  emojiEmpty: { flex: 1, fontSize: 13, paddingVertical: 24, textAlign: 'center' },
  replyComposer: { alignItems: 'center', borderTopWidth: 1, flexDirection: 'row', gap: 10, paddingLeft: 14, paddingRight: 8, paddingVertical: 6 },
  replyComposerCopy: { borderLeftWidth: 3, flex: 1, gap: 1, paddingLeft: 9 },
  replyComposerTitle: { fontSize: 13, fontWeight: '700' },
  replyComposerText: { fontSize: 13 },
  mentionSuggestions: { borderTopWidth: 1, paddingVertical: 6 },
  mentionSuggestionRow: { flexDirection: 'row', gap: 7, paddingHorizontal: 10 },
  mentionSuggestion: { borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6 },
  mentionSuggestionText: { fontSize: 12, fontWeight: '800' },
  cancelReply: { alignItems: 'center', borderRadius: 16, height: 32, justifyContent: 'center', width: 32 },
  // The buttons stay level with the middle of the box as it grows.
  composer: { alignItems: 'center', borderTopWidth: 1, flexDirection: 'row', gap: 8, padding: 10 },
  composerButton: { alignItems: 'center', borderRadius: 21, borderWidth: 1, height: 42, justifyContent: 'center', width: 42 },
  composerInput: { borderRadius: 18, borderWidth: 1, flex: 1, fontSize: 15, maxHeight: 132, minHeight: 42, paddingHorizontal: 13, paddingVertical: 9 },
  sendButton: { alignItems: 'center', borderRadius: 21, height: 42, justifyContent: 'center', width: 42 },
  actionSheetRoot: { flex: 1, justifyContent: 'flex-end' },
  actionSheetBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  actionSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 18, paddingHorizontal: 18, paddingTop: 16 },
  actionSheetTitle: { flexShrink: 1, fontSize: 16, fontWeight: '800' },
  actionSheetHeader: { alignItems: 'center', flexDirection: 'row', gap: 8, marginBottom: 10 },
  reactorList: { flexGrow: 0, maxHeight: 320 },
  reactorRow: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 44 },
  reactorAvatar: { borderRadius: 16, height: 32, width: 32 },
  reactorAvatarText: { fontSize: 12, fontWeight: '900' },
  reactorName: { flexShrink: 1, fontSize: 15, fontWeight: '600' },
  reactorMore: { fontSize: 13, paddingVertical: 10 },
  actionSheetBack: { alignItems: 'center', height: 32, justifyContent: 'center', width: 32 },
  pickerSheet: { flexShrink: 1 },
  actionSheetPreview: { fontSize: 13, lineHeight: 18, marginTop: 4 },
  actionSheetReactionRow: { alignItems: 'center', borderRadius: 20, flexDirection: 'row', justifyContent: 'space-around', marginTop: 12, paddingHorizontal: 6, paddingVertical: 3 },
  actionSheetDivider: { height: StyleSheet.hairlineWidth, marginVertical: 12 },
  actionSheetDetails: { fontSize: 14, lineHeight: 20, minHeight: 48, paddingVertical: 8 },
  actionSheetAction: { justifyContent: 'center', minHeight: 48, paddingHorizontal: 4 },
  actionSheetActionText: { fontSize: 16, fontWeight: '600' },
  forwardedLabel: { fontSize: 12, fontStyle: 'italic', marginBottom: 2 },
  messageBubblePicked: { borderWidth: 2 },
  selectBarButton: { alignItems: 'center', borderRadius: 20, justifyContent: 'center', minHeight: 42, paddingHorizontal: 16 },
  selectBarButtonText: { fontSize: 15, fontWeight: '700' },
  selectBarCount: { flex: 1, fontSize: 14, textAlign: 'center' },
  discoverSearchRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  discoverSearchInput: { flex: 1 },
  discoverScanButton: { alignItems: 'center', borderRadius: 12, height: 44, justifyContent: 'center', width: 44 },
  discoverInviteRow: { alignItems: 'center', borderRadius: 12, flexDirection: 'row', gap: 10, minHeight: 44, paddingHorizontal: 14 },
  discoverInviteText: { fontSize: 14, fontWeight: '800' }
})
