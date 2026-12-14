import { CONFIRMED_GRACE_MS, noteAlertsRead, onAlertsReadConfirmed, resetAlertReads, withAlertReads } from '../src/alertReads'

const at = (s: number) => new Date(Date.UTC(2026, 11, 9, 14, 0, s)).toISOString()
const bot = (key: string, unread: number, last: string | null) => ({ key, unread, lastMessage: last ? { at: last } : null })

describe('alert reads made here', () => {
  // A list on screen whose follow-up load never comes back: only the grace ends a confirmed read.
  let offStuckList = () => {}
  beforeEach(() => {
    jest.useFakeTimers()
    resetAlertReads()
    offStuckList = onAlertsReadConfirmed(() => {})
  })
  afterEach(() => {
    offStuckList()
    resetAlertReads()
    jest.useRealTimers()
  })

  it('clears the count the moment a chat marks its alerts, before the server answers', () => {
    const bots = [bot('inbox_bot:a', 1, at(10)), bot('inbox_bot:b', 2, at(10))]
    expect(withAlertReads(bots)).toBe(bots)
    noteAlertsRead('inbox_bot:a', at(10))
    const shown = withAlertReads(bots)
    expect(shown.map((b) => b.unread)).toEqual([0, 2])
    // The server's list itself is left alone.
    expect(bots[0].unread).toBe(1)
  })

  it('still counts an alert newer than the ones read here', () => {
    noteAlertsRead('inbox_bot:a', at(10))
    expect(withAlertReads([bot('inbox_bot:a', 1, at(11))])[0].unread).toBe(1)
    expect(withAlertReads([bot('inbox_bot:a', 1, null)])[0].unread).toBe(1)
  })

  it('gives the count back when the read fails', () => {
    const read = noteAlertsRead('inbox_bot:a', at(10))
    read.failed()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
  })

  it('hands back to the server count a while after the server confirms, and asks the lists to reload', () => {
    const heard = jest.fn()
    const off = onAlertsReadConfirmed(heard)
    const read = noteAlertsRead('inbox_bot:a', at(10))
    read.confirmed()
    expect(heard).toHaveBeenCalledTimes(1)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(0)
    jest.advanceTimersByTime(CONFIRMED_GRACE_MS)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
    off()
    noteAlertsRead('inbox_bot:a', at(12)).confirmed()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('an older read settling does not undo a newer one', () => {
    const first = noteAlertsRead('inbox_bot:a', at(10))
    noteAlertsRead('inbox_bot:a', at(12))
    first.failed()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(12))])[0].unread).toBe(0)
  })

  it('hands back to the server count once every list has heard back after the confirmation', () => {
    offStuckList()
    const lists: (() => void)[] = []
    const offA = onAlertsReadConfirmed((landed) => lists.push(landed))
    const offB = onAlertsReadConfirmed((landed) => lists.push(landed))
    noteAlertsRead('inbox_bot:a', at(10)).confirmed()
    expect(lists).toHaveLength(2)
    lists[0]()
    lists[0]()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(0)
    lists[1]()
    // A beat later, so the fresh list is drawn first.
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(0)
    jest.advanceTimersByTime(50)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
    offA()
    offB()
  })

  it('a list that closes stops holding the overlay', () => {
    offStuckList()
    const lists: (() => void)[] = []
    const offA = onAlertsReadConfirmed((landed) => lists.push(landed))
    const offB = onAlertsReadConfirmed(() => {})
    noteAlertsRead('inbox_bot:a', at(10)).confirmed()
    lists[0]()
    jest.advanceTimersByTime(50)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(0)
    offB()
    jest.advanceTimersByTime(50)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
    offA()
  })

  it('with no list open, a confirmed read goes at once', () => {
    offStuckList()
    noteAlertsRead('inbox_bot:a', at(10)).confirmed()
    jest.advanceTimersByTime(50)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
  })

  it('a newer read failing brings back an older one still standing', () => {
    const first = noteAlertsRead('inbox_bot:a', at(10))
    first.confirmed()
    noteAlertsRead('inbox_bot:a', at(12)).failed()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(0)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(12))])[0].unread).toBe(1)
    // The older one still leaves after its own grace.
    jest.advanceTimersByTime(CONFIRMED_GRACE_MS)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
  })

  it('a newer read failing after the older one expired leaves nothing behind', () => {
    noteAlertsRead('inbox_bot:a', at(10)).confirmed()
    const second = noteAlertsRead('inbox_bot:a', at(12))
    jest.advanceTimersByTime(CONFIRMED_GRACE_MS)
    second.failed()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
  })

  it('falls back past a failed read to the newest one still standing', () => {
    noteAlertsRead('inbox_bot:a', at(10)).confirmed()
    const b = noteAlertsRead('inbox_bot:a', at(12))
    const c = noteAlertsRead('inbox_bot:a', at(14))
    b.failed()
    c.failed()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(0)
    expect(withAlertReads([bot('inbox_bot:a', 1, at(12))])[0].unread).toBe(1)
  })

  it('a second read at the same point survives the first one failing', () => {
    const first = noteAlertsRead('inbox_bot:a', at(10))
    noteAlertsRead('inbox_bot:a', at(10))
    first.failed()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(0)
  })

  it('keeps only live reads linked while alerts keep coming', () => {
    let last: ReturnType<typeof noteAlertsRead> | null = null
    for (let i = 0; i < 50; i++) {
      last = noteAlertsRead('inbox_bot:a', at(i))
      last.confirmed()
      jest.advanceTimersByTime(CONFIRMED_GRACE_MS)
    }
    last = noteAlertsRead('inbox_bot:a', at(51))
    // Every earlier read has run out: none of them is left to fall back on.
    last.failed()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
  })

  it('ignores a read with no usable time', () => {
    noteAlertsRead('inbox_bot:a', -Infinity)
    noteAlertsRead('inbox_bot:a', 'not a date')
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
  })

  it('forgets everything on sign-out', () => {
    noteAlertsRead('inbox_bot:a', at(10))
    resetAlertReads()
    expect(withAlertReads([bot('inbox_bot:a', 1, at(10))])[0].unread).toBe(1)
  })
})
