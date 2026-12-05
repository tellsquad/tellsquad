import { clockTime, dueDayLabel } from './format'
import { t } from './i18n'
import type { GroupCheck } from './types'

/** A to-do given to one person (servers from 2026-11-19), not one everyone ticks. */
export function isTask(c: Pick<GroupCheck, 'kind' | 'assignee'>): boolean {
  return c.kind === 'todo' && Boolean(c.assignee)
}

/** "Tomorrow, 08:00". */
export function dueWhen(iso: string, now: Date = new Date()): string {
  return `${dueDayLabel(iso, now)}, ${clockTime(iso)}`
}

/** "Due tomorrow, 08:00" / "明天 08:00 前". */
export function dueText(iso: string, now: Date = new Date()): string {
  const when = dueWhen(iso, now)
  const formatted = /^(Today|Tomorrow)\b/.test(when) ? when[0].toLowerCase() + when.slice(1) : when
  return t('task.due', { when: formatted })
}

/** Past its time and not done. */
export function isLate(c: Pick<GroupCheck, 'dueAt' | 'done'>, now: Date = new Date()): boolean {
  return Boolean(c.dueAt && !c.done && Date.parse(c.dueAt) < now.getTime())
}

export type TaskGroup = { key: string; title: string; items: GroupCheck[] }

/**
 * Open to-dos by who does them: mine first, then each other person's, then the ones everyone
 * ticks. Within each, the soonest due first, then the newest.
 */
export function openByPerson(checks: readonly GroupCheck[]): TaskGroup[] {
  const open = checks.filter((c) => c.kind === 'todo' && !c.done)
  const order = (a: GroupCheck, b: GroupCheck) =>
    (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity) || Date.parse(b.createdAt) - Date.parse(a.createdAt)
  const groups = new Map<string, TaskGroup>()
  for (const c of open) {
    const a = c.assignee
    const key = a ? a.userId : '*'
    const g = groups.get(key) ?? { key, title: '', items: [] }
    g.items.push(c)
    groups.set(key, g)
  }
  const out = [...groups.values()]
  for (const g of out) {
    const a = g.items[0].assignee
    g.title = !a ? t('task.sectionAll', { n: g.items.length }) : a.me ? t('task.sectionMine', { n: g.items.length }) : t('task.sectionName', { name: a.name, n: g.items.length })
    g.items.sort(order)
  }
  const rank = (g: TaskGroup) => (g.key === '*' ? 2 : g.items[0].assignee?.me ? 0 : 1)
  return out.sort((a, b) => rank(a) - rank(b))
}

/** The pinned bar's items: open tasks, soonest first. */
export function pinnedTasks(checks: readonly GroupCheck[]): GroupCheck[] {
  return checks
    .filter((c) => isTask(c) && !c.done)
    .sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity) || Date.parse(b.createdAt) - Date.parse(a.createdAt))
}
