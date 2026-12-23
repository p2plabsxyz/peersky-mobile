import {
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createHash } from 'node:crypto'
import b4a from 'b4a'
import HyperDHTmDNS from '@p2plabs/hyperdht-mdns'

import { CHAT_SEAL, canSealChats, readSealedJson, sealJson } from '../hyper/sealed-file.mjs'
import {
  createLogKey,
  legacyRoomLogName,
  listStoredRoomLogs,
  moveLegacyRoomLog,
  normalizeLogKey,
  removeStoredLog,
  roomLogName,
  sealedEntryEncoding
} from './room-log.mjs'

import {
  decodeMessagePayload,
  encodeMessagePayload,
  extractFirstHttpUrl,
  resolveLinkPreview,
  sanitizePreview
} from './link-preview.mjs'
import {
  checkPeerChatContent,
  createPeerChatModerator,
  DEFAULT_PEERCHAT_MODERATION,
  normalizePeerChatModeration
} from './moderation.mjs'
import {
  earliestPeerChatRoomCreatedAt,
  createPeerChatMessageId,
  decryptPeerChatMessage,
  derivePeerChatTopic,
  encryptPeerChatMessage,
  getPeerChatMessageByteLength,
  getSharedPeerChatRooms,
  MAX_PEERCHAT_AVATAR_LENGTH,
  MAX_PEERCHAT_FRAME_BYTES,
  MAX_PEERCHAT_MESSAGE_BYTES,
  normalizePeerChatAvatar,
  normalizePeerChatAttachment,
  normalizePeerChatBio,
  normalizePeerChatLink,
  normalizePeerChatMessage,
  normalizePeerChatPeerId,
  normalizePeerChatProfileName,
  normalizePeerChatReaction,
  normalizePeerChatReply,
  normalizePeerChatRoomKey,
  normalizePeerChatRoomName,
  normalizePeerChatTimestamp,
  peerChatTopicHex
} from './protocol.mjs'
import { RPC_APP_PEERCHAT_CHANGED } from '../rpc/commands.mjs'
import { notifyApp } from '../rpc/notify.mjs'
import { attachPeerChatTransport, holdPeerChatTransport } from './transport.mjs'
import { createPeerPresence } from './presence.mjs'
import {
  checkSignedRemovals,
  nextRemovalsVersion,
  normalizeSignedRemovals,
  pickSigningKeyPair,
  signRemovals
} from './removal-signature.mjs'
import {
  currentKeyGift,
  earlierKeyChain,
  hourOf,
  makeRotatingRoomKey,
  messageKeyAt,
  newKeyChain,
  normalizeKeyChain,
  roomRotates,
  takeKeyGift
} from './key-chain.mjs'
import {
  readSignedMessage,
  readSignedReaction,
  signMessage,
  signReaction
} from './message-signature.mjs'
import { collapsePeerChatMembers } from './members.mjs'
import { nameNotice } from './notice-names.mjs'
import { mentionsPerson, personName } from './mentions.mjs'
import {
  LINK_READ_TYPE,
  MAX_READ_FRAMES_PER_WINDOW,
  READ_SEND_DELAY_MS,
  laterRead,
  newestIn,
  readFrames,
  readTime,
  takeReadFrame
} from './read-sync.mjs'
import { chatWithPerson, mergedDirectChats } from './person-chat.mjs'
import {
  acceptsPeerChatCreatorKey,
  addPeerChatRoomBan,
  isPeerChatPeerBanned,
  isPeerChatRoomCreator,
  normalizePeerChatCreatorKey,
  normalizePeerChatRoomBans,
  PINNED_PEERCHAT_CREATOR_KEYS,
  removePeerChatRoomBan,
  resolvePeerChatCreatorKey
} from './room-moderation.mjs'
import { PRE_JOINED_PEERCHAT_ROOM_KEY, PRE_JOINED_PEERCHAT_ROOM_NAME } from './rooms.mjs'
import {
  checkProfileProof,
  createLink,
  displayName,
  linkId,
  makeProfileProof,
  makeTransfer,
  mergeLabels,
  nextLabel,
  takesLowerLabel,
  normalizeLabel,
  normalizeDeviceKey,
  normalizeLink,
  normalizeMemberName,
  normalizeSharedRooms,
  normalizeTransfer,
  devicesTopic,
  devicesProof,
  checkDevicesProof,
  checkDmTicket,
  dmTicket
} from './device-link.mjs'
import { checkPersonProof, makePersonProof, personKey } from './person-proof.mjs'
import { checkRoomProof, roomProof } from './room-proof.mjs'
import {
  checkCreatorProof,
  checkMove,
  knownBefore,
  makeCreatorRoomKey,
  normalizeKnownKeys,
  normalizeMove,
  noteKnownKey,
  signMove
} from './room-move.mjs'
import {
  avatarHash,
  checkRoomDetails,
  nextDetailsVersion,
  normalizeRoomDetails,
  signRoomDetails
} from './room-details.mjs'
import { attachmentLabel } from './attachment-label.mjs'
import {
  MAX_PEERCHAT_SEARCH_CACHE_CHARACTERS,
  MAX_PEERCHAT_SEARCH_RESULTS,
  MAX_PEERCHAT_SEARCHED_CHARACTERS,
  MAX_PEERCHAT_SEARCHED_ENTRIES,
  normalizePeerChatSearchQuery,
  peerChatSearchSnippet
} from './search.mjs'

const MAX_ROOMS = 50
const MAX_BLOCKED_PEERS = 500
const MAX_LEFT_ROOMS = 1000
// A person's own devices. Links are made for a few, so this is generous.
const MAX_SIBLINGS = 16
// Pages waiting for your chat with yourself to be accepted on another device.
const MAX_OWN_DEVICE_OUTBOX = 20
// Desktop keys its member list by peer id. Packed by size rather than by
// count: one frame carrying everyone's data-url picture passes the frame cap
// once roughly nine of them have one, and an oversized line is dropped whole.
const MEMBERS_LIST_MAX_BYTES = 192 * 1024
const PEERCHAT_NOTIFY_DEBOUNCE_MS = 40
const MAX_RETURNED_MESSAGES = 200
const MAX_RETURNED_ENTRIES = 1000
const MAX_SYNC_MESSAGES = 200
// Per room, enough for every entry a room is ever read back to and a busy
// session on top. One set for every room, cut at 10,000, forgot one room's ids
// to make space for another's, and the next history sync stored those
// messages again.
const MAX_SEEN_MESSAGE_IDS_PER_ROOM = MAX_RETURNED_ENTRIES + 500
const MAX_FRAME_LENGTH = MAX_PEERCHAT_FRAME_BYTES
export const MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM = 5000
// A chat asks for more than it shows when it opens only to reach a message a
// reply quotes or a search found, and never for more than a room keeps.
const MAX_HISTORY_MESSAGES = MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM
const ENTRIES_PER_RETURNED_MESSAGE = MAX_RETURNED_ENTRIES / MAX_RETURNED_MESSAGES
export const MAX_PEERCHAT_ROOM_STORAGE_BYTES = 16 * 1024 * 1024
export const MAX_PEERCHAT_TOTAL_STORAGE_BYTES = 128 * 1024 * 1024
const LIVE_RATE_WINDOW_MS = 60_000
const MAX_LIVE_MESSAGES_PER_WINDOW = 120
const MAX_CONTROL_MESSAGES_PER_WINDOW = 60
// Messages others pass on arrive on one connection from many people, so they
// have their own, bigger budget there, and each person's own limit applies to
// them whichever way they came. See passOn.
const MAX_PASSED_MESSAGES_PER_WINDOW = 1200
// Passing on is for what is being said now. Anything older comes in history,
// which starts at the right time for each person.
const MAX_PASSED_MESSAGE_AGE_MS = 10 * 60 * 1000
// Ids first: a newer build hears only the id of each new message from most of
// its connections, and asks one of them for the message itself. See passOn.
const HAVE_BATCH_MS = 50
const MAX_IDS_PER_FRAME = 256
const MAX_HAVE_IDS_PER_WINDOW = 6000
const MAX_WANT_IDS_PER_WINDOW = 6000
// How long an asked-for message has to arrive before the next neighbour that
// has it is asked, and how long to keep trying at all.
const WANT_RETRY_MS = 3000
const WANT_GIVE_UP_MS = 30_000
const MAX_WANTED = 4096
// Of those, how many one connection and one room may have waiting. One
// connection in P2P Republic could fill the whole list with made-up ids, and a
// real one from another room was then never asked for.
const MAX_WANTED_PER_CONNECTION = 512
const MAX_WANTED_PER_ROOM = 2048
const MAX_REMEMBERED_PASSES = 4096
const MAX_IDS_HEARD_PER_PEER = 2048
const MAX_AUTHOR_RATES = 4096
const MAX_PROVEN_KEYS = 4096
const MAX_TOPIC_FRAMES_PER_WINDOW = 120
// Its own budget, so a burst of room traffic on connecting cannot crowd out
// the one frame that says whether someone is away.
const MAX_PRESENCE_FRAMES_PER_WINDOW = 30
const MAX_INITIAL_SYNC_MESSAGES_PER_CONNECTION = 500
const MAX_PENDING_MESSAGES_PER_CONNECTION = 256
// A room keeps everyone who has been in it, with no limit, as on desktop: a
// phone that kept 99 had someone who came later as plain text in "@name" and
// missing from the room's people. What travels and what is kept from others
// stays bounded instead: each connection is sent the newest 100, as desktop
// sends, and pictures from someone else's list are kept for up to 100 people
// a room, so a big room does not fill the phone with everyone's picture.
const MAX_SHARED_MEMBERS = 100
const MAX_LISTED_PICTURES = 100
// The people named for each emoji on a message. The count stays whole.
const MAX_LISTED_REACTORS = 100
// Rooms have no member limit, but the list of names a phone keeps for one
// does. Another member's list is only their word, and without this a peer
// could send made-up people until the phone's storage was full. A peer shares
// at most MAX_SHARED_MEMBERS, so that is all one list may add.
const MAX_STORED_MEMBERS = 10000
const MAX_PENDING_DIRECT_MESSAGES = 50
// Direct chats one person opens here without a request, on all their devices
// together. Each pair of devices makes at most one, so a person has a few;
// past this somebody is filling the list of rooms, and the rest wait as
// requests. PeerChat on the desktop keeps the same.
const MAX_CHATS_PER_PERSON = 8
const PERSIST_DELAY_MS = 500
// A write waits at least this many times as long as the last one took, so
// writing takes no more than a twentieth of the time, and never longer than
// PERSIST_MAX_DELAY_MS.
const PERSIST_COST_SHARE = 20
const PERSIST_MAX_DELAY_MS = 10_000
const PING_INTERVAL_MS = 25_000
const PEER_LIVENESS_TIMEOUT_MS = 60_000
const MAX_ANNOUNCED_TOPICS = 512
// Rooms that moved to a new key when somebody was removed. See room-move.mjs.
// Kept for their history and for whoever missed the move, outside MAX_ROOMS.
const MAX_MOVED_ROOMS = 100
const MAX_MOVES = 32
const MAX_MOVE_FUTURE_MS = 5 * 60_000
// A line of rooms, each moved to the next, is followed at most this many moves
// in any hour, unless this phone made them. The rest are taken once the hour
// allows: they come again with the line on the next connection.
const MAX_MOVES_PER_HOUR = 10
const MOVE_HOUR_MS = 60 * 60_000
// A room that moved stays joined this long after its move, for whoever was
// away then. After that it is left, with its record and history kept.
const MOVED_ROOM_KEPT_MS = 14 * 24 * 60 * 60_000
const MOVED_ROOM_CHECK_MS = 60 * 60_000
// A direct chat this person left stays joined this long, out of sight and
// taking nothing, so the other person's devices that come online later hear
// that they left. Without it the other side went on writing into a chat
// nobody read.
const FAREWELL_KEPT_MS = 14 * 24 * 60 * 60_000
const MAX_FAREWELLS = 100

// A room's key never goes over the wire. Frames name a room by its topic,
// which only means something to someone who already holds the key. The two
// exceptions hand a key over on purpose: a direct-message invite, sent to the
// one person it is with, and the rooms one person's devices pass between
// themselves. PeerChat on the desktop does the same in writeToConnection.
const KEY_HANDOFF_TYPES = new Set(['dm-invite', 'link-rooms'])

function wireTopic (roomKey) {
  return peerChatTopicHex(derivePeerChatTopic(roomKey))
}

function toWire (frame) {
  if (!frame || typeof frame !== 'object' || KEY_HANDOFF_TYPES.has(frame.type)) return frame
  const out = { ...frame }
  if ('roomKey' in out) {
    const roomKey = normalizePeerChatRoomKey(out.roomKey)
    if (roomKey) out.room = wireTopic(roomKey)
    delete out.roomKey
  }
  if (out.type === 'profile' && Array.isArray(out.rooms)) {
    out.rooms = out.rooms.map(normalizePeerChatRoomKey).filter(Boolean).map(wireTopic)
  }
  return out
}

// The other way: a room a peer names by topic is one of ours or nothing, and a
// key it names outright is ignored outside the two handoffs.
function fromWire (frame, discoveryKeys) {
  if (!frame || typeof frame !== 'object') return null
  if (KEY_HANDOFF_TYPES.has(frame.type) || frame.type === 'topics') return frame
  delete frame.roomKey
  if ('room' in frame) {
    const roomKey = typeof frame.room === 'string' ? discoveryKeys.get(frame.room.toLowerCase()) : ''
    if (!roomKey) return null
    frame.roomKey = roomKey
    delete frame.room
  }
  if (frame.type === 'profile' && Array.isArray(frame.rooms)) {
    frame.rooms = frame.rooms
      .map((topic) => (typeof topic === 'string' ? discoveryKeys.get(topic.toLowerCase()) : ''))
      .filter(Boolean)
  }
  return frame
}

// When a chat offered to this device began, by the other side's word: a time
// in the past, or nothing. It only sets how far back the chat's own history
// comes, which anyone in it can send anyway.
function offeredSince (value) {
  return Number.isSafeInteger(value) && value > 0 && value <= Date.now() ? value : 0
}

// The one full key behind a short id among connected peers, or '' when there
// is none or more than one. A short id is 32 bits, so a key can be ground to
// match someone's. Where two keys share one, neither gets anything meant for
// that person. The desktop has the same in routing.js.
function soleKeyFor (peers, shortId) {
  const wanted = normalizePeerChatPeerId(shortId)
  if (!wanted) return ''
  const keys = new Set()
  for (const peer of peers) {
    if (peer.connection?.destroyed || peer.id !== wanted || !peer.key) continue
    keys.add(peer.key)
  }
  return keys.size === 1 ? [...keys][0] : ''
}

export class PeerChatService {
  constructor ({ sdk, storagePath, incomingPath = '', identityGate = HyperDHTmDNS.identityGate }) {
    this.sdk = sdk
    // How a device on the local network proves who it is. See handleConnection.
    this.identityGate = typeof identityGate === 'function' ? identityGate : null
    this.signingKeysLoading = Promise.resolve()
    this.storagePath = storagePath
    this.stateFilePath = `${storagePath}/peerchat-mobile.json`
    // Where a restore leaves PeerChat from another of this person's devices.
    this.incomingPath = incomingPath
    this.localKey = sdk.publicKey ? b4a.toString(sdk.publicKey, 'hex').toLowerCase() : ''
    this.localId = sdk.publicKey
      ? b4a.toString(sdk.publicKey, 'hex').slice(0, 8).toLowerCase()
      : 'mobile'
    // at: when the name, bio or picture last changed. This person's other
    // devices take the newest.
    this.profile = { username: '', bio: '', avatar: null, linkPreview: true, at: 0 }
    // This device's fixed label after the name, and the link this person's
    // devices share. See device-link.mjs. deviceLabels: the labels the
    // person's other devices were seen with, so a new one is given a free one.
    this.device = { label: '' }
    this.deviceLabels = []
    this.link = null
    // A transfer from another of this person's devices brought no name, or
    // could not be taken. Kept until a name is set. See takeIncomingTransfer.
    this.missedTransfer = false
    // The topic this person's devices meet under, joined while there is a
    // link. See devicesTopic in device-link.mjs.
    this.devicesTopicHex = ''
    // Peers whose profile carried a proof made with the link: this person's
    // other devices. Kept, so their messages are still this person's after a
    // restart, before they have been seen again.
    this.siblings = new Set()
    // Pages sent to your other devices before your chat with yourself was
    // accepted there, by room. They go once it is. Kept in memory only.
    this.ownDeviceOutbox = []
    // Rooms this phone left or was removed from, by when. Another of the
    // person's devices offering one back is ignored until it is joined again
    // here, so leaving a room on one device sticks.
    this.leftRooms = new Map()
    // Rooms this phone was removed from and then left: who made each one and
    // the removal list, so joining again finds it still removed. The creator
    // only sends the list on a new connection, and until then a rejoined room
    // looked open and whatever was sent in it reached nobody.
    this.removedRooms = new Map()
    // Direct chats this person left, by room: the leave that went out, sent
    // again to each of the other person's devices that comes online within
    // FAREWELL_KEPT_MS. See keepFarewell.
    this.farewells = new Map()
    this.rooms = new Map()
    this.pendingDirectMessages = new Map()
    // Blocking someone hides everything they send, in every room, and stops
    // their direct messages and requests. It all stays on disk, so unblocking
    // brings it back.
    this.blockedPeers = new Map()
    this.moderator = createPeerChatModerator()
    this.feeds = new Map()
    this.feedListeners = new Map()
    this.feedReopens = new Map()
    this.pendingJoins = new Map()
    this.roomStorageBytes = new Map()
    this.totalStoredBytes = 0
    // Per room log, the first entry it still has. See makeRoomSpace.
    this.feedStarts = new WeakMap()
    this.joinedRooms = new Set()
    this.discoveryKeys = new Map()
    this.peers = new Map()
    this.pendingPeers = new Map()
    this.presence = createPeerPresence()
    // The pair behind localKey, for signing what this phone writes and the
    // removal lists of rooms made here. Null until read from the store, and for
    // good when the store does not hold the key this phone connects with.
    this.signingKeys = null
    // How much each person has said lately, wherever it came from.
    this.authorRates = new Map()
    // Messages this phone passed on lately, by id, for anyone who asks for one,
    // and the ones it asked for, with who else has them. See passOn.
    this.recentPasses = new Map()
    this.wantedIds = new Map()
    // How many of those each room has waiting. Each connection keeps its own
    // count, as peer.wanting.
    this.wantedPerRoom = new Map()
    this.wantTimer = null
    // Chats read here or on another of this person's devices since their
    // devices were last told, each with the connection it came from, which
    // is not told again. See readChanged.
    this.readsDue = new Map()
    this.readsTimer = null
    // The whole key behind each short id, as connections proved them, so a
    // key ground to match somebody's id cannot sign as them.
    this.provenKeys = new Map()
    this.presenceTimer = null
    // Away: the app in the background here. Each person in a room with us
    // hears it, and we hear theirs. A desktop is away when its screen is
    // locked, it is asleep or idle, or another app is in front for a while.
    this.idle = false
    this.idlePeerIds = new Set()
    // Message ids per room, read from the newest entries when a room opens and
    // from further back once something from a peer's history needs it.
    this.seenIds = new Map()
    this.seenFrom = new Map()
    this.olderIdLoads = new Map()
    // Who wrote each of those messages, so a reaction can tell whether it is
    // to one of yours. See reactionShows.
    this.messageAuthors = new Map()
    // Each feed's messages as text, opened once for the chat list's search.
    // See searchMessages.
    this.searchTexts = new Map()
    this.searchTextCharacters = 0
    this.searchQueue = Promise.resolve()
    // Each open room's people's pictures as last read, with their tag. See
    // getSnapshot.
    this.pictureSets = new Map()
    // The open room's entries as last read, by feed, and each message entry
    // as opened. See readMessages and entryToMessage.
    this.readEntries = new Map()
    this.openedEntries = new WeakMap()
    // Rooms dropped when the move that made them turned out not to be the
    // creator's, and the room each one came from, so a screen still on one
    // goes back there. See undoMove.
    this.undoneMoves = new Map()
    this.movedRoomTimer = null
    this.activeRoomKey = null
    // What each room's log entries are locked with (room-log.mjs), kept in
    // this PeerChat's file. saved: the file on disk has it, which it must
    // before anything is locked with it.
    this.logKey = ''
    this.logKeySaved = false
    // Rooms whose log is moving from its old name, by room. See openRoomLog.
    this.legacyLogMoves = new Map()
    // What changed is told by version, and a screen holding one gets nothing
    // back for it. A PeerChat made again, after a clear or for a new network,
    // starts past any version the last one gave out.
    this.version = Date.now()
    this.persistTimer = null
    // How long the last write of the chat file took. See schedulePersist.
    this.persistCostMs = 0
    this.notifyTimer = null
    this.started = false
    this.closed = false
    this.onConnection = this.handleConnection.bind(this)
  }

  async start () {
    if (this.started) return this
    this.started = true
    this.loadState()
    this.takeIncomingTransfer()
    // Chats with one person, split by an earlier PeerChat, show as one.
    this.learnStoredChatPersons()
    this.mergeDirectChats()
    // A file from before the chat key, or one a restore left plain, is locked
    // now rather than at the next change.
    if (!this.logKeySaved && existsSync(this.stateFilePath)) this.persistNow()
    // Where this person's other devices are found, with or without a room.
    this.joinDevicesTopic()
    this.signingKeysLoading = this.loadSigningKeys().catch(() => {})

    // Nothing listens for the swarm's topic changes. Anyone can announce a
    // topic, so being found under one opens nothing, and our proofs already go
    // out when a connection opens, when we join a room, when a peer opens one
    // with us, and on every ping. The LAN swarm reports a change on every mDNS
    // sighting, and answering each with a frame of proofs ran through the other
    // side's control budget, which then dropped the proof for a new room.
    this.sdk.swarm.on('connection', this.onConnection)

    // Every room at once, and none waiting on the network. A flush waits for
    // the DHT to take the announcement, about six seconds a room with the
    // internet down, and every PeerChat call waited for all of them, one room
    // after another, so PeerChat sat loading after a restart.
    await Promise.all([...this.rooms.keys()].map((roomKey) => (
      this.rejoinRoom(roomKey).catch((error) => {
        console.warn(`[peerchat] Unable to rejoin ${roomKey.slice(0, 8)}: ${error.message}`)
      })
    )))
    this.joinFarewells()
    this.acceptRequestsFromChattedPersons()
    this.sdk.swarm.flush().catch(() => {})
    this.movedRoomTimer = setInterval(() => {
      this.leaveOldMovedRooms()
      this.endOldFarewells()
    }, MOVED_ROOM_CHECK_MS)
    this.movedRoomTimer.unref?.()

    return this
  }

  // A room as PeerChat starts. A room that moved is joined only for 14 days
  // after its move, and after that only its history is opened, for the room it
  // went to. A room a line of moves only passed through was never joined, and
  // has nothing to open.
  rejoinRoom (roomKey) {
    const room = this.rooms.get(roomKey)
    if (room?.passedThrough) return Promise.resolve()
    if (this.movedLongAgo(room)) return this.openRoomFeed(roomKey)
    return this.joinRoomNetwork(roomKey, { flush: false })
  }

  getProfile () {
    return {
      id: this.localId,
      // The whole key, for this person's own link and QR code.
      key: this.localKey,
      username: this.profile.username || '',
      bio: this.profile.bio || '',
      avatar: this.profile.avatar || null,
      linkPreview: this.profile.linkPreview !== false,
      device: this.device.label || '',
      displayName: this.myName()
    }
  }

  // The name everyone sees: the profile name and this device's label.
  myName () {
    return displayName(this.profile.username, this.device.label)
  }

  hasRoom (roomKey) {
    return this.rooms.has(this.roomKeyFor(roomKey))
  }

  setProfile ({ username, bio, avatar, linkPreview }) {
    const normalized = normalizePeerChatProfileName(username)
    if (!normalized) {
      throw new Error('Name may only contain letters, numbers, and spaces (max 50 characters).')
    }
    const isRename = normalized.toLowerCase() !== (this.profile.username || '').toLowerCase()
    if (isRename && this.isUsernameTaken(normalized)) {
      throw new Error('Username is already taken. Please choose a different one.')
    }

    const normalizedAvatar = avatar === undefined
      ? this.profile.avatar
      : normalizePeerChatAvatar(avatar)
    if (avatar != null && avatar !== '' && !normalizedAvatar) {
      throw new Error('Choose a supported PeerChat profile image under 192 KB.')
    }
    const next = {
      username: normalized,
      bio: bio === undefined ? this.profile.bio : normalizePeerChatBio(bio),
      avatar: normalizedAvatar,
      linkPreview: linkPreview === undefined ? this.profile.linkPreview !== false : linkPreview !== false
    }
    const changed = next.username !== this.profile.username ||
      (next.bio || '') !== (this.profile.bio || '') ||
      (next.avatar || null) !== (this.profile.avatar || null)
    this.profile = { ...next, at: changed ? Date.now() : this.profile.at || 0 }
    this.schedulePersist()
    this.bumpVersion()

    for (const peer of this.peers.values()) this.sendProfile(peer)
    return this.getProfile()
  }

  async completeOnboarding ({ username, bio, avatar, linkPreview } = {}) {
    if (this.profile.username) throw new Error('PeerChat profile is already set.')
    const normalizedUsername = normalizePeerChatProfileName(username)
    if (!normalizedUsername) {
      throw new Error('Name may only contain letters, numbers, and spaces (max 50 characters).')
    }

    try {
      await this.joinRoomWithoutProfile(PRE_JOINED_PEERCHAT_ROOM_KEY)
    } catch {}

    if (this.isUsernameTaken(normalizedUsername)) {
      throw new Error('Username is already taken. Please choose a different one.')
    }

    const profile = this.setProfile({ username: normalizedUsername, bio, avatar, linkPreview })
    const welcomeRoom = this.rooms.get(PRE_JOINED_PEERCHAT_ROOM_KEY)
    if (welcomeRoom) welcomeRoom.lastMessage = null
    this.schedulePersist()
    this.announceJoins()

    return { profile, rooms: this.listRooms() }
  }

  async createRoom ({ name, username, bio, link, avatar, moderation }) {
    this.ensureProfile(username)
    if (this.activeRoomCount() >= MAX_ROOMS) throw new Error(`PeerChat supports up to ${MAX_ROOMS} rooms.`)

    // Marked, with a chain, so its keys rotate (key-chain.mjs), and made from
    // this phone's key, so anyone in the room can check who made it
    // (room-move.mjs).
    const { roomKey, creatorProof } = this.localKey
      ? makeCreatorRoomKey(this.localKey)
      : { roomKey: makeRotatingRoomKey(), creatorProof: '' }
    const now = Date.now()
    const normalizedLink = normalizePeerChatLink(link)
    const normalizedAvatar = normalizePeerChatAvatar(avatar)
    if (typeof link === 'string' && link.trim() && !normalizedLink) {
      throw new Error('Room link must be a valid HTTP or HTTPS URL.')
    }
    if (avatar != null && avatar !== '' && !normalizedAvatar) {
      throw new Error('Choose a supported PeerChat room image under 192 KB.')
    }
    const room = {
      roomKey,
      name: normalizePeerChatRoomName(name),
      bio: normalizePeerChatBio(bio),
      link: normalizedLink,
      avatar: normalizedAvatar,
      isHost: true,
      createdAt: now,
      joinedAt: now,
      chain: newKeyChain(now),
      createdBy: this.localId,
      // The whole key, because the eight characters above are a label and a
      // removal has to be checked against something that cannot be ground out.
      creatorKey: this.localKey,
      ...(creatorProof && { creatorProof }),
      createdByName: this.myName(),
      moderation: normalizePeerChatModeration(moderation),
      bans: [],
      lastMessage: null,
      unreadCount: 0,
      unreadMentions: 0,
      lastReadTs: Date.now()
    }
    this.rooms.set(roomKey, room)
    try {
      await this.joinRoomNetwork(roomKey)
    } catch (error) {
      this.rooms.delete(roomKey)
      throw error
    }
    this.offerRoomToSiblings(roomKey)
    // Signed from the start, so whoever joins takes them from anyone.
    this.signDetails(roomKey)
    this.schedulePersist()
    this.bumpVersion()

    return this.publicRoom(room)
  }

  // creatorKey and creatorProof come from an invite that says who made the
  // room. See app/peerchat/peerchat-invite.mjs.
  async joinRoom ({ roomKey, username, creatorKey, creatorProof }) {
    this.ensureProfile(username)
    return this.joinRoomWithoutProfile(roomKey, { creatorKey, creatorProof })
  }

  async joinRoomWithoutProfile (roomKey, invite = {}) {
    // The room the invite names, before any move it made here: its creator
    // and proof are for that key.
    const invited = normalizePeerChatRoomKey(roomKey)
    const creator = inviteCreatorFor(invited, invite)
    if (creator && this.rooms.has(invited)) this.takeInviteCreator(invited, creator)
    const normalized = this.roomKeyFor(roomKey)
    if (!normalized) throw new Error('Enter a valid 64-character PeerChat room key.')

    let room = this.rooms.get(normalized)
    const isNewRoom = !room
    if (!room) {
      if (this.activeRoomCount() >= MAX_ROOMS) throw new Error(`PeerChat supports up to ${MAX_ROOMS} rooms.`)
      room = {
        roomKey: normalized,
        name: normalized === PRE_JOINED_PEERCHAT_ROOM_KEY ? PRE_JOINED_PEERCHAT_ROOM_NAME : `${normalized.slice(0, 8)}...`,
        bio: '',
        link: '',
        avatar: null,
        isHost: false,
        createdAt: Date.now(),
        joinedAt: Date.now(),
        moderation: { ...DEFAULT_PEERCHAT_MODERATION },
        lastMessage: null,
        unreadCount: 0,
        unreadMentions: 0,
        lastReadTs: Date.now()
      }
      // Removed here before and left since: still removed, until the creator
      // says otherwise.
      const removal = this.removedRooms.get(normalized)
      if (removal) {
        room.creatorKey = removal.creatorKey
        room.createdByName = removal.createdByName
        room.bans = removal.bans
      }
      this.rooms.set(normalized, room)
      // Who made it, from the invite, so this phone knows from the start and
      // does not take the first member to claim it.
      if (creator && normalized === invited) this.takeInviteCreator(normalized, creator)
    }

    try {
      await this.joinRoomNetwork(normalized)
    } catch (error) {
      if (isNewRoom) this.rooms.delete(normalized)
      throw error
    }
    this.leftRooms.delete(normalized)
    this.farewells.delete(normalized)
    this.offerRoomToSiblings(normalized)
    this.schedulePersist()
    this.bumpVersion()
    this.announceRoom(normalized)

    return this.publicRoom(room)
  }

  // Without each room's people, which only the open room shows: in a big
  // room they ran to thousands, with their pictures, in every list the chat
  // list and the notifier asked for. withMembers names one room to keep them
  // for, as finding someone in P2P Republic does.
  listRooms ({ withMembers = '' } = {}) {
    return [...this.rooms.values()]
      // A chat shown in another is listed there. See mergeDirectChats.
      .filter((room) => !room.movedTo && !room.mergedInto)
      .map((room) => this.publicRoom(room, { members: room.roomKey === withMembers }))
      .sort((left, right) => {
        if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1
        const leftTime = left.lastMessage?.timestamp || left.createdAt
        const rightTime = right.lastMessage?.timestamp || right.createdAt
        return rightTime - leftTime
      })
  }

  // What the app's icon and the PeerChat tile count. A muted chat counts only
  // its unread mentions, which still notify, as WhatsApp and Signal leave muted
  // chats out; its own count stays on its row in the chat list.
  getUnreadTotal () {
    let total = 0
    for (const room of this.rooms.values()) {
      if (room.movedTo || room.mergedInto) continue
      total += normalizeUnreadCount(room.isMuted === true ? room.unreadMentions : room.unreadCount)
      if (total >= Number.MAX_SAFE_INTEGER) return Number.MAX_SAFE_INTEGER
    }
    return total
  }

  listPendingDirectMessages () {
    return [...this.pendingDirectMessages.values()]
      .sort((left, right) => right.receivedAt - left.receivedAt)
      .slice(0, MAX_PENDING_DIRECT_MESSAGES)
  }

