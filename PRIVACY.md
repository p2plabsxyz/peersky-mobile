# PeerSky Mobile Privacy Policy

Last updated: December 2, 2026

PeerSky Mobile is a web and peer-to-peer browser. There are no accounts, no
analytics and no servers of ours, so there is nowhere for us to collect anything
even if we wanted to. Nobody at P2P Labs can see what you browse, who you talk
to, or that you use the app at all.

This policy explains what the app handles, where it goes, and the parts that are
not perfect.

## What We Do See

The App Store and Google Play show us how many times PeerSky was downloaded, and
crash reports from people who agreed on their phone to share them with app
developers. Apple and Google collect these under their own privacy policies, and
neither tells us who you are.

## The QR Scanner

QR codes are read on your phone, and nothing about a scan is sent anywhere.

## Data Stored on Your Device

PeerSky stores browser settings, open tabs, history, bookmarks, download records, cached filter lists, and peer-to-peer application data on your device. None of it is sent to us.

Incognito tabs keep no history, page cache or tab previews, and their cookies and site data are gone once the last incognito tab closes. `hyper://` content opened in one is still stored by the app's peer-to-peer node, like any other drive, until you clear P2P data.

You can remove browsing and peer-to-peer data from the Data Clearing and P2P Data sections in Settings, and each site's cookies from Cookies and site data in Data Clearing. Files saved through the system download manager may also need to be removed through the Downloads screen or your device's file manager.

## Websites, Searches, and Peer-to-Peer Services

Websites you visit can receive standard network information, including your IP address, and may collect data under their own privacy policies. Searches typed into the address bar go to the engine chosen in Settings, or to the one you pick for a single search, and that engine's policy applies rather than this one. While you type a search, what you have typed so far also goes to that engine, without cookies, so it can suggest searches. Incognito tabs never send it, and neither does anything that looks like an address. You can turn off Search suggestions in Settings.

Opening a `hyper://` address or using PeerChat connects your device directly to other devices, and those peers see your IP address the same way a website does. That is what lets it work without a server, and there is no onion routing to hide it. Finding peers happens over a distributed hash table and over your local Wi-Fi; the nodes that help see a hashed topic, never a room key and never the content.

PeerChat rooms and direct messages are encrypted with keys only the people in them hold. In those made on PeerSky Mobile 0.1.2 or later, the key changes every hour and each file has a key of its own, so somebody who gets hold of a room’s key later cannot read what was said before. Those made earlier keep one key for good, so anybody who has it can read that room, past messages included. Either way, somebody removed from a room still holds its key. Every message is signed by its sender, and a message can reach you through another device in the room, still encrypted and checked against that signature. What is encrypted is the content, not the fact that two devices are talking.

A photo you send in PeerChat from your library or camera goes as a fresh copy, without the location and camera details stored in the original. A file you send from Files goes as it is.

Your PeerChat name, bio and photo are seen by everyone in the rooms you join. A new PeerChat profile starts in P2P Republic, a public room anyone can join, so people you do not know will see them there, along with your IP address while you are both online. You can leave it from the chat list at any time.

When you send a link in PeerChat, your phone opens the page once to make a preview, so that website sees your IP address as it would on a visit. The people you send it to get the preview inside the message, and their phones do not open the page. You can turn off Link previews in PeerChat's settings.

A public Hyperdrive upload can be opened by anyone with its `hyper://` address. A private one is encrypted with your identity's key, and it also goes to your own devices that hold that key, such as the desktop you linked: they find each other directly and list each other's private files, and a desktop keeps a copy of your phone's, made while your phone is on Wi-Fi. Nobody else can open them.

## The AI Mesh

Settings, Local AI turns AI on and off. It is on unless you turn it off. On its own it sends nothing and downloads nothing: that starts when you make or join a mesh, look for or download a model, or ask a question. With it on, the phone can run a language model itself, and it can make an AI mesh, or join one made on another of your devices, a computer or a phone, with the code that device shows, to use the models your other devices run.

