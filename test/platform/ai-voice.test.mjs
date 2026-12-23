import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import {
  SentenceFeed,
  cleanForSpeech,
  heardWords,
  keepSpeechToText,
  missingForVoice,
  recommendedStt,
  speechLang,
  sayNames,
  silentWav,
  speechSlip,
  spokenSentence,
  sttPackFor,
  voiceSetupPlan,
  voiceSetupProgress,
  withoutSlips
} from '../../app/ai/voice/speech-text.mjs'
import { parseThirdPartyNotices } from '../../app/settings/third-party-notices.mjs'
import { createVoiceLoop, END_PAUSE_MS, GATE, JOIN_MS, LISTEN, LIVE_MS, SHOWN_ANSWER_CHARS, SURE_LANGUAGE_MS, VOICE_LINES, liveLanguageSure, liveWords, segmentWords, shownAnswer, soundsUnfinished, voiceLine } from '../../app/ai/voice/voice-loop.mjs'
import { audioCtxFor, AUDIO_CTX_MARGIN_MS, createSpeechQueue, FINAL_OPTIONS, LIVE_OPTIONS, PRIMER_MS } from '../../app/ai/voice/speech-queue.mjs'
import { callEnd, plainSaid } from '../../app/ai/voice/call-end.mjs'
import { ORB_ACCENT, ORB_CORE, ORB_GLOW, ORB_GRADIENT, ORB_LEVEL_EASE, ORB_SCALE_LEVEL, grayscale, mix, orbLook } from '../../app/ai/voice/voice-orb.mjs'
import { isSlowAnswer, SLOW_ANSWER_MS } from '../../app/ai/slow-note.mjs'
import { AI_PRINCIPLES, AI_READ_FOR_MEANING, AI_VOICE, AI_VOICE_MAX_TOKENS, aiSystemText } from '../../app/ai/ai-chat.mjs'
import { registerCatalogs, tIn } from '../../app/i18n/i18n.mjs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')
const tick = () => new Promise((resolve) => setImmediate(resolve))

describe('voice mode words', () => {
  test('an answer streams out a sentence at a time, the first one soon, code left out', () => {
    const feed = new SentenceFeed()
    assert.deepEqual(feed.push('Paris is the capital'), [])
    assert.deepEqual(feed.push(' of France. It is on the Seine'), ['Paris is the capital of France.'])
    assert.deepEqual(feed.push('.\n```js\nconsole.log(1)\n```\nDone'), ['It is on the Seine.'])
    assert.deepEqual(feed.flush(), ['Done'])
  })

  test('what is read aloud has no Markdown, links or emoji, and English numbers in words', () => {
    assert.equal(cleanForSpeech('**Bold** and [a link](https://example.com) 🎉'), 'Bold and a link')
    // A model's thinking is never said: between its tags, still open, or
    // with no opening tag at all (DeepSeek R1, whose prompt opens the block).
    assert.equal(cleanForSpeech('<think>plan</think>Hello!'), 'Hello!')
    assert.equal(cleanForSpeech('<think>The user says hola. I will greet'), '')
    assert.equal(cleanForSpeech('Alright, the user just sent hola.\nThat should do it.\n</think>\n\nHello! How can I assist you?'), 'Hello! How can I assist you?')
    assert.equal(cleanForSpeech('\n</think>\n\nAlright, the user just sent hola.\n</think>\n\nHello!'), 'Hello!')
    assert.equal(spokenSentence('It costs $5 at 10:30.', 'en'), 'It costs five dollars at ten thirty.')
    assert.equal(spokenSentence('```\ncode\n```', 'en'), '')
    // A web answer's source marks are not read out.
    assert.equal(spokenSentence('Paris is the capital [1]. (Source: [2], [3])', 'en'), 'Paris is the capital.')
  })

  // A link in a spoken answer shows on the screen to tap; aloud, a link is
  // its words and an address is left out, never read letter by letter.
  test('a link is said as its words, and an address is never read out', () => {
    assert.equal(spokenSentence('Buy one at [Example Paper](https://example.com/notebooks/a5?ref=9x2k).', 'en'), 'Buy one at Example Paper.')
    for (const address of ['https://example.com/notebooks/a5?ref=9x2k', 'www.example.com', 'www.example.com/notebooks', 'example.com/notebooks/a5', 'shop.example.co.uk/a5-ruled', '<https://example.com/a5>', '(example.com/a5)']) {
      assert.equal(spokenSentence(`See ${address} for one.`, 'en'), 'See for one.', address)
    }
    assert.equal(spokenSentence('See [example.com/notebooks](https://example.com/notebooks) for one.', 'en'), 'See for one.')
    // A site's name alone is said as a person says it, and words with a
    // slash stay.
    assert.equal(spokenSentence('Example.com sells them, and/or a shop near you, 24/7.', 'en'), 'Example.com sells them, and/or a shop near you, twenty-four/seven.')
  })

  test('a piece of speech is never cut inside a link or an address', () => {
    const pieces = (text, step) => {
      const feed = new SentenceFeed()
      const out = []
      for (let i = 0; i < text.length; i += step) out.push(...feed.push(text.slice(i, i + step)))
      return [...out, ...feed.flush()]
    }
    for (const step of [1, 7, 1000]) {
      // The first piece goes at a comma, but not one in the link's words.
      assert.deepEqual(pieces('You can find a ruled one at [Paper, Pens and More](https://example.com/notebooks/a5), and it costs $4.', step),
        ['You can find a ruled one at [Paper, Pens and More](https://example.com/notebooks/a5),', 'and it costs $4.'], String(step))
      // Nor before an "and" in them, nor at a dot in them.
      assert.deepEqual(pieces('A good place to look for a plain paper notebook today is the [Paper and Notebook Co. Store](https://example.com/a5) online. It ships.', step),
        ['A good place to look for a plain paper notebook today is the [Paper and Notebook Co. Store](https://example.com/a5) online.', 'It ships.'], String(step))
      // A long address goes whole, after the words before it.
      const address = 'https://example.com/notebooks/' + 'a5'.repeat(160)
      const said = pieces(`Buy it here: ${address} today.`, step)
      assert.deepEqual(said, ['Buy it here:', address, 'today.'], String(step))
      assert.deepEqual(said.map((piece) => spokenSentence(piece, 'en')), ['Buy it here:', '', 'today.'])
    }
  })

  test('the voice reads text in the language its script says, else the one heard, else English', () => {
    assert.equal(speechLang('Привет'), 'ru')
    assert.equal(speechLang('नमस्ते'), 'hi')
    assert.equal(speechLang('Bonjour', 'fr'), 'fr')
    // A language the voice does not speak falls back to English.
    assert.equal(speechLang('Hola', 'zz'), 'en')
  })

  test('a cough or a blank written down is not a question', () => {
    assert.equal(heardWords('[BLANK_AUDIO]'), '')
    assert.equal(heardWords('(coughs) *music*'), '')
    assert.equal(heardWords(' What time is it? '), 'What time is it?')
  })

  // What showed for a moment as he began to talk, and what the phone's own
  // whisper.cpp wrote over clips of speech in passes over the first second
  // or two: never what a person said.
  test('a slip of speech to text is told from words by rule', () => {
    const slips = [
      'XXXXAAAAAAAAACAXAXAXAXAXAXAX',
      'Make an image of the image of the image of the image of the image of the',
      'Draw a picture of a picture of a picture of a picture of a picture of',
      'draw a picture of a cat sleeping in the sun '.repeat(5),
      'and image of the red flag, and image of the red flag, and image of the red flag, and image of the red flag,',
      'no no no no no',
      '画像を生成画像を生成画像を生成画像を生成'
    ]
    for (const text of slips) assert.equal(speechSlip(text), true, text)
    // More than anyone says in the time: 25 letters a second and some.
    assert.equal(speechSlip('What is the weather like in Paris today and tomorrow and next week?', 1), true)
    assert.equal(speechSlip('What is the weather like in Paris today and tomorrow and next week?', 4), false)
    const words = [
      'What is the weather like in Paris today?',
      'very very very good',
      'What is one plus one plus one plus one?',
      'What is 1 + 1 + 1 + 1 + 1 + 1?',
      'What is 1000000 times 2?',
      'Donaudampfschifffahrtsgesellschaftskapitän',
      'Mississippi',
      '今天天气怎么样？',
      '是的是的是的',
      'Расскажи мне сказку про дракона.',
      'मुझे एक बिल्ली की तस्वीर बनाओ'
    ]
    for (const text of words) assert.equal(speechSlip(text, 3), false, text)
    // Written down in full: words said over and over once, no letter runs.
    assert.equal(withoutSlips('Draw a picture of a cat sleeping in a cat sleeping in a cat sleeping in a cat sleeping in'), 'Draw a picture of a cat sleeping in')
    assert.equal(withoutSlips('Hmmmmm, what is two plus two?'), 'what is two plus two?')
    assert.equal(heardWords(withoutSlips('XXXXAAAAAAAAACAXAXAXAXAXAXAX')), '')
    assert.equal(withoutSlips('ありがとうございますありがとうございますありがとうございますありがとうございます'), 'ありがとうございます')
    for (const text of words) assert.equal(withoutSlips(text), text)
    // As voice mode takes them: a pass over what is said so far, and a stretch said in full.
    assert.equal(liveWords('XXXXAAAAAAAAACAXAXAXAXAXAXAX', 900), '')
    assert.equal(liveWords('[BLANK_AUDIO]', 900), '')
    assert.equal(liveWords(' What is the ', 900), 'What is the')
    assert.equal(segmentWords('Draw a picture of a picture of a picture of a picture of a picture of a cat.'), 'Draw a picture of a cat.')
  })

  test('says what is missing, and picks whisper base unless the phone has room for small', () => {
    assert.deepEqual(missingForVoice({ packs: [], speech: false }), ['engine'])
    assert.deepEqual(missingForVoice({ packs: [{ kind: 'stt', installed: true }], speech: true }), ['tts'])
    assert.deepEqual(missingForVoice({ packs: [{ kind: 'stt', installed: true }, { kind: 'tts', installed: true }], speech: true }), [])
    assert.equal(recommendedStt(4 * 1024 ** 3), 'whisper-base')
    assert.equal(recommendedStt(8 * 1024 ** 3), 'whisper-small')
    const packs = [{ id: 'whisper-small', kind: 'stt', installed: true }, { id: 'whisper-base', kind: 'stt', installed: true }]
    assert.equal(sttPackFor(packs, 'whisper-small'), 'whisper-small')
    assert.equal(sttPackFor(packs, ''), 'whisper-base')
    assert.equal(sttPackFor([{ id: 'whisper-base', kind: 'stt', installed: false }], ''), '')
  })
})

// The voice module as voice mode sees it, with every call written down.
function fakeNative () {
  const listeners = {}
  const calls = []
  const native = {
    calls,
    emit (name, body) { for (const fn of listeners[name] || []) fn(body) },
    addListener (name, fn) {
      ;(listeners[name] ||= []).push(fn)
      return { remove: () => { listeners[name] = listeners[name].filter((other) => other !== fn) } }
    },
    listeners: (name) => (listeners[name] || []).length,
    async start (options) { calls.push(['start', options]) },
    async stop () { calls.push(['stop']) },
    setMuted (on) { calls.push(['mute', on]) },
    async loadVoice (dir) { calls.push(['load', dir]); return { sampleRate: 44100 } },
    async unloadVoice () { calls.push(['unload']) },
    async speak ({ text, lang }) {
      calls.push(['speak', text, lang])
      native.emit('onPlayback', { playing: true })
      return { stopped: false, samples: 4410, sampleRate: 44100 }
    },
    stopSpeaking () { calls.push(['stopSpeaking']) }
  }
  return native
}

// A clock the test moves on by hand, so pauses of any length take no time.
// Promises waiting on a timer run before the next one is due.
function fakeClock () {
  let now = 0
  let next = 0
  let timers = []
  const clock = {
    get now () { return now },
    setTimer (fn, ms) {
      const id = ++next
      timers.push({ id, at: now + Math.max(0, Number(ms) || 0), fn })
      return id
    },
    clearTimer (id) { timers = timers.filter((timer) => timer.id !== id) },
    wait (ms) { return new Promise((resolve) => { clock.setTimer(resolve, ms) }) },
    async advance (ms) {
      const end = now + ms
      for (;;) {
        await ticks()
        const due = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]
        if (!due) break
        timers = timers.filter((timer) => timer !== due)
        now = due.at
        due.fn()
      }
      now = end
      await ticks()
    }
  }
  return clock
}

function makeLoop (native, overrides = {}) {
  const views = []
  const asked = []
  let tap = null
  let stops = 0
  const clock = overrides.clock || fakeClock()
  const loop = createVoiceLoop({
    native,
    voiceDir: '/voice/supertonic-3',
    sid: 2,
    transcribe: async () => ({ text: 'What is the capital of France?', language: 'en' }),
    ask: async (words, given, options = {}) => { asked.push(options.again ? [words, 'again'] : words); tap = given },
    stopAnswer: () => { stops++ },
    whenIdle: async () => {},
    onChange: (view) => views.push(view),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: () => clock.now,
    ...overrides
  })
  return { loop, views, asked, tap: () => tap, stops: () => stops, clock }
}

// The person stops talking: voice detection says so, the stretch comes as
// a file, and the turn ends once it stays quiet long enough.
async function quietAfter (native, clock, path, ms) {
  native.emit('onSpeaking', { speaking: false })
  native.emit('onSegment', { path, ms })
  await clock.advance(END_PAUSE_MS)
}

// A speech to text that gives each file's words as the test sets them.
function heardFrom (table) {
  return async (path) => ({ text: table[path] ?? '', language: 'en' })
}

