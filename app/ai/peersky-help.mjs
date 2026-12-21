// AI Chat answers questions about PeerSky from PeerSky's own help, with the
// steps for this phone and the names of the buttons as they are on screen,
// never from a web search, which finds other projects by the same names
// ("PeerChat" is a name others use too). As PeerSky Desktop does with its
// own help (src/llm/help.js there). The help is below, split by heading;
// the few parts that best match a question go to the model with it, in
// the system message, and only for a question about PeerSky. It is for the
// model, in English: the model answers in the person's language.

// The help: short steps, true to the app, in the person's words ("group"
// and "room" both). A part's app is the one its heading names.
export const PEERSKY_HELP = `# PeerSky help

## PeerChat: what it is

PeerChat is PeerSky's chat. Open it with the PeerChat icon on the home screen. Rooms are group chats, and a direct message is a chat with one person. Messages go straight between the people in a room, encrypted, with no server and no account, and keep working on the same Wi-Fi with the internet down. The same rooms work in PeerSky on computers.

## PeerChat: first start

1. Tap the PeerChat icon on the home screen.
2. Read the rules and tap "I understand".
3. On "Set up your profile", type a "Name" and, if you like, a "Bio", then tap "Continue".
4. You join the public room Peer-to-Peer Republic. You can leave it from the chat list.

## PeerChat: make a room (a group chat)

1. In PeerChat, tap "Create group".
2. Type a "Group name". "Add group image", "Group description (optional)" and a link are optional.
3. "Room moderation" has the "Abuse filter", "Profanity & slurs" and a "Spam limit". They are on to start with, and you can change them.
4. Tap "Create". To invite people, open the room and tap the share button at the top right ("Share room").

## PeerChat: invite people to a room

1. To invite people, open the room and tap the share button at the top right ("Share room"), then send the invite link with any app.
2. Or press and hold the room in "Recent chats" and tap "Copy invite link" or "Copy room key".

Anyone with the link or key can join, so send it only to people you want there.

## PeerChat: join a room

1. Tap an invite link someone sent you: PeerChat asks "Join this chat?", tap "Join".
2. Or in PeerChat tap "Join group", paste the link or key into "Room key or invite link" or tap "Scan invite or room QR", then tap "Join".

## PeerChat: message one person (a direct message)

1. Tap the person's name on one of their messages, or in "Room info". Their profile opens.
2. Tap "Message", then "Send request". The chat starts when they accept.
3. Or tap the magnifier at the top ("Find people"), search by name, and tap "Message", or tap "Scan a code" to scan their personal QR code.

Requests sent to you show as "Requests", with "Accept", "Decline" and "Block".

## PeerChat: leave a room

1. Press and hold the chat in "Recent chats".
2. Tap "Leave chat", then "Leave chat" again. Its history goes from this phone.

## PeerChat: block or report someone

1. Press and hold one of their messages and tap "Block" or "Report", or use "Block" and "Report" on their profile.
2. "Report" opens your email app with a report for the PeerSky team.
3. To unblock: the gear button ("PeerChat settings"), "Blocked people", "Unblock".

## PeerChat: edit a room

Only the person who made a room can edit it.

1. Tap the room's name at the top to open "Room info", then "Edit room".
2. Change the picture, "Room name", "Description (optional)", link or moderation, and tap "Save".

## PeerChat: send a file or a picture

Tap the paperclip ("Attach file") left of the message box, then "Photo library", "Take a photo" or "Choose files". Pictures and videos are checked on the phone first, and explicit, violent or graphic ones are not sent.

## P2PMD: what it is

P2PMD is a Markdown editor for notes you write together with other people, live, peer to peer. Open it with the P2PMD icon on the home screen.

## P2PMD: make a note

1. Tap the P2PMD icon. The first time, choose a name and tap "Get Started".
2. Tap "Create Note", choose "Private" or "Public", and tap "Create note".

## P2PMD: write a note together

1. In the note, tap the share button ("Share note"), then "Share invite", and send it.
2. The other person opens P2PMD, pastes the hs:// key into "Join existing note" (or taps "Scan QR"), and taps "Join Note".

Earlier notes are under "Recent notes".

## P2PMD: export and publish

- In a note, the share button ("Share note") has "Export PDF", and "Export slides" for a slide deck.
- "Publish" makes a link: choose "Private" or "Public" under "Who can open it?", then "Share" or "Copy link".

## P2PMD: Local AI

In the note's toolbar, tap the robot button ("Local AI"), describe a new note, a change to this one or a question about it, and tap "Generate". "Insert into note" puts the answer in the note. It runs on your own devices and shows only while AI is on.

## Hyperdrive: share files or a folder

1. Tap the Hyperdrive icon on the home screen, then under "Upload a file" tap "Choose file".
2. Choose "Files" or "Folder".
3. Choose who can open it: "Public", "Private" (your linked devices only) or "This device only".
4. Pick the files. The "Uploaded" sheet shows the hyper:// link, with "Share" and "Copy link".

To open a link someone sent: paste it under "Hyper address" or tap "Scan QR", then "Fetch".

## PeerTunes: add and play music

PeerTunes is a music player for your own songs, with a wheel: circle it to scroll, press the center to pick, the top goes back, the bottom plays and pauses.

1. Tap the PeerTunes icon, then "Add Music", then "Upload Files…", "Upload Folder…" or "Open URL…" (a hyper:// or https:// link).
2. "Music" lists your songs. "Shuffle Songs" is in the main menu.
3. To share: "Add Music", "Share Library…", or "Share This Playlist…" in a playlist, then "Copy".

## AI Chat: get a model

1. Tap the menu button (three dots) at the bottom, then "Settings", then "Local AI".
2. Check that "Use AI" is on. It is unless you turned it off.
3. Under "Models on this phone", tap "Download" next to a recommended model, or use "Search Hugging Face".
4. Open AI Chat with the robot on the home screen or the "Search or chat with local AI" box.

A model on another of your devices, a computer or a phone, works here too: put them in one AI mesh (see below).

## AI Chat: web search, voice, incognito and files

- The globe by the message box turns web search on or off. With it off, a question that needs the web, like news, weather or a link, turns it on.
- A link in a message is read and the answer comes from that page.
- The soundwave button ("Talk with AI Chat") talks out loud. The first time, it downloads a voice.
- The ghost button ("Incognito chat") at the top of a new chat starts a chat that is not kept.
- The paperclip ("Attach") adds photos or files: text, code, PDFs and pictures.
- The clock at the top left ("Past chats") shows earlier chats.

## AI Chat: make an agent

An agent is a helper you make for a job you come back to. It keeps its instructions, reads what you give it, and can search the web, read pages, read and write your P2PMD notes and open tabs.

1. In AI Chat, tap the clock at the top left ("Past chats"). The list has "Agents".
2. Tap "New agent".
3. Type a "Name" and its "Instructions": what it is for, how it should answer, what it should never do.
4. Under "What it may do", turn on what it needs: "Search the web", "Read web pages", "Read your notes", "Write your notes", "Open tabs".
5. Tap "Save". A chat with it opens.

In the list, tap an agent to show or hide its chats; nothing else changes. "New chat", first under it, starts a new chat with it. While it works, a chat goes on when you open another chat, agent or tab, and the list shows a dot by it. What you typed in each chat's message box stays there.

"What it knows" adds notes, files, links or a drive it can read. "Model" picks "Auto", a model by name, or "Only this device". "Starters" are example first messages. PeerSky comes with two agents, "Researcher" and "Notes helper", which you can change or delete. "Make an agent from this chat" in the same list fills the editor from the chat that is open.

## AI Chat: an agent asks before it changes anything

Before an agent writes a note or opens a tab, or searches the web with words it has only from what PeerSky remembers about you, AI Chat shows the exact change: the note's name, whether it is new, added to or replaced, and all of the text, or the whole address or search. Tap "Allow" or "Don't allow". Nothing is written until you tap "Allow". Going to another chat does not answer it: the ask waits, and that chat says "Waiting for you" in the list. With "Don't ask for notes it made" on, it adds to a note it made itself without asking. Anything else always asks. Agents run on your own devices and never use the public mesh.

## AI Chat: edit, share or delete an agent

1. In AI Chat, tap the clock ("Past chats") and find the agent under "Agents".
2. Tap the sliders button beside it, or tap its name at the top of a chat with it. The editor opens.
3. Change what you like and tap "Save".
4. "Share" gives an invite to copy or send. It carries the name, picture, instructions, what it may do, starters and answer style, never memory, notes, files or chats.
5. "Use what PeerSky remembers about me" under "Memory" lets it use what you said in other chats and on your other devices, and keeps what you tell it there too. It is on for agents you make, off for one added from an invite until you turn it on.
6. "Forget" under "Memory" clears what it remembers. "Delete agent" deletes it with its chats and what it remembers.

To add an agent someone sent you: "Add from an invite" in the same list, paste the invite, read what it will be able to do, then "Add agent". Every change it makes will ask you first.

## AI mesh: connect your devices

The AI mesh lets this phone use the models on your other devices, computers and phones, connected directly and encrypted. When this phone can't reach a computer directly, as on some mobile networks, another computer of yours that reaches both passes the chat along, still encrypted, and can't read it. Only computers do this, not this phone, and a model split across devices runs only over direct connections. On the same Wi-Fi it works with no internet, once the models are on your devices, and over the internet your devices find each other anywhere in the world. Web search needs the internet. Any of your devices can make a mesh, a phone or a computer, and the others join it. Phones alone make a mesh too, and run their small models for each other, while they reach each other directly, as on the same Wi-Fi.

1. On one device, make the mesh. On a phone: Settings, "Local AI", with "Use AI" on, type a name under "Create a mesh" and tap "Create". On a computer: PeerSky's Settings, "AI / LLMs", "Create a mesh".
2. It shows "Add a device" with a QR code, "Copy code" and "Share". For a mesh you are in, tap "Add a device" under it to see them again. Anyone with the code can join, so share it only with your own devices.
3. On each other phone: Settings, "Local AI", with "Use AI" on, "Join your mesh", and tap "Scan code", or "Paste code" and then "Join". On a computer: "Join a mesh" in Settings, "AI / LLMs", and paste the code.
4. The mesh's devices show under its name, with "Add a device", "Rename" and "Leave mesh".

"Lend this phone" and "Only while charging" decide whether your other devices can use this phone's model. "Public mesh" is off unless you turn it on.

## Link Device: link a computer or another phone

1. Tap the menu button (three dots), "Settings", "Link Device", "Sync with another device".
2. To send this phone's things: tap "Send from here" and scan the other device's code ("Scan code" or "Paste code"), then "Send".
3. To receive: tap "Receive here", let the other device scan the QR code, and tap "It matches".

Phone to computer moves your open pages, bookmarks, PeerChat rooms and name, recent notes and your private files. Phone to phone moves everything and replaces what is on the receiving phone.

"Save a backup file" and "Restore from a backup file" are on the same page.

## Burn tabs and clearing data

Burn closes every tab and deletes your browsing and search history and cached website files. Bookmarks, downloads, chats, notes and files stay.

1. Tap the fire button in the middle of the bar at the bottom (it is in the tab list too).
2. Tap "Burn".

More in Settings: "Data Clearing" clears cached website data and cookies, "P2P Data", "Clear all P2P data" deletes this phone's P2P data and its PeerChat profile but keeps AI chats and AI models, and "Link Device", "Remove my data from this phone" deletes everything, AI chats and AI models too.

## Settings: change the search engine, theme or language

Tap the menu button (three dots) at the bottom, then "Settings".
- Search engine: "General", "Search engine".
- Language: "General", "Language".
- Theme: "Appearance", "Theme" ("System default", "Light" or "Dark"). "Address bar" puts it at the top or bottom.
- Default browser: "General", "Default browser", "Choose". On an iPhone or iPad that opens the Settings app: tap "Apps", "Default Apps", "Browser App", then "PeerSky".

## Ads and trackers

"Settings", "Privacy", "Block ads and trackers" is on unless you turn it off. "Block YouTube ads" is there too.

## AI memory

AI Chat and P2PMD remember your prompts and answers on this phone while "Remember prompts and answers" is on, in Settings, "Local AI", "Memory". "Clear AI memory" deletes it.

## Tabs, bookmarks and history

- New tab: the menu button (three dots), "New Tab", or "New Incognito Tab".
- Close tabs: tap the tab count at the bottom, then swipe a tab away or tap its X. "⋯" has "Close all tabs".
- Bookmarks: the menu, "Add Bookmark"; open them with "Bookmarks".
- History: the menu, "History", where the trash button clears it.`

