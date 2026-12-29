import { useEffect } from 'react'
import { usePathname } from 'expo-router'
import { noteCurrentPath } from './chatOpen'

/** Keeps src/chatOpen.ts told which screen is on show, so a chat tap can tell it went nowhere. */
export function ChatOpenPathTracker() {
  const path = usePathname()
  useEffect(() => noteCurrentPath(path), [path])
  return null
}
