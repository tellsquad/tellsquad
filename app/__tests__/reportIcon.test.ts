import { reportIcon } from '../src/reportIcon'

it('gives each daily report its own icon, whatever the date', () => {
  expect(reportIcon('daily-report-2026-12-11.html')?.icon).toBe('newspaper')
  expect(reportIcon('openrouter-usage-2026-12-11.html')?.icon).toBe('speedometer')
  expect(reportIcon('landing-page-engagement-2027-01-02.html')?.icon).toBe('eye')
})

it('keeps the plain icon for any other file', () => {
  expect(reportIcon('other-bot-daily-report-2026-12-11.html')).toBeNull()
  expect(reportIcon('daily-report.html')).toBeNull()
  expect(reportIcon('daily-report-2026-12-11.pdf')).toBeNull()
  expect(reportIcon('report-icons-mockups.html')).toBeNull()
  expect(reportIcon('constructor-2026-12-11.html')).toBeNull()
  expect(reportIcon('__proto__-2026-12-11.html')).toBeNull()
  expect(reportIcon('toString-2026-12-11.html')).toBeNull()
  expect(reportIcon(null)).toBeNull()
  expect(reportIcon('')).toBeNull()
})