// What comes before the help's parts.
export const AI_HELP_INTRO = "Below are parts of PeerSky's own help that match the question. " +
  'Answer from them, with the steps and the names of the buttons and screens they give. ' +
  "If they do not cover what was asked, say that PeerSky's help does not cover it and offer to search the web, instead of guessing. " +
  'Never answer with other apps or projects that have the same name.'

// At most this many parts, and this many bytes of them, go with a question:
// about 1,500 tokens, a fifth of the phone model's 8,192.
const MAX_PICKS = 4
const MAX_APP_PICKS = 4
const MAX_HELP_BYTES = 6000
const MAX_QUESTION_CHARS = 2000
const MAX_QUESTION_TERMS = 48
// When a question is about PeerSky, as PeerSky Desktop decides it: one that
// names an app needs a part that scores SCORE_NAMED; one that names none a
// part that scores SCORE_UNNAMED, matches two of its words and most of what
// it says (COVERAGE). A follow-up to a question that named an app needs
// SCORE_FOLLOW_UP, less than the desktop's 4: the phone's help alone is a
// smaller index, so a word in it weighs less.
const SCORE_NAMED = 4
const SCORE_UNNAMED = 6
const SCORE_FOLLOW_UP = 3
const COVERAGE = 0.6
const RELATIVE_CUTOFF = 0.5
// An app's own steps are cut closer: a small model mixed the steps of the
// parts that came along.
const STEPS_CUTOFF = 0.7
const APP_BOOST = 1.5
const HEADING_WEIGHT = 3
const K1 = 1.2
const B = 0.75

