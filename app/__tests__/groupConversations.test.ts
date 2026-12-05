import { conversationMeta, conversationRange, conversationTitle } from '../src/groupConversations'

const now = new Date(2026, 10, 19, 12, 0)
const at = (d: number, h: number, m: number) => new Date(2026, 10, d, h, m).toISOString()

describe('group conversation labels', () => {
  it('shows one day once and two days in full', () => {
    expect(conversationRange({ from: at(19, 9, 5), to: at(19, 9, 40) }, now)).toBe('Today 09:05–09:40')
    expect(conversationRange({ from: at(18, 20, 10), to: at(19, 9, 2) }, now)).toBe('Yesterday 20:10 – Today 09:02')
  })
  it('has no range for a conversation with nothing in it yet', () => {
    expect(conversationRange({ from: null, to: null }, now)).toBe('')
  })
  it('calls the current one by name and counts messages', () => {
    const c = { id: 'a', current: true, count: 1, from: null, to: null, preview: null }
    expect(conversationTitle(c, now)).toBe('This conversation')
    expect(conversationMeta(c)).toBe('1 message')
    expect(conversationMeta({ ...c, count: 12 })).toBe('12 messages')
  })
})