A model you download in Settings, Local AI comes from Hugging Face, the site where the model's makers publish it. Hugging Face sees your IP address and which file the phone asks for, as with any download, and, when you search for a model there, what you typed. The phone checks the file against a checksum, one PeerSky ships with for a recommended model, or the one Hugging Face gave for a model you found, before it uses it. Models stay on the phone until you remove them, and are left out of backups and transfers.

A chat in the AI app runs on this phone when it has the model, and then no other device runs it. Otherwise it goes, with the conversation before it, to the device in your mesh that runs the model you picked, or with Automatic the one the mesh picked for your question, and the answer comes back the same way. Your chat travels straight between the two devices, encrypted, and never through us or an AI company, and that device reads it in order to answer. When the two cannot reach each other directly, as on some mobile networks, it goes through a computer of yours in the same mesh that reaches both. That computer passes it along still encrypted and cannot read it, though it can tell when the two talk and how much. The phone never does this for other devices, and a model split between devices never runs this way. If the device answering stops partway through an answer, your chat and the answer so far go to another device in your mesh with the same model, which finishes it. A model too big for one computer can be split between it and other devices it shares a private mesh with, and each of them runs part of the model on your chat. Your chats go to the public mesh, where strangers' devices answer, only if you turn on Use public devices when mine can't in Settings, Local AI, and then only when none of your own devices can answer. A chat with a file or picture, one that uses something AI memory kept, a note you work on with Local AI in P2PMD, and what a page asks the AI never go to a stranger's device: they run on your own devices or not at all. You can set any device, yours or a stranger's, to Prefer or Never use in Settings, Local AI; that choice stays on this phone and is never sent.

While Lend this phone is on, which it is unless you turn it off, the phone also runs chats for the other devices in your mesh with the model it has: they send it their chat and read its answer. It does this only while PeerSky is open on the screen, on battery too unless you turn on Only while charging, which keeps it to while the phone charges. It stops when the phone gets hot or is in Low Power Mode. It runs strangers' chats only if you turn on Run requests for others.

With Search the web on in AI Chat, which it is to start with, the model first says whether the web would help; a greeting or a thanks never leaves the phone. When it would, your question and a few short search queries the model writes from it go to DuckDuckGo, and the phone opens some of the pages it finds, so DuckDuckGo sees your question, the queries and your IP address, and those websites see your IP address, as on a visit. With Search the web off, a question that clearly needs the web, such as today's news, the weather or where a place is, turns it on, where you can see it, and it stays on until you turn it off. The phone also asks DuckDuckGo's icon service for each source's site icon, so it sees which sites the answer cites. A question about a place, such as where something is, also sends that place's name to OpenStreetMap's Nominatim to find it, and asks OpenStreetMap for the map pictures around it, so they see the place and your IP address. A chat you saved keeps its map with it on the phone, so opening that chat again asks OpenStreetMap for nothing. A VPN app on the phone hides your IP address from DuckDuckGo, OpenStreetMap and the sites. No cookies are sent or kept, and the phone opens only public web pages, never ones on your own network. The rest of the chat, the text of the pages and the answer go only to the model that answers.

Voice mode in AI Chat uses the microphone only while its screen is open and PeerSky is on the screen; it lets the microphone go when you end it or leave the app. What you say is turned into text on the phone, by a speech to text model, and answers are read aloud on the phone, by a voice. Neither the sound nor the text of what you say leaves the phone except as your question, which goes like a typed one. The speech to text model and the voice are downloaded from Hugging Face when you ask for them in Settings, Local AI, under Voice, and checked against checksums PeerSky ships with; the part that hears when you talk comes with the app.

A file you attach in AI Chat, a picture or the text of a text file, code or PDF, is read on the phone and goes only with your question, to the model that answers it. A question with files is never searched on the web. A picture goes only to a model on your own devices that reads pictures. When you ask AI Chat for a picture, your words go to one of your own computers that makes pictures, never to a stranger's, and the picture comes back to the phone, which checks it with its own picture check before showing it, as PeerChat does. A picture the check finds explicit or violent is not shown.

