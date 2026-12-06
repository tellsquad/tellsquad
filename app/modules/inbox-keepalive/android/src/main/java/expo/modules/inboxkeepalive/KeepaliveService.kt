package expo.modules.inboxkeepalive

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Notifications without Google push, the way Telegram does it where FCM is blocked (mainland
 * China): a foreground service keeps one request open to /api/mobile/push/poll. The server
 * answers the moment a notification is waiting (or empty after ~45 s) and the service asks
 * again at once, so a bot's reply shows up even when the app is closed.
 *
 * While the app is on screen the notification goes to JS instead, which shows it the same way
 * an Expo push is shown (quiet for the chat being read).
 */
class KeepaliveService : Service() {
  @Volatile private var running = false
  private var worker: Thread? = null
  @Volatile private var current: HttpURLConnection? = null
  private val lock = java.lang.Object()
  private var lastNetwork: Network? = null
  private var netCallback: ConnectivityManager.NetworkCallback? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val prefs = KeepalivePrefs(this)
    // Always first: a service started with startForegroundService() that stops without having
    // called startForeground() crashes the app on some Android versions.
    showForeground(prefs)
    if (!prefs.enabled) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (worker?.isAlive != true) {
      running = true
      worker = Thread({ loop() }, "inbox-keepalive").also { it.start() }
      watchNetwork()
    }
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    netCallback?.let { cb ->
      try {
        (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(cb)
      } catch (_: Exception) {}
    }
    netCallback = null
    current?.disconnect()
    synchronized(lock) { lock.notifyAll() }
    super.onDestroy()
  }

