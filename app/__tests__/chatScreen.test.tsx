import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import { useLocalSearchParams } from 'expo-router'
import * as viewing from '../src/viewing'
import * as wallpaper from '../src/wallpaper'
import { ApiError } from '../src/api'
import { clearDrafts } from '../src/drafts'

const KEY = 'instance:00000001-aaaa-bbbb-cccc-000000000001'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    useLocalSearchParams: jest.fn(() => ({ id: 'g1', key: 'instance:00000001-aaaa-bbbb-cccc-000000000001' })),
    useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]),
    usePathname: () => '/chat/x',
    router: { push: () => undefined, back: () => undefined, replace: () => undefined, setParams: () => undefined },
  }
})

// In-memory stand-in for the on-disk cache, so nothing touches storage.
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

// The screen gets its client from useApi(); each test sets mockApi.
let mockApi: Record<string, jest.Mock>
jest.mock('../src/auth', () => ({
  useApi: () => mockApi,
  useAuth: () => ({ api: mockApi, mediaHeaders: () => ({}) }),
}))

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
import GroupScreen from '../app/group/[id]'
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
