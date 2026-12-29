import { FlatList } from 'react-native'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { downloadToPhone, openInOtherApp } from '../src/fileActions'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import Chats from '../app/(tabs)/index'
import SavedChat from '../app/files/[id]'
import { savedFileLabels } from '../src/SavedCsv'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]),
    useLocalSearchParams: jest.fn(), router: { push: jest.fn() },
    Stack: { Screen: () => null },
  }
})
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('../src/fileActions', () => ({ downloadToPhone: jest.fn(), openInOtherApp: jest.fn() }))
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
const csv = { id: 'csv', kind: 'file', name: 'Test%20File.csv', size: 420, createdAt: at }
const mockApi = {
  fileBotLink: jest.fn(async () => ({ url: 'https://example.invalid/test' })),
  bots: async () => ({ bots: [] }), friends: async () => ({ friends: [] }),
  fileBots: async () => ({ fileBots: [fileBot] }),
  fileBotFiles: async () => ({ files: [
    ...names.map(name => ({ id: name, kind: 'file', name, size: 42, createdAt: at })),
    { id: 'note', kind: 'note', note: 'Tax reminder', createdAt: at },
    csv,
  ] }),
  fileBotCsv: jest.fn(async (_bot: string, _file: string, full: boolean) => ({
    rows: full ? [['Date', 'Amount', 'Name', 'Memo'], ['Monday', '42', 'Test', 'Full text']] : [['Date', 'Amount', 'Name'], ['Monday', '42', 'Test']],
    rowCount: 1, columns: 4,
  })),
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

it('keeps ambiguous filenames distinct while decoding unambiguous spaces', () => {
  const label = savedFileLabels(['a b.csv', 'a%20b.csv', 'b%20c.csv'])
  expect(label('a b.csv')).toBe('a b.csv')
  expect(label('a%20b.csv')).toBe('a%20b.csv')
  expect(label('b%20c.csv')).toBe('b c.csv')
})

async function showCsv() {
  jest.mocked(useLocalSearchParams).mockReturnValue({ id: 'files' })
  mockApi.fileBotLink.mockClear()
  jest.mocked(downloadToPhone).mockClear()
  jest.mocked(openInOtherApp).mockClear()
  mockApi.fileBotCsv.mockClear()
  await render(<SafeAreaProvider initialMetrics={metrics}><SavedChat /></SafeAreaProvider>)
  const filename = await screen.findByText('Test File.csv')
  expect(mockApi.fileBotCsv).not.toHaveBeenCalled()
  await fireEvent(filename, 'viewableItemsChanged', { viewableItems: [{ key: csv.id, item: csv }] })
  expect(mockApi.fileBotCsv).toHaveBeenCalledWith('files', 'csv', false)
}

it('loads visible CSV rows, then opens all columns on tap and closes back to the file', async () => {
  await showCsv()
  expect(await screen.findByText('Amount')).toBeTruthy()
  expect(screen.getByText('Monday')).toBeTruthy()
  expect(screen.getByText(/Rows: 1 · Columns: 4/)).toBeTruthy()
  expect(screen.queryByText('Full text')).toBeNull()
  await fireEvent.press(screen.getByText('View full table'))
  expect(await screen.findByText('Full text')).toBeTruthy()
  expect(mockApi.fileBotCsv).toHaveBeenCalledWith('files', 'csv', true)
  await fireEvent.press(screen.getByText('Done'))
  expect(screen.queryByText('Full text')).toBeNull()
  expect(screen.getByText('View full table')).toBeTruthy()
})

it('rechecks the excerpt after the same file scrolls back into view', async () => {
  await showCsv()
  const filename = screen.getByText('Test File.csv')
  await fireEvent(filename, 'viewableItemsChanged', { viewableItems: [] })
  mockApi.fileBotCsv.mockResolvedValueOnce({ rows: [['Date'], ['Tuesday']], rowCount: 1, columns: 1 })
  await fireEvent(filename, 'viewableItemsChanged', { viewableItems: [{ key: csv.id, item: csv }] })
  expect(await screen.findByText('Tuesday')).toBeTruthy()
  expect(screen.queryByText('Monday')).toBeNull()
})

it('keeps the file menu available if previewing fails', async () => {
  mockApi.fileBotCsv.mockRejectedValueOnce(new Error('host_not_running'))
  await showCsv()
  expect(screen.queryByText('View full table')).toBeNull()
  await fireEvent(screen.getByText('Test File.csv'), 'longPress')
  expect(await screen.findByText('Rename')).toBeTruthy()
})

it('preserves normal opening while the CSV preview is still pending', async () => {
  mockApi.fileBotCsv.mockImplementationOnce(() => new Promise(() => {}))
  jest.mocked(downloadToPhone).mockResolvedValueOnce({ uri: 'file:///test.csv', name: 'test.csv', size: 42, type: 'text/csv' })
  jest.mocked(openInOtherApp).mockResolvedValueOnce(undefined)
  await showCsv()
  await fireEvent.press(screen.getByText('Test File.csv'))
  await waitFor(() => expect(openInOtherApp).toHaveBeenCalledTimes(1))
  expect(mockApi.fileBotCsv).toHaveBeenCalledTimes(1)
})

it('does not open another app over the CSV sheet when a previous download finishes', async () => {
  await showCsv()
  let finish!: () => void
  jest.mocked(downloadToPhone).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ uri: 'file:///test.pdf', name: 'test.pdf', size: 42, type: 'application/pdf' })
  }))
  await fireEvent.press(screen.getByText(names[0]))
  await waitFor(() => expect(downloadToPhone).toHaveBeenCalledTimes(1))
  await fireEvent.press(screen.getByText('View full table'))
  expect(await screen.findByText('Full text')).toBeTruthy()
  await act(async () => { finish() })
  expect(openInOtherApp).not.toHaveBeenCalled()
  expect(mockApi.fileBotLink).toHaveBeenCalledTimes(1)
})
