export const RPC_HYPER_INIT = 1
export const RPC_HYPER_FETCH = 2
export const RPC_HYPER_STORAGE_LIST = 4
export const RPC_HYPER_STORAGE_DELETE_APP = 5
export const RPC_HYPER_STORAGE_CLEAR_CACHE = 6
export const RPC_HYPER_LIBRARY_LIST = 7
export const RPC_HYPER_LIBRARY_UPLOAD = 8
export const RPC_HYPER_LAN_STATUS = 9
export const RPC_HYPER_STORAGE_CLEAR_ALL = 14
export const RPC_HYPER_REFRESH = 15
// This person's other devices, met under the private drive key: the devices
// with what is in their private drives, whether the phone is on a cellular
// connection, and taking a device off the list.
export const RPC_DEVICE_SYNC_STATUS = 16
export const RPC_DEVICE_SYNC_NETWORK = 17
export const RPC_DEVICE_SYNC_FORGET = 18

export const RPC_HYPER_OFFLINE_LIST = 60
export const RPC_HYPER_OFFLINE_KEEP = 61
export const RPC_HYPER_OFFLINE_PAUSE = 62
export const RPC_HYPER_OFFLINE_RESUME = 63
export const RPC_HYPER_OFFLINE_RESUME_ALL = 64
export const RPC_HYPER_OFFLINE_REMOVE = 65

export const RPC_HOLESAIL_START_LIVE = 10
export const RPC_HOLESAIL_CONNECT = 11
export const RPC_HOLESAIL_STATUS = 12
export const RPC_HOLESAIL_STOP = 13

export const RPC_P2PMD_ROOM_CREATE = 20
export const RPC_P2PMD_ROOM_STATUS = 21
export const RPC_P2PMD_ROOM_DISCONNECT = 22
export const RPC_P2PMD_ROOM_JOIN = 23
export const RPC_P2PMD_ROOM_PUBLISH = 24
export const RPC_P2PMD_EDITOR_PAGE = 25
export const RPC_P2PMD_PREVIEW = 26
export const RPC_P2PMD_IMAGE_UPLOAD = 27
// Notes another of the person's devices left here in a Link Device transfer.
export const RPC_P2PMD_TAKE_NOTES = 28

// { taken?: nonce }: this phone's pairing code, { ok, encryptionPublicKey,
// nonce, expiresAt, taken }. taken marks the code showing now as handed to
// the other device, and says whether it was (backup/pairing-nonce.mjs).
export const RPC_IDENTITY_GET_KEY = 30
export const RPC_IDENTITY_RESTORE_FROM_HYPER = 31
export const RPC_IDENTITY_CONFIRM_RESTORE = 32
// Backups and phone-to-phone transfers, all under Link Device.
export const RPC_BACKUP_ESTIMATE = 33
export const RPC_BACKUP_CREATE = 34
export const RPC_BACKUP_INSPECT = 35
export const RPC_BACKUP_RESTORE_FILE = 36
export const RPC_IDENTITY_SEND = 37
export const RPC_IDENTITY_SEND_STOP = 38
export const RPC_IDENTITY_DISCARD_RESTORE = 39

