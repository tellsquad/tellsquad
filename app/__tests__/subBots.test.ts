import { parentOf, subBotParents, subBotsOf, withSubBotsUnderParents } from '../src/subBots'
import type { InboxBot } from '../src/types'

const bot = (key: string, over: Partial<InboxBot>): InboxBot =>
  ({
    key, type: 'hermes', name: key, avatarLetter: 'X', color: '', status: 'running', chattable: true,
    sourceType: 'instance', sourceId: 'i1', subBot: null, pushRule: 'always', mutedUntil: null, lastMessage: null, unread: 0,
    ...over,
  }) as InboxBot

const bots = [
  bot('instance:i1', { name: 'zeta' }),
  bot('instance:i1:sales', { name: 'Sales', subBot: 'sales' }),
  bot('instance:i1:ops', { name: 'ops', subBot: 'ops' }),
  bot('instance:i2', { name: 'Alpha', type: 'openclaw', sourceId: 'i2' }),
  bot('instance:i2:bot', { name: 'Writer', type: 'openclaw', sourceId: 'i2', subBot: 'bot' }),
  bot('coding_workspace:w', { name: 'Code', type: 'coding_workspace', sourceType: 'coding_workspace', sourceId: 'w' }),
  bot('inbox_bot:b', { name: 'Grok', type: 'inbox_bot', sourceType: 'inbox_bot', sourceId: 'b' }),
]

describe('sub-bot helpers', () => {
  it('parents are main Hermes, OpenClaw and coding workspace bots, by name', () => {
    expect(subBotParents(bots).map((b) => b.name)).toEqual(['Alpha', 'Code', 'zeta'])
  })
  it('lists one bot’s sub-bots only', () => {
    expect(subBotsOf(bots, bots[0]).map((b) => b.name)).toEqual(['ops', 'Sales'])
    expect(subBotsOf(bots, bots[3]).map((b) => b.name)).toEqual(['Writer'])
  })
  it('finds a sub-bot’s parent', () => {
    expect(parentOf(bots, bots[4])?.name).toBe('Alpha')
    expect(parentOf(bots, bots[0])).toBeUndefined()
  })
  it('puts each bot’s sub-bots right under it', () => {
    const hermes = [bots[1], bots[0], bots[2], bot('instance:i9:x', { name: 'Lost', subBot: 'x', sourceId: 'i9' }), bot('instance:i3', { name: 'B', sourceId: 'i3' })]
    expect(withSubBotsUnderParents(hermes).map((b) => b.name)).toEqual(['zeta', 'ops', 'Sales', 'B', 'Lost'])
  })
})
