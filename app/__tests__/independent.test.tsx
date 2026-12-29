import { downloadAttachment, downloadName } from '../src/independentFile'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { Access } from '../src/IndependentInbox'
import { account, accountKey, cloudOrigin, endpoint, request, restore, serverOrigin } from '../src/independent'
import { TERMS_VERSION } from '../src/moderation'
import { updateHeld } from '../src/updateHold'
import * as store from '../src/secureStore'

const mockParams: { server?: string } = {}
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams }))
jest.mock('../src/secureStore', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}))
jest.mock('../src/theme', () => ({ usePalette: () => ({}) }))
jest.mock('../src/i18n', () => ({ t: (key: string) => key }))
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
}
const start = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Access welcome={(buttons) => buttons} />
    </SafeAreaProvider>,
  )
const host = 'https://chat.example.org'
const token = 'ts1_' + 'a'.repeat(43)
const original = global.fetch
const mockFetch = jest.fn(async (url: string, options: RequestInit) => {
  const { action } = JSON.parse(String(options.body))
  const replies: Record<string, unknown> = {
    info: { protocol: 'tellsquad-1', providers: [] },
    email: { id: 'x'.repeat(43) },
    verify: { token },
    list: { user: '1234567812345678', rooms: [] },
    logout: { ok: true },
    join: { room: 'r'.repeat(43), key: { bad: true } },
    create: { room: 'r'.repeat(43), key: { bad: true } },
    read: { inviteOpen: false, messages: [{ body: { bad: true } }] },
  }
  return {
    ok: true,
    url,
    headers: { get: () => null },
    text: async () => JSON.stringify(replies[action]),
  } as unknown as Response
})
beforeEach(() => {
  global.fetch = mockFetch as unknown as typeof fetch
  jest.clearAllMocks()
  delete mockParams.server
})
afterEach(() => {
  global.fetch = original
})
test('trusted origin and independent session are one unit', async () => {
  for (const bad of [
    'http://chat.example.org',
    'https://user@evil.org',
    'https://chat.example.org?x=1',
    'https://chat.example.org/#x',
    'https://chat.example.org/a',
    'https://foo\\evil.org',
    'https://127.1',
  ])
    expect(() => serverOrigin(bad)).toThrow()
  expect(restore(JSON.stringify({ origin: host, token: 'launch' }))).toBeNull()
  expect(restore(JSON.stringify({ origin: host, token }))).toEqual({ origin: host, token })
  await expect(request(account(host, token), 'read')).rejects.toThrow()
  await expect(request(account(host, token), 'join')).rejects.toThrow()
  await expect(request(account(host, token), 'create', { kind: 'direct' })).rejects.toThrow()
  expect(mockFetch).toHaveBeenCalledWith(
    host + endpoint,
    expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      headers: expect.objectContaining({ Authorization: 'Bearer ' + token }),
    }),
  )
})
test('QR only prefills the host and needs explicit confirmation', async () => {
  mockParams.server = host
  await start()
  expect(await screen.findByDisplayValue(host)).toBeTruthy()
  expect(mockFetch).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByText('access.connect'))
  expect(await screen.findByText('access.emailHint')).toBeTruthy()
  expect(mockFetch.mock.calls[0][0]).toBe(host + endpoint)
  expect(mockFetch.mock.calls[0][1].headers).not.toHaveProperty('Authorization')
})
test('Cloud email sign-in, empty inbox and local logout never use a Launch session', async () => {
  await start()
  await fireEvent.press(await screen.findByText('Tellsquad Cloud'))
  await fireEvent.changeText(await screen.findByPlaceholderText('you@example.org'), 'person@example.org')
  await fireEvent.press(screen.getByText('access.send'))
  await fireEvent.changeText(await screen.findByPlaceholderText('access.code'), '12345678')
  await fireEvent.press(screen.getByText('access.connect'))
  expect(await screen.findByText('access.empty')).toBeTruthy()
  expect(store.setItemAsync).toHaveBeenCalledWith(accountKey, JSON.stringify({ origin: cloudOrigin, token }))
  await fireEvent.press(screen.getByText('settings.signOut'))
  await waitFor(() => expect(store.deleteItemAsync).toHaveBeenCalledWith(accountKey))
  expect(mockFetch.mock.calls.every(([url]) => url === cloudOrigin + endpoint)).toBe(true)
})