// Endings off, so "slides", "sliding" and "slide" meet as "slid".
export function stem (word) {
  let w = word
  if (w.length <= 3 || /\d/.test(w)) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3)
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2)
  else if (/(?:sh|ch|x|z|ss)es$/.test(w)) w = w.slice(0, -2)
  else if (w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1)
  if (/([^aeiouls])\1$/.test(w)) w = w.slice(0, -1)
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1)
  return w
}

// Names that make a question about PeerSky. APPS are the ones a part of the
// help is about, named in its heading.
const APPS = new Set(['p2pmd', 'peerchat', 'peertunes', 'hyperdrive', 'aimesh', 'aichat', 'linkdevice', 'burntabs'].map(stem))
const NAMES = new Set([...APPS, ...['peersky', 'hyper', 'ipfs', 'p2p'].map(stem)])

// Two words for one name, written apart or together.
const ALIASES = [
  [/\bp2p[\s-]*markdown\b/g, 'p2pmd'],
  [/\bpeer[\s-]+chat\b/g, 'peerchat'],
  // PeerSky's peer-to-peer chat is PeerChat.
  [/\bp2p[\s-]+chats?\b/g, 'peerchat'],
  [/\bpeer[\s-]+tunes\b/g, 'peertunes'],
  [/\bhyper[\s-]+drives?\b/g, 'hyperdrive'],
  [/\bai[\s-]*mesh\b/g, 'aimesh'],
  [/\bai[\s-]*chat\b/g, 'aichat'],
  [/\bpeer[\s-]to[\s-]peer\b/g, 'p2p'],
  [/\bback(?:ing|ed|s)?[\s-]+up\b/g, 'backup'],
  [/\b(?:no|without(?: an?)?)[\s-]+(?:internet|connection|network)\b/g, 'offline'],
  [/\blink(?:ing|ed|s)?[\s-]+(?:a |an |my |your |the |another |new )?(?:device|phone|computer|desktop|laptop)s?\b/g, 'linkdevice'],
  // Burn, the button that closes every tab and clears history: "burn my
  // tabs", not a burn on a hand.
  [/\bburn(?:s|ed|ing)?\s+(?:(?:my|the|all|every|your)\s+)?(?:tabs?|history|data|everything|cache)\b|\b(?:burn|fire)\s+button\b/g, 'burntabs']
]

