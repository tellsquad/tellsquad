package expo.modules.shareintake

import android.annotation.TargetApi
import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.view.ContentInfo
import android.view.OnReceiveContentListener
import android.view.View
import android.view.ViewTreeObserver
import android.widget.EditText
import android.webkit.MimeTypeMap
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.lang.ref.WeakReference
import java.util.WeakHashMap

/**
 * Bot Inbox in the phone's share menu (the intent filters come from
 * plugins/withShareTarget.js). What another app shares is copied into the
 * app's cache straight away, because the permission to read it ends with the
 * share, then handed to JS as plain files.
 */
class ShareIntakeModule : Module() {
  // A share that arrived while the app was open, waiting for JS to take it.
  private var pending: Intent? = null

  // Pasting a picture into a text box. React Native's text box turns the phone's Paste
  // into "paste as plain text", so a copied picture never reached the app. On Android 12+
  // every text box that takes focus gets a receiver for pictures: the phone's Paste menu
  // and a keyboard's picture insert both arrive here, the picture is copied into the
  // cache and handed to JS, and any text in the same paste goes on into the box as before.
  private var pasteOn = false
  private var watchedRoot: WeakReference<View>? = null
  private val receiving = WeakHashMap<View, Boolean>()
  private val focusWatcher = ViewTreeObserver.OnGlobalFocusChangeListener { _, now ->
    if (now is EditText) receivePictures(now)
  }

  override fun definition() = ModuleDefinition {
    Name("ShareIntake")
    Events("onShare", "onPasteImage")

    // The APK's own version. JS cannot read it otherwise: the runtime version stays 0.5.0
    // for 0.5.x builds, and an update's config carries the version it was published from.
    Constants {
      val ctx = appContext.reactContext
      val version = try {
        ctx?.packageManager?.getPackageInfo(ctx.packageName, 0)?.versionName
      } catch (_: Exception) {
        null
      }
      // The largest file a share copies, so the app names the limit this APK actually has.
      mapOf("appVersion" to version, "shareMaxBytes" to SHARE_MAX_BYTES)
    }

    OnNewIntent { intent ->
      if (isShare(intent)) {
        pending = intent
        sendEvent("onShare", mapOf<String, Any>())
      }
    }

    // Starts sending pasted pictures as "onPasteImage". False where the phone cannot (Android 11 and older).
    Function("watchPaste") {
      if (Build.VERSION.SDK_INT < 31) return@Function false
      pasteOn = true
      appContext.currentActivity?.let { a -> a.runOnUiThread { watch(a) } }
      true
    }

    OnActivityEntersForeground {
      if (pasteOn) appContext.currentActivity?.let { a -> a.runOnUiThread { watch(a) } }
    }

    // A reload makes a new module: let go of the views, so this one is not kept alive by them.
    OnDestroy {
      pasteOn = false
      val root = watchedRoot?.get()
      val views = receiving.keys.toList()
      receiving.clear()
      watchedRoot = null
      val unhook = Runnable {
        root?.viewTreeObserver?.takeIf { it.isAlive }?.removeOnGlobalFocusChangeListener(focusWatcher)
        if (Build.VERSION.SDK_INT >= 31) views.forEach { stopReceiving(it) }
      }
      (root?.handler ?: appContext.currentActivity?.window?.decorView?.handler)?.post(unhook) ?: unhook.run()
    }

    // The share the app was opened with, or one that came in since; null when there is none.
    // Taking it clears it, so a reload does not offer it twice.
    AsyncFunction("takeShare") {
      val activity = appContext.currentActivity
      val intent = pending ?: activity?.intent?.takeIf { isShare(it) } ?: return@AsyncFunction null
      pending = null
      activity?.runOnUiThread { if (isShare(activity.intent)) activity.intent = Intent(Intent.ACTION_MAIN) }
      read(intent)
    }
  }

  private fun watch(activity: Activity) {
    val root = activity.window?.decorView ?: return
    if (watchedRoot?.get() !== root) {
      watchedRoot?.get()?.viewTreeObserver?.takeIf { it.isAlive }?.removeOnGlobalFocusChangeListener(focusWatcher)
      root.viewTreeObserver.addOnGlobalFocusChangeListener(focusWatcher)
      watchedRoot = WeakReference(root)
    }
    (activity.currentFocus as? EditText)?.let { receivePictures(it) }
  }

  private fun receivePictures(view: EditText) {
    if (Build.VERSION.SDK_INT < 31) return
    receiveOn(view)
  }

  @TargetApi(31)
  private fun receiveOn(view: EditText) {
    if (receiving.containsKey(view)) return
    receiving[view] = true
    view.setOnReceiveContentListener(arrayOf("image/*"), pictureReceiver)
  }

  @TargetApi(31)
  private fun stopReceiving(view: View) {
    view.setOnReceiveContentListener(null, null)
  }

