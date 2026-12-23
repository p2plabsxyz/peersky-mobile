# Link Device: sync and backup

Settings > Link Device moves everything PeerSky keeps on a phone to another device, and keeps a backup file for when a phone is lost. Nothing goes through a server: one device hands the data straight to the other, encrypted so only that device can open it.

It is the only way PeerSky data moves. The app keeps it out of iCloud, computer and Google backups and out of Android's phone-to-phone copy (`plugins/with-no-device-backup.js`), which would restore this phone's keys onto another one that then writes to the same feeds.

## Contents

- [The screen](#the-screen)
- [What moves](#what-moves)
- [One phone per identity](#one-phone-per-identity)
- [P2PMD notes on your phone and desktops](#p2pmd-notes-on-your-phone-and-desktops)
- [PeerChat on your phone and desktops](#peerchat-on-your-phone-and-desktops)
- [Backup files](#backup-files)
- [Phone to phone](#phone-to-phone)
- [Phone to desktop](#phone-to-desktop)
- [Desktop to phone](#desktop-to-phone)
- [Private files](#private-files)
- [Putting a restore in place](#putting-a-restore-in-place)
- [Keeping it safe while it runs](#keeping-it-safe-while-it-runs)
- [Key files](#key-files)
- [RPC API](#rpc-api)
- [Tests](#tests)

## The screen

- **This device**, named as what it is: iPhone, iPad, Android phone, or Android tablet on an Android device whose short side is 600 dp or more (`isTablet` in `app/tablet.ts`). Then the person's other devices, then **Sync with another device**. The other devices are the ones met under the private files key, listed as Desktop or Phone with when each was last online (see Private files on your other devices in [hyper.md](hyper.md)). **Sync with another device** is one sheet for both directions. *Receive here* shows this phone's pairing code; *Send from here* is for scanning the other device's. The scan decides what happens either way: a pairing code (`peersky-identity:`) means "send this phone there", and a `hyper://` code is a transfer another device has ready for this one. A desktop's pairing code sends the tabs and bookmarks to that desktop. Copy code instead marks the first step done, as going to scan does, and it stays done while that code works (15 minutes), after the sheet is closed or PeerSky restarted: the backend keeps the mark beside the code (`markPairingNonceTaken` in `backend/backup/pairing-nonce.mjs`), and a new code starts undone. Tapping the done step shows the code again, to copy or scan. A code meant for the other tab asks first ("Looks like you want to send from this device") and switches only on Switch. For a desktop's code it also says what each way does: sending from the phone gives the desktop its pages and bookmarks, and the desktop's PeerChat, private files and identity reach a phone only when the desktop sends. PeerChat's name form says the same, so a name made there is not mistaken for the desktop's. One that is neither, `hyper://abcd` say, says "This code is not valid." right above Scan code and Paste code: a link must be `hyper://` and a drive key of 52 z-base-32 or 64 hex characters (`parseTransferLink` in `backend/backup/pairing-code.mjs`), which the backend checks again.
- **Save a backup file** and **Restore from a backup file**.
- **Get the desktop browser**.
- **Remove my data from this phone**, for handing a phone on or finishing a move. Websites' cookies and storage go with it (and with a restore), so whoever gets the phone is not signed in anywhere as you. Settings, P2P Data, Clear all P2P data takes this phone's identity too (its Link Device keys, a desktop's identity and private files key, and the list of your other devices, which stop syncing with it), but keeps tabs, bookmarks, history, downloads and settings, and AI chats and AI models. Remove my data takes those too, and its ask says how much space the AI models take. Everything in Documents goes one item at a time (`backend/backup/remove-data.mjs`), so something that cannot be removed keeps only itself.
- On an iPad or an Android tablet (`isTablet` in `app/tablet.ts`), the lines that say this phone say this device: the **This device** section with **Remove my data from this device**, the backup lines, and the ask before removing. Settings, P2P Data names that row the same way.

## What moves

| Data | Backup file, or phone to phone | Desktop to phone | Phone to desktop |
|---|---|---|---|
| Tabs | Replaced | Added to the tabs already open | Opened asleep in a group called Phone |
| Bookmarks and favourites | Replaced | Added | Added to the desktop's bookmarks |
| History and settings | Replaced | Not sent | Not sent |
| PeerChat profile, rooms and messages | Replaced | The profile and rooms, as `name@mobile` | The profile and rooms, as `name@desktop` |
| P2PMD notes, name and recent notes | Replaced | The five recent notes, added, and the name if none is set | The same, to the desktop |
| Drives: public, private and this-device-only | Replaced | Private drives adopted read-only | The private drive, readable there and read-only |
| The key for private files | Replaced | Sent, and used for the phone's private uploads | Not sent: the desktop made it |

Never copied: `device-key.json` and `pairing-nonce.json` (this device's own keys), `welcome-seen`, `p2pmd-welcome-seen`, `hyperdrive-welcome-seen`, `ai-welcome-seen` and `onboarding-arrows.json`, notification settings tied to this phone's permission, downloads, the content blocking lists, which rebuild on their own, and everything AI keeps: `ai-on`, `ai-settings.json`, `ai-memory.json`, the `ai-mesh` folder and the models in `ai-models` (see [AI mesh](ai-mesh.md)).

A phone backup restored somewhere, or a phone-to-phone transfer, carries the Hyper stores themselves (`hyper-sdk`, `hyper-sdk-private`, `hyper-sdk-synced-private`, `hyper-sdk-adopted`). That is what keeps the PeerChat identity, every chat, and every drive writable on the new phone: it moved, it was not copied read-only.

## One phone per identity

Two phones holding the same identity write the same chat feeds and split them. After you link a new phone, remove your data from the old one (Link Device, Remove my data from this phone). The sheet says so once a send is done.

## P2PMD notes on your phone and desktops

A desktop whose pairing code says `notes=1` gets this phone's five most recent notes and its P2PMD name, and a desktop sends its own the same way: this phone's code says `notes=1` too (`backend/p2pmd/notes-transfer.mjs`, the same rules as `notes-transfer.js` in P2PMD on the desktop).

- A note this phone hosts goes with its text, from its copy in `hyper-sdk/p2pmd-rooms`. A note it only joined goes as one to join.
- Only a private note (`hs://s000...`) can be hosted from a copy: its key is what the host's keys are made from. This phone makes every note private. A desktop makes them public unless Private is ticked, and a public note's address is the host's public key, so only that desktop can host it. It arrives here as a note to join while the desktop has it open.
- Only the key, the name and the text travel. A drive address, a port or a hosting seed belongs to the device that made it: a copied desktop profile that kept a drive address sent every P2PMD write to a drive the new machine could not write to (P2PMD #18). None of them go, and the receiving side drops any field it does not know.
- Nothing already there is replaced. A note already on the receiving device keeps its own copy, and a name already set stays.
- A desktop's notes arrive in `p2pmd-incoming.json`. Once the backend is up, the app asks it to keep the text of each hosted note as this phone's copy, adds the notes to Recent notes, and removes the file only after the list is saved. The phone keeps a copy for each of the thirty notes on its list, plus room for the five a desktop sends, so notes arriving cannot push out the copies of its own.

A note that went with its text is on both devices, and both open it the same way. Reopen looks for it on the other device first (`probe` on the join): if that device has it open, both edit the same note live. If nobody answers within a few seconds, the phone hosts its own copy. Without a copy, because the text of the notes together did not fit in 3 MB, it says so rather than putting up an empty note.

## PeerChat on your phone and desktops

A person's PeerChat goes with the transfers between a phone and a desktop, and each device stays its own member of a room: its own network key, and a label after the name so everyone can tell which device a message came from. The device the name was made on shows the name alone. The phone is `ada@mobile`, and desktops are `ada@desktop1`, `ada@desktop2`, or, when the name was made on the phone, `ada@desktop` first and then `ada@desktop2`. The label is fixed: it cannot be edited and does not change with the name. There is one phone; a new phone takes this one's place, by phone to phone and then *Remove my data from this phone* on the old one.

What goes (`backend/peerchat/device-link.mjs`, the same rules as `lib/device-link.js` in PeerChat on the desktop):

- The profile: name, bio, picture, and when they were last changed.
- Every room with its key, and when the person joined it, so peers send the new device the history since then. A room made on 0.1.2 or later goes with its key chain, so the new device reads the same hours the old one does. Direct messages too, once the other person has accepted them. A phone keeps up to 50 rooms.
- The label the other device takes, and a link: 32 random bytes the person's devices share. It only travels inside the sealed transfers.

A device takes PeerChat only when its pairing code says `chat=1`, which this phone's code does. An older app refuses files it does not know, so it is sent none.

A name, bio or picture changed on one device reaches the others the next time they connect. Every profile a device sends carries a proof: an HMAC-SHA256 with the link key over the name without its label, the bio, the picture's SHA-256, when they were set, the labels it knows and the sending device's network key. A device takes a newer profile only with a proof it can check on that same connection, so nobody else can rename a person's devices or pass a proof on as theirs, and a name one of them holds does not count as taken.

Devices that have proved this to each other also send each other the rooms they are in, with their keys (`link-rooms`): a room joined on one device appears on the others that are online, or the next time they connect. A room left on a device stays left there, and is not taken back from the others until it is joined again. A direct conversation goes along once the other person has accepted it. A chat with one person shows as one on every device, whichever of their devices or yours it began on (see One chat per person in [peerchat.md](peerchat.md)).

A person's devices find each other even when they share no room, as when both left P2P Republic. Each joins a topic made from the link, `SHA-256("peersky-chat:devices:" + key)`, which nobody without the link can work out, and its `topics` frame carries a proof of the link, `devices`, an HMAC-SHA256 under `SHA-256("peersky-chat:devices-proof:" + key)` over `"peersky-chat/2 devices\n" + handshake hash + "\n" + sender key`, good on that connection alone. A device that proves it gets the profile, room or no room, and the proof in the profile makes it one of this person's devices. Before this, devices met only inside a room they shared, so a room made on one never reached another that shared none. The desktop pins the same vector (`test/devices-meet.test.js` in PeerChat, `test/protocol/peerchat-devices-meet.test.mjs` here).

## Backup files

A backup is one file, `peersky-backup-YYYY-MM-DD.peersky`, handed to the share sheet so it can go to Files, iCloud Drive, Google Drive, email or another phone. It is locked with a passphrase of at least 12 characters. PeerSky cannot recover a forgotten passphrase.

```
"PEERSKY-BACKUP\n"   15 bytes
format version       1 byte
manifest length      u32 LE, always 16 KiB
manifest             JSON, padded with spaces
payload              secretstream header, then [u32 LE length][ciphertext] frames
```

- The key comes from the passphrase through Argon2id (64 MiB, 3 passes). The manifest carries the salt, the parameters, and a short keyed hash of the key, so a wrong passphrase is told apart from a damaged file.
- The manifest also says what made the file: `platform` (ios or android), and `tablet: true` only on an iPad or an Android tablet, so a restore says "Made on an iPad" or "Made on an Android tablet". The format version stays: an older PeerSky reads only the fields it knows and opens such a file as before (`test/protocol/phone-backup.test.mjs`).
- The payload is XChaCha20-Poly1305 secretstream: every 64 KiB frame is authenticated, and the last one is marked, so a file cut short is caught instead of half restored.
- Inside the payload is a run of records, `[u32 LE header length][header JSON][file bytes]`, ending with `{ "type": "end" }`. Files stream from disk to disk and are never held in memory whole.

Why not the desktop's zip and AES-GCM: every zip entry needs a CRC32, which the phone would have to compute in JavaScript over gigabytes of Hyper data, and bare-crypto's GCM holds the whole payload in memory, twice. The desktop cannot open a phone backup, and a phone cannot open a desktop backup: each holds the other's own store layout. What a phone sends a desktop is a few hundred kilobytes at most, so that does use the desktop's format (see Phone to desktop).

## Phone to phone

1. The receiving phone shows its pairing code: its encryption key, a nonce, and `deviceType=mobile`. The nonce is kept on disk for 15 minutes so a worklet restart does not change it.
2. The sending phone scans it. It pauses its Hyper stores, packs the same contents as a backup, and seals a random content key to the receiver's key with `crypto_box_seal`. The manifest is signed with the sender's Ed25519 key.
3. The file is put on a drive in the sender's own store, so the receiver finds it the usual ways, over the internet or the local network. The sender shows it as a QR code, with a six character code.
4. The receiver scans that, downloads the file to disk, checks the signature, the nonce, the target key and the expiry, and decrypts it into staging.
5. Both screens show the same six characters: the first three bytes of `sha256(source signing key, target key, nonce)`, which is how the desktop derives it too. Only when the person confirms they match does anything on the phone change.

```mermaid
sequenceDiagram
  participant R as Receiving phone
  participant S as Sending phone
  R->>S: pairing code, scanned: its key, a nonce, deviceType=mobile
  Note left of S: packs the stores,<br/>seals a random key to R,<br/>signs the manifest,<br/>puts the file on a new drive
  S->>R: transfer code, scanned: a hyper:// link and six characters
  S-->>R: the file, over the internet or the same Wi-Fi
  Note right of R: checks signature, nonce,<br/>target and expiry,<br/>decrypts into staging
  Note over R,S: both screens show the same six characters
  Note right of R: restores only once<br/>the person says they match
```

The sender keeps the transfer up when its sheet is closed, so opening the sheet again shows the same link and code, with the time it has left and how much of it the other device has taken (counted from the blocks the phone has sent). It comes down when the person presses Stop sending, or a minute after its 15 minutes are up. Closing the sheet used to clear it, and a desktop given the link afterwards had nothing to download. The other device still needs PeerSky open on this phone: iOS stops an app in the background from sending. So the screen stays on (`expo-keep-awake`) while a transfer is going out, until the other device has all of it, it runs out or it is stopped, and while one is packed or comes in. The desktop says when a download goes quiet, looks for the phone again, and gives up after two minutes with a plain message. Each send uses a new drive. Hyperdrive's `purge()` calls a method that does not exist in the hypercore release in use, so the file's blocks are cleared instead; the drive's index is kept, because clearing it leaves a drive that hangs whenever it is opened again. A send cut short by the app being killed leaves a marker, and the next start clears its drive.

## Phone to desktop

On the desktop, Link Device in Settings shows a pairing code with `deviceType=desktop` under *Sync with another device*, *Receive here*. The phone scans it in *Send from here*, and sends what a desktop can use: the open tabs, the bookmarks and favourites, its private drive with the key to it and the key its devices share, which links the two (see Private files), and PeerChat (see PeerChat on your phone and desktops) when the desktop's code has `chat=1`. Messages, notes, history and the stores stay on the phone. None of it needs the stores closed.

It goes in the desktop's own transfer format (`backend/backup/desktop-sync.mjs`), so the desktop checks it with the code it already has for transfers:

1. An inner zip holds `phone-tabs.json`, `phone-bookmarks.json`, `phone-private-drives.json` when there is a drive or a shared key to send (the phone's drive with its key, and `sharedKey`, the private drive key the person's devices meet under: the one a desktop sent when it linked the phone, or on a phone no desktop has linked, the phone's own), `phone-peerchat.json` for PeerChat, `phone-p2pmd.json` for P2PMD notes when the desktop's code says `notes=1`, and a `manifest.json` that says `"source": "mobile"` and lists each file's SHA-256.
2. That zip is encrypted with AES-256-GCM under a random key sealed to the desktop with `crypto_box_seal`. It is small, so bare-crypto's GCM in one piece is fine here. The zips are stored, not compressed (`backend/backup/zip-writer.mjs`).
3. The manifest is signed with the phone's Ed25519 key over the same fields the desktop signs, with `targetDeviceType: 'desktop'`.
4. The file is put on a drive at `/backup.zip`, so the drive's bare address works on the desktop too. The phone shows it as a QR code with **Copy link**, and the six characters.

On the desktop, *Receive here* takes the link. It downloads it, checks that it was made for a code this desktop showed in the last hour, checks the signature, decrypts it, and shows the six characters. Only once the person confirms does anything change: the bookmarks are added after the desktop's own, the tabs open asleep in a collapsed group called Phone, and the phone's private drive is added to the desktop's private drives, read-only, as a drive adopted from another device always is, and PeerChat there takes the phone's name with its own label and joins the phone's rooms. A desktop whose private key nothing uses yet (no private drive of its own, no device met) takes the shared key and the phone's profile id, so it meets the person's other devices, lists them under My devices and opens their private drives, and the page says the phone is linked. Before 1.0 the desktop made a key of its own here instead, and stayed alone: sending from the phone again puts it right. A bookmark or tab the desktop already has is skipped. Nothing else is replaced and nothing restarts. The code is used up, and the page shows a fresh one.

A desktop that is still in its first-run screen takes the same link there, under *Restore a backup, or bring tabs from your phone*, and opens its first window with the phone's tabs beside Home.

## Desktop to phone

The desktop scans the phone's code and uploads a transfer sealed to the phone (`identity-payload.bin`, AES-256-GCM, format version 1). It sends only what a phone keeps: `tabs.json`, `bookmarks.json`, `peersky-identity.json`, and with private uploads included, which is the default, the private drives and the key for private files. The key goes even when the desktop has no private drives yet, because the phone's own private uploads use it. The phone downloads it to disk and decrypts it as AES-256-CTR, starting from the counter GCM uses for its first block, which streams. The GCM tag is not what vouches for the bytes: the SHA-256 of the encrypted payload is in the signed manifest, and the result is only kept if it matches.

What the phone keeps:

- `peersky-identity.json`.
- The private drives: `privateHyperdrives.json`, `private-drive-key.json` and `hyper-private/`, adopted read-only into `hyper-sdk-adopted`. The copy of `hyper-private/` is removed once adopted.
- `tabs.json`, turned into `incoming-tabs.json`: a plain list the app adds to the open tabs on its next start. The desktop keeps tabs keyed by window, which the phone cannot read.
- `bookmarks.json`, the same way, into `incoming-bookmarks.json`.
- `peerchat-incoming.json`, the person's PeerChat. PeerChat takes it on its next start, as `name@mobile`, and deletes it.
- `p2pmd-incoming.json`, the person's recent P2PMD notes, when this phone's code says `notes=1`. The app takes it once the backend is up (see P2PMD notes on your phone and desktops above).

What it skips, from desktops that still send it: the desktop's own `hyper/` store, which nothing on the phone opens and which can run to gigabytes, and `lastOpened.json`, `peersky-chat-rooms.json`, `peersky-ports.json` and the desktop caches. An unknown file fails the restore; `device-key.json` is always refused.

A drive the desktop lists that is the phone's own, sent there earlier, is not adopted: that would make the phone's own drive read-only on the phone.

## Private files

Private uploads are encrypted with the key the person's devices share, so the desktop can open them too: the key a desktop sends with its identity, or the phone's own once a desktop it was sent to has taken it. Until the phone is linked one of these ways, choosing Private in Hyperdrive asks to link the desktop first, with Link Device to go and do it, or This device only to keep the file on the phone.

A phone no desktop has linked makes its key for its first send to a desktop, and sends it as the shared key. A desktop with nothing private of its own takes it, with a profile id made from it (`profileIdFor` in `backend/hyper/device-link.mjs`), the same for every desktop that takes the key. From then on, every start included, the phone looks for its devices under that key (`deviceSyncCredentials`). The first device to prove it holds the key links the phone (`linkOwnKey`): the key goes to the top of Documents as a desktop's send leaves it, and the profile id beside it, so a send from another profile is refused as on a phone a desktop linked. Nothing is written over a key or a profile id already there. My devices then lists the desktop, private uploads work, and a send to a second desktop links that one too. A desktop that already uses a key of its own keeps it and says the phone is not linked, and no device proves the phone's key. Phones that sent to a desktop before 1.2 never made a key, as private uploads waited for a desktop's, so their desktops hold nothing to link with: one send from the phone links them.

The phone keeps the desktop's key at the top of Documents (`private-drive-key.json`). Its own private drive gets its key the first time it is opened, from that file when it is there (`getPrivateDriveKey` with `linkedKey` in `backend/hyper/private-keys.mjs`). A key the phone already has is never swapped, since the files under it would stop opening. That does not keep a drive made before linking from the desktop: *Send from here* sends the drive's own key with its address, sealed to the desktop like the rest, and the desktop opens the drive with it. The same goes for a second desktop. The key file travels in backups and phone-to-phone transfers, so a phone restored from this one encrypts for the same desktop.

Once linked, private files no longer need a send to reach the desktop: the two meet under the same key and each lists the other's private files, and the desktop keeps a copy of the phone's. How, and what happens at the edges, is in [hyper.md](hyper.md#private-files-on-your-other-devices).


## Putting a restore in place

- Everything is decrypted into `Documents/.peersky-restore-staging` first. Cancelling the confirmation deletes it.
- A staged restore carries an id, and confirming or cancelling names it, so a dialog that has gone stale can never put a different restore in place.
- On confirm, only the restored top-level entries are swapped in, all or nothing, with the old ones put back if any move fails. Everything else in Documents stays where it is. This used to rename the whole documents folder away and keep a short list, and that folder also holds bookmarks, history, settings and downloads.
- A journal is written before the first move. If the app is killed part way, the next start undoes the swap before any store is opened, and what was placed goes back to staging. Once every entry is in place the old copies are renamed to a trash folder, which marks the restore finished, so a crash while deleting them is not mistaken for a restore to undo.
- Confirming a desktop's transfer marks its staging folder confirmed (`.confirmed.json`) before any store closes. They take a moment to close, and iOS stops the backend the moment PeerSky leaves the screen, so a phone closed before the swap used to throw the restore away on its next start, and a desktop's PeerChat never came. Now the next start puts a confirmed restore in place whole, before any store opens, and finishes it as a confirm does (private drives adopted, the pairing code used up, the desktop told). One not confirmed, or missing a part, is still thrown away. A phone restore is not marked: it brings the app's own files (tabs, settings, history), which the app has read by the time the backend starts and would write back over the new ones.
- Restoring a store also clears what depends on it: the offline list beside it, and the adopted store beside the private one.
- Each restored store gets a fresh `CORESTORE` device file. A copied one refuses to open ("Invalid device file, was moved unsafely"), and with none at all the storage layer takes the folder for an old layout and moves everything it does not recognise into `db/`, including PeerChat's state and the P2PMD snapshots.
- The app switches to a screen asking for a restart before the data is replaced, not after: the screens on show hold the old data, and PeerChat writes its state as it closes. It says Working... and to keep PeerSky open until the backend is done, and only then to close PeerSky. The screen stays until the app is started again. iOS cannot restart an app, and on newer Android `BackHandler.exitApp()` only sends it to the background.

## Keeping it safe while it runs

- One Link Device job runs at a time: packing, sending, receiving, unpacking, restoring or removing. Two unpacks sharing the staging folder once produced a store made of two backups.
- While the stores are packed or replaced they are held shut (`holdHyperStores` in `backend/hyper/runtime.mjs`). PeerChat opens the runtime directly rather than through the maintenance window, and its poll every few seconds used to reopen a store part way through a backup.
- A file that disappears while it is being packed, such as a P2PMD snapshot replaced by a rename, is left out instead of failing the backup. Half-written `*.tmp` files are never packed.
- **Restore from a backup file** opens passphrase backups only. A transfer is only ever opened through Sync with another device, where the six characters are compared.
- Sending needs about twice the data's size free, because the packed file is copied again onto the drive it is sent from, and a transfer is capped at 16 GB.
- A write to the transfer drive that fails, or deflate data in a desktop transfer that is damaged or crafted to expand, fails the step cleanly. An unhandled rejection aborts the whole Bare worklet, and a stream that never drains would hold a runtime operation forever.

## Key files

- `backend/backup/link-device.mjs`: every flow above, called from the router.
- `backend/backup/phone-backup.mjs`: what a backup carries, making backups and transfers, staging a restore.
- `backend/backup/backup-file.mjs`: the file format and the encrypted payload.
- `backend/backup/backup-archive.mjs`: the records inside the payload.
- `backend/backup/desktop-transfer.mjs`: receiving a desktop transfer from disk.
- `backend/backup/desktop-sync.mjs`: what a phone sends a desktop, in the desktop's format; `zip-writer.mjs` writes its zips.
- `backend/backup/zip-file.mjs`: reading a zip from disk, a stream at a time.
- `backend/backup/restore.mjs`: what a desktop transfer keeps, and the swap into Documents.
- `backend/backup/browser-import.mjs`: desktop tabs and bookmarks into lists the phone reads.
- `backend/backup/transfer-publisher.mjs`: putting a transfer on a drive and clearing it.
- `backend/backup/pairing-code.mjs`, `pairing-nonce.mjs`, `device-keys.mjs`, `private-drive-import.mjs`.
- `backend/peerchat/device-link.mjs`: labels, the profile proof and the PeerChat part of a transfer.
- `app/settings/LinkDevice.tsx`: the screen and its sheets; `app/settings/link-device-state.mjs` holds its plain logic.
- `app/hyperdrive/private-upload.mjs`: whether this phone has a desktop's key yet, for the Private choice in Hyperdrive.
- `app/RestartRequiredScreen.tsx`.

## RPC API

| Command | Payload | Response |
|---|---|---|
| `RPC_IDENTITY_GET_KEY` (30) | `{}` | `{ ok, encryptionPublicKey, nonce }` |
| `RPC_IDENTITY_RESTORE_FROM_HYPER` (31) | `{ hyperUrl }` | `{ ok, restoreId, source: 'desktop' \| 'phone', sas, restoredFiles, contents }` |
| `RPC_IDENTITY_CONFIRM_RESTORE` (32) | `{ restoreId }` | `{ ok, requiresRestart: true, source, privateDriveRestored, ... }` |
| `RPC_BACKUP_ESTIMATE` (33) | `{}` | `{ ok, bytes, contents }` |
| `RPC_BACKUP_CREATE` (34) | `{ outPath, passphrase, peerskyVersion, platform, tablet }` | `{ ok, path, bytes, contents }` |
| `RPC_BACKUP_INSPECT` (35) | `{ path }` | `{ ok, kind, createdAt, platform, tablet, contents, sizeBytes, needsPassphrase }` |
| `RPC_BACKUP_RESTORE_FILE` (36) | `{ path, passphrase }` | `{ ok, restoreId, restoredFiles, contents, about }` |
| `RPC_IDENTITY_SEND` (37) | `{ pairingCode, peerskyVersion, platform }` | `{ ok, url, verificationCode, expiresAt, bytes, deviceType, sent }`; `sent` counts tabs, bookmarks, private drives and PeerChat rooms for a desktop |
| `RPC_IDENTITY_SEND_STOP` (38) | `{}` | `{ ok }` |
| `RPC_IDENTITY_SEND_STATUS` (78) | `{}` | `{ ok, sending: { url, verificationCode, expiresAt, deviceType, sent } \| null }`; `sent` is how much of it the other device has taken, 0 to 1 |
| `RPC_IDENTITY_DISCARD_RESTORE` (39) | `{ restoreId }` | `{ ok }` |
| `RPC_IDENTITY_REMOVE` (68) | `{}` | `{ ok, requiresRestart: true }` |

While a backup or transfer is packed, sent or unpacked, the backend pushes `RPC_APP_BACKUP_PROGRESS` (101) with `{ phase, done, total }`, at most four times a second.

## Tests

```bash
npm run test:runtime
```

- `test/protocol/phone-backup.test.mjs`: a real Hyper store backed up and restored into a second phone folder, then opened the ordinary way, with the same swarm key, a writable drive, and PeerChat and P2PMD files where they were. Wrong passphrases, flipped bytes, cut-off and padded files, path traversal, transfers for another phone, another code, expired, or with a changed signature.
- `test/protocol/link-device.test.mjs`: desktop transfers built the way the desktop builds them (`test/fixtures/desktop-transfer.mjs`): expired, wrong target, old code, flipped payload byte, forged manifest, a swapped payload, `device-key.json`, and a 24 MB transfer streamed from disk.
- `test/protocol/phone-transfer-publish.test.mjs`: a transfer put on a drive, replicated to a second store, read back exactly, and cleared on both.
- `test/protocol/peerchat-devices.test.mjs`: labels, a proof vector shared with PeerChat on the desktop, the PeerChat part of a transfer both ways, a rename taken only from the person's own device, a proof passed on by anyone else refused, rooms shared between the person's devices, and the names others send with their labels.
- `test/protocol/link-device-safety.test.mjs`: the stores held shut, one job at a time, restore ids, an interrupted swap undone, a failing drive write, damaged and expanding deflate data, and which kind of file each flow accepts.
- `test/protocol/desktop-sync.test.mjs`: what goes to a desktop, the transfer checked field by field and decrypted, and the stored zips read back by both zip readers.
- `test/protocol/linked-private-key.test.mjs`: the desktop's key used for a new private drive and never swapped in for an old one, the phone's own drive never adopted back, and the Private prompt.
- `test/protocol/private-drive-address.test.mjs`: the phone recognising a link to its own private or device-only drive in either form.
- `test/platform/link-device-screen.test.mjs`: the screen's layout and flows.
