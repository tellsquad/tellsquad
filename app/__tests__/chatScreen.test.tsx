import { Dimensions, Platform } from 'react-native'
import { iPadListWidth } from '../src/DesktopShell'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import { useLocalSearchParams } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import * as viewing from '../src/viewing'
import * as wallpaper from '../src/wallpaper'
import { ApiError } from '../src/api'
import { clearDrafts } from '../src/drafts'

const KEY = 'instance:00000001-aaaa-bbbb-cccc-000000000001'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    Stack: { Screen: () => null },
    useLocalSearchParams: jest.fn(() => ({ id: 'g1', key: 'instance:00000001-aaaa-bbbb-cccc-000000000001' })),
    useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]),
    usePathname: () => '/chat/x',
    router: { push: () => undefined, back: () => undefined, replace: () => undefined, setParams: () => undefined },
  }
})

// Whether the account has agreed to the community rules (as the app remembers it). Most tests
// are about sending, so they start agreed; the rules tests turn it off.
let mockRulesAgreed = true
// In-memory stand-in for the on-disk cache, so nothing touches storage.
jest.mock('../src/cache', () => {
  const store = new Map<string, unknown>()
  return {
    ...jest.requireActual('../src/cache'),
    readCache: (k: string) =>
      store.get(k) ?? (k.startsWith('terms_') && mockRulesAgreed ? jest.requireActual('../src/moderation').TERMS_VERSION : null),
    writeCache: (k: string, v: unknown) => { store.set(k, v); return true },
    __store: store,
  }
})
const store = (jest.requireMock('../src/cache') as { __store: Map<string, unknown> }).__store

// The screen gets its client from useApi(); each test sets mockApi.
let mockApi: Record<string, jest.Mock>
jest.mock('../src/auth', () => ({
  useApi: () => mockApi,
  useAuth: () => ({ api: mockApi, mediaHeaders: () => ({}), getToken: () => mockToken }),
}))
// A sign-in of its own for each test: an agreement to the rules belongs to one account.
let mockToken = 'bix_test'
let account = 0
beforeEach(() => {
  mockToken = `bix_test_${++account}`
  mockRulesAgreed = true
})

// Expo's default Jest asset stub gives every image the same source.
jest.mock('../assets/wall-midnight.jpg', () => ({ uri: 'test://wall-midnight.jpg' }))

// The icon font loads from the asset registry, which does not exist under Jest.
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => jest.fn(() => null))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))

// Native-only pieces with minimal stand-ins.
jest.mock('../modules/wheel-flip', () => ({ WheelFlip: ({ children }: { children?: unknown }) => children ?? null }))
jest.mock('../src/useVoiceInput', () => ({
  useVoiceInput: () => ({ state: 'idle', start: () => undefined, stop: () => undefined, cancel: () => undefined, available: false, supported: false }),
}))

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }

function makeApi(overrides: Record<string, jest.Mock> = {}) {
  const base: Record<string, jest.Mock> = {
    // Every send here is made and answered under the same sign-in.
    session: jest.fn(() => ({ current: () => true })),
    chatTasks: jest.fn(async () => ({ tasks: [] })),
    chatMessages: jest.fn(async () => ({ messages: [], busy: false, botStatus: 'running', session: { id: 's1', title: 'Chat', current: true } })),
    bots: jest.fn(async () => ({ bots: [] })),
    sendChat: jest.fn(async () => ({ userMessageId: 'u1', replyMessageId: null })),
    sendStatuses: jest.fn(async () => ({})),
    sessions: jest.fn(async () => ({ sessions: [] })),
    me: jest.fn(async () => ({})),
    markAlertsRead: jest.fn(async () => ({})),
    ...overrides,
  }
  return new Proxy(base, {
    get(target, prop: string) {
      if (typeof prop !== 'string') return undefined
      if (!(prop in target)) target[prop] = jest.fn(async () => ({}))
      return target[prop]
    },
  })
}

// eslint-disable-next-line import/first
import ChatScreen from '../app/chat/[key]'
import { ChatSearch } from '../src/ChatSearch'
import GroupScreen from '../app/group/[id]'
import NewGroup from '../app/new-group'
import GroupsTab from '../app/(tabs)/groups'

async function openChat() {
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ChatScreen />
    </SafeAreaProvider>,
  )
  const input = await screen.findByPlaceholderText('Message')
  await waitFor(() => expect(mockApi.chatMessages).toHaveBeenCalled())
  return input
}