describe('voice mode', () => {
  test('listens, writes down what was said, asks it as typed and speaks the answer sentence by sentence', async () => {
    const native = fakeNative()
    const { loop, views, asked, tap, clock } = makeLoop(native)
    assert.equal(await loop.start(), true)
    assert.deepEqual(native.calls.slice(0, 2), [['load', '/voice/supertonic-3'], ['start', LISTEN]])
    assert.equal(loop.state, 'listening')

    native.emit('onSpeaking', { speaking: true })
    assert.equal(loop.state, 'hearing')
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1800)
    assert.deepEqual(asked, ['What is the capital of France?'])
    assert.equal(views.at(-1).heard, 'What is the capital of France?')
    assert.equal(loop.state, 'thinking')

    tap().update('Paris is the capital of France.')
    tap().update('Paris is the capital of France. It sits on the Seine')
    await tick()
    assert.equal(loop.state, 'speaking')
    tap().end({ answer: 'Paris is the capital of France. It sits on the Seine.' })
    await tick()
    await tick()
    const spoken = native.calls.filter((call) => call[0] === 'speak').map((call) => call[1])
    assert.deepEqual(spoken, ['Paris is the capital of France.', 'It sits on the Seine.'])
    // Back to listening once the last piece has played.
    native.emit('onPlayback', { playing: false })
    assert.equal(loop.state, 'listening')
  })

  test('an agent\'s words before it used a tool give way: only its answer is said, and its end lets the agent go on', async () => {
    const native = fakeNative()
    const { loop, views, tap, stops, clock } = makeLoop(native)
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1500)
    // Words of a turn that went on to call a tool: what is still in line
    // is not said, and the words after them are taken as they come.
    tap().update('Let me look that')
    tap().restart()
    assert.equal(views.at(-1).said, '')
    tap().update('Paris is the capital of France.')
    tap().end({ answer: 'Paris is the capital of France.' })
    await tick()
    await tick()
    assert.deepEqual(native.calls.filter((call) => call[0] === 'speak').map((call) => call[1]), ['Paris is the capital of France.'])
    native.emit('onPlayback', { playing: false })
    assert.equal(loop.state, 'listening')
    // An ask the person answers by hand: the answer ends with no words and
    // voice mode closes without stopping the agent.
    await quietAfter(native, clock, '/tmp/heard-2.wav', 1500)
    tap().end({ answer: '' })
    loop.close()
    assert.equal(stops(), 0)
  })

  test('talking over the answer stops it and listens again', async () => {
    const native = fakeNative()
    const { loop, tap, stops, clock } = makeLoop(native)
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1000)
    tap().update('A long answer begins here. ')
    await tick()
    assert.equal(loop.state, 'speaking')
    native.emit('onSpeaking', { speaking: true })
    assert.ok(native.calls.some((call) => call[0] === 'stopSpeaking'))
    assert.equal(stops(), 1)
    assert.equal(loop.speaking, false)
    assert.equal(loop.state, 'hearing')
  })

  test('a short noise is not a question, and muted it hears nothing', async () => {
    const native = fakeNative()
    const { loop, asked } = makeLoop(native)
    await loop.start()
    native.emit('onSegment', { path: '/tmp/click.wav', ms: 120 })
    loop.setMuted(true)
    assert.deepEqual(native.calls.at(-1), ['mute', true])
    assert.equal(loop.state, 'muted')
    native.emit('onSegment', { path: '/tmp/heard.wav', ms: 1500 })
    await tick()
    await tick()
    assert.deepEqual(asked, [])
  })

  test('closing lets the microphone and the voice go, and so does the app going to the background', async () => {
    const native = fakeNative()
    const { loop } = makeLoop(native)
    await loop.start()
    loop.close()
    assert.ok(native.calls.some((call) => call[0] === 'stop'))
    assert.ok(native.calls.some((call) => call[0] === 'unload'))
    assert.equal(native.listeners('onSegment'), 0)

    const again = fakeNative()
    const second = makeLoop(again)
    await second.loop.start()
    again.emit('onStopped', { reason: 'background' })
    await tick()
    assert.equal(second.loop.isOpen, false)
    assert.ok(again.calls.some((call) => call[0] === 'stop'))
  })

  test('a microphone PeerSky may not use is said plainly', async () => {
    const native = fakeNative()
    native.start = async () => { throw Object.assign(new Error('no'), { code: 'ERR_NO_PERMISSION' }) }
    const { loop, views } = makeLoop(native)
    assert.equal(await loop.start(), false)
    assert.equal(views.at(-1).state, 'error')
    assert.equal(views.at(-1).error, 'permission')
  })
})