  async createDirectMessage ({ peerId, peerKey, username, bio, avatar } = {}) {
    this.ensureProfile()
    // A link names the whole key. A member picked from a list, and an older
    // link, give only the short id it starts with.
    const normalizedPeerKey = normalizeDeviceKey(peerKey)
    const normalizedPeerId = normalizedPeerKey ? normalizedPeerKey.slice(0, 8) : normalizePeerChatPeerId(peerId)
    if (!normalizedPeerId || normalizedPeerId === this.localId) throw new Error('Choose another peer.')
    if (this.isPeerBlocked(normalizedPeerId)) throw new Error('Unblock this person before messaging them.')

    // An offline peer is allowed. activatePeer re-sends the invite the moment
    // they connect, so the room opens now and waits rather than failing. The
    // invite carries the key, so it goes to one key: the one a link names, or
    // else the only one behind the short id; with two keys sharing it, it
    // waits until only one is there.
    const peer = this.peerWithKey(normalizedPeerKey || soleKeyFor(this.peers.values(), normalizedPeerId))

    // A link names one device. Picked from a list, it may be one of yours, or
    // another device of someone you already talk to, and the chat you have is
    // where they are: found by the person their own connection proved, so
    // messaging their phone opens the chat you have with their desktop, and
    // that device is asked into it rather than sent a second request.
    if (!this.findDirectRoomKey(normalizedPeerId)) {
      const person = peer ? peer.person : this.personOfDevice(normalizedPeerId, normalizedPeerKey)
      const chat = this.chatWithPersonKey(person)
      if (chat) {
        if (peer) this.inviteToChat(peer, chat)
        return { room: this.publicRoom(chat), rooms: this.listRooms(), version: this.version }
      }
      const existing = normalizedPeerKey
        ? null
        : this.isOwnDevice(normalizedPeerId)
          ? this.chatWithYourself(normalizedPeerId)
          : this.chatWithPersonOf(normalizedPeerId, normalizeMemberName(username) || this.nameForPeer(normalizedPeerId))
      if (existing) return { room: this.publicRoom(existing), rooms: this.listRooms(), version: this.version }
    }
    const known = peer || this.findKnownMember(normalizedPeerId)

    // One conversation per person, found by who it is with. The key used to be
    // sha256 of the two peer ids, and those are public: anybody who knew both
    // could derive it, join the topic and read the whole conversation along
    // with its media. A room key is a secret, so it is minted like any other
    // room's and handed to them on the connection instead.
    const roomKey = this.findDirectRoomKey(normalizedPeerId) || makeRotatingRoomKey()
    let room = this.rooms.get(roomKey)
    const createdRoom = !room
    if (!room) {
      if (this.activeRoomCount() >= MAX_ROOMS) throw new Error(`PeerChat supports up to ${MAX_ROOMS} rooms.`)
      room = this.createDirectRoom({
        roomKey,
        peerId: normalizedPeerId,
        peerKey: normalizedPeerKey,
        // Who they are, when the device is here to prove it: the request
        // goes to their other devices too, and any of them can answer it.
        person: peer?.person || '',
        username: normalizeMemberName(username) || known?.username || normalizedPeerId,
        bio: normalizePeerChatBio(bio ?? known?.bio),
        avatar: normalizePeerChatAvatar(avatar ?? known?.avatar),
        pendingAcceptance: true
      })
      if (roomRotates(roomKey)) room.chain = newKeyChain()
      this.rooms.set(roomKey, room)
    } else if (!room.isDM || room.dmWith !== normalizedPeerId) {
      throw new Error('PeerChat direct-message room is invalid.')
    } else if (normalizedPeerKey && room.dmWithKey && room.dmWithKey !== normalizedPeerKey) {
      // Someone else whose key starts the same way. One conversation per short
      // id is what the rest of PeerChat goes by, so this one is not opened.
      throw new Error('You already message someone else with this id.')
    } else if (normalizedPeerKey && !room.dmWithKey && room.pendingAcceptance) {
      // A request that has gone to nobody yet goes to the key in the link.
      // Nothing can be written in it before it is accepted.
      room.dmWithKey = normalizedPeerKey
    }
    // Asking again clears both. A block that could never be retried would make
    // the other side's unblock meaningless, and if they are still blocking us
    // the answer comes straight back.
    if (room.rejected || room.blockedByPeer || room.leftByPeer) {
      room.rejected = false
      room.blockedByPeer = false
      room.leftByPeer = false
      delete room.leftAt
      delete room.leftByName
      room.backAt = Date.now()
      room.pendingAcceptance = true
    }
    try {
      await this.joinRoomNetwork(roomKey)
    } catch (error) {
      if (createdRoom) this.rooms.delete(roomKey)
      throw error
    }
    const target = this.peerWithKey(room.dmWithKey) || peer
    if (room.pendingAcceptance && target) this.sendDirectMessageInvite(target, room)
    // Shown with any other chat with the same person, which is the one the
    // screen opens. See mergeDirectChats.
    this.mergeDirectChats()
    this.reachPersonDevices()
    this.schedulePersist()
    this.bumpVersion()
    return { room: this.publicRoom(this.rooms.get(this.finalRoomKey(roomKey)) || room), rooms: this.listRooms(), version: this.version }
  }

  /**
   * A page sent from the browser to your other devices, as a message in your
   * chat with yourself. With no such chat yet, one is started with another of
   * your devices, preferring one online now, and the message waits until that
   * device takes the chat, which it does by itself as soon as it is online.
   */
  async sendToOwnDevices ({ message } = {}) {
    if (this.siblings.size === 0) return { sent: false, noDevices: true, version: this.version }
    this.ensureProfile()
    let room = [...this.rooms.values()].find((candidate) => (
      candidate.isDM && candidate.dmWith && this.isOwnDevice(candidate.dmWith) &&
      !candidate.rejected && !candidate.blockedByPeer
    ))
    if (!room) {
      const online = [...this.peers.values()].find((peer) => peer.sibling && peer.active)
      const created = await this.createDirectMessage({ peerId: online?.id || [...this.siblings][0] })
      room = this.rooms.get(created.room.roomKey)
    }
    if (!room) throw new Error('Your chat with your other devices could not be started.')
    if (room.pendingAcceptance) {
      if (this.ownDeviceOutbox.length >= MAX_OWN_DEVICE_OUTBOX) this.ownDeviceOutbox.shift()
      this.ownDeviceOutbox.push({ roomKey: room.roomKey, message })
      return { sent: false, waiting: true, version: this.version }
    }
    await this.sendMessage({ roomKey: room.roomKey, message })
    return { sent: true, version: this.version }
  }

  flushOwnDeviceOutbox (roomKey) {
    const waiting = this.ownDeviceOutbox.filter((item) => item.roomKey === roomKey)
    if (waiting.length === 0) return
    this.ownDeviceOutbox = this.ownDeviceOutbox.filter((item) => item.roomKey !== roomKey)
    for (const item of waiting) {
      this.sendMessage({ roomKey, message: item.message }).catch((error) => {
        console.warn(`[peerchat] Unable to send a page to your other devices: ${error.message}`)
      })
    }
  }

  async acceptDirectMessage ({ roomKey } = {}) {
    const normalized = normalizePeerChatRoomKey(roomKey)
    const pending = this.pendingDirectMessages.get(normalized)
    if (!pending) throw new Error('PeerChat direct-message request not found.')
    if (this.activeRoomCount() >= MAX_ROOMS) throw new Error(`PeerChat supports up to ${MAX_ROOMS} rooms.`)

    // Bound to the key the invite came from. A request kept from before keys
    // were recorded falls back to the only key behind the short id.
    const fromKey = pending.fromKey || soleKeyFor(this.peers.values(), pending.fromId)
    const room = this.createDirectRoom({
      roomKey: normalized,
      peerId: pending.fromId,
      peerKey: fromKey,
      person: pending.fromPerson || this.peerWithKey(fromKey)?.person || '',
      ticket: pending.ticket || '',
      username: pending.fromUsername,
      bio: pending.fromBio,
      avatar: pending.fromAvatar,
      createdAt: pending.receivedAt,
      // A chat they already had going with this person, offered to this
      // device: joined as of when it began, so its history comes too.
      joinedAt: pending.since || pending.receivedAt,
      pendingAcceptance: false
    })
    this.rooms.set(normalized, room)
    this.pendingDirectMessages.delete(normalized)
    try {
      // Not held up while the room is announced, which took several seconds:
      // the person who asked is connected already, and hears of the room on
      // that connection. The announce goes on behind it.
      await this.joinRoomNetwork(normalized, { flush: false })
      this.sdk.swarm?.flush?.()?.catch?.(() => {})
    } catch (error) {
      this.rooms.delete(normalized)
      this.pendingDirectMessages.set(normalized, pending)
      throw error
    }
    const peer = this.peerWithKey(fromKey)
    if (peer) this.sendDirectMessageControl(peer, 'dm-accept', room)
    this.leftRooms.delete(normalized)
    this.farewells.delete(normalized)
    this.offerRoomToSiblings(normalized)
    this.directChatsChanged()
    this.persistNow()
    this.bumpVersion()
    return { room: this.publicRoom(this.rooms.get(this.finalRoomKey(normalized)) || room), rooms: this.listRooms(), version: this.version }
  }

  rejectDirectMessage ({ roomKey } = {}) {
    const normalized = normalizePeerChatRoomKey(roomKey)
    const pending = this.pendingDirectMessages.get(normalized)
    if (!pending) throw new Error('PeerChat direct-message request not found.')
    this.pendingDirectMessages.delete(normalized)
    const peer = this.peerWithKey(pending.fromKey || soleKeyFor(this.peers.values(), pending.fromId))
    if (peer) this.sendDirectMessageControl(peer, 'dm-reject', { roomKey: normalized, dmWith: pending.fromId })
    this.persistNow()
    this.bumpVersion()
    return { pendingDirectMessages: this.listPendingDirectMessages(), version: this.version }
  }

  // Checked against everyone we can see: connected peers and the people already
  // recorded in our rooms.
  isUsernameTaken (username) {
    const wanted = normalizePeerChatProfileName(username).toLowerCase()
    if (!wanted) return false

    for (const peer of this.peers.values()) {
      if (normalizePeerChatPeerId(peer.id) === this.localId || this.siblings.has(peer.id)) continue
      if (normalizeMemberName(peer.username).toLowerCase() === wanted) return true
    }
    for (const room of this.rooms.values()) {
      for (const member of room.members || []) {
        if (member.id === this.localId || this.siblings.has(member.id)) continue
        if (normalizeMemberName(member.username).toLowerCase() === wanted) return true
      }
    }
    return false
  }

  // Whatever we last saw of a peer, so a direct room opened while they are
  // offline still carries their name rather than a hex id.
  findKnownMember (peerId) {
    for (const room of this.rooms.values()) {
      const member = (room.members || []).find((entry) => entry.id === peerId)
      if (member?.username) return member
    }
    return null
  }

  isPeerBlocked (peerId) {
    const id = normalizePeerChatPeerId(peerId)
    if (!id) return false
    if (this.blockedPeers.has(id)) return true
    // Every device of a person blocked here, once it proves whose it is. A
    // block on one device let their other one send the request straight back.
    const persons = this.blockedPersons()
    if (!persons.size) return false
    const person = this.personOf(id)
    return Boolean(person) && persons.has(person)
  }

  blockedPersons () {
    const persons = new Set()
    for (const entry of this.blockedPeers.values()) if (entry.person) persons.add(entry.person)
    return persons
  }

  listBlockedPeers () {
    return [...this.blockedPeers.values()].sort((left, right) => right.blockedAt - left.blockedAt)
  }

  async blockPeer ({ peerId, username } = {}) {
    const id = normalizePeerChatPeerId(peerId)
    if (!id) throw new Error('PeerChat peer not found.')
    if (id === this.localId) throw new Error('You cannot block yourself.')

    const existing = this.blockedPeers.get(id)
    // Not one of this phone's own person's devices: that is not someone else.
    const found = this.personOf(id) || existing?.person || ''
    const person = found && found !== (this.link ? personKey(this.link) : '') ? found : ''
    this.blockedPeers.set(id, {
      peerId: id,
      username: normalizeMemberName(username) || existing?.username || id,
      blockedAt: existing?.blockedAt ?? Date.now(),
      ...(person && { person })
    })
    while (this.blockedPeers.size > MAX_BLOCKED_PEERS) {
      this.blockedPeers.delete(this.blockedPeers.keys().next().value)
    }

    // Drop any request they already had waiting, from any of their devices.
    for (const [key, pending] of this.pendingDirectMessages) {
      if (pending.fromId === id || (person && this.personOf(pending.fromId) === person)) this.pendingDirectMessages.delete(key)
    }

    await this.refreshLastMessages()
    this.persistNow()
    this.bumpVersion()
    return {
      blockedPeers: this.listBlockedPeers(),
      pendingDirectMessages: this.listPendingDirectMessages(),
      version: this.version
    }
  }

  async unblockPeer ({ peerId } = {}) {
    const id = normalizePeerChatPeerId(peerId)
    if (!id || !this.blockedPeers.delete(id)) throw new Error('PeerChat peer is not blocked.')
    await this.refreshLastMessages()
    this.persistNow()
    this.bumpVersion()
    return { blockedPeers: this.listBlockedPeers(), version: this.version }
  }

  // A room's preview line, worked out again after a block or an unblock.
  async refreshLastMessages () {
    for (const roomKey of this.rooms.keys()) {
      if (this.feeds.has(roomKey)) await this.updateLastMessage(roomKey)
    }
  }

  setRoomPinned ({ roomKey, pinned } = {}) {
    const normalized = this.roomKeyFor(roomKey)
    const room = this.rooms.get(normalized)
    if (!room) throw new Error('PeerChat room not found.')
    if (typeof pinned !== 'boolean') throw new Error('Invalid PeerChat pin state.')

    room.isPinned = pinned
    this.schedulePersist()
    this.bumpVersion()
    return { room: this.publicRoom(room), rooms: this.listRooms(), version: this.version }
  }

  setRoomMuted ({ roomKey, muted } = {}) {
    const normalized = this.roomKeyFor(roomKey)
    const room = this.rooms.get(normalized)
    if (!room) throw new Error('PeerChat room not found.')
    if (typeof muted !== 'boolean') throw new Error('Invalid PeerChat mute state.')

    room.isMuted = muted
    this.schedulePersist()
    this.bumpVersion()
    return { room: this.publicRoom(room), rooms: this.listRooms(), version: this.version }
  }

  // A room's details are its creator's to change, and the change goes to
  // everyone in it, signed. See room-details.mjs.
  updateRoom ({ roomKey, name, bio, link, avatar, moderation } = {}) {
    const normalized = this.roomKeyFor(roomKey)
    const room = this.rooms.get(normalized)
    if (!room) throw new Error('PeerChat room not found.')
    if (room.isDM) throw new Error('A direct message has no room details to change.')
    if (!this.isRoomCreator(normalized)) throw new Error('Only the person who made this room can change it.')

    const normalizedAvatar = avatar === undefined ? room.avatar || null : normalizePeerChatAvatar(avatar)
    if (avatar != null && avatar !== '' && !normalizedAvatar) {
      throw new Error('Choose a supported PeerChat room image under 192 KB.')
    }
    // Checked before anything changes, so a refused link leaves the room as
    // it was.
    const normalizedLink = link === undefined ? room.link || '' : normalizePeerChatLink(link)
    if (typeof link === 'string' && link.trim() && !normalizedLink) {
      throw new Error('Room link must be a valid HTTP or HTTPS URL.')
    }
    // An empty name keeps the one it had.
    room.name = name === undefined ? room.name : normalizePeerChatRoomName(name, room.name)
    room.bio = bio === undefined ? room.bio || '' : normalizePeerChatBio(bio)
    room.link = normalizedLink
    room.avatar = normalizedAvatar
    if (moderation !== undefined) room.moderation = normalizePeerChatModeration(moderation, normalized)
    this.signDetails(normalized)
    this.schedulePersist()
    this.bumpVersion()
    this.announceRoom(normalized)
    return { room: this.publicRoom(room), rooms: this.listRooms(), version: this.version }
  }

  setActiveRoom ({ roomKey } = {}) {
    const normalized = roomKey == null || roomKey === '' ? null : this.roomKeyFor(roomKey)
    if (roomKey != null && roomKey !== '' && !normalized) throw new Error('Invalid PeerChat room key.')
    if (normalized && !this.rooms.has(normalized)) throw new Error('PeerChat room not found.')

    this.activeRoomKey = normalized
    if (normalized) {
      const room = this.rooms.get(normalized)
      room.unreadCount = 0
      room.unreadMentions = 0
      room.lastReadTs = Date.now()
      // Read up to its newest message, here and on the person's other devices.
      this.readTo(normalized, newestIn(room))
      this.schedulePersist()
    }
    this.bumpVersion()
    return { rooms: this.listRooms(), version: this.version }
  }

  // limit is how many of the newest messages to send, more than a chat shows
  // when it opens only when it is reaching for an older one.
  //
  // The screen asks again each time anything changes, and in a big room that
  // is many times a second. So it says what it holds, and only what changed
  // comes back: nothing at all for the same version, the messages only when
  // they differ from messagesTag, and the people's pictures, which are most
  // of a big room's size and rarely change, only when they differ from
  // picturesTag. The people come without them, to be matched by id.
  async getSnapshot ({ roomKey, version, limit, messagesTag, picturesTag }) {
    const normalized = this.roomKeyFor(roomKey)
    const room = this.rooms.get(normalized)
    if (!normalized) throw new Error('PeerChat room not found.')
    // Gone while a screen had it open: left on another of this person's
    // devices, or given up for the copy the other person offered of the same
    // chat. The screen goes back to the list rather than showing an error.
    if (!room) {
      return {
        version: this.version,
        profile: this.getProfile(),
        room: null,
        rooms: this.listRooms(),
        movedRooms: this.movedRoomsMap(),
        messages: null
      }
    }
    if (!this.feeds.has(normalized)) await this.joinRoomNetwork(normalized)

    if (Number.isSafeInteger(version) && version === this.version) return { version: this.version }
    // Read first: this is where authors are lifted out of the feed, and the
    // room payload below has to include them.
    const history = await this.readMessages(normalized, { limit })
    const read = changeTag([history.messages, history.hasOlder, limit])
    const shown = this.publicRoom(room)
    const pictures = this.pictureSetFor(normalized, shown.members)
    return {
      version: this.version,
      room: { ...shown, members: shown.members.map((member) => ({ ...member, avatar: null })) },
      rooms: this.listRooms(),
      // Where each room that moved went, for a screen still on an old key.
      movedRooms: this.movedRoomsMap(),
      ...(read === messagesTag
        ? { messages: null }
        // Whether there is more before the first of them.
        : { messages: history.messages, hasOlder: history.hasOlder, messagesTag: read }),
      ...(pictures.tag !== picturesTag && { pictures: Object.fromEntries(pictures.list), picturesTag: pictures.tag })
    }
  }

  // A room's people's pictures by id, with a tag that changes when any of
  // them does. Compared picture by picture with the last set, in the order of
  // their ids, as the list moves people about when they come and go.
  pictureSetFor (roomKey, members) {
    const list = members.filter((member) => member.avatar).map((member) => [member.id, member.avatar])
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    const last = this.pictureSets.get(roomKey)
    if (last && last.list.length === list.length && last.list.every(([id, avatar], index) => id === list[index][0] && avatar === list[index][1])) {
      return last
    }
    const set = { list, tag: createPeerChatMessageId() }
    this.pictureSets.set(roomKey, set)
    return set
  }

  async sendMessage ({ roomKey, message, replyTo, fileName, fileSize, fileEnc, preview, forwarded, fileKey }) {
    const normalizedRoomKey = this.roomKeyFor(roomKey)
    const room = this.rooms.get(normalizedRoomKey)
    if (!room) throw new Error('PeerChat room not found.')
    if (room.isDM && room.pendingAcceptance) throw new Error('Wait for the peer to accept this message request.')
    if (room.isDM && room.rejected) throw new Error('This peer declined the message request.')
    if (room.isDM && room.blockedByPeer) throw new Error('This peer blocked your direct messages.')
    if (room.isDM && room.leftByPeer) throw new Error('This person left the chat.')
    if (room.isDM && this.isPeerBlocked(room.dmWith)) throw new Error('Unblock this person before messaging them.')
    if (!this.profile.username) throw new Error('Set a PeerChat name before sending messages.')
    if (!this.feeds.has(normalizedRoomKey)) await this.joinRoomNetwork(normalizedRoomKey)

    const normalizedMessage = normalizePeerChatMessage(message)
    if (!normalizedMessage) {
      if (typeof message === 'string' && getPeerChatMessageByteLength(message.trim()) > MAX_PEERCHAT_MESSAGE_BYTES) {
        throw new Error(`PeerChat messages must be at most ${MAX_PEERCHAT_MESSAGE_BYTES} UTF-8 bytes.`)
      }
      throw new Error('Enter a message to send.')
    }

    const moderation = this.moderator.checkMessage(
      this.localId,
      normalizedRoomKey,
      normalizedMessage,
      {
        allowKick: false,
        checkSpam: false,
        settings: this.moderationFor(room)
      }
    )
    if (!moderation.allowed) {
      throw new Error(`Message blocked: ${moderation.reason}. Please rephrase it.`)
    }
    // A file's name too, as everyone in a group checks it. See
    // receiveChatMessage.
    const named = normalizePeerChatAttachment({ message: normalizedMessage, fileName })
    const nameCheck = named && this.moderator.checkMessage(this.localId, normalizedRoomKey, named.fileName, {
      allowKick: false,
      checkSpam: false,
      settings: this.moderationFor(room)
    })
    if (nameCheck && !nameCheck.allowed) {
      throw new Error(`Message blocked: ${nameCheck.reason} in the file name. Please rename the file.`)
    }

    let normalizedPreview = this.sanitizeModeratedPreview(preview, this.moderationFor(room))
    if (!normalizedPreview && this.profile.linkPreview !== false) {
      const previewUrl = extractFirstHttpUrl(normalizedMessage)
      if (previewUrl && !checkPeerChatContent(previewUrl, this.moderationFor(room)).flagged) {
        const resolved = await resolveLinkPreview(previewUrl)
        normalizedPreview = this.sanitizeModeratedPreview(resolved, this.moderationFor(room))
      }
    }
    // A file in a room with a chain is sealed with its own key, which goes
    // inside the sealed message. See key-chain.mjs.
    const keepsFileKey = fileEnc === true && Boolean(this.roomChainFor(normalizedRoomKey)) &&
      typeof fileKey === 'string' && /^[0-9a-f]{64}$/.test(fileKey)
    const ownFileKey = keepsFileKey ? fileKey : ''
    const normalizedReply = normalizePeerChatReply(replyTo)
    const attachment = normalizePeerChatAttachment({
      message: normalizedMessage,
      fileName,
      fileSize,
      fileEnc
    })
    // A direct chat's message goes where the other person's devices online
    // are (see liveDirectRoom). A file sealed with the chat's own key stays
    // in it: that key never goes in another chat.
    const sendRoom = attachment?.fileEnc && !ownFileKey ? normalizedRoomKey : this.liveDirectRoom(normalizedRoomKey)
    // A room whose keys rotate keeps the reply and the file's name and size
    // inside the sealed body. Any other room keeps them next to it, where an
    // older build looks for them.
    const sealsDetails = roomRotates(sendRoom)
    const details = { ...(normalizedReply && { replyTo: normalizedReply }), ...(attachment || {}) }
    const outside = sealsDetails ? {} : details
    // Too long with its preview, it goes without one, but keeps what it needs
    // to open.
    let plaintext = encodeMessagePayload(normalizedMessage, normalizedPreview, ownFileKey, sealsDetails && details)
    if (getPeerChatMessageByteLength(plaintext) > MAX_PEERCHAT_MESSAGE_BYTES) {
      plaintext = encodeMessagePayload(normalizedMessage, null, ownFileKey, sealsDetails && details)
    }
    if (getPeerChatMessageByteLength(plaintext) > MAX_PEERCHAT_MESSAGE_BYTES) plaintext = normalizedMessage
    const { e, hourKey } = this.sealingKey(sendRoom)
    const encrypted = encryptPeerChatMessage(plaintext, sendRoom, hourKey)
    const id = createPeerChatMessageId()
    const ts = Date.now()
    const sn = this.myName()
    // Signed, so it can go on through anyone and still prove who wrote it.
    // See message-signature.mjs.
    const signed = signMessage(
      { topic: wireTopic(sendRoom), id, ts, e, sn, ...outside, fwd: forwarded === true },
      encrypted,
      this.signingKeys
    )
    const entry = {
      id,
      sender: this.localId,
      sn,
      ...encrypted,
      ...(e !== undefined && { e }),
      ...outside,
      // Sent on from another chat: shown as forwarded on every side. A build
      // without this shows it as an ordinary message.
      ...(forwarded === true && { fwd: true }),
      ts,
      ...(signed || {})
    }

    this.trackMessageId(sendRoom, entry.id)
    await this.appendEntry(sendRoom, entry)
    this.relayToRoom(sendRoom, entry)

    return this.entryToMessage(entry, sendRoom)
  }

  async reactToMessage ({ roomKey, msgId, emoji }) {
    const normalizedRoomKey = this.roomKeyFor(roomKey)
    if (!this.rooms.has(normalizedRoomKey)) throw new Error('PeerChat room not found.')
    if (!this.profile.username) throw new Error('Set a PeerChat name before reacting.')
    if (!this.feeds.has(normalizedRoomKey)) await this.joinRoomNetwork(normalizedRoomKey)

    const entry = normalizePeerChatReaction({
      type: 'reaction',
      id: createPeerChatMessageId(),
      msgId,
      emoji,
      sender: this.localId,
      sn: this.myName(),
      ts: Date.now()
    })
    if (!entry) throw new Error('Invalid PeerChat reaction.')
    // In the room its message is in. See roomOfMessage.
    const reactRoom = await this.roomOfMessage(normalizedRoomKey, entry.msgId)
    // Signed like a message, so it can go on through anyone.
    Object.assign(entry, signReaction({
      topic: wireTopic(reactRoom),
      id: entry.id,
      ts: entry.ts,
      msgId: entry.msgId,
      emoji: entry.emoji,
      sn: entry.sn
    }, this.signingKeys) || {})

    this.trackMessageId(reactRoom, entry.id)
    await this.appendEntry(reactRoom, entry)
    this.relayToRoom(reactRoom, entry)
    return entry
  }

  async leaveRoom ({ roomKey }) {
    const normalized = this.roomKeyFor(roomKey)
    if (!this.rooms.has(normalized)) throw new Error('PeerChat room not found.')
    // Leaving a chat leaves the others with the same person that show inside
    // it. Each one sends its own leave, as a chat on its own would.
    const merged = this.mergedRooms(normalized)
    await this.leaveOneRoom(normalized)
    for (const key of merged) if (this.rooms.has(key)) await this.leaveOneRoom(key)
    if (merged.length) this.mergeDirectChats()
    return { ok: true }
  }

  async leaveOneRoom (normalized) {
    // The rooms it moved from go with it: they were only kept for its history
    // and for anyone who missed the move.
    const before = this.roomsBefore(normalized)
    const room = this.rooms.get(normalized)
    // Leaving a direct chat is this person leaving it, so the other person is
    // told, now or when their devices come online, and this person's other
    // devices leave it too. A chat with yourself is only this device's.
    const farewell = Boolean(room?.isDM && room.dmWith && !this.isOwnDevice(room.dmWith))

    const at = Date.now()
    const leave = {
      type: 'leave',
      roomKey: normalized,
      peerId: this.localId,
      username: this.myName() || this.localId,
      id: `${wireTopic(normalized)}-${this.localId}-left-${at}`,
      ts: at
    }
    this.relayToRoom(normalized, leave)

    await this.dropRoomLocally(normalized, { keepTopic: farewell })
    if (farewell) this.keepFarewell(normalized, leave)
    for (const key of before) await this.dropRoomLocally(key)
  }

  // The left chat's topic stays joined, its proof still going out, so each of
  // the other person's devices that connects is sent the leave.
  keepFarewell (roomKey, leave) {
    this.farewells.set(roomKey, { at: leave.ts, id: leave.id, username: leave.username })
    if (this.farewells.size > MAX_FAREWELLS) {
      const oldest = [...this.farewells.entries()].sort((a, b) => a[1].at - b[1].at)[0][0]
      this.endFarewell(oldest)
    }
    this.discoveryKeys.set(wireTopic(roomKey), roomKey)
    this.persistNow()
  }

  joinFarewells () {
    for (const roomKey of this.farewells.keys()) {
      if (this.rooms.has(roomKey)) {
        this.farewells.delete(roomKey)
        continue
      }
      this.discoveryKeys.set(wireTopic(roomKey), roomKey)
      try {
        this.sdk.join(derivePeerChatTopic(roomKey), { client: true, server: true })
      } catch {}
    }
  }

  endOldFarewells (now = Date.now()) {
    for (const [roomKey, farewell] of this.farewells) {
      if (now - farewell.at > FAREWELL_KEPT_MS) this.endFarewell(roomKey)
    }
  }

  endFarewell (roomKey) {
    if (!this.farewells.delete(roomKey)) return
    this.schedulePersist()
    if (this.rooms.has(roomKey)) return
    this.discoveryKeys.delete(wireTopic(roomKey))
    for (const peer of this.peers.values()) peer.rooms = peer.rooms.filter((key) => key !== roomKey)
    this.sdk.leave(derivePeerChatTopic(roomKey)).catch(() => {})
  }

  // The leave again, to a device that proved it holds the chat's key: the
  // other person's, or one of this person's that has not left it yet. Our own
  // proof goes first, or the leave is dropped as coming from outside it.
  sendFarewells (peer, roomKeys) {
    if (!roomKeys.length) return
    this.shareTopics(peer)
    for (const roomKey of roomKeys) {
      const farewell = this.farewells.get(roomKey)
      if (!farewell) continue
      this.sendToPeer(peer, {
        type: 'leave',
        roomKey,
        peerId: this.localId,
        username: farewell.username || this.myName() || this.localId,
        id: farewell.id,
        ts: farewell.at
      })
    }
  }

  /**
   * Leaves every room the normal way, so each one hears this device go, and
   * hands back which rooms they were for their data to be removed afterwards.
   */
  async leaveAllRooms () {
    const roomKeys = [...this.rooms.keys()]
    for (const roomKey of roomKeys) {
      await this.leaveRoom({ roomKey }).catch(() => {})
    }
    return roomKeys
  }

  /**
   * Forget a room on this device: its topic, its feed, its record.
   *
   * No leave announcement, because callers either send their own or are
   * dropping a room nobody else ever joined. The record goes first and the
   * topic after, so a caller that does not wait still sees the room gone on
   * the very next line.
   */
  async dropRoomLocally (roomKey, { keepTopic = false } = {}) {
    const normalized = normalizePeerChatRoomKey(roomKey)
    if (!normalized) return

    const leaving = this.rooms.get(normalized)
    if (leaving && this.isRemovedFromRoom(normalized)) this.rememberRemoval(normalized, leaving)
    this.rooms.delete(normalized)
    this.markRoomLeft(normalized)
    this.moderator.clearRoom(normalized)
    this.presence.forgetRoom(normalized)
    this.pictureSets.delete(normalized)
    if (this.activeRoomKey === normalized) this.activeRoomKey = null
    this.joinedRooms.delete(normalized)
    if (!keepTopic) this.discoveryKeys.delete(peerChatTopicHex(derivePeerChatTopic(normalized)))
    this.persistNow()
    this.bumpVersion()

    const pendingJoin = this.pendingJoins.get(normalized)
    if (pendingJoin) await pendingJoin.catch(() => {})
    if (!keepTopic) {
      try {
        await this.sdk.leave(derivePeerChatTopic(normalized))
      } catch {}
    }
    await this.releaseFeed(normalized)
  }

  async close () {
    if (this.closed) return
    this.closed = true
    if (this.persistTimer) clearTimeout(this.persistTimer)
    this.persistTimer = null
    if (this.notifyTimer) clearTimeout(this.notifyTimer)
    this.notifyTimer = null
    if (this.readsTimer) clearTimeout(this.readsTimer)
    this.readsTimer = null
    if (this.presenceTimer) clearTimeout(this.presenceTimer)
    this.presenceTimer = null
    if (this.wantTimer) clearInterval(this.wantTimer)
    this.wantTimer = null
    if (this.movedRoomTimer) clearInterval(this.movedRoomTimer)
    this.movedRoomTimer = null
    this.presence.clear()

    this.sdk.swarm.off?.('connection', this.onConnection)
    const peers = new Set([...this.peers.values(), ...this.pendingPeers.values()])
    for (const peer of peers) {
      if (peer.pingTimer) clearInterval(peer.pingTimer)
      peer.transport?.close?.()
    }
    this.peers.clear()
    this.pendingPeers.clear()

    const pendingJoins = [...this.pendingJoins.values()]
    if (pendingJoins.length > 0) await Promise.allSettled(pendingJoins)
    this.pendingJoins.clear()

    for (const roomKey of [...this.feeds.keys()]) await this.releaseFeed(roomKey)
    for (const roomKey of new Set([...this.joinedRooms, ...this.farewells.keys()])) {
      try {
        await this.sdk.leave(derivePeerChatTopic(roomKey))
      } catch {}
    }
    this.joinedRooms.clear()
    this.discoveryKeys.clear()
    this.moderator.clear()
    this.persistNow({ final: true })
  }

  ensureProfile (username) {
    if (username !== undefined) this.setProfile({ username })
    if (!this.profile.username) throw new Error('Set a PeerChat name first.')
  }

  async joinRoomNetwork (roomKey, { flush = true } = {}) {
    if (this.closed) throw new Error('PeerChat service is closed.')
    const pending = this.pendingJoins.get(roomKey)
    if (pending) return pending

    const join = this.openRoomNetwork(roomKey, { flush }).finally(() => {
      if (this.pendingJoins.get(roomKey) === join) this.pendingJoins.delete(roomKey)
      // No longer connecting, which a screen only hears of with a new version.
      if (!this.closed) this.bumpVersion()
    })
    this.pendingJoins.set(roomKey, join)
    return join
  }

  async openRoomNetwork (roomKey, { flush = true } = {}) {
    // The feed before anyone hears we are in the room. A peer starts sending
    // the moment our proof reaches it, and whatever came in while there was
    // nowhere to keep it was lost for good, its id already marked as seen. The
    // first message of a new direct conversation, sent the instant it was
    // accepted, never showed up.
    const opened = await this.openRoomFeed(roomKey)
    if (this.closed) throw new Error('PeerChat service is closed.')
    // Left while the feed was opening.
    if (!this.rooms.has(roomKey) || this.joinedRooms.has(roomKey)) return

    const topic = derivePeerChatTopic(roomKey)
    const discoveryKey = peerChatTopicHex(topic)
    this.discoveryKeys.set(discoveryKey, roomKey)

    try {
      this.sdk.join(topic, { client: true, server: true })
      this.joinedRooms.add(roomKey)
      for (const peer of this.peers.values()) this.shareTopics(peer)
      if (flush) await this.sdk.swarm.flush()
    } catch (error) {
      this.discoveryKeys.delete(discoveryKey)
      this.joinedRooms.delete(roomKey)
      // The next try starts again from the feed.
      if (opened) await this.releaseFeed(roomKey)
      throw error
    }
  }

  // True when this call opened it.
  async openRoomFeed (roomKey) {
    if (this.feeds.has(roomKey)) return false

    const feed = await this.openRoomLog(roomKey)
    await this.findFeedStart(feed)
    if (this.feeds.has(roomKey)) {
      // Opened by another call while this one moved or opened the log.
      if (this.feeds.get(roomKey) !== feed && feed.close) await feed.close().catch(() => {})
      return false
    }
    if (this.closed) {
      if (feed.close) await feed.close().catch(() => {})
      throw new Error('PeerChat service is closed.')
    }
    this.feeds.set(roomKey, feed)
    this.registerFeedStorage(roomKey, feed)

    const firstIndex = Math.max(this.feedStart(feed), feed.length - MAX_SYNC_MESSAGES)
    for (let index = firstIndex; index < feed.length; index += 1) {
      try {
        const entry = await feed.get(index, { wait: false })
        if (entry?.id) this.trackMessageId(roomKey, entry.id)
        this.noteMessageAuthor(roomKey, entry)
      } catch {}
    }
    this.seenFrom.set(roomKey, firstIndex)

    const onAppend = () => {
      this.updateLastMessage(roomKey).catch(() => {})
      this.bumpVersion()
    }
    this.feedListeners.set(roomKey, onAppend)
    feed.on('append', onAppend)
    // A preview saved by an earlier build may be a file's address. It reads
    // as the file from the feed.
    if (isAttachmentAddress(this.rooms.get(roomKey)?.lastMessage?.message)) {
      this.updateLastMessage(roomKey).catch(() => {})
    }
    return true
  }

