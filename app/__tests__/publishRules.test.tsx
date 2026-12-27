import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { ConversationActions } from '../src/ConversationActions'
import { LogoEditor } from '../src/LogoEditor'
import { serverTag } from '../src/config'
import { t } from '../src/i18n'
import { loadBlocked, useBlocked, useLaunchModeration } from '../src/launchModeration'
import * as pickFile from '../src/pickFile'
import GroupInfo from '../app/group-info/[id]'
import GroupConversation from '../app/group-conversation/[id]'
import NewGroup from '../app/new-group'
import BlockedPeople from '../app/blocked'
import { MemberMenu } from '../src/MemberMenu'
import { ChatSearch } from '../src/ChatSearch'
import { tn } from '../src/i18n'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    Stack: { Screen: ({ options }: { options?: { headerRight?: () => unknown } }) => (options?.headerRight ? options.headerRight() : null) },
    useLocalSearchParams: () => ({ id: 'g1', c: 'c-old', edit: 'g1' }),
    useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]),
    usePathname: () => '/group-info/g1',
    router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true },
  }
})
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => () => null)
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('../src/toast', () => ({ toast: jest.fn() }))
// The same auth object for as long as the api is the same, as the real provider gives.
const mockGetToken = () => mockToken
const mockHeaders = () => ({})
let mockAuth: { api: unknown; getToken: () => string; mediaHeaders: () => object } | null = null
jest.mock('../src/auth', () => ({
  useApi: () => mockApi,
  useAuth: () => {
    if (mockAuth?.api !== mockApi) mockAuth = { api: mockApi, getToken: mockGetToken, mediaHeaders: mockHeaders }
    return mockAuth
  },
}))
// An empty cache for each test, and its own account: nothing agreed is carried between tests.
jest.mock('../src/cache', () => {
  const store = new Map<string, unknown>()
  return {
    ...jest.requireActual('../src/cache'),
    readCache: (k: string) => store.get(k) ?? null,
    writeCache: (k: string, v: unknown) => {
      store.set(k, v)
      return true
    },
    __store: store,
  }
})
const store = (jest.requireMock('../src/cache') as { __store: Map<string, unknown> }).__store
let mockToken = 'bix_publish'
let account = 0

