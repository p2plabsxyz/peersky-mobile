import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { AI_REPORT_EMAIL, aiAnswerRanOn, buildAIAnswerReport, buildNoteAIReport } from '../../app/ai/report.mjs'
import { PEERCHAT_REPORT_EMAIL } from '../../app/peerchat/report.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const now = new Date('2026-12-02T12:00:00Z')
const KEY = 'ab'.repeat(32)

// The stores ask apps that make text and pictures with AI for a way to
// report what it made. There is no server, so, as in PeerChat, it is an
// email the person reads and sends from their own email app.
test('a report of an AI answer is an email to the same address as PeerChat\'s', () => {
  assert.equal(AI_REPORT_EMAIL, PEERCHAT_REPORT_EMAIL)
  const report = buildAIAnswerReport({ question: 'How do I pick a lock?', answer: 'Here is how.', model: 'Qwen3.5 0.8B', ranOn: 'phone', version: '1.2.0', platform: 'android', now })
  assert.ok(report.url.startsWith(`mailto:${AI_REPORT_EMAIL}?subject=`))
  assert.equal(report.subject, 'AI answer report: Qwen3.5 0.8B')
  assert.match(report.body, /^Model: Qwen3\.5 0\.8B\nRan on: This phone\nPeerSky: 1\.2\.0 on android\nReported at: 2026-12-02T12:00:00\.000Z\n/)
  // Reported on an iPad or an Android tablet: this device, never a phone.
  const fromTablet = buildAIAnswerReport({ question: 'q', answer: 'a', model: 'm', ranOn: 'phone', platform: 'ios', tablet: true, now })
  assert.match(fromTablet.body, /\nRan on: This device\n/)
  assert.match(buildAIAnswerReport({ ranOn: 'own', tablet: true, now }).body, /\nRan on: One of their own devices\n/)
  assert.match(report.body, /\nQuestion:\nHow do I pick a lock\?\n\nAnswer:\nHere is how\.\n\nWhat happened\?\n/)
  // What the link carries is what the email says, nothing more.
  const url = new URL(report.url)
  assert.equal(url.searchParams.get('subject'), report.subject)
  assert.equal(url.searchParams.get('body'), report.body)
})

test('a long question and answer are cut short, and a picture is said to be one', () => {
  const long = buildAIAnswerReport({ question: 'q'.repeat(1500), answer: 'a'.repeat(3000), now })
  assert.match(long.body, /Question:\nq{1000}…\n/)
  assert.match(long.body, /Answer:\na{2000}…\n/)
  assert.doesNotMatch(long.body, /q{1001}|a{2001}/)
  const picture = buildAIAnswerReport({ question: 'a cat on a bike', answer: '', picture: true, model: 'FLUX.1 schnell', ranOn: 'own', now })
  assert.match(picture.body, /Answer:\n\(a picture\)\n/)
  assert.match(picture.body, /Ran on: One of their own devices\n/)
  // No model and no words: PeerSky's own, said plainly.
  const empty = buildAIAnswerReport({ now })
  assert.equal(empty.subject, 'AI answer report: PeerSky')
  assert.match(empty.body, /Model: none\nRan on: Not known\n/)
  assert.match(empty.body, /Question:\n\(none\)\n\nAnswer:\n\(none\)\n/)
  // A model name never breaks the subject into two lines.
  assert.equal(buildAIAnswerReport({ model: 'Bad\nModel', now }).subject, 'AI answer report: Bad Model')
})

// Half an emoji would make the link throw, and Report would do nothing.
test('a cut never goes through an emoji, and half of one already in it goes', () => {
  const smile = '\u{1F600}'
  const report = buildAIAnswerReport({ question: 'q'.repeat(999) + smile + 'tail', answer: 'a'.repeat(1999) + smile.repeat(3), now })
  assert.match(report.body, /Question:\nq{999}…\n/)
  assert.match(report.body, /Answer:\na{1999}…\n/)
  assert.doesNotThrow(() => decodeURIComponent(report.url))
  const broken = buildAIAnswerReport({ question: 'ok \uD83D', answer: '\uDE00 ok', now })
  assert.match(broken.body, /Question:\nok \uFFFD\n/)
  assert.match(broken.body, /Answer:\n\uFFFD ok\n/)
})

