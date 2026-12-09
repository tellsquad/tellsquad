jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///big.jpg', fileName: 'big.jpg', mimeType: 'image/jpeg', fileSize: 101 * 1024 * 1024 }] })),
}))
jest.mock('expo-file-system/legacy', () => ({
  getInfoAsync: jest.fn(async () => ({ exists: true, size: 2300 })),
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  writeAsStringAsync: jest.fn(async () => undefined),
}))
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}))

import * as ImagePicker from 'expo-image-picker'
import { addFiles, batchFiles, CODING_FILE_BYTES, fitTotal, jpegName, MAX_FILE_BYTES, pickFile, pickFiles, sendsAsJpeg, tooLargeMessage, uploadTimeoutMs } from '../src/pickFile'

describe('pickFile', () => {
  it('refuses a file over 100 MB before uploading', async () => {
    const r = await pickFile('photo')
    expect(r).toMatchObject({ ok: false, reason: 'too_large', file: { name: 'big.jpg' } })
    if (!r.ok && r.reason === 'too_large') expect(tooLargeMessage(r.file)).toBe('big.jpg is 101.0 MB. Files must be under 100 MB.')
  })
  it('stays under Cloudflare’s 100 MiB upload limit with room for the form', () => {
    expect(MAX_FILE_BYTES).toBe(100 * 1024 * 1024 - 256 * 1024)
  })
  it('keeps a wallpaper at 10 MB', async () => {
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
      canceled: false, assets: [{ uri: 'file:///w.jpg', width: 720, height: 1280, mimeType: 'image/jpeg', fileSize: 11 * 1024 * 1024 }],
    })
    await expect(pickFile('wallpaper')).resolves.toMatchObject({ ok: false, reason: 'too_large' })
  })
  it('keeps a wallpaper PNG at full quality without requesting a JPEG copy', async () => {
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
      canceled: false, assets: [{ uri: 'file:///alpine.png', width: 720, height: 1280, mimeType: 'image/png', fileSize: 800_000 }],
    })
    await expect(pickFile('wallpaper')).resolves.toMatchObject({ ok: true, file: { uri: 'file:///alpine.png', type: 'image/png' } })
    expect(ImagePicker.launchImageLibraryAsync).toHaveBeenLastCalledWith(expect.objectContaining({ quality: 1, base64: false }))
  })
  it('checks the size of the exported logo and keeps its transparency', async () => {
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
      canceled: false, assets: [{ uri: 'file:///logo.png', width: 400, height: 400, mimeType: 'image/png', fileSize: 6 * 1024 * 1024, base64: 'QUJD' }],
    })
    await expect(pickFile('logo')).resolves.toMatchObject({ ok: true, file: { uri: 'file:///logo.png', type: 'image/png', size: 2300 } })
  })
  it('reports a cancelled pick', async () => {
    await expect(pickFile('file')).resolves.toEqual({ ok: false, reason: 'cancelled' })
  })
})

describe('photo sending helpers', () => {
  it('gives big files on slow connections more time, within limits', () => {
    expect(uploadTimeoutMs(300_000)).toBe(120_000)
    expect(uploadTimeoutMs(3 * 1024 * 1024)).toBe(384_000)
    expect(uploadTimeoutMs(10 * 1024 * 1024)).toBe(1_280_000)
    expect(uploadTimeoutMs(100 * 1024 * 1024)).toBe(1_800_000)
    expect(uploadTimeoutMs(null)).toBe(1_280_000)
  })

  it('sends screenshots and the like as JPEG, but not GIFs or JPEGs', () => {
    expect(sendsAsJpeg('image/png')).toBe(true)
    expect(sendsAsJpeg('image/HEIC')).toBe(true)
    expect(sendsAsJpeg('image/gif')).toBe(false)
    expect(sendsAsJpeg('image/jpeg')).toBe(false)
  })

  it('renames to .jpg', () => {
    expect(jpegName('Screenshot_20261106.png')).toBe('Screenshot_20261106.jpg')
    expect(jpegName('photo')).toBe('photo.jpg')
  })

  it('sends a PNG screenshot as the JPEG copy from the picker', async () => {
    ;(ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///shot.png', fileName: 'Screenshot_1.png', mimeType: 'image/png', fileSize: 3_000_000, base64: 'QUJD' }],
    })
    const r = await pickFile('photo')
    expect(r).toMatchObject({ ok: true, file: { name: 'Screenshot_1.jpg', type: 'image/jpeg', size: 3 } })
    expect(ImagePicker.launchImageLibraryAsync).toHaveBeenLastCalledWith(expect.objectContaining({ base64: true, quality: 0.7 }))
  })
})

describe('addFiles', () => {
  const f = (name: string) => ({ uri: `file:///${name}`, name, type: 'image/jpeg', size: 1 })
  it('renames a name already taken, keeping the extension', () => {
    expect(addFiles([f('IMG_1.jpg')], [f('IMG_1.jpg'), f('IMG_1.jpg'), f('notes')]).map((x) => x.name)).toEqual(['IMG_1.jpg', 'IMG_1 (2).jpg', 'IMG_1 (3).jpg', 'notes'])
  })
  it('stops at ten files', () => {
    expect(addFiles([], Array.from({ length: 12 }, (_, i) => f(`p${i}.jpg`)))).toHaveLength(10)
  })
})

describe('pickFiles', () => {
  it('keeps a too-large photo apart so the rest can still go', async () => {
    const r = await pickFiles('photo', 10)
    expect(r).toMatchObject({ ok: true, files: [], tooLarge: [{ name: 'big.jpg' }] })
  })
  it('reports a cancelled file pick', async () => {
    expect(await pickFiles('file', 10)).toEqual({ ok: false, reason: 'cancelled' })
  })
  it('holds a coding chat to its own 10 MB', async () => {
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
      canceled: false, assets: [{ uri: 'file:///m.jpg', fileName: 'm.jpg', width: 1, height: 1, mimeType: 'image/jpeg', fileSize: 20 * 1024 * 1024 }],
    })
    const r = await pickFiles('photo', 1, CODING_FILE_BYTES)
    expect(r).toMatchObject({ ok: true, files: [], tooLarge: [{ name: 'm.jpg' }] })
    if (r.ok) expect(tooLargeMessage(r.tooLarge[0], CODING_FILE_BYTES)).toBe('m.jpg is 20.0 MB. Files must be under 10 MB.')
  })
})

describe('one group send stays within 100 MB', () => {
  const MB = 1024 * 1024
  const f = (name: string, mb: number | null) => ({ uri: `file:///${name}`, name, type: 'application/pdf', size: mb === null ? null : mb * MB })
  it('takes what fits beside the files already waiting', () => {
    const r = fitTotal([f('a', 60)], [f('b', 30), f('c', 20), f('d', 5)])
    expect(r.fits.map((x) => x.name)).toEqual(['b', 'd'])
    expect(r.left.map((x) => x.name)).toEqual(['c'])
  })
  it('splits by size as well as by count', () => {
    const files = [f('a', 60), f('b', 30), f('c', 20), f('d', null), f('e', 99)]
    expect(batchFiles(files, 10).map((b) => b.map((x) => x.name))).toEqual([['a', 'b'], ['c', 'd'], ['e']])
    expect(batchFiles([f('a', 1), f('b', 1), f('c', 1)], 2).map((b) => b.length)).toEqual([2, 1])
  })
})
