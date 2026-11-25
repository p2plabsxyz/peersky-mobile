import AVFoundation
import Foundation
#if canImport(SherpaOnnxC)
import SherpaOnnxC
#endif

struct VoiceError: Error {
  let code: String
  let message: String
}

// The audio side of voice mode. One AVAudioEngine both listens and speaks,
// with Apple's voice processing on, so the answer it plays is taken out of
// what the microphone hears and the person can talk over it.
//
// Listening: the microphone at 16 kHz mono goes to Silero voice detection
// in windows of 512 samples. How loud it is goes to the page a few times a
// second (onLevel), whether someone is talking when that changes
// (onSpeaking), and each finished stretch of speech as a WAV file for speech
// to text (onSegment), from half a second before voice detection noticed
// it, as quiet words and whispers are noticed late. While someone talks,
// what they said so far goes out every so often too (onPartial), so the
// words show as they are said. Muted, nothing is kept or measured.
//
// Speaking: one sentence at a time is made with sherpa-onnx and played in
// short pieces, so how loud the answer is follows it as it plays (onLevel
// with output: true). onPlayback says when sound starts and when the last
// piece has played.
final class VoiceEngine {
  static var hasSpeech: Bool {
    #if canImport(SherpaOnnxC)
    return true
    #else
    return false
    #endif
  }

  static var isSimulator: Bool {
    #if targetEnvironment(simulator)
    return true
    #else
    return false
    #endif
  }

  /// Silero voice detection, which ships inside the app: the pod's resource
  /// bundle (PeerSkyVoice.bundle, in the app's own folder on a phone and on
  /// the simulator alike), or the file itself where a build put it loose.
  /// Never downloaded. nil only in a build that left it out.
  static func vadModelPath () -> String? {
    let homes = [Bundle.main, Bundle(for: VoiceEngine.self)]
    for home in homes {
      if let inner = home.url(forResource: "PeerSkyVoice", withExtension: "bundle").flatMap({ Bundle(url: $0) }),
         let path = inner.path(forResource: "silero_vad", ofType: "onnx") {
        return path
      }
      if let path = home.path(forResource: "silero_vad", ofType: "onnx") { return path }
    }
    return nil
  }

  static let sampleRate: Double = 16000
  static let window = 512
  // About 50 ms of the answer per piece played, at Supertonic's 44.1 kHz.
  static let piece = 2048
  // What came just before voice detection noticed the talk, kept so the
  // first word of what is said so far is not cut.
  static let preRoll = 8000
  // What is said so far, at most: as long as one stretch of speech.
  static let maxLive = 16000 * 60
  // How much of what came before a stretch goes with it to speech to text.
  // Silero notices quiet words and whispers late: without it Whisper wrote
  // "is the weather like in Paris today" for "What is the weather like in
  // Paris today", said quietly in a room.
  static let leadIn = 8000

  var emit: ((String, [String: Any]) -> Void)?

  private let queue = DispatchQueue(label: "xyz.p2plabs.peersky.voice")
  private let speechQueue = DispatchQueue(label: "xyz.p2plabs.peersky.voice.speech")
  private var audio: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var converter: AVAudioConverter?
  private var listening = false
  private var muted = false
  private var talking = false
  private var pending: [Float] = []
  private var levelAt: TimeInterval = 0
  private var segmentDir: URL?
  private var segmentCount = 0
  // What is said so far while someone talks, and how often it goes out as
  // a file (in samples, 0 for never). Only the newest few files are kept.
  private var recent: [Float] = []
  // What voice detection was given, the newest of it, where fed[0] is as it
  // counts samples, how much to keep, and where the last stretch ended.
  private var fed: [Float] = []
  private var fedStart = 0
  private var keepFed = 0
  private var lastEnd = 0
  private var live: [Float] = []
  private var liveNew = 0
  private var partialEvery = 0
  private var partialCount = 0
  private var savedSession: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  private var observers: [NSObjectProtocol] = []
  private var restarts: [TimeInterval] = []
  // Pieces of the answer still to play, and which answer they belong to:
  // a stop moves the generation on, and what was in line is let go.
  private var queued = 0
  private var generation = 0
  #if canImport(SherpaOnnxC)
  private var vad: OpaquePointer?
  private var tts: OpaquePointer?
  private var ttsRate: Int32 = 0
  #endif
  #if targetEnvironment(simulator)
  private var testTimer: DispatchSourceTimer?
  private var testSamples: [Float] = []
  private var testOnly = false
  #endif

