import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import * as commands from '../../backend/rpc/commands.mjs'
import { MIN_BACKUP_PASSPHRASE_LENGTH as BACKEND_MIN } from '../../backend/backup/phone-backup.mjs'
import {
  checkNewPassphrase,
  createBackupFileName,
  describeBackupContents,
  describeBackupOrigin,
  describePairingCodeLife,
  describeProgress,
  describeSendLinkLife,
  describeSendProgress,
  formatBackupSize,
  MIN_BACKUP_PASSPHRASE_LENGTH,
  parseProgressEvent,
  removedAIModelsNote,
  toBareFsPath
} from '../../app/settings/link-device-state.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

test('the screen and the backend agree on the passphrase length', () => {
  assert.equal(MIN_BACKUP_PASSPHRASE_LENGTH, BACKEND_MIN)
  assert.equal(checkNewPassphrase('short', 'short'), 'Use at least 12 characters.')
  assert.equal(checkNewPassphrase('long enough phrase', 'long enough phrasE'), 'The two passphrases do not match.')
  assert.equal(checkNewPassphrase('long enough phrase', 'long enough phrase'), null)
})

test('backup files get a dated name and paths reach the worklet as plain paths', () => {
  assert.equal(createBackupFileName(new Date(2026, 8, 29, 23, 59)), 'peersky-backup-2026-09-29.peersky')
  assert.equal(
    toBareFsPath('file:///var/mobile/Containers/Data/Application/ABC/Library/Caches/peersky-backup%202026.peersky'),
    '/var/mobile/Containers/Data/Application/ABC/Library/Caches/peersky-backup 2026.peersky'
  )
  assert.equal(toBareFsPath('/already/a/path'), '/already/a/path')
})

test('what a backup holds is said the way a person would say it', () => {
  assert.equal(
    describeBackupContents(['browser-tabs.json', 'browser-bookmarks.json', 'browser-history.json', 'browser-preferences.json', 'hyper-sdk', 'hyper-sdk-synced-private']),
    'Tabs, bookmarks, history, settings, chats, notes, private files and files'
  )
  // A desktop transfer brings less, and says only that.
  assert.equal(
    describeBackupContents(['hyper-private', 'incoming-tabs.json', 'peersky-identity.json', 'privateHyperdrives.json']),
    'Tabs and private files'
  )
  // A desktop with no private drives still sends its key. That is not files.
  assert.equal(
    describeBackupContents(['incoming-bookmarks.json', 'incoming-tabs.json', 'peersky-identity.json', 'private-drive-key.json']),
    'Tabs and bookmarks'
  )
  // A desktop's PeerChat: the profile and rooms, which PeerChat takes on start.
  assert.equal(
    describeBackupContents(['incoming-tabs.json', 'peerchat-incoming.json', 'peersky-identity.json']),
    'Tabs and chats'
  )
  // And their recent P2PMD notes.
  assert.equal(
    describeBackupContents(['incoming-tabs.json', 'p2pmd-incoming.json', 'peersky-identity.json']),
    'Tabs and notes'
  )
  assert.equal(describeBackupContents(['browser-bookmarks.json']), 'Bookmarks')
  assert.equal(describeBackupContents([]), '')
  assert.equal(describeBackupContents(undefined), '')

  assert.equal(formatBackupSize(500), 'under 1 MB')
  assert.equal(formatBackupSize(120 * 1024 * 1024), '120 MB')
  assert.equal(formatBackupSize(2.5 * 1024 * 1024 * 1024), '2.5 GB')
  // Remove my data says the AI models go, and the space they free.
  assert.equal(removedAIModelsNote(0), '')
  assert.equal(removedAIModelsNote(undefined), '')
  assert.equal(removedAIModelsNote(532517120), 'Your AI chats and downloaded AI models (508 MB) go too.')
  assert.equal(removedAIModelsNote(2.5 * 1024 * 1024 * 1024), 'Your AI chats and downloaded AI models (2.5 GB) go too.')

  const day = new Date('2026-09-29T12:00:00.000Z').toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' })
  assert.equal(describeBackupOrigin({ createdAt: '2026-09-29T12:00:00.000Z', platform: 'ios' }), `Made on an iPhone, ${day}`)
  assert.equal(describeBackupOrigin({ platform: 'android' }), 'Made on an Android phone')
  assert.equal(describeBackupOrigin({ createdAt: 'not a date' }), 'Made on a phone')
  // A backup a tablet made says so, and one from before never does.
  assert.equal(describeBackupOrigin({ createdAt: '2026-09-29T12:00:00.000Z', platform: 'ios', tablet: true }), `Made on an iPad, ${day}`)
  assert.equal(describeBackupOrigin({ platform: 'android', tablet: true }), 'Made on an Android tablet')
  assert.equal(describeBackupOrigin({ createdAt: '2026-09-29T12:00:00.000Z', platform: 'android', tablet: true }), `Made on an Android tablet, ${day}`)
  assert.equal(describeBackupOrigin({ platform: 'ios', tablet: false }), 'Made on an iPhone')
})

