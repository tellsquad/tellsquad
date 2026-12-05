jest.mock('react-native', () => ({ Platform: { OS: 'web' }, Share: { share: jest.fn() } }))
jest.mock('expo-file-system/legacy', () => ({
  get cacheDirectory() {
    throw new Error('no file system on the web')
  },
  downloadAsync: () => {
    throw new Error('no file system on the web')
  },
}))
jest.mock('expo-intent-launcher', () => ({}))
jest.mock('expo-file-system', () => ({ File: class { exists = false }, Paths: { document: '/' } }))
jest.mock('expo-updates', () => ({ isEnabled: false, reloadAsync: jest.fn() }))
jest.mock('../src/cache', () => ({ readCache: () => null, writeCache: () => undefined }))

import { downloadToPhone } from '../src/fileActions'
import { t } from '../src/i18n'

describe('a File transfer file in the Mac app (web build)', () => {
  const realCreate = URL.createObjectURL
  let made: Blob[] = []
  beforeEach(() => {
    made = []
    URL.createObjectURL = (b: Blob) => {
      made.push(b)
      return `blob:test/${made.length}`
    }
  })
  afterAll(() => {
    URL.createObjectURL = realCreate
  })
  const answer = (status: number, body = '') => {
    globalThis.fetch = jest.fn(async () => ({ ok: status >= 200 && status < 300, status, blob: async () => new Blob([body]) })) as unknown as typeof fetch
  }

  it('is read into memory and handed on as a blob address, with its real size and type', async () => {
    answer(200, 'x'.repeat(42))
    const f = await downloadToPhone('https://openclawlaunch.com/d/abc', 'Tax/Certificate.pdf', 7)
    expect(f).toEqual({ uri: 'blob:test/1', name: 'Tax_Certificate.pdf', type: 'application/pdf', size: 42 })
    expect(made[0].type).toBe('application/pdf')
    expect(globalThis.fetch).toHaveBeenCalledWith('https://openclawlaunch.com/d/abc', { credentials: 'omit' })
  })

  it('says the host is still turning on for a 409', async () => {
    answer(409)
    await expect(downloadToPhone('https://openclawlaunch.com/d/abc', 'a.pdf')).rejects.toThrow(t('files.hostAsleep'))
  })

  it('says the download failed for anything else', async () => {
    answer(404)
    await expect(downloadToPhone('https://openclawlaunch.com/d/abc', 'a.pdf')).rejects.toThrow(t('files.downloadFailed'))
    expect(made).toHaveLength(0)
  })
})
