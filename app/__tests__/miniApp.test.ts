import { applyMiniAppAction, findMiniAppFence, parseMiniAppSpec, statusLine } from '../shared/miniApp'
import { miniAppLine } from '../src/miniApp/MiniAppList'
import type { MiniAppSummary } from '../src/types'

// The shared core runs on the phone's engine too (Hermes has no structuredClone on older runtimes).
describe('mini-app core on the phone', () => {
  const spec = parseMiniAppSpec({
    title: 'Gym',
    icon: '🏋️',
    status: { label: 'This week', count: { log: 'log', period: 'week' } },
    blocks: [{ type: 'buttons', buttons: [{ id: 'go', label: 'Workout', emoji: '💪' }] }],
  })

  it('logs a tap and counts it in the live line', () => {
    if (!spec.ok) throw new Error(spec.error)
    const r = applyMiniAppAction(spec.value, { type: 'tap', block: 'b1', button: 'go' }, new Date(), () => 'x1')
    expect(r.ok).toBe(true)
    if (r.ok) expect(statusLine(r.value, new Date())).toBe('This week: 1')
    // The original is untouched (the screen keeps it to put back if saving fails).
    expect(statusLine(spec.value, new Date())).toBe('This week: 0')
  })

  it('spots a fence still being streamed', () => {
    expect(findMiniAppFence('ok\n```tellsquad-miniapp\n{')).toEqual({ partial: true, start: 3 })
  })
})

describe('miniAppLine', () => {
  const base: MiniAppSummary = { id: '1', chatKey: 'instance:x', title: 'Gym', icon: '🏋️', state: 'ready', statusText: 'This week: 3', hidden: false, sort: 0, pending: null, error: null, updatedAt: '' }
  it('shows the live line, or what the bot is doing', () => {
    expect(miniAppLine(base)).toBe('This week: 3')
    expect(miniAppLine({ ...base, state: 'building', pending: { kind: 'build', note: 'x', since: '' } })).toBe('Building…')
    expect(miniAppLine({ ...base, pending: { kind: 'change', note: 'x', since: '' } })).toBe('Changing…')
    expect(miniAppLine({ ...base, state: 'failed' })).toBe('Didn’t build')
  })
})