// A 4 GB iPhone with Qwen3.5 0.8B: PeerSky closed during voice mode and the
// answers took long to start. Speech to text stayed loaded beside the model
// until PeerSky quit, and each spoken question was searched on the web first
// with the globe on and answered at full length.
describe('voice mode on a phone with little memory', () => {
  test('speech to text goes when voice mode closes, and when the phone runs short of memory', async () => {
    const view = await read('app/ai/voice/VoiceMode.tsx')
    const cleanup = view.slice(view.indexOf('    return () => {\n      cancelled = true'), view.indexOf('}, [visible, call, level, attempt])'))
    assert.match(cleanup, /loopRef\.current\?\.close\(\)[\s\S]*void releaseSpeechToText\(\)/)
    assert.match(view, /AppState\.addEventListener\('memoryWarning', \(\) => \{ void releaseSpeechToText\(\) \}\)/)
    const native = await read('app/ai/voice/voice-native.ts')
    assert.match(native, /export function releaseSpeechToText \(\): Promise<void> \{\n\s+return speech\.release\(\)/)
    assert.match(native, /export function warmSpeechToText \(pack: string\) \{\n\s+speech\.warm\(pack\)/)
    // Let go after what is in line, never under a transcription or a load.
    const queue = await read('app/ai/voice/speech-queue.mjs')
    assert.match(queue, /function release \(\) \{\n\s+return onQueue\(letGo\)/)
    assert.match(queue, /return onQueue\(async \(\) => \{\n\s+const started = Date\.now\(\)\n\s+const ctx = await readyFor\(pack\)/)
    assert.doesNotMatch(native + queue, /let loading/)
  })

  test('on a phone with less than 6 GB, speech to text is let go while the answer is made and spoken', async () => {
    const GB = 1024 ** 3
    // iPhone 13 mini: 4 GB, reported a little under.
    assert.equal(keepSpeechToText(3.7 * GB), false)
    assert.equal(keepSpeechToText(undefined), false)
    assert.equal(keepSpeechToText(5.6 * GB), true)
    assert.equal(keepSpeechToText(8 * GB), true)
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /const keep = keepSpeechToText\(\(await readAIDeviceState\(\)\)\?\.total\)/)
    assert.match(view, /letGo: \(\) => \{ if \(!keep\) void releaseSpeechToText\(\) \}/)
  })

  // "In voice mode, find and give me a link for it says it cannot find it.
  // Typed, the same question finds it and gives the link." With the globe
  // on, voice mode never searched, and was told to give no links.
  test('a spoken question gets a short spoken answer, thinking off, searched as the globe is set, links allowed', async () => {
    assert.equal(AI_VOICE_MAX_TOKENS, 256)
    assert.match(AI_VOICE, /one to three short sentences/)
    // PeerSky Desktop's words (voice-mode.js VOICE_ANSWERS): links are allowed.
    assert.match(AI_VOICE, /No lists, headings, tables or code\.$/)
    assert.doesNotMatch(AI_VOICE, /link/i)
    assert.equal(aiSystemText({ voice: true }), `${AI_PRINCIPLES}\n\n${AI_VOICE}`)
    assert.ok(aiSystemText({ voice: true, ask: 'first', memory: 'x' }).startsWith(`${AI_READ_FOR_MEANING}\n\n${AI_VOICE}\n\n`))
    assert.doesNotMatch(aiSystemText({ ask: 'first' }), /talking with you out loud/)
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /const id = sendQuestion\(words\.slice\(0, AI_MAX_PROMPT_CHARS\), webSearch, \[\], \{\n\s+voice: true,/)
    // The globe goes with a spoken question as with a typed one: only a
    // question about the past, or one that asks first, is not searched.
    const ask = chat.slice(chat.indexOf('  async function ask ('), chat.indexOf('  async function askForPicture'))
    assert.doesNotMatch(ask, /voice[^\n]*search = false|search = [^\n]*voice/)
    assert.equal(ask.match(/search = false/g).length, 2)
    assert.match(ask, /if \(fromMemory\) \{\n\s+search = false/)
    assert.match(ask, /if \(askMode === 'first'\) \{\n\s+run\.auto = false\n\s+search = false/)
    assert.match(ask, /: search && askMode !== 'answer' \? \{ search: true, locale: getLanguage\(\) \} : \{ autoSearch: true, locale: getLanguage\(\) \}/)
    assert.match(chat, /aiSystemText\(\{\n\s+ask: askMode,\n\s+voice,/)
    assert.match(chat, /\.\.\.\(voice \? \{ maxTokens: AI_VOICE_MAX_TOKENS, think: false \} : asksForSite\(question\) \? \{ maxTokens: SITE_MAX_TOKENS \} : \{\}\)/)
  })
})

describe('voice mode on the phone', () => {
  test('the screen opens from AI Chat, with Mute, Stop and End, captions and Reduce Motion', async () => {
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /<VoiceMode\n\s+visible=\{voiceVisible\}/)
    assert.match(chat, /accessibilityLabel=\{t\('Talk with AI Chat'\)\}/)
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /AccessibilityInfo\.isReduceMotionEnabled\(\)/)
    assert.match(view, /label=\{view\.muted \? t\('Unmute'\) : t\('Mute'\)\}/)
    assert.match(view, /label=\{t\('Stop'\)\}/)
    assert.match(view, /label=\{t\('End'\)\}/)
    assert.match(view, /accessibilityLiveRegion='polite'/)
    // Behind another app voice mode closes, and the microphone with it.
    assert.match(view, /if \(state === 'background' && !askingMic\.current\) hooks\.current\.onClose\(\)/)
  })

  test('the first question about the microphone leaves voice mode open on Android', async () => {
    // Android asks in a window of its own, and PeerSky goes to the
    // background under it: voice mode closed before the person said yes,
    // and they had to open it again.
    const view = await read('app/ai/voice/VoiceMode.tsx')
    const asking = view.match(/askingMic\.current = true\n\s+try \{\n\s+permission = await requestRecordingPermissionsAsync\(\)\.catch\(\(\) => null\)\n\s+\} finally \{\n\s+askingMic\.current = false\n\s+\}/)
    assert.ok(asking, 'the question is asked with askingMic set, and it is unset however it ends')
    assert.equal(view.match(/requestRecordingPermissionsAsync\(/g).length, 1)
    assert.match(view, /if \(state === 'background' && !askingMic\.current\) hooks\.current\.onClose\(\)/)
  })

  test('the microphone text says it is for AI Chat too, in every language', async () => {
    const app = JSON.parse(await read('app.json'))
    assert.match(app.expo.ios.infoPlist.NSMicrophoneUsageDescription, /AI Chat in voice mode/)
    for (const code of ['de', 'ja', 'ar', 'hi', 'zh-Hans']) {
      const text = JSON.parse(await read(`app/i18n/native/${code}.json`)).ios.NSMicrophoneUsageDescription
      // In the language itself, naming AI Chat as the app does.
      assert.match(text, /AI Chat/, code)
      assert.doesNotMatch(text, /in voice mode/, code)
    }
  })

  test('the voice module ships Silero voice detection, and the engines are pinned by SHA-256', async () => {
    const podspec = await read('modules/peersky-voice/PeerSkyVoice.podspec')
    assert.match(podspec, /silero_vad\.onnx/)
    const gradle = await read('modules/peersky-voice/android/build.gradle')
    assert.match(gradle, /assets\.srcDirs \+= \['\.\.\/assets'\]/)
    const ios = await read('scripts/build-voice-ios.sh')
    assert.match(ios, /SHERPA_SHA256=24ecc0fccf6344c2556e7c229c849e9f61bf9456b915615197d85f35e3f177e7/)
    assert.match(ios, /ORT_SHA256=2c2299acbb461d26d4bac4bc85985d40e7c7177ed6072703ae0846d88b0b4599/)
    const android = await read('scripts/fetch-voice-android.mjs')
    assert.match(android, /a8d09d1d32f3eb8520482c6d3d43fae674681c5b050385967c70a3c2c9bf0ee7/)
    const ignore = await read('.gitignore')
    assert.match(ignore, /^\/modules\/peersky-voice\/ios\/Frameworks\/$/m)
    assert.match(ignore, /^\/modules\/peersky-voice\/android\/libs\/$/m)
    // The microphone stops when the app leaves the screen, on both phones.
    assert.match(await read('modules/peersky-voice/ios/PeerSkyVoiceModule.swift'), /OnAppEntersBackground \{\n\s+self\.voice\.stop\(reason: "background"\)/)
    assert.match(await read('modules/peersky-voice/android/src/main/java/xyz/p2plabs/peersky/voice/PeerSkyVoiceModule.kt'), /OnActivityEntersBackground \{\n\s+engine\?\.stop\("background"\)/)
  })
})

describe('local models take longer', () => {
  test('says so under Thinking after 10 seconds with no words, and not once words come', () => {
    const waiting = { content: '', status: 'waiting', search: null, pictureStep: null }
    assert.equal(SLOW_ANSWER_MS, 10000)
    assert.equal(isSlowAnswer(waiting, 1000, 1000 + 9999), false)
    assert.equal(isSlowAnswer(waiting, 1000, 1000 + 10000), true)
    // A wait that says why needs no note that it may take long.
    assert.equal(isSlowAnswer({ ...waiting, waiting: { reason: 'busy', why: 'memory', devices: [{ name: 'Studio' }] } }, 1000, 1000 + 60000), false)
    // Thinking out loud with no answer yet still counts.
    assert.equal(isSlowAnswer({ ...waiting, status: 'streaming' }, 1000, 20000), true)
    assert.equal(isSlowAnswer({ ...waiting, status: 'streaming', content: 'Paris' }, 1000, 20000), false)
    // The web search and a picture show their own steps.
    assert.equal(isSlowAnswer({ ...waiting, search: { step: 'reading' } }, 1000, 20000), false)
    assert.equal(isSlowAnswer({ ...waiting, pictureStep: { phase: 'steps' } }, 1000, 20000), false)
    assert.equal(isSlowAnswer({ ...waiting, status: 'done' }, 1000, 20000), false)
  })

  test('AI Chat says under Thinking that local models can take longer', async () => {
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /t\('Local models run on your devices, so this can take a little longer\. Thanks for waiting\.'\)/)
  })
})

test('the Android app leaves out the sherpa-onnx libraries nothing loads, once', async () => {
  const { addVoiceExcludes } = require('../../plugins/with-voice-libs.js')
  const once = addVoiceExcludes('android {\n}\n')
  assert.match(once, /excludes \+= '\*\*\/libsherpa-onnx-c-api\.so'/)
  assert.match(once, /excludes \+= '\*\*\/libsherpa-onnx-cxx-api\.so'/)
  assert.equal(addVoiceExcludes(once), once)
  assert.ok(JSON.parse(await read('app.json')).expo.plugins.includes('./plugins/with-voice-libs'))
})

// The packs as the backend lists them (backend/ai/voice.mjs).
const PACKS = [
  { id: 'whisper-base', kind: 'stt', name: 'Whisper base', bytes: 59707625, installed: false, download: null },
  { id: 'whisper-small', kind: 'stt', name: 'Whisper small', bytes: 190085487, installed: false, download: null },
  { id: 'supertonic-3', kind: 'tts', name: 'Supertonic 3', bytes: 145295768, installed: false, download: null }
]
const withInstalled = (...ids) => PACKS.map((pack) => ({ ...pack, installed: ids.includes(pack.id) }))

describe('getting a voice on the voice screen', () => {
  test('offers only what is missing: with speech to text here, only the voice', () => {
    const plan = voiceSetupPlan({ packs: withInstalled('whisper-small'), totalMemory: 4 * 1024 ** 3 })
    assert.deepEqual(plan.missing, ['tts'])
    assert.deepEqual(plan.get.map((pack) => pack.id), ['supertonic-3'])
    assert.equal(plan.bytes, 145295768)
    const only = voiceSetupPlan({ packs: withInstalled('supertonic-3'), totalMemory: 4 * 1024 ** 3 })
    assert.deepEqual(only.missing, ['stt'])
    assert.deepEqual(only.get.map((pack) => pack.id), ['whisper-base'])
  })

  test('with nothing here, the speech to text model for the phone\'s memory and the default voice, with their size', () => {
    const small = voiceSetupPlan({ packs: PACKS, totalMemory: 4 * 1024 ** 3 })
    assert.deepEqual(small.get.map((pack) => pack.id), ['whisper-base', 'supertonic-3'])
    assert.equal(small.bytes, 59707625 + 145295768)
    const big = voiceSetupPlan({ packs: PACKS, totalMemory: 8 * 1024 ** 3 })
    assert.deepEqual(big.get.map((pack) => pack.id), ['whisper-small', 'supertonic-3'])
    // Voice detection ships with the app: it is never something to get.
    assert.equal([...small.get, ...big.get].some((pack) => /vad|silero|detect/i.test(`${pack.id} ${pack.kind} ${pack.name}`)), false)
    assert.deepEqual(voiceSetupPlan({ packs: withInstalled('whisper-base', 'supertonic-3') }), { missing: [], get: [], bytes: 0 })
  })

  test('follows the download across its parts, to done or to why it failed', () => {
    const ids = ['whisper-base', 'supertonic-3']
    const half = PACKS.map((pack) => pack.id === 'whisper-base'
      ? { ...pack, installed: true }
      : pack.id === 'supertonic-3' ? { ...pack, download: { state: 'downloading', received: 43144567, total: 145295768 } } : pack)
    assert.deepEqual(voiceSetupProgress(half, ids), { percent: 50, done: false, failed: '', checking: false })
    assert.equal(voiceSetupProgress(withInstalled(...ids), ids).done, true)
    const failed = PACKS.map((pack) => pack.id === 'supertonic-3' ? { ...pack, download: { state: 'failed', received: 0, total: 1, error: 'ERR_NO_SPACE' } } : pack)
    assert.equal(voiceSetupProgress(failed, ids).failed, 'ERR_NO_SPACE')
    assert.equal(voiceSetupProgress(PACKS, []).done, false)
  })

  test('the screen says exactly what is missing, downloads with one button and then starts', async () => {
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /if \(stt && tts\) return t\('Get speech to text and a voice for answers'\)\n\s+if \(tts\) return t\('Get a voice for answers'\)\n\s+return t\('Get speech to text'\)/)
    assert.match(view, /t\('Download voice \(\{size\}\)', \{ size: formatAIModelSize\(plan\.bytes\) \}\)/)
    assert.match(view, /call\(RPC_AI_MEDIA, \{ op: 'voice-download', id \}\)/)
    assert.match(view, /call\(RPC_AI_MEDIA, \{ op: 'voice-cancel', id \}\)/)
    assert.match(view, /t\('Downloading, \{percent\}%', \{ percent: download\.percent \}\)/)
    // Done: voice mode starts again, by itself.
    assert.match(view, /\} else if \(progress\.done\) \{\n\s+setDownload\(null\)\n\s+setAttempt\(\(count\) => count \+ 1\)/)
    assert.match(view, /\}, \[visible, call, level, attempt\]\)/)
    // The old line that sent everyone to Settings is gone.
    assert.doesNotMatch(view, /Get them in Settings/)
  })
})

describe('voice detection ships with the app', () => {
  test('nothing lists it, asks for it or says to download it', async () => {
    const strings = JSON.parse(await read('app/i18n/strings.json')).strings
    assert.deepEqual(strings.filter((text) => /voice detection|stop talking/i.test(text)), [])
    const settings = await read('app/settings/AIVoice.tsx')
    assert.doesNotMatch(settings, /Voice detection comes with PeerSky/)
    // Words on screen are whole sentences PeerSky wrote, never put together
    // from a model's name or description.
    for (const file of ['app/ai/voice/VoiceMode.tsx', 'app/settings/AIVoice.tsx', 'app/ai/voice/voice-loop.mjs']) {
      const source = await read(file)
      assert.doesNotMatch(source, /`[^`]*Download \$\{/, file)
      assert.doesNotMatch(source, /\.(why|title|description)\b[^\n]*toLowerCase/, file)
    }
  })

  test('a build without it says voice mode is not in this build, and the phone finds it in the app itself', async () => {
    const native = fakeNative()
    native.start = async () => { throw Object.assign(new Error('missing'), { code: 'ERR_NO_VAD' }) }
    const { loop, views } = makeLoop(native)
    assert.equal(await loop.start(), false)
    assert.equal(views.at(-1).error, 'engine')

    const swift = await read('modules/peersky-voice/ios/VoiceEngine.swift')
    // The app's own bundle first: where a phone and the simulator both keep it.
    assert.match(swift, /let homes = \[Bundle\.main, Bundle\(for: VoiceEngine\.self\)\]/)
    assert.match(swift, /home\.url\(forResource: "PeerSkyVoice", withExtension: "bundle"\)/)
    const module = await read('modules/peersky-voice/ios/PeerSkyVoiceModule.swift')
    assert.match(module, /"vad": VoiceEngine\.hasSpeech && VoiceEngine\.vadModelPath\(\) != nil/)
    assert.match(module, /throw VoiceException\(error\.code, error\.message\)/)
    const podspec = await read('modules/peersky-voice/PeerSkyVoice.podspec')
    assert.match(podspec, /s\.resource_bundles = \{ 'PeerSkyVoice' => \['assets\/silero_vad\.onnx'\] \}/)
    const kotlin = await read('modules/peersky-voice/android/src/main/java/xyz/p2plabs/peersky/voice/VoiceEngine.kt')
    assert.match(kotlin, /const val VAD_ASSET = "silero_vad\.onnx"/)
    assert.match(kotlin, /throw VoiceFailure\("ERR_NO_VAD"/)
    assert.match(await read('app/ai/voice/voice-native.ts'), /speech: info\?\.speech === true && info\?\.vad === true/)
  })
})

describe('the voice engine in builds', () => {
  test('the Android release fetches the checked engine before it builds, and checks the APK has it', async () => {
    const release = await read('.github/workflows/release-apk.yml')
    const fetch = release.indexOf('run: node scripts/fetch-voice-android.mjs')
    assert.ok(fetch > 0)
    assert.ok(fetch < release.indexOf('npx expo prebuild --platform android'))
    assert.ok(fetch < release.indexOf('gradle-retry.sh :app:assembleRelease'))
    for (const entry of ['lib/arm64-v8a/libsherpa-onnx-jni.so', 'lib/arm64-v8a/libonnxruntime.so', 'assets/silero_vad.onnx']) assert.ok(release.includes(entry), entry)
    // A file that is not the pinned one stops the job.
    const script = await read('scripts/fetch-voice-android.mjs')
    assert.match(script, /if \(got !== want\) \{\n\s+rmSync\(part, \{ force: true \}\)\n\s+throw new Error/)
    assert.match(script, /process\.exit\(1\)/)
  })

  test('CI compiles both apps with the engine in place', async () => {
    const ci = await read('.github/workflows/ci.yml')
    assert.ok(ci.indexOf('run: node scripts/fetch-voice-android.mjs') < ci.indexOf('npx expo prebuild --platform android'))
    const build = ci.indexOf('run: scripts/build-voice-ios.sh')
    assert.ok(build > 0 && build < ci.indexOf('npx expo prebuild --platform ios'))
    assert.match(ci, /path: modules\/peersky-voice\/ios\/Frameworks\n\s+key: voice-ios-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\('scripts\/build-voice-ios\.sh'\) \}\}/)
  })

  test('the licenses page names who holds the copyright of what the voice engine is built with', async () => {
    const notices = parseThirdPartyNotices(await read('assets/licenses/third-party-notices.txt'))
    const item = (name) => notices.sections.flatMap((section) => section.data).find((entry) => entry.name === name)
    // OpenFst's own COPYING line, as its license asks.
    assert.match(item('OpenFst').text, /^Copyright 2005-2026 \w+ LLC\.$/m)
    assert.match(item('OpenFst').text, /Apache License/)
    assert.match(item('simple-sentencepiece').text, /^Copyright 2024 Wei Kang/)
    assert.match(item('Darts-clone').text, /Copyright \(c\) 2008-2014, Susumu Yata/)
    assert.match(item('ThreadPool').text, /Copyright \(c\) 2012 Jakob Progsch/)
  })
})

// Voice mode shows the words while they are said, and talk over an answer
// that is being made joins the question instead of waiting.
describe('voice mode as it hears', () => {
  test('shows the words as they are said, the newest only, then all of it once it is written down', async () => {
    const native = fakeNative()
    const live = []
    let release = null
    const { loop, views, asked, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'What is the capital of France?' }),
      transcribeLive: async (newest) => {
        const { path } = newest()
        live.push(path)
        if (path === '/tmp/partial-1.wav') await new Promise((resolve) => { release = resolve })
        return { text: { '/tmp/partial-1.wav': 'What is', '/tmp/partial-2.wav': 'Ignored', '/tmp/partial-3.wav': 'What is the capital' }[path] || '' }
      }
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    native.emit('onPartial', { path: '/tmp/partial-1.wav', ms: 900 })
    // Two more come while the first is written down: only the newest is.
    native.emit('onPartial', { path: '/tmp/partial-2.wav', ms: 1700 })
    native.emit('onPartial', { path: '/tmp/partial-3.wav', ms: 2500 })
    release()
    await ticks()
    assert.deepEqual(live, ['/tmp/partial-1.wav', '/tmp/partial-3.wav'])
    assert.ok(views.some((view) => view.heard === 'What is' && view.state === 'hearing'))
    assert.equal(views.at(-1).heard, 'What is the capital')
    // All of it is in: what was said in full is what shows and is asked.
    await quietAfter(native, clock, '/tmp/heard-1.wav', 2600)
    assert.deepEqual(asked, ['What is the capital of France?'])
    assert.equal(views.at(-1).heard, 'What is the capital of France?')
  })

  test('a slip of speech to text never shows, the words before stay, and a stretch said in full goes without it', async () => {
    const native = fakeNative()
    const { loop, views, asked, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'Draw a picture of a picture of a picture of a picture of a cat sleeping in the snow.' }),
      transcribeLive: async (newest) => ({ text: { '/tmp/partial-1.wav': 'Draw a', '/tmp/partial-2.wav': 'XXXXAAAAAAAAACAXAXAXAXAXAXAX', '/tmp/partial-3.wav': 'Draw a picture of a picture of a picture of a picture of a picture of' }[newest().path] || '', language: 'en' })
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    for (const [n, ms] of [[1, 900], [2, 1200], [3, 1500]]) {
      native.emit('onPartial', { path: `/tmp/partial-${n}.wav`, ms })
      await ticks()
    }
    assert.deepEqual([...new Set(views.map((view) => view.heard).filter(Boolean))], ['Draw a'])
    await quietAfter(native, clock, '/tmp/heard-1.wav', 2200)
    assert.deepEqual(asked, ['Draw a picture of a cat sleeping in the snow.'])
    assert.equal(views.at(-1).heard, 'Draw a picture of a cat sleeping in the snow.')
  })

  // English said softly in a noisy room showed as "電視到K越發" for a moment.
  test('before the language is known, a short pass in another language than English or the app\'s shows once a second one hears it too', async () => {
    assert.equal(SURE_LANGUAGE_MS, 1500)
    assert.equal(liveLanguageSure('en', '', 900, 'en'), true)
    assert.equal(liveLanguageSure('zh', '', 900, 'en'), false)
    assert.equal(liveLanguageSure('zh', 'zh', 1200, 'en'), true)
    assert.equal(liveLanguageSure('zh', 'en', 1200, 'en'), false)
    assert.equal(liveLanguageSure('zh', '', 900, 'zh-Hans'), true)
    assert.equal(liveLanguageSure('pt', '', 900, 'pt-BR'), true)
    assert.equal(liveLanguageSure('hi', '', SURE_LANGUAGE_MS, 'en'), true)
    // Whisper gave no language: nothing to go by.
    assert.equal(liveLanguageSure('', '', 900, 'en'), true)

    const native = fakeNative()
    const passes = {
      '/tmp/partial-1.wav': { text: '電視到K越發', language: 'zh' },
      '/tmp/partial-2.wav': { text: 'What is the', language: 'en' },
      '/tmp/partial-3.wav': { text: '¿Qué hora', language: 'es' },
      '/tmp/partial-4.wav': { text: '¿Qué hora es?', language: 'es' }
    }
    const { loop, views } = makeLoop(native, { transcribeLive: async (newest) => passes[newest().path] })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    const shown = () => [...new Set(views.map((view) => view.heard).filter(Boolean))]
    native.emit('onPartial', { path: '/tmp/partial-1.wav', ms: 900 })
    await ticks()
    assert.deepEqual(shown(), [])
    native.emit('onPartial', { path: '/tmp/partial-2.wav', ms: 1200 })
    await ticks()
    assert.deepEqual(shown(), ['What is the'])
    // Spanish, in an English app: once two passes in a row hear it.
    native.emit('onPartial', { path: '/tmp/partial-3.wav', ms: 900 })
    await ticks()
    assert.deepEqual(shown(), ['What is the'])
    native.emit('onPartial', { path: '/tmp/partial-4.wav', ms: 1200 })
    await ticks()
    assert.deepEqual(shown(), ['What is the', '¿Qué hora es?'])
  })

  test('words written down after all of it came, or while the answer is spoken, never show', async () => {
    const native = fakeNative()
    let release = null
    const { loop, views, tap, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'Tell me a joke' }),
      transcribeLive: async () => {
        await new Promise((resolve) => { release = resolve })
        return { text: 'Tell me' }
      }
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    native.emit('onPartial', { path: '/tmp/partial-1.wav', ms: 900 })
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/heard-1.wav', ms: 1500 })
    await ticks()
    release()
    await clock.advance(END_PAUSE_MS)
    assert.ok(!views.some((view) => view.heard === 'Tell me'))
    tap().update('Why did the chicken cross the road? ')
    await tick()
    assert.equal(loop.state, 'speaking')
    native.emit('onPartial', { path: '/tmp/partial-2.wav', ms: 900 })
    release?.()
    await ticks()
    assert.equal(views.at(-1).heard, 'Tell me a joke')
  })

  test('talk while it still thinks adds to the question: one question, one answer', async () => {
    const native = fakeNative()
    const { loop, views, asked, stops, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'What is a good place to visit in Goa?', '/tmp/heard-2.wav': 'And how far is it from Pune?' })
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1800)
    assert.equal(loop.state, 'thinking')
    // Still thinking, the person talks on: the answer stops as talk is noticed.
    native.emit('onSpeaking', { speaking: true })
    assert.equal(stops(), 1)
    assert.equal(loop.state, 'hearing')
    await quietAfter(native, clock, '/tmp/heard-2.wav', 1500)
    // Asked again as one, in place of the first: no answer beside it.
    assert.deepEqual(asked, ['What is a good place to visit in Goa?', ['What is a good place to visit in Goa? And how far is it from Pune?', 'again']])
    assert.equal(stops(), 1)
    assert.equal(views.at(-1).heard, 'What is a good place to visit in Goa? And how far is it from Pune?')
    assert.equal(loop.state, 'thinking')
  })

  test('words that come in full before the talk was clear are added too', async () => {
    const native = fakeNative()
    const { loop, asked, stops, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'Plan a hike', '/tmp/heard-2.wav': 'near Pune' })
    })
    await loop.start()
    native.emit('onSegment', { path: '/tmp/heard-1.wav', ms: 1200 })
    await clock.advance(END_PAUSE_MS)
    native.emit('onSegment', { path: '/tmp/heard-2.wav', ms: 600 })
    await clock.advance(END_PAUSE_MS)
    assert.deepEqual(asked, ['Plan a hike', ['Plan a hike near Pune', 'again']])
    assert.equal(stops(), 1)
  })

  test('a cough over a question still thinking asks it again as it was', async () => {
    const native = fakeNative()
    const { loop, asked, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'What time is it in Tokyo?', '/tmp/cough.wav': '(coughs)' })
    })
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1500)
    native.emit('onSpeaking', { speaking: true })
    await quietAfter(native, clock, '/tmp/cough.wav', 500)
    assert.deepEqual(asked, ['What time is it in Tokyo?', ['What time is it in Tokyo?', 'again']])
  })

  test('talk over the answer while it is spoken stops it and joins the question: one answer for all of it', async () => {
    const native = fakeNative()
    const { loop, asked, tap, stops, views, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'Tell me about Pune', '/tmp/heard-2.wav': 'and how to get there from Goa' })
    })
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1500)
    tap().update('Pune is a city in India. ')
    await tick()
    assert.equal(loop.state, 'speaking')
    native.emit('onSpeaking', { speaking: true })
    assert.equal(stops(), 1)
    assert.equal(loop.state, 'hearing')
    await quietAfter(native, clock, '/tmp/heard-2.wav', 1500)
    assert.deepEqual(asked, ['Tell me about Pune', ['Tell me about Pune and how to get there from Goa', 'again']])
    assert.equal(views.at(-1).heard, 'Tell me about Pune and how to get there from Goa')
  })

  test('the answer shows whole, so a link in it is never cut in half', () => {
    assert.equal(shownAnswer('Open [P2PMD](peersky://p2p/p2pmd/).'), 'Open [P2PMD](peersky://p2p/p2pmd/).')
    const long = 'word '.repeat(SHOWN_ANSWER_CHARS)
    const shown = shownAnswer(long)
    assert.ok(shown.length <= SHOWN_ANSWER_CHARS && shown.startsWith('word'))
  })
})

