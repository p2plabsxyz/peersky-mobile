import { callEnd } from './call-end.mjs'
import { SentenceFeed, heardWords, speechLang, spokenSentence } from './speech-text.mjs'

// Voice mode's back and forth, apart from the screen: it listens, writes
// down what was said, asks the model the way a typed question goes, and
// speaks the answer a sentence at a time as it streams. As PeerSky
// Desktop's voice mode does it (src/pages/p2p/ai-chat/voice-mode.js).
//
// A turn is all the person says until they stop for a while (END_PAUSE_MS
// after voice detection says talk ended), so a short pause in the middle
// of it never makes two questions. Its words show as they are said: each
// stretch between pauses is written down in full once it ends, and the one
// being said shows as it comes. Talk while the answer is on its way,
// thought about, written or spoken, stops it, and what is said joins that
// turn: one question, asked again in place of the stopped one, and one
// answer for all of it. A turn never waits in line behind another. Saying
// "bye", "hang up" or "end the call" ends it (call-end.mjs). Everything it
// needs comes in, so tests give fakes (test/platform/ai-voice.test.mjs).
//
// native: the voice module (voice-native.ts). transcribe(path) -> { text,
// language }. transcribeLive(newest, language), optional, writes down what
// is said so far, newest() giving its newest file as the pass starts, in
// the language heard last ('' before any), or gives null when speech to
// text is busy. warm(), optional, loads speech to text ahead when it
// listens again and as talk starts; letGo(), optional, lets it go while
// the answer is made, on a phone with little memory. ask(words, tap,
// { again }) sends a question as typed and resolves once it is on its way,
// again: in place of the last one, which was stopped to add to it;
// tap.update(content) hears the answer so far and tap.end({ answer,
// aborted }) its end. stopAnswer() stops it. whenIdle() resolves once no
// answer is on its way. onChange(view) gets { state, heard, said, muted,
// error }. onEnd() is told when the person asked to end the call, after
// the loop closed. setTimer and clearTimer are the clock; tests give theirs.

// Speech shorter than this is a click or a breath.
export const MIN_SEGMENT_MS = 250
// How often what is said so far is written down while someone talks: the
// newest of it goes as soon as the last pass is done.
export const LIVE_MS = 500
// Voice detection (Silero), set from clips of speech said normally,
// quietly and whispered, and of claps, knocks, dishes, typing and room
// noise, run through the phone's own model: talk counts once 0.2 s of it
// is heard, and a stretch of it is over 0.5 s after it stops. At 0.55
// rather than Silero's 0.5, a sound just after talk no longer keeps it
// listening (dishes held it 0.7 s longer), and quiet and whispered speech
// are heard as soon. The phone keeps half a second from before talk was
// noticed, so the first word of quiet speech is not lost (VoiceEngine.swift,
// VoiceEngine.kt).
export const LISTEN = Object.freeze({ threshold: 0.55, minSilence: 0.5, minSpeech: 0.2, maxSpeech: 30, partialMs: LIVE_MS })
// The turn ends once it stays quiet this long after a stretch ended: 1.3 s
// after the last word in all. Talk is noticed 0.2 s after it starts, so a
// pause of a second in the middle of a sentence keeps the turn going.
// The last stretch is written down meanwhile, so on a phone it adds little
// to the wait. Words said after it still join the turn.
export const END_PAUSE_MS = 800

/**
 * @param {{ native: any, voiceDir: string, sid?: number, transcribe: (path: string) => Promise<any>,
 *   transcribeLive?: ((newest: () => string, language: string) => Promise<any>) | null, warm?: () => void, letGo?: () => void,
 *   ask: (words: string, tap: any, options?: { again?: boolean }) => Promise<void>, stopAnswer: () => void, whenIdle: () => Promise<void>,
 *   onChange?: (view: any) => void, onEnd?: () => void, setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (timer: any) => void }} options
 */
