# P2PMD (mobile)

PeerSky Mobile includes a P2PMD implementation that runs from the Bare worklet and exposes a local HTTP editor server. The goal is to support collaborative Markdown editing over Holesail while keeping the mobile app shell thin.

This mirrors the desktop direction at the protocol level: local HTTP endpoints expose document state, peers connect through an event stream, and Yjs carries collaborative document updates.

## Features

- Say what P2PMD is the first time it opens, once per phone (`AppWelcome`, marker `p2pmd-welcome-seen`).
- Start a local P2PMD HTTP server on loopback.
- Create or join a Holesail-backed room.
- Serve the mobile Markdown editor through WebView.
- Store document content in a Yjs document.
- Accept full document writes and incremental Yjs updates.
- Send each edit to everyone over SSE as the Yjs change it made, the moment it lands. The whole note and the people list go out a few times a second rather than with every keystroke (see [How many people a note holds](#how-many-people-a-note-holds)).
- Track peer presence and non-host peer count.
- Track line attribution metadata used by gutter marks.
- Open the tab list from the note's header, as the browser toolbar does. The host or client tag sits beside the note's local address.
- A Markdown bar over the keyboard while writing. On an iPhone or iPad the system's own bar over the keyboard (arrows and a check mark) is not shown for the note (`hideKeyboardAccessoryView` in `app/index.tsx`): the page is told where the keyboard starts, not always how tall that bar is, so it lay on top of the Markdown bar and of Generate in Local AI. The check mark that puts the keyboard away is the last button of the Markdown bar there, in sight however far the bar is scrolled.
- Render Markdown preview with raw HTML disabled.
- Rewrite Hyper image URLs in preview through the local Hyper file proxy.
- **Local AI**, as on the desktop: write a new note, rewrite the note, or answer a question about it, with Undo, and History when AI memory is on. The note changes only when a change to it is asked for ("rewrite", "shorten", "add a table", or an ask that says where the result goes: "summarize this and put it at the top"); an ask that only reads it ("summarize this note", "list the people it names") is answered in the panel, by PeerSky Desktop's rule and word lists (`isEditRequest` in `backend/p2pmd/ai-text.mjs`). A question about a note longer than the phone's model reads at once goes with the note's opening lines and the parts that share words with the question (`noteForQuestion`), and the panel says so when it is done. The gear in its header opens Settings > Local AI. A run that is stopped, or cut off by a reload, keeps what it had written: it shows under a quiet **Stopped**, with **Try again** (kept in the tab's session storage while it runs). **Report** is beside what it wrote: under an answer, beside **Undo** once it wrote into the note (until the next run), and on an item opened in History. It asks first, then opens an email to contact@p2plabs.xyz with the prompt and that text, cut at 1,000 and 2,000 characters, as AI Chat's Report does (`buildNoteAIReport` in `app/ai/report.mjs`, `reportNoteAI` in `app/ai/report-send.ts`). Nothing leaves until the person sends it. The prompt and the note go to the AI on the phone or on the person's devices like a chat in the AI app (`backend/p2pmd/ai-text.mjs`, `app/ai/p2pmd-ai.ts`; see [AI mesh](ai-mesh.md#pages-and-p2pmd)).
- **An edit changes only what it asks for**, as on the desktop. What the model wrote is set against the part it was asked about, line by line and then word by word, and only the words that differ go in (`planEdit` in `backend/p2pmd/ai-edit.mjs`). An ask only to add ("put an emoji next to the evaporation part") keeps every word that was there: only what the model added goes in, and what it dropped or wrote another way stays as it was. A new title given word for word ("change the title of the note to “ABC”") goes in as the note's first heading at once, with no model, and the panel says "Done. The title is now “ABC”." While an edit runs the panel says how far it has come, never how many words the model wrote, and when done how many words it changed. The note stays where it was while the changes go in: it is brought to the first one only, and a change above what is in sight does not move what is in sight. A run goes on while the note is out of sight, in another tab or the tab list, and goes into the note when it is back.
- **Slides from Local AI**: asked in English or any language the app comes in ("crea diapositivas", "スライドを作って"), or with no other word ("slides from my notes"). Whatever shape the model writes them in is made into the slides the slides view splits (`toSlides`). Slides asked of a note that is no deck yet make the whole note the deck, never one section of it (`wholeNote` in `editScope`), and once written the note shows as slides, as the Slides button shows it (`showAiMade` in `backend/p2pmd/server.mjs`). A slide that holds a whole outline is made a slide for each part, the talk's title written on one slide with the first one gets a slide of its own, and a slide the model wrote over again goes.
- **Papers from Local AI**: asked in English or any language the app comes in ("a short paper on how bees make honey", "un artículo científico", "研究論文"), or by a note that is a paper already. The model gets the Research Paper template's format with a short sample (`<!-- ieee -->` first, a `##` title, the author in bold, `### Abstract`, numbered `###` sections, `### References`), and whatever shape it writes the paper in is put in that format (`toPaper` in `backend/p2pmd/ai-text.mjs`), a name it made up for the author as Your Name. A paper with no abstract gets the first paragraph of its first section as one, and its sections are numbered anew. A note that is no paper yet is made into one, and once written LaTeX mode comes on for the host and the note shows as pages in two columns, as the template does. A guest sees the pages when the host has LaTeX mode on.
- A note that is a template just as it was put in (the Slides button's, or one from the template menu) is written anew in the template's kind, never kept around what the model wrote (`isUntouchedTemplate` in the page).
- Today's date, which the phone tells the model (`today: true` in `app/ai/p2pmd-ai.ts`), never goes into the note (`withoutChatter`).
- **History** in Local AI, also during a run: the run going now is on top, marked **In progress** with its prompt and what it is doing, and a tap on it goes back to the run. A tap on any other item opens it in the panel, its prompt and what it made, and changes nothing: the run goes on and the note keeps what it has. **Use this** puts it in place of the note as one change that **Undo** takes back; it waits while a run goes or the host is away. **Back to current** closes it. A run that ends is listed with the rest once memory has it (`historyRows` and `useBlocked` in `backend/p2pmd/ai-text.mjs`, as the desktop's `ai-history.js`).
- **AI memory updated**: a note AI wrote or changed with memory as context is kept by a hash of its key, with how new that memory was (`p2pmd-ai-notes.json`, a private file locked with the chat key, `app/ai/p2pmd-memory.mjs`). A run with no memory in it, like an edit, is not kept. When the note opens, or comes back on screen, and memory has newer prompts and answers that share the note's distinctive words (`aiMemoryNews` in `app/ai/ai-memory.mjs`: no model, common words left out), a quiet line above it says "Your AI memory has something new about cheese and crackers. Update this?" **Update** asks Local AI to update the note with it; **Dismiss** hides it until memory has something newer still. Only what was asked elsewhere counts as new, never Local AI's own runs in P2PMD: an edit used to offer itself back as soon as it was done. Never automatic, and nothing while memory is off.

## Main endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `/` or `/index.html` | `GET` | Mobile editor page |
| `/status` | `GET` | Runtime status and peer list |
| `/activity` | `GET` | Recent edits by peer, for the room's activity list |
| `/doc` | `GET` | Current document state |
| `/doc` | `POST` | Full document update |
| `/doc/yjsstate` | `GET` | Full Yjs state for initial sync |
| `/doc/update` | `POST` | Incremental Yjs update |
| `/presence` | `POST` | Peer cursor and line attribution metadata |
| `/events` | `GET` | SSE stream for peers, document updates, and peer list |
| `/hyper/file` | `GET` | Read Hyper file content for preview assets |

Previews are rendered by the app through its own bridge, not by the room's server.

Everything but the editor page needs the room's token for this run, as `token=` in the address or, from the note's tunnel, an `X-PeerSky-Token` header. Without it the server answers `403` and reads or changes nothing.

## Runtime flow

1. React Native sends an RPC command to create or join a P2PMD room.
2. The Bare backend starts the local P2PMD HTTP server on `127.0.0.1`.
3. Holesail exposes or connects the local server through an `hs://` key. Each note keeps one port, as on the desktop: the host reopens it on the port it had before, and a phone that joins listens on the port it used for that note last, or else the one the host advertises. If that port is taken on the phone, or is one another server in the app keeps (PeerTunes' 47317), the system picks one instead. The ports are kept in `hyper-sdk/p2pmd-ports.json`, for the thirty notes used last.
4. The WebView shows the app's own editor page, with the room's local address as its base.
5. The editor loads initial state from `/doc/yjsstate`.
6. Local edits are sent to `/doc/update` as Yjs updates, one at a time: what changes while one is on its way goes in the next. A send that fails goes again in a moment, with the unsaved dot showing; the error is said under the note's address only once three in a row have failed, so a moment without a connection does not move the note.
7. Remote updates arrive through `/events` and are applied in the editor.
8. Presence updates keep peer counts and gutter attribution metadata in sync.

The editor sends two sets of line authors with each edit: `lineAttributions`, everyone's lines as it knows them, which the phone's own host keeps for the note, and `peerLineAttributions`, the lines this person wrote. A host files only the second under the sender. The desktop host used to take the first as the phone's own, so a phone in a note hosted on a desktop showed everyone's lines as written on it.

```mermaid
flowchart LR
  subgraph host["Phone hosting the note"]
    heditor["Editor WebView"]
    server["Room server<br/>127.0.0.1"]
    live["Holesail, live"]
  end

  subgraph guest["A guest: phone or PeerSky Desktop"]
    geditor["Editor"]
    client["Holesail client<br/>127.0.0.1, the host's port"]
  end

  heditor <-->|"/doc/yjsstate, /doc/update, /events"| server
  live --- server
  client <-->|"hs:// key, over HyperDHT"| live
  geditor <-->|"the same requests"| client
```

The host's server holds the document. A guest's editor makes the same requests
to its own Holesail client, which carries them to the host.

Any app on the phone can reach both ports, so both answer only requests that
carry a token the app gives its editor WebView before the page loads
(`injectedJavaScriptBeforeContentLoaded`, `app/server-token.mjs`). The editor
adds it to every request. On the host, the server makes a token each run, and
the Holesail side puts it on the first request of each connection from someone
who came in with the note's address (`backend/holesail/request-gate.mjs`). On
a guest, the local port lets through only requests with the guest's own token
and takes it out before they go on, so the host never sees it. Nothing about
the token crosses the wire, so older phones and the desktop are unaffected.

## How many people a note holds

A note is meant for a team, up to about 100 people. Every editor talks to the host, so the host's upload is what limits a room:

- An edit goes to everyone as the change it made, never as the whole note.
- The people list (who is here, where their cursor is, who wrote which line) goes out four times a second, and less often in a big room: once a second at 100 people. Joins and leaves go out at once.
- A person's line authors are in that list only when they changed since the last one. Someone who joins gets everyone's in full.
- The whole note as text, which the editor reads line authors from, goes out at most twice a second, and every two seconds at 100 people.

`npm run test:load:p2pmd` measures this on one machine: this phone's room server under Node, with simulated editors that make the same requests as the real ones (see [test/load/p2pmd](../test/load/p2pmd/README.md)). PeerSky Desktop has the same test for its host. Run on 2026-10-12 on a MacBook Air (Apple M5, 10 cores, 32 GB, Node 24.21), each typist typing a character every 100 ms on a line of their own:

| 100 people, 10 typing for 60 s | Phone host, desktop editors | Phone host, phone editors | Desktop host, desktop editors | Desktop host, phone editors |
|---|---|---|---|---|
| Edits sent, none refused | 5,977 (100 a second) | 5,971 (100 a second) | 5,950 (99 a second) | 5,942 (99 a second) |
| Every editor ended with the host's text | yes | yes | yes | yes |
| Time until every editor saw an edit (median, slowest) | 3 ms, 7.1 ms | 66.3 ms, 89.1 ms | 2.5 ms, 5.4 ms | 59.7 ms, 85.4 ms |
| Data in per editor | 44 KB/s | 44 KB/s | 33 KB/s | 32 KB/s |
| Out from the host | 4.5 MB/s | 4.4 MB/s | 3.4 MB/s | 3.3 MB/s |
| Host CPU, first and last 5 s | 14%, 10% | 13%, 10% | 13%, 10% | 12%, 8% |
| Host memory at most | 173 MB | 173 MB | 139 MB | 137 MB |
| Yjs state at the start and end | 8.6 KB, 73.2 KB | 8.6 KB, 116.9 KB | 2.4 KB, 12.1 KB | 2.4 KB, 12.1 KB |

Data in counts the replies to an editor's own requests too, and out from the host counts headers, so these run higher than earlier measurements of the events alone. The phone editor applies what the host sends every 80 ms, which sets its times. Until 0.1.3 the phone host did more for each edit: it tried the edit on a copy made from the note's whole Yjs state and answered with the whole note, so its CPU climbed while people typed (from 19% of a core to 30% with desktop editors and 43% with phone editors over this minute), and a phone editor's edit set every line's author again (at 20 people with 3 typing the Yjs state reached 395 KB in 20 seconds, against 18 KB now). Now it tries each edit on a copy kept in step with the note and answers with ok alone, as the desktop host does, so an edit costs the same however long the note has been edited. Sending the whole note and the people list with every keystroke, as P2PMD once did, was 4.3 MB a second to each device and 426 MB a second from the host.

Over the local network (`npm run test:load:p2pmd -- --lan`), each editor is a device of its own, with its own local network instance found over real mDNS and an encrypted tunnel to the host, as with no internet. Run on 2026-10-20 on the same Mac:

| 100 people, 10 typing for 60 s, over the local network | Phone host, desktop editors | Phone host, phone editors | Desktop host, desktop editors | Desktop host, phone editors |
|---|---|---|---|---|
| Edits sent, none lost | 5,974 | 5,979 | 5,984 | 5,988 |
| Every editor ended with the host's text | yes | yes | yes | yes |
| Time until every editor saw an edit (median, 95%, slowest) | 15 ms, 30 ms, 316 ms | 85 ms, 94 ms, 119 ms | 11 ms, 23 ms, 72 ms | 72 ms, 157 ms, 7 s |
| Data in per editor | 43 KB/s | 43 KB/s | 33 KB/s | 32 KB/s |
| Host CPU, first and last 5 s | 54%, 46% | 52%, 44% | 37%, 25% | 36%, 35% |
| Host memory at most | 472 MB | 468 MB | 299 MB | 362 MB |

The tunnels cost the host about three times the CPU of the run without them, and the memory is their buffers, which level off. The internet has the same tunnels, so these are the numbers for people on other devices either way. With phone editors on the desktop host, a few connections only opened after seconds, which sets the slowest time there. All 101 devices share one machine's CPU and mDNS, so with the Mac busy, some of 100 joins within two seconds failed, and with the joins spread out most devices did not find the host in time: one machine cannot stand in for 100 phones reliably. Five people over the local network pass at any time.

A note is live only while its host has it open. iOS suspends PeerSky about 15 seconds after it leaves the screen, and a note the phone hosts goes offline with it until it comes back. The phone saves the note's Yjs history with its copy, so even after PeerSky was closed, the note opens again with the history its editors share, and their edits merge into it instead of the note being written out twice. For a big or long-running room, host from a desktop.

A guest writes only while the host is there, on the phone and the desktop alike. What a guest typed with the host gone reached nobody, and was gone once the host came back. So a guest's note is read only until the host's copy has loaded and the room is live, and again whenever the host goes: the text stays readable, and after three seconds a note above it says the host is away. Editing comes back when the host does. A join waits up to 15 seconds for the host and then says nobody has the note open, instead of opening an empty note. A private note on several of the person's own devices is different: any of them can host it from its copy (see [Private and public notes](#private-and-public-notes)).

A note also opens between devices on the same Wi-Fi with no internet, as when the router has no connection: the host is on the local network too, and a device joining looks there first. See [With no internet](holesail.md#with-no-internet).

## Private and public notes

Create Note asks one thing: private or public. Every new note starts private, the same as on the desktop. The desktop's UDP, host and port options are left off the phone.

- **Private**: the key is a secret the host's keys are made from, so finding the note on the network lets nobody in. Only people you send the key to can open it, and any of your devices can host it from its copy.
- **Public**: the key is the host's public key. Anyone with it can open the note, and the DHT nodes that store its announcement have it. Hosting from that key would make a different note, so the phone keeps the seed each public note came from in `hyper-sdk/p2pmd-public-notes.json` (the thirty used last) and reopens it from there. Link Device never sends the seed, so only this phone can host the note, and other devices get it as one to join.

## Safety notes

- The editor runs only the app's code. yjs ships inside the page, so whoever hosts a room sends data, never scripts.
- The editor WebView loads nothing but the editor. Links in a note open in a browser tab, and other apps are never opened from it.
- The app acts on editor messages only when they come from the editor page, and publishes only with a nonce it handed over when you tapped Publish.
- The room's server answers the editor and desktop P2PMD (`peersky://p2p`), and turns away pages on any other origin, other loopback servers included.
- The room's server and a joined note's local port answer only requests with this run's token, compared in constant time, so another app on the phone that finds the port can neither read nor edit the note.
- The local server binds to loopback only.
- Android cleartext HTTP is scoped to localhost/127.0.0.1 through network security config.
- Raw HTML is disabled in Markdown preview because preview HTML is injected into the page.
- Document and update sizes are bounded to reduce memory abuse risk.
- Holesail server/client hosts are restricted to loopback so the app does not become a LAN relay.

## Test coverage

P2PMD coverage lives under `test/protocol/`:

- `p2pmd-document.test.mjs` covers Yjs document state, update validation, full-state sync, and subscriber behavior.
- `p2pmd-http.test.mjs` covers the real HTTP endpoint contract with an injectable Node HTTP server, including edits going out at once while the whole note and the people list are paced, and every endpoint but the editor page refusing a request without the run's token.
- `note-tunnel.test.mjs` carries notes over a local DHT, with Holesail on the other end too, and checks that the token gets the editor through both ends, keeps other apps out, and never reaches the other device.
- `p2pmd-peers.test.mjs` covers peer counting, disconnect pruning, gutter line ownership, and line authors going out again only when they change.
- `p2pmd-preview.test.mjs` covers Markdown rendering and Hyper image URL rewriting.

`test/platform/p2pmd-workspace-header.test.mjs` covers the tabs button in the note's header. `test/platform/p2pmd-keyboard-toolbar.test.mjs` covers the Markdown bar over the keyboard.

The endpoint tests include desktop-inspired collaboration flows where peers disconnect, continue editing, and reconnect while document state is preserved.
