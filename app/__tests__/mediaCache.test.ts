jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  deleteAsync: jest.fn(),
  getInfoAsync: jest.fn(),
  makeDirectoryAsync: jest.fn(),
  moveAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  readDirectoryAsync: jest.fn(),
}))
jest.mock('expo-file-system', () => ({
  File: class {
    static downloadFileAsync = jest.fn()
    readonly uri: string

    constructor(uri: string) {
      this.uri = uri
    }
  },
}))
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: jest.fn(),
}))
import * as Crypto from 'expo-crypto'
import { File } from 'expo-file-system'
import * as FileSystem from 'expo-file-system/legacy'
import { cachePdf, clearMedia, knownRatio, mediaKey, rememberRatio } from '../src/mediaCache'

describe('mediaKey', () => {
  it('is the same for one picture whatever expiry the server signed it with', () => {
    const a = 'https://openclawlaunch.com/api/mobile/groups/g1/attachments/x.jpg?exp=1794120000&sig=abc'
    const b = 'https://openclawlaunch.com/api/mobile/groups/g1/attachments/x.jpg?exp=1794120060&sig=def'
    expect(mediaKey(a)).toBe(mediaKey(b))
    expect(mediaKey(a)).toBe('https://openclawlaunch.com/api/mobile/groups/g1/attachments/x.jpg')
  })
  it('keeps what tells pictures apart', () => {
    expect(mediaKey('https://x/api/mobile/chats/k/bot-file?path=a.png&exp=1&sig=2')).toBe('https://x/api/mobile/chats/k/bot-file?path=a.png')
    expect(mediaKey('https://x/a.png?path=b')).not.toBe(mediaKey('https://x/a.png?path=c'))
    expect(mediaKey('https://x/a.png')).toBe('https://x/a.png')
  })
  it('remembers a picture shape across signatures', () => {
    rememberRatio('https://x/p.jpg?exp=1&sig=a', 0.75)
    expect(knownRatio('https://x/p.jpg?exp=2&sig=b')).toBe(0.75)
  })
})

describe('cachePdf', () => {
  const saved = new Set<string>()
  const name = 'Employment contract.pdf'

  beforeEach(() => {
    jest.resetAllMocks()
    saved.clear()
    jest.mocked(Crypto.digestStringAsync).mockResolvedValue('hash')
    jest.mocked(FileSystem.makeDirectoryAsync).mockResolvedValue(undefined)
    jest.mocked(FileSystem.deleteAsync).mockImplementation(async (uri) => {
      for (const file of saved) if (file === uri || file.startsWith(uri)) saved.delete(file)
    })
    jest.mocked(FileSystem.readDirectoryAsync).mockResolvedValue([])
    jest.mocked(FileSystem.getInfoAsync).mockImplementation(async (uri) => saved.has(uri)
      ? { exists: true, uri, isDirectory: false, size: 100, modificationTime: 0 }
      : { exists: false, uri, isDirectory: false })
    jest.mocked(FileSystem.moveAsync).mockImplementation(async ({ from, to }) => {
      saved.delete(from)
      saved.add(to)
    })
    jest.mocked(FileSystem.readAsStringAsync).mockImplementation(async (_, options) => options?.length === 5 ? '%PDF-' : '%%EOF\n')
    jest.mocked(File.downloadFileAsync).mockImplementation(async (_, destination) => {
      saved.add(destination.uri)
      return destination as File
    })
  })

  it('downloads once, reuses the same PDF, and fetches it again if Android evicts it', async () => {
    const link = jest.fn(async () => ({ url: 'https://example.com/signed-link' }))
    const opened = await Promise.all([cachePdf('message:1', name, link), cachePdf('message:1', name, link)])
    expect(opened).toEqual(Array(2).fill('file:///cache/chat-pdfs/hash/Employment%20contract.pdf'))
    expect(await cachePdf('message:1', name, link)).toBe(opened[0])
    expect(link).toHaveBeenCalledTimes(1)
    expect(File.downloadFileAsync).toHaveBeenCalledTimes(1)

    saved.clear()
    expect(await cachePdf('message:1', name, link)).toBe(opened[0])
    expect(File.downloadFileAsync).toHaveBeenCalledTimes(2)
  })

  it('discards a failed download so the next tap can retry', async () => {
    const source = async () => ({ url: 'https://example.com/file.pdf' })
    jest.mocked(File.downloadFileAsync).mockImplementationOnce(async (_, destination) => {
      saved.add(destination.uri)
      throw new Error('Connection lost during download')
    })
    expect(await cachePdf('message:2', name, source)).toBeNull()
    expect(saved.size).toBe(0)
    expect(await cachePdf('message:2', name, source)).toMatch(/\.pdf$/)
    expect(File.downloadFileAsync).toHaveBeenCalledTimes(2)
  })

  it.each([
    { header: '<html', tail: undefined },
    { header: '%PDF-', tail: 'truncated' },
  ])('does not cache an invalid download with header $header', async ({ header, tail }) => {
    jest.mocked(FileSystem.readAsStringAsync).mockResolvedValueOnce(header)
    if (tail) jest.mocked(FileSystem.readAsStringAsync).mockResolvedValueOnce(tail)
    const source = async () => ({ url: 'https://example.com/file.pdf' })
    expect(await cachePdf('message:3', name, source)).toBeNull()
    expect(saved.size).toBe(0)
    expect(await cachePdf('message:3', name, source)).toMatch(/\.pdf$/)
  })

  it('clears private PDFs on sign-out and gives the next session a restart-stable location', async () => {
    jest.mocked(Crypto.digestStringAsync).mockResolvedValueOnce('old')
    const source = async () => ({ url: 'https://example.com/file.pdf' })
    const old = await cachePdf('previous-session', name, source)
    clearMedia()
    expect(await cachePdf('new-session', name, source)).toBe('file:///cache/chat-pdfs/hash/Employment%20contract.pdf')
    expect(saved.has(old!)).toBe(false)
  })
})
