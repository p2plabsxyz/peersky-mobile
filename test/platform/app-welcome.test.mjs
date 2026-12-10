import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

// The first look at an app, for somebody who has never heard of any of it.
test('P2PMD says what it is in four lines, without the plumbing', async () => {
  const welcomes = await read('app/app-welcomes.tsx')
  const p2pmd = welcomes.slice(welcomes.indexOf('export const P2PMD_WELCOME'), welcomes.indexOf('export const HYPERDRIVE_WELCOME'))
  assert.equal(p2pmd.match(/\bid: '/g).length, 4)
  assert.match(p2pmd, /Every new note is private/)
  assert.match(p2pmd, /action: msg\('Start writing'\)/)
  assert.doesNotMatch(p2pmd, /hs:\/\/|hyper:\/\/|Holesail|Yjs|DHT/)
})

test('the welcome moves only when motion is welcome', async () => {
  const welcome = await read('app/AppWelcome.tsx')
  assert.match(welcome, /AccessibilityInfo\.isReduceMotionEnabled\(\)/)
  assert.match(welcome, /if \(reduceMotion\) \{\s+appear\.forEach\(\(value\) => value\.setValue\(1\)\)/)
  assert.match(welcome, /useNativeDriver: true/)
})

test('P2PMD shows its welcome once, before the start screen', async () => {
  const app = await read('app/index.tsx')
  assert.match(app, /useState\(\(\) => !hasSeenWelcome\(getAppWelcomeFile\('p2pmd'\)\)\)/)
  assert.match(app, /: activeTab === 'p2pmd' && showP2pmdWelcome\s+\? \(\s+<AppWelcome\s+content=\{P2PMD_WELCOME\}/)
  assert.match(app, /markWelcomeSeen\(getAppWelcomeFile\('p2pmd'\)\)\s+setShowP2pmdWelcome\(false\)/)
})

test('Hyperdrive says what it is in the words its own buttons use', async () => {
  const welcomes = await read('app/app-welcomes.tsx')
  const hyperdrive = welcomes.slice(welcomes.indexOf('export const HYPERDRIVE_WELCOME'))
  assert.equal(hyperdrive.match(/\bid: '/g).length, 4)
  for (const label of ['Private', 'This device only', 'Keep folders offline']) {
    assert.ok(hyperdrive.includes(label), label)
  }
  assert.match(hyperdrive, /action: msg\('Get started'\)/)
  assert.doesNotMatch(hyperdrive, /hyper:\/\/|Corestore|Hypercore|DHT/)

  const screen = await read('app/hyperdrive/HyperdriveScreen.tsx')
  for (const label of ["'Private'", "'This device only'", "'Keep offline'"]) {
    assert.ok(screen.includes(label), label)
  }
})

test('Hyperdrive shows its welcome once, before its screen', async () => {
  const app = await read('app/index.tsx')
  assert.match(app, /useState\(\(\) => !hasSeenWelcome\(getAppWelcomeFile\('hyperdrive'\)\)\)/)
  assert.match(app, /\? activeTab === 'hyper' && showHyperdriveWelcome\s+\? \(\s+<AppWelcome\s+content=\{HYPERDRIVE_WELCOME\}/)
  assert.match(app, /markWelcomeSeen\(getAppWelcomeFile\('hyperdrive'\)\)\s+setShowHyperdriveWelcome\(false\)/)
})

test('AI Chat says what it is, as the desktop\'s welcome does, then leads to Settings > Local AI', async () => {
  const welcomes = await read('app/app-welcomes.tsx')
  const ai = welcomes.slice(welcomes.indexOf('export const AI_WELCOME'), welcomes.indexOf('export const P2PMD_WELCOME'))
  assert.equal(ai.match(/\bid: '/g).length, 4)
  assert.match(ai, /icon: require\('\.\.\/assets\/images\/ai\.png'\)/)
  // The desktop's AI Chat welcome, in a phone's words.
  assert.match(ai, /title: 'AI Chat'/)
  assert.match(ai, /lead: msg\('Chat with AI models that run on your own devices\.'\)/)
  for (const title of ['Private and yours', 'Models on your devices', 'Answers from the web', 'Get a model']) assert.match(ai, new RegExp(`title: msg\\('${title}'\\)`))
  assert.match(ai, /A VPN app on this phone hides your IP address from DuckDuckGo and the sites\./)
  // An iPad or an Android tablet is no phone: its own words, beside each line
  // that says this phone (AppWelcome shows them there).
  assert.equal(ai.match(/this phone/g).length, 3)
  assert.equal(ai.match(/tabletBody: msg\('[^']*this device[^']*'\)/g).length, 3)
  assert.doesNotMatch(ai.match(/tabletBody: msg\('[^']*'\)/g).join(' '), /phone/)
  const welcome = await read('app/AppWelcome.tsx')
  assert.match(welcome, /const words = \(phone: string, device\?: string\) => tKey\(tablet && device \? device : phone\)/)
  assert.match(welcome, /\{words\(body, tabletBody\)\}/)
  assert.match(ai, /Settings > Local AI/)
  assert.match(ai, /action: msg\('Start chatting'\)/)
  assert.doesNotMatch(ai, /llama|GGUF|Hyperswarm|DHT|LLM/)

  const app = await read('app/index.tsx')
  assert.match(app, /useState\(\(\) => !hasSeenWelcome\(getAppWelcomeFile\('ai'\)\)\)/)
  // Before the AI app's own screen, wherever it was opened from.
  assert.match(app, /: activeTab === 'ai' && showAiWelcome && aiSettingOn\s+\? \(\s+<AppWelcome\s+content=\{AI_WELCOME\}/)
  const done = app.slice(app.indexOf('content={AI_WELCOME}'), app.indexOf(': activeTab === \'ai\'\n'))
  assert.match(done, /markWelcomeSeen\(getAppWelcomeFile\('ai'\)\)\s+setShowAiWelcome\(false\)/)
  // On to Settings > AI unless AI is set up already.
  assert.match(done, /if \(!isAISettingOn\(\)\) \{\s+setBrowserSettingsInitialPage\('ai'\)\s+setBrowserSettingsCloseOnBack\(true\)\s+setBrowserSettingsVisible\(true\)/)
})

// With the globe off, AI Chat still searches a question that clearly needs
// the web (autoSearch), so neither the welcome nor the privacy policy says
// nothing leaves the phone.
test('AI Chat\'s welcome says what web search off really does', async () => {
  const welcomes = await read('app/app-welcomes.tsx')
  const ai = welcomes.slice(welcomes.indexOf('export const AI_WELCOME'), welcomes.indexOf('export const P2PMD_WELCOME'))
  const chat = await read('app/ai/AIChatScreen.tsx')
  assert.match(chat, /: \{ autoSearch: true, locale: getLanguage\(\) \}/)
  assert.match(ai, /With web search off, a model on this phone works with no internet, and only a question that needs the web, like news or weather, turns search back on\./)
  assert.doesNotMatch(ai, /nothing leaves/i)
  const policy = await read('PRIVACY.md')
  const mesh = policy.slice(policy.indexOf('## The AI Mesh'), policy.indexOf('## Backups'))
  assert.match(mesh, /With Search the web off, nothing goes to DuckDuckGo unless a question clearly needs the web/)
  assert.doesNotMatch(mesh, /nothing of it leaves/)
})