  // A room's log, opened again if it closed. hypercore closes every session of a
  // log it sees two versions of (a second phone restored from this one's backup
  // writing the same room), and the room showed and kept nothing until restart.
  async liveFeed (roomKey) {
    const feed = this.feeds.get(roomKey)
    if (!feed || isOpenFeed(feed)) return feed || null
    let reopening = this.feedReopens.get(roomKey)
    if (!reopening) {
      reopening = this.reopenFeed(roomKey, feed).finally(() => this.feedReopens.delete(roomKey))
      this.feedReopens.set(roomKey, reopening)
    }
    await reopening
    const reopened = this.feeds.get(roomKey)
    return isOpenFeed(reopened) ? reopened : null
  }

  async reopenFeed (roomKey, closed) {
    if (this.closed || this.feeds.get(roomKey) !== closed) return
    console.warn('[peerchat] A room log closed, opening it again')
    await this.releaseFeed(roomKey)
    try {
      await this.openRoomFeed(roomKey)
    } catch (error) {
      // Tried again at its next use.
      if (!this.closed && !this.feeds.has(roomKey)) this.feeds.set(roomKey, closed)
      console.warn('[peerchat] Could not open a room log again:', error?.message || error)
    }
  }

  // A room's log, ready. One kept under its old name, the room key, by an
  // earlier build moves to its new one first (room-log.mjs). A move that
  // fails leaves the old log as it was, open as before for this run, and is
  // tried again at the next start.
  async openRoomLog (roomKey) {
    // On disk before anything is locked with it, or the next start could not
    // open what this one wrote.
    if (!this.logKeySaved && !this.persistNow()) throw new Error('PeerChat could not save its file.')
    try {
      await this.moveLegacyLog(roomKey)
    } catch (error) {
      console.warn(`[peerchat] Could not move the log of ${roomKey.slice(0, 8)}:`, error?.message || error)
      const legacy = this.sdk.corestore.get({ name: legacyRoomLogName(roomKey), valueEncoding: 'json' })
      await legacy.ready()
      return legacy
    }
    const feed = this.sdk.corestore.get({
      name: roomLogName(roomKey),
      valueEncoding: sealedEntryEncoding(this.logKey)
    })
    await feed.ready()
    return feed
  }

  moveLegacyLog (roomKey) {
    let move = this.legacyLogMoves.get(roomKey)
    if (!move) {
      move = moveLegacyRoomLog(this.sdk.corestore, roomKey, this.logKey)
      this.legacyLogMoves.set(roomKey, move)
      // Tried once a run, and again by whatever opens the room after a
      // failure.
      move.catch(() => { this.legacyLogMoves.delete(roomKey) })
    }
    return move
  }

  /**
   * Moves the old logs of rooms that are not on the list any more, which
   * still hold their messages here, so none is left under its room key. One
   * at a time, after PeerChat has started, and never while it closes.
   */
  async moveLeftRoomLogs () {
    for (const { name, roomKey, discoveryKey } of await listStoredRoomLogs(this.sdk.corestore)) {
      if (this.closed) return
      if (!roomKey || this.rooms.has(roomKey) || this.feeds.has(roomKey)) continue
      try {
        const log = this.sdk.corestore.get({ name })
        await log.ready()
        const empty = log.length === 0
        await log.close()
        // Emptied when a profile was deleted: only its name is left to go.
        if (empty) await removeStoredLog(this.sdk.corestore, name, discoveryKey)
        else await this.moveLegacyLog(roomKey)
      } catch (error) {
        console.warn('[peerchat] Could not move an old room log:', error?.message || error)
      }
    }
  }

  // A connection's peer, before its transport: the key the handshake
  // established, and nothing the peer says about itself.
  // provenKey: the long-term key a device on the local network proved inside
  // the channel, which stands for it there as the connection key does on the
  // internet.
  newPeer (connection, provenKey = null) {
    const key = provenKey || connection.remotePublicKey
    return {
      connection,
      id: key
        ? b4a.toString(key, 'hex').slice(0, 8).toLowerCase()
        : 'peer',
      // The whole key the handshake established, or proven inside it. Nothing
      // a peer says about itself can change this, which is what makes it
      // worth checking against.
      key: key
        ? b4a.toString(key, 'hex').toLowerCase()
        : '',
      // The key this connection was made with, which proofs made for the
      // connection name. The same as key except on the local network.
      connectionKey: connection.remotePublicKey
        ? b4a.toString(connection.remotePublicKey, 'hex').toLowerCase()
        : '',
      rooms: [],
      handshake: false,
      buffer: '',
      active: false,
      initialSyncCount: 0,
      liveRate: { count: 0, resetsAt: Date.now() + LIVE_RATE_WINDOW_MS },
      controlRate: { count: 0, resetsAt: Date.now() + LIVE_RATE_WINDOW_MS },
      passRate: { count: 0, resetsAt: Date.now() + LIVE_RATE_WINDOW_MS },
      // Whether its handshake said it takes messages passed on.
      passes: false,
      pendingMessages: 0,
      processing: Promise.resolve(),
      pingTimer: null,
      lastReceivedAt: Date.now(),
      syncedRooms: new Set(),
      syncingRooms: new Map(),
      transport: null
    }
  }

  // provenKey: the long-term key a device on the local network proved inside
  // the channel. (Not on info: hyperswarm's peer info has a proven flag of
  // its own.)
  handleConnection (connection, info = {}, provenKey = null) {
    // On the local network a connection's key is made up for that network and
    // says nothing about who is on the other end. Who they are is proven
    // inside the channel, and only to someone who shares a room or this
    // person's device link (identityGate from @p2plabs/hyperdht-mdns). From
    // then on they are the person they proved to be.
    if (info.lan && info.ephemeral && this.identityGate && !provenKey) {
      connection.on('error', () => {})
      const release = holdPeerChatTransport(connection)
      this.identifyOnLan(connection)
        .then((remoteKey) => {
          if (remoteKey && !connection.destroyed && !this.closed) this.handleConnection(connection, info, remoteKey)
        })
        .catch(() => {})
        .finally(release)
      return
    }
    const sharedRooms = getSharedPeerChatRooms(info.topics, this.discoveryKeys)
    const hasTopics = Array.isArray(info.topics)
      ? info.topics.length > 0
      : !!info.topics?.length
    // Found under one of our topics, or arriving without any (inbound ones
    // can). Either way it starts in no room: anyone can announce a topic, so
    // rooms open one by one as the peer proves it holds their keys.
    // Or under the topic this person's devices meet under, which they look
    // for with no room at all.
    const foundOurDevices = Boolean(this.devicesTopicHex) && [...(info.topics || [])].some((topic) => {
      try { return b4a.toString(topic, 'hex').toLowerCase() === this.devicesTopicHex } catch { return false }
    })
    if (this.closed || (!provenKey && sharedRooms.length === 0 && !foundOurDevices &&
      (hasTopics || (this.discoveryKeys.size === 0 && !this.devicesTopicHex)))) return

    const peer = this.newPeer(connection, provenKey)
    this.pendingPeers.set(connection, peer)

    const transport = attachPeerChatTransport(
      connection,
      (payload) => this.handlePeerPayload(peer, payload),
      {
        onOpen: () => setImmediate(() => {
          if (peer.transport !== transport) return
          transport.ready()
            .then((opened) => {
              if (opened) this.activatePeer(peer)
            })
            .catch(() => {})
        }),
        onClose: () => this.deactivatePeer(peer)
      }
    )
    if (!transport) {
      this.pendingPeers.delete(connection)
      return
    }
    peer.transport = transport

    connection.on('error', () => {})
    connection.on('close', () => this.deactivatePeer(peer))
  }

  activatePeer (peer) {
    if (peer.active || peer.connection.destroyed || this.closed) return
    // Asked before this connection counts. Whether they are away comes again
    // on it, once a room opens on it. Somebody still here on another
    // connection, or back from a redial inside the grace, stays as away as
    // they last said: taking every new connection as here turned an away dot
    // green until their next presence frame, again on each redial. Anyone
    // else starts as here, which is all an older build can be.
    const wasHere = this.isPeerOnline(peer.id)
    peer.active = true
    this.pendingPeers.delete(peer.connection)
    this.peers.set(peer.connection, peer)
    if (peer.key) this.rememberProvenKey(peer.id, peer.key)
    this.rememberPeerPresence(peer)
    if (!wasHere) this.idlePeerIds.delete(normalizePeerChatPeerId(peer.id))
    this.bumpVersion()

    // Our proofs, and any invite waiting on this person. Nothing about a room,
    // and not even our name: anyone who announced one of our topics can get
    // this far. A room opens when the peer proves it holds the key, and our
    // profile and everything about the room go then (the topics handler).
    this.shareTopics(peer)
    // Not one shown in a chat already open with them: that chat is theirs.
    for (const room of this.rooms.values()) {
      if (room.isDM && room.pendingAcceptance && !room.mergedInto) this.sendDirectMessageInvite(peer, room)
    }

    peer.pingTimer = setInterval(() => {
      if (!this.checkPeerLiveness(peer)) return
      this.shareTopics(peer)
    }, PING_INTERVAL_MS)
  }

  checkPeerLiveness (peer, now = Date.now()) {
    if (
      peer.connection.destroyed ||
      now - peer.lastReceivedAt >= PEER_LIVENESS_TIMEOUT_MS ||
      (!this.sendToPeer(peer, { type: 'ping' }) && this.isPeerGone(peer))
    ) {
      this.disconnectPeer(peer)
      return false
    }
    return true
  }

  disconnectPeer (peer) {
    this.deactivatePeer(peer)
    try {
      peer.transport?.close?.()
    } catch {}
    try {
      peer.connection.destroy?.()
    } catch {}
  }

  deactivatePeer (peer) {
    this.pendingPeers.delete(peer.connection)
    if (!peer.active) return
    peer.active = false
    if (peer.pingTimer) clearInterval(peer.pingTimer)
    peer.pingTimer = null
    this.peers.delete(peer.connection)
    this.holdPeerPresence(peer)
    this.bumpVersion()
  }

  rememberPeerPresence (peer) {
    const peerId = normalizePeerChatPeerId(peer.id)
    if (!peerId) return
    for (const roomKey of peer.rooms) this.presence.markPresent(roomKey, peerId)
  }

  // A dropped connection is usually a redial, so the room keeps them for a
  // moment rather than reporting someone left and came back.
  holdPeerPresence (peer) {
    for (const roomKey of peer.rooms) this.holdPeerPresenceInRoom(peer, roomKey)
  }

  holdPeerPresenceInRoom (peer, roomKey) {
    const peerId = normalizePeerChatPeerId(peer.id)
    if (!peerId) return
    this.presence.markAbsent(roomKey, peerId)
    this.schedulePresencePrune()
  }