export function createVoiceLoop ({ native, voiceDir, sid = 0, transcribe, transcribeLive = null, warm = () => {}, letGo = () => {}, ask, stopAnswer, whenIdle, onChange = () => {}, onEnd = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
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
  // What is said so far: the newest file of it with its stretch, whether a
  // pass over it runs, and the words shown for the stretch being said.
  let liveNext = null
  let liveBusy = false
  let live = null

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
    stretch = 0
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
      // Quiet long enough: it thinks while the last of it is written down.
      if (open && !talking && parts.length > 0 && state === 'listening') setState('thinking')
      checkEnd()
    }, END_PAUSE_MS)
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
      if (state === 'hearing') setState('listening')
      startQuiet()
    }
  }

  // Talk while the answer is on its way, thought about, written or spoken:
  // it stops, and its question goes back into the turn being said, to be
  // asked again with the rest, in its place. One that ended and was not
  // asked yet goes back the same way.
  function takeBack () {
    if (asking) {
      carry = { words: asking.words, again: asking.again, whole: false }
      asking = null
    }
    if (speech) {
      carry = { words: speech.words, again: true, whole: speech.ended }
      interrupt({ listen: false })
      cut = true
    }
  }

  // A finished stretch of speech, as a WAV file: written down in turn,
  // one at a time, while the turn goes on.
  function onSegment ({ path, ms } = {}) {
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
    hearing = hearing.then(() => writeDown(part, path)).catch(() => {})
  }

  async function writeDown (part, path) {
    if (!open || !parts.includes(part)) return
    let result = null
    try {
      result = await transcribe(path)
    } catch {
      failed = true
    }
    if (!open || !parts.includes(part)) return
    part.words = heardWords(result?.text)
    if (part.words && typeof result?.language === 'string' && result.language) heardLang = result.language
    // Written down in full: these words show in place of the ones so far.
    if (live && live.index <= part.index) live = null
    render()
    checkEnd()
  }

  // What is said so far, as a WAV file, while someone talks: written down
  // and shown, the newest only, one at a time, and not while the answer is
  // spoken over.
  function onPartial ({ path } = {}) {
    if (!open || muted || !transcribeLive || typeof path !== 'string') return
    liveNext = { path, index: stretch }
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
          return next.path
        }
        let result = null
        try {
          result = await transcribeLive(newest, heardLang)
        } catch {}
        const words = heardWords(result?.text)
        if (!open || !words || state === 'speaking' || muted) continue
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
        before = null
      }
      tell()
      return
    }
    if (!before) before = { heard, said }
    heard = [carry?.words, words].filter(Boolean).join(' ')
    said = ''
    error = ''
    tell()
  }

  // The turn ends once it was quiet long enough and every stretch of it is
  // written down, or at once when the microphone was turned off.
  function checkEnd () {
    if (!open || talking || (!quiet && !endNow)) return
    if (parts.some((part) => part.words === null)) return
    if (parts.length === 0 && !carry) return
    endTurn()
  }

  function endTurn () {
    const words = turnWords()
    const joins = carry
    const shown = before
    const couldNot = failed
    resetTurn()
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
      cut = false
      heard = words
      said = ''
      interrupt({ listen: true })
      return
    }
    if (!words) {
      if (shown) {
        heard = shown.heard
        said = shown.said
      }
      // No words, a cough over an answer still on its way: asked again as
      // it was. One that had come in full stays as it is.
      if (joins && !joins.whole) {
        askFor(joins.words, { again: joins.again }).catch(() => {})
        return
      }
      if (couldNot) error = 'stt'
      listen()
      return
    }
    const all = [joins?.words, words].filter(Boolean).join(' ')
    heard = all
    said = ''
    error = ''
    askFor(all, { again: joins?.again === true }).catch(() => {})
  }

  // The turn, asked once the answer before it is gone. Talk meanwhile
  // takes it back (takeBack), so a second answer never starts beside it.
  async function askFor (words, { again = false } = {}) {
    cut = false
    interrupt({ listen: false })
    // A phone with little memory lets speech to text go while the answer is
    // made; talk loads it again.
    try { letGo() } catch {}
    const mine = { words, again }
    asking = mine
    setState('thinking')
    await whenIdle()
    if (!open || asking !== mine) return
    asking = null
    const answer = { queue: [], busy: false, ended: false, playing: false, feed: new SentenceFeed(), text: '', words }
    speech = answer
    const tap = {
      update (content) {
        if (speech !== answer || typeof content !== 'string' || content.length <= answer.text.length || !content.startsWith(answer.text)) return
        const fresh = content.slice(answer.text.length)
        answer.text = content
        said = shownAnswer(content)
        tell()
        for (const sentence of answer.feed.push(fresh)) line(answer, sentence)
      },
      end ({ answer: text = '', aborted = false } = {}) {
        if (speech !== answer) return
        if (aborted) {
          speech = null
          listen()
          return
        }
        if (typeof text === 'string' && text.length > answer.text.length) tap.update(text)
        for (const sentence of answer.feed.flush()) line(answer, sentence)
        answer.ended = true
        if (!answer.queue.length && !answer.busy && !answer.playing) finishSpeaking(answer)
      }
    }
    try {
      await ask(words, tap, again ? { again: true } : {})
    } catch {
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
  // What was half said goes.
  async function onStopped ({ reason } = {}) {
    if (!open) return
    interrupt({ listen: false })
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
  }

  function close () {
    if (!open) return
    interrupt({ listen: false })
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
