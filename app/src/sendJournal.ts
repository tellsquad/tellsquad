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

/**
 * The send is over on this screen, but its note stays: what it carried is held elsewhere that the
 * app may not outlive (files put back in a composer). A later start, or this screen opened again,
 * can then recover it.
 */
export function journalLetGo(id: string) {
  live.delete(id)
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
/**
 * Like journalLeftovers, but leaves them noted: the caller drops them (journalDrop) only once what
 * it made of them is saved, so leaving the screen during the server check loses nothing.
 */
export function journalPeek<T>(chat: string, mine: (item: T) => boolean = () => true, now = Date.now()): { left: JournalEntry<T>[]; waiting: boolean } {
  const list = read<T>(chat)
  const fresh = list.filter((e) => now - e.at <= KEEP_MS)
  // Expired notes are deleted here too, not only skipped: they hold message text and file names.
  if (fresh.length !== list.length) writeCache(fileKey(chat), fresh)
  const idle = fresh.filter((e) => !live.has(e.id) && mine(e.item))
  const left = idle.filter((e) => now - e.at >= SETTLE_MS)
  return { left, waiting: left.length !== idle.length }
}

/** Leftovers settled and saved elsewhere: no longer noted. */
export function journalDrop(chat: string, ids: string[]) {
  if (!ids.length) return
  const list = read(chat)
  const rest = list.filter((e) => !ids.includes(e.id))
  if (rest.length !== list.length) writeCache(fileKey(chat), rest)
}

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

/** What the receipt lookup currently knows about a send ID. */
export type SendStatuses = Record<string, 'sent' | 'in_doubt'>

/** A send that may still be shown as not sent: what the server check needs of it. */
export interface ReceiptCheck {
  sendId?: string
  /** A receipt lookup has answered for this send. */
  checked?: boolean
  /** Recheck an absent receipt once after the original request had time to arrive. */
  checkAfter?: number
  /** A definite refusal or two missing-receipt checks ended the wait. Absent in older caches. */
  recheckComplete?: boolean
  /** The server holds it as broken part-way: asked again on later loads until that changes. */
  doubt?: boolean
}

/** A retry reuses the send ID, but its receipt grace period starts with the new attempt. */
export function beginReceipt<T extends ReceiptCheck>(item: T): T {
  const { checked: _checked, doubt: _doubt, checkAfter: _after, recheckComplete: _complete, ...rest } = item
  return rest as T
}

/** The app closed before it learned whether the journaled request arrived. */
export function recoverReceipt<T extends ReceiptCheck>(item: T): T {
  return item.sendId ? { ...beginReceipt(item), doubt: true } : item
}

/** Older releases did not record whether an identified failure was a definite refusal. */
export function restoreFailure<T extends ReceiptCheck>(item: T): T {
  return !item.checked && !item.recheckComplete ? recoverReceipt(item) : item
}

/** Reconcile interrupted queue heads, including a copy still on disk at the time of the crash. */
export function recoverQueue<T extends ReceiptCheck & { id: string; failed?: string }>(
  queue: T[], interrupted: T[], asked: Set<string>, statuses: SendStatuses | null, closed: string, now: number,
): T[] {
  const interruptedIds = new Set(interrupted.map((item) => item.sendId ?? item.id))
  const current = new Map(queue.map((item) => [item.sendId ?? item.id, item]))
  const heads = new Map(interrupted.map((item) => [item.sendId ?? item.id, current.get(item.sendId ?? item.id) ?? item]))
  const rest = queue.filter((item) => !interruptedIds.has(item.sendId ?? item.id))
  return [...heads.values(), ...rest].flatMap((item) => {
    const recovered = interruptedIds.has(item.sendId ?? item.id)
    if (!recovered && !(item.sendId && asked.has(item.sendId))) return [item]
    const pending = recovered ? { ...recoverReceipt(item), failed: closed } : item
    if (!statuses || !item.sendId) return [pending]
    const receipt = statuses[item.sendId] ?? 'missing'
    return receipt === 'sent' ? [] : [afterReceiptCheck(pending, receipt, now)]
  })
}

export interface Checkable extends ReceiptCheck {
  id: string
  content: string
  seen: string[]
  /** The transcript can contain a confirmed send whose row had not loaded yet. */
  legacyMatchDisabled?: boolean
}

const RECEIPT_RECHECK_MS = 60_000

export function idsToAsk(items: ReceiptCheck[], now = Date.now()): string[] {
  return [...new Set(items.flatMap((item) => {
    const due = item.doubt || (item.checkAfter === undefined ? !item.recheckComplete : item.checkAfter <= now)
    return item.sendId && due ? [item.sendId] : []
  }))]
}

export function waitForReceipt(item: ReceiptCheck): boolean {
  return !!item.doubt || item.checkAfter !== undefined || (!!item.checked && !item.recheckComplete)
}

export function afterReceiptCheck<T extends ReceiptCheck>(
  item: T,
  receipt: 'missing' | 'in_doubt',
  now = Date.now(),
): T {
  if (receipt === 'in_doubt') return { ...item, checked: true, doubt: true, checkAfter: undefined, recheckComplete: undefined }
  if (item.recheckComplete && !item.doubt) return item
  if (item.checkAfter === undefined) return { ...item, checked: true, doubt: false, checkAfter: now + RECEIPT_RECHECK_MS, recheckComplete: undefined }
  // A second load can have requested the same receipt before the first response arrived.
  if (item.checkAfter > now) return item
  return { ...item, checked: true, doubt: false, checkAfter: undefined, recheckComplete: true }
}

/**
 * A send with an ID stays visible until its receipt confirms delivery. Match older sends
 * without IDs against the transcript, reserving copies for confirmed sends first.
 */
export function reconcileUnsent<T extends Checkable, M extends { id: string }>(
  items: T[],
  asked: string[],
  statuses: SendStatuses | null,
  server: M[],
  matches: (item: T, m: M) => boolean,
  now = Date.now(),
  reservations: T[] = [],
): T[] {
  const told = new Set(asked)
  const used = new Set<string>()
  const pending = new Set<string>()
  const couldMatch = (item: T, m: M) => !item.seen.includes(m.id) && matches(item, m)
  const take = (item: T) => {
    const hit = server.find((m) => !used.has(m.id) && !pending.has(m.id) && couldMatch(item, m))
    if (hit) used.add(hit.id)
    return !!hit
  }
  const status = (item: T): SendStatuses[string] | 'missing' | null => statuses && item.sendId && told.has(item.sendId)
    ? statuses[item.sendId] ?? 'missing'
    : null
  const unmatched = new Set<string>()
  if (items.some((item) => !item.sendId && !item.legacyMatchDisabled)) {
    const candidates = [...items, ...reservations]
    for (const item of candidates) {
      if (status(item) === 'sent' && !take(item)) unmatched.add(item.content.trim())
    }
    // An unresolved identified send may own a line that looks like a legacy send.
    for (const item of candidates) {
      if (!item.sendId || status(item) === 'sent') continue
      for (const message of server) if (couldMatch(item, message)) pending.add(message.id)
    }
  }
  const kept: T[] = []
  for (const item of items) {
    const receipt = status(item)
    if (receipt === 'sent') continue
    if (receipt !== null) kept.push(afterReceiptCheck(item, receipt, now))
    else if (!item.sendId && unmatched.has(item.content.trim())) {
      // A later poll can show the confirmed message for the first time. Keep legacy failures
      // visible because we can no longer assign a future matching row to a specific send.
      kept.push({ ...item, legacyMatchDisabled: true })
    } else if (item.sendId || item.legacyMatchDisabled || !take(item)) kept.push(item)
  }
  if (!used.size) return kept
  return kept.map((item) => item.sendId ? item : {
    ...item,
    seen: [...new Set([...item.seen, ...used])],
  })
}

/**
 * The server keeps a send id 30 days (src/lib/botInbox/sendOnce.ts). A send older than this is no
 * longer offered for Retry: past that window the server could not tell it had it, so a retry might
 * be a second copy. An id says when it was made (src/api.ts newSendId); one that does not is kept.
 */
export const RETRY_MAX_AGE_MS = 28 * 24 * 60 * 60 * 1000

/** When a send id was made (src/api.ts newSendId), or null for one that does not say. */
export function sendIdTime(sendId: string | undefined): number | null {
  if (!sendId) return null
  const made = parseInt(sendId.split('-')[0] ?? '', 36)
  return Number.isFinite(made) && made > 1.5e12 && made < 4e12 ? made : null
}

export function tooOldToRetry(sendId: string | undefined, now = Date.now()): boolean {
  const made = sendIdTime(sendId)
  return made !== null && now - made > RETRY_MAX_AGE_MS
}

/** Saved sends with a send id each (older app versions saved none), minus ones too old to retry safely. */
export function withSendIds<T extends { sendId?: string }>(list: T[], makeId: () => string, now = Date.now()): T[] {
  const kept = list.filter((item) => !tooOldToRetry(item.sendId, now))
  if (kept.some((item) => !item.sendId)) return kept.map((item) => (item.sendId ? item : { ...item, sendId: makeId() }))
  return kept.length === list.length ? list : kept
}

/** Saved failures, minus ones too old to retry. No new ids: an old failure keeps its transcript check. */
export function retryable<T extends { sendId?: string }>(list: T[], now = Date.now()): T[] {
  const kept = list.filter((item) => !tooOldToRetry(item.sendId, now))
  return kept.length === list.length ? list : kept
}