  // MARK: Listening

  func start (_ options: [String: Any]) throws {
    try queue.sync {
      if listening { return }
      #if canImport(SherpaOnnxC)
      try openVad(options)
      #else
      throw VoiceError(code: "ERR_NO_SPEECH", message: "Voice detection is not in this build")
      #endif
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("peersky-voice", isDirectory: true)
      try? FileManager.default.removeItem(at: dir)
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      segmentDir = dir
      pending = []
      talking = false
      muted = false
      recent = []
      clearFed()
      // A stretch as long as voice detection lets one be, its silence, and
      // what goes before it.
      let longest = Self.number(options["maxSpeech"], 30, 2, 60) + Self.number(options["minSilence"], 0.7, 0.1, 3)
      keepFed = Int(Double(longest) * Self.sampleRate) + Self.leadIn + Int(Self.sampleRate)
      live = []
      liveNew = 0
      partialCount = 0
      // partialMs: how often what is said so far goes out, 0 for never.
      let every = (options["partialMs"] as? NSNumber)?.doubleValue ?? 0
      partialEvery = every > 0 ? Int(Self.sampleRate * max(0.3, min(5, every / 1000))) : 0
      do {
        try startAudio()
      } catch {
        closeVad()
        throw error
      }
      listening = true
      #if targetEnvironment(simulator)
      startTestFeed()
      #endif
    }
  }