const STOP = new Set(('a about above after again all also am an and any are as at be because been before being below ' +
  'between both but by can could did do does doing done down during each few for from further had has have having he ' +
  'her here hers him his how i if in into is it its itself just let lets me more most my myself no nor not now of off on ' +
  'once only or other our ours out over own please same she should so some such tell than that the their them then there ' +
  'these they this those through to too under until up very was we were what whats when where which while who whom why ' +
  'will with would you your yours yourself thing things something anything way ways want need know like get got use used ' +
  'using explain show give help really maybe http https www com org html md ' +
  'hi hello hey thanks thank thx ok okay yes yeah cool great nice bye').split(' '))

// The words for the asks people make most, in the languages PeerSky
// speaks, as the English word the help uses: "¿Cómo creo un grupo en
// PeerChat?" finds the steps for making a room. A word in a script written
// with spaces must be a whole word; one in Chinese, Japanese, Thai or Hindi
// is found inside the text.
const ASK_WORDS = Object.freeze({
  group: ['grupo', 'groupe', 'gruppe', 'gruppo', 'groep', 'grupa', 'grup', 'kelompok', 'группа', 'группу', 'група', 'групу', 'グループ', '群组', '群組', '그룹', 'समूह', 'ग्रुप', 'गट', 'مجموعة', 'گروه', 'گروپ', 'nhóm', 'กลุ่ม', 'sala', 'salle', 'raum', 'stanza', 'kamer', 'pokój', 'комнату', 'комната', 'кімнату', 'ルーム', '房间', '房間', '방을'],
  create: ['crear', 'creo', 'criar', 'crio', 'créer', 'crée', 'erstellen', 'erstelle', 'creare', 'maken', 'aanmaken', 'utworzyć', 'stworzyć', 'создать', 'создаю', 'створити', '作る', '作成', '创建', '建立', '만들', 'बनाएं', 'बनाऊं', 'बनाते', 'बनाना', 'तयार', 'إنشاء', 'أنشئ', 'ساخت', 'بسازم', 'بنائیں', 'tạo', 'oluştur', 'buat', 'membuat', 'สร้าง'],
  invite: ['invitar', 'convidar', 'inviter', 'einladen', 'invitare', 'uitnodigen', 'zaprosić', 'пригласить', 'запросити', '招待', '邀请', '邀請', '초대', 'आमंत्रित', 'बुलाएं', 'دعوة', 'دعوت', 'mời', 'davet', 'undang', 'เชิญ'],
  join: ['unirse', 'unirme', 'entrar', 'rejoindre', 'beitreten', 'unirsi', 'deelnemen', 'dołączyć', 'присоединиться', 'приєднатися', '参加', '加入', '참여', '참가', 'जुड़ें', 'शामिल', 'انضمام', 'پیوستن', 'tham gia', 'katıl', 'gabung', 'เข้าร่วม'],
  leave: ['salir', 'sair', 'quitter', 'verlassen', 'uscire', 'verlaten', 'opuścić', 'покинуть', 'выйти', 'вийти', '退出', '离开', '나가', 'छोड़', 'مغادرة', 'ترک', 'rời', 'ayrıl', 'keluar', 'ออกจาก'],
  share: ['compartir', 'compartilhar', 'partager', 'teilen', 'condividere', 'delen', 'udostępnić', 'поделиться', 'поділитися', '共有', '分享', '공유', 'शेयर', 'साझा', 'مشاركة', 'اشتراک', 'chia sẻ', 'paylaş', 'bagikan', 'แชร์'],
  message: ['mensaje', 'mensagem', 'nachricht', 'messaggio', 'bericht', 'wiadomość', 'сообщение', 'повідомлення', 'メッセージ', '消息', '私信', '메시지', 'संदेश', 'رسالة', 'پیام', 'tin nhắn', 'mesaj', 'pesan', 'ข้อความ'],
  block: ['bloquear', 'bloquer', 'blockieren', 'bloccare', 'blokkeren', 'zablokować', 'заблокировать', 'заблокувати', 'ブロック', '屏蔽', '拉黑', '차단', 'ब्लॉक', 'حظر', 'مسدود', 'chặn', 'engelle', 'blokir', 'บล็อก'],
  note: ['nota', 'notiz', 'notitie', 'notatka', 'заметка', 'заметку', 'нотатку', 'ノート', 'メモ', '笔记', '筆記', '노트', '메모', 'नोट', 'ملاحظة', 'یادداشت', 'ghi chú', 'catatan', 'โน้ต'],
  model: ['modelo', 'modèle', 'modell', 'modello', 'модель', 'モデル', '模型', '모델', 'मॉडल', 'نموذج', 'مدل', 'mô hình'],
  download: ['descargar', 'baixar', 'télécharger', 'herunterladen', 'scaricare', 'downloaden', 'pobrać', 'скачать', 'завантажити', 'ダウンロード', '下载', '下載', '다운로드', 'डाउनलोड', 'تنزيل', 'دانلود', 'tải', 'indir', 'unduh', 'ดาวน์โหลด'],
  file: ['archivo', 'arquivo', 'fichier', 'datei', 'bestand', 'plik', 'файл', 'ファイル', '文件', '檔案', '파일', 'फ़ाइल', 'फाइल', 'ملف', 'فایل', 'tệp', 'dosya', 'berkas', 'ไฟล์'],
  song: ['canción', 'música', 'chanson', 'musique', 'lied', 'musik', 'canzone', 'musica', 'muziek', 'piosenka', 'muzyka', 'песня', 'музыку', 'музыка', 'пісню', 'музику', '曲', '音楽', '音乐', '歌曲', '노래', '음악', 'गाना', 'गाने', 'संगीत', 'أغنية', 'موسيقى', 'آهنگ', 'موسیقی', 'bài hát', 'nhạc', 'şarkı', 'müzik', 'lagu', 'เพลง']
})
const ASK_WORD_LIST = Object.entries(ASK_WORDS).flatMap(([english, list]) => list.map((word) => [word, english, /^[A-Za-z\u00c0-\u024f\u1e00-\u1eff\u0400-\u04ff ]+$/u.test(word)]))