it('keeps the composer mounted when an iPad rotates or enters narrow Split View', async () => {
  const pad = Object.getOwnPropertyDescriptor(Platform, 'isPad')
  const original = Dimensions.get('window')
  const resize = (width: number, height: number) => {
    const window = { ...original, width, height }
    Dimensions.set({ window, screen: window })
  }
  try {
    Object.defineProperty(Platform, 'isPad', { configurable: true, value: true })
    resize(834, 1112)
    mockApi = makeApi({
      fileBots: jest.fn(async () => ({ fileBots: [] })),
      groups: jest.fn(async () => ({ groups: [] })),
      friends: jest.fn(async () => ({ friends: [] })),
    })
    const input = await openChat()
    expect(iPadListWidth(834)).toBe(278)
    expect(await screen.findByText('Chats')).toBeTruthy()
    await fireEvent.changeText(input, 'Draft on iPad')
    await act(async () => resize(1112, 834))
    expect(iPadListWidth(1112)).toBe(360)
    expect(screen.getByText('Chats')).toBeTruthy()
    await act(async () => resize(507, 834))
    expect(screen.queryByText('Chats')).toBeNull()
    expect(screen.getByDisplayValue('Draft on iPad')).toBe(input)
    await act(async () => resize(744, 1133))
    expect(await screen.findByText('Chats')).toBeTruthy()
    expect(screen.getByDisplayValue('Draft on iPad')).toBe(input)
  } finally {
    await screen.unmount()
    resize(original.width, original.height)
    if (pad) Object.defineProperty(Platform, 'isPad', pad)
    else Reflect.deleteProperty(Platform, 'isPad')
    clearDrafts()
  }
})

it.each([false, true])('submits all nine selected bots in order (editing = %s)', async (editing) => {
  const bots = Array.from({ length: 9 }, (_, i) => ({
    key: `inbox_bot:b${i}`, name: `Bot ${i}`, sourceType: 'inbox_bot', answersInChat: true,
  }))
  const group = { id: 'g1', name: 'Team', members: bots.slice(0, 8) }
  mockApi = makeApi({
    bots: jest.fn(async () => ({ bots })),
    groups: jest.fn(async () => ({ groups: [group] })),
    createGroup: jest.fn(async () => ({ group })),
  })
  const route = editing ? { edit: group.id } : {}
  await jest.mocked(useLocalSearchParams).withImplementation(() => route, async () => {
    await render(<SafeAreaProvider initialMetrics={metrics}><NewGroup /></SafeAreaProvider>)
    if (editing) await screen.findByText('Save 8 bots')
    for (const bot of bots.slice(editing ? 8 : 0)) await fireEvent.press(await screen.findByText(bot.name))
    await fireEvent.press(await screen.findByText(editing ? 'Save 9 bots' : 'Create group with 9 bots'))
    const expected = bots.map(({ key, name }) => ({ key, displayName: name }))
    if (editing) expect(mockApi.setGroupMembers).toHaveBeenCalledWith(group.id, expected)
    else expect(mockApi.createGroup).toHaveBeenCalledWith(expect.any(String), expected)
  })
  store.clear()
})

it('renders inferred and saved topic icons on the Groups tab alongside bot counts', async () => {
  const group = { id: 'groceries', name: '买菜', members: [{ key: 'life', name: 'life' }], lastMessage: null, running: false }
  const custom = { ...group, id: 'custom', name: 'general', topicIcon: 'book', members: [...group.members, { key: 'support', name: 'Support' }] }
  mockApi = makeApi({ groups: jest.fn(async () => ({ groups: [group, custom] })) })
  jest.mocked(MaterialCommunityIcons).mockClear()
  await render(<SafeAreaProvider initialMetrics={metrics}><GroupsTab /></SafeAreaProvider>)
  const groceries = within(await screen.findByLabelText('买菜, 1 bot'))
  const general = within(await screen.findByLabelText('general, 2 bots'))
  expect(groceries.getByText('1')).toBeVisible()
  expect(general.getByText('2')).toBeVisible()
  expect(MaterialCommunityIcons).toHaveBeenCalledWith(expect.objectContaining({ name: 'basket-outline' }), undefined)
  expect(MaterialCommunityIcons).toHaveBeenCalledWith(expect.objectContaining({ name: 'book-open-variant' }), undefined)
})

it('uses reading typography only for long bot replies loaded from chat history', async () => {
  const detail = '请仔细核对车票上的出发时间。'.repeat(10)
  const messages = [
    { id: 'reply', role: 'assistant', content: '准备事项：\n\n' + detail, createdAt: '2026-01-15T13:02:00Z' },
    { id: 'short', role: 'assistant', content: '短消息', createdAt: '2026-01-15T13:03:00Z' },
    { id: 'alert', role: 'assistant', content: '定时提醒' + detail, createdAt: '2026-01-15T13:04:00Z', alert: { title: null, actions: [] } },
    { id: 'mine', role: 'user', content: '我的消息' + detail, createdAt: '2026-01-15T13:05:00Z' },
  ]
  mockApi = makeApi({ chatMessages: jest.fn(async () => ({ messages, busy: false })) })
  await openChat()
  expect(await screen.findByText('准备事项：')).toHaveStyle({ fontSize: 18, fontWeight: '700' })
  expect(screen.getByText(detail)).toHaveStyle({ fontSize: 16, lineHeight: 26 })
  for (const label of [/^短消息/, /^定时提醒/]) {
    expect(screen.getByText(label)).toHaveStyle({ fontSize: 15, lineHeight: 21 })
  }
  expect(screen.getByText(/^我的消息/)).toHaveStyle({ fontSize: 15, lineHeight: 22 })
})

