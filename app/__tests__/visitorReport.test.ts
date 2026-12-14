import { visitorReport } from '../src/visitorReport'

const title = 'Example shop hourly visitors'
const period = '2026-01-15 23:00–00:00 UTC · 3 visitors'
const breakdown = '3 new · 0 returning'
it('keeps the report period, metrics and full source descriptions', () => {
  const sources = 'newsletter (2) · search (1)'
  expect(visitorReport(title, [period, breakdown, 'Top sources: ' + sources].join('\n'))).toEqual({
    date: '2026-01-15', hours: '23:00–00:00 UTC', total: '3', unit: 'visitors', breakdown, sourcesLabel: 'Top sources', sources,
  })
  expect(visitorReport(title, '2026-01-15 12:00–13:00 UTC · 1 visitor\n1 new · 0 returning')?.unit).toBe('visitor')
})
it('leaves unfamiliar and extended reports intact', () => {
  expect(visitorReport(title, period)).toBeNull()
  expect(visitorReport('Campaign recap', period + '\n' + breakdown)).toBeNull()
  for (const source of ['See notes', '[Search](https://example.org) (2)', 'https://example.org (2)', '**Referral** (2)']) {
    expect(visitorReport(title, [period, breakdown, 'Top sources: ' + source].join('\n'))).toBeNull()
  }
  expect(visitorReport(title, [period, breakdown, 'Custom note'].join('\n'))).toBeNull()
  expect(visitorReport(title, [period, breakdown, 'Top sources: direct (3)', 'See notes'].join('\n'))).toBeNull()
})

it('reads an optional sign-up count after the breakdown', () => {
  const report = visitorReport(title, [period, '3 new · 0 returning · 1 signed up', 'Top sources: search (3)'].join('\n'))
  expect(report).toMatchObject({ breakdown: '3 new · 0 returning', signedUp: '1 signed up', total: '3' })
  expect(visitorReport(title, [period, '3 new · 0 returning · 0 signed up'].join('\n'))).toMatchObject({ breakdown: '3 new · 0 returning', signedUp: undefined })
  expect(visitorReport(title, [period, breakdown].join('\n'))?.signedUp).toBeUndefined()
  for (const line of ['3 new · 0 returning · signed up', '3 new · 0 returning · 1 signed up today', '3 new · 0 returning ·  1 signed up']) {
    expect(visitorReport(title, [period, line].join('\n'))).toBeNull()
  }
})