  @get:TargetApi(31)
  private val pictureReceiver: OnReceiveContentListener by lazy {
    OnReceiveContentListener { _, payload ->
      // Split the paste by hand: ContentInfo.partition is hidden in the SDK.
      val clip = payload.clip
      val uris = mutableListOf<Uri>()
      val rest = mutableListOf<ClipData.Item>()
      for (i in 0 until clip.itemCount) {
        val item = clip.getItemAt(i)
        val uri = item.uri
        if (uri != null && isPastedPicture(uri)) uris.add(uri) else rest.add(item)
      }
      val ctx = appContext.reactContext
      if (ctx != null && uris.isNotEmpty()) {
        val list = uris.distinct()
        // Off the UI thread: a slow provider or a large picture must not freeze typing.
        // The clipboard's read grant lasts while the clip is on it, and a keyboard's lasts
        // until released, so the copy can follow a moment later.
        Thread {
          val dir = File(ctx.cacheDir, "pasted").apply { mkdirs() }
          dir.listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 86_400_000L) it.delete() }
          val files = list.take(MAX_FILES).mapIndexed { i, uri -> copy(uri, null, dir, i, PASTE_MAX_BYTES) }
          sendEvent("onPasteImage", mapOf("files" to files, "skipped" to (list.size - files.size)))
        }.start()
      }
      // Text in the same paste goes into the box as usual.
      when {
        uris.isEmpty() -> payload
        rest.isEmpty() -> null
        else -> {
          val left = ClipData(clip.description, rest[0])
          for (k in 1 until rest.size) left.addItem(rest[k])
          ContentInfo.Builder(payload).setClip(left).build()
        }
      }
    }
  }

  // A picture from another app, or one copied in Bot Inbox itself. No other URI on this
  // app's own providers: those can read its private files.
  private fun isPastedPicture(uri: Uri): Boolean {
    val ctx = appContext.reactContext ?: return false
    if (uri.scheme != "content") return false
    val own = ownProvider(uri, ctx.packageName)
    if (own && uri.authority != "${ctx.packageName}.ClipboardFileProvider") return false
    val type = try { ctx.contentResolver.getType(uri) } catch (_: Exception) { null }
    return type?.startsWith("image/") == true
  }

  private fun isShare(i: Intent?) = i != null && (i.action == Intent.ACTION_SEND || i.action == Intent.ACTION_SEND_MULTIPLE)

  private fun read(intent: Intent): Map<String, Any?> {
    val ctx = appContext.reactContext ?: return mapOf("text" to null, "files" to listOf<Any>(), "skipped" to 0)
    val uris = streams(intent, ctx.packageName)
    val dir = File(ctx.cacheDir, "shared").apply { mkdirs() }
    // Shares older than a day were sent or abandoned.
    dir.listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 86_400_000L) it.delete() }
    val files = uris.take(MAX_FILES).mapIndexed { i, uri -> copy(uri, intent.type, dir, i, SHARE_MAX_BYTES) }
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
    val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
    return mapOf("text" to text, "subject" to subject, "files" to files, "skipped" to (uris.size - files.size))
  }

  @Suppress("DEPRECATION")
  private fun streams(intent: Intent, ownPackage: String): List<Uri> {
    val out = mutableListOf<Uri>()
    if (intent.action == Intent.ACTION_SEND) {
      val u = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri
      if (u != null) out.add(u)
    } else {
      val list = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
      list?.let { out.addAll(it) }
    }
    if (out.isEmpty()) intent.clipData?.let { c -> for (i in 0 until c.itemCount) c.getItemAt(i).uri?.let { out.add(it) } }
    // Only content:// from another app. A file:// path, or a URI on one of this app's own
    // providers (which can read its private files), could get Bot Inbox's sign-in or cache
    // sent to a bot by whichever app made the share.
    return out.filter { it.scheme == "content" && !ownProvider(it, ownPackage) }.distinct()
  }

  private fun ownProvider(uri: Uri, ownPackage: String): Boolean {
    val authority = uri.authority ?: return true
    if (authority == ownPackage || authority.startsWith("$ownPackage.")) return true
    return try {
      appContext.reactContext?.packageManager?.resolveContentProvider(authority, 0)?.packageName == ownPackage
    } catch (_: Exception) {
      true
    }
  }

  private fun copy(uri: Uri, intentType: String?, dir: File, index: Int, maxBytes: Long): Map<String, Any?> {
    val resolver = appContext.reactContext!!.contentResolver
    var name: String? = null
    var size: Long? = null
    try {
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          c.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { if (!c.isNull(it)) name = c.getString(it) }
          c.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 }?.let { if (!c.isNull(it)) size = c.getLong(it) }
        }
      }
    } catch (_: Exception) {
    }
    val safe = (name ?: uri.lastPathSegment ?: "file").substringAfterLast('/').replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").take(120).ifBlank { "file" }
    val ext = safe.substringAfterLast('.', "").lowercase()
    val type = (try { resolver.getType(uri) } catch (_: Exception) { null })
      ?: intentType?.takeIf { !it.contains('*') }
      ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
      ?: "application/octet-stream"
    if ((size ?: 0L) > maxBytes) return mapOf("name" to safe, "type" to type, "size" to size, "uri" to null, "tooLarge" to true)
    val target = File(dir, "${System.currentTimeMillis()}-$index-$safe")
    return try {
      var total = 0L
      resolver.openInputStream(uri)?.use { input ->
        target.outputStream().use { out ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            if (total > maxBytes) break
            out.write(buf, 0, n)
          }
        }
      } ?: throw IllegalStateException("unreadable")
      if (total > maxBytes) {
        target.delete()
        mapOf("name" to safe, "type" to type, "size" to total, "uri" to null, "tooLarge" to true)
      } else {
        mapOf("name" to safe, "type" to type, "size" to total, "uri" to Uri.fromFile(target).toString(), "tooLarge" to false)
      }
    } catch (_: Exception) {
      target.delete()
      mapOf("name" to safe, "type" to type, "size" to size, "uri" to null, "tooLarge" to false)
    }
  }

  companion object {
    // A shared file: same limit as one picked in the app (src/pickFile.ts MAX_FILE_BYTES,
    // under Cloudflare's 100 MiB upload limit with room for the form).
    const val SHARE_MAX_BYTES = 100L * 1024 * 1024 - 256L * 1024
    // A picture pasted into a text box: same as one pasted from the clipboard (PHOTO_FILE_BYTES).
    const val PASTE_MAX_BYTES = 10L * 1024 * 1024
    const val MAX_FILES = 10
  }
}
