import ExpoModulesCore
import PDFKit

// AI Chat's voice mode on the phone (app/ai/voice/voice-native.ts): the
// microphone with echo cancellation, Silero voice detection that hands each
// finished stretch of speech to speech to text as a WAV file (and what is
// said so far, every so often, while someone talks), and spoken
// answers with sherpa-onnx (Supertonic voices). Nothing here touches the
// network. The microphone runs only between start and stop, and stops when
// the app leaves the screen.
public class PeerSkyVoiceModule: Module {
  private lazy var voice: VoiceEngine = {
    let engine = VoiceEngine()
    engine.emit = { [weak self] name, body in
      self?.sendEvent(name, body)
    }
    return engine
  }()

  public func definition() -> ModuleDefinition {
    Name("PeerSkyVoice")

    Events("onLevel", "onSpeaking", "onSegment", "onPartial", "onPlayback", "onStopped")

    // What this build has: spoken answers and voice detection need the
    // sherpa-onnx frameworks, and voice detection its model, which ships in
    // the app.
    Function("info") { () -> [String: Any] in
      return [
        "speech": VoiceEngine.hasSpeech,
        "vad": VoiceEngine.hasSpeech && VoiceEngine.vadModelPath() != nil,
        "simulator": VoiceEngine.isSimulator
      ]
    }

    AsyncFunction("start") { (options: [String: Any]) in
      do {
        try self.voice.start(options)
      } catch let error as VoiceError {
        // With its code, so the page says the right thing.
        throw VoiceException(error.code, error.message)
      }
    }

    Function("setMuted") { (muted: Bool) in
      self.voice.setMuted(muted)
    }

    AsyncFunction("stop") {
      self.voice.stop(reason: "")
    }

    AsyncFunction("loadVoice") { (dir: String, promise: Promise) in
      self.voice.loadVoice(dir: dir) { result in
        switch result {
        case .success(let rate): promise.resolve(["sampleRate": rate])
        case .failure(let error): promise.reject(error.code, error.message)
        }
      }
    }

    AsyncFunction("unloadVoice") {
      self.voice.unloadVoice()
    }

    AsyncFunction("speak") { (options: [String: Any], promise: Promise) in
      self.voice.speak(options) { result in
        switch result {
        case .success(let body): promise.resolve(body)
        case .failure(let error): promise.reject(error.code, error.message)
        }
      }
    }

    Function("stopSpeaking") {
      self.voice.stopSpeaking()
    }

    AsyncFunction("synthesizeToFile") { (options: [String: Any], promise: Promise) in
      self.voice.synthesizeToFile(options) { result in
        switch result {
        case .success(let body): promise.resolve(body)
        case .failure(let error): promise.reject(error.code, error.message)
        }
      }
    }

    // The text of a PDF on the phone, page by page, up to maxChars.
    AsyncFunction("pdfText") { (uri: String, maxChars: Int) -> [String: Any] in
      let url = uri.hasPrefix("file://") ? URL(string: uri) : URL(fileURLWithPath: uri)
      guard let url, let document = PDFDocument(url: url) else {
        throw VoiceException("ERR_PDF", "That PDF could not be opened")
      }
      if document.isLocked {
        throw VoiceException("ERR_PDF_LOCKED", "That PDF is locked with a password")
      }
      let limit = max(1, min(maxChars, 4_000_000))
      var text = ""
      var pages = 0
      for index in 0..<min(document.pageCount, 2000) {
        guard let page = document.page(at: index) else { continue }
        pages += 1
        if let words = page.string, !words.isEmpty {
          if !text.isEmpty { text += "\n\n" }
          text += words
        }
        if text.count >= limit { break }
      }
      return ["text": String(text.prefix(limit)), "pages": pages, "pageCount": document.pageCount]
    }

    OnAppEntersBackground {
      self.voice.stop(reason: "background")
    }

    OnDestroy {
      self.voice.stop(reason: "")
      self.voice.unloadVoice()
    }
  }
}

final class VoiceException: GenericException<(String, String)> {
  init (_ code: String, _ message: String) {
    super.init((code, message))
  }

  override var code: String { param.0 }
  override var reason: String { param.1 }
}
