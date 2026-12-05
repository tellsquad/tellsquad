import { checkStatusParts, checkTitle } from '../src/CheckCard'
import { dueText, isLate, openByPerson, pinnedTasks } from '../src/tasks'
import type { GroupCheck } from '../src/types'

const now = new Date(2026, 10, 19, 12, 0)
const at = (d: number, h: number) => new Date(2026, 10, d, h, 0).toISOString()
const base = (o: Partial<GroupCheck>): GroupCheck => ({
  id: Math.random().toString(36).slice(2), code: 'a', kind: 'todo', text: 'x', messageId: null, by: 'Sam', createdAt: at(19, 9),
  done: false, doneAt: null, people: [], mine: false, canRemove: true, ...o,
})
const ana = { userId: 'u2', name: 'Ana', me: false }
const me = { userId: 'u1', name: 'Sam', me: true }

describe('tasks', () => {
  it('title and status name the one person', () => {
    expect(checkTitle(base({ assignee: ana }))).toBe('Task · for Ana')
    expect(checkTitle(base({ assignee: me }))).toBe('Task · for you')
    expect(checkStatusParts(base({ assignee: ana }))).toEqual([{ text: "Ana hasn't done it yet", ok: false }])
    expect(checkStatusParts(base({ assignee: me, done: true }))).toEqual([{ text: '✓ You did it', ok: true }])
  })
  it('says when it is due, and when it is late', () => {
    expect(dueText(at(20, 8), now)).toBe('Due tomorrow, 08:00')
    expect(isLate(base({ dueAt: at(19, 8) }), now)).toBe(true)
    expect(isLate(base({ dueAt: at(19, 8), done: true }), now)).toBe(false)
  })
  it('groups open ones by person, mine first, everyone last, soonest first', () => {
    const list = [
      base({ text: 'shared' }),
      base({ text: 'ana later', assignee: ana, dueAt: at(21, 9) }),
      base({ text: 'ana soon', assignee: ana, dueAt: at(20, 8) }),
      base({ text: 'mine', assignee: me }),
      base({ text: 'done', assignee: me, done: true }),
    ]
    expect(openByPerson(list).map((g) => [g.title, g.items.map((c) => c.text)])).toEqual([
      ['For you · 1', ['mine']],
      ['For Ana · 2', ['ana soon', 'ana later']],
      ['Everyone ticks · 1', ['shared']],
    ])
    expect(pinnedTasks(list).map((c) => c.text)).toEqual(['ana soon', 'ana later', 'mine'])
  })
})
