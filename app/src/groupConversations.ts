import { clockTime, dayKey, dayLabel } from './format'
import { t, tn } from './i18n'
import type { GroupConversation } from './types'

/*
 * Groups whose screen has a line on its way or waiting to go. The Conversations screens sit on
 * top of the group's screen, so they ask here before a Continue, which would move those lines
 * into the conversation being brought back.
 */
const busyGroups = new Set<string>()
export function setGroupSendsBusy(groupId: string, busy: boolean): void {
  if (busy) busyGroups.add(groupId)
  else busyGroups.delete(groupId)
}
export function groupSendsBusy(groupId: string): boolean {
  return busyGroups.has(groupId)
}

/** "Today 17:01–17:17", or "Nov 18 20:10 – Today 09:02" when it ran over days. */
export function conversationRange(c: Pick<GroupConversation, 'from' | 'to'>, now: Date = new Date()): string {
  if (!c.from || !c.to) return ''
  const a = `${dayLabel(c.from, now)} ${clockTime(c.from)}`
  if (dayKey(c.from) === dayKey(c.to)) return `${a}–${clockTime(c.to)}`
  return `${a} – ${dayLabel(c.to, now)} ${clockTime(c.to)}`
}

/** The title of a row in the Conversations list. */
export function conversationTitle(c: GroupConversation, now: Date = new Date()): string {
  return c.current ? t('conv.current') : conversationRange(c, now)
}

/** "12 messages" under it. */
export function conversationMeta(c: GroupConversation): string {
  return tn('conv.messages', c.count)
}