describe('voice mode on the phone', () => {
  test('the phone writes down what is said so far and voice mode shows it', async () => {
    const swift = await read('modules/peersky-voice/ios/VoiceEngine.swift')
    assert.match(swift, /emit\?\("onPartial", \["path": url\.path, "ms": /)
    assert.match(swift, /let every = \(options\["partialMs"\] as\? NSNumber\)\?\.doubleValue \?\? 0/)
    assert.match(await read('modules/peersky-voice/ios/PeerSkyVoiceModule.swift'), /Events\("onLevel", "onSpeaking", "onSegment", "onPartial", "onPlayback", "onStopped"\)/)
    const kotlin = await read('modules/peersky-voice/android/src/main/java/xyz/p2plabs/peersky/voice/VoiceEngine.kt')
    assert.match(kotlin, /emit\("onPartial", mapOf\("path" to file\.absolutePath, "ms" to /)
    assert.match(await read('modules/peersky-voice/android/src/main/java/xyz/p2plabs/peersky/voice/PeerSkyVoiceModule.kt'), /Events\("onLevel", "onSpeaking", "onSegment", "onPartial", "onPlayback", "onStopped"\)/)
    const native = await read('app/ai/voice/voice-native.ts')
    assert.match(native, /export function transcribeLive \(pack: string, path: string \| \{ path: string, ms\?: number \} \| \(\(\) => string \| \{ path: string, ms\?: number \}\), language = 'auto'\)[^\n]*\{\n\s+return speech\.transcribeLive\(pack, path, language\)/)
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /transcribeLive: \(newest: \(\) => \{ path: string, ms: number \}, language: string\) => transcribeLive\(stt, newest, language \|\| 'auto'\),\n\s+warm: \(\) => warmSpeechToText\(stt\),/)
  })

  test('while it thinks long, voice mode says local models take longer, as typed chat does', async () => {
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /\{state === 'thinking' && slow && \(\n\s+<Text style=\{\[styles\.slow, \{ color: colors\.muted \}\]\}>\n\s+\{t\('Local models run on your devices, so this can take a little longer\. Thanks for waiting\.'\)\}/)
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /const voiceSlow = voiceAnswer \? isSlowAnswer\(voiceAnswer as ChatMessage, askedAtRef\.current\.get\(voiceAnswer\.id\), clock\) : false/)
    assert.match(chat, /slow=\{voiceSlow\}/)
  })

  test('links in a spoken answer open in PeerSky, and the chat keeps them', async () => {
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /<AIMarkdown[\s\S]{0,400}text=\{view\.said\}[\s\S]{0,120}onOpenUrl=\{onOpenUrl\}/)
    // A web answer's [n] open its pages there too, as in the chat, until
    // the next question.
    assert.match(view, /<AIMarkdown[^>]+sources=\{sources\}/)
    assert.doesNotMatch(view, /sources=\{\[\]\}/)
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /const voiceShown = voiceVisible && voiceAskedRef\.current \? messages\.find\(\(message\) => message\.id === voiceAskedRef\.current\?\.answerId\) : undefined\n\s+const voiceSources = answerSources\(voiceShown\?\.search\)/)
    assert.match(chat, /<VoiceMode[\s\S]{0,400}sources=\{voiceSources\}/)
    assert.match(chat, /const sources = answerSources\(search\)/)
    assert.match(chat, /onOpenUrl=\{\(url\) => \{\n\s+setVoiceVisible\(false\)\n\s+onOpenUrl\(url\)\n\s+\}\}/)
    // The answer is heard from the start: PeerSky's own answer ends at once,
    // and voice mode waited in Thinking for good when it was told too late.
    assert.match(chat, /onAsked\?\.\(answer\.id\)\n\s+void ask\(history, answer\.id/)
    assert.match(chat, /onAsked: \(answerId\) => \{\n\s+voiceTapRef\.current = \{ answerId, tap \}/)
    // A question added to replaces the one it stopped, with its answer.
    assert.match(chat, /if \(again && last && !runRef\.current && [^\n]+\) \{\n\s+updateMessages\(\(list\) => list\.slice\(0, -2\)\)/)
  })

  // "The voice is pronouncing it as PeerSkii, it should say Peer-Sky.."
  test('PeerSky\'s names are said right, and shown as they are', () => {
    assert.equal(sayNames('PeerSky, PeerChat, PeerPad, PeerTunes and P2PMD'), 'Peer Sky, Peer Chat, Peer Pad, Peer Tunes and P 2 P M D')
    assert.equal(spokenSentence('Open [P2PMD](peersky://p2p/p2pmd/) in PeerSky.', 'en'), 'Open P two P M D in Peer Sky.')
    assert.equal(spokenSentence('PeerSky is peer to peer (P2P).', 'en'), 'Peer Sky is peer to peer (P two P).')
    // Words that only hold the names stay as they are.
    assert.equal(sayNames('PeerSkyline and p2pmdx'), 'PeerSkyline and p2pmdx')
  })
})

// Voice mode's blue circle on the phone is drawn exactly as the desktop's.
describe('voice mode\'s circle is desktop\'s', () => {
  test('the same blue, gradients, glow and movement as desktop\'s CSS', () => {
    assert.equal(ORB_ACCENT, '#3b82f6')
    assert.deepEqual(mix('#3b82f6', '#ffffff', 0.55), [147, 186, 250])
    assert.deepEqual(mix('#3b82f6', '#7c5cff', 0.8), [72, 122, 248])
    assert.deepEqual(grayscale([59, 130, 246], 0.6), [98, 126, 172])
    assert.equal(ORB_GRADIENT.listen, 'radial-gradient(circle at 35% 30%, rgb(147, 186, 250), rgb(59, 130, 246) 60%, rgb(41, 91, 172))')
    assert.equal(ORB_GRADIENT.speak, 'radial-gradient(circle at 35% 30%, rgb(186, 211, 252), rgb(72, 122, 248) 60%, rgb(35, 78, 148))')
    assert.equal(ORB_GLOW.moving, 'rgba(59, 130, 246, 0.45)')
    assert.match(ORB_CORE, /^radial-gradient\(circle closest-side, rgba\(255, 255, 255, 0\.35\)/)
    assert.equal(ORB_LEVEL_EASE, 0.35)
    assert.equal(ORB_SCALE_LEVEL, 0.22)
    assert.deepEqual(orbLook('listening'), { gradient: ORB_GRADIENT.listen, glow: ORB_GLOW.moving, opacity: 1, breathe: false, still: false })
    assert.deepEqual(orbLook('speaking').gradient, ORB_GRADIENT.speak)
    assert.deepEqual([orbLook('thinking').opacity, orbLook('thinking').breathe], [0.8, true])
    for (const state of ['muted', 'starting', 'setup', 'error']) assert.deepEqual([orbLook(state).opacity, orbLook(state).gradient], [0.45, ORB_GRADIENT.quiet], state)
    assert.deepEqual([orbLook('setup', { downloading: true }).opacity, orbLook('setup', { downloading: true }).breathe], [0.6, true])
    // Reduce Motion: no scale, no breath, a smaller glow.
    assert.deepEqual([orbLook('thinking', { reduceMotion: true }).breathe, orbLook('listening', { reduceMotion: true }).glow], [false, ORB_GLOW.still])
  })

  test('the screen draws it that way, eased each frame, breathing in 2.4 s', async () => {
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /current \+= \(target - current\) \* ORB_LEVEL_EASE/)
    assert.match(view, /experimental_backgroundImage: look\.gradient/)
    assert.match(view, /boxShadow: \[\{ offsetX: 0, offsetY: 0, blurRadius: glow, color: look\.glow \}\]/)
    assert.match(view, /Animated\.timing\(breath, \{ toValue: 1\.02, duration: 1200, easing: Easing\.bezier\(0\.42, 0, 0\.58, 1\)/)
    // At once, as desktop's theme makes it there.
    assert.match(view, /opacity: look\.opacity,/)
    assert.doesNotMatch(view, /styles\.halo/)
  })
})

// whisper.rn as the speech to text queue sees it: each load and each pass
// waits until the test lets it go, and a stopped pass ends at once.
function fakeWhisper () {
  const log = []
  const passes = []
  const loads = []
  const later = () => {
    let done = null
    const promise = new Promise((resolve) => { done = resolve })
    return { promise, done }
  }
  const context = (pack) => ({
    transcribe (path, options) {
      const step = later()
      log.push(['transcribe', path, options])
      passes.push({ path, options, done: (text, language = 'en') => step.done({ result: text, language, isAborted: false }) })
      return { promise: step.promise, stop: async () => { log.push(['stop', path]); step.done({ result: '', isAborted: true }) } }
    },
    async release () { log.push(['release', pack]) }
  })
  return {
    log,
    passes,
    loads,
    load (pack) {
      log.push(['load', pack])
      const step = later()
      loads.push(() => step.done(context(pack)))
      return step.promise
    }
  }
}
const ticks = async (n = 6) => { for (let i = 0; i < n; i++) await tick() }

// The phone did not show the words as they were said, as the desktop does. On
// a 4 GB iPhone speech to text is let go after each question; a pass over the
// words so far found the model loading and gave up (null whenever anything was
// in line), the next one loaded it itself, and Whisper's language check ran
// its encoder twice per pass. By the time words came back the person had
// stopped, and they were dropped.
describe('voice mode shows the words as they are said on a phone', () => {
  test('a pass over what is said so far waits for the model to load instead of giving up', async () => {
    const whisper = fakeWhisper()
    const speech = createSpeechQueue({ load: (pack) => whisper.load(pack) })
    speech.warm('whisper-base')
    const live = speech.transcribeLive('whisper-base', '/tmp/partial-1.wav', 'en')
    await ticks()
    whisper.loads.shift()()
    await ticks()
    assert.equal(whisper.passes.length, 1)
    whisper.passes.shift().done('What is')
    assert.deepEqual(await live, { text: 'What is', language: 'en' })
    // Loaded once, not again for the pass.
    assert.equal(whisper.log.filter((entry) => entry[0] === 'load').length, 1)
  })

  test('what was said in full stops a pass that runs and goes first, and never waits behind one', async () => {
    const whisper = fakeWhisper()
    const speech = createSpeechQueue({ load: (pack) => whisper.load(pack) })
    speech.warm('whisper-base')
    await ticks()
    whisper.loads.shift()()
    await ticks()
    const live = speech.transcribeLive('whisper-base', '/tmp/partial-2.wav', 'en')
    await ticks()
    assert.equal(whisper.passes.length, 1)
    const full = speech.transcribe('whisper-base', '/tmp/heard-1.wav', 'auto')
    assert.deepEqual(whisper.log.at(-1), ['stop', '/tmp/partial-2.wav'])
    assert.equal(await live, null)
    await ticks()
    const pass = whisper.passes.find((item) => item.path === '/tmp/heard-1.wav')
    assert.ok(pass, 'what was said in full is written down at once')
    // While it is written down, a pass over what is said so far is not started.
    assert.equal(await speech.transcribeLive('whisper-base', '/tmp/partial-3.wav', 'en'), null)
    pass.done('What is the capital of France?')
    assert.equal((await full).text, 'What is the capital of France?')
    assert.equal(whisper.passes.filter((item) => item.path === '/tmp/partial-3.wav').length, 0)
  })

  test('a pass that waited for the model takes the newest file of what is said so far, not its own old one', async () => {
    const whisper = fakeWhisper()
    const speech = createSpeechQueue({ load: (pack) => whisper.load(pack) })
    let newest = '/tmp/partial-1.wav'
    const live = speech.transcribeLive('whisper-base', () => newest, 'en')
    await ticks()
    // The phone keeps the newest few: by the time the model is in, partial-1 is gone.
    newest = '/tmp/partial-5.wav'
    whisper.loads.shift()()
    await ticks()
    assert.equal(whisper.passes[0].path, '/tmp/partial-5.wav')
    whisper.passes.shift().done('Explain how a rainbow forms')
    assert.equal((await live).text, 'Explain how a rainbow forms')
  })

  test('what is said so far is one quick pass in the language heard last; what was said in full checks the language and may try again', async () => {
    assert.equal(LIVE_OPTIONS.temperatureInc, 0)
    assert.equal('temperatureInc' in FINAL_OPTIONS, false)
    const whisper = fakeWhisper()
    const speech = createSpeechQueue({ load: (pack) => whisper.load(pack) })
    const live = speech.transcribeLive('whisper-base', '/tmp/partial-1.wav', 'hi')
    await ticks()
    whisper.loads.shift()()
    await ticks()
    const pass = whisper.passes.shift()
    assert.equal(pass.options.language, 'hi')
    assert.equal(pass.options.temperatureInc, 0)
    pass.done('नमस्ते', 'hi')
    await live
    const full = speech.transcribe('whisper-base', '/tmp/heard-1.wav', 'auto')
    await ticks()
    const fullPass = whisper.passes.shift()
    assert.equal(fullPass.options.language, 'auto')
    assert.equal(fullPass.options.temperatureInc, undefined)
    fullPass.done('नमस्ते, आप कैसे हैं?', 'hi')
    assert.equal((await full).language, 'hi')
    // Loaded and nothing in line: warming does nothing. Let go after what is in line.
    speech.warm('whisper-base')
    await speech.release()
    assert.deepEqual(whisper.log.filter((entry) => entry[0] !== 'transcribe'), [['load', 'whisper-base'], ['release', 'whisper-base']])
  })

  test('speech to text loads again as voice mode listens again and as talk starts, and passes use the language heard', async () => {
    const native = fakeNative()
    let warmed = 0
    const languages = []
    const { loop, tap, views, clock } = makeLoop(native, {
      transcribe: async () => ({ text: 'Wie spät ist es?', language: 'de' }),
      transcribeLive: async (newest, language) => {
        newest()
        languages.push(language)
        return { text: 'Wie spät' }
      },
      warm: () => { warmed++ }
    })
    await loop.start()
    const atStart = warmed
    native.emit('onSpeaking', { speaking: true })
    assert.equal(warmed, atStart + 1)
    native.emit('onPartial', { path: '/tmp/partial-1.wav', ms: 900 })
    await ticks()
    assert.ok(views.some((view) => view.heard === 'Wie spät' && view.state === 'hearing'))
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1500)
    tap().update('Es ist zehn Uhr.')
    tap().end({ answer: 'Es ist zehn Uhr.' })
    await ticks()
    const beforeEnd = warmed
    native.emit('onPlayback', { playing: false })
    assert.equal(loop.state, 'listening')
    assert.equal(warmed, beforeEnd + 1, 'loads again as it listens again')
    native.emit('onSpeaking', { speaking: true })
    native.emit('onPartial', { path: '/tmp/partial-2.wav', ms: 900 })
    await ticks()
    // Before anything was heard: Whisper tells the language. After: the one heard.
    assert.deepEqual(languages, ['', 'de'])
  })

  test('the screen gives voice mode the queue\'s warm and the heard language, and the words so far come every 0.3 s', async () => {
    assert.equal(LIVE_MS, 300)
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /warm: \(\) => warmSpeechToText\(stt\)/)
    const loop = await read('app/ai/voice/voice-loop.mjs')
    assert.match(loop, /result = await transcribeLive\(newest, heardLang \|\| liveLang\)/)
  })
})

// Listening shows the moment talk starts and thinking starts right after it
// stops, a clap or another sound of the room is not talk, and a whisper is
// heard. Voice detection was tuned on clips of speech said normally, quietly
// and whispered, and of claps, knocks, dishes, typing and room noise, through
// the phone's own Silero model with sherpa-onnx 2.0.1 (as the phone runs it,
// 100 ms at a time). Before: talk counted after 0.4 s, it thought 0.8 s after
// talk ended, 1.5 s with dishes just after, and a quiet "What is the weather
// like in Paris today?" in a room was written down as "is the weather like in
// Paris today". After: 0.3 s, 0.6 s, 1.0 s, and the first word is there.
describe('voice mode takes turns quickly', () => {
  test('voice detection counts talk after 0.2 s and ends it 0.5 s after, at 0.55', () => {
    assert.deepEqual(LISTEN, { threshold: 0.55, minSilence: 0.5, minSpeech: 0.2, maxSpeech: 30, partialMs: LIVE_MS, ...GATE })
    assert.ok(Object.isFrozen(LISTEN))
  })

  test('Listening shows the moment talk starts while it thinks, and the question waits for the rest', async () => {
    const native = fakeNative()
    const { loop, asked, stops, views, clock, tap } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'What is the weather', '/tmp/heard-2.wav': 'in Paris today?' })
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1200)
    assert.equal(loop.state, 'thinking')
    native.emit('onSpeaking', { speaking: true })
    // At once: no wait to be sure, the answer stops and it listens.
    assert.equal(loop.state, 'hearing')
    assert.equal(stops(), 1)
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/heard-2.wav', ms: 900 })
    await ticks()
    // Written down and it reads as finished: it thinks in the pause...
    assert.equal(loop.state, 'thinking')
    assert.deepEqual(asked, ['What is the weather', ['What is the weather in Paris today?', 'again']])
    assert.equal(views.at(-1).heard, 'What is the weather in Paris today?')
    // ...and says nothing until the pause is long enough to be the end.
    tap().update('It is sunny in Paris. ')
    await ticks()
    assert.equal(native.calls.filter((call) => call[0] === 'speak').length, 0)
    await clock.advance(END_PAUSE_MS)
    assert.deepEqual(native.calls.filter((call) => call[0] === 'speak').map((call) => call[1]), ['It is sunny in Paris.'])
    assert.equal(loop.state, 'speaking')
  })

  test('words written down while the person talks on after a pause wait, and go with the rest as one question', async () => {
    const native = fakeNative()
    let release = null
    const { loop, asked, stops, views, clock } = makeLoop(native, {
      transcribe: async (path) => {
        if (path === '/tmp/heard-1.wav') await new Promise((resolve) => { release = resolve })
        return { text: { '/tmp/heard-1.wav': 'Tell me a story', '/tmp/heard-2.wav': 'about a dragon' }[path], language: 'en' }
      }
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/heard-1.wav', ms: 1100 })
    assert.equal(loop.state, 'listening')
    // A pause, then more, while the first part is still written down.
    await clock.advance(300)
    native.emit('onSpeaking', { speaking: true })
    assert.equal(loop.state, 'hearing')
    await ticks()
    release()
    await clock.advance(2000)
    assert.deepEqual(asked, [], 'nothing is asked while they talk')
    assert.equal(views.at(-1).heard, 'Tell me a story')
    assert.equal(loop.state, 'hearing')
    await quietAfter(native, clock, '/tmp/heard-2.wav', 900)
    assert.deepEqual(asked, ['Tell me a story about a dragon'])
    assert.equal(stops(), 0)
  })

  test('words held while they talked go when what came after was only a click', async () => {
    const native = fakeNative()
    const { loop, asked, clock } = makeLoop(native, { transcribe: heardFrom({ '/tmp/heard-1.wav': 'Set a timer' }) })
    await loop.start()
    native.emit('onSegment', { path: '/tmp/heard-1.wav', ms: 900 })
    native.emit('onSpeaking', { speaking: true })
    await clock.advance(2000)
    assert.deepEqual(asked, [])
    await quietAfter(native, clock, '/tmp/click.wav', 120)
    assert.deepEqual(asked, ['Set a timer'])
  })

  test('the answer being spoken stops the moment talk starts, with no wait', async () => {
    const native = fakeNative()
    const { loop, tap, stops, clock } = makeLoop(native)
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1000)
    tap().update('Paris is the capital of France. ')
    await tick()
    assert.equal(loop.state, 'speaking')
    native.emit('onSpeaking', { speaking: true })
    assert.equal(loop.state, 'hearing')
    assert.equal(stops(), 1)
    assert.ok(native.calls.some((call) => call[0] === 'stopSpeaking'))
    const source = await read('app/ai/voice/voice-loop.mjs')
    assert.doesNotMatch(source, /INTERRUPT_MS/)
  })

  test('the phone hands speech to text half a second from before talk was noticed, never from the stretch before', async () => {
    const swift = await read('modules/peersky-voice/ios/VoiceEngine.swift')
    assert.match(swift, /static let leadIn = 8000/)
    assert.match(swift, /let heard = heardAround\(start, given: given\) \?\? Array\(given\)/)
    assert.match(swift, /let from = max\(0, at - Self\.leadIn, lastEnd - fedStart\)/)
    // Only when what was kept lines up with what voice detection gave back.
    assert.match(swift, /for i in 0\.\.<check where fedVad\[at \+ i\] != given\[i\] \{ return nil \}/)
    assert.match(swift, /SherpaOnnxVoiceActivityDetectorReset\(vad\)/)
    assert.match(swift, /self\.clearFed\(\)\n\s+self\.live = \[\]/)
    const kotlin = await read('modules/peersky-voice/android/src/main/java/xyz/p2plabs/peersky/voice/VoiceEngine.kt')
    assert.match(kotlin, /const val LEAD_IN = 8000/)
    assert.match(kotlin, /val heard = around \?: pcm\n\s+try \{\n\s+writeWav\(file, heard, SAMPLE_RATE\)/)
    assert.match(kotlin, /val from = maxOf\(0L, at - LEAD_IN, lastEnd - fedStart\)\.toInt\(\)/)
    assert.match(kotlin, /for \(i in 0 until min\(64, given\.size\)\) if \(fedVad\[i0 \+ i\] != given\[i\]\) return null/)
    assert.match(kotlin, /detector\?\.reset\(\)\n\s+clearFed\(\)/)
    // A test may feed a file as speech only in a debuggable build on an
    // emulator, as only the simulator may on iOS: never a phone or a store build.
    assert.match(kotlin, /private val testFeed = \(context\.applicationInfo\.flags and ApplicationInfo\.FLAG_DEBUGGABLE\) != 0 &&\n\s+\(Build\.HARDWARE == "ranchu" \|\| Build\.HARDWARE == "goldfish"\)/)
    assert.match(kotlin, /val samples = if \(testFeed\) testChunk\(chunk, n, recorder == null\) else FloatArray\(n\) \{ chunk\[it\] \/ 32768f \}/)
    assert.match(swift, /#if targetEnvironment\(simulator\)\n\s+startTestFeed\(\)/)
    // What it reports is the talk alone, so a click is still a click.
    assert.match(swift, /"ms": Double\(count\) \* 1000 \/ Self\.sampleRate/)
    assert.match(kotlin, /"ms" to pcm\.size \* 1000\.0 \/ SAMPLE_RATE/)
  })
})

// Someone talking, timed as voice detection hears it (LISTEN): talk counts
// 0.2 s after it starts, and a stretch ends 0.5 s after its last word.
// pause: how long they stay quiet after a stretch before talking again.
async function talk (native, clock, stretches) {
  for (const { path, ms, pause } of stretches) {
    await clock.advance(200)
    native.emit('onSpeaking', { speaking: true })
    await clock.advance(ms - 200)
    await clock.advance(500)
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path, ms })
    await clock.advance(Math.max(0, pause - 500))
  }
}

// Speech to text that takes a while, as on a phone.
function slowHeard (clock, table, ms = 300) {
  return async (path) => {
    await clock.wait(ms)
    return { text: table[path] ?? '', language: 'en' }
  }
}

// Someone talking, as talk(), with what is said so far coming every half
// second while voice detection counts it as talk (VoiceEngine's partials),
// named <file>#<n>.
async function talkLive (native, clock, stretches) {
  for (const { path, ms, pause } of stretches) {
    await clock.advance(200)
    native.emit('onSpeaking', { speaking: true })
    let n = 0
    for (let at = LIVE_MS; at <= ms - 200 + 500; at += LIVE_MS) {
      await clock.advance(LIVE_MS)
      native.emit('onPartial', { path: `${path}#${++n}`, ms: at })
    }
    await clock.advance((ms - 200 + 500) % LIVE_MS)
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path, ms })
    await clock.advance(Math.max(0, pause - 500))
  }
}

// whisper.rn as a phone runs it, on the test's clock: loading takes
// loadMs, each pass passMs. A file <file>#<n> holds the first n words.
function timedWhisper (clock, table, { loadMs, passMs }) {
  const log = []
  const textOf = (path) => {
    const [file, n] = path.split('#')
    const words = String(table[file] || '').split(' ')
    return (n ? words.slice(0, Number(n)) : words).join(' ')
  }
  return {
    log,
    async load (pack) {
      log.push(['load', clock.now])
      await clock.wait(loadMs)
      return {
        transcribe (path) {
          let finish = null
          const promise = new Promise((resolve) => { finish = resolve })
          clock.setTimer(() => finish({ result: textOf(path), language: 'en', isAborted: false }), passMs)
          return { promise, stop: async () => { finish({ result: '', isAborted: true }) } }
        },
        async release () { log.push(['release', clock.now]) }
      }
    }
  }
}

// The words show as they are said while voice mode listens, as on the desktop.
// On a phone with less than 6 GB, speech to text was let go after every
// stretch of speech, so each new stretch had to load Whisper again (on an
// iPhone that also builds its Metal kernels, whisper.rn 0.7.4 ships them as
// source) before a pass over what is said so far could run, and the stretch's
// full words then stopped that pass. Every pause of half a second ended a
// stretch. The simulator and the emulator never showed it: they report the
// Mac's memory, so Whisper stayed loaded there.
describe('voice mode shows your words as you speak, on a phone with little memory', () => {
  const words = { '/tmp/a.wav': 'What should I pack', '/tmp/b.wav': 'for a week in Goa', '/tmp/c.wav': 'when it rains a lot' }

  // Voice mode on a 4 GB phone: the real speech to text queue, Whisper as
  // timed above, let go as the screen lets it go.
  function phone ({ before = false } = {}) {
    const native = fakeNative()
    const clock = fakeClock()
    const whisper = timedWhisper(clock, words, { loadMs: 1500, passMs: 500 })
    const speech = createSpeechQueue({ load: (pack) => whisper.load(pack) })
    const made = makeLoop(native, {
      clock,
      // Before: let go after each stretch was written down in full.
      transcribe: async (path) => {
        try {
          return await speech.transcribe('whisper-base', path, 'auto')
        } finally {
          if (before) speech.release()
        }
      },
      transcribeLive: (newest, language) => speech.transcribeLive('whisper-base', newest, language || 'auto'),
      warm: () => speech.warm('whisper-base'),
      letGo: before ? () => {} : () => { speech.release() }
    })
    return { native, clock, whisper, ...made }
  }

  // Whether some of a stretch's words showed while it was said, after the
  // stretches before it and before all of its own words came.
  const shownWhileSaid = (views, before, path) => {
    const all = [before, words[path]].filter(Boolean).join(' ')
    return views.some((view) => view.state === 'hearing' && view.heard.length > before.length && view.heard.length < all.length && all.startsWith(view.heard))
  }

  test('the words of each stretch show as it is said, after the ones before it, and Whisper loads once for the turn', async () => {
    const { native, clock, whisper, loop, views, asked } = phone()
    await loop.start()
    await clock.advance(2000)
    await talkLive(native, clock, [
      { path: '/tmp/a.wav', ms: 1500, pause: 700 },
      { path: '/tmp/b.wav', ms: 1500, pause: 700 },
      { path: '/tmp/c.wav', ms: 1500, pause: 3000 }
    ])
    assert.ok(shownWhileSaid(views, '', '/tmp/a.wav'), 'the first stretch shows as it is said')
    assert.ok(shownWhileSaid(views, 'What should I pack', '/tmp/b.wav'), 'the second shows as it is said, after the first')
    assert.ok(shownWhileSaid(views, 'What should I pack for a week in Goa', '/tmp/c.wav'), 'and the third')
    assert.deepEqual(asked, ['What should I pack for a week in Goa when it rains a lot'])
    const loads = whisper.log.filter((entry) => entry[0] === 'load')
    const releases = whisper.log.filter((entry) => entry[0] === 'release')
    assert.equal(loads.length, 1, 'loaded once, as voice mode opened')
    assert.equal(releases.length, 1, 'let go once, as the turn was asked')
  })

  test('as it was, Whisper let go after each stretch, the words of the next never showed while it was said', async () => {
    const { native, clock, whisper, loop, views } = phone({ before: true })
    await loop.start()
    await clock.advance(2000)
    await talkLive(native, clock, [
      { path: '/tmp/a.wav', ms: 1500, pause: 700 },
      { path: '/tmp/b.wav', ms: 1500, pause: 700 },
      { path: '/tmp/c.wav', ms: 1500, pause: 3000 }
    ])
    assert.ok(shownWhileSaid(views, '', '/tmp/a.wav'))
    assert.equal(shownWhileSaid(views, 'What should I pack', '/tmp/b.wav'), false)
    assert.equal(shownWhileSaid(views, 'What should I pack for a week in Goa', '/tmp/c.wav'), false)
    assert.equal(whisper.log.filter((entry) => entry[0] === 'load').length, 3, 'loaded again for each stretch')
  })

  test('the screen lets speech to text go once the turn is asked, never after each stretch', async () => {
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /transcribe: \(path: string, ms: number\) => transcribeFile\(stt, path, 'auto', ms\),/)
    assert.match(view, /letGo: \(\) => \{ if \(!keep\) void releaseSpeechToText\(\) \},/)
    let lets = 0
    const native = fakeNative()
    const { loop, asked, clock } = makeLoop(native, {
      transcribe: heardFrom(words),
      letGo: () => { lets++ }
    })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 700 }, { path: '/tmp/b.wav', ms: 1200, pause: 700 }])
    assert.equal(lets, 0)
    await clock.advance(1000)
    assert.deepEqual(asked, ['What should I pack for a week in Goa'])
    assert.equal(lets, 1)
  })

  test('the words so far of a stretch that just ended keep showing until its full words come', async () => {
    const native = fakeNative()
    const clock = fakeClock()
    let release = null
    const { loop, views } = makeLoop(native, {
      clock,
      transcribe: slowHeard(clock, words, 600),
      transcribeLive: async () => {
        await new Promise((resolve) => { release = resolve })
        return { text: 'What should I' }
      }
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    native.emit('onPartial', { path: '/tmp/a.wav#1', ms: 500 })
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/a.wav', ms: 1200 })
    // The pass ends after the stretch did, before its full words came.
    await clock.advance(100)
    release()
    await clock.advance(100)
    assert.equal(views.at(-1).heard, 'What should I')
    await clock.advance(500)
    assert.equal(views.at(-1).heard, 'What should I pack')
  })
})

