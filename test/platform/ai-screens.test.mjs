import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import { AI_READ_IDLE_MS, AI_READ_PACE_MS, aiReadPause, sameAIAnswerRow } from '../../app/ai/ai-chat.mjs'
import { parseBlocks, sameMarkdownBlock, streamingMarkdown } from '../../app/ai/markdown.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

const index = await read('app/index.tsx')
const chat = await read('app/ai/AIChatScreen.tsx')
// How AI Chat, its agents and P2PMD's Local AI ask the other devices.
const devicesAsk = await read('app/ai/ai-memory-devices.ts')
const settings = await read('app/settings/AI.tsx')
const settingsScreen = await read('app/settings/SettingsScreen.tsx')
const setting = await read('app/ai/ai-setting.ts')
const models = await read('app/settings/AIModels.tsx')
const homeSearch = await read('app/ai/AIHomeSearch.tsx')
const markdown = await read('app/ai/AIMarkdown.tsx')
const sourcesView = await read('app/ai/AISources.tsx')

describe('the AI app in the browser', () => {
  test('opens as an internal app, one conversation per tab', () => {
    const screen = index.slice(index.indexOf(': activeTab === \'ai\''), index.indexOf(': activeTab === \'peertunes\''))
    assert.match(screen, /<AIChatScreen/)
    assert.match(screen, /key=\{browserTabsState\.activeTabId\}/)
    assert.match(screen, /revision=\{aiRevision\}/)
    assert.match(screen, /onCallRpc=\{\(command, data = \{\}\) => callRpc\(command, data\)\}/)
    assert.match(screen, /tabId=\{browserTabsState\.activeTabId\}/)
    // Its empty state opens Settings > AI, and back leaves it again.
    assert.match(screen, /setBrowserSettingsInitialPage\('ai'\)\s+setBrowserSettingsCloseOnBack\(true\)\s+setBrowserSettingsVisible\(true\)/)
  })

  test('hears from the backend when the mesh changes', () => {
    assert.match(index, /if \(request\.command === RPC_APP_AI_CHANGED\) \{\s+setAiRevision\(\(value\) => value \+ 1\)/)
    assert.match(index, /aiRevision=\{aiRevision\}\n\s+forceDarkWebsites=/)
  })

  test('lifts its composer over the keyboard, as PeerChat does', () => {
    assert.match(index, /\(browserSource\.kind === 'app' && \(activeTab === 'peerchat' \|\| activeTab === 'ai'\)\)\n/)
    assert.match(index, /onTouchStart=\{onBrowserContentTouchStart\}/)
    assert.match(index, /if \(!\(\n\s+\(browserSource\.kind === 'app' && \(activeTab === 'peerchat' \|\| activeTab === 'ai'\)\) \|\|\n\s+\(browserSource\.kind === 'home' && homeSearchFocused\)\n\s+\)\) Keyboard\.dismiss\(\)/)
  })

  // The search bar in the middle of the home screen takes the AI app's
  // place while AI is on. With AI off, the home screen shows no AI at all:
  // no tile, no bar.
  test('puts a search bar on the home screen while AI is on, and no AI at all while it is off', () => {
    assert.match(index, /const aiSettingOn = useMemo\(\(\) => isAISettingOn\(\), \[aiRevision, browserSettingsVisible\]\)/)
    assert.match(index, /const homeShortcuts = BROWSER_HOME_SHORTCUTS\.filter\(\(app\) => app\.id !== 'ai'\)\n/)
    assert.match(index, /\{homeShortcuts\.map\(\(app, index\) => \(/)
    assert.match(index, /\{aiSettingOn && \(\n\s+<AIHomeSearch\n\s+palette=\{browserChrome\}\n\s+isDark=\{browserIsDark\}\n\s+onAsk=\{askAIFromHome\}/)
    // A question opens AI Chat in this tab and goes with the web search on.
    const ask = index.slice(index.indexOf('function askAIFromHome'), index.indexOf('function openBrowserUrlInNewTab'))
    assert.match(ask, /setAiPendingQuestion\(\{ id: Date\.now\(\), text, tabId: browserTabsStateRef\.current\.activeTabId \}\)/)
    assert.match(ask, /void loadBrowserUrl\(getRuntimeAppUrl\('ai'\)\)/)
    assert.match(ask, /markWelcomeSeen\(getAppWelcomeFile\('ai'\)\)/)
    assert.match(index, /pendingQuestion=\{aiPendingQuestion\}/)
    assert.match(chat, /if \(availability !== 'ready' \|\| !sendQuestion\(question, true\)\) setComposer\(question\)/)
    assert.match(chat, /pendingQuestion\.tabId !== tabId/)
    // In a new chat, as on the desktop: out of an agent's chat the tab
    // showed, where the question would not show, and away from the chat it
    // had open, before the question is sent.
    const pending = chat.slice(chat.indexOf('const handledQuestionRef'), chat.indexOf('function forgetFrom'))
    assert.match(pending, /if \(agentView\) \{\n\s+leaveAgent\(\)\n\s+return\n\s+\}/)
    assert.match(pending, /if \(availability === 'ready' && messagesRef\.current\.length > 0\) \{\n\s+if \(!isIncognitoChat\(chatIdRef\.current\)\) \{\n\s+resetChat\(\)\n\s+return\n\s+\}/)
    assert.ok(pending.indexOf('resetChat()') < pending.indexOf('handledQuestionRef.current = pendingQuestion.id'))
  })

  test('turns AI on again at start when it was on, since the backend forgets', () => {
    assert.match(index, /if \(!identityStoragePath\) return\n\s+void restoreAISetting\(/)
    assert.match(setting, /if \(!isAISettingOn\(\)\) return/)
    // The device name desktops list, and the version for the mesh's app field.
    assert.match(setting, /name: aiDeviceName\(Constants\.deviceName\)/)
    assert.match(setting, /version/)
  })
})

describe('joining a mesh in Settings > Local AI', () => {
  test('Paste code shows the code, and only Join joins it', () => {
    const paste = settings.slice(settings.indexOf('async function pasteCode ()'), settings.indexOf('async function join (text: string)'))
    // A code another app, or a web page in a tab, left on the clipboard
    // never joins a mesh by itself.
    assert.match(paste, /const parsed = parseAIMeshCode\(await Clipboard\.getString\(\)\)/)
    assert.match(paste, /setPastedCode\(parsed\.code\)/)
    assert.doesNotMatch(paste, /\bjoin\(|RPC_AI_JOIN/)
    // What is not a code is said, and nothing is shown to join.
    assert.match(paste, /if \(parsed\.kind !== 'code' \|\| !parsed\.code\) \{\s+setPastedCode\(null\)\s+setError\(describeAIMeshCodeProblem\(parsed\.kind\)\)/)
    // The code shows as text with Join and Cancel, in words the app has.
    assert.match(settings, /\{pastedCode !== null && \(/)
    assert.match(settings, /t\('Does the other device show this code\?'\)/)
    assert.match(settings, /accessibilityLabel=\{t\('Code'\)\}\s+selectable/)
    assert.match(settings, /onPress=\{\(\) => void join\(pastedCode\)\}\s+>\s+<Text style=\{styles\.primaryButtonText\}>\{t\('Join'\)\}<\/Text>/)
    assert.match(settings, /onPress=\{\(\) => setPastedCode\(null\)\}/)
    // Joined, by Join or by a scan: the pasted code goes.
    assert.match(settings, /setJoinOpen\(false\)\s+setPastedCode\(null\)\s+setNotice\(t\('You joined the mesh\.'\)\)/)
  })

  test('the scanner opens only from Scan code on that screen', async () => {
    // A scan is the person's own act there, so it joins at once.
    assert.equal(settings.match(/setScanning\(true\)/g).length, 1)
    assert.match(settings, /onPress=\{\(\) => void openScanner\(\)\}/)
    assert.equal(settings.match(/openScanner\(\)/g).length, 1)
    // No other screen, link or share joins a mesh.
    for (const file of ['app/index.tsx', 'app/settings/SettingsScreen.tsx', 'app/settings/LinkDevice.tsx', 'app/ai/AIChatScreen.tsx']) {
      assert.doesNotMatch(await read(file), /RPC_AI_JOIN|parseAIMeshCode/, file)
    }
  })
})

describe('making a mesh and adding devices in Settings > Local AI', () => {
  test('Create makes a mesh under the name typed, or the one the desktop would give it', () => {
    const create = settings.slice(settings.indexOf('async function createMesh ()'), settings.indexOf('async function openInvite ('))
    assert.match(create, /const name = newMeshName\.trim\(\)\.slice\(0, AI_MESH_NAME_MAX\) \|\| aiDefaultMeshName\(meshes\)/)
    assert.match(create, /call\(RPC_AI_CREATE, \{ name \}\)/)
    // Made: Add a device opens at once with its code, as on the desktop.
    assert.match(create, /showInvite\(cleanText\(reply\.name, AI_MESH_NAME_MAX\) \|\| name, reply\.invite\)/)
    assert.match(settings, /placeholder=\{t\('Name, like \{name\}', \{ name: aiDefaultMeshName\(meshes\) \}\)\}/)
    assert.match(settings, /accessibilityLabel=\{t\('Name of the new mesh'\)\}/)
    // With no mesh yet both show: join one, or make one. With one, each
    // opens from its own row.
    assert.match(settings, /\{\(meshes\.length === 0 \|\| joinOpen\) && \(/)
    assert.match(settings, /\{\(meshes\.length === 0 \|\| createOpen\) && \(/)
    assert.match(settings, /title=\{t\('Create another mesh'\)\}\s+onPress=\{\(\) => \{ setError\(null\); setCreateOpen\(true\) \}\}/)
  })

  test('Add a device shows a mesh\'s code only while it is open', () => {
    assert.match(settings, /call\(RPC_AI_INVITE, \{ id: mesh\.id \}\)/)
    assert.match(settings, /title=\{t\('Add a device'\)\}\s+onPress=\{busy \? undefined : \(\) => \{ void openInvite\(mesh, aiMeshName\(mesh, meshIndex, meshes\.length\)\) \}\}/)
    // Only a well formed code shows, and it goes when the sheet closes.
    const show = settings.slice(settings.indexOf('function showInvite ('), settings.indexOf('function copyInvite ()'))
    assert.match(show, /const parsed = parseAIMeshCode\(code\)/)
    assert.match(show, /setInvite\(\{ name, code: parsed\.code \}\)/)
    assert.match(show, /function closeInvite \(\) \{\s+setInvite\(null\)/)
    const sheet = settings.slice(settings.indexOf('function AddDeviceSheet ('), settings.indexOf('function AIRow ('))
    assert.match(sheet, /visible=\{invite !== null\}\s+onRequestClose=\{onClose\}/)
    assert.match(sheet, /<QrCodeView value=\{invite\.code\} size=\{220\} \/>/)
    assert.match(sheet, /t\('Anyone with this code can join your mesh\. Share it only with your own devices\.'\)/)
    assert.match(settings, /<AddDeviceSheet invite=\{invite\} copied=\{inviteCopied\} onCopy=\{copyInvite\} onShare=\{shareInvite\} onClose=\{closeInvite\} \/>/)
    // Copy and Share hand over the code alone, which Paste code reads.
    assert.match(settings, /Clipboard\.setString\(invite\.code\)/)
    assert.match(settings, /shareLink\(\{ message: invite\.code, plain: true \}\)/)
  })

  test('only Settings > Local AI makes a mesh or asks for its code, and nothing logs it', async () => {
    const files = []
    async function walk (dir) {
      for (const entry of await readdir(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`
        if (entry.isDirectory()) await walk(path)
        else if (/\.(ts|tsx|mjs)$/.test(entry.name) && entry.name !== 'app.bundle.mjs') files.push(path)
      }
    }
    await walk('app')
    for (const file of files) {
      if (file === 'app/settings/AI.tsx') continue
      const source = await read(file)
      assert.doesNotMatch(source, /RPC_AI_CREATE|RPC_AI_INVITE/, file)
      // Nor by its number.
      assert.doesNotMatch(source, /call(?:Backend|Rpc)?\(\s*11[12]\b/, file)
    }
    assert.doesNotMatch(settings, /console\.\w+\([^)]*invite/i)
    const backend = await read('backend/ai/mesh.mjs')
    const handlers = backend.slice(backend.indexOf('async function createMesh ('), backend.indexOf('async function leaveMesh ('))
    assert.doesNotMatch(handlers, /logger|console/)
  })

  test('a phone with a model lists it under the mesh, as a computer does', () => {
    assert.match(settings, /device\.offline \|\| \(device\.phone && device\.models\.length === 0\) \? '' : describeAIDeviceModels\(device\)/)
  })
})

describe('the chat screen', () => {
  test('reads an answer by long poll, from where the last read ended', () => {
    assert.match(chat, /const messages = buildAIChatMessages\(history, \{ answerTokens: asksForSite\(question\) \? SITE_MAX_TOKENS : 0, maxTokens \}\)/)
    assert.match(chat, /call\(RPC_AI_CHAT_START, \{\s+messages: system \? \[\{ role: 'system', content: system \}, \.\.\.messages\] : messages,\s+model,/)
    assert.match(chat, /let reply = await start\(context, /)
    assert.match(chat, /call\(RPC_AI_CHAT_READ, \{ streamId: run\.streamId, from, waitMs: AI_READ_WAIT_MS, searchVersion \}\)/)
    assert.match(chat, /from = result\.next/)
  })

  test('stops the answer on Stop, and when its tab closes', () => {
    const cancel = chat.slice(chat.indexOf('function cancelRun'), chat.indexOf('function stoppedAnswer'))
    assert.match(cancel, /run\.stopped = true\n\s+if \(run\.streamId\) void call\(RPC_AI_CHAT_CANCEL, \{ streamId: run\.streamId \}\)/)
    assert.match(cancel, /if \(run\.pictureJob\) stopPicture\(call, run\.pictureJob\)/)
    const stop = chat.slice(chat.indexOf('function stop ()'), chat.indexOf('function startNewChat'))
    assert.match(stop, /cancelRun\(run, call\)\n\s+updateMessages\(\(current\) => stoppedAnswer\(current, run\.answerId\)\)/)
    // A closed tab: its answer stops and is saved, and its chat leaves memory.
    const forget = chat.slice(chat.indexOf('export function forgetAIChatTab'), chat.indexOf('export function AIChatScreen'))
    assert.match(forget, /liveChats\.delete\(tabId\)\n\s+agentViews\.delete\(tabId\)\n\s+chatStore\.forget\(tabId\)/)
    assert.match(forget, /cancelRun\(run, live\.call\)\n\s+live\.messages\.current = stoppedAnswer\(live\.messages\.current, run\.answerId\)/)
    assert.match(forget, /saveLiveChat\(live\)/)
    const resources = index.slice(index.indexOf('function forgetBrowserTabResources'), index.indexOf('function onBrowserCloseTabs'))
    assert.match(resources, /forgetAIChatTab\(tabId\)/)
    // All tabs closed at once: the new tab may take an old one's id.
    const reset = index.slice(index.indexOf('function onBrowserResetTabs'), index.indexOf('const reset = createBrowserResetSession'))
    assert.match(reset, /for \(const \{ id \} of browserTabsStateRef\.current\.tabs\) forgetAIChatTab\(id\)/)
    // A stop that comes before the backend named its stream still stops it.
    assert.match(chat, /if \(run\.stopped\) \{[\s\S]{0,200}RPC_AI_CHAT_CANCEL, \{ streamId: reply\.streamId \}/)
  })

  // Going to another tab took the screen down, and the answer on its way
  // with it: it said Stopped when the tab was back. It carries on now.
  test('an answer carries on in a tab not on show, and shows when the tab is back', () => {
    // The screen draws the tab's chat, and leaves the answer be as it goes.
    const shown = chat.slice(chat.indexOf('const screen: LiveScreen'), chat.indexOf('}, [call, conversationKey, live])'))
    assert.match(shown, /live\.shown = screen\n\s+live\.call = call\n\s+setMessages\(live\.messages\.current\)\n\s+setAnswering\(live\.run\.current !== null\)/)
    assert.match(shown, /if \(live\.shown === screen\) live\.shown = null\n\s+letGoLiveChat\(conversationKey, live\)/)
    assert.doesNotMatch(shown, /RPC_AI_CHAT_CANCEL|stopAIAnswer|cancelRun/)
    // What the answer fills is the tab's, not the screen's.
    assert.match(chat, /const \[live\] = useState\(\(\) => liveChatOf\(conversationKey\)\)/)
    assert.match(chat, /const messagesRef = live\.messages\n/)
    assert.match(chat, /const runRef = live\.run\n/)
    assert.match(chat, /const \[answering, setAnswering\] = useState\(\(\) => live\.run\.current !== null\)/)
    const update = chat.slice(chat.indexOf('const updateMessages = useCallback'), chat.indexOf('const onAgentNotesRef'))
    assert.match(update, /live\.shown\?\.messages\(next\)/)
    assert.match(chat, /if \(runRef\.current === run\) \{\n\s+runRef\.current = null\n\s+live\.shown\?\.answering\(false\)/)
    // Let go once no screen shows it and nothing is on its way.
    assert.match(chat, /if \(!live\.shown && !live\.run\.current && liveChats\.get\(key\) === live\) liveChats\.delete\(key\)/)
    // A chat that closed with its tab is not written back.
    assert.match(chat, /if \(!live\.gone\) chatStore\.write\(conversationKey,/)
    // Opening an agent leaves the plain chat's answer be too.
    const open = chat.slice(chat.indexOf('function openAgent'), chat.indexOf('function setAgentChat'))
    assert.doesNotMatch(open, /stop\(\)/)
  })

  test('keeps the screen on while an answer comes, on show or not', () => {
    const asking = chat.slice(chat.indexOf('async function ask ('), chat.indexOf('async function askForPicture'))
    assert.match(asking, /const awake = `\$\{KEEP_AWAKE_TAG\}-\$\{answerId\}`\n\s+void activateKeepAwakeAsync\(awake\)/)
    assert.match(asking, /\} finally \{\n\s+leaving\.remove\(\)\n\s+void deactivateKeepAwake\(awake\)/)
    assert.doesNotMatch(chat, /if \(!answering\) return\n\s+void activateKeepAwakeAsync/)
  })

  test('reads the status on a change and every few seconds while on screen', () => {
    assert.match(chat, /\}, \[refreshStatus, revision\]\)/)
    assert.match(chat, /const STATUS_REFRESH_MS = 5000/)
    assert.match(chat, /if \(AppState\.currentState === 'active'\) start\(\)/)
  })

  test('keeps past chats only while memory is on, never an incognito one, and through the locked file only', () => {
    assert.doesNotMatch(chat, /expo-file-system|RPC_PRIVATE_APP_FILE/)
    assert.match(chat, /const chatStore = createAIChatStore\(\)/)
    assert.match(chat, /const saveChat = useCallback\(\(\) => saveLiveChat\(live\), \[live\]\)/)
    const save = chat.slice(chat.indexOf('function saveLiveChat'), chat.indexOf('function cancelRun'))
    assert.match(save, /if \(!isAIMemoryOn\(\) \|\| isIncognitoChat\(id\) \|\| live\.messages\.current\.length === 0\) return/)
    assert.match(save, /getAIChatHistory\(\)\.save\(\{ id, messages: live\.messages\.current, model: live\.modelId\.current \}\)/)
    // An incognito chat neither reads nor writes memory.
    assert.match(chat, /const keep = isAIMemoryOn\(\) && !isIncognitoChat\(chatId\)/)
    assert.match(chat, /const asking = \[about, question\]\.filter\(Boolean\)\.join\('\\n'\)\n(?:.*\n){12}\s+const memory = keep && !help && !linked && \(!withFiles \|\| aiAsksMemory\(question\)\)\n\s+\? await getAIMemory\(\)\.contextWith\(asking, await askDevicesMemory\(call, asking, \(\) => step\(\{ kind: 'devices', topic \}\)\), chatId\)\n\s+: \{ text: '', devices: \[\] \}/)
    assert.match(chat, /const context = aiSystemText\(\{\n\s+ask: askMode,\n\s+voice,\n\s+question,\n\s+publicMesh: status\?\.local\?\.settings\?\.publicUse === true,\n\s+memory: memory\.text,\n\s+help\n\s+\}\)/)
    // Other devices are asked only with this phone's own Share memory with
    // my meshes on (it is a pool), only for a question memory may answer,
    // and the answer says whose memory it used.
    const ask = devicesAsk.slice(devicesAsk.indexOf('export async function askDevicesMemory'))
    assert.match(chat, /import \{ askDevicesMemory \} from '\.\/ai-memory-devices'/)
    assert.match(ask, /const settings = readAISettings\(\)\n\s+if \(settings\.memory !== true \|\| settings\.shareMemory !== true\) return \[\]\n\s+if \(!aiWantsMemory\(question\)\) return \[\]/)
    assert.match(chat, /t\('From what \{device\} remembers', \{ device: message\.memoryFrom\.join\(t\(', '\)\) \}\)/)
    assert.match(chat, /getAIMemory\(\)\.add\(\{ appId: 'ai-chat', sessionId: chatId,/)
  })

  test('lists past chats in a sheet: open one to carry on, delete one with what memory kept', () => {
    assert.match(chat, /accessibilityLabel=\{t\('Past chats'\)\}/)
    assert.match(chat, /visible=\{historyVisible\}/)
    assert.match(chat, /onPress=\{\(\) => openChat\(chat\.id\)\}/)
    assert.match(chat, /resetChat\(\{ id: chat\.id, messages: restoreAIMessages\(chat\.messages, made\) as AIMessage\[\], model: chat\.model \}\)/)
    // Each chat in a box of its own.
    assert.match(chat, /style=\{\[styles\.historyRow, \{ borderColor: current \? colors\.accent : colors\.border \}/)
    assert.match(chat, /historyRow: \{ alignItems: 'center', borderRadius: 12, borderWidth: 1,/)
    const remove = chat.slice(chat.indexOf('function confirmDelete'), chat.indexOf('function toggleThinking'))
    assert.match(remove, /t\('Delete this chat\?'\)/)
    assert.match(remove, /await getAIChatHistory\(\)\.remove\(chat\.id\)\n\s+await getAIMemory\(\)\.removeSession\('ai-chat', chat\.id\)/)
    // With memory off it says how to keep them.
    assert.match(chat, /t\('Turn on Remember prompts and answers in Settings > Local AI to keep your chats here\.'\)/)
  })

  // With no model and no mesh the screen had only its note: no old chat
  // could be opened and no agent added from an invite. The desktop lists
  // its agents and chats with no model; so does the phone now.
  test('with no model to ask yet, the past chats and the agents are still a tap away', () => {
    const button = chat.slice(chat.indexOf('const pastChats = ('), chat.indexOf('const chatList = ('))
    assert.match(button, /accessibilityLabel=\{t\('Past chats'\)\}/)
    assert.match(button, /onPress=\{\(\) => void openHistory\(\)\}/)
    // The same button in a chat's header.
    assert.match(chat, /<View ref=\{headerTargetRef\}[^\n]*>\n\s+\{pastChats\}\n/)
    const empty = chat.slice(chat.indexOf("if (notReady && (messages.length === 0 || availability === 'off')) {"), chat.indexOf('// An edited question may be its files alone'))
    assert.match(empty, /const aiOn = availability !== 'off'/)
    assert.match(empty, /\{aiOn && \(\n\s+<View style=\{\[styles\.header, \{ borderBottomColor: colors\.border \}\]\}>\n\s+\{pastChats\}\n\s+<\/View>\n\s+\)\}\n\s+<ScrollView contentContainerStyle=\{styles\.emptyContent\} keyboardShouldPersistTaps='handled'>/)
    // The list, with Add from an invite, and the sheets it opens.
    assert.match(empty, /\{aiOn && chatList\}\n\s+\{aiOn && agentSheets\}\n\s+<\/View>/)
    // How to get a model stays on the screen.
    assert.match(empty, /<AIFirstModels call=\{call\}/)
    assert.match(empty, /t\('Local AI settings'\)/)
    // An agent added or opened shows its chat, which says when no model can
    // run it, while AI is on.
    assert.match(chat, /const agentShown = agentView !== null && shownAgent !== null && availability !== 'off'/)
    assert.ok(chat.indexOf('if (agentShown && agentView && shownAgent) {') < chat.indexOf("if (notReady && (messages.length === 0 || availability === 'off')) {"))
  })

  // The list's New chat dropped a chat kept nowhere (memory off, or
  // incognito) without the ask the header's New chat makes.
  test('New chat asks first for a chat kept nowhere, from the header and from the list of chats alike', () => {
    const start = chat.slice(chat.indexOf('function startNewChat'), chat.indexOf('function toggleIncognito'))
    assert.match(start, /leaveChat\(t\('Start a new chat\?'\), t\('New chat'\), \(\) => resetChat\(\)\)/)
    const plain = chat.slice(chat.indexOf('function newPlainChat'), chat.indexOf('const afterListRef'))
    assert.match(plain, /afterList\(\(\) => \{\n\s+leaveAgent\(\)\n\s+startNewChat\(\)\n\s+\}\)/)
    assert.doesNotMatch(plain, /resetChat/)
    // Both buttons start a chat that way.
    assert.match(chat, /style=\{\[styles\.headerAction, empty \? styles\.disabled : null\]\}\n\s+onPress=\{startNewChat\}/)
    assert.match(chat, /styles\.newChatRow, pressed \? styles\.pressed : null\]\} onPress=\{newPlainChat\}/)
    // The list has gone before the ask, or iOS would not show it.
    const after = chat.slice(chat.indexOf('function afterList'), chat.indexOf('function openEditor'))
    assert.match(after, /if \(Platform\.OS === 'ios' && historyVisible\) \{\n\s+afterListRef\.current = task\n\s+setHistoryVisible\(false\)\n\s+return\n\s+\}/)
    assert.match(chat, /onDismiss=\{listGone\}/)
  })

  // Opening a past chat dropped an incognito chat on screen without a word.
  test('opening a past chat asks first over a chat kept nowhere, as New chat does', () => {
    const leave = chat.slice(chat.indexOf('function leaveChat'), chat.indexOf('function startNewChat'))
    assert.match(leave, /if \(messagesRef\.current\.length === 0 \|\| \(isAIMemoryOn\(\) && !isIncognitoChat\(chatIdRef\.current\)\)\) \{\n\s+go\(\)\n\s+return\n\s+\}\n\s+askToClear\(title, button, go\)\n/)
    assert.match(leave, /function askToClear \(title: string, button: string, go: \(\) => void, cancel\?: \(\) => void\) \{\n\s+Alert\.alert\(\n\s+title,\n\s+t\('This clears the messages here\.'\),\n\s+\[\n\s+\{ text: t\('Cancel'\), style: 'cancel', onPress: cancel \},\n\s+\{ text: button, style: 'destructive', onPress: go \}/)
    const open = chat.slice(chat.indexOf('function openChat'), chat.indexOf('async function showChat'))
    assert.match(open, /afterList\(\(\) => \{\n\s+\/\/ From an agent's chat, back to the plain one\.\n\s+leaveAgent\(\)\n\s+if \(id === chatIdRef\.current\) return\n\s+leaveChat\(t\('Open this chat\?'\), t\('Open'\), \(\) => \{ void showChat\(id\) \}\)\n\s+\}\)/)
    // The chat opens only from there: Open in the ask, or no ask at all.
    assert.doesNotMatch(open, /resetChat|getAIChatHistory/)
  })

  // A question from the home bar dropped an incognito chat with messages
  // without a word. It asks as New chat does, only then; Cancel keeps the
  // chat and leaves the question in its box.
  test('a question from the home bar asks first over an incognito chat with messages, and only then', () => {
    const pending = chat.slice(chat.indexOf('const handledQuestionRef'), chat.indexOf('function forgetFrom'))
    const ask = pending.slice(pending.indexOf('if (!isIncognitoChat(chatIdRef.current))'), pending.indexOf('handledQuestionRef.current = pendingQuestion.id'))
    assert.match(ask, /if \(askedQuestionRef\.current === pendingQuestion\.id\) return\n\s+askedQuestionRef\.current = pendingQuestion\.id/)
    assert.match(ask, /askToClear\(t\('Start a new chat\?'\), t\('New chat'\), \(\) => resetChat\(\), \(\) => \{\n\s+handledQuestionRef\.current = id\n\s+setWeb\(true\)\n\s+setComposer\(text\.trim\(\)\.slice\(0, AI_MAX_PROMPT_CHARS\)\)\n\s+onPendingQuestionHandled\?\.\(id\)\n\s+\}\)\n\s+return\n/)
    // New chat in the ask clears it, and the question goes once it is empty.
    assert.doesNotMatch(ask, /sendQuestion/)
    // No messages, or a chat that is kept: no ask, as before.
    assert.ok(pending.indexOf("availability === 'ready' && messagesRef.current.length > 0") < pending.indexOf('askToClear('))
  })

  // Sent a question, a ghost chat lost its ghost: nothing said the chat was
  // not kept. It stays lit now until the chat ends.
  test('the ghost shows in a new, empty chat and all through a ghost chat', () => {
    const header = chat.slice(chat.indexOf('<View ref={headerTargetRef}'), chat.indexOf("accessibilityLabel={t('New chat')}"))
    assert.match(header, /\{\(empty \|\| incognito\) && \(\n\s+<Pressable\n\s+accessibilityLabel=\{incognito \? t\('Leave incognito'\) : t\('Incognito chat'\)\}/)
    assert.match(chat, /const empty = messages\.length === 0/)
    // Tapped in a ghost chat with messages, it leaves for a new chat, asking
    // first as New chat does; in a kept chat with messages it is not there.
    const toggle = chat.slice(chat.indexOf('function toggleIncognito'), chat.indexOf('async function openHistory'))
    assert.match(toggle, /if \(messagesRef\.current\.length > 0\) \{\n\s+if \(incognito\) startNewChat\(\)\n\s+return\n\s+\}/)
  })

  // Every AI Chat tab was called AI Chat in the tab list, whatever chat it
  // was on. It is named after the chat now, as PeerChat's tabs are.
  test('names its tab after the chat on screen, and AI Chat for a new or ghost chat', () => {
    assert.match(index, /onTitleChange=\{\(title\) => showAppTabTitle\('ai', title\)\}/)
    const shown = index.slice(index.indexOf('function showAppTabTitle'), index.indexOf('function updateBrowserTabTitle'))
    assert.match(shown, /const title = normalizeBrowserTabTitle\(name \|\| getRuntimeAppTitle\(app\)\)\n\s+setBrowserTitle\(title\)/)
    assert.match(shown, /function showPeerChatRoomTitle \(roomName: string \| null\) \{\n\s+showAppTabTitle\('peerchat', roomName\)/)
    // The past chats' name for it, or an agent's chat's: '' is the app's own.
    assert.match(chat, /const tabTitle = agentView\n\s+\? shownAgent\?\.chats\.find\(\(chat\) => chat\.id === agentView\.chatId\)\?\.title \|\| ''\n\s+: incognito \? '' : aiChatTitle\(messages\)/)
    // Said again after a reload, which names the tab after the app.
    assert.match(chat, /onTitleChangeRef\.current\?\.\(tabTitle\)\n\s+\}, \[tabTitle, reloadRequest\]\)/)
    // Before the screens that return early, so it is said on every one.
    assert.ok(chat.indexOf('const tabTitle = ') < chat.indexOf("if (availability === 'loading') {"))
  })

  test('a reload of the tab ends a ghost chat, and only a ghost chat', () => {
    assert.match(index, /openInternalApp\(browserSource\.app, false\)\n\s+if \(browserSource\.app === 'ai'\) setAiReloadRequest\(\(count\) => count \+ 1\)/)
    assert.match(index, /reloadRequest=\{aiReloadRequest\}/)
    const reload = chat.slice(chat.indexOf('if (reloadRequest <= reloadHandled) return'), chat.indexOf('}, [reloadRequest])'))
    assert.match(reload, /reloadHandled = reloadRequest\n\s+if \(isIncognitoChat\(chatIdRef\.current\)\) resetChat\(\)/)
    // Kept past the screen, which is drawn again for each tab: an old reload
    // never ends another tab's ghost chat.
    assert.match(chat, /^let reloadHandled = 0$/m)
  })

  test('a new chat shows the logo, four things to ask and where chats go, as the desktop\'s does', () => {
    const start = chat.slice(chat.indexOf('{empty\n'), chat.indexOf('<FlatList\n'))
    // Only where chats go under the suggestions: the line about cloud AI
    // went, and the note while an answer is slow says it when it matters.
    assert.doesNotMatch(chat, /take longer than with cloud AI/)
    assert.equal((start.match(/styles\.privacyLine/g) || []).length, 1)
    assert.match(start, /<AIChatLogo width=\{60\} height=\{60\} \/>/)
    assert.match(start, /aiStartTitle\(\{ incognito, web: webSearch \}\)/)
    assert.match(start, /suggestions\.map\(/)
    assert.match(start, /aiTrustLine\(\{ incognito, web: webSearch, publicMesh \}\)/)
    assert.match(chat, /const \[suggestions\] = useState\(\(\) => pickAISuggestions\(4\)\)/)
  })

  test('shows the model an answer used and where it ran, and its reasoning folded away', () => {
    assert.match(chat, /where=\{describeAIAnswerLine\(item\.model, item\.route, devices, \{ tablet \}\)\}/)
    assert.match(chat, /thinkingOpen \? t\('Hide thinking'\) : t\('Show thinking'\)/)
    assert.match(chat, /describeAIError\(message\.error, message\.reason, message\)/)
  })

  test('says why nothing could run a question, by the mesh\'s finer cause when there is one', () => {
    assert.match(chat, /failAnswer\(run, reply\?\.code, aiNoRouteReason\(reply\), reply\)/)
    assert.match(chat, /: failAIAnswer\(current, run\.answerId, code, reason, detail\)/)
  })

  test('searches the web first while the globe is on, as it is to start with and as it was left', () => {
    assert.match(chat, /const \[webSearch, setWebSearch\] = useState\(\(\) => readAISettings\(\)\.web\)/)
    assert.match(chat, /saveAISettings\(\{ \.\.\.readAISettings\(\), web: on \}\)/)
    assert.match(chat, /accessibilityLabel=\{t\('Search the web'\)\}\n\s+accessibilityRole='switch'\n\s+accessibilityState=\{\{ checked: webSearch \}\}/)
    // A question with files is about them, and never searched.
    assert.match(chat, /\.\.\.\(linked\n\s+\? \{ pages: linked\.pages, unread: linked\.unread, locale: getLanguage\(\) \}\n\s+: withFiles \|\| askMode === 'first' \|\| fromMemory \|\| help \? \{\} : search && askMode !== 'answer' \? \{ search: true, locale: getLanguage\(\) \} : \{ autoSearch: true, locale: getLanguage\(\) \}\)/)
    assert.match(chat, /\(webSearch \? t\('Search or chat'\) : t\('Message'\)\)/)
  })

  // With it off, the backend searches a question that clearly needs the
  // web, and the globe goes on where the person sees it, and stays on.
  test('turns the globe on, visibly and kept, when a question it was off for needed the web', () => {
    const read = chat.slice(chat.indexOf('async function readAnswer'), chat.indexOf('async function findMap'))
    // Not for an answer that only says it may be out of date (stale).
    assert.match(read, /if \(run\.auto && result\.message\.search && result\.message\.search\.stale !== true\) \{\n\s+run\.auto = false\n\s+setWeb\(true\)/)
    assert.match(chat, /auto: !search && files\.length === 0, question/)
  })

  test('a picture or audio asked of a text model is answered by PeerSky, with the way to Settings', () => {
    // A picture goes to one of the person's desktops when one makes them
    // (askForPicture); audio, and a picture none can make, get PeerSky's words.
    assert.match(chat, /if \(reply\?\.ok && reply\.generate === 'image'\) \{\n\s+await askForPicture\(run, question, keep \? chatId : ''\)/)
    assert.match(chat, /if \(reply\?\.ok && reply\.generate === 'audio'\)/)
    assert.match(chat, /content: describeAIGenerate\(\{ tablet \}\)/)
    assert.match(chat, /describeAIGenerate\(\{ tablet \}\) \+ '\\n\\n' \+ \(tablet \? t\('A computer with PeerSky and a picture model can make pictures for this device\.'\) : t\('A computer with PeerSky and a picture model can make pictures for this phone\.'\)\)/)
    const bubble = chat.slice(chat.indexOf('function AnswerBubble'), chat.indexOf('function describeEmptyState'))
    assert.match(bubble, /\{message\.generate && \(\n\s+<Pressable accessibilityRole='button' hitSlop=\{8\} onPress=\{onOpenSettings\}>/)
  })

  test('the line while it works says what it does now, from each step of its way, as voice mode does', () => {
    const bubble = chat.slice(chat.indexOf('function AnswerBubble'), chat.indexOf('function describeEmptyState'))
    assert.match(bubble, /aiThinkingLabel\(message\.step\?\.topic, \{ live: true \}\)/)
    // A wait that says which device and why, the web search, or its own step.
    assert.match(bubble, /<Text numberOfLines=\{1\} style=\{\[styles\.note, styles\.waitingText, \{ color: colors\.muted \}\]\}>\{describeAIStatus\(message\)\}<\/Text>/)
    assert.doesNotMatch(bubble, /t\('Thinking'\)/)
    // Each step is noted where it happens: memory from the other devices
    // as they are asked, memory itself for a question about the past, and
    // the files that went with the question.
    const ask = chat.slice(chat.indexOf('  async function ask ('), chat.indexOf('  async function askForPicture'))
    assert.match(ask, /askDevicesMemory\(call, asking, \(\) => step\(\{ kind: 'devices', topic \}\)\)/)
    assert.match(ask, /step\(fromMemory && memory\.text \? remember : doing\)/)
    assert.match(ask, /\{ kind: 'pictures', topic, count: pictures \}/)
    assert.match(devicesAsk, /onAsking\(\)\n\s+let timer/)
    // Voice mode is fed the same line, and how far a picture is as it is made.
    assert.match(chat, /const voicePictureStep = voiceAnswer\?\.status === 'waiting' \? \(voiceAnswer as ChatMessage\)\.pictureStep : null/)
    assert.match(chat, /const voiceTask = voicePictureStep \? describePictureStep\(voicePictureStep\) : voiceAnswer \? describeAIVoiceStatus\(voiceAnswer\) : ''/)
    assert.match(chat, /task=\{voiceTask\}/)
  })

  test('shows each step, the sources as cards with their sites\' icons, and each [n] as a link to its page', () => {
    const bubble = chat.slice(chat.indexOf('function AnswerBubble'), chat.indexOf('function describeEmptyState'))
    assert.match(bubble, /<SourceCards colors=\{colors\} icons=\{icons\} sources=\{sources\} onOpenUrl=\{onOpenUrl\} \/>/)
    assert.match(bubble, /<AIMarkdown\n\s+colors=\{markdownColors\}\n\s+sources=\{sources\}\n\s+streaming=\{streaming\}/)
    // The Markdown as it comes, its marks never shown, each [n] a link.
    assert.match(markdown, /parseBlocks\(streaming \? streamingMarkdown\(text\) : text\)/)
    // An answer cut off (stopped, its device went away, it hit the length
    // limit or kept repeating itself) ended "the **Lighthouse of Phar":
    // only one the model ended itself is drawn as written.
    assert.match(bubble, /const cut = message\.finish === 'length' \|\| message\.finish === 'repeat'\n\s+const streaming = message\.status !== 'done' \|\| cut\n/)
    assert.match(markdown, /citationParts\(node\.text, \(n: number\) => bySource\.has\(n\)\)/)
    assert.match(markdown, /onPress=\{\(\) => onOpenUrl\(source\.url\)\}/)
    // A code block scrolls sideways only, so it is as tall as its code: a
    // height limit cut a longer function off after its first 18 lines.
    assert.match(markdown, /<ScrollView horizontal keyboardShouldPersistTaps='handled' style=\{\[styles\.codeBlock,/)
    assert.doesNotMatch(markdown.match(/codeBlock: \{[^}]*\}/)[0], /maxHeight|height:/)
    // The icons come from the backend, as data addresses, never from a page.
    assert.match(chat, /call\(RPC_AI_WEB, \{ op: 'icons', hosts \}\)/)
    assert.match(chat, /\/\^data:image\\\/\(png\|jpeg\|gif\|webp\|bmp\|x-icon\);base64,\//)
    assert.match(sourcesView, /<Image accessibilityIgnoresInvertColors source=\{\{ uri: icon \}\} style=\{styles\.icon\} \/>/)
    assert.match(bubble, /\{searchNote\}/)
    // A source opens in a tab of its own, so the chat stays.
    assert.match(index, /onOpenUrl=\{\(targetUrl\) => openBrowserUrlInNewTab\(targetUrl\)\}\n\s+focusRequest=\{aiFocusRequest\}\n\s+pendingQuestion=/)
  })

  test('shows the privacy line before the first prompt', () => {
    assert.match(chat, /\{aiPromptsLine\(\{ publicMesh: status\?\.local\?\.settings\?\.publicUse === true, tablet \}\)\}<\/Text>/)
  })

  test('says under an answer when another device carried it on', () => {
    assert.match(chat, /moved=\{describeAIRecovery\(item\.recovered, devices\)\}/)
    const bubble = chat.slice(chat.indexOf('function AnswerBubble'), chat.indexOf('function describeEmptyState'))
    assert.match(bubble, /\{moved !== '' && \(\n\s+<Text style=\{\[styles\.note, \{ color: colors\.muted \}\]\}>\{moved\}<\/Text>/)
  })

  test('starts on Automatic, which sends no model, and lists it first among the models', () => {
    // A model that is gone, or none picked: Automatic.
    assert.match(chat, /const selectedModelId = pickAIModel\(models, modelId\)/)
    assert.match(chat, /void ask\(history, answer\.id, selectedModel\?\.id, search, files, \{ voice \}\)/)
    assert.doesNotMatch(chat, /!selectedModel\) return/)
    assert.match(chat, /const modelTitle = selectedModel \? aiModelLabel\(selectedModel\) : t\('Automatic'\)/)
    const sheet = chat.slice(chat.indexOf("t('Models')"), chat.indexOf('{models.map((model) =>'))
    assert.match(sheet, /onPress=\{\(\) => chooseModel\(AI_AUTOMATIC\)\}/)
    assert.match(sheet, /t\('Automatic'\)/)
    assert.match(sheet, /t\('Picks a model for each question'\)/)
    // The model it was planned on shows until the route says which ran.
    assert.match(chat, /setAIAnswerModel\(current, answerId, reply\.model\)/)
  })

  test('lists the models in a sheet laid out as PeerChat\'s', () => {
    const sheet = chat.slice(chat.indexOf('<Modal'), chat.indexOf("t('Models')"))
    assert.match(sheet, /statusBarTranslucent/)
    assert.match(sheet, /visible=\{pickerVisible\}/)
    assert.match(sheet, /<SafeAreaView edges=\{\['bottom', 'left', 'right'\]\}/)
  })

  test('says when no device lends its models, and when an answer hit the length limit', () => {
    assert.match(chat, /case 'not-lending':\n\s+return \{\n\s+title: t\('No device is lending its models'\)/)
    assert.match(chat, /message\.status === 'done' && message\.finish === 'length'/)
  })

  // Qwen3.5 0.8B, asked to explain in Marathi, wrote the same line until it
  // was stopped by hand.
  test('stops an answer that keeps repeating itself, keeps its first copy and says so', () => {
    const read = chat.slice(chat.indexOf('async function readAnswer'), chat.indexOf('async function findMap'))
    // Looked at as it comes, and at a run that hit the length limit, never
    // at one the model ended itself.
    assert.match(read, /if \(\(!result\.done \|\| result\.message\.finish === 'length'\) && looked - checkedAt >= AI_REPEAT_CHECK_CHARS\) \{/)
    assert.match(read, /const repeated = stopAIRepeat\(result\.message\) as AIMessage \| null\n\s+if \(repeated\) \{\n\s+updateMessages\(\(current\) => current\.map\(\(message\) => message\.id === run\.answerId \? repeated : message\)\)\n\s+if \(!result\.done\) void call\(RPC_AI_CHAT_CANCEL, \{ streamId: run\.streamId \}\)\.catch\(\(\) => \{\}\)\n\s+return\n/)
    // Before it is drawn: the repeats are never shown.
    assert.ok(read.indexOf('stopAIRepeat(result.message)') < read.indexOf('? result.message : message'))
    const bubble = chat.slice(chat.indexOf('function AnswerBubble'), chat.indexOf('function describeEmptyState'))
    assert.match(bubble, /\{message\.status === 'done' && message\.finish === 'repeat' && \([\s\S]{0,300}\{t\('Stopped: the model kept repeating itself\.'\)\}/)
    // With nothing kept, Try again is there to ask again.
    assert.match(bubble, /t\('Stopped: the model kept repeating itself\.'\)\}<\/Text>\n\s+\{message\.content === '' && isLast && canAsk && \(\n\s+<Pressable accessibilityRole='button' hitSlop=\{8\} onPress=\{onRetry\}>/)
    // Its site, if it names one, is not shown under a cut answer.
    assert.match(bubble, /message\.status === 'done' && !cut \? siteOf\(message\.content\) : null/)
  })

  test('tries to turn AI on again when Try again is pressed', () => {
    const again = chat.slice(chat.indexOf('function tryAgain'), chat.indexOf('}', chat.indexOf('function tryAgain')))
    assert.match(again, /retriedRef\.current = false\n\s+void refreshStatus\(\)/)
    assert.equal((chat.match(/availability === 'error' \? tryAgain : onOpenSettings/g) || []).length, 2)
  })
})

describe('Settings > Local AI', () => {
  test('is a page of its own in Settings, called Local AI', () => {
    assert.match(settingsScreen, /\| 'ai'\n/)
    assert.match(settingsScreen, /id: 'ai',\n {4}title: msg\('Local AI'\),/)
    assert.match(settingsScreen, /<AISettings\s+aiRevision=\{props\.aiRevision\}\s+onCallRpc=\{props\.onCallRpc\}\s+onOpenUrl=\{openUrl\}/)
  })

  test('scans with the camera the way Link Device does, and pastes as well', () => {
    assert.match(settings, /const \[permission, requestPermission\] = useCameraPermissions\(\)/)
    assert.match(settings, /barcodeScannerSettings=\{\{ barcodeTypes: \['qr'\] \}\}/)
    assert.match(settings, /if \(scanHandledRef\.current\) return\n\s+scanHandledRef\.current = true/)
    assert.match(settings, /<SafeAreaProvider initialMetrics=\{initialWindowMetrics\}>/)
    assert.match(settings, /const parsed = parseAIMeshCode\(await Clipboard\.getString\(\)\)/)
  })

  test('only an aimesh1 code goes to the backend', () => {
    const join = settings.slice(settings.indexOf('async function join ('), settings.indexOf('function confirmLeave'))
    assert.ok(join.indexOf('parseAIMeshCode(text)') < join.indexOf('RPC_AI_JOIN'))
    assert.match(join, /call\(RPC_AI_JOIN, \{ code: parsed\.code \}\)/)
  })

  test('asks before leaving', () => {
    assert.match(settings, /Alert\.alert\(\s+t\('Leave this mesh\?'\)/)
    assert.match(settings, /\{ text: t\('Leave'\), style: 'destructive', onPress: \(\) => \{ void leave\(mesh\) \} \}/)
  })

  // Left, the line under Lend this phone still said the other devices
  // could use the model here.
  test('says lending reaches the person\'s devices only while the phone is in a mesh', () => {
    assert.match(settings, /const lendingNote = local \? describeAILending\(local, \{ inMesh: meshes\.length > 0, tablet \}\) : ''/)
  })

  test('keeps the switch where the person put it', () => {
    const enable = settings.slice(settings.indexOf('async function setEnabled'), settings.indexOf('async function openScanner'))
    assert.match(enable, /if \(!enabled\) saveAISetting\(false\)/)
    assert.match(enable, /if \(reply\?\.ok && enabled\) \{\s+saveAISetting\(true\)\s+await sendAIConfig\(call\)/)
    assert.match(enable, /call\(RPC_AI_ENABLE, aiEnablePayload\(enabled\)\)/)
  })

  test('says where prompts go, and reads the status every few seconds while open', () => {
    assert.match(settings, /\{aiPromptsLine\(\{ publicMesh: phoneSettings\.publicUse === true, reach: true, tablet \}\)\}/)
    // Where the mesh works is said in Settings only: AI Chat's line stays short.
    assert.doesNotMatch(chat, /aiPromptsLine\(\{[^}]*reach/)
    // With AI off the page read "Prompts run on this phone or on the devices
    // in your mesh." under a switch that was off: only with AI on.
    assert.match(settings, /\{enabled && \(\s+<Text style=\{\[styles\.footer[^\n]*\n\s+\{aiPromptsLine\(/)
    assert.match(settings, /const STATUS_REFRESH_MS = 5000/)
    assert.match(settings, /\}, \[aiRevision, refresh\]\)/)
  })
})

test('the app never loads the AI mesh SDK itself: the backend runs it', async () => {
  const root = new URL('../../app/', import.meta.url)
  const files = (await readdir(root, { recursive: true })).filter((name) => /\.(?:ts|tsx|mjs)$/.test(name) && name !== 'app.bundle.mjs')
  for (const name of files) {
    assert.doesNotMatch(await readFile(new URL(name, root), 'utf8'), /(?:from|import\(|require\()\s*['"]@p2plabs\/peer-llm/, name)
  }
})

describe('Settings > Local AI, as on the desktop', () => {
  // No logo picture in Settings: the plain robot of the home bar, and the
  // row says what it opens.
  test('opens Local AI Chat by that name, with the plain robot', () => {
    assert.match(settings, /icon=\{RobotIcon\}\n\s+title=\{t\('Open Local AI Chat'\)\}\n\s+onPress=\{\(\) => onOpenUrl\(AI_APP_URL\)\}/)
    assert.match(settings, /const AI_APP_URL = getRuntimeAppUrl\('ai'\)/)
    assert.doesNotMatch(settings, /Open the AI app|AIChatLogo|ai-chat\.svg/)
    assert.doesNotMatch(models, /AIChatLogo|ai-chat\.svg/)
    assert.match(models, /<RobotIcon width=\{20\} height=\{20\} color=\{muted\} \/>/)
  })

  // Lines the page is clearer without, and room under headings.
  test('leaves out the lines about checking files and where new chats start', () => {
    assert.doesNotMatch(models, /PeerSky checks each file before it uses it|New chats in AI Chat start with the one checked/)
    assert.match(models, /subhead: \{ fontSize: 12, fontWeight: '800', letterSpacing: 0\.3, paddingBottom: 8,/)
  })

  test('folds the public mesh away until it is opened or on, with the desktop\'s two labels, the count and its devices', () => {
    assert.match(settings, /const \[publicOpen, setPublicOpen\] = useState\(\(\) => phoneSettings\.publicUse \|\| phoneSettings\.publicServe\)/)
    assert.match(settings, /accessibilityState=\{\{ expanded: publicOpen \}\}/)
    const open = settings.slice(settings.indexOf('{publicOpen && ('), settings.indexOf("<SettingsSection title={t('Memory')}>"))
    assert.match(open, /title=\{t\('Use public devices when mine can\\'t'\)\}/)
    assert.match(open, /title=\{t\('Run requests for others'\)\}/)
    assert.match(open, /\{status\.publicMesh\.connected && \(/)
    assert.match(open, /describeAIPublicMesh\(status\.publicMesh\)/)
    assert.match(open, /\{listSearch\('public', strangers\)\}\n\s+\{strangers\.rows\.map\(\(device: AIStranger\) => markableRow\(device[\s\S]*?\{listMore\('public', strangers\)\}/)
    assert.match(settings, /const strangers = listView\('public', status\?\.strangers \?\? \[\], aiStrangerLabel\)/)
    assert.doesNotMatch(settings, /Use strangers\\' devices when mine can|Run prompts for strangers/)
  })

  test('lets each device, the person\'s own or a stranger\'s, be set to Prefer, Auto or Never use', () => {
    assert.match(settings, /call\(RPC_AI_CONFIGURE, \{ mark: \{ id, mark \} \}\)/)
    assert.match(settings, /options=\{aiDeviceMarkChoices\(\{ tablet \}\)\}/)
    assert.match(settings, /selected=\{device\.mark \|\| 'normal'\}/)
    assert.match(settings, /const view = listView\(mesh\.id, meshDevices, aiDeviceLabel\)/)
    // An offline device of the person's: Remove from list, under its choices.
    assert.match(settings, /forget: device\.offline === true/)
    assert.match(settings, /\{open && row\.forget === true && \(\n\s+<AIRow\n\s+danger[\s\S]*?title=\{t\('Remove from list'\)\}[\s\S]*?onPress=\{\(\) => \{ void forgetDevice\(device\.id\) \}\}/)
    assert.match(settings, /call\(RPC_AI_CONFIGURE, \{ forget: \{ id \} \}\)/)
    assert.match(settings, /device\.peerLlm \? 'peer-llm' : ''/)
    assert.match(settings, /\{listSearch\(mesh\.id, view\)\}\n\s+\{view\.rows\.map\(\(device: AIDevice, index: number\) => markableRow\(device[\s\S]*?\{listMore\(mesh\.id, view\)\}/)
  })

  test('finds models on Hugging Face as you type, GGUF only, and downloads only one that fits', () => {
    assert.match(models, /call\(RPC_AI_MODEL_FIND, \{ op: 'search', query: text \}\)/)
    assert.match(models, /call\(RPC_AI_MODEL_FIND, \{ op: 'files', repo \}\)/)
    assert.match(models, /placeholder=\{t\('Model name, such as qwen or gemma'\)\}/)
    assert.match(models, /disabled=\{!file\.fits \|\| repo\.gated \|\| budget <= 0\}/)
    assert.match(models, /\{words\.recommended\}/)
    assert.match(models, /<SmallButton label=\{t\('Stop'\)\} onPress=\{\(\) => onCancel\(model\.id\)\} \/>/)
    assert.match(settings, /call\(RPC_AI_MODEL_DOWNLOAD, 'id' in target \? \{ id: target\.id \} : \{ repo: target\.repo, file: target\.file \}\)/)
  })

  test('picks the model new chats start with, Automatic unless one is checked', () => {
    assert.match(models, /title=\{t\('Automatic'\)\}/)
    assert.match(models, /onPress=\{\(\) => onChoose\(model\.id\)\}/)
    assert.match(settings, /const next = \{ \.\.\.readAISettings\(\), model: id \}/)
    assert.match(chat, /modelId: \{ current: stored \? stored\.modelId : readAISettings\(\)\.model \}/)
  })

  test('Clear AI memory takes the past chats too', () => {
    assert.match(settings, /void getAIMemory\(\)\.clear\(\)\n\s+void getAIChatHistory\(\)\.clear\(\)/)
  })
})

// A wrong code pasted under Join, far down the page, seemed to do nothing:
// the line that said why was at the top, out of sight. So was why a
// download or a switch failed.
describe('Settings > Local AI says what happened where it can be seen', () => {
  test('the line at the top is brought into view each time it says something new', () => {
    assert.match(settings, /const reveal = useSettingsReveal\(\)\n\s+const bannerRef = useRef<View>\(null\)\n\s+useEffect\(\(\) => \{\n\s+if \(error\) reveal\(bannerRef\.current\)\n\s+\}, \[error, reveal\]\)/)
    assert.match(settings, /<View ref=\{bannerRef\} collapsable=\{false\}>\n\s+\{\(error \|\| statusError\) && \(\n\s+<Banner kind='error'/)
    // Each try clears the last line first, so the same words said again are new.
    assert.match(settings, /async function join \(text: string\) \{[\s\S]{0,400}setBusy\('join'\)\n[^\n]*\n\s+setError\(null\)\n\s+setNotice\(null\)/)
  })
})

describe('Settings > Local AI\'s models', () => {
  // A model asked for from far down the page, or from a search, showed
  // nothing for it: its progress bar was up under Downloading, out of sight.
  // The desktop goes there.
  test('goes up to a new download\'s progress bar, unless it is on screen already', async () => {
    const ui = await read('app/settings/SettingsUI.tsx')
    assert.match(ui, /export type SettingsReveal = \(target: View \| null, options\?: \{ ifHidden\?: boolean \}\) => void/)
    const start = settingsScreen.indexOf('const reveal = useCallback<SettingsReveal>')
    assert.ok(start > 0)
    const reveal = settingsScreen.slice(start, settingsScreen.indexOf('}, [])', start))
    assert.match(reveal, /if \(!ifHidden \|\| !page\) \{\n\s+scroll\(\)\n\s+return\n\s+\}/)
    assert.match(reveal, /if \(y < pageY \|\| y \+ height > pageY \+ pageHeight\) scroll\(\)/)

    assert.match(models, /function startDownload \(target: ModelDownload, id: string\) \{\n\s+showDownloadRef\.current = id\n[^\n]*\n\s+Keyboard\.dismiss\(\)\n\s+onDownload\(target\)/)
    assert.match(models, /onPress=\{\(\) => startDownload\(\{ id: model\.id \}, model\.id\)\}/)
    assert.match(models, /startDownload\(\{ repo, file: file\.file, [^\n]+\}, file\.id\)/)
    assert.match(models, /<View ref=\{downloadsRef\} collapsable=\{false\}>\n\s+<Text style=\{\[styles\.subhead, \{ color: muted \}\]\}>\{t\('Downloading'\)\}<\/Text>/)
    assert.match(models, /onLayout=\{\(\) => showDownload\(model\)\}/)
    const show = models.slice(models.indexOf('function showDownload ('), models.indexOf('const text = isDark'))
    assert.match(show, /if \(showDownloadRef\.current !== model\.id \|\| model\.download\?\.state === 'failed'\) return/)
    assert.match(show, /showDownloadRef\.current = null\n\s+reveal\(downloadsRef\.current, \{ ifHidden: true \}\)/)
    // Try again on a row already under Downloading leaves the page as it is.
    assert.match(models, /<SmallButton primary label=\{t\('Try again'\)\} onPress=\{\(\) => onDownload\(\{ id: model\.id \}\)\} \/>/)
  })

  // Nothing showed where to type: the box was a grey fill on a white page.
  test('draws the search box with a border you can see, in light and dark', () => {
    assert.match(models, /search: \{ backgroundColor: '#f7f9fc', borderColor: '#c3cddb', borderRadius: 10, borderWidth: 1,/)
    assert.match(models, /search: \{ backgroundColor: BROWSER_PALETTES\.dark\.button, borderColor: '#52525b',/)
  })

  // What the phone says it can give a model, so a phone offered nothing
  // shows why.
  test('says how much memory the phone can give a model now', () => {
    assert.match(models, /\{budget > 0 && \(\n\s+<Text style=\{\[styles\.note, \{ color: muted \}\]\}>\{words\.memory\(formatAIModelSize\(budget\)\)\}<\/Text>/)
  })

  // On an iPad the list said "Recommended for this phone", and the page
  // around it "This phone" and "Lend this phone".
  test('Local AI says this device on an iPad or an Android tablet', async () => {
    const lists = {
      'app/settings/AIModels.tsx': models,
      'app/settings/AIVoice.tsx': await read('app/settings/AIVoice.tsx'),
      'app/ai/AIFirstModels.tsx': await read('app/ai/AIFirstModels.tsx')
    }
    for (const [file, source] of Object.entries(lists)) {
      assert.match(source, /const words = aiDeviceWords\(isTablet\(\)\)/, file)
      assert.match(source, /import \{ isTablet \} from '\.\.\/tablet'/, file)
      // No phone of its own left on screen: each word comes from the one place.
      assert.doesNotMatch(source, /\bt\('[^']*\bphone\b[^']*'/i, file)
    }
    assert.match(models, /model\.recommended \? words\.bestFit : words\.fits/)
    assert.match(models, /\{file\.fits \? words\.fits : words\.tooBig\}/)
    assert.match(models, /accessibilityLabel=\{words\.on\}/)
    assert.match(lists['app/settings/AIVoice.tsx'], /note=\{pack\.id === recommended \? words\.recommended :/)
    assert.match(lists['app/ai/AIFirstModels.tsx'], /\{words\.downloadsOnce\}/)
    // The whole page takes its words from the one place, once a render.
    assert.match(settings, /const tablet = isTablet\(\)\n\s+const words = aiDeviceWords\(tablet\)/)
    assert.match(settings, /<SettingsSection title=\{words\.title\}>/)
    assert.match(settings, /t\('Remove \{name\}\?', \{ name: model\.name \}\),\n\s+words\.removed,/)
    assert.match(settings, /<SettingsSection title=\{words\.section\}>\n\s+<View style=\{styles\.switchRow\}>\n\s+<SettingCopy\n\s+title=\{t\('Use AI'\)\}\n\s+description=\{words\.use\}/)
    assert.match(settings, /title=\{words\.lend\}/)
    assert.match(settings, /accessibilityLabel=\{words\.lend\}/)
    assert.match(settings, /description=\{words\.strangers\}/)
    assert.match(settings, /description=\{words\.remember\}/)
    assert.match(settings, /t\('Clear AI memory\?'\),\n\s+words\.clearMemory,/)
    assert.match(settings, /options=\{aiDeviceMarkChoices\(\{ tablet \}\)\}/)
    assert.match(settings, /aiMeshMemoryText\(status, \{ on: phoneSettings\.shareMemory, tablet \}\)/)
    assert.doesNotMatch(settings, /\bt\('[^']*\bphone\b/i)
    // Settings' own list names the page the same way.
    assert.match(settingsScreen, /tabletDescription: msg\('Chat with models on this device and your other devices'\)/)
    assert.match(settingsScreen, /const description = tKey\(tablet && page\.tabletDescription \? page\.tabletDescription : page\.description\)/)
    // Where an answer ran, in AI Chat and an agent's chat.
    assert.match(chat, /where=\{describeAIAnswerLine\(item\.model, item\.route, devices, \{ tablet \}\)\}/)
    assert.match(chat, /describeAIModelDevices\(selectedModel, \{ tablet \}\)/)
    assert.match(chat, /describeAIModelDevices\(model, \{ tablet \}\)/)
    assert.match(chat, /aiPromptsLine\(\{ publicMesh: status\?\.local\?\.settings\?\.publicUse === true, tablet \}\)/)
    assert.match(await read('app/ai/AgentChat.tsx'), /\}, \[\], \{ tablet: isTablet\(\) \}\)/)
    // One check for the whole app (app/tablet.ts), none of AI's own.
    assert.doesNotMatch(await read('app/ai/device-state.ts'), /Tablet|Dimensions/)
  })
})

describe('AI Chat on a phone in the hand', () => {
  // On its side, a picture in the box with its note under it left the chat
  // a strip with the tip of the logo in it.
  test('the files in the box and their note go side by side on a phone held sideways', () => {
    assert.match(chat, /const \{ sideways: filesBeside, typing: typingSideways \} = usePhoneSideways\(\)/)
    const files = chat.slice(chat.indexOf('{/* Files in the box wait for the next message'), chat.indexOf('{editing && <EditingBar'))
    assert.match(files, /\{\(\(attachments\.length > 0 && !editing\) \|\| fileNote !== ''\) && \(\n\s+<View style=\{filesBeside \? \[styles\.filesBeside, \{ borderTopColor: colors\.border \}\] : null\}>/)
    assert.match(files, /style=\{\[styles\.chipsRow, filesBeside \? styles\.chipsBeside : \{ borderTopColor: colors\.border \}\]\}/)
    assert.match(files, /style=\{\[styles\.fileNote, filesBeside \? styles\.fileNoteBeside : \{ borderTopColor: colors\.border \}, \{ color: colors\.muted \}\]\}/)
    // A row, with half of it always the note's.
    assert.match(chat, /filesBeside: \{ alignItems: 'center', borderTopWidth: StyleSheet\.hairlineWidth, flexDirection: 'row' \}/)
    assert.match(chat, /chipsBeside: \{ borderTopWidth: 0, flexShrink: 1, maxWidth: '50%' \}/)
    assert.match(chat, /fileNoteBeside: \{ borderTopWidth: 0, flex: 1 \}/)
  })

  // Typing on its side, the header left the keyboard no room for the files
  // and the box: the box, Send and a long message's last line went behind it.
  // What room is left shows no cut piece of a new chat's welcome.
  test('typing on a phone held sideways, AI Chat\'s and an agent\'s header and welcome step aside', async () => {
    const keyboard = await read('app/use-keyboard-visible.ts')
    assert.match(keyboard, /export function usePhoneSideways \(\) \{\n {2}const keyboardVisible = useKeyboardVisible\(\)\n {2}const sideways = isPhoneSideways\(useWindowDimensions\(\)\)\n {2}return \{ sideways, typing: sideways && keyboardVisible \}\n\}/)
    assert.match(chat, /<View ref=\{headerTargetRef\} collapsable=\{false\} style=\{\[styles\.header, \{ borderBottomColor: colors\.border \}, typingSideways \? styles\.aside : null\]\}>/)
    const agentChat = await read('app/ai/AgentChat.tsx')
    assert.match(agentChat, /const \{ typing: typingSideways \} = usePhoneSideways\(\)/)
    assert.match(agentChat, /<View style=\{\[styles\.header, \{ borderBottomColor: colors\.border \}, typingSideways \? styles\.aside : null\]\}>/)
    for (const screen of [chat, agentChat]) {
      assert.match(screen, /<ScrollView contentContainerStyle=\{\[styles\.welcome, typingSideways \? styles\.aside : null\]\} keyboardShouldPersistTaps='handled'>/)
      assert.match(screen, /aside: \{ display: 'none' \}/)
    }
  })

  // In a new chat the ghost takes room at the top, and "Picks a model for
  // each question" was cut to "Picks a model for each quest...": on every
  // new chat on a narrow phone, and in any chat in a longer language.
  test('the line under the model wraps to a second line instead of being cut off', () => {
    const header = chat.slice(chat.indexOf('ref={modelTargetRef}'), chat.indexOf('{/* Only in a new, empty chat, as on the desktop. */}'))
    assert.match(header, /<Text numberOfLines=\{2\} style=\{\[styles\.modelWhere, \{ color: colors\.muted \}\]\}>\n\s+\{incognito \? t\('Incognito chat'\) : modelPlace\}/)
    // The model's name stays one line: a name can be 128 characters long.
    assert.match(header, /<Text numberOfLines=\{1\} style=\{\[styles\.modelName, \{ color: colors\.text \}\]\}>/)
  })

  // "Picks a model for each question" sat right on the line under the
  // header, and on two lines it touched it: the header has room above and
  // under it, in AI Chat's own chats and an agent's.
  test('the line under the model has room around it', async () => {
    const agent = await read('app/ai/AgentChat.tsx')
    for (const [file, copy, where] of [[chat, 'modelCopy', 'modelWhere'], [agent, 'agentCopy', 'agentWhere']]) {
      assert.match(file, /\n {2}header: \{ alignItems: 'center', borderBottomWidth: 1, flexDirection: 'row', gap: 2, minHeight: 58, paddingHorizontal: 6, paddingVertical: 6 \},/)
      assert.match(file, new RegExp(`\\n {2}${copy}: \\{ flexShrink: 1, gap: 2 \\},`))
      assert.match(file, new RegExp(`\\n {2}${where}: \\{ fontSize: 12, fontWeight: '600', lineHeight: 16 \\},`))
    }
  })

  // "Peer to peer, explained" in Arabic, or any title with large text, was
  // cut to its first words on the first screen a person sees.
  test('a card\'s title wraps to a second line instead of being cut off', () => {
    assert.match(chat, /<Text numberOfLines=\{2\} style=\{\[styles\.startCardTitle, \{ color: colors\.text \}\]\}>\{suggestion\.title\}<\/Text>/)
  })

  test('a settings button in AI Chat opens Settings > Local AI', () => {
    const header = chat.slice(chat.indexOf("accessibilityLabel={t('New chat')}"), chat.indexOf('{empty\n'))
    assert.match(header, /accessibilityLabel=\{t\('Local AI settings'\)\}\n\s+accessibilityRole='button'\n\s+hitSlop=\{6\}\n[^\n]+\n\s+onPress=\{onOpenSettings\}\n\s+>\n\s+<GearIcon/)
  })

  // Upside down, the list was pulled along as the answer under it grew.
  test('the messages follow an answer only while the list is at its end', async () => {
    const list = chat.slice(chat.indexOf('<FlatList\n'), chat.indexOf("{notice !== '' && ("))
    assert.doesNotMatch(list, /\binverted\b/)
    assert.match(list, /data=\{messages\}/)
    // Nothing moves the list to its end while the person's finger is on it
    // or it glides from their swipe, and a scroll made in code is never
    // answered with another (list-follow.mjs createListFollow, the same
    // follower agent chats use; test/platform/ai-list-follow.test.mjs).
    assert.match(chat, /const \{ listRef, away, list \} = useListFollow<AIMessage>\(answering\)/)
    assert.match(list, /\{\.\.\.list\.props\}/)
    assert.doesNotMatch(chat, /onMomentumScrollEnd|onScrollBeginDrag|touchingRef|releaseRef/)
    // The end is the scroll view's own, not FlatList's guess from its cells.
    const hook = await read('app/ai/ListFollow.tsx')
    assert.match(hook, /const scroll = listRef\.current\?\.getNativeScrollRef\(\)[^\n]*\n\s+if \(typeof scroll\?\.scrollToEnd === 'function'\) scroll\.scrollToEnd\(\{ animated: false \}\)/)
    // Scrolled up, a button leads back to the newest.
    assert.match(list, /\{away && <ToLatest colors=\{colors\} onPress=\{list\.toEnd\} \/>\}/)
    assert.match(hook, /accessibilityLabel=\{t\('Go to the latest'\)\}/)
    // A new question is read from its end again.
    const send = chat.slice(chat.indexOf('function sendQuestion'), chat.indexOf('async function send ()'))
    assert.match(send, /list\.follow\(\)/)
  })

  // Stopped, or cut off by leaving: what was written stays, quietly marked,
  // with Try again, and it is saved while it comes.
  test('a stopped answer keeps its words, says Stopped quietly and offers Try again', () => {
    const bubble = chat.slice(chat.indexOf('function AnswerBubble'), chat.indexOf('function describeEmptyState'))
    assert.match(bubble, /\{message\.status === 'stopped' && \(\n(?:\s+\/\/[^\n]*\n)+\s+<View style=\{styles\.stoppedRow\}>\n\s+<Text style=\{\[styles\.note, \{ color: colors\.muted \}\]\}>\{t\('Stopped'\)\}<\/Text>\n\s+\{isLast && canAsk && \(\n\s+<Pressable accessibilityRole='button' hitSlop=\{8\} onPress=\{onRetry\}>/)
    assert.doesNotMatch(chat, /⚠/)
    assert.match(chat, /if \(Date\.now\(\) - savedAtRef\.current > SAVE_WHILE_ANSWERING_MS\) \{\n\s+savedAtRef\.current = Date\.now\(\)\n\s+saveChat\(\)/)
    assert.match(chat, /if \(state !== 'active'\) saveChat\(\)/)
  })

  // Leaving PeerSky mid-answer showed "The answer was cut off" in red, while
  // Stop and leaving the AI app show a quiet Stopped.
  test('an answer cut off by leaving PeerSky reads as stopped, with Try again', () => {
    // The run notes the leave, and its reads and ends go by it.
    assert.match(chat, /const leaving = AppState\.addEventListener\('change', \(state\) => \{\n\s+if \(run\.stopped\) return\n\s+if \(state === 'background'\) run\.left = true\n\s+if \(state !== 'active'\) saveChat\(\)/)
    assert.match(chat, /pictureJob: '', left: false \}/)
    const read = chat.slice(chat.indexOf('async function readAnswer'), chat.indexOf('async function findMap'))
    assert.match(read, /applyAIChatRead\(answer, reply, from, \{ left: run\.left \}\)/)
    const fail = chat.slice(chat.indexOf('function failAnswer'), chat.indexOf('async function visionModels'))
    assert.match(fail, /run\.left && isAIStopCode\(code, \{ left: true \}\)\n\s+\? stopAIAnswer\(current, run\.answerId\)\n\s+: failAIAnswer\(current, run\.answerId, code, reason, detail\)/)
    // A start the mesh turned down, and a picture, end the same way.
    assert.match(chat, /failAnswer\(run, reply\?\.code, aiNoRouteReason\(reply\), reply\)/)
    assert.match(chat, /default:\n\s+failAnswer\(run, outcome\.code\)/)
    assert.doesNotMatch(chat, /failAIAnswer\(current, answerId, (reply\?\.code|outcome\.code)/)
  })

  // Try again under an answer did nothing while no model could answer:
  // the device that answered went offline, and the phone had none.
  test('Try again shows only while a model can answer, and the bar under the chat says why not', () => {
    assert.match(chat, /<AnswerBubble\n\s+busy=\{answering \|\| editing !== null\}\n\s+canAsk=\{!notReady\}/)
    const bubble = chat.slice(chat.indexOf('function AnswerBubble'), chat.indexOf('function describeEmptyState'))
    // Stopped, failed, stopped for repeating itself with no words, or a
    // whole answer's own Try again.
    assert.match(bubble, /\{t\('Stopped'\)\}<\/Text>\n\s+\{isLast && canAsk && \(\n\s+<Pressable accessibilityRole='button' hitSlop=\{8\} onPress=\{onRetry\}>/)
    assert.match(bubble, /\{describeAIError\(message\.error, message\.reason, message\)\}<\/Text>\n\s+\{isLast && canAsk && \(\n\s+<Pressable accessibilityRole='button' hitSlop=\{8\} onPress=\{onRetry\}>/)
    assert.match(bubble, /\{t\('Stopped: the model kept repeating itself\.'\)\}<\/Text>\n\s+\{message\.content === '' && isLast && canAsk && \(\n\s+<Pressable accessibilityRole='button' hitSlop=\{8\} onPress=\{onRetry\}>/)
    assert.match(bubble, /<MessageActions busy=\{busy \|\| !canAsk\} colors=\{colors\} text=\{message\.content\} onReport=\{onReport\}/)
    assert.equal((bubble.match(/onPress=\{onRetry\}/g) || []).length, 3)
    // Asked anyway, it still does nothing.
    assert.match(chat, /function retry \(answerId: string\) \{\n\s+if \(runRef\.current \|\| models\.length === 0\) return/)
    // Why: the bar shows whenever no model can answer, with its way on.
    assert.match(chat, /const notReady = availability !== 'ready'/)
    assert.match(chat, /const notice = notReady \? describeNotice\(availability, status\) : ''/)
    assert.match(chat, /case 'no-models':\n\s+return t\('No models yet'\)/)
  })

  test('a map that did not load still shows its place, and a map is saved with its chat', () => {
    // A question for places around the person: its map is of where they
    // said they are, which the backend found in the chat.
    const ask = chat.slice(chat.indexOf('async function ask ('), chat.indexOf('async function askForPicture'))
    assert.match(ask, /run\.streamId = reply\.streamId\n\s+if \(typeof reply\.place === 'string' && reply\.place\.trim\(\)\) \{\n\s+run\.question = reply\.place\.slice\(0, 200\)\n\s+run\.reply = true\n\s+\}\n\s+if \(search && run\.question && !withFiles && !linked && !help\) void findMap\(answerId, run\.question, run\.reply\)/)
    const find = chat.slice(chat.indexOf('async function findMap'), chat.indexOf('async function ask ('))
    assert.match(find, /map = reply\?\.ok \? shapeAIMap\(reply\.map\) : null/)
    assert.match(find, /updateMessages\([^\n]+\{ \.\.\.message, map \}[^\n]+\n\s+saveChat\(\)/)
    // Opened again, a chat asks OpenStreetMap for nothing.
    const open = chat.slice(chat.indexOf('function openChat'), chat.indexOf('function confirmDelete ('))
    assert.match(open, /getAIChatHistory\(\)\.get\(id\)/)
    assert.doesNotMatch(open, /findMap|RPC_AI_WEB/)
    // A map with coordinates says a maps app may open it, one without
    // promises DuckDuckGo Maps only.
    assert.match(sourcesView, /const inApps = aiMapApps\(map, Platform\.OS\)\.length > 0/)
    assert.match(sourcesView, /accessibilityHint=\{inApps \? t\('Opens it in a maps app or in DuckDuckGo Maps'\) : t\('Opens it in DuckDuckGo Maps'\)\}/)
    assert.match(sourcesView, /map\.failed\n\s+\? \(inApps \? t\('The map could not be loaded from OpenStreetMap\. Tap to open it in a maps app or in DuckDuckGo Maps\.'\) : t\('The map could not be loaded from OpenStreetMap\. Tap to open it in DuckDuckGo Maps\.'\)\)\n\s+: \(inApps \? t\('Tap to open it in a maps app or in DuckDuckGo Maps\.'\) : t\('Tap to open it in DuckDuckGo Maps\.'\)\)/)
    // The app first, by Linking (no app listed ahead, so no native change),
    // DuckDuckGo Maps in a tab when none takes it.
    assert.match(sourcesView, /openAIMap\(map, \{ os: Platform\.OS, openApp: \(link: string\) => Linking\.openURL\(link\), openWeb: onOpenUrl \}\)/)
    assert.match(sourcesView, /onPress=\{open\}/)
    assert.doesNotMatch(sourcesView, /canOpenURL/)
  })

  test('a personal ask is asked about first, unsearched, and answered in the turn after', () => {
    const ask = chat.slice(chat.indexOf('async function ask ('), chat.indexOf('async function askForPicture'))
    assert.match(ask, /: before\?\.asked === true\n\s+\? 'answer'\n\s+: asker\?\.ask === true \|\| aiNeedsDetails\(question\) \? 'first' : ''/)
    assert.match(ask, /if \(askMode === 'first'\) \{\n\s+run\.auto = false\n\s+search = false/)
    assert.match(chat, /sendQuestion\(suggestion\.prompt, webSearch, \[\], \{ askFirst: suggestion\.ask \}\)/)
    // The turn that answers it carries the first ask (about), and only
    // that turn: its reply may name a place, searched and mapped as one.
    assert.match(ask, /const about = askMode === 'answer' \? \(history\[history\.length - 3\]\?\.content \|\| ''\)\.slice\(0, AI_MAX_PROMPT_CHARS\) : ''\n\s+run\.reply = about !== ''/)
    assert.match(ask, /\.\.\.\(about \? \{ about \} : \{\}\)/)
    // The reply itself ("at home, 20 minutes a day") is not sent as a
    // search, the globe on or off: only one that clearly needs the web is
    // searched, where a small model listed the pages found in place of the
    // plan that was asked for.
    assert.match(ask, /fromMemory \|\| help \? \{\} : search && askMode !== 'answer' \? \{ search: true, locale: getLanguage\(\) \} : \{ autoSearch: true, locale: getLanguage\(\) \}\)/)
    assert.match(chat, /op: 'map', question, locale: getLanguage\(\), \.\.\.\(answersWhere \? \{ reply: true \} : \{\}\)/)
  })

  test('with no model yet, AI Chat lists the ones that fit this phone, a tap from downloading', async () => {
    assert.match(chat, /\{firstModels\.length > 0 && \(\n\s+<AIFirstModels call=\{call\} colors=\{colors\} models=\{firstModels\} onChanged=\{\(\) => \{ void refreshStatus\(\) \}\} \/>/)
    assert.match(chat, /const firstModels = notReady && availability !== 'off' && availability !== 'error' && status\?\.local\?\.engine === true/)
    const first = await read('app/ai/AIFirstModels.tsx')
    assert.match(first, /call\(RPC_AI_MODEL_DOWNLOAD, \{ id: model\.id \}\)/)
    assert.match(first, /t\('Download over mobile data\?'\)/)
    assert.match(first, /aiDownloadPercent\(job\)/)
    assert.match(first, /setInterval\(onChanged, 1000\)/)
  })

  // iOS put a pending autocorrection back into the box just after it was
  // emptied: "where is pune" was sent and "Where is Pune" sat there again.
  test('the message box stays empty after a message is sent', () => {
    assert.match(chat, /function clearComposer \(\) \{\n\s+sentAtRef\.current = Date\.now\(\)\n\s+setComposer\(''\)\n\s+composerRef\.current\?\.clear\(\)/)
    assert.match(chat, /if \(text !== '' && Date\.now\(\) - sentAtRef\.current < SENT_ECHO_MS\) \{\n\s+composerRef\.current\?\.clear\(\)\n\s+return/)
    assert.match(chat, /if \(sendQuestion\(question, webSearch\)\) clearComposer\(\)/)
  })

  test('a tap on the Local AI widget puts the cursor in the message box, once', () => {
    assert.match(chat, /if \(focusRequest <= focusHandled \|\| !status\) return\n\s+focusHandled = focusRequest/)
    // The focus is not cancelled when the status is read again, which
    // happens as PeerSky comes to the front: the tap did nothing then.
    const focus = chat.slice(chat.indexOf('if (focusRequest <= focusHandled'), chat.indexOf('}, [focusRequest, status])'))
    assert.match(focus, /setTimeout\(\(\) => \{ if \(mountedRef\.current\) composerRef\.current\?\.focus\(\) \}, 350\)/)
    assert.doesNotMatch(focus, /clearTimeout/)
    assert.match(chat, /<TextInput\n\s+key=\{[^\n]+\}\n\s+ref=\{composerRef\}\n\s+accessibilityLabel=\{t\('Message'\)\}/)
  })
})

describe('the home screen\'s search bar', () => {
  // No colored logo and no blue line: the plain robot of Settings, a light
  // bar and a soft shadow, in light and dark.
  test('a light bar with the plain robot, a soft shadow and no line around it', () => {
    assert.match(homeSearch, /import RobotIcon from '\.\.\/\.\.\/assets\/icons\/robot\.svg'/)
    assert.match(homeSearch, /<RobotIcon width=\{22\} height=\{22\} color=\{palette\.mutedText\} \/>/)
    assert.doesNotMatch(homeSearch, /AIChatLogo|ai-chat\.svg/)
    assert.doesNotMatch(homeSearch, /borderWidth|borderColor/)
    assert.match(homeSearch, /light: \{ backgroundColor: '#ffffff', shadowColor: '#1f2a44', shadowOpacity: 0\.12 \}/)
    assert.match(homeSearch, /dark: \{ backgroundColor: '#323236', shadowColor: '#000000', shadowOpacity: 0\.4 \}/)
    assert.match(homeSearch, /<View ref=\{targetRef\} collapsable=\{false\} style=\{\[styles\.bar, isDark \? BAR\.dark : BAR\.light\]\}>/)
    assert.match(homeSearch, /placeholder=\{t\('Search or chat with local AI'\)\}/)
  })

  // Typed fast and sent with return, the question went to AI Chat cut short:
  // the text kept in state was a render behind the box.
  test('return asks with the words in the box, not the text a render behind', () => {
    assert.match(homeSearch, /onSubmitEditing=\{\(event\) => ask\(event\.nativeEvent\.text\)\}/)
    assert.doesNotMatch(homeSearch, /onSubmitEditing=\{ask\}/)
    assert.match(homeSearch, /function ask \(typed: string = text\) \{\n\s+const words = typed\.trim\(\)\n\s+if \(!words\) return/)
    assert.match(homeSearch, /onAsk\(words\)/)
  })

  // Tapping the robot only brought up the keyboard, so the only way into AI
  // Chat from home was to type a question and start a chat. It opens the app
  // now, as its own page opens: past chats a tap away, nothing asked.
  test('the robot opens AI Chat itself, with nothing asked', () => {
    const robot = homeSearch.slice(homeSearch.indexOf('<Pressable'), homeSearch.indexOf('<RobotIcon'))
    assert.match(robot, /accessibilityLabel=\{t\('Open Local AI Chat'\)\}/)
    assert.match(robot, /accessibilityRole='button'/)
    assert.match(robot, /onPress=\{\(\) => \{\s+inputRef\.current\?\.blur\(\)\s+onOpenChat\(\)\s+\}\}/)
    assert.doesNotMatch(robot, /focus\(\)|accessibilityElementsHidden|onAsk/)
    assert.match(index, /onAsk=\{askAIFromHome\}\n\s+onOpenChat=\{openAIFromHome\}/)
    const open = index.slice(index.indexOf('function openAIFromHome'), index.indexOf('function openBrowserUrlInNewTab'))
    assert.match(open, /setHomeSearchFocused\(false\)\s+void loadBrowserUrl\(getRuntimeAppUrl\('ai'\)\)/)
    // No question, and the app's welcome still shows the first time.
    assert.doesNotMatch(open, /setAiPendingQuestion|markWelcomeSeen|setAiFocusRequest/)
    // The bar, robot and all, is only there while AI is on.
    assert.match(index, /\{aiSettingOn && \(\n\s+<AIHomeSearch/)
  })
})

describe('pictures AI Chat shows', () => {
  test('stay in memory and are never kept as plain files, but for a moment while copied or saved', async () => {
    const pictures = await read('app/ai/pictures.ts')
    const save = await read('app/peerchat/media-save.ts')
    const shown = pictures.slice(pictures.indexOf('async function checkAndKeep'), pictures.indexOf('export function stopPicture'))
    assert.match(shown, /uri: `data:image\/png;base64,\$\{picture\.png\}`/)
    assert.doesNotMatch(shown, /new File|\.write\(|Directory/)
    // Save writes the copy it hands on, and it goes, with the share sheet's.
    const saving = pictures.slice(pictures.indexOf('export async function savePicture'))
    assert.match(saving, /return await savePeerChatMedia\(\{ uri: file\.uri, fileName \}\)\n {2}\} finally \{\n {4}try \{ if \(dir\.exists\) dir\.delete\(\) \} catch \{\}/)
    assert.match(saving, /new File\(new Directory\(Paths\.cache, SHARE_FOLDER\), fileName\.replace/)
    // What builds before left goes at start and with Clear all P2P data.
    assert.match(index, /useEffect\(\(\) => forgetPictureFiles\(\), \[\]\)/)
    assert.match(pictures, /export const OLD_PICTURES_FOLDER = 'ai-chat-pictures'/)
    assert.match(save, /OPEN_COPIES_FOLDER, 'ai-chat-pictures', 'ai-picture-save'\]/)
  })
})

// Every read of an answer on its way drew every answer in the chat again,
// and every paragraph of each: a long chat cost more with every word.
describe('a word arriving draws only what it changed', () => {
  const row = (over = {}) => ({ canAsk: true, colors: COLORS, icons: ICONS, isLast: false, message: MESSAGE, moved: '', slow: false, split: '', thinkingOpen: false, where: 'Qwen · This phone', onOpenSettings: () => {}, onOpenUrl: () => {}, onRetry: () => {}, onToggleThinking: () => {}, ...over })
  const COLORS = { text: '#000' }
  const ICONS = new Map()
  const MESSAGE = { id: 'a1', role: 'assistant', content: 'Done.', status: 'done' }

  test('an answer above is not drawn again, whatever new functions the screen made', () => {
    assert.equal(sameAIAnswerRow(row(), row()), true)
    // What it shows changed: drawn again.
    assert.equal(sameAIAnswerRow(row(), row({ message: { ...MESSAGE, content: 'Done. More' } })), false)
    for (const change of [{ isLast: true }, { canAsk: false }, { slow: true }, { thinkingOpen: true }, { where: 'Qwen · Studio' }, { moved: 'Went on on Studio' }, { split: 'layers' }, { icons: new Map() }, { colors: { text: '#fff' } }]) {
      assert.equal(sameAIAnswerRow(row(), row(change)), false, JSON.stringify(Object.keys(change)))
    }
    // A prop added later is not ignored by accident.
    assert.equal(sameAIAnswerRow(row(), row({ note: 'new' })), false)
    assert.equal(sameAIAnswerRow(row({ note: 'old' }), row()), false)
    // Only a function in place of a function is passed over.
    assert.equal(sameAIAnswerRow(row({ onRetry: null }), row()), false)
  })

  test('the screen draws answers that way, and their buttons act on the screen as it is now', () => {
    assert.match(chat, /const AnswerBubble = memo\(function AnswerBubble \(\{/)
    assert.match(chat, /\n\}, sameAIAnswerRow\)\n/)
    // A change of language still draws every answer again.
    assert.match(chat, /onToggleThinking: \(\) => void\n\}\) \{\n\s+\/\/ A new language draws it again, though nothing it shows changed\.\n\s+useT\(\)\n/)
    assert.match(chat, /rowActionsRef\.current = \{ retry, startEdit, pickVersion, toggleThinking, onOpenSettings, onOpenUrl, publishSite, report \}/)
    assert.match(chat, /onRetry=\{\(\) => rowActionsRef\.current\.retry\(item\.id\)\}/)
    assert.match(chat, /onReport=\{\(\) => rowActionsRef\.current\.report\(item\.id\)\}/)
    assert.match(chat, /onToggleThinking=\{\(\) => rowActionsRef\.current\.toggleThinking\(item\.id\)\}/)
    assert.match(chat, /onOpenSettings=\{\(\) => rowActionsRef\.current\.onOpenSettings\(\)\}/)
    assert.match(chat, /const openUrlFromRow = useCallback\(\(url: string\) => rowActionsRef\.current\.onOpenUrl\(url\), \[\]\)/)
    assert.doesNotMatch(chat, /onRetry=\{\(\) => retry\(item\.id\)\}/)
    // What its Markdown is given is the same from one draw to the next.
    assert.match(chat, /const markdownColors = useMemo\(\(\) => \(\{ text: colors\.text,/)
    assert.match(chat, /\? search\.sources : NO_SOURCES\n/)
    assert.match(markdown, /const context = useMemo\(\(\) => \(\{ colors, bySource, onOpenUrl, textStyle \}\), \[colors, bySource, onOpenUrl, textStyle\]\)/)
  })

  test('of an answer as it grows, only the block the words are in is drawn again', () => {
    assert.match(markdown, /const BlockView = memo\(function BlockView \(/)
    assert.match(markdown, /before\.context === after\.context && before\.depth === after\.depth && sameMarkdownBlock\(before\.block, after\.block\)/)
    const answer = '# Title\n\nFirst paragraph, **bold**.\n\n- one\n- two\n\n```js\nconst a = 1\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n'
    let before = parseBlocks(streamingMarkdown(answer))
    let drawn = 0
    let blocks = 0
    let text = answer
    for (const word of 'The last paragraph grows one word at a time until it ends here.'.split(' ')) {
      text += word + ' '
      const after = parseBlocks(streamingMarkdown(text))
      blocks += after.length
      drawn += after.filter((block, index) => !before[index] || !sameMarkdownBlock(before[index], block)).length
      before = after
    }
    // Thirteen words: thirteen draws of one paragraph, not of all six blocks.
    assert.equal(drawn, 13)
    assert.equal(blocks, 13 * 6)
    // A block that did change is never taken for the same.
    const [list] = parseBlocks('- one\n- two')
    assert.equal(sameMarkdownBlock(list, parseBlocks('- one\n- two')[0]), true)
    assert.equal(sameMarkdownBlock(list, parseBlocks('- one\n- two!')[0]), false)
    assert.equal(sameMarkdownBlock(list, parseBlocks('1. one\n2. two')[0]), false)
  })
})

// An answer was read again the moment a read came back: more than a hundred
// reads, redraws and layouts a second, a processor core busy for as long as
// the answer came (17 to 22 CPU seconds for a 14 second answer on the
// iPhone simulator).
describe('an answer on its way is read about 30 times a second', () => {
  test('a read that brought words is followed by a short pause, the last one by none', () => {
    assert.equal(aiReadPause({ progressed: true, done: false }), AI_READ_PACE_MS)
    assert.equal(aiReadPause({ progressed: false, done: false }), AI_READ_IDLE_MS)
    assert.equal(aiReadPause({ progressed: true, done: true }), 0)
    assert.equal(aiReadPause({ progressed: false, done: true }), 0)
    // Never slower than 20 draws a second, never faster than a screen shows.
    assert.ok(AI_READ_PACE_MS >= 16 && AI_READ_PACE_MS <= 50)
    assert.equal(AI_READ_IDLE_MS, 250)
  })

  test('the screen waits that long between reads', () => {
    const loop = chat.slice(chat.indexOf('async function readAnswer'), chat.indexOf('async function findMap'))
    assert.match(loop, /if \(result\.done\) return\n\s+\/\/[^\n]+\n\s+\/\/[^\n]+\n\s+await delay\(aiReadPause\(result\)\)\n/)
    assert.doesNotMatch(loop, /if \(!result\.progressed\) await delay/)
    // The first words are not waited for: the read itself waits in the backend.
    assert.match(loop, /call\(RPC_AI_CHAT_READ, \{ streamId: run\.streamId, from, waitMs: AI_READ_WAIT_MS, searchVersion \}\)/)
  })
})

// An iPad or an Android tablet is no phone: where AI Chat, its agents and
// voice say this phone, a tablet says this device (isTablet).
describe('AI Chat on an iPad or an Android tablet', () => {
  test('says this device where a phone says this phone', async () => {
    assert.match(chat, /isTablet\(\) \? t\('It is deleted from this device\.'\) : t\('It is deleted from this phone\.'\)/)
    assert.match(chat, /tablet \? t\('It is deleted from this device, with what memory kept of it\.'\) : t\('It is deleted from this phone, with what memory kept of it\.'\)/)
    assert.match(chat, /tablet \? t\('The picture could not be checked on this device, so it was not shown\.'\) : t\('The picture could not be checked on this phone, so it was not shown\.'\)/)
    assert.match(chat, /case 'pdf-unsupported': return isTablet\(\) \? t\('This device can\\'t read the text of \{name\}\.', \{ name \}\) : t\('This phone can\\'t read the text of \{name\}\.', \{ name \}\)/)
    assert.match(chat, /function describeDownloadHere \(\) \{\n\s+return isTablet\(\)\n\s+\? t\('Download a model to this device in Settings, [^']+'\)\n\s+: t\('Download a model to this phone in Settings, [^']+'\)/)
    assert.equal(chat.match(/body: describeDownloadHere\(\)/g).length, 2)
    assert.match(chat, /aiPrivacyAnswer\(question, \{ publicMesh: [^}]+, tablet \}\)/)
    assert.match(chat, /aiPeerskyHelp\(question, \{ context: [^}]+, tablet \}\)/)
    const voice = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(voice, /isTablet\(\) \? t\('What you say is turned into text on this device\.'\) : t\('What you say is turned into text on this phone\.'\)/)
    const editor = await read('app/ai/AgentEditor.tsx')
    assert.match(editor, /isTablet\(\) \? t\('No notes on this device yet\. Make one in P2PMD first\.'\) : t\('No notes on this phone yet\. Make one in P2PMD first\.'\)/)
    assert.equal(editor.match(/describeAgentSaveError\(reply, \{ tablet: isTablet\(\) \}\)/g).length, 4)
    assert.doesNotMatch(editor, /describeAgentSaveError\(reply\)/)
    const list = await read('app/ai/AgentList.tsx')
    assert.equal(list.match(/describeAgentInviteError\(reply, \{ tablet: isTablet\(\) \}\)/g).length, 2)
    const send = await read('app/ai/report-send.ts')
    assert.match(send, /platform: Platform\.OS,\n\s+tablet: isTablet\(\)\n/)
  })
})