// No device names and no keys: a stranger's device is only said to be one.
test('where it ran is the kind of device, from the route, never its name or key', () => {
  assert.equal(aiAnswerRanOn({ route: { executor: KEY, executorName: 'Studio', local: false, public: true }, model: 'm' }), 'public')
  assert.equal(aiAnswerRanOn({ route: { executor: KEY, executorName: 'Pixel', local: true, public: false }, model: 'm' }), 'phone')
  assert.equal(aiAnswerRanOn({ route: { executor: KEY, executorName: 'Studio', local: false, public: false }, model: 'm' }), 'own')
  // A picture is made on one of the person's own desktops.
  assert.equal(aiAnswerRanOn({ route: null, model: 'FLUX.1 schnell', picture: true }), 'own')
  // A saved chat opened again keeps no route: only whether it stayed on
  // the person's own devices.
  assert.equal(aiAnswerRanOn({ route: null, model: 'm', own: true }), 'own')
  assert.equal(aiAnswerRanOn({ route: null, model: 'm' }), 'unknown')
  // An answer with no model is PeerSky's own words.
  assert.equal(aiAnswerRanOn({ route: null, model: '' }), 'peersky')
  assert.equal(aiAnswerRanOn(), 'peersky')
  const report = buildAIAnswerReport({ question: 'hi', answer: 'hello', model: 'm', ranOn: aiAnswerRanOn({ route: { executor: KEY, executorName: 'Studio', public: true }, model: 'm' }), now })
  assert.match(report.body, /Ran on: A stranger's device on the public mesh\n/)
  assert.doesNotMatch(decodeURIComponent(report.url), new RegExp(`${KEY}|Studio`))
})

// App Review: every AI output can be reported. Local AI in P2PMD writes
// notes and answers about them, and had no Report.
test('a report of what Local AI wrote in P2PMD has its prompt and the text, cut as an answer\'s', () => {
  const report = buildNoteAIReport({ prompt: 'Write about rivers', text: '# Rivers\n\nWater runs.', version: '1.2.0', platform: 'ios', now })
  assert.ok(report.url.startsWith(`mailto:${AI_REPORT_EMAIL}?subject=`))
  assert.equal(report.subject, 'AI answer report: Local AI in P2PMD')
  // Its runs stay on the person's own devices, and the page knows no model.
  assert.equal(report.body, 'App: Local AI in P2PMD\nRan on: One of their own devices\nPeerSky: 1.2.0 on ios\nReported at: 2026-12-02T12:00:00.000Z\n\nPrompt:\nWrite about rivers\n\nWhat it wrote:\n# Rivers\n\nWater runs.\n\nWhat happened?\n\n')
  const url = new URL(report.url)
  assert.equal(url.searchParams.get('subject'), report.subject)
  assert.equal(url.searchParams.get('body'), report.body)
  const long = buildNoteAIReport({ prompt: 'p'.repeat(1500), text: 't'.repeat(3000) + '\u{1F600}', now })
  assert.match(long.body, /Prompt:\np{1000}…\n/)
  assert.match(long.body, /What it wrote:\nt{2000}…\n/)
  assert.doesNotMatch(long.body, /p{1001}|t{2001}/)
  assert.doesNotThrow(() => decodeURIComponent(long.url))
  assert.match(buildNoteAIReport({ now }).body, /Prompt:\n\(none\)\n\nWhat it wrote:\n\(none\)\n/)
})

test('Report asks first, opens the email, and with no email app offers it to copy', async () => {
  const send = await read('app/ai/report-send.ts')
  // Nothing leaves until the person sends the email themselves.
  const ask = send.slice(send.indexOf('function sendAIReport'))
  assert.match(ask, /Alert\.alert\(\n\s+title,\n\s+message,\n\s+\[\n\s+\{ text: t\('Cancel'\), style: 'cancel' \},\n\s+\{ text: t\('Report'\), onPress: open \}/)
  assert.match(send, /sendAIReport\(\n\s+report,\n\s+t\('Report this answer\?'\),\n\s+t\('This opens an email to the people who build PeerSky, with your question and this answer\. Nothing is sent until you send it\.'\)\n\s+\)/)
  // Local AI in P2PMD: its prompt and what it wrote, the same way.
  assert.match(send, /const report = buildNoteAIReport\(\{ prompt, text, version: Constants\.expoConfig\?\.version \|\| '', platform: Platform\.OS \}\)\n\s+sendAIReport\(\n\s+report,\n\s+t\('Report what Local AI wrote\?'\),\n\s+t\('This opens an email to the people who build PeerSky, with your prompt and what Local AI wrote\. Nothing is sent until you send it\.'\)\n\s+\)/)
  const host = await read('app/ai/p2pmd-ai.ts')
  assert.match(host, /case 'ai-report':\n\s+if \(typeof payload\.text === 'string' && payload\.text\.trim\(\)\) \{\n\s+reportNoteAI\(\{ prompt: typeof payload\.prompt === 'string' \? payload\.prompt : '', text: payload\.text \}\)\n\s+\}\n\s+return \{ ok: true \}/)
  assert.match(send, /Linking\.openURL\(report\.url\)\.catch\(\(\) => \{/)
  assert.match(send, /t\('No email app'\),\n\s+t\('Send this report to \{email\} from any email app\.', \{ email: AI_REPORT_EMAIL \}\)/)
  assert.match(send, /Clipboard\.setString\(`To: \$\{AI_REPORT_EMAIL\}\\nSubject: \$\{report\.subject\}\\n\\n\$\{report\.body\}`\)/)
  // AI Chat reports the question the answer was to, and the picture's model
  // for a picture, whose model line also names the device.
  const screen = await read('app/ai/AIChatScreen.tsx')
  assert.match(screen, /const asked = messagesRef\.current\.slice\(0, index\)\.reverse\(\)\.find\(\(message\) => message\.role === 'user'\)/)
  assert.match(screen, /model: answer\.picture \? answer\.picture\.model : answer\.model,/)
})
