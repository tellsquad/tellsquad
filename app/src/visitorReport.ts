import { parseInline } from './markdownParse'

// Recognize the complete hourly visitor summary. A changed format or any extra prose stays in Markdown.
export function visitorReport(title: string, body: string) {
  if (!/\bhourly visitors$/i.test(title.trim())) return null
  const lines = body.trim().split(/\r?\n/)
  if (lines.length < 2 || lines.length > 3) return null
  const period = /^(\d{4}-\d{2}-\d{2}) ((?:[01]\d|2[0-3]):[0-5]\d[–-](?:[01]\d|2[0-3]):[0-5]\d UTC) · (\d+) (visitors?)$/.exec(lines[0])
  if (!period || !/^\d+ new · \d+ returning$/.test(lines[1])) return null
  const sources = lines[2] ? /^(Top sources): (.+)$/.exec(lines[2]) : null
  if (lines[2] && !sources) return null
  if (sources) {
    if (!sources[2].split(' · ').every(entry => /^.+ \(\d+\)$/.test(entry))) return null
    const inline = parseInline(sources[2])
    if (inline.length !== 1 || inline[0].t !== 'text' || inline[0].s !== sources[2]) return null
  }
  return { date: period[1], hours: period[2], total: period[3], unit: period[4],
    breakdown: lines[1], sourcesLabel: sources?.[1], sources: sources?.[2] }
}
