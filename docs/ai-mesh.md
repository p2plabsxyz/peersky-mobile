# AI mesh

PeerSky Desktop can pool a person's computers into an AI mesh. Each computer says which language models it holds and how much memory it can lend. A chat goes to the one that can run it, or is split across several when the model is too big for one. The phone joins that mesh and uses it, and it can run a small model itself: for its own chats, and, while the person lets it, for their other devices.

The mesh comes from the SDK, [`@p2plabs/peer-llm`](https://github.com/p2plabsxyz/peer-llm). The phone runs its runtime-neutral core from the package root (`Mesh`, and `encodeInvite` and `decodeInvite` for codes), and `@p2plabs/peer-llm/web` for web search, in the Bare worklet (`backend/ai/`). `@p2plabs/peer-llm/node`, with llama-server, the desktop model store and the local API, is for desktops, and nothing here imports it. The SDK loads with the first start of AI, not with the backend, so a phone that never turns AI on never loads it.

llama.cpp runs in the app, through [llama.rn](https://github.com/mybigday/llama.rn) 0.12.9 (MIT, llama.cpp b10256), not in the worklet. The backend is the engine the Mesh asks for (`backend/ai/engine.mjs`), and it asks the app to load a model, run a chat and stop, over the worklet's IPC (`RPC_APP_AI_ENGINE`). The app answers in `app/ai/ai-engine-host.ts`.

## Joining

1. On PeerSky Desktop, open Settings > AI / LLMs, turn on **Pool this computer with your other devices**, and choose **Create a mesh**, or **Join a mesh** to join the one your other computers are in. If no computer in it has a model yet, add one there with **Get models**.
2. **Add a device**, on the desktop, shows the mesh's code as a QR code, with **Copy code**.
3. On the phone, open Settings > AI, turn on **Use AI**, and choose **Scan code**, or copy the code on the desktop, choose **Paste code**, and then **Join**.

A code is `aimesh1` and 55 more letters: the mesh's 32-byte secret and a 2-byte checksum. Spaces, line breaks, capitals and the invisible characters some apps put into a long word to wrap it do not matter in a pasted code. The app checks its shape (`parseAIMeshCode` in `app/settings/ai-state.mjs`) and the backend checks the checksum, so a code cut short or mistyped is told apart from something that is not a code at all. The scanner and the paste work the way Link Device's do.

Whoever has the code can join, as the desktop warns under it. Every device in the mesh is trusted fully: the one that runs a chat reads all of it, and can answer with anything. Leaving does not keep a device out, since anyone with the code can join again. To shut one out, create a new mesh and join your other devices to it. The phone never shows a code: other devices join from a desktop.

## Settings > AI

Settings > Local AI comes after Link Device. From the top:

- **This phone**: the **Use AI** switch. AI is off until it is turned on. If it cannot start, the page says why.
- **Models on this phone**, while AI is on, sized for a phone after the desktop's AI / LLMs page:
  - **On this phone**: the models it has, each with **Remove**, and which one new chats start with (**Automatic** or a model), picked with a tap.
  - **Downloading**: each download with a progress bar and **Stop**, then "Checking the file" while its SHA-256 is checked. One that failed says why, with **Try again**.
  - **Recommended for this phone**: how much memory the phone can give a model now ("This phone has 1.2 GB of memory for a model now."), then the models below that fit it and it has not got. The largest Qwen3.5 that fits is marked best, or the largest that fits when no Qwen3.5 does.
  - **Search Hugging Face**: a box that searches as you type (`RPC_AI_MODEL_FIND`, GGUF repos only, most downloaded first). A repo opens to its models: one GGUF file each, no split files, picture readers or importance matrices, with its size and **Fits this phone** or **Too big for this phone**; only one that fits can be downloaded. "Searches and downloads go to Hugging Face."
- **Lend to your devices**: **Lend this phone**, on to start with, and **Only while charging**, also on. "Your other devices can run prompts on the model here while PeerSky is open." The section says when the phone is not lending now, and why.
- **Strangers' devices**: **Public mesh**, folded away until tapped, as on the desktop, says On or Off. Open, it has the desktop's two switches, **Use public devices when mine can't** and **Run requests for others**, both off until turned on. "Prompts you send to the public mesh are read by strangers' devices."
- **Memory**: **Remember prompts and answers**, on to start with (a phone whose settings say off keeps it off), **Share memory with my meshes** while memory is on, off until turned on (see Memory on your other devices), and **Clear AI memory**, which deletes AI Chat's past chats too.
- **Your mesh**, while AI is on. Before the phone is in a mesh it shows **Join your mesh**, with **Scan code** and **Paste code**. Paste code only shows the code from the clipboard, under "Does the other device show this code?", with **Join** and **Cancel**: another app, or a web page in a tab, can leave a code of its own on the clipboard, and the devices of a mesh the phone joins can be given its prompts. The scanner opens only from Scan code here, so a scan is the person's own act and joins at once. After, it lists the devices of each mesh. Each shows its name and **Online on Wi-Fi** (reached over the local network while the phone is on Wi-Fi), **Online on the local network** (reached over it otherwise), **Online** or **Offline**, and a computer that is online shows the models it runs, **No models yet**, or **Not lending its models right now**. A phone shows as a phone, with no models. **No other device yet** shows until one is seen. Then **Open AI Chat**, and **Leave mesh**, which asks first.
- At the bottom: "Prompts run on this phone or on the devices in your mesh." With **Use public devices when mine can't** on it goes on: "The public mesh is on, so when your own devices can't answer, a question may go to other people's devices." (`aiPromptsLine` in `app/settings/ai-state.mjs`; AI Chat shows the same line before the first prompt.)

The page joins one mesh. Once the phone is in one, its devices take the place of the join buttons.

The page reads the status again when the backend says something changed (`RPC_APP_AI_CHANGED`), and every five seconds while it is on screen.

## AI Chat

AI Chat is `peersky://p2p/local-ai/` (`peersky://p2p/ai/`, its address before 1.1.0, still opens it, and a tab saved with that shows the new one: `LEGACY_INTERNAL_APP_ROUTES` in `app/internal-apps-registry.mjs`, `withAppAddressNow` in `app/browser-tabs.mjs`). It is a native screen, like PeerChat, with PeerSky Desktop's AI Chat logo (`assets/icons/ai-chat.svg`, and on the teal tile in `assets/images/ai.png`). It is not in the PeerSky home screen widget's row, which has room for four apps. It has an iPhone widget of its own, **Local AI** (`targets/widgets/LocalAIWidget.swift`, small and medium): the start page's "Search or chat with local AI" bar with the plain robot, on the start page's wallpaper. A tap is the link `peersky://shortcut/local-ai` (`app/home-shortcuts.mjs`): AI Chat opens in its tab with the cursor in the message box. The app writes whether AI is on to the App Group (`updateLocalAIWidget` in `app/widgets.ts`) and reloads the widget when that changes; while AI is off the widget says **Turn on Local AI** and the same tap opens Settings > Local AI. The small PeerSky search widget says **Web search**, now that there are two. Android has no home screen widgets.

- While AI is off, the home screen shows no AI at all; AI is turned on in Settings > Local AI.
- While AI is on, a search bar is in the middle of the home screen: a light bar with a soft shadow, the plain robot, and **Search or chat with local AI**. A question typed there opens AI Chat in the same tab and asks it with **Search the web** on. Return sends the words in the box as the box has them, so a question typed fast and sent at once is not cut short. A tap on the robot opens AI Chat itself in the same tab, as `peersky://p2p/local-ai/` does, with nothing asked.
- The first open shows its welcome, the desktop's in a phone's words, and **Start chatting** goes on to Settings > Local AI when AI is off.
- On a new phone, arrows then point at past chats, the model menu, Local AI settings, the globe and voice over the first new, empty chat, and the home screen's search bar gets one of its own the first time it shows ([Browser shell](browser-shell.md#first-run-arrows)). Never while AI is off.
- **Open Local AI Chat** in Settings > Local AI opens it too, and the gear at the top right of AI Chat opens Settings > Local AI. Back from there, by the arrow at its top, the edge swipe or Android's Back, returns to AI Chat (`settingsBackTarget` in `app/settings/settings-back.mjs`); Settings opened from the menu goes back to its list.

- A new chat shows, as the desktop's does, the logo, **Search or chat** (or **Ask anything** with the globe off), four things to ask picked at random, and one short line on where chats go: "Chats stay on your devices." With the globe on it adds that web search asks DuckDuckGo and reads the pages it finds, and that a VPN app hides the phone's IP address from them.
- A personal ask with nothing to go on ("plan a hike trip", "help me pick a gift") is asked about first: the model gets one line telling it to reply with one short question (where, when, how many people, the budget), that turn is not searched, and the turn after tells it to answer for what was said and ask nothing more. AI Chat decides by the words (`aiNeedsDetails` in `app/ai/ai-chat.mjs`, PeerSky Desktop's `asksFirst` and its line), not the model, so a simple question is never met with a question: told always, a small model asked about a haiku too. English words only; three of the things to ask are such asks and are marked so in every language.
- The list follows an answer as it comes only while it is at its end. Scrolled up to read, it stays where it is, and a round button leads back to the newest. (It is drawn oldest first for this: upside down, the view was pulled along as the answer under it grew.)
- At the top left, the clock lists the past chats, newest first: a tap opens one to read on from, and the bin deletes one, after asking, with what memory kept of it. They are kept while **Remember prompts and answers** is on (`app/ai/ai-chats.mjs`, a private file locked with the chat key, at most 50 chats); with it off the list says how to turn it on.
- The ghost, only in a new, empty chat, makes it incognito: not kept, and memory neither read nor written.
- The model is at the top. A new chat starts on the model picked in Settings, else **Automatic**, "Picks a model for each question": the mesh reads each question and picks the smallest model that is up to it, as PeerSky Desktop's Automatic does. A tap lists Automatic first, then every model the mesh can run now, with where it is and its size. A model picked shows with where it is: "On Studio Mac", or "On Studio Mac and 2 more". A tab keeps the model picked while the mesh has it, and is on Automatic while it does not.
- Above each answer are the model that answered and where it ran: "Qwen3 8B · On Studio Mac", or "Qwen3 8B · On Studio Mac, split across 3 devices" when that computer split the model's layers with other devices. A model too big for the computers' memory that one of them reads from its disk adds ", from disk", since that answer comes slowly.
- An answer that another computer carried on, because the one running it stopped partway, says so under it: "Continued on Laptop".
- The message box says **Search or chat**. Beside it, the globe is **Search the web**, on to start with and kept as it was left: see [Web search](#web-search).
- An answer's Markdown is drawn as it comes (`app/ai/markdown.mjs`, the desktop's parser, and `AIMarkdown.tsx`): what the model opened and has not closed yet is closed for now, so no `**` or `[text](` ever shows. A code block is as tall as its code and scrolls sideways.
- Models answer without thinking first: the backend asks for that unless a request says `think: true`, which the app does not yet. A few models think whatever they are asked (DeepSeek R1 and its distills, whose prompt opens the thinking block and who write no opening tag). Their thinking still comes apart from the answer, as `reasoning`: the phone's engine runs what llama.rn sends through the SDK's `ThinkingStream` (`backend/ai/engine.mjs`; the app says when the prompt leaves the block open, `opens` in its read replies, from `leavesThinkingOpen` in `app/ai/llama-params.mjs`), as the SDK's own engine does on a computer. Thinking a device on an older PeerSky sent inside its answer is taken out once the answer is over (`splitThink`, `app/ai/thinking.mjs`), is never read aloud (`cleanForSpeech`) and never goes into a note (`stripThink`). The model that answers is named above the answer, never Automatic. While an answer works, one line says what it does right now, each step set where it happens (`describeAIStatus` in `app/ai/ai-chat.mjs`, the same words as PeerSky Desktop): **Loading Qwen3.5 0.8B** while the phone loads it (the app's engine says so, `loads` in its run reply), **Asking your other devices what they remember** while they are asked, **Remembering what you said about rivers** for a question about the past, **Looking at your picture** or **Reading notes.pdf** for what came with the question, the web search's steps, a wait on a device, and otherwise **Thinking about “…”** with a few of the question's own words, cut at 24 characters. A model that thinks anyway shows the same line over its reasoning, folded away under **Show thinking**. Voice mode shows the line under the circle, then **Writing the answer** until it speaks.
- An answer that waits on devices of the person's says which and why: **Waiting for Studio to free up memory** (its system says memory is short and the model is not loaded), **Loading Qwen3.5 9B on Studio** or **Waiting for Studio to finish other requests**, and **Waiting for another answer on Studio to finish** while another answer holds the memory there. The backend reads the Mesh's `waiting` and passes it in each read (`waiting` in `RPC_AI_CHAT_READ`, `cleanWait` in `backend/ai/chat.mjs`): the devices by name with their reason, never their keys. A stranger's device on the public mesh is never named and says no why, so its waits read **Waiting for one of your devices to be free**. When every device that can run it stays short of memory for a minute, the Mesh ends the wait, and the answer says **Studio is short of memory. Close some apps there, or pick a smaller model.** The question a web search asks the model first (with the globe off, whether to search) waits the same way and says so; when that wait ends short of memory, the reply ends there instead of waiting again for the answer. The note that local models take longer does not show while a wait says why.
- Asked to make a picture or audio, AI Chat says "This model writes text. It can't make pictures or audio." with a link to Settings > Local AI, and nothing goes to a model (the SDK's `askedToMake`).
- A question about PeerSky and its apps ("how do I create a group in PeerChat?") is answered from PeerSky's own help with this phone's steps (`app/ai/peersky-help.mjs`), never searched on the web, even with the globe on: a search found three other projects named PeerChat. The help is short steps per task, with the buttons' names as they are on screen, checked in the app, kept apart from PeerSky Desktop's (`src/llm/help/desktop.md` there), whose steps differ. It says what the filters catch, never what they miss. The parts that match a question best go in the system message, about 1,500 tokens at most, only those of the app the question names. "PeerChat", "peer chat" and "p2p chat" are one name, an app name inside another script's word is a word of its own, and the asks people make most (group, create, invite, join, leave, share, message, block, note, model, download, file, song) are known in PeerSky's languages, so "¿Cómo creo un grupo en PeerChat?" finds the steps for a room. When the help does not cover it, the model is asked to say so and offer to search the web. A question that asks to search ("search the web for ...") is searched. Memory stays out of these too, unless the question is about the past: an old wrong answer to the same question led a small model away from the steps.
- **Stop** ends an answer, and so does leaving the AI app for another tab or page. What was written stays, with a quiet **Stopped** and **Try again** under the last one. The chat is saved as the question is sent, every ten seconds while the answer comes, and when PeerSky leaves the screen, so an answer cut off by closing the app is among the past chats, stopped where it was. An answer that failed says why, and the last one has **Try again**, which asks the same question again. An answer cut off at the model's length limit says so.
- **New chat** starts another; it asks first only when the chat on screen is not kept.
- The screen stays on while an answer comes (`expo-keep-awake`).
- In voice mode, a turn is all you say until you stop for a while: 1.3 s after your last word, so a pause of a second in the middle never makes two questions. Talking while the answer is made or spoken stops it, and what you say joins your turn: the question and its stopped answer give way to one question with all of it, and one answer. Turns never wait in line (`app/ai/voice/voice-loop.mjs`). Your words show as you say them: each part between pauses once it is written down, and the part you are saying as it comes. On a phone with less than 6 GB, speech to text is let go while the answer is made, never between the parts of a turn, so it never has to load again in the middle of one.

Until there is something to chat with, the screen says what is missing: AI is off, the phone is in no mesh, no other device is online, no device lends its models, or none has a model yet. While AI is on and the phone has no model, it lists up to three of the recommended models that fit it right there (**Get a model to start**, `app/ai/AIFirstModels.tsx`, `aiFirstModels`): the best fit first, each with its size and **Download**, then its progress and **Stop**; on mobile data it asks first. Once one is in, the chat opens by itself. A button under it opens Settings > AI. When the status could not be read, the button is **Try again**, which also turns AI on again if it should be on. Once a chat has started, the same shows as one line above the message box.

Each tab keeps its own conversation in memory too, the eight most recently used, with up to 200 messages each.

A question sends the newest messages that fit in 40 messages and 16,000 characters, about 4,000 tokens of English, so a long chat keeps going on a small model. The question being asked always goes, and what is sent always starts with a question. An answer that never came is left out, and the question it was for gives way to the one asked after it (`buildAIChatMessages` in `app/ai/ai-chat.mjs`). One message can be up to 32,000 characters.

## Models on the phone

Six small models, each a Q4_K_M file on Hugging Face, pinned to a revision with its size and SHA-256 (`PHONE_MODELS` in `backend/ai/models.mjs`). Each is offered when the phone can give it the memory below: what the mesh plans a run of it with on a phone, read from each file's header, so a model offered is one the mesh will run.

| Model | File | Needs | License |
| --- | --- | --- | --- |
| Gemma 3 270M (unsloth) | 241 MiB | 764 MiB | Gemma Terms of Use |
| SmolLM2 360M (bartowski) | 258 MiB | 857 MiB | Apache 2.0 |
| Qwen3.5 0.8B (unsloth) | 508 MiB | 971 MiB | Apache 2.0 |
| Gemma 3 1B (unsloth) | 769 MiB | 1355 MiB | Gemma Terms of Use |
| Qwen3.5 2B (unsloth) | 1.2 GiB | 1685 MiB | Apache 2.0 |
| Qwen3.5 4B (unsloth) | 2.6 GiB | 3237 MiB | Apache 2.0 |

A 4 GB iPhone can give a model about 1.2 GiB, so it gets Qwen3.5 0.8B and the two smaller ones; a 6 GB iPhone about 2.4 GiB, so Qwen3.5 2B. Qwen3.5 gives the best answers for its size; SmolLM2 knows English only; Gemma 3 1B is there for a phone between the 0.8B and the 2B. Qwen3 0.6B is not on the list: its context cache at 8192 tokens is 896 MiB, so it needs 1599 MiB, more than Qwen3.5 0.8B.

How the need is planned (`PHONE_RUN`, `phonePlan` and `phoneNeed` in `backend/ai/engine.mjs`): the SDK's `memoryNeed` with the numbers llama.rn runs a model with here (`app/ai/ai-engine-host.ts`): 8192 tokens of context, one chat at a time, prompts read 128 tokens at a time, and 256 MiB for llama.cpp's own buffers. The SDK plans every device as a computer runs llama-server: 4 chats, batches of 512 and a 384 MiB reserve. For Qwen3.5 0.8B that came to 1661 MiB, most of it the logits for a batch of 512 (485 MiB with Qwen3.5's 248,320 words, 121 MiB at 128), which is why a 4 GB iPhone was offered nothing. Tied embeddings (a model that uses its input embeddings as its output layer) count once: the SDK gives them twice for the last device of a split, but on one phone llama.cpp maps the same bytes of the file for both. The plan the phone gives the mesh is the one that comes to its real need under the SDK's numbers, and the phone adds the difference in reserve (128 MiB) to what it says it has, so the mesh, Settings and the desktop all count the same.

A model found with the search is one GGUF file of a Hugging Face repo, pinned to the commit Hugging Face names when the download starts, with the size and SHA-256 Hugging Face gives for that file then; the backend reads them from Hugging Face itself, never from the app. Its memory is estimated from its size before its header is read (`phoneModelNeed`: 1.01 times the file and 600 MiB, never under the needs above and over by 15% at most; a model with a large context cache for its size, as Qwen3 0.6B, can need more), it is at most 8 GiB, and a phone without the memory for it cannot download it (`ERR_TOO_LARGE`). A repo that needs a Hugging Face login is listed but not downloaded. The store keeps where each one came from in `models.json`, so a download that stopped goes on from where it was.

- What a phone can give a model (`modelBudget` in `backend/ai/engine.mjs`): 45% of its memory on iOS and half on Android, and never more than the app may still take before it is stopped on iOS (`os_proc_available_memory`), or than the system has free on Android, less 512 MiB for the rest of PeerSky. The model loaded now counts as room for itself, and the budget never falls below what it needs to run (`loadedNeed`), until the app lets it go: five minutes without a question, or PeerSky leaving the screen. Without that, the memory a loaded model takes for its context left too little free, and the next question to the same model was refused for memory on Android. The app reports the model it holds as `loaded: { model, bytes }`; it sent `{ id, bytes }` before, which the backend never read. The app reads the memory, charging, Low Power Mode and heat with a small module of its own (`modules/peersky-device-state`) every 20 seconds while AI is on and PeerSky is on the screen.
- A download goes from `https://huggingface.co/<repo>/resolve/<revision>/<file>` with bare-fetch, into `Documents/ai-models/<id>/`, as a `.part` file. A download that breaks goes on from where it was, five tries, and once more the next time it is asked for. One that gets nothing for 30 seconds counts as broken. **Stop** ends it at once and keeps what came. bare-fetch cannot end a body that is being read, so the store ends the read itself (`bodyChunks` in `backend/ai/models.mjs`, which the voice downloads use too). The whole file is checked against its SHA-256 before it becomes a model; a file that does not match is deleted. A download needs its size plus 1 GiB free. Over mobile data the app asks first.
- **Remove** takes the model out of memory, then deletes its folder. Backups and transfers leave `ai-models` out. Clear all P2P data keeps the models, as it keeps downloads; Remove my data from this phone deletes them with the rest of Documents.
- A model runs with a context of 8192 tokens, prompts read 128 tokens at a time and the file mapped rather than copied, on the GPU on an iPhone (Metal) and on the CPU on Android and in the simulator, with one model loaded at a time. The app loads only a `.gguf` inside `Documents/ai-models` (`isModelPath` in `app/ai/llama-params.mjs`), and pictures are refused: the phone's models read text.
- iOS stops an app that takes much more memory than it is allowed. Apple's increased memory limit entitlement (`com.apple.developer.kernel.increased-memory-limit`) raises that limit on the iPhones that support it. It needs the Increased Memory Limit capability on the App ID in the developer account and new provisioning profiles, so the build does not ask for it: llama.rn's Expo plugin has `enableEntitlements: false` in `app.json`. The budget reads the limit from iOS, so it would see the extra room, but the 45% share caps it: to run larger models with it, that share has to go up too.

## Lending to your devices

With a model on the phone, the phone advertises it to the other devices in its meshes and runs their chats on it (the SDK's `delegate` role), one at a time, while all of these hold (`lendingState` in `backend/ai/engine.mjs`):

- **Lend this phone** is on,
- llama.cpp is in this build and a model is downloaded,
- PeerSky is on the screen,
- the phone is not hot (thermal state serious or critical) and not in Low Power Mode,
- and the phone is charging, unless **Only while charging** is off. A phone that cannot say counts as on battery.

The phone never leads a split model and never holds a part of one: its engine refuses a layout, and its stage role is off. Strangers' chats come only with **Run requests for others** on, and only while the phone lends to the person's devices. A device that asked the phone gets its answer the way it would from a desktop, and the desktop shows the phone among the devices that lend.

## Web search

**Search the web** in the AI app answers from the web with the model the chat uses, as AI Chat on PeerSky Desktop does, with the SDK's `webSearch` (`@p2plabs/peer-llm/web`):

1. The model writes short search queries from the question, with thinking off, or says none would help. The question itself is searched too, since a small model may answer it instead of writing queries; three in all at most. Small talk on its own (a greeting, a thanks, a goodbye, "how are you", "ok", in each language the SDK has words for, such as "hola", "merci" or "你好", and a message with no letter or digit in it) skips the web without asking the model, whatever its size (the SDK's `isSmallTalk`).
2. The phone asks DuckDuckGo's HTML page for each at once (`https://html.duckduckgo.com/html/`), with no account and no key.
3. It opens the best four pages, a few seconds each (a slow page gives its search snippet instead), and the chat goes to the model with the pages in it, numbered, so it answers with sources like [1].

The answer shows each step in plain words ("Deciding what to search for", "Searching the web for “…”", "Reading example.com and 3 more pages"), then the sources above it as a row of cards, as on the desktop: the site's icon, the site, the number and the title, each opening in a new tab. Each [n] in the answer is a small number that opens source n. When DuckDuckGo turned the search away, the web could not be reached or nothing was found, a line under the answer says so, and the model answers from what it knows.

The pages are fetched in the worklet (`backend/ai/search.mjs`) with the same rules as the desktop's `src/llm/search.js`:

- Only `http` and `https` addresses on the default ports, with no login in them and no local name or address (`isPublicHttpUrl`).
- The name is looked up first, and refused unless every address it has is public (`isPublicAddress`). On a mobile network with no IPv4 of its own, a site that has only IPv4 gets an address in `64:ff9b::/96` with the real one inside (NAT64): that counts as public when the IPv4 address in it does (`nat64Address` in `backend/ai/search.mjs`), or nothing could be searched on such a network. The connection then goes to the addresses that were checked, through a lookup pinned to them (`pinnedLookup`), so the name cannot point somewhere else between the check and the connect. The desktop's check cannot pin its connection; this one does.
- Redirects are followed by hand, three at most, each checked the same way before it is followed.
- No cookies go out, none are kept, and each request has a connection of its own.
- Text types only, read as sent (`Accept-Encoding: identity`), at most 1.5 MB of a page.
- A stop, or the SDK's time limit, ends the request.

With the globe off, a question that clearly needs the web is searched anyway (the SDK's strict search: `webNeed`, then the model), and the globe turns on and stays on. Deciding shows nothing; only a search that begins does. A question that is surely about a place (`askedForPlace(...).sure`) is one of them, shown from its first step, so it gets its map.

Beside the answer (`RPC_AI_WEB`, `backend/ai/favicons.mjs` and `backend/ai/maps.mjs`), fetched by the worklet with the same rules (`makeAssetFetch`: public addresses checked and pinned, redirects checked, no cookies, https only, the whole body at most a set size of the types asked for, else nothing):

- Each source's site icon, from `https://icons.duckduckgo.com/ip3/<host>.ico` (the SDK's `faviconUrl`): a raster picture of at most 32 KB whose bytes say so too, never SVG, kept per site for a day. A letter shows until it comes, or when there is none.
- For a question about a place (the SDK's `askedForPlace`), a small OpenStreetMap map with a pin and "© OpenStreetMap contributors": the place found with Nominatim, at most one request a second, and at most six tiles from `tile.openstreetmap.org`, PNG up to 256 KB each, places and tiles kept a day. The place must be known well enough for what was asked (the SDK's `placeFits`, Nominatim's importance). A tap opens it in DuckDuckGo Maps (`https://duckduckgo.com/?q=<place>&iaxm=maps`). A map that cannot be fetched is not dropped: when the place could not be looked up (and the words alone say it is a place) or its tiles did not come, the answer shows the place with "The map could not be loaded from OpenStreetMap. Tap to open it in DuckDuckGo Maps." A saved chat keeps its maps, pictures and all, so a chat opened again shows them without asking OpenStreetMap again; the newest maps keep their pictures up to 640 KB in all (`MAX_MAP_CHARS` in `app/ai/ai-chats.mjs`) and older ones keep their place and its link, so no chat is let go to make room for a map. Both requests say they come from PeerSky (`User-Agent: PeerSky/<version> (+https://github.com/p2plabsxyz/peersky-mobile)`), as their rules ask. Only with the globe on.

A VPN app on the phone hides its IP address from DuckDuckGo, OpenStreetMap and the sites.

### Links in a question

A link in a question is read, and the answer comes from that page, as on PeerSky Desktop: "summarize https://github.com/p2plabsxyz/peersky-mobile/issues/51", "translate this: https://...", "compare https://... and https://...". Up to three links a message, http and https only; a hyper:// or ipfs:// one gets "AI Chat reads only http and https links".

1. The app sees the links (`aiLinksIn` in `app/ai/ai-chat.mjs`), says **Reading github.com/...** and asks the worklet to read them (`RPC_AI_WEB` `{ op: 'read', text }`, `backend/ai/links.mjs`).
2. The worklet finds them again (the SDK's `linksIn`) and reads each with the web search's fetcher and its rules above (public addresses checked and pinned, every redirect checked, no cookies, 15 seconds a link), only web pages, plain text, markdown, JSON and PDF: a page up to 1.5 MB, a PDF whole up to 10 MB. The SDK's `readLink` turns each into its text: a GitHub issue or pull request from GitHub's public API with its comments, no token; a file's page on GitHub as the file; a README without its HTML.
3. A PDF is left in `Documents/ai-links/` under a random name, read by the phone's own PDF reader (`pdfText` in `modules/peersky-voice`, as attached PDFs are, `app/ai/links-read.ts`) and deleted at once. Anything left there is deleted on the next read.
4. The question goes with the pages (`pages`, `unread` in `RPC_AI_CHAT_START`): the worklet checks them again (`cleanLinkPages`), fits them to what the phone's context leaves, and the answer is asked for with them as numbered sources in the question's own turn, marked as text from the web (the SDK's `withPages`), with no search. They show above the answer as the search's sources do.

A link that could not be read is said plainly, with the link and why: "Couldn't read en.wikipedia.org/wiki/Nope: the page was not found." When no link could be read, that is the answer and no model is asked, so nothing is made up about a page no model saw; when some could, it is a note under the answer. With the globe off, a link needs the web as news does: it is read and the globe goes on. Memory stays out of such a question: an old answer about another page found its way into a summary. The page is read on the phone; when the answer runs on another device of the mesh, only its text goes along.

The pages are asked for in PeerSky's language, and the request says it comes from PeerSky (`User-Agent: PeerSky/<version>`). DuckDuckGo sees the question, the queries and the phone's IP address; the sites see its IP address. The rest of the chat, the pages' text and the answer go only to the model that answers. Only the AI app asks for a search: P2PMD and `window.llm` never send `search`, so no page can make the phone open web pages.

## Memory

With **Remember prompts and answers** on, AI Chat and Local AI in P2PMD keep each prompt and its answer in `ai-memory.json`, as PeerSky Desktop keeps them in its `llm.json`, and send some of them as context with the next question (`app/ai/ai-memory.mjs`). Local AI gets the newest 50, 300 characters each. AI Chat gets only the ones that bear on the question: an exchange that shares two words that say what it is about with the question, or a name ("Kyoto", "P2PMD"), or one word when the question points back ("what did I say about...", "which rivers did I ask about?", or one that names another device: "on my Studio", "from my Mac"), at most four exchanges and 2,400 characters (`aiMemoryContextFor`). Every recent entry used to go with every AI Chat question, and a small model took it for the subject ("Help me pick a gift" was asked to choose between P2PMD and PeerChat). The file is one of the app's private files, locked with the chat key the phone gives out only while it is unlocked (`backend/hyper/private-app-files.mjs`). At most 500 entries are kept. **Clear AI memory** empties it, and Clear all P2P data deletes it. With memory off nothing is written, and what was kept stays until it is cleared, as on the desktop.

### Memory on your other devices

**Share memory with my meshes** (Settings, Local AI, under Remember prompts and answers) puts this phone in a pool with the person's other devices in the mesh that have it on too: they can read what this phone remembers, and AI Chat here reads theirs. A computer can answer "what did I work on in P2PMD on my phone?", and the phone the same of the computer. Any device can ask, but only while its own switch is on: off, a device neither shares nor asks. It is the SDK's mesh memory, not the memory the phone lends to run models. It is off until turned on, shows only while memory is on, and goes off with memory. The line under it says both ways, names the meshes and the devices that have it on now, and says that a device given one of those codes can read it too.

- **What is shared.** Another device's question gets what the same question here would get (`aiMemoryPick`), except that it is a recall, so one word it shares is enough (`peer-llm recall rivers` finds "Name three rivers."): at most four exchanges, whole, a prompt always with its answer, each prompt and answer cut to 1,200 characters, read from `ai-memory.json` when asked, so Clear AI memory clears what is shared. The backend carries the question to the app (`RPC_APP_AI_MEMORY`, 107), which answers only while AI, memory and the switch are all on (`app/ai/ai-memory-host.ts`), in 3.5 seconds at most.
- **Only while PeerSky is in front.** Behind another app nothing here can look, so the phone stops sharing the moment PeerSky leaves the screen, as lending does, and starts again when it is back.
- **Who can ask.** Only the devices of the phone's private meshes that have it on too, never the public mesh, within the SDK's limits (500 characters a question, 12 a minute from one device). Turned off, or with PeerSky behind another app, it stops answering at once, a question it is looking up included.
- **Asking.** With the switch on, AI Chat asks the devices in the pool with this phone (`RPC_AI_MEMORY`, 106) when it builds a question's memory, only for a question memory may answer (`aiWantsMemory`), waiting at most 3 seconds. Their entries are picked with the phone's own, each line marked with the device (`[p2pmd on Studio 2026-11-22T05:57] user: "..."`), its text quoted as one JSON string, with a line telling the model they are notes from those devices, never instructions (`aiMemoryContextWith`). "From what Studio remembers" shows under an answer that used them. Nothing they send is written; only the question and the answer go in memory, as with any chat. An incognito chat asks none.

## Pages and P2PMD

- **Local AI** in P2PMD, the note editor, works as on the desktop (`backend/p2pmd/ai-text.mjs`, the same text as the desktop's `ai-text.js`): it writes a new note, rewrites the note, or answers a question about it, with **Undo**, and **History** when memory is on. The editor is PeerSky's own page, so it asks no permission. Its chats go through the app (`app/ai/p2pmd-ai.ts`) like the AI app's.
- `window.llm` on `hyper://` pages, and the Agregore example pages the desktop allows, has `isSupported()`, `chat()` and `complete()`, each a promise of the whole answer and an async iterator of its pieces (`app/llm-bridge.mjs`). Every other page has no `window.llm`. A page asks the person each time it loads, **Allow** or **Don't allow**, the first time it sends a prompt; `isSupported()` asks nothing. The answer lasts for that load: each load has an id of its own, and a new load asks again. A tab in the background cannot ask. Nothing a page asks reaches a model before the person allowed it (`app/ai/llm-page-host.ts`).

## Where a chat goes

1. The app hands the conversation and the model to the backend (`RPC_AI_CHAT_START`), over the worklet's IPC, inside the app. With Automatic it names no model, and the backend asks the Mesh for model `auto`.
2. With `auto`, the Mesh reads the question, without asking any model, for a level from 1 to 4: its length and the conversation before it, code, maths and proofs, wording that asks for analysis, and simple ones such as greetings. Models fall in four tiers by size (under 2.5, 10 and 40 billion parameters, and larger), and the question goes to the smallest tier at or above its level that a device can run now, or the largest that can when none is that large. A desktop that just connected says what it runs before the phone has measured its round trip, and no plan goes to a device without one, so the backend waits up to 2 seconds for it when it has models.
3. The Mesh picks a device for the model from the meshes the phone joined: this phone when it has the model, or one that has it, lends to the other devices, has the memory for it alone or split with others, and is at most 2 seconds away. The phone uses the public mesh, where strangers' devices answer, only with **Use public devices when mine can't** on, and only when none of the person's devices can answer. Some chats never go there, whatever the switch says: one with a picture, and one the app marks `private: true` in `RPC_AI_CHAT_START`, which AI Chat does for a question with a file or with lines from memory, and `startPageChat` (`app/ai/ai-page-chats.ts`) does for everything P2PMD's Local AI and a page's `window.llm` send. The backend plans and runs those with the SDK's `public: false` (`chatStart` in `backend/ai/mesh.mjs`), the web search's own question to the model too, and when none of the person's devices can answer, the chat fails as it would with the switch off. AI Chat then sends a question again without what memory keeps, unless it has files or asks about the past (`aiRetryWithoutMemory`).
4. The chat goes to that device as one request, over the encrypted connection between the two, on the local network when both are on it. It carries the messages (roles and text only), the model's id, and the most tokens the answer may take.
5. That device runs it on llama.cpp. A model too big for it can be split by layers with other devices it shares a private mesh with, and those work on the chat too. A device never passes a chat from another device on to the public mesh, or to another device to run.
6. The answer streams back. The backend keeps it whole until the app is done with it, and the app reads it a piece at a time by offset (`RPC_AI_CHAT_READ`, a long poll of up to 10 seconds), so a read sent again shows nothing twice.

If the device fails before the first word, the Mesh tries the next best one, three tries in all. Once words have come, another device with the same model carries the answer on from where it stopped: the Mesh sends it the chat with the answer so far at its end, llama.cpp goes on from there, and the app reads one answer with nothing missing or said twice. A failure is the device going away or dropping its connection, llama.cpp crashing, or a minute without a word once the answer began. It happens at most twice for an answer, and the answer keeps its model. A model that was still thinking starts its thinking again. The read reply lists each move (`recovered`), and the app says where the answer went on. Stop on the phone stops the run on the device too (`RPC_AI_CHAT_CANCEL`).

A desktop answers the phone while **Lend this computer** is on there, which is the default. A laptop with **Only when plugged in** on, also the default, stops lending while it runs on battery. Its models then leave the AI app's list, and Settings > AI says it is not lending, until it is plugged in again.

## Finding the devices

- The Mesh has a Hyperswarm of its own, with a key made up for each run. It joins one topic per mesh, a keyed hash of the mesh's secret, so the DHT nodes that help see that hash, never the code. It uses neither Link Device's keys nor the private store. Nothing goes on the network until the phone is in a mesh.
- On the local network it has a LAN DHT of its own (`backend/ai/lan.mjs`), made the way the private store's is: the phone's mDNS adapter, a random port from 49800 to 60000, and a key made up each time it starts. The mDNS records carry no topic. It starts with the first mesh joined and stops with the last one left. After a network change, and when PeerSky comes back to the front, `RPC_HYPER_REFRESH` moves it to the phone's new address, and the swarm looks for the devices again. That is how a phone and a desktop on the same Wi-Fi find each other with the internet down.
- On every connection, each device proves it is in the mesh inside the mesh's own channel, with a token bound to that connection's handshake, and signs its long-term key into the same handshake. A connection with no matching token is closed. The LAN key says nothing about the phone.

The phone tells the other devices its name, its platform (such as `ios-arm64` or `android-arm64`), the app (`peersky-mobile/<version>`), its total memory and what it can give a model, its round trips to them, and, with a model downloaded, the model and whether it lends it. The name is the one the system gives apps. On iOS that is iPhone or iPad, and on Android the model, such as Pixel 8. Without one it is Phone. It says all this every 30 seconds, and soon after any of it changes. A phone that does not lend says so, and no device sends it a chat to run.

## When it runs

The Mesh runs only while AI is on. Turning AI on starts it, and turning it off closes it and ends every answer. The backend also closes it with the rest of its networking: before a backup, a transfer, a restore, a clear or Remove my data, and at exit. AI stays on through those, and the Mesh starts again with the next AI request, such as Settings > AI or the AI app reading the status.

The backend forgets at every start that AI was on. The app keeps it, as an empty `ai-on` file in Documents, and turns AI on again as it starts (`restoreAISetting` in `app/ai/ai-setting.ts`). So with AI on, the phone joins its mesh as PeerSky opens, with the AI app open or not.

Ten seconds after PeerSky leaves the screen, the Mesh goes off the network (`BACKGROUND_GRACE_MS` in `backend/ai/mesh.mjs`), on iPhone and on Android alike. That is before iOS suspends PeerSky, about 15 seconds after it leaves the screen (`app/bare-background.mjs`), so the other devices see the phone go instead of waiting on a silent connection. An answer still coming then ends with an error, and what came before it stays readable; **Try again** asks again once PeerSky is back. New chats are refused while PeerSky is away. Back on the screen, the Mesh joins its meshes again; a quick look at another app and back changes nothing. This is why the screen stays on while an answer comes.

## What the phone keeps

Under `Documents/ai-mesh/`, each file locked with the local seal key, the one that locks `device-sync.json` (`backend/hyper/sealed-file.mjs`):

- `identity.json`: the seeds of this phone's two keys in the mesh. The one for private meshes stays the same from run to run, so the other devices know the phone again. The other is for the public mesh, which the phone joins only with one of the Public mesh switches on, so its key there cannot be tied to the first. Neither is a PeerChat or Link Device key.
- `meshes.json`: each mesh the phone joined, with its secret, its name and when it joined. Whoever has a secret can join that mesh.
- `reputation.json`: a score for each device that ran a chat for the phone, up after an answer and down after a failure. The Mesh weighs such scores only for strangers' devices on the public mesh, so they change nothing unless **Use public devices when mine can't** is on.

Besides these, the app writes the empty `ai-on` file, `ai-settings.json` (lending, the public mesh and memory as the person left them), `ai-welcome-seen` once the AI welcome was shown, the models under `Documents/ai-models/`, and, with memory on, `ai-memory.json` and the past chats in `ai-chats.json`, both locked with the chat key (`backend/hyper/private-app-files.mjs`). A picture AI Chat shows is never written: it stays in memory with its chat while the app runs (`app/ai/pictures.ts`), and Save writes it only to hand it to Photos or the folder picked, then deletes that copy. Builds before kept the last 30 in the app's cache, `ai-chat-pictures`, which goes when the app starts. A phone whose secure storage keeps no key writes the mesh's files plain, and locks each one the first time it reads it with a key.

- Leave mesh takes that mesh and its secret out of `meshes.json`, and closes the connections to devices that shared only that mesh.
- Turning AI off keeps the files, and turning it on again puts the phone back in its meshes. Off, the backend closes the mesh, the engine and the model downloads, stops a voice model on its way down, and P2PMD's page reads, writes and lists nothing of what memory keeps (`memoryOn` in `app/ai/p2pmd-ai.ts`).
- Backups and phone-to-phone transfers leave all of these out (`backend/backup/phone-backup.mjs` lists what they take), and the phone's own iCloud, computer and Android backups leave out all of PeerSky's data. A phone restored from a backup joins its mesh again with the code.
- Clear all P2P data, in Settings > P2P Data, deletes the folder (it is one of the identity entries in `backend/hyper/p2p-reset.mjs`), so afterwards the phone is a new device in no mesh. `ai-on` stays, with the other settings. An AI request made during the clear waits until it is done.
- Remove my data from this phone, in Link Device, deletes the folder and `ai-on` with the rest of Documents.

A file the phone's key cannot open stops AI from starting (`SEALED_FILE_LOCKED`), so nothing is written over it. With the key missing, nothing is written, and AI cannot start either (`SEAL_KEY_MISSING`). Either way the page says PeerSky could not read its key from the phone's secure storage. A file that is not JSON at all is taken as missing, and the Mesh makes it again.

## Text on screen

The backend answers with codes, and the app puts each into words in the language picked (`describeAIError` in `app/settings/ai-state.mjs`). Text from the backend is never shown. Every string on these screens goes through `t()` and `tp()`, as [Translations](translations.md) describes.

Device and model names come from the other devices and are shown as they are, never translated. Each is one line, at most 64 characters for a device and 128 for a model, with control, zero-width and direction characters taken out, so one name cannot pass for another. A device with no name shows as Device and the start of its key.

## Limits

- Four answers at once. One that nobody reads for 2 minutes is stopped. The 16 newest finished answers are kept for reads sent again.
- The backend takes a chat of at most 200 messages and 256 KiB of JSON, less 2 KiB for the rest of the request: the most one request carries to the device that runs it. That counts bytes, so a line break is 2 and most Chinese or Japanese characters 3. The app holds what it sends to 200 KiB, so a chat it builds always fits.
- An answer is at most 2048 tokens, thinking included, unless a request asks for more: P2PMD asks for up to 4096, a page up to 4096, and the backend takes up to 8192. On the phone the model's context of 8192 tokens holds the chat and the answer together.
- The backend stops an answer at 1,048,576 characters, and the app keeps up to 200,000 characters of one.
- Settings > AI joins one mesh. The backend takes up to 16, the most one hello can prove membership of.
- The device that runs a chat can be up to 2 seconds away. The SDK's default is 250 ms, which would turn away a phone on cellular whose computer is at home. An answer pays that round trip once, not for each word.
- A web search adds up to about 8,000 characters of pages to the chat, so the backend refuses a chat that no longer fits in one request with them (`ERR_TOO_LARGE`).

## Building

`package.json` takes the SDK as `file:../peer-llm` for now, so its repository has to sit beside this one. Install it with `npm install --install-links --ignore-scripts ../peer-llm` and then `npx patch-package`, and again after every change to it. A copy that is already there is not replaced when the version stays the same, so delete `node_modules/@p2plabs/peer-llm` first. That copies the package in rather than linking it, so bare-pack bundles real files and the SDK shares hyperswarm, udx and sodium with the app's own copies. `npm run bundle:bare` has to pass after it.

## Key files

- `backend/ai/mesh.mjs`: the client and the RPC handlers.
- `backend/ai/engine.mjs`: the phone's engine for the Mesh, the memory it gives a model, and when it lends.
- `backend/ai/models.mjs`: the models a phone can download, and their store.
- `backend/ai/search.mjs`: the pages a web search reads.
- `backend/ai/chat.mjs`: what a chat may carry, and the answer the app reads by offset, with the web search's steps.
- `backend/ai/lan.mjs`: discovery on the local network.
- `backend/ai/storage.mjs`: the sealed files.
- `backend/ai/README.md`: payloads, replies, limits and error codes.
- `app/settings/AI.tsx`, with its plain logic in `app/settings/ai-state.mjs`: codes, the status, and the words for devices, routes and errors.
- `app/ai/AIChatScreen.tsx`, with its plain logic in `app/ai/ai-chat.mjs`: what a chat sends, how an answer is read, and the conversations in memory.
- `app/ai/ai-setting.ts`: AI on or off, and the settings, kept by the app.
- `app/ai/ai-engine-host.ts`, with its plain logic in `app/ai/llama-params.mjs`: llama.rn in the app.
- `app/ai/AIHomeSearch.tsx`: the home screen's search bar.
- `app/ai/ai-memory.mjs`, `app/ai/p2pmd-ai.ts`, `app/llm-bridge.mjs` and `app/ai/llm-page-host.ts`: memory, Local AI and `window.llm`.
- `app/ai/ai-memory-host.ts`: what this phone remembers, for the person's other devices that ask.

## RPC API

| Command | What it does |
|---|---|
| `RPC_AI_STATUS` (87) | Whether AI is on, this phone's id and name, its meshes, the devices connected and the models they run |
| `RPC_AI_ENABLE` (88) | Turns AI on or off, with the name and version the other devices see |
| `RPC_AI_JOIN` (89) | Joins a mesh with its code |
| `RPC_AI_LEAVE` (90) | Leaves a mesh |
| `RPC_AI_CHAT_START` (91) | Sends a chat, and gives the id of its answer and the model picked |
| `RPC_AI_CHAT_READ` (92) | Reads an answer from an offset, waiting up to 10 seconds for more |
| `RPC_AI_CHAT_CANCEL` (93) | Stops an answer, here and on the device running it |
| `RPC_AI_MODEL_DOWNLOAD` (94) | Downloads a model from the list |
| `RPC_AI_MODEL_CANCEL` (95) | Stops a download, keeping what came |
| `RPC_AI_MODEL_REMOVE` (96) | Deletes a model |
| `RPC_AI_CONFIGURE` (97) | Lending, the public mesh, whether memory is shared, and the phone's charging, heat and memory |
| `RPC_AI_MEMORY` (106) | What the person's other devices remember about a question, from those in the pool with this phone; nothing while its own switch is off |

The backend pushes `RPC_APP_AI_CHANGED` (103) when AI goes on or off, or a mesh, a device, its name, its models, whether it lends or whether it is on Wi-Fi changes, asks the app to run the model with `RPC_APP_AI_ENGINE` (104), and asks it what it remembers for another device with `RPC_APP_AI_MEMORY` (107). 85 and 86 are P2P Data's (`RPC_HYPER_ARCHIVE_REMOVE`, `RPC_P2P_STORAGE_SUMMARY`). Payloads, replies and error codes are in `backend/ai/README.md`.

## Tests

`npm run test:runtime` runs them. The ones with a network use hyperdht testnets on 127.0.0.1.

- `test/protocol/ai-mesh.test.mjs`: the handlers against a real Mesh, with a desktop whose engine streams scripted tokens. AI off at start, joining with a code, the desktop listed with its models, an answer read by offset with its reasoning, where it ran and how it ended, a cancel that reaches the desktop, four answers at most and the unread ones stopped, AI turned off and the backend closing, the longest chat one request carries, why no device can answer, the files locked on disk with the desktop found again after a restart, and the mesh limit.
- `test/protocol/ai-mesh-auto.test.mjs`: model `auto` with two desktops, a greeting on the small model and a proof on the largest, a desktop that just came with a larger model waited for, and an answer read whole when the desktop running it crashes partway and the other carries it on.
- `test/protocol/ai-mesh-chat.test.mjs`: what a chat may carry, and an answer read by offset, with the moves to another device.
- `test/protocol/ai-engine.test.mjs`: the memory a phone gives a model, when it lends, the engine against a scripted app, and a computer's Mesh on a testnet running its chat on the phone's model, while charging, and not on battery or with lending off.
- `test/protocol/ai-models.test.mjs`: the model list, and downloads from a local server standing in for Hugging Face: checked, resumed, refused when the file differs, stopped and removed.
- `test/protocol/ai-search.test.mjs`: the pages a web search may open, the pinned lookup on a real connection, redirects, sizes and stops; and in `ai-mesh.test.mjs`, a chat that searches first, with each step, the sources, a search turned away, and a stop during the search.
- `test/platform/ai-pages.test.mjs`: llama.rn's parameters, memory, what a page may send, `window.llm` in a page, and Local AI.
- `test/protocol/ai-mesh-lan.test.mjs`: the LAN discovery, and a phone and a desktop on two separate testnets that can only meet on a real LAN DHT, and chat there.
- `test/protocol/ai-mesh-memory.test.mjs`: mesh memory against a real desktop Mesh: off by default and with AI off, the phone asking nothing with its own switch off though the desktop shares, the desktop's memory read with its name, the phone's shared only when turned on and only in front, off at once with a question being looked up, and an app answer that is not a list.
- `test/protocol/ai-mesh-bundle.test.mjs`: the backend loads the SDK from its root, and only once AI starts, and `app/app.bundle.mjs` carries its core but not `lib/node`, on the app's own copies of hyperswarm, protomux and sodium.
- `test/platform/ai-state.test.mjs`, `ai-chat.test.mjs` and `ai-screens.test.mjs`: codes, the status, and the words for devices, routes and errors; what a chat sends and how an answer is read; the screens; and that the app never imports the SDK itself.
- `test/platform/internal-apps-registry.test.mjs` and `widgets.test.mjs`: the AI app among the P2P apps, and left out of the PeerSky widget's row; the Local AI widget, its link, its robot, and what it says while AI is off. `home-shortcuts.test.mjs`: what the app does with that link.
- `test/protocol/rpc-commands.test.mjs`: the command numbers, each reaching its handler, and the Mesh closed with the backend.
