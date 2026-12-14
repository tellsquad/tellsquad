// The daily reports posted as HTML files each get their own icon and colour, so a chat that
// receives several of them can be told apart at a glance. Found from the file name with its date
// removed ("daily-report-2026-12-12.html" -> "daily-report"); the match is exact, so
// "other-bot-daily-report-..." or any other bot's file keeps the plain document icon.
export type ReportIcon = { icon: 'newspaper' | 'speedometer' | 'eye' | 'navigate' | 'cash'; color: string; mirror?: boolean }

// A Map, not an object literal: a file named "constructor-2026-01-01.html" must not find Object.prototype.
const REPORT_ICONS = new Map<string, ReportIcon>(Object.entries({
  'daily-report': { icon: 'newspaper', color: '#4f46e5' },
  'openrouter-usage': { icon: 'speedometer', color: '#7c3aed' },
  'landing-page-engagement': { icon: 'eye', color: '#0891b2' },
} satisfies Record<string, ReportIcon>))

export function reportIcon(name: string | null | undefined): ReportIcon | null {
  const m = /^(.+?)-\d{4}-\d{2}-\d{2}\.html?$/i.exec((name ?? '').trim())
  return (m && REPORT_ICONS.get(m[1].toLowerCase())) || null
}