// A turn that was interrupted got two answers, and a short pause made two
// questions, answered one after the other. Each stretch between pauses of
// 0.5 s was its own question, asked at once, and talk over an answer being
// spoken asked the new words alone, beside it.
describe('voice mode gives one answer for a turn', () => {
  const words = { '/tmp/a.wav': 'What should I pack', '/tmp/b.wav': 'for a week in Goa', '/tmp/c.wav': 'in the monsoon?' }

  for (const pause of [600, 800, 1000]) {
    test(`a ${pause} ms pause in the middle is one question, asked once, with no Thinking between`, async () => {
      const native = fakeNative()
      const clock = fakeClock()
      const { loop, asked, stops, views } = makeLoop(native, { clock, transcribe: slowHeard(clock, words) })
      await loop.start()
      await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause }])
      assert.deepEqual(asked, [])
      assert.ok(!views.some((view) => view.state === 'thinking'), 'never thinks in the pause')
      await talk(native, clock, [{ path: '/tmp/b.wav', ms: 1400, pause: 3000 }])
      // The first part showed while they went on.
      assert.ok(views.some((view) => view.state === 'hearing' && view.heard === 'What should I pack'))
      assert.deepEqual(asked, ['What should I pack for a week in Goa'])
      assert.equal(stops(), 0)
      assert.equal(loop.state, 'thinking')
    })
  }

  test('it waits to be sure the turn is over: nothing is asked until 1.3 s after the last word', async () => {
    const native = fakeNative()
    const clock = fakeClock()
    const { loop, asked } = makeLoop(native, { clock, transcribe: slowHeard(clock, words) })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1500, pause: 1200 }])
    assert.deepEqual(asked, [], 'quiet for 1.2 s: not yet')
    await clock.advance(100)
    assert.deepEqual(asked, ['What should I pack'])
    assert.equal(END_PAUSE_MS, 800)
    assert.equal(LISTEN.minSilence * 1000 + END_PAUSE_MS, 1300)
  })

  test('talk while the answer is made stops it and joins the turn: one question in its place, one answer', async () => {
    const native = fakeNative()
    const clock = fakeClock()
    const { loop, asked, stops, views } = makeLoop(native, { clock, transcribe: slowHeard(clock, words) })
    await loop.start()
    // A 2 s pause: the answer is on its way when they go on.
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 2000 }])
    assert.deepEqual(asked, ['What should I pack'])
    assert.equal(loop.state, 'thinking')
    await talk(native, clock, [{ path: '/tmp/b.wav', ms: 1400, pause: 3000 }])
    assert.equal(stops(), 1)
    assert.deepEqual(asked, ['What should I pack', ['What should I pack for a week in Goa', 'again']])
    assert.ok(views.some((view) => view.state === 'listening' && view.heard === 'What should I pack for a week in Goa'), 'the joined words show before it is asked')
  })

  test('talk before the turn is asked, while the last answer is let go, takes it back: it is asked once', async () => {
    const native = fakeNative()
    const clock = fakeClock()
    let idle = null
    const { loop, asked, stops } = makeLoop(native, {
      clock,
      transcribe: slowHeard(clock, words),
      whenIdle: () => new Promise((resolve) => { idle = resolve })
    })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 1600 }])
    assert.equal(loop.state, 'thinking')
    assert.deepEqual(asked, [], 'still waiting for the last answer to go')
    await talk(native, clock, [{ path: '/tmp/b.wav', ms: 1400, pause: 0 }])
    idle()
    await clock.advance(3000)
    idle()
    await clock.advance(10)
    assert.deepEqual(asked, ['What should I pack for a week in Goa'])
    assert.equal(stops(), 0)
  })

  test('talk over an answer that came in full and is still spoken joins it too, and nothing is stopped twice', async () => {
    const native = fakeNative()
    const clock = fakeClock()
    const { loop, asked, stops, tap } = makeLoop(native, { clock, transcribe: slowHeard(clock, words) })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 3000 }])
    tap().update('Pack light clothes. Take sandals.')
    tap().end({ answer: 'Pack light clothes. Take sandals.' })
    await ticks()
    assert.equal(loop.state, 'speaking')
    await talk(native, clock, [{ path: '/tmp/b.wav', ms: 1400, pause: 3000 }])
    assert.equal(stops(), 0, 'the answer had ended: only its voice stops')
    assert.ok(native.calls.some((call) => call[0] === 'stopSpeaking'))
    assert.deepEqual(asked, ['What should I pack', ['What should I pack for a week in Goa', 'again']])
  })

  test('turns never wait in line: pauses short and long, talk while it thinks and while it speaks, one answer at the end', async () => {
    const native = fakeNative()
    const clock = fakeClock()
    const { loop, asked, stops, tap } = makeLoop(native, { clock, transcribe: slowHeard(clock, words) })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1000, pause: 700 }, { path: '/tmp/b.wav', ms: 1200, pause: 2500 }])
    assert.deepEqual(asked, ['What should I pack for a week in Goa'])
    tap().update('Pack light clothes. ')
    await ticks()
    assert.equal(loop.state, 'speaking')
    await talk(native, clock, [{ path: '/tmp/c.wav', ms: 1000, pause: 3000 }])
    assert.deepEqual(asked, ['What should I pack for a week in Goa', ['What should I pack for a week in Goa in the monsoon?', 'again']])
    assert.equal(stops(), 1)
    // Never two on their way: each one after the first goes in place of the one before.
    assert.ok(asked.slice(1).every((item) => Array.isArray(item) && item[1] === 'again'))
    assert.equal(loop.state, 'thinking')
  })

  test('in the chat, the joined question and its answer take the place of the stopped pair', async () => {
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /if \(again && last && !runRef\.current && current\.length >= 2 && current\[current\.length - 1\]\.id === last\.answerId && current\[current\.length - 2\]\.id === last\.questionId\) \{\n\s+updateMessages\(\(list\) => list\.slice\(0, -2\)\)/)
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /ask: \(words: string, tap: VoiceTap, options\?: \{ again\?: boolean \}\) => hooks\.current\.ask\(words, tap, options\)/)
  })

  test('a cough over an answer that came in full stops its voice and keeps it, asking nothing again', async () => {
    const native = fakeNative()
    const clock = fakeClock()
    const { loop, asked, stops, tap, views } = makeLoop(native, { clock, transcribe: slowHeard(clock, { ...words, '/tmp/cough.wav': '(coughs)' }) })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 3000 }])
    tap().update('Pack light clothes.')
    tap().end({ answer: 'Pack light clothes.' })
    await ticks()
    await talk(native, clock, [{ path: '/tmp/cough.wav', ms: 400, pause: 3000 }])
    assert.deepEqual(asked, ['What should I pack'])
    assert.equal(stops(), 0)
    assert.equal(loop.state, 'listening')
    assert.equal(views.at(-1).said, 'Pack light clothes.')
  })
})

