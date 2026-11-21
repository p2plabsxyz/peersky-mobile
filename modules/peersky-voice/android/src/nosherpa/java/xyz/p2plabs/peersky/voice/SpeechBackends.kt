package xyz.p2plabs.peersky.voice

import android.content.Context

// A build without the sherpa-onnx AAR (scripts/fetch-voice-android.mjs puts
// it in place): voice mode says it is not in this build.
object SpeechBackends {
  fun create(): SpeechBackend = object : SpeechBackend {
    override val available = false
    override fun openDetector(context: Context, threshold: Float, minSilence: Float, minSpeech: Float, maxSpeech: Float): VoiceDetector {
      throw VoiceFailure("ERR_NO_SPEECH", "Voice detection is not in this build")
    }
    override fun loadVoice(dir: String, threads: Int): SpokenVoice {
      throw VoiceFailure("ERR_NO_SPEECH", "Spoken answers are not in this build")
    }
  }
}