test('progress from the worklet becomes a label and a bar', () => {
  assert.deepEqual(describeProgress({ phase: 'packing', done: 25, total: 100 }), { label: 'Packing up your data', fraction: 0.25, detail: '25%' })
  assert.deepEqual(describeProgress({ phase: 'downloading', done: 5, total: null }), { label: 'Downloading from the other device', fraction: null, detail: '' })
  assert.equal(describeProgress({ phase: 'something new' }).label, 'Working')
  assert.deepEqual(parseProgressEvent('{"phase":"unpacking","done":3,"total":9}'), { phase: 'unpacking', done: 3, total: 9 })
  assert.equal(parseProgressEvent('not json'), null)
  assert.equal(parseProgressEvent('{"done":1}'), null)
})

test('every RPC command has its own number, and the router answers the new ones', async () => {
  const values = Object.entries(commands).filter(([name]) => name.startsWith('RPC_'))
  const seen = new Map()
  for (const [name, value] of values) {
    assert.equal(seen.has(value), false, `${name} reuses ${value}, already ${seen.get(value)}`)
    seen.set(value, name)
  }

  const router = await read('backend/rpc/router.mjs')
  for (const name of [
    'RPC_BACKUP_ESTIMATE',
    'RPC_BACKUP_CREATE',
    'RPC_BACKUP_INSPECT',
    'RPC_BACKUP_RESTORE_FILE',
    'RPC_IDENTITY_SEND',
    'RPC_IDENTITY_SEND_STOP',
    'RPC_IDENTITY_DISCARD_RESTORE'
  ]) {
    assert.match(router, new RegExp(`req\\.command === ${name}\\)`), `${name} is not routed`)
  }
})