  private func startAudio () throws {
    let session = AVAudioSession.sharedInstance()
    savedSession = (session.category, session.mode, session.categoryOptions)
    var options: AVAudioSession.CategoryOptions = [.defaultToSpeaker]
    #if compiler(>=6.2)
    options.insert(.allowBluetoothHFP)
    #else
    options.insert(.allowBluetooth)
    #endif
    try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
    try session.setActive(true)

    let engine = AVAudioEngine()
    let input = engine.inputNode
    // Echo cancellation: the answer played is taken out of what is heard.
    do {
      try input.setVoiceProcessingEnabled(true)
    } catch {
      NSLog("[PeerSkyVoice] voice processing is off: \(error.localizedDescription)")
    }
    if !tapInput(engine) {
      #if !targetEnvironment(simulator)
      throw VoiceError(code: "ERR_NO_MIC", message: "No microphone")
      #endif
    }
    let node = AVAudioPlayerNode()
    engine.attach(node)
    let playFormat = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
    engine.connect(node, to: engine.mainMixerNode, format: playFormat)
    engine.prepare()
    try engine.start()
    node.play()
    audio = engine
    player = node

    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: nil) { [weak self] note in
      guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
      self?.stop(reason: "interrupted")
    })
    // Voice processing, headphones in or out: the engine stops, and starts
    // again with the microphone as it is now. One that keeps changing gives up.
    observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
      self?.queue.async { self?.restartAudio() }
    })
  }

  // The microphone's tap, at whatever rate it runs now. false without one.
  @discardableResult
  private func tapInput (_ engine: AVAudioEngine) -> Bool {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Self.sampleRate, channels: 1, interleaved: false)!
    guard format.sampleRate > 0 && format.channelCount > 0 else { return false }
    converter = AVAudioConverter(from: format, to: target)
    input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, _ in
      self?.heard(buffer, target: target)
    }
    return true
  }

  // On the queue.
  private func restartAudio () {
    guard listening, let audio else { return }
    let now = Date().timeIntervalSince1970
    restarts = restarts.filter { now - $0 < 10 } + [now]
    if restarts.count > 6 {
      DispatchQueue.global().async { [weak self] in self?.stop(reason: "route") }
      return
    }
    audio.inputNode.removeTap(onBus: 0)
    tapInput(audio)
    audio.prepare()
    do {
      try audio.start()
      player?.play()
    } catch {
      NSLog("[PeerSkyVoice] the engine did not start again: \(error.localizedDescription)")
      DispatchQueue.global().async { [weak self] in self?.stop(reason: "route") }
    }
  }

  // A buffer from the microphone, as 16 kHz mono, on to voice detection.
  private func heard (_ buffer: AVAudioPCMBuffer, target: AVAudioFormat) {
    guard let converter else { return }
    let ratio = target.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 32)
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
    var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if given {
        status.pointee = .noDataNow
        return nil
      }
      given = true
      status.pointee = .haveData
      return buffer
    }
    if error != nil || out.frameLength == 0 { return }
    guard let data = out.floatChannelData?[0] else { return }
    let samples = Array(UnsafeBufferPointer(start: data, count: Int(out.frameLength)))
    queue.async { [weak self] in
      guard let self else { return }
      #if targetEnvironment(simulator)
      // A test is feeding speech from a file: the Mac's microphone is left out.
      if self.testOnly { return }
      #endif
      self.accept(samples)
    }
  }

  // On the queue.
  private func accept (_ samples: [Float]) {
    guard listening, !muted else { return }
    let now = Date().timeIntervalSince1970
    if now - levelAt >= 0.06 {
      levelAt = now
      emit?("onLevel", ["level": Self.level(samples), "output": false])
    }
    #if canImport(SherpaOnnxC)
    guard let vad else { return }
    pending.append(contentsOf: samples)
    var at = 0
    while at + Self.window <= pending.count {
      pending[at..<(at + Self.window)].withUnsafeBufferPointer { window in
        SherpaOnnxVoiceActivityDetectorAcceptWaveform(vad, window.baseAddress, Int32(Self.window))
      }
      at += Self.window
    }
    if at > 0 {
      remember(pending[0..<at])
      pending.removeFirst(at)
    }
    let nowTalking = SherpaOnnxVoiceActivityDetectorDetected(vad) != 0
    keepLive(samples, talking: nowTalking)
    if nowTalking != talking {
      talking = nowTalking
      emit?("onSpeaking", ["speaking": nowTalking])
    }
    drainSegments()
    #endif
  }

  // On the queue: what is said so far, from a moment before the talk was
  // noticed, out as a WAV file every partialEvery samples (onPartial).
  private func keepLive (_ samples: [Float], talking now: Bool) {
    guard partialEvery > 0 else { return }
    if now {
      if !talking {
        live = recent
        liveNew = 0
      }
      if live.count < Self.maxLive {
        live.append(contentsOf: samples.prefix(Self.maxLive - live.count))
        liveNew += samples.count
      }
      if liveNew >= partialEvery, let dir = segmentDir {
        liveNew = 0
        partialCount += 1
        let url = dir.appendingPathComponent("partial-\(partialCount).wav")
        let wrote = live.withUnsafeBufferPointer { Self.writeWav(url, samples: $0, rate: Int(Self.sampleRate)) }
        if partialCount > 3 { try? FileManager.default.removeItem(at: dir.appendingPathComponent("partial-\(partialCount - 3).wav")) }
        if wrote { emit?("onPartial", ["path": url.path, "ms": Double(live.count) * 1000 / Self.sampleRate]) }
      }
    } else if !live.isEmpty {
      live = []
      liveNew = 0
    }
    recent.append(contentsOf: samples)
    if recent.count > Self.preRoll { recent.removeFirst(recent.count - Self.preRoll) }
  }

  #if canImport(SherpaOnnxC)
  private func openVad (_ options: [String: Any]) throws {
    closeVad()
    guard let model = Self.vadModelPath() else {
      throw VoiceError(code: "ERR_NO_VAD", message: "Voice detection is missing from this build")
    }
    var config = SherpaOnnxVadModelConfig()
    let modelPath = strdup(model)
    let provider = strdup("cpu")
    defer {
      free(modelPath)
      free(provider)
    }
    config.silero_vad.model = UnsafePointer(modelPath)
    config.silero_vad.threshold = Self.number(options["threshold"], 0.5, 0.1, 0.95)
    config.silero_vad.min_silence_duration = Self.number(options["minSilence"], 0.7, 0.1, 3)
    config.silero_vad.min_speech_duration = Self.number(options["minSpeech"], 0.25, 0.05, 2)
    config.silero_vad.max_speech_duration = Self.number(options["maxSpeech"], 30, 2, 60)
    config.silero_vad.window_size = Int32(Self.window)
    config.sample_rate = Int32(Self.sampleRate)
    config.num_threads = 1
    config.provider = UnsafePointer(provider)
    config.debug = 0
    guard let made = SherpaOnnxCreateVoiceActivityDetector(&config, 60) else {
      throw VoiceError(code: "ERR_NO_VAD", message: "Voice detection did not start")
    }
    vad = made
  }

  private func drainSegments () {
    guard let vad else { return }
    while SherpaOnnxVoiceActivityDetectorEmpty(vad) == 0 {
      if let segment = SherpaOnnxVoiceActivityDetectorFront(vad) {
        let count = Int(segment.pointee.n)
        if count > 0, let samples = segment.pointee.samples, let dir = segmentDir {
          segmentCount += 1
          let url = dir.appendingPathComponent("heard-\(segmentCount).wav")
          let start = Int(segment.pointee.start)
          var heard = Array(heardBefore(start, first: UnsafeBufferPointer(start: samples, count: count)))
          heard.append(contentsOf: UnsafeBufferPointer(start: samples, count: count))
          lastEnd = start + count
          if heard.withUnsafeBufferPointer({ Self.writeWav(url, samples: $0, rate: Int(Self.sampleRate)) }) {
            emit?("onSegment", [
              "path": url.path,
              "samples": count,
              "start": Double(segment.pointee.start),
              "ms": Double(count) * 1000 / Self.sampleRate
            ])
          }
        }
        SherpaOnnxDestroySpeechSegment(segment)
      }
      SherpaOnnxVoiceActivityDetectorPop(vad)
    }
  }
  #endif

  // On the queue: what voice detection was given, kept for leadIn.
  private func remember (_ samples: ArraySlice<Float>) {
    fed.append(contentsOf: samples)
    if fed.count > keepFed + Int(Self.sampleRate) {
      let drop = fed.count - keepFed
      fed.removeFirst(drop)
      fedStart += drop
    }
  }

  private func clearFed () {
    fed = []
    fedStart = 0
    lastEnd = 0
  }

  // On the queue: up to leadIn samples from just before a stretch that
  // starts at start, as voice detection counts, never from the stretch
  // before it. None unless what was kept lines up with the stretch's own
  // first samples.
  private func heardBefore (_ start: Int, first: UnsafeBufferPointer<Float>) -> ArraySlice<Float> {
    let at = start - fedStart
    let check = min(64, first.count)
    guard at > 0, at + check <= fed.count else { return [] }
    for i in 0..<check where fed[at + i] != first[i] { return [] }
    let from = max(0, at - Self.leadIn, lastEnd - fedStart)
    return from < at ? fed[from..<at] : []
  }

  private func closeVad () {
    #if canImport(SherpaOnnxC)
    if let vad { SherpaOnnxDestroyVoiceActivityDetector(vad) }
    vad = nil
    #endif
  }

  func setMuted (_ on: Bool) {
    queue.async { [weak self] in
      guard let self else { return }
      self.muted = on
      if on {
        self.pending = []
        self.recent = []
        self.clearFed()
        self.live = []
        self.liveNew = 0
        #if canImport(SherpaOnnxC)
        if let vad = self.vad { SherpaOnnxVoiceActivityDetectorReset(vad) }
        #endif
        if self.talking {
          self.talking = false
          self.emit?("onSpeaking", ["speaking": false])
        }
        self.emit?("onLevel", ["level": 0, "output": false])
      }
    }
  }

  /// Stops listening and speaking, and lets the microphone go. reason, when
  /// it is not the page's own stop, goes out as onStopped.
  func stop (reason: String) {
    stopSpeaking()
    queue.sync {
      guard listening else { return }
      listening = false
      #if targetEnvironment(simulator)
      testTimer?.cancel()
      testTimer = nil
      testSamples = []
      #endif
      for observer in observers { NotificationCenter.default.removeObserver(observer) }
      observers = []
      if let audio {
        audio.inputNode.removeTap(onBus: 0)
        audio.stop()
        try? audio.inputNode.setVoiceProcessingEnabled(false)
      }
      audio = nil
      player = nil
      converter = nil
      closeVad()
      pending = []
      recent = []
      clearFed()
      live = []
      liveNew = 0
      talking = false
      let session = AVAudioSession.sharedInstance()
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      if let saved = savedSession {
        try? session.setCategory(saved.0, mode: saved.1, options: saved.2)
      }
      savedSession = nil
      if let dir = segmentDir { try? FileManager.default.removeItem(at: dir) }
      segmentDir = nil
      if !reason.isEmpty { emit?("onStopped", ["reason": reason]) }
    }
  }

  // MARK: Speaking

  func loadVoice (dir: String, done: @escaping (Result<Int, VoiceError>) -> Void) {
    speechQueue.async { [weak self] in
      guard let self else { return }
      #if canImport(SherpaOnnxC)
      if let tts = self.tts {
        done(.success(Int(SherpaOnnxOfflineTtsSampleRate(tts))))
        return
      }
      let base = URL(fileURLWithPath: dir.hasPrefix("file://") ? (URL(string: dir)?.path ?? dir) : dir)
      let names = ["duration_predictor.int8.onnx", "text_encoder.int8.onnx", "vector_estimator.int8.onnx", "vocoder.int8.onnx", "tts.json", "unicode_indexer.bin", "voice.bin"]
      let paths = names.map { base.appendingPathComponent($0).path }
      for path in paths where !FileManager.default.fileExists(atPath: path) {
        done(.failure(VoiceError(code: "ERR_NO_VOICE", message: "The voice is not on this phone")))
        return
      }
      let owned = paths.map { strdup($0) } + [strdup("cpu")]
      defer { owned.forEach { free($0) } }
      var config = SherpaOnnxOfflineTtsConfig()
      config.model.supertonic.duration_predictor = UnsafePointer(owned[0])
      config.model.supertonic.text_encoder = UnsafePointer(owned[1])
      config.model.supertonic.vector_estimator = UnsafePointer(owned[2])
      config.model.supertonic.vocoder = UnsafePointer(owned[3])
      config.model.supertonic.tts_json = UnsafePointer(owned[4])
      config.model.supertonic.unicode_indexer = UnsafePointer(owned[5])
      config.model.supertonic.voice_style = UnsafePointer(owned[6])
      config.model.num_threads = Int32(max(1, min(4, ProcessInfo.processInfo.activeProcessorCount - 2)))
      config.model.provider = UnsafePointer(owned[7])
      config.model.debug = 0
      config.max_num_sentences = 1
      config.silence_scale = 0.2
      guard let made = SherpaOnnxCreateOfflineTts(&config) else {
        done(.failure(VoiceError(code: "ERR_VOICE_LOAD", message: "The voice did not load")))
        return
      }
      self.tts = made
      self.ttsRate = SherpaOnnxOfflineTtsSampleRate(made)
      done(.success(Int(self.ttsRate)))
      #else
      done(.failure(VoiceError(code: "ERR_NO_SPEECH", message: "Spoken answers are not in this build")))
      #endif
    }
  }

  func unloadVoice () {
    stopSpeaking()
    speechQueue.sync {
      #if canImport(SherpaOnnxC)
      if let tts { SherpaOnnxDestroyOfflineTts(tts) }
      tts = nil
      #endif
    }
  }

  /// Makes one sentence into speech and plays it after what is in line.
  /// Resolves once it is made, before it has played.
  func speak (_ options: [String: Any], done: @escaping (Result<[String: Any], VoiceError>) -> Void) {
    let mine = queue.sync { generation }
    speechQueue.async { [weak self] in
      guard let self else { return }
      let made = self.generate(options, generation: mine)
      switch made {
      case .failure(let error):
        done(.failure(error))
      case .success(let audio):
        guard let audio else {
          done(.success(["stopped": true]))
          return
        }
        let played = self.queue.sync { () -> Bool in
          guard self.generation == mine, self.listening, self.player != nil else { return false }
          self.play(audio.samples, rate: audio.rate, generation: mine)
          return true
        }
        done(.success(["stopped": !played, "samples": audio.samples.count, "sampleRate": audio.rate, "ms": audio.ms]))
      }
    }
  }

  func synthesizeToFile (_ options: [String: Any], done: @escaping (Result<[String: Any], VoiceError>) -> Void) {
    guard let path = options["path"] as? String, !path.isEmpty else {
      done(.failure(VoiceError(code: "ERR_BAD_REQUEST", message: "No file to write")))
      return
    }
    let mine = queue.sync { generation }
    speechQueue.async { [weak self] in
      guard let self else { return }
      switch self.generate(options, generation: mine) {
      case .failure(let error):
        done(.failure(error))
      case .success(let audio):
        guard let audio else {
          done(.success(["stopped": true]))
          return
        }
        let url = URL(fileURLWithPath: path.hasPrefix("file://") ? (URL(string: path)?.path ?? path) : path)
        let wrote = audio.samples.withUnsafeBufferPointer { Self.writeWav(url, samples: $0, rate: audio.rate) }
        if wrote {
          done(.success(["path": url.path, "samples": audio.samples.count, "sampleRate": audio.rate, "ms": audio.ms]))
        } else {
          done(.failure(VoiceError(code: "ERR_WRITE", message: "The file could not be written")))
        }
      }
    }
  }

  private final class StopFlag {
    let check: () -> Bool
    init (_ check: @escaping () -> Bool) { self.check = check }
  }

  // On speechQueue. nil when it was stopped.
  private func generate (_ options: [String: Any], generation mine: Int) -> Result<(samples: [Float], rate: Int, ms: Double)?, VoiceError> {
    #if canImport(SherpaOnnxC)
    guard let tts else { return .failure(VoiceError(code: "ERR_NO_VOICE", message: "No voice is loaded")) }
    let text = String((options["text"] as? String ?? "").prefix(2000))
    if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .success(([], Int(ttsRate), 0)) }
    let lang = (options["lang"] as? String).flatMap { $0.range(of: "^[a-z]{2}$", options: .regularExpression) != nil ? $0 : nil } ?? "en"
    let started = Date()
    var config = SherpaOnnxGenerationConfig()
    config.sid = Int32(max(0, min(9, (options["sid"] as? NSNumber)?.intValue ?? 0)))
    config.speed = Self.number(options["speed"], 1, 0.5, 2)
    config.num_steps = Int32(max(1, min(16, (options["steps"] as? NSNumber)?.intValue ?? 5)))
    config.silence_scale = 0.2
    let extra = strdup("{\"lang\":\"\(lang)\"}")
    defer { free(extra) }
    config.extra = UnsafePointer(extra)
    let flag = StopFlag { [weak self] in
      guard let self else { return true }
      return self.queue.sync { self.generation != mine }
    }
    let arg = Unmanaged.passRetained(flag).toOpaque()
    defer { Unmanaged<StopFlag>.fromOpaque(arg).release() }
    let callback: SherpaOnnxGeneratedAudioProgressCallbackWithArg = { _, _, _, arg in
      guard let arg else { return 1 }
      return Unmanaged<StopFlag>.fromOpaque(arg).takeUnretainedValue().check() ? 0 : 1
    }
    guard let audio = text.withCString({ SherpaOnnxOfflineTtsGenerateWithConfig(tts, $0, &config, callback, arg) }) else {
      return .failure(VoiceError(code: "ERR_SPEAK", message: "The voice could not say that"))
    }
    defer { SherpaOnnxDestroyOfflineTtsGeneratedAudio(audio) }
    if flag.check() { return .success(nil) }
    let count = Int(audio.pointee.n)
    let samples = count > 0 && audio.pointee.samples != nil ? Array(UnsafeBufferPointer(start: audio.pointee.samples, count: count)) : []
    return .success((samples, Int(audio.pointee.sample_rate), Date().timeIntervalSince(started) * 1000))
    #else
    return .failure(VoiceError(code: "ERR_NO_SPEECH", message: "Spoken answers are not in this build"))
    #endif
  }

  // On the queue: the answer in short pieces, each with how loud it is
  // sent as the one before it ends.
  private func play (_ samples: [Float], rate: Int, generation mine: Int) {
    guard let player, !samples.isEmpty else { return }
    guard let format = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: 1) else { return }
    var pieces: [(AVAudioPCMBuffer, Double)] = []
    var at = 0
    let size = max(256, Int(Double(Self.piece) * Double(rate) / 44100))
    while at < samples.count {
      let n = min(size, samples.count - at)
      guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)) else { return }
      buffer.frameLength = AVAudioFrameCount(n)
      let slice = Array(samples[at..<(at + n)])
      slice.withUnsafeBufferPointer { src in
        buffer.floatChannelData![0].update(from: src.baseAddress!, count: n)
      }
      pieces.append((buffer, Self.level(slice)))
      at += n
    }
    // The mixer takes the voice's rate; a voice at another rate than the
    // first is played through a converter the mixer adds.
    if queued == 0 {
      emit?("onPlayback", ["playing": true])
      emit?("onLevel", ["level": pieces[0].1, "output": true])
    }
    for (index, piece) in pieces.enumerated() {
      queued += 1
      let next = index + 1 < pieces.count ? pieces[index + 1].1 : nil
      player.scheduleBuffer(piece.0, completionCallbackType: .dataPlayedBack) { [weak self] _ in
        self?.queue.async {
          guard let self, self.generation == mine else { return }
          self.queued -= 1
          if let next { self.emit?("onLevel", ["level": next, "output": true]) }
          if self.queued <= 0 {
            self.queued = 0
            self.emit?("onLevel", ["level": 0, "output": true])
            self.emit?("onPlayback", ["playing": false])
          }
        }
      }
    }
  }

  /// Stops what is being said and what waits to be said, at once.
  func stopSpeaking () {
    queue.sync {
      generation += 1
      let was = queued
      queued = 0
      if let player {
        player.stop()
        player.play()
      }
      if was > 0 {
        emit?("onLevel", ["level": 0, "output": true])
        emit?("onPlayback", ["playing": false])
      }
    }
  }

  // MARK: Tests on the simulator

  #if targetEnvironment(simulator)
  // The simulator's microphone is the Mac's. A test puts a WAV file named
  // voice-test-input.wav in the app's Documents folder, and it is heard as
  // if spoken, in real time, then deleted. With voice-test-mode there too,
  // the Mac's microphone is left out and silence goes between test files.
  private func startTestFeed () {
    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    testOnly = FileManager.default.fileExists(atPath: docs.appendingPathComponent("voice-test-mode").path)
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + 0.1, repeating: 0.1)
    timer.setEventHandler { [weak self] in
      guard let self, self.listening else { return }
      let file = docs.appendingPathComponent("voice-test-input.wav")
      if self.testSamples.isEmpty, FileManager.default.fileExists(atPath: file.path) {
        self.testSamples = Self.readWav16k(file)
        try? FileManager.default.removeItem(at: file)
        NSLog("[PeerSkyVoice] test input: \(self.testSamples.count) samples")
      }
      let step = Int(Self.sampleRate / 10)
      if !self.testSamples.isEmpty {
        let n = min(step, self.testSamples.count)
        let chunk = Array(self.testSamples[0..<n])
        self.testSamples.removeFirst(n)
        self.accept(chunk)
      } else if self.testOnly {
        self.accept([Float](repeating: 0, count: step))
      }
    }
    timer.resume()
    testTimer = timer
  }

  private static func readWav16k (_ url: URL) -> [Float] {
    guard let file = try? AVAudioFile(forReading: url) else { return [] }
    let from = file.processingFormat
    let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!
    guard let input = AVAudioPCMBuffer(pcmFormat: from, frameCapacity: AVAudioFrameCount(file.length)),
          (try? file.read(into: input)) != nil,
          let converter = AVAudioConverter(from: from, to: target) else { return [] }
    let capacity = AVAudioFrameCount(Double(input.frameLength) * sampleRate / from.sampleRate + 64)
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return [] }
    var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if given {
        status.pointee = .endOfStream
        return nil
      }
      given = true
      status.pointee = .haveData
      return input
    }
    guard error == nil, let data = out.floatChannelData?[0] else { return [] }
    return Array(UnsafeBufferPointer(start: data, count: Int(out.frameLength)))
  }
  #endif

  // MARK: Helpers

  /// How loud samples are, 0 to 1, as a person hears it: -50 dB is
  /// silence, -10 dB is loud (as AI Chat on the desktop measures it).
  static func level (_ samples: [Float]) -> Double {
    if samples.isEmpty { return 0 }
    var sum: Float = 0
    for s in samples { sum += s * s }
    let rms = sqrt(sum / Float(samples.count))
    let db = 20 * log10(Double(max(rms, 1e-9)))
    return max(0, min(1, (db + 50) / 40))
  }

  static func number (_ value: Any?, _ fallback: Float, _ low: Float, _ high: Float) -> Float {
    guard let n = (value as? NSNumber)?.floatValue, n.isFinite else { return fallback }
    return max(low, min(high, n))
  }

  /// 16-bit mono WAV.
  static func writeWav (_ url: URL, samples: UnsafeBufferPointer<Float>, rate: Int) -> Bool {
    var data = Data(capacity: 44 + samples.count * 2)
    func u32 (_ v: UInt32) { var x = v.littleEndian; data.append(Data(bytes: &x, count: 4)) }
    func u16 (_ v: UInt16) { var x = v.littleEndian; data.append(Data(bytes: &x, count: 2)) }
    data.append(contentsOf: Array("RIFF".utf8))
    u32(UInt32(36 + samples.count * 2))
    data.append(contentsOf: Array("WAVEfmt ".utf8))
    u32(16)
    u16(1)
    u16(1)
    u32(UInt32(rate))
    u32(UInt32(rate * 2))
    u16(2)
    u16(16)
    data.append(contentsOf: Array("data".utf8))
    u32(UInt32(samples.count * 2))
    var pcm = [Int16](repeating: 0, count: samples.count)
    for i in 0..<samples.count {
      let v = max(-1, min(1, samples[i]))
      pcm[i] = Int16(v < 0 ? v * 32768 : v * 32767)
    }
    pcm.withUnsafeBufferPointer { data.append(Data(buffer: $0)) }
    do {
      try data.write(to: url, options: .atomic)
      return true
    } catch {
      return false
    }
  }
}
