# AI mesh on the phone

The phone joins an AI mesh a desktop made, lists the mesh's devices and the models they run, and sends chats to them. With a model downloaded it runs it too, in the app through llama.rn, for its own chats and for the person's other devices. It uses the runtime-neutral core of `@p2plabs/peer-llm` (`Mesh` from the package root) and `@p2plabs/peer-llm/web`, never `@p2plabs/peer-llm/node`.

- `mesh.mjs`: the client and the RPC handlers.
- `engine.mjs`: the engine the Mesh asks for, which asks the app to run the model (`RPC_APP_AI_ENGINE`), the memory it gives a model, and when it lends.
- `models.mjs`: the models a phone can download from Hugging Face, checked by SHA-256, under `Documents/ai-models/`.
- `search.mjs`: the pages a web search reads, with the desktop's rules and the connection pinned to the addresses checked.
- `chat.mjs`: what a chat may carry, and the reply buffer the app reads by offset.
- `lan.mjs`: discovery on the local network.
- `storage.mjs`: the sealed files.

## How it runs

- Its engine is `PhoneEngine`. With llama.cpp in the app and a model downloaded, it runs whole models only: it never leads a split, and its `stage` role is off. It lends (`share.enabled`, role `delegate`) only as `lendingState` says: the person's setting, the app on screen, not hot, not in Low Power Mode, and charging unless the person allows battery. One chat for the other devices at a time. Its advert carries the phone's name, platform (`ios-arm64`, `android-arm64`), memory and what it can give a model, and its models, so desktops can show it. The app is `peersky-mobile`, or `peersky-mobile/<version>` when the app sends `version`.
- `RPC_AI_ENABLE {enabled: true}` starts the Mesh. It closes when AI is turned off, in `closeHyperRuntime` (a clear, a backup, a transfer or a restore) and at exit. A close that is not a turn-off keeps AI on, and the next AI request starts it again, once the close is done. On is not saved here: the app keeps it and sends `RPC_AI_ENABLE` when it starts.
- A start waits while a clear, a backup or a restore holds the stores shut (`waitForHyperStores` in `hyper/runtime.mjs`), since those take or replace the Mesh's files. A close gives up that wait, so the request fails with `ERR_CLOSED` instead of holding the clear up.
- The SDK loads with that first start, not with the backend. A phone that never turns AI on never loads it, and one where it fails to load still runs everything else.
- It has a Hyperswarm of its own, made by the Mesh with a key made up for each run. It never opens the synced-private store. Nothing goes on the network until a mesh is joined.
- Local network: `lan.mjs` makes a HyperDHTmDNS the way `hyper/lan-discovery.mjs` does for the private store: the phone's mDNS adapter, a random port from 49800 to 60000 and a key made up for each network. It starts with the first mesh joined and stops with the last one left. `RPC_HYPER_REFRESH` moves it to the phone's new address and joins every mesh topic again there. Devices prove who they are inside the mesh's own channel, so the LAN key says nothing about the phone.

## In the background

The app tells the backend when it goes behind another app and when it is back (`RPC_PEERCHAT_PRESENCE {idle}`, sent on every AppState change to background or active, whether PeerChat is used or not). 10 seconds after it goes, the Mesh leaves the network (`setNetwork(false)`): its swarm and LAN instance close, and replies still coming end with `ERR_CLOSED`. They stay readable, so the app shows why once it is back. It keeps its keys and meshes, status still answers, and a new chat is refused with `ERR_CLOSED`. Back in front, it joins its meshes again. A quick look at another app changes nothing.

10 seconds is less than the 15 after which iOS stops the backend (`app/bare-background.mjs`), so the other devices see the phone leave instead of going quiet. On Android the backend can keep running without the screen for PeerChat, and AI does not run then.

## Files

