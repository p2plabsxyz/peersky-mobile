package xyz.p2plabs.peersky.voice

import android.annotation.SuppressLint
import android.graphics.pdf.PdfRenderer
import android.graphics.pdf.PdfRendererPreV
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.ext.SdkExtensions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

// AI Chat's voice mode on the phone (app/ai/voice/voice-native.ts), as the
// iOS module does it (ios/PeerSkyVoiceModule.swift). Nothing here touches
// the network. The microphone runs only between start and stop, and stops
// when the app leaves the screen.
class PeerSkyVoiceModule : Module() {
  private var engine: VoiceEngine? = null

  private fun voice(): VoiceEngine {
    engine?.let { return it }
    val context = appContext.reactContext ?: throw CodedException("ERR_NO_CONTEXT", "The app is not ready", null)
    return VoiceEngine(context.applicationContext) { name, body -> sendEvent(name, body) }.also { engine = it }
  }

  private fun failure(error: VoiceFailure) = CodedException(error.code, error.message, null)

  override fun definition() = ModuleDefinition {
    Name("PeerSkyVoice")

    Events("onLevel", "onSpeaking", "onSegment", "onPartial", "onPlayback", "onStopped")

    Function("info") {
      val vad = try { voice().hasVad } catch (_: Exception) { false }
      mapOf("speech" to BuildConfig.HAS_SHERPA, "vad" to vad, "simulator" to false)
    }

    AsyncFunction("start") { options: Map<String, Any?> ->
      try {
        voice().start(options)
      } catch (error: VoiceFailure) {
        throw failure(error)
      }
    }

    Function("setMuted") { muted: Boolean ->
      engine?.setMuted(muted)
    }

    AsyncFunction("stop") {
      engine?.stop("")
    }

    AsyncFunction("loadVoice") { dir: String ->
      try {
        mapOf("sampleRate" to voice().loadVoice(dir.removePrefix("file://")))
      } catch (error: VoiceFailure) {
        throw failure(error)
      } catch (error: Exception) {
        throw CodedException("ERR_VOICE_LOAD", error.message ?: "The voice did not load", null)
      }
    }

    AsyncFunction("unloadVoice") {
      engine?.unloadVoice()
    }

    AsyncFunction("speak") { options: Map<String, Any?>, promise: Promise ->
      voice().speak(options) { body, error ->
        if (error != null) promise.reject(error.code, error.message, null) else promise.resolve(body)
      }
    }

    Function("stopSpeaking") {
      engine?.stopSpeaking()
    }

    AsyncFunction("synthesizeToFile") { options: Map<String, Any?>, promise: Promise ->
      voice().synthesizeToFile(options) { body, error ->
        if (error != null) promise.reject(error.code, error.message, null) else promise.resolve(body)
      }
    }

    AsyncFunction("pdfText") { uri: String, maxChars: Int ->
      pdfText(uri, maxChars)
    }

    OnActivityEntersBackground {
      engine?.stop("background")
    }

    OnDestroy {
      engine?.stop("")
      engine?.unloadVoice()
    }
  }

  // The text of a PDF, page by page, with Android's own PDF reader: on
  // Android 15 and later, and on Android 12 to 14 once the system's PDF
  // module has text (S extension 13).
  @SuppressLint("NewApi")
  private fun pdfText(uri: String, maxChars: Int): Map<String, Any> {
    val limit = maxChars.coerceIn(1, 4_000_000)
    val file = if (uri.startsWith("file://")) File(Uri.parse(uri).path ?: "") else File(uri)
    if (!file.isFile) throw CodedException("ERR_PDF", "That PDF could not be opened", null)
    val modern = Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM
    val backported = !modern && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
      SdkExtensions.getExtensionVersion(Build.VERSION_CODES.S) >= 13
    if (!modern && !backported) throw CodedException("ERR_PDF_UNSUPPORTED", "This phone cannot read the text of PDFs", null)
    val text = StringBuilder()
    var pages = 0
    var count = 0
    try {
      ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
        if (modern) {
          PdfRenderer(fd).use { pdf ->
            count = pdf.pageCount
            for (index in 0 until minOf(count, 2000)) {
              pdf.openPage(index).use { page ->
                pages += 1
                val words = page.textContents.joinToString("\n") { it.text }
                if (words.isNotBlank()) {
                  if (text.isNotEmpty()) text.append("\n\n")
                  text.append(words)
                }
              }
              if (text.length >= limit) break
            }
          }
        } else {
          PdfRendererPreV(fd).use { pdf ->
            count = pdf.pageCount
            for (index in 0 until minOf(count, 2000)) {
              pdf.openPage(index).use { page ->
                pages += 1
                val words = page.textContents.joinToString("\n") { it.text }
                if (words.isNotBlank()) {
                  if (text.isNotEmpty()) text.append("\n\n")
                  text.append(words)
                }
              }
              if (text.length >= limit) break
            }
          }
        }
      }
    } catch (error: SecurityException) {
      throw CodedException("ERR_PDF_LOCKED", "That PDF is locked with a password", null)
    } catch (error: CodedException) {
      throw error
    } catch (error: Exception) {
      throw CodedException("ERR_PDF", "That PDF could not be opened", null)
    }
    return mapOf("text" to text.take(limit).toString(), "pages" to pages, "pageCount" to count)
  }
}
