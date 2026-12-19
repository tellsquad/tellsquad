import { commandComplete, commandHint, commandMatches, commandPick, commandSections, commandTap, moveHighlight } from '../src/commands'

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

const codex = [
  { name: 'status', description: 'Model and usage', group: 'Getting started' },
  { name: 'sessions', description: 'List sessions', group: 'Other Codex sessions' },
  { name: 'peek', args: '<number|name> [more]', description: 'One session', group: 'Other Codex sessions' },
  { name: 'new', description: 'Start fresh', group: 'Getting started' },
  { name: 'debug-config', description: 'Settings' },
  { name: 'ask2', args: '<question>', description: 'Ask' },
]

describe('commandMatches with published names', () => {
  it('filters names with digits and dashes', () => {
    expect(commandMatches('/debug-', codex).map((c) => c.name)).toEqual(['debug-config'])
    expect(commandMatches('/ask2', codex).map((c) => c.name)).toEqual(['ask2'])
  })
})

describe('commandSections', () => {
  it('groups in first-appearance order, keeping the bot order inside a group', () => {
    expect(commandSections(codex).map((s) => [s.group, s.commands.map((c) => c.name)])).toEqual([
      ['Getting started', ['status', 'new']],
      ['Other Codex sessions', ['sessions', 'peek']],
      [null, ['debug-config', 'ask2']],
    ])
  })
  it('is one untitled section for a list without groups', () => {
    expect(commandSections(list).map((s) => s.group)).toEqual([null])
    expect(commandSections([])).toEqual([])
  })
})

describe('commandPick', () => {
  it('sends a plain command and keeps a draft for later', () => {
    expect(commandPick(codex[0], '', codex)).toEqual({ send: '/status', keep: '' })
    expect(commandPick(codex[0], '  half a message ', codex)).toEqual({ send: '/status', keep: '  half a message ' })
  })
  it('fills a command that needs more, the draft becoming its argument', () => {
    expect(commandPick(codex[2], '', codex)).toEqual({ fill: '/peek ' })
    expect(commandPick(codex[5], 'what is it stuck on', codex)).toEqual({ fill: '/ask2 what is it stuck on' })
  })
  it('replaces only a bare command being typed', () => {
    expect(commandPick(codex[0], '/sta', codex)).toEqual({ send: '/status', keep: '' })
    expect(commandPick(codex[2], '/pe', codex)).toEqual({ fill: '/peek ' })
  })
  it('never loses a typed command line or a path', () => {
    const line = '/ask2 explain this deployment failure'
    expect(commandPick(codex[0], line, codex)).toEqual({ send: '/status', keep: line })
    expect(commandPick(codex[2], line, codex)).toEqual({ fill: '/peek explain this deployment failure' })
    expect(commandPick(codex[0], '/Users/me/app is broken', codex)).toEqual({ send: '/status', keep: '/Users/me/app is broken' })
    expect(commandPick(codex[5], '/Users/me/app is broken', codex)).toEqual({ fill: '/ask2 /Users/me/app is broken' })
    expect(commandPick(codex[0], '/ask2 one\ntwo', codex)).toEqual({ send: '/status', keep: '/ask2 one\ntwo' })
  })
  it('keeps a slash word the menu does not have, whole', () => {
    expect(commandPick(codex[0], '/tmp', codex)).toEqual({ send: '/status', keep: '/tmp' })
    expect(commandPick(codex[5], '/tmp is full', codex)).toEqual({ fill: '/ask2 /tmp is full' })
    expect(commandComplete(codex[5], '/tmp is full', codex)).toEqual('/ask2 /tmp is full')
    expect(commandPick(codex[0], '/zzz', codex)).toEqual({ send: '/status', keep: '/zzz' })
  })
})

describe('commandComplete (Tab)', () => {
  it('writes the command without sending it', () => {
    expect(commandComplete(codex[0], '/', codex)).toBe('/status')
    expect(commandComplete(codex[0], '/st', codex)).toBe('/status')
    expect(commandComplete(codex[2], '/p', codex)).toBe('/peek ')
  })
  it('keeps the draft after the command', () => {
    expect(commandComplete(codex[2], 'why so slow', codex)).toBe('/peek why so slow')
    expect(commandComplete(codex[0], '/ask2 why', codex)).toBe('/status why')
  })
})

describe('commandHint', () => {
  it('shows what a command takes while its arguments are typed', () => {
    expect(commandHint('/peek ', codex)?.name).toBe('peek')
    expect(commandHint('/PEEK 2', codex)?.name).toBe('peek')
  })
  it('stays away otherwise', () => {
    expect(commandHint('/peek', codex)).toBeNull()
    expect(commandHint('/status now', codex)).toBeNull()
    expect(commandHint('/peek 2\nmore', codex)).toBeNull()
    expect(commandHint('peek 2', codex)).toBeNull()
    expect(commandHint('/peek 2', undefined)).toBeNull()
  })
})

describe('moveHighlight', () => {
  it('starts at the top or bottom and wraps', () => {
    expect(moveHighlight(null, 3, 1)).toBe(0)
    expect(moveHighlight(null, 3, -1)).toBe(2)
    expect(moveHighlight(2, 3, 1)).toBe(0)
    expect(moveHighlight(0, 3, -1)).toBe(2)
    expect(moveHighlight(5, 3, 1)).toBe(0)
    expect(moveHighlight(0, 0, 1)).toBeNull()
  })
})
