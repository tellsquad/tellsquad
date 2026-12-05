import { useSyncExternalStore } from 'react'
import { readCache, writeCache } from './cache'

type Item = { id: string; lastMessage: { at: string } | null }

/**
 * When each chat or group was last read on this phone, under its own cache key. Something
 * is unread when its last message is newer than the last time it was open here.
 */
export function makeSeenStore(key: string) {
  let seen: Record<string, number> | null = null
  const listeners = new Set<() => void>()
  const load = (): Record<string, number> => {
    if (!seen) seen = readCache<Record<string, number>>(key) ?? {}
    return seen
  }
  const save = (next: Record<string, number>): void => {
    seen = next
    writeCache(key, next)
    for (const l of listeners) l()
  }
  return {
    get: (id: string): number | undefined => load()[id],
    set(id: string, ms: number): void {
      const cur = load()
      if (Number.isFinite(ms) && cur[id] !== ms) save({ ...cur, [id]: ms })
    },
    /** Open, showing everything up to `at`. A read point never moves back. */
    mark(id: string, at: string | number | null | undefined): void {
      const ms = typeof at === 'number' ? at : at ? Date.parse(at) : Date.now()
      if (!Number.isFinite(ms)) return
      const cur = load()
      if ((cur[id] ?? 0) >= ms) return
      save({ ...cur, [id]: ms })
    },
    /**
     * Ones this phone has not seen yet start as read up to now (or their last message), so
     * installing the app or signing in lights nothing up, while a new one's first message
     * still does. Never moves an existing read point.
     */
    baseline(items: Item[], now = Date.now()): void {
      const cur = load()
      const add: Record<string, number> = {}
      for (const it of items) {
        if (cur[it.id] !== undefined) continue
        const at = it.lastMessage ? Date.parse(it.lastMessage.at) : NaN
        add[it.id] = Number.isFinite(at) ? Math.max(at, now) : now
      }
      if (Object.keys(add).length) save({ ...cur, ...add })
    },
    /** The read points as they stand (for checks outside React). */
    now: (): Record<string, number> => ({ ...load() }),
    use(): Record<string, number> {
      // eslint-disable-next-line react-hooks/rules-of-hooks
      return useSyncExternalStore(
        (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
        load,
      )
    },
    /** Sign-out: start over. */
    reset(): void {
      seen = {}
      for (const l of listeners) l()
    },
  }
}

/** Unread: something newer than the last visit. One with no read point yet is not unread. */
export function unreadIds(items: Item[], seenMap: Record<string, number>): Set<string> {
  const out = new Set<string>()
  for (const it of items) {
    const at = it.lastMessage ? Date.parse(it.lastMessage.at) : NaN
    const s = seenMap[it.id]
    if (Number.isFinite(at) && s !== undefined && at > s) out.add(it.id)
  }
  return out
}
