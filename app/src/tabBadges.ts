import { useSyncExternalStore } from 'react'
import { botRowStatus, isMuted } from './chatList'
import type { InboxBot } from './types'

/*
 * The numbers on the Chats and Groups tabs: how many chats are waiting, not how
 * many messages. The tab bar loads its own (so a tab not opened yet has a number),
 * and each list reports as soon as it knows better, so the bar and the list's own
 * "Unread" chip never disagree for long.
 */

type Kind = 'chats' | 'groups'
const counts: Record<Kind, number> = { chats: 0, groups: 0 }
const listeners = new Set<() => void>()

const asOf: Record<Kind, number> = { chats: 0, groups: 0 }

/**
 * `at` is when what was counted was true (ms): a slow load that started before a
 * fresher report landed is dropped instead of putting an old number back.
 */
export function setTabBadge(kind: Kind, count: number, at = Date.now()): void {
  if (at < asOf[kind]) return
  asOf[kind] = at
  if (counts[kind] === count) return
  counts[kind] = count
  for (const l of listeners) l()
}

/** On sign-out: the next account must not see this one's numbers. */
export function resetTabBadges(): void {
  for (const kind of ['chats', 'groups'] as const) {
    asOf[kind] = 0
    counts[kind] = 0
  }
  for (const l of listeners) l()
}

export const tabBadgeCount = (kind: Kind): number => counts[kind]

export function useTabBadge(kind: Kind): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => counts[kind],
  )
}

/** Chats with something unread. A muted bot is left out: it asked not to be noticed. */
type BadgeBot = Pick<InboxBot, 'key' | 'unread' | 'mutedUntil' | 'chattable' | 'lastMessage' | 'replying'>

export function isUnreadChat(bot: BadgeBot, seen: Readonly<Record<string, number>>): boolean {
  return bot.unread > 0 || botRowStatus(bot, seen[bot.key]) === 'done'
}

export function unreadChatCount(bots: readonly BadgeBot[], now: Date, seen: Readonly<Record<string, number>>): number {
  return bots.filter((bot) => isUnreadChat(bot, seen) && !isMuted(bot, now)).length
}

/** What the badge shows; nothing at zero. */
export function badgeText(count: number): string | undefined {
  return count <= 0 ? undefined : count > 99 ? '99+' : String(count)
}