test('a QR link cannot replace an existing session or hold updates after restore', async () => {
  mockParams.server = 'https://other.example.org'
  jest.mocked(store.getItemAsync).mockResolvedValueOnce(JSON.stringify({ origin: host, token }))
  await start()
  expect(await screen.findByText('access.empty')).toBeTruthy()
  expect(updateHeld()).toBe(false)
  expect(mockFetch.mock.calls.every(([url]) => url === host + endpoint)).toBe(true)
})
test('a consumed direct invite is hidden on refresh', async () => {
  jest.mocked(store.getItemAsync).mockResolvedValueOnce(JSON.stringify({ origin: host, token }))
  const user = '1234567812345678'
  const room = 'r'.repeat(43)
  const invitation = 'i'.repeat(43)
  let joined = false
  global.fetch = jest.fn(async (url: string, options: RequestInit) => {
    const { action } = JSON.parse(String(options.body))
    const data: Record<string, unknown> = {
      // A server without rules or Report/Block: an invite and a send go straight out.
      info: { protocol: 'tellsquad-1', providers: [] },
      list: { user, rooms: [{ id: room, title: 'Private', owner: user, kind: 'direct', inviteOpen: 1 }] },
      invite: { invite: invitation },
      read: { messages: [], inviteActive: !joined, inviteOpen: !joined },
      send: { ok: true },
    }
    return { ok: true, url, headers: { get: () => null }, text: async () => JSON.stringify(data[action]) }
  }) as unknown as typeof fetch
  await start()
  await fireEvent.press(await screen.findByText('Private'))
  await fireEvent.press(await screen.findByText('access.newInvite'))
  expect(await screen.findByText(invitation)).toBeTruthy()
  joined = true
  await fireEvent.changeText(screen.getByPlaceholderText('chat.messagePlaceholder'), 'Hello')
  await fireEvent.press(screen.getByText('chat.send'))
  await waitFor(() => expect(screen.queryByText(invitation)).toBeNull())
  expect(screen.queryByText('access.newInvite')).toBeNull()
})

test('losing membership on another device clears the open chat and reloads the list', async () => {
  jest.mocked(store.getItemAsync).mockResolvedValueOnce(JSON.stringify({ origin: host, token }))
  const user = '1234567812345678'
  const room = { id: 'r'.repeat(43), title: 'Private', owner: user, kind: 'direct', inviteOpen: 1 }
  let revoked = false
  global.fetch = jest.fn(async (url: string, options: RequestInit) => {
    const { action } = JSON.parse(String(options.body))
    if (revoked && action === 'read') return { ok: false, status: 404 }
    const data: Record<string, unknown> = {
      info: { protocol: 'tellsquad-1', providers: [] },
      list: { user, rooms: revoked ? [] : [room] },
      read: { messages: [{ seq: 1, sender: user, body: 'Private text', at: 1 }], inviteOpen: true },
      invite: { invite: 'i'.repeat(43) },
    }
    return { ok: true, url, headers: { get: () => null }, text: async () => JSON.stringify(data[action]) }
  }) as unknown as typeof fetch
  await start()
  await fireEvent.press(await screen.findByText('Private'))
  expect(await screen.findByText('Private text')).toBeTruthy()
  revoked = true
  await fireEvent.press(screen.getByText('access.newInvite'))
  expect(await screen.findByText('access.empty')).toBeTruthy()
  expect(screen.queryByText('Private')).toBeNull()
  expect(screen.queryByText('Private text')).toBeNull()
  expect(screen.queryByText('i'.repeat(43))).toBeNull()
})

test('on a server with community rules, a new invite opens them first and does nothing else; agreed, the next tap makes it', async () => {
  jest.mocked(store.getItemAsync).mockResolvedValueOnce(JSON.stringify({ origin: host, token }))
  const user = '1234567812345678'
  const room = 'r'.repeat(43)
  const invitation = 'i'.repeat(43)
  const fetcher = jest.fn(async (url: string, options: RequestInit) => {
    const { action } = JSON.parse(String(options.body))
    const data: Record<string, unknown> = {
      info: { protocol: 'tellsquad-1', providers: [], moderation: 1 },
      list: { user, rooms: [{ id: room, title: 'Private', owner: user, kind: 'direct', inviteOpen: 1 }], termsVersion: null },
      read: { messages: [], inviteActive: true, inviteOpen: true },
      blocks: { blocked: [] },
      terms: { ok: true },
      invite: { invite: invitation },
    }
    return { ok: true, url, headers: { get: () => null }, text: async () => JSON.stringify(data[action]) }
  })
  global.fetch = fetcher as unknown as typeof fetch
  const sent = (action: string) => fetcher.mock.calls.map(([, o]) => JSON.parse(String(o.body))).filter((b) => b.action === action)
  await start()
  await fireEvent.press(await screen.findByText('Private'))
  await act(async () => {
    fireEvent.press(await screen.findByText('access.newInvite'))
  })
  await act(async () => {
    fireEvent.press(await screen.findByLabelText('terms.agree'))
  })
  expect(sent('terms')).toEqual([expect.objectContaining({ action: 'terms', version: TERMS_VERSION })])
  await waitFor(() => expect(screen.queryByLabelText('terms.agree')).toBeNull())
  expect(sent('invite')).toHaveLength(0)
  await act(async () => {
    fireEvent.press(screen.getByText('access.newInvite'))
  })
  expect(await screen.findByText(invitation)).toBeTruthy()
  expect(sent('invite')).toHaveLength(1)
})

