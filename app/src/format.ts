import { formatDate, t } from './i18n'
import { formatClock } from './preferences'
import { calendarDaysBetween, wallClock } from './timeZone'

export { deviceTimeZone } from './timeZone'
/** Clock time today, "Nov 28" for other days so older items always show a clear date. */
export function shortTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  // Days and clock times in the account's zone, not the device's (see timeZone.ts).
  if (calendarDaysBetween(d, now) === 0) {
    const w = wallClock(d)
    return formatClock(w.hours, w.minutes)
  }
  return formatDate(d, { day: 'numeric', month: 'short' })
}

/** Local clock time for a message bubble (respects 12h/24h preference). */
export function clockTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const w = wallClock(d)
  return formatClock(w.hours, w.minutes)
}

/** Local calendar day key, for grouping messages by day. */
export function dayKey(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const w = wallClock(d)
  return `${w.year}-${w.month}-${w.day}`
}

/** "Today", "Yesterday", a weekday within the week, else a date. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const days = calendarDaysBetween(d, now)
  if (days === 0) return t('common.today')
  if (days === 1) return t('common.yesterday')
  if (days > 1 && days < 7) return formatDate(d, { weekday: 'long' })
  return formatDate(d, { day: 'numeric', month: 'long', year: wallClock(d).year === wallClock(now).year ? undefined : 'numeric' })
}

/** A day ahead, for when something is due: "Today", "Tomorrow", a weekday within the week, else a date. */
export function dueDayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const ahead = -calendarDaysBetween(d, now)
  if (ahead <= 0) return dayLabel(iso, now)
  if (ahead === 1) return t('common.tomorrow')
  if (ahead < 7) return formatDate(d, { weekday: 'long' })
  return formatDate(d, { day: 'numeric', month: 'long', year: wallClock(d).year === wallClock(now).year ? undefined : 'numeric' })
}

/** "HH:MM", 00:00-23:59. */
export function isHhMm(s: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|heic)(\?|$)/i

export function isImageAttachment(url: string | null, name: string | null): boolean {
  return Boolean(url && (IMAGE_EXT.test(name ?? '') || IMAGE_EXT.test(url)))
}

/** Chat keys that open the 1:1 chat screen (coding workspaces live on the web). */
export function isChatKey(key: string): boolean {
  return key.startsWith('instance:') || key.startsWith('inbox_bot:')
}

/** The copy-paste example shown once after creating an external bot. */
/** The message that makes Grok Bot create the routine answering this bot's chat. */
export function grokRoutinePrompt(baseUrl: string, apiKey: string): string {
  return [
    'Create a routine named "Phone message" that runs when a webhook fires. Do not paste its webhook key in this chat. These are its instructions:',
    '',
    'The webhook input has "text" (my new message), "messageId", and "history" (earlier messages, oldest first). You cannot see earlier runs, so use "history" for context. Answer "text" the way you normally would.',
    '',
    'Then send the answer to my phone by running this command, with the real messageId and the answer JSON-escaped:',
    `curl -sS -X POST ${baseUrl}/api/v1/reply -H 'Authorization: Bearer ${apiKey}' -H 'Content-Type: application/json' -d '{"replyTo":"<messageId>","text":"<answer>"}'`,
    '',
    'If that command fails, write the exact error in the run output.',
  ].join('\n')
}

export function curlExample(baseUrl: string, apiKey: string): string {
  return [
    `curl -X POST ${baseUrl}/api/v1/notify \\`,
    `  -H "Authorization: Bearer ${apiKey}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"title":"Build finished","body":"Deploy #42 is live","priority":"normal"}'`,
  ].join('\n')
}

/** Unread urgent alerts first, then everything else; each part keeps its newest-first order. */
export function pinUrgent<T extends { id: string | number; priority: string; read: boolean }>(
  alerts: readonly T[],
  /** Which alerts to pin, decided when the list was loaded. Without it, unread urgent ones. */
  pinnedIds?: ReadonlySet<T['id']>,
): T[] {
  const isPinned = (a: T) => (pinnedIds ? pinnedIds.has(a.id) : a.priority === 'urgent' && !a.read)
  const pinned = alerts.filter(isPinned)
  return pinned.length ? [...pinned, ...alerts.filter((a) => !isPinned(a))] : [...alerts]
}

/** The chat header while the person's own messages upload: names a photo or file being sent. */
/**
 * Plain text split around its web links, for the person's own messages (which are not
 * markdown): a link's trailing punctuation stays text, as in "see https://x.com/a."
 */
export function linkParts(s: string): { text: string; url?: string }[] {
  const out: { text: string; url?: string }[] = []
  let last = 0
  for (const m of s.matchAll(/https?:\/\/[^\s<>]+/g)) {
    const url = m[0].replace(/[.,;:!?'"）)\]}。，、]+$/, '')
    if (url.length <= 'https://'.length) continue
    const at = m.index ?? 0
    if (at > last) out.push({ text: s.slice(last, at) })
    out.push({ text: url, url })
    last = at + url.length
  }
  if (last < s.length) out.push({ text: s.slice(last) })
  return out
}

export function sendingWord(fileNames: (string | null)[]): string {
  const name = fileNames.find((n): n is string => !!n)
  if (!name) return t('chat.sendingEllipsis')
  return IMAGE_EXT.test(name) ? t('chat.sendingPhoto') : t('chat.sendingFile')
}
