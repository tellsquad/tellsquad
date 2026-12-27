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

/** The chat composer's field id: a paste in it is the chat's, like one with no field in focus. */
export const COMPOSER_FIELD_ID = 'chat-composer-field'

type Target = { tagName?: string; isContentEditable?: boolean; id?: string } | null
/**
 * Whether a paste or drop is the chat's to take. Not while any dialog is open (a report note,
 * the community rules, a confirm: a screenshot pasted there must not be staged in the chat
 * behind it), and not when it lands in another field than the composer.
 */
export function chatTakesFiles(target: Target, dialogOpen: boolean): boolean {
  if (dialogOpen) return false
  const tag = (target?.tagName ?? '').toLowerCase()
  const field = tag === 'input' || tag === 'textarea' || !!target?.isContentEditable
  return !field || target?.id === COMPOSER_FIELD_ID
}

// react-native-web marks a Modal aria-modal from its first frame but adds role="dialog" only once
// its fade has finished: either one counts, so a paste while a sheet is still opening is left alone.
const dialogOpen = () => !!document.querySelector('[aria-modal="true"], [role="dialog"]')
const asTarget = (t: EventTarget | null): Target => (t && typeof t === 'object' && 'tagName' in t ? (t as HTMLElement) : null)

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
        if (!chatTakesFiles(asTarget(e.target), dialogOpen())) return
        const files = filesFromList(e.clipboardData?.files)
        if (!files.length) return
        e.preventDefault()
        cb.current(files)
      }
      // Without this the window refuses the drop.
      const onOver = (e: DragEvent) => {
        if (!hasFiles(e) || !chatTakesFiles(asTarget(e.target), dialogOpen())) return
        e.preventDefault()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      }
      const onDrop = (e: DragEvent) => {
        if (!hasFiles(e) || !chatTakesFiles(asTarget(e.target), dialogOpen())) return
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
