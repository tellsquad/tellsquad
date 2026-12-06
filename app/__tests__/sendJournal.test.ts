jest.mock('../src/cache', () => {
  const store = new Map<string, unknown>()
  return { readCache: (k: string) => store.get(k) ?? null, writeCache: (k: string, v: unknown) => void store.set(k, JSON.parse(JSON.stringify(v))), __store: store }
})
import { createApi } from '../src/api'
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

describe('server check of unsent sends', () => {
  const { idsToAsk, reconcileUnsent } = jest.requireActual('../src/sendJournal') as typeof import('../src/sendJournal')
  type Item = { id: string; content: string; seen: string[]; sendId?: string; checked?: boolean; doubt?: boolean; checkAfter?: number }
  const same = (i: Item, m: { id: string; content: string }) => i.content === m.content

  it('asks only about sends never asked, or still in doubt', () => {
    expect(idsToAsk([
      { sendId: 's-aaaaaaaa' },
      { sendId: 's-bbbbbbbb', checked: true, recheckComplete: true },
      { sendId: 's-cccccccc', checked: true, doubt: true },
      {},
    ])).toEqual(['s-aaaaaaaa', 's-cccccccc'])
  })

  it('reconciles 51 IDs using the server receipt limit', async () => {
    const items = Array.from({ length: 51 }, (_, n) => ({ id: String(n), sendId: 'receipt-' + n, content: '', seen: [] }))
    const ids = idsToAsk(items)
    const batches: string[][] = []
    const api = createApi({
      baseUrl: 'https://example.test', getToken: () => 'test', onUnauthorized: jest.fn(),
      fetchImpl: async (_url, init) => {
        const batch: string[] = JSON.parse(String(init?.body)).ids
        batches.push(batch)
        const sends = Object.fromEntries(batch.map((id) => [id, 'sent']))
        return { status: 200, ok: true, text: async () => JSON.stringify({ sends }) } as Response
      },
    })
    const receipts = await api.sendStatuses({ group: 'group1' }, ids)
    expect(batches).toEqual([ids.slice(0, 50), ids.slice(50)])
    expect(reconcileUnsent(items, ids, receipts, [], () => false)).toEqual([])
  })

  it('drops what the server has, keeps what it never got, and never guesses for those', () => {
    const items: Item[] = [
      { id: 'a', content: 'hi', seen: [], sendId: 's-aaaaaaaa' },
      { id: 'b', content: 'hi', seen: [], sendId: 's-bbbbbbbb' },
      { id: 'c', content: 'ok', seen: [], sendId: 's-cccccccc' },
    ]
    // A separate "hi" is on screen: by words it would wrongly pass for b.
    const server = [{ id: 'm1', content: 'hi' }]
    const out = reconcileUnsent(items, ['s-aaaaaaaa', 's-bbbbbbbb', 's-cccccccc'], { 's-aaaaaaaa': 'sent', 's-cccccccc': 'in_doubt' }, server, same)
    expect(out.map((i) => [i.id, i.checked, i.doubt])).toEqual([['b', true, false], ['c', true, true]])
    // Later loads leave a checked send alone, whatever appears.
    expect(reconcileUnsent(out, [], {}, [{ id: 'm2', content: 'hi' }], same).map((i) => i.id)).toEqual(['b', 'c'])
  })

  it('falls back to the transcript only for sends without an id', () => {
    const items: Item[] = [
      { id: 'a', content: 'hi', seen: [] },
      { id: 'b', content: 'yo', seen: [], sendId: 's-bbbbbbbb' },
    ]
    const server = [{ id: 'm1', content: 'hi' }, { id: 'm2', content: 'yo' }]
    // b's id says no time, so only the server's word counts for it.
    expect(reconcileUnsent(items, ['s-bbbbbbbb'], {}, server, same).map((i) => i.id)).toEqual(['b'])
    expect(reconcileUnsent(items, ['s-bbbbbbbb'], null, server, same).map((i) => i.id)).toEqual(['b'])
  })
})

describe('journal peek and drop', () => {
  const j = jest.requireActual('../src/sendJournal') as typeof import('../src/sendJournal')
  beforeEach(() => j.resetJournal())

  it('peeks without taking, and drops only what it is told', () => {
    j.journalStart('chat:p', 'a', { n: 1 }, 0)
    j.journalStart('chat:p', 'b', { n: 2 }, 0)
    j.resetJournal()
    expect(j.journalPeek('chat:p', undefined, 60_000).left.map((e) => e.id)).toEqual(['a', 'b'])
    // Still there: the screen was left during the check.
    expect(j.journalPeek('chat:p', undefined, 60_000).left.map((e) => e.id)).toEqual(['a', 'b'])
    j.journalDrop('chat:p', ['a'])
    expect(j.journalPeek('chat:p', undefined, 60_000).left.map((e) => e.id)).toEqual(['b'])
  })

  it('deletes notes older than a week from storage, not only from the answer', () => {
    const WEEK = 7 * 24 * 3600_000
    j.journalStart('chat:old', 'old', { text: 'a week-old draft' }, 0)
    j.journalStart('chat:old', 'new', { text: 'recent' }, WEEK)
    j.resetJournal()
    expect(j.journalPeek('chat:old', undefined, WEEK + 60_000).left.map((e) => e.id)).toEqual(['new'])
    expect(JSON.stringify([...store.values()])).not.toContain('a week-old draft')
  })

  it('tells a send too old to retry from its id', () => {
    const now = Date.UTC(2026, 11, 5)
    const id = (ms: number) => `${ms.toString(36)}-abcdefgh`
    expect(j.tooOldToRetry(id(now - 27 * 86_400_000), now)).toBe(false)
    expect(j.tooOldToRetry(id(now - 29 * 86_400_000), now)).toBe(true)
    expect(j.tooOldToRetry('not-a-time', now)).toBe(false)
    expect(j.tooOldToRetry(undefined, now)).toBe(false)
  })
})