With Search the web off, nothing goes to DuckDuckGo unless a question clearly needs the web, such as today's weather or the news. Then the search runs as above and Search the web turns on, where you can see it and turn it off again. Greetings, writing, translation, math and code never turn it on.

With Remember prompts and answers on in Settings, Local AI, the phone keeps your prompts and answers from AI Chat and from Local AI in P2PMD, and gives the model, with your next question, the ones that bear on it (Local AI in P2PMD gets the newest), as context. AI Chat keeps your chats too, to open again from its list of past chats, and P2PMD notes which notes AI wrote from memory, to offer an update when memory has something newer about one; that check happens on the phone, with no model. They are kept on the phone, locked with a key the phone gives out only while it is unlocked, and left out of backups and transfers. Memory is on to start with; turn it off and nothing more is kept. Deleting a chat deletes what memory kept of it, and Clear AI memory in Settings, Local AI deletes all of it. An incognito chat in AI Chat is never kept and reads no memory.

Share memory with my meshes, under Remember prompts and answers, is off until you turn it on. It works both ways. With it on, while PeerSky is open, the devices in your meshes that have it on too can ask this phone what it remembers about a question, and get the few past prompts and answers that bear on it, and AI Chat, its agents and Local AI in P2PMD here send your question to them, so they can look, and use what they send for the answer, saying which device it came from. Settings says which meshes and devices. Anyone you give one of those meshes' codes can join and ask too; a stranger on the public mesh never can. Turned off, or with PeerSky in the background, this phone shares nothing and asks no one, at once. What the other devices send is not kept; your question and the answer are kept as any chat is. An incognito chat asks none of them.

An agent in AI Chat is a helper you make: it keeps your instructions and can search the web, read pages, read and write your P2PMD notes, read files you picked for it and open tabs. It runs only on your own devices, never on the public mesh, whatever Use public devices when mine can't says: the model that runs it, on this phone or another of your devices, reads the chat with what the agent read. Its tools run on this phone. A web search or a page it reads goes out as described above for Search the web. Before it writes a note or opens a tab, the phone shows you the exact change and does nothing unless you tap Allow. Agents, their chats, what they remember and the files you gave them are kept on the phone, locked like your chats, and left out of backups and transfers. An invite you share for an agent carries its name, picture, instructions, what it may do, starters and answer style, and never its memory, notes, files or chats. Forget clears what an agent remembers, Delete agent deletes it with its chats, and Clear AI memory clears every agent's memory and chats. With "Use what PeerSky remembers about me" on (off for an agent added from an invite), an agent also gets what bears on each message from your AI memory on this phone and, with Share memory with my meshes on, from your other devices, and its chats are kept in your AI memory as AI Chat's are. A web search with words it has only from that memory asks you first.

A hyper:// page can ask to use the AI through window.llm. The phone asks you each time the page loads, Allow or Don't allow, and nothing the page asks reaches a model before you allow it. What you allow goes like a chat from the AI app, until the page loads again. Local AI in P2PMD sends your prompt and the note's text the same way.

Anyone who has a mesh's code can join it, and their devices can then be the ones that read and answer this phone's chats, or send it theirs. They also see this phone's model name, such as iPhone or Pixel 8, whether it runs iOS or Android, its PeerSky version, how much memory it has, the models it has and whether it lends them, how fast it reaches the other devices, and its IP address. Share the code only with your own devices. The phone shows a mesh's code only when you open Add a device under that mesh in Settings, Local AI, as text and a QR code: Copy code puts it on the clipboard, and Share gives it to the app you pick, and to nothing else. In the mesh the phone uses a key of its own, not the keys of your PeerChat profile or of Link Device. The nodes that help devices find each other see a hashed topic, never the code.

With AI on, the phone joins its mesh when PeerSky opens and stays in it while PeerSky is on the screen, not only while the AI app is open; ten seconds after PeerSky leaves the screen it leaves the network until PeerSky is back. A chat in AI Chat is kept on the phone only while Remember prompts and answers is on, as above. The phone stores its key in the mesh, the codes of the meshes it made or joined and how their devices answered, locked with a key kept in the phone's secure storage, and none of it goes into backups or transfers. Leave mesh in Settings, Local AI removes that mesh's code from the phone, and Clear all P2P data in Settings, P2P Data, or Remove my data from this phone in Link Device, deletes it all, with what memory and AI Chat kept.

