import { useSyncExternalStore } from 'react'

/**
 * A message whose text is being selected. The chat list is drawn flipped (newest at the
 * bottom), and Android's text selection inside a flipped list misplaces its handles and
 * scrolls the list on its own. So the message is lifted onto a plain layer over the chat,
 * at the same place on screen (see SelectionLayer), and selected there.
 */
export interface TextSelection {
  text: string
  /** Where the bubble is in the window, so the layer draws it in the same place. */
  x: number
  y: number
  width: number
  bg: string
  border: string | null
  color: string
}

let current: TextSelection | null = null
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

export function startTextSelection(s: TextSelection): void {
  current = s
  changed()
}

export function endTextSelection(): void {
  if (!current) return
  current = null
  changed()
}

export function getTextSelection(): TextSelection | null {
  return current
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useTextSelection(): TextSelection | null {
  return useSyncExternalStore(subscribe, () => current)
}
