package xyz.p2plabs.peersky.voice

import android.content.Context
import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsSupertonicModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import java.io.File

object SpeechBackends {
  fun create(): SpeechBackend = SherpaBackend
}

// Asked by sherpa-onnx as the answer is made: 1 goes on, 0 stops. Its
// native code calls invoke([F)Ljava/lang/Integer; by that name. A Kotlin
// lambda has no such method once built (only invoke(Object)), so PeerSky
// closed the moment an answer was to be spoken. This class has it, and
// proguard-rules.pro keeps it.
class SpeechProgress(private val stopped: () -> Boolean) : (FloatArray) -> Int {
  override fun invoke(samples: FloatArray): Int = if (stopped()) 0 else 1
}

private object SherpaBackend : SpeechBackend {
  override val available = true

  override fun openDetector(context: Context, threshold: Float, minSilence: Float, minSpeech: Float, maxSpeech: Float): VoiceDetector {
    val config = VadModelConfig(
      sileroVadModelConfig = SileroVadModelConfig(
        model = VoiceEngine.VAD_ASSET,
        threshold = threshold,
        minSilenceDuration = minSilence,
        minSpeechDuration = minSpeech,
        windowSize = VoiceEngine.WINDOW,
        maxSpeechDuration = maxSpeech
      ),
      sampleRate = VoiceEngine.SAMPLE_RATE,
      numThreads = 1,
      provider = "cpu"
    )
    val vad = Vad(context.assets, config)
    return object : VoiceDetector {
      override fun accept(samples: FloatArray) = vad.acceptWaveform(samples)
      override fun detected() = vad.isSpeechDetected()
      override fun segments(): List<Pair<Long, FloatArray>> {
        val out = mutableListOf<Pair<Long, FloatArray>>()
        while (!vad.empty()) {
          val segment = vad.front()
          out.add(segment.start to segment.samples)
          vad.pop()
        }
        return out
      }
      override fun hasSegments() = !vad.empty()
      override fun reset() = vad.reset()
      override fun release() = vad.release()
    }
  }

  override fun loadVoice(dir: String, threads: Int): SpokenVoice {
    val base = File(dir)
    val names = listOf("duration_predictor.int8.onnx", "text_encoder.int8.onnx", "vector_estimator.int8.onnx", "vocoder.int8.onnx", "tts.json", "unicode_indexer.bin", "voice.bin")
    for (name in names) {
      if (!File(base, name).isFile) throw VoiceFailure("ERR_NO_VOICE", "The voice is not on this phone")
    }
    val path = { name: String -> File(base, name).absolutePath }
    val config = OfflineTtsConfig(
      model = OfflineTtsModelConfig(
        supertonic = OfflineTtsSupertonicModelConfig(
          durationPredictor = path(names[0]),
          textEncoder = path(names[1]),
          vectorEstimator = path(names[2]),
          vocoder = path(names[3]),
          ttsJson = path(names[4]),
          unicodeIndexer = path(names[5]),
          voiceStyle = path(names[6])
        ),
        numThreads = threads,
        provider = "cpu"
      ),
      maxNumSentences = 1,
      silenceScale = 0.2f
    )
    val tts = OfflineTts(null, config)
    return object : SpokenVoice {
      override val sampleRate = tts.sampleRate()
      override fun generate(text: String, lang: String, sid: Int, speed: Float, steps: Int, stopped: () -> Boolean): FloatArray? {
        val generation = GenerationConfig(
          silenceScale = 0.2f,
          speed = speed,
          sid = sid,
          numSteps = steps,
          extra = mapOf("lang" to lang)
        )
        val audio = tts.generateWithConfigAndCallback(text, generation, SpeechProgress(stopped))
        return if (stopped()) null else audio.samples
      }
      override fun release() = tts.release()
    }
  }
}
