import { parentOf } from './subBots'
import type { InboxBot } from './types'
import { useSyncExternalStore } from 'react'
import { readCache, writeCache } from './cache'
import type { FollowUps } from './followUp'

// The Mac split pane and the tabs can stay mounted at the same time. Share changes
// immediately and release every cached value when the Launch account signs out.
function preference<T>(key: string, initial: T) {
  let value: T | undefined
  const listeners = new Set<() => void>()
  function snapshot(): T {
    if (value === undefined) {
      const stored = readCache<T>(key)
      value = Array.isArray(initial) && !Array.isArray(stored) ? initial : stored ?? initial
    }
    return value
  }
  function subscribe(fn: () => void) {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }
  function publish(next?: T) {
    value = next
    for (const fn of listeners) fn()
  }
  return {
    useValue: () => useSyncExternalStore(subscribe, snapshot),
    snapshot,
    set(next: T) {
      writeCache(key, next)
      publish(next)
    },
    reset: () => publish(),
  }
}

type Removed = Record<string, number>
const removed = preference<Removed>('chats-removed', {})
export const useRemovedChats = removed.useValue
export const followState = preference<FollowUps>('chat-follow-ups', {})
export const localPins = {
  chats: preference<string[]>('chats-local-pins', []),
  groups: preference<string[]>('groups-local-pins', []),
}

export function resetListPreferences() {
  removed.reset()
  followState.reset()
  localPins.chats.reset()
  localPins.groups.reset()
}

export function setRemoved(id: string, remove: boolean, at?: string) {
  const next = { ...removed.snapshot() }
  // Use the message in the confirmation, never the device clock. A racing reply stays visible.
  if (remove) next[id] = Date.parse(at ?? '') || 0
  else delete next[id]
  removed.set(next)
}
export function isRemoved(map: Removed, id: string, at?: string) {
  return typeof map[id] === 'number' && (!at || Date.parse(at) <= map[id])
}

// Push rules belong to an instance. Resolve them before filtering removed parents.
export function withInstanceMutes(bots: InboxBot[]): InboxBot[] {
  return bots.map(bot => {
    const parent = parentOf(bots, bot)
    return parent && parent.mutedUntil !== bot.mutedUntil ? { ...bot, mutedUntil: parent.mutedUntil } : bot
  })
}
