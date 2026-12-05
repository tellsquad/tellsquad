// Android manifest entries for modules/inbox-keepalive: the foreground service that keeps one
// connection open for notifications on phones without Google push, and the receiver that brings
// it back after a restart or an app update. Native: changing this needs a new APK.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins')

const PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.WAKE_LOCK',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.POST_NOTIFICATIONS',
]
const SERVICE = 'expo.modules.inboxkeepalive.KeepaliveService'
const RECEIVER = 'expo.modules.inboxkeepalive.KeepaliveBootReceiver'

module.exports = function withKeepalive(config) {
  return withAndroidManifest(config, (c) => {
    const manifest = c.modResults.manifest
    const uses = (manifest['uses-permission'] = manifest['uses-permission'] || [])
    for (const name of PERMISSIONS) {
      if (!uses.some((u) => u.$['android:name'] === name)) uses.push({ $: { 'android:name': name } })
    }
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults)
    const services = (app.service = app.service || [])
    if (!services.some((s) => s.$['android:name'] === SERVICE)) {
      services.push({
        $: { 'android:name': SERVICE, 'android:exported': 'false', 'android:foregroundServiceType': 'remoteMessaging' },
      })
    }
    const receivers = (app.receiver = app.receiver || [])
    if (!receivers.some((r) => r.$['android:name'] === RECEIVER)) {
      receivers.push({
        $: { 'android:name': RECEIVER, 'android:exported': 'true' },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
              { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } },
              { $: { 'android:name': 'android.intent.action.QUICKBOOT_POWERON' } },
            ],
          },
        ],
      })
    }
    return c
  })
}