// The screen a person sees: this device and the others it has met, one way to
// sync, a backup, the desktop app, and a way to let go of this phone. Nothing
// else.
test('Link Device is laid out like a sync screen, not a debug page', async () => {
  const screen = await read('app/settings/LinkDevice.tsx')
  const main = screen.slice(screen.indexOf('export function LinkDeviceSettings'), screen.indexOf('function SyncSheet'))

  // Sections and rows, in the order they appear. The other devices are rows of
  // their own between this one and the sync row, with one standing in for them
  // until the first is met.
  const titles = [...main.matchAll(/title=\{t\('([^']+)'\)\}/g)].map((match) => match[1])
  assert.deepEqual(titles, [
    'My devices',
    'No other device yet',
    'Sync with another device',
    'Backup',
    'Save a backup file',
    'Restore from a backup file',
    'Download',
    'Get the desktop browser'
  ])
  // An Android tablet is not a phone either (isTablet, as iOS says iPad),
  // and an iPad or an Android tablet says this device where a phone says
  // this phone.
  assert.match(screen, /import \{ isTablet \} from '\.\.\/tablet'/)
  assert.match(screen, /export function LinkDeviceSettings \([^\n]+\n\s+const isDark = useSettingsDarkMode\(\)\n\s+\/\/ [^\n]+\n\s+const tablet = isTablet\(\)\n/)
  assert.match(main, /title=\{Platform\.OS === 'ios' \? \(Platform\.isPad \? 'iPad' : 'iPhone'\) : tablet \? t\('Android tablet'\) : t\('Android phone'\)\}\s*trailing=\{t\('This device'\)\}/)
  assert.match(main, /description=\{tablet\n\s+\? t\('For when this device is lost or broken\. Keep it somewhere that is not this device\.'\)\n\s+: t\('For when this phone is lost or broken\. Keep it somewhere that is not this phone\.'\)\}/)
  assert.match(main, /description=\{tablet \? t\('Bring a backup back, here or on a new device\.'\) : t\('Bring a backup back, here or on a new phone\.'\)\}/)
  assert.match(main, /<SettingsSection title=\{tablet \? t\('This device'\) : t\('This phone'\)\}>/)
  // The old phone's data goes once a new one is linked, not moved to.
  assert.match(main, /title=\{tablet \? t\('Remove my data from this device'\) : t\('Remove my data from this phone'\)\}\s*description=\{tablet \? t\('When you link to a new device or give this one away\.'\) : t\('When you link to a new phone or give this one away\.'\)\}/)
  const remove = screen.slice(screen.indexOf('function removeData ()'), screen.indexOf('return (', screen.indexOf('function removeData ()')))
  assert.match(remove, /tablet \? t\('Remove your data from this device\?'\) : t\('Remove your data from this phone\?'\)/)
  assert.match(remove, /tablet\n\s+\? t\('[^']+Anything that is only on this device is gone for good\.[^']+'\)\n\s+: t\('[^']+Anything that is only on this phone is gone for good\.[^']+'\)/)
  // With the AI models it takes, and their size, read before it asks.
  assert.match(remove, /const models = removedAIModelsNote\(downloadedAIModelBytes\(\)\)/)
  assert.match(remove, /\n\s+models\n\s+\]\.filter\(Boolean\)\.join\('\\n\\n'\)/)
  const questions = await read('app/peerchat/questions.mjs')
  assert.match(questions, /Linking a new phone is a deliberate step: remove the identity from the old one first\./)
  assert.doesNotMatch(questions, /Moving to a new phone/)
  // The old page showed the key file's location and a hyper:// text field.
  assert.doesNotMatch(screen, /Identity key file location/)
  assert.doesNotMatch(screen, /placeholder='hyper:\/\/\.\.\.'/)

  const settings = await read('app/settings/SettingsScreen.tsx')
  assert.match(settings, /import \{ LinkDeviceSettings \} from '\.\/LinkDevice'/)
  assert.match(settings, /description: msg\('Sync with another device, or save a backup'\)/)
  assert.doesNotMatch(settings, /function LinkDeviceSettings/)
})

test('Receive here says how long its code has left, and renews it with a note when it runs out', async () => {
  assert.equal(describePairingCodeLife(15 * 60 * 1000), 'This code works for 15 more minutes.')
  // Rounded down, so it never promises time the code does not have.
  assert.equal(describePairingCodeLife(14 * 60 * 1000 + 59 * 1000), 'This code works for 14 more minutes.')
  assert.equal(describePairingCodeLife(90 * 1000), 'This code works for 1 more minute.')
  assert.equal(describePairingCodeLife(59 * 1000), 'This code works for less than a minute more.')
  assert.equal(describePairingCodeLife(0), 'Getting a new code…')
  assert.equal(describePairingCodeLife(Number.NaN), 'Getting a new code…')

  const screen = await read('app/settings/LinkDevice.tsx')
  const renew = screen.slice(screen.indexOf('// The code works for 15 minutes'), screen.indexOf('function close ()'))
  assert.match(renew, /if \(now < pairingExpiresAt \|\| renewing\) return/)
  assert.match(renew, /call\(RPC_IDENTITY_GET_KEY\)/)
  assert.match(renew, /setPairingRenewed\(true\)/)
  // Only while the code is on screen: not mid-transfer and not on Send.
  assert.match(renew, /if \(!visible \|\| direction !== 'receive' \|\| sending \|\| busy \|\| !pairingExpiresAt\) return/)
  assert.match(screen, /describePairingCodeLife\(pairingExpiresAt - clock\)/)
  assert.match(screen, /The last code ran out, so this is a new one\. If the other device has the old code, scan this one there instead\./)
})

test('Send from here keeps sending when the sheet closes, shows the same link again, and stops only when asked', async () => {
  assert.equal(describeSendLinkLife(15 * 60 * 1000), 'This link works for 15 more minutes.')
  assert.equal(describeSendLinkLife(61 * 1000), 'This link works for 1 more minute.')
  assert.equal(describeSendLinkLife(30 * 1000), 'This link works for less than a minute more.')
  assert.equal(describeSendLinkLife(0), 'This link has run out.')
  assert.equal(describeSendProgress(0, true), '')
  assert.equal(describeSendProgress(0.426, true), 'The desktop has 42% of it so far.')
  assert.equal(describeSendProgress(1, true), 'The desktop has all of it. You can stop sending now.')
  assert.equal(describeSendProgress(1, false), 'The other phone has all of it. You can stop sending now.')
  assert.equal(commands.RPC_IDENTITY_SEND_STATUS, 78)

  const screen = await read('app/settings/LinkDevice.tsx')
  // Closing used to stop the transfer, and a desktop given the link then
  // waited on nothing.
  const close = screen.slice(screen.indexOf('  function close ()'), screen.indexOf('  function stopSending ()'))
  assert.doesNotMatch(close, /RPC_IDENTITY_SEND_STOP/)
  assert.doesNotMatch(screen, /if \(!visibleRef\.current\) \{\s*void call\(RPC_IDENTITY_SEND_STOP\)/)
  assert.match(screen, /function stopSending \(\) \{\s*void call\(RPC_IDENTITY_SEND_STOP\)/)
  assert.match(screen, />\{t\('Stop sending'\)\}</)
  // Opening the sheet shows a transfer still going out, on Send from here.
  const open = screen.slice(screen.indexOf('    setSendEnded(false)'), screen.indexOf('// The code works for 15 minutes'))
  assert.match(open, /call\(RPC_IDENTITY_SEND_STATUS\)/)
  assert.match(open, /setDirection\('send'\)\s*setSending\(current\)/)
  assert.match(screen, /describeSendLinkLife\(sending\.expiresAt - clock\)/)
  assert.match(screen, /describeSendProgress\(sending\.sent, sending\.toDesktop\)/)

  // The screen stays on while the transfer is out, or one is packed or comes
  // in: iOS stops PeerSky sending once the phone locks.
  assert.match(screen, /import \{ activateKeepAwakeAsync, deactivateKeepAwake \} from 'expo-keep-awake'/)
  const awake = screen.slice(screen.indexOf('const sendingUrl ='), screen.indexOf('function close ()'))
  assert.match(awake, /const out = sendingUrl !== '' && !sendDone\s+if \(!out && !busy\) return\s+void activateKeepAwakeAsync\(LINK_DEVICE_KEEP_AWAKE\)/)
  assert.match(awake, /return \(\) => \{\s+if \(timer\) clearTimeout\(timer\)\s+void deactivateKeepAwake\(LINK_DEVICE_KEEP_AWAKE\)/)
})

test('what the camera sees decides the direction', async () => {
  const screen = await read('app/settings/LinkDevice.tsx')
  const handle = screen.slice(screen.indexOf('async function handleCode'), screen.indexOf('function askSwitch'))

  assert.match(handle, /classifyLinkDeviceCode\(text\)/)
  assert.match(handle, /await receive\(url\)/)
  // A desktop's code sends to the desktop: it takes the tabs and bookmarks.
  assert.match(handle, /confirmSend\(code, toDesktop\)/)

  // A code meant for the other way is asked about, as he asked, and nothing
  // happens before a yes: Receive here with a pairing code would send from
  // this phone, Send from here with a transfer would receive.
  assert.match(handle, /if \(direction === 'receive'\) \{\s*askSwitch\('send', \(\) => confirmSend\(code, toDesktop\), toDesktop\)\s*return\s*\}/)
  assert.match(handle, /if \(direction === 'send'\) \{\s*askSwitch\('receive', \(\) => \{\s*codeTaken\(\)\s*void receive\(url\)\s*\}\)\s*return\s*\}/)
  const ask = screen.slice(screen.indexOf('function askSwitch'), screen.indexOf('async function receive ('))
  assert.match(ask, /t\('Looks like you want to send from this device'\)/)
  assert.match(ask, /t\('Looks like you want to receive on this device'\)/)
  assert.match(ask, /\{ text: t\('Cancel'\), style: 'cancel' \}/)
  assert.match(ask, /text: t\('Switch'\),\s*onPress: \(\) => \{\s*setDirection\(to\)\s*setError\(null\)\s*then\(\)/)
  // He scanned the desktop's code on Receive here, switched, sent, and his
  // chats never came: a phone sending gives the desktop its pages and
  // bookmarks, and a desktop's chats reach a phone only the other way. The
  // question for a desktop's code says so before anything is sent.
  assert.match(ask, /function askSwitch \(to: 'receive' \| 'send', then: \(\) => void, toDesktop = false\)/)
  assert.match(ask, /\? toDesktop\s*\? t\('That is the desktop\\'s code for receiving\. Switch to Send from here to send it this phone\\'s open pages and bookmarks\? To get your chats and files from the desktop on this phone, choose Send from here on the desktop and scan this phone\\'s code instead\.'\)\s*: t\('That is the other device\\'s code for receiving\. Switch to Send from here to send to it\?'\)/)

  // This phone's own code pasted back is not a reason to switch.
  assert.ok(handle.indexOf("setCodeError(t('That is your own code'))") > -1)
  assert.ok(handle.indexOf("setCodeError(t('That is your own code'))") < handle.indexOf("askSwitch('send'"))
  // One that is not a code at all says so right above Scan code and Paste code.
  assert.match(handle, /if \(result\.kind === 'invalid'\) \{\s*setCodeError\(result\.error \|\| t\('This code is not valid\.'\)\)/)
  assert.match(screen, /\{wantsCode && !midway && codeError && <Banner kind='error' text=\{codeError\} onDismiss=\{\(\) => setCodeError\(null\)\} \/>\}\s*\{wantsCode && !midway && \(\s*<View style=\{styles\.buttonRow\}>/)
})

test('PeerChat\'s name form says how a desktop\'s name and chats come to this phone', async () => {
  const chat = await read('app/peerchat/PeerChatScreen.tsx')
  const form = chat.slice(chat.indexOf('  if (isInitialized && !profile?.username) {'), chat.indexOf("{t('Name')}"))
  // Right under the title, before a name made here becomes a second person.
  assert.match(form, /t\('Using PeerChat on PeerSky Desktop\? To have the same name and chats here, open Link Device on the desktop, choose Send from here and scan this phone\\'s code\.'\)/)
})

test('sending to a desktop says what it gets and shows a link to paste there', async () => {
  const screen = await read('app/settings/LinkDevice.tsx')
  const confirm = screen.slice(screen.indexOf('function confirmSend'), screen.indexOf('async function send ('))
  assert.match(confirm, /'Send to PeerSky Desktop\?'/)
  assert.match(confirm, /the pages open on this phone and your bookmarks/)
  // The key to the phone's private drive goes too, so the person is told.
  assert.match(confirm, /can open your private files/)

  const sheet = screen.slice(screen.indexOf("t('Let the other device scan this')"), screen.indexOf("t('On the other device, tap It matches.')"))
  assert.match(sheet, /sending\.toDesktop \? t\('Open this on the desktop'\)/)
  assert.match(sheet, /under Receive here, paste this link or scan it/)
  assert.match(sheet, /onPress=\{copyLink\}/)
  assert.match(screen, /Clipboard\.setString\(sending\.url\)/)
})

test('a restore waits for the code to be compared, and a cancel frees the space', async () => {
  const screen = await read('app/settings/LinkDevice.tsx')

  for (const [start, end] of [
    ['function confirmRestore', 'function confirmSend'],
    ['async function restoreBackup', 'const passphraseProblem']
  ]) {
    const flow = screen.slice(screen.indexOf(start), screen.indexOf(end))
    assert.match(flow, /style: 'cancel',\s*onPress: \(\) => (?:\{\s*setChecking\(null\)\s*)?void call\(RPC_IDENTITY_DISCARD_RESTORE, \{ restoreId: response\.restoreId \}\)/)
    assert.match(flow, /onPress: \(\) => onConfirmRestore\(response\.restoreId\)/)
  }
  // The code the other device shows is the first thing in the question,
  // whichever way the data goes.
  const confirm = screen.slice(screen.indexOf('function confirmRestore'), screen.indexOf('function confirmSend'))
  assert.match(confirm, /const code = response\.sas\s+setChecking\(String\(code \|\| ''\)\)\s+Alert\.alert\(\s+t\('Does the other device show this code\?'\),/)
  assert.equal((confirm.match(/t\('\{code\}\\n\\n/g) || []).length, 4)
})

test('packing stops offline downloads, so the app starts them again', async () => {
  const screen = await read('app/settings/LinkDevice.tsx')
  for (const [start, end] of [
    ['async function send (', 'function copyCode'],
    ['async function createBackup ()', 'async function shareBackup']
  ]) {
    const flow = screen.slice(screen.indexOf(start), screen.indexOf(end))
    assert.match(flow, /finally \{[\s\S]*call\(RPC_HYPER_OFFLINE_RESUME_ALL\)/)
  }
})

test('a backup file is handed to the share sheet and not left behind', async () => {
  const screen = await read('app/settings/LinkDevice.tsx')
  const create = screen.slice(screen.indexOf('async function createBackup ()'), screen.indexOf('async function restoreBackup'))

  assert.match(create, /new File\(Paths\.cache, createBackupFileName\(\)\)/)
  assert.match(create, /outPath: toBareFsPath\(file\.uri\)/)
  // So the restore can say an iPad or an Android tablet made it.
  assert.match(create, /platform: Platform\.OS,\n\s+\/\/ [^\n]+\n\s+tablet: isTablet\(\)\n/)
  assert.match(screen, /origin: describeBackupOrigin\(\{ createdAt: info\.createdAt, platform: info\.platform, tablet: info\.tablet === true \}\)/)
  assert.match(create, /Sharing\.shareAsync\(uri, \{/)
  const close = screen.slice(screen.indexOf('  function close () {\n    // The file only needs'), screen.indexOf('async function createBackup ()'))
  assert.match(close, /deleteCachedFile\(savedFileRef\.current\)/)
})

test('the worklet\'s progress reaches the settings screen', async () => {
  const app = await read('app/index.tsx')
  assert.match(app, /request\.command === RPC_APP_BACKUP_PROGRESS && request\.data/)
  assert.match(app, /emitLinkDeviceProgress\(/)
})

// He asked for the steps to show what is done and what is next. Each way has
// four, with the same words as on PeerSky Desktop (test/backup/link-steps.test.js
// there pins the same list): a step that is done turns green with a check, the
// one to do now is marked and shows what to do, and the rest wait.
test('both ways are four steps, the same as on the desktop, done ones green with a check', async () => {
  const screen = await read('app/settings/LinkDevice.tsx')
  const titles = (start) => {
    const list = screen.slice(screen.indexOf(start), screen.indexOf(']', screen.indexOf(start)))
    return [...list.matchAll(/t\('((?:[^'\\]|\\.)*)'\)/g)].map((match) => match[1].replace(/\\'/g, "'"))
  }
  assert.deepEqual(titles('current={receiveStep}'), [
    'Scan this code with the other device',
    'Scan the code it shows back',
    'Get your data',
    'Check that both show the same code'
  ])
  assert.deepEqual(titles('current={sendStep}'), [
    "Scan the other device's code",
    'Send',
    'Let the other device scan this',
    'Check that both show the same code'
  ])

  // Where each way is: the code check once something came in, getting it
  // while it comes, scanning back once the person goes to.
  assert.match(screen, /const receiveStep = checking !== null \? 4 : busy !== null && direction === 'receive' \? 3 : receiveScan \? 2 : 1/)
  // The other device has all of it: the code check is left; before that, the
  // QR; packing or asked to send, Send.
  assert.match(screen, /const sendStep = sending \? \(sendDone \? 4 : 3\) : busy !== null \|\| sendAsked \? 2 : 1/)
  // iOS asks before the camera or a paste, and the screen under its question
  // does not change while it asks: step 1 still showed as the one to do now
  // behind it. The list moves on, and gets a frame to draw, before asking.
  const toStepTwo = screen.slice(screen.indexOf('async function toReceiveStepTwo ()'), screen.indexOf('async function openScanner ()'))
  assert.match(toStepTwo, /if \(direction !== 'receive' \|\| receiveScan\) return\s+codeTaken\(\)\s+await new Promise<void>\(\(resolve\) => requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => resolve\(\)\)\)\)/)
  const scanner = screen.slice(screen.indexOf('async function openScanner ()'), screen.indexOf('async function pasteCode ()'))
  assert.ok(scanner.indexOf('await toReceiveStepTwo()') > -1 && scanner.indexOf('await toReceiveStepTwo()') < scanner.indexOf('requestPermission()'))
  const paste = screen.slice(screen.indexOf('async function pasteCode ()'), screen.indexOf('async function handleCode'))
  assert.ok(paste.indexOf('await toReceiveStepTwo()') > -1 && paste.indexOf('await toReceiveStepTwo()') < paste.indexOf('Clipboard.getString()'))
  const confirm = screen.slice(screen.indexOf('function confirmRestore'), screen.indexOf('function confirmSend'))
  assert.match(confirm, /setChecking\(String\(code \|\| ''\)\)/)
  // Copying the code instead of letting it be scanned is giving it away too:
  // the first step turns green then, not only once the second is done. A new
  // code shows under the first step again.
  const copy = screen.slice(screen.indexOf('  function copyCode ()'), screen.indexOf('  function copyLink ()'))
  assert.match(copy, /setCopied\(true\)\s*codeTaken\(\)/)
  const renew = screen.slice(screen.indexOf('// The code works for 15 minutes'), screen.indexOf('// While a transfer is out'))
  assert.match(renew, /setPairingRenewed\(true\)\s*setCopied\(false\)[\s\S]*?setReceiveScan\(false\)\s*setCodeShownAgain\(false\)/)
  // A code given away stays given away for as long as it works: the backend
  // keeps that beside the code, so closing the sheet, leaving Link Device or
  // a restart shows the first step done again.
  const taken = screen.slice(screen.indexOf('  function codeTaken ()'), screen.indexOf('  async function toReceiveStepTwo ()'))
  assert.match(taken, /setReceiveScan\(true\)\s*if \(pairingNonce\) void call\(RPC_IDENTITY_GET_KEY, \{ taken: pairingNonce \}\)/)
  const opened = screen.slice(screen.indexOf('    void (async () => {'), screen.indexOf('// The code works for 15 minutes'))
  assert.match(opened, /setPairingNonce\(String\(response\.nonce \|\| ''\)\)[\s\S]*?if \(response\.taken === true\) setReceiveScan\(true\)/)
  assert.doesNotMatch(screen, /setReceiveScan\(true\)\s*void receive\(url\)/)
  // The done first step opens again with a tap, to copy or show the code,
  // while the other device's code is still to come.
  assert.match(screen, /reopen=\{receiveStep === 2 \? \{ step: 1, open: codeShownAgain, onToggle: \(\) => setCodeShownAgain\(\(open\) => !open\) \} : undefined\}/)

  const steps = screen.slice(screen.indexOf('function Steps ('), screen.indexOf('function Working ('))
  assert.match(steps, /const state = step < current \? 'done' : step === current \? 'current' : 'waiting'/)
  assert.match(steps, /state === 'done'\s*\? <CheckIcon width=\{14\} height=\{14\} color='#ffffff' \/>/)
  assert.match(steps, /state === 'done' \? styles\.stepMarkDone : null/)
  // The step to do now says what to do, and a done one opened again shows it.
  assert.match(steps, /const toggle = state === 'done' && reopen\?\.step === step \? reopen : null/)
  assert.match(steps, /\{\(state === 'current' \|\| toggle\?\.open\) && <View style=\{styles\.stepBody\}>\{renderStep\(step\)\}<\/View>\}/)
  assert.match(steps, /accessibilityRole=\{toggle \? 'button' : 'header'\}\s*accessibilityState=\{toggle \? \{ expanded: toggle\.open \} : undefined\}\s*onPress=\{toggle\?\.onToggle\}/)
  // Read out with where it is.
  assert.match(steps, /t\('Done: \{title\}', \{ title \}\)/)
  assert.match(steps, /t\('Now: \{title\}', \{ title \}\)/)
  assert.match(steps, /t\('Next: \{title\}', \{ title \}\)/)
  assert.match(screen, /stepMarkDone: \{\s*backgroundColor: DONE,/)
})

// A desktop that sent no private files is listed as linked, and says so.
test('a device linked without private files says none are shared', async () => {
  const screen = await read('app/settings/LinkDevice.tsx')
  assert.match(screen, /device\.files === false\s*\? t\('\{device\}\. Linked without private files, so none are shared between the two\.'/)
})
