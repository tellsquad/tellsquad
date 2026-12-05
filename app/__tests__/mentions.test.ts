import { splitMentions } from '../src/mentions'

const members = [
  { name: 'OpenClaw 40129', color: '#ea580c' },
  { name: 'Hermes 40218', color: '#7c3aed' },
]

describe('splitMentions', () => {
  it('turns a member handle into that member', () => {
    const parts = splitMentions('@OpenClaw40129 please check this', members)
    expect(parts).toEqual([{ mention: members[0], raw: '@OpenClaw40129' }, { text: ' please check this' }])
  })

  it('leaves unknown handles and email addresses as text', () => {
    expect(splitMentions('mail bob@Hermes40218.example or @Nobody', members)).toEqual([{ text: 'mail bob@Hermes40218.example or @Nobody' }])
  })

  it('finds several mentions in one message', () => {
    const parts = splitMentions('Ask @Hermes40218, then @OpenClaw40129.', members)
    expect(parts.filter((x) => 'mention' in x)).toHaveLength(2)
    expect(parts.map((x) => ('mention' in x ? `[${x.mention.name}]` : x.text)).join('')).toBe('Ask [Hermes 40218], then [OpenClaw 40129].')
  })

  it('returns the text unchanged with no members', () => {
    expect(splitMentions('@Hermes40218 hi', [])).toEqual([{ text: '@Hermes40218 hi' }])
  })
})
