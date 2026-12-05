import { desktopNotices, type DesktopSeen } from '../src/desktopNotify'

const now = new Date('2026-11-14T10:00:00Z')
const bot = (over: Record<string, unknown> = {}) => ({
  key: 'instance:a',
  name: 'Helper',
  replying: false,
  mutedUntil: null as string | null,
  pushRule: 'always' as const,
  lastMessage: { text: 'Done', at: '2026-11-14T09:59:00Z', mine: false } as { text: string; at: string; mine?: boolean } | null,
  ...over,
})
const group = (over: Record<string, unknown> = {}) => ({
  id: 'g1',
  name: 'Team',
  running: false,
  lastMessage: { text: 'Here is the plan', speaker: 'Planner', at: '2026-11-14T09:59:00Z', answered: true } as
    | { text: string; speaker: string; at: string; answered?: boolean }
    | null,
  ...over,
})
const look = (seen: DesktopSeen | null, bots: ReturnType<typeof bot>[], groups: ReturnType<typeof group>[] = []) =>
  desktopNotices(seen, bots, groups, now)

const msg = (at: string, text = 'Done', mine = false) => ({ text, at, mine })

describe('desktopNotices', () => {
  it('announces nothing on the first look, whatever is there', () => {
    const r = look(null, [bot()], [group()])
    expect(r.notices).toEqual([])
    expect(r.seen.chatAt.get('instance:a')).toBe('2026-11-14T09:59:00Z')
    expect(r.seen.groupAt.get('g1')).toBe('2026-11-14T09:59:00Z')
  })

  it('announces a finished reply or alert that is new since the last look', () => {
    const first = look(null, [bot()])
    const r = look(first.seen, [bot({ lastMessage: msg('t2', 'New answer') })])
    expect(r.notices).toEqual([{ tag: 'chat:instance:a', title: 'Helper', body: 'New answer', data: { type: 'chat', key: 'instance:a' } }])
    // The same message on the next look is not announced again.
    expect(look(r.seen, [bot({ lastMessage: msg('t2', 'New answer') })]).notices).toEqual([])
  })

  it('does not announce the person\'s own message', () => {
    const first = look(null, [bot()])
    expect(look(first.seen, [bot({ lastMessage: msg('t2', 'my question', true) })]).notices).toEqual([])
  })

  it('waits for a reply still being written, then announces it once', () => {
    const first = look(null, [bot()])
    const asked = look(first.seen, [bot({ replying: true, lastMessage: msg('t2', 'my question', true) })])
    expect(asked.notices).toEqual([])
    const writing = look(asked.seen, [bot({ replying: true, lastMessage: msg('t3', 'Partial') })])
    expect(writing.notices).toEqual([])
    const done = look(writing.seen, [bot({ lastMessage: msg('t3', 'Full answer') })])
    expect(done.notices).toHaveLength(1)
    expect(done.notices[0].body).toBe('Full answer')
    expect(look(done.seen, [bot({ lastMessage: msg('t3', 'Full answer') })]).notices).toEqual([])
  })

  it('announces a chat that is new since the last look, and not one that was writing at launch', () => {
    const first = look(null, [bot({ key: 'instance:b', replying: true })])
    expect(look(first.seen, [bot({ key: 'instance:b' })]).notices).toEqual([])
    expect(look(first.seen, [bot({ key: 'instance:b' }), bot({ key: 'instance:c' })]).notices.map((n) => n.tag)).toEqual(['chat:instance:c'])
  })

  it('stays quiet for a muted chat and for push rules other than always, without announcing later', () => {
    const first = look(null, [bot()])
    const muted = look(first.seen, [bot({ lastMessage: msg('t2'), mutedUntil: '2026-11-14T11:00:00Z' })])
    expect(muted.notices).toEqual([])
    // Unmuted afterwards: the message it stayed quiet about is not brought up late.
    expect(look(muted.seen, [bot({ lastMessage: msg('t2') })]).notices).toEqual([])
    expect(look(first.seen, [bot({ lastMessage: msg('t2'), pushRule: 'never' })]).notices).toEqual([])
    expect(look(first.seen, [bot({ lastMessage: msg('t2'), pushRule: 'urgent_only' })]).notices).toEqual([])
    // A mute that has run out no longer silences.
    expect(look(first.seen, [bot({ lastMessage: msg('t2'), mutedUntil: '2026-11-14T09:00:00Z' })]).notices).toHaveLength(1)
  })

  it('shortens a long message', () => {
    const first = look(null, [bot()])
    const r = look(first.seen, [bot({ lastMessage: msg('t2', 'x'.repeat(500)) })])
    expect(r.notices[0].body).toHaveLength(180)
    expect(r.notices[0].body.endsWith('…')).toBe(true)
  })

  it('announces a group once its turn has finished with a new answer', () => {
    const first = look(null, [], [group()])
    const running = look(first.seen, [], [group({ running: true, lastMessage: { text: 'thinking', speaker: 'Planner', at: 't2', answered: false } })])
    expect(running.notices).toEqual([])
    const done = look(running.seen, [], [group({ lastMessage: { text: 'Final', speaker: 'Planner', at: 't3', answered: true } })])
    expect(done.notices).toEqual([{ tag: 'group:g1', title: 'Team', body: 'Planner: Final', data: { type: 'group', groupId: 'g1' } }])
    expect(look(done.seen, [], [group({ lastMessage: { text: 'Final', speaker: 'Planner', at: 't3', answered: true } })]).notices).toEqual([])
  })

  it("does not announce the person's own group message", () => {
    const first = look(null, [], [group()])
    const r = look(first.seen, [], [group({ lastMessage: { text: 'my question', speaker: 'You', at: 't2', answered: false } })])
    expect(r.notices).toEqual([])
  })
})
