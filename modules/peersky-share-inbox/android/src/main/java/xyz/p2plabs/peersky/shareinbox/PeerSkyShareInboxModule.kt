package xyz.p2plabs.peersky.shareinbox

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

// The files other apps shared to PeerSky. ShareToOpenActivity hands them to
// MainActivity as content:// uris it may read, with peersky://share-inbox as
// the link so the app knows to look (plugins/templates). Taking them copies
// each one into the app's cache, in peersky-share/<batch>/, the only place
// outside the pickers' folders the backend reads uploads from
// (backend/hyper/local-file.mjs).
//
// What the other app says is not trusted: only content:// uris are read, never
// a file path and never one of PeerSky's own providers, which would let any
// app pick a file out of PeerSky's storage for it to send. Names are cleaned,
// sizes are what was really copied, and the limits hold however long the
// stream runs. JavaScript checks it all once more (app/peerchat/shared-files.mjs).
class PeerSkyShareInboxModule : Module() {
  private class Pending(val id: String, val uris: List<Uri>, val skipped: Int, val failed: Int)
  private class TooBig : IOException()
  private class NoSpace : IOException()

  private val lock = Any()
  private val pending = mutableListOf<Pending>()

  override fun definition() = ModuleDefinition {
    Name("PeerSkyShareInbox")

    OnNewIntent { intent -> remember(intent) }

    AsyncFunction("take") {
      // A share that started the app is the activity's own intent.
      appContext.currentActivity?.intent?.let { remember(it) }
      val context = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any>>()
      val shares = synchronized(lock) { pending.toList().also { pending.clear() } }
      shares.map { copy(context, it) }
    }

    Function("discard") { id: String ->
      val context = appContext.reactContext
      if (context != null && SharedFileNames.isBatchId(id)) File(staging(context), id).deleteRecursively()
      Unit
    }

    Function("clearStaged") {
      appContext.reactContext?.let { staging(it).deleteRecursively() }
      Unit
    }
  }

  private fun staging(context: Context) = File(context.cacheDir, STAGING_FOLDER)

  private fun remember(intent: Intent) {
    if (intent.action != Intent.ACTION_VIEW || intent.data?.toString() != WAKE_URL) return
    val id = intent.getStringExtra(EXTRA_SHARE_ID)
    if (!SharedFileNames.isBatchId(id)) return
    // No clip when nothing shared could be read: the send screen says so.
    val clip = intent.clipData
    val count = clip?.itemCount ?: 0
    val uris = (0 until minOf(count, MAX_LISTED)).mapNotNull { clip?.getItemAt(it)?.uri }
    val skipped = intent.getIntExtra(EXTRA_SKIPPED, 0).coerceIn(0, MAX_LISTED) +
      maxOf(0, uris.size - SharedFileNames.MAX_FILES) + maxOf(0, count - MAX_LISTED)
    val failed = intent.getIntExtra(EXTRA_FAILED, 0).coerceIn(0, MAX_LISTED)
    if (uris.isEmpty() && skipped == 0 && failed == 0) return
    val context = appContext.reactContext ?: return
    synchronized(lock) {
      if (!takeOnce(context, id!!)) return
      pending.add(Pending(id, uris.take(SharedFileNames.MAX_FILES), skipped, failed))
    }
    // Taken once: a reload of the app reads the activity's intent again.
    intent.removeExtra(EXTRA_SHARE_ID)
  }

  // A share is taken once, in this run or any later one. When Android starts
  // PeerSky again for a task that a share opened, from Recents or after it
  // ended PeerSky in the background, it hands over that share's intent again.
  private fun takeOnce(context: Context, id: String): Boolean {
    val store = context.getSharedPreferences(TAKEN_STORE, Context.MODE_PRIVATE)
    val taken = SharedFileNames.takenWith(store.getString(TAKEN_KEY, null), id) ?: return false
    store.edit().putString(TAKEN_KEY, taken).apply()
    return true
  }

  private fun isOwnProvider(context: Context, uri: Uri): Boolean {
    val authority = uri.authority ?: return true
    val provider = try {
      context.packageManager.resolveContentProvider(authority, 0)
    } catch (_: Exception) {
      null
    }
    return provider?.packageName == context.packageName || authority.startsWith("${context.packageName}.")
  }