// The English words of the asks a text makes in another language.
function askWords (lower) {
  const spaced = ` ${lower.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')} `
  const out = []
  for (const [word, english, whole] of ASK_WORD_LIST) {
    if (whole ? spaced.includes(` ${word} `) : lower.includes(word)) out.push(english)
  }
  return out
}

// A Latin letter or digit next to a letter of another script, with no space
// between ("PeerChatでグループ"): the name stays a word of its own.
const LATIN_THEN_OTHER = /([a-z0-9])(?=[^\s!-\u024f\u1e00-\u1eff])/gu
const OTHER_THEN_LATIN = /([^\s!-\u024f\u1e00-\u1eff])(?=[a-z0-9])/gu

/** The words of a text that count, endings off. */
export function helpTerms (text) {
  let lower = String(text || '').toLowerCase().replace(LATIN_THEN_OTHER, '$1 ').replace(OTHER_THEN_LATIN, '$1 ')
  const extra = askWords(lower.normalize('NFC'))
  for (const [pattern, name] of ALIASES) {
    const found = lower.match(pattern)
    if (found) for (let i = 0; i < found.length; i++) extra.push(name)
  }
  if (extra.length) lower += ' ' + extra.join(' ')
  const out = []
  for (const word of lower.split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < 2 || STOP.has(word)) continue
    out.push(stem(word))
  }
  return out
}

