import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { ApiError } from '../src/api'
import { FriendLookup } from '../src/FriendLookup'
import { t } from '../src/i18n'
import { TERMS_VERSION } from '../src/moderation'
import type { FriendState, PersonCard } from '../src/types'

jest.mock('expo-router', () => ({ router: { replace: jest.fn(), push: jest.fn() } }))
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => () => null)
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('../src/toast', () => ({ toast: jest.fn() }))
jest.mock('../src/auth', () => ({ useApi: () => mockApi, useAuth: () => ({ api: mockApi, getToken: () => mockToken, mediaHeaders: () => ({}) }) }))
// Each test is its own account with an empty cache, so agreeing in one never carries to the next.
let mockToken = 'bix_test'
jest.mock('../src/cache', () => {
  const store = new Map<string, unknown>()
  return {
    ...jest.requireActual('../src/cache'),
    readCache: (k: string) => store.get(k) ?? null,
    writeCache: (k: string, v: unknown) => { store.set(k, v); return true },
    __store: store,
  }
})
const store = (jest.requireMock('../src/cache') as { __store: Map<string, unknown> }).__store

const bob: PersonCard = { userId: 'u-bob', name: 'bob', handle: 'bob.example' }
type Lookup = { person: PersonCard; state: FriendState; blockedByMe?: boolean }
const mockApi = {
  session: () => ({ current: () => true }),
  lookupFriend: jest.fn(async (_h: string): Promise<Lookup> => ({ person: bob, state: 'none' })),
  addFriend: jest.fn(async (_h: string): Promise<{ status: 'sent'; person: PersonCard; groupId: null }> => ({ status: 'sent', person: bob, groupId: null })),
  unblock: jest.fn(async (_u: string) => ({ ok: true as const })),
  termsVersion: jest.fn(async () => ({ version: TERMS_VERSION as string | null })),
  acceptTerms: jest.fn(async (_v: string) => ({ ok: true as const })),
}

// The block confirmation sheet reads the safe area, as on a phone.
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const show = (handle: string) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <FriendLookup handle={handle} />
    </SafeAreaProvider>,
  )

let account = 0
beforeEach(() => {
  mockToken = `bix_test_${++account}`
  store.clear()
  jest.clearAllMocks()
})

it('someone I blocked shows Unblock instead of Add, then is looked up again', async () => {
  mockApi.lookupFriend.mockResolvedValueOnce({ person: bob, state: 'none', blockedByMe: true })
  await show('bob.example')
  expect(await screen.findByText(t('block.blockedThisPerson'))).toBeTruthy()
  expect(screen.queryByLabelText(t('friends.add'))).toBeNull()
  await act(async () => {
    fireEvent.press(screen.getByLabelText(t('block.unblock')))
  })
  expect(mockApi.unblock).toHaveBeenCalledWith('u-bob')
  await waitFor(() => expect(mockApi.lookupFriend).toHaveBeenCalledTimes(2))
  expect(await screen.findByLabelText(t('friends.add'))).toBeTruthy()
  expect(screen.queryByText(t('block.blockedThisPerson'))).toBeNull()
})

it('an Add refused because I blocked them shows the same card', async () => {
  mockApi.addFriend.mockRejectedValueOnce(new ApiError(409, 'blocked', 'blocked'))
  await show('bob.example')
  const add = await screen.findByLabelText(t('friends.add'))
  // Agreed already: the server said so when the app asked.
  await waitFor(() => expect(mockApi.termsVersion).toHaveBeenCalled())
  await act(async () => {
    fireEvent.press(add)
  })
  expect(mockApi.addFriend).toHaveBeenCalledWith('bob.example')
  expect(await screen.findByText(t('block.blockedThisPerson'))).toBeTruthy()
  expect(screen.getByLabelText(t('block.unblock'))).toBeTruthy()
  expect(screen.queryByLabelText(t('friends.add'))).toBeNull()
})

it('not agreed: Accept opens the rules and does nothing else; agreed, the next Accept goes once', async () => {
  mockApi.lookupFriend.mockResolvedValueOnce({ person: bob, state: 'incoming' })
  mockApi.termsVersion.mockResolvedValueOnce({ version: null })
  await show('bob.example')
  const accept = await screen.findByLabelText(t('friends.accept'))
  await act(async () => {
    fireEvent.press(accept)
  })
  await act(async () => {
    fireEvent.press(await screen.findByLabelText(t('terms.agree')))
  })
  expect(mockApi.acceptTerms).toHaveBeenCalledWith(TERMS_VERSION)
  await waitFor(() => expect(screen.queryByLabelText(t('terms.agree'))).toBeNull())
  expect(mockApi.addFriend).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.press(screen.getByLabelText(t('friends.accept')))
  })
  expect(mockApi.addFriend).toHaveBeenCalledTimes(1)
  expect(mockApi.addFriend).toHaveBeenCalledWith('bob.example')
})
