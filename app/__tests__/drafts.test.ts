jest.mock('../src/cache', () => {
  const store = new Map<string, unknown>()
  return { readCache: (k: string) => store.get(k) ?? null, writeCache: (k: string, v: unknown) => void store.set(k, v), __store: store }
})
import { clearDrafts, keepDraft, readDraft, saveDraft } from '../src/drafts'

const store = (jest.requireMock('../src/cache') as { __store: Map<string, unknown> }).__store

describe('drafts', () => {
  beforeEach(() => {
    clearDrafts()
    store.clear()
  })

  it('keeps unsent words per chat', () => {
    keepDraft('a', 'half a thought')
    keepDraft('b', 'other')
    expect(readDraft('a')).toBe('half a thought')
    expect(readDraft('b')).toBe('other')
    expect(readDraft('c')).toBe('')
  })

  it('survives the app closing once saved, and forgets a sent draft', () => {
    keepDraft('a', 'half a thought')
    saveDraft('a')
    clearDrafts() // the app starts again
    expect(readDraft('a')).toBe('half a thought')
    // Sent: the composer is empty, and so is the saved copy.
    keepDraft('a', '')
    saveDraft('a')
    clearDrafts()
    expect(readDraft('a')).toBe('')
  })

  it('does not keep spaces alone, or write for a chat never typed in', () => {
    keepDraft('a', '   ')
    expect(readDraft('a')).toBe('')
    saveDraft('never')
    expect(store.has('draft:never')).toBe(false)
  })
})
