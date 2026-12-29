import { splitMentions } from '../src/mentions'

const members = [
  { name: 'OpenClaw 20101', color: '#ea580c' },
  { name: 'Hermes 20102', color: '#7c3aed' },
]

describe('splitMentions', () => {
  it('turns a member handle into that member', () => {
    const parts = splitMentions('@OpenClaw20101 please check this', members)
    expect(parts).toEqual([{ mention: members[0], raw: '@OpenClaw20101' }, { text: ' please check this' }])
  })

  it('leaves unknown handles and email addresses as text', () => {
    expect(splitMentions('mail bob@Hermes20102.example or @Nobody', members)).toEqual([{ text: 'mail bob@Hermes20102.example or @Nobody' }])
  })

  it('finds several mentions in one message', () => {
    const parts = splitMentions('Ask @Hermes20102, then @OpenClaw20101.', members)
    expect(parts.filter((x) => 'mention' in x)).toHaveLength(2)
    expect(parts.map((x) => ('mention' in x ? `[${x.mention.name}]` : x.text)).join('')).toBe('Ask [Hermes 20102], then [OpenClaw 20101].')
  })

  it('returns the text unchanged with no members', () => {
    expect(splitMentions('@Hermes20102 hi', [])).toEqual([{ text: '@Hermes20102 hi' }])
  })
})
