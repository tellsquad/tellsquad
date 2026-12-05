package expo.modules.inboxkeepalive

import android.content.Context

/**
 * What the keep-alive service needs while the app is closed: where to ask, the sign-in token,
 * the last notification it has seen, and the words for its own notification (from JS, so they
 * follow the app's language). App-private storage, removed on sign-out.
 */
internal class KeepalivePrefs(context: Context) {
  private val p = context.applicationContext.getSharedPreferences("inbox_keepalive", Context.MODE_PRIVATE)

  var baseUrl: String?
    get() = p.getString("base", null)
    set(v) = p.edit().putString("base", v).apply()
  var token: String?
    get() = p.getString("token", null)
    set(v) = p.edit().putString("token", v).apply()
  var cursor: String?
    get() = p.getString("cursor", null)
    set(v) = p.edit().putString("cursor", v).apply()
  var title: String
    get() = p.getString("title", null) ?: "Tellsquad"
    set(v) = p.edit().putString("title", v).apply()
  var text: String
    get() = p.getString("text", null) ?: "Connected"
    set(v) = p.edit().putString("text", v).apply()
  var channelName: String
    get() = p.getString("channel", null) ?: "Connection"
    set(v) = p.edit().putString("channel", v).apply()

  val enabled: Boolean
    get() = !baseUrl.isNullOrEmpty() && !token.isNullOrEmpty()

  /** Signed out, or turned off: the service stops and does not come back after a restart. */
  fun clear() {
    p.edit().remove("token").remove("cursor").apply()
  }
}
