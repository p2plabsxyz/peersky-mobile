package xyz.p2plabs.peersky.voice

import android.content.Context

// What sherpa-onnx gives voice mode: Silero voice detection and spoken
// answers. src/sherpa has the real one, from the official AAR; src/nosherpa
// a stand-in for a build without it, which says so.

interface VoiceDetector {
  fun accept(samples: FloatArray)
  fun detected(): Boolean
  // Finished stretches of speech: where each starts, in samples, and its samples.
  fun segments(): List<Pair<Long, FloatArray>>
  // Whether a finished stretch waits to be taken.
  fun hasSegments(): Boolean
  // Starts afresh, counting samples from 0 again.
  fun reset()
  fun release()
}

interface SpokenVoice {
  val sampleRate: Int
  // null when stopped() said to stop.
  fun generate(text: String, lang: String, sid: Int, speed: Float, steps: Int, stopped: () -> Boolean): FloatArray?
  fun release()
}

interface SpeechBackend {
  val available: Boolean
  fun openDetector(context: Context, threshold: Float, minSilence: Float, minSpeech: Float, maxSpeech: Float): VoiceDetector
  fun loadVoice(dir: String, threads: Int): SpokenVoice
}
