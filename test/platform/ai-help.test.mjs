import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { AI_PRINCIPLES, aiSystemText } from '../../app/ai/ai-chat.mjs'
import { AI_HELP_INTRO, PEERSKY_HELP, aiAsksToSearch, aiPeerskyHelp, helpTerms, searchPeerskyHelp } from '../../app/ai/peersky-help.mjs'

// AI Chat answers questions about PeerSky from PeerSky's own help, with this
// phone's steps (app/ai/peersky-help.mjs), never from a web search, which
// found other projects named PeerChat.

const headings = (question, options) => searchPeerskyHelp(question, options).map((part) => part.split(':\n')[0])

describe('PeerSky help on the phone: what it answers', () => {
  test('answers "how do I create a group in PeerChat?" with the phone\'s steps for a room, and nothing else', () => {
    assert.deepEqual(headings('how do i create a group in peerchat?'), ['PeerChat: make a room (a group chat)'])
    const help = aiPeerskyHelp('how do i create a group in peerchat?')
    assert.ok(help.startsWith(AI_HELP_INTRO))
    assert.match(help, /tap "Create group"/)
    assert.match(AI_HELP_INTRO, /offer to search the web/)
    assert.match(AI_HELP_INTRO, /Never answer with other apps or projects that have the same name/)
  })

  test('finds the steps for what people ask, by the app or the thing they name', () => {
    const cases = [
      ['how do I make a group in peer chat', 'PeerChat: make a room (a group chat)'],
      ['how do I make a group in p2p chat?', 'PeerChat: make a room (a group chat)'],
      ['how do I invite my friends to my PeerChat room?', 'PeerChat: invite people to a room'],
      ['how do I join a peerchat room someone sent me?', 'PeerChat: join a room'],
      ['how do I leave a room in PeerChat', 'PeerChat: leave a room'],
      ['how do I block someone in peerchat?', 'PeerChat: block or report someone'],
      ['how do I share a note in P2PMD?', 'P2PMD: write a note together'],
      ['how do I export a note as PDF in P2PMD', 'P2PMD: export and publish'],
      ['how do I share a folder with hyperdrive?', 'Hyperdrive: share files or a folder'],
      ['how do I add songs to PeerTunes?', 'PeerTunes: add and play music'],
      ['how do I download a model for AI Chat?', 'AI Chat: get a model'],
      ['how do I join my AI mesh from my phone', 'AI mesh: connect your devices'],
      ['how do I create an AI mesh on my phone?', 'AI mesh: connect your devices'],
      ['how do I add my other phone to my ai mesh', 'AI mesh: connect your devices'],
      ['how do I link my phone to my computer?', 'Link Device: link a computer or another phone'],
      ['how do I burn my tabs?', 'Burn tabs and clearing data'],
      ['how do I change the language', 'Settings: change the search engine, theme or language']
    ]
    for (const [question, heading] of cases) assert.equal(headings(question)[0], heading, question)
  })

  // iOS got the default browser entitlement in 1.1.0 (build 9), so the
  // steps are for both phones, with the iPhone's last taps in its Settings app
  // (checked on iOS 26.5: Apps, Default Apps, Browser App).
  test('says how to make PeerSky the default browser on an iPhone too', () => {
    const help = aiPeerskyHelp('how do I make PeerSky my default browser on my iPhone')
    assert.match(help, /- Default browser: "General", "Default browser", "Choose"\. On an iPhone or iPad that opens the Settings app: tap "Apps", "Default Apps", "Browser App", then "PeerSky"\./)
    assert.doesNotMatch(help, /Default browser \(Android\)/)
  })

  // Two of the person's devices that can't reach each other go through a
  // computer of theirs (peer-llm's relay), as PRIVACY.md says: only
  // computers do it, and a split never runs that way.
  test('says how this phone still reaches a computer it can\'t reach directly', () => {
    const relay = 'When this phone can\'t reach a computer directly, as on some mobile networks, another computer of yours that reaches both passes the chat along, still encrypted, and can\'t read it. Only computers do this, not this phone, and a model split across devices runs only over direct connections.'
    assert.ok(aiPeerskyHelp('how do I join my AI mesh from my phone').includes(relay))
    assert.ok(aiPeerskyHelp('how do I join my AI mesh from my phone', { tablet: true }).includes(relay.replace(/\bthis phone\b/g, 'this device')))
  })

  // A phone makes a mesh too, and phones alone run their models for each
  // other (backend/ai/mesh.mjs createMesh, test/protocol/ai-mesh-phones).
  test('says a phone can make a mesh and add devices to it', () => {
    const help = aiPeerskyHelp('how do I create an AI mesh on my phone?')
    assert.match(help, /Any of your devices can make a mesh, a phone or a computer, and the others join it\./)
    assert.match(help, /type a name under "Create a mesh" and tap "Create"/)
    assert.match(help, /"Add a device" with a QR code, "Copy code" and "Share"/)
    assert.match(help, /Anyone with the code can join, so share it only with your own devices\./)
    assert.doesNotMatch(help, /A phone joins a mesh a computer made/)
  })

  test('routes a question in another language by the app it names, and by the words it uses most', () => {
    assert.deepEqual(headings('¿Cómo creo un grupo en PeerChat?')[0], 'PeerChat: make a room (a group chat)')
    assert.deepEqual(headings('PeerChat में ग्रुप कैसे बनाएं?')[0], 'PeerChat: make a room (a group chat)')
    assert.deepEqual(headings('PeerChatでグループを作るには？')[0], 'PeerChat: make a room (a group chat)')
    assert.deepEqual(headings('Как пригласить друзей в PeerChat?')[0], 'PeerChat: invite people to a room')
    // An app name written into another script's word stays a word.
    assert.ok(helpTerms('PeerChatでグループ').includes('peerchat'))
    // Written apart, as the desktop reads them too.
    assert.deepEqual(headings('How do I restore from a back up file?'), headings('How do I restore from a backup file?'))
    assert.ok(headings('How do I restore from a back up file?').length > 0)
    assert.ok(helpTerms('what is peer to peer').includes('p2p'))
    assert.ok(helpTerms('Can I use it with no internet?').includes('offlin'))
    // Its words matching nothing: the app's first steps, a few.
    const some = headings('PeerTunes kuinka?')
    assert.ok(some.length > 0 && some.length <= 4)
    assert.ok(some.every((h) => h.startsWith('PeerTunes')))
  })

  test('follows up on the app the question before named', () => {
    assert.equal(headings('how do I leave it?', { context: 'how do I make a room in PeerChat?' })[0], 'PeerChat: leave a room')
    assert.deepEqual(headings('how do I leave it?'), [])
  })

  test('leaves other questions to the model and the web, and searches one that asks to', () => {
    for (const question of [
      'what is the weather in Paris today?', 'latest news about the Mars mission', 'how do I make a group chat on WhatsApp',
      'how do I treat a burn on my hand', 'write a poem about the sea', 'what is the capital of France?', ''
    ]) assert.equal(aiPeerskyHelp(question), '', question)
    assert.equal(aiAsksToSearch('search the web for how to make a group in peerchat'), true)
    assert.equal(aiAsksToSearch('yes, look it up online'), true)
    assert.equal(aiAsksToSearch('how do I search my chats?'), false)
    assert.equal(aiPeerskyHelp('search the web for how to make a group in peerchat'), '')
  })

  // The buttons are named as they are on screen, and an iPad or an Android
  // tablet names them with this device ("Lend this device").
  test('names the buttons as a tablet shows them, on a tablet', () => {
    const phone = aiPeerskyHelp('how do I lend my model to my other devices?')
    const tablet = aiPeerskyHelp('how do I lend my model to my other devices?', { tablet: true })
    assert.match(phone, /"Lend this phone"/)
    assert.match(tablet, /"Lend this device"/)
    assert.doesNotMatch(tablet, /this phone/)
    assert.equal(tablet, phone.replace(/\bthis phone\b/g, 'this device'))
  })

  test('keeps the help small enough for a small model', () => {
    const part = aiPeerskyHelp('¿Cómo creo un grupo en PeerChat?')
    assert.ok(Buffer.byteLength(part) < 6000 + AI_HELP_INTRO.length + 10)
    // Never what the filters miss.
    assert.doesNotMatch(PEERSKY_HELP, /\b(?:miss|misses|missed|slip|bypass|get past|get through)\b/i)
  })
})

describe('PeerSky help on the phone: in the chat', () => {
  test('goes in the system message, after memory, and the general actions note stays out of its way', () => {
    const help = aiPeerskyHelp('how do i create a group in peerchat?')
    assert.equal(aiSystemText({ memory: 'Likes tea.', help }), `${AI_PRINCIPLES}\n\nLikes tea.\n\n${help}`)
    assert.equal(aiSystemText({ question: 'open settings and turn on dark mode', help: 'x' }).includes("You can't press buttons"), false)
  })

  test('answers from the help with no web search and no memory, and only without files or links', () => {
    const screen = readFileSync(new URL('../../app/ai/AIChatScreen.tsx', import.meta.url), 'utf8')
    assert.match(screen, /const help = files\.length === 0 && !linked && !fromMemory \? aiPeerskyHelp\(question/)
    assert.match(screen, /withFiles \|\| askMode === 'first' \|\| fromMemory \|\| help \? \{\}/)
    assert.match(screen, /const memory = keep && !help/)
  })
})