  // Nothing else happens when a held peer finally drops off, so without this
  // the count would stay as it was until some unrelated event moved it.
  schedulePresencePrune () {
    if (this.presenceTimer || this.closed) return
    const expiresAt = this.presence.nextExpiryAt()
    if (expiresAt === null) return

    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null
      if (this.closed) return
      if (this.presence.prune()) this.bumpVersion()
      this.schedulePresencePrune()
    }, Math.max(0, expiresAt - Date.now()))
    this.presenceTimer.unref?.()
  }

  handlePeerPayload (peer, payload) {
    peer.lastReceivedAt = Date.now()
    const chunk = String(payload)
    if (peer.buffer.length + chunk.length > MAX_FRAME_LENGTH) {
      peer.buffer = ''
      return
    }

    peer.buffer += chunk
    const lines = peer.buffer.split('\n')
    peer.buffer = lines.pop() || ''

    for (const line of lines) {
      if (!line || line.length > MAX_FRAME_LENGTH) continue
      try {
        const message = fromWire(JSON.parse(line), this.discoveryKeys)
        if (!message) continue
        if (peer.pendingMessages >= MAX_PENDING_MESSAGES_PER_CONNECTION) continue
        peer.pendingMessages += 1
        peer.processing = peer.processing
          .then(() => this.handlePeerMessage(peer, message))
          .catch(() => {})
          .finally(() => {
            peer.pendingMessages -= 1
          })
      } catch {}
    }
  }

  async handlePeerMessage (peer, message) {
    if (!message || typeof message !== 'object') return
    if (message.type === 'ping') {
      if (!this.consumeControlRate(peer)) return
      this.sendToPeer(peer, { type: 'pong' })
      return
    }
    if (message.type === 'pong' || message.type === 'sync-done') return

    if (message.type === 'topics') {
      // Proofs have their own budget. Counted with the rest, a desktop in many
      // rooms used it up on connecting, and the proof for a new room was the
      // one dropped, leaving that room shut on this connection.
      if (!this.consumeTopicRate(peer) || !Array.isArray(message.rooms)) return
      peer.handshake = true
      // A newer build passes messages on and takes them passed on. See passOn.
      if (message.pass === true) peer.passes = true
      // Takes ids first, and asks for what it lacks. See passOn.
      if (message.have === true) peer.haves = true
      // And takes a room's move to a new key. See room-move.mjs.
      if (message.move === true) peer.moves = true
      // Another of this person's devices, shown by the link, room or no room.
      // Our proofs and our profile go to it, and the proof in the profile
      // makes it a sibling, which then gets every room.
      // Proofs are made with the sender's connection key, which on the local
      // network is not the key they go by (see handleConnection).
      if (!peer.ownDevice && this.link &&
          checkDevicesProof(this.link, peer.connection.handshakeHash, peer.connectionKey || peer.key, message.devices)) {
        peer.ownDevice = true
        this.shareTopics(peer)
        this.sendProfile(peer)
      }
      const added = []
      const farewells = []
      for (const entry of message.rooms.slice(0, MAX_ANNOUNCED_TOPICS)) {
        const topic = typeof entry?.topic === 'string' ? entry.topic.toLowerCase() : ''
        // Unknown topics resolve to nothing, and a known one opens only with a
        // proof made with its key for this connection.
        const roomKey = this.discoveryKeys.get(topic)
        if (!roomKey || peer.rooms.includes(roomKey) || added.includes(roomKey)) continue
        if (!checkRoomProof(roomKey, peer.connection.handshakeHash, peer.connectionKey || peer.key, entry.proof)) continue
        // A direct chat this person left: the device holding it hears so.
        if (!this.rooms.has(roomKey)) {
          if (this.farewells.has(roomKey) && !farewells.includes(roomKey)) farewells.push(roomKey)
          continue
        }
        // A room that moved opens only to a key that proved it here before.
        // Held here in case they prove to be another of this person's
        // devices once their profile comes.
        if (this.rooms.get(roomKey)?.movedTo && !this.movedRoomWelcomes(roomKey, peer)) {
          (peer.closedRooms ||= new Set()).add(roomKey)
          continue
        }
        added.push(roomKey)
      }
      this.sendFarewells(peer, farewells)
      if (!added.length) return
      peer.rooms.push(...added)
      // Proved on this connection: the one way into the list of who is handed
      // a move. See noteKnown. A direct chat is bound to the key that proved it.
      for (const roomKey of added) {
        this.noteKnown(roomKey, peer.key)
        this.bindDirectChat(roomKey, peer)
      }
      // Our proofs before anything of ours about these rooms, or the other side
      // drops our join as coming from outside the room. Every time, not once:
      // one of these may be a room we joined after our last proofs went out.
      // The other side ignores rooms already open, so it settles.
      this.shareTopics(peer)
      this.sendProfile(peer)
      if (!peer.presenceShared) {
        peer.presenceShared = true
        this.sendPresence(peer)
      }
      for (const roomKey of added) this.shareRoom(peer, roomKey)
      // Back after a room moved: where it went.
      for (const roomKey of added) this.sendMoves(peer, roomKey)
      if (peer.active) this.rememberPeerPresence(peer)
      this.bumpVersion()
      return
    }

    // Whether they are away, from someone in a room with us. An older build
    // drops this, since it names no room and carries no message.
    if (message.type === 'presence') {
      if (!peer.rooms.length || !this.consumePresenceRate(peer)) return
      const peerId = normalizePeerChatPeerId(peer.id)
      if (!peerId) return
      const idle = message.state === 'idle'
      if (idle === this.idlePeerIds.has(peerId)) return
      if (idle) this.idlePeerIds.add(peerId)
      else this.idlePeerIds.delete(peerId)
      this.bumpVersion()
      return
    }

    if (message.type === 'profile') {
      if (!this.consumeControlRate(peer)) return
      if (message.link && this.link && this.profile.username &&
          checkProfileProof(this.link, message.link, message.avatar || null, peer.key)) {
        const first = !peer.sibling
        peer.sibling = true
        if (!this.siblings.has(peer.id) && this.siblings.size < MAX_SIBLINGS) {
          this.siblings.add(peer.id)
          this.schedulePersist()
        }
        this.rememberDeviceLabel(message.device)
        this.takeSiblingProfile(message.link, message.avatar || null)
        if (first) {
          // Every room this phone is in, once per connection, and how far
          // each is read.
          this.sendRoomsToSibling(peer, this.sharedRoomEntries())
          this.sendReads(peer, [...this.rooms.keys()])
          // And a chat it asked for before it had proved itself here.
          for (const pending of this.listPendingDirectMessages()) {
            if (pending.fromKey && pending.fromKey === peer.key) this.acceptSiblingDirectMessage(pending.roomKey)
          }
          // And where any room it is still in under an old key went.
          for (const roomKey of [...(peer.closedRooms || [])]) {
            if (!this.movedRoomWelcomes(roomKey, peer)) continue
            peer.closedRooms.delete(roomKey)
            if (!peer.rooms.includes(roomKey)) peer.rooms.push(roomKey)
            this.shareRoom(peer, roomKey)
            this.sendMoves(peer, roomKey)
          }
        }
      }
      let changed = false
      // Only as this connection's own key signed it.
      const person = checkPersonProof(message.person, peer.key)
      if (person !== (peer.person || '')) {
        peer.person = person
        changed = true
      }
      const name = normalizeMemberName(message.username)
      if (name && name !== peer.username) {
        peer.username = name
        changed = true
      }
      const bio = normalizePeerChatBio(message.bio)
      const avatar = normalizePeerChatAvatar(message.avatar)
      if (bio !== peer.bio || avatar !== peer.avatar) {
        peer.bio = bio
        peer.avatar = avatar
        changed = true
      }
      for (const roomKey of peer.rooms) {
        const room = this.rooms.get(roomKey)
        if (!room) continue
        if (this.directMessageFrom(room, peer)) {
          room.bio = bio
          room.avatar = avatar
        }
        if (this.rememberRoomMember(room, peer)) changed = true
      }
      if (changed) {
        this.schedulePersist()
        this.bumpVersion()
      }
      if (person) {
        await this.removeLateDevices(peer, person)
        // The direct chats bound to this device are with this person, and
        // whatever this person's chats with them owe this device goes to it.
        this.learnChatPerson(peer)
        this.reachPersonDevice(peer)
      }
      return
    }

    if (message.type === 'dm-invite') {
      if (!this.consumeControlRate(peer)) return
      this.receiveDirectMessageInvite(peer, message)
      return
    }

    // Rooms another of this person's devices is in. Only from a peer that
    // proved it is one on this connection; anything else is dropped.
    if (message.type === 'link-rooms') {
      if (!this.consumeControlRate(peer)) return
      if (!peer.sibling || !this.link || !Array.isArray(message.rooms)) return
      await this.takeSiblingRooms(message.rooms)
      return
    }

    // What another of this person's devices has read. Only from one that
    // proved it is theirs on this connection, on a budget of its own.
    if (message.type === LINK_READ_TYPE) {
      if (!peer.sibling || !this.link || !this.consumeReadRate(peer)) return
      await this.takeSiblingReads(peer, takeReadFrame(message))
      return
    }

    if (message.type === 'dm-blocked') {
      if (!this.consumeControlRate(peer)) return
      const blockedRoomKey = normalizePeerChatRoomKey(message.roomKey)
      const blockedRoom = this.rooms.get(blockedRoomKey)
      // Another of their devices answers for them while a request waits. A
      // chat they took is closed only by the device it is bound to, not by a
      // device of theirs that was handed it later and turned it down.
      if (!this.directMessageFrom(blockedRoom, peer) && !(blockedRoom?.pendingAcceptance && this.fromPartner(blockedRoom, peer))) return
      // Its own flag rather than reusing rejected: a decline can be retried, a
      // block cannot, and the two read differently to the person seeing it.
      blockedRoom.pendingAcceptance = false
      blockedRoom.blockedByPeer = true
      this.mergeDirectChats()
      this.schedulePersist()
      this.bumpVersion()
      return
    }

    if (message.type === 'dm-accept' || message.type === 'dm-reject') {
      if (!this.consumeControlRate(peer)) return
      const directRoomKey = normalizePeerChatRoomKey(message.roomKey)
      const directRoom = this.rooms.get(directRoomKey)
      // The room has to be a conversation with the peer this arrived from, or
      // with the person it proved it is on its own connection. Their identity
      // comes from the handshake, which cannot be claimed.
      if (!directRoomKey || !this.fromPartner(directRoom, peer)) return
      // The name and picture the chat shows are the device's it is bound to,
      // not whichever of theirs answered.
      const bound = this.directMessageFrom(directRoom, peer)
      // A decline from any of their devices counts only while a request
      // waits. A chat they took stays open, even turned down by the device it
      // is bound to: that was a request an older PeerChat kept beside it.
      if (message.type === 'dm-reject' && !directRoom.pendingAcceptance) {
        this.declineOffer(directRoom, peer.key)
        return
      }
      if (message.type === 'dm-accept') {
        if (bound && !directRoom.dmWithKey && peer.key) directRoom.dmWithKey = peer.key
        directRoom.pendingAcceptance = false
        directRoom.rejected = false
        directRoom.blockedByPeer = false
        directRoom.leftByPeer = false
        delete directRoom.leftAt
        delete directRoom.leftByName
        directRoom.backAt = Date.now()
        if (bound) {
          directRoom.name = normalizeMemberName(message.fromUsername) || directRoom.name
          directRoom.bio = normalizePeerChatBio(message.fromBio)
          directRoom.avatar = normalizePeerChatAvatar(message.fromAvatar)
        }
        this.takePartnerTicket(directRoom, message.ticket)
        this.offerRoomToSiblings(directRoomKey)
        this.flushOwnDeviceOutbox(directRoomKey)
        if (bound) this.learnChatPerson(peer)
      } else {
        directRoom.pendingAcceptance = false
        directRoom.rejected = true
      }
      this.directChatsChanged()
      this.schedulePersist()
      this.bumpVersion()
      return
    }

    // Only a room this peer proved it holds the key to on this connection. A
    // join used to count as proof when it named the room by its key, but frames
    // name rooms by topic now, which anyone can know. Both sides send their
    // proofs before their joins, so a join never arrives ahead of its proof.
    const roomKey = normalizePeerChatRoomKey(message.roomKey)
    if (!roomKey || !this.rooms.has(roomKey)) return
    // Who made a room, shown by the secret behind its key, counts from anyone
    // who proved they hold the key, even somebody this phone keeps out of the
    // room. While it has the creator only on somebody's word, that somebody
    // may have removed the very people who can set it right, or moved the room
    // away from them. See replaceCreator.
    if (message.type === 'room-meta' && message.creatorProof && !this.creatorKeyProven(roomKey) &&
        (peer.closedRooms?.has(roomKey) || (peer.rooms.includes(roomKey) && this.isPeerRemovedFromRoom(roomKey, peer)))) {
      if (!this.consumeControlRate(peer)) return
      if (this.takeCreatorProof(roomKey, this.rooms.get(roomKey), message.creatorKey, message.creatorProof, peer)) this.schedulePersist()
    }
    if (!peer.rooms.includes(roomKey)) return
    if (this.moderator.isKicked(peer.id, roomKey)) return

    // Removed by whoever made the room. Nothing else they send counts,
    // including the removal list itself, so this sits above the handlers
    // below.
    if (this.isPeerRemovedFromRoom(roomKey, peer)) return

    // Where a room went when somebody was removed from it, from anyone in it.
    // Each move is checked against the creator key of the room it leaves. See
    // room-move.mjs.
    if (message.type === 'room-moved') {
      if (!this.consumeControlRate(peer) || !Array.isArray(message.moves)) return
      this.takeMoves(roomKey, message.moves, peer)
      return
    }

    // A room's current key, from somebody in it. Only a room whose key carries
    // the mark has a chain, so nobody can give an older room one. Taken once,
    // and passed on to anyone here who may not have it yet.
    if (message.type === 'room-chain') {
      if (!this.consumeControlRate(peer) || !roomRotates(roomKey)) return
      const room = this.rooms.get(roomKey)
      const { chain, taken } = takeKeyGift(room.chain, message)
      if (!taken) return
      room.chain = chain
      this.persistNow()
      this.bumpVersion()
      this.broadcastRoomChain(roomKey, peer)
      return
    }

    // The removal list, from the creator and nobody else. It carries no
    // message id and no encrypted body, so an older build drops it at its
    // first check rather than making anything of it.
    if (message.type === 'room-bans') {
      if (!this.consumeControlRate(peer)) return
      this.receiveRoomBans(roomKey, peer, message.bans, message.signed)
      return
    }

    // A block only closes direct messages. Shared rooms keep working, so this
    // check is scoped to the one-to-one room rather than the peer.
    const incomingRoom = this.rooms.get(roomKey)
    if (incomingRoom.isDM && incomingRoom.dmWith === peer.id && this.isPeerBlocked(peer.id)) return

    if (message.type === 'request-room-meta') {
      if (!this.consumeControlRate(peer)) return
      this.sendRoomMeta(peer, roomKey)
      return
    }

    if (message.type === 'members-list') {
      if (!this.consumeControlRate(peer)) return
      if (this.mergeMembersList(roomKey, message.members)) {
        this.schedulePersist()
        this.bumpVersion()
      }
      return
    }

    if (message.type === 'room-meta') {
      if (!this.consumeControlRate(peer)) return
      const room = this.rooms.get(roomKey)
      // A direct message's name, bio and picture are the other person's, and
      // come from their profile. Their room-meta describes this room as they
      // see it, which is after us: a missing picture taken from it put our own
      // picture on their chat whenever they had none, until their next profile
      // put it back. The desktop has always skipped these.
      if (room?.isDM) return
      if (!room?.isHost) {
        const placeholder = `${roomKey.slice(0, 8)}...`
        const incomingName = normalizePeerChatRoomName(message.name, '')
        let changed = false
        // Once the creator's signed details are here, they are what the room
        // says, and nothing unsigned changes it. See room-details.mjs.
        const signedHeld = Boolean(normalizeRoomDetails(room.details))
        if (!signedHeld && room.name === placeholder && incomingName && incomingName !== placeholder) {
          room.name = incomingName
          changed = true
        }
        if (!signedHeld && !room.bio) {
          const bio = normalizePeerChatBio(message.bio)
          if (bio) {
            room.bio = bio
            changed = true
          }
        }
        if (!signedHeld && !room.link) {
          const link = normalizePeerChatLink(message.link)
          if (link) {
            room.link = link
            changed = true
          }
        }
        if (!signedHeld && !room.avatar) {
          const avatar = normalizePeerChatAvatar(message.avatar)
          if (avatar) {
            room.avatar = avatar
            changed = true
          }
        }
        // The room cannot have been created after the first person in it, so
        // the earliest anyone reports wins. Without this every device showed
        // the day it joined.
        const earliestCreatedAt = earliestPeerChatRoomCreatedAt(room.createdAt, message.createdAt)
        if (earliestCreatedAt && earliestCreatedAt !== room.createdAt) {
          room.createdAt = earliestCreatedAt
          changed = true
        }
        if (!room.createdBy && typeof message.createdBy === 'string') {
          room.createdBy = message.createdBy.slice(0, 200)
          changed = true
        }
        const knewCreator = Boolean(resolvePeerChatCreatorKey(roomKey, room.creatorKey))
        // From anyone, with the secret that made the room's key out of the
        // creator's, which also replaces a creator taken on somebody's word.
        // See room-move.mjs.
        if (this.takeCreatorProof(roomKey, room, message.creatorKey, message.creatorProof, peer)) changed = true
        // Otherwise only from the creator, and only once. The connection is
        // what proves it: whoever is announcing has to be the key they are
        // announcing.
        if (acceptsPeerChatCreatorKey({
          roomKey,
          storedKey: room.creatorKey,
          createdBy: room.createdBy,
          announcedKey: message.creatorKey,
          connectionKey: peer.key
        })) {
          room.creatorKey = normalizePeerChatCreatorKey(message.creatorKey)
          changed = true
        }
        if (!knewCreator && resolvePeerChatCreatorKey(roomKey, room.creatorKey) && this.learnedCreator(roomKey, peer)) {
          changed = true
        }
        // The creator's name, from the creator's own connection and nobody
        // else's: anyone could name anybody.
        if (isPeerChatRoomCreator({ roomKey, storedKey: room.creatorKey, connectionKey: peer.key })) {
          const creatorName = normalizeMemberName(message.createdByName)
          if (creatorName && creatorName !== room.createdByName) {
            room.createdByName = creatorName
            changed = true
          }
        }
        if (message.details && this.takeRoomDetails(roomKey, room, message.details, message.avatar)) {
          changed = true
          // On to everyone else in the room, as they came.
          this.broadcastRoomMeta(roomKey, peer)
        } else if (message.moderation && !normalizeRoomDetails(room.details) && isPeerChatRoomCreator({
          roomKey,
          storedKey: room.creatorKey,
          connectionKey: peer.key
        })) {
          // Unsigned, as an older creator sends them, the room's settings count
          // only from the creator's own connection.
          const moderation = normalizePeerChatModeration(message.moderation, roomKey)
          if (JSON.stringify(moderation) !== JSON.stringify(room.moderation)) {
            room.moderation = moderation
            changed = true
          }
        }
        if (changed) {
          this.schedulePersist()
          this.bumpVersion()
        }
      }
      return
    }

    if (message.type === 'join') {
      if (!this.consumeControlRate(peer)) return
      const room = this.rooms.get(roomKey)
      // Whether the room already counted them as a member, asked before
      // remembering them, so the notice below is for a first arrival rather
      // than for every reconnect.
      const wasMember = Boolean(
        (room?.members || []).find((member) => member.id === peer.id)?.joinedAt
      )
      // An id is no name: phones sent theirs before they had one.
      const announcedName = normalizeMemberName(message.username)
      if (announcedName && announcedName !== peer.id) peer.username = announcedName
      if (Object.hasOwn(message, 'bio')) peer.bio = normalizePeerChatBio(message.bio)
      if (Object.hasOwn(message, 'avatar')) peer.avatar = normalizePeerChatAvatar(message.avatar)
      if (this.rememberRoomMember(room, peer, message.ts)) this.schedulePersist()
      // The other person's ticket for a direct chat comes with their join.
      if (this.fromPartner(room, peer)) this.takePartnerTicket(room, message.ticket)
      if (this.directChatBack(room, peer.id, normalizePeerChatTimestamp(message.ts))) this.mergeDirectChats()
      await this.appendJoinNotice(roomKey, peer, message, wasMember)
      this.sendRoomMeta(peer, roomKey)
      // Not awaited. Sending our history waits on their side to drain, and
      // while it waited nothing else they sent was read: a live message
      // behind a long history was dropped once the queue filled.
      this.syncHistoryToPeerOnce(peer, roomKey).catch(() => {})
      this.bumpVersion()
      return
    }

    // They left this room. The connection stays, for every other room the two
    // of you share, and they prove this one again if they come back.
    if (message.type === 'leave') {
      if (normalizePeerChatPeerId(message.peerId) === peer.id) {
        peer.rooms = peer.rooms.filter((key) => key !== roomKey)
        this.holdPeerPresenceInRoom(peer, roomKey)
        await this.directChatLeft(peer, roomKey, message)
        this.bumpVersion()
      }
      return
    }
    if (message.type === 'sync-system') return

    // A message somebody passed on, in a wrapper an older build drops. Only a
    // signed one counts, and it is its author's, not the sender's.
    if (message.type === 'pass') {
      const inner = message.m
      if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return
      // One this phone asked for comes outside the budget for the ones nobody
      // asked for, once from each neighbour asked. It stops being asked for
      // only once a copy that checks out is kept, so a forged answer does not
      // end the asking. See passOn.
      const wanted = isMessageId(inner.id) ? this.wantedIds.get(inner.id) : null
      const asked = Boolean(wanted) && wanted.sources.includes(peer) && !wanted.answered?.has(peer)
      if (!asked && !this.consumePassRate(peer)) return
      if (asked) (wanted.answered ||= new Set()).add(peer)
      if (inner.type === 'reaction') await this.receiveReaction(peer, roomKey, inner, 'pass')
      else if (inner.type === undefined) await this.receiveChatMessage(peer, roomKey, inner, 'pass')
      return
    }

    // Ids a neighbour has, and ids a neighbour asks for. See passOn.
    if (message.type === 'have' || message.type === 'want') {
      if (!Array.isArray(message.ids)) return
      if (message.type === 'have') this.takeHaves(peer, roomKey, message.ids)
      else this.answerWants(peer, roomKey, message.ids)
      return
    }

    const isReaction = message.type === 'reaction' || message.type === 'sync-reaction'
    if (isReaction) {
      const isSyncReaction = message.type === 'sync-reaction'
      if (isSyncReaction) {
        if (peer.initialSyncCount >= MAX_INITIAL_SYNC_MESSAGES_PER_CONNECTION) return
        peer.initialSyncCount += 1
      } else if (!this.consumeLiveRate(peer)) {
        return
      }
      await this.receiveReaction(peer, roomKey, message, isSyncReaction ? 'sync' : 'live')
      return
    }

    const isSync = message.type === 'sync'
    if (isSync) {
      if (peer.initialSyncCount >= MAX_INITIAL_SYNC_MESSAGES_PER_CONNECTION) return
      peer.initialSyncCount += 1
    } else if (!this.consumeLiveRate(peer)) {
      return
    }
    await this.receiveChatMessage(peer, roomKey, message, isSync ? 'sync' : 'live')
  }

  // Who wrote a message or reaction, or null when it does not count. Signed,
  // it is its author's wherever it came from, once the signature checks out
  // and the key is the one that id's connections proved. Unsigned, as an older
  // build sends, it counts straight from its author's own connection and from
  // nowhere else: somebody else's history used to name any author it liked,
  // which is how a message could be faked.
  authorOf (peer, roomKey, message, via, signed) {
    if (signed === false) return null
    if (signed) {
      if (via === 'live' && signed.author !== peer.key) return null
      if (this.authorKeyConflicts(signed.authorId, signed.author)) return null
      if (via !== 'live' && this.isAuthorRemoved(roomKey, signed.authorId, signed.author)) return null
      if (via !== 'live' && this.moderator.isKicked(signed.authorId, roomKey)) return null
      return signed.authorId
    }
    if (via === 'pass') return null
    if (via === 'sync' && message.sender !== peer.id) return null
    return peer.id
  }

  // Signed history and passed-on messages from before this phone joined are
  // not its to read, as with the history a peer sends, and passed-on ones are
  // for what is being said now.
  arrivesInTime (room, via, ts, signed) {
    if (via === 'live') return true
    if (signed && !room.isHost && Number.isFinite(room.joinedAt) && ts < room.joinedAt) return false
    return via !== 'pass' || ts >= Date.now() - MAX_PASSED_MESSAGE_AGE_MS
  }

  async receiveReaction (peer, roomKey, message, via) {
    const room = this.rooms.get(roomKey)
    if (!room) return
    const signed = readSignedReaction(message, wireTopic(roomKey))
    const authorId = this.authorOf(peer, roomKey, message, via, signed)
    if (!authorId) return
    const source = signed ? signed.header : message
    const entry = normalizePeerChatReaction({
      type: 'reaction',
      id: message.id,
      msgId: source.msgId,
      emoji: source.emoji,
      sender: authorId,
      sn: source.sn || (via === 'live' ? peer.username : '') || authorId,
      ts: source.ts
    })
    if (!entry || !this.arrivesInTime(room, via, entry.ts, signed)) return
    if (!(await this.takeMessageId(roomKey, entry.id, via))) return
    if (via === 'pass' && !this.consumeAuthorRate(roomKey, authorId)) return
    if (signed) Object.assign(entry, { ak: message.ak, h: message.h, as: message.as })
    await this.keepIncoming(roomKey, entry)
    if (signed && via !== 'sync') this.passOn(roomKey, entry, peer)
  }

  async receiveChatMessage (peer, roomKey, message, via) {
    const room = this.rooms.get(roomKey)
    if (!room) return
    const signed = readSignedMessage(message, wireTopic(roomKey))
    const authorId = this.authorOf(peer, roomKey, message, via, signed)
    if (!authorId) return

    const ts = normalizePeerChatTimestamp(signed ? signed.header.ts : message.ts)
    if (!this.arrivesInTime(room, via, ts, signed)) return
    if (typeof message.id !== 'string' || message.id.length > 128 || !(await this.takeMessageId(roomKey, message.id, via))) return
    // A copy that comes again from another neighbour stops above, so this
    // counts each message once.
    if (via === 'pass' && !this.consumeAuthorRate(roomKey, authorId)) return

    let plaintext
    try {
      plaintext = decryptPeerChatMessage(message, roomKey, this.openingKey(roomKey, message.e))
    } catch {
      return
    }
    if (!plaintext) return

    const decodedPayload = decodeMessagePayload(plaintext)
    const normalizedMessage = normalizePeerChatMessage(decodedPayload.text)
    if (!normalizedMessage) return
    const source = signed ? signed.header : message
    const sn = normalizeMemberName(source.sn) || (via === 'live' ? peer.username : '') || authorId
    const settings = this.moderationFor(room)
    const check = (text, options = {}) => via === 'sync'
      ? checkPeerChatContent(text, settings)
      : this.moderator.checkMessage(authorId, roomKey, text, { settings, ...options })
    let moderation = check(normalizedMessage)
    // A file's name shows in the chat list, a search and a notification, so
    // in a group it goes through the room's filters as words do, counted once
    // for spam with them. A direct message skips them (moderationFor). In a
    // room whose keys rotate the name is inside the body.
    const named = normalizePeerChatAttachment({
      message: normalizedMessage,
      fileName: decodedPayload.fileName || source.fileName
    })
    if (named && !moderation.flagged && moderation.allowed !== false) moderation = check(named.fileName, { checkSpam: false })
    if (moderation.flagged || moderation.allowed === false) {
      await this.appendModerationNotice(roomKey, message.id, via === 'live' ? peer : { id: authorId, username: sn }, {
        action: moderation.action || 'warn',
        reason: moderation.reason
      }, ts)
      return
    }

    // A signed body is kept as it came, so it can go on and still check out,
    // and a preview the room's filters hold back is left out when it is read.
    // An unsigned one is sealed again without it, as before.
    let sealed = { ct: message.ct, iv: message.iv, tag: message.tag }
    if (!signed) {
      const safePreview = this.sanitizeModeratedPreview(decodedPayload.preview, this.moderationFor(room))
      const safePlaintext = encodeMessagePayload(normalizedMessage, safePreview, decodedPayload.fileKey, decodedPayload)
      // Kept under the hour it came sealed with, if it had one.
      if (safePlaintext !== plaintext) sealed = encryptPeerChatMessage(safePlaintext, roomKey, this.openingKey(roomKey, message.e))
    }

    // In a room whose keys rotate these are inside the body, and read from it.
    const normalizedReply = normalizePeerChatReply(source.replyTo)
    const attachment = normalizePeerChatAttachment({
      message: normalizedMessage,
      fileName: source.fileName,
      fileSize: source.fileSize,
      fileEnc: source.fileEnc
    })
    const entry = {
      id: message.id,
      sender: authorId,
      sn,
      ...sealed,
      ...(Number.isSafeInteger(message.e) && { e: message.e }),
      ...(normalizedReply && { replyTo: normalizedReply }),
      ...(attachment || {}),
      ...(source.fwd === true && { fwd: true }),
      ts,
      ...(signed && { ak: message.ak, h: message.h, as: message.as })
    }
    await this.keepIncoming(roomKey, entry)
    if (this.directChatBack(room, authorId, ts)) this.bumpVersion()
    if (signed && via !== 'sync') this.passOn(roomKey, entry, peer)
  }

  // One that could not be kept is taken when somebody passes it on again.
  async keepIncoming (roomKey, entry) {
    try {
      await this.appendEntry(roomKey, entry)
    } catch (error) {
      this.seenIds.get(roomKey)?.delete(entry.id)
      throw error
    }
  }

  // A signed message or reaction, sent on once to everyone else here who
  // passes messages on, but not back where it came from or to its author.
  // A copy a neighbour already has stops at its first check, so a message
  // crosses the room in a few steps. It goes in a wrapper an older build
  // drops, and only to peers whose handshake said they take it.
  //
  // Ids first: to a peer whose handshake said it takes them (have: true), only
  // the message's id goes, in a batch, and the peer asks for the message itself
  // if it does not have it yet (want), from whichever neighbour told it first.
  // Sending the whole message on every connection meant a device took in a copy
  // from each of its connections, about a hundred in a big room. Now it takes
  // the message once, and an id from the rest. An older build gets the whole
  // message as before.
  passOn (roomKey, entry, fromPeer) {
    if (!entry?.as) return
    this.rememberPass(roomKey, entry)
    const frame = { type: 'pass', roomKey, m: entry }
    for (const peer of this.peers.values()) {
      if (peer === fromPeer || !peer.passes || !peer.rooms.includes(roomKey)) continue
      if (peer.key === entry.ak || this.isPeerRemovedFromRoom(roomKey, peer)) continue
      if (peer.haves) {
        if (!peer.heardIds?.has(entry.id)) this.announceId(peer, roomKey, entry.id)
        continue
      }
      this.sendToPeer(peer, frame)
    }
  }

  // Kept for ten minutes, as long as a message is passed on at all, for anyone
  // who asks for it by id.
  rememberPass (roomKey, entry) {
    const now = Date.now()
    this.recentPasses.delete(entry.id)
    this.recentPasses.set(entry.id, { roomKey, entry, at: now })
    for (const [id, kept] of this.recentPasses) {
      if (this.recentPasses.size <= MAX_REMEMBERED_PASSES && now - kept.at < MAX_PASSED_MESSAGE_AGE_MS) break
      this.recentPasses.delete(id)
    }
  }

  announceId (peer, roomKey, id) {
    if (!peer.haveQueue) peer.haveQueue = new Map()
    const ids = peer.haveQueue.get(roomKey) || []
    ids.push(id)
    peer.haveQueue.set(roomKey, ids)
    if (peer.haveTimer) return
    peer.haveTimer = setTimeout(() => {
      peer.haveTimer = null
      const queue = peer.haveQueue
      peer.haveQueue = new Map()
      if (peer.connection.destroyed || this.closed) return
      for (const [key, list] of queue) {
        for (let index = 0; index < list.length; index += MAX_IDS_PER_FRAME) {
          this.sendToPeer(peer, { type: 'have', roomKey: key, ids: list.slice(index, index + MAX_IDS_PER_FRAME) })
        }
      }
    }, HAVE_BATCH_MS)
    peer.haveTimer.unref?.()
  }

  // A budget of ids per connection a minute, for what neighbours say they have
  // and what they ask for.
  consumeIdRate (peer, field, count, max) {
    const now = Date.now()
    if (!peer[field] || now >= peer[field].resetsAt) peer[field] = { count: 0, resetsAt: now + LIVE_RATE_WINDOW_MS }
    if (peer[field].count + count > max) return false
    peer[field].count += count
    return true
  }

  // Ids a neighbour has: anything new is asked for, from the first one to say
  // so, and the rest are kept as the next to ask.
  takeHaves (peer, roomKey, ids) {
    const list = ids.filter(isMessageId).slice(0, MAX_IDS_PER_FRAME)
    if (!list.length || !this.consumeIdRate(peer, 'haveRate', list.length, MAX_HAVE_IDS_PER_WINDOW)) return
    if (!peer.heardIds) peer.heardIds = new Set()
    const seen = this.seenIds.get(roomKey)
    const ask = []
    const now = Date.now()
    for (const id of list) {
      peer.heardIds.add(id)
      if (peer.heardIds.size > MAX_IDS_HEARD_PER_PEER) peer.heardIds.delete(peer.heardIds.values().next().value)
      if (seen?.has(id)) continue
      const wanted = this.wantedIds.get(id)
      if (wanted) {
        if (!wanted.sources.includes(peer)) wanted.sources.push(peer)
        continue
      }
      if (this.wantedIds.size >= MAX_WANTED) continue
      // Within what one connection and one room may have waiting, so neither
      // crowds out the rest.
      const inRoom = this.wantedPerRoom.get(roomKey) || 0
      if ((peer.wanting || 0) >= MAX_WANTED_PER_CONNECTION || inRoom >= MAX_WANTED_PER_ROOM) continue
      this.wantedIds.set(id, { roomKey, sources: [peer], asked: 0, askedAt: now, since: now })
      peer.wanting = (peer.wanting || 0) + 1
      this.wantedPerRoom.set(roomKey, inRoom + 1)
      ask.push(id)
    }
    if (ask.length) this.sendToPeer(peer, { type: 'want', roomKey, ids: ask })
    if (this.wantedIds.size && !this.wantTimer) {
      this.wantTimer = setInterval(() => this.retryWants(), 1000)
      this.wantTimer.unref?.()
    }
  }

  // A message asked for that has not come: the next neighbour that has it is
  // asked, until none is left or it has been too long.
  retryWants () {
    const now = Date.now()
    for (const [id, wanted] of this.wantedIds) {
      if (this.seenIds.get(wanted.roomKey)?.has(id) || now - wanted.since > WANT_GIVE_UP_MS) {
        this.forgetWanted(id, wanted)
        continue
      }
      if (now - wanted.askedAt < WANT_RETRY_MS) continue
      let next = wanted.asked + 1
      while (next < wanted.sources.length && (wanted.sources[next].connection.destroyed || !wanted.sources[next].rooms.includes(wanted.roomKey))) next += 1
      if (next >= wanted.sources.length) {
        this.forgetWanted(id, wanted)
        continue
      }
      wanted.asked = next
      wanted.askedAt = now
      this.sendToPeer(wanted.sources[next], { type: 'want', roomKey: wanted.roomKey, ids: [id] })
    }
    if (!this.wantedIds.size && this.wantTimer) {
      clearInterval(this.wantTimer)
      this.wantTimer = null
    }
  }

  // An id no longer waited for, off the count of the connection that first
  // had it, which is the one that put it there, and of its room.
  forgetWanted (id, wanted) {
    this.wantedIds.delete(id)
    const first = wanted.sources[0]
    if (first?.wanting > 0) first.wanting -= 1
    const left = (this.wantedPerRoom.get(wanted.roomKey) || 0) - 1
    if (left > 0) this.wantedPerRoom.set(wanted.roomKey, left)
    else this.wantedPerRoom.delete(wanted.roomKey)
  }

  // Messages a neighbour asked this phone for, which it passed on lately.
  answerWants (peer, roomKey, ids) {
    const list = ids.filter(isMessageId).slice(0, MAX_IDS_PER_FRAME)
    if (!list.length || !this.consumeIdRate(peer, 'wantRate', list.length, MAX_WANT_IDS_PER_WINDOW)) return
    for (const id of list) {
      const kept = this.recentPasses.get(id)
      if (!kept || kept.roomKey !== roomKey) continue
      this.sendToPeer(peer, { type: 'pass', roomKey, m: kept.entry })
    }
  }

  consumePassRate (peer) {
    const now = Date.now()
    if (!peer.passRate || now >= peer.passRate.resetsAt) {
      peer.passRate = { count: 1, resetsAt: now + LIVE_RATE_WINDOW_MS }
      return true
    }
    if (peer.passRate.count >= MAX_PASSED_MESSAGES_PER_WINDOW) return false
    peer.passRate.count += 1
    return true
  }

  // Each person's limit, whichever connection their messages come through. A
  // limit per connection would block a neighbour who passes on a busy room.
  consumeAuthorRate (roomKey, authorId) {
    const key = `${roomKey}:${authorId}`
    const now = Date.now()
    const rate = this.authorRates.get(key)
    if (!rate || now >= rate.resetsAt) {
      this.authorRates.delete(key)
      this.authorRates.set(key, { count: 1, resetsAt: now + LIVE_RATE_WINDOW_MS })
      if (this.authorRates.size > MAX_AUTHOR_RATES) this.authorRates.delete(this.authorRates.keys().next().value)
      return true
    }
    if (rate.count >= MAX_LIVE_MESSAGES_PER_WINDOW) return false
    rate.count += 1
    return true
  }

  rememberProvenKey (id, key) {
    if (!id || !key) return
    this.provenKeys.delete(id)
    this.provenKeys.set(id, key)
    if (this.provenKeys.size > MAX_PROVEN_KEYS) this.provenKeys.delete(this.provenKeys.keys().next().value)
  }

  // A short id is 32 bits, so a key can be ground to match somebody's. A
  // signature from any key but the one that id's connections proved, or ours
  // for our own id, is not theirs.
  authorKeyConflicts (authorId, authorKey) {
    if (authorId === this.localId) return authorKey !== this.localKey
    const proven = this.provenKeys.get(authorId)
    if (proven && proven !== authorKey) return true
    for (const peer of this.peers.values()) {
      if (peer.id === authorId && peer.key && peer.key !== authorKey && !peer.connection?.destroyed) return true
    }
    return false
  }

  isAuthorRemoved (roomKey, authorId, authorKey) {
    const room = this.rooms.get(roomKey)
    if (!room?.bans?.length) return false
    return isPeerChatPeerBanned(room.bans, { peerId: authorId, connectionKey: authorKey })
  }

  consumeLiveRate (peer) {
    const now = Date.now()
    if (now >= peer.liveRate.resetsAt) {
      peer.liveRate = { count: 1, resetsAt: now + LIVE_RATE_WINDOW_MS }
      return true
    }
    if (peer.liveRate.count >= MAX_LIVE_MESSAGES_PER_WINDOW) return false
    peer.liveRate.count += 1
    return true
  }

  consumeControlRate (peer) {
    const now = Date.now()
    if (now >= peer.controlRate.resetsAt) {
      peer.controlRate = { count: 1, resetsAt: now + LIVE_RATE_WINDOW_MS }
      return true
    }
    if (peer.controlRate.count >= MAX_CONTROL_MESSAGES_PER_WINDOW) return false
    peer.controlRate.count += 1
    return true
  }

  consumePresenceRate (peer) {
    const now = Date.now()
    if (!peer.presenceRate || now >= peer.presenceRate.resetsAt) {
      peer.presenceRate = { count: 1, resetsAt: now + LIVE_RATE_WINDOW_MS }
      return true
    }
    if (peer.presenceRate.count >= MAX_PRESENCE_FRAMES_PER_WINDOW) return false
    peer.presenceRate.count += 1
    return true
  }

  consumeTopicRate (peer) {
    const now = Date.now()
    if (!peer.topicRate || now >= peer.topicRate.resetsAt) {
      peer.topicRate = { count: 1, resetsAt: now + LIVE_RATE_WINDOW_MS }
      return true
    }
    if (peer.topicRate.count >= MAX_TOPIC_FRAMES_PER_WINDOW) return false
    peer.topicRate.count += 1
    return true
  }

  // Everyone who has been in the room, not just whoever we have seen ourselves.
  // Without this a phone only ever lists the handful of peers it is connected
  // to, while desktop shows the whole room.
  shareMembers (peer, roomKey) {
    const room = this.rooms.get(roomKey)
    const members = (room?.members || [])
      .filter((member) => member?.id && member?.username)
      .sort((left, right) => (Number.isFinite(right.joinedAt) ? right.joinedAt : 0) - (Number.isFinite(left.joinedAt) ? left.joinedAt : 0))
      .slice(0, MAX_SHARED_MEMBERS)
    if (members.length === 0) return

    let batch = {}
    let bytes = 0
    const flush = () => {
      if (Object.keys(batch).length === 0) return
      this.sendToPeer(peer, { type: 'members-list', roomKey, members: batch })
      batch = {}
      bytes = 0
    }

    for (const member of members) {
      if (!member.id || !member.username) continue
      let entry = {
        username: member.username,
        bio: member.bio || '',
        avatar: member.avatar || null,
        ...(Number.isFinite(member.joinedAt) && { joinedAt: member.joinedAt })
      }
      let size = member.id.length + JSON.stringify(entry).length
      if (size > MEMBERS_LIST_MAX_BYTES) {
        // One picture too big to travel on its own. Send the person without it
        // rather than dropping them from the room.
        entry = { ...entry, avatar: null }
        size = member.id.length + JSON.stringify(entry).length
      }
      if (bytes + size > MEMBERS_LIST_MAX_BYTES) flush()
      batch[member.id] = entry
      bytes += size
    }
    flush()
  }

  mergeMembersList (roomKey, incoming) {
    const room = this.rooms.get(roomKey)
    if (!room || !incoming || typeof incoming !== 'object') return false

    const members = Array.isArray(room.members) ? [...room.members] : []
    const indexById = new Map(members.map((member, index) => [member.id, index]))
    let pictures = members.filter((member) => member.avatar).length
    // A picture from someone else's list, while the room has room for one.
    const listedPicture = (value) => {
      if (pictures >= MAX_LISTED_PICTURES) return null
      const avatar = normalizePeerChatAvatar(value?.avatar)
      if (avatar) pictures++
      return avatar
    }
    let changed = false
    let added = 0

    for (const [rawId, value] of Object.entries(incoming)) {
      const id = normalizePeerChatPeerId(rawId)
      const username = normalizeMemberName(value?.username)
      if (!id || !username || id === this.localId) continue
      // Somebody removed is not in the room, so a list relayed by anyone who
      // has not heard yet cannot put them back into it.
      if (this.isPeerIdRemovedFromRoom(roomKey, id)) continue

      const index = indexById.get(id) ?? -1
      if (index >= 0) {
        // Someone lifted out of the feed arrives with a name and nothing else.
        // Fill the gaps from a peer that knows them, but never overwrite what
        // we have seen from that person directly.
        const existing = members[index]
        const avatar = existing.avatar || listedPicture(value)
        const bio = existing.bio || normalizePeerChatBio(value?.bio)
        if (avatar === existing.avatar && bio === existing.bio) continue
        members[index] = { ...existing, avatar, bio }
        changed = true
        continue
      }

      if (added >= MAX_SHARED_MEMBERS || members.length >= MAX_STORED_MEMBERS) continue
      added++
      // joinedAt is deliberately not taken from a third party. It decides which
      // history a peer is sent, and only that peer gets to announce it.
      indexById.set(id, members.length)
      members.push({
        id,
        username,
        bio: normalizePeerChatBio(value?.bio),
        avatar: listedPicture(value)
      })
      changed = true
    }

    if (!changed) return false
    room.members = members
    return true
  }

  shareRoom (peer, roomKey) {
    // Room metadata before the removals, because it carries the creator key
    // and a removal is only believed from the connection whose key that is.
    // Sent first, the list arrived before there was anything to check it
    // against and was dropped, so somebody who left and rejoined found the
    // room open again.
    this.sendRoomMeta(peer, roomKey)
    this.sendRoomBans(peer, roomKey)

    // One connection carries every room two people share, so a removal stops
    // that room and leaves the rest alone. Dropping the connection instead
    // took them offline everywhere the two of you met.
    if (this.isPeerRemovedFromRoom(roomKey, peer)) return

    // The current key ahead of the history, which it is needed to read.
    this.sendRoomChain(peer, roomKey)
    this.shareMembers(peer, roomKey)
    this.sendJoin(peer, roomKey)
    this.syncHistoryToPeerOnce(peer, roomKey).catch(() => {})
  }

  // Only with a name. Onboarding joins the welcome room before the name is
  // saved, and this used to go out with the phone's id in its place, which
  // every desktop then wrote into the room as "ac368f46 joined".
  sendJoin (peer, roomKey) {
    const name = this.myName()
    if (!name) return
    const room = this.rooms.get(roomKey)
    // In a direct chat, this person's ticket for it goes to the other
    // person's devices, chats from before tickets included. See dmTicket.
    const ticket = room?.isDM && this.link && !peer.sibling && !this.isOwnDevice(peer.id) ? dmTicket(this.link, roomKey) : ''
    this.sendToPeer(peer, {
      type: 'join',
      roomKey,
      peerId: this.localId,
      username: name,
      bio: this.profile.bio || '',
      avatar: this.profile.avatar || null,
      // By topic, like the room itself: an id is sent as it is.
      id: `${wireTopic(roomKey)}-${this.localId}-join-${Date.now()}`,
      ts: roomJoinTime(room),
      ...(ticket && { ticket })
    })
  }

  // Once there is a name, everyone already connected hears the join that was
  // held back, as desktop does when its profile is saved.
  announceJoins () {
    for (const peer of this.peers.values()) {
      for (const roomKey of peer.rooms) {
        if (!this.rooms.has(roomKey) || this.isPeerRemovedFromRoom(roomKey, peer)) continue
        this.sendJoin(peer, roomKey)
      }
    }
  }

  announceRoom (roomKey) {
    for (const peer of this.peers.values()) {
      this.shareTopics(peer)
      if (peer.rooms.includes(roomKey)) this.shareRoom(peer, roomKey)
    }
  }

  // Every room this phone is in, by topic, each with a proof that it holds the
  // key, made for this connection alone. The other side opens a room to us
  // when the proof checks out, and nothing else does it: anyone watching the
  // DHT knows the topics.
  shareTopics (peer) {
    const { handshakeHash, publicKey } = peer.connection
    const rooms = []
    for (const [topic, roomKey] of this.discoveryKeys) {
      const proof = roomProof(roomKey, handshakeHash, publicKey)
      if (proof) rooms.push({ topic, proof })
      if (rooms.length === MAX_ANNOUNCED_TOPICS) break
    }
    // pass: takes messages passed on. have: takes their ids first and asks
    // for what it lacks. move: takes a room's move to a new key. An older
    // build ignores all three and never gets any of them. devices: shows one
    // of this person's other devices that this is one too.
    const devices = this.link ? devicesProof(this.link, handshakeHash, publicKey) : ''
    this.sendToPeer(peer, { type: 'topics', rooms, pass: true, have: true, move: true, ...(devices && { devices }) })
  }

  sendProfile (peer) {
    if (!this.profile.username) return
    const proof = makeProfileProof(this.link, this.profile, this.localKey)
    const person = this.link ? makePersonProof(this.link, this.localKey) : null
    this.sendToPeer(peer, {
      type: 'profile',
      peerId: this.localId,
      username: this.myName(),
      bio: this.profile.bio || '',
      avatar: this.profile.avatar || null,
      rooms: peer.rooms,
      // This device's label, and a proof only this person's other devices
      // can check. Apps without either ignore them.
      ...(proof && { device: this.device.label || '', link: proof }),
      // For anyone: which person this device is, so removing one of their
      // devices removes them all (person-proof.mjs).
      ...(person && { person })
    })
  }

  // The label another of this person's devices goes by, so no new one is
  // given it.
  rememberDeviceLabel (label) {
    const value = normalizeLabel(label)
    if (!value || this.deviceLabels.includes(value)) return
    this.deviceLabels = mergeLabels(this.deviceLabels, [value])
    this.schedulePersist()
  }

  // A profile from another of this person's devices: the labels it knows, and
  // its name, bio and picture when they were set after ours.
  takeSiblingProfile (proof, avatar) {
    const labels = mergeLabels(this.link.labels, proof.labels)
    const labelsChanged = labels.join() !== mergeLabels(this.link.labels).join()
    if (labelsChanged) this.link = { ...this.link, labels }
    const newer = proof.at > (this.profile.at || 0)
    if (newer) this.adoptProfile({ username: proof.name, bio: proof.bio, avatar, at: proof.at })
    if (!labelsChanged && !newer) return
    this.schedulePersist()
    if (!newer) return
    this.bumpVersion()
    for (const peer of this.peers.values()) this.sendProfile(peer)
  }

  adoptProfile ({ username, bio, avatar, at }) {
    this.profile = {
      ...this.profile,
      username,
      bio: normalizePeerChatBio(bio),
      avatar: normalizePeerChatAvatar(avatar),
      at: Number.isSafeInteger(at) && at > 0 ? at : 0
    }
  }

  /**
   * A room as another of this person's devices takes it, with its key. Null
   * for one not worth having there: one this phone was removed from, and a
   * direct conversation the other person has not accepted, declined or
   * blocked, which would only send them a second request.
   */
  sharedRoomEntry (room) {
    // A room that moved is where it went now.
    if (!room || room.movedTo || this.isRemovedFromRoom(room.roomKey)) return null
    if (room.isDM && (room.pendingAcceptance || room.rejected || room.blockedByPeer || !room.dmWith)) return null
    return {
      roomKey: room.roomKey,
      name: room.name,
      bio: room.bio,
      link: room.link,
      isDM: room.isDM === true,
      dmWith: room.dmWith || '',
      // Who a direct chat is with, so the other device shows it with the
      // person's other chats and can hand it to their devices that lack it.
      ...(room.isDM && room.dmWithKey && { dmWithKey: room.dmWithKey }),
      ...(room.isDM && room.dmPerson && { dmPerson: room.dmPerson }),
      ...(room.isDM && room.partnerTicket && { partnerTicket: room.partnerTicket }),
      createdAt: room.createdAt,
      joinedAt: room.joinedAt || 0,
      createdBy: room.createdBy || (room.isHost ? this.localId : ''),
      createdByName: room.createdByName || '',
      creatorKey: room.creatorKey || '',
      ...(this.creatorProofFor(room.roomKey) && { creatorProof: this.creatorProofFor(room.roomKey) }),
      // The person's other device reads the room's history as this one does.
      ...(this.roomChainFor(room.roomKey) && { chain: this.roomChainFor(room.roomKey) })
    }
  }

  sharedRoomEntries () {
    return [...this.rooms.values()].map((room) => this.sharedRoomEntry(room)).filter(Boolean)
  }

  /**
   * For a transfer to another of this person's devices: the link, the label
   * the other device takes, the profile and every room with its key. The link
   * is made here the first time, which makes this phone the device the name
   * was made on. Null until a name is set.
   */
  exportTransfer ({ targetType = 'desktop' } = {}) {
    if (!this.profile.username) return null
    if (!this.link) this.link = createLink('mobile')
    const rooms = this.sharedRoomEntries()
    // The lowest one free among the devices seen, this one's too. Nothing is
    // kept for it: a transfer never used leaves its number free, and one sent
    // to the same device again carries the same label.
    const label = nextLabel([...this.deviceLabels, this.device.label], targetType === 'mobile' ? 'mobile' : 'desktop')
    this.persistNow()
    this.joinDevicesTopic()
    return makeTransfer({ link: this.link, label, profile: this.profile, rooms })
  }

  joinDevicesTopic () {
    const topic = devicesTopic(this.link)
    const hex = topic ? b4a.toString(topic, 'hex') : ''
    if (this.closed || hex === this.devicesTopicHex) return
    if (this.devicesTopicHex) {
      Promise.resolve(this.sdk.leave?.(b4a.from(this.devicesTopicHex, 'hex'))).catch(() => {})
    }
    this.devicesTopicHex = hex
    if (!topic) return
    try {
      this.sdk.join(topic, { client: true, server: true })
    } catch (error) {
      console.warn('[peerchat] Could not look for your other devices:', error?.message || error)
    }
  }

  /**
   * Puts a transfer from another of this person's devices in place and returns
   * the rooms it added. A phone holding another link, or none, takes the
   * person's link, name and the label it was given. One already holding this
   * link keeps its label and takes the name only when it is newer.
   */
  applyTransfer (transfer) {
    const sameLink = Boolean(this.link) && linkId(this.link) === linkId(transfer.link)
    if (!sameLink) {
      // Devices proven with the old link are not this person's any more,
      // and nor are the labels they went by.
      this.siblings.clear()
      this.deviceLabels = []
      this.link = { ...transfer.link, labels: mergeLabels(transfer.link.labels, [transfer.label]) }
      this.device = { label: transfer.label }
      if (transfer.profile) this.adoptProfile(transfer.profile)
    } else {
      this.link = { ...this.link, labels: mergeLabels(this.link.labels, transfer.link.labels) }
      // Sent again with a lower number than this device has, as one an
      // earlier PeerChat numbered too high gets when the person sends again.
      if (takesLowerLabel(this.device.label, transfer.label)) this.device = { label: transfer.label }
      if (transfer.profile && transfer.profile.at > (this.profile.at || 0)) this.adoptProfile(transfer.profile)
    }

    const added = this.addRooms(transfer.rooms)
    this.schedulePersist()
    this.joinDevicesTopic()
    this.bumpVersion()
    return added
  }

  /**
   * Adds rooms from another of this person's devices and returns the new ones.
   * A room left here stays left.
   */
  addRooms (rooms) {
    const added = []
    for (const room of rooms) {
      const existing = this.rooms.get(room.roomKey)
      if (existing) {
        // Open on another of this person's devices: a request for it here is
        // answered already.
        this.pendingDirectMessages.delete(room.roomKey)
        // What that device knows of who a direct chat is with, where this one
        // does not know it yet.
        if (existing.isDM && room.isDM && existing.dmWith === room.dmWith) {
          if (room.dmWithKey && !existing.dmWithKey) existing.dmWithKey = room.dmWithKey
          if (room.dmPerson && !existing.dmPerson && existing.dmWithKey === room.dmWithKey) existing.dmPerson = room.dmPerson
          if (room.partnerTicket && !existing.partnerTicket) existing.partnerTicket = room.partnerTicket
        }
        if (room.creatorKey && !existing.creatorKey) existing.creatorKey = room.creatorKey
        // With the secret behind the room key, as from anyone in the room: it
        // fills in what was missing, or replaces a creator this phone took on
        // somebody's word.
        if (room.creatorProof) this.takeCreatorProof(room.roomKey, existing, room.creatorKey, room.creatorProof)
        if (room.chain && roomRotates(room.roomKey)) existing.chain = earlierKeyChain(existing.chain, room.chain)
        continue
      }
      if (this.leftRooms.has(room.roomKey)) continue
      if (this.activeRoomCount() >= MAX_ROOMS) break
      const now = Date.now()
      this.rooms.set(room.roomKey, {
        roomKey: room.roomKey,
        name: normalizePeerChatRoomName(room.name, `${room.roomKey.slice(0, 8)}...`),
        bio: normalizePeerChatBio(room.bio),
        link: normalizePeerChatLink(room.link),
        avatar: null,
        isDM: room.isDM,
        dmWith: room.isDM ? room.dmWith : null,
        ...(room.dmWithKey && { dmWithKey: room.dmWithKey }),
        ...(room.dmPerson && { dmPerson: room.dmPerson }),
        ...(room.partnerTicket && { partnerTicket: room.partnerTicket }),
        pendingAcceptance: false,
        rejected: false,
        isHost: Boolean(room.creatorKey) && room.creatorKey === this.localKey,
        isPinned: false,
        isMuted: false,
        createdAt: room.createdAt || now,
        // Joined as of when the person joined, so peers send this phone the
        // history since then.
        joinedAt: room.joinedAt || room.createdAt || now,
        createdBy: room.createdBy,
        creatorKey: room.creatorKey,
        ...(room.creatorProof && checkCreatorProof(room.roomKey, room.creatorKey, room.creatorProof) && { creatorProof: room.creatorProof }),
        bans: [],
        ...(room.chain && roomRotates(room.roomKey) && { chain: room.chain }),
        createdByName: normalizeMemberName(room.createdByName),
        moderation: { ...DEFAULT_PEERCHAT_MODERATION },
        lastMessage: null,
        unreadCount: 0,
        unreadMentions: 0,
        lastReadTs: now,
        members: []
      })
      this.pendingDirectMessages.delete(room.roomKey)
      added.push(room.roomKey)
    }
    return added
  }

  // Rooms go only to a peer whose profile proved, on its own connection, that
  // it is another of this person's devices.
  sendRoomsToSibling (peer, rooms) {
    if (!peer?.sibling) return
    // Never a room that device was removed from, under its key now or one from
    // before a move: a stolen phone removed from a room would get the new key
    // from its owner's other devices.
    const allowed = rooms.filter((entry) =>
      ![...this.roomsBefore(entry.roomKey), entry.roomKey].some((key) => this.isPeerRemovedFromRoom(key, peer)))
    if (!allowed.length) return
    this.sendToPeer(peer, { type: 'link-rooms', rooms: allowed })
  }

  // A room joined here goes to this person's other devices that are online.
  // The rest get it with every room the next time they connect.
  offerRoomToSiblings (roomKey) {
    const entry = this.sharedRoomEntry(this.rooms.get(roomKey))
    if (!entry) return
    for (const peer of this.peers.values()) {
      if (peer.sibling && !peer.connection.destroyed) this.sendRoomsToSibling(peer, [entry])
    }
  }

  // A chat read here as far as a message's time: kept, and told to the
  // person's other devices.
  readTo (roomKey, at) {
    const room = this.rooms.get(roomKey)
    if (!room) return
    const next = laterRead(room.readUpTo, at)
    if (next === readTime(room.readUpTo)) return
    room.readUpTo = next
    this.schedulePersist()
    this.readChanged(roomKey)
  }

  // How far a chat is read goes to the person's other devices that are
  // online, a moment later and many chats at once, but not back to the one
  // it came from. The rest hear it when they next connect (sendReads).
  readChanged (roomKey, from = null) {
    const source = this.readsDue.has(roomKey) && this.readsDue.get(roomKey) !== from ? null : from
    this.readsDue.set(roomKey, source)
    if (this.readsTimer || this.closed) return
    this.readsTimer = setTimeout(() => {
      this.readsTimer = null
      this.sendDueReads()
    }, READ_SEND_DELAY_MS)
    this.readsTimer.unref?.()
  }

  sendDueReads () {
    const due = [...this.readsDue]
    this.readsDue.clear()
    for (const peer of this.peers.values()) {
      if (!peer.sibling || this.isPeerGone(peer)) continue
      this.sendReads(peer, due.filter(([, from]) => from !== peer).map(([roomKey]) => roomKey))
    }
  }

  // How far each of these chats is read, to one of the person's devices. A
  // chat that moved or shows in another goes as that one.
  sendReads (peer, roomKeys) {
    if (!peer?.sibling || !this.link) return
    const reads = []
    for (const roomKey of roomKeys) {
      const room = this.rooms.get(roomKey)
      if (!room || room.movedTo || room.mergedInto || !readTime(room.readUpTo)) continue
      reads.push([wireTopic(roomKey), room.readUpTo])
    }
    for (const frame of readFrames(reads)) this.sendToPeer(peer, frame)
  }

  consumeReadRate (peer) {
    const now = Date.now()
    if (!peer.readRate || now >= peer.readRate.resetsAt) {
      peer.readRate = { count: 1, resetsAt: now + LIVE_RATE_WINDOW_MS }
      return true
    }
    if (peer.readRate.count >= MAX_READ_FRAMES_PER_WINDOW) return false
    peer.readRate.count += 1
    return true
  }

  // Chats read as far as these times on another of the person's devices are
  // read here as far, and what came after stays unread. A chat this phone
  // does not have is skipped, and nothing ever becomes unread from this.
  async takeSiblingReads (peer, reads) {
    let changed = false
    for (const [topic, at] of reads) {
      const roomKey = this.discoveryKeys.get(topic)
      if (!roomKey || !this.rooms.has(roomKey)) continue
      const shown = this.finalRoomKey(roomKey)
      const room = this.rooms.get(shown)
      if (!room || at <= readTime(room.readUpTo)) continue
      room.readUpTo = at
      // What comes in from before this is not news (updateUnreadState), but
      // no later than now: a time still ahead of this phone's clock came from
      // a clock running ahead, and what others send meanwhile is new.
      room.lastReadTs = Math.max(normalizePeerChatReadTimestamp(room.lastReadTs), Math.min(at, Date.now()))
      changed = true
      this.readChanged(shown, peer)
      if (this.activeRoomKey === shown || !(room.unreadCount > 0)) continue
      const counted = room.unreadCount
      const newest = newestIn(room)
      const left = newest && newest <= at ? { count: 0, mentions: 0 } : await this.unreadAfter(shown, at)
      // Whatever came in while this was counted counts as well.
      const since = Math.max(0, (room.unreadCount || 0) - counted)
      room.unreadCount = Math.min(room.unreadCount || 0, left.count + since)
      room.unreadMentions = Math.min(room.unreadMentions || 0, left.mentions + since, room.unreadCount)
    }
    if (changed) {
      this.schedulePersist()
      this.bumpVersion()
    }
  }

  // What a chat holds from after `at` that counts as unread, as
  // updateUnreadState counts it: messages and reactions from other people,
  // not from someone blocked, read back as far as a chat's history is read.
  async unreadAfter (shown, at) {
    const room = this.rooms.get(shown)
    const username = this.profile.username
    const names = (room?.members || []).map((member) => member?.username)
    let count = 0
    let mentions = 0
    for (const roomKey of [...this.rooms.keys()]) {
      if (this.finalRoomKey(roomKey) !== shown) continue
      const feed = await this.liveFeed(roomKey)
      if (!feed) continue
      const first = Math.max(this.feedStart(feed), feed.length - MAX_RETURNED_ENTRIES)
      for (let index = feed.length - 1; index >= first; index -= 1) {
        let entry
        try {
          entry = await feed.get(index, { wait: false })
        } catch {
          continue
        }
        if (!entry || entry.type === 'system' || normalizePeerChatTimestamp(entry.ts) <= at) continue
        const sender = String(entry.sender || '').toLowerCase()
        if (!sender || this.isOwnDevice(sender) || this.isPeerBlocked(sender)) continue
        if (entry.type === 'reaction') {
          if (entry.emoji) count += 1
          continue
        }
        if (!entry.ct) continue
        count += 1
        if (username && mentionsPerson(this.entryToMessage(entry, roomKey).message, names, [username, this.myName()])) mentions += 1
      }
    }
    return { count: Math.min(count, MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM), mentions }
  }

  async takeSiblingRooms (list) {
    const added = this.addRooms(normalizeSharedRooms(list))
    this.directChatsChanged()
    // A room already here may have learned something from it too, such as an
    // earlier start of its key chain, so this is saved either way.
    if (!added.length) {
      this.schedulePersist()
      this.bumpVersion()
      return
    }
    for (const roomKey of added) {
      try {
        await this.joinRoomNetwork(roomKey)
        this.announceRoom(roomKey)
      } catch (error) {
        console.warn(`[peerchat] Unable to join ${roomKey.slice(0, 8)} from your other device: ${error.message}`)
      }
    }
    this.schedulePersist()
    this.bumpVersion()
  }

  markRoomLeft (roomKey) {
    this.leftRooms.set(roomKey, Date.now())
    if (this.leftRooms.size > MAX_LEFT_ROOMS) {
      const oldest = [...this.leftRooms.entries()].sort((a, b) => a[1] - b[1])[0][0]
      this.leftRooms.delete(oldest)
    }
  }

  // A transfer a restore left here, taken before the rooms are joined. The
  // file goes only once what it brought is saved: one that could not be read
  // or put in place, or whose PeerChat could not be written, is taken again
  // at the next start. It used to go either way, and a phone whose save
  // failed lost the desktop's PeerChat for good. When no name came, PeerChat
  // says so on its first screen (missedTransfer).
  takeIncomingTransfer () {
    if (!this.incomingPath || !existsSync(this.incomingPath)) return
    try {
      const transfer = normalizeTransfer(
        readSealedJson(this.incomingPath)?.value,
        { maxAvatar: MAX_PEERCHAT_AVATAR_LENGTH }
      )
      if (transfer) this.applyTransfer(transfer)
    } catch (error) {
      this.missedTransfer = !this.profile.username
      console.warn(`[peerchat] PeerChat from another device was not taken, and is kept for the next start: ${error.message}`)
      return
    }
    this.missedTransfer = !this.profile.username
    if (!this.persistNow()) {
      console.warn('[peerchat] PeerChat from another device was not saved, and is kept for the next start')
      return
    }
    try { rmSync(this.incomingPath, { force: true }) } catch {}
  }

  // A transfer brought no PeerChat name here and none has been set since.
  hasMissedTransfer () {
    return this.missedTransfer && !this.profile.username
  }

  sendRoomMeta (peer, roomKey) {
    const room = this.rooms.get(roomKey)
    if (!room || (!room.isHost && room.name === `${roomKey.slice(0, 8)}...`)) return
    // Without the secret that made the room's key, a creator key counts only
    // from the creator's own connection, so only the creator sends one. With
    // it, anyone in the room can, and the other side checks it against the key.
    const creatorProof = this.creatorProofFor(roomKey)
    const details = this.roomDetailsFor(roomKey)
    this.sendToPeer(peer, {
      type: 'room-meta',
      roomKey,
      name: room.name,
      bio: room.bio || '',
      link: room.link || '',
      avatar: room.avatar || null,
      // The creator's signed details, passed on exactly as they came. An older
      // build ignores them and reads the fields around them.
      ...(details && { details }),
      createdAt: normalizePeerChatReadTimestamp(room.createdAt),
      createdBy: room.createdBy || (room.isHost ? this.localId : ''),
      creatorKey: room.isHost ? this.localKey : creatorProof ? resolvePeerChatCreatorKey(roomKey, room.creatorKey) : '',
      ...(creatorProof && { creatorProof }),
      createdByName: room.createdByName || (room.isHost ? this.myName() : ''),
      moderation: normalizePeerChatModeration(room.moderation, roomKey)
    })
  }

  // Room details to everyone else in the room, for the creator key this phone
  // just learned, so it goes on through the room.
  broadcastRoomMeta (roomKey, exceptPeer = null) {
    for (const peer of this.peers.values()) {
      if (peer === exceptPeer || !peer.rooms.includes(roomKey)) continue
      this.sendRoomMeta(peer, roomKey)
    }
  }

  // The secret that shows who made a room, when this phone holds one that
  // checks out against the creator key it trusts. See room-move.mjs.
  creatorProofFor (roomKey) {
    const room = this.rooms.get(roomKey)
    const creatorKey = resolvePeerChatCreatorKey(roomKey, room?.creatorKey)
    return room?.creatorProof && creatorKey && checkCreatorProof(roomKey, creatorKey, room.creatorProof)
      ? room.creatorProof
      : ''
  }

  // Whether this phone's creator key for a room cannot be wrong: pinned in the
  // app, or shown by the secret that made the room's key out of it. Two keys
  // cannot both make one room key. Any other creator key is somebody's word
  // for it, and a proof replaces it. See takeCreatorProof.
  creatorKeyProven (roomKey) {
    return Boolean(PINNED_PEERCHAT_CREATOR_KEYS[roomKey]) || Boolean(this.creatorProofFor(roomKey))
  }

  // The creator key from anyone in the room, when it comes with the secret
  // that made the room's key out of it. Before this, only the creator's own
  // connection could say who made a room, so in a room bigger than one
  // device's connections most members never learned it, and dropped every
  // removal list as unchecked. A proof always wins over a creator key this
  // phone has only on somebody's word: the first member to claim a room used
  // to keep it for good. True when the room learned something.
  takeCreatorProof (roomKey, room, announcedKey, proof, fromPeer = null) {
    if (room.isDM) return false
    const key = normalizePeerChatCreatorKey(announcedKey)
    if (!key || !checkCreatorProof(roomKey, key, proof)) return false
    const held = resolvePeerChatCreatorKey(roomKey, room.creatorKey)
    if (held && held !== key) {
      if (this.creatorKeyProven(roomKey)) return false
      this.replaceCreator(roomKey, room, key, proof, fromPeer)
      return true
    }
    let changed = false
    if (!room.creatorKey) {
      room.creatorKey = key
      changed = true
    }
    if (!this.creatorProofFor(roomKey)) {
      room.creatorProof = proof.toLowerCase()
      changed = true
    }
    // The short id is a label, and whoever said it first may have been wrong.
    if (room.createdBy !== key.slice(0, 8)) {
      room.createdBy = key.slice(0, 8)
      changed = true
    }
    return changed
  }

  // Somebody was taken for the room's creator on their word, and the secret
  // behind the room's key names somebody else. Whatever was checked against
  // the wrong key goes: the signed details and the filters they set, the
  // removal list, the creator's name, and any move this room followed. The
  // real creator's details are then taken whatever their version, since fake
  // ones could carry any version at all. What waited meanwhile is checked
  // again under the right key.
  replaceCreator (roomKey, room, key, proof, fromPeer = null) {
    room.creatorKey = key
    room.creatorProof = proof.toLowerCase()
    room.createdBy = key.slice(0, 8)
    room.createdByName = ''
    delete room.details
    room.moderation = { ...DEFAULT_PEERCHAT_MODERATION }
    room.bans = []
    room.bansSigned = { v: 0, sig: '' }
    this.removedRooms.delete(roomKey)
    const hop = normalizeMove(room.movedTo)
    const undo = Boolean(hop) && !checkMove({ fromTopic: wireTopic(roomKey), creatorKey: key, move: hop, topicOf: wireTopic })
    if (undo) this.undoMove(roomKey)
    this.learnedCreator(roomKey, fromPeer)
    // Only now, with the real creator's removals in place, so nobody they
    // removed is handed the room on the way.
    if (undo) this.letInHeldPeers(roomKey)
    this.persistNow()
    this.bumpVersion()
  }

  // A creator key this phone did not have before, or had wrong: a removal
  // list or details that waited for it are checked now, and the room's details
  // go on through the room when they carry the secret. True when the details
  // changed.
  learnedCreator (roomKey, exceptPeer = null) {
    this.applyPendingBans(roomKey)
    const changed = this.applyPendingDetails(roomKey)
    if (this.creatorProofFor(roomKey)) this.broadcastRoomMeta(roomKey, exceptPeer)
    return changed
  }

  // Who made a room, as an invite says. The key is taken when this phone has
  // none, and with the secret behind the room's key it counts as that secret
  // does from anyone: it replaces a key taken on somebody's word. True when
  // the room learned something.
  takeInviteCreator (roomKey, { creatorKey, creatorProof }) {
    const room = this.rooms.get(roomKey)
    if (!room || room.isDM) return false
    const knew = Boolean(resolvePeerChatCreatorKey(roomKey, room.creatorKey))
    let took = false
    if (creatorProof) {
      took = this.takeCreatorProof(roomKey, room, creatorKey, creatorProof)
    } else if (!knew) {
      room.creatorKey = creatorKey
      room.createdBy = creatorKey.slice(0, 8)
      took = true
    }
    if (!took) return false
    if (!knew) this.learnedCreator(roomKey)
    this.schedulePersist()
    this.bumpVersion()
    return true
  }

  // A signed removal list that came before this phone knew who made the room,
  // checked now that it does. It used to be dropped, and the next one came
  // only with the next removal. One that does not check out under a creator
  // key this phone has only on somebody's word keeps waiting, for a proof that
  // may name somebody else.
  applyPendingBans (roomKey, exceptPeer = null) {
    const room = this.rooms.get(roomKey)
    const pending = room?.pendingBans
    const creatorKey = resolvePeerChatCreatorKey(roomKey, room?.creatorKey)
    if (!pending || !creatorKey) return
    const signed = normalizeSignedRemovals(pending.signed)
    if (!checkSignedRemovals({ topic: wireTopic(roomKey), creatorKey, bans: pending.bans, signed })) {
      if (this.creatorKeyProven(roomKey)) delete room.pendingBans
      return
    }
    delete room.pendingBans
    if (signed.v <= normalizeSignedRemovals(room.bansSigned).v) return
    this.applyRoomBans(roomKey, pending.bans)
    room.bansSigned = signed
    this.persistNow()
    this.bumpVersion()
    this.broadcastRoomBans(roomKey, exceptPeer)
  }

  /**
   * A room's details, signed by the person who made it, so they can change
   * them and everyone in the room takes the change. See room-details.mjs.
   */

  // This phone's signature on a room it made, over the details it has now.
  signDetails (roomKey) {
    const room = this.rooms.get(roomKey)
    if (!room || room.isDM || !this.signingKeys || !this.isRoomCreator(roomKey)) return null
    const details = signRoomDetails({
      topic: wireTopic(roomKey),
      v: nextDetailsVersion(room.details),
      name: room.name || '',
      bio: room.bio || '',
      link: room.link || '',
      avatar: room.avatar || '',
      moderation: normalizePeerChatModeration(room.moderation, roomKey),
      keyPair: this.signingKeys
    })
    if (details) room.details = details
    return details
  }

  // The signed details that go out with a room: the creator's, signed the
  // first time if this phone made a room before any were.
  roomDetailsFor (roomKey) {
    const room = this.rooms.get(roomKey)
    if (!room || room.isDM) return null
    const held = normalizeRoomDetails(room.details)
    if (held) return held
    if (!this.signDetails(roomKey)) return null
    this.schedulePersist()
    return room.details
  }

  // Signed details from anyone in the room, taken when the creator signed them
  // for this room and they are newer than the ones here. Before the creator
  // key is known they wait, as a removal list does, and so do details that do
  // not check out while this phone has the creator only on somebody's word: a
  // proof may yet name somebody else, and details held under a key that may be
  // wrong say nothing about which version is newest. True when anything
  // changed.
  takeRoomDetails (roomKey, room, raw, avatar) {
    const details = normalizeRoomDetails(raw)
    if (!details || room.isDM) return false
    const held = normalizeRoomDetails(room.details)
    const proven = this.creatorKeyProven(roomKey)
    if (proven && held && held.v > details.v) return false
    const creatorKey = resolvePeerChatCreatorKey(roomKey, room.creatorKey)
    if (!creatorKey || !checkRoomDetails({ topic: wireTopic(roomKey), creatorKey, details })) {
      if (proven) return false
      const waiting = normalizeRoomDetails(room.pendingDetails?.details)
      if (!waiting || waiting.v < details.v) room.pendingDetails = { details, avatar: normalizePeerChatAvatar(avatar) }
      return false
    }
    if (held && held.v > details.v) return false
    // The picture travels beside the details, so only one that matches what
    // was signed is taken. These same details can bring it later from
    // somebody else.
    const picture = normalizePeerChatAvatar(avatar)
    const pictureFits = Boolean(picture) && avatarHash(picture) === details.avatar
    if (held && held.v === details.v) {
      if (!details.avatar || !pictureFits || avatarHash(room.avatar || '') === details.avatar) return false
      room.avatar = picture
      return true
    }
    room.details = details
    room.name = normalizePeerChatRoomName(details.name, room.name)
    room.bio = normalizePeerChatBio(details.bio)
    room.link = normalizePeerChatLink(details.link)
    room.moderation = normalizePeerChatModeration(details.moderation, roomKey)
    if (!details.avatar) room.avatar = null
    else if (pictureFits) room.avatar = picture
    return true
  }

  // Signed details that came before this phone knew who made the room, or
  // knew it for sure. Ones that still do not check out wait again, unless it
  // knows for sure now.
  applyPendingDetails (roomKey) {
    const room = this.rooms.get(roomKey)
    const pending = room?.pendingDetails
    if (!pending || !resolvePeerChatCreatorKey(roomKey, room.creatorKey)) return false
    delete room.pendingDetails
    return this.takeRoomDetails(roomKey, room, pending.details, pending.avatar)
  }

  /**
   * Rooms that move to a new key when somebody is removed. See room-move.mjs.
   *
   * The old room stays here, under its old key, for two things only: its
   * history, shown with the new room's, and anyone who was offline when it
   * moved, who hears where it went when they come back within 14 days, if
   * they proved the room to this phone before. Nobody new is let in, and
   * nothing is sent in it from here. After 14 days only its history is kept.
   * A room a line of moves only passed through on the way here is a record
   * and nothing more.
   */

  // Where a room's people are now: the end of its moves, and for a direct
  // chat shown in another with the same person, that one (mergeDirectChats).
  finalRoomKey (roomKey) {
    let key = roomKey
    for (let i = 0; i < MAX_MOVES; i += 1) {
      const next = this.rooms.get(key)?.movedTo?.to
      if (!next || !this.rooms.has(next)) break
      key = next
    }
    const into = this.rooms.get(key)?.mergedInto
    return into && this.rooms.has(into) ? into : key
  }

  // A room key as asked for: a room that moved answers as the room it went to,
  // so a screen still showing the old one carries on in the new one, and a room
  // dropped with a move that was not the creator's answers as the room it came
  // from. See undoMove.
  roomKeyFor (roomKey) {
    const asked = normalizePeerChatRoomKey(roomKey)
    const normalized = (!this.rooms.has(asked) && this.undoneMoves.get(asked)) || asked
    return normalized && this.rooms.has(normalized) ? this.finalRoomKey(normalized) : normalized
  }

  // Where each room that moved went, for a screen still on an old key, and
  // where each room dropped with a move that was not the creator's went back.
  movedRoomsMap () {
    const moved = {}
    for (const room of this.rooms.values()) {
      if (room.movedTo || room.mergedInto) moved[room.roomKey] = this.finalRoomKey(room.roomKey)
    }
    for (const [key, back] of this.undoneMoves) {
      if (!this.rooms.has(key) && this.rooms.has(back)) moved[key] = this.finalRoomKey(back)
    }
    return moved
  }

  activeRoomCount () {
    let count = 0
    for (const room of this.rooms.values()) if (!room.movedTo) count += 1
    return count
  }

  // The moves from a room to where its people are now, oldest first.
  movesFrom (roomKey) {
    const moves = []
    let key = roomKey
    for (let i = 0; i < MAX_MOVES; i += 1) {
      const hop = normalizeMove(this.rooms.get(key)?.movedTo)
      if (!hop) break
      moves.push(hop)
      key = hop.to
    }
    return moves
  }

  // The rooms a room moved from, oldest first, whose history is its own.
  roomsBefore (roomKey) {
    const before = []
    let key = this.rooms.get(roomKey)?.movedFrom
    for (let i = 0; i < MAX_MOVES && key && this.rooms.has(key); i += 1) {
      before.unshift(key)
      key = this.rooms.get(key).movedFrom
    }
    return before
  }

  // Somebody who proved the room on a connection to this phone, by key, with
  // when this phone first saw them. Only that: anyone can sign a message with a
  // spare key, so the authors of what is passed on or synced are not noted,
  // or a member about to be removed could get a spare key handed the room
  // after the move.
  noteKnown (roomKey, key) {
    const room = this.rooms.get(roomKey)
    if (!room || room.isDM || room.movedTo || !key) return
    if (!room.knownKeys) room.knownKeys = {}
    if (noteKnownKey(room.knownKeys, key)) this.schedulePersist()
  }

  // Whether removing somebody moves this room: a room of people made here, not
  // a direct message, and not one whose creator key ships with the app, since
  // its key ships with the app too.
  movesOnRemoval (roomKey) {
    const room = this.rooms.get(roomKey)
    return Boolean(room) && !room.isDM && !room.movedTo && !PINNED_PEERCHAT_CREATOR_KEYS[roomKey] &&
      Boolean(this.signingKeys) && Boolean(this.localKey) && this.isRoomCreator(roomKey)
  }

  // Whether a moved room opens to this peer: a key that proved the room to this
  // phone before it moved, or another of this person's own devices, and not
  // removed. Anyone else, the person removed under a new key included, gets
  // nothing.
  movedRoomWelcomes (roomKey, peer) {
    const room = this.rooms.get(roomKey)
    const hop = normalizeMove(room?.movedTo)
    if (!hop || !peer) return false
    const final = this.finalRoomKey(roomKey)
    if (this.isPeerRemovedFromRoom(roomKey, peer) || this.isPeerRemovedFromRoom(final, peer)) return false
    return peer.sibling === true || knownBefore(room.knownKeys, peer.key, hop.at)
  }

  // Where a room went, to somebody in it who takes moves.
  sendMoves (peer, roomKey) {
    const moves = this.movesFrom(roomKey)
    if (!peer?.moves || !moves.length) return
    this.sendToPeer(peer, { type: 'room-moved', roomKey, moves })
  }

  // A move on to everyone else in the old room who proved it to this phone
  // before it moved. Anyone else is let out of the old room on this side.
  passMovesOn (roomKey, exceptPeer = null) {
    for (const peer of this.peers.values()) {
      if (peer === exceptPeer || !peer.rooms.includes(roomKey)) continue
      if (this.movedRoomWelcomes(roomKey, peer)) this.sendMoves(peer, roomKey)
      else peer.rooms = peer.rooms.filter((key) => key !== roomKey)
    }
  }

  // The new room in place of the old one: everything this phone knew of the
  // old one, the chain the move brought, and joined unless it is only on the
  // way to another. False when there was nothing to do.
  adoptMove (fromKey, hop, { join = true } = {}) {
    const from = this.rooms.get(fromKey)
    if (!from || from.movedTo) return false
    from.movedTo = hop
    const existing = this.rooms.get(hop.to)
    if (existing) {
      // Here already, from another of this person's devices.
      if (!existing.movedFrom) existing.movedFrom = fromKey
    } else {
      const joinedAt = from.joinedAt || from.createdAt || Date.now()
      const creatorKey = resolvePeerChatCreatorKey(fromKey, from.creatorKey)
      this.rooms.set(hop.to, {
        roomKey: hop.to,
        name: from.name,
        bio: from.bio || '',
        link: from.link || '',
        avatar: from.avatar || null,
        isDM: false,
        dmWith: null,
        pendingAcceptance: false,
        rejected: false,
        isHost: from.isHost === true,
        isPinned: from.isPinned === true,
        isMuted: from.isMuted === true,
        createdAt: from.createdAt || Date.now(),
        joinedAt,
        createdBy: from.createdBy || '',
        creatorKey,
        creatorProof: hop.proof,
        chain: hop.chain,
        movedFrom: fromKey,
        bans: normalizePeerChatRoomBans(from.bans),
        bansSigned: { v: normalizeSignedRemovals(from.bansSigned).v, sig: '' },
        createdByName: from.createdByName || '',
        moderation: normalizePeerChatModeration(from.moderation),
        lastMessage: from.lastMessage || null,
        unreadCount: from.unreadCount || 0,
        unreadMentions: from.unreadMentions || 0,
        lastReadTs: from.lastReadTs || 0,
        readUpTo: readTime(from.readUpTo),
        newestAt: readTime(from.newestAt),
        // Members already, so the new room does not greet them again.
        members: (from.members || []).map((member) => ({ ...member, joinedAt: member.joinedAt || joinedAt })),
        // Whoever proved the old room here counts in the new one, so a later
        // move reaches them too.
        knownKeys: { ...(from.knownKeys || {}) }
      })
    }
    from.unreadCount = 0
    from.unreadMentions = 0
    if (this.activeRoomKey === fromKey) this.activeRoomKey = hop.to
    this.persistNow()
    if (join) this.joinMovedRoom(hop)
    this.bumpVersion()
    return true
  }

  // The room a move ends in, joined, with a line in it saying so.
  joinMovedRoom (hop) {
    this.joinRoomNetwork(hop.to)
      .then(async () => {
        await this.appendMoveNotice(hop)
        this.announceRoom(hop.to)
      })
      .catch((error) => console.warn(`[peerchat] Unable to join moved room ${hop.to.slice(0, 8)}: ${error.message}`))
  }

  async appendMoveNotice (hop) {
    const id = `moved-${wireTopic(hop.to)}`
    if (!this.feeds.has(hop.to) || !this.trackMessageId(hop.to, id)) return
    try {
      await this.appendEntry(hop.to, {
        id,
        type: 'system',
        moderationNotice: true,
        message: 'This room has a new key, so people removed from it cannot follow. Invites from before no longer work.',
        ts: hop.at
      })
    } catch (error) {
      console.warn('[peerchat] Unable to record a move:', error)
    }
  }

  // Moves somebody in a room passed on: each checked against the creator key
  // of the room it leaves and taken, until one does not check out, then passed
  // on. Only the room at the end is joined. A room on the way gets a record, so
  // the line from the old key to the new one holds, and nothing else: no feed,
  // no swarm topic and no notice. A creator could otherwise have a phone join
  // thirty-two rooms with one frame.
  takeMoves (roomKey, moves, fromPeer) {
    let key = roomKey
    const taken = []
    const made = new Set()
    for (const raw of moves.slice(0, MAX_MOVES)) {
      const room = this.rooms.get(key)
      const hop = normalizeMove(raw)
      if (!room || room.isDM || !hop) break
      if (room.movedTo) {
        if (room.movedTo.to !== hop.to) break
        key = hop.to
        continue
      }
      const creatorKey = resolvePeerChatCreatorKey(key, room.creatorKey)
      if (!creatorKey || hop.at > Date.now() + MAX_MOVE_FUTURE_MS) break
      if (!checkMove({ fromTopic: wireTopic(key), creatorKey, move: hop, topicOf: wireTopic })) break
      // Removed here: not ours to follow, whoever passed it on.
      if (this.isRemovedFromRoom(key)) break
      // Ten moves an hour along the line at most, unless this phone made them.
      // The rest wait, and come again with the line on the next connection.
      if (creatorKey !== this.localKey && this.movesInLastHour(key) >= MAX_MOVES_PER_HOUR) break
      // Made by the move before this one, and left at once: never joined.
      if (made.has(key)) room.passedThrough = true
      const fresh = !this.rooms.has(hop.to)
      if (!this.adoptMove(key, hop, { join: false })) break
      if (fresh) made.add(hop.to)
      taken.push({ from: key, hop })
      key = hop.to
    }
    if (!taken.length) return
    this.joinMovedRoom(taken[taken.length - 1].hop)
    // Each with every move from it to the end, now all of them are taken.
    for (const { from } of taken) this.passMovesOn(from, fromPeer)
  }

  // How many moves the line of rooms leading to this one made in the last
  // hour, by the time each move says it was made.
  movesInLastHour (roomKey, now = Date.now()) {
    let count = 0
    for (const key of this.roomsBefore(roomKey)) {
      if (this.rooms.get(key)?.movedTo?.at > now - MOVE_HOUR_MS) count += 1
    }
    return count
  }

  // A room that moved more than 14 days ago: whoever missed the move has had
  // that long to come back and hear where it went.
  movedLongAgo (room, now = Date.now()) {
    const at = normalizeMove(room?.movedTo)?.at
    return Boolean(at) && now - at > MOVED_ROOM_KEPT_MS
  }

  // Run every hour: a room that moved more than 14 days ago is left, its
  // record and history kept for the room it went to.
  leaveOldMovedRooms (now = Date.now()) {
    for (const [roomKey, room] of this.rooms) {
      if (!this.joinedRooms.has(roomKey) || !this.movedLongAgo(room, now)) continue
      this.leaveRoomTopic(roomKey).catch(() => {})
    }
  }

  // Out of a room's swarm topic, its feed still open for its history.
  async leaveRoomTopic (roomKey) {
    this.joinedRooms.delete(roomKey)
    this.discoveryKeys.delete(wireTopic(roomKey))
    for (const peer of this.peers.values()) {
      peer.rooms = peer.rooms.filter((key) => key !== roomKey)
      peer.closedRooms?.delete(roomKey)
    }
    this.bumpVersion()
    await this.sdk.leave(derivePeerChatTopic(roomKey))
  }

  // A move this room followed that does not check out under the creator key it
  // now knows to be right, so it came from whoever was wrongly taken for the
  // creator. The rooms that line of moves made here go, as leaving them does,
  // and nobody is told. Whoever was looking at one is back in this room.
  undoMove (roomKey) {
    const room = this.rooms.get(roomKey)
    if (!room?.movedTo) return
    const made = []
    let from = roomKey
    let next = normalizeMove(room.movedTo)?.to
    for (let i = 0; i < MAX_MOVES && next && this.rooms.get(next)?.movedFrom === from; i += 1) {
      made.push(next)
      from = next
      next = normalizeMove(this.rooms.get(next).movedTo)?.to
    }
    delete room.movedTo
    const watched = made.includes(this.activeRoomKey)
    for (const key of made) {
      this.undoneMoves.delete(key)
      this.undoneMoves.set(key, roomKey)
      this.dropRoomLocally(key).catch(() => {})
    }
    while (this.undoneMoves.size > MAX_MOVED_ROOMS) this.undoneMoves.delete(this.undoneMoves.keys().next().value)
    if (watched) this.activeRoomKey = roomKey
  }

  // Everyone held out of a room while it had moved, who proved it on their
  // connection, let in now it has not.
  letInHeldPeers (roomKey) {
    for (const peer of this.peers.values()) {
      if (!peer.closedRooms?.delete(roomKey) || peer.rooms.includes(roomKey)) continue
      peer.rooms.push(roomKey)
      this.noteKnown(roomKey, peer.key)
      this.shareRoom(peer, roomKey)
    }
  }

  // The creator's side of a removal: the room moves to a new key, made from
  // this phone's, and everyone still in it is told.
  moveRoom (roomKey) {
    if (!this.movesOnRemoval(roomKey)) return ''
    const { roomKey: next, creatorProof } = makeCreatorRoomKey(this.localKey)
    const hop = signMove({
      fromTopic: wireTopic(roomKey),
      topicOf: wireTopic,
      to: next,
      proof: creatorProof,
      chain: newKeyChain(),
      at: Date.now(),
      keyPair: this.signingKeys
    })
    if (!hop || !this.adoptMove(roomKey, hop)) return ''
    // Signed again for the new room: a signature names the room it was made for.
    if (this.signDetails(next)) this.schedulePersist()
    this.passMovesOn(roomKey)
    return next
  }

  // What a room's messages are checked against. directMessage is never stored
  // or sent: a room says nothing about it, a direct message just is one.
  moderationFor (room) {
    return room?.isDM === true
      ? { ...DEFAULT_PEERCHAT_MODERATION, directMessage: true }
      : room?.moderation
  }

  sanitizeModeratedPreview (preview, settings) {
    const normalized = sanitizePreview(preview)
    if (!normalized) return null
    const text = [normalized.url, normalized.title, normalized.description].filter(Boolean).join(' ')
    return checkPeerChatContent(text, settings).flagged ? null : normalized
  }

  async appendModerationNotice (roomKey, sourceId, peer, moderation, timestamp) {
    const peerName = normalizeMemberName(peer?.username) || normalizePeerChatPeerId(peer?.id) || 'Peer'
    const action = moderation.action || 'warn'
    const text = action === 'kick'
      ? `${peerName} was temporarily removed (${moderation.reason})`
      : action === 'final-warn'
        ? `Final warning for ${peerName} (${moderation.reason})`
        : `${peerName}: message filtered (${moderation.reason})`
    await this.appendEntry(roomKey, {
      id: `mod-${String(sourceId || Date.now()).slice(0, 128)}-${Date.now()}`,
      type: 'system',
      moderationNotice: true,
      message: text,
      ts: normalizePeerChatTimestamp(timestamp)
    })
  }

  receiveDirectMessageInvite (peer, message) {
    if (this.isPeerBlocked(peer.id)) {
      // Tell them rather than dropping it silently. They keep seeing us in
      // shared rooms; only direct messages are closed.
      this.sendToPeer(peer, {
        type: 'dm-blocked',
        roomKey: normalizePeerChatRoomKey(message.roomKey),
        dmWith: this.localId
      })
      return
    }
    const roomKey = normalizePeerChatRoomKey(message.roomKey)
    const toId = normalizePeerChatPeerId(message.toId)
    if (!roomKey || (toId && toId !== this.localId)) return

    const existing = this.rooms.get(roomKey)
    if (this.fromPartner(existing, peer)) {
      this.takePartnerTicket(existing, message.ticket)
      this.sendDirectMessageControl(peer, 'dm-accept', existing)
      return
    }
    // A key we already hold as something other than a conversation with this
    // person, or as one bound to another key, is not theirs to name.
    if (existing) return

    // A chat this person already has with them, handed to this device, which
    // was away when it began: this person's own ticket for it (see dmTicket)
    // shows it is theirs, so it opens here with its history and no request.
    // One this device left stays left. Never from this person's own devices,
    // which pass rooms on with link-rooms.
    if (!peer.sibling && this.link && !this.leftRooms.has(roomKey) &&
        checkDmTicket(this.link, roomKey, message.yourTicket)) {
      this.openOfferedChat(peer, roomKey, message)
      return
    }

    const offer = {
      roomKey,
      fromId: peer.id,
      // The key it came from, which the answer goes back to and the
      // conversation is bound to once accepted, and the person that
      // connection proved it is.
      fromKey: peer.key,
      ...(peer.person && { fromPerson: peer.person }),
      ...(normalizeDeviceKey(message.ticket) && { ticket: normalizeDeviceKey(message.ticket) }),
      // A chat they already have going, offered to this device: it opens
      // with its history since it began.
      ...(message.open === true && offeredSince(message.createdAt) && { since: offeredSince(message.createdAt) }),
      fromUsername: normalizeMemberName(message.fromUsername) || peer.username || peer.id,
      fromBio: normalizePeerChatBio(message.fromBio),
      fromAvatar: normalizePeerChatAvatar(message.fromAvatar),
      receivedAt: Date.now()
    }

    // Another device of somebody this person already has a chat with, or has
    // asked for one: theirs opens too, without a request, and shows as the
    // same chat. A request sent to someone's phone used to wait as a second
    // request beside the chat with their desktop. See mergeDirectChats. One
    // this device left comes back only as a request.
    if (!peer.sibling && !this.leftRooms.has(roomKey) && !this.findDirectRoomKey(peer.id) &&
        this.chatWithPersonKey(peer.person) && this.chatCountWith(peer.person) < MAX_CHATS_PER_PERSON) {
      this.openWithoutRequest(offer)
      return
    }

    // Both of us pressed Message before either invite landed, so there are two
    // keys for one conversation. Keys are random, so the lower one is an answer
    // both sides reach alone: whoever holds the other drops it, and a room
    // nobody has accepted has nothing in it to lose.
    const ours = this.findDirectRoomKey(peer.id)
    if (ours) {
      const oursRoom = this.rooms.get(ours)
      // Ours waits on an answer, and theirs is a chat with them this device
      // left, which they kept and offer back: theirs holds everything said so
      // far, so ours gives way. Going by the keys, each side answered with its
      // own and neither opened.
      const theirsWasLeft = oursRoom?.pendingAcceptance && this.leftRooms.has(roomKey)
      // Ours waits on an answer, and theirs is a chat they already have with
      // this person: ours gives way and theirs opens, since this person asked.
      // Going by the keys, the two sent each other their own without end.
      const theirsIsOpen = oursRoom?.pendingAcceptance && message.open === true && !theirsWasLeft
      if (!theirsWasLeft && !theirsIsOpen && (!oursRoom?.pendingAcceptance || ours < roomKey)) {
        this.sendDirectMessageInvite(peer, oursRoom)
        return
      }
      this.dropRoomLocally(ours).catch(() => {})
      if (theirsIsOpen) {
        this.openWithoutRequest(offer)
        return
      }
    }

    const waiting = this.pendingDirectMessages.get(roomKey)
    if (waiting) {
      // Asked again by the device that asked first, now proven to be ours.
      if (peer.sibling && waiting.fromKey === peer.key) this.acceptSiblingDirectMessage(roomKey)
      return
    }
    if (this.pendingDirectMessages.size >= MAX_PENDING_DIRECT_MESSAGES) return

    this.pendingDirectMessages.set(roomKey, offer)
    this.persistNow()
    if (peer.sibling) {
      this.acceptSiblingDirectMessage(roomKey)
      return
    }
    this.bumpVersion()
  }

  // A request this person needs not answer: kept as one, then opened.
  openWithoutRequest (offer) {
    if (this.pendingDirectMessages.size >= MAX_PENDING_DIRECT_MESSAGES && !this.pendingDirectMessages.has(offer.roomKey)) return
    this.pendingDirectMessages.set(offer.roomKey, offer)
    this.acceptDirectMessage({ roomKey: offer.roomKey }).catch((error) => {
      console.warn(`[peerchat] Unable to open a chat with someone you already talk to: ${error.message}`)
    })
  }

  // The chat a ticket of this person's opened (see receiveDirectMessageInvite):
  // joined as of when it began, so its history comes too, bound to the device
  // that handed it over, and shown with the person's other chats with them.
  // A request this device had for it is done with.
  openOfferedChat (peer, roomKey, message) {
    if (this.activeRoomCount() >= MAX_ROOMS) return
    const since = offeredSince(message.createdAt) || Date.now()
    const room = this.createDirectRoom({
      roomKey,
      peerId: peer.id,
      peerKey: peer.key,
      person: peer.person || '',
      ticket: normalizeDeviceKey(message.ticket),
      username: normalizeMemberName(message.fromUsername) || peer.username || peer.id,
      bio: normalizePeerChatBio(message.fromBio),
      avatar: normalizePeerChatAvatar(message.fromAvatar),
      createdAt: since,
      pendingAcceptance: false
    })
    this.rooms.set(roomKey, room)
    this.pendingDirectMessages.delete(roomKey)
    this.farewells.delete(roomKey)
    this.joinRoomNetwork(roomKey).then(() => {
      this.offerRoomToSiblings(roomKey)
      this.directChatsChanged()
      this.persistNow()
      this.bumpVersion()
    }).catch((error) => {
      if (this.rooms.get(roomKey) === room) this.rooms.delete(roomKey)
      console.warn(`[peerchat] Unable to open a chat from another of your devices: ${error.message}`)
    })
    this.persistNow()
    this.bumpVersion()
  }

  // Another of this person's devices asked, proven on its connection: there is
  // nobody to ask, so the chat with themselves opens without a request.
  acceptSiblingDirectMessage (roomKey) {
    this.acceptDirectMessage({ roomKey }).catch((error) => {
      console.warn(`[peerchat] Unable to open the chat with your other device: ${error.message}`)
    })
  }

  // Your chat with yourself, when the device you are messaging is in it. Your
  // devices all join it, so messaging any of them opens it rather than
  // starting another one. One it is not in, such as a chat with a reinstalled
  // phone's old key, would never reach it.
  chatWithYourself (peerId) {
    return [...this.rooms.values()].find((room) => (
      room.isDM && room.dmWith && this.isOwnDevice(room.dmWith) && !room.pendingAcceptance &&
      (room.members || []).some((member) => member.id === peerId)
    )) || null
  }

  // Your chat with this person, when this is another of their devices: it is
  // in that chat, under their name.
  chatWithPersonOf (peerId, peerName) {
    if (this.isOwnDevice(peerId)) return null
    const chats = [...this.rooms.values()]
      .filter((room) => room.isDM && room.dmWith && !room.pendingAcceptance && !room.rejected &&
        !room.blockedByPeer && !this.isOwnDevice(room.dmWith))
      .map((room) => ({
        room,
        dmWith: room.dmWith,
        partnerName: (room.members || []).find((member) => member.id === room.dmWith)?.username || room.name,
        members: (room.members || []).map((member) => member.id)
      }))
    return chatWithPerson(chats, peerId, peerName)?.room || null
  }

  /** The room this device already keeps for a conversation with one person. */
  findDirectRoomKey (peerId) {
    const wanted = normalizePeerChatPeerId(peerId)
    if (!wanted) return ''
    for (const [roomKey, room] of this.rooms) {
      if (room.isDM && room.dmWith === wanted) return roomKey
    }
    return ''
  }

  // This person's own person key (person-proof.mjs), or '' on a device that
  // was never linked.
  ownPersonKey () {
    return this.link ? personKey(this.link) : ''
  }

  // The person a device is, by what its own connection proved: for the key a
  // link names, only a proof made for that key.
  personOfDevice (peerId, key = '') {
    if (!key) return this.personOf(peerId)
    const peer = this.peerWithKey(key)
    if (peer) return peer.person || ''
    for (const room of this.rooms.values()) {
      const member = (room.members || []).find((entry) => entry.key === key && entry.person)
      if (member) return member.person
    }
    return ''
  }

  /**
   * The chat this person has with someone, found by who they proved they are
   * on any of their devices, or by the key a chat is bound to: shown as the
   * chat it is merged into, an open one before a request still waiting on
   * them. Never a chat with yourself, nor one they declined, blocked or left.
   */
  chatWithPersonKey (person, key = '') {
    const own = this.ownPersonKey()
    let found = null
    for (const room of this.rooms.values()) {
      if (!room.isDM || room.movedTo || room.rejected || room.blockedByPeer || room.leftByPeer) continue
      const same = (person && person !== own && room.dmPerson === person) ||
        (key && room.dmWithKey === key && !this.isOwnDevice(room.dmWith))
      if (!same) continue
      if (!found || (found.pendingAcceptance && !room.pendingAcceptance)) found = room
    }
    return found ? this.rooms.get(this.finalRoomKey(found.roomKey)) || found : null
  }

  // How many direct chats this person has with someone, by who they proved
  // they are.
  chatCountWith (person) {
    let count = 0
    for (const room of this.rooms.values()) if (room.isDM && room.dmPerson === person && !room.movedTo) count += 1
    return count
  }

  // Whether a frame about a direct chat came from the other person in it: the
  // device it is bound to, or another of theirs, proven on its own connection
  // to be the same person.
  fromPartner (room, peer) {
    if (this.directMessageFrom(room, peer)) return true
    return Boolean(room?.isDM && room.dmPerson && peer?.person === room.dmPerson && !peer.sibling)
  }

  // The other person's ticket for a chat, from one of their devices: kept,
  // passed to this person's other devices with the chat, and handed back to
  // the other person's devices that lack it.
  takePartnerTicket (room, ticket) {
    const value = normalizeDeviceKey(ticket)
    if (!room?.isDM || !value || room.partnerTicket === value) return
    room.partnerTicket = value
    this.schedulePersist()
    this.reachPersonDevices()
  }

  // Somebody who proved a direct chat's key on this connection, with the short
  // id it was written for: the chat is bound to their key from now on. Only
  // the two people in it hold the key, so nothing else could prove it.
  bindDirectChat (roomKey, peer) {
    const room = this.rooms.get(roomKey)
    if (!room?.isDM || room.dmWithKey || room.dmWith !== peer.id || !peer.key) return
    room.dmWithKey = peer.key
    this.schedulePersist()
    this.learnChatPerson(peer)
  }

  // The person a device proved it is, for each direct chat bound to its key:
  // the chats with their other devices show with it, and any of them can
  // answer a request.
  learnChatPerson (peer) {
    const person = peer?.person
    if (!person || !peer.key || person === this.ownPersonKey()) return
    let changed = false
    for (const room of this.rooms.values()) {
      if (!room.isDM || room.dmWithKey !== peer.key || room.dmPerson === person) continue
      room.dmPerson = person
      changed = true
    }
    if (!changed) return
    this.schedulePersist()
    this.directChatsChanged()
  }

  // For chats kept before people were: the key and person each one's device
  // proved in it, as recorded then. See rememberRoomMember.
  learnStoredChatPersons () {
    const own = this.ownPersonKey()
    for (const room of this.rooms.values()) {
      if (!room.isDM || room.dmPerson) continue
      const member = (room.members || []).find((entry) => entry.id === room.dmWith && entry.key && entry.person &&
        (!room.dmWithKey || entry.key === room.dmWithKey))
      if (!member || member.person === own) continue
      room.dmWithKey = member.key
      room.dmPerson = member.person
    }
  }

  /**
   * Every direct chat with one person shown as one, worked out again from who
   * each is with, so running it again changes nothing. Two devices of a person
   * that each messaged someone, or a request sent to another of someone's
   * devices, made a second chat with the same person, empty on one side. Both
   * stay joined, and the history of each shows in one. See mergedDirectChats.
   */
  mergeDirectChats () {
    const own = this.ownPersonKey()
    const chats = []
    for (const room of this.rooms.values()) {
      if (!room.isDM || !room.dmWith || room.movedTo) continue
      if (this.isOwnDevice(room.dmWith) || (own && room.dmPerson === own)) continue
      chats.push({
        roomKey: room.roomKey,
        // A request still waiting, declined or blocked shows in an open chat
        // with the same person. See mergedDirectChats.
        accepted: !room.pendingAcceptance && !room.rejected && !room.blockedByPeer,
        asked: Boolean(room.pendingAcceptance) && !room.rejected && !room.blockedByPeer,
        active: !room.leftByPeer,
        ids: [room.dmWithKey && `key:${room.dmWithKey}`, room.dmPerson && `person:${room.dmPerson}`]
      })
    }
    const merged = mergedDirectChats(chats)
    let changed = false
    for (const room of this.rooms.values()) {
      const into = merged.get(room.roomKey) || ''
      if ((room.mergedInto || '') === into) continue
      changed = true
      if (!into) {
        delete room.mergedInto
        continue
      }
      room.mergedInto = into
      // What was unread there is unread where it shows now.
      const shown = this.rooms.get(into)
      shown.unreadCount = Math.min(MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM, (shown.unreadCount || 0) + (room.unreadCount || 0))
      shown.unreadMentions = Math.min(shown.unreadCount, (shown.unreadMentions || 0) + (room.unreadMentions || 0))
      room.unreadCount = 0
      room.unreadMentions = 0
      if (room.lastMessage && !(shown.lastMessage?.timestamp >= room.lastMessage.timestamp)) shown.lastMessage = room.lastMessage
      if (this.activeRoomKey === room.roomKey) this.activeRoomKey = into
    }
    if (!changed) return false
    this.schedulePersist()
    this.bumpVersion()
    return true
  }

  // The chats shown in this one: its history and its leaving take them in.
  mergedRooms (roomKey) {
    const keys = []
    for (const room of this.rooms.values()) if (room.mergedInto === roomKey) keys.push(room.roomKey)
    return keys
  }

  // The room a message to a direct chat goes in: the one shown, unless none of
  // the other person's devices online is in it and one is in another of their
  // chats shown in it. An older PeerChat keeps those chats apart, and a device
  // with one only would not hear the rest until their own devices met.
  liveDirectRoom (roomKey) {
    const merged = this.mergedRooms(roomKey)
    if (!merged.length) return roomKey
    const chats = [roomKey, ...merged].map((key) => this.rooms.get(key))
    const theirs = [...this.peers.values()].filter((peer) => !peer.sibling && !peer.connection?.destroyed && chats.some((room) =>
      (room.dmPerson && peer.person === room.dmPerson) || (room.dmWithKey && peer.key === room.dmWithKey)))
    if (!theirs.length || theirs.some((peer) => peer.rooms.includes(roomKey))) return roomKey
    return merged.find((key) => {
      const room = this.rooms.get(key)
      return this.feeds.has(key) && !room.pendingAcceptance && !room.rejected && !room.blockedByPeer && !room.leftByPeer &&
        theirs.some((peer) => peer.rooms.includes(key))
    }) || roomKey
  }

  // The room a message shown in this chat is in, for a reaction to go where
  // its message is: a device on an older PeerChat has the one it is in only.
  // By the ids each room keeps, as far back as a room is ever read.
  async roomOfMessage (roomKey, msgId) {
    const merged = this.mergedRooms(roomKey)
    if (!merged.length || this.seenIds.get(roomKey)?.has(msgId)) return roomKey
    for (const key of merged) {
      if (!this.seenIds.get(key)?.has(msgId)) await this.rememberOlderIds(key)
      if (this.seenIds.get(key)?.has(msgId)) return key
    }
    return roomKey
  }

  // Who a direct chat is with changed: chats with one person show as one,
  // requests from someone this person already talks to open, and the other
  // person's devices without a chat are reached.
  directChatsChanged () {
    this.mergeDirectChats()
    this.acceptRequestsFromChattedPersons()
    this.reachPersonDevices()
  }

  // Requests waiting here from somebody this person already has a chat with,
  // or has asked for one, such as those an earlier PeerChat kept beside the
  // chat: opened, as a new one is (receiveDirectMessageInvite).
  acceptRequestsFromChattedPersons () {
    for (const pending of [...this.pendingDirectMessages.values()]) {
      if (this.isOwnDevice(pending.fromId)) continue
      const person = pending.fromPerson || this.personOfDevice(pending.fromId, pending.fromKey)
      if (!this.chatWithPersonKey(person, pending.fromKey)) continue
      if (person && this.chatCountWith(person) >= MAX_CHATS_PER_PERSON) continue
      if (person && !pending.fromPerson) pending.fromPerson = person
      this.acceptDirectMessage({ roomKey: pending.roomKey }).catch((error) => {
        console.warn(`[peerchat] Unable to open a chat with someone you already talk to: ${error.message}`)
      })
    }
  }

  // Asks a device of the other person into a chat: a request still waiting
  // on them as it is, and a chat already open with this person's ticket when
  // there is one, which opens it there with its history and no second request
  // (receiveDirectMessageInvite).
  inviteToChat (peer, room) {
    if (!peer || peer.sibling || peer.connection?.destroyed || peer.rooms.includes(room.roomKey)) return
    if (room.pendingAcceptance) {
      this.sendDirectMessageControl(peer, 'dm-invite', room)
      return
    }
    this.sendDirectMessageControl(peer, 'dm-invite', room, {
      open: true,
      createdAt: Math.min(room.joinedAt || room.createdAt || Date.now(), room.createdAt || Date.now()),
      ...(room.partnerTicket && { yourTicket: room.partnerTicket })
    })
  }

  // Once a device proves it is somebody this person has chats with: a request
  // still waiting goes to it too, so any of their devices can answer, and a
  // chat it lacks goes to it with their ticket, as one that began while it
  // was away. Without their ticket nothing goes, or every device of theirs
  // would get a request for every chat. Once a connection for each chat, and
  // never again to a device that turned it down.
  reachPersonDevice (peer) {
    const person = peer?.person
    if (!person || peer.sibling || peer.connection?.destroyed || person === this.ownPersonKey()) return
    for (const room of this.rooms.values()) {
      if (!room.isDM || room.dmPerson !== person || room.movedTo || room.rejected || room.blockedByPeer) continue
      if (room.dmWithKey === peer.key || peer.rooms.includes(room.roomKey)) continue
      if (room.declinedBy?.includes(peer.key)) continue
      if (room.pendingAcceptance ? room.mergedInto : (room.leftByPeer || !room.partnerTicket)) continue
      if (peer.reachedChats?.has(room.roomKey)) continue
      ;(peer.reachedChats ||= new Set()).add(room.roomKey)
      this.inviteToChat(peer, room)
    }
  }

  reachPersonDevices () {
    for (const peer of this.peers.values()) this.reachPersonDevice(peer)
  }

  // A device of the other person's turned a chat down that they had taken:
  // the chat offered to it, or a request an older PeerChat kept on it beside
  // the chat. It is not offered that chat again. Kept with the chat, for as
  // many devices as a person links.
  declineOffer (room, key) {
    const device = normalizeDeviceKey(key)
    if (!device || room.declinedBy?.includes(device)) return
    room.declinedBy = [...(room.declinedBy || []), device].slice(-MAX_SIBLINGS)
    this.schedulePersist()
  }

  createDirectRoom ({ roomKey, peerId, peerKey = '', person = '', ticket = '', username, bio, avatar, createdAt = Date.now(), joinedAt = createdAt, pendingAcceptance }) {
    return {
      roomKey,
      name: username,
      bio: bio || '',
      link: '',
      avatar: avatar || null,
      isHost: false,
      isDM: true,
      dmWith: peerId,
      // The whole key of the person it is with, once known. Frames about the
      // conversation go to that key and are taken from it alone.
      ...(peerKey && { dmWithKey: peerKey }),
      // The person their devices proved they are, and their ticket for this
      // chat. See mergeDirectChats and reachPersonDevice.
      ...(person && { dmPerson: person }),
      ...(ticket && { partnerTicket: ticket }),
      pendingAcceptance: pendingAcceptance === true,
      rejected: false,
      createdAt,
      joinedAt: Math.min(joinedAt, createdAt),
      createdBy: this.localId,
      createdByName: this.myName(),
      lastMessage: null,
      unreadCount: 0,
      unreadMentions: 0,
      lastReadTs: Date.now()
    }
  }

  // An invite carries the conversation's key, so it goes to one key: the one
  // the conversation is bound to, or before that the only key connected behind
  // the short id it was written for, which it is then bound to.
  sendDirectMessageInvite (peer, room) {
    if (!room?.isDM || room.dmWith !== peer.id) return false
    const key = room.dmWithKey || soleKeyFor(this.peers.values(), room.dmWith)
    if (!key || key !== peer.key) return false
    if (!room.dmWithKey) {
      room.dmWithKey = key
      this.schedulePersist()
    }
    return this.sendDirectMessageControl(peer, 'dm-invite', room)
  }

  // Whether a frame about a conversation came from the person it is with: the
  // key it is bound to, or, before it is bound, the short id it was written for.
  directMessageFrom (room, peer) {
    if (!room?.isDM || room.dmWith !== peer.id) return false
    return !room.dmWithKey || room.dmWithKey === peer.key
  }

  // The connected peer holding a key, for frames that go to one person only.
  peerWithKey (key) {
    if (!key) return null
    return [...this.peers.values()].find((candidate) => candidate.key === key && !candidate.connection.destroyed) || null
  }

  sendDirectMessageControl (peer, type, room, extra = {}) {
    // This person's ticket for the chat, which the other person's devices hand
    // to this person's devices that lack it. See dmTicket.
    const ticket = (type === 'dm-invite' || type === 'dm-accept') && this.link && !peer.sibling
      ? dmTicket(this.link, room.roomKey)
      : ''
    return this.sendToPeer(peer, {
      type,
      roomKey: room.roomKey,
      fromId: this.localId,
      fromUsername: this.myName() || this.localId,
      fromAvatar: this.profile.avatar || null,
      fromBio: this.profile.bio || '',
      // The device it is for, which may be another of the person's.
      ...(type === 'dm-invite' && { toId: peer.id }),
      ...(ticket && { ticket }),
      ...extra
    })
  }

  async syncHistoryToPeer (peer, roomKey) {
    // No wait while it is open, so the history goes with the join.
    const open = this.feeds.get(roomKey)
    const feed = isOpenFeed(open) ? open : await this.liveFeed(roomKey)
    if (!feed || peer.connection.destroyed) return false
    // Out of the room is out of its history too.
    if (this.isPeerRemovedFromRoom(roomKey, peer)) return false

    // Send only what this peer missed. Someone who just joined starts with an
    // empty room rather than inheriting a stranger's backlog, while a member
    // coming back still gets everything since they were last here. Until they
    // tell us when they joined, send nothing, and leave it not done: their
    // join, which can come after this, sends what they missed.
    const since = this.peerJoinedAt(roomKey, peer.id)
    if (since === null) return false

    const firstIndex = Math.max(this.feedStart(feed), feed.length - MAX_SYNC_MESSAGES)
    for (let index = firstIndex; index < feed.length; index += 1) {
      if (peer.connection.destroyed || !peer.rooms.includes(roomKey)) return false
      try {
        const entry = await feed.get(index, { wait: false })
        if (!entry?.ct && entry?.type !== 'reaction') continue
        if (Number.isFinite(entry?.ts) && entry.ts < since) continue
        const type = entry.type === 'reaction' ? 'sync-reaction' : 'sync'
        const sent = this.sendToPeer(peer, { ...entry, type, roomKey })
        if (!sent && !await waitForConnectionDrain(peer.connection)) return false
      } catch {
        return false
      }
    }
    const sent = this.sendToPeer(peer, { type: 'sync-done' })
    if (!sent && !await waitForConnectionDrain(peer.connection)) return false
    return !peer.connection.destroyed
  }

  async syncHistoryToPeerOnce (peer, roomKey) {
    peer.syncedRooms ||= new Set()
    peer.syncingRooms ||= new Map()
    if (peer.syncedRooms.has(roomKey)) return
    const pending = peer.syncingRooms.get(roomKey)
    if (pending) return pending

    const sync = this.syncHistoryToPeer(peer, roomKey)
      .then((completed) => {
        if (completed || peer.connection.destroyed || !peer.rooms.includes(roomKey)) {
          peer.syncedRooms.add(roomKey)
        }
        return completed
      })
      .finally(() => {
        peer.syncingRooms.delete(roomKey)
        this.bumpVersion()
      })
    peer.syncingRooms.set(roomKey, sync)
    return sync
  }

  relayToRoom (roomKey, message) {
    for (const peer of this.peers.values()) {
      if (!peer.rooms.includes(roomKey)) continue
      if (this.isPeerRemovedFromRoom(roomKey, peer)) continue
      if (!this.sendToPeer(peer, { ...message, roomKey }) && this.isPeerGone(peer)) this.disconnectPeer(peer)
    }
  }

  // A send that returns false onto a full buffer is queued, not lost, and goes
  // out when the buffer drains. Dropping the connection then threw the queued
  // frame away with it, which is how the first message after connecting went
  // missing: it was sent while the profile and history were still going out.
  isPeerGone (peer) {
    return !peer.transport || peer.transport.closed === true || peer.connection.destroyed === true
  }

  sendToPeer (peer, message) {
    try {
      if (!peer.transport) return false
      return peer.transport.send(`${JSON.stringify(toWire(message))}\n`)
    } catch {
      return false
    }
  }

  async appendEntry (roomKey, entry) {
    const feed = await this.liveFeed(roomKey)
    if (!feed) throw new Error('PeerChat room is not ready.')
    const entryBytes = getPeerChatMessageByteLength(JSON.stringify(entry))
    await this.makeRoomSpace(roomKey, feed, entryBytes)
    const roomBytes = this.roomStorageBytes.get(roomKey) || 0
    const projectedRoomBytes = roomBytes + entryBytes + 1
    if (
      feed.length - this.feedStart(feed) >= MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM ||
      projectedRoomBytes > MAX_PEERCHAT_ROOM_STORAGE_BYTES ||
      this.totalStoredBytes + entryBytes + 1 > MAX_PEERCHAT_TOTAL_STORAGE_BYTES
    ) {
      throw new Error('PeerChat storage limit reached. Leave unused rooms or clear P2P data.')
    }
    await feed.append(entry)
    // What the room counts now: another entry may have been stored while
    // this one was, and counted itself already.
    const before = this.roomStorageBytes.get(roomKey) || 0
    const measured = this.storedBytes(feed)
    const measuredRoomBytes = measured !== null && measured >= before ? measured : before + entryBytes + 1
    this.roomStorageBytes.set(roomKey, measuredRoomBytes)
    this.totalStoredBytes += measuredRoomBytes - before
    this.noteMessageAuthor(roomKey, entry)
    // A reaction to a message older than the room's newest is looked up
    // further back, once, to see whose message it is.
    if (entry.type === 'reaction' && entry.emoji && !this.messageAuthors.get(roomKey)?.has(entry.msgId)) {
      await this.rememberOlderIds(roomKey)
    }
    // Something new in a room that moved, from somebody who has not moved
    // yet, counts in the room it went to.
    const shown = this.finalRoomKey(roomKey)
    await this.updateLastMessage(roomKey, entry, shown)
    this.updateUnreadState(roomKey, entry, shown)
    this.bumpVersion()
  }

  updateUnreadState (roomKey, entry, shown = roomKey) {
    const room = this.rooms.get(shown)
    if (!room) return
    const sender = String(entry?.sender || '').toLowerCase()
    // The newest message or reaction the chat has, by its own time: a chat
    // read is read as far as that, a sender's clock a little ahead or not.
    const said = Boolean(sender) && !this.isPeerBlocked(sender) && Boolean(entry?.ct || (entry?.type === 'reaction' && entry.emoji))
    if (said) room.newestAt = laterRead(room.newestAt, normalizePeerChatTimestamp(entry.ts))
    // A chat on screen is read as it comes in, on the person's other devices
    // too.
    if (this.activeRoomKey === shown) {
      if (said) this.readTo(shown, room.newestAt)
      return
    }

    // What you wrote on another of your devices is not news to you.
    if (!sender || this.isOwnDevice(sender) || this.isPeerBlocked(sender)) return
    const timestamp = normalizePeerChatTimestamp(entry?.ts)
    if (timestamp <= (room.lastReadTs || 0)) return

    if (entry?.type === 'reaction') {
      if (!entry.emoji || !this.reactionShows(roomKey, entry)) return
      room.unreadCount = Math.min(MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM, (room.unreadCount || 0) + 1)
      this.schedulePersist()
      return
    }
    if (!entry?.ct) return

    const message = this.entryToMessage(entry, roomKey).message
    room.unreadCount = Math.min(MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM, (room.unreadCount || 0) + 1)
    const username = this.profile.username
    // Named on any of this person's devices: "@ada@desktop1" is ada here too.
    const names = (room.members || []).map((member) => member?.username)
    if (username && mentionsPerson(message, names, [username, this.myName()])) {
      room.unreadMentions = Math.min(room.unreadCount, (room.unreadMentions || 0) + 1)
    }
    this.schedulePersist()
  }

  async updateLastMessage (roomKey, suppliedEntry = null, shown = roomKey) {
    const room = this.rooms.get(shown)
    const feed = await this.liveFeed(roomKey)
    if (!room || !feed || feed.length === 0) return
    if (suppliedEntry && this.isPeerBlocked(suppliedEntry.sender)) return
    if (suppliedEntry?.type === 'reaction' && !this.reactionShows(roomKey, suppliedEntry)) return

    // Each new preview bumps the version: it can be worked out after the
    // change that asked for it, and a screen holding that version gets
    // nothing back (getSnapshot).
    try {
      const entry = suppliedEntry || await this.lastVisibleEntry(roomKey, feed)
      if (!entry) {
        room.lastMessage = null
        this.schedulePersist()
        this.bumpVersion()
        return
      }
      let last
      if (entry?.type === 'reaction' && entry.emoji) {
        const sender = String(entry.sender || '').slice(0, 200)
        last = {
          sender,
          senderName: sender.toLowerCase() === this.localId
            ? 'You'
            : normalizeMemberName(entry.sn) || normalizePeerChatRoomName(sender, 'Peer'),
          message: `reacted ${entry.emoji}`,
          timestamp: normalizePeerChatTimestamp(entry.ts)
        }
      } else {
        if (!entry?.ct) return
        const message = this.entryToMessage(entry, roomKey)
        last = {
          sender: message.sender,
          senderName: message.senderName,
          // A file's message is its hyper:// address, which says nothing in a
          // chat list or a notification. See attachment-label.mjs.
          message: message.fileName ? attachmentLabel(message.fileName).slice(0, 120) : message.message.slice(0, 120),
          timestamp: message.timestamp
        }
      }
      // The list shows a chat's newest message, and sorts by it. One that
      // comes late, as history does from a device that was away, is older:
      // it goes in the chat and leaves the list as it is. A sender's clock
      // ahead of this phone's counts as now, or it would hold its chat above
      // newer ones. A preview from someone blocked since then gives way.
      const now = Date.now()
      last.timestamp = Math.min(last.timestamp, now)
      const shownNow = room.lastMessage
      if (shownNow && Math.min(shownNow.timestamp, now) > last.timestamp && !this.isPeerBlocked(shownNow.sender)) return
      room.lastMessage = last
      this.schedulePersist()
      this.bumpVersion()
    } catch {}
  }

  // The newest entry that is not from someone blocked, nor a reaction the
  // list leaves out, looked for as far back as a room's history is ever read.
  async lastVisibleEntry (roomKey, feed) {
    const firstIndex = Math.max(this.feedStart(feed), feed.length - MAX_RETURNED_ENTRIES)
    for (let index = feed.length - 1; index >= firstIndex; index -= 1) {
      try {
        const entry = await feed.get(index, { wait: false })
        if (this.isPeerBlocked(entry?.sender)) continue
        if (entry?.type === 'reaction' && !this.reactionShows(roomKey, entry)) continue
        return entry
      } catch {}
    }
    return null
  }

  async readMessages (roomKey, { limit } = {}) {
    const feed = await this.liveFeed(roomKey)
    if (!feed) return { messages: [], hasOlder: false }
    const wanted = Number.isSafeInteger(limit)
      ? Math.min(MAX_HISTORY_MESSAGES, Math.max(MAX_RETURNED_MESSAGES, limit))
      : MAX_RETURNED_MESSAGES

    // With the history of the rooms it moved from, oldest first, read as far
    // back as one room's always was, or further when more is asked for. A
    // message from an older room keeps that room's key, which is what opens
    // its files.
    const sources = []
    let budget = wanted * ENTRIES_PER_RETURNED_MESSAGE
    let hasOlder = false
    for (const key of [roomKey, ...this.roomsBefore(roomKey).reverse()]) {
      const source = await this.liveFeed(key)
      if (!source) continue
      const stored = source.length - this.feedStart(source)
      if (budget <= 0) {
        if (stored > 0) hasOlder = true
        continue
      }
      const take = Math.min(stored, budget)
      if (take < stored) hasOlder = true
      sources.unshift({ key, feed: source, from: source.length - take })
      budget -= take
    }
    // And the chats with the same person shown in this one, written at the
    // same time as it rather than before it: each read as far back as one
    // chat is, and the newest of all of them kept.
    const merged = this.mergedRooms(roomKey)
    for (const key of merged) {
      const source = await this.liveFeed(key)
      if (!source) continue
      const stored = source.length - this.feedStart(source)
      const take = Math.min(stored, wanted * ENTRIES_PER_RETURNED_MESSAGE)
      if (take < stored) hasOlder = true
      sources.push({ key, feed: source, from: source.length - take })
    }

    const messages = []
    const reactions = new Map()
    const authors = new Map()
    const ids = new Set()
    // What was read last time, which a log that only grows still holds: only
    // the new end is read and opened again. Kept for this read's entries.
    const kept = new Map()
    for (const { key, feed: source, from } of sources) {
      const read = this.readEntries.get(source) || new Map()
      kept.set(source, read)
      for (const index of read.keys()) if (index < from) read.delete(index)
      for (let index = from; index < source.length; index += 1) {
        try {
          let entry = read.get(index)
          if (!entry) {
            entry = await source.get(index, { wait: false })
            if (entry) read.set(index, entry)
          }
          // A copy stored a second time, as earlier builds could after a
          // restart, shows once, where it first came.
          if (entry?.id) {
            if (ids.has(entry.id)) continue
            ids.add(entry.id)
          }
          this.collectEntryAuthor(authors, entry)
          if (this.isPeerBlocked(entry?.sender)) continue
          if (entry?.type === 'reaction') {
            this.collectReaction(reactions, entry)
            continue
          }
          // Every line this phone wrote about the room, who joined as well as the
          // moderation notices. Only the notices used to come back, so a join
          // was written into the room and never shown.
          if (entry?.type === 'system') {
            const notice = this.entryToSystemMessage(entry)
            if (notice) messages.push(notice)
            continue
          }
          if (!entry?.ct) continue
          const message = this.entryToMessage(entry, key)
          messages.push(key === roomKey ? message : { ...message, roomKey: key })
        } catch {}
      }
    }
    this.readEntries = kept
    this.rememberFeedAuthors(roomKey, authors)
    if (messages.length > wanted) hasOlder = true
    if (merged.length) messages.sort((left, right) => left.timestamp - right.timestamp)
    return {
      messages: messages
        .slice(-wanted)
        .map((message) => ({
          ...message,
          reactions: this.summarizeReactions(reactions.get(message.id))
        }))
        .sort((left, right) => left.timestamp - right.timestamp),
      hasOlder
    }
  }

  /**
   * The chat list's search: the newest messages, in every chat on this phone,
   * whose words or file name have the query in them. Only what is stored here
   * is read, and nothing goes out to anyone, so a search tells nobody what was
   * looked for.
   *
   * Each chat is searched as far back as MAX_PEERCHAT_SEARCHED_ENTRIES, and
   * the text of what was opened is kept for the next search, which is the next
   * letter typed. One search at a time, so two never open the same messages
   * at once. See search.mjs.
   */
  searchMessages (request = {}) {
    const run = this.searchQueue.then(() => this.runSearch(request))
    this.searchQueue = run.catch(() => {})
    return run
  }

  async runSearch ({ query, limit } = {}) {
    const needle = normalizePeerChatSearchQuery(query)
    if (!needle) return { results: [] }
    const wanted = Number.isSafeInteger(limit) && limit > 0
      ? Math.min(limit, MAX_PEERCHAT_SEARCH_RESULTS)
      : MAX_PEERCHAT_SEARCH_RESULTS

    const results = []
    for (const room of [...this.rooms.values()]) {
      // A room that moved is searched as part of the room it went to, and a
      // chat shown in another as part of that one.
      if (room.movedTo || room.mergedInto || !this.rooms.has(room.roomKey)) continue
      const shown = this.roomName(room)
      let found = 0
      // A message stored in a room and in the one it moved from shows once.
      const ids = new Set()
      // Newest first: this room, then the ones it moved from, then the chats
      // shown in it.
      for (const key of [room.roomKey, ...this.roomsBefore(room.roomKey).reverse(), ...this.mergedRooms(room.roomKey)]) {
        const texts = await this.searchTextsFor(key)
        for (let index = texts.length - 1; index >= 0 && found < wanted; index -= 1) {
          const text = texts[index]
          if (this.isPeerBlocked(text.sender) || ids.has(text.id)) continue
          if (!text.words.toLocaleLowerCase().includes(needle)) continue
          ids.add(text.id)
          found += 1
          results.push({
            roomKey: room.roomKey,
            roomName: shown,
            isDM: room.isDM === true,
            id: text.id,
            sender: text.sender,
            senderName: text.senderName,
            self: this.isOwnDevice(text.sender),
            message: text.fileName ? attachmentLabel(text.fileName) : peerChatSearchSnippet(text.words, needle),
            ...(text.fileName && { fileName: text.fileName }),
            timestamp: text.timestamp
          })
        }
        if (found >= wanted) break
      }
    }
    results.sort((left, right) => right.timestamp - left.timestamp)
    return { results: results.slice(0, wanted) }
  }

  // A feed's newest messages as text, oldest first, opened once and added to
  // as the feed grows. Reactions and notices are left out.
  async searchTextsFor (feedKey) {
    const feed = await this.liveFeed(feedKey)
    if (!feed) return []
    const floor = Math.max(this.feedStart(feed), feed.length - MAX_PEERCHAT_SEARCHED_ENTRIES)
    let kept = this.searchTexts.get(feedKey)
    if (!kept || kept.length > feed.length) {
      this.forgetSearchTexts(feedKey)
      kept = { length: floor, texts: [], characters: 0 }
    }
    for (let index = Math.max(floor, kept.length); index < feed.length; index += 1) {
      try {
        const entry = await feed.get(index, { wait: false })
        if (!entry?.ct || entry.type === 'reaction' || entry.type === 'system') continue
        const message = this.entryToMessage(entry, feedKey)
        const words = message.fileName || message.message.slice(0, MAX_PEERCHAT_SEARCHED_CHARACTERS)
        kept.texts.push({
          index,
          id: message.id,
          sender: message.sender,
          senderName: message.senderName,
          words,
          ...(message.fileName && { fileName: message.fileName }),
          timestamp: message.timestamp
        })
        kept.characters += words.length
      } catch {}
    }
    kept.length = feed.length
    // What fell below the window as the feed grew.
    while (kept.texts.length && kept.texts[0].index < floor) kept.characters -= kept.texts.shift().words.length
    this.searchTextCharacters -= this.searchTexts.get(feedKey)?.counted || 0
    if (this.searchTextCharacters + kept.characters > MAX_PEERCHAT_SEARCH_CACHE_CHARACTERS) {
      // Too much to keep with the rest: this search uses it, and the next one
      // opens it again.
      this.searchTexts.delete(feedKey)
      return kept.texts
    }
    kept.counted = kept.characters
    this.searchTextCharacters += kept.counted
    this.searchTexts.set(feedKey, kept)
    return kept.texts
  }

  forgetSearchTexts (feedKey) {
    const kept = this.searchTexts.get(feedKey)
    if (!kept) return
    this.searchTextCharacters -= kept.counted || 0
    this.searchTexts.delete(feedKey)
  }

  collectEntryAuthor (authors, entry) {
    const id = normalizePeerChatPeerId(entry?.sender)
    const username = normalizeMemberName(entry?.sn)
    if (!id || !username || id === this.localId || authors.has(id)) return
    authors.set(id, username)
  }

  // Desktop lists everyone who has ever spoken in the room, not just the peers
  // that happen to be connected. The feed is the only record of the rest, so
  // their names are lifted out of it and kept with the room.
  rememberFeedAuthors (roomKey, authors) {
    const room = this.rooms.get(roomKey)
    if (!room || authors.size === 0) return

    const members = Array.isArray(room.members) ? room.members : []
    const known = new Set(members.map((member) => member.id))
    let changed = false
    for (const [id, username] of authors) {
      if (known.has(id)) continue
      // No joinedAt on purpose: that belongs to an announced join and drives
      // which history a peer is sent.
      members.push({ id, username, bio: '', avatar: null })
      changed = true
    }
    if (!changed) return
    room.members = members
    this.schedulePersist()
  }

  collectReaction (reactions, suppliedEntry) {
    const entry = normalizePeerChatReaction(suppliedEntry)
    if (!entry) return

    let bySender = reactions.get(entry.msgId)
    if (!bySender) {
      bySender = new Map()
      reactions.set(entry.msgId, bySender)
    }
    const previous = bySender.get(entry.sender)
    if (!previous || previous.ts <= entry.ts) bySender.set(entry.sender, entry)
  }

  // Each emoji on a message, in the order they were first put there, with
  // who put it, so holding one shows them.
  summarizeReactions (bySender) {
    if (!bySender) return []
    const grouped = new Map()
    for (const entry of [...bySender.values()].sort((left, right) => left.ts - right.ts)) {
      if (!entry.emoji) continue
      let reaction = grouped.get(entry.emoji)
      if (!reaction) {
        reaction = { emoji: entry.emoji, count: 0, self: false, people: [] }
        grouped.set(entry.emoji, reaction)
      }
      reaction.count += 1
      const self = entry.sender.toLowerCase() === this.localId
      if (self) reaction.self = true
      if (reaction.people.length < MAX_LISTED_REACTORS) {
        reaction.people.push({
          id: entry.sender,
          name: normalizeMemberName(entry.sn) || normalizePeerChatRoomName(entry.sender, 'Peer'),
          ...(self && { self: true })
        })
      }
    }
    return [...grouped.values()]
  }

  entryToMessage (entry, roomKey) {
    const sender = String(entry.sender || '').slice(0, 200)
    // Opened once: the same entry is read again on every change in the room.
    let payload = this.openedEntries.get(entry)
    if (!payload) {
      payload = decodeMessagePayload(decryptPeerChatMessage(entry, roomKey, this.openingKey(roomKey, entry.e)))
      this.openedEntries.set(entry, payload)
    }
    const message = normalizePeerChatMessage(payload.text)
    if (!message) throw new Error('Invalid PeerChat message payload')
    // A signed body is kept as it came, so a preview the room's filters hold
    // back is left out here. In a room whose keys rotate, the reply and the
    // file's details are inside the body.
    const preview = this.sanitizeModeratedPreview(payload.preview, this.moderationFor(this.rooms.get(roomKey)))
    const file = payload.fileName ? payload : entry
    return {
      id: String(entry.id || ''),
      sender,
      senderName: normalizeMemberName(entry.sn) || normalizePeerChatRoomName(sender, 'Peer'),
      message,
      ...(preview && { preview }),
      ...(payload.fileKey && { fileKey: payload.fileKey }),
      ...(normalizePeerChatAttachment({
        message,
        fileName: file.fileName,
        fileSize: file.fileSize,
        fileEnc: file.fileEnc
      }) || {}),
      replyTo: normalizePeerChatReply(payload.replyTo) || normalizePeerChatReply(entry.replyTo),
      ...(entry.fwd === true && { forwarded: true }),
      timestamp: normalizePeerChatTimestamp(entry.ts),
      // From this person's other devices too, so a chat with yourself, or a
      // room you write in from the desktop, reads as one side.
      self: this.isOwnDevice(sender)
    }
  }

  // A person's name from what this phone has heard, never their id again.
  nameForPeer (peerId) {
    const id = normalizePeerChatPeerId(peerId)
    if (!id) return ''
    if (id === this.localId) return this.myName()
    const real = (value) => {
      const name = normalizeMemberName(value)
      return name && name !== id ? name : ''
    }
    for (const peer of this.peers.values()) {
      if (normalizePeerChatPeerId(peer.id) === id && real(peer.username)) return real(peer.username)
    }
    for (const room of this.rooms.values()) {
      const name = real(room.members?.find((member) => member.id === id)?.username)
      if (name) return name
    }
    return ''
  }

  isMemberName (name) {
    if (this.myName() === name) return true
    for (const room of this.rooms.values()) {
      if (room.members?.some((member) => member.username === name && member.id !== name)) return true
    }
    return false
  }

  isOwnDevice (peerId) {
    const id = normalizePeerChatPeerId(peerId)
    return Boolean(id) && (id === this.localId || this.siblings.has(id))
  }

  // A line written with an id where the name belongs reads with the name, or
  // not at all when the person never took one.
  entryToSystemMessage (entry) {
    const message = nameNotice(String(entry.message || ''), (id) => this.nameForPeer(id), (name) => this.isMemberName(name))
    if (!message) return null
    return {
      id: String(entry.id || ''),
      sender: '',
      senderName: 'PeerChat',
      message: message.slice(0, 500),
      timestamp: normalizePeerChatTimestamp(entry.ts),
      self: false,
      system: true
    }
  }

  // A direct chat with another of your devices is a chat with yourself. One
  // with somebody who proved who they are is with them on all their devices,
  // so it goes by their name without the device's label.
  roomName (room) {
    if (room.isDM && room.dmWith && this.isOwnDevice(room.dmWith)) return 'You'
    return room.isDM && room.dmPerson && room.name ? personName(room.name) : room.name
  }

  publicRoom (room, { members = true } = {}) {
    const peerCount = this.countRoomPeers(room.roomKey)
    return {
      roomKey: room.roomKey,
      name: this.roomName(room),
      bio: room.bio || '',
      link: room.link || '',
      avatar: room.avatar || null,
      isDM: room.isDM === true,
      dmWith: room.dmWith || null,
      dmWithKey: room.dmWithKey || null,
      // The same answer the person's dot gives everywhere else.
      ...(room.isDM === true && { dmOnline: this.isPeerOnline(room.dmWith) || this.isPersonOnline(room.dmPerson), dmIdle: this.isPeerIdle(room.dmWith) }),
      pendingAcceptance: room.pendingAcceptance === true,
      rejected: room.rejected === true,
      isHost: room.isHost === true,
      rotates: Boolean(this.roomChainFor(room.roomKey)),
      isCreator: this.isRoomCreator(room.roomKey),
      removedByCreator: this.isRemovedFromRoom(room.roomKey),
      bans: normalizePeerChatRoomBans(room.bans),
      isPinned: room.isPinned === true,
      isMuted: room.isMuted === true,
      createdAt: normalizePeerChatReadTimestamp(room.createdAt),
      createdBy: normalizePeerChatPeerId(room.createdBy),
      createdByName: normalizeMemberName(room.createdByName),
      moderation: normalizePeerChatModeration(room.moderation, room.roomKey),
      blockedByPeer: room.blockedByPeer === true,
      leftByPeer: room.isDM === true && room.leftByPeer === true,
      ...(room.isDM === true && room.leftByPeer === true && { leftByName: room.leftByName || '' }),
      lastMessage: room.lastMessage || null,
      unreadCount: room.unreadCount || 0,
      unreadMentions: room.unreadMentions || 0,
      lastReadTs: normalizePeerChatReadTimestamp(room.lastReadTs),
      ...(members && { members: this.listRoomMembers(room.roomKey) }),
      peerCount,
      connectionState: this.getRoomConnectionState(room.roomKey, peerCount),
      ...this.inviteCreator(room)
    }
  }

  // Who made a room, for its invite, so whoever joins from it knows from the
  // start: the creator key, and the secret behind the room's key when this
  // phone holds one that checks out. Never for a direct message, and never for
  // P2P Republic, whose creator key ships with the app. The secret is as
  // private as the room key. See app/peerchat/peerchat-invite.mjs.
  inviteCreator (room) {
    if (room.isDM || PINNED_PEERCHAT_CREATOR_KEYS[room.roomKey]) return {}
    const key = resolvePeerChatCreatorKey(room.roomKey, room.creatorKey)
    if (!key) return {}
    const proof = this.creatorProofFor(room.roomKey)
    return { creatorKey: key, ...(proof && { creatorProof: proof }) }
  }

  getRoomConnectionState (roomKey, peerCount = this.countRoomPeers(roomKey)) {
    if (this.pendingJoins.has(roomKey) || !this.joinedRooms.has(roomKey) || !this.feeds.has(roomKey)) {
      return 'connecting'
    }
    if (this.feeds.get(roomKey).length === 0) {
      for (const peer of this.peers.values()) {
        if (peer.rooms.includes(roomKey) && peer.syncingRooms?.has(roomKey)) return 'syncing'
      }
    }
    return peerCount > 0 ? 'connected' : 'waiting'
  }

  /**
   * Removing people from a room.
   *
   * There is no server, so this is what every honest client agrees to do. What
   * keeps it from being a free-for-all is that hyperswarm's handshake already
   * told both sides who the other is, so a removal is checked against the
   * connection it came in on. See room-moderation.mjs.
   */
  isRoomCreator (roomKey) {
    const room = this.rooms.get(roomKey)
    if (!room) return false
    const creatorKey = resolvePeerChatCreatorKey(roomKey, room.creatorKey)
    // A room made before any of this has no key on record. Its host is still
    // its host locally, which is what lets them fill the key in.
    return creatorKey ? creatorKey === this.localKey : room.isHost === true
  }

  isPeerRemovedFromRoom (roomKey, peer) {
    const room = this.rooms.get(roomKey)
    if (!room?.bans?.length) return false
    return isPeerChatPeerBanned(room.bans, { peerId: peer.id, connectionKey: peer.key })
  }

  /**
   * By id alone, for the member list and for history somebody else relays.
   *
   * Weaker than the connection check: a ban held by key cannot be matched
   * against an id, so it only catches what the room already knows about them.
   */
  isPeerIdRemovedFromRoom (roomKey, peerId) {
    const room = this.rooms.get(roomKey)
    if (!room?.bans?.length) return false
    return isPeerChatPeerBanned(room.bans, { peerId })
  }

  /**
   * The line in the room saying somebody was removed.
   *
   * Written by each peer that honours the removal rather than relayed, so it
   * appears exactly where the removal took effect and cannot be forged by
   * somebody who is not the creator.
   */
  /**
   * "Somebody joined", the way desktop has always written it.
   *
   * Mobile wrote nothing at all, so a room on a phone never said who had
   * turned up. By name: the id is eight characters of a public key and means
   * nothing to anybody reading the room, so a peer we already have a name for
   * keeps it even when the announcement arrives without one.
   */
  async appendJoinNotice (roomKey, peer, message, wasMember) {
    if (wasMember) return
    const realName = (value) => {
      const name = normalizeMemberName(value)
      return name && name !== peer.id ? name : ''
    }
    const name = realName(message.username) ||
      realName(peer.username) ||
      realName(this.rooms.get(roomKey)?.members?.find((member) => member.id === peer.id)?.username)
    // Someone without a name yet is not in the conversation. Asked before the
    // line's id is taken, so their join with a name still gets one.
    if (!name) return
    const id = `${wireTopic(roomKey)}-${peer.id}-join-${message.ts || Date.now()}`
    // By the id the line is kept under, which is what a restart reads back,
    // and by the announcement's own id when it has one.
    if (!this.trackMessageId(roomKey, id)) return
    if (typeof message.id === 'string' && message.id !== id && !this.trackMessageId(roomKey, message.id)) return
    if (!this.feeds.has(roomKey)) return
    try {
      await this.appendEntry(roomKey, {
        id,
        type: 'system',
        message: `${name} joined`,
        ts: message.ts || Date.now()
      })
    } catch (error) {
      console.warn('[peerchat] Unable to record a join:', error)
    }
  }

  // The other person in a direct chat left it. Only the two people in it and
  // their own devices hold its key, and this came from a device that proved
  // it holds it and is not one of ours, about itself, so it is them. The chat
  // says so and takes no more messages, as after a block, until they come
  // back. Another of this person's own devices leaving it means this person
  // left it, so this device leaves it too.
  async directChatLeft (peer, roomKey, message) {
    const room = this.rooms.get(roomKey)
    if (!room?.isDM || !room.dmWith) return
    const at = Math.min(normalizePeerChatTimestamp(message.ts), Date.now())
    if (this.isOwnDevice(peer.id)) {
      // That chat alone: a device that leaves a chat shown with others leaves
      // each of them, and one of an earlier PeerChat, which showed them apart,
      // may have left only the empty one.
      if (!this.isOwnDevice(room.dmWith) && at > roomJoinTime(room)) {
        await this.leaveOneRoom(roomKey).catch(() => {})
        this.mergeDirectChats()
      }
      return
    }
    // From before they came back, or before this person asked them again:
    // old news, which one of their devices that left with them sends to
    // every device it meets for a while.
    if (at < (room.backAt || 0)) return
    if (room.leftByPeer && (room.leftAt || 0) >= at) return
    const name = normalizeMemberName(message.username)
    room.leftByPeer = true
    room.leftAt = at
    room.leftByName = name && name !== peer.id ? name : (normalizeMemberName(peer.username) || room.name || '')
    this.mergeDirectChats()
    this.schedulePersist()
    if (!room.leftByName || !this.feeds.has(roomKey)) return
    const id = typeof message.id === 'string' && message.id.length <= 128
      ? message.id
      : `${wireTopic(roomKey)}-${peer.id}-left-${at}`
    if (!this.trackMessageId(roomKey, id)) return
    try {
      await this.appendEntry(roomKey, { id, type: 'system', message: `${room.leftByName} left`, ts: at })
    } catch (error) {
      console.warn('[peerchat] Unable to record a leave:', error)
    }
  }

  // Back in a direct chat they left: a join or a message after the leave.
  directChatBack (room, peerId, at) {
    if (!room?.isDM || !room.leftByPeer || this.isOwnDevice(peerId)) return false
    if (!(at > (room.leftAt || 0))) return false
    room.leftByPeer = false
    delete room.leftAt
    delete room.leftByName
    room.backAt = at
    this.schedulePersist()
    return true
  }

  async appendRemovalNotice (roomKey, peerId, username, at = Date.now()) {
    const room = this.rooms.get(roomKey)
    const name = normalizeMemberName(username) ||
      room?.members?.find((member) => member.id === peerId)?.username ||
      peerId
    // By name, because "the creator" tells nobody in the room who that was.
    const by = this.isRoomCreator(roomKey)
      ? (this.myName() || this.localId)
      : (room?.createdByName || room?.createdBy || 'whoever made the room')
    try {
      await this.appendEntry(roomKey, {
        id: `removed-${roomKey}-${peerId}-${at}`,
        type: 'system',
        moderationNotice: true,
        message: `${name} was removed from the room by ${by}`,
        ts: at
      })
    } catch (error) {
      console.warn('[peerchat] Unable to record a removal:', error)
    }
  }

  rememberRemoval (roomKey, room) {
    this.removedRooms.set(roomKey, {
      creatorKey: normalizePeerChatCreatorKey(room.creatorKey),
      createdByName: typeof room.createdByName === 'string' ? room.createdByName : '',
      bans: normalizePeerChatRoomBans(room.bans),
      at: Date.now()
    })
    if (this.removedRooms.size > MAX_LEFT_ROOMS) {
      const oldest = [...this.removedRooms.entries()].sort((a, b) => a[1].at - b[1].at)[0][0]
      this.removedRooms.delete(oldest)
    }
  }

  /** Whether this device is the one that was removed. */
  isRemovedFromRoom (roomKey) {
    const room = this.rooms.get(roomKey)
    if (!room?.bans?.length || this.isRoomCreator(roomKey)) return false
    return isPeerChatPeerBanned(room.bans, { peerId: this.localId, connectionKey: this.localKey })
  }

  // The chain a room's messages are sealed with, or null for a room that seals
  // with its room key, as every room did before chains. See key-chain.mjs.
  roomChainFor (roomKey) {
    if (!roomRotates(roomKey)) return null
    return normalizeKeyChain(this.rooms.get(roomKey)?.chain)
  }

  // Whether a file sent here is sealed with a key of its own, carried inside
  // its message: only in a room whose messages use a chain, as only a device
  // that can read those knows to look for it.
  filesHaveOwnKeys (roomKey) {
    return Boolean(this.roomChainFor(this.roomKeyFor(roomKey)))
  }

  // Sealing now: the hour's key, and the hour as e, in a room with a chain.
  // Any other room, or this one before its chain has reached this phone, seals
  // with the room key as before.
  sealingKey (roomKey, now = Date.now()) {
    const chain = this.roomChainFor(roomKey)
    const e = chain ? hourOf(now) : undefined
    const hourKey = chain ? messageKeyAt(chain, e) : null
    return hourKey ? { e, hourKey } : { e: undefined, hourKey: null }
  }

  // Opening: the key for the hour a message names, or null for the room key
  // when it names none. Before the first hour this phone holds there is no
  // key, which is the point: a key given later reads nothing older.
  openingKey (roomKey, e) {
    if (e === undefined || e === null) return null
    const hourKey = Number.isSafeInteger(e) ? messageKeyAt(this.roomChainFor(roomKey), e) : null
    if (!hourKey) throw new Error('No key for that hour')
    return hourKey
  }

  // A room's current key, for somebody now in it. Never an earlier hour's:
  // whoever joins reads from now on, not what came before.
  sendRoomChain (peer, roomKey) {
    const chain = this.roomChainFor(roomKey)
    if (!chain || this.isPeerRemovedFromRoom(roomKey, peer)) return
    const gift = currentKeyGift(chain)
    if (gift) this.sendToPeer(peer, { type: 'room-chain', roomKey, ...gift })
  }

  broadcastRoomChain (roomKey, exceptPeer = null) {
    for (const peer of this.peers.values()) {
      if (peer === exceptPeer || !peer.rooms.includes(roomKey)) continue
      this.sendRoomChain(peer, roomKey)
    }
  }

  // Who is on the other end of a local network connection, if they share a
  // room with this phone (a left direct chat counts, so its leave can still
  // reach them) or are another of this person's devices. Null otherwise:
  // they learn nothing about who this is either. Started at once, with the
  // signing keys still loading if need be, as the other side's gate is
  // refused while this side has none open.
  async identifyOnLan (connection) {
    const result = await this.identityGate(connection, {
      keyPair: this.signingKeysLoading.then(() => this.signingKeys),
      secrets: this.lanSecrets(),
      context: 'peersky-chat'
    })
    return result?.publicKey || null
  }

  lanSecrets () {
    const keys = new Set([...this.rooms.keys(), ...this.farewells.keys()])
    const secrets = [...keys].filter((key) => /^[0-9a-f]{64}$/.test(key)).map((key) => b4a.from(key, 'hex'))
    if (this.link?.key) secrets.push(b4a.from(this.link.key, 'hex'))
    return secrets
  }

  // The network key's pair, which is the one hyper-sdk connects with.
  async loadSigningKeys () {
    const candidates = []
    try {
      if (typeof this.sdk.corestore?.createKeyPair === 'function') {
        candidates.push(await this.sdk.corestore.createKeyPair('noise'))
      }
    } catch {}
    this.signingKeys = pickSigningKeyPair(this.localKey, candidates)
  }

  // The creator's list, signed, so anybody in the room can pass it on. A list
  // from before lists were signed is signed the first time it goes out, and a
  // list the creator just changed gets a new version.
  signedRemovalsFor (roomKey) {
    const room = this.rooms.get(roomKey)
    if (!room) return null
    const held = normalizeSignedRemovals(room.bansSigned)
    if (held.sig) return held
    if (!this.signingKeys || !this.isRoomCreator(roomKey)) return null
    const version = nextRemovalsVersion(held.v)
    const sig = signRemovals({ topic: wireTopic(roomKey), version, bans: room.bans, keyPair: this.signingKeys })
    if (!sig) return null
    room.bansSigned = { v: version, sig }
    this.schedulePersist()
    return room.bansSigned
  }

  // A list changed here, by the creator: the old signature no longer fits it.
  // The version stays, so the next one is later.
  unsignRemovals (room) {
    room.bansSigned = { v: normalizeSignedRemovals(room.bansSigned).v, sig: '' }
  }

  sendRoomBans (peer, roomKey) {
    const room = this.rooms.get(roomKey)
    if (!room) return
    const signed = this.signedRemovalsFor(roomKey)
    // Unsigned, a list only counts from the creator, so only the creator sends
    // one. Signed, anyone in the room passes it on. An older build checks the
    // connection either way, and drops it from anyone else.
    if (!signed && !this.isRoomCreator(roomKey)) return
    this.sendToPeer(peer, {
      type: 'room-bans',
      roomKey,
      bans: normalizePeerChatRoomBans(room.bans),
      ...(signed && { signed })
    })
  }

  // Everyone in the room this phone is connected to, but whoever it came from.
  broadcastRoomBans (roomKey, exceptPeer = null) {
    for (const peer of this.peers.values()) {
      if (peer === exceptPeer || !peer.rooms.includes(roomKey)) continue
      this.sendRoomBans(peer, roomKey)
    }
  }

  receiveRoomBans (roomKey, peer, bans, signedValue) {
    const room = this.rooms.get(roomKey)
    if (!room) return
    const held = normalizeSignedRemovals(room.bansSigned)
    const signed = normalizeSignedRemovals(signedValue)
    const creatorKey = resolvePeerChatCreatorKey(roomKey, room.creatorKey)

    // Signed with the creator key, it counts from anyone, when it is newer
    // than the list here, and it goes on to everyone else in the room. That is
    // how a removal reaches people who never meet the creator.
    if (signed.sig && checkSignedRemovals({ topic: wireTopic(roomKey), creatorKey, bans, signed })) {
      if (signed.v <= held.v) return
      this.applyRoomBans(roomKey, bans)
      room.bansSigned = signed
      this.persistNow()
      this.bumpVersion()
      this.broadcastRoomBans(roomKey, peer)
      return
    }

    // Signed, but this phone does not know who made the room yet, or knows it
    // only on somebody's word and the list does not check out under that:
    // kept, newest only, and checked once it does know. A list held under a
    // key that may be wrong says nothing about which version is newest. See
    // applyPendingBans.
    if (signed.sig && !this.creatorKeyProven(roomKey)) {
      const pendingV = normalizeSignedRemovals(room.pendingBans?.signed).v
      if (signed.v > pendingV && (creatorKey || signed.v > held.v)) {
        room.pendingBans = { bans: normalizePeerChatRoomBans(bans), signed }
        this.schedulePersist()
      }
      return
    }

    // Unsigned, from an older build: only the creator, proven by the
    // connection rather than claimed in the payload.
    if (!isPeerChatRoomCreator({
      roomKey,
      storedKey: room.creatorKey,
      connectionKey: peer.key
    })) return
    this.applyRoomBans(roomKey, bans)
    // No signature to pass on, and the version stays, so an older signed list
    // cannot undo this one.
    room.bansSigned = { v: held.v, sig: '' }
    this.persistNow()
    this.bumpVersion()
  }

  // A new list for a room, from its creator one way or another. It replaces
  // the list here outright: the creator is the record.
  applyRoomBans (roomKey, bans) {
    const room = this.rooms.get(roomKey)
    const before = new Set(normalizePeerChatRoomBans(room.bans).map((ban) => ban.id))
    room.bans = normalizePeerChatRoomBans(bans)
    // Only a removal made since this phone joined is news here. A newcomer
    // gets the whole list the first time it hears it, and turning it into
    // notices greeted every new member with the names of everyone ever
    // removed. Without a join time, nothing before now counts.
    const since = room.joinedAt || Date.now()
    for (const ban of room.bans) {
      if (before.has(ban.id) || !(ban.at > since)) continue
      this.appendRemovalNotice(roomKey, ban.id, ban.name, ban.at).catch(() => {})
    }
    // Anyone the creator has let back in stops being filtered out of the list.
    room.members = (room.members || []).filter((member) => (
      !isPeerChatPeerBanned(room.bans, { peerId: member.id })
    ))
    // Let back in, this phone has no removal left to remember.
    if (!this.isRemovedFromRoom(roomKey)) this.removedRooms.delete(roomKey)
  }

  /** Drop anyone in the room who is no longer welcome in it. */
  async removeRoomMember ({ roomKey, peerId }) {
    const normalized = this.roomKeyFor(roomKey)
    const room = this.rooms.get(normalized)
    if (!room) throw new Error('PeerChat room not found.')
    if (room.isDM) throw new Error('There is nobody to remove from a direct message.')
    if (!this.isRoomCreator(normalized)) {
      throw new Error('Only the person who made this room can remove people from it.')
    }

    const id = normalizePeerChatPeerId(peerId)
    if (!id) throw new Error('Invalid PeerChat member.')
    if (id === this.localId) throw new Error('You cannot remove yourself from your own room.')

    // Every one of the person's devices goes, not only the one picked: each
    // device is a member of its own, and removing one left the rest in the
    // room. A device is theirs only by the person key its own profile proved
    // (person-proof.mjs). One of this person's own devices is not them leaving
    // their room, so only that one goes.
    const person = this.personOf(id)
    const everyDevice = Boolean(person) && person !== (this.link ? personKey(this.link) : '')
    const ids = everyDevice ? [id, ...this.devicesOfPerson(person).filter((other) => other !== id)] : [id]
    if (everyDevice) rememberRemovedPerson(room, person)
    // And the room moves to a new key for the people still in it, which none
    // of the devices removed hears. See room-move.mjs.
    const movedTo = await this.removeFromRoom(normalized, ids)
    const shown = this.rooms.get(movedTo) || room
    // The room back, so the list on screen updates from the answer rather than
    // waiting on the next poll to notice.
    return { ok: true, removed: ids, room: this.publicRoom(shown), rooms: this.listRooms(), ...(movedTo && { movedTo }) }
  }

  // Out of the room, each by their own removal, the full key wherever it is
  // known. The list goes to everyone, and the room moves to a new key that
  // none of them hears.
  async removeFromRoom (roomKey, ids) {
    const room = this.rooms.get(roomKey)
    const targets = ids.map(normalizePeerChatPeerId).filter((id) => id && id !== this.localId)
    if (!room || targets.length === 0) return null
    for (const id of targets) {
      const connected = [...this.peers.values()]
        .find((peer) => peer.id === id && peer.rooms.includes(roomKey))
      const known = this.knownMember(id)
      const name = (room.members || []).find((member) => member.id === id)?.username ||
        connected?.username || known?.username || id
      // The name goes with the removal, for anyone in the room who never met them.
      room.bans = addPeerChatRoomBan(room.bans, { id, key: connected?.key || known?.key || '', name })
      room.members = (room.members || []).filter((member) => member.id !== id)
      await this.appendRemovalNotice(roomKey, id, name)
    }
    this.unsignRemovals(room)
    this.broadcastRoomBans(roomKey)
    this.persistNow()
    this.bumpVersion()
    return this.moveRoom(roomKey)
  }

  // The person a member is, by the person key their own profile proved over
  // their own connection, or ''.
  personOf (peerId) {
    const id = normalizePeerChatPeerId(peerId)
    if (!id) return ''
    for (const peer of this.peers.values()) {
      if (peer.id === id && peer.person) return peer.person
    }
    return this.knownMember(id)?.person || ''
  }

  // A member of any room here with a person key on record, for one that is offline.
  knownMember (peerId) {
    for (const room of this.rooms.values()) {
      const member = (room.members || []).find((entry) => entry.id === peerId && entry.person)
      if (member) return member
    }
    return null
  }

  // Every device known to be this person, by a proof that checked out.
  devicesOfPerson (person) {
    if (!person) return []
    const ids = new Set()
    for (const room of this.rooms.values()) {
      for (const member of room.members || []) if (member.person === person) ids.add(member.id)
    }
    for (const peer of this.peers.values()) if (peer.person === person) ids.add(normalizePeerChatPeerId(peer.id))
    ids.delete(this.localId)
    ids.delete('')
    return [...ids]
  }

  // A device of somebody this phone removed, proving it is theirs: out of every
  // room of ours they were removed from.
  async removeLateDevices (peer, person) {
    const id = normalizePeerChatPeerId(peer.id)
    for (const [roomKey, room] of [...this.rooms.entries()]) {
      if (!Array.isArray(room.removedPersons) || !room.removedPersons.includes(person)) continue
      if (!this.isRoomCreator(roomKey)) continue
      if ((room.bans || []).some((ban) => ban.id === id)) continue
      await this.removeFromRoom(roomKey, [id])
    }
  }

  async restoreRoomMember ({ roomKey, peerId }) {
    const normalized = this.roomKeyFor(roomKey)
    const room = this.rooms.get(normalized)
    if (!room) throw new Error('PeerChat room not found.')
    if (!this.isRoomCreator(normalized)) {
      throw new Error('Only the person who made this room can let people back in.')
    }

    // Back in, with every one of their devices, as they went.
    const restored = normalizePeerChatPeerId(peerId)
    const person = this.personOf(restored)
    for (const id of new Set([restored, ...(person ? this.devicesOfPerson(person) : [])])) {
      room.bans = removePeerChatRoomBan(room.bans, id)
    }
    if (person && Array.isArray(room.removedPersons)) {
      room.removedPersons = room.removedPersons.filter((removed) => removed !== person)
    }
    this.unsignRemovals(room)
    this.broadcastRoomBans(normalized)
    this.persistNow()
    this.bumpVersion()
    return { ok: true, room: this.publicRoom(room), rooms: this.listRooms() }
  }

  /**
   * Away from the app, or back. Only peers in a room with us hear it: anyone
   * who knows one of our topics gets as far as a connection, and whether this
   * phone is in someone's hand is not theirs to know.
   */
  setIdle (idle) {
    const next = idle === true
    if (next === this.idle) return
    this.idle = next
    // The app may be stopped from here on, so what waits is written now.
    if (next && this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
      this.persistNow()
    }
    for (const peer of this.peers.values()) {
      if (peer.rooms.length) this.sendPresence(peer)
    }
  }

  sendPresence (peer) {
    this.sendToPeer(peer, { type: 'presence', state: this.idle ? 'idle' : 'active' })
  }

  // Online, and said they are away. A group still counts them as online.
  isPeerIdle (peerId) {
    const id = normalizePeerChatPeerId(peerId)
    return Boolean(id) && this.idlePeerIds.has(id) && this.isPeerOnline(id)
  }

  isPeerOnline (peerId) {
    const id = normalizePeerChatPeerId(peerId)
    if (!id) return false
    for (const peer of this.peers.values()) {
      if (normalizePeerChatPeerId(peer.id) === id && !peer.connection?.destroyed) return true
    }
    return this.presence.isPresentAnywhere(id)
  }

  // Whether any device of a person is connected, by what each one proved.
  isPersonOnline (person) {
    if (!person) return false
    for (const peer of this.peers.values()) {
      if (peer.person === person && !peer.connection?.destroyed) return true
    }
    return false
  }

  // isPeerOnline for everyone at once. A big room's list asked it for each of
  // thousands of members, going through every connection each time.
  onlinePeerIds () {
    const ids = this.presence.presentAnywhereIds()
    for (const peer of this.peers.values()) {
      const id = normalizePeerChatPeerId(peer.id)
      if (id && !peer.connection?.destroyed) ids.add(id)
    }
    return ids
  }

  countRoomPeers (roomKey) {
    const peerIds = []
    for (const peer of this.peers.values()) {
      if (peer.rooms.includes(roomKey)) peerIds.push(peer.id)
    }
    return this.presence.presentIds(roomKey, peerIds).size
  }

  listRoomMembers (roomKey) {
    const members = new Map()
    if (this.profile.username) {
      members.set(this.localId, {
        id: this.localId,
        username: this.myName(),
        bio: this.profile.bio || '',
        avatar: this.profile.avatar || null,
        self: true,
        online: true
      })
    }
    const room = this.rooms.get(roomKey)
    // When each one joined, as their own join said when this phone first heard
    // it (rememberRoomMember). @ lists the newest first.
    const joinedAt = new Map()
    for (const member of room?.members || []) {
      if (Number.isFinite(member.joinedAt) && member.joinedAt > 0) joinedAt.set(member.id, member.joinedAt)
      if (members.has(member.id)) continue
      members.set(member.id, {
        id: member.id,
        username: member.username,
        bio: member.bio,
        avatar: member.avatar,
        self: false,
        online: false,
        ...(joinedAt.has(member.id) && { joinedAt: joinedAt.get(member.id) })
      })
    }
    for (const peer of this.peers.values()) {
      if (!peer.rooms.includes(roomKey)) continue
      const id = normalizePeerChatPeerId(peer.id)
      const username = normalizeMemberName(peer.username)
      if (!id || !username) continue
      members.set(id, {
        id,
        username,
        bio: peer.bio || '',
        avatar: peer.avatar || null,
        self: false,
        online: true,
        ...(joinedAt.has(id) && { joinedAt: joinedAt.get(id) })
      })
    }
    // Someone removed is not in the room, so they are not in its list. Without
    // this they came straight back: the list is rebuilt from what peers relay,
    // and deleting the stored entry only lasted until the next member list
    // arrived from somebody else.
    for (const [id, member] of members) {
      if (member.self) continue
      if (this.isPeerIdRemovedFromRoom(roomKey, id)) members.delete(id)
    }

    // A direct chat is between two people: the other person's devices and
    // yours. A name relayed in from anyone else is not in it, and the person
    // it is with is, even before a device of theirs is listed.
    if (room?.isDM) {
      const partner = normalizePeerChatPeerId(room.dmWith)
      const partnerPerson = partner ? this.personOf(partner) : ''
      for (const id of [...members.keys()]) {
        if (id === partner || this.isOwnDevice(id)) continue
        if (partnerPerson && this.personOf(id) === partnerPerson) continue
        members.delete(id)
      }
      const name = normalizeMemberName(room.name)
      if (partner && name && !members.has(partner) && !this.isOwnDevice(partner)) {
        members.set(partner, {
          id: partner,
          username: name,
          bio: room.bio || '',
          avatar: room.avatar || null,
          self: false,
          online: false
        })
      }
    }

    // Online is a person, not a room. One connection carries every room two
    // people share, and a room can open on it a moment after another, so
    // counting only this room showed someone online in a direct message and
    // offline in Peer-to-Peer Republic at the same time. Someone mid-redial
    // still counts, so their dot does not blink off and on again.
    const online = this.onlinePeerIds()
    for (const member of members.values()) {
      if (member.self) continue
      // Another of your devices: yours, though not this one.
      if (this.isOwnDevice(member.id)) member.own = true
      if (!member.online && online.has(normalizePeerChatPeerId(member.id))) member.online = true
      if (member.online && this.idlePeerIds.has(member.id)) member.idle = true
    }
    // You, then whoever is here, then whoever is away, then everyone else.
    return collapsePeerChatMembers([...members.values()]).sort((left, right) => {
      if (left.self !== right.self) return left.self ? -1 : 1
      if (left.online !== right.online) return left.online ? -1 : 1
      if (Boolean(left.idle) !== Boolean(right.idle)) return left.idle ? 1 : -1
      return left.username.localeCompare(right.username)
    })
  }

  peerJoinedAt (roomKey, peerId) {
    const id = normalizePeerChatPeerId(peerId)
    const member = this.rooms.get(roomKey)?.members?.find((entry) => entry.id === id)
    return Number.isFinite(member?.joinedAt) ? member.joinedAt : null
  }

  rememberRoomMember (room, peer, announcedJoinedAt) {
    const id = normalizePeerChatPeerId(peer?.id)
    const username = normalizeMemberName(peer?.username)
    if (!room || !id || id === this.localId || !username) return false
    // Announcing a join does not undo a removal.
    if (this.isPeerRemovedFromRoom(room.roomKey, peer)) return false

    const members = Array.isArray(room.members) ? [...room.members] : []
    const index = members.findIndex((member) => member.id === id)
    const existing = index >= 0 ? members[index] : null
    const announced = announcedJoinTs(announcedJoinedAt)
    // This person's other device is in the room as of when the person joined
    // it, so the history since then goes to it too, sent again if some went
    // before this arrived.
    const earlier = this.siblings.has(id) && announcedJoinedAt !== undefined &&
      Number.isFinite(existing?.joinedAt) && announced < existing.joinedAt
    if (earlier) peer.syncedRooms?.delete(room.roomKey)
    // Who they are comes with any frame, when they joined only with their join.
    // A room opens by proof and the profile goes out with it, ahead of the
    // join, so taking the moment we heard it as their join time cut off what
    // was said between their join and their proof (the first message in a
    // direct message just accepted), and made the join look like a reconnect.
    const joinedAt = earlier
      ? announced
      : existing?.joinedAt ?? (announcedJoinedAt === undefined ? undefined : announced)
    // The person they proved they are on their own connection, with the key
    // it was proved for, so a removal can take every device of theirs even
    // while some are offline. Never from anyone else's member list.
    const person = peer.person || (existing?.key === peer.key ? existing?.person : '')
    const member = {
      id,
      username,
      bio: normalizePeerChatBio(peer.bio),
      avatar: normalizePeerChatAvatar(peer.avatar),
      ...(Number.isFinite(joinedAt) && { joinedAt }),
      ...(person && /^[0-9a-f]{64}$/.test(peer.key || '') && { person, key: peer.key })
    }
    if (existing && JSON.stringify(existing) === JSON.stringify(member)) return false

    room.members = members
    if (index >= 0) room.members[index] = member
    else room.members.push(member)
    return true
  }

  noteMessageAuthor (roomKey, entry) {
    if (!entry?.ct || typeof entry.id !== 'string' || typeof entry.sender !== 'string') return
    let authors = this.messageAuthors.get(roomKey)
    if (!authors) {
      authors = new Map()
      this.messageAuthors.set(roomKey, authors)
    }
    authors.set(entry.id, entry.sender)
    if (authors.size > MAX_SEEN_MESSAGE_IDS_PER_ROOM) authors.delete(authors.keys().next().value)
  }

  // A reaction is news, and shows in the chat list, when it is yours or it is
  // to one of your messages. Other people's reactions to each other only show
  // in the chat.
  reactionShows (roomKey, entry) {
    return this.isOwnDevice(entry?.sender) || this.isOwnDevice(this.messageAuthors.get(roomKey)?.get(entry?.msgId))
  }

  trackMessageId (roomKey, id) {
    let seen = this.seenIds.get(roomKey)
    if (!seen) {
      seen = new Set()
      this.seenIds.set(roomKey, seen)
    }
    if (seen.has(id)) return false
    seen.add(id)
    if (seen.size > MAX_SEEN_MESSAGE_IDS_PER_ROOM) seen.delete(seen.values().next().value)
    return true
  }

  /**
   * Whether a message is new to the room, remembering it if so. Opening a room
   * reads the ids of its newest entries only, so one from a peer's history, or
   * passed on, that is not among them is looked for further back first, as
   * far as the room is ever read. It used to be stored again, and the chat
   * showed it twice.
   */
  async takeMessageId (roomKey, id, via) {
    if (via !== 'live' && !this.seenIds.get(roomKey)?.has(id)) await this.rememberOlderIds(roomKey)
    return this.trackMessageId(roomKey, id)
  }

  // Once per room while it is open.
  rememberOlderIds (roomKey) {
    let loading = this.olderIdLoads.get(roomKey)
    if (!loading) {
      loading = this.loadOlderIds(roomKey)
      this.olderIdLoads.set(roomKey, loading)
    }
    return loading
  }

  async loadOlderIds (roomKey) {
    const feed = await this.liveFeed(roomKey)
    const from = this.seenFrom.get(roomKey)
    if (!feed || !Number.isSafeInteger(from)) return
    const floor = Math.max(this.feedStart(feed), feed.length - MAX_RETURNED_ENTRIES)
    for (let index = floor; index < from; index += 1) {
      try {
        const entry = await feed.get(index, { wait: false })
        if (entry?.id) this.trackMessageId(roomKey, entry.id)
        this.noteMessageAuthor(roomKey, entry)
      } catch {}
    }
    this.seenFrom.set(roomKey, Math.min(from, floor))
  }

  bumpVersion () {
    this.version = this.version >= Number.MAX_SAFE_INTEGER ? 1 : this.version + 1
    // Tell the app straight away rather than letting it find out on its next
    // poll. Everything funnels through here, so a new message, a reaction and
    // a join all arrive immediately.
    this.notifyVersionChanged()
  }

  notifyVersionChanged () {
    if (this.notifyTimer) return
    // Coalesce a burst, such as a history sync landing many entries at once,
    // into one wake-up rather than one per entry.
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null
      notifyApp(RPC_APP_PEERCHAT_CHANGED, { version: this.version })
    }, PEERCHAT_NOTIFY_DEBOUNCE_MS)
    if (typeof this.notifyTimer?.unref === 'function') this.notifyTimer.unref()
  }

  loadState () {
    let parsed = null
    try {
      // Locked with the chat key (hyper/sealed-file.mjs), or plain from
      // before it.
      const read = readSealedJson(this.stateFilePath)
      if (read) {
        parsed = read.value
        this.logKey = normalizeLogKey(parsed?.logKey)
        this.logKeySaved = Boolean(this.logKey) && (read.sealed || !canSealChats())
      }
    } catch (error) {
      // Locked, and not opened: PeerChat does not start, and the file stays
      // as it is. Started empty, it would have written an empty PeerChat over
      // every chat in it.
      if (error?.code === 'SEALED_FILE_LOCKED') throw error
      console.error('[peerchat] Unable to load local state:', error)
    }
    if (!this.logKey) this.logKey = createLogKey()
    if (!parsed) return
    try {
      const username = normalizePeerChatProfileName(parsed?.profile?.username)
      if (username) {
        const at = parsed?.profile?.at
        this.profile = {
          username,
          bio: normalizePeerChatBio(parsed?.profile?.bio),
          avatar: normalizePeerChatAvatar(parsed?.profile?.avatar),
          linkPreview: parsed?.profile?.linkPreview !== false,
          at: Number.isSafeInteger(at) && at > 0 ? at : 0
        }
      }
      this.device = { label: normalizeLabel(parsed?.device?.label) }
      this.deviceLabels = mergeLabels(parsed?.deviceLabels)
      this.link = normalizeLink(parsed?.link)
      this.missedTransfer = parsed?.missedTransfer === true
      for (const value of this.link && Array.isArray(parsed?.siblings) ? parsed.siblings.slice(0, MAX_SIBLINGS) : []) {
        const id = normalizePeerChatPeerId(value)
        if (id && id !== this.localId) this.siblings.add(id)
      }
      for (const [roomKey, at] of Object.entries(parsed?.leftRooms && typeof parsed.leftRooms === 'object' ? parsed.leftRooms : {})) {
        const key = normalizePeerChatRoomKey(roomKey)
        if (key && Number.isSafeInteger(at) && at > 0 && this.leftRooms.size < MAX_LEFT_ROOMS) this.leftRooms.set(key, at)
      }
      for (const [roomKey, value] of Object.entries(parsed?.farewells && typeof parsed.farewells === 'object' ? parsed.farewells : {})) {
        const key = normalizePeerChatRoomKey(roomKey)
        const at = value?.at
        if (!key || !Number.isSafeInteger(at) || at <= 0 || Date.now() - at > FAREWELL_KEPT_MS) continue
        if (typeof value.id !== 'string' || !value.id || value.id.length > 128 || this.farewells.size >= MAX_FAREWELLS) continue
        this.farewells.set(key, { at, id: value.id, username: normalizeMemberName(value.username) })
      }
      for (const [roomKey, value] of Object.entries(parsed?.removedRooms && typeof parsed.removedRooms === 'object' ? parsed.removedRooms : {})) {
        const key = normalizePeerChatRoomKey(roomKey)
        const bans = normalizePeerChatRoomBans(value?.bans)
        if (!key || !bans.length || this.removedRooms.size >= MAX_LEFT_ROOMS) continue
        this.removedRooms.set(key, {
          creatorKey: normalizePeerChatCreatorKey(value?.creatorKey),
          createdByName: typeof value?.createdByName === 'string' ? value.createdByName.slice(0, 200) : '',
          bans,
          at: Number.isSafeInteger(value?.at) ? value.at : 0
        })
      }

      for (const value of Array.isArray(parsed?.blockedPeers) ? parsed.blockedPeers.slice(0, MAX_BLOCKED_PEERS) : []) {
        const peerId = normalizePeerChatPeerId(value?.peerId)
        if (!peerId || peerId === this.localId) continue
        const person = typeof value?.person === 'string' && /^[0-9a-f]{64}$/.test(value.person) ? value.person : ''
        this.blockedPeers.set(peerId, {
          peerId,
          username: normalizeMemberName(value?.username) || peerId,
          blockedAt: normalizePeerChatTimestamp(value?.blockedAt),
          ...(person && { person })
        })
      }

      // Rooms that moved are kept apart from the limit on rooms.
      const saved = Array.isArray(parsed?.rooms) ? parsed.rooms : []
      const rooms = [
        ...saved.filter((value) => !value?.movedTo).slice(0, MAX_ROOMS),
        ...saved.filter((value) => value?.movedTo).slice(0, MAX_MOVED_ROOMS)
      ]
      for (const value of rooms) {
        const roomKey = normalizePeerChatRoomKey(value?.roomKey)
        if (!roomKey) continue
        const dmWith = normalizePeerChatPeerId(value?.dmWith)
        const isDM = value?.isDM === true && Boolean(dmWith)
        const dmWithKey = isDM ? normalizeDeviceKey(value?.dmWithKey) : ''
        const dmPerson = isDM ? normalizeDeviceKey(value?.dmPerson) : ''
        const partnerTicket = isDM ? normalizeDeviceKey(value?.partnerTicket) : ''
        const declinedBy = isDM && Array.isArray(value?.declinedBy)
          ? [...new Set(value.declinedBy.slice(-MAX_SIBLINGS).map(normalizeDeviceKey).filter(Boolean))]
          : []
        this.rooms.set(roomKey, {
          roomKey,
          name: normalizePeerChatRoomName(value?.name, `${roomKey.slice(0, 8)}...`),
          bio: normalizePeerChatBio(value?.bio),
          link: normalizePeerChatLink(value?.link),
          avatar: normalizePeerChatAvatar(value?.avatar),
          isDM,
          dmWith: isDM ? dmWith : null,
          ...(dmWithKey && { dmWithKey }),
          ...(dmPerson && { dmPerson }),
          ...(partnerTicket && { partnerTicket }),
          ...(declinedBy.length && { declinedBy }),
          pendingAcceptance: isDM && value?.pendingAcceptance === true,
          rejected: isDM && value?.rejected === true,
          ...(isDM && value?.leftByPeer === true && {
            leftByPeer: true,
            leftAt: Number.isSafeInteger(value?.leftAt) ? value.leftAt : 0,
            leftByName: normalizeMemberName(value?.leftByName)
          }),
          ...(isDM && Number.isSafeInteger(value?.backAt) && value.backAt > 0 && { backAt: value.backAt }),
          isHost: value?.isHost === true,
          isPinned: value?.isPinned === true,
          isMuted: value?.isMuted === true,
          createdAt: Number.isFinite(value?.createdAt) ? value.createdAt : Date.now(),
          // A room made here has no join time of its own: it was joined when
          // it was made. Now would move it forward on every start, and peers
          // send a member only the history since they joined.
          joinedAt: Number.isFinite(value?.joinedAt)
            ? value.joinedAt
            : Number.isFinite(value?.createdAt) ? value.createdAt : Date.now(),
          createdBy: typeof value?.createdBy === 'string' ? value.createdBy.slice(0, 200) : '',
          // A room made before any of this has no creator key on record. The
          // device that made it is the one device that can fill that in from
          // its own key, which is what lets an existing room be moderated at
          // all, P2P Republic included.
          creatorKey: normalizePeerChatCreatorKey(value?.creatorKey) ||
            (value?.isHost === true && !isDM ? this.localKey : ''),
          bans: isDM ? [] : normalizePeerChatRoomBans(value?.bans),
          bansSigned: normalizeSignedRemovals(isDM ? null : value?.bansSigned),
          ...(!isDM && normalizeRemovedPersons(value?.removedPersons).length && { removedPersons: normalizeRemovedPersons(value.removedPersons) }),
          ...(!isDM && /^[0-9a-f]{64}$/.test(value?.creatorProof || '') && { creatorProof: value.creatorProof }),
          ...(!isDM && normalizeMove(value?.movedTo) && { movedTo: normalizeMove(value.movedTo) }),
          ...(!isDM && normalizePeerChatRoomKey(value?.movedFrom) && { movedFrom: normalizePeerChatRoomKey(value.movedFrom) }),
          ...(!isDM && value?.passedThrough === true && normalizeMove(value?.movedTo) && { passedThrough: true }),
          ...(!isDM && value?.knownKeys && { knownKeys: normalizeKnownKeys(value.knownKeys) }),
          ...(!isDM && value?.pendingBans?.signed && {
            pendingBans: { bans: normalizePeerChatRoomBans(value.pendingBans.bans), signed: normalizeSignedRemovals(value.pendingBans.signed) }
          }),
          ...(!isDM && normalizeRoomDetails(value?.details) && { details: normalizeRoomDetails(value.details) }),
          ...(!isDM && normalizeRoomDetails(value?.pendingDetails?.details) && {
            pendingDetails: { details: normalizeRoomDetails(value.pendingDetails.details), avatar: normalizePeerChatAvatar(value.pendingDetails.avatar) }
          }),
          chain: normalizeKeyChain(value?.chain),
          createdByName: normalizeMemberName(value?.createdByName),
          moderation: isDM
            ? { ...DEFAULT_PEERCHAT_MODERATION }
            : normalizePeerChatModeration(value?.moderation, roomKey),
          lastMessage: normalizePersistedLastMessage(value?.lastMessage),
          unreadCount: normalizeUnreadCount(value?.unreadCount),
          unreadMentions: Math.min(
            normalizeUnreadCount(value?.unreadCount),
            normalizeUnreadCount(value?.unreadMentions)
          ),
          lastReadTs: normalizePeerChatReadTimestamp(value?.lastReadTs),
          readUpTo: readTime(value?.readUpTo),
          newestAt: readTime(value?.newestAt),
          members: normalizePersistedRoomMembers(value?.members, this.localId)
        })
      }

      const pendingDirectMessages = Array.isArray(parsed?.pendingDirectMessages)
        ? parsed.pendingDirectMessages.slice(0, MAX_PENDING_DIRECT_MESSAGES)
        : []
      for (const value of pendingDirectMessages) {
        const roomKey = normalizePeerChatRoomKey(value?.roomKey)
        const fromId = normalizePeerChatPeerId(value?.fromId)
        if (!roomKey || !fromId) continue
        this.pendingDirectMessages.set(roomKey, {
          roomKey,
          fromId,
          fromKey: normalizeDeviceKey(value?.fromKey),
          ...(normalizeDeviceKey(value?.fromPerson) && { fromPerson: normalizeDeviceKey(value.fromPerson) }),
          ...(normalizeDeviceKey(value?.ticket) && { ticket: normalizeDeviceKey(value.ticket) }),
          ...(offeredSince(value?.since) && { since: offeredSince(value.since) }),
          fromUsername: normalizeMemberName(value?.fromUsername) || fromId,
          fromBio: normalizePeerChatBio(value?.fromBio),
          fromAvatar: normalizePeerChatAvatar(value?.fromAvatar),
          receivedAt: Number.isFinite(value?.receivedAt) ? value.receivedAt : Date.now()
        })
      }
    } catch (error) {
      console.error('[peerchat] Unable to load local state:', error)
    }
  }

  // Soon, and later the longer the last write took: a big room's file, with
  // thousands of people and their pictures, took long enough to write that a
  // busy room, asking for it twice a second, kept the phone writing. Going to
  // the background writes at once (setIdle).
  schedulePersist () {
    if (this.persistTimer || this.closed) return
    const delay = Math.min(PERSIST_MAX_DELAY_MS, Math.max(PERSIST_DELAY_MS, this.persistCostMs * PERSIST_COST_SHARE))
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.persistNow()
    }, delay)
  }

  // True once the file is written.
  persistNow ({ final = false } = {}) {
    // A PeerChat that has closed writes once more as it closes, and never
    // after: a request still on its way finished later and wrote what it held
    // back, folder and all, after Clear all P2P data had removed it, so the
    // profile and rooms came back.
    if (this.closed && !final) return false
    const temporaryPath = `${this.stateFilePath}.tmp`
    const startedAt = Date.now()
    try {
      // Locked with the chat key. Without it nothing is written, plain or
      // otherwise (hyper/sealed-file.mjs).
      const text = sealJson({
        version: 1,
        profile: this.profile,
        device: this.device,
        deviceLabels: mergeLabels(this.deviceLabels),
        link: this.link,
        leftRooms: Object.fromEntries(this.leftRooms),
        farewells: Object.fromEntries(this.farewells),
        removedRooms: Object.fromEntries(this.removedRooms),
        siblings: [...this.siblings].slice(0, MAX_SIBLINGS),
        rooms: [...this.rooms.values()],
        pendingDirectMessages: this.listPendingDirectMessages(),
        blockedPeers: this.listBlockedPeers(),
        logKey: this.logKey,
        ...(this.hasMissedTransfer() && { missedTransfer: true })
      }, { seal: CHAT_SEAL })
      mkdirSync(this.storagePath, { recursive: true })
      writeFileSync(temporaryPath, text, { mode: 0o600 })
      renameSync(temporaryPath, this.stateFilePath)
      this.logKeySaved = true
      this.persistCostMs = Date.now() - startedAt
      return true
    } catch (error) {
      try { rmSync(temporaryPath, { force: true }) } catch {}
      console.error('[peerchat] Unable to save local state:', error)
      return false
    }
  }

  registerFeedStorage (roomKey, feed) {
    if (this.roomStorageBytes.has(roomKey)) return
    const byteLength = this.storedBytes(feed) || 0
    this.roomStorageBytes.set(roomKey, byteLength)
    this.totalStoredBytes += byteLength
  }

  // A room at its limit clears its oldest tenth on this phone and goes on.
  // The people it reached still have it. The rest keeps its place, and reads
  // start past what went. Only this phone writes the log, so nothing cleared
  // comes back, and a read never waits for an entry the log lacks.
  async makeRoomSpace (roomKey, feed, entryBytes) {
    const start = this.feedStart(feed)
    const kept = feed.length - start
    const roomBytes = this.roomStorageBytes.get(roomKey) || 0
    if (typeof feed.clear !== 'function' || kept === 0) return
    if (kept < MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM && roomBytes + entryBytes + 1 <= MAX_PEERCHAT_ROOM_STORAGE_BYTES) return
    const end = start + Math.ceil(kept / 10)
    this.feedStarts.set(feed, end)
    const bytes = this.storedBytes(feed) ?? roomBytes
    this.roomStorageBytes.set(roomKey, bytes)
    this.totalStoredBytes += bytes - roomBytes
    await feed.clear(start, end)
  }

  // Only the front of a log is ever cleared, so where it starts is found by
  // halving, once as it opens. A log from before this never was.
  async findFeedStart (feed) {
    let low = 0
    let high = typeof feed.has === 'function' ? feed.length : 0
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (await feed.has(middle)) high = middle
      else low = middle + 1
    }
    this.feedStarts.set(feed, low)
  }

  feedStart (feed) {
    return Math.min(this.feedStarts.get(feed) || 0, feed.length)
  }

  // hypercore still counts the bytes of what was cleared, so a cleared log
  // counts its share of them.
  storedBytes (feed) {
    if (!Number.isSafeInteger(feed.byteLength) || feed.byteLength < 0) return null
    const start = this.feedStart(feed)
    return start === 0 ? feed.byteLength : Math.round(feed.byteLength * (feed.length - start) / feed.length)
  }

  async releaseFeed (roomKey) {
    const feed = this.feeds.get(roomKey)
    const listener = this.feedListeners.get(roomKey)
    if (feed && listener) feed.off?.('append', listener)
    this.feedListeners.delete(roomKey)
    this.feeds.delete(roomKey)
    this.seenIds.delete(roomKey)
    this.seenFrom.delete(roomKey)
    this.olderIdLoads.delete(roomKey)
    this.messageAuthors.delete(roomKey)
    this.forgetSearchTexts(roomKey)
    if (feed?.close) await feed.close().catch(() => {})
  }
}

