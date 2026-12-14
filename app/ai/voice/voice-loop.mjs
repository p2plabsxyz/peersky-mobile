import { getLanguage, msg, tIn } from '../../i18n/i18n.mjs'
import { callEnd } from './call-end.mjs'
import { SUPERTONIC_LANGUAGES, SentenceFeed, heardWords, speechLang, speechSlip, spokenSentence, withoutSlips } from './speech-text.mjs'

// Voice mode's back and forth, apart from the screen: it listens, writes
// down what was said, asks the model the way a typed question goes, and
// speaks the answer a sentence at a time as it streams. As PeerSky
// Desktop's voice mode does it (src/pages/p2p/ai-chat/voice-mode.js).
//
// A turn is all the person says until they stop for a while (END_PAUSE_MS
// after voice detection says talk ended), so a short pause in the middle
// of it never makes two questions. Its words show as they are said: each
// stretch between pauses is written down in full once it ends, and the one
// being said shows as it comes. The answer starts as soon as a stretch is
// written down, reads as finished and nobody talks, so it thinks while the
// pause goes on, and is spoken once the pause is long enough to be the end
// of the turn. Talk
// while the answer is on its way, thought about, written or spoken, stops
// it, and what is said joins that turn: one question, asked again in place
// of the stopped one, and one answer for all of it. A turn never waits in
// line behind another. Saying "bye", "hang up" or "end the call" ends it
// (call-end.mjs). Everything it needs comes in, so tests give fakes
// (test/platform/ai-voice.test.mjs).
//
// native: the voice module (voice-native.ts). transcribe(path, ms) -> {
// text, language }, ms being how long the file is. transcribeLive(newest,
// language), optional, writes down what is said so far, newest() giving
// its newest file and how long it is ({ path, ms }) as the pass starts, in
// the language heard last ('' before any), or gives null when speech to
// text is busy. warm(), optional, loads speech to text ahead when it
// listens again and as talk starts; letGo(), optional, lets it go while
// the answer is made, on a phone with little memory. ask(words, tap,
// { again }) sends a question as typed and resolves once it is on its way,
// again: in place of the last one, which was stopped to add to it;
// tap.update(content) hears the answer so far, tap.restart() that the
// words so far were not the answer (an agent's words before it used a
// tool): what is not said yet is not said, tap.making() that a picture is
// being made for it, and tap.end({ answer, aborted, picture }) its end,
// picture being the one made ({ uri, width, height, prompt }).
// stopAnswer() stops it. whenIdle() resolves once no answer is on its way.
// onChange(view) gets { state, heard, said, picture, muted, error }.
// onEnd() is told when the person asked to end the call, after the loop
// closed. setTimer and clearTimer are the clock; tests give theirs.

// Speech shorter than this is a click or a breath.
export const MIN_SEGMENT_MS = 250

/** What a pass over what is said so far shows: its words, none for one of Whisper's slips (speech-text.mjs speechSlip). */
export function liveWords (text, ms = 0) {
  const words = heardWords(text)
  return words && !speechSlip(words, Number(ms) / 1000) ? words : ''
}

/** What a stretch written down in full adds to the turn: its words, without Whisper's slips. */
export function segmentWords (text) {
  return heardWords(withoutSlips(text))
}

