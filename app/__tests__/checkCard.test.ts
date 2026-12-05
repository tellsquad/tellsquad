import { checkStatusParts, checkTitle } from '../src/CheckCard'

const people = (a: boolean, b: boolean) => [
  { userId: 'u2', name: 'Ann', me: false, acked: b },
  { userId: 'u1', name: 'Me', me: true, acked: a },
]

describe('check card text', () => {
  it('names both people for a two-person reminder, everyone for more', () => {
    expect(checkTitle({ kind: 'reminder', people: people(false, false) })).toBe('Reminder for you both')
    expect(checkTitle({ kind: 'reminder', people: [...people(false, false), { userId: 'u3', name: 'Bo', me: false, acked: false }] })).toBe('Reminder for everyone')
    expect(checkTitle({ kind: 'todo', people: people(false, false) })).toBe('To-do · everyone ticks')
  })
  it('puts me first and says who is still to confirm', () => {
    expect(checkStatusParts({ people: people(true, false), done: false })).toEqual([
      { text: '✓ You confirmed', ok: true },
      { text: 'Ann waiting', ok: false },
    ])
    expect(checkStatusParts({ people: people(false, true), done: false }).map((x) => x.text)).toEqual(['You have not confirmed', '✓ Ann confirmed'])
  })
  it('collapses to one line once done', () => {
    expect(checkStatusParts({ people: people(true, true), done: true })).toEqual([{ text: '✓ Everyone confirmed', ok: true }])
    expect(checkStatusParts({ people: [{ userId: 'u1', name: 'Me', me: true, acked: true }], done: true })).toEqual([{ text: '✓ Done', ok: true }])
  })
})
