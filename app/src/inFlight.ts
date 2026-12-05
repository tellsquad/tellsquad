import { useEffect, useReducer } from 'react'

/**
 * Messages on their way to the server, kept outside any one screen. Leaving a chat while a
 * line is sending and opening it again shows that line still sending, instead of it vanishing
 * until the server has it (a photo upload can take a while). Kept in memory only: a send does
 * not outlive the app, and one that fails reaches the chat through lateSends.
 */
const lists = new Map<string, Map<string, unknown>>()
const subs = new Map<string, Set<() => void>>()

/** The sends on their way for one chat, by local id. The same Map for every screen of that chat. */
export function inFlight<T>(key: string): Map<string, T> {
  let m = lists.get(key)
  if (!m) lists.set(key, (m = new Map()))
  return m as Map<string, T>
}

function changed(key: string) {
  for (const f of subs.get(key) ?? []) f()
}

export function addInFlight<T>(key: string, id: string, item: T) {
  inFlight<T>(key).set(id, item)
  changed(key)
}

/** A send the server took: shown until a chat sees the server's copy, but no longer holding up the next one. */
export type Flight<T> = T & { landed?: boolean; landedAt?: number }

/** The server has it: the line stays until an open chat's load shows the server copy (see pruneLanded). */
export function markLanded(key: string, id: string) {
  const m = inFlight<Flight<object>>(key)
  const v = m.get(id)
  if (!v) return
  m.set(id, { ...v, landed: true, landedAt: Date.now() })
  changed(key)
}

/** Drops landed sends the server copy now shows (`shown`), or that landed over a minute ago. */
export function pruneLanded<T>(key: string, shown: (item: Flight<T>) => boolean, now = Date.now()) {
  for (const [id, v] of inFlight<Flight<T>>(key)) {
    if (v.landed && (shown(v) || now - (v.landedAt ?? 0) > 60_000)) removeInFlight(key, id)
  }
}

export function removeInFlight(key: string, id: string) {
  if (inFlight(key).delete(id)) changed(key)
}

/** Re-renders when a send for `key` starts or settles, from any screen; returns its Map. */
export function useInFlight<T>(key: string): Map<string, T> {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    let set = subs.get(key)
    if (!set) subs.set(key, (set = new Set()))
    set.add(bump)
    return () => {
      set.delete(bump)
      if (set.size === 0) subs.delete(key)
    }
  }, [key])
  return inFlight<T>(key)
}
