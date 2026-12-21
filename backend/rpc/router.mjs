import { rmSync } from 'node:fs'
import {
  RPC_HOLESAIL_CONNECT,
  RPC_HOLESAIL_START_LIVE,
  RPC_HOLESAIL_STATUS,
  RPC_HOLESAIL_STOP,
  RPC_HYPER_FETCH,
  RPC_HYPER_INIT,
  RPC_HYPER_LIBRARY_LIST,
  RPC_HYPER_LIBRARY_UPLOAD,
  RPC_HYPER_LIBRARY_DELETE,
  RPC_DEVICE_SYNC_FORGET,
  RPC_DEVICE_SYNC_NETWORK,
  RPC_DEVICE_SYNC_STATUS,
  RPC_HYPER_LAN_STATUS,
  RPC_HYPER_OFFLINE_KEEP,
  RPC_HYPER_OFFLINE_LIST,
  RPC_HYPER_OFFLINE_PAUSE,
  RPC_HYPER_OFFLINE_REMOVE,
  RPC_HYPER_OFFLINE_RESUME,
  RPC_HYPER_OFFLINE_RESUME_ALL,
  RPC_HYPER_REFRESH,
  RPC_HYPER_STORAGE_CLEAR_CACHE,
  RPC_HYPER_ARCHIVE_REMOVE,
  RPC_P2P_STORAGE_SUMMARY,
  RPC_HYPER_STORAGE_CLEAR_ALL,
  RPC_HYPER_STORAGE_DELETE_APP,
  RPC_HYPER_STORAGE_LIST,
  RPC_IDENTITY_GET_KEY,
  RPC_IDENTITY_RESTORE_FROM_HYPER,
  RPC_IDENTITY_CONFIRM_RESTORE,
  RPC_IDENTITY_REMOVE,
  RPC_IDENTITY_SEND,
  RPC_IDENTITY_SEND_STOP,
  RPC_IDENTITY_SEND_STATUS,
  RPC_IDENTITY_DISCARD_RESTORE,
  RPC_BACKUP_CREATE,
  RPC_BACKUP_ESTIMATE,
  RPC_BACKUP_INSPECT,
  RPC_BACKUP_RESTORE_FILE,
  RPC_P2PMD_ROOM_CREATE,
  RPC_P2PMD_ROOM_DISCONNECT,
  RPC_P2PMD_EDITOR_PAGE,
  RPC_P2PMD_IMAGE_UPLOAD,
  RPC_P2PMD_PREVIEW,
  RPC_P2PMD_ROOM_JOIN,
  RPC_P2PMD_EXPORT,
  RPC_P2PMD_ROOM_PUBLISH,
  RPC_P2PMD_ROOM_STATUS,
  RPC_P2PMD_TAKE_NOTES,
  RPC_PEERCHAT_BLOCK,
  RPC_PEERCHAT_INIT,
  RPC_PEERCHAT_PROFILE_SET,
  RPC_PEERCHAT_ROOM_CREATE,
  RPC_PEERCHAT_ROOM_JOIN,
  RPC_PEERCHAT_ROOMS,
  RPC_PEERCHAT_SNAPSHOT,
  RPC_PEERCHAT_UNBLOCK,
  RPC_PEERCHAT_DELETE_PROFILE,
  RPC_PEERCHAT_PRESENCE,
  RPC_PEERCHAT_ROOM_REMOVE_MEMBER,
  RPC_PEERCHAT_ROOM_RESTORE_MEMBER,
  RPC_PEERCHAT_SEND,
  RPC_PEERCHAT_ROOM_LEAVE,
  RPC_PEERCHAT_REACT,
  RPC_PEERCHAT_SET_ACTIVE,
  RPC_PEERCHAT_ROOM_PIN,
  RPC_PEERCHAT_ROOM_MUTE,
  RPC_PEERCHAT_ROOM_UPDATE,
  RPC_PEERCHAT_DM_CREATE,
  RPC_PEERCHAT_SEND_TO_DEVICES,
  RPC_PEERCHAT_DM_ACCEPT,
  RPC_PEERCHAT_DM_REJECT,
  RPC_PEERCHAT_ONBOARD,
  RPC_PEERCHAT_ATTACHMENT_UPLOAD,
  RPC_PEERCHAT_ATTACHMENT_OPEN,
  RPC_PEERCHAT_ATTACHMENT_FORWARD,
  RPC_PEERCHAT_SEARCH,
  RPC_PEERTUNES_START,
  RPC_HYPERDRIVE_VIEWER_DOWNLOAD,
  RPC_HYPERDRIVE_VIEWER_START,
  RPC_CHAT_SEAL_KEY,
  RPC_PRIVATE_APP_FILE_READ,
  RPC_PRIVATE_APP_FILE_WRITE,
  RPC_AI_STATUS,
  RPC_AI_ENABLE,
  RPC_AI_JOIN,
  RPC_AI_CREATE,
  RPC_AI_INVITE,
  RPC_AI_LEAVE,
  RPC_AI_CHAT_START,
  RPC_AI_CHAT_READ,
  RPC_AI_CHAT_CANCEL,
  RPC_AI_MODEL_DOWNLOAD,
  RPC_AI_MODEL_CANCEL,
  RPC_AI_MODEL_REMOVE,
  RPC_AI_CONFIGURE,
  RPC_AI_MODEL_FIND,
  RPC_AI_WEB,
  RPC_AI_MEDIA,
  RPC_AI_MEMORY,
  RPC_AI_AGENT
} from './commands.mjs'
import {
  cancelAIChat,
  cancelAIModel,
  configureAIMesh,
  createAIMesh,
  downloadAIModel,
  enableAIMesh,
  findAIModels,
  followAIMeshNetwork,
  getAIMedia,
  askAIMemory,
  getAIMeshStatus,
  getAIWebExtras,
  inviteAIMesh,
  joinAIMesh,
  leaveAIMesh,
  readAIChat,
  removeAIModel,
  runAIAgent,
  setAIMeshInBackground,
  startAIChat
} from '../ai/mesh.mjs'
import { setChatSealKey, waitForChatSealKey } from '../hyper/sealed-file.mjs'
import { readPrivateAppFile, sealChatFilesAtRest, writePrivateAppFile } from '../hyper/private-app-files.mjs'
import {
  getDefaultIdentityStoragePath,
  getDeviceKeys,
  getEncryptionPublicKeyHex
} from '../backup/device-keys.mjs'
import {
  clearOrphanedTransfer,
  confirmRestore,
  createBackupFile,
  discardPendingRestore,
  estimateBackup,
  getOutgoingTransfer,
  inspectBackup,
  receiveTransfer,
  removeIdentity,
  restoreBackupFile,
  sendTransfer,
  stopOutgoingTransfer
} from '../backup/link-device.mjs'