function utf8Length (text) {
  let bytes = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4
  }
  return bytes
}

// The help's parts: { heading, text, counts, length, apps }.
function buildIndex (markdown) {
  const sections = []
  let heading = ''
  let lines = []
  const flush = () => {
    const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
    lines = []
    if (!heading || !text) return
    const counts = new Map()
    let length = 0
    const count = (words, weight) => {
      for (const word of words) {
        counts.set(word, (counts.get(word) || 0) + weight)
        length += weight
      }
    }
    count(helpTerms(heading), HEADING_WEIGHT)
    count(helpTerms(text), 1)
    sections.push({ heading, text, counts, length, apps: new Set(helpTerms(heading).filter((w) => APPS.has(w))) })
  }
  for (const line of String(markdown).split('\n')) {
    const match = /^##\s+(.+?)\s*$/.exec(line)
    if (match) {
      flush()
      heading = match[1]
    } else if (!/^#\s/.test(line)) {
      lines.push(line)
    }
  }
  flush()
  const df = new Map()
  for (const section of sections) {
    for (const word of section.counts.keys()) df.set(word, (df.get(word) || 0) + 1)
  }
  const average = sections.reduce((sum, s) => sum + s.length, 0) / (sections.length || 1)
  return { sections, df, average }
}

let index = null
function helpIndex () {
  if (!index) index = buildIndex(PEERSKY_HELP)
  return index
}

function idf (ix, word) {
  const n = ix.df.get(word) || 0
  return Math.log(1 + (ix.sections.length - n + 0.5) / (n + 0.5))
}

function score (ix, section, words) {
  let sum = 0
  let matched = 0
  let weight = 0
  for (const word of words) {
    const tf = section.counts.get(word)
    if (!tf) continue
    matched++
    const rare = idf(ix, word)
    weight += rare
    sum += rare * tf * (K1 + 1) / (tf + K1 * (1 - B + B * section.length / ix.average))
  }
  return { sum, matched, weight }
}

