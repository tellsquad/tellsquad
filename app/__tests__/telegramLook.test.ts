import { endsInText, labelParts } from '../src/markdownParse'
import { groupEdges } from '../src/chatGroups'

describe('labelParts (dim "Label:" in alerts)', () => {
  const labels = (s: string, atStart = true) => labelParts(s, atStart).filter((p) => p.label).map((p) => p.s)

  it('finds a label at the start of each line', () => {
    expect(labels('Visitors: 29 (page views 34)\nSources: direct 27, bing 2')).toEqual(['Visitors:', 'Sources:'])
  })

  it('keeps the whole text when joined back', () => {
    const s = 'Visitors: 29\nnote without label\nSources: direct'
    expect(labelParts(s, true).map((p) => p.s).join('')).toBe(s)
  })

  it('leaves times, links and colons without a space alone', () => {
    expect(labels('At 11:30 the job ran')).toEqual([])
    expect(labels('https://example.com/x')).toEqual([])
    expect(labels('ratio 3:1 today')).toEqual([])
  })

  it('reads a full-width colon', () => {
    expect(labels('来源： 直接 27')).toEqual(['来源：'])
  })

  it('does not dim mid-line text that only follows bold or a link', () => {
    expect(labels('Total: 5', false)).toEqual([])
    expect(labels('x\nTotal: 5', false)).toEqual(['Total:'])
  })

  it('ignores a long sentence that happens to end in a colon', () => {
    expect(labels('This is a much longer sentence that the bot wrote to explain: things')).toEqual([])
  })
})

describe('endsInText (where the time goes)', () => {
  it('is true for text, headings and lists', () => {
    expect(endsInText('hello')).toBe(true)
    expect(endsInText('# Title')).toBe(true)
    expect(endsInText('- a\n- b')).toBe(true)
  })

  it('is false when a table, code block or rule ends the reply', () => {
    expect(endsInText('| a | b |\n|---|---|\n| 1 | 2 |')).toBe(false)
    expect(endsInText('```\ncode\n```')).toBe(false)
    expect(endsInText('text\n\n---')).toBe(false)
  })
})

describe('groupEdges (Telegram runs)', () => {
  const m = (mine: boolean, at: string) => ({ mine, createdAt: at })
  const side = (x: { mine: boolean }) => x.mine

  it('joins close messages from one side', () => {
    const a = m(false, '2026-11-17T10:00:00Z')
    const b = m(false, '2026-11-17T10:01:00Z')
    const c = m(false, '2026-11-17T10:02:00Z')
    expect(groupEdges(a, b, c, side)).toEqual({ first: false, last: false })
    expect(groupEdges(undefined, a, b, side)).toEqual({ first: true, last: false })
    expect(groupEdges(b, c, undefined, side)).toEqual({ first: false, last: true })
  })

  it('breaks on the other side speaking', () => {
    const a = m(false, '2026-11-17T10:00:00Z')
    const b = m(true, '2026-11-17T10:00:30Z')
    expect(groupEdges(a, b, undefined, side)).toEqual({ first: true, last: true })
  })

  it('breaks on a long gap', () => {
    const a = m(false, '2026-11-17T10:00:00Z')
    const b = m(false, '2026-11-17T10:30:00Z')
    expect(groupEdges(a, b, undefined, side).first).toBe(true)
  })
})
