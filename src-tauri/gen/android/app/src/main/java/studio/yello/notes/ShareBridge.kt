package studio.yello.notes

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * Passes content shared from other apps (the Android share sheet) to the
 * Rust side, which hands it to the page as a `share:received` event.
 * Shared images are copied into the app's cache (`cache/shared/`) because the
 * page can't read `content://` URIs; the page reads and deletes them through
 * the `read_shared_file` command.
 */
object ShareBridge {
  private const val MAX_FILES = 10
  private const val MAX_BYTES = 25L * 1024 * 1024

  @JvmStatic external fun deliver(json: String)

  fun handle(context: Context, intent: Intent?) {
    if (intent == null) return
    val action = intent.action
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return
    val payload = JSONObject()
    intent.getStringExtra(Intent.EXTRA_TEXT)?.let { payload.put("text", it.take(100_000)) }
    intent.getStringExtra(Intent.EXTRA_SUBJECT)?.let { payload.put("subject", it.take(300)) }
    payload.put("mime", intent.type ?: JSONObject.NULL)
    val files = JSONArray()
    for (uri in streams(intent).take(MAX_FILES)) copy(context, uri)?.let { files.put(it) }
    payload.put("files", files)
    if (!payload.has("text") && files.length() == 0) return
    try { deliver(payload.toString()) } catch (_: UnsatisfiedLinkError) { /* Rust library not loaded yet */ }
  }

  @Suppress("DEPRECATION")
  private fun streams(intent: Intent): List<Uri> {
    if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
      val list = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
      return list ?: emptyList()
    }
    val one = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
      else intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
    return listOfNotNull(one)
  }

  /** Copies a shared image into cache/shared and returns its file name */
  private fun copy(context: Context, uri: Uri): String? = try {
    val type = context.contentResolver.getType(uri) ?: ""
    if (!type.startsWith("image/")) null else {
      val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(type) ?: "img"
      val dir = File(context.cacheDir, "shared").apply { mkdirs() }
      val name = "${UUID.randomUUID()}.$ext"
      val out = File(dir, name)
      var total = 0L
      context.contentResolver.openInputStream(uri)?.use { input ->
        out.outputStream().use { output ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            if (total > MAX_BYTES) throw IllegalStateException("too large")
            output.write(buf, 0, n)
          }
        }
      }
      name
    }
  } catch (_: Exception) { null }
}
