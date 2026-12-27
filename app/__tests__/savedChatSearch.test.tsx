import { FlatList } from 'react-native'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import Chats from '../app/(tabs)/index'
import SavedChat from '../app/files/[id]'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]),
    useLocalSearchParams: jest.fn(), router: { push: jest.fn() },
    Stack: { Screen: () => null },
  }
})
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
// The community rules are agreed here; their gate has its own tests (publishRules).
jest.mock('../src/launchModeration', () => ({
  ...jest.requireActual('../src/launchModeration'),
  useLaunchTerms: () => ({ allowed: () => true, agreedNow: () => true, element: null }),
}))
jest.mock('../src/auth', () => ({ useApi: () => mockApi, useAuth: () => ({ api: mockApi, mediaHeaders: () => ({}) }) }))
const at = '2026-11-01T12:00:00Z'
const fileBot = { id: 'files', name: 'File transfer', hostName: 'Test bot', last: { kind: 'file', text: 'newest.pdf', at }, createdAt: at }
const names = ['newest.pdf', 'Tax-Payment-Certificate-2025.pdf', 'Tax-Payment-Certificate-2024.pdf']
const mockApi = {
  bots: async () => ({ bots: [] }), friends: async () => ({ friends: [] }),
  fileBots: async () => ({ fileBots: [fileBot] }),
  fileBotFiles: async () => ({ files: [
    ...names.map(name => ({ id: name, kind: 'file', name, size: 42, createdAt: at })),
    { id: 'note', kind: 'note', note: 'Tax reminder', createdAt: at },
  ] }),
  searchSavedChats: jest.fn(async () => ({ matches: [{ fileBotId: fileBot.id, text: names[1] }] })),
}
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }

it('finds an older filename from Chats and opens File transfer with both matching PDFs', async () => {
  const chats = await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await screen.findByText('File transfer')
  await fireEvent.changeText(screen.getByPlaceholderText(/Search/), 'Tax')
  await fireEvent.press(await screen.findByText(names[1]))
  expect(mockApi.searchSavedChats).toHaveBeenCalledWith('Tax')
  const navigation = jest.mocked(router.push).mock.calls[0][0]
  expect(navigation).toEqual({ pathname: '/files/[id]', params: { id: 'files', name: 'File transfer', q: 'Tax' } })
  await chats.unmount()
  jest.mocked(useLocalSearchParams).mockReturnValue((navigation as { params: Record<string, string> }).params)
  await render(<SafeAreaProvider initialMetrics={metrics}><SavedChat /></SafeAreaProvider>)
  expect(await screen.findByText(names[1])).toBeTruthy()
  expect(screen.getByText(names[2])).toBeTruthy()
  expect(screen.queryByText(names[0])).toBeNull()

  await fireEvent.press(screen.getByText('Files'))
  expect(screen.getAllByText('Show in chat')).toHaveLength(2)
  const scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex')
  await fireEvent.press(screen.getAllByText('Show in chat')[1])
  await waitFor(() => expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ index: 2, viewPosition: 0.5 })))
  expect(screen.getByText(names[0])).toBeTruthy()
  expect(screen.getByText(names[2])).toBeTruthy()
  expect(screen.queryByText('Show in chat')).toBeNull()
  scroll.mockClear()
  await fireEvent.press(screen.getByText('Back to results'))
  await waitFor(() => expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ index: 1, viewPosition: 0.5 })))
  scroll.mockRestore()
  expect(screen.getByDisplayValue('Tax')).toBeTruthy()
  expect(screen.queryByText(names[0])).toBeNull()
  expect(screen.getAllByText('Show in chat')).toHaveLength(2)
  await fireEvent.press(screen.getByText('All'))
  expect(screen.getAllByText('Show in chat')).toHaveLength(3)
})