  private fun copy(context: Context, share: Pending): Map<String, Any> {
    val folder = File(staging(context), share.id)
    folder.deleteRecursively()
    folder.mkdirs()

    val files = mutableListOf<Map<String, Any>>()
    var tooBig = 0
    var failed = share.failed
    var noSpace = false
    var total = 0L
    for (uri in share.uris) {
      if (uri.scheme != "content" || isOwnProvider(context, uri)) {
        failed += 1
        continue
      }
      val (shownName, declaredSize) = describe(context, uri)
      val type = try { context.contentResolver.getType(uri) } catch (_: Exception) { null }
      val name = SharedFileNames.withExtension(
        SharedFileNames.clean(shownName),
        type?.let { MimeTypeMap.getSingleton().getExtensionFromMimeType(it) }
      )
      val budget = minOf(SharedFileNames.MAX_FILE_BYTES, SharedFileNames.MAX_BATCH_BYTES - total)
      if (declaredSize > budget) {
        tooBig += 1
        continue
      }
      if (declaredSize > 0 && folder.usableSpace - declaredSize < FREE_SPACE_RESERVE) {
        noSpace = true
        break
      }
      val target = File(folder, "${files.size}-$name")
      try {
        val size = copyStream(context, uri, target, budget)
        if (size < 1) {
          target.delete()
          failed += 1
          continue
        }
        total += size
        files.add(mapOf(
          "uri" to Uri.fromFile(target).toString(),
          "name" to name,
          "size" to size.toDouble(),
          "mimeType" to (mimeTypeFor(name) ?: "")
        ))
      } catch (_: TooBig) {
        target.delete()
        tooBig += 1
      } catch (_: NoSpace) {
        target.delete()
        noSpace = true
        break
      } catch (_: Exception) {
        target.delete()
        failed += 1
      }
    }
    if (files.isEmpty()) folder.deleteRecursively()
    return mapOf(
      "id" to share.id,
      "files" to files,
      "skipped" to share.skipped,
      "tooBig" to tooBig,
      "failed" to failed + if (noSpace) 1 else 0,
      "noSpace" to noSpace
    )
  }

  // The name and size the other app gives, which are only a starting point.
  private fun describe(context: Context, uri: Uri): Pair<String?, Long> {
    return try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        if (!cursor.moveToFirst()) return@use Pair(null, -1L)
        val nameColumn = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        val sizeColumn = cursor.getColumnIndex(OpenableColumns.SIZE)
        Pair(
          if (nameColumn >= 0 && !cursor.isNull(nameColumn)) cursor.getString(nameColumn) else null,
          if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) cursor.getLong(sizeColumn) else -1L
        )
      } ?: Pair(null, -1L)
    } catch (_: Exception) {
      Pair(null, -1L)
    }
  }

  private fun copyStream(context: Context, uri: Uri, target: File, limit: Long): Long {
    val input = context.contentResolver.openInputStream(uri) ?: throw IOException("Unable to open the shared file.")
    input.use { stream ->
      FileOutputStream(target).use { output ->
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        var written = 0L
        var sinceCheck = 0L
        while (true) {
          val read = stream.read(buffer)
          if (read < 0) break
          written += read
          if (written > limit) throw TooBig()
          sinceCheck += read
          if (sinceCheck >= SPACE_CHECK_BYTES) {
            sinceCheck = 0
            if ((target.parentFile?.usableSpace ?: 0L) < FREE_SPACE_RESERVE) throw NoSpace()
          }
          try {
            output.write(buffer, 0, read)
          } catch (error: IOException) {
            if (error.message?.contains("ENOSPC") == true) throw NoSpace()
            throw error
          }
        }
        return written
      }
    }
  }

  private fun mimeTypeFor(name: String): String? {
    val dot = name.lastIndexOf('.')
    if (dot < 1) return null
    return MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).lowercase())
  }

  companion object {
    // Shared with ShareToOpenActivity (plugins/templates/ShareToOpenActivity.kt.template).
    const val WAKE_URL = "peersky://share-inbox"
    const val EXTRA_SHARE_ID = "xyz.p2plabs.peersky.extra.SHARE_ID"
    const val EXTRA_SKIPPED = "xyz.p2plabs.peersky.extra.SHARE_SKIPPED"
    const val EXTRA_FAILED = "xyz.p2plabs.peersky.extra.SHARE_FAILED"
    private const val STAGING_FOLDER = "peersky-share"
    private const val TAKEN_STORE = "peersky-share-inbox"
    private const val TAKEN_KEY = "taken"
    private const val MAX_LISTED = 1000
    private const val COPY_BUFFER_BYTES = 256 * 1024
    private const val SPACE_CHECK_BYTES = 64L * 1024 * 1024
    // Room left for the phone and for the copy PeerChat seals from this one.
    private const val FREE_SPACE_RESERVE = 512L * 1024 * 1024
  }
}