## Backups and Moving to Another Device

Link Device in Settings can move your data to another device or save it as a backup file. Both hold everything PeerSky keeps: tabs, bookmarks, history, settings, chats, notes, files, and the keys that make your chats and drives yours.

A move goes straight from one device to the other, the same way PeerChat does, and is encrypted so that only the receiving device can open it. Both screens show the same six characters to compare before anything is replaced. A backup file is encrypted with a passphrase you choose. It goes wherever you send it, and anyone who has both the file and the passphrase can open it, so keep the passphrase to yourself. Nobody, including us, can recover a forgotten one.

PeerSky keeps its data out of your phone's own backups: iCloud and computer backups on iPhone and iPad, and Google backups and phone-to-phone copies on Android. They would carry your keys onto another phone without asking, and that phone would then write to the same chats as this one. Use Link Device instead.

## Device Permissions

PeerSky may request camera, microphone, location, local-network, and file access when needed for a feature or when a website requests access. Each is asked for when it is first needed, and the app works without any of them. You can deny or revoke these permissions in your device settings, and where a refusal cannot be reversed from inside the app, PeerSky offers to open those settings for you.

## Downloads and External Services

PeerSky downloads EasyList and EasyPrivacy filter data to provide ad and tracker blocking. When you open an external app or service from PeerSky, that service handles data according to its own policy.

## Reports

Reporting someone in PeerChat opens an email to us, which you can read before you send it. It holds their name and short peer ID, the room's name and a hash of its key (never the key itself), and the message you reported, if you reported one. We use it only to act on the report, and we read every one. Nothing is sent unless you send that email. The email does not let us into your chats, and we cannot delete anything. We can remove someone only from P2P Republic, the public room we run. In any other group, only whoever made it can.

Reporting an AI answer, with Report under it, opens an email to us the same way. It holds your question, the answer, the model, PeerSky's version and what kind of device made the answer: this phone, one of your own devices, or a stranger's device on the public mesh. It never holds a device's name or key. Report beside what Local AI wrote in P2PMD opens the same email with your prompt, what it wrote and PeerSky's version. Nothing is sent unless you send that email.

If you sent us a report, ask at contact@p2plabs.xyz and we delete it, unless the law requires us to keep it.

## Deleting Your Data

There is no account on a server to delete. In PeerChat, Settings, Delete PeerChat profile removes your name, bio, photo, chats and keys from this device. Settings, P2P Data, Clear all P2P data removes everything peer-to-peer, including this device's identity and its links to your other devices, and uninstalling PeerSky removes the rest. Messages you already sent stay on the devices of the people you sent them to, and we have no way to reach them.

## Children

PeerSky provides unrestricted browser access and is not directed to children, and we collect nothing from anyone.

The peer-to-peer web has no moderator. In PeerChat groups, pictures are screened on the phone before they are sent, text is filtered for abuse and slurs, and adult domains are blocked in links. Each group's creator chooses which of these checks it keeps, and P2P Republic, the room everyone joins first, keeps every one of them on. In every chat, pictures that look explicit, violent or graphic arrive hidden behind a warning. These checks run on the phone, and nothing about them is sent to us. None of that replaces judgement about who you share a room key with.

We do not tolerate child sexual abuse or exploitation in any form. Report it from inside PeerChat or to contact@p2plabs.xyz, and we report what we learn to the authorities, including the National Center for Missing and Exploited Children. Our rules are in the [Terms of Use](TERMS.md).

## Changes

This policy may be updated as PeerSky changes. The latest version is published in this repository.

## Contact

For privacy questions or content-removal requests, email contact@p2plabs.xyz. Copyright notices go to the same address; what to include is in the [Terms of Use](TERMS.md#copyright). To report harmful public content, [open a Report harmful content issue](https://github.com/p2plabsxyz/peersky-mobile/issues/new?template=content-report.yml).
