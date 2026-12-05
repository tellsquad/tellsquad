import * as FileSystem from 'expo-file-system/legacy'
import * as IntentLauncher from 'expo-intent-launcher'
import { Platform, Share } from 'react-native'
import { readCache, writeCache } from './cache'
import { mimeFor } from './fileBots'
import { t } from './i18n'
import type { PickedFile } from './types'

/**
 * A file bot's file on this phone: fetched once from a short /d/ link into the cache,
 * then saved, opened in another app or handed to a bot. Only modules the installed app
 * already has, so this ships as an update (same approach as imageActions.ts).
 */

const safeName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 120) || 'file'

export async function downloadToPhone(url: string, name: string, size: number | null = null): Promise<PickedFile> {
  if (Platform.OS === 'web') return downloadToBlob(url, name)
  const dir = `${FileSystem.cacheDirectory}files/${Date.now()}/`
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined)
  const fileName = safeName(name)
  const uri = `${dir}${fileName}`
  const r = await FileSystem.downloadAsync(url, uri)
  if (r.status !== 200) {
    await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => undefined)
    throw new Error(r.status === 409 ? t('files.hostAsleep') : t('files.downloadFailed'))
  }
  return { uri, name: fileName, type: mimeFor(fileName), size }
}

/**
 * The Mac app (web build) has no file system to download into: the file is read into memory and
 * handed on as a blob: address, the same kind a pasted or dropped file has, which every upload
 * there already reads (api.ts appendFile). The /d/ link is on the site's own address, which the
 * Mac shell lets these screens fetch.
 */
async function downloadToBlob(url: string, name: string): Promise<PickedFile> {
  const fileName = safeName(name)
  const r = await fetch(url, { credentials: 'omit' })
  if (!r.ok) throw new Error(r.status === 409 ? t('files.hostAsleep') : t('files.downloadFailed'))
  const blob = await r.blob()
  const type = mimeFor(fileName)
  return { uri: URL.createObjectURL(blob.type === type ? blob : new Blob([blob], { type })), name: fileName, type, size: blob.size }
}

const SAVE_DIR_KEY = 'file-save-dir'

/** iPhone: the share sheet (Save to Files and the rest). Android: a folder picked once. False when backed out. */
export async function saveToPhone(file: PickedFile): Promise<boolean> {
  if (Platform.OS === 'ios') {
    await Share.share({ url: file.uri })
    return true
  }
  const SAF = FileSystem.StorageAccessFramework
  const b64 = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 })
  const write = async (dir: string) => {
    // Some Android providers do not infer a filename extension from text/markdown.
    const name = file.type === 'text/markdown' ? file.name : file.name.replace(/\.[^.]+$/, '')
    const target = await SAF.createFileAsync(dir, name, file.type)
    await FileSystem.writeAsStringAsync(target, b64, { encoding: FileSystem.EncodingType.Base64 })
  }
  const known = readCache<string>(SAVE_DIR_KEY)
  if (known) {
    try {
      await write(known)
      return true
    } catch {
      // Permission gone or folder removed: ask again.
    }
  }
  const pick = await SAF.requestDirectoryPermissionsAsync()
  if (!pick.granted) return false
  await write(pick.directoryUri)
  writeCache(SAVE_DIR_KEY, pick.directoryUri)
  return true
}

/** Open it in another app: the share sheet on iPhone, "Open with" on Android. */
export async function openInOtherApp(file: PickedFile): Promise<void> {
  if (Platform.OS === 'ios') {
    await Share.share({ url: file.uri })
    return
  }
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: await FileSystem.getContentUriAsync(file.uri),
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
    type: file.type,
  })
}
