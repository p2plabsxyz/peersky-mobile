import { callEnd } from './call-end.mjs'
import { SentenceFeed, heardWords, speechLang, spokenSentence } from './speech-text.mjs'

// Voice mode's back and forth, apart from the screen: it listens, writes
// down what was said, asks the model the way a typed question goes, and
// speaks the answer a sentence at a time as it streams. The words show as
// they are said. Listening shows the moment talk starts, and it thinks the
// moment talk ends. Talking over the answer while it is spoken stops it and
// it listens; talking while it still thinks adds what is said to the
// question, which is asked again as one, and so do words said after a
// pause. Saying "bye", "hang up" or "end the call" ends it (call-end.mjs).
// As PeerSky Desktop's voice mode does it
// (src/pages/p2p/ai-chat/voice-mode.js). Everything it needs comes in, so
// tests give fakes (test/platform/ai-voice.test.mjs).
//
// native: the voice module (voice-native.ts). transcribe(path) -> { text,
// language }. transcribeLive(newest, language), optional, writes down what
// is said so far, newest() giving its newest file as the pass starts, in
// the language heard last ('' before any), or gives null when speech to
// text is busy. warm(), optional, loads speech to text ahead
// when it listens again and as talk starts. ask(words, tap, { again })
// sends a question as typed and resolves once it is on its way, again: in
// place of the last one, which was stopped to add to it;
// tap.update(content) hears the answer so far and tap.end({ answer,
// aborted }) its end. stopAnswer() stops it. whenIdle() resolves once no
// answer is on its way. onChange(view) gets { state, heard, said, muted,
// error }. onEnd() is told when the person asked to end the call, after
// the loop closed.

// Speech shorter than this is a click or a breath.
export const MIN_SEGMENT_MS = 250
// How often what is said so far is written down while someone talks: the
// newest of it goes as soon as the last pass is done.
export const LIVE_MS = 500
// Voice detection (Silero), set from clips of speech said normally,
// quietly and whispered, and of claps, knocks, dishes, typing and room
// noise, run through the phone's own model: talk counts once 0.2 s of it
// is heard, and is over 0.5 s after it stops. At 0.55 rather than Silero's
// 0.5, a sound just after talk no longer keeps it listening (dishes held it
// 0.7 s longer), and quiet and whispered speech are heard as soon. The
// phone keeps half a second from before talk was noticed, so the first
// word of quiet speech is not lost (VoiceEngine.swift, VoiceEngine.kt).
export const LISTEN = Object.freeze({ threshold: 0.55, minSilence: 0.5, minSpeech: 0.2, maxSpeech: 30, partialMs: LIVE_MS })

/**
 * @param {{ native: any, voiceDir: string, sid?: number, transcribe: (path: string) => Promise<any>,
 *   transcribeLive?: ((newest: () => string, language: string) => Promise<any>) | null, warm?: () => void,
 *   ask: (words: string, tap: any, options?: { again?: boolean }) => Promise<void>, stopAnswer: () => void, whenIdle: () => Promise<void>,
 *   onChange?: (view: any) => void, onEnd?: () => void }} options
 */
