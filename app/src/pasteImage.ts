import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { Platform } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import * as FileSystem from 'expo-file-system/legacy'
import { base64Bytes } from './base64'
import { PHOTO_FILE_BYTES, PHOTO_QUALITY } from './pickFile'
import type { PickedFile } from './types'
import { ShareIntake, type PastedRaw } from '../modules/share-intake'

export { base64Bytes }

/** The base64 part of a `data:` URI (or the string itself when it has no header). */
export function base64Of(data: string): string {
  const comma = data.startsWith('data:') ? data.indexOf(',') : -1
  return comma >= 0 ? data.slice(comma + 1) : data
}

export type PasteResult = { ok: true; file: PickedFile } | { ok: false; reason: 'empty' | 'too_large' | 'failed' }

/** The copied picture, saved to a file so it sends like a picked photo. */
export async function pasteImageFile(now = Date.now()): Promise<PasteResult> {
  try {
    const img = await Clipboard.getImageAsync({ format: 'jpeg', jpegQuality: PHOTO_QUALITY })
    if (!img?.data) return { ok: false, reason: 'empty' }
    const b64 = base64Of(img.data)
    const size = base64Bytes(b64)
    if (size > PHOTO_FILE_BYTES) return { ok: false, reason: 'too_large' }
    const name = `pasted-${now}.jpg`
    // The Mac app has no cache folder; the picture's data URI uploads as it is (src/api.ts).
    if (Platform.OS === 'web') return { ok: true, file: { uri: `data:image/jpeg;base64,${b64}`, name, type: 'image/jpeg', size } }
    const uri = `${FileSystem.cacheDirectory}${name}`
    await FileSystem.writeAsStringAsync(uri, b64, { encoding: FileSystem.EncodingType.Base64 })
    return { ok: true, file: { uri, name, type: 'image/jpeg', size } }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/**
 * Whether a picture is on the clipboard, for the "Paste copied image" choice in the
 * + menu. Android's text field pastes text only, so a copied screenshot needs its
 * own way in. Only the clipboard's type is read until the person picks it, so the
 * phone shows no "pasted" notice. Offered in the menu, not as a bar over the
 * composer: a picture copied days ago stays on the clipboard, and a bar kept
 * coming back in every chat.
 */
export function useClipboardImage(enabled: boolean) {
  const [available, setAvailable] = useState(false)
  // Resolves once known, so the + menu can open with the right choices instead of one popping in late.
  const check = useCallback(async (): Promise<void> => {
    if (!enabled) return
    setAvailable(await Clipboard.hasImageAsync().catch(() => false))
  }, [enabled])
  useEffect(() => {
    void check()
  }, [check])
  return { available: enabled && available, recheck: check }
}

/** The first usable picture of a paste from the phone's Paste menu or a keyboard. */
export function pastedResult(raw: PastedRaw | null | undefined): PasteResult {
  const files = raw?.files ?? []
  const ok = files.find((f) => f.uri && !f.tooLarge)
  if (ok?.uri) return { ok: true, file: { uri: ok.uri, name: ok.name, type: ok.type, size: ok.size } }
  if (files.some((f) => f.tooLarge)) return { ok: false, reason: 'too_large' }
  return { ok: false, reason: files.length ? 'failed' : 'empty' }
}

let watching = false

/**
 * A picture pasted into the message box with the phone's own Paste (or a keyboard's
 * picture insert), for the chat on screen. React Native's text box keeps only text, so the
 * picture comes from the native side (APKs from 0.5.2, Android 12+); older builds simply
 * never call this.
 */
export function usePastedPicture(onPaste: (r: PasteResult) => void): void {
  const cb = useRef(onPaste)
  cb.current = onPaste
  useFocusEffect(
    useCallback(() => {
      if (!ShareIntake?.watchPaste) return
      if (!watching) watching = ShareIntake.watchPaste() === true
      const sub = ShareIntake.addListener('onPasteImage', (e) => {
        const r = pastedResult(e)
        if (r.ok || r.reason !== 'empty') cb.current(r)
      })
      return () => sub.remove()
    }, []),
  )
}