it('formats group bot history and copies its original numbered text', async () => {
  store.clear()
  const detail = '核对出发时间。'.repeat(12)
  const content = '准备事项：\n\n① 车票\n\n' + detail + '\n\n② 证件\n\n' + detail + ' [1]'
  const messages = [
    { id: 'bot', speakerKind: 'bot', speakerName: 'Guide', content, createdAt: '2026-01-15T13:02:00Z' },
    { id: 'other', speakerKind: 'user', speakerName: 'Sam', mine: false, content: '群友' + detail.repeat(2), createdAt: '2026-01-15T13:03:00Z' },
  ]
  mockApi = makeApi({ groupMessages: jest.fn(async () => ({
    group: { id: 'g1', name: 'Team', members: [], people: [] }, conversationId: 'c1', messages, checks: [], turn: null,
  })) })
  await render(<SafeAreaProvider initialMetrics={metrics}><GroupScreen /></SafeAreaProvider>)
  const heading = await screen.findByText('准备事项：')
  expect(heading).toHaveStyle({ fontSize: 18 })
  expect(screen.getByText(/^群友/)).toHaveStyle({ fontSize: 15 })
  const copy = jest.spyOn(Clipboard, 'setStringAsync').mockResolvedValue(true)
  try {
    await fireEvent(heading, 'longPress')
    await fireEvent.press(await screen.findByText('Copy'))
    await waitFor(() => expect(copy).toHaveBeenCalledWith(content), { timeout: 2000 })
  } finally {
    copy.mockRestore()
  }
})

it('uses the same layout when a search result opens outside the loaded history', async () => {
  const content = '准备事项：\n\n' + '核对出发时间。'.repeat(24)
  const messages = [{ id: 'old', role: 'assistant', content, createdAt: '2026-01-15T13:02:00Z' }]
  mockApi = makeApi({ searchChatMessages: jest.fn(async () => ({ search: true, messages })) })
  await render(<SafeAreaProvider initialMetrics={metrics}>
    <ChatSearch chatKey={KEY} name="Guide" onClose={jest.fn()} showInChat={() => false} />
  </SafeAreaProvider>)
  await fireEvent.changeText(screen.getByPlaceholderText('Search this chat'), '准备')
  await fireEvent.press(await screen.findByText(/^准备事项/))
  expect(await screen.findByText('准备事项：')).toHaveStyle({ fontSize: 18 })
})

it('shows the coding icon for a key-only notification before a bot lookup succeeds', async () => {
  mockApi = makeApi({ bots: jest.fn(async () => { throw new Error('offline') }) })
  jest.mocked(MaterialCommunityIcons).mockClear()
  await jest.mocked(useLocalSearchParams).withImplementation(() => ({ key: 'coding_workspace:desk' }), async () => {
    await render(<SafeAreaProvider initialMetrics={metrics}><ChatScreen /></SafeAreaProvider>)
    await waitFor(() => expect(MaterialCommunityIcons).toHaveBeenCalledWith(expect.objectContaining({ name: 'code-tags' }), undefined))
  })
})

it('keeps a white external bot accent readable on its light tile', async () => {
  mockApi = makeApi()
  jest.mocked(MaterialCommunityIcons).mockClear()
  const route = { key: 'inbox_bot:visitors', name: 'Visitors', color: '#ffffff' }
  await jest.mocked(useLocalSearchParams).withImplementation(() => route, async () => {
    await render(<SafeAreaProvider initialMetrics={metrics}><ChatScreen /></SafeAreaProvider>)
    expect(MaterialCommunityIcons).toHaveBeenCalledWith(expect.objectContaining({ name: 'account-group-outline', color: 'rgb(115,115,115)' }), undefined)
  })
})