export function createVoiceLoop ({ native, voiceDir, sid = 0, transcribe, transcribeLive = null, warm = () => {}, ask, stopAnswer, whenIdle, onChange = () => {}, onEnd = () => {} }) {
  let open = false
  let state = 'starting'
  let muted = false
  let heard = ''
  let said = ''
  let error = ''
  let heardLang = ''
  let talking = false
  let speech = null
  let subscriptions = []
  let hearing = Promise.resolve()
  let voiceReady = null
  let restarts = 0
  // A question stopped while it still thought, because the person went on
  // talking: what they say next is added to it.
  let carry = ''
  // Words written down while the person talks on after a pause: they go
  // with what comes next, as one question.
  let held = ''
  // Talk stopped an answer, and no question went since: "stop" then only
  // stops, where with nothing to stop it ends the call.
  let cut = false
  // What is said so far: the newest file of it, whether one is being
  // written down, and how many finished stretches came, so words written
  // down after theirs never show.
  let liveNext = ''
  let liveBusy = false
  let segments = 0

  function tell () {
    if (open) onChange({ state, heard, said, muted, error })
  }

  function setState (next) {
    state = next
    tell()
  }

  // Back to listening. Speech to text, let go while the answer was made on
  // a phone with little memory, loads again now, so the next words show as
  // they are said rather than after it loads.
  function listen () {
    if (!open) return
    if (!muted) wake()
    setState(muted ? 'muted' : talking ? 'hearing' : 'listening')
  }

  function wake () {
    try { warm() } catch {}
  }

  async function start () {
    if (open) return
    open = true
    muted = false
    heard = ''
    said = ''
    error = ''
    setState('starting')
    carry = ''
    subscriptions = [
      native.addListener('onSpeaking', onSpeaking),
      native.addListener('onSegment', onSegment),
      native.addListener('onPartial', onPartial),
      native.addListener('onPlayback', onPlayback),
      native.addListener('onStopped', onStopped)
    ]
    // The voice loads while the microphone starts: the first answer is
    // spoken without waiting for it.
    voiceReady = Promise.resolve(native.loadVoice(voiceDir)).catch((err) => {
      if (open) {
        error = 'voice'
        tell()
      }
      throw err
    })
    voiceReady.catch(() => {})
    try {
      await native.start(LISTEN)
    } catch (err) {
      if (open) {
        // A build without voice detection says so: it never asks for a download.
        error = err?.code === 'ERR_NO_PERMISSION' ? 'permission' : err?.code === 'ERR_NO_VAD' || err?.code === 'ERR_NO_SPEECH' ? 'engine' : 'mic'
        setState('error')
      }
      return false
    }
    if (!open) {
      native.stop().catch(() => {})
      return false
    }
    listen()
    return true
  }

  // Talk starts or ends. Listening shows the moment talk is noticed, also
  // while it thinks or speaks: the answer stops at once, as voice
  // detection only counts talk after 0.2 s of it (a click or a clap never
  // gets there), and the answer it plays is taken out of what the
  // microphone hears. While it still thinks, what was asked is kept, to
  // add what is said now.
  function onSpeaking ({ speaking } = {}) {
    if (!open) return
    talking = speaking === true && !muted
    if (talking) {
      wake()
      if (speech && (state === 'speaking' || state === 'thinking')) {
        if (state === 'thinking') carry = speech.words
        interrupt({ listen: false })
        cut = true
      }
      if (state === 'listening' || state === 'thinking' || state === 'speaking') setState('hearing')
    } else if (state === 'hearing') {
      setState('listening')
    }
  }

  // A finished stretch of speech, as a WAV file: it thinks at once, and
  // the stretches are written down one at a time.
  function onSegment ({ path, ms } = {}) {
    if (!open || muted || typeof path !== 'string') return
    if (!(ms >= MIN_SEGMENT_MS)) {
      // A click or a breath: words held while they talked go now.
      if ((held || carry) && !speech && !talking) hearing = hearing.then(() => askWith('')).catch(() => {})
      return
    }
    segments++
    if (!talking && !speech) setState('thinking')
    hearing = hearing.then(() => said_(path)).catch(() => {})
  }

  // What is said so far, as a WAV file, while someone talks: written down
  // and shown, the newest only, one at a time, never ahead of a finished
  // stretch, and not while the answer is spoken over.
  function onPartial ({ path } = {}) {
    if (!open || muted || !transcribeLive || typeof path !== 'string') return
    liveNext = path
    if (!liveBusy) writeLive().catch(() => {})
  }

  async function writeLive () {
    liveBusy = true
    try {
      for (;;) {
        if (!liveNext || !open) break
        let path = liveNext
        liveNext = ''
        if (state === 'speaking' || muted) continue
        const seen = segments
        // The newest file as the pass starts: one that waited for the
        // model to load would find its own file gone.
        const newest = () => {
          if (liveNext) path = liveNext
          liveNext = ''
          return path
        }
        let result = null
        try {
          result = await transcribeLive(newest, heardLang)
        } catch {}
        const words = heardWords(result?.text)
        if (!open || !words || segments !== seen || state === 'speaking' || muted) continue
        // Added to a question still thinking, or to words held, it shows after them.
        const before = [carry, held].filter(Boolean).join(' ') || (speech && state === 'thinking' ? speech.words : '')
        heard = before ? `${before} ${words}` : words
        said = ''
        tell()
      }
    } finally {
      liveBusy = false
    }
  }

  async function said_ (path) {
    if (!open) return
    let result
    try {
      result = await transcribe(path)
    } catch {
      if (!open || talking) return
      if ((carry || held) && !speech) {
        await askWith('')
      } else if (state === 'thinking' && !speech) {
        error = 'stt'
        listen()
      }
      return
    }
    if (!open) return
    const words = heardWords(result?.text)
    if (!words) {
      // No words, a cough over a question still thinking or after words
      // held: what was asked or held goes as it was.
      if (talking) return
      if ((carry || held) && !speech) await askWith('')
      else if (state === 'thinking' && !speech) listen()
      return
    }
    heardLang = typeof result?.language === 'string' ? result.language : heardLang
    // "Bye", "end the call", "that's all": voice mode ends, with no answer
    // that only pretends to. "Stop" stops the answer that was coming or
    // being said, and said with none, ends it too. Not when they talk on.
    const ending = talking ? '' : callEnd(words)
    if (ending === 'end' || (ending === 'stop' && !cut && !carry && !held && !speech)) {
      close()
      try { onEnd() } catch {}
      return
    }
    if (ending === 'stop') {
      carry = ''
      held = ''
      cut = false
      heard = words
      said = ''
      interrupt({ listen: true })
      return
    }
    // They talk on after a pause: these words wait, and go with what they
    // say next, as one question.
    if (talking) {
      held = [held, words].join(' ').trim()
      heard = [carry, held].filter(Boolean).join(' ')
      said = ''
      error = ''
      tell()
      return
    }
    await askWith(words)
  }

  // What was said, asked: after the question it stopped while that still
  // thought (asked again in its place) and the words held while they
  // talked on, as one question. A second answer is never started beside it.
  async function askWith (words) {
    const stopped = carry || (speech && state === 'thinking' && !speech.ended ? speech.words : '')
    const all = [stopped, held, words].filter(Boolean).join(' ')
    carry = ''
    held = ''
    if (!all) {
      listen()
      return
    }
    heard = all
    said = ''
    error = ''
    tell()
    await askFor(all, { again: stopped !== '' })
  }

  async function askFor (words, { again = false } = {}) {
    cut = false
    interrupt({ listen: false })
    await whenIdle()
    if (!open) return
    // They started talking again meanwhile: this waits for what they say.
    if (talking) {
      if (again) carry = words
      else held = words
      return
    }
    setState('thinking')
    const mine = { queue: [], busy: false, ended: false, playing: false, feed: new SentenceFeed(), text: '', words }
    speech = mine
    const tap = {
      update (content) {
        if (speech !== mine || typeof content !== 'string' || content.length <= mine.text.length || !content.startsWith(mine.text)) return
        const fresh = content.slice(mine.text.length)
        mine.text = content
        said = shownAnswer(content)
        tell()
        for (const sentence of mine.feed.push(fresh)) line(mine, sentence)
      },
      end ({ answer = '', aborted = false } = {}) {
        if (speech !== mine) return
        if (aborted) {
          speech = null
          listen()
          return
        }
        if (typeof answer === 'string' && answer.length > mine.text.length) tap.update(answer)
        for (const sentence of mine.feed.flush()) line(mine, sentence)
        mine.ended = true
        if (!mine.queue.length && !mine.busy && !mine.playing) finishSpeaking(mine)
      }
    }
    try {
      await ask(words, tap, again ? { again: true } : {})
    } catch {
      if (speech === mine) {
        speech = null
        listen()
      }
    }
  }

  function line (mine, sentence) {
    mine.queue.push(sentence)
    pump(mine)
  }

  // The sentences in line, made into speech one after another: each plays
  // as soon as it is made, and the next is made while it plays.
  async function pump (mine) {
    if (mine.busy) return
    mine.busy = true
    try {
      try {
        await voiceReady
      } catch {
        mine.queue = []
        return
      }
      for (;;) {
        if (speech !== mine || !mine.queue.length) break
        const sentence = mine.queue.shift()
        const lang = speechLang(sentence, heardLang)
        const text = spokenSentence(sentence, lang)
        if (!text) continue
        let done = null
        try {
          done = await native.speak({ text, lang, sid })
        } catch {
          if (lang !== 'en') {
            try { done = await native.speak({ text: spokenSentence(sentence, 'en'), lang: 'en', sid }) } catch {}
          }
        }
        if (speech !== mine) return
        if (done && done.stopped !== true && done.samples > 0 && state !== 'speaking') setState('speaking')
      }
    } finally {
      mine.busy = false
      if (speech === mine && mine.ended && !mine.queue.length && !mine.playing) finishSpeaking(mine)
    }
  }

  function onPlayback ({ playing } = {}) {
    const mine = speech
    if (!mine) return
    mine.playing = playing === true
    if (mine.playing && state !== 'speaking') setState('speaking')
    if (!mine.playing && mine.ended && !mine.queue.length && !mine.busy) finishSpeaking(mine)
  }

  function finishSpeaking (mine) {
    if (speech !== mine) return
    speech = null
    listen()
  }

  // The microphone stopped under it: a call, or headphones taken out. It
  // starts again, a few times at most; behind another app it stays off.
  async function onStopped ({ reason } = {}) {
    if (!open) return
    interrupt({ listen: false })
    if (reason === 'background' || restarts >= 3) {
      close()
      return
    }
    restarts++
    try {
      await native.start(LISTEN)
      listen()
    } catch {
      error = 'mic'
      setState('error')
    }
  }

  /** Stops the answer and its speech at once. listen: go back to listening. */
  function interrupt ({ listen: back = true } = {}) {
    const was = speech
    speech = null
    try { native.stopSpeaking() } catch {}
    if (was && !was.ended) {
      try { stopAnswer() } catch {}
    }
    if (back) listen()
  }

  function setMuted (on) {
    muted = on === true
    try { native.setMuted(muted) } catch {}
    if (muted) talking = false
    if (state === 'listening' || state === 'hearing' || state === 'muted') setState(muted ? 'muted' : 'listening')
    else tell()
    // Words held while they talked go once the microphone is off.
    if (muted && (held || carry) && !speech) hearing = hearing.then(() => askWith('')).catch(() => {})
  }

  function close () {
    if (!open) return
    interrupt({ listen: false })
    open = false
    carry = ''
    held = ''
    cut = false
    liveNext = ''
    for (const subscription of subscriptions) {
      try { subscription.remove() } catch {}
    }
    subscriptions = []
    Promise.resolve(native.stop()).catch(() => {})
    Promise.resolve(native.unloadVoice()).catch(() => {})
  }

  return {
    start,
    close,
    interrupt,
    setMuted,
    get isOpen () { return open },
    get state () { return state },
    get muted () { return muted },
    get speaking () { return speech !== null }
  }
}

// The answer as voice mode shows it: all of it, up to a few thousand
// characters, so a link in it is never cut in half; a longer one keeps its
// end, from a word.
export const SHOWN_ANSWER_CHARS = 3000
export function shownAnswer (content) {
  const text = String(content || '')
  if (text.length <= SHOWN_ANSWER_CHARS) return text
  const tail = text.slice(-SHOWN_ANSWER_CHARS)
  const space = tail.search(/\s/)
  return space >= 0 && space < 200 ? tail.slice(space + 1) : tail
}
