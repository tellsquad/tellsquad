import { Platform, Share } from 'react-native'
import * as FileSystem from 'expo-file-system/legacy'
import * as Crypto from 'expo-crypto'
import { downloadBlobUrl } from './desktopDownload'
import { request, type Account, type Message } from './independent'

// Untrusted servers supply both bytes and metadata. Never navigate to a URL,
// open an attachment automatically or use the supplied name as a path.
export function downloadName(input: string) {
  const name = input.replace(/[^\p{L}\p{N} ._()-]/gu, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 64)
  const safe = !name || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? 'attachment' : name
  return /\.(pdf|txt|png|jpe?g|gif|webp|mp3|wav|m4a|mp4|mov)$/i.test(safe) ? safe : safe + '.bin'
}

export async function downloadAttachment(session: Account, room: string, message: Message, current: () => boolean) {
  if (!message.file || !current()) return
  const { contentBase64 } = await request(session, 'download', { room, seq: message.seq })
  if (!current()) return
  const name = downloadName(message.file.name)
  const padding = contentBase64.endsWith('==') ? 2 : contentBase64.endsWith('=') ? 1 : 0
  if (contentBase64.length / 4 * 3 - padding !== message.file.size) throw Error('Invalid attachment')
  if (Platform.OS === 'web') {
    const bytes = Uint8Array.from(atob(contentBase64), (char) => char.charCodeAt(0))
    const blob = new Blob([bytes.buffer], { type: 'application/octet-stream' })
    downloadBlobUrl(URL.createObjectURL(blob), name)
    return
  }
  const encoding = FileSystem.EncodingType.Base64
  if (Platform.OS === 'android') {
    const saf = FileSystem.StorageAccessFramework
    const result = await saf.requestDirectoryPermissionsAsync()
    if (!result.granted || !current()) return
    const uri = await saf.createFileAsync(result.directoryUri, name, 'application/octet-stream')
    if (current()) await FileSystem.writeAsStringAsync(uri, contentBase64, { encoding })
    return
  }
  if (!FileSystem.cacheDirectory) throw Error('Cache unavailable')
  const dir = FileSystem.cacheDirectory + Crypto.randomUUID() + '/'
  const url = dir + encodeURIComponent(name)
  await FileSystem.makeDirectoryAsync(dir)
  try {
    if (!current()) return
    await FileSystem.writeAsStringAsync(url, contentBase64, { encoding })
    if (current()) await Share.share({ url })
  } finally {
    await FileSystem.deleteAsync(dir, { idempotent: true })
  }
}