it.each([
  [{ kind: 'midnight' }, 'test://wall-midnight.jpg'],
  [{ kind: 'photo', uri: 'file:///wallpaper/photo-0' }, 'file:///wallpaper/photo-0'],
] as const)('renders the saved %j wallpaper behind hourly reports in an alerts-only chat', async (choice, uri) => {
  const route = { key: 'inbox_bot:visitors', chattable: '0' }
  const saved = jest.spyOn(wallpaper, 'useWallpaper').mockReturnValue(choice)
  const focused = jest.spyOn(viewing, 'canReadConversation').mockReturnValue(true)
  const title = 'Example shop hourly visitors'
  const message = {
    id: 'report-1', role: 'assistant', createdAt: '2026-01-15T13:02:00Z',
    content: [title, '2026-01-15 12:00–13:00 UTC · 1 visitor', '1 new · 0 returning · 1 signed up'].join('\n'),
    alert: { title, actions: [] }, attachmentName: 'report.html', attachmentUrl: '/reports/example.html',
  }
  try {
    mockApi = makeApi({ chatMessages: jest.fn(async () => ({ messages: [message], busy: false })) })
    await jest.mocked(useLocalSearchParams).withImplementation(() => route, async () => {
      await render(<SafeAreaProvider initialMetrics={metrics}><ChatScreen /></SafeAreaProvider>)
      expect(await screen.findByText('Open report')).toBeTruthy()
      expect(screen.getByText('1 signed up')).toBeTruthy()
      expect(screen.getByText('1 new · 0 returning')).toBeTruthy()
      expect(mockApi.markAlertsRead).toHaveBeenCalledWith(['report-1'], 'visitors')
      expect(screen.getByText('Alerts only')).toBeTruthy()
      expect(screen.container.queryAll(node => node.props.source?.uri === uri)).not.toHaveLength(0)
    })
  } finally {
    focused.mockRestore()
    saved.mockRestore()
  }
})

it('keeps alerts unread when only an ordinary reply is visible', async () => {
  const route = { key: 'inbox_bot:mixed', chattable: '1' }
  const focused = jest.spyOn(viewing, 'canReadConversation').mockReturnValue(true)
  try {
    mockApi = makeApi({ chatMessages: jest.fn(async () => ({ messages: [
      { id: 'ordinary', role: 'assistant', content: 'A plain reply', createdAt: '2026-01-15T13:02:00Z' },
      { id: 'silent', role: 'assistant', content: 'NO_REPLY', createdAt: '2026-01-15T13:03:00Z', alert: { title: null, actions: [] } },
    ], busy: false })) })
    await jest.mocked(useLocalSearchParams).withImplementation(() => route, async () => {
      await render(<SafeAreaProvider initialMetrics={metrics}><ChatScreen /></SafeAreaProvider>)
      expect(await screen.findByText('A plain reply', { exact: false })).toBeTruthy()
      expect(screen.queryByText('NO_REPLY')).toBeNull()
      expect(mockApi.markAlertsRead).not.toHaveBeenCalled()
    })
  } finally {
    focused.mockRestore()
  }
})

async function typeAndSend(input: Awaited<ReturnType<typeof openChat>>, line: string) {
  await fireEvent.changeText(input, line)
  await fireEvent.press(await screen.findByLabelText('Send'))
}