const BOB_LINE = '11111111-2222-3333-4444-555555555555'
let mockApi: Record<string, jest.Mock>
function makeApi(overrides: Record<string, jest.Mock> = {}) {
  const base: Record<string, jest.Mock> = {
    session: jest.fn(() => ({ current: () => true })),
    // Not agreed to the community rules (as the server says).
    termsVersion: jest.fn(async () => ({ version: null })),
    acceptTerms: jest.fn(async () => ({ ok: true })),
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

beforeEach(() => {
  mockToken = `bix_publish_${++account}`
  store.clear()
  mockApi = makeApi()
})

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrap = (node: React.ReactNode) => <SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>

describe('publishing waits for the community rules', () => {
  it('a conversation share link is not made before they are agreed; agreed, the next tap makes it once', async () => {
    mockApi = makeApi({ shareConversation: jest.fn(async () => 'https://example.com/s/abc') })
    await render(wrap(<ConversationActions title="Team" lines={[{ speaker: 'alice', content: 'Hello', createdAt: new Date().toISOString(), bot: false }]} />))
    await act(async () => {
      fireEvent.press(screen.getByLabelText(t('conversation.actions')))
    })
    await act(async () => {
      fireEvent.press(await screen.findByText(t('conversation.share')))
    })
    const copy = await screen.findByText(t('conversation.copyLink'))
    await act(async () => {
      fireEvent.press(copy)
    })
    await act(async () => {
      fireEvent.press(await screen.findByLabelText(t('terms.agree')))
    })
    expect(mockApi.acceptTerms).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByLabelText(t('terms.agree'))).toBeNull())
    expect(mockApi.shareConversation).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(screen.getByText(t('conversation.copyLink')))
    })
    await waitFor(() => expect(mockApi.shareConversation).toHaveBeenCalledTimes(1))
  })

  it('a group or bot picture is not even picked before they are agreed', async () => {
    const picked = jest.spyOn(pickFile, 'pickFile')
    try {
      await render(wrap(<LogoEditor chatKey="group:g1" onSaved={() => undefined} />))
      await act(async () => {
        fireEvent.press(screen.getByText(t('logo.choose')))
      })
      expect(await screen.findByLabelText(t('terms.agree'))).toBeTruthy()
      expect(picked).not.toHaveBeenCalled()
      expect(mockApi.setLogo).not.toHaveBeenCalled()
    } finally {
      picked.mockRestore()
    }
  })

  it('a group rename is not saved before they are agreed, and the new name stays to save', async () => {
    mockApi = makeApi({
      groups: jest.fn(async () => ({ groups: [{ id: 'g1', name: 'Team', role: 'owner', members: [], people: 2 }] })),
      groupPeople: jest.fn(async () => ({ role: 'owner', people: [{ userId: 'u-me', name: 'me', role: 'owner', me: true }] })),
      renameGroup: jest.fn(async (_id: string, name: string) => ({ group: { id: 'g1', name } })),
    })
    await render(wrap(<GroupInfo />))
    await fireEvent.changeText(await screen.findByDisplayValue('Team'), 'Trip planning')
    await act(async () => {
      fireEvent.press(screen.getByText(t('groupInfo.saveName')))
    })
    expect(await screen.findByLabelText(t('terms.agree'))).toBeTruthy()
    expect(mockApi.renameGroup).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue('Trip planning')).toBeTruthy()
  })
})

describe('the other ways to name a group or a bot', () => {
  const bot = (key: string, name: string) => ({ key, name, sourceType: 'instance', chattable: true, status: 'running', type: 'openclaw' })
  const group = { id: 'g1', name: 'Team', role: 'owner', people: 2, members: [{ id: 'm1', key: 'instance:a', name: 'Ada' }, { id: 'm2', key: 'instance:b', name: 'Ben' }] }
  const openMembers = async () => {
    mockApi = makeApi({
      bots: jest.fn(async () => ({ bots: [bot('instance:a', 'Ada'), bot('instance:b', 'Ben'), bot('instance:c', 'Cy')] })),
      groups: jest.fn(async () => ({ groups: [group] })),
      setGroupMembers: jest.fn(async () => ({ ok: true })),
      renameGroup: jest.fn(async (_id: string, name: string) => ({ group: { id: 'g1', name } })),
    })
    await render(wrap(<NewGroup />))
    await screen.findByDisplayValue('Team')
  }

  it('Add/remove bots does not save a new name before the rules are agreed', async () => {
    await openMembers()
    await fireEvent.changeText(screen.getByDisplayValue('Team'), 'Trip planning')
    await act(async () => {
      fireEvent.press(screen.getByText(tn('newGroup.saveN', 2)))
    })
    expect(await screen.findByLabelText(t('terms.agree'))).toBeTruthy()
    expect(mockApi.setGroupMembers).not.toHaveBeenCalled()
    expect(mockApi.renameGroup).not.toHaveBeenCalled()
  })

  it('Add/remove bots does not add a bot before the rules are agreed', async () => {
    await openMembers()
    await act(async () => {
      fireEvent.press(screen.getByText('Cy'))
    })
    await act(async () => {
      fireEvent.press(screen.getByText(tn('newGroup.saveN', 3)))
    })
    expect(await screen.findByLabelText(t('terms.agree'))).toBeTruthy()
    expect(mockApi.setGroupMembers).not.toHaveBeenCalled()
  })

  it('taking a bot out publishes nothing, so it is not asked', async () => {
    await openMembers()
    await act(async () => {
      fireEvent.press(screen.getByText('Ben'))
    })
    await act(async () => {
      fireEvent.press(screen.getByText(tn('newGroup.saveN', 1)))
    })
    await waitFor(() => expect(mockApi.setGroupMembers).toHaveBeenCalledWith('g1', [{ key: 'instance:a', displayName: 'Ada' }]))
    expect(screen.queryByLabelText(t('terms.agree'))).toBeNull()
  })

  it("a bot's role from the chat's member menu is not written before the rules are agreed", async () => {
    mockApi = makeApi({ updateGroupMember: jest.fn(async () => ({ ok: true })) })
    const member = { id: 'm1', key: 'instance:a', name: 'Ada', role: 'member', color: '#000', avatarLetter: 'A' }
    let agreed = false
    await render(wrap(
      <MemberMenu groupId="g1" member={member as never} members={[member as never]} onMention={() => undefined}
        onChanged={() => undefined} onClose={() => undefined} mayPublish={() => agreed} />,
    ))
    await act(async () => {
      fireEvent.press(screen.getByText(t('member.setRole')))
    })
    // Not agreed: no editor opens (the screen's rules prompt shows instead).
    await new Promise((r) => setTimeout(r, 800))
    expect(screen.queryByText(t('groupInfo.saveRole'))).toBeNull()
    expect(mockApi.updateGroupMember).not.toHaveBeenCalled()
    agreed = true
    await act(async () => {
      fireEvent.press(screen.getByText(t('member.setRole')))
    })
    expect(await screen.findByText(t('groupInfo.saveRole'), undefined, { timeout: 3000 })).toBeTruthy()
  })
})