// Someone said "please end this call", the answer said "This conversation is
// now closed. Have a good day!", and voice mode stayed on Listening. Asking to
// end the call ends voice mode, with no answer. Whisper base wrote "Please and
// this call" for it when PeerSky Desktop heard the same words in a test.
describe('voice mode ends when you ask it to', () => {
  test('ends on plain ways of saying so, in the languages PeerSky has word lists for', () => {
    const ends = [
      'Please end this call.', 'Please and this call', 'please end this call', 'Could you please end the call now?', 'I want to end this call.',
      'Let\'s end the call.', 'End voice mode.', 'Hang up.', 'Hang up, please.', 'Stop listening.', 'Okay, bye.', 'Bye-bye!', 'Goodbye, PeerSky.',
      'Thank you, bye.', 'That\u2019s all, thanks.', 'That is all for today.', 'No, that\'s all.', 'I\'m done.', 'See you later.',
      'Adiós.', 'Termina la llamada, por favor.', 'Au revoir !', 'C\'est tout, merci.', 'Tschüss!', 'Leg auf, bitte.', 'Arrivederci.', 'Tchau!',
      'Tot ziens.', 'Hej då!', 'Do widzenia.', 'Пока!', 'Положи трубку, пожалуйста.', 'До побачення.', 'Görüşürüz.', 'مع السلامة', 'أنهِ المكالمة',
      'خداحافظ', 'خدا حافظ', 'कॉल ख़त्म करो', 'अलविदा।', 'फोन ठेव', 'বিদায়', 'さようなら。', '電話を切ってください', '안녕히 계세요.', '전화 끊어줘',
      '再见！', '好的，再见', '挂电话吧', 'ลาก่อน', 'วางสายครับ', 'Tạm biệt.', 'Sampai jumpa!', 'Itu saja, terima kasih.'
    ]
    for (const text of ends) assert.equal(callEnd(text), 'end', text)
    for (const text of ['Stop.', 'Stop talking.', 'Never mind.', 'Basta.', '停！', 'やめて', 'रुको', 'Хватит.']) assert.equal(callEnd(text), 'stop', text)
  })

  test('never ends on a question that only talks about ending something, or on thanks alone', () => {
    const questions = [
      'End the loop in my code.', 'How do I end a call on Android?', 'Can you stop the timer?', 'Stop the music', 'Tell me how to say goodbye in French',
      'What is the weather like in Paris today?', 'Thank you.', 'Okay.', 'And.', 'And then what?', 'I am done with the first part, now tell me more',
      'Why do people say bye bye to babies?', 'ciao', 'Salut', ''
    ]
    for (const text of questions) assert.equal(callEnd(text), '', text)
    assert.equal(callEnd('bye '.repeat(40)), '', 'a long stretch is a question')
    assert.equal(plainSaid('  Bye-Bye!! '), 'bye bye')
  })

  test('"please end this call" closes voice mode at once and asks nothing', async () => {
    const native = fakeNative()
    let ended = 0
    const { loop, asked, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'Please end this call.' }),
      onEnd: () => { ended++ }
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/heard-1.wav', ms: 1400 })
    await clock.advance(END_PAUSE_MS)
    assert.deepEqual(asked, [])
    assert.equal(ended, 1)
    assert.equal(loop.isOpen, false)
    assert.ok(native.calls.some((call) => call[0] === 'stop'), 'the microphone is let go')
    assert.ok(native.calls.some((call) => call[0] === 'unload'))
  })

  test('"bye" over an answer still thinking ends the call, and the question is not asked again', async () => {
    const native = fakeNative()
    let ended = 0
    const { loop, asked, stops, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'Tell me about Goa', '/tmp/heard-2.wav': 'Okay, bye.' }),
      onEnd: () => { ended++ }
    })
    await loop.start()
    native.emit('onSegment', { path: '/tmp/heard-1.wav', ms: 1200 })
    await clock.advance(END_PAUSE_MS)
    native.emit('onSpeaking', { speaking: true })
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/heard-2.wav', ms: 800 })
    await clock.advance(END_PAUSE_MS)
    assert.deepEqual(asked, ['Tell me about Goa'])
    assert.equal(stops(), 1)
    assert.equal(ended, 1)
  })

  test('"stop" stops the answer and listens; said with nothing to stop, it ends the call', async () => {
    const native = fakeNative()
    let ended = 0
    const { loop, asked, tap, stops, clock } = makeLoop(native, {
      transcribe: heardFrom({ '/tmp/heard-1.wav': 'Tell me about Pune', '/tmp/stop.wav': 'Stop.' }),
      onEnd: () => { ended++ }
    })
    await loop.start()
    native.emit('onSegment', { path: '/tmp/heard-1.wav', ms: 1200 })
    await clock.advance(END_PAUSE_MS)
    tap().update('Pune is a city in India. ')
    await tick()
    assert.equal(loop.state, 'speaking')
    native.emit('onSpeaking', { speaking: true })
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/stop.wav', ms: 500 })
    await clock.advance(END_PAUSE_MS)
    assert.equal(stops(), 1)
    assert.deepEqual(asked, ['Tell me about Pune'])
    assert.equal(ended, 0)
    assert.equal(loop.state, 'listening')
    native.emit('onSpeaking', { speaking: true })
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/stop.wav', ms: 500 })
    await clock.advance(END_PAUSE_MS)
    assert.equal(ended, 1)
    assert.equal(loop.isOpen, false)
    assert.deepEqual(asked, ['Tell me about Pune'])
  })

  test('words about ending something else are asked, and "bye" said while they talk on is not an end', async () => {
    const native = fakeNative()
    let ended = 0
    let release = null
    const { loop, asked, clock } = makeLoop(native, {
      transcribe: async (path) => {
        if (path === '/tmp/bye.wav') await new Promise((resolve) => { release = resolve })
        return { text: { '/tmp/loop.wav': 'End the loop in my code.', '/tmp/bye.wav': 'Bye', '/tmp/more.wav': 'Bye, what does that word mean?' }[path], language: 'en' }
      },
      onEnd: () => { ended++ }
    })
    await loop.start()
    native.emit('onSegment', { path: '/tmp/loop.wav', ms: 1400 })
    await clock.advance(END_PAUSE_MS)
    assert.deepEqual(asked, ['End the loop in my code.'])
    native.emit('onSegment', { path: '/tmp/bye.wav', ms: 500 })
    native.emit('onSpeaking', { speaking: true })
    await ticks()
    release()
    await ticks()
    assert.equal(ended, 0)
    assert.equal(loop.isOpen, true)
  })

  test('the screen ends voice mode when the loop says so', async () => {
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /onEnd: \(\) => hooks\.current\.onClose\(\)/)
    const loop = await read('app/ai/voice/voice-loop.mjs')
    assert.match(loop, /if \(quiet \|\| endNow\) endTurn\(\{ sure: true \}\)/)
    assert.match(loop, /const ending = words \? callEnd\(words\) : ''/)
  })
})