describe('1:1 chat screen sending', () => {
  beforeEach(() => {
    store.clear()
    clearDrafts()
  })

  it('opens scheduling from a single icon, independently of sending a message', async () => {
    mockApi = makeApi()
    await openChat()
    expect(screen.getAllByLabelText('Scheduled tasks')).toHaveLength(1)
    expect(screen.queryByText('Scheduled tasks')).toBeNull()
    await fireEvent.press(screen.getByLabelText('Scheduled tasks'))
    await fireEvent.press(await screen.findByText('New task'))
    await fireEvent.changeText(screen.getByLabelText('Task name'), 'Daily report')
    await fireEvent.changeText(screen.getByLabelText('What should the bot do?'), 'Summarize sales')
    await fireEvent.press(screen.getByText('Save'))
    await waitFor(() => expect(mockApi.chatTasks).toHaveBeenCalledWith(KEY, expect.objectContaining({
      action: 'create', session: 's1', config: expect.objectContaining({ title: 'Daily report', repeat: 'daily' }),
    })))
    expect(mockApi.sendChat).not.toHaveBeenCalled()
  })

  it('sends what was typed with a send id, and shows it', async () => {
    mockApi = makeApi()
    const input = await openChat()
    await typeAndSend(input, 'hello there')
    await waitFor(() => expect(mockApi.sendChat).toHaveBeenCalledTimes(1))
    const [key, text, session, sendId] = mockApi.sendChat.mock.calls[0]
    expect(key).toBe(KEY)
    expect(text).toBe('hello there')
    expect(session).toBeDefined()
    expect(sendId).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
    expect(await screen.findByText('hello there', { exact: false })).toBeTruthy()
  })

  it.each([[429, 'rate_limited'], [503, 'try_again']] as const)(
    'a definite %s refusal allows Retry with the same send ID', async (status, code) => {
      mockApi = makeApi({
        sendChat: jest
          .fn()
          .mockRejectedValueOnce(new ApiError(status, code, 'Try again in a moment'))
          .mockResolvedValue({ userMessageId: 'u1', replyMessageId: null }),
      })
      const input = await openChat()
      await typeAndSend(input, 'try me')
      const notSent = await screen.findByText('Not sent · Tap to retry')
      await fireEvent.press(notSent)
      await waitFor(() => expect(mockApi.sendChat).toHaveBeenCalledTimes(2))
      const first = mockApi.sendChat.mock.calls[0]
      const second = mockApi.sendChat.mock.calls[1]
      expect(first[1]).toBe('try me')
      expect(second[1]).toBe('try me')
      expect(first[3]).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
      expect(second[3]).toBe(first[3])
    },
  )

  it('keeps later files queued until the failed upload is retried', async () => {
    const queue = ['one.txt', 'two.txt'].map((name, index) => ({
      id: 'queued-' + index, sendId: 'batch-file-' + index, role: 'user', status: 'pending', content: name,
      createdAt: new Date().toISOString(), attachmentName: name, file: { uri: 'file:///' + name, name, type: 'text/plain' },
      batch: 'batch-123', hold: index === 0, batchIndex: index,
    }))
    store.set('queue:' + KEY, queue)
    mockApi = makeApi({
      sendChatFile: jest.fn().mockRejectedValueOnce(new ApiError(429, 'rate_limited', 'Try again in a moment'))
        .mockResolvedValue({ replyMessageId: null }),
    })
    await openChat()
    const retry = await screen.findByText('Not sent · Tap to retry')
    expect(mockApi.sendChatFile).toHaveBeenCalledTimes(1)
    await fireEvent.press(retry)
    await waitFor(() => expect(mockApi.sendChatFile).toHaveBeenCalledTimes(3))
    expect(mockApi.sendChatFile.mock.calls.map((call) => [call[3].index, call[5]])).toEqual([
      [0, queue[0].sendId], [0, queue[0].sendId], [1, queue[1].sendId],
    ])
  })

  it('waits for a journaled predecessor on reopen when its receipt is unavailable', async () => {
    const file = (name: string, index: number) => ({
      id: 'local-' + index, sendId: 'batch-file-' + index, role: 'user', content: name,
      createdAt: new Date().toISOString(), attachmentName: name, file: { uri: 'file:///' + name, name, type: 'text/plain' },
      batch: 'batch-123', hold: index === 0, batchIndex: index,
    })
    const first = { ...file('one.txt', 0), status: 'error', seen: [] }
    store.set('journal:chat:' + KEY, [{ id: first.id, item: first, at: Date.now() - 30_000 }])
    store.set('queue:' + KEY, [{ ...file('two.txt', 1), status: 'pending' }])
    let offline!: (error: Error) => void
    mockApi = makeApi({ sendStatuses: jest.fn(() => new Promise((_resolve, reject) => { offline = reject })) })
    await openChat()
    await waitFor(() => expect(mockApi.sendStatuses).toHaveBeenCalled())
    expect(mockApi.sendChatFile).not.toHaveBeenCalled()
    await act(async () => offline(new Error('offline')))
    expect(await screen.findByText(/This may have been sent already/)).toBeTruthy()
    expect(screen.queryByText('Not sent · Tap to retry')).toBeNull()
    expect(mockApi.sendChatFile).not.toHaveBeenCalled()
  })

  it('keeps Retry hidden while a failed request may still have been sent', async () => {
    mockApi = makeApi({ sendChat: jest.fn().mockRejectedValue(new ApiError(500, 'server_error', 'Server error')) })
    const input = await openChat()
    await typeAndSend(input, 'did this go through?')
    expect(await screen.findByText(/This may have been sent already/)).toBeTruthy()
    expect(screen.queryByText('Not sent · Tap to retry')).toBeNull()
  })

  it('saves a message refused because the bot is asleep to the queue at once, one copy', async () => {
    mockApi = makeApi({
      sendChat: jest.fn().mockRejectedValue(new ApiError(409, 'bot_asleep', 'Asleep')),
      wake: jest.fn(() => new Promise(() => {})),
    })
    const input = await openChat()
    await typeAndSend(input, 'wake up and read this')
    await waitFor(() => expect(mockApi.sendChat).toHaveBeenCalled())
    await waitFor(() => {
      const saved = (store.get('queue:' + KEY) as { content: string }[] | undefined) ?? []
      expect(saved.filter((x) => x.content === 'wake up and read this')).toHaveLength(1)
    })
    // The note was released only because the queue already holds the message.
    const notes = (store.get('journal:chat:' + KEY) as unknown[] | undefined) ?? []
    expect(JSON.stringify(notes)).not.toContain('wake up and read this')
  })

  it('a send the server says it already has is not offered for resending', async () => {
    let sentId = ''
    mockApi = makeApi({
      sendChat: jest.fn(async (...args: unknown[]) => {
        sentId = args[3] as string
        throw new ApiError(0, 'network', 'No connection')
      }),
      sendStatuses: jest.fn(async () => ({ [sentId]: 'sent' })),
    })
    const input = await openChat()
    await typeAndSend(input, 'lost answer')
    await waitFor(() => expect(mockApi.sendStatuses).toHaveBeenCalled())
    expect(mockApi.sendStatuses).toHaveBeenCalledWith({ chat: KEY }, expect.arrayContaining([sentId]))
    expect(sentId).not.toBe('')
    // Let the screen settle after the answer.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(screen.queryByText(/Not sent/)).toBeNull()
  })
})


