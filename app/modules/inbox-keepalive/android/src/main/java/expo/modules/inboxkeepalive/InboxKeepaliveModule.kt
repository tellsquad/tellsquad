package expo.modules.inboxkeepalive

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Turns the keep-alive service (KeepaliveService.kt) on and off, and opens the phone settings
 * that decide whether it may keep running: battery optimisation, and the makers' own
 * "autostart" lists (Xiaomi, Huawei, OPPO, vivo), which stop apps however they are written.
 */
class InboxKeepaliveModule : Module() {
  private fun ctx(): Context? = appContext.reactContext?.applicationContext

  override fun definition() = ModuleDefinition {
    Name("InboxKeepalive")
    Events("onPush")

    Function("start") { baseUrl: String, token: String, title: String, text: String, channelName: String ->
      val c = ctx() ?: return@Function false
      val prefs = KeepalivePrefs(c)
      // Another account: its notifications start from now, not from the last one's position.
      // The same token already stored is left as it is (no re-encrypting on every app open).
      val same = prefs.tokenMatches(token)
      if (same == false) prefs.cursor = null
      if (same == true && prefs.hasSealedToken && prefs.baseUrl == baseUrl && prefs.pairedWith(baseUrl)) {
        // Already stored together: nothing to write.
      } else if (!prefs.saveToken(token, dropOldOnFailure = same == false, base = baseUrl)) {
        return@Function false
      }
      prefs.title = title
      prefs.text = text
      prefs.channelName = channelName
      try {
        KeepaliveService.start(c)
        true
      } catch (_: Exception) {
        false
      }
    }

    Function("stop") {
      ctx()?.let { c ->
        KeepalivePrefs(c).clear()
        KeepaliveService.stop(c)
      }
      Unit
    }

    Function("ignoringBatteryOptimizations") {
      val c = ctx() ?: return@Function false
      val pm = c.getSystemService(Context.POWER_SERVICE) as PowerManager
      pm.isIgnoringBatteryOptimizations(c.packageName)
    }

    Function("openBatterySettings") {
      val c = ctx() ?: return@Function false
      val ask = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.packageName))
      launch(c, ask) || launch(c, Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) || appDetails(c)
    }

    /** The maker's autostart list where there is one, else the app's own settings page. */
    Function("openAutostartSettings") {
      val c = ctx() ?: return@Function "none"
      for ((pkg, cls) in AUTOSTART) {
        if (launch(c, Intent().setComponent(ComponentName(pkg, cls)))) return@Function "autostart"
      }
      if (appDetails(c)) "app" else "none"
    }

    Function("maker") { Build.MANUFACTURER?.lowercase() ?: "" }

    OnActivityEntersForeground {
      KeepaliveService.deliverToApp = { ev ->
        sendEvent("onPush", mapOf("json" to ev.toString()))
        true
      }
    }
    OnActivityEntersBackground { KeepaliveService.deliverToApp = null }
    OnDestroy { KeepaliveService.deliverToApp = null }
  }

  private fun launch(c: Context, i: Intent): Boolean = try {
    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (i.resolveActivity(c.packageManager) == null && i.component == null) false
    else {
      c.startActivity(i)
      true
    }
  } catch (_: Exception) {
    false
  }

  private fun appDetails(c: Context): Boolean =
    launch(c, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + c.packageName)))

  companion object {
    private val AUTOSTART = listOf(
      "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity",
      "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
      "com.hihonor.systemmanager" to "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
      "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
      "com.oplus.safecenter" to "com.oplus.safecenter.permission.startup.StartupAppListActivity",
      "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
      "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity",
    )
  }
}
