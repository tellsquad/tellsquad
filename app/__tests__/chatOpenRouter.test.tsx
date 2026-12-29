/*
 * The tap-to-open recovery against the real Expo Router 58 reducer (no router mock): a retry
 * with NAVIGATE after a push that did land must not stack a second chat, and a push the router
 * drops must still end with the chat open.
 */
import { useCallback } from 'react'
import { Text } from 'react-native'
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { act, renderRouter, screen } from 'expo-router/testing-library'
import { ChatOpenPathTracker } from '../src/ChatOpenPathTracker'
import { CHAT_OPEN_CHECK_MS, noteChatShown, resetChatOpen, watchChatOpen } from '../src/chatOpen'
import { claimChatOpening, resetAlertReads, withAlertReads } from '../src/alertReads'
import { openBot } from '../src/navigation'
import type { InboxBot } from '../src/types'

const href = { pathname: '/chat/[key]' as const, params: { key: 'bot-1', name: 'Research' } }

// Reports itself on focus as app/chat/[key].tsx does.
function ChatScreen() {
  const { key } = useLocalSearchParams<{ key: string }>()
  useFocusEffect(useCallback(() => noteChatShown(key), [key]))
  return <Text>chat</Text>
}

function routes() {
  return {
    _layout: () => (
      <>
        <ChatOpenPathTracker />
        <Stack />
      </>
    ),
    index: () => <Text>list</Text>,
    'chat/[key]': ChatScreen,
  }
}

type Nav = { routes: { name: string; state?: Nav }[] }

// The app's stack sits under the router's own root route; count chat routes at every level.
function chatRoutes(result: Awaited<ReturnType<typeof renderRouter>>) {
  const found: string[] = []
  const walk = (nav: Nav | undefined) => {
    for (const r of nav?.routes ?? []) {
      if (r.name === 'chat/[key]') found.push(r.name)
      walk(r.state)
    }
  }
  walk(result.getRouterState() as Nav | undefined)
  return found
}

const render = () => renderRouter(routes(), { initialUrl: '/' })

jest.setTimeout(30_000)

// renderRouter switches Jest to fake timers, so time is moved by hand.
const wait = (ms: number) => act(async () => {
  jest.advanceTimersByTime(ms)
})

afterEach(() => {
  resetChatOpen()
  resetAlertReads()
  jest.restoreAllMocks()
})

it('switches chats from the iPad sidebar with one Back step to the list', async () => {
  const result = await render()
  await act(async () => router.push(href))
  const bot = { key: 'bot-2', name: 'Reports', type: 'openclaw', unread: 0, chattable: true, avatarLetter: 'R', color: '#000' } as InboxBot
  await act(async () => openBot(bot, 'replace'))
  expect(screen).toHavePathname('/chat/bot-2')
  expect(chatRoutes(result)).toHaveLength(1)
  await act(async () => router.back())
  expect(screen).toHavePathname('/')
})

it('NAVIGATE to the chat already on top does not stack a second one', async () => {
  const result = await render()
  await act(async () => {
    router.push(href)
    router.navigate(href)
  })
  expect(screen).toHavePathname('/chat/bot-1')
  expect(chatRoutes(result)).toHaveLength(1)
})

it('a tap whose push lands is left alone', async () => {
  const result = await render()
  const navigate = jest.spyOn(router, 'navigate')
  const giveUp = jest.fn()
  await act(async () => {
    router.push(href)
    watchChatOpen('bot-1', () => router.navigate(href), giveUp)
  })
  await wait(CHAT_OPEN_CHECK_MS * 2 + 200)
  expect(screen).toHavePathname('/chat/bot-1')
  expect(chatRoutes(result)).toHaveLength(1)
  expect(navigate).not.toHaveBeenCalled()
  expect(giveUp).not.toHaveBeenCalled()
})

it('a dropped push still opens the chat, once', async () => {
  const result = await render()
  const giveUp = jest.fn()
  await act(async () => {
    // What the release build does to an action no navigator takes: nothing.
    watchChatOpen('bot-1', () => router.navigate(href), giveUp)
  })
  expect(screen).toHavePathname('/')
  await wait(CHAT_OPEN_CHECK_MS + 200)
  expect(screen).toHavePathname('/chat/bot-1')
  await wait(CHAT_OPEN_CHECK_MS + 200)
  expect(chatRoutes(result)).toHaveLength(1)
  expect(giveUp).not.toHaveBeenCalled()
})

describe('openBot', () => {
  const lastAt = '2026-12-28T12:00:00.000Z'
  const bot = { key: 'bot-1', name: 'Research', type: 'openclaw', unread: 1, lastMessage: { at: lastAt }, chattable: true, avatarLetter: 'M', color: '#000' } as unknown as InboxBot
  const shownCount = () => withAlertReads([bot])[0].unread

  it('a double tap opens one chat and keeps the count hidden', async () => {
    const result = await render()
    await act(async () => {
      openBot(bot)
      openBot({ ...bot, unread: 0 })
    })
    expect(screen).toHavePathname('/chat/bot-1')
    expect(chatRoutes(result)).toHaveLength(1)
    await wait(CHAT_OPEN_CHECK_MS * 3)
    expect(chatRoutes(result)).toHaveLength(1)
    expect(shownCount()).toBe(0)
  })

  it('a dropped first push still opens the chat, with the count hidden for it to take over', async () => {
    const result = await render()
    jest.spyOn(router, 'push').mockImplementationOnce(() => {})
    await act(async () => {
      openBot(bot)
    })
    expect(screen).toHavePathname('/')
    expect(shownCount()).toBe(0)
    await wait(CHAT_OPEN_CHECK_MS + 100)
    expect(screen).toHavePathname('/chat/bot-1')
    await wait(CHAT_OPEN_CHECK_MS * 2)
    expect(chatRoutes(result)).toHaveLength(1)
    expect(shownCount()).toBe(0)
    expect(claimChatOpening('bot-1', Date.parse(lastAt))).not.toBeNull()
  })

  it('a tap the router drops twice gives the count back at once', async () => {
    await render()
    jest.spyOn(router, 'push').mockImplementation(() => {})
    jest.spyOn(router, 'navigate').mockImplementation(() => {})
    await act(async () => {
      openBot(bot)
    })
    expect(shownCount()).toBe(0)
    await wait(CHAT_OPEN_CHECK_MS * 2 + 100)
    expect(screen).toHavePathname('/')
    expect(shownCount()).toBe(1)
  })
})
