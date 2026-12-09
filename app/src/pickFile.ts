import { base64Bytes } from './base64'
import type { PickedFile } from './types'
import { setUpdateHold } from './updateHold'
import { t } from './i18n'

const MB = 1024 * 1024

/**
 * Largest file a chat or group message carries: "100 MB". Cloudflare refuses any
 * upload over 100 MiB including the form around the file, so 256 KiB is left for
 * that (server TELLSQUAD_UPLOAD_MAX_BYTES). Also the most one group send carries in all.
 */
export const MAX_FILE_BYTES = 100 * MB - 256 * 1024

/** A coding chat takes files up to 10 MB (server CODING_CHAT_FILE_BYTES). */
export const CODING_FILE_BYTES = 10 * MB

/** A chat background, or a picture pasted from the clipboard (held in memory as text): 10 MB. */
export const PHOTO_FILE_BYTES = 10 * MB

/** "100" for MAX_FILE_BYTES, "10" for the others: the limit as people read it. */
export const limitMb = (bytes: number): number => Math.round(bytes / MB)

/** Most files one message carries (several photos picked together); the server takes 10. */
export const MAX_FILES_PER_MESSAGE = 10

/** JPEG quality for photos sent from the phone: a screenshot drops from MBs to a few hundred KB. */
export const PHOTO_QUALITY = 0.7

/**
 * How long an upload may take: two minutes, or longer for a big file on a slow
 * connection (8 KB/s), up to thirty. A flat limit failed photos on a weak mobile signal.
 * An unknown size is taken as 10 MB, the usual file (a 100 MB guess would make a
 * stalled upload of a small file wait half an hour).
 */
export function uploadTimeoutMs(size: number | null): number {
  const bySize = Math.ceil((size ?? 10 * MB) / 8_192) * 1000
  return Math.min(1_800_000, Math.max(120_000, bySize))
}

/** A picture that is sent as JPEG instead: PNG screenshots and the like (not GIFs, which may move). */
export function sendsAsJpeg(type: string): boolean {
  return /^image\/(png|webp|heic|heif)$/i.test(type)
}

/** "Screenshot_2026.png" -> "Screenshot_2026.jpg". */
export function jpegName(name: string): string {
  return /\.[A-Za-z0-9]{1,5}$/.test(name) ? name.replace(/\.[A-Za-z0-9]{1,5}$/, '.jpg') : `${name}.jpg`
}

export type PickResult =
  | { ok: true; file: PickedFile }
  | { ok: false; reason: 'too_large'; file: PickedFile }
  | { ok: false; reason: 'cancelled' | 'unavailable' | 'denied' }

/** Camera access was refused, so no photo can be taken. */
class CameraDenied extends Error {}

/**
 * Pick a photo from the library or any file. The picker modules are loaded
 * lazily, so a build without them (an older APK) reports 'unavailable'
 * instead of crashing.
 */
export async function pickFile(kind: 'logo' | 'wallpaper' | 'photo' | 'camera' | 'file'): Promise<PickResult> {
  let file: PickedFile | null
  // The system picker puts the app in the background: no update restart meanwhile.
  setUpdateHold('picker', true)
  try {
    if (kind === 'photo' || kind === 'wallpaper' || kind === 'logo') file = await pickPhoto(kind)
    else file = kind === 'camera' ? await takePhoto() : await pickDocument()
  } catch (e) {
    return { ok: false, reason: e instanceof CameraDenied ? 'denied' : 'unavailable' }
  } finally {
    setUpdateHold('picker', false)
  }
  if (!file) return { ok: false, reason: 'cancelled' }
  const limit = kind === 'logo' ? 5 * MB : kind === 'wallpaper' ? PHOTO_FILE_BYTES : MAX_FILE_BYTES
  if (file.size !== null && file.size > limit) return { ok: false, reason: 'too_large', file }
  return { ok: true, file }
}

/**
 * `added` appended to `current`, at most MAX_FILES_PER_MESSAGE, with a name already
 * taken made unique ("IMG_1.jpg" -> "IMG_1 (2).jpg"): the group shows each file by its name.
 */
