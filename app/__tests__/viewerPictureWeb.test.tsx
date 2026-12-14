// The Mac app (web build): the full-screen viewer keeps a picture's original only while it is open.
import { act, renderHook } from '@testing-library/react-native'
import { Platform } from 'react-native'

jest.mock('../src/mediaCache', () => ({
  cacheMedia: jest.fn(async () => null),
  cachedMedia: jest.fn(() => null),
  forgetMedia: jest.fn(async () => undefined),
}))

// eslint-disable-next-line import/first
import { cacheMedia } from '../src/mediaCache'
// eslint-disable-next-line import/first
import { useViewerPicture } from '../src/ImageViewer'

const os = Object.getOwnPropertyDescriptor(Platform, 'OS')
let made = 0
let revoked: string[] = []
const source = { uri: 'https://x.test/files/1', preview: 'blob:preview', headers: { authorization: 'Bearer t' } }

beforeEach(() => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'web' })
  made = 0
  revoked = []
  URL.createObjectURL = jest.fn(() => `blob:original-${++made}`)
  URL.revokeObjectURL = jest.fn((u: string) => void revoked.push(u))
  global.fetch = jest.fn(async () => ({ ok: true, blob: async () => ({ size: 5_000_000 }) })) as unknown as typeof fetch
  jest.mocked(cacheMedia).mockClear()
})

afterEach(() => {
  if (os) Object.defineProperty(Platform, 'OS', os)
})

const flush = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0))
})

it('shows its own copy of the original and releases it when the viewer closes', async () => {
  const view = await renderHook(({ visible }: { visible: boolean }) => useViewerPicture(source, visible), { initialProps: { visible: true } })
  await flush()
  expect(global.fetch).toHaveBeenCalledWith(source.uri, expect.objectContaining({ headers: source.headers }))
  expect(view.result.current.full).toBe('blob:original-1')
  // Never handed to the shared cache, which keeps what it holds until sign-out.
  expect(cacheMedia).not.toHaveBeenCalledWith(source.uri, expect.anything())

  await act(async () => view.rerender({ visible: false }))
  expect(revoked).toEqual(['blob:original-1'])

  // Opening again fetches a new copy instead of drawing the released address.
  await act(async () => view.rerender({ visible: true }))
  expect(view.result.current.full).not.toBe('blob:original-1')
  await flush()
  expect(view.result.current.full).toBe('blob:original-2')
})

it('cancels a download on close, and releases a copy that still arrives', async () => {
  let finish: (v: unknown) => void = () => undefined
  let signal: AbortSignal | undefined
  global.fetch = jest.fn((_: string, init?: RequestInit) => {
    signal = init?.signal ?? undefined
    return new Promise((r) => (finish = r))
  }) as unknown as typeof fetch
  const view = await renderHook(({ visible }: { visible: boolean }) => useViewerPicture(source, visible), { initialProps: { visible: true } })
  await act(async () => view.rerender({ visible: false }))
  expect(signal?.aborted).toBe(true)
  await act(async () => {
    finish({ ok: true, blob: async () => ({ size: 1 }) })
    await new Promise((r) => setTimeout(r, 0))
  })
  expect(revoked).toEqual(['blob:original-1'])
  expect(view.result.current.full).toBeNull()
})

it('falls back to the network address when the original cannot be fetched', async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 502 })) as unknown as typeof fetch
  const view = await renderHook(() => useViewerPicture(source, true))
  await flush()
  expect(view.result.current.fullSource).toEqual({ uri: source.uri, headers: source.headers })
  expect(revoked).toEqual([])
})
