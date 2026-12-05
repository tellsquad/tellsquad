// Web storage path: the friend link waits in localStorage across a sign-in.
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('expo-file-system', () => ({ File: class {}, Paths: {} }))

const store = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
} as Storage

import { holdFriend, holdInvite, takeFriend, takeInvite } from '../src/pendingInvite'

describe('a friend link opened while signed out', () => {
  beforeEach(() => store.clear())

  it('comes back once after sign-in', () => {
    holdFriend('sam.k')
    expect(takeFriend()).toBe('sam.k')
    expect(takeFriend()).toBeNull()
  })

  it('is not taken by the invite check that runs first', () => {
    holdFriend('sam.k')
    expect(takeInvite()).toBeNull()
    expect(takeFriend()).toBe('sam.k')
  })

  it('leaves a waiting invite to the invite check', () => {
    holdInvite('A'.repeat(22))
    expect(takeFriend()).toBeNull()
    expect(takeInvite()).toBe('A'.repeat(22))
  })

  it('refuses a malformed ID', () => {
    holdFriend('Bad ID!')
    expect(takeFriend()).toBeNull()
  })
})