test('losing a room while its Report/Block menu is open: the next room opens without it', async () => {
  jest.mocked(store.getItemAsync).mockResolvedValueOnce(JSON.stringify({ origin: host, token }))
  const user = '1234567812345678'
  const bob = '8765432187654321'
  const alpha = { id: 'a'.repeat(43), title: 'Alpha', owner: bob, kind: 'group', inviteOpen: 0 }
  const beta = { id: 'b'.repeat(43), title: 'Beta', owner: bob, kind: 'group', inviteOpen: 0 }
  let revoked = false
  global.fetch = jest.fn(async (url: string, options: RequestInit) => {
    const { action, room } = JSON.parse(String(options.body))
    if (revoked && action === 'read' && room === alpha.id) return { ok: false, status: 404 }
    const data: Record<string, unknown> = {
      info: { protocol: 'tellsquad-1', providers: [], moderation: 1 },
      list: { user, rooms: revoked ? [beta] : [alpha, beta], termsVersion: TERMS_VERSION },
      read: {
        messages: room === alpha.id ? [{ seq: 1, sender: bob, body: 'Old words', at: 1 }] : [{ seq: 1, sender: bob, body: 'Beta words', at: 1 }],
        inviteOpen: false,
        members: [user, bob],
      },
      blocks: { blocked: [] },
    }
    return { ok: true, url, headers: { get: () => null }, text: async () => JSON.stringify(data[action]) }
  }) as unknown as typeof fetch
  await start()
  await fireEvent.press(await screen.findByText('Alpha'))
  await act(async () => {
    fireEvent(await screen.findByText('Old words'), 'longPress')
  })
  expect(await screen.findByText('report.message')).toBeTruthy()
  // Removed from Alpha on another device: the next poll closes it.
  revoked = true
  await waitFor(() => expect(screen.queryByText('Old words')).toBeNull(), { timeout: 8000 })
  await fireEvent.press(await screen.findByText('Beta'))
  expect(await screen.findByText('Beta words')).toBeTruthy()
  expect(screen.queryByText('report.message')).toBeNull()
}, 20000)

test('an unblock the server made shows at once, even when the list asked for after it fails', async () => {
  jest.mocked(store.getItemAsync).mockResolvedValueOnce(JSON.stringify({ origin: host, token }))
  const user = '1234567812345678'
  const bob = '8765432187654321'
  let listDown = false
  const fetcher = jest.fn(async (url: string, options: RequestInit) => {
    const { action } = JSON.parse(String(options.body))
    if (listDown && action === 'blocks') return { ok: false, status: 500 }
    const data: Record<string, unknown> = {
      info: { protocol: 'tellsquad-1', providers: [], moderation: 1 },
      list: { user, rooms: [], termsVersion: TERMS_VERSION },
      blocks: { blocked: [{ person: bob, at: 1 }] },
      unblock: { ok: true },
    }
    return { ok: true, url, headers: { get: () => null }, text: async () => JSON.stringify(data[action]) }
  })
  global.fetch = fetcher as unknown as typeof fetch
  await start()
  await act(async () => {
    fireEvent.press(await screen.findByText('block.title'))
  })
  expect(await screen.findByText(bob)).toBeTruthy()
  listDown = true
  await act(async () => {
    fireEvent.press(screen.getByText('block.unblock'))
  })
  // The list is asked for again after the unblock, and that fails.
  expect(await screen.findByText('error.server')).toBeTruthy()
  expect(fetcher.mock.calls.some(([, o]) => JSON.parse(String(o.body)).action === 'unblock')).toBe(true)
  expect(screen.queryByText(bob)).toBeNull()
})

it('checks attachment metadata and drops downloads after the session changes', async () => {
  expect(downloadName('../start.command')).toMatch(/^[^/]+\.bin$/)
  expect(downloadName('Notes.pdf')).toBe('Notes.pdf')
  const a = account(host, token)
  const msg = { seq: 2, sender: '0123456789abcdef', body: 'Test', at: 1, file: { name: 'note.txt', size: 2 } }
  const reply = (data: unknown) => ({
    ok: true, headers: { get: () => null }, text: async () => JSON.stringify(data),
  } as unknown as Response)
  const fetch = jest.fn()
    .mockResolvedValueOnce(reply({ inviteOpen: false, messages: [msg] }))
    .mockResolvedValueOnce(reply({ inviteOpen: false, messages: [{ ...msg, file: { name: 'x', size: -1 } }] }))
    .mockResolvedValueOnce(reply({ contentBase64: 'T0s=' }))
    .mockResolvedValueOnce(reply({ contentBase64: 'invalid!' }))
  global.fetch = fetch
  expect((await request(a, 'read', { room: 'example' })).messages).toEqual([msg])
  await expect(request(a, 'read', { room: 'example' })).rejects.toMatchObject({ status: 502 })
  const current = jest.fn().mockReturnValueOnce(true).mockReturnValue(false)
  await downloadAttachment(a, 'example', msg, current)
  expect(current).toHaveBeenCalledTimes(2)
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ action: 'download', room: 'example', seq: 2 })
  await expect(request(a, 'download')).rejects.toMatchObject({ status: 502 })
})
