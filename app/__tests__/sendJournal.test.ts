jest.mock('../src/cache', () => {
  const store = new Map<string, unknown>()
  return { readCache: (k: string) => store.get(k) ?? null, writeCache: (k: string, v: unknown) => void store.set(k, JSON.parse(JSON.stringify(v))), __store: store }
})
import { SETTLE_MS, journalEnd, journalLeftovers, journalStart, resetJournal, stillUnsent } from '../src/sendJournal'

const store = (jest.requireMock('../src/cache') as { __store: Map<string, unknown> }).__store
type Item = { content: string; seen: string[] }
const same = (i: Item, m: { id: string; content: string }) => m.content === i.content

describe('send journal', () => {
  beforeEach(() => {
    store.clear()
    resetJournal()
  })
  const LATER = 1_000_000

  it('has nothing left over when every send ended, or is still running', () => {
    journalStart<Item>('c', 'local-1', { content: 'hi', seen: [] }, 0)
    journalStart<Item>('c', 'local-2', { content: 'yo', seen: [] }, 0)
    journalEnd('c', 'local-1')
    // local-2 is still on its way in this run of the app: not a leftover.
    expect(journalLeftovers('c', undefined, LATER)).toEqual({ left: [], waiting: false })
  })

  it('finds the send the app was closed on, once', () => {
    journalStart<Item>('c', 'local-1', { content: 'hi', seen: ['m1'] }, 1000)
    resetJournal() // the app was killed and opened again
    expect(journalLeftovers<Item>('c', undefined, LATER).left).toEqual([{ id: 'local-1', item: { content: 'hi', seen: ['m1'] }, at: 1000 }])
    expect(journalLeftovers('c', undefined, LATER).left).toEqual([])
    expect(journalLeftovers('other', undefined, LATER).left).toEqual([])
  })

  it('waits before judging a send that only just began', () => {
    journalStart<Item>('c', 'local-1', { content: 'hi', seen: [] }, 1000)
    resetJournal()
    // Opened again 5 seconds later: the request may still be arriving.
    expect(journalLeftovers('c', undefined, 6000)).toEqual({ left: [], waiting: true })
    expect(journalLeftovers('c', undefined, 1000 + SETTLE_MS).left).toHaveLength(1)
  })

  it('leaves another conversation\'s send for that conversation, and forgets week-old ones', () => {
    journalStart<Item & { session?: string }>('c', 'a', { content: 'one', seen: [], session: 's1' }, 0)
    journalStart<Item & { session?: string }>('c', 'b', { content: 'two', seen: [], session: 's2' }, 0)
    resetJournal()
    expect(journalLeftovers<Item & { session?: string }>('c', (i) => i.session === 's2', LATER).left.map((e) => e.id)).toEqual(['b'])
    expect(journalLeftovers<Item & { session?: string }>('c', (i) => i.session === 's1', LATER).left.map((e) => e.id)).toEqual(['a'])
    journalStart<Item>('c', 'old', { content: 'x', seen: [] }, 0)
    resetJournal()
    expect(journalLeftovers('c', undefined, 8 * 24 * 3600_000).left).toEqual([])
  })
})

describe('stillUnsent', () => {
  it('keeps only what the server does not have', () => {
    const items = [{ content: 'hi', seen: ['m1'] }, { content: 'lost one', seen: ['m1'] }]
    const server = [{ id: 'm1', content: 'hi' }, { id: 'm2', content: 'hi' }]
    // "hi" arrived (m2; m1 is an older message with the same words), "lost one" did not.
    expect(stillUnsent(items, server, same).map((i) => i.content)).toEqual(['lost one'])
  })

  it('counts one server message for one send, now and on the next check', () => {
    const items = [{ content: 'ok', seen: [] as string[] }, { content: 'ok', seen: [] as string[] }]
    const server = [{ id: 'm9', content: 'ok' }]
    const kept = stillUnsent(items, server, same)
    expect(kept).toHaveLength(1)
    // The one kept remembers m9 went to the other send: the next poll does not clear it too.
    expect(kept[0].seen).toEqual(['m9'])
    expect(stillUnsent(kept, server, same)).toBe(kept)
  })

  it('returns the same list when nothing arrived', () => {
    const items = [{ content: 'a', seen: [] as string[] }]
    expect(stillUnsent(items, [], same)).toBe(items)
  })
})
