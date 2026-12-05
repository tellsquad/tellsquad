import { deliverLateSend, onLateSend } from '../src/lateSends'

describe('late sends', () => {
  it('goes to an open screen for the same chat, and nowhere once it closes', () => {
    const got: unknown[] = []
    const off = onLateSend<string>('instance:a', (l) => got.push(l))
    expect(deliverLateSend('instance:b', { kind: 'failed', item: 'x' })).toBe(false)
    expect(deliverLateSend('instance:a', { kind: 'queued', item: 'y' })).toBe(true)
    expect(got).toEqual([{ kind: 'queued', item: 'y' }])
    off()
    expect(deliverLateSend('instance:a', { kind: 'failed', item: 'z' })).toBe(false)
  })
})
