import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useFocusEffect } from 'expo-router'
import { readCache, writeCache } from './cache'

/**
 * What was typed in a chat and not sent. Leaving the chat (to look something up in another
 * one) and coming back finds the words still there, as in any messenger; before, they were gone.
 * Kept in memory while the app runs, and saved to the phone when typing pauses, so they
 * also survive the app being closed. Signing out clears them with the rest (clearDrafts).
 */
const drafts = new Map<string, string>()
const MAX_DRAFT = 10_000

export function readDraft(id: string): string {
  return drafts.get(id) ?? readCache<string>(`draft:${id}`) ?? ''
}

export function keepDraft(id: string, text: string) {
  if (text.trim()) drafts.set(id, text.slice(0, MAX_DRAFT))
  else drafts.set(id, '')
}

/** Saves the draft to the phone (or removes the saved one, once sent or erased). */
export function saveDraft(id: string) {
  const text = drafts.get(id)
  if (text === undefined) return
  writeCache(`draft:${id}`, text)
  if (!text) drafts.delete(id)
}

export function clearDrafts() {
  drafts.clear()
}

/**
 * The composer's text for chat `id`, kept as above. `id` empty: a plain state.
 * The Mac app keeps one screen while switching chats, so the text is held with the chat it
 * belongs to: a setter from the chat left behind (a failed send putting its caption back)
 * writes that chat's draft, never the one now on screen.
 */
export function useDraft(id: string): [string, Dispatch<SetStateAction<string>>] {
  const [held, setHeld] = useState(() => ({ id, text: id ? readDraft(id) : '' }))
  const now = held.id === id ? held : { id, text: id ? readDraft(id) : '' }
  if (now !== held) setHeld(now)
  // The chat this screen shows, once drawn; none after it closes. A setter called outside that
  // (a send failing after the chat was left) writes the draft itself, not the screen.
  const onScreen = useRef('')
  useLayoutEffect(() => {
    onScreen.current = id
    // Leaving the chat (or closing the screen): what waits to be saved is saved now.
    return () => {
      onScreen.current = ''
      if (id) saveDraft(id)
    }
  }, [id])
  // The same chat can be open on two screens (one from a notification, over the other): coming
  // back to this one shows the draft as it is now, not words already sent from the other.
  useFocusEffect(
    useCallback(() => {
      if (id) setHeld((h) => (h.id === id && h.text !== readDraft(id) ? { id, text: readDraft(id) } : h))
    }, [id]),
  )
  const text = now.text
  useEffect(() => {
    // Opening a chat and typing nothing writes nothing.
    if (!id || text === readDraft(id)) return undefined
    keepDraft(id, text)
    // Sent or erased: forgotten at once, or closing the app right after brought it back.
    if (!text.trim()) return saveDraft(id)
    // Else saved once typing pauses: the app being closed (or the Mac window reloaded) never
    // closes the screen first, so waiting for that would lose the words.
    const timer = setTimeout(() => saveDraft(id), 600)
    return () => clearTimeout(timer)
  }, [id, text])
  const setText = useCallback<Dispatch<SetStateAction<string>>>(
    (next) => {
      const apply = (prev: string) => (typeof next === 'function' ? next(prev) : next)
      if (onScreen.current !== id) {
        if (!id) return
        keepDraft(id, apply(readDraft(id)))
        saveDraft(id)
        return
      }
      setHeld((h) => {
        if (h.id !== id) return h
        const value = apply(h.text)
        return value === h.text ? h : { id, text: value }
      })
    },
    [id],
  )
  return [text, setText]
}