async function openGroupChat(role = 'owner', running = false, kind = 'group') {
  store.clear()
  clearDrafts()
  mockApi = makeApi({
    groupMessages: jest.fn(async () => ({
      group: { id: 'g1', name: 'Team', role, kind, members: [], people: [] },
      conversationId: 'c1', checks: [], turn: running ? { id: 'turn', running } : null,
      messages: [{ id: 'm1', speakerKind: 'user', content: 'Earlier', createdAt: new Date().toISOString() }],
    })),
  })
  await render(<SafeAreaProvider initialMetrics={metrics}><GroupScreen /></SafeAreaProvider>)
  await screen.findByText(/Earlier/)
}

it('keeps a typed command in the draft while the chat kind is loading', async () => {
  store.clear()
  clearDrafts()
  mockApi = makeApi({ groupMessages: jest.fn(() => new Promise(() => {})) })
  await render(<SafeAreaProvider initialMetrics={metrics}><GroupScreen /></SafeAreaProvider>)
  expect(screen.queryByLabelText('Commands')).toBeNull()
  const input = screen.getByPlaceholderText('Message, or @ a bot')
  await typeAndSend(input, '/stop')
  expect(input.props.value).toBe('/stop')
  expect(mockApi.sendGroup).not.toHaveBeenCalled()
})

it('opens group commands and starts a new session without posting or losing the draft', async () => {
  await openGroupChat()
  const input = screen.getByPlaceholderText('Message, or @ a bot')
  await fireEvent.changeText(input, 'half a thought')
  await fireEvent.press(screen.getByLabelText('Commands'))
  for (const name of ['status', 'history', 'search', 'todos']) {
    expect(screen.getByLabelText(new RegExp('^/' + name + ':'))).toBeTruthy()
  }
  expect(screen.queryByLabelText(/^\/stop:/)).toBeNull()
  await fireEvent.press(screen.getByLabelText(/^\/new:/))
  expect(mockApi.newGroupSession).toHaveBeenCalledWith('g1')
  expect(mockApi.sendGroup).not.toHaveBeenCalled()
  expect(input.props.value).toBe('half a thought')
})

it('lets a group member stop a running reply without queuing the command or starting a new session', async () => {
  await openGroupChat('member', true)
  await fireEvent.press(screen.getByLabelText('Commands'))
  expect(screen.queryByLabelText(/^\/new:/)).toBeNull()
  expect(screen.getByLabelText(/^\/stop:/)).toBeTruthy()
  const input = screen.getByPlaceholderText('Message, or @ a bot')
  await typeAndSend(input, '/STOP')
  expect(mockApi.stopGroup).toHaveBeenCalledWith('g1')
  await typeAndSend(input, '/new')
  expect(mockApi.newGroupSession).not.toHaveBeenCalled()
  expect(mockApi.sendGroup).not.toHaveBeenCalled()
})

it('keeps group commands out of direct chats', async () => {
  await openGroupChat('member', false, 'direct')
  expect(screen.queryByLabelText('Commands')).toBeNull()
})

it('reopens a group with two interrupted files and clears the batch once its receipt is confirmed', async () => {
  store.clear()
  const files = ['one.txt', 'two.txt'].map(name => ({ name, uri: 'file:///' + name, type: 'text/plain' }))
  const line = { id: 'queued-1', sendId: 'file-batch-123', files, content: 'Two files', caption: 'Two files',
    speakerKind: 'user', status: 'pending', createdAt: new Date().toISOString(), conv: 'c1' }
  store.set('journal:gfiles:g1', [{ id: line.sendId, item: line, at: Date.now() - 30_000 }])
  store.set('gqueue:g1', [line])
  mockApi = makeApi({
    groupMessages: jest.fn(async () => ({ group: { id: 'g1', name: 'Team', members: [], people: [] },
      conversationId: 'c1', messages: [], checks: [], turn: null })),
    sendStatuses: jest.fn(async () => ({ [line.sendId]: 'sent' })),
  })
  await render(<SafeAreaProvider initialMetrics={metrics}><GroupScreen /></SafeAreaProvider>)
  await waitFor(() => expect(store.get('journal:gfiles:g1')).toEqual([]))
  expect(mockApi.sendStatuses).toHaveBeenCalledWith({ group: 'g1' }, [line.sendId])
  expect(store.get('gqueue:g1')).toEqual([])
  expect(mockApi.sendGroupFiles).not.toHaveBeenCalled()
})

