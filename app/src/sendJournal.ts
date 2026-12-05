import { readCache, writeCache } from './cache'

/**
 * A note on the phone of each message while it is on its way to the server. A send lives in
 * memory (src/inFlight.ts), so the app being closed or killed in that moment used to lose the
 * message without a word: not sent, not in the chat, not offered again. With the note, the next
 * time the chat opens the message is checked against what the server has, and one the server
 * never got comes back as "not sent" with Retry. It is never sent again by itself: the server
 * may have it after all, and a person can see that; a second copy cannot be taken back.
 */
export interface JournalEntry<T> {
  id: string
  item: T
  /** When the send began (ms). */
  at: number
}

/** Sends begun since the app started: still running, not leftovers. */
const live = new Set<string>()
const fileKey = (chat: string) => `journal:${chat}`
const MAX_ENTRIES = 20

function read<T>(chat: string): JournalEntry<T>[] {
  const list = readCache<JournalEntry<T>[]>(fileKey(chat))
  return Array.isArray(list) ? list.filter((e) => e && typeof e.id === 'string') : []
}

/** `item` must survive JSON (no Set, no blob: address). */
export function journalStart<T>(chat: string, id: string, item: T, now = Date.now()) {
  live.add(id)
  writeCache(fileKey(chat), [...read<T>(chat).filter((e) => e.id !== id), { id, item, at: now }].slice(-MAX_ENTRIES))
}

/** The send ended, whichever way: taken by the server, or kept by the chat as failed or queued. */
export function journalEnd(chat: string, id: string) {
  live.delete(id)
  const list = read(chat)
  if (list.some((e) => e.id === id)) writeCache(fileKey(chat), list.filter((e) => e.id !== id))
}

/** Not looked at sooner than this after the send began: its request may still be reaching the server (or run in another window). */
export const SETTLE_MS = 20_000
/** A note older than this is dropped unread: too late to offer again with any sense. */
const KEEP_MS = 7 * 24 * 3600_000

/**
 * Sends that were on their way when the app last closed, taken off the note: each is handed
 * out once. `mine`: only those for the conversation on screen (the rest stay for theirs).
 * `waiting`: some are too fresh to judge yet; ask again on a later load.
 */
export function journalLeftovers<T>(chat: string, mine: (item: T) => boolean = () => true, now = Date.now()): { left: JournalEntry<T>[]; waiting: boolean } {
  const list = read<T>(chat)
  const fresh = list.filter((e) => now - e.at <= KEEP_MS)
  const idle = fresh.filter((e) => !live.has(e.id) && mine(e.item))
  const left = idle.filter((e) => now - e.at >= SETTLE_MS)
  if (left.length || fresh.length !== list.length) writeCache(fileKey(chat), fresh.filter((e) => !left.includes(e)))
  return { left, waiting: left.length !== idle.length }
}

/**
 * Of sends that may not have arrived (`seen`: the server message ids the chat had before each
 * began), those the server still does not show. Each server message accounts for one send at
 * most, so the same words sent twice and received once leaves one "not sent"; the ones kept
 * come back with that message added to `seen`, so a later check does not give it to them.
 */
export function stillUnsent<T extends { seen: string[] }, M extends { id: string }>(items: T[], server: M[], matches: (item: T, message: M) => boolean): T[] {
  const used: string[] = []
  const kept = items.filter((item) => {
    const hit = server.find((m) => !used.includes(m.id) && !item.seen.includes(m.id) && matches(item, m))
    if (hit) used.push(hit.id)
    return !hit
  })
  if (kept.length === items.length || !used.length) return kept.length === items.length ? items : kept
  return kept.map((item) => ({ ...item, seen: [...item.seen, ...used.filter((id) => !item.seen.includes(id))] }))
}

/** Tests only. */
export function resetJournal() {
  live.clear()
}
