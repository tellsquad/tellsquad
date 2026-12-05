import * as Clipboard from 'expo-clipboard'
import * as FileSystem from 'expo-file-system/legacy'
import * as IntentLauncher from 'expo-intent-launcher'
import { Platform, Share } from 'react-native'
import { readCache, writeCache } from './cache'
import { t } from './i18n'

/**
 * What the full-screen picture offers: copy it, save it, open it in another app.
 * Only modules the installed app already has, so this ships as an update:
 * - Copy puts the picture itself on the clipboard.
 * - Save, on iPhone, opens the share sheet (Save Image puts it in Photos; AirDrop,
 *   Messages and the rest are there too). On Android it writes the file into a
 *   folder the person picks once (the system's folder picker), remembered after.
 * - Open with (Android) hands it to another app, e.g. Photos, to edit or share.
 */

export type ImageSrc = {
  uri: string
  headers?: Record<string, string>
  /**
   * A smaller copy of the same picture (a file on this device, or a link for the small copy):
   * the viewer shows it at once and swaps in the full picture when that has downloaded.
   */
  preview?: string
}

const EXT_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
}
const TYPE_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic' }

/** A file name the phone accepts, with the picture's extension. */
export function imageFileName(name: string, contentType?: string | null): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 80) || 'image'
  if (/\.(jpe?g|png|gif|webp|heic)$/i.test(base)) return base
  const ext = EXT_BY_TYPE[(contentType ?? '').split(';')[0].trim().toLowerCase()] ?? 'jpg'
  return `${base}.${ext}`
}

export function imageType(fileName: string): string {
  return TYPE_BY_EXT[fileName.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/jpeg'
}

export type LocalImage = { uri: string; name: string; type: string }

/** The picture as a file on the phone (fetched once, signed in as the app is). */
export async function localImage(src: ImageSrc, name: string): Promise<LocalImage> {
  if (src.uri.startsWith('file://')) {
    const fileName = imageFileName(name || src.uri.split('/').pop() || 'image')
    return { uri: src.uri, name: fileName, type: imageType(fileName) }
  }
  const dir = `${FileSystem.cacheDirectory}viewer/`
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined)
  const tmp = `${dir}${Date.now()}`
  const r = await FileSystem.downloadAsync(src.uri, tmp, { headers: src.headers })
  if (r.status !== 200) {
    await FileSystem.deleteAsync(tmp, { idempotent: true })
    throw new Error(t('image.fetchFailed'))
  }
  const type = r.headers['content-type'] ?? r.headers['Content-Type'] ?? null
  const fileName = imageFileName(name, type)
  const uri = `${dir}${Date.now()}-${fileName}`
  await FileSystem.moveAsync({ from: tmp, to: uri })
  return { uri, name: fileName, type: imageType(fileName) }
}

export async function copyImage(img: LocalImage): Promise<void> {
  const b64 = await FileSystem.readAsStringAsync(img.uri, { encoding: FileSystem.EncodingType.Base64 })
  await Clipboard.setImageAsync(b64)
}

const SAVE_DIR_KEY = 'image-save-dir'

/** True once saved; false when the person backed out of the folder picker. */
export async function saveImage(img: LocalImage): Promise<boolean> {
  if (Platform.OS === 'ios') {
    await Share.share({ url: img.uri })
    return true
  }
  const SAF = FileSystem.StorageAccessFramework
  const b64 = await FileSystem.readAsStringAsync(img.uri, { encoding: FileSystem.EncodingType.Base64 })
  const write = async (dir: string) => {
    const target = await SAF.createFileAsync(dir, img.name.replace(/\.[^.]+$/, ''), img.type)
    await FileSystem.writeAsStringAsync(target, b64, { encoding: FileSystem.EncodingType.Base64 })
  }
  // The folder picked last time, while the phone still lets the app write there.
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

/** Android: open it in another app (Photos, an editor) to share or edit it there. */
export async function openImageWith(img: LocalImage): Promise<void> {
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: await FileSystem.getContentUriAsync(img.uri),
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
    type: img.type,
  })
}
