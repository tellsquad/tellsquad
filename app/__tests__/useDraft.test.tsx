import { act, renderHook } from '@testing-library/react-native'
import { clearDrafts, readDraft } from '../src/drafts'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  // Focus as a mounted screen sees it: once, after mount.
  return { useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]) }
})
jest.mock('../src/cache', () => {
  const store = new Map<string, unknown>()
  return { readCache: (k: string) => store.get(k) ?? null, writeCache: (k: string, v: unknown) => void store.set(k, v), __store: store }
})
const store = (jest.requireMock('../src/cache') as { __store: Map<string, unknown> }).__store
// eslint-disable-next-line import/first
import { useDraft } from '../src/drafts'

describe('useDraft on a mounted screen', () => {
  beforeEach(() => {
    clearDrafts()
    store.clear()
  })

  it('keeps what was typed after the chat closes and opens again', async () => {
    const first = await renderHook(() => useDraft('chat:a'))
    await act(async () => first.result.current[1]('half a thought'))
    expect(first.result.current[0]).toBe('half a thought')
    await first.unmount()
    // Saved on the phone as the chat closed.
    expect(store.get('draft:chat:a')).toBe('half a thought')
    clearDrafts() // the app started again
    const again = await renderHook(() => useDraft('chat:a'))
    expect(again.result.current[0]).toBe('half a thought')
  })

  it('shows each chat its own words when one screen switches chats', async () => {
    const view = await renderHook(({ id }: { id: string }) => useDraft(id), { initialProps: { id: 'chat:a' } })
    await act(async () => view.result.current[1]('for a'))
    const setA = view.result.current[1]
    await view.rerender({ id: 'chat:b' })
    expect(view.result.current[0]).toBe('')
    await act(async () => view.result.current[1]('for b'))
    // A late setter from chat a (a failed send putting its caption back) writes chat a, not b.
    await act(async () => setA('a again'))
    expect(view.result.current[0]).toBe('for b')
    expect(readDraft('chat:a')).toBe('a again')
    await view.rerender({ id: 'chat:a' })
    expect(view.result.current[0]).toBe('a again')
  })

  it('forgets a sent draft at once, so closing right after does not bring it back', async () => {
    const view = await renderHook(() => useDraft('chat:a'))
    await act(async () => view.result.current[1]('send me'))
    await act(async () => view.result.current[1](''))
    expect(store.get('draft:chat:a')).toBe('')
    clearDrafts()
    expect(readDraft('chat:a')).toBe('')
  })
})
