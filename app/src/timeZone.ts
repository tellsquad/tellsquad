import { readCache, writeCache } from './cache'

/*
 * The time zone the app shows times in. It is the account's saved zone (Settings, also used
 * for quiet hours and group reminders), not the device's: a Mac whose clock is set to another
 * zone showed every message hours off and looked like it had stopped receiving. Null = the
 * device's zone.
 */

const CACHE_KEY = 'app-time-zone'
let zone: string | null | undefined
let revision = 0
const listeners = new Set<() => void>()

/** Called when the zone changes, so screens showing times draw them again. */
export function onAppTimeZoneChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function validZone(tz: string | null | undefined): tz is string {
  if (!tz || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}

/** The zone times are shown in; null when it is the device's own. */
export function appTimeZone(): string | null {
  if (zone === undefined) {
    const cached = readCache<{ tz: string | null }>(CACHE_KEY)?.tz
    zone = validZone(cached) ? cached : null
  }
  return zone
}

/** The zone to name in Settings and to save: the chosen one, else the device's. */
export function effectiveTimeZone(): string | null {
  return appTimeZone() ?? deviceTimeZone()
}

/** Bumped on every set, so a read that started earlier can tell a newer save has landed. */
export function appTimeZoneRevision(): number {
  return revision
}

/**
 * Set from the account's settings; kept so the next start shows the right times at once.
 * A zone equal to the device's is still kept: it is the account's choice, and must not start
 * following the device when the device moves (quiet hours and reminders would not).
 */
export function setAppTimeZone(tz: string | null): void {
  revision++
  const next = validZone(tz) ? tz : null
  if (next === appTimeZone()) return
  zone = next
  formatter = null
  writeCache(CACHE_KEY, { tz: next })
  for (const fn of listeners) fn()
}

let formatter: { tz: string; f: Intl.DateTimeFormat } | null = null
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export interface WallClock {
  year: number
  /** 0-11, like Date#getMonth. */
  month: number
  day: number
  hours: number
  minutes: number
  /** 0 = Sunday. */
  weekday: number
}

/** The wall clock at `d` in the app's zone. */
export function wallClock(d: Date): WallClock {
  const tz = appTimeZone()
  if (!tz) {
    return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate(), hours: d.getHours(), minutes: d.getMinutes(), weekday: d.getDay() }
  }
  if (!formatter || formatter.tz !== tz) {
    formatter = {
      tz,
      f: new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        weekday: 'short',
      }),
    }
  }
  const parts = formatter.f.formatToParts(d)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0'
  return {
    year: Number(get('year')),
    month: Number(get('month')) - 1,
    day: Number(get('day')),
    hours: Number(get('hour')) % 24,
    minutes: Number(get('minute')),
    weekday: DOW[get('weekday')] ?? 0,
  }
}

/** Days from the calendar day of `a` to that of `b`, in the app's zone. */
export function calendarDaysBetween(a: Date, b: Date): number {
  const x = wallClock(a)
  const y = wallClock(b)
  return Math.round((Date.UTC(y.year, y.month, y.day) - Date.UTC(x.year, x.month, x.day)) / 86_400_000)
}
