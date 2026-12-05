import { fileBots, fileKindOf, fileRows, filterFiles, kindCounts } from '../src/chatFiles'
import type { ChatFile } from '../src/types'

const file = (o: Partial<ChatFile>): ChatFile => ({
  id: 'm:0',
  key: 'instance:a',
  sessionId: 's1',
  sessionTitle: '预算整理',
  sessionCurrent: true,
  botName: '小助手',
  avatarLetter: '小',
  color: '#8b5cf6',
  framework: 'hermes',
  name: 'budget.xlsx',
  value: '/opt/data/budget.xlsx',
  source: 'bot',
  messageId: 'm',
  at: '2026-11-17T10:00:00.000Z',
  ...o,
})

const files = [
  file({ id: '1', name: '11月销售报表.xlsx' }),
  file({ id: '2', name: 'poster.PNG', sessionTitle: '海报设计', at: '2026-11-17T08:00:00.000Z' }),
  file({ id: '3', name: 'report.pdf', key: 'instance:b', botName: 'Writer', sessionTitle: null, at: '2026-11-15T08:00:00.000Z' }),
  file({ id: '4', name: 'archive.zip', at: '2026-11-15T07:00:00.000Z' }),
]

describe('chatFiles', () => {
  it('sorts files into types by extension, any case', () => {
    expect(['a.xlsx', 'b.CSV', 'c.png', 'd.pdf', 'e.md', 'f.zip', 'noext'].map(fileKindOf)).toEqual(['sheet', 'sheet', 'image', 'doc', 'doc', 'other', 'other'])
  })

  it('filters by bot, type and words in the name, session or bot', () => {
    expect(filterFiles(files, { bot: null, kind: null, query: '' }).map((f) => f.id)).toEqual(['1', '2', '3', '4'])
    expect(filterFiles(files, { bot: 'instance:b', kind: null, query: '' }).map((f) => f.id)).toEqual(['3'])
    expect(filterFiles(files, { bot: null, kind: 'image', query: '' }).map((f) => f.id)).toEqual(['2'])
    expect(filterFiles(files, { bot: null, kind: null, query: '海报' }).map((f) => f.id)).toEqual(['2'])
    expect(filterFiles(files, { bot: null, kind: null, query: 'writer' }).map((f) => f.id)).toEqual(['3'])
  })

  it('counts each type for the bot and words chosen', () => {
    expect(kindCounts(files, { bot: null, query: '' })).toEqual({ all: 4, image: 1, doc: 1, sheet: 1, other: 1 })
    expect(kindCounts(files, { bot: 'instance:a', query: '' })).toEqual({ all: 3, image: 1, doc: 0, sheet: 1, other: 1 })
  })

  it('lists the bots that have files, by name', () => {
    expect(fileBots(files)).toEqual([{ key: 'instance:b', name: 'Writer' }, { key: 'instance:a', name: '小助手' }])
  })

  it('puts a day heading before each day', () => {
    const rows = fileRows(files, new Date('2026-11-17T12:00:00.000Z'))
    expect(rows.map((r) => r.kind)).toEqual(['section', 'file', 'file', 'section', 'file', 'file'])
  })
})