describe('earlier conversations', () => {
  it("offer Report and Block on someone else's line, from the writer the server stored", async () => {
    mockApi = makeApi({
      groupConversation: jest.fn(async () => ({
        messages: [
          { id: BOB_LINE, speakerKind: 'user', speakerName: 'bob', mine: false, authorUserId: 'u-bob', content: 'Old words', createdAt: new Date().toISOString() },
          // No stored writer: nothing to report it by.
          { id: '66666666-2222-3333-4444-555555555555', speakerKind: 'user', speakerName: 'carol', mine: false, content: 'Unknown writer', createdAt: new Date().toISOString() },
        ],
      })),
      groupConversations: jest.fn(async () => ({ conversations: [], canContinue: false })),
      block: jest.fn(async () => ({ ok: true })),
    })
    await render(wrap(<GroupConversation />))
    fireEvent(await screen.findByText(/Old words/), 'longPress')
    expect(await screen.findByText(t('report.message'))).toBeTruthy()
    await act(async () => {
      fireEvent.press(screen.getByText(t('block.blockName', { name: 'bob' })))
    })
    // Confirmed (each sheet opens once the one before has gone, as on iOS): the block names the
    // line, so the server blocks its stored writer.
    const confirm = await screen.findByText(t('block.block'), undefined, { timeout: 3000 })
    await act(async () => {
      fireEvent.press(confirm)
    })
    await waitFor(() => expect(mockApi.block).toHaveBeenCalledWith('u-bob', { groupId: 'g1', messageId: BOB_LINE }), { timeout: 3000 })
  })
})

