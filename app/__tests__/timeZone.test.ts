import { clockTime, dayKey, dayLabel, shortTime } from '../src/format'
import { appTimeZone, appTimeZoneRevision, calendarDaysBetween, deviceTimeZone, setAppTimeZone, wallClock } from '../src/timeZone'
import { sessionBucket } from '../src/sessionList'

// A zone no test machine runs in, so these hold wherever jest runs.
const ZONE = 'Asia/Kathmandu' // UTC+05:45, no DST

afterEach(() => setAppTimeZone(null))

describe('app time zone', () => {
  it('shows times in the account zone, not the device zone', () => {
    setAppTimeZone(ZONE)
    expect(appTimeZone()).toBe(ZONE)
    // 05:00 UTC is 10:45 in Kathmandu, whatever the device clock says.
    expect(clockTime('2026-11-19T05:00:00Z')).toBe('10:45')
    expect(wallClock(new Date('2026-11-19T05:00:00Z'))).toMatchObject({ year: 2026, month: 10, day: 19, hours: 10, minutes: 45, weekday: 4 })
  })

  it('decides today and yesterday by the account zone', () => {
    setAppTimeZone(ZONE)
    const now = new Date('2026-11-19T05:00:00Z') // 10:45 on the 19th there
    // 18:00 UTC on the 18th is 23:45 on the 18th there: yesterday, though the same UTC-6 day.
    expect(dayLabel('2026-11-18T18:00:00Z', now)).toBe('Yesterday')
    // 18:30 UTC on the 18th is 00:15 on the 19th there: today.
    expect(dayLabel('2026-11-18T18:30:00Z', now)).toBe('Today')
    expect(shortTime('2026-11-18T18:30:00Z', now)).toBe('00:15')
    expect(dayKey('2026-11-18T18:30:00Z')).toBe(dayKey('2026-11-19T05:00:00Z'))
    expect(calendarDaysBetween(new Date('2026-11-18T18:00:00Z'), now)).toBe(1)
    expect(sessionBucket('2026-11-18T18:30:00Z', now)).toBe('Today')
  })

  it('ignores a zone it does not know and falls back to the device', () => {
    setAppTimeZone('Not/AZone')
    expect(appTimeZone()).toBeNull()
    const d = new Date(2026, 10, 1, 9, 5)
    expect(clockTime(d.toISOString())).toBe('09:05')
  })
})

describe('saved zone', () => {
  it('keeps a zone equal to the device one, so it does not follow the device later', () => {
    const device = deviceTimeZone()
    setAppTimeZone(device)
    expect(appTimeZone()).toBe(device)
  })
  it('bumps the revision on every set, even an unchanged one', () => {
    const before = appTimeZoneRevision()
    setAppTimeZone(ZONE)
    setAppTimeZone(ZONE)
    expect(appTimeZoneRevision()).toBe(before + 2)
  })
})