it('keeps a refused group file ahead of the next batch across two manual retries', async () => {
  store.clear()
  const queue = ['first.txt', 'second.txt'].map((name, index) => ({
    id: 'local-q-' + index, sendId: 'stable-file-' + index, content: name, attachmentName: name,
    files: [{ name, uri: 'file:///' + name, type: 'text/plain' }], caption: '', speakerKind: 'user',
    speakerName: 'You', status: 'pending', createdAt: new Date(Date.now() + index).toISOString(),
  }))
  store.set('gqueue:g1', queue)
  const refused = new ApiError(503, 'try_again', 'Try again')
  mockApi = makeApi({
    groupMessages: jest.fn(async () => ({ group: { id: 'g1', name: 'Team', members: [], people: [] },
      conversationId: 'c1', messages: [], checks: [], turn: null })),
    sendGroupFiles: jest.fn().mockRejectedValueOnce(refused).mockRejectedValueOnce(refused)
      .mockResolvedValue({ replayed: true }),
  })
  await render(<SafeAreaProvider initialMetrics={metrics}><GroupScreen /></SafeAreaProvider>)
  for (const count of [1, 2]) {
    const retry = await screen.findByText(/· Retry$/)
    expect(mockApi.sendGroupFiles).toHaveBeenCalledTimes(count)
    await fireEvent.press(retry)
  }
  await waitFor(() => expect(mockApi.sendGroupFiles).toHaveBeenCalledTimes(4))
  expect(mockApi.sendGroupFiles.mock.calls.map(call => call[3])).toEqual([
    queue[0].sendId, queue[0].sendId, queue[0].sendId, queue[1].sendId,
  ])
})

it('sends only the selected queued file during a running group turn', async () => {
  store.clear()
  const queue = ['first.txt', 'second.txt'].map((name, index) => ({
    id: 'local-q-' + index, sendId: 'stable-file-' + index, content: name, attachmentName: name,
    files: [{ name, uri: 'file:///' + name, type: 'text/plain' }], caption: 'caption', speakerKind: 'user',
    speakerName: 'You', status: 'pending', createdAt: new Date(Date.now() + index).toISOString(),
  }))
  store.set('gqueue:g1', queue)
  mockApi = makeApi({
    groupMessages: jest.fn(async () => ({ group: { id: 'g1', name: 'Team', members: [], people: [] },
      conversationId: 'c1', messages: [], checks: [], turn: { running: true, id: 'first', startedAt: new Date().toISOString(), steps: [] } })),
    sendGroupFiles: jest.fn().mockResolvedValue({ turnId: 'next' }),
  })
  await render(<SafeAreaProvider initialMetrics={metrics}><GroupScreen /></SafeAreaProvider>)
  const buttons = await screen.findAllByText('Send now')
  expect(mockApi.sendGroupFiles).not.toHaveBeenCalled()
  // The transcript is inverted, so the newest message comes first.
  await fireEvent.press(buttons[0])
  await waitFor(() => expect(mockApi.sendGroupFiles).toHaveBeenCalledWith('g1', queue[1].files, 'caption', queue[1].sendId, true))
  expect(mockApi.sendGroupFiles).toHaveBeenCalledTimes(1)
  expect(store.get('gqueue:g1')).toEqual([expect.objectContaining({ id: queue[0].id })])
})

it('restores a file promoted before a crash behind the earlier waiting file', async () => {
  store.clear()
  const [first, second] = ['first.txt', 'second.txt'].map((name, index) => ({
    id: 'local-q-' + index, sendId: 'stable-file-' + index, content: name, attachmentName: name,
    files: [{ name, uri: 'file:///' + name, type: 'text/plain' }], speakerKind: 'user',
    speakerName: 'You', status: 'pending', conv: 'c1', createdAt: new Date(Date.now() + index).toISOString(),
  }))
  store.set('gqueue:g1', [first])
  store.set('journal:gfiles:g1', [{ id: second.sendId, item: second, at: Date.now() - 30_000 }])
  mockApi = makeApi({
    groupMessages: jest.fn(async () => ({ group: { id: 'g1', name: 'Team', members: [], people: [] },
      conversationId: 'c1', messages: [], checks: [], turn: { running: true, id: 'active', startedAt: new Date().toISOString(), steps: [] } })),
    sendStatuses: jest.fn(async () => ({ [second.sendId]: 'missing' })),
  })
  await render(<SafeAreaProvider initialMetrics={metrics}><GroupScreen /></SafeAreaProvider>)
  await waitFor(() => expect(store.get('journal:gfiles:g1')).toEqual([]))
  expect(store.get('gqueue:g1')).toEqual([expect.objectContaining({ id: first.id }), expect.objectContaining({ id: second.id })])
  expect(mockApi.sendGroupFiles).not.toHaveBeenCalled()
})