function fit (list, max) {
  const picks = []
  let used = 0
  for (const s of list) {
    if (picks.length >= max) break
    const text = `${s.section.heading}:\n${s.section.text}`
    const bytes = utf8Length(text) + (picks.length ? 2 : 0)
    if (used + bytes > MAX_HELP_BYTES) continue
    picks.push(text)
    used += bytes
  }
  return picks
}

/**
 * The parts of PeerSky's help that answer a question about PeerSky, best
 * first, or none when it is not about PeerSky. context: the person's message
 * before this one, whose app names count for a follow-up that names none
 * ("how do I leave it?").
 * @returns {string[]}
 */
export function searchPeerskyHelp (question, { context = '' } = {}) {
  const ix = helpIndex()
  const own = [...new Set(helpTerms(String(question || '').slice(0, MAX_QUESTION_CHARS)))].slice(0, MAX_QUESTION_TERMS)
  if (!own.length) return []
  const named = own.some((w) => NAMES.has(w))
  const carried = named || !context ? [] : [...new Set(helpTerms(String(context).slice(0, MAX_QUESTION_CHARS)))].filter((w) => NAMES.has(w))
  const apps = [...own, ...carried].filter((w) => APPS.has(w))
  let scored = []
  for (const section of ix.sections) {
    const mine = score(ix, section, own)
    if (!mine.matched) continue
    let total = mine.sum + (carried.length ? score(ix, section, carried).sum : 0)
    if (apps.some((w) => section.apps.has(w))) total *= APP_BOOST
    scored.push({ section, own: mine.sum, matched: mine.matched, weight: mine.weight, total })
  }
  if (!scored.length) return []
  // A question that names an app is answered from that app's own steps. Its
  // words, past the name, may match none of them: then the app's first
  // steps go, in their order.
  const ofApp = apps.length ? scored.filter((s) => apps.some((w) => s.section.apps.has(w))) : []
  if (ofApp.length) {
    const words = own.filter((w) => !NAMES.has(w))
    if (!ofApp.some((s) => words.some((w) => s.section.counts.has(w)))) {
      return fit(ofApp.sort((a, b) => ix.sections.indexOf(a.section) - ix.sections.indexOf(b.section)), MAX_APP_PICKS)
    }
    scored = ofApp
  }
  scored.sort((a, b) => b.total - a.total)
  const best = scored[0]
  const asked = own.reduce((sum, w) => sum + idf(ix, w), 0)
  const enough = carried.length ? SCORE_FOLLOW_UP : SCORE_UNNAMED
  const about = named
    ? scored.some((s) => s.own >= SCORE_NAMED)
    : scored.some((s) => s.own >= enough && s.matched >= Math.min(2, own.length) && s.weight >= asked * COVERAGE)
  if (!about) return []
  return fit(scored.filter((s) => s.total >= best.total * (ofApp.length ? STEPS_CUTOFF : RELATIVE_CUTOFF)), MAX_PICKS)
}

// "search the web for...", "look it up online": asked in so many words, as
// the AI mesh's askedToSearch has it. Such a question is searched even when
// the help could answer it.
const ASKS_TO_SEARCH = /^(?:(?:please|pls|can you|could you|would you|will you|go ahead and|just|now|ok|okay|hey|yes|yeah)[\s,]+)*(?:search|look up|lookup|look it up|browse|web search|check (?:it )?online|find (?:it |this |me |out )?(?:online|on the (?:web|internet))|find out online)(?![\p{L}\p{N}])|(?:search|look) (?:it |this |that )?(?:up )?(?:on the (?:web|internet)|online)|(?:search|check) the (?:web|internet)|what does the (?:web|internet) say/u

export function aiAsksToSearch (question) {
  const text = String(question || '').slice(0, MAX_QUESTION_CHARS).toLowerCase().replace(/\s+/g, ' ').trim()
  return !!text && ASKS_TO_SEARCH.test(text)
}

/**
 * The help for a question about PeerSky, as the system message's text, or
 * '' for any other question and for one that asks to search the web. On an
 * iPad or an Android tablet (tablet), this phone is this device, as its
 * buttons say ("Models on this device", "Lend this device").
 */
export function aiPeerskyHelp (question, { context = '', tablet = false } = {}) {
  if (aiAsksToSearch(question)) return ''
  const picks = searchPeerskyHelp(question, { context })
  if (!picks.length) return ''
  const help = `${AI_HELP_INTRO}\n\n${picks.join('\n\n')}`
  return tablet ? help.replace(/\bthis phone\b/g, 'this device') : help
}
