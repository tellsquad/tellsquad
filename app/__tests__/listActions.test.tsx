import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import { Alert } from '../src/notice'
import { saveBotPin } from '../src/useListMenus'
import Chats from '../app/(tabs)/index'
import Groups from '../app/(tabs)/groups'
import { isRemoved, resetListPreferences, setRemoved, useRemovedChats, withInstanceMutes } from '../src/listPreferences'
import { pinsFirst } from '../src/listActions'
jest.setTimeout(30000)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => () => null)
jest.mock('../src/afterDismiss', () => ({
  useAfterDismiss: (close: () => void) => ({ closeThen: (action: () => void) => { close(); action() } }),
}))

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return { useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]), router: { push: jest.fn() } }
})
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('../src/auth', () => ({ useApi: () => mockApi, useAuth: () => ({ api: mockApi, mediaHeaders: () => ({}) }) }))
jest.mock('../src/notice', () => ({ Alert: { alert: jest.fn() } }))
const at = '2026-12-15T12:00:00Z'
const lastMessage = { at, text: 'Hi', mine: false }
const bot = { key: 'bot:one', name: 'Planner', type: 'hermes', sourceId: 'one', sourceType: 'instance', unread: 0, lastMessage }
const friend = { userId: 'friend1', name: 'Alex', handle: 'alex', groupId: 'dm1', lastMessage }
const saved = { id: 'files', name: 'Notes', last: { kind: 'file', text: 'notes.pdf', at }, createdAt: at }
const group = { id: 'alpha', name: 'Alpha', members: [], lastMessage: null, running: false, role: 'owner' }
const mockApi = {
  session: () => ({ current: () => true }),
  bots: async () => ({ bots: [bot] }), friends: async () => ({ friends: [friend] }),
  fileBots: async () => ({ fileBots: [saved] }),
  groups: async () => ({ groups: [group, { ...group, id: 'beta', name: 'Beta', role: 'member' }] }),
  setPins: jest.fn(async (pins: string[]) => ({ pins })), deleteGroup: jest.fn(async () => ({})), removeGroupPerson: jest.fn(async () => ({})),
  groupPeople: async () => ({ role: 'member', people: [{ userId: 'self', role: 'member', me: true }] }),
  deleteFileBot: jest.fn(async () => ({})),
}
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const hold = async (name: string) => fireEvent(await screen.findByText(name), 'longPress')
const tap = async (name: string) => fireEvent.press(await screen.findByText(name))
async function confirm() {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2]
  expect(buttons?.[0].style).toBe('cancel')
  await act(async () => { buttons?.find(b => b.style === 'destructive')?.onPress?.() })
}
beforeEach(() => { jest.clearAllMocks(); resetListPreferences() })

it('keeps server bot pins, adds friend and saved pins and never navigates on hold', async () => {
  await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  for (const name of ['Planner', 'Alex', 'Notes']) {
    await hold(name)
    await tap('Pin to top')
    await hold(name)
    await tap('Unpin')
  }
  expect(mockApi.setPins.mock.calls).toEqual([[[bot.key]], [[]]])
  expect(router.push).not.toHaveBeenCalled()
})

it('removes only after confirmation, offers recovery and leaves saved files alone', async () => {
  await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await hold('Alex')
  expect(await screen.findByText('Mark read')).toBeTruthy()
  await tap('Delete from list')
  expect(screen.getByText('Alex')).toBeTruthy()
  await confirm()
  expect(screen.queryByText('Alex')).toBeNull()
  await tap('Removed 1')
  await tap('Restore')
  expect(screen.getByText('Alex')).toBeTruthy()
  await hold('Notes')
  await tap('Delete Saved chat')
  expect(mockApi.deleteFileBot).not.toHaveBeenCalled()
  await confirm()
  expect(mockApi.deleteFileBot).toHaveBeenCalledWith(saved.id)
})

it('distinguishes group ownership and removes only the signed-in member on leave', async () => {
  await render(<SafeAreaProvider initialMetrics={metrics}><Groups /></SafeAreaProvider>)
  await hold('Beta')
  await tap('Pin to top')
  expect(screen.getAllByText(/^(Alpha|Beta)$/)[0].props.children).toBe('Beta')
  await hold('Beta')
  expect(screen.queryByText('Delete group')).toBeNull()
  await tap('Delete and leave')
  expect(mockApi.removeGroupPerson).not.toHaveBeenCalled()
  await confirm()
  await waitFor(() => expect(mockApi.removeGroupPerson).toHaveBeenCalledWith('beta', 'self'))
  await hold('Alpha')
  await tap('Delete group')
  expect(mockApi.deleteGroup).not.toHaveBeenCalled()
  await confirm()
  expect(mockApi.deleteGroup).toHaveBeenCalledWith('alpha')
})

it('restores on a newer message, including a reply racing the confirmation', async () => {
  const { result } = await renderHook(useRemovedChats)
  await act(() => setRemoved(bot.key, true, at))
  expect(isRemoved(result.current, bot.key, at)).toBe(true)
  expect(isRemoved(result.current, bot.key, '2026-12-15T12:00:01Z')).toBe(false)
  expect(isRemoved(result.current, 'other', at)).toBe(false)
  expect(pinsFirst([1, 2, 3, 4], n => n % 2 === 0)).toEqual([2, 4, 1, 3])
})

it('serializes pin changes across views and drops queued writes on account changes', async () => {
  let pins = ['existing']
  let current = true
  const api = {
    session: () => ({ current: () => current }),
    bots: async () => ({ bots: [], pins }),
    setPins: async (keys: string[]) => ({ pins: pins = keys }),
  }
  const fail = jest.fn()
  await Promise.all([saveBotPin(api, 'a', true, fail), saveBotPin(api, 'b', true, fail)])
  expect(pins).toEqual(['existing', 'a', 'b'])
  const pending = saveBotPin(api, 'a', false, fail)
  current = false
  await pending
  expect(pins).toEqual(['existing', 'a', 'b'])
  expect(fail).not.toHaveBeenCalled()
})

it('inherits the parent mute after a refresh without muting a different source', () => {
  const until = '2027-01-01T00:00:00Z'
  const parent = { ...bot, mutedUntil: until }
  const child = { ...bot, key: 'child', subBot: true, mutedUntil: null }
  const other = { ...child, sourceType: 'other' }
  const rows = withInstanceMutes([child, other, parent] as unknown as Parameters<typeof withInstanceMutes>[0])
  expect(rows.map(b => b.mutedUntil)).toEqual([until, null, until])
})
