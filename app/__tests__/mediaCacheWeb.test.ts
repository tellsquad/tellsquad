// The Mac app (web build): pictures live in memory as blob: addresses.
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: null, deleteAsync: jest.fn() }))
jest.mock('expo-file-system', () => ({ File: jest.fn() }))
jest.mock('expo-crypto', () => ({ digestStringAsync: jest.fn(), CryptoDigestAlgorithm: { SHA256: 'SHA256' } }))

import { cacheMedia, cachedMedia, clearMedia, seedMedia } from '../src/mediaCache'

let made = 0
const revoked: string[] = []

beforeEach(() => {
  clearMedia()
  made = 0
  revoked.length = 0
  URL.createObjectURL = jest.fn(() => `blob:${++made}`)
  URL.revokeObjectURL = jest.fn((u: string) => void revoked.push(u))
  global.fetch = jest.fn(async () => ({ ok: true, blob: async () => ({ size: 1 }) })) as unknown as typeof fetch
})

const url = (n: number) => `https://x.test/pic/${n}?exp=1&sig=a`

it('keeps pictures for the window and releases its own on sign-out, never a picked file', async () => {
  seedMedia(url(100), 'blob:picked')
  await Promise.resolve()
  await cacheMedia(url(1))
  await cacheMedia(url(2))
  expect(revoked).toEqual([])
  expect(cachedMedia(url(1))).toBe('blob:1')
  clearMedia()
  expect(revoked).toEqual(['blob:1', 'blob:2'])
  expect(cachedMedia(url(1))).toBeNull()
})

it('releases a download that finished after sign-out', async () => {
  let finish: (v: unknown) => void = () => undefined
  global.fetch = jest.fn(() => new Promise((r) => (finish = r))) as unknown as typeof fetch
  const p = cacheMedia(url(1))
  clearMedia()
  finish({ ok: true, blob: async () => ({ size: 1 }) })
  expect(await p).toBeNull()
  expect(revoked).toEqual(['blob:1'])
})
