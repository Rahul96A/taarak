package app.taarak.kundali

import android.content.ContentValues
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import app.taarak.kundali.specs.NativeTaarakFilesSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Private PDF downloads. Files live in app-internal storage (not readable by other apps);
 * sharing goes through a FileProvider URI with a one-off read grant.
 */
class FilesModule(private val ctx: ReactApplicationContext) : NativeTaarakFilesSpec(ctx) {

  companion object {
    const val NAME = "TaarakFiles"
    private val NAME_RE = Regex("^[A-Za-z0-9._-]{1,120}$")
  }

  private val io = Executors.newSingleThreadExecutor()
  private val dir: File get() = File(ctx.filesDir, "reports").apply { mkdirs() }

  override fun getName(): String = NAME

  private fun safeFile(fileName: String): File {
    require(NAME_RE.matches(fileName)) { "invalid file name" }
    return File(dir, fileName)
  }

  private fun inReports(path: String): File {
    val f = File(path).canonicalFile
    require(f.path.startsWith(dir.canonicalPath + File.separator)) { "outside reports dir" }
    return f
  }

  override fun download(url: String, authorization: String, fileName: String, promise: Promise) {
    io.execute {
      val target = try { safeFile(fileName) } catch (e: Exception) { promise.reject("invalid", "invalid file name"); return@execute }
      val part = File(target.path + ".part")
      var conn: HttpURLConnection? = null
      try {
        val u = URL(url)
        if (u.protocol != "https" && !BuildConfig.ALLOW_CLEARTEXT_API) throw IllegalStateException("https required")
        conn = (u.openConnection() as HttpURLConnection).apply {
          connectTimeout = 15000
          readTimeout = 30000
          setRequestProperty("Authorization", authorization)
          setRequestProperty("Accept", "application/pdf")
        }
        val code = conn.responseCode
        if (code != 200) {
          promise.reject("HTTP_$code", "HTTP $code")
          return@execute
        }
        var bytes = 0L
        conn.inputStream.use { input -> part.outputStream().use { out -> bytes = input.copyTo(out) } }
        val expected = conn.contentLengthLong
        if (expected > 0 && bytes != expected) throw IllegalStateException("truncated")
        if (!part.renameTo(target)) {
          part.copyTo(target, overwrite = true)
          part.delete()
        }
        promise.resolve(Arguments.createMap().apply {
          putString("path", target.absolutePath)
          putDouble("bytes", bytes.toDouble())
        })
      } catch (e: Exception) {
        part.delete()
        promise.reject("download_failed", e.javaClass.simpleName)
      } finally {
        conn?.disconnect()
      }
    }
  }

  override fun cachedPath(fileName: String, promise: Promise) {
    val f = try { safeFile(fileName) } catch (e: Exception) { promise.resolve(""); return }
    promise.resolve(if (f.isFile && f.length() > 0) f.absolutePath else "")
  }

  override fun saveToDownloads(path: String, displayName: String, promise: Promise) {
    io.execute {
      try {
        val src = inReports(path)
        val name = displayName.replace(Regex("[^\\p{L}\\p{N}._-]"), "-").take(120)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val resolver = ctx.contentResolver
          val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
            put(MediaStore.Downloads.IS_PENDING, 1)
          }
          val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("insert failed")
          resolver.openOutputStream(uri)?.use { out -> src.inputStream().use { it.copyTo(out) } } ?: throw IllegalStateException("open failed")
          values.clear()
          values.put(MediaStore.Downloads.IS_PENDING, 0)
          resolver.update(uri, values, null, null)
          promise.resolve(uri.toString())
        } else {
          val outDir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: throw IllegalStateException("no storage")
          val dst = File(outDir, name)
          src.copyTo(dst, overwrite = true)
          promise.resolve(dst.absolutePath)
        }
      } catch (e: Exception) {
        promise.reject("save_failed", e.javaClass.simpleName)
      }
    }
  }

  private fun startChooser(intent: Intent) {
    val activity = ctx.currentActivity
    if (activity != null) activity.startActivity(intent) else ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  override fun share(path: String, title: String, promise: Promise) {
    try {
      val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", inReports(path))
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "application/pdf"
        putExtra(Intent.EXTRA_STREAM, uri)
        putExtra(Intent.EXTRA_TITLE, title)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      startChooser(Intent.createChooser(send, title).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("share_failed", e.javaClass.simpleName)
    }
  }

  override fun open(path: String, promise: Promise) {
    try {
      val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", inReports(path))
      val view = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/pdf")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      startChooser(Intent.createChooser(view, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("no_viewer", e.javaClass.simpleName)
    }
  }

  override fun deleteAll(promise: Promise) {
    io.execute {
      dir.deleteRecursively()
      promise.resolve(null)
    }
  }
}
