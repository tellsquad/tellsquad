jest.mock('../src/cache', () => ({ readCache: jest.fn(() => null), writeCache: () => undefined }))
import { readCache } from '../src/cache'
import { mergeGroupReads, recordGroupRead, resetGroupSeen, baselineGroups, groupSeenNow, markGroupSeen, unreadGroups } from '../src/groupSeen'

const g = (id: string, at: string | null) => ({ id, lastMessage: at ? { at } : null })

describe('unreadGroups', () => {
  it('counts a group read until something newer than its last visit arrives', () => {
    const seen = { a: Date.parse('2026-11-08T10:00:00Z') }
    expect(unreadGroups([g('a', '2026-11-08T09:59:00Z')], seen).has('a')).toBe(false)
    expect(unreadGroups([g('a', '2026-11-08T10:00:00Z')], seen).has('a')).toBe(false)
    expect(unreadGroups([g('a', '2026-11-08T10:01:00Z')], seen).has('a')).toBe(true)
  })
  it('does not light up groups this phone has never seen, or empty ones', () => {
    expect(unreadGroups([g('new', '2026-11-08T10:00:00Z'), g('empty', null)], {}).size).toBe(0)
  })
  it('starts unseen groups as read, so only a later message lights them', () => {
    const now = Date.parse('2026-11-08T12:00:00Z')
    markGroupSeen('b3', '2026-11-08T13:00:00Z')
    baselineGroups([g('b1', '2026-11-08T11:00:00Z'), g('b2', null), g('b3', '2026-11-08T11:00:00Z')], now)
    const map = groupSeenNow()
    // A read point already there is kept, never moved back.
    expect(map.b3).toBe(Date.parse('2026-11-08T13:00:00Z'))
    const later = [g('b1', '2026-11-08T12:30:00Z'), g('b2', '2026-11-08T12:30:00Z'), g('b3', '2026-11-08T12:30:00Z')]
    // The empty group b2 too: its first bot message shows as unread.
    expect([...unreadGroups(later, map)].sort()).toEqual(['b1', 'b2'])
  })
})

describe('markGroupSeen', () => {
  it('never moves the read point back', () => {
    expect(() => markGroupSeen('x', '2026-11-08T10:00:00Z')).not.toThrow()
    expect(() => markGroupSeen('x', '2026-11-08T09:00:00Z')).not.toThrow()
    expect(() => markGroupSeen('x', 'not a date')).not.toThrow()
  })
})

describe('account-wide group reads', () => {
  const first = '2026-11-28T10:00:00.000Z'
  const next = '2026-11-28T10:01:00.000Z'
  const list = (readAt: string | null, last = next) => [{ ...g('shared', last), readAt }]
  beforeEach(() => {
    resetGroupSeen()
    jest.mocked(readCache).mockReturnValue(null)
  })

  it('shares the displayed position both ways, keeps newer messages unread, and ignores late list responses', async () => {
    let server: string | null = null
    const write = jest.fn(async (_id: string, at: string) => {
      if (at !== first && at !== next) throw { status: 404 }
      server = at
    })
    recordGroupRead('shared', first, write)
    await Promise.resolve()
    expect(server).toBe(first)

    resetGroupSeen() // Another device with its own cache and first-list baseline.
    baselineGroups(list(null), Date.parse(next) + 1000)
    mergeGroupReads(list(server), write)
    await Promise.resolve()
    expect([...unreadGroups(list(server), groupSeenNow())]).toEqual(['shared'])
    recordGroupRead('shared', next, write)
    await Promise.resolve()
    expect(server).toBe(next)
    resetGroupSeen()
    mergeGroupReads(list(server), write)
    mergeGroupReads(list(first), write)
    expect(unreadGroups(list(first), groupSeenNow()).size).toBe(0)
    expect(write).toHaveBeenCalledTimes(3)
  })

  it('retries an offline read on the next poll and coalesces simultaneous polls', async () => {
    const write = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
    recordGroupRead('shared', first, write)
    await Promise.resolve()
    mergeGroupReads(list(null), write)
    mergeGroupReads(list(null), write)
    await Promise.resolve()
    mergeGroupReads(list(null), write)
    expect(write.mock.calls).toEqual([['shared', first, true], ['shared', first, true]])
  })

  it('imports a legacy read only when a cached transcript proves its timestamp', () => {
    markGroupSeen('shared', first)
    baselineGroups([g('never-opened', first)], Date.parse(next))
    jest.mocked(readCache).mockImplementation(key => key === 'group:shared' ? { messages: [{ createdAt: first }] } : null)
    const write = jest.fn().mockResolvedValue(undefined)
    mergeGroupReads([...list(null), { ...g('never-opened', next), readAt: null }], write)
    expect(write.mock.calls).toEqual([['shared', first, true]])
  })

  it.each([null, { messages: [{ createdAt: first }] }])('verifies an archived or evicted legacy read before replacing it', async cached => {
    markGroupSeen('shared', next)
    jest.mocked(readCache).mockReturnValue(cached)
    const write = jest.fn().mockResolvedValue(undefined)
    mergeGroupReads(list(first), write)
    await Promise.resolve()
    expect(write.mock.calls).toEqual([['shared', next]])
    expect(groupSeenNow().shared).toBe(Date.parse(next))
  })

  it('defers an evicted legacy read until a later list supplies a server receipt', async () => {
    markGroupSeen('shared', next)
    const write = jest.fn().mockResolvedValue(undefined)
    mergeGroupReads(list(null), write)
    expect(write).not.toHaveBeenCalled()
    mergeGroupReads(list(first), write)
    await Promise.resolve()
    expect(write.mock.calls).toEqual([['shared', next]])
    expect(groupSeenNow().shared).toBe(Date.parse(next))
  })

  it('drops a synthetic baseline when the server cannot match it to a message', async () => {
    baselineGroups(list(first), Date.parse(next) + 500)
    jest.mocked(readCache).mockReturnValue({ messages: [{ createdAt: first }] })
    const write = jest.fn().mockRejectedValue({ status: 404 })
    mergeGroupReads(list(first), write)
    await Promise.resolve()
    expect(groupSeenNow().shared).toBe(Date.parse(first))
    expect(unreadGroups(list(first), groupSeenNow()).has('shared')).toBe(true)
  })

  it('does not let a pending write from a signed-out account acknowledge a new account’s read', async () => {
    let finish!: () => void
    const oldWrite = () => new Promise<void>(resolve => { finish = resolve })
    recordGroupRead('shared', next, oldWrite)
    resetGroupSeen()
    finish()
    await Promise.resolve()
    const newWrite = jest.fn().mockResolvedValue(undefined)
    recordGroupRead('shared', first, newWrite)
    expect(newWrite).toHaveBeenCalledWith('shared', first, true)
  })
})