export const RPC_PEERCHAT_INIT = 40
export const RPC_PEERCHAT_PROFILE_SET = 41
export const RPC_PEERCHAT_ROOM_CREATE = 42
export const RPC_PEERCHAT_ROOM_JOIN = 43
export const RPC_PEERCHAT_ROOMS = 44
export const RPC_PEERCHAT_SNAPSHOT = 45
export const RPC_PEERCHAT_SEND = 46
export const RPC_PEERCHAT_ROOM_LEAVE = 47
export const RPC_PEERCHAT_REACT = 48
export const RPC_PEERCHAT_SET_ACTIVE = 49
export const RPC_PEERCHAT_ROOM_PIN = 50
export const RPC_PEERCHAT_ROOM_MUTE = 51
export const RPC_PEERCHAT_ROOM_UPDATE = 52
export const RPC_PEERCHAT_DM_CREATE = 53
export const RPC_PEERCHAT_DM_ACCEPT = 54
export const RPC_PEERCHAT_DM_REJECT = 55
export const RPC_PEERCHAT_ONBOARD = 56
export const RPC_PEERCHAT_ATTACHMENT_UPLOAD = 57
export const RPC_PEERCHAT_ATTACHMENT_OPEN = 58
// 59-65 are the hyper offline range, so the PeerChat additions continue at 66.
export const RPC_PEERCHAT_BLOCK = 66
export const RPC_PEERCHAT_UNBLOCK = 67
// Removing somebody from a room, which only the person who made it can do.
// Blocking above is a private decision; this one is the room's.
export const RPC_PEERCHAT_ROOM_REMOVE_MEMBER = 71
export const RPC_PEERCHAT_ROOM_RESTORE_MEMBER = 72
// Everything PeerChat keeps on this device, gone, as App Review asks of any
// app where people make a profile.
export const RPC_PEERCHAT_DELETE_PROFILE = 73
// { idle } as the app goes to the background and comes back, so people in a
// room see this phone as away.
export const RPC_PEERCHAT_PRESENCE = 74
// { message } from the browser's Send to your devices, into your chat with
// yourself.
export const RPC_PEERCHAT_SEND_TO_DEVICES = 75
// A file or picture from one chat, opened and sealed again for another, to be
// forwarded there.
export const RPC_PEERCHAT_ATTACHMENT_FORWARD = 76
// { query } over the messages kept on this phone, every chat at once. Nothing
// is asked of anyone else.
export const RPC_PEERCHAT_SEARCH = 77
// The transfer Link Device is sending now, if any, so its screen can show the
// same link and code after it was closed: { sending: { url, verificationCode,
// expiresAt, deviceType, sent } | null }.
export const RPC_IDENTITY_SEND_STATUS = 78

export const RPC_IDENTITY_REMOVE = 68

export const RPC_PEERTUNES_START = 70
// Starts the Hyperdrive viewer's loopback server: the Files, Photos and Videos
// views a hyper:// folder opens in (backend/hyperdrive-viewer/server.mjs).
export const RPC_HYPERDRIVE_VIEWER_START = 79
// { url, name }: the address to download one file of a drive through that
// server, signed for that file alone.
export const RPC_HYPERDRIVE_VIEWER_DOWNLOAD = 80
// { content, mode: 'note' | 'slides', latexModeEnabled }: a P2PMD note as one
// HTML file with its pictures inside, for Export PDF and Export slides.
export const RPC_P2PMD_EXPORT = 81
// { key, state }: the key chats and notes are locked with, which the app could
// read only once the phone was unlocked, or why it still cannot. See
// hyper/sealed-file.mjs.
export const RPC_CHAT_SEAL_KEY = 82
// { name }: one of the app's own files that holds chats or notes, opened with
// the chat key: { ok, text }, text null when there is none.
export const RPC_PRIVATE_APP_FILE_READ = 83
// { name, text }: the same file written, locked with the chat key.
export const RPC_PRIVATE_APP_FILE_WRITE = 84
// { url }: that entry taken off the Hyper archive in Settings, P2P Data. The
// drive and its files stay. { ok }
export const RPC_HYPER_ARCHIVE_REMOVE = 85
// {}: how much space P2P data takes on this phone, by part.
// { ok, total, parts: { hyper, hyperPrivate, deviceOnly, other } }
export const RPC_P2P_STORAGE_SUMMARY = 86
// The AI mesh (backend/ai/): the phone makes a mesh or joins one another
// device made, and uses the models its devices run. See backend/ai/README.md.
// {} -> { ok, enabled, meshes, peers, models }
export const RPC_AI_STATUS = 87
// { enabled, name } -> { ok }: start or stop the phone's part of the mesh.
export const RPC_AI_ENABLE = 88
// { code } -> { ok, id }: join with the code another device shows. { id } ->
// { ok, id, name }: join a mesh this phone left again, with no code.
export const RPC_AI_JOIN = 89
// { id } -> { ok }: leave a mesh, kept to join again. { id, forget: true }
// -> { ok, forgotten }: forget a left one, secret and all.
export const RPC_AI_LEAVE = 90
// { messages, model, think } -> { ok, streamId }; think: true lets a model
// that thinks do so first
export const RPC_AI_CHAT_START = 91
// { streamId, from, waitMs } -> { ok, text, reasoning, next, done, route, error }
export const RPC_AI_CHAT_READ = 92
// { streamId } -> { ok }
export const RPC_AI_CHAT_CANCEL = 93
// The models this phone runs itself (backend/ai/models.mjs).
// { id } -> { ok }: start downloading one from Hugging Face.
export const RPC_AI_MODEL_DOWNLOAD = 94
// { id } -> { ok }: stop a download, keeping what came in.
export const RPC_AI_MODEL_CANCEL = 95
// { id } -> { ok }: delete a model from this phone.
export const RPC_AI_MODEL_REMOVE = 96
// { settings?, device? } -> { ok, lending, reason }: lending and public mesh
// settings, and the phone's charging, Low Power Mode, heat and memory.
// { rename: { id, name } } -> { ok, id, name }: a mesh's name on this phone.
export const RPC_AI_CONFIGURE = 97
// Models on Hugging Face for Settings > Local AI: { op: 'search', query } ->
// { ok, results }, { op: 'files', repo } -> { ok, repo, gated, files }.
export const RPC_AI_MODEL_FIND = 98
// What AI Chat shows beside an answer: { op: 'icons', hosts } -> { ok, icons },
// { op: 'map', query, locale } -> { ok, map }.
export const RPC_AI_WEB = 99