// A short digest of part of a reply, so the screen can say it has it already.
function changeTag (value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32)
}

// The address an attachment is stored under, as opaqueAttachmentPath makes it.
function isAttachmentAddress (value) {
  return typeof value === 'string' && /^hyper:\/\/[^/\s]+\/\d+-[0-9a-f]{16}\.bin$/i.test(value)
}

function isOpenFeed (feed) {
  return Boolean(feed) && !feed.closing && !feed.closed
}

function isMessageId (id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 128
}

// Who an invite says made the room, or null. The secret has to make the room's
// key with the creator key beside it. One that does not means the link was not
// made by anyone who knew, so the creator key goes too, as if the link carried
// neither.
function inviteCreatorFor (roomKey, { creatorKey, creatorProof } = {}) {
  const key = normalizePeerChatCreatorKey(creatorKey)
  if (!roomKey || !key) return null
  if (creatorProof === undefined || creatorProof === null || creatorProof === '') return { creatorKey: key, creatorProof: '' }
  return checkCreatorProof(roomKey, key, creatorProof) ? { creatorKey: key, creatorProof: creatorProof.toLowerCase() } : null
}

function roomJoinTime (room) {
  const joined = room?.joinedAt ?? room?.createdAt
  return Number.isFinite(joined) ? joined : Date.now()
}

