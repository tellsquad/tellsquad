import { addInFlight, inFlight, removeInFlight } from '../src/inFlight'

describe('inFlight', () => {
  it('keeps a send for a chat until it settles, shared by every screen of that chat', () => {
    addInFlight('group:g1', 'local-1', { content: 'hi' })
    // A screen opened again later reads the same entry.
    expect([...inFlight<{ content: string }>('group:g1').values()]).toEqual([{ content: 'hi' }])
    expect(inFlight('group:g2').size).toBe(0)
    removeInFlight('group:g1', 'local-1')
    expect(inFlight('group:g1').size).toBe(0)
  })
})

describe('landed sends', () => {
  it('stay listed until a load shows the server copy, or for a minute at most', () => {
    const { markLanded, pruneLanded } = require('../src/inFlight')
    addInFlight('chat:b', 'a', { content: 'one' })
    addInFlight('chat:b', 'b', { content: 'two' })
    markLanded('chat:b', 'a')
    markLanded('chat:b', 'b')
    expect(inFlight<{ landed?: boolean }>('chat:b').get('a')?.landed).toBe(true)
    // Only "one" is on the server yet: "two" keeps showing.
    pruneLanded('chat:b', (o: { content: string }) => o.content === 'one')
    expect([...inFlight('chat:b').keys()]).toEqual(['b'])
    pruneLanded('chat:b', () => false, Date.now() + 61_000)
    expect(inFlight('chat:b').size).toBe(0)
  })

  it('never prunes a send that is still on its way', () => {
    const { pruneLanded } = require('../src/inFlight')
    addInFlight('chat:c', 'x', { content: 'hi' })
    pruneLanded('chat:c', () => true, Date.now() + 120_000)
    expect(inFlight('chat:c').size).toBe(1)
    removeInFlight('chat:c', 'x')
  })
})
