import { useSyncExternalStore } from 'react'

/**
 * Alerts this app has just marked read, by chat key: the time of the newest alert the chat
 * showed when it marked them (every alert up to there is read). A bot's `unread`
 * comes from the server's list, which only learns of the read on its next poll, and a list
 * asked for while the read was still on its way (the Chats tab reloads the moment you come
 * back, and from China the read can take a few seconds) brings the old number back. Until then
 * a chat whose newest line is an alert read here shows no unread count.
 *
 * Only a stopgap: an entry goes when the read fails, or once the server has confirmed it and
 * every list showing counts has asked again and heard back (`onAlertsReadConfirmed`: each list
 * asks after any poll already on its way, which may have started before the read). From then on
 * the server's own count is on screen and has the last word, including for anything this cutoff
 * would wrongly cover (an alert in the same millisecond, or one committed late on the server).
 * The follow-up also settles a chat whose newest line is a reply after the alerts, which this
 * overlay leaves alone. Kept in memory, never saved.
 */
// The most an entry outlives its confirmation when a list's follow-up load never comes back.
export const CONFIRMED_GRACE_MS = 60_000

/** `prev`: the read this one replaced, to fall back on if this one fails. */
type Entry = { at: number; alive: boolean; prev: Entry | null }
let reads: Readonly<Record<string, Entry>> = {}
const listeners = new Set<() => void>()
/** `landed`: call once this list's own load, asked for after the confirmation, has come back. */
type ConfirmedListener = (landed: () => void) => void
const confirmed = new Set<ConfirmedListener>()
const timers = new Set<ReturnType<typeof setTimeout>>()

function publish(next: Record<string, Entry>): void {
  reads = next
  for (const l of listeners) l()
}

/**
 * Drop this entry, unless a newer read has replaced it meanwhile. An older read still standing
 * (its own write not answered yet) comes back: this one's confirmation does not cover it.
 */
function drop(key: string, entry: Entry): void {
  entry.alive = false
  if (reads[key] !== entry) return
  const back = standing(entry.prev)
  if (back) {
    publish({ ...reads, [key]: back })
    return
  }
  const { [key]: _gone, ...rest } = reads
  publish(rest)
}

/**
 * The chat for `key` is marking its alerts read, showing lines up to `at`. Shows them as read
 * at once; call `confirmed()` once the server has them, `failed()` if it does not.
 */
export function noteAlertsRead(key: string, at: string | number): { confirmed(): void; failed(): void } {
  const ms = typeof at === 'number' ? at : Date.parse(at)
  const prev = reads[key]
  // A read at the same point (the chat opened again while the first was on its way) is its own
  // entry, so either one failing leaves the other standing.
  if (!Number.isFinite(ms) || (prev && prev.at > ms)) return { confirmed: () => void announce(() => {})(), failed: () => {} }
  const entry: Entry = { at: ms, alive: true, prev: compact(prev) }
  publish({ ...reads, [key]: entry })
  let settled = false
  return {
    confirmed() {
      if (settled) return
      settled = true
      const timer = setTimeout(finish, CONFIRMED_GRACE_MS)
      timers.add(timer)
      let forget = () => {}
      function finish() {
        clearTimeout(timer)
        timers.delete(timer)
        // Ended by the grace: acknowledgements still owed for it are not wanted any more.
        forget()
        drop(key, entry)
      }
      forget = announce(finish)
    },
    failed() {
      if (settled) return
      settled = true
      entry.alive = false
      if (reads[key] !== entry) return
      // An earlier read still standing (on its way, or confirmed and in its grace) comes back.
      const back = standing(entry.prev)
      if (back) publish({ ...reads, [key]: back })
      else drop(key, entry)
    },
  }
}

/**
 * The nearest standing read, with the chain behind it relinked past every read that has since
 * failed or run out, so a chat taking alert after alert keeps only the live ones reachable.
 */
function compact(entry: Entry | null | undefined): Entry | null {
  const head = standing(entry)
  for (let e = head; e; e = e.prev) e.prev = standing(e.prev)
  return head
}

/** The nearest read in this chain that has neither failed nor run out. */
function standing(entry: Entry | null | undefined): Entry | null {
  let e = entry ?? null
  while (e && !e.alive) e = e.prev
  return e
}

/** Each list's acknowledgements still owed, so a list that closes no longer holds anything up. */
const owed = new Map<ConfirmedListener, Set<() => void>>()

/**
 * Tell every list; `done` runs once each of them has heard back (at once with none open), a beat
 * later so the fresh list is drawn before the overlay leaves and the old count cannot flash.
 * Returns a way to drop the acknowledgements still owed.
 */
