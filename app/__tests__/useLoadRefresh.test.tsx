import { act, renderHook } from '@testing-library/react-native'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  // Focus as a mounted screen sees it: once, after mount.
  return { useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]) }
})
jest.mock('../src/cache', () => ({ readCache: () => null, writeCache: () => undefined }))
// eslint-disable-next-line import/first
import { useLoad } from '../src/hooks'

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('useLoad refresh', () => {
  it('waits for a load asked for after it, not one already on its way', async () => {
    const answers: ReturnType<typeof deferred<string>>[] = []
    const fn = () => {
      const d = deferred<string>()
      answers.push(d)
      return d.promise
    }
    const view = await renderHook(() => useLoad(fn))
    expect(answers).toHaveLength(1)
    let landed: boolean | null = null
    await act(async () => {
      void view.result.current.refresh().then((ok) => (landed = ok))
    })
    // The focus load was on its way before the refresh: its answer does not settle it.
    await act(async () => answers[0].resolve('before'))
    expect(view.result.current.data).toBe('before')
    expect(landed).toBeNull()
    expect(answers).toHaveLength(2)
    await act(async () => answers[1].resolve('after'))
    expect(view.result.current.data).toBe('after')
    expect(landed).toBe(true)
    await view.unmount()
  })

  it('is settled by a newer load that overtook its own', async () => {
    const answers: ReturnType<typeof deferred<string>>[] = []
    const fn = () => {
      const d = deferred<string>()
      answers.push(d)
      return d.promise
    }
    const view = await renderHook(() => useLoad(fn))
    await act(async () => answers[0].resolve('first'))
    let landed: boolean | null = null
    await act(async () => {
      void view.result.current.refresh().then((ok) => (landed = ok))
    })
    // A pull to refresh overtakes the quiet one; its answer is shown, and counts.
    await act(async () => {
      void view.result.current.reload()
    })
    await act(async () => answers[2].resolve('pulled'))
    await act(async () => answers[1].resolve('dropped'))
    expect(view.result.current.data).toBe('pulled')
    expect(landed).toBe(true)
    await view.unmount()
  })

  it('answers false when the screen closes first, and asks nothing more', async () => {
    const answers: ReturnType<typeof deferred<string>>[] = []
    const fn = () => {
      const d = deferred<string>()
      answers.push(d)
      return d.promise
    }
    const view = await renderHook(() => useLoad(fn))
    let landed: boolean | null = null
    await act(async () => {
      void view.result.current.refresh().then((ok) => (landed = ok))
    })
    await view.unmount()
    await act(async () => answers[0].resolve('late'))
    expect(landed).toBe(false)
    expect(answers).toHaveLength(1)
  })
})