// Backend to app pushes. Separate range so they never collide with the
// app-initiated commands above.
export const RPC_APP_PEERCHAT_CHANGED = 100
// { phase, done, total } while a backup or transfer is packed, sent or unpacked.
export const RPC_APP_BACKUP_PROGRESS = 101
// A linked device came or went, or one of its private drives changed.
export const RPC_APP_DEVICE_SYNC_CHANGED = 102
// The AI mesh changed: a device came or went, or the models it can run.
export const RPC_APP_AI_CHANGED = 103
// { op, ... } -> { ok, ... }: the phone's engine, llama.rn in the app, which
// the backend waits on (backend/ai/engine.mjs, app/ai/ai-engine-host.ts).
export const RPC_APP_AI_ENGINE = 104

// App-initiated again from here on, past the pushes.
// AI Chat's voice models and pictures (backend/ai/voice.mjs, media.mjs):
// { op: 'voice-status' } -> { ok, packs }, 'voice-download' | 'voice-cancel'
// | 'voice-remove' { id }, { op: 'image-start', prompt } -> { ok, jobId },
// 'image-read' { jobId, version, waitMs }, 'image-cancel' { jobId }.
export const RPC_AI_MEDIA = 105
// What the person's other devices remember (the SDK's mesh memory), from
// those that share it with this phone: { question } -> { ok, items }, each
// item with the device it came from.
export const RPC_AI_MEMORY = 106
// Backend to app, a call that waits like RPC_APP_AI_ENGINE: another device
// asks what this phone remembers. { query, limit, from } -> { ok, items },
// answered only while AI, memory and Share memory with my meshes are on
// (app/ai/ai-memory-host.ts).
export const RPC_APP_AI_MEMORY = 107
// AI Chat's agents (backend/ai/agents.mjs): { op, ... } -> { ok, ... }. The
// ops: list, get, save, delete, forget, clear, model, notes, invite,
// read-invite, add-invite, draft, chat, chat-delete, send, resume, read,
// answer, stop, notes-taken. Refused while AI is off. Only the app's own
// agent screens send it (app/ai/agents-client.ts): no page, link or share.
export const RPC_AI_AGENT = 108
// Backend to app, a call that waits like RPC_APP_AI_ENGINE: an agent the
// person allowed to open a tab. { op: 'open-tab', url } -> { ok }
// (app/ai/agent-host.ts).
export const RPC_APP_AI_AGENT = 109
// Delete on an upload in Hyperdrive's Recent (backend/hyper/library.mjs):
// { url, visibility } -> { ok, files, bytes }. Only from the phone's own
// upload drive for that visibility. Only the Hyperdrive screen sends it.
export const RPC_HYPER_LIBRARY_DELETE = 110
// A mesh made on this phone (backend/ai/mesh.mjs): { name } -> { ok, id,
// name, invite }, invite being its code. Only Settings > Local AI sends it.
export const RPC_AI_CREATE = 111
// { id } -> { ok, invite }: the code of a mesh this phone is in, for Add a
// device. Whoever has it can join, so only Settings > Local AI asks, and it
// shows the code only while Add a device is open.
export const RPC_AI_INVITE = 112
