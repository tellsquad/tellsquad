import { CONFIRMED_GRACE_MS, OPENING_TIMEOUT_MS, claimChatOpening, noteAlertsRead, noteChatOpening, onAlertsReadConfirmed, resetAlertReads, withAlertReads } from '../src/alertReads'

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

  describe('a chat tapped open from a row with a count', () => {
    const shown = (last = at(10)) => withAlertReads([bot('inbox_bot:a', 2, last)])[0].unread
    const ms = (s: number) => Date.parse(at(s))

    it('drops the count at the tap, before the chat has loaded', () => {
      noteChatOpening('inbox_bot:a', at(10))
      expect(shown()).toBe(0)
      // A line newer than the row's is still the server's to count.
      expect(shown(at(11))).toBe(2)
    })

    it('hands back to the server once the chat has read what it showed', () => {
      const heard = jest.fn()
      const off = onAlertsReadConfirmed(heard)
      noteChatOpening('inbox_bot:a', at(10))
      claimChatOpening('inbox_bot:a', ms(10))!(true)
      expect(heard).toHaveBeenCalledTimes(1)
      expect(shown()).toBe(0)
      jest.advanceTimersByTime(CONFIRMED_GRACE_MS)
      expect(shown()).toBe(2)
      off()
    })

    it('gives the count back at once when the tap never opened the chat', () => {
      const giveBack = noteChatOpening('inbox_bot:a', at(10))
      expect(shown()).toBe(0)
      giveBack()
      expect(shown()).toBe(2)
      // Nothing is left for a late load to take over.
      expect(claimChatOpening('inbox_bot:a', ms(10))).toBeNull()
    })

    it('giving back one tap leaves a later tap on the same chat standing', () => {
      const first = noteChatOpening('inbox_bot:a', at(10))
      noteChatOpening('inbox_bot:a', at(10))
      first()
      expect(shown()).toBe(0)
      expect(claimChatOpening('inbox_bot:a', ms(10))).not.toBeNull()
    })

    it('giving back after a chat load took the tap over changes nothing', () => {
      const giveBack = noteChatOpening('inbox_bot:a', at(10))
      const settle = claimChatOpening('inbox_bot:a', ms(10))!
      giveBack()
      expect(shown()).toBe(0)
      settle(true)
      expect(shown()).toBe(0)
    })

    it('gives the count back when the chat could not read it', () => {
      noteChatOpening('inbox_bot:a', at(10))
      claimChatOpening('inbox_bot:a', ms(10))!(false)
      expect(shown()).toBe(2)
    })

    it('is not taken over by a load that does not reach the row\'s line yet', () => {
      noteChatOpening('inbox_bot:a', at(10))
      expect(claimChatOpening('inbox_bot:a', ms(9))).toBeNull()
      expect(shown()).toBe(0)
      expect(claimChatOpening('inbox_bot:a', ms(10))).not.toBeNull()
      // Taken once only.
      expect(claimChatOpening('inbox_bot:a', ms(10))).toBeNull()
    })

    it('gives the count back if no load ever shows its line', () => {
      noteChatOpening('inbox_bot:a', at(10))
      jest.advanceTimersByTime(OPENING_TIMEOUT_MS - 1)
      expect(shown()).toBe(0)
      jest.advanceTimersByTime(1)
      expect(shown()).toBe(2)
    })

    it('once taken over, waits for the chat however long its read takes', () => {
      noteChatOpening('inbox_bot:a', at(10))
      const settle = claimChatOpening('inbox_bot:a', ms(10))!
      jest.advanceTimersByTime(OPENING_TIMEOUT_MS * 3)
      expect(shown()).toBe(0)
      settle(false)
      expect(shown()).toBe(2)
    })

    it('keeps the chat\'s own read standing when the tap times out', () => {
      noteChatOpening('inbox_bot:a', at(10))
      noteAlertsRead('inbox_bot:a', at(10))
      jest.advanceTimersByTime(OPENING_TIMEOUT_MS)
      expect(shown()).toBe(0)
    })

    it('a newer read confirmed first does not end an older one still on its way', () => {
      noteChatOpening('inbox_bot:a', at(12))
      const settle = claimChatOpening('inbox_bot:a', ms(12))!
      noteAlertsRead('inbox_bot:a', at(12)).confirmed()
      jest.advanceTimersByTime(CONFIRMED_GRACE_MS)
      expect(shown(at(12))).toBe(0)
      settle(false)
      expect(shown(at(12))).toBe(2)
    })

    it('a second tap waits for its own load', () => {
      noteChatOpening('inbox_bot:a', at(10))
      const first = claimChatOpening('inbox_bot:a', ms(10))!
      noteChatOpening('inbox_bot:a', at(12))
      first(true)
      expect(shown(at(12))).toBe(0)
      jest.advanceTimersByTime(OPENING_TIMEOUT_MS)
      expect(shown(at(12))).toBe(2)
    })

    it('ignores a row with no time, and sign-out forgets it', () => {
      noteChatOpening('inbox_bot:a', null)
      expect(shown()).toBe(2)
      noteChatOpening('inbox_bot:a', at(10))
      resetAlertReads()
      expect(shown()).toBe(2)
      expect(claimChatOpening('inbox_bot:a', ms(10))).toBeNull()
      jest.advanceTimersByTime(OPENING_TIMEOUT_MS)
      expect(shown()).toBe(2)
    })
  })
})
