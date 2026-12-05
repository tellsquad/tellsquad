import { useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'
import type { PushData } from './types'

function hasDesktopWindow(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined' && 'botInboxDesktop' in window
}

// Android keeps AppState active under the notification shade. Observe window focus
// even between screens, so opening a transcript there cannot publish a read.
let androidFocused = true
const focusListeners = new Set<() => void>()
if (Platform.OS === 'android') {
  for (const event of ['blur', 'focus'] as const) {
    AppState.addEventListener(event, () => {
      androidFocused = event === 'focus'
      for (const listener of focusListeners) listener()
    })
  }
}

export function canReadConversation(): boolean {
  if (Platform.OS !== 'web') return AppState.currentState === 'active' && androidFocused
  return !hasDesktopWindow() || (document.visibilityState !== 'hidden' && document.hasFocus())
}

function subscribeToWindowFocus(listener: () => void): () => void {
  if (Platform.OS !== 'web') {
    const subscription = AppState.addEventListener('change', listener)
    focusListeners.add(listener)
    return () => {
      subscription.remove()
      focusListeners.delete(listener)
    }
  }
  if (!hasDesktopWindow()) return () => {}
  document.addEventListener('visibilitychange', listener)
  window.addEventListener('focus', listener)
  window.addEventListener('blur', listener)
  return () => {
    window.removeEventListener('focus', listener)
    window.removeEventListener('blur', listener)
    document.removeEventListener('visibilitychange', listener)
  }
}

/** An open conversation counts as read again when its Mac window returns to the foreground. */
export function useConversationWindowFocus(): boolean {
  return useSyncExternalStore(subscribeToWindowFocus, canReadConversation, () => true)
}

/**
 * Which conversation is on screen right now. A reply push for that same chat
 * would only repeat what the user is already reading, so it is not shown.
 */
let current: { type: 'chat'; key: string; session?: string } | { type: 'group'; groupId: string } | null = null

export function setViewing(v: typeof current): () => void {
  current = v
  return () => {
    if (current === v) current = null
  }
}

export function isViewing(data: PushData | null | undefined): boolean {
  if (!current || !data) return false
  // Another session of the same bot answering is news, not what is on screen.
  if (current.type === 'chat') return data.type === 'chat' && data.key === current.key && (!data.session || !current.session || data.session === current.session)
  return data.type === 'group' && data.groupId === current.groupId
}