function announce(done: () => void): () => void {
  const asked = [...confirmed]
  let left = asked.length
  const finish = () => void setTimeout(done, 50)
  const acks: [ConfirmedListener, () => void][] = []
  const forget = () => {
    for (const [l, ack] of acks) owed.get(l)?.delete(ack)
  }
  if (!left) {
    finish()
    return forget
  }
  for (const l of asked) {
    let once = false
    const ack = () => {
      if (once) return
      once = true
      owed.get(l)?.delete(ack)
      if (--left === 0) finish()
    }
    let mine = owed.get(l)
    if (!mine) owed.set(l, (mine = new Set()))
    mine.add(ack)
    acks.push([l, ack])
    l(ack)
  }
  return forget
}

/**
 * Called each time the server confirms a read, so a list showing a bot's count can ask again,
 * then call `landed` once that load has come back (not on a failure: the grace covers that).
 */
export function onAlertsReadConfirmed(listener: ConfirmedListener): () => void {
  confirmed.add(listener)
  return () => {
    confirmed.delete(listener)
    const mine = owed.get(listener)
    owed.delete(listener)
    // Closed: it shows no count any more, so it stops holding the overlay.
    for (const ack of mine ?? []) ack()
  }
}

export function useAlertReads(): Readonly<Record<string, Entry>> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => reads,
    () => reads,
  )
}

type CountedBot = { key: string; unread: number; lastMessage: { at: string } | null }

/**
 * The bots with the counts this app knows to be read already set to zero. Only while the
 * newest line is one of the alerts read here: a newer one is the server's to count. The same
 * array when nothing changes, so an unchanged list draws nothing new.
 */
export function withAlertReads<T extends CountedBot>(bots: T[], current: Readonly<Record<string, Entry>> = reads): T[] {
  let out: T[] | null = null
  bots.forEach((bot, i) => {
    const entry = current[bot.key]
    if (!entry || bot.unread <= 0) return
    const last = bot.lastMessage ? Date.parse(bot.lastMessage.at) : NaN
    if (!Number.isFinite(last) || last > entry.at) return
    out ??= bots.slice()
    out[i] = { ...bot, unread: 0 }
  })
  return out ?? bots
}

// The longest a tap's read waits for a chat load that shows its line before the count comes back:
// past a transcript load's whole retry budget (src/api.ts: three 20 s tries and 3.5 s of pauses).
export const OPENING_TIMEOUT_MS = 75_000

type Opening = { at: number; read: { confirmed(): void; failed(): void }; timer: ReturnType<typeof setTimeout> }
const openings = new Map<string, Opening[]>()

function takeOpenings(key: string, keep: (o: Opening) => boolean): Opening[] {
  const list = openings.get(key) ?? []
  const taken = list.filter((o) => !keep(o))
  const left = list.filter(keep)
  if (left.length) openings.set(key, left)
  else openings.delete(key)
  for (const o of taken) clearTimeout(o.timer)
  return taken
}

/**
 * A chat opened from a row showing a count. The count goes at once, not after the chat's first
 * load, which is a network round trip (seconds from China) while the list stays in view beside
 * it on the Mac. Read up to the row's newest line, which the chat is about to show. The first
 * chat load that shows that line takes it over (`claimChatOpening`); if none does in time, the
 * count comes back after OPENING_TIMEOUT_MS.
 *
 * Returns a way to give this tap's count back at once, for a tap that never opened the chat
 * (src/chatOpen.ts). It does nothing once a chat load has taken the tap over or it has run out,
 * and it leaves any other tap on the same chat alone.
 */
export function noteChatOpening(key: string, at: string | null | undefined): () => void {
  const ms = at ? Date.parse(at) : NaN
  if (!Number.isFinite(ms)) return () => {}
  const read = noteAlertsRead(key, ms)
  const giveBack = () => {
    for (const o of takeOpenings(key, (x) => x !== opening)) o.read.failed()
  }
  const opening: Opening = { at: ms, read, timer: setTimeout(giveBack, OPENING_TIMEOUT_MS) }
  openings.set(key, [...(openings.get(key) ?? []), opening])
  return giveBack
}

/**
 * The chat for `key` has loaded lines up to `shownUpTo`. It takes over every tap whose line it
 * now shows (a load that does not reach it yet, such as one sent before the tap, leaves it for
 * the next) and must call what this returns once its reads settle: `true` once the server has
 * them (or nothing was left to read), so the server's count has the last word again, `false` to
 * bring the count back. Null when there was nothing to take over.
 */
export function claimChatOpening(key: string, shownUpTo: number): ((ok: boolean) => void) | null {
  const taken = takeOpenings(key, (o) => !(o.at <= shownUpTo))
  if (!taken.length) return null
  let done = false
  return (ok) => {
    if (done) return
    done = true
    for (const o of taken) {
      if (ok) o.read.confirmed()
      else o.read.failed()
    }
  }
}

/** Sign-out: start over. */
export function resetAlertReads(): void {
  for (const list of openings.values()) for (const o of list) clearTimeout(o.timer)
  openings.clear()
  for (const e of Object.values(reads)) e.alive = false
  for (const t of timers) clearTimeout(t)
  timers.clear()
  publish({})
}
