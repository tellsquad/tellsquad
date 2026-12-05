import { Platform } from 'react-native'
import * as FileSystem from 'expo-file-system/legacy'
import type { Api } from './api'
import { mimeFor } from './fileBots'
import { splitNote, whileStarting } from './savedChat'

/**
 * "Save to Saved" on a message: its text becomes a note and each of its files is copied
 * into the Saved chat, labelled with the chat it came from. A file is downloaded with the
 * app's own sign-in (or taken from the phone, while it is still sending) and uploaded again,
 * so the Saved chat keeps its own copy after the message is gone.
 */

export type SaveFile = { name: string; url?: string; localUri?: string }
export type SaveParts = { text: string; files: SaveFile[] }

export const hasSomethingToSave = (parts: SaveParts): boolean => parts.text.trim() !== '' || parts.files.length > 0

export async function saveMessage(
  api: Api,
  headers: Record<string, string> | undefined,
  fileBotId: string,
  parts: SaveParts,
  source: string,
  onWait: () => void,
): Promise<{ saved: number; failed: string[] }> {
  let saved = 0
  const failed: string[] = []
  // A long message becomes several notes, in order, rather than losing its end.
  for (const piece of splitNote(parts.text)) {
    try {
      await api.addFileBotNote(fileBotId, piece, source)
      saved++
    } catch (e) {
      failed.push(e instanceof Error ? e.message : String(e))
      break
    }
  }
  for (const f of parts.files) {
    let temp: string | null = null
    try {
      let uri = f.localUri ?? null
      if (!uri && f.url && FileSystem.cacheDirectory) {
        temp = `${FileSystem.cacheDirectory}saving-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        const res = await FileSystem.downloadAsync(f.url, temp, { headers })
        if (res.status !== 200) throw new Error(`${f.name}: download failed (${res.status})`)
        uri = res.uri
      }
      if (!uri) throw new Error(`${f.name}: nothing to save`)
      const local = uri
      // The upload's time allowance follows the file's size (a 100 MB file needs far longer than 10 MB).
      const size = Platform.OS === 'web' ? null : await FileSystem.getInfoAsync(local).then((i) => (i.exists && typeof i.size === 'number' ? i.size : null)).catch(() => null)
      await whileStarting(() => api.uploadFileBotFile(fileBotId, { uri: local, name: f.name, type: mimeFor(f.name), size }, source), onWait)
      saved++
    } catch (e) {
      failed.push(e instanceof Error ? e.message : String(e))
    } finally {
      if (temp) await FileSystem.deleteAsync(temp, { idempotent: true }).catch(() => undefined)
    }
  }
  return { saved, failed }
}
