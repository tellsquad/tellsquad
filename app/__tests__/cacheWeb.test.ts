jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('expo-file-system', () => ({
  Directory: class {
    constructor() {
      throw new Error('no app folder on the web')
    }
  },
  File: class {},
  Paths: {},
}))

class MemoryStorage {
  data = new Map<string, string>()
  limit = Infinity
  get length() {
    return this.data.size
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    const used = [...this.data.entries()].filter(([key]) => key !== k).reduce((n, [, val]) => n + val.length, 0)
    if (used + v.length > this.limit) throw new Error('QuotaExceededError')
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
}

const store = new MemoryStorage()
;(globalThis as { localStorage?: unknown }).localStorage = store

import { clearCache, enableCache, readCache, writeCache } from '../src/cache'

describe('saved copies in the Mac app (web build)', () => {
  beforeEach(() => {
    store.data.clear()
    store.limit = Infinity
    enableCache()
  })
  it('writes and reads back through the window storage', () => {
    writeCache('bots', { bots: [1, 2] })
    expect(readCache('bots')).toEqual({ bots: [1, 2] })
  })
  it('drops the oldest copies when storage is full, and keeps the new one', () => {
    const now = jest.spyOn(Date, 'now')
    now.mockReturnValue(1)
    writeCache('chat:old', 'x'.repeat(400))
    now.mockReturnValue(2)
    writeCache('chat:mid', 'y'.repeat(400))
    store.limit = 1100
    now.mockReturnValue(3)
    writeCache('bots', 'z'.repeat(400))
    now.mockRestore()
    expect(readCache('bots')).toBe('z'.repeat(400))
    expect(readCache('chat:old')).toBeNull()
  })
  it('never evicts unsent messages or their notes to make room', () => {
    const now = jest.spyOn(Date, 'now')
    now.mockReturnValue(1)
    writeCache('journal:chat:a', 'j'.repeat(400))
    writeCache('queue:a', 'q'.repeat(400))
    store.limit = 1100
    now.mockReturnValue(2)
    // No room without dropping one of them: the write fails and both stay.
    expect(writeCache('bots', 'z'.repeat(400))).toBe(false)
    now.mockRestore()
    expect(readCache('journal:chat:a')).toBe('j'.repeat(400))
    expect(readCache('queue:a')).toBe('q'.repeat(400))
  })
  it('sign-out removes every saved copy and leaves other keys alone', () => {
    store.setItem('tab:other', 'keep')
    writeCache('bots', 1)
    clearCache()
    expect(readCache('bots')).toBeNull()
    expect(store.getItem('tab:other')).toBe('keep')
    expect([...store.data.keys()].some((k) => k.startsWith('inbox-cache:'))).toBe(false)
  })
})
