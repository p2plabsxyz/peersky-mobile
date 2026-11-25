package xyz.p2plabs.peersky.voice

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

class VoiceFailure(val code: String, message: String) : Exception(message)

// The audio side of voice mode on Android: the microphone through the
// voice call path with echo cancellation, Silero voice detection that hands
// each finished stretch of speech to speech to text as a WAV file (from half
// a second before it noticed the talk, as quiet words and whispers are
// noticed late), and
// spoken answers played on the voice call stream, so the echo canceller
// takes them out of what the microphone hears and the person can talk over
// them. While someone talks, what they said so far goes out every so often
// (onPartial), so the words show as they are said. Events go out through
// emit, as on iOS (VoiceEngine.swift).
class VoiceEngine(private val context: Context, private val emit: (String, Map<String, Any>) -> Unit) {
  companion object {
    const val SAMPLE_RATE = 16000
    const val WINDOW = 512
    const val PIECE = 2048
    const val VAD_ASSET = "silero_vad.onnx"
    // What came just before voice detection noticed the talk, and what is
    // said so far at most.
    const val PRE_ROLL = 8000
    const val MAX_LIVE = SAMPLE_RATE * 60
    // What came before a stretch that goes with it to speech to text: Silero
    // notices quiet words and whispers late, and Whisper lost the first word.
    const val LEAD_IN = 8000

    fun level(samples: FloatArray, from: Int = 0, to: Int = samples.size): Double {
      if (to <= from) return 0.0
      var sum = 0.0
      for (i in from until to) sum += samples[i] * samples[i]
      val rms = sqrt(sum / (to - from))
      val db = 20 * log10(max(rms, 1e-9))
      return max(0.0, min(1.0, (db + 50) / 40))
    }

    fun writeWav(file: File, samples: FloatArray, rate: Int) {
      val data = ByteBuffer.allocate(44 + samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
      data.put("RIFF".toByteArray()).putInt(36 + samples.size * 2).put("WAVEfmt ".toByteArray())
      data.putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
      data.put("data".toByteArray()).putInt(samples.size * 2)
      for (s in samples) {
        val v = max(-1f, min(1f, s))
        data.putShort((if (v < 0) v * 32768 else v * 32767).toInt().toShort())
      }
      FileOutputStream(file).use { it.write(data.array()) }
    }
  }

  private val backend = SpeechBackends.create()
  private val lock = Object()
  private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val speechExecutor = Executors.newSingleThreadExecutor()
  @Volatile private var listening = false
  @Volatile private var muted = false
  @Volatile private var generation = 0
  private var record: AudioRecord? = null
  private var echo: AcousticEchoCanceler? = null
  private var noise: NoiseSuppressor? = null
  private var recordThread: Thread? = null
  private var detector: VoiceDetector? = null
  private var talking = false
  private var segmentDir: File? = null
  private var segmentCount = 0
  // What is said so far while someone talks, and how often it goes out as
  // a file (in samples, 0 for never). Only the newest few files are kept.
  private var recent = FloatArray(0)
  // What voice detection was given, the newest of it (fedLen samples, fed[0]
  // at fedStart as it counts them), how much to keep, and where the last
  // stretch ended. Under lock.
  private var fed = FloatArray(0)
  private var fedLen = 0
  private var fedStart = 0L
  private var keepFed = 0
  private var lastEnd = 0L
  private var live = FloatArray(0)
  private var liveNew = 0
  private var partialEvery = 0
  private var partialCount = 0
  private var focus: AudioFocusRequest? = null
  private var previousMode = AudioManager.MODE_NORMAL
  private var previousSpeaker = false
  private var track: AudioTrack? = null
  private var trackRate = 0
  private var playThread: Thread? = null
  private val pieces = LinkedBlockingQueue<Piece>()
  @Volatile private var queued = 0
  private var voice: SpokenVoice? = null

  private class Piece(val samples: FloatArray, val level: Double, val generation: Int, val last: Boolean)

  // Tests on an emulator: only a debuggable build on an emulator, never a
  // phone or a store build. As the iOS simulator does it, a test puts
  // voice-test-input.wav (16 kHz mono) in the app's files folder, and it is
  // heard as if spoken, in real time, then deleted. With voice-test-mode
  // there too, the microphone is left out and silence goes between files.
  private val testFeed = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0 &&
    (Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish")
  private var testSamples = FloatArray(0)
  private var testAt = 0

  val hasSpeech get() = backend.available

  /** Silero voice detection ships in the app's assets, at their root. */
  val hasVad: Boolean
    get() = backend.available && try {
      context.assets.list("")?.contains(VAD_ASSET) == true
    } catch (_: Exception) {
      false
    }

  // MARK: Listening

  @SuppressLint("MissingPermission")
  fun start(options: Map<String, Any?>) {
    synchronized(lock) {
      if (listening) return
      if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        throw VoiceFailure("ERR_NO_PERMISSION", "PeerSky may not use the microphone")
      }
      val minSilence = number(options["minSilence"], 0.7f, 0.1f, 3f)
      val maxSpeech = number(options["maxSpeech"], 30f, 2f, 60f)
      val made = try {
        backend.openDetector(
          context,
          number(options["threshold"], 0.5f, 0.1f, 0.95f),
          minSilence,
          number(options["minSpeech"], 0.25f, 0.05f, 2f),
          maxSpeech
        )
      } catch (error: VoiceFailure) {
        throw error
      } catch (error: Exception) {
        // The model ships in the app's assets: without it, this build has
        // no voice detection. It is never downloaded.
        throw VoiceFailure("ERR_NO_VAD", "Voice detection is missing from this build")
      }
      val dir = File(context.cacheDir, "peersky-voice")
      dir.deleteRecursively()
      dir.mkdirs()
      segmentDir = dir
      detector = made
      talking = false
      muted = false
      recent = FloatArray(0)
      clearFed()
      // A stretch as long as voice detection lets one be, its silence, and
      // what goes before it.
      keepFed = ((maxSpeech + minSilence) * SAMPLE_RATE).toInt() + LEAD_IN + SAMPLE_RATE
      live = FloatArray(0)
      liveNew = 0
      partialCount = 0
      // partialMs: how often what is said so far goes out, 0 for never.
      val every = (options["partialMs"] as? Number)?.toDouble() ?: 0.0
      partialEvery = if (every > 0) (SAMPLE_RATE * max(0.3, min(5.0, every / 1000))).toInt() else 0
      val size = max(AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), SAMPLE_RATE / 5 * 2)
      val recorder = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size)
      if (recorder.state != AudioRecord.STATE_INITIALIZED) {
        recorder.release()
        made.release()
        detector = null
        throw VoiceFailure("ERR_NO_MIC", "The microphone did not start")
      }
      if (AcousticEchoCanceler.isAvailable()) echo = AcousticEchoCanceler.create(recorder.audioSessionId)?.apply { enabled = true }
      if (NoiseSuppressor.isAvailable()) noise = NoiseSuppressor.create(recorder.audioSessionId)?.apply { enabled = true }
      takeAudio()
      recorder.startRecording()
      record = recorder
      listening = true
      recordThread = Thread({ readLoop(recorder) }, "peersky-voice-mic").apply { start() }
    }
  }

  // The voice call path: echo cancellation on, the loudspeaker unless
  // headphones or a headset are there.
  private fun takeAudio() {
    previousMode = audioManager.mode
    @Suppress("DEPRECATION")
    previousSpeaker = audioManager.isSpeakerphoneOn
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
      .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
      .build()
    focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
      .setAudioAttributes(attributes)
      .build()
      .also { audioManager.requestAudioFocus(it) }
    audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
    val headset = setOf(
      AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET,
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET
    )
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val devices = audioManager.availableCommunicationDevices
      if (devices.none { it.type in headset }) {
        devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }?.let { audioManager.setCommunicationDevice(it) }
      }
    } else {
      val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      @Suppress("DEPRECATION")
      audioManager.isSpeakerphoneOn = outputs.none { it.type in headset }
    }
  }

  private fun giveAudioBack() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      audioManager.clearCommunicationDevice()
    } else {
      @Suppress("DEPRECATION")
      audioManager.isSpeakerphoneOn = previousSpeaker
    }
    audioManager.mode = previousMode
    focus?.let { audioManager.abandonAudioFocusRequest(it) }
    focus = null
  }

  private fun readLoop(recorder: AudioRecord) {
    val chunk = ShortArray(SAMPLE_RATE / 10)
    var pending = FloatArray(0)
    var levelAt = 0L
    while (listening) {
      val n = recorder.read(chunk, 0, chunk.size)
      if (n <= 0) {
        if (n < 0) break
        continue
      }
      if (muted) continue
      val samples = if (testFeed) testChunk(chunk, n) else FloatArray(n) { chunk[it] / 32768f }
      val now = System.currentTimeMillis()
      if (now - levelAt >= 60) {
        levelAt = now
        emit("onLevel", mapOf("level" to level(samples), "output" to false))
      }
      val found: List<Triple<Long, FloatArray, FloatArray>>
      val nowTalking: Boolean
      synchronized(lock) {
        val vad = detector ?: return
        val all = FloatArray(pending.size + samples.size)
        pending.copyInto(all)
        samples.copyInto(all, pending.size)
        var at = 0
        while (at + WINDOW <= all.size) {
          vad.accept(all.copyOfRange(at, at + WINDOW))
          at += WINDOW
        }
        remember(all, at)
        pending = all.copyOfRange(at, all.size)
        nowTalking = vad.detected()
        found = vad.segments().map { (start, pcm) ->
          Triple(start, pcm, heardBefore(start, pcm)).also { lastEnd = start + pcm.size }
        }
      }
      keepLive(samples, nowTalking)
      if (nowTalking != talking) {
        talking = nowTalking
        emit("onSpeaking", mapOf("speaking" to nowTalking))
      }
      for ((start, pcm, before) in found) {
        val dir = segmentDir ?: continue
        segmentCount += 1
        val file = File(dir, "heard-$segmentCount.wav")
        try {
          writeWav(file, before + pcm, SAMPLE_RATE)
          emit("onSegment", mapOf("path" to file.absolutePath, "samples" to pcm.size, "start" to start.toDouble(), "ms" to pcm.size * 1000.0 / SAMPLE_RATE))
        } catch (_: Exception) {}
      }
    }
  }

  // On the microphone's thread, in a test on an emulator: the next piece of
  // the test file in place of what the microphone heard.
  private fun testChunk(chunk: ShortArray, n: Int): FloatArray {
    val dir = context.filesDir
    val file = File(dir, "voice-test-input.wav")
    if (testAt >= testSamples.size && file.isFile) {
      testSamples = try { readTestWav(file) } catch (_: Exception) { FloatArray(0) }
      testAt = 0
      file.delete()
    }
    if (testAt < testSamples.size) {
      val take = min(n, testSamples.size - testAt)
      return FloatArray(n) { if (it < take) testSamples[testAt + it] else 0f }.also { testAt += take }
    }
    return if (File(dir, "voice-test-mode").isFile) FloatArray(n) else FloatArray(n) { chunk[it] / 32768f }
  }

  // A 16 kHz mono 16-bit WAV file's samples, for a test.
  private fun readTestWav(file: File): FloatArray {
    val bytes = file.readBytes()
    val data = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    var at = 12
    while (at + 8 <= bytes.size) {
      val id = String(bytes, at, 4, Charsets.US_ASCII)
      val size = data.getInt(at + 4)
      if (id == "fmt " && (data.getShort(at + 10).toInt() != 1 || data.getInt(at + 12) != SAMPLE_RATE || data.getShort(at + 22).toInt() != 16)) return FloatArray(0)
      if (id == "data") {
        val count = min(size, bytes.size - at - 8) / 2
        return FloatArray(count) { data.getShort(at + 8 + it * 2) / 32768f }
      }
      at += 8 + size + (size and 1)
    }
    return FloatArray(0)
  }

  // Under lock: what voice detection was given, count samples of samples,
  // kept for LEAD_IN.
  private fun remember(samples: FloatArray, count: Int) {
    if (count <= 0) return
    if (fedLen + count > fed.size) {
      val drop = max(0, fedLen - keepFed)
      val keep = fedLen - drop
      val target = if (fed.size >= keep + count) fed else FloatArray(keep + count + SAMPLE_RATE)
      fed.copyInto(target, 0, drop, fedLen)
      fed = target
      fedLen = keep
      fedStart += drop
    }
    samples.copyInto(fed, fedLen, 0, count)
    fedLen += count
  }

  private fun clearFed() {
    fed = FloatArray(0)
    fedLen = 0
    fedStart = 0L
    lastEnd = 0L
  }

  // Under lock: up to LEAD_IN samples from just before a stretch that starts
  // at start, as voice detection counts, never from the stretch before it.
  // None unless what was kept lines up with the stretch's own first samples.
  private fun heardBefore(start: Long, first: FloatArray): FloatArray {
    val at = start - fedStart
    val check = min(64, first.size)
    if (at <= 0 || at + check > fedLen) return FloatArray(0)
    val i0 = at.toInt()
    for (i in 0 until check) if (fed[i0 + i] != first[i]) return FloatArray(0)
    val from = maxOf(0L, at - LEAD_IN, lastEnd - fedStart).toInt()
    return if (from < i0) fed.copyOfRange(from, i0) else FloatArray(0)
  }

  // On the microphone's thread: what is said so far, from a moment before
  // the talk was noticed, out as a WAV file every partialEvery samples.
  private fun keepLive(samples: FloatArray, now: Boolean) {
    if (partialEvery <= 0) return
    if (now) {
      if (!talking) {
        live = recent.copyOf()
        liveNew = 0
      }
      if (live.size < MAX_LIVE) {
        val take = min(samples.size, MAX_LIVE - live.size)
        live = live.copyOf(live.size + take).also { samples.copyInto(it, live.size, 0, take) }
        liveNew += samples.size
      }
      val dir = segmentDir
      if (liveNew >= partialEvery && dir != null) {
        liveNew = 0
        partialCount += 1
        val file = File(dir, "partial-$partialCount.wav")
        try {
          writeWav(file, live, SAMPLE_RATE)
          if (partialCount > 3) File(dir, "partial-${partialCount - 3}.wav").delete()
          emit("onPartial", mapOf("path" to file.absolutePath, "ms" to live.size * 1000.0 / SAMPLE_RATE))
        } catch (_: Exception) {}
      }
    } else if (live.isNotEmpty()) {
      live = FloatArray(0)
      liveNew = 0
    }
    val kept = min(PRE_ROLL, recent.size + samples.size)
    val next = FloatArray(kept)
    val fromSamples = min(samples.size, kept)
    val fromRecent = kept - fromSamples
    recent.copyInto(next, 0, recent.size - fromRecent, recent.size)
    samples.copyInto(next, fromRecent, samples.size - fromSamples, samples.size)
    recent = next
  }

  fun setMuted(on: Boolean) {
    muted = on
    if (on) {
      synchronized(lock) {
        detector?.reset()
        clearFed()
      }
      if (talking) {
        talking = false
        emit("onSpeaking", mapOf("speaking" to false))
      }
      emit("onLevel", mapOf("level" to 0.0, "output" to false))
    }
  }

  fun stop(reason: String) {
    stopSpeaking()
    val thread: Thread?
    synchronized(lock) {
      if (!listening) return
      listening = false
      thread = recordThread
      recordThread = null
    }
    try { record?.stop() } catch (_: Exception) {}
    thread?.join(500)
    synchronized(lock) {
      record?.release()
      record = null
      echo?.release()
      echo = null
      noise?.release()
      noise = null
      detector?.release()
      detector = null
      clearFed()
      talking = false
      closeTrack()
      giveAudioBack()
      segmentDir?.deleteRecursively()
      segmentDir = null
    }
    if (reason.isNotEmpty()) emit("onStopped", mapOf("reason" to reason))
  }

  // MARK: Speaking

  fun loadVoice(dir: String): Int {
    synchronized(lock) {
      voice?.let { return it.sampleRate }
    }
    val threads = max(1, min(4, Runtime.getRuntime().availableProcessors() - 2))
    val made = backend.loadVoice(dir, threads)
    synchronized(lock) { voice = made }
    return made.sampleRate
  }

  fun unloadVoice() {
    stopSpeaking()
    speechExecutor.submit {
      synchronized(lock) {
        voice?.release()
        voice = null
      }
    }.get()
  }

  fun speak(options: Map<String, Any?>, done: (Map<String, Any>?, VoiceFailure?) -> Unit) {
    val mine = generation
    speechExecutor.execute {
      try {
        val made = generate(options, mine)
        if (made == null) {
          done(mapOf("stopped" to true), null)
          return@execute
        }
        val played = synchronized(lock) {
          if (generation != mine || !listening) false else {
            play(made.first, made.second, mine)
            true
          }
        }
        done(mapOf("stopped" to !played, "samples" to made.first.size, "sampleRate" to made.second, "ms" to made.third), null)
      } catch (error: VoiceFailure) {
        done(null, error)
      } catch (error: Exception) {
        done(null, VoiceFailure("ERR_SPEAK", error.message ?: "The voice could not say that"))
      }
    }
  }

  fun synthesizeToFile(options: Map<String, Any?>, done: (Map<String, Any>?, VoiceFailure?) -> Unit) {
    val path = (options["path"] as? String)?.removePrefix("file://")
    if (path.isNullOrEmpty()) {
      done(null, VoiceFailure("ERR_BAD_REQUEST", "No file to write"))
      return
    }
    val mine = generation
    speechExecutor.execute {
      try {
        val made = generate(options, mine)
        if (made == null) {
          done(mapOf("stopped" to true), null)
          return@execute
        }
        writeWav(File(path), made.first, made.second)
        done(mapOf("path" to path, "samples" to made.first.size, "sampleRate" to made.second, "ms" to made.third), null)
      } catch (error: VoiceFailure) {
        done(null, error)
      } catch (error: Exception) {
        done(null, VoiceFailure("ERR_SPEAK", error.message ?: "The voice could not say that"))
      }
    }
  }

  // On the speech thread. null when it was stopped.
  private fun generate(options: Map<String, Any?>, mine: Int): Triple<FloatArray, Int, Double>? {
    val spoken = synchronized(lock) { voice } ?: throw VoiceFailure("ERR_NO_VOICE", "No voice is loaded")
    val text = (options["text"] as? String ?: "").take(2000)
    if (text.isBlank()) return Triple(FloatArray(0), spoken.sampleRate, 0.0)
    val lang = (options["lang"] as? String)?.takeIf { Regex("^[a-z]{2}$").matches(it) } ?: "en"
    val sid = ((options["sid"] as? Number)?.toInt() ?: 0).coerceIn(0, 9)
    val steps = ((options["steps"] as? Number)?.toInt() ?: 5).coerceIn(1, 16)
    val speed = number(options["speed"], 1f, 0.5f, 2f)
    val started = System.nanoTime()
    val samples = spoken.generate(text, lang, sid, speed, steps) { generation != mine } ?: return null
    if (generation != mine) return null
    return Triple(samples, spoken.sampleRate, (System.nanoTime() - started) / 1e6)
  }

  // Under lock: the answer in short pieces for the player thread.
  private fun play(samples: FloatArray, rate: Int, mine: Int) {
    if (samples.isEmpty()) return
    val player = ensureTrack(rate) ?: return
    if (queued == 0) {
      emit("onPlayback", mapOf("playing" to true))
    }
    var at = 0
    val size = max(256, PIECE * rate / 44100)
    while (at < samples.size) {
      val end = min(samples.size, at + size)
      queued += 1
      pieces.put(Piece(samples.copyOfRange(at, end), level(samples, at, end), mine, end == samples.size))
      at = end
    }
    if (playThread == null) {
      playThread = Thread({ playLoop(player) }, "peersky-voice-play").apply { start() }
    }
  }

  private fun ensureTrack(rate: Int): AudioTrack? {
    track?.let { if (trackRate == rate) return it }
    closeTrack()
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
      .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
      .build()
    val format = AudioFormat.Builder()
      .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
      .setSampleRate(rate)
      .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
      .build()
    val size = max(AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT), PIECE * 4 * 2)
    val made = AudioTrack.Builder()
      .setAudioAttributes(attributes)
      .setAudioFormat(format)
      .setBufferSizeInBytes(size)
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
    if (made.state != AudioTrack.STATE_INITIALIZED) {
      made.release()
      return null
    }
    made.play()
    track = made
    trackRate = rate
    return made
  }

  private fun playLoop(player: AudioTrack) {
    while (true) {
      val piece = try { pieces.take() } catch (_: InterruptedException) { return }
      if (piece.samples.isEmpty() && piece.generation < 0) return
      if (piece.generation != generation) continue
      emit("onLevel", mapOf("level" to piece.level, "output" to true))
      player.write(piece.samples, 0, piece.samples.size, AudioTrack.WRITE_BLOCKING)
      synchronized(lock) {
        if (piece.generation == generation) {
          queued = max(0, queued - 1)
          if (queued == 0) {
            emit("onLevel", mapOf("level" to 0.0, "output" to true))
            emit("onPlayback", mapOf("playing" to false))
          }
        }
      }
    }
  }

  private fun closeTrack() {
    val thread = playThread
    playThread = null
    if (thread != null) {
      pieces.clear()
      pieces.put(Piece(FloatArray(0), 0.0, -1, true))
    }
    track?.let {
      try { it.pause(); it.flush(); it.release() } catch (_: Exception) {}
    }
    track = null
    trackRate = 0
  }

  fun stopSpeaking() {
    synchronized(lock) {
      generation += 1
      val was = queued
      queued = 0
      pieces.clear()
      track?.let {
        try { it.pause(); it.flush(); it.play() } catch (_: Exception) {}
      }
      if (was > 0) {
        emit("onLevel", mapOf("level" to 0.0, "output" to true))
        emit("onPlayback", mapOf("playing" to false))
      }
    }
  }

  private fun number(value: Any?, fallback: Float, low: Float, high: Float): Float {
    val n = (value as? Number)?.toFloat() ?: return fallback
    return if (n.isFinite()) n.coerceIn(low, high) else fallback
  }
}