// Under a second and a half of talk, Whisper can take it for another
// language: English said softly in a noisy room showed as "電視到K越發" or
// "ميكا نميكا" for a moment. Before the language is known, words in English
// or the app's language show at once, in another once two passes in a row
// heard it (before: the language the pass before heard).
export const SURE_LANGUAGE_MS = 1500
export function liveLanguageSure (lang, before = '', ms = 0, appLanguage = getLanguage()) {
  if (!(Number(ms) < SURE_LANGUAGE_MS) || typeof lang !== 'string' || !lang) return true
  return lang === 'en' || lang === String(appLanguage || '').split('-')[0].toLowerCase() || lang === before
}
// How often what is said so far is written down while someone talks: the
// newest of it goes as soon as the last pass is done. A pass reads only as
// much as was said (speech-queue.mjs audioCtxFor), so it is quick.
export const LIVE_MS = 300
// Voice detection (Silero), set from clips of speech said normally,
// quietly and whispered, and of claps, knocks, dishes, typing and room
// noise, run through the phone's own model: talk counts once 0.2 s of it
// is heard, and a stretch of it is over 0.5 s after it stops. At 0.55
// rather than Silero's 0.5, a sound just after talk no longer keeps it
// listening (dishes held it 0.7 s longer). The phone keeps half a second
// from before talk was noticed, so the first word of quiet speech is not
// lost (VoiceEngine.swift, VoiceEngine.kt).
//
// What voice detection hears goes through the phone's VoiceGate first:
// only sound 18 dB over the room's own, 28 dB over it while the answer
// plays, never under -50 dBFS, within 24 dB of how loud the person was
// before and, while they talk, within 24 dB of their loudest. Quieter
// sound goes to it as silence, 200 ms after the last that counted. Set
// from clips made with macOS say over room noise at -58 dBFS, run through
// the phone's Silero as the phone feeds it (sherpa-onnx 2.0.1), 16 of each.
// A whisper is about 20 dB under the same person's voice: at 20 dB over
// the room and within 14 dB of the person, one near the phone (-42 dBFS)
// was heard 8 times, about a quarter of it, and a quiet question (-44) 3
// times; after a question said normally, none of the whisper was written
// down. Now the whisper is heard every time, the quiet question 8 times,
// and after a question the whisper is written down in full. A whisper
// across the room (-46) still never starts listening, at -42 twice where
// it never did, and talk across the room (-40) no longer cuts off the
// answer (12 times before). Talk across the room at -46 starts listening
// 5 times where it never did, and a voice across the room right after the
// person stopped keeps it listening 0.6 s on average (3.3 s at most), 0.2 s
// (1.2 s) before. Speech near the phone, normal or soft (12 dB lower),
// alone, in a loud room or after a question, is heard every time; talk
// over the answer, normal or soft, stops it every time. The phones' own
// values for a caller that gives none (VoiceEngine.swift, VoiceEngine.kt)
// are the first ones; voice mode always gives these.
export const GATE = Object.freeze({ gateDb: 18, playGateDb: 28, minDb: -50, personDb: 24, dropDb: 24, hangMs: 200 })
export const LISTEN = Object.freeze({ threshold: 0.55, minSilence: 0.5, minSpeech: 0.2, maxSpeech: 30, partialMs: LIVE_MS, ...GATE })
// The turn ends once it stays quiet this long after a stretch ended: 1.3 s
// after the last word in all. Talk is noticed 0.2 s after it starts, so a
// pause of a second in the middle of a sentence keeps the turn going. The
// answer need not wait for it: it starts once the stretch is written down
// and reads as finished (soundsUnfinished), and only its voice waits for
// the end of the pause. Words said after it still join the turn.
export const END_PAUSE_MS = 800
// Talk over an answer joins its question only this soon after the turn's
// last word: going on with what was said. Later it is a turn of its own,
// and the answer it stops stays as it was. Talk 20 s into a long web
// search, and over the answer after it, made one question of three.
export const JOIN_MS = 8000

/**
 * @param {{ native: any, voiceDir: string, sid?: number, transcribe: (path: string, ms: number) => Promise<any>,
 *   transcribeLive?: ((newest: () => { path: string, ms: number }, language: string) => Promise<any>) | null, warm?: () => void, letGo?: () => void,
 *   ask: (words: string, tap: any, options?: { again?: boolean }) => Promise<void>, stopAnswer: () => void, whenIdle: () => Promise<void>,
 *   onChange?: (view: any) => void, onEnd?: () => void, setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (timer: any) => void,
 *   now?: () => number }} options
 */
