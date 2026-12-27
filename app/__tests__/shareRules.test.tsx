import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import ShareScreen from '../app/share'
import { t } from '../src/i18n'
import { startShare, takeDelivery } from '../src/share'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]),
    router: { replace: jest.fn(), push: jest.fn(), back: jest.fn() },
  }
})
jest.mock('../modules/share-intake', () => ({ ShareIntake: null }))
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => () => null)
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('../src/toast', () => ({ toast: jest.fn() }))
// Not agreed to the community rules yet (as this phone remembers it).
jest.mock('../src/cache', () => ({ ...jest.requireActual('../src/cache'), readCache: () => null, writeCache: () => true }))
jest.mock('../src/auth', () => ({ useApi: () => mockApi, useAuth: () => ({ api: mockApi, getToken: () => mockToken, mediaHeaders: () => ({}) }) }))
// Each test is its own account, so an agreement in one never carries to the next.
let mockToken = 'bix_share'
let account = 0
beforeEach(() => {
  mockToken = `bix_share_${++account}`
  jest.clearAllMocks()
})

const mockApi = {
  session: () => ({ current: () => true }),
  bots: jest.fn(async () => ({ bots: [] })),
  fileBots: jest.fn(async () => ({ fileBots: [] })),
  groups: jest.fn(async () => ({
    groups: [{ id: 'g1', name: 'Team', members: [], frontDoor: null, lastMessage: null, running: false, people: 2 }],
  })),
  termsVersion: jest.fn(async () => ({ version: null })),
  acceptTerms: jest.fn(async () => ({ ok: true as const })),
}

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }

it('not agreed: Send opens the rules and shares nothing; agreed, the next Send shares it once', async () => {
  startShare([{ uri: 'file:///plan.txt', name: 'plan.txt', type: 'text/plain', size: 10 }])
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ShareScreen />
    </SafeAreaProvider>,
  )
  await act(async () => {
    fireEvent.press(await screen.findByText('Team'))
  })
  const send = screen.getByLabelText(t('share.sendTo', { name: 'Team' }))
  await act(async () => {
    fireEvent.press(send)
  })
  await act(async () => {
    fireEvent.press(await screen.findByLabelText(t('terms.agree')))
  })
  expect(mockApi.acceptTerms).toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByLabelText(t('terms.agree'))).toBeNull())
  // Agreeing shares nothing by itself.
  expect(router.replace).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.press(screen.getByLabelText(t('share.sendTo', { name: 'Team' })))
  })
  expect(router.replace).toHaveBeenCalledTimes(1)
  expect(takeDelivery('group:g1')).toEqual(expect.objectContaining({ files: [expect.objectContaining({ name: 'plan.txt' })] }))
})
