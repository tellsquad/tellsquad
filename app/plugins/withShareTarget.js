// Puts Bot Inbox in Android's share menu: files, photos and text (links) shared to it
// open the app, which reads them through modules/share-intake.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins')

const ACTIONS = ['android.intent.action.SEND', 'android.intent.action.SEND_MULTIPLE']

module.exports = function withShareTarget(config) {
  return withAndroidManifest(config, (c) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults)
    const filters = (activity['intent-filter'] = activity['intent-filter'] || [])
    for (const action of ACTIONS) {
      if (filters.some((f) => (f.action || []).some((a) => a.$['android:name'] === action))) continue
      filters.push({
        action: [{ $: { 'android:name': action } }],
        category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
        data: [{ $: { 'android:mimeType': '*/*' } }],
      })
    }
    return c
  })
}
