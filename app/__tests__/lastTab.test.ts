const mockStore = new Map<string, unknown>()
jest.mock('../src/cache', () => ({
  readCache: (k: string) => mockStore.get(k) ?? null,
  writeCache: (k: string, v: unknown) => void mockStore.set(k, v),
}))

import { forgetRestore, rememberTab, tabToRestore } from '../src/lastTab'

describe('the tab a restart comes back to', () => {
  beforeEach(() => {
    mockStore.clear()
    forgetRestore()
  })
  it('stays on Chats when nothing else was open', () => {
    expect(tabToRestore()).toBeNull()
    rememberTab('index')
    forgetRestore()
    expect(tabToRestore()).toBeNull()
  })
  it('does not pull a later first visit to Chats away once another tab was shown', () => {
    mockStore.set('tab:last', 'sessions')
    rememberTab('groups')
    expect(tabToRestore()).toBeNull()
  })
  it('goes back to the last tab, once per start', () => {
    rememberTab('groups')
    forgetRestore()
    expect(tabToRestore()).toBe('groups')
    expect(tabToRestore()).toBeNull()
  })
  it('ignores names that are not tabs', () => {
    rememberTab('settings')
    forgetRestore()
    expect(tabToRestore()).toBeNull()
  })
})
