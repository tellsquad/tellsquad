import { stamper } from '../src/hooks'

describe('stamper', () => {
  it('returns the same object for the same answer, and a new one for a new answer', () => {
    const stamp = stamper<{ bots: string[] }>()
    const a = { bots: ['x'] }
    const first = stamp(a)
    expect(first.bots).toBe(a.bots)
    expect(typeof first.at).toBe('number')
    // An unchanged poll hands back the identical object: nothing to draw or save.
    expect(stamp(a)).toBe(first)
    expect(stamp({ bots: ['x'] })).not.toBe(first)
  })
})
