import { useMemo, useSyncExternalStore } from 'react'
import { noteAlertsRead } from './alertReads'
import type { Api, ApiSession } from './api'
import { markChatSeen, useChatSeen } from './chatSeen'
import { markGroupSeen, useGroupSeen } from './groupSeen'
import type { Friend, InboxBot } from './types'

type Points = Record<string, number>
type Preview = { chats: Points; friends: Points; undo: () => void }

// The Chats screen and the tab badge poll separately. Show the same read points
// in both until Undo expires, without rolling back any chat opened meanwhile.
let preview: Preview | null = null
const listeners = new Set<() => void>()
function publish(value: Preview | null) {
  preview = value
  for (const notify of listeners) notify()
}

export function cancelMarkAllRead() {
  preview?.undo()
}

function merged(seen: Points, extra?: Points) {
  if (!extra) return seen
  const next = { ...seen }
  for (const [id, at] of Object.entries(extra)) next[id] = Math.max(at, next[id] ?? 0)
  return next
}

export function useChatReadPoints() {
  const pending = useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener) },
    () => preview,
    () => null,
  )
  const chats = useChatSeen()
  const friends = useGroupSeen()
  return {
    chatSeen: useMemo(() => merged(chats, pending?.chats), [chats, pending]),
    groupSeen: useMemo(() => merged(friends, pending?.friends), [friends, pending]),
    pending,
  }
}

// One pass over unread alerts across all sources. An unrestricted "all" write
// would also clear removed chats and alerts received during the Undo window.
async function readAlerts(api: Api, session: ApiSession, cutoffs: Map<string, number>, remaining: number) {
  let before = Math.max(...cutoffs.values()) + 1
  while (remaining > 0 && session.current()) {
    const { alerts } = await api.alerts('unread', new Date(before).toISOString())
    if (!alerts.length || !session.current()) break
    const ids = alerts.filter(a => Date.parse(a.createdAt) <= (cutoffs.get(a.key) ?? -1)).map(a => a.id)
    const updated = ids.length ? (await api.markAlertsRead(ids)).updated : 0
    remaining -= updated
    const oldest = Date.parse(alerts[alerts.length - 1].createdAt)
    if (!Number.isFinite(oldest) || oldest >= before) break
    // A full page of unrelated rows at one timestamp can hide an entire
    // source behind the timestamp-only cursor. Use that bot's own ordered
    // transcript and the same bounded read as opening its chat.
    if (!updated && oldest + 1 === before && alerts.length === 100) {
      for (const [key, cutoff] of cutoffs) {
        if (!key.startsWith('inbox_bot:') || cutoff < oldest) continue
        if (!session.current()) return false
        const { messages } = await api.chatMessages(key)
        if (!session.current()) return false
        const bound = messages.filter(m => m.alert && Date.parse(m.createdAt) <= cutoff).at(-1)
        if (bound) remaining -= (await api.markAlertsRead([bound.id], key.slice('inbox_bot:'.length))).updated
        if (remaining <= 0) return true
      }
    }
    // Another device may have cleared the last matching alerts during
    // Undo. Don't keep paging through unrelated chats on a stale count.
    if (!updated && alerts.length === 100 && session.current()) {
      const { bots } = await api.bots(true)
      if (!bots.some(b => b.unread > 0 && cutoffs.has(b.sourceType + ':' + b.sourceId))) return false
    }
    // The cursor is exclusive. Revisit the boundary millisecond even after
    // an unrelated page, but advance if the same boundary made no progress.
    before = updated || oldest + 1 < before ? oldest + 1 : oldest
  }
  return remaining <= 0
}

export function markAllRead(api: Api, bots: InboxBot[], friends: Friend[], reconcile: (error?: unknown) => void) {
  const session = api.session()
  if (preview || !session.current() || !(bots.length || friends.length)) return
  const chats: Points = {}
  const direct: Points = {}
  const cutoffs = new Map<string, number>()
  const reads: ReturnType<typeof noteAlertsRead>[] = []
  let remaining = 0
  const now = Date.now()
  for (const bot of bots) {
    const at = Date.parse(bot.lastMessage?.at ?? '')
    if (Number.isFinite(at)) chats[bot.key] = at
    if (bot.unread > 0) {
      const cutoff = Number.isFinite(at) ? at : now
      cutoffs.set(bot.sourceType + ':' + bot.sourceId, cutoff)
      remaining += bot.unread
      reads.push(noteAlertsRead(bot.key, cutoff))
    }
  }
  for (const friend of friends) {
    if (friend.groupId && friend.lastMessage) direct[friend.groupId] = Date.parse(friend.lastMessage.at)
  }

  function undo() {
    if (preview?.undo !== undo) return
    clearTimeout(timer)
    reads.forEach(read => read.failed())
    publish(null)
  }
  const timer = setTimeout(async () => {
    if (!session.current()) return undo()
    for (const [id, at] of Object.entries(chats)) markChatSeen(id, at)
    for (const [id, at] of Object.entries(direct)) markGroupSeen(id, at)
    publish(null)
    if (!reads.length) return
    try {
      const complete = await readAlerts(api, session, cutoffs, remaining)
      if (!session.current()) return
      if (complete) reads.forEach(read => read.confirmed())
      else {
        // The count may have changed on another device. Trust a fresh list.
        reads.forEach(read => read.failed())
        reconcile()
      }
    } catch (error) {
      reads.forEach(read => read.failed())
      if (session.current()) reconcile(error)
    }
  }, 5000)
  publish({ chats, friends: direct, undo })
}
