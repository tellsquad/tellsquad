import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { Access } from '../src/IndependentInbox'
import { account, accountKey, cloudOrigin, endpoint, request, restore, serverOrigin } from '../src/independent'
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