// A peer can claim anything. A time in the future would hide every message, so
// clamp it to now; anything unusable falls back to now as well.
function announcedJoinTs (ts) {
  const now = Date.now()
  return Number.isFinite(ts) && ts > 0 && ts <= now ? ts : now
}

function normalizeUnreadCount (value) {
  if (!Number.isSafeInteger(value) || value < 0) return 0
  return Math.min(value, MAX_PEERCHAT_STORED_MESSAGES_PER_ROOM)
}

function normalizePeerChatReadTimestamp (value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function normalizePersistedLastMessage (value) {
  if (!value || typeof value !== 'object') return null
  const message = typeof value.message === 'string' ? value.message.slice(0, 120) : ''
  if (!message) return null
  return {
    sender: typeof value.sender === 'string' ? value.sender.slice(0, 200) : '',
    senderName: normalizeMemberName(value.senderName),
    message,
    timestamp: Number.isFinite(value.timestamp) ? value.timestamp : 0
  }
}

// Kept here only: a device of a person this phone removed that turns up later
// goes too.
const MAX_REMOVED_PERSONS = 64
const PERSON_KEY = /^[0-9a-f]{64}$/

function normalizeRemovedPersons (value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((person) => typeof person === 'string' && PERSON_KEY.test(person)))].slice(0, MAX_REMOVED_PERSONS)
}