export function addFiles(current: PickedFile[], added: PickedFile[]): PickedFile[] {
  const out = [...current]
  const taken = new Set(current.map((f) => f.name))
  for (const f of added) {
    if (out.length >= MAX_FILES_PER_MESSAGE) break
    let name = f.name
    for (let i = 2; taken.has(name); i++) name = f.name.replace(/(\.[A-Za-z0-9]{1,5})?$/, (ext) => ` (${i})${ext}`)
    taken.add(name)
    out.push(name === f.name ? f : { ...f, name })
  }
  return out
}

export type PickManyResult =
  | { ok: true; files: PickedFile[]; tooLarge: PickedFile[] }
  | { ok: false; reason: 'cancelled' | 'unavailable' | 'denied' }

/**
 * Up to `max` photos or files at once (the camera still takes one). Files over
 * `maxBytes` come back apart, in `tooLarge`, so the rest can still be sent.
 */
export async function pickFiles(kind: 'photo' | 'camera' | 'file', max: number, maxBytes = MAX_FILE_BYTES): Promise<PickManyResult> {
  let files: PickedFile[]
  setUpdateHold('picker', true)
  try {
    if (kind === 'photo') files = await pickPhotos(max)
    else if (kind === 'camera') {
      const one = await takePhoto()
      files = one ? [one] : []
    } else files = await pickDocumentList(max)
  } catch (e) {
    return { ok: false, reason: e instanceof CameraDenied ? 'denied' : 'unavailable' }
  } finally {
    setUpdateHold('picker', false)
  }
  if (!files.length) return { ok: false, reason: 'cancelled' }
  const tooLarge = files.filter((f) => f.size !== null && f.size > maxBytes)
  return { ok: true, files: files.filter((f) => !tooLarge.includes(f)), tooLarge }
}

/** Bytes of these files together (an unknown size counts as 0). */
export const totalBytes = (files: PickedFile[]): number => files.reduce((n, f) => n + (f.size ?? 0), 0)

/**
 * `added` split into what still fits beside `current` within `maxBytes` in all,
 * kept in order, and what does not (a group send is one upload, capped as a whole).
 */
export function fitTotal(current: PickedFile[], added: PickedFile[], maxBytes = MAX_FILE_BYTES): { fits: PickedFile[]; left: PickedFile[] } {
  let room = maxBytes - totalBytes(current)
  const fits: PickedFile[] = []
  const left: PickedFile[] = []
  for (const f of added) {
    const size = f.size ?? 0
    if (size <= room) {
      fits.push(f)
      room -= size
    } else left.push(f)
  }
  return { fits, left }
}

/** Files cut into uploads of at most `maxCount` files and `maxBytes` in all, in order. */
export function batchFiles<T extends { size: number | null }>(files: T[], maxCount: number, maxBytes = MAX_FILE_BYTES): T[][] {
  const out: T[][] = []
  let cur: T[] = []
  let bytes = 0
  for (const f of files) {
    const size = f.size ?? 0
    if (cur.length && (cur.length >= maxCount || bytes + size > maxBytes)) {
      out.push(cur)
      cur = []
      bytes = 0
    }
    cur.push(f)
    bytes += size
  }
  if (cur.length) out.push(cur)
  return out
}

async function pickPhotos(max: number): Promise<PickedFile[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImagePicker = require('expo-image-picker') as typeof import('expo-image-picker')
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: PHOTO_QUALITY,
    base64: true,
    allowsMultipleSelection: max > 1,
    selectionLimit: max,
    orderedSelection: true,
  })
  if (r.canceled) return []
  const out: PickedFile[] = []
  for (const a of (r.assets ?? []).slice(0, max)) {
    const f = await photoFromAsset(a)
    if (f) out.push(f)
  }
  return out
}

async function pickDocumentList(max: number): Promise<PickedFile[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker')
  const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: max > 1 })
  if (r.canceled || !r.assets?.length) return []
  return r.assets.slice(0, max).map((a) => ({ uri: a.uri, name: a.name || 'file', type: a.mimeType || 'application/octet-stream', size: a.size ?? null }))
}