describe('search results', () => {
  it("a found line of someone else's offers Report and Block, by the writer the server stored", async () => {
    mockApi = makeApi({
      searchGroupMessages: jest.fn(async () => ({
        search: true,
        messages: [{ id: BOB_LINE, speakerKind: 'user', speakerName: 'bob', mine: false, authorUserId: 'u-bob', content: 'An old plan', createdAt: new Date().toISOString() }],
      })),
      block: jest.fn(async () => ({ ok: true })),
    })
    await render(wrap(
      <ChatSearch groupId="g1" conversationId="c1" members={[]} name="Team" onClose={() => undefined} showInChat={() => false} />,
    ))
    await fireEvent.changeText(screen.getByPlaceholderText(t('chat.searchHistory')), 'plan')
    const found = await screen.findByText('An old ', { exact: false }, { timeout: 3000 })
    await act(async () => {
      fireEvent.press(found)
    })
    fireEvent(await screen.findByText(/An old plan/), 'longPress')
    expect(await screen.findByText(t('report.message'))).toBeTruthy()
    await act(async () => {
      fireEvent.press(screen.getByText(t('block.blockName', { name: 'bob' })))
    })
    const confirm = await screen.findByText(t('block.block'), undefined, { timeout: 3000 })
    await act(async () => {
      fireEvent.press(confirm)
    })
    await waitFor(() => expect(mockApi.block).toHaveBeenCalledWith('u-bob', { groupId: 'g1', messageId: BOB_LINE }), { timeout: 3000 })
  })
})

describe('the block list', () => {
  it('Blocked people drops a row on its unblock, and a failed refresh does not bring it back', async () => {
    mockApi = makeApi({
      blocks: jest
        .fn()
        .mockResolvedValueOnce({ blocked: [{ userId: 'u-erin', name: 'erin' }] })
        .mockRejectedValue(new Error('offline')),
      unblock: jest.fn(async () => ({ ok: true })),
    })
    await render(wrap(<BlockedPeople />))
    expect(await screen.findByText('erin')).toBeTruthy()
    await act(async () => {
      fireEvent.press(screen.getByText(t('block.unblock')))
    })
    await waitFor(() => expect(mockApi.blocks).toHaveBeenCalledTimes(2))
    expect(mockApi.unblock).toHaveBeenCalledWith('u-erin')
    expect(screen.queryByText('erin')).toBeNull()
  })

  it('Blocked people asks again when its first answer was overtaken, so the spinner does not stay', async () => {
    let answer: (v: unknown) => void = () => undefined
    mockApi = makeApi({
      blocks: jest
        .fn()
        .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
        .mockResolvedValueOnce({ blocked: [{ userId: 'u-carol', name: 'carol' }] }),
      unblock: jest.fn(async () => ({ ok: true })),
    })
    const { result } = await renderHook(() => useLaunchModeration())
    await render(wrap(<BlockedPeople />))
    // Someone is unblocked elsewhere while the first list is out; that list is then older than it.
    await act(async () => {
      await result.current.unblock('u-dan', 'dan')
    })
    await act(async () => {
      answer({ blocked: [] })
    })
    expect(await screen.findByText('carol')).toBeTruthy()
    expect(mockApi.blocks).toHaveBeenCalledTimes(2)
  })

  it('an answer asked for before an unblock made here does not undo it', async () => {
    const owner = serverTag(mockToken)
    const asked = () => ({ session: { current: () => true } as never, owner })
    let answer: (v: unknown) => void = () => undefined
    mockApi = makeApi({
      blocks: jest
        .fn()
        .mockResolvedValueOnce({ blocked: [{ userId: 'u-bob', name: 'bob' }] })
        .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve })),
      unblock: jest.fn(async () => ({ ok: true })),
    })
    const { result } = await renderHook(() => ({ moderation: useLaunchModeration(), bobBlocked: useBlocked('u-bob', false) }))
    await act(async () => {
      await loadBlocked(mockApi as never, asked())
    })
    expect(result.current.bobBlocked).toBe(true)
    // A refresh goes out, and bob is unblocked before it answers.
    let late: Promise<unknown> = Promise.resolve()
    await act(async () => {
      late = loadBlocked(mockApi as never, asked())
    })
    await act(async () => {
      await result.current.moderation.unblock('u-bob', 'bob')
    })
    expect(result.current.bobBlocked).toBe(false)
    await act(async () => {
      answer({ blocked: [{ userId: 'u-bob', name: 'bob' }] })
      expect(await late).toBeNull()
    })
    expect(result.current.bobBlocked).toBe(false)
  })
})
