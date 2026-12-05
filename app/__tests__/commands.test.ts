import { commandMatches, commandTap } from '../src/commands'

const list = [
  { name: 'new', description: 'Start a new conversation' },
  { name: 'model', args: '<id>', description: 'Switch model' },
  { name: 'compact', args: '[instructions]', description: 'Summarise' },
  { name: 'context', description: 'Context' },
]

describe('commandMatches', () => {
  it('lists every command for a bare slash', () => {
    expect(commandMatches('/', list).map((c) => c.name)).toEqual(['new', 'model', 'compact', 'context'])
  })
  it('narrows by what is typed', () => {
    expect(commandMatches('/co', list).map((c) => c.name)).toEqual(['compact', 'context'])
    expect(commandMatches('/NE', list).map((c) => c.name)).toEqual(['new'])
  })
  it('stops once there is a space or other text', () => {
    expect(commandMatches('/model gpt', list)).toEqual([])
    expect(commandMatches('hello /new', list)).toEqual([])
    expect(commandMatches('', list)).toEqual([])
    expect(commandMatches('/', undefined)).toEqual([])
  })
})

describe('commandTap', () => {
  it('sends a command that needs nothing, fills one that needs an argument', () => {
    expect(commandTap(list[0])).toEqual({ send: '/new' })
    expect(commandTap(list[1])).toEqual({ fill: '/model ' })
    expect(commandTap(list[2])).toEqual({ send: '/compact' })
  })
})