function rememberRemovedPerson (room, person) {
  room.removedPersons = normalizeRemovedPersons([person, ...(room.removedPersons || [])])
}

function normalizePersistedRoomMembers (value, localId) {
  if (!Array.isArray(value)) return []
  const members = []
  const seen = new Set()
  for (const candidate of value) {
    if (members.length >= MAX_STORED_MEMBERS) break
    const id = normalizePeerChatPeerId(candidate?.id)
    const username = normalizeMemberName(candidate?.username)
    if (!id || id === localId || !username || seen.has(id)) continue
    seen.add(id)
    // joinedAt stays absent unless the peer announced one. Storing a zero here
    // would read as "joined at the epoch" and replay the whole room to them.
    const joinedAt = normalizePeerChatReadTimestamp(candidate?.joinedAt)
    members.push({
      id,
      username,
      bio: normalizePeerChatBio(candidate?.bio),
      avatar: normalizePeerChatAvatar(candidate?.avatar),
      ...(joinedAt > 0 && { joinedAt }),
      ...(PERSON_KEY.test(candidate?.person || '') && PERSON_KEY.test(candidate?.key || '') && { person: candidate.person, key: candidate.key })
    })
  }
  return members
}

function waitForConnectionDrain (connection, timeoutMs = 5000) {
  if (connection.destroyed) return Promise.resolve(false)

  return new Promise((resolve) => {
    let settled = false
    const finish = (drained) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      connection.off?.('drain', onDrain)
      connection.off?.('close', onClose)
      resolve(drained)
    }
    const onDrain = () => finish(true)
    const onClose = () => finish(false)
    const timer = setTimeout(() => finish(false), timeoutMs)
    connection.once('drain', onDrain)
    connection.once('close', onClose)
  })
}
