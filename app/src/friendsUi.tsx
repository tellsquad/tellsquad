import { useState } from 'react'
import { useApi } from './auth'
import { useLoad } from './hooks'
import { Avatar } from './ui'
import type { FriendsList } from './types'

const PERSON_COLORS = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626']

/** One steady colour per person, so a friend looks the same on every screen. */
export function personColor(userId: string): string {
  let h = 0
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0
  return PERSON_COLORS[h % PERSON_COLORS.length]
}

/** "@id" under a name, or nothing when the name already is that ID (no account name). */
export function handleLine(name: string, handle: string): string {
  return !handle || name === `@${handle}` ? '' : `@${handle}`
}

export function personLetter(name: string): string {
  // "@user1234" (someone without an account name) reads as U, not @.
  const ch = Array.from(name.trim().replace(/^@+/, ''))[0] ?? '?'
  return ch.toUpperCase()
}

export function PersonAvatar({ userId, name, size = 36 }: { userId: string; name: string; size?: number }) {
  return <Avatar letter={personLetter(name)} color={personColor(userId)} size={size} />
}

/**
 * My friends, requests and Bot Inbox ID. Polled while a screen that shows them is open;
 * a server from before friends answers 404, which reads as "no friends yet".
 */
export function useFriends(pollMs?: number) {
  const api = useApi()
  // A server without friends (404) is told apart from "still loading": both leave data null.
  const [unavailable, setUnavailable] = useState(false)
  const load = useLoad<FriendsList | null>(
    async () => {
      try {
        const r = await api.friends()
        setUnavailable(false)
        return r
      } catch (e) {
        if (e && typeof e === 'object' && 'status' in e && (e as { status: number }).status === 404) {
          setUnavailable(true)
          return null
        }
        throw e
      }
    },
    { cacheKey: 'friends', pollMs },
  )
  return { ...load, unavailable }
}
