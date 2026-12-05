import { GROUPS_CHIP, highlightParts, messageCountLabel, sessionBots, sessionBucket, sessionCountLabel, sessionRows, shortTitle, talkedGroups } from '../src/sessionList'
import type { GroupListItem, SessionItem } from '../src/types'

const now = new Date(2026, 10, 6, 15, 0)
const at = (daysAgo: number, h = 10) => new Date(2026, 10, 6 - daysAgo, h, 0).toISOString()
const s = (over: Partial<SessionItem>): SessionItem => ({
  key: 'instance:a',
  id: 'x',
  botName: 'Helper',
  avatarLetter: 'H',
  color: '#000',
  framework: 'hermes',
  title: 'Plan a trip',
  named: false,
  messageCount: 4,
  startedAt: at(0),
  lastAt: at(0),
  current: false,
  ...over,
})

describe('sessionBucket', () => {
  it('names the day ranges', () => {
    expect(sessionBucket(at(0), now)).toBe('Today')
    expect(sessionBucket(at(1), now)).toBe('Yesterday')
    expect(sessionBucket(at(4), now)).toBe('This week')
    expect(sessionBucket(at(20), now)).toBe('This month')
    expect(sessionBucket(at(60), now)).toBe('Earlier')
  })
})

describe('sessionRows', () => {
  const list = [
    s({ id: '1', lastAt: at(1), title: 'Old one' }),
    s({ id: '2', lastAt: at(0, 9), title: 'Moving checklist', key: 'instance:b', botName: 'Claw' }),
    s({ id: '3', lastAt: at(0, 11), title: 'Apollo summary' }),
  ]
  it('puts the newest first under day headings', () => {
    const rows = sessionRows(list, { botKey: null, query: '', now })
    expect(rows.map((r) => (r.kind === 'section' ? r.label : r.kind === 'session' ? r.session.id : r.id))).toEqual(['Today', '3', '2', 'Yesterday', '1'])
  })
  it('filters by bot and by words in the title or bot name', () => {
    expect(sessionRows(list, { botKey: 'instance:b', query: '', now }).filter((r) => r.kind === 'session')).toHaveLength(1)
    expect(sessionRows(list, { botKey: null, query: 'apollo', now }).map((r) => r.id)).toEqual(['section:Today', 'instance:a 3'])
    expect(sessionRows(list, { botKey: null, query: 'claw', now }).filter((r) => r.kind === 'session')).toHaveLength(1)
    expect(sessionRows(list, { botKey: null, query: 'nothing', now })).toEqual([])
  })
  it('lists each bot once, by name', () => {
    expect(sessionBots(list)).toEqual([
      { key: 'instance:b', name: 'Claw' },
      { key: 'instance:a', name: 'Helper' },
    ])
  })
  it('finds a session by words in its messages, and shows where', () => {
    const matches = new Map([['instance:a 1', '…Neil Armstrong walked…']])
    const rows = sessionRows(list, { botKey: null, query: 'armstrong', now, matches })
    expect(rows).toEqual([
      { kind: 'section', id: 'section:Yesterday', label: 'Yesterday' },
      { kind: 'session', id: 'instance:a 1', session: list[0], snippet: '…Neil Armstrong walked…' },
    ])
  })
})

it('shortens a long title to one quotable line', () => {
  expect(shortTitle('Please read https://en.wikipedia.org/wiki/Apollo_11 and summarise it')).toBe('Please read https://en.wikipedia.org/wi…')
  expect(shortTitle('Short one')).toBe('Short one')
})

it('splits a snippet around every match, ignoring case', () => {
  expect(highlightParts('…Neil Armstrong and armstrong…', 'ARMSTRONG')).toEqual([
    { text: '…Neil ', hit: false },
    { text: 'Armstrong', hit: true },
    { text: ' and ', hit: false },
    { text: 'armstrong', hit: true },
    { text: '…', hit: false },
  ])
  expect(highlightParts('plain', '')).toEqual([{ text: 'plain', hit: false }])
})

it('counts sessions in words', () => {
  expect(sessionCountLabel(1)).toBe('1 session')
  expect(sessionCountLabel(3)).toBe('3 sessions')
})

it('counts messages in words', () => {
  expect(messageCountLabel(0)).toBe('No messages yet')
  expect(messageCountLabel(1)).toBe('1 message')
  expect(messageCountLabel(12)).toBe('12 messages')
})

describe('group chats in Sessions', () => {
  const g = (id: string, daysAgo: number | null, over: Partial<GroupListItem> = {}): GroupListItem => ({
    id,
    name: `Team ${id}`,
    members: [{ id: 'm1', key: 'instance:a', name: 'Helper' } as GroupListItem['members'][number]],
    frontDoor: 'Helper',
    lastMessage: daysAgo === null ? null : { text: 'Shipping list done', speaker: 'Helper', at: at(daysAgo, 12), answered: true },
    running: false,
    ...over,
  })
  const list = [s({ id: '1', lastAt: at(0, 9) }), s({ id: '2', lastAt: at(1), key: 'instance:b' })]
  const groups = [g('a', 0), g('b', null)]

  it('lists a talked-in group once, by its last message, and leaves out empty groups', () => {
    const rows = sessionRows(list, { botKey: null, query: '', now, groups })
    expect(rows.map((r) => (r.kind === 'section' ? r.label : r.kind === 'group' ? `g:${r.group.id}` : r.session.id))).toEqual(['Today', 'g:a', '1', 'Yesterday', '2'])
  })
  it('the Groups chip shows only groups, a bot chip only that bot', () => {
    expect(sessionRows(list, { botKey: GROUPS_CHIP, query: '', now, groups }).filter((r) => r.kind !== 'section').map((r) => r.id)).toEqual(['group:a'])
    expect(sessionRows(list, { botKey: 'instance:b', query: '', now, groups }).filter((r) => r.kind === 'group')).toEqual([])
  })
  it('search finds a group by name, member or last line', () => {
    for (const q of ['team a', 'helper', 'shipping']) expect(sessionRows([], { botKey: null, query: q, now, groups }).some((r) => r.kind === 'group')).toBe(true)
    expect(sessionRows([], { botKey: null, query: 'nothing here', now, groups })).toEqual([])
    expect(talkedGroups(groups).map((x) => x.id)).toEqual(['a'])
  })
})