Under `Documents/ai-mesh/`, locked with the local seal key (`hyper/sealed-file.mjs`): `identity.json` (this phone's node keys), `meshes.json` (the meshes it joined, with their secrets: whoever has one can join), `left.json` (the meshes it left, with their secrets, to join again without a code until they are forgotten), `devices.json` (the devices of its meshes it has met, so one out of reach shows as offline) and `reputation.json`. Nothing else is written. Chats stay in memory. A file written while the phone had no key is locked the next time it is read with one. A file this phone's key cannot open stops the start with `SEALED_FILE_LOCKED`, so nothing is written over it. With the key missing, nothing is written: the start fails with `SEALED_FILE_LOCKED` when the files are there, and with `SEAL_KEY_MISSING` when they are not. A file that is not JSON at all is read as missing, and the mesh makes it again.

- Clear all P2P data takes the folder with the rest of the identity (`ai-mesh` in `P2P_IDENTITY_ENTRIES`, `hyper/p2p-reset.mjs`), so the phone is a new device in no mesh afterwards. Remove my data from this phone takes it with the rest of Documents.
- Backups and transfers leave the folder out (`backup/phone-backup.mjs` lists what they take), so a restored phone joins its meshes again with their codes.

## RPC

Every reply is `{ ok: true, ... }` or `{ ok: false, code, error }`. `error` is English for logs. The app shows a translation of `code`.

| Command | Payload | Reply |
|---|---|---|
| `RPC_AI_STATUS` (85) | `{}` | `{ enabled, running, id, name, meshes, peers, offline, left, models, streams, memoryReaders, error? }` |
| `RPC_AI_ENABLE` (86) | `{ enabled, name?, version? }` | `{ enabled, id?, name? }` |
| `RPC_AI_JOIN` (87) | `{ code, name? }`, or `{ id }` to join a left mesh again with no code | `{ id, name }` |
| `RPC_AI_LEAVE` (88) | `{ id }`, kept under left; `{ id, forget: true }` forgets a left one and its secret | `{}`, or `{ forgotten }` |
| `RPC_AI_CHAT_START` (89) | `{ messages, model?, think?, maxTokens?, temperature?, search?, autoSearch?, locale? }`: `search` searches the web first; `autoSearch` (the globe off) only when the question clearly needs it | `{ streamId, model: { id, name, alias } }`, or `{ generate: 'image' \| 'audio' }` with no stream when AI Chat asked a text model to make a picture or audio |
| `RPC_AI_CHAT_READ` (90) | `{ streamId, from, waitMs, searchVersion? }` | `{ text, reasoning, next, done, route, error, finish, usage, recovered?, search?, waiting? }` |
| `RPC_AI_CHAT_CANCEL` (91) | `{ streamId }` | `{ found }` |
| `RPC_AI_MODEL_DOWNLOAD` (94) | `{ id }`, or `{ repo, file }` for a model found on Hugging Face (its commit, size and SHA-256 are read from Hugging Face here) | `{}`, at once; the download goes on and the status shows it |
| `RPC_AI_MODEL_CANCEL` (95) | `{ id }` | `{ found }` |
| `RPC_AI_MODEL_REMOVE` (96) | `{ id }` | `{ removed }` |
| `RPC_AI_CONFIGURE` (97) | `{ settings?: { lend, onlyCharging, publicUse, publicServe, shareMemory }, device?: { charging, lowPower, thermal, available, total } }`, or `{ rename: { id, name } }` for a mesh's name on this phone | `{ lending, reason }`, or `{ id, name }` |
| `RPC_AI_MODEL_FIND` (98) | `{ op: 'search', query }` or `{ op: 'files', repo }` | `{ results: [{ repo, downloads, gated }] }`, or `{ repo, gated, files: [{ id, file, name, quant, bytes, fits, downloaded }] }` |
| `RPC_AI_WEB` (99) | `{ op: 'icons', hosts }` or `{ op: 'map', question, locale }` (the place named in that language) | `{ icons: { [host]: dataUrl \| null } }`, or `{ map }` (`favicons.mjs`, `maps.mjs`) |
| `RPC_AI_MEDIA` (105) | `{ op: 'voice-status' }`, `{ op: 'voice-download' \| 'voice-cancel' \| 'voice-remove', id }`; `{ op: 'picture-info' }`; `{ op: 'image-start', prompt }`, `{ op: 'image-read', jobId, version, waitMs }`, `{ op: 'image-cancel', jobId }` | `{ packs }` (`voice.mjs`), `{ vision, images }`, `{ jobId, models }`, then `{ version, device, progress, waiting, done, error, picture? }` with the PNG in base64 once done (`media.mjs`) |
| `RPC_AI_MEMORY` (106) | `{ question }`, cut to 500 characters | `{ items: [{ text, role, app?, at?, title?, device: { id, name } }] }` from the devices in the pool with this phone (the SDK's `askMemory`, 2.5 seconds at most). `{ items: [], reason: 'off' }` with `settings.shareMemory` off or behind another app: nothing is asked, and no mesh starts for it. Nothing is kept. |
| `RPC_APP_AI_MEMORY` (107, push with reply) | `{ query, limit, from }`: another device asks what this phone remembers | `{ ok, items }` from the app's memory (`app/ai/ai-memory-host.ts`), `[]` unless AI, memory and Share memory with my meshes are on. The backend waits 3.5 seconds. |
| `RPC_APP_AI_CHANGED` (103, push) | `{}` | AI went on or off, or a mesh, a device, its name, its models, a download or whether it is on Wi-Fi changed. Debounced. |
| `RPC_APP_AI_ENGINE` (104, push with reply) | `{ op: 'info' \| 'run' \| 'read' \| 'stop' \| 'release', ... }` | The app's llama.rn: whether it is there, a run started, the words since an offset, a stop, the model let go. |

- `search: true` asks AI Chat's web search first: the model writes the queries with thinking off, the phone reads the pages (`search.mjs`), and the answer is asked for with them, in the language `locale` names. A read then carries `search: { step, queries, sources, searched?, reason?, version }`, from any offset: `step` is `queries`, `searching`, `searched`, `reading`, `answering`, then `done`; `sources` are `{ n, title, url }`; `reason` is `blocked`, `offline` or `no-results` when there were none. A read that sends the `searchVersion` it saw returns as soon as the search moves past it.
- The status has `local: { engine, budget, models, lending, reason, settings }`: whether llama.cpp is in this build, the bytes it can give a model, the models it can download with `fits`, `recommended`, `downloaded` and `download`, and whether it lends now and why not.
- `meshes`, `peers`, `offline`, `left` and `models` are the SDK's `meshes()`, `peers()`, `offline()`, `leftMeshes()` and `models()`. Every peer listed is connected, `lan` says it is on the local network, and `meshes` which of the phone's meshes it shares. `offline` lists the devices met before that are out of reach now. With AI on but the Mesh not starting, `running` is false and `error` is `{ code, message }`.
- `name` is the device name, 64 characters at most. Without one the phone is `Phone`.
- Mesh memory is a pool: `settings.shareMemory` puts the phone in it (`meshMemory.share`), only while PeerSky is in front; going behind another app takes it out at once, and coming back puts it in again. In the pool it shares with the devices that have it on too, and asks them; out of it, it does neither. `memoryReaders` in the status is the SDK's `meshMemoryReaders()`: the meshes and their devices, each with `pool` when it is in the pool with this phone now. Each peer's `meshMemory` says it is in the pool with this phone.
- Voice models for AI Chat's voice mode (`voice.mjs`): Whisper base or small for speech to text and Supertonic 3 for the voice, each file pinned to a Hugging Face commit, size and SHA-256, under `Documents/ai-voice/<pack>/` with a `.done.json` once all are checked. Silero voice detection ships with the app (`modules/peersky-voice/assets`). The app runs them (whisper.rn, `modules/peersky-voice`).
- Pictures (`media.mjs`): `image-start` asks the SDK's `mesh.image` for a picture, which only the person's own devices make, one at a time. The phone checks the PNG and the app checks the picture again with its picture check before it shows it (`app/ai/pictures.ts`).
- A chat with pictures (`parts.mjs`): only a question may carry them, JPEG or PNG as data addresses, 16 at most, the whole chat 3.5 MB at most; it skips the web search and goes to a model that reads pictures.
- `messages`: 1 to 200, roles `system`, `user` or `assistant`, `content` a string. A chat is held to 256 KiB as it is sent, the JSON of its messages, less 2 KiB for the rest of the request (`ERR_TOO_LARGE`). Count bytes, not characters: a line break is 2, most Chinese or Japanese characters 3. `model` is an id, a name or an alias such as `qwen3.5-0.8b:q4_0`, or `auto`. Without one it is `auto`: the mesh picks a model for the question, and the reply's `model` is the one it planned on.
- Reading a reply: start with `from: 0` and send each reply's `next` as the next `from`. `text` and `reasoning` are what came after `from`. The offset counts both, so never work it out from the text. A read sent again with the same `from` gets the same answer. `waitMs`, at most 10000, waits for more and returns as soon as there is some. `route` is the SDK's `{ mode, executor, executorName, local, stages }`, with `served` added at the end, and with `auto` `choice: { model, tier, level, reasons }`. When the device running a reply stopped partway and another one carried it on, `recovered` lists each move, `{ from, fromName, to, toName, afterTokens, code }`, at most 4, from any offset; the text goes on as if nothing happened, and the route at the end is the device that finished. While it has not started, `waiting` says why: `{ reason, ahead, why?, devices? }`, `reason` 'memory' (room on the device that runs it) or 'busy' (the devices that can run it are busy just now), and, when the person's devices say, `why` ('memory' short of memory, 'slots' busy with other requests, 'loading' loading the model) and `devices: [{ name, why? }]`, by name only; a stranger's device is never named. A read waiting for more returns as soon as that changes. Once `done` is true it stays true, with `finish` and `usage`, or `error: { code, message }`; an `ERR_BUSY` that ended a wait for memory adds `why: 'memory'` and the `devices` it waited on, by name.
- A turn-on that fails turns AI off again, unless a later turn-on or turn-off came while it started, or a close (not a turn-off) overtook it.

## Limits

- 4 replies running at once (`ERR_TOO_MANY_STREAMS`). A reply nobody reads for 2 minutes is stopped and dropped. The 16 newest finished replies are kept for reads sent again. Every reply stops when AI goes off or the Mesh closes.
- A reply stops at 1 MiB of text (`ERR_TOO_LARGE`).
- 16 meshes, the most a hello can prove membership of (`ERR_TOO_MANY_MESHES`).
- The device that runs a reply may be up to 2000 ms away (the SDK default is 250 ms). A phone on cellular is far from home, and a reply pays the round trip once, not per token.
- A device says what it runs as it connects, before the first round trip to it is measured, and the mesh plans no reply to a device without one. A chat sent the moment its model shows waits up to 2 seconds for that round trip. With `auto` it also waits, up to the same 2 seconds, for a device with models that has none yet, even when another model could answer.
- While the app is in front, and 10 seconds after it goes (see above).

## Error codes

- From a model download: `ERR_CHECKSUM` (the file was not the one listed, and is deleted), `ERR_NO_SPACE`, `ERR_NETWORK`, `ERR_NO_NETWORK`, `ERR_TIMEOUT`, `ERR_HTTP`, `ERR_INSECURE`, `ERR_SIZE`, `ERR_RESTART`, `ERR_NOT_FOUND` (not a model on the list), and from the handler `ERR_TOO_LARGE` (not enough memory for it) and `ERR_NO_ENGINE`.
- From here: `ERR_AI_DISABLED`, `ERR_BAD_CODE` (not a code, cut short, or a typo), `ERR_BAD_REQUEST`, `ERR_NOT_FOUND` (no such reply, or not in that mesh), `ERR_TOO_MANY_STREAMS`, `ERR_TOO_LARGE`, `ERR_TOO_MANY_MESHES`, `ERR_CLOSED` (the Mesh closed and the next request starts it again, or the app has been in the background), `SEALED_FILE_LOCKED`, `SEAL_KEY_MISSING`.
- `ERR_NO_ROUTE`, with `reason` from the SDK's scheduler: `no-model`, `unknown-model`, `no-executor` or `not-enough-memory`. When the SDK says more, `cause` has the finer reason: `latency` (the devices with the model are too far away), `memory`, `no-head`, `no-lenders`, `stage-latency`, `engine`, or `not-lending` (one of the person's devices has a model but lends nothing now: `device` names it and `why` says why when it does, such as `off` or `battery`).
- From the SDK, in a reply's `error`: `ERR_ABORTED` (cancelled, or nobody read it), `ERR_NO_ROUTE` (no device could run it by the time it started), `ERR_TOO_LONG` (the device sent more than one answer may hold), `ERR_PEER_GONE`, `ERR_NOT_CONNECTED`, `ERR_TIMEOUT`, `ERR_BUSY`, `ERR_NOT_SERVING`, `ERR_NO_MODEL`, `ERR_FAILED`, or the code the device that ran it sent.

## Tests

`test/protocol/ai-mesh*.test.mjs` run the handlers against a real Mesh on a hyperdht testnet on 127.0.0.1:25201, with a desktop whose engine streams scripted tokens, and a web search whose network is a table. `ai-engine.test.mjs` puts a computer's Mesh and a phone with a scripted app on 25501, and the computer runs its chat on the phone's model. `ai-models.test.mjs` downloads from a local server, and `ai-search.test.mjs` fetches through a fake of Bare's http modules. The `auto` and recovery test runs two desktops, then a third, on 25401. The LAN test puts the phone and a desktop on two separate testnets (25301, 25302) with real LAN DHTs on 25311 and 25312 and mDNS in memory, so they can only meet on the LAN. The clear test runs Clear all P2P data's steps with the backend's own client, the real store hold and the real removal, in a folder of its own and with no network. The bundle test reads `app/app.bundle.mjs`: the SDK core is in it, its `lib/node` is not, and it has no copies of its own of hyperswarm, hyperdht, protomux or sodium.
