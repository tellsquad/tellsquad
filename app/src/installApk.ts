import * as FileSystem from 'expo-file-system/legacy'
import * as IntentLauncher from 'expo-intent-launcher'

/**
 * Downloads a new APK into the app's cache and opens the system installer on it.
 * The browser route failed on a real phone (a blank tab, or a stub file the installer
 * could not parse), so the app does this itself. Android checks the signature and asks
 * the person to confirm; the first time it also asks them to allow this app to install.
 */
export async function downloadApk(url: string, version: string, onProgress: (share: number) => void): Promise<string> {
  const file = `${FileSystem.cacheDirectory}bot-inbox-${version}.apk`
  await FileSystem.deleteAsync(file, { idempotent: true })
  const task = FileSystem.createDownloadResumable(url, file, {}, (p) => {
    if (p.totalBytesExpectedToWrite > 0) onProgress(p.totalBytesWritten / p.totalBytesExpectedToWrite)
  })
  const done = await task.downloadAsync()
  if (!done || done.status !== 200) throw new Error('download failed')
  onProgress(1)
  return done.uri
}

/** Hands a downloaded APK to Android's installer. */
export async function openInstaller(uri: string): Promise<void> {
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: await FileSystem.getContentUriAsync(uri),
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
    type: 'application/vnd.android.package-archive',
  })
}
