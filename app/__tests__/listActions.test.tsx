import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import { Alert } from '../src/notice'
import * as cache from '../src/cache'
import { savePin } from '../src/useListMenus'
import { markChatSeen, resetChatSeen } from '../src/chatSeen'
import { markGroupSeen, resetGroupSeen } from '../src/groupSeen'
import { resetAlertReads } from '../src/alertReads'
import { cancelMarkAllRead } from '../src/markAllRead'
import { tabBadgeCount, resetTabBadges } from '../src/tabBadges'
import Chats from '../app/(tabs)/index'
import Groups from '../app/(tabs)/groups'
import { localPins, isRemoved, resetListPreferences, setRemoved, useRemovedChats, withInstanceMutes } from '../src/listPreferences'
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
let serverPins: string[] = []
type Change = { key: string; pinned: boolean } | { import: string[] }
function applyChange(keys: string[], change: Change) {
  if ('import' in change) return Array.from(new Set([...keys, ...change.import]))
  return change.pinned ? [...keys, change.key] : keys.filter(k => k !== change.key)
}
const mockApi = {
  session: () => ({ current: () => true }),
  bots: async (): Promise<{ bots: (typeof bot)[]; pins?: string[] }> => ({ bots: [bot], pins: serverPins }),
  friends: async () => ({ friends: [friend] }),
  alerts: jest.fn(),
  chatMessages: jest.fn(),
  markAlertsRead: jest.fn(),
  fileBots: async () => ({ fileBots: [saved] }),
  groups: async () => ({ pins: serverPins, groups: [group, { ...group, id: 'beta', name: 'Beta', role: 'member' }] }),
  changePins: jest.fn(async (change: Change) => {
    const keys = applyChange(serverPins, change)
    serverPins = keys.slice(0, 200)
    return { pins: serverPins, deferred: keys.slice(200) }
  }),
  deleteGroup: jest.fn(async () => ({})), removeGroupPerson: jest.fn(async () => ({})),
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
beforeEach(() => { jest.clearAllMocks(); serverPins = []; resetListPreferences() })

it('keeps server bot pins, adds friend and saved pins and never navigates on hold', async () => {
  await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  for (const name of ['Planner', 'Alex', 'Notes']) {
    await hold(name)
    await tap('Pin to top')
    await hold(name)
    await tap('Unpin')
  }
  expect(mockApi.changePins.mock.calls).toEqual([bot.key, 'friend:friend1', 'saved:files'].flatMap(key => [
    [{ key, pinned: true }], [{ key, pinned: false }],
  ]))
  expect(router.push).not.toHaveBeenCalled()
})

it('merges legacy pins once and keeps the account order on a fresh device', async () => {
  serverPins = ['friend:friend1']
  localPins.chats.set(['saved:files'])
  localPins.groups.set(['beta'])
  const view = await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await waitFor(() => expect(localPins.chats.snapshot()).toEqual([]))
  expect(localPins.groups.snapshot()).toEqual([])
  expect(mockApi.changePins).toHaveBeenCalledWith({ import: ['saved:files', 'group:beta'] })
  await view.unmount()
  serverPins = [...serverPins, bot.key]
  await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await screen.findByText('Notes')
  await waitFor(() => expect(screen.getAllByText(/^(Planner|Alex|Notes)$/).map(r => r.props.children))
    .toEqual(['Alex', 'Notes', 'Planner']))
  expect(mockApi.changePins).toHaveBeenCalledTimes(1)
})

it('imports only what fits and keeps the remainder on the original device', async () => {
  serverPins = Array.from({ length: 199 }, (_, i) => 'instance:' + i)
  localPins.chats.set(['saved:files', 'friend:friend1'])
  await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await waitFor(() => expect(serverPins).toHaveLength(200))
  expect(serverPins.at(-1)).toBe('saved:files')
  expect(localPins.chats.snapshot()).toEqual(['friend:friend1'])
  await hold('Notes')
  await tap('Unpin')
  await waitFor(() => expect(localPins.chats.snapshot()).toEqual([]))
  expect(serverPins.at(-1)).toBe('friend:friend1')
})

it('honors earlier unpins during a late import even when the account is full', async () => {
  serverPins = Array.from({ length: 200 }, (_, i) => 'instance:' + i)
  localPins.chats.set(['saved:files'])
  mockApi.changePins.mockResolvedValueOnce({ pins: serverPins, deferred: [] })
  await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await waitFor(() => expect(localPins.chats.snapshot()).toEqual([]))
  await hold('Notes')
  expect(await screen.findByText('Pin to top')).toBeTruthy()
})

it('reconciles deferred keys when deletion and unpin happen outside this list', async () => {
  const timers = jest.spyOn(global, 'setInterval')
  try {
    serverPins = Array.from({ length: 200 }, (_, i) => 'group:' + i)
    localPins.chats.set(['saved:files', 'friend:friend1'])
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await screen.findByText('Notes')
    expect(localPins.chats.snapshot()).toEqual(['saved:files', 'friend:friend1'])
    // Another device deleted a group and explicitly unpinned the friend.
    // The next import reclaims that slot for Notes, with no count change.
    serverPins = [...serverPins.slice(1), 'saved:files']
    mockApi.changePins.mockResolvedValueOnce({ pins: serverPins, deferred: [] })
    const retry = timers.mock.calls.filter(([, ms]) => ms === 60_000).at(-1)![0]
    await act(async () => { retry() })
    await waitFor(() => expect(localPins.chats.snapshot()).toEqual([]))
    await hold('Alex')
    expect(await screen.findByText('Pin to top')).toBeTruthy()
  } finally {
    timers.mockRestore()
  }
})

it('reconciles old unpins beyond a deferred first batch', async () => {
  serverPins = Array.from({ length: 200 }, (_, i) => 'instance:' + i)
  const deferred = Array.from({ length: 200 }, (_, i) => 'saved:' + i)
  localPins.chats.set([...deferred, 'friend:friend1'])
  mockApi.changePins.mockResolvedValueOnce({ pins: serverPins, deferred })
    .mockResolvedValueOnce({ pins: serverPins, deferred: [] })
  await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await waitFor(() => expect(localPins.chats.snapshot()).toEqual(deferred))
  expect(mockApi.changePins).toHaveBeenCalledWith({ import: ['friend:friend1'] })
})

it('keeps confirmed pins for independently loaded chats when bots fail to load', async () => {
  const bots = jest.spyOn(mockApi, 'bots').mockRejectedValue(new Error('offline'))
  try {
    localPins.chats.set(['saved:files'])
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await waitFor(() => expect(localPins.chats.snapshot()).toEqual([]))
    await hold('Notes')
    await tap('Unpin')
    await hold('Alex')
    await tap('Pin to top')
    await hold('Alex')
    expect(await screen.findByText('Unpin')).toBeTruthy()
  } finally {
    bots.mockRestore()
  }
})

it('remembers migrated group pins when Groups first opens offline after a restart', async () => {
  const disk = new Map<string, unknown>([['groups', await mockApi.groups()]])
  const read = jest.spyOn(cache, 'readCache').mockImplementation(key => disk.get(key) ?? null)
  const write = jest.spyOn(cache, 'writeCache').mockImplementation((key, data) => {
    disk.set(key, data)
    return true
  })
  const groups = jest.spyOn(mockApi, 'groups').mockRejectedValue(new Error('offline'))
  try {
    localPins.groups.set(['beta'])
    const view = await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await waitFor(() => expect(localPins.groups.snapshot()).toEqual([]))
    await view.unmount()
    resetListPreferences()
    await render(<SafeAreaProvider initialMetrics={metrics}><Groups /></SafeAreaProvider>)
    await hold('Beta')
    expect(await screen.findByText('Unpin')).toBeTruthy()
    expect(disk.get('account-pins')).toEqual(['group:beta'])
  } finally {
    read.mockRestore()
    write.mockRestore()
    groups.mockRestore()
  }
})

it('keeps old pins offline until the server confirms the import', async () => {
  localPins.chats.set(['saved:files'])
  const online = mockApi.changePins.getMockImplementation()!
  mockApi.changePins.mockRejectedValue(new Error('offline'))
  const view = await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await hold('Notes')
  expect(await screen.findByText('Unpin')).toBeTruthy()
  expect(localPins.chats.snapshot()).toEqual(['saved:files'])
  await view.unmount()
  mockApi.changePins.mockImplementation(online)
  await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
  await waitFor(() => expect(serverPins).toEqual(['saved:files']))
  expect(localPins.chats.snapshot()).toEqual([])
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
  expect(mockApi.changePins).toHaveBeenCalledWith({ key: 'group:beta', pinned: true })
  expect(screen.getAllByText(/^(Alpha|Beta)$/)[0].props.children).toBe('Beta')
  await hold('Beta')
  expect(screen.queryByText('Delete group')).toBeNull()
  await tap('Delete and leave')
  expect(mockApi.removeGroupPerson).not.toHaveBeenCalled()
  await confirm()
  await waitFor(() => expect(mockApi.removeGroupPerson).toHaveBeenCalledWith('beta', 'self'))
  await waitFor(() => expect(serverPins).toEqual([]))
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
    changePins: async (change: Change) => ({ pins: pins = applyChange(pins, change) }),
  }
  const fail = jest.fn()
  await Promise.all([savePin(api, 'a', true, fail), savePin(api, 'b', true, fail)])
  expect(pins).toEqual(['existing', 'a', 'b'])
  const pending = savePin(api, 'a', false, fail)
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

describe('Mark all as read', () => {
  const label = 'Mark all as read'
  const alert = { key: 'instance:one', id: 'old', createdAt: at }
  const press = async () => fireEvent.press(await screen.findByLabelText(label))
  const settle = async () => act(async () => { await jest.advanceTimersByTimeAsync(5001) })

  beforeEach(() => {
    jest.useFakeTimers()
    resetTabBadges()
    markChatSeen('reply', Date.parse(at) - 1)
    const reply = { ...bot, key: 'reply', sourceId: 'two', chattable: true, name: 'Assistant' }
    jest.spyOn(mockApi, 'bots').mockResolvedValue({ bots: [{ ...bot, key: 'instance:one', unread: 2 }, reply] })
    mockApi.alerts.mockReset()
    mockApi.markAlertsRead.mockReset()
  })
  afterEach(async () => {
    await screen.unmount()
    cancelMarkAllRead()
    resetAlertReads()
    resetGroupSeen()
    resetChatSeen()
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('clears badges across Chats and Undo preserves a DM read separately', async () => {
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await tap('Unread 3')
    await press()
    expect(screen.queryByLabelText(label)).toBeNull()
    expect(screen.queryByText('Planner')).toBeNull()
    expect(tabBadgeCount('chats')).toBe(0)
    await act(() => markGroupSeen(friend.groupId, at))
    await tap('Undo')
    expect(screen.getByText('Unread 2')).toBeTruthy()
    expect(tabBadgeCount('chats')).toBe(2)
    await settle()
    expect(mockApi.alerts).not.toHaveBeenCalled()
  })

  it('reads across search results and pages without touching new or unrelated alerts', async () => {
    mockApi.alerts.mockResolvedValueOnce({ alerts: [
      { ...alert, id: 'new', createdAt: '2026-12-15T12:00:01Z' },
      { ...alert, id: 'removed', key: 'instance:removed' }, alert,
    ] }).mockResolvedValueOnce({ alerts: [{ ...alert, id: 'older', createdAt: '2026-12-14T12:00:00Z' }] })
    mockApi.markAlertsRead.mockResolvedValue({ updated: 1 })
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await screen.findByText('Unread 3')
    await fireEvent.changeText(screen.getByPlaceholderText(/Search/), 'Alex')
    expect(screen.queryByText('Planner')).toBeNull()
    await press()
    expect(mockApi.markAlertsRead).not.toHaveBeenCalled()
    await settle()
    expect(mockApi.markAlertsRead.mock.calls).toEqual([[['old']], [['older']]])
    expect(screen.queryByText('Undo')).toBeNull()
    expect(screen.queryByLabelText(label)).toBeNull()
  })

  it('revisits tied timestamps after an unrelated page and refreshes incomplete reads', async () => {
    const boundary = '2026-12-15T11:59:59.000Z'
    const unrelated = { ...alert, key: 'instance:removed', createdAt: boundary }
    mockApi.alerts.mockResolvedValueOnce({ alerts: Array.from({ length: 100 }, (_, i) => ({
      ...unrelated, id: String(i), createdAt: i === 99 ? boundary : at,
    })) }).mockResolvedValueOnce({ alerts: [{ ...alert, createdAt: boundary }] }).mockResolvedValue({ alerts: [] })
    mockApi.markAlertsRead.mockResolvedValue({ updated: 1 })
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await screen.findByText('Unread 3')
    await press()
    const calls = jest.mocked(mockApi.bots).mock.calls.length
    await settle()
    expect(mockApi.alerts).toHaveBeenNthCalledWith(2, 'unread', '2026-12-15T11:59:59.001Z')
    expect(mockApi.markAlertsRead.mock.calls).toEqual([[['old']]])
    expect(jest.mocked(mockApi.bots).mock.calls.length).toBeGreaterThan(calls)
    expect(screen.getByText('Unread 1')).toBeTruthy()
  })

  it('handles a full page of tied unrelated alerts while a bot is replying', async () => {
    const key = 'inbox_bot:one'
    const busy = { ...bot, key, sourceType: 'inbox_bot', unread: 2, replying: true, chattable: true }
    markChatSeen(key, Date.parse(at) - 1)
    jest.mocked(mockApi.bots).mockResolvedValue({ bots: [busy] })
    mockApi.alerts.mockResolvedValue({ alerts: Array.from({ length: 100 }, (_, i) => ({
      ...alert, id: String(i), key: 'inbox_bot:removed',
    })) })
    mockApi.chatMessages.mockResolvedValue({ messages: [
      { alert: {}, id: 'bound', createdAt: at },
      { alert: {}, id: 'new', createdAt: '2026-12-15T12:00:01Z' },
    ] })
    mockApi.markAlertsRead.mockResolvedValue({ updated: 2 })
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await screen.findByText('Unread 2')
    await press()
    const stopped = { ...busy, unread: 0, replying: false }
    jest.mocked(mockApi.bots).mockResolvedValue({ bots: [stopped] })
    await settle()
    expect(mockApi.markAlertsRead.mock.calls).toEqual([[['bound'], 'one']])
    expect(screen.queryByLabelText(label)).toBeNull()
  })

  it('stops paging when another device has cleared the matching unread counts', async () => {
    mockApi.alerts.mockImplementation(async () => ({ alerts: Array.from({ length: 100 }, (_, i) => ({
      ...alert, key: 'instance:removed', id: String(i), createdAt: new Date(Date.parse(at) - i).toISOString(),
    })) }))
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await screen.findByText('Unread 3')
    await press()
    jest.mocked(mockApi.bots).mockResolvedValue({ bots: [bot] })
    await settle()
    expect(mockApi.alerts).toHaveBeenCalledTimes(1)
    expect(mockApi.markAlertsRead).not.toHaveBeenCalled()
    expect(screen.queryByLabelText(label)).toBeNull()
  })

  it('keeps the badge if a tied alert is beyond the loaded transcript', async () => {
    const key = 'inbox_bot:one'
    const busy = { ...bot, key, sourceType: 'inbox_bot', unread: 1 }
    jest.mocked(mockApi.bots).mockResolvedValue({ bots: [busy] })
    mockApi.alerts.mockResolvedValueOnce({ alerts: Array.from({ length: 100 }, (_, i) => ({
      ...alert, id: String(i), key: 'inbox_bot:removed',
    })) }).mockResolvedValue({ alerts: [] })
    mockApi.chatMessages.mockResolvedValue({ messages: [
      { alert: {}, id: 'new', createdAt: '2026-12-15T12:00:01Z' },
    ] })
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await screen.findByText('Unread 2')
    await press()
    await settle()
    expect(mockApi.markAlertsRead).not.toHaveBeenCalled()
    expect(screen.getByText('Unread 1')).toBeTruthy()
  })

  it('restores the alert badge on a failed write and allows retry', async () => {
    mockApi.alerts.mockResolvedValue({ alerts: [alert] })
    mockApi.markAlertsRead.mockRejectedValue(new Error('offline'))
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await screen.findByText('Unread 3')
    await press()
    await settle()
    expect(screen.getByText('Unread 1')).toBeTruthy()
    expect(screen.getByLabelText(label)).toBeTruthy()
  })

  it('discards a pending action when the account changes', async () => {
    let current = true
    jest.spyOn(mockApi, 'session').mockReturnValue({ current: () => current })
    await render(<SafeAreaProvider initialMetrics={metrics}><Chats /></SafeAreaProvider>)
    await screen.findByText('Unread 3')
    await press()
    current = false
    await settle()
    expect(mockApi.alerts).not.toHaveBeenCalled()
    expect(screen.getByText('Unread 3')).toBeTruthy()
  })
})