// Found on an Android emulator with the release build: R8 took
// out the constructor sherpa-onnx's native code calls to hand back a
// stretch of speech, and PeerSky closed the moment voice detection heard
// talk. The voice module ships keep rules with it.
test('the Android release keeps sherpa-onnx as its native code finds it', async () => {
  const gradle = await read('modules/peersky-voice/android/build.gradle')
  assert.match(gradle, /consumerProguardFiles 'proguard-rules\.pro'/)
  const rules = await read('modules/peersky-voice/android/proguard-rules.pro')
  assert.match(rules, /^-keep class com\.k2fsa\.sherpa\.onnx\.\*\* \{ \*; \}$/m)
})

// Found on an Android emulator: PeerSky closed the moment voice
// mode began to speak an answer. sherpa-onnx's native code calls the
// progress callback's invoke([F)Ljava/lang/Integer; by name, and a Kotlin
// lambda, once built, only has invoke(Object): "no non-static method
// ...ExternalSyntheticLambda0.invoke([F)Ljava/lang/Integer;".
test('Android speaks answers through a callback with the method sherpa-onnx calls, kept in release builds', async () => {
  const kotlin = await read('modules/peersky-voice/android/src/sherpa/java/xyz/p2plabs/peersky/voice/SpeechBackends.kt')
  assert.match(kotlin, /class SpeechProgress\(private val stopped: \(\) -> Boolean\) : \(FloatArray\) -> Int \{\n\s+override fun invoke\(samples: FloatArray\): Int = if \(stopped\(\)\) 0 else 1\n\s*\}/)
  assert.match(kotlin, /tts\.generateWithConfigAndCallback\(text, generation, SpeechProgress\(stopped\)\)/)
  assert.doesNotMatch(kotlin, /generateWithConfigAndCallback\([^)]*\)\s*\{/, 'no lambda goes to sherpa-onnx')
  const rules = await read('modules/peersky-voice/android/proguard-rules.pro')
  assert.match(rules, /^-keep class xyz\.p2plabs\.peersky\.voice\.SpeechProgress \{ \*; \}$/m)
})

