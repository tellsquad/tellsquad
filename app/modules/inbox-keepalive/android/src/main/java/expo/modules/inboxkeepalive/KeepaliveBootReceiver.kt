package expo.modules.inboxkeepalive

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Back after the phone restarts or the app is updated, if it was on. */
class KeepaliveBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED &&
      action != "android.intent.action.QUICKBOOT_POWERON") return
    if (!KeepalivePrefs(context).enabled) return
    try {
      KeepaliveService.start(context)
    } catch (_: Exception) {
      // Some phones refuse a start from here; the app starts it again when next opened.
    }
  }
}
