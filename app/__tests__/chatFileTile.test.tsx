import { Platform } from 'react-native'
import { render, screen, waitFor } from '@testing-library/react-native'
import { ChatFileTile, chatFileUrl } from '../src/ChatFileTile'
import { cacheMedia } from '../src/mediaCache'
import type { ChatFile } from '../src/types'

jest.mock('@expo/vector-icons/Ionicons', () => 'Icon')
jest.mock('../src/config', () => ({ API_BASE_URL: 'https://example.test' }))
jest.mock('../src/auth', () => {
  const mediaHeaders = () => ({ Authorization: 'Bearer test' })
  return { useAuth: () => ({ mediaHeaders }) }
})
jest.mock('../src/mediaCache', () => ({ cachedMedia: () => null, cacheMedia: jest.fn(), forgetMedia: jest.fn() }))

const photo: ChatFile = {
  id: 'm:0', key: 'instance:abc', sessionId: 's', sessionTitle: null, sessionCurrent: true,
  botName: 'Test', avatarLetter: 'T', color: '#123456', framework: 'hermes',
  name: 'a.png', value: '/opt/data/a.png', source: 'bot', messageId: 'm', at: '2026-12-01T00:00:00Z',
}
const headers = { Authorization: 'Bearer test' }
beforeEach(() => {
  jest.mocked(cacheMedia).mockResolvedValue('file:///picture')
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true, headers: { get: () => 'application/json' }, json: async () => ({ image: 'data:image/png;base64,abc' }),
  } as unknown as Response)
})
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks() })

it('waits for the row, loads a small bot picture, and keeps the original for opening', async () => {
  const view = await render(<ChatFileTile file={photo} seen={false} />)
  expect(cacheMedia).not.toHaveBeenCalled()
  await view.rerender(<ChatFileTile file={photo} seen />)
  const base = 'https://example.test/api/mobile/chats/instance%3Aabc/bot-file?path=%2Fopt%2Fdata%2Fa.png'
  expect(cacheMedia).toHaveBeenCalledWith(base + '&w=480&m=m', headers)
  expect(chatFileUrl(photo)).toBe(base + '&m=m')
  await waitFor(() => expect(JSON.stringify(screen.toJSON())).toContain('file:///picture'))
})

it('shows uploads from the chat cache and drops the image if the next file fails', async () => {
  const upload = { ...photo, source: 'upload' as const, value: '/api/instances/abc/chat/files/a.png' }
  const view = await render(<ChatFileTile file={upload} seen />)
  expect(cacheMedia).toHaveBeenCalledWith('https://example.test' + upload.value, headers)
  expect(JSON.stringify(screen.toJSON())).toContain('file:///picture')
  jest.mocked(cacheMedia).mockResolvedValue(null)
  await view.rerender(<ChatFileTile file={photo} seen />)
  expect(JSON.stringify(screen.toJSON())).not.toContain('file:///picture')
  expect(JSON.stringify(screen.toJSON())).toContain('image-outline')
})

it('shows a PDF first page with its type, and an HTML excerpt as text', async () => {
  const pdf = { ...photo, source: 'upload' as const, name: 'report.pdf', value: '/api/instances/abc/chat/files/f.pdf' }
  const view = await render(<ChatFileTile file={pdf} seen />)
  expect(fetch).toHaveBeenCalledWith('https://example.test' + pdf.value + '?preview=1', expect.objectContaining({ headers }))
  expect(JSON.stringify(screen.toJSON())).toContain('data:image/png;base64,abc')
  expect(screen.getByText('PDF')).toBeTruthy()
  jest.mocked(fetch).mockResolvedValue({
    ok: true, headers: { get: () => 'application/json' }, json: async () => ({ lines: ['Sample title'] }),
  } as unknown as Response)
  await view.rerender(<ChatFileTile file={{ ...photo, name: 'test.html', value: '/opt/data/test.html' }} seen />)
  expect(await screen.findByText('Sample title')).toBeTruthy()
  expect(screen.getByText('HTML')).toBeTruthy()
})

it('leaves external links, unseen documents and archives alone', async () => {
  const view = await render(<ChatFileTile file={{ ...photo, value: 'https://example.test.evil/a.png' }} seen />)
  await view.rerender(<ChatFileTile file={{ ...photo, name: 'a.pdf', value: 'https://external.test/a.pdf' }} seen />)
  await view.rerender(<ChatFileTile file={{ ...photo, name: 'a.pdf', value: '/opt/data/a.pdf' }} seen={false} />)
  await view.rerender(<ChatFileTile file={{ ...photo, name: 'a.zip', value: '/opt/data/a.zip' }} seen />)
  expect(screen.getByText('ZIP')).toBeTruthy()
  expect(cacheMedia).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('releases each Mac photo when its row is reused or unmounted', async () => {
  const os = Object.getOwnPropertyDescriptor(Platform, 'OS')!
  const { createObjectURL, revokeObjectURL } = URL
  try {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'web' })
    let made = 0
    URL.createObjectURL = jest.fn(() => `blob:photo-${++made}`)
    URL.revokeObjectURL = jest.fn()
    jest.mocked(fetch).mockResolvedValue({ ok: true, blob: async () => ({}) } as unknown as Response)
    const tile = (i: number) => <ChatFileTile seen file={{
      ...photo, source: 'upload', value: `/api/instances/abc/chat/files/${i}.png`,
    }} />
    const view = await render(tile(1))
    for (let i = 2; i <= 10; i++) {
      await view.rerender(tile(i))
      expect(URL.revokeObjectURL).toHaveBeenLastCalledWith(`blob:photo-${i - 1}`)
    }
    await view.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(10)
    expect(cacheMedia).not.toHaveBeenCalled()
  } finally {
    Object.defineProperty(Platform, 'OS', os)
    Object.assign(URL, { createObjectURL, revokeObjectURL })
  }
})