// His words after using voice mode on his iPhone: the words did not quickly
// appear, it kept listening, the thinking was long, and someone whispering
// nearby set it listening. What was measured, with clips made with macOS
// say (near the phone at -22 dBFS, whispered or said across a room at -46
// and -40 dBFS, over room noise at -58), through the phone's own
// whisper.cpp (whisper.rn 0.7.4) with whisper small on the Mac's CPU:
//   - every pass read a full 30 s window, however little was said: 7 to
//     14 s a pass on clips of 2 to 4 s, with the language told first;
//     reading only the clip and a second more: 0.7 to 1.3 s, the same
//     words, and better ones across the room ("masala chai" for "masala
//     shy", "orange cat" for "orange flag"). On a phone the same share.
//   - so on a phone a pass over what was said so far took longer than the
//     half second between them, and the words came a pass or two late;
//   - the answer was asked 1.3 s after the last word, after the pause.
describe('voice mode is quick on a phone', () => {
  test('a pass reads only as much as was said, and a second more, never a padded 30 s window', async () => {
    assert.equal(AUDIO_CTX_MARGIN_MS, 1000)
    // 20 ms frames, in steps of 64.
    assert.equal(audioCtxFor(2000), 192)
    assert.equal(audioCtxFor(2634), 192)
    assert.equal(audioCtxFor(3846), 256)
    assert.equal(audioCtxFor(12000), 704)
    // Near 30 s, or not known: all of it.
    assert.equal(audioCtxFor(29500), 0)
    assert.equal(audioCtxFor(0), 0)
    assert.equal(audioCtxFor(undefined), 0)
    const whisper = fakeWhisper()
    const speech = createSpeechQueue({ load: (pack) => whisper.load(pack) })
    const live = speech.transcribeLive('whisper-base', () => ({ path: '/tmp/partial-1.wav', ms: 2000 }), 'en')
    await ticks()
    whisper.loads.shift()()
    await ticks()
    const pass = whisper.passes.shift()
    assert.equal(pass.options.audioCtx, 192)
    pass.done('What is the')
    await live
    const full = speech.transcribe('whisper-base', '/tmp/heard-1.wav', 'auto', { ms: 3846 })
    await ticks()
    const fullPass = whisper.passes.shift()
    assert.equal(fullPass.options.audioCtx, 256)
    assert.equal(fullPass.options.language, 'auto')
    fullPass.done('What is the capital of France?')
    await full
    // Without a length, Whisper reads its whole window as before.
    const old = speech.transcribe('whisper-base', '/tmp/heard-2.wav', 'auto')
    await ticks()
    assert.equal('audioCtx' in whisper.passes[0].options, false)
    whisper.passes.shift().done('Hi.')
    await old
  })

  test('whisper.rn reads the length the app gives, through its patch', async () => {
    const patch = await read('patches/whisper.rn+0.7.4.patch')
    assert.match(patch, /\+\s+int audioCtx = getIntProperty\(runtime, options, "audioCtx", 0\);\n\+\s+config\.params\.audio_ctx = audioCtx > 0 \? std::min\(audioCtx, 1500\) : 0;/)
    // As npm installs it (patch-package after install).
    const jsi = await read('node_modules/whisper.rn/cpp/jsi/RNWhisperJSI.cpp')
    assert.match(jsi, /config\.params\.audio_ctx = audioCtx > 0 \? std::min\(audioCtx, 1500\) : 0;/)
    // Both phones build that file from source.
    assert.match(await read('node_modules/whisper.rn/whisper-rn.podspec'), /"cpp\/jsi\/\*\.\{h,cpp\}"/)
    assert.match(await read('node_modules/whisper.rn/android/src/main/CMakeLists.txt'), /\$\{RNWHISPER_LIB_DIR\}\/jsi\/RNWhisperJSI\.cpp/)
  })

  test('after it loads, the model has one quick pass of silence, so the next pass is quick too', async () => {
    const whisper = fakeWhisper()
    let made = 0
    const speech = createSpeechQueue({ load: (pack) => whisper.load(pack), primer: () => { made++; return '/tmp/primer.wav' } })
    speech.warm('whisper-base')
    await ticks()
    whisper.loads.shift()()
    await ticks()
    const primer = whisper.passes.shift()
    assert.equal(primer.path, '/tmp/primer.wav')
    assert.equal(primer.options.audioCtx, audioCtxFor(PRIMER_MS))
    assert.equal(primer.options.language, 'en')
    primer.done('')
    await ticks()
    const live = speech.transcribeLive('whisper-base', { path: '/tmp/partial-1.wav', ms: 1200 }, 'en')
    await ticks()
    assert.equal(whisper.passes.length, 1)
    assert.equal(whisper.passes[0].path, '/tmp/partial-1.wav', 'once per load')
    whisper.passes.shift().done('Hello')
    await live
    // Let go and loaded again: a quick pass again.
    await speech.release()
    speech.warm('whisper-base')
    await ticks()
    whisper.loads.shift()()
    await ticks()
    assert.equal(whisper.passes.shift()?.path, '/tmp/primer.wav')
    assert.equal(made, 2)
    // A WAV of silence, as whisper.rn reads it.
    const wav = silentWav(PRIMER_MS)
    const view = new DataView(wav.buffer)
    assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF')
    assert.equal(view.getUint32(24, true), 16000)
    assert.equal(view.getUint16(34, true), 16)
    assert.equal(view.getUint32(40, true), 16000 * 3 * 2)
    assert.equal(wav.length, 44 + 16000 * 3 * 2)
    const native = await read('app/ai/voice/voice-native.ts')
    assert.match(native, /primer: primerFile/)
  })

  test('the loop gives speech to text how long each file is', async () => {
    const native = fakeNative()
    const finals = []
    const lives = []
    const { loop } = makeLoop(native, {
      transcribe: async (path, ms) => { finals.push([path, ms]); return { text: 'Hello there.', language: 'en' } },
      transcribeLive: async (newest) => { lives.push(newest()); return { text: 'Hello' } }
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    native.emit('onPartial', { path: '/tmp/partial-1.wav', ms: 1300 })
    await ticks()
    native.emit('onSpeaking', { speaking: false })
    native.emit('onSegment', { path: '/tmp/heard-1.wav', ms: 1200, fileMs: 1950 })
    await ticks()
    // A phone that says nothing of the file: the stretch and the half second before it.
    native.emit('onSegment', { path: '/tmp/heard-2.wav', ms: 1200 })
    await ticks()
    assert.deepEqual(lives, [{ path: '/tmp/partial-1.wav', ms: 1300 }])
    assert.deepEqual(finals, [['/tmp/heard-1.wav', 1950], ['/tmp/heard-2.wav', 1700]])
    const swift = await read('modules/peersky-voice/ios/VoiceEngine.swift')
    assert.match(swift, /"fileMs": Double\(heard\.count\) \* 1000 \/ Self\.sampleRate/)
    const kotlin = await read('modules/peersky-voice/android/src/main/java/xyz/p2plabs/peersky/voice/VoiceEngine.kt')
    assert.match(kotlin, /"fileMs" to heard\.size \* 1000\.0 \/ SAMPLE_RATE/)
  })

  test('what is said so far is told its language once, from a second and a half of it', async () => {
    const native = fakeNative()
    const languages = []
    const { loop } = makeLoop(native, {
      transcribe: async () => ({ text: '', language: '' }),
      transcribeLive: async (newest, language) => {
        const { ms } = newest()
        languages.push(language)
        return { text: 'Wie spät ist es', language: 'de', ms }
      }
    })
    await loop.start()
    native.emit('onSpeaking', { speaking: true })
    native.emit('onPartial', { path: '/tmp/partial-1.wav', ms: 900 })
    await ticks()
    native.emit('onPartial', { path: '/tmp/partial-2.wav', ms: 1600 })
    await ticks()
    native.emit('onPartial', { path: '/tmp/partial-3.wav', ms: 1900 })
    await ticks()
    // Too short to tell by, then told, then known.
    assert.deepEqual(languages, ['', '', 'de'])
  })

  // As talk() says it: talk from 0, noticed at 0.2 s, its last word at ms,
  // the end heard 0.5 s after.
  function timedLoop (words, ms = 300) {
    const native = fakeNative()
    const clock = fakeClock()
    const times = []
    let tap = null
    const made = makeLoop(native, {
      clock,
      transcribe: slowHeard(clock, words, ms),
      ask: async (words, given, options = {}) => { made.asked.push(options.again ? [words, 'again'] : words); times.push(clock.now); tap = given }
    })
    const spoken = () => native.calls.filter((call) => call[0] === 'speak').map((call) => call[1])
    return { ...made, native, clock, times, spoken, tap: () => tap }
  }

  test('a turn that reads as finished is asked the moment it is written down, and spoken once the pause is long enough', async () => {
    const { native, clock, loop, asked, times, spoken, tap, stops } = timedLoop({ '/tmp/a.wav': 'What is the capital of France?' })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 500 }])
    await clock.advance(300)
    assert.deepEqual(asked, ['What is the capital of France?'])
    // 0.5 s for voice detection to hear the end, 0.3 s to write it down.
    assert.equal(times[0] - 1200, 800, 'asked 0.8 s after the last word, where it was 1.3 s and more')
    assert.equal(loop.state, 'thinking')
    // The answer is quick: it waits for the pause, then is said at once.
    tap().update('Paris is the capital of France. ')
    await ticks()
    assert.deepEqual(spoken(), [], 'not while the pause may still be one in the middle')
    await clock.advance(1300 + 1200 - clock.now)
    assert.deepEqual(spoken(), ['Paris is the capital of France.'], 'spoken 1.3 s after the last word')
    assert.equal(loop.state, 'speaking')
    assert.equal(stops(), 0)
  })

  test('talk in that pause takes the answer back before any of it is said: one question, one answer', async () => {
    const words = { '/tmp/a.wav': 'What is the capital of France?', '/tmp/b.wav': 'And of Spain?' }
    const { native, clock, loop, asked, spoken, tap, stops, views } = timedLoop(words)
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 900 }])
    assert.deepEqual(asked, ['What is the capital of France?'])
    tap().update('Paris. ')
    await ticks()
    assert.equal(views.at(-1).said, 'Paris. ')
    await talk(native, clock, [{ path: '/tmp/b.wav', ms: 900, pause: 3000 }])
    assert.equal(stops(), 1)
    assert.deepEqual(spoken(), [], 'nothing of the first answer was said')
    assert.deepEqual(asked, ['What is the capital of France?', ['What is the capital of France? And of Spain?', 'again']])
    assert.ok(views.some((view) => view.state === 'hearing' && view.said === ''), 'what was written of it went')
    tap().update('Paris and Madrid.')
    tap().end({ answer: 'Paris and Madrid.' })
    await ticks()
    assert.deepEqual(spoken(), ['Paris and Madrid.'])
  })

  test('"stop" said in that pause only stops the answer that was coming', async () => {
    const { native, clock, loop, asked } = timedLoop({ '/tmp/a.wav': 'Tell me a long story.', '/tmp/b.wav': 'Stop.' })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 900 }, { path: '/tmp/b.wav', ms: 500, pause: 3000 }])
    assert.deepEqual(asked, ['Tell me a long story.'])
    assert.equal(loop.isOpen, true)
    assert.equal(loop.state, 'listening')
  })

  test('a turn that reads as cut off waits for the pause, as before', async () => {
    for (const words of ['What should I pack', 'Tell me about the', 'I want to go to...', 'What is, um.', 'Explain how,']) assert.equal(soundsUnfinished(words), true, words)
    for (const words of ['What should I pack?', 'Why is the sky blue?', 'Paris, France.', 'Wie spät ist es?', 'नमस्ते।', 'Bonjour, comment ça va ?']) assert.equal(soundsUnfinished(words), false, words)
    const { native, clock, loop, asked, times } = timedLoop({ '/tmp/a.wav': 'Tell me about the' })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 3000 }])
    assert.deepEqual(asked, ['Tell me about the'])
    assert.equal(times[0] - 1200, 1300)
  })

  test('muted in that pause, the answer is said at once', async () => {
    const { native, clock, loop, spoken, tap } = timedLoop({ '/tmp/a.wav': 'What time is it?' })
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1000, pause: 800 }])
    tap().update('It is ten. ')
    await ticks()
    assert.deepEqual(spoken(), [])
    loop.setMuted(true)
    await ticks()
    assert.deepEqual(spoken(), ['It is ten.'])
  })

  // "whispering is just doesnt work at all": a whisper is about 20 dB under
  // the same person's voice, and within 14 dB of it, 20 dB over the room,
  // it never went to voice detection after a question said normally.
  test('the phone hears through VoiceGate: only sound loud enough to be the person near it goes to voice detection, a whisper near it too', async () => {
    assert.deepEqual(GATE, { gateDb: 18, playGateDb: 28, minDb: -50, personDb: 24, dropDb: 24, hangMs: 200 })
    const swift = await read('modules/peersky-voice/ios/VoiceEngine.swift')
    const kotlin = await read('modules/peersky-voice/android/src/main/java/xyz/p2plabs/peersky/voice/VoiceEngine.kt')
    // Both phones read every setting voice mode gives, and voice mode gives
    // them all (LISTEN), so their own values for a caller that gives none,
    // the first ones, never apply.
    const FIRST = { gateDb: 20, playGateDb: 22, minDb: -50, personDb: 14, dropDb: 24, hangMs: 200 }
    for (const [name, value] of Object.entries(FIRST)) {
      assert.match(swift, new RegExp(`VoiceEngine\\.number\\(options\\["${name}"\\], ${value}, `), `iOS ${name}`)
      assert.match(kotlin, new RegExp(`number\\(options\\["${name}"\\], ${value}f, `), `Android ${name}`)
      assert.equal(LISTEN[name], GATE[name], name)
    }
    // Within what both phones take: gateDb 0 to 40, playGateDb 0 to 50, minDb -90 to -20, dropDb and personDb 6 to 60, hangMs 0 to 1000.
    assert.match(swift, /gateDb = VoiceEngine\.number\(options\["gateDb"\], 20, 0, 40\)/)
    assert.match(swift, /playGateDb = VoiceEngine\.number\(options\["playGateDb"\], 22, 0, 50\)/)
    assert.match(swift, /personDb = VoiceEngine\.number\(options\["personDb"\], 14, 6, 60\)/)
    assert.match(kotlin, /gateDb = number\(options\["gateDb"\], 20f, 0f, 40f\)/)
    assert.match(kotlin, /playGateDb = number\(options\["playGateDb"\], 22f, 0f, 50f\)/)
    assert.match(kotlin, /personDb = number\(options\["personDb"\], 14f, 6f, 60f\)/)
    // Every window goes through it before voice detection, silence in place
    // of what is too quiet; what is kept for speech to text is as heard.
    assert.match(swift, /let through = window\.withUnsafeBufferPointer \{ gate\.letThrough\(\$0, talking: detected, playing: playing\) \}\n\s+let given = through \? window : Self\.silentWindow\[\.\.\.\]\n\s+given\.withUnsafeBufferPointer \{ SherpaOnnxVoiceActivityDetectorAcceptWaveform\(vad, \$0\.baseAddress, Int32\(Self\.window\)\) \}\n\s+remember\(window, given: given\)/)
    assert.match(kotlin, /val through = gate\.letThrough\(all, at, WINDOW, vad\.detected\(\), playing\)\n\s+if \(!through\) given\.fill\(0f, at, at \+ WINDOW\)\n\s+vad\.accept\(given\.copyOfRange\(at, at \+ WINDOW\)\)\n\s+remember\(all, given, at, WINDOW\)/)
    assert.match(swift, /gate\.configure\(options, window: Self\.window, rate: Self\.sampleRate\)/)
    assert.match(kotlin, /gate\.configure\(options, WINDOW, SAMPLE_RATE\)/)
    // While the answer plays, the bar is higher: what is left of its echo.
    assert.match(swift, /let playing = queued > 0/)
    assert.match(kotlin, /val playing = queued > 0/)
    // Voice detection starts afresh after half a second of the gate's
    // silence, counting from 0 again, and what was kept moves with it: fed
    // silence in and out for long, it stopped hearing soft speech (4 of 16
    // clips said 12 dB softer after a normal turn).
    assert.match(swift, /SherpaOnnxVoiceActivityDetectorReset\(vad\)\n\s+let shift = fedStart \+ fed\.count\n\s+fedStart -= shift\n\s+lastEnd -= shift/)
    assert.match(kotlin, /vad\.reset\(\)\n\s+val shift = fedStart \+ fedLen\n\s+fedStart -= shift\n\s+lastEnd -= shift/)
    assert.match(swift, /static let resetWindows = 16/)
    assert.match(kotlin, /const val RESET_WINDOWS = 16/)
    // How loud the person is moves at most 6 dB up or 3 dB down a stretch.
    assert.match(swift, /personLevel = personLevel\.map \{ max\(min\(peakDb, \$0 \+ 6\), \$0 - 3\) \} \?\? peakDb/)
    assert.match(kotlin, /personLevel = personLevel\?\.let \{ max\(min\(peakDb, it \+ 6f\), it - 3f\) \} \?: peakDb/)
  })

  test('a test on the simulator or the emulator never opens the computer\'s microphone', async () => {
    const swift = await read('modules/peersky-voice/ios/VoiceEngine.swift')
    assert.match(swift, /let mic = !Self\.testFeedOnly\(\)\n\s+if mic \{\n\s+try session\.setCategory\(\.playAndRecord, mode: \.voiceChat, options: options\)\n\s+\} else \{\n\s+try session\.setCategory\(\.playback, mode: \.default, options: \[\]\)/)
    assert.match(swift, /if mic \{\n\s+\/\/ Echo cancellation[^\n]*\n\s+do \{\n\s+try engine\.inputNode\.setVoiceProcessingEnabled\(true\)/)
    assert.match(swift, /#else\n\s+static func testFeedOnly \(\) -> Bool \{ false \}\n\s+#endif/)
    const kotlin = await read('modules/peersky-voice/android/src/main/java/xyz/p2plabs/peersky/voice/VoiceEngine.kt')
    assert.match(kotlin, /if \(testOnly\) \{\n\s+takeAudio\(\)\n\s+listening = true\n\s+recordThread = Thread\(\{ readLoop\(null\) \}/)
    assert.match(kotlin, /private val testOnly get\(\) = testFeed && File\(context\.filesDir, "voice-test-mode"\)\.isFile/)
  })

  test('talk long after a turn is a turn of its own: the answer it stops stays, and the new words go alone', async () => {
    assert.equal(JOIN_MS, 8000)
    const words = { '/tmp/a.wav': 'What should I pack for Goa?', '/tmp/b.wav': 'What is the capital of Australia?' }
    const { native, clock, loop, asked, tap, stops } = timedLoop(words)
    await loop.start()
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 500 }])
    await clock.advance(1000)
    // A long web search: still thinking 20 s later.
    await clock.advance(20000)
    assert.deepEqual(asked, ['What should I pack for Goa?'])
    await talk(native, clock, [{ path: '/tmp/b.wav', ms: 1200, pause: 3000 }])
    assert.equal(stops(), 1, 'the long answer stops')
    assert.deepEqual(asked, ['What should I pack for Goa?', 'What is the capital of Australia?'], 'asked alone, not in place of the first')
    tap().update('Canberra. ')
    await ticks()
    // And over an answer being spoken, long after: the same.
    await clock.advance(10000)
    await talk(native, clock, [{ path: '/tmp/a.wav', ms: 1200, pause: 3000 }])
    assert.deepEqual(asked.at(-1), 'What should I pack for Goa?')
    assert.equal(loop.isOpen, true)
  })

  test('the first piece of an answer is short, so it is heard sooner', () => {
    const said = (chunks) => {
      const feed = new SentenceFeed()
      const out = []
      for (const chunk of chunks) out.push(...feed.push(chunk))
      return [...out, ...feed.flush()]
    }
    // At its first comma, as soon as the comma comes, not once 80 characters did.
    const feed = new SentenceFeed()
    assert.deepEqual(feed.push('Paris is the capital and the largest city of France,'), [])
    assert.deepEqual(feed.push(' with'), ['Paris is the capital and the largest city of France,'])
    // A long first sentence with no comma, before its "and".
    assert.deepEqual(said(['The quick brown fox jumps over the lazy dog and then it runs into the forest where nobody can find it again.']),
      ['The quick brown fox jumps over the lazy dog', 'and then it runs into the forest where nobody can find it again.'])
    // A short one stays whole, and only the first piece is cut early.
    assert.deepEqual(said(['Sure, here is one. Paris is on the Seine, a long river in France.']), ['Sure, here is one.', 'Paris is on the Seine, a long river in France.'])
    assert.deepEqual(said(['It costs 1,000 dollars, more or less.']), ['It costs 1,000 dollars,', 'more or less.'])
  })

  test('the model that answers stays loaded while voice mode is open', async () => {
    const host = await read('app/ai/ai-engine-host.ts')
    assert.match(host, /export function holdAIEngine \(\) \{\n\s+holds \+= 1\n\s+clearIdleTimer\(\)/)
    assert.match(host, /function startIdleTimer \(\) \{\n\s+clearIdleTimer\(\)\n\s+if \(!context \|\| holds > 0\) return/)
    // Short of memory or behind another app, it still goes.
    assert.match(host, /AppState\.addEventListener\('memoryWarning', \(\) => \{\n\s+void stopEverything\(/)
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /const unhold = holdAIEngine\(\)/)
    assert.match(view, /return \(\) => \{\n\s+cancelled = true\n\s+unhold\(\)/)
  })
})

// "Draw a cat sleeping in the snow" in voice mode: it said "Listening" while
// the picture was made, and nothing once it was in the chat.
describe('a picture asked for in voice mode', () => {
  const picture = { uri: 'data:image/png;base64,iVBORw0KGgo=', width: 512, height: 512, prompt: 'a cat sleeping in the snow' }
  const spoken = (native) => native.calls.filter((call) => call[0] === 'speak').map((call) => [call[1], call[2]])

  test('says it is being made, thinks while it is, then says it is in the chat and shows it small until the next question', async () => {
    const native = fakeNative()
    const { loop, views, tap, clock } = makeLoop(native, { transcribe: async () => ({ text: 'Draw a cat sleeping in the snow.', language: 'en' }) })
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1800)
    tap().making()
    await ticks()
    assert.deepEqual(spoken(native), [['Making the picture.', 'en']])
    assert.equal(views.at(-1).said, 'Making the picture.')
    assert.equal(loop.state, 'speaking')
    // Said: it thinks again while the picture is made, so the screen says how far it is.
    native.emit('onPlayback', { playing: false })
    assert.equal(loop.state, 'thinking')
    // Said once, however often the screen hears of it.
    tap().making()
    await ticks()
    assert.equal(spoken(native).length, 1)

    tap().end({ answer: '', picture })
    await ticks()
    assert.deepEqual(spoken(native).at(-1), ['The picture is ready in the chat.', 'en'])
    assert.equal(views.at(-1).said, 'The picture is ready in the chat.')
    assert.deepEqual(views.at(-1).picture, picture)
    native.emit('onPlayback', { playing: false })
    assert.equal(loop.state, 'listening')
    assert.deepEqual(views.at(-1).picture, picture, 'it stays while voice mode listens')
    // The next question takes its place.
    native.emit('onSpeaking', { speaking: true })
    await quietAfter(native, clock, '/tmp/heard-2.wav', 1500)
    assert.equal(views.at(-1).picture, null)
    assert.equal(views.at(-1).said, '')
  })

  test('a picture that could not be made, or was not shown, is said too', async () => {
    const native = fakeNative()
    const { loop, tap, clock } = makeLoop(native)
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1500)
    tap().making()
    tap().end({ answer: '' })
    await ticks()
    assert.deepEqual(spoken(native).map(([text]) => text), ['Making the picture.', 'The picture could not be made.'])
    native.emit('onPlayback', { playing: false })
    assert.equal(loop.state, 'listening')

    await quietAfter(native, clock, '/tmp/heard-2.wav', 1500)
    tap().making()
    tap().end({ answer: 'This picture looked explicit, so it was not shown.' })
    await ticks()
    assert.deepEqual(spoken(native).slice(2).map(([text]) => text).join(' '), 'Making the picture. This picture looked explicit, so it was not shown.')
  })

  test('stopped while it is made, nothing more is said; an answer with no picture is as it was', async () => {
    const native = fakeNative()
    const { loop, tap, stops, clock } = makeLoop(native)
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1500)
    tap().making()
    await ticks()
    native.emit('onPlayback', { playing: false })
    native.emit('onSpeaking', { speaking: true })
    assert.equal(stops(), 1, 'talk stops the picture as it stops any answer')
    tap().end({ answer: '', aborted: true })
    await ticks()
    assert.deepEqual(spoken(native).map(([text]) => text), ['Making the picture.'])

    const other = fakeNative()
    const second = makeLoop(other)
    await second.loop.start()
    await quietAfter(other, second.clock, '/tmp/heard-1.wav', 1500)
    second.tap().end({ answer: '' })
    await ticks()
    assert.deepEqual(spoken(other), [], 'no picture was being made: nothing to say')
    assert.equal(second.loop.state, 'listening')
  })

  test('said in the language the person spoke when the voice speaks it and PeerSky has the words, else in English', async () => {
    registerCatalogs({
      es: () => require('../../app/i18n/locales/es.json'),
      'pt-BR': () => require('../../app/i18n/locales/pt-BR.json'),
      'zh-Hans': () => require('../../app/i18n/locales/zh-Hans.json')
    })
    assert.deepEqual(voiceLine('ready', 'es'), { text: 'La imagen está lista en el chat.', lang: 'es' })
    // Whisper's Portuguese is the app's Brazilian Portuguese.
    assert.deepEqual(voiceLine('making', 'pt'), { text: 'Criando a imagem.', lang: 'pt' })
    // The voice does not speak Chinese, and PeerSky has no Swedish: English, said as English.
    assert.deepEqual(voiceLine('ready', 'zh'), { text: 'The picture is ready in the chat.', lang: 'en' })
    assert.deepEqual(voiceLine('failed', 'sv'), { text: 'The picture could not be made.', lang: 'en' })
    assert.deepEqual(voiceLine('making', ''), { text: 'Making the picture.', lang: 'en' })
    assert.equal(tIn('es', 'Making the picture.'), 'Creando la imagen.')
    assert.equal(tIn('xx', 'Making the picture.'), 'Making the picture.')

    // Through voice mode: asked in Spanish, said in Spanish.
    const native = fakeNative()
    const { loop, tap, views, clock } = makeLoop(native, { transcribe: async () => ({ text: 'Dibuja un gato durmiendo en la nieve.', language: 'es' }) })
    await loop.start()
    await quietAfter(native, clock, '/tmp/heard-1.wav', 1800)
    tap().making()
    tap().end({ picture })
    await ticks()
    assert.deepEqual(spoken(native), [['Creando la imagen.', 'es'], ['La imagen está lista en el chat.', 'es']])
    assert.equal(views.at(-1).said, 'La imagen está lista en el chat.')
  })

  test('every language PeerSky has has the words, and the chat tells voice mode of the picture and how far it is', async () => {
    for (const code of ['ar', 'bn', 'de', 'es', 'fa', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'mr', 'nl', 'pl', 'pt-BR', 'ru', 'sa', 'th', 'tr', 'uk', 'ur', 'vi', 'zh-Hans', 'zh-Hant']) {
      const catalog = require(`../../app/i18n/locales/${code}.json`)
      for (const text of Object.values(VOICE_LINES)) assert.ok(typeof catalog[text] === 'string' && catalog[text] && catalog[text] !== text, `${code}: ${text}`)
    }
    const chat = await read('app/ai/AIChatScreen.tsx')
    assert.match(chat, /patch\(\{ pictureStep: \{ phase: 'start', device: '' \} \}\)\n\s+\/\/ [^\n]*\n\s+const voice = voiceTapRef\.current\n\s+if \(voice\?\.answerId === answerId\) voice\.tap\.making\?\.\(\)/)
    assert.match(chat, /picture: picture \? \{ uri: picture\.uri, width: picture\.width, height: picture\.height, prompt: picture\.prompt \} : null/)
    assert.match(chat, /const voiceTask = voicePictureStep \? describePictureStep\(voicePictureStep\) : /)
    const view = await read('app/ai/voice/VoiceMode.tsx')
    assert.match(view, /\{view\.picture && \(\n\s+<Image/)
  })
})
