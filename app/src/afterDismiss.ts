import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'

/**
 * Close a modal, then do something that shows a new screen (a picker, the camera, another
 * modal, an alert). iOS refuses to present anything while a modal is still being dismissed,
 * and the new screen silently never appears; so there the follow-up waits for the modal's
 * onDismiss, with a fallback in case that is never reported. Android runs it at once.
 *
 * Pass `onDismiss` to the Modal. Each follow-up runs exactly once, and a newer one replaces an
 * older one that has not run yet, along with its fallback.
 */
export function useAfterDismiss(onClose: () => void, fallbackMs = 700) {
  const pending = useRef<(() => void) | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const run = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const next = pending.current
    pending.current = null
    next?.()
  }
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])
  const closeThen = (next: () => void) => {
    if (Platform.OS !== 'ios') {
      onClose()
      next()
      return
    }
    if (timer.current) clearTimeout(timer.current)
    pending.current = next
    onClose()
    timer.current = setTimeout(run, fallbackMs)
  }
  return { closeThen, onDismiss: run }
}
