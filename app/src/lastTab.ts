import { readCache, writeCache } from './cache'

/*
 * The tab the app was on when it was last used, so a restart comes back to it
 * instead of always to Chats. Kept on the phone only.
 */

export const TABS = ['index', 'groups', 'sessions', 'bots'] as const
export type TabName = (typeof TABS)[number]

const KEY = 'tab:last'
let restored = false

export function rememberTab(name: string): void {
  // A tab is on screen, so the start is over: if it was opened straight on another tab,
  // a first visit to Chats later must stay on Chats.
  restored = true
  if ((TABS as readonly string[]).includes(name)) writeCache(KEY, name)
}

/**
 * Where a fresh start should go instead of Chats, or null to stay. Answers once
 * per run of the app: later visits to Chats are the person's own choice.
 */
export function tabToRestore(): Exclude<TabName, 'index'> | null {
  if (restored) return null
  restored = true
  const last = readCache<string>(KEY)
  return last === 'groups' || last === 'sessions' || last === 'bots' ? last : null
}

/** For tests. */
export function forgetRestore(): void {
  restored = false
}
