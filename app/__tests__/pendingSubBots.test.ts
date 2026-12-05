import { ApiError } from '../src/api'
import {
  __resetPendingSubBots,
  addSubBotInBackground,
  findAdded,
  onSubBotAdded,
  resetPendingSubBots,
  usePendingSubBots,
  useReadySubBot,
} from '../src/pendingSubBots'
import { withPendingRows } from '../src/subBots'
import type { InboxBot } from '../src/types'

jest.mock('react', () => ({ ...jest.requireActual('react'), useSyncExternalStore: (_s: unknown, get: () => unknown) => get() }))

const bot = (key: string, over: Partial<InboxBot> = {}): InboxBot =>
  ({
    key, type: 'hermes', name: key, avatarLetter: 'X', color: '', status: 'running', chattable: true,
    sourceType: 'instance', sourceId: 'i1', subBot: null, pushRule: 'always', mutedUntil: null, lastMessage: null, unread: 0,
    ...over,
  }) as InboxBot

const parent = bot('instance:i1', { name: 'Hermes 1' })
const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => __resetPendingSubBots())

describe('addSubBotInBackground', () => {
  it('shows a row while adding, then removes it and tells the lists', async () => {
    let finish!: (v: { key: string; name: string; ready: boolean }) => void
    const api = { addSubBot: jest.fn(() => new Promise((r) => (finish = r))), bots: jest.fn() }
    const changed = jest.fn()
    onSubBotAdded(changed)
    addSubBotInBackground(api as never, parent, 'Writer', [parent])
    await flush()
    expect(usePendingSubBots()).toEqual([expect.objectContaining({ name: 'Writer', state: 'adding', parentKey: parent.key })])
    finish({ key: 'instance:i1:writer', name: 'Writer', ready: true })
    await flush()
    expect(usePendingSubBots()).toEqual([])
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('runs a second add to the same bot after the first, not alongside it', async () => {
    const calls: string[] = []
    const resolvers: (() => void)[] = []
    const api = {
      addSubBot: jest.fn((_id: string, name: string) => {
        calls.push(name)
        return new Promise((r) => resolvers.push(() => r({ key: `k-${name}`, name, ready: true })))
      }),
      bots: jest.fn(),
    }
    addSubBotInBackground(api as never, parent, 'A', [parent])
    addSubBotInBackground(api as never, parent, 'B', [parent])
    await flush()
    expect(calls).toEqual(['A'])
    expect(usePendingSubBots().map((p) => p.state)).toEqual(['adding', 'waiting'])
    resolvers[0]()
    await flush()
    await flush()
    expect(calls).toEqual(['A', 'B'])
  })

  it('a refusal stays as a failed row with the reason', async () => {
    const api = { addSubBot: jest.fn().mockRejectedValue(new ApiError(409, 'limit_reached', 'A bot can have 64 sub-bots.')), bots: jest.fn() }
    addSubBotInBackground(api as never, parent, 'Writer', [parent])
    await flush()
    await flush()
    expect(usePendingSubBots()).toEqual([expect.objectContaining({ state: 'failed', message: 'A bot can have 64 sub-bots.' })])
  })

  it('a lost answer looks for the new sub-bot instead of calling it failed', async () => {
    const api = {
      addSubBot: jest.fn().mockRejectedValue(new ApiError(0, 'network', 'offline')),
      bots: jest
        .fn()
        // Before the add, then after the server finished it.
        .mockResolvedValueOnce({ bots: [parent] })
        .mockResolvedValue({ bots: [parent, bot('instance:i1:writer', { name: 'Writer', subBot: 'writer' })] }),
    }
    const changed = jest.fn()
    onSubBotAdded(changed)
    addSubBotInBackground(api as never, parent, 'Writer', [parent])
    for (let i = 0; i < 5; i++) await flush()
    expect(usePendingSubBots()).toEqual([])
    expect(changed).toHaveBeenCalled()
  })
})

describe('findAdded', () => {
  it('ignores a sub-bot of that name that was there before', () => {
    const old = bot('instance:i1:writer', { name: 'Writer', subBot: 'writer' })
    expect(findAdded([parent, old], parent, 'writer', new Set([old.key]))).toBeUndefined()
    const fresh = bot('instance:i1:writer-2', { name: 'Writer', subBot: 'writer-2' })
    expect(findAdded([parent, old, fresh], parent, ' Writer ', new Set([old.key]))).toBe(fresh)
  })
})

describe('withPendingRows', () => {
  it('puts a pending sub-bot after its bot and that bot\'s sub-bots', () => {
    const other = bot('instance:i2', { name: 'Other', sourceId: 'i2' })
    const sub = bot('instance:i1:ops', { name: 'ops', subBot: 'ops' })
    const rows = withPendingRows([parent, sub, other], [{ parentKey: parent.key, id: 'p' }, { parentKey: 'instance:gone', id: 'q' }])
    expect(rows.map((r) => (r.kind === 'bot' ? r.bot.key : `pending:${r.pending.id}`))).toEqual([parent.key, sub.key, 'pending:p', other.key])
  })
})

describe('sign-out and earlier adds', () => {
  it('a lost answer does not take a same-named sub-bot an earlier add just made', async () => {
    const first = bot('instance:i1:writer', { name: 'Writer', subBot: 'writer' })
    let listed: InboxBot[] = [parent]
    const api = {
      addSubBot: jest
        .fn()
        .mockImplementationOnce(async () => {
          listed = [parent, first]
          return { key: first.key, name: 'Writer', ready: true }
        })
        .mockRejectedValueOnce(new ApiError(0, 'network', 'offline')),
      bots: jest.fn(async () => ({ bots: listed })),
    }
    addSubBotInBackground(api as never, parent, 'Writer', [parent])
    addSubBotInBackground(api as never, parent, 'Writer', [parent])
    for (let i = 0; i < 8; i++) await flush()
    // Still looking for its own: the first one's key is not taken as the answer.
    expect(usePendingSubBots()).toEqual([expect.objectContaining({ name: 'Writer', state: 'adding' })])
  })

  it('sign-out clears the rows and a queued add never starts', async () => {
    let finish!: () => void
    const api = { addSubBot: jest.fn(() => new Promise((r) => (finish = () => r({ key: 'k', name: 'A', ready: true })))), bots: jest.fn().mockResolvedValue({ bots: [parent] }) }
    addSubBotInBackground(api as never, parent, 'A', [parent])
    addSubBotInBackground(api as never, parent, 'B', [parent])
    await flush()
    await flush()
    resetPendingSubBots()
    expect(usePendingSubBots()).toEqual([])
    finish()
    for (let i = 0; i < 5; i++) await flush()
    expect(api.addSubBot).toHaveBeenCalledTimes(1)
    expect(useReadySubBot()).toBeNull()
  })
})
