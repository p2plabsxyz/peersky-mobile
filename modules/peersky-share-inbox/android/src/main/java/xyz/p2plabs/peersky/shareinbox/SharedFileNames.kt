package xyz.p2plabs.peersky.shareinbox

import java.text.Normalizer

// The limits on what another app shares to PeerSky, and the name a shared file
// goes by. The same as the iOS share extension's and
// app/peerchat/shared-files.mjs, which checks it all again.
object SharedFileNames {
  // The same as PeerChat takes in one send (app/media/media-moderation.mjs).
  const val MAX_FILES = 10
  const val MAX_FILE_BYTES = 4L * 1024 * 1024 * 1024
  const val MAX_BATCH_BYTES = 8L * 1024 * 1024 * 1024
  const val MAX_NAME_LENGTH = 120
  private const val MAX_EXTENSION_LENGTH = 16
  private const val RESERVED = ":*?\"<>|"
  // Only the share that opened PeerSky can come back, so a few is plenty.
  private const val MAX_TAKEN = 20
  private val BATCH_ID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

  fun isBatchId(id: String?): Boolean = id != null && BATCH_ID.matches(id)

  /**
   * The shares taken so far as stored, with `id` added last, or null when it
   * was taken before. Only batch ids are read back, and the newest kept.
   */
  fun takenWith(stored: String?, id: String): String? {
    val taken = (stored ?: "").split(',').filter { isBatchId(it) }
    if (id in taken) return null
    return (taken + id).takeLast(MAX_TAKEN).joinToString(",")
  }

  /**
   * Nothing another app says is trusted. Only the last part of a path is
   * kept, without control characters or the invisible ones that turn text
   * around (which could make "gpj.exe" read as "exe.jpg"), and without leading
   * or trailing dots. Empty when nothing is left.
   */
  fun clean(raw: String?): String {
    val last = (raw ?: "").split('/', '\\').lastOrNull { it.isNotEmpty() } ?: ""
    val normalized = Normalizer.normalize(last, Normalizer.Form.NFC)
    val kept = StringBuilder()
    var spaced = false
    var index = 0
    while (index < normalized.length) {
      val point = normalized.codePointAt(index)
      index += Character.charCount(point)
      if (point < 0x20 || point == 0x7f || point in 0x80..0x9f) continue
      if (point in 0x200b..0x200f || point in 0x202a..0x202e || point in 0x2066..0x2069 || point == 0xfeff) continue
      if (Character.isWhitespace(point) || Character.isSpaceChar(point)) {
        spaced = kept.isNotEmpty()
        continue
      }
      if (spaced) {
        kept.append(' ')
        spaced = false
      }
      if (point < 0x80 && RESERVED.indexOf(point.toChar()) >= 0) kept.append('_') else kept.appendCodePoint(point)
    }
    var name = kept.toString().trim('.', ' ')
    if (name.codePointCount(0, name.length) > MAX_NAME_LENGTH) {
      val dot = name.lastIndexOf('.')
      val extension = if (dot > 0) name.substring(dot + 1) else ""
      val keep = if (extension.isEmpty() || extension.length > MAX_EXTENSION_LENGTH) "" else ".$extension"
      val room = MAX_NAME_LENGTH - keep.length
      name = name.substring(0, name.offsetByCodePoints(0, room)).trim('.', ' ') + keep
    }
    return name
  }

  /** The name, or "file", with an extension for its type when it has none. */
  fun withExtension(name: String, extensionForType: String?): String {
    val base = name.ifEmpty { "file" }
    val dot = base.lastIndexOf('.')
    if (dot > 0 && dot < base.length - 1) return base
    val extension = clean(extensionForType)
    if (extension.isEmpty() || extension.length > MAX_EXTENSION_LENGTH) return base
    return clean("$base.$extension")
  }
}