describe('reconcileUnsent sharing the transcript', () => {
  const j = jest.requireActual('../src/sendJournal') as typeof import('../src/sendJournal')
  type F = { id: string; content: string; seen: string[]; sendId?: string; checked?: boolean; doubt?: boolean; checkAfter?: number }
  const m = (i: F, x: { id: string; content: string }) => x.content === i.content

  it('lets one server message answer for one send only', () => {
    const legacy: F = { id: 'a', content: 'hi', seen: [] }
    const confirmed: F = { id: 'b', content: 'hi', seen: [], sendId: 'id-bbbbbbbb' }
    const left = j.reconcileUnsent([legacy, confirmed], ['id-bbbbbbbb'], { 'id-bbbbbbbb': 'sent' }, [{ id: 'm1', content: 'hi' }], m)
    expect(left.map((x) => x.id)).toEqual(['a'])
  })

  it('reserves ambiguous transcript matches through a failed receipt lookup', () => {
    const legacy: F = { id: 'a', content: 'hi', seen: [] }
    const identified: F = { id: 'b', content: 'hi', seen: [], sendId: 'id-bbbbbbbb' }
    const transcript = [{ id: 'm1', content: 'hi' }]
    const waiting = j.reconcileUnsent([legacy, identified], ['id-bbbbbbbb'], null, transcript, m)
    expect(waiting).toEqual([legacy, identified])
    expect(j.reconcileUnsent(waiting, ['id-bbbbbbbb'], { 'id-bbbbbbbb': 'sent' }, transcript, m)).toEqual([{ ...legacy, seen: ['m1'] }])
  })

  it('keeps a legacy failure when a confirmed send appears after its receipt', () => {
    const legacy: F = { id: 'a', content: 'hi', seen: [] }
    const confirmed: F = { id: 'b', content: 'hi', seen: [], sendId: 'id-bbbbbbbb' }
    const asked = ['id-bbbbbbbb']
    const left = j.reconcileUnsent([legacy, confirmed], asked, { 'id-bbbbbbbb': 'sent' }, [], m)
    const restored = JSON.parse(JSON.stringify(left)) as F[]
    const after = j.reconcileUnsent(restored, [], {}, [{ id: 'm1', content: 'hi' }], m)
    expect(after).toEqual([{ ...legacy, legacyMatchDisabled: true }])
  })

  it('reserves a separate queued send without keeping unrelated legacy failures', () => {
    const legacy: F = { id: 'a', content: 'hi', seen: [] }
    const unrelated: F = { id: 'c', content: 'bye', seen: [] }
    const queued: F = { id: 'b', content: 'hi', seen: [], sendId: 'id-bbbbbbbb' }
    const asked = ['id-bbbbbbbb']
    const after = j.reconcileUnsent([legacy, unrelated], asked, { 'id-bbbbbbbb': 'sent' }, [{ id: 'm1', content: 'bye' }], m, 0, [queued])
    expect(after).toEqual([{ ...legacy, seen: ['m1'], legacyMatchDisabled: true }])
  })

  it('recovers a queued head while offline with or without its persisted queue copy', () => {
    const head = { id: 'q1', sendId: 'file-001' }
    const later = { id: 'q2', sendId: 'file-002' }
    for (const saved of [[head, later], [later]]) {
      const restored = j.recoverQueue(saved, [head], new Set(), null, 'interrupted', 0)
      expect(restored).toEqual([{ ...head, failed: 'interrupted', doubt: true }, later])
      expect(j.waitForReceipt(restored[0])).toBe(true)
      expect(j.recoverQueue(restored, [], new Set([head.sendId]), { [head.sendId]: 'sent' }, 'interrupted', 1)).toEqual([later])
    }
  })

  it('keeps the original queue error when rechecking a send while the app is open', () => {
    const failed = { id: 'queue-1', sendId: 'send-12345', doubt: true, failed: 'Connection lost' }
    const [checked] = j.recoverQueue([failed], [], new Set([failed.sendId]), {}, 'App closed', 100)
    expect(checked.failed).toBe('Connection lost')
    expect(checked).toEqual(expect.objectContaining({ checkAfter: 60_100 }))
  })

  it('starts a new receipt wait when an interrupted retry carried a completed check', () => {
    const stale = { id: 'q', sendId: 'retry-001', checked: true, recheckComplete: true }
    for (const saved of [[stale], []]) {
      const restored = j.recoverQueue(saved, [stale], new Set(), {}, 'interrupted', 100)
      expect(j.waitForReceipt(restored[0])).toBe(true)
      expect(j.idsToAsk(restored, 60_100)).toEqual([stale.sendId])
    }
    expect(j.beginReceipt(stale)).toEqual({ id: 'q', sendId: 'retry-001' })
  })

  it('treats old unclassified cached failures as uncertain and preserves explicit refusals', () => {
    expect(j.waitForReceipt(j.restoreFailure({ sendId: 'old-send' }))).toBe(true)
    expect(j.waitForReceipt(j.restoreFailure({ sendId: 'old-send', doubt: false }))).toBe(true)
    expect(j.waitForReceipt(j.restoreFailure({ sendId: 'new-send', doubt: false, recheckComplete: true }))).toBe(false)
    expect(j.waitForReceipt(j.restoreFailure({}))).toBe(false)
  })

  it('holds Retry for a queued send until the second missing receipt', () => {
    const queued = { sendId: 'id-bbbbbbbb', doubt: true }
    const waiting = j.afterReceiptCheck(queued, 'missing', 0)
    expect(j.waitForReceipt(waiting)).toBe(true)
    expect(j.idsToAsk([waiting], 59_999)).toEqual([])
    expect(j.afterReceiptCheck(waiting, 'missing', 1)).toEqual(waiting)
    expect(j.idsToAsk([waiting], 60_000)).toEqual(['id-bbbbbbbb'])
    expect(j.waitForReceipt(j.afterReceiptCheck(waiting, 'missing', 60_000))).toBe(false)
    expect(j.waitForReceipt(j.afterReceiptCheck(waiting, 'in_doubt', 60_000))).toBe(true)
  })

  it('rechecks an entry marked missing by an older app', () => {
    const item = { sendId: 'id-bbbbbbbb', checked: true, doubt: false }
    expect(j.idsToAsk([item], 0)).toEqual(['id-bbbbbbbb'])
    expect(j.waitForReceipt(j.afterReceiptCheck(item, 'missing', 0))).toBe(true)
  })

  it('rechecks a missing receipt after the original request had time to arrive', () => {
    const identified: F = { id: 'b', content: 'hi', seen: [], sendId: 'id-bbbbbbbb' }
    const waiting = j.reconcileUnsent([identified], ['id-bbbbbbbb'], {}, [], m, 0)
    expect(j.idsToAsk(waiting, 59_999)).toEqual([])
    const again = j.idsToAsk(waiting, 60_000)
    expect(again).toEqual(['id-bbbbbbbb'])
    expect(j.reconcileUnsent(waiting, again, { 'id-bbbbbbbb': 'sent' }, [], m, 60_000)).toEqual([])
    expect(j.idsToAsk(j.reconcileUnsent(waiting, again, {}, [], m, 60_000), 120_000)).toEqual([])
  })

  it('keeps an identified send without a receipt even if another device sent the same text', () => {
    const at = Date.UTC(2026, 11, 5, 12)
    const sid = `${at.toString(36)}-cccccccc`
    const lost: F = { id: 'c', content: 'yo', seen: ['m0'], sendId: sid }
    const after = [{ id: 'm2', content: 'yo', createdAt: new Date(at + 1000).toISOString() }]
    const before = [{ id: 'm1', content: 'yo', createdAt: new Date(at - 3_600_000).toISOString() }]
    expect(j.reconcileUnsent([lost], [sid], {}, after, m, at)).toEqual([{ ...lost, checked: true, doubt: false, checkAfter: at + 60_000 }])
    expect(j.reconcileUnsent([lost], [sid], {}, before, m).map((x) => x.id)).toEqual(['c'])
    // The same rule applies on later polls and during a failed status lookup.
    expect(j.reconcileUnsent([lost], [sid], null, after, m)).toEqual([lost])
    const again = { ...lost, checked: true }
    expect(j.reconcileUnsent([again], [sid], {}, after, m).map((x) => x.id)).toEqual(['c'])
  })
})

describe('reconcileUnsent when the server could not be asked', () => {
  const j = jest.requireActual('../src/sendJournal') as typeof import('../src/sendJournal')
  it('keeps a send the server already said it never got', () => {
    const checked = { id: 'k', content: 'same', seen: [], sendId: 'id-kkkkkkkk', checked: true }
    const legacy = { id: 'l', content: 'other', seen: [] }
    const out = j.reconcileUnsent([checked, legacy], [], null, [{ id: 'm9', content: 'same' }, { id: 'm8', content: 'other' }], (i, m) => i.content === m.content)
    expect(out.map((x) => x.id)).toEqual(['k'])
  })
})