import { exportMarkdownDocument, publishMarkdownDocument, readNoteImage, uploadHyperFile } from '../hyper/drive.mjs'
import { deleteHyperdriveUpload, listHyperdriveLocation, uploadHyperdriveFile } from '../hyper/library.mjs'
import { fetchHyper } from '../hyper/fetch.mjs'
import {
  keepHyperOffline,
  listHyperOffline,
  pauseHyperOffline,
  removeHyperOffline,
  resumeHyperOffline,
  resumeWantedHyperOffline
} from '../hyper/offline-manager.mjs'
import {
  ensureDeviceSync,
  ensureLANDiscovery,
  forgetDeviceSyncDevice,
  getDeviceSyncSnapshot,
  markDeviceSyncFilesSeen,
  getHyperStoragePath,
  getLANDiscoveryStatus,
  refreshDeviceSync,
  refreshHyperNetworking,
  setDeviceSyncMetered,
  withHyperRuntimeOperation,
  sealPrivateFilesAtRest
} from '../hyper/runtime.mjs'
import { getOrCreatePairingNonceRecord, markPairingNonceTaken } from '../backup/pairing-nonce.mjs'
import { clearAllP2pData, clearP2pCache, deleteP2pAppData, listP2pAppData, measureP2pStorageSummary, removeP2pArchiveEntry } from '../hyper/storage.mjs'
import { readP2pResetId } from '../hyper/p2p-reset.mjs'

