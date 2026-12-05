import { botRowStatus, groupRowStatus, isMuted, isSilentReply, pinnedFirst, statusWord } from '../src/chatList'
import type { InboxBot } from '../src/types'

const bot = (key: string) => ({ key }) as InboxBot

describe('pinnedFirst', () => {
  it('puts pinned chats first in pin order and keeps the rest in place', () => {
    const out = pinnedFirst([bot('a'), bot('b'), bot('c'), bot('d')], ['c', 'b'])
    expect(out.map((b) => b.key)).toEqual(['c', 'b', 'a', 'd'])
  })
  it('ignores a pin whose bot is gone', () => {
    expect(pinnedFirst([bot('a')], ['gone']).map((b) => b.key)).toEqual(['a'])
  })
})

describe('isSilentReply', () => {
  it('matches only a whole silent reply', () => {
    expect(isSilentReply('NO_REPLY')).toBe(true)
    expect(isSilentReply(' HEARTBEAT_OK\n')).toBe(true)
    expect(isSilentReply('NO_REPLY is the token I use')).toBe(false)
  })
})

describe('statusWord', () => {
  it('uses plain words and keeps unknown states', () => {
    expect(statusWord('running')).toBe('Online')
    expect(statusWord('stopped')).toBe('Turned off')
    expect(statusWord('error')).toBe('Having trouble')
    expect(statusWord('terminal')).toBe('terminal')
    expect(statusWord(null)).toBe('')
  })
})

describe('isMuted', () => {
  const now = new Date('2026-11-02T10:00:00Z')
  it('is true only until the time passes', () => {
    expect(isMuted({ mutedUntil: '2026-11-02T11:00:00Z' }, now)).toBe(true)
    expect(isMuted({ mutedUntil: '2026-11-02T09:00:00Z' }, now)).toBe(false)
    expect(isMuted({ mutedUntil: null }, now)).toBe(false)
  })
})

describe('row status on the list avatars', () => {
  const at = '2026-11-08T09:00:00Z'
  const before = Date.parse(at) - 1000
  const bot = (o: Partial<{ replying: boolean; chattable: boolean; lastMessage: { text: string; at: string; mine?: boolean } | null }>) => ({
    replying: false,
    chattable: true,
    lastMessage: { text: 'hi', at },
    ...o,
  })
  it('working while the bot replies', () => {
    expect(botRowStatus(bot({ replying: true }), before)).toBe('working')
  })
  it('done when the bot answered after the chat was last open here', () => {
    expect(botRowStatus(bot({}), before)).toBe('done')
  })
  it('nothing once read, with no read point yet, for my own message, or for alert-only bots', () => {
    expect(botRowStatus(bot({}), Date.parse(at))).toBeNull()
    expect(botRowStatus(bot({}), undefined)).toBeNull()
    expect(botRowStatus(bot({ lastMessage: { text: 'q', at, mine: true } }), before)).toBeNull()
    expect(botRowStatus(bot({ chattable: false }), before)).toBeNull()
    expect(botRowStatus(bot({ lastMessage: null }), before)).toBeNull()
  })
  it('groups: working while a bot answers; done only for an unseen bot answer', () => {
    expect(groupRowStatus({ running: true, lastMessage: null }, true)).toBe('working')
    expect(groupRowStatus({ running: false, lastMessage: { answered: true } }, true)).toBe('done')
    expect(groupRowStatus({ running: false, lastMessage: { answered: false } }, true)).toBeNull()
    expect(groupRowStatus({ lastMessage: {} }, true)).toBe('done')
    expect(groupRowStatus({ lastMessage: { answered: true } }, false)).toBeNull()
  })
})
