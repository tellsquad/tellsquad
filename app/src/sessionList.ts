import type { GroupListItem, SessionItem } from './types'
import { t, tn } from './i18n'
import { calendarDaysBetween } from './timeZone'

export type SessionRow =
  | { kind: 'section'; id: string; label: string }
  | { kind: 'session'; id: string; session: SessionItem; snippet?: string }
  | { kind: 'group'; id: string; group: GroupListItem }

/** The filter chip that shows only group chats. A group has one running conversation, so it is one row. */
export const GROUPS_CHIP = 'groups'

/** Groups that have been talked in; an empty one is not a conversation yet. */
export function talkedGroups(groups: readonly GroupListItem[]): GroupListItem[] {
  return groups.filter((g) => g.lastMessage)
}

function groupMatches(g: GroupListItem, q: string): boolean {
  return [g.name, ...g.members.map((m) => m.name), g.lastMessage?.text ?? ''].some((x) => x.toLowerCase().includes(q))
}

/** Where a session's messages matched the search: `${key} ${id}` -> the line around the hit. */
export type SessionMatches = ReadonlyMap<string, string>
export const matchKey = (s: Pick<SessionItem, 'key' | 'id'>) => `${s.key} ${s.id}`

/** Which day bucket a session's last message falls in. */
export function sessionBucket(iso: string, now: Date): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return t('sessions.earlier')
  const days = calendarDaysBetween(d, now)
  if (days <= 0) return t('common.today')
  if (days === 1) return t('common.yesterday')
  if (days < 7) return t('sessions.thisWeek')
  if (days < 31) return t('sessions.thisMonth')
  return t('sessions.earlier')
}

/** The list as shown: filtered by bot (or groups) and search words, newest first, with a heading per day bucket. */
export function sessionRows(
  sessions: readonly SessionItem[],
  opts: { botKey: string | null; query: string; now: Date; matches?: SessionMatches; groups?: readonly GroupListItem[] },
): SessionRow[] {
  const q = opts.query.trim().toLowerCase()
  const items: { at: string; row: SessionRow }[] = []
  if (opts.botKey !== GROUPS_CHIP) {
    for (const s of sessions) {
      if (opts.botKey && s.key !== opts.botKey) continue
      if (q && !s.title.toLowerCase().includes(q) && !s.botName.toLowerCase().includes(q) && !opts.matches?.has(matchKey(s))) continue
      const snippet = q && !s.title.toLowerCase().includes(q) ? opts.matches?.get(matchKey(s)) : undefined
      items.push({ at: s.lastAt, row: { kind: 'session', id: matchKey(s), session: s, ...(snippet ? { snippet } : {}) } })
    }
  }
  if (!opts.botKey || opts.botKey === GROUPS_CHIP) {
    for (const g of talkedGroups(opts.groups ?? [])) {
      if (q && !groupMatches(g, q)) continue
      items.push({ at: g.lastMessage?.at ?? '', row: { kind: 'group', id: `group:${g.id}`, group: g } })
    }
  }
  items.sort((a, b) => b.at.localeCompare(a.at))
  const rows: SessionRow[] = []
  let last = ''
  for (const { at, row } of items) {
    const label = sessionBucket(at, opts.now)
    if (label !== last) {
      rows.push({ kind: 'section', id: `section:${label}`, label })
      last = label
    }
    rows.push(row)
  }
  return rows
}

/** The bots that have sessions, by name, for the filter chips (a fixed order, so a chip stays put). */
export function sessionBots(sessions: readonly SessionItem[]): { key: string; name: string }[] {
  const seen = new Map<string, string>()
  for (const s of sessions) if (!seen.has(s.key)) seen.set(s.key, s.botName)
  return [...seen].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.key.localeCompare(b.key))
}

/** "1 session", "3 sessions". */
export function sessionCountLabel(n: number): string {
  return tn('sessions.count', n)
}

/** "12 messages", "1 message", "No messages yet". */
export function messageCountLabel(n: number): string {
  return n === 0 ? t('sessions.noMessages') : tn('sessions.messages', n)
}

/** A session title short enough to quote in one line of a sheet. */
export function shortTitle(title: string, max = 40): string {
  const t = title.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** `text` split around each case-insensitive occurrence of `q`, for bolding the match. */
export function highlightParts(text: string, q: string): { text: string; hit: boolean }[] {
  const needle = q.trim().toLowerCase()
  if (!needle) return [{ text, hit: false }]
  const parts: { text: string; hit: boolean }[] = []
  const lower = text.toLowerCase()
  let from = 0
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
    if (at > from) parts.push({ text: text.slice(from, at), hit: false })
    parts.push({ text: text.slice(at, at + needle.length), hit: true })
    from = at + needle.length
  }
  if (from < text.length) parts.push({ text: text.slice(from), hit: false })
  return parts
}
