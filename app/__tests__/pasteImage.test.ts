const mockGetImage = jest.fn()
const mockWrite = jest.fn(async () => undefined)
jest.mock('expo-clipboard', () => ({ getImageAsync: (...a: unknown[]) => mockGetImage(...a), hasImageAsync: jest.fn(async () => false), addClipboardListener: jest.fn(() => ({ remove: jest.fn() })) }))
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', EncodingType: { Base64: 'base64' }, writeAsStringAsync: (...a: unknown[]) => mockWrite(...(a as [])) }))
jest.mock('expo-image-picker', () => ({}))
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }))
jest.mock('../modules/share-intake', () => ({ ShareIntake: null }))
jest.mock('expo-document-picker', () => ({}))

import { base64Bytes, base64Of, pasteImageFile, pastedResult } from '../src/pasteImage'

describe('paste image', () => {
  it('reads the size and data of a data URI', () => {
    expect(base64Of('data:image/jpeg;base64,QUJD')).toBe('QUJD')
    expect(base64Of('QUJD')).toBe('QUJD')
    expect(base64Bytes('QUJD')).toBe(3)
    expect(base64Bytes('QUI=')).toBe(2)
    expect(base64Bytes('QQ==')).toBe(1)
  })

  it('saves the copied picture as a file to send', async () => {
    mockGetImage.mockResolvedValueOnce({ data: 'data:image/jpeg;base64,QUJD', size: { width: 1, height: 1 } })
    const r = await pasteImageFile(42)
    expect(r).toEqual({ ok: true, file: { uri: 'file:///cache/pasted-42.jpg', name: 'pasted-42.jpg', type: 'image/jpeg', size: 3 } })
    expect(mockWrite).toHaveBeenCalledWith('file:///cache/pasted-42.jpg', 'QUJD', { encoding: 'base64' })
  })

  it('says so when nothing is there, or it is too big', async () => {
    mockGetImage.mockResolvedValueOnce(null)
    expect(await pasteImageFile()).toEqual({ ok: false, reason: 'empty' })
    mockGetImage.mockResolvedValueOnce({ data: 'A'.repeat(15 * 1024 * 1024) })
    expect(await pasteImageFile()).toEqual({ ok: false, reason: 'too_large' })
    mockGetImage.mockRejectedValueOnce(new Error('denied'))
    expect(await pasteImageFile()).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('pastedResult', () => {
  const f = (o: Partial<{ name: string; type: string; size: number | null; uri: string | null; tooLarge: boolean }>) => ({ name: 'a.png', type: 'image/png', size: 10, uri: 'file:///c/a.png', tooLarge: false, ...o })
  it('takes the first picture that was copied', () => {
    const r = pastedResult({ files: [f({ uri: null }), f({ name: 'b.png', uri: 'file:///c/b.png' })], skipped: 0 })
    expect(r).toEqual({ ok: true, file: { uri: 'file:///c/b.png', name: 'b.png', type: 'image/png', size: 10 } })
  })
  it('says too large, failed, or nothing', () => {
    expect(pastedResult({ files: [f({ uri: null, tooLarge: true })], skipped: 0 })).toEqual({ ok: false, reason: 'too_large' })
    expect(pastedResult({ files: [f({ uri: null })], skipped: 0 })).toEqual({ ok: false, reason: 'failed' })
    expect(pastedResult({ files: [], skipped: 0 })).toEqual({ ok: false, reason: 'empty' })
    expect(pastedResult(null)).toEqual({ ok: false, reason: 'empty' })
  })
})