export function createVoiceLoop ({ native, voiceDir, sid = 0, transcribe, transcribeLive = null, warm = () => {}, letGo = () => {}, ask, stopAnswer, whenIdle, onChange = () => {}, onEnd = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  let open = false
  let state = 'starting'
  let muted = false
  let heard = ''
  let said = ''
  // The picture the answer made, shown small under its words until the next question.
  let picture = null
  let error = ''
  let heardLang = ''
  // The language what is said so far was heard in, before any of it was
  // written down in full: later passes need not tell it again.
  let liveLang = ''
  // The language the last pass over what is said so far heard, while none is known.
  let liveGuess = ''
  let talking = false
  // When talk last ended: the end of the turn being asked.
  let talkEnd = 0
  let speech = null
  let subscriptions = []
  let hearing = Promise.resolve()
  let voiceReady = null
  let restarts = 0
  // Talk stopped an answer, and no question went since: "stop" then only
  // stops, where with nothing to stop it ends the call.
  let cut = false
  // How many stretches of speech voice detection found since it opened:
  // the one being said now has this number.
  let stretch = 0
  // The turn being said: each stretch of it with its words (null while it
  // is written down), the question it joins ({ words, again, whole }: whole
  // when all of that answer had come), whether a stretch could not be
  // written down, and what showed before its words did.
  let parts = []
  let carry = null
  let failed = false
  let before = null
  // The wait for the turn to end once talk stops, and whether it is over.
  // endNow: the turn goes as soon as its words are in (muted).
  let quietTimer = null
  let quiet = false
  let endNow = false
  // A turn that ended, before it is asked: talk now takes it back.
  let asking = null
  // The answer started before the pause was long enough: it waits to be
  // spoken until then (held), and talk meanwhile takes it back.
  let held = null
  // What is said so far: the newest file of it with its stretch, whether a
  // pass over it runs, and the words shown for the stretch being said.
  let liveNext = null
  let liveBusy = false
  let live = null

  function tell () {
    if (open) onChange({ state, heard, said, picture, muted, error })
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
    picture = null
    error = ''
    stretch = 0
    liveLang = ''
    liveGuess = ''
    held = null
    resetTurn()
    setState('starting')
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

  function resetTurn () {
    parts = []
    carry = null
    failed = false
    before = null
    live = null
    endNow = false
    stopQuiet()
  }

  function stopQuiet () {
    if (quietTimer !== null) clearTimer(quietTimer)
    quietTimer = null
    quiet = false
  }

  function startQuiet () {
    stopQuiet()
    quietTimer = setTimer(() => {
      quietTimer = null
      quiet = true
      // Quiet long enough: the turn is over. An answer started in the pause
      // may be spoken now; else it thinks while the last of it is written down.
      release()
      if (open && !talking && parts.length > 0 && state === 'listening') setState('thinking')
      checkEnd()
    }, END_PAUSE_MS)
  }

  // The turn is over: the answer started in its pause goes on to be spoken,
  // and speech to text may be let go meanwhile.
  function release () {
    const mine = held
    held = null
    if (!mine) return
    mine.held = false
    try { letGo() } catch {}
    const wake = mine.wake
    mine.wake = null
    wake?.()
    // One that came in full with nothing to say.
    if (speech === mine && mine.ended && !mine.queue.length && !mine.busy && !mine.playing) finishSpeaking(mine)
  }

  // Talk starts or ends. Listening shows the moment talk is noticed, also
  // while it thinks or speaks: the answer stops at once, as voice
  // detection only counts talk after 0.2 s of it (a click or a clap never
  // gets there), and the answer it plays is taken out of what the
  // microphone hears. The turn ends a while after talk ends.
  function onSpeaking ({ speaking } = {}) {
    if (!open) return
    if (muted) {
      talking = false
      return
    }
    talking = speaking === true
    if (talking) {
      wake()
      stopQuiet()
      takeBack()
      if (state === 'listening' || state === 'thinking' || state === 'speaking') setState('hearing')
    } else {
      talkEnd = now()
      if (state === 'hearing') setState('listening')
      startQuiet()
    }
  }

  // Talk while the answer is on its way, thought about, written or spoken:
  // it stops, and its question goes back into the turn being said, to be
  // asked again with the rest, in its place. One that ended and was not
  // asked yet goes back the same way.
  function takeBack () {
    const wasHeld = held !== null
    held = null
    if (asking) {
      carry = { words: asking.words, again: asking.again, whole: false }
      asking = null
    }
    if (speech) {
      // Long after that turn ended: a turn of its own.
      if (now() - speech.talkEnd <= JOIN_MS) carry = { words: speech.words, again: true, whole: speech.ended && !wasHeld }
      interrupt({ listen: false })
      // Not when none of it was spoken yet: "stop" then only adds to it,
      // and what was written of it goes, as it was never said.
      cut = !wasHeld
      if (wasHeld) {
        said = ''
        picture = null
        tell()
      }
    }
  }

  // A finished stretch of speech, as a WAV file: written down in turn,
  // one at a time, while the turn goes on.
  function onSegment ({ path, ms, fileMs } = {}) {
    if (!open) return
    const index = stretch++
    if (muted || typeof path !== 'string') return
    if (!(ms >= MIN_SEGMENT_MS)) {
      // A click or a breath: not words, and what showed for it goes.
      if (live?.index === index) {
        live = null
        render()
      }
      if (!talking && quietTimer === null && !quiet) startQuiet()
      checkEnd()
      return
    }
    // Speech while the answer is on its way stops it, as talk does.
    takeBack()
    if (!talking && quietTimer === null && !quiet) startQuiet()
    const part = { index, words: null }
    parts.push(part)
    // The file holds up to half a second from before the stretch as well.
    const length = Number(fileMs) > 0 ? Number(fileMs) : ms + 500
    hearing = hearing.then(() => writeDown(part, path, length)).catch(() => {})
  }

  async function writeDown (part, path, length) {
    if (!open || !parts.includes(part)) return
    let result = null
    try {
      result = await transcribe(path, length)
    } catch {
      failed = true
    }
    if (!open || !parts.includes(part)) return
    part.words = segmentWords(result?.text)
    if (part.words && typeof result?.language === 'string' && result.language) heardLang = result.language
    // Written down in full: these words show in place of the ones so far.
    if (live && live.index <= part.index) live = null
    render()
    checkEnd()
  }

  // What is said so far, as a WAV file, while someone talks: written down
  // and shown, the newest only, one at a time, and not while the answer is
  // spoken over.
  function onPartial ({ path, ms } = {}) {
    if (!open || muted || !transcribeLive || typeof path !== 'string') return
    liveNext = { path, ms: Number(ms) > 0 ? Number(ms) : 0, index: stretch }
    if (!liveBusy) writeLive().catch(() => {})
  }

  async function writeLive () {
    liveBusy = true
    try {
      for (;;) {
        if (!liveNext || !open) break
        let next = liveNext
        liveNext = null
        if (state === 'speaking' || muted) continue
        // The newest file as the pass starts: one that waited for the
        // model to load would find its own file gone.
        const newest = () => {
          if (liveNext) {
            next = liveNext
            liveNext = null
          }
          return { path: next.path, ms: next.ms }
        }
        let result = null
        try {
          result = await transcribeLive(newest, heardLang || liveLang)
        } catch {}
        const words = liveWords(result?.text, next.ms)
        const lang = typeof result?.language === 'string' ? result.language : ''
        const guessed = !heardLang && !liveLang
        const sure = !guessed || liveLanguageSure(lang, liveGuess, next.ms)
        if (guessed && words) liveGuess = lang
        // A second and a half of words is enough to tell the language by.
        if (words && guessed && next.ms >= SURE_LANGUAGE_MS && /^[a-z]{2,3}$/.test(lang)) liveLang = lang
        if (!open || !words || !sure || state === 'speaking' || muted) continue
        // Only for the stretch being said, or one that ended and is still
        // being written down in full; never after its full words came.
        const index = next.index
        if (index !== stretch && !parts.some((part) => part.index === index && part.words === null)) continue
        live = { index, words }
        render()
      }
    } finally {
      liveBusy = false
    }
  }

  // The words of the turn being said: each stretch written down in full,
  // then the one being said, as far as it is.
  function turnWords ({ withLive = false } = {}) {
    const all = parts.map((part) => part.words).filter(Boolean)
    if (withLive && live && !parts.some((part) => part.index === live.index && part.words !== null)) all.push(live.words)
    return all.join(' ')
  }

  // The turn as it is said, after the question it joins. With none of its
  // words left (a click), what showed before comes back.
  function render () {
    const words = turnWords({ withLive: true })
    if (!words) {
      if (before) {
        heard = before.heard
        said = before.said
        picture = before.picture
        before = null
      }
      tell()
      return
    }
    if (!before) before = { heard, said, picture }
    heard = [carry?.words, words].filter(Boolean).join(' ')
    said = ''
    picture = null
    error = ''
    tell()
  }

  // The turn ends once it was quiet long enough and every stretch of it is
  // written down, or at once when the microphone was turned off. Written
  // down while the pause still goes on, a turn that reads as finished is
  // asked already, and its answer waits to be spoken until the pause is
  // long enough (held). One that reads as cut off waits for the pause.
  function checkEnd () {
    if (!open || talking) return
    if (parts.some((part) => part.words === null)) return
    if (parts.length === 0 && !carry) return
    if (quiet || endNow) endTurn({ sure: true })
    else if (quietTimer !== null && !soundsUnfinished(turnWords() || carry?.words)) endTurn({ sure: false })
  }

  function endTurn ({ sure = true } = {}) {
    const words = turnWords()
    const joins = carry
    const shown = before
    const couldNot = failed
    // The pause goes on: its timer lets the answer be spoken.
    const timer = sure ? null : quietTimer
    if (timer !== null) quietTimer = null
    resetTurn()
    quietTimer = timer
    // "Bye", "end the call", "that's all": voice mode ends, with no answer
    // that only pretends to. "Stop" stops the answer that was coming or
    // being said, and said with none, ends it too.
    const ending = words ? callEnd(words) : ''
    if (ending === 'end' || (ending === 'stop' && !cut && !joins && !speech)) {
      close()
      try { onEnd() } catch {}
      return
    }
    if (ending === 'stop') {
      stopQuiet()
      cut = false
      heard = words
      said = ''
      picture = null
      interrupt({ listen: true })
      return
    }
    if (!words) {
      if (shown) {
        heard = shown.heard
        said = shown.said
        picture = shown.picture
      }
      // No words, a cough over an answer still on its way: asked again as
      // it was. One that had come in full stays as it is.
      if (joins && !joins.whole) {
        askFor(joins.words, { again: joins.again, hold: !sure }).catch(() => {})
        return
      }
      stopQuiet()
      if (couldNot) error = 'stt'
      listen()
      return
    }
    const all = [joins?.words, words].filter(Boolean).join(' ')
    heard = all
    said = ''
    picture = null
    error = ''
    askFor(all, { again: joins?.again === true, hold: !sure }).catch(() => {})
  }

  // The turn, asked once the answer before it is gone. Talk meanwhile
  // takes it back (takeBack), so a second answer never starts beside it.
  // hold: asked in the pause, before it is sure the turn is over: the
  // answer is not spoken until then (release).
  async function askFor (words, { again = false, hold = false } = {}) {
    cut = false
    interrupt({ listen: false })
    const answer = { queue: [], busy: false, ended: false, playing: false, feed: new SentenceFeed(), text: '', words, held: hold, wake: null, talkEnd, making: false }
    if (hold) held = answer
    // A phone with little memory lets speech to text go while the answer is
    // made, once the turn is over; talk loads it again.
    else try { letGo() } catch {}
    const mine = { words, again }
    asking = mine
    setState('thinking')
    await whenIdle()
    if (!open || asking !== mine) return
    asking = null
    speech = answer
    const tap = {
      update (content) {
        if (speech !== answer || typeof content !== 'string' || content.length <= answer.text.length || !content.startsWith(answer.text)) return
        const fresh = content.slice(answer.text.length)
        answer.text = content
        said = shownAnswer(content)
        picture = null
        tell()
        for (const sentence of answer.feed.push(fresh)) line(answer, sentence)
      },
      restart () {
        if (speech !== answer) return
        answer.queue.length = 0
        answer.feed = new SentenceFeed()
        answer.text = ''
        said = ''
        picture = null
        tell()
      },
      // A picture is being made for the question: voice mode says so, once,
      // and thinks meanwhile, the screen saying how far it is.
      making () {
        if (speech !== answer || answer.making) return
        answer.making = true
        own(answer, 'making')
      },
      end ({ answer: text = '', aborted = false, picture: made = null } = {}) {
        if (speech !== answer) return
        if (aborted) {
          speech = null
          if (held === answer) held = null
          listen()
          return
        }
        if (typeof made?.uri === 'string' && made.uri) {
          // The picture is in the chat: said, and shown small here.
          own(answer, 'ready', { uri: made.uri, width: Number(made.width) || 0, height: Number(made.height) || 0, prompt: typeof made.prompt === 'string' ? made.prompt.slice(0, 300) : '' })
        } else if (answer.making && !answer.text && !(typeof text === 'string' && text.trim())) {
          // Being made, and none came: said too, never left to wait.
          own(answer, 'failed')
        } else if (typeof text === 'string' && text.length > answer.text.length) tap.update(text)
        for (const sentence of answer.feed.flush()) line(answer, sentence)
        answer.ended = true
        idle(answer)
      }
    }
    try {
      await ask(words, tap, again ? { again: true } : {})
    } catch {
      if (held === answer) held = null
      if (speech === answer) {
        speech = null
        listen()
      }
    }
  }

  function line (mine, sentence) {
    mine.queue.push(sentence)
    pump(mine)
  }

  // Voice mode's own words for the answer (VOICE_LINES): shown in place of
  // its words, with the picture when one came, and said in their language.
  function own (mine, key, shownPicture = null) {
    const spoken = voiceLine(key, heardLang)
    said = spoken.text
    picture = shownPicture
    tell()
    line(mine, spoken)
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
        // Asked in the pause: spoken once the turn is over.
        if (mine.held) {
          await new Promise((resolve) => { mine.wake = resolve })
          continue
        }
        const next = mine.queue.shift()
        // Voice mode's own words come with their language.
        const sentence = typeof next === 'string' ? next : next.text
        const lang = typeof next === 'string' ? speechLang(sentence, heardLang) : next.lang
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
      idle(mine)
    }
  }

  // Nothing left to say for now: the answer is over, or a picture is still
  // being made and it thinks again, how far it is showing.
  function idle (mine) {
    if (speech !== mine || mine.queue.length || mine.busy || mine.playing) return
    if (mine.ended) finishSpeaking(mine)
    else if (mine.making && state === 'speaking') setState('thinking')
  }

  function onPlayback ({ playing } = {}) {
    const mine = speech
    if (!mine || mine.held) return
    mine.playing = playing === true
    if (mine.playing && state !== 'speaking') setState('speaking')
    if (!mine.playing) idle(mine)
  }

  function finishSpeaking (mine) {
    if (speech !== mine) return
    // An answer with nothing to say, asked in the pause: the turn is still
    // the person's until the pause is over.
    if (mine.held) return
    speech = null
    listen()
  }

  // The microphone stopped under it: a call, or headphones taken out. It
  // starts again, a few times at most; behind another app it stays off.
  // What was half said goes.
  async function onStopped ({ reason } = {}) {
    if (!open) return
    interrupt({ listen: false })
    held = null
    resetTurn()
    talking = false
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

  /** Stops the answer and its speech at once, and one about to be asked. listen: go back to listening. */
  function interrupt ({ listen: back = true } = {}) {
    const was = speech
    speech = null
    asking = null
    if (was && held === was) held = null
    if (was) {
      was.held = false
      const wake = was.wake
      was.wake = null
      wake?.()
    }
    try { native.stopSpeaking() } catch {}
    if (was && !was.ended) {
      try { stopAnswer() } catch {}
    }
    if (back) listen()
  }

  function setMuted (on) {
    muted = on === true
    try { native.setMuted(muted) } catch {}
    if (muted) {
      talking = false
      live = null
      liveNext = null
    }
    if (state === 'listening' || state === 'hearing' || state === 'muted') setState(muted ? 'muted' : 'listening')
    else tell()
    // The turn being said goes once its words are in: the microphone is off.
    if (muted && (parts.length > 0 || carry)) {
      endNow = true
      render()
      checkEnd()
    }
    // Asked in a pause: with the microphone off, the turn is over.
    if (muted) {
      stopQuiet()
      release()
    }
  }

  function close () {
    if (!open) return
    interrupt({ listen: false })
    held = null
    open = false
    resetTurn()
    cut = false
    liveNext = null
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

// Words that read as cut off in the middle: with no end mark after them,
// or ending on a comma, a dash, dots, "and", "the", "um" and the like.
// Whisper ends what was said in full with . ? or !, in any language.
const UNFINISHED_LAST = new Set(['and', 'or', 'but', 'so', 'because', 'if', 'then', 'than', 'that', 'which', 'who', 'when', 'where',
  'the', 'a', 'an', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'this', 'these', 'those', 'some', 'any',
  'to', 'of', 'for', 'with', 'in', 'on', 'at', 'from', 'about', 'into', 'like', 'by', 'as',
  'is', 'are', 'was', 'were', 'be', 'um', 'uh', 'er', 'erm', 'hmm', 'mm'])
export function soundsUnfinished (words) {
  const text = String(words || '').trim()
  if (!text) return true
  if (/(?:,|;|:|-|\u2013|\u2014|\.\.\.|…)$/.test(text)) return true
  if (!/[.!?。！？؟।]["'”’)\]]*$/.test(text)) return true
  const last = text.replace(/[.!?。！？؟।"'”’)\]]+$/, '').split(/\s+/).pop().toLowerCase()
  return UNFINISHED_LAST.has(last)
}

// What voice mode says itself while a picture is made for a spoken
// question, and once it shows in the chat or could not be made.
export const VOICE_LINES = Object.freeze({
  making: msg('Making the picture.'),
  ready: msg('The picture is ready in the chat.'),
  failed: msg('The picture could not be made.')
})

// The app's own words for a language Whisper names: Portuguese is Brazil's.
const CATALOG_FOR = Object.freeze({ pt: 'pt-BR' })

/**
 * One of VOICE_LINES in the language the person spoke, when the voice
 * speaks it and PeerSky has its words in it, else in English, with the
 * language to say it in.
 * @param {keyof typeof VOICE_LINES} key
 * @param {string} heard The language Whisper heard last ('' before any).
 * @returns {{ text: string, lang: string }}
 */
export function voiceLine (key, heard = '') {
  const english = VOICE_LINES[key] || ''
  if (typeof heard !== 'string' || heard === 'en' || !SUPERTONIC_LANGUAGES.has(heard)) return { text: english, lang: 'en' }
  const text = tIn(CATALOG_FOR[heard] || heard, english)
  return text !== english ? { text, lang: heard } : { text: english, lang: 'en' }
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
