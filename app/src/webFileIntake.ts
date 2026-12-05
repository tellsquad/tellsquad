import { useCallback, useRef } from 'react'
import { Platform } from 'react-native'
import { useFocusEffect } from 'expo-router'
import type { PickedFile } from './types'

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/**
 * Files from a paste or a drop, as picked files. A pasted screenshot arrives as a nameless
 * "image.png"; it gets a dated name so two pastes are told apart.
 */
export function filesFromList(list: ArrayLike<File> | null | undefined, now = Date.now()): PickedFile[] {
  const out: PickedFile[] = []
  const files = list ? Array.from(list) : []
  files.forEach((f, i) => {
    const type = f.type || 'application/octet-stream'
    const generic = !f.name || /^image\.(png|jpe?g|gif|webp)$/i.test(f.name)
    const name = generic ? `pasted-${now}${files.length > 1 ? `-${i + 1}` : ''}.${EXT[type] ?? 'png'}` : f.name
    out.push({ uri: URL.createObjectURL(f), name, type, size: f.size })
  })
  return out
}

function hasFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files')
}

/**
 * The Mac app (web build): a picture pasted with Cmd+V, or files dragged onto the window,
 * go to the chat on screen like picked files. Text pastes are left alone. The phone has its
 * own native paste (pasteImage.ts); this does nothing there.
 */
export function useWebFileIntake(onFiles: (files: PickedFile[]) => void): void {
  const cb = useRef(onFiles)
  cb.current = onFiles
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined
      const onPaste = (e: ClipboardEvent) => {
        const files = filesFromList(e.clipboardData?.files)
        if (!files.length) return
        e.preventDefault()
        cb.current(files)
      }
      // Without this the window refuses the drop.
      const onOver = (e: DragEvent) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      }
      const onDrop = (e: DragEvent) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        const files = filesFromList(e.dataTransfer?.files)
        if (files.length) cb.current(files)
      }
      document.addEventListener('paste', onPaste)
      document.addEventListener('dragover', onOver)
      document.addEventListener('drop', onDrop)
      return () => {
        document.removeEventListener('paste', onPaste)
        document.removeEventListener('dragover', onOver)
        document.removeEventListener('drop', onDrop)
      }
    }, []),
  )
}