  private fun showForeground(prefs: KeepalivePrefs) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      // Lowest importance: no sound, no status-bar icon, folded away at the bottom of the shade.
      val ch = NotificationChannel(CHANNEL_KEEPALIVE, prefs.channelName, NotificationManager.IMPORTANCE_MIN)
      ch.setShowBadge(false)
      nm.createNotificationChannel(ch)
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)
    val pi = open?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
    @Suppress("DEPRECATION")
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_KEEPALIVE) else Notification.Builder(this).setPriority(Notification.PRIORITY_MIN)
    val n = b.setSmallIcon(smallIcon())
      .setContentTitle(prefs.title)
      .setContentText(prefs.text)
      .setOngoing(true)
      .setShowWhen(false)
      .also { if (pi != null) it.setContentIntent(pi) }
      .build()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(ONGOING_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
    } else {
      startForeground(ONGOING_ID, n)
    }
  }

  /** A new network (Wi-Fi to mobile data): drop the old request and ask again on the new one. */
  private fun watchNetwork() {
    if (netCallback != null) return
    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val cb = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        val changed = lastNetwork != null && lastNetwork != network
        lastNetwork = network
        if (changed) current?.disconnect()
        synchronized(lock) { lock.notifyAll() }
      }
    }
    try {
      cm.registerDefaultNetworkCallback(cb)
      netCallback = cb
    } catch (_: Exception) {}
  }

  private fun pause(ms: Long) {
    synchronized(lock) {
      if (running) lock.wait(ms)
    }
  }

  private fun loop() {
    var backoff = MIN_BACKOFF_MS
    while (running) {
      val prefs = KeepalivePrefs(this)
      if (prefs.baseUrl.isNullOrEmpty() || !prefs.hasToken) break
      val (base, token) = prefs.session()
      if (base.isNullOrEmpty()) break
      if (token.isNullOrEmpty()) {
        // Stored but the Keystore did not answer: try again rather than stop for good.
        pause(backoff)
        backoff = (backoff * 2).coerceAtMost(MAX_BACKOFF_MS)
        continue
      }
      try {
        val cursor = prefs.cursor
        val url = URL(base.trimEnd('/') + "/api/mobile/push/poll" + (if (cursor != null) "?after=" + Uri.encode(cursor) else ""))
        val c = url.openConnection() as HttpURLConnection
        current = c
        c.connectTimeout = 15_000
        c.readTimeout = 75_000
        c.setRequestProperty("Authorization", "Bearer $token")
        c.setRequestProperty("Accept", "application/json")
        c.setRequestProperty("User-Agent", "BotInbox-Android-Keepalive")
        val code = c.responseCode
        if (code == 401) {
          // Signed out elsewhere, or the token was revoked: stop for good.
          c.disconnect()
          prefs.clearIf(token)
          // A new sign-in saved meanwhile keeps the service going with the new token.
          if (prefs.hasToken) continue
          break
        }
        if (code != 200) {
          c.disconnect()
          pause(backoff)
          backoff = (backoff * 2).coerceAtMost(MAX_BACKOFF_MS)
          continue
        }
        val text = c.inputStream.bufferedReader().use { it.readText() }
        c.disconnect()
        handle(prefs, JSONObject(text))
        backoff = MIN_BACKOFF_MS
      } catch (_: Exception) {
        if (!running) break
        pause(backoff)
        backoff = (backoff * 2).coerceAtMost(MAX_BACKOFF_MS)
      } finally {
        current = null
      }
    }
    if (running) stopSelf()
  }

  private fun handle(prefs: KeepalivePrefs, page: JSONObject) {
    val events = page.optJSONArray("events")
    if (events != null && events.length() > 0) {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      val wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BotInbox:keepalive")
      wake.acquire(10_000)
      try {
        for (i in 0 until events.length()) {
          val ev = events.optJSONObject(i) ?: continue
          // On screen: JS shows it, as it does an Expo push. Otherwise a notification from here.
          if (deliverToApp?.invoke(ev) != true) post(ev)
        }
      } finally {
        if (wake.isHeld) wake.release()
      }
    }
    val cursor = page.optString("cursor", "")
    if (cursor.isNotEmpty()) prefs.cursor = cursor
  }

  private fun post(ev: JSONObject) {
    if (Build.VERSION.SDK_INT >= 33 &&
      checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    var channel = ev.optString("channelId", "").ifEmpty { "default" }
    if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(channel) == null) {
      // The app makes its channels on first start; this is the fallback if it never could.
      channel = "default"
      if (nm.getNotificationChannel(channel) == null) {
        nm.createNotificationChannel(NotificationChannel(channel, "Notifications", NotificationManager.IMPORTANCE_HIGH))
      }
    }
    val data = ev.optJSONObject("data")
    val link = Uri.parse("tellsquad://push-open?d=" + Uri.encode(data?.toString() ?: "{}"))
    val id = ev.optString("id", "").hashCode()
    val tap = Intent(Intent.ACTION_VIEW, link).setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val pi = PendingIntent.getActivity(this, id, tap, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val body = ev.optString("body", "")
    @Suppress("DEPRECATION")
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, channel)
    else Notification.Builder(this).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL)
    val title = ev.optString("title", "")
    val n = b.setSmallIcon(smallIcon())
      .also { if (title.isNotEmpty() && title != "null") it.setContentTitle(title) }
      .setContentText(body)
      .setStyle(Notification.BigTextStyle().bigText(body))
      .setAutoCancel(true)
      .setContentIntent(pi)
      .setCategory(Notification.CATEGORY_MESSAGE)
      .also { c -> iconColor()?.let { c.setColor(it) } }
      .build()
    nm.notify(id, n)
  }

  private fun smallIcon(): Int {
    val id = resources.getIdentifier("notification_icon", "drawable", packageName)
    return if (id != 0) id else applicationInfo.icon
  }

  private fun iconColor(): Int? {
    val id = resources.getIdentifier("notification_icon_color", "color", packageName)
    return if (id != 0) getColor(id) else null
  }

  companion object {
    private const val CHANNEL_KEEPALIVE = "keepalive"
    private const val ONGOING_ID = 7401
    private const val MIN_BACKOFF_MS = 3_000L
    private const val MAX_BACKOFF_MS = 60_000L

    /** Set by the module while the app is on screen; true when JS took the notification. */
    @Volatile var deliverToApp: ((JSONObject) -> Boolean)? = null

    fun start(context: Context) {
      val i = Intent(context, KeepaliveService::class.java)
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i) else context.startService(i)
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, KeepaliveService::class.java))
    }
  }
}