describe('the community rules, before anything reaches the group', () => {
  const groupWith = (overrides: Record<string, jest.Mock> = {}) =>
    makeApi({
      groupMessages: jest.fn(async () => ({
        group: { id: 'g1', name: 'Team', role: 'owner', kind: 'group', members: [], people: [] },
        conversationId: 'c1', checks: [], turn: null,
        messages: [{ id: 'm1', speakerKind: 'user', content: 'Earlier', createdAt: new Date().toISOString() }],
      })),
      termsVersion: jest.fn(async () => ({ version: null })),
      acceptTerms: jest.fn(async () => ({ ok: true })),
      ...overrides,
    })
  const groupScreen = () => <SafeAreaProvider initialMetrics={metrics}><GroupScreen /></SafeAreaProvider>

  it('not agreed: Send opens the rules and sends nothing, the message stays; agreed, the next Send sends it once', async () => {
    store.clear()
    clearDrafts()
    mockRulesAgreed = false
    mockApi = groupWith()
    await render(groupScreen())
    await screen.findByText(/Earlier/)
    const input = screen.getByPlaceholderText('Message, or @ a bot')
    await fireEvent.changeText(input, 'Hello team')
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send'))
    })
    expect(await screen.findByLabelText('I agree')).toBeTruthy()
    await act(async () => {
      fireEvent.press(screen.getByLabelText('I agree'))
    })
    expect(mockApi.acceptTerms).toHaveBeenCalled()
    // Agreeing sends nothing by itself: the message is still there, as typed.
    await waitFor(() => expect(screen.queryByLabelText('I agree')).toBeNull())
    expect(mockApi.sendGroup).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('Message, or @ a bot').props.value).toBe('Hello team')
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send'))
    })
    await waitFor(() => expect(mockApi.sendGroup).toHaveBeenCalledTimes(1))
    expect(mockApi.sendGroup.mock.calls[0][1]).toBe('Hello team')
  })

  it('Not now leaves everything as it was', async () => {
    store.clear()
    clearDrafts()
    mockRulesAgreed = false
    mockApi = groupWith()
    await render(groupScreen())
    await screen.findByText(/Earlier/)
    await fireEvent.changeText(screen.getByPlaceholderText('Message, or @ a bot'), 'Hello team')
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send'))
    })
    await act(async () => {
      fireEvent.press(await screen.findByLabelText('Not now'))
    })
    expect(mockApi.acceptTerms).not.toHaveBeenCalled()
    expect(mockApi.sendGroup).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('Message, or @ a bot').props.value).toBe('Hello team')
  })

  it('a queued line is not sent while the rules are not agreed: it stays, with a Retry that asks for them', async () => {
    store.clear()
    clearDrafts()
    mockRulesAgreed = false
    store.set('gqueue:g1', [{ id: 'local-q-0', sendId: 'stable-0', content: 'Queued words', speakerKind: 'user', speakerName: 'You', status: 'pending', createdAt: new Date().toISOString() }])
    mockApi = groupWith()
    await render(groupScreen())
    await screen.findByText(/Earlier/)
    const retry = await screen.findByText(/· Retry$/)
    expect(mockApi.sendGroup).not.toHaveBeenCalled()
    expect(store.get('gqueue:g1')).toEqual([expect.objectContaining({ id: 'local-q-0', sendId: 'stable-0' })])
    // Retry asks for the rules, and only that.
    await act(async () => {
      fireEvent.press(retry)
    })
    await act(async () => {
      fireEvent.press(await screen.findByLabelText('I agree'))
    })
    await waitFor(() => expect(screen.queryByLabelText('I agree')).toBeNull())
    expect(mockApi.sendGroup).not.toHaveBeenCalled()
    // Agreed: Retry sends it, once, with its own send id.
    await act(async () => {
      fireEvent.press(screen.getByText(/· Retry$/))
    })
    await waitFor(() => expect(mockApi.sendGroup).toHaveBeenCalledTimes(1))
    expect(mockApi.sendGroup.mock.calls[0][1]).toBe('Queued words')
    expect(mockApi.sendGroup.mock.calls[0][2]).toBe('stable-0')
  })

  it('agreed on another device: the server says so and nothing is asked', async () => {
    store.clear()
    clearDrafts()
    mockRulesAgreed = false
    mockApi = groupWith({ termsVersion: jest.fn(async () => ({ version: jest.requireActual('../src/moderation').TERMS_VERSION })) })
    await render(groupScreen())
    await screen.findByText(/Earlier/)
    await waitFor(() => expect(mockApi.termsVersion).toHaveBeenCalled())
    await act(async () => undefined)
    await fireEvent.changeText(screen.getByPlaceholderText('Message, or @ a bot'), 'Hello team')
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send'))
    })
    await waitFor(() => expect(mockApi.sendGroup).toHaveBeenCalledTimes(1))
    expect(screen.queryByLabelText('I agree')).toBeNull()
  })
})
