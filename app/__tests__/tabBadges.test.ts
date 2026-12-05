import { badgeText, isUnreadChat, resetTabBadges, setTabBadge, tabBadgeCount, unreadChatCount } from '../src/tabBadges'
import type { InboxBot } from '../src/types'

type BadgeBot = Pick<InboxBot, 'key' | 'unread' | 'mutedUntil' | 'chattable' | 'lastMessage' | 'replying'>

const bot = (overrides: Partial<BadgeBot> = {}): BadgeBot => ({
  key: 'bot:1', unread: 0, mutedUntil: null, chattable: true, lastMessage: null, ...overrides,
})

describe('tab badges', () => {
  const now = new Date('2026-11-14T00:00:00Z')
  it('counts chats, not messages, and leaves muted bots out', () => {
    const bots = [
      bot({ unread: 2 }),
      bot({ unread: 5 }),
      bot({ unread: 14, mutedUntil: '2026-11-15T00:00:00Z' }),
      bot({ unread: 3, mutedUntil: '2026-11-13T00:00:00Z' }),
      bot(),
    ]
    expect(unreadChatCount(bots, now, {})).toBe(3)
  })
  it('counts a completed reply without any unread alerts, once per chat', () => {
    const reply = bot({ lastMessage: { text: 'Ready', at: now.toISOString(), mine: false } })
    const seen = { [reply.key]: now.getTime() - 1000 }
    expect(unreadChatCount([reply], now, seen)).toBe(1)
    expect(unreadChatCount([{ ...reply, unread: 5 }], now, seen)).toBe(1)
    expect(isUnreadChat(reply, seen)).toBe(true)
    expect(unreadChatCount([{ ...reply, mutedUntil: '2026-11-15T00:00:00Z' }], now, seen)).toBe(0)
  })
  it('clears at the read point and ignores own, unfinished and unknown chats', () => {
    const reply = bot({ lastMessage: { text: 'Ready', at: now.toISOString(), mine: false } })
    const before = { [reply.key]: now.getTime() - 1000 }
    expect(unreadChatCount([reply], now, { [reply.key]: now.getTime() })).toBe(0)
    expect(unreadChatCount([reply], now, {})).toBe(0)
    expect(unreadChatCount([{ ...reply, replying: true }], now, before)).toBe(0)
    expect(unreadChatCount([{ ...reply, chattable: false }], now, before)).toBe(0)
    expect(unreadChatCount([{ ...reply, lastMessage: { ...reply.lastMessage!, mine: true } }], now, before)).toBe(0)
    expect(unreadChatCount([bot()], now, before)).toBe(0)
  })
  it('does not restore a cleared reply when an older snapshot reports', () => {
    const reply = bot({ lastMessage: { text: 'Ready', at: now.toISOString() } })
    resetTabBadges()
    setTabBadge('chats', unreadChatCount([reply], now, { [reply.key]: now.getTime() - 1000 }), 1000)
    expect(tabBadgeCount('chats')).toBe(1)
    setTabBadge('chats', unreadChatCount([reply], now, { [reply.key]: now.getTime() }), 1000)
    expect(tabBadgeCount('chats')).toBe(0)
    setTabBadge('chats', 1, 999)
    expect(tabBadgeCount('chats')).toBe(0)
  })
  it('shows nothing at zero and caps large numbers', () => {
    expect(badgeText(0)).toBeUndefined()
    expect(badgeText(7)).toBe('7')
    expect(badgeText(250)).toBe('99+')
  })
  it('drops a report older than the one it already has, and clears on sign-out', () => {
    resetTabBadges()
    setTabBadge('chats', 0, 2000)
    setTabBadge('chats', 5, 1000)
    expect(tabBadgeCount('chats')).toBe(0)
    setTabBadge('chats', 1, 3000)
    expect(tabBadgeCount('chats')).toBe(1)
    resetTabBadges()
    expect(tabBadgeCount('chats')).toBe(0)
    setTabBadge('chats', 4, 500)
    expect(tabBadgeCount('chats')).toBe(4)
  })
})