import {
  connectHolesail,
  getHolesailStatus,
  startHolesailLive,
  stopHolesail
} from '../holesail/session.mjs'
import {
  createP2pmdRoom,
  disconnectP2pmdRoom,
  getP2pmdRoomStatus,
  joinP2pmdRoom
} from '../p2pmd/room.mjs'
import { takeP2pmdNotes } from '../p2pmd/notes-transfer.mjs'
import { inlineHyperPreviewImages, renderP2pmdPreview } from '../p2pmd/preview.mjs'
import { getP2pmdEditorPage } from '../p2pmd/server.mjs'
import { startPeerTunesServer } from '../peertunes/server.mjs'
import { createHyperdriveViewerDownload, startHyperdriveViewerServer } from '../hyperdrive-viewer/server.mjs'
import { parseJsonMessage, replyJson } from './messages.mjs'
import { deletePeerChatProfile, getPeerChatService, setPeerChatIdle } from '../peerchat/runtime.mjs'
import {
  forwardPeerChatAttachment,
  getAttachmentCacheDirectory,
  openPeerChatAttachment,
  uploadPeerChatAttachment
} from '../peerchat/attachments.mjs'

export async function routeRpcRequest (req) {
  try {
    if (req.command === RPC_HYPER_INIT) {
      const options = parseJsonMessage(req.data)
      await withHyperRuntimeOperation(() => {})
      clearOrphanedTransfer()
      try {
        sealPrivateFilesAtRest()
      } catch (error) {
        console.error('[hyper] Could not lock private files:', error)
      }
      // The pictures and files PeerChat opened to show them, which the app
      // clears before the phone locks, gone too if the app stopped first.
      try {
        rmSync(getAttachmentCacheDirectory(), { recursive: true, force: true })
      } catch (error) {
        console.warn('[peerchat] Could not remove opened files:', error?.message || error)
      }
      replyJson(req, {
        ok: true,
        storagePath: getHyperStoragePath(),
        lan: getLANDiscoveryStatus()
      })
      lockChatFiles()
      if (options.allowNetwork !== false) {
        resumeWantedHyperOffline().catch((error) => {
          console.error('[hyper] Failed to resume offline downloads:', error)
        })
      }
      return
    }

    if (req.command === RPC_CHAT_SEAL_KEY) {
      const { key, state } = parseJsonMessage(req.data)
      const accepted = setChatSealKey(key, { state })
      replyJson(req, { ok: true, accepted })
      lockChatFiles()
      return
    }

    if (req.command === RPC_PRIVATE_APP_FILE_READ) {
      replyJson(req, await readPrivateAppFile(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_PRIVATE_APP_FILE_WRITE) {
      replyJson(req, await writePrivateAppFile(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_FETCH) {
      replyJson(req, await fetchHyper(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_LIBRARY_LIST) {
      replyJson(req, await listHyperdriveLocation(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_LIBRARY_UPLOAD) {
      replyJson(req, await uploadHyperdriveFile(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_LIBRARY_DELETE) {
      replyJson(req, await deleteHyperdriveUpload(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_LAN_STATUS) {
      await ensureLANDiscovery()
      replyJson(req, {
        ok: true,
        lan: getLANDiscoveryStatus()
      })
      return
    }

    if (req.command === RPC_HYPER_REFRESH) {
      // The app asks after a network change and on coming back to the front,
      // which is when this person's devices are worth looking for again too.
      refreshDeviceSync()
      // The AI mesh has a swarm and a LAN instance of its own. Never fails.
      followAIMeshNetwork()
      replyJson(req, { ok: true, ...(await refreshHyperNetworking()) })
      return
    }

    if (req.command === RPC_DEVICE_SYNC_STATUS) {
      await ensureDeviceSync().catch((error) => {
        console.warn('[device sync] Did not start:', error?.message || error)
      })
      // The list as it was, with what is new marked, and then, when the
      // Hyperdrive screen shows it, nothing new any more.
      const snapshot = getDeviceSyncSnapshot()
      const seen = parseJsonMessage(req.data)?.markSeen === true && markDeviceSyncFilesSeen()
      replyJson(req, { ok: true, ...snapshot, seen })
      return
    }

    if (req.command === RPC_DEVICE_SYNC_NETWORK) {
      setDeviceSyncMetered(parseJsonMessage(req.data)?.metered === true)
      await ensureDeviceSync().catch((error) => {
        console.warn('[device sync] Did not start:', error?.message || error)
      })
      replyJson(req, { ok: true })
      return
    }

    if (req.command === RPC_DEVICE_SYNC_FORGET) {
      const id = parseJsonMessage(req.data)?.id
      replyJson(req, { ok: forgetDeviceSyncDevice(typeof id === 'string' ? id : '') })
      return
    }

    if (req.command === RPC_HYPER_OFFLINE_LIST) {
      replyJson(req, await listHyperOffline(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_OFFLINE_KEEP) {
      replyJson(req, await keepHyperOffline(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_OFFLINE_PAUSE) {
      replyJson(req, await pauseHyperOffline(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_OFFLINE_RESUME) {
      replyJson(req, await resumeHyperOffline(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_OFFLINE_RESUME_ALL) {
      replyJson(req, await resumeWantedHyperOffline(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_OFFLINE_REMOVE) {
      replyJson(req, await removeHyperOffline(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_STORAGE_LIST) {
      replyJson(req, await listP2pAppData(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_STORAGE_DELETE_APP) {
      replyJson(req, await deleteP2pAppData(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HYPER_STORAGE_CLEAR_CACHE) {
      replyJson(req, await clearP2pCache())
      return
    }

    if (req.command === RPC_HYPER_ARCHIVE_REMOVE) {
      replyJson(req, await removeP2pArchiveEntry(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_P2P_STORAGE_SUMMARY) {
      replyJson(req, await measureP2pStorageSummary())
      return
    }

    if (req.command === RPC_HYPER_STORAGE_CLEAR_ALL) {
      replyJson(req, await clearAllP2pData())
      return
    }

    if (req.command === RPC_IDENTITY_GET_KEY) {
      const identityStoragePath = getDefaultIdentityStoragePath()
      const keys = await getDeviceKeys(identityStoragePath)
      const { taken } = parseJsonMessage(req.data) || {}
      if (taken !== undefined) markPairingNonceTaken(identityStoragePath, taken)
      const pairing = getOrCreatePairingNonceRecord(identityStoragePath)
      replyJson(req, {
        ok: true,
        encryptionPublicKey: getEncryptionPublicKeyHex(keys),
        nonce: pairing.nonce,
        expiresAt: pairing.expiresAt,
        taken: pairing.taken === true
      })
      return
    }

    if (req.command === RPC_IDENTITY_RESTORE_FROM_HYPER) {
      replyJson(req, await receiveTransfer(parseJsonMessage(req.data)))
      return
    }

    // Moving an identity to a new phone means the old phone has to stop being
    // that profile. Two phones on one identity write the same chat feed and
    // fork it, so leaving the old copy in place is the thing that breaks. The
    // desktop releases its side; this releases the phone's.
    if (req.command === RPC_IDENTITY_REMOVE) {
      replyJson(req, await removeIdentity())
      return
    }

    if (req.command === RPC_IDENTITY_CONFIRM_RESTORE) {
      replyJson(req, await confirmRestore(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_IDENTITY_DISCARD_RESTORE) {
      replyJson(req, discardPendingRestore(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_IDENTITY_SEND) {
      replyJson(req, await sendTransfer(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_IDENTITY_SEND_STOP) {
      replyJson(req, await stopOutgoingTransfer())
      return
    }

    if (req.command === RPC_IDENTITY_SEND_STATUS) {
      replyJson(req, getOutgoingTransfer())
      return
    }

    if (req.command === RPC_BACKUP_ESTIMATE) {
      replyJson(req, estimateBackup())
      return
    }

    if (req.command === RPC_BACKUP_CREATE) {
      replyJson(req, await createBackupFile(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_BACKUP_INSPECT) {
      replyJson(req, inspectBackup(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_BACKUP_RESTORE_FILE) {
      replyJson(req, await restoreBackupFile(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HOLESAIL_START_LIVE) {
      replyJson(req, await startHolesailLive(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HOLESAIL_CONNECT) {
      replyJson(req, await connectHolesail(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_HOLESAIL_STATUS) {
      replyJson(req, getHolesailStatus())
      return
    }

    if (req.command === RPC_HOLESAIL_STOP) {
      replyJson(req, await stopHolesail())
      return
    }

    // A note's copy on this phone is locked with the chat key: a note opened
    // before it is here would start empty and be saved over the copy.
    if (req.command === RPC_P2PMD_ROOM_CREATE) {
      await waitForChatSealKey()
      replyJson(req, await createP2pmdRoom(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_P2PMD_ROOM_STATUS) {
      replyJson(req, getP2pmdRoomStatus())
      return
    }

    if (req.command === RPC_P2PMD_ROOM_JOIN) {
      await waitForChatSealKey()
      replyJson(req, await joinP2pmdRoom(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_P2PMD_TAKE_NOTES) {
      await waitForChatSealKey()
      replyJson(req, takeP2pmdNotes({
        documentsPath: getDefaultIdentityStoragePath(),
        hyperStoragePath: getHyperStoragePath()
      }))
      return
    }

    if (req.command === RPC_P2PMD_EDITOR_PAGE) {
      replyJson(req, {
        ok: true,
        html: getP2pmdEditorPage()
      })
      return
    }

    if (req.command === RPC_P2PMD_PREVIEW) {
      const rendered = renderP2pmdPreview(parseJsonMessage(req.data))
      replyJson(req, rendered.ok
        ? { ...rendered, html: await inlineHyperPreviewImages(rendered.html, readNoteImage) }
        : rendered)
      return
    }

    if (req.command === RPC_P2PMD_IMAGE_UPLOAD) {
      replyJson(req, await uploadHyperFile(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_P2PMD_ROOM_PUBLISH) {
      replyJson(req, await publishMarkdownDocument(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_P2PMD_EXPORT) {
      replyJson(req, await exportMarkdownDocument(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_P2PMD_ROOM_DISCONNECT) {
      replyJson(req, await disconnectP2pmdRoom())
      return
    }

    if (req.command === RPC_PEERCHAT_INIT) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        profile: peerChat.getProfile(),
        rooms: peerChat.listRooms(),
        // Where each room that moved to a new key went. See peerchat/room-move.mjs.
        movedRooms: peerChat.movedRoomsMap(),
        unreadTotal: peerChat.getUnreadTotal(),
        pendingDirectMessages: peerChat.listPendingDirectMessages(),
        blockedPeers: peerChat.listBlockedPeers(),
        version: peerChat.version,
        // A desktop's PeerChat a restore brought that did not come through.
        missedTransfer: peerChat.hasMissedTransfer()
      })
      return
    }

    if (req.command === RPC_PEERCHAT_PROFILE_SET) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        profile: peerChat.setProfile(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_ONBOARD) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...await peerChat.completeOnboarding(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_ROOM_CREATE) {
      const peerChat = await getPeerChatService()
      const room = await peerChat.createRoom(parseJsonMessage(req.data))
      // The list in its own order, so the new room sits where the next
      // refresh will put it rather than jumping there under a finger.
      replyJson(req, { ok: true, room, rooms: peerChat.listRooms() })
      return
    }

    if (req.command === RPC_PEERCHAT_ROOM_JOIN) {
      const peerChat = await getPeerChatService()
      const room = await peerChat.joinRoom(parseJsonMessage(req.data))
      replyJson(req, { ok: true, room, rooms: peerChat.listRooms() })
      return
    }

    if (req.command === RPC_PEERCHAT_ROOMS) {
      const peerChat = await getPeerChatService()
      const { members, version } = parseJsonMessage(req.data) || {}
      // Nothing changed since that version, so nothing to send.
      if (Number.isSafeInteger(version) && version === peerChat.version) {
        replyJson(req, { ok: true, version })
        return
      }
      replyJson(req, {
        ok: true,
        profile: peerChat.getProfile(),
        rooms: peerChat.listRooms({ withMembers: typeof members === 'string' ? members : '' }),
        // Where each room that moved to a new key went. See peerchat/room-move.mjs.
        movedRooms: peerChat.movedRoomsMap(),
        unreadTotal: peerChat.getUnreadTotal(),
        pendingDirectMessages: peerChat.listPendingDirectMessages(),
        blockedPeers: peerChat.listBlockedPeers(),
        version: peerChat.version,
        // A desktop's PeerChat a restore brought that did not come through.
        missedTransfer: peerChat.hasMissedTransfer()
      })
      return
    }

    if (req.command === RPC_PEERCHAT_BLOCK) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...await peerChat.blockPeer(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_UNBLOCK) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...await peerChat.unblockPeer(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_DELETE_PROFILE) {
      replyJson(req, await deletePeerChatProfile())
      return
    }

    // Never opens PeerChat: someone who does not use it has nobody to tell.
    if (req.command === RPC_PEERCHAT_PRESENCE) {
      setPeerChatIdle(parseJsonMessage(req.data).idle === true)
      replyJson(req, { ok: true })
      // The app's word for being behind another app or back in front: the
      // AI mesh leaves the network a while after it goes (ai/mesh.mjs).
      setAIMeshInBackground(parseJsonMessage(req.data).idle === true)
      return
    }

    if (req.command === RPC_PEERCHAT_ROOM_REMOVE_MEMBER) {
      const peerChat = await getPeerChatService()
      replyJson(req, await peerChat.removeRoomMember(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_PEERCHAT_ROOM_RESTORE_MEMBER) {
      const peerChat = await getPeerChatService()
      replyJson(req, await peerChat.restoreRoomMember(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_PEERCHAT_SNAPSHOT) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...await peerChat.getSnapshot(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_SEND) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        sent: await peerChat.sendMessage(parseJsonMessage(req.data)),
        version: peerChat.version
      })
      return
    }

    if (req.command === RPC_PEERCHAT_ATTACHMENT_UPLOAD) {
      const body = parseJsonMessage(req.data)
      const peerChat = await getPeerChatService()
      if (!peerChat.hasRoom(body.roomKey)) {
        replyJson(req, { ok: false, error: 'PeerChat room not found.' })
        return
      }
      // The service says whether this room's files get keys of their own.
      replyJson(req, await uploadPeerChatAttachment({ ...body, ownKey: peerChat.filesHaveOwnKeys(body.roomKey) }))
      return
    }

    if (req.command === RPC_PEERCHAT_ATTACHMENT_OPEN) {
      const body = parseJsonMessage(req.data)
      const peerChat = await getPeerChatService()
      if (!peerChat.hasRoom(body.roomKey)) {
        replyJson(req, { ok: false, error: 'PeerChat room not found.' })
        return
      }
      replyJson(req, await openPeerChatAttachment(body))
      return
    }

    if (req.command === RPC_PEERCHAT_ATTACHMENT_FORWARD) {
      const body = parseJsonMessage(req.data)
      const peerChat = await getPeerChatService()
      if (!peerChat.hasRoom(body.roomKey) || !peerChat.hasRoom(body.fromRoomKey)) {
        replyJson(req, { ok: false, error: 'PeerChat room not found.' })
        return
      }
      // Sealed for the chat it goes to, with a key of its own where that
      // chat's files have one.
      replyJson(req, await forwardPeerChatAttachment({ ...body, ownKey: peerChat.filesHaveOwnKeys(body.roomKey) }))
      return
    }

    if (req.command === RPC_PEERCHAT_SEARCH) {
      const peerChat = await getPeerChatService()
      replyJson(req, { ok: true, ...await peerChat.searchMessages(parseJsonMessage(req.data)) })
      return
    }

    if (req.command === RPC_PEERCHAT_ROOM_LEAVE) {
      const peerChat = await getPeerChatService()
      replyJson(req, await peerChat.leaveRoom(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_PEERCHAT_REACT) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        reaction: await peerChat.reactToMessage(parseJsonMessage(req.data)),
        version: peerChat.version
      })
      return
    }

    if (req.command === RPC_PEERCHAT_SET_ACTIVE) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...peerChat.setActiveRoom(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_ROOM_PIN) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...peerChat.setRoomPinned(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_ROOM_MUTE) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...peerChat.setRoomMuted(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_ROOM_UPDATE) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...peerChat.updateRoom(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_DM_CREATE) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...await peerChat.createDirectMessage(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_SEND_TO_DEVICES) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...await peerChat.sendToOwnDevices(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERCHAT_DM_ACCEPT) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...await peerChat.acceptDirectMessage(parseJsonMessage(req.data)),
        pendingDirectMessages: peerChat.listPendingDirectMessages()
      })
      return
    }

    if (req.command === RPC_PEERCHAT_DM_REJECT) {
      const peerChat = await getPeerChatService()
      replyJson(req, {
        ok: true,
        ...peerChat.rejectDirectMessage(parseJsonMessage(req.data))
      })
      return
    }

    if (req.command === RPC_PEERTUNES_START) {
      const started = await startPeerTunesServer()
      replyJson(req, started?.ok ? { ...started, resetId: readP2pResetId(getDefaultIdentityStoragePath()) } : started)
      return
    }

    if (req.command === RPC_HYPERDRIVE_VIEWER_START) {
      replyJson(req, await startHyperdriveViewerServer())
      return
    }

    if (req.command === RPC_HYPERDRIVE_VIEWER_DOWNLOAD) {
      replyJson(req, await createHyperdriveViewerDownload(parseJsonMessage(req.data)))
      return
    }

    // The AI mesh (ai/mesh.mjs). Each reply is { ok, ... } or { ok: false,
    // code, error }, with a code the app translates.
    if (req.command === RPC_AI_STATUS) {
      replyJson(req, await getAIMeshStatus(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_ENABLE) {
      replyJson(req, await enableAIMesh(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_JOIN) {
      replyJson(req, await joinAIMesh(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_CREATE) {
      replyJson(req, await createAIMesh(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_INVITE) {
      replyJson(req, await inviteAIMesh(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_LEAVE) {
      replyJson(req, await leaveAIMesh(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_CHAT_START) {
      replyJson(req, await startAIChat(parseJsonMessage(req.data)))
      return
    }

    // A long poll: it waits up to waitMs for more of the reply.
    if (req.command === RPC_AI_CHAT_READ) {
      replyJson(req, await readAIChat(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_CHAT_CANCEL) {
      replyJson(req, await cancelAIChat(parseJsonMessage(req.data)))
      return
    }

    // The models this phone runs itself (ai/models.mjs). A download answers
    // as it starts; the status says how far it got.
    if (req.command === RPC_AI_MODEL_DOWNLOAD) {
      replyJson(req, await downloadAIModel(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_MODEL_CANCEL) {
      replyJson(req, await cancelAIModel(parseJsonMessage(req.data)))
      return
    }

    if (req.command === RPC_AI_MODEL_REMOVE) {
      replyJson(req, await removeAIModel(parseJsonMessage(req.data)))
      return
    }

    // Lending settings, and the phone's charging, heat and memory.
    if (req.command === RPC_AI_CONFIGURE) {
      replyJson(req, await configureAIMesh(parseJsonMessage(req.data)))
      return
    }

    // Models on Hugging Face, for Settings > Local AI.
    if (req.command === RPC_AI_MODEL_FIND) {
      replyJson(req, await findAIModels(parseJsonMessage(req.data)))
      return
    }

    // Sites' icons and maps beside AI Chat's answers.
    if (req.command === RPC_AI_WEB) {
      replyJson(req, await getAIWebExtras(parseJsonMessage(req.data)))
      return
    }

    // AI Chat's voice models and the pictures desktops make for it. A
    // picture read is a long poll, as a chat read is.
    if (req.command === RPC_AI_MEDIA) {
      replyJson(req, await getAIMedia(parseJsonMessage(req.data)))
      return
    }

    // What the person's other devices remember, for AI Chat's memory.
    if (req.command === RPC_AI_MEMORY) {
      replyJson(req, await askAIMemory(parseJsonMessage(req.data)))
      return
    }

    // AI Chat's agents: making and keeping them, their chats, and their runs
    // with the asks (ai/agents.mjs). Refused while AI is off.
    if (req.command === RPC_AI_AGENT) {
      replyJson(req, await runAIAgent(parseJsonMessage(req.data)))
      return
    }

    replyJson(req, { ok: false, error: `Unsupported command: ${req.command}` })
  } catch (error) {
    replyError(req, error)
  }
}

// What a build before the chat key left plain, locked once the key is here
// (hyper/private-app-files.mjs). After the reply: a big note from before it
// takes a moment.
function lockChatFiles () {
  setTimeout(() => {
    try {
      sealChatFilesAtRest()
    } catch (error) {
      console.error('[backend] Could not lock chats and notes:', error)
    }
  }, 0)
}

function replyError (req, error) {
  replyJson(req, {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    // CHAT_KEY_MISSING, for one: the app says why PeerChat cannot open.
    ...(typeof error?.code === 'string' && { code: error.code })
  })
}
