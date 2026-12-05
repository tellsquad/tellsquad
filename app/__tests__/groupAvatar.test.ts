import { GROUP_COLORS, groupColor, groupLetter } from '../src/groupAvatar'

describe('group avatar', () => {
  it('keeps a colour per group id', () => {
    expect(groupColor('abc')).toBe(groupColor('abc'))
    expect(GROUP_COLORS).toContain(groupColor('3f2c1d9e-0000-4000-8000-000000000000'))
  })
  it('takes the first letter or digit of the name', () => {
    expect(groupLetter('research group')).toBe('R')
    expect(groupLetter('  研究组')).toBe('研')
    expect(groupLetter('🚀 launch crew')).toBe('L')
    expect(groupLetter('2026 plans')).toBe('2')
    expect(groupLetter('🚀')).toBe('#')
  })
})