async function pickPhoto(kind: 'photo' | 'wallpaper' | 'logo'): Promise<PickedFile | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImagePicker = require('expo-image-picker') as typeof import('expo-image-picker')
  // Attachments use a compressed copy for sending. A wallpaper stays on this device.
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: kind === 'wallpaper' ? 1 : PHOTO_QUALITY,
    base64: kind !== 'wallpaper',
  })
  // Keep transparent logos intact. Use the picker's JPEG for native HEIC/HEIF originals.
  if (kind === 'logo' && !r.canceled && r.assets[0]) {
    const asset = r.assets[0]
    const heic = /^image\/hei[cf]$/i.test(asset.mimeType ?? '') || /\.hei[cf](?:$|[?#])/i.test(asset.fileName || asset.uri)
    if (heic) return photoFromAsset({ ...asset, mimeType: 'image/heic' })
    let fileSize = asset.fileSize
    if (asset.uri.startsWith('file://')) {
      // Android can report the gallery original's size for a smaller exported file.
      const fs = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy')
      const info = await fs.getInfoAsync(asset.uri).catch(() => null)
      fileSize = info?.exists ? info.size : undefined
    }
    return photoFromAsset({ ...asset, base64: null, fileSize })
  }
  return photoFromPicker(r)
}

async function takePhoto(): Promise<PickedFile | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImagePicker = require('expo-image-picker') as typeof import('expo-image-picker')
  const perm = await ImagePicker.requestCameraPermissionsAsync()
  if (!perm.granted) throw new CameraDenied()
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: PHOTO_QUALITY, base64: true })
  return photoFromPicker(r)
}

async function photoFromPicker(r: import('expo-image-picker').ImagePickerResult): Promise<PickedFile | null> {
  const a = r.canceled ? null : r.assets?.[0]
  return a ? photoFromAsset(a) : null
}

async function photoFromAsset(a: import('expo-image-picker').ImagePickerAsset): Promise<PickedFile | null> {
  const type = a.mimeType || 'image/jpeg'
  const ext = type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg'
  const name = a.fileName || `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`
  if (a.base64 && sendsAsJpeg(type)) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy')
      const jpg = jpegName(name)
      // Several photos converted in one go need names of their own.
      const uri = `${FileSystem.cacheDirectory}send-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${jpg.replace(/[^\w.-]/g, '_')}`
      await FileSystem.writeAsStringAsync(uri, a.base64, { encoding: FileSystem.EncodingType.Base64 })
      return { uri, name: jpg, type: 'image/jpeg', size: base64Bytes(a.base64) }
    } catch {
      // Fall back to the picture as picked.
    }
  }
  return { uri: a.uri, name, type, size: a.fileSize ?? null }
}

/** Up to `max` files at once, any size (the caller checks its own limit). Null when cancelled. */
export async function pickDocuments(max = 20): Promise<PickedFile[] | null> {
  setUpdateHold('picker', true)
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker')
    const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true })
    if (r.canceled || !r.assets?.length) return null
    return r.assets.slice(0, max).map((a) => ({ uri: a.uri, name: a.name || 'file', type: a.mimeType || 'application/octet-stream', size: a.size ?? null }))
  } finally {
    setUpdateHold('picker', false)
  }
}

async function pickDocument(): Promise<PickedFile | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker')
  const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false })
  const a = r.canceled ? null : r.assets?.[0]
  if (!a) return null
  return { uri: a.uri, name: a.name || 'file', type: a.mimeType || 'application/octet-stream', size: a.size ?? null }
}

export function isImageName(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|heic|heif)$/i.test(name)
}

/** "report.pdf is 142.0 MB. Files must be under 100 MB." */
export function tooLargeMessage(file: PickedFile, maxBytes = MAX_FILE_BYTES): string {
  const limit = limitMb(maxBytes)
  if (file.size === null) return t('file.tooLargeUnknown', { name: file.name, limit })
  return t('file.tooLarge', { name: file.name, size: (file.size / MB).toFixed(1), limit })
}

/** What to tell the person when picking did not give a file (null: nothing to say, e.g. cancelled). */
export function pickFailureText(kind: 'photo' | 'camera' | 'file', reason: 'cancelled' | 'unavailable' | 'denied'): string | null {
  if (reason === 'cancelled') return null
  if (reason === 'denied') return t('file.cameraDenied')
  return kind === 'camera' ? t('file.cameraFailed') : t('file.needsUpdate')
}
