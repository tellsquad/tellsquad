import { isMuted } from './chatList'
import type { GroupListItem, InboxBot, PushData } from './types'

/*
 * Bot Inbox for Mac has no push service, so while the app is open it watches the chat and
 * group lists and raises a Mac notification for what is new since the last look. Pure
 * logic here; DesktopNotifier.web.tsx does the fetching and the showing.
 */

export interface DesktopNotice {
  /** One per conversation: a newer notice replaces the older one on screen. */
  tag: string
  title: string
  body: string
  data: PushData
}

/** What the last look saw: the time of the last message already accounted for, per chat and per group. */
export interface DesktopSeen {
  chatAt: Map<string, string>
  groupAt: Map<string, string>
}

type BotRow = Pick<InboxBot, 'key' | 'name' | 'mutedUntil' | 'pushRule' | 'lastMessage' | 'replying'>
type GroupRow = Pick<GroupListItem, 'id' | 'name' | 'lastMessage' | 'running'>

const MAX_BODY = 180
const clip = (s: string) => (s.length > MAX_BODY ? `${s.slice(0, MAX_BODY - 1)}…` : s)

/**
 * A chat is announced when its last message is new since the last look, is not the person's
 * own, and the bot has finished writing it. That covers a reply and an alert alike (the
 * list's `unread` counts alerts only, so it cannot be the signal).
 *
 * `seen` is null on the first look after launch or sign-in: whatever is there was already
 * there, so nothing is announced. A muted chat or one set to "never" stays quiet, and
 * "urgent only" stays quiet too: the lists do not say how urgent a message is.
 */
export function desktopNotices(
  seen: DesktopSeen | null,
  bots: readonly BotRow[],
  groups: readonly GroupRow[],
  now: Date,
): { notices: DesktopNotice[]; seen: DesktopSeen } {
  const next: DesktopSeen = { chatAt: new Map(), groupAt: new Map() }
  const notices: DesktopNotice[] = []
  for (const b of bots) {
    const at = b.lastMessage?.at
    const before = seen?.chatAt.get(b.key)
    if (!at) continue
    // Still writing: keep the old mark, so the finished reply is announced once, when it is done.
    if (b.replying) {
      if (before) next.chatAt.set(b.key, before)
      else if (!seen) next.chatAt.set(b.key, at)
      continue
    }
    next.chatAt.set(b.key, at)
    if (!seen || before === at || b.lastMessage?.mine) continue
    if (b.pushRule !== 'always' || isMuted(b, now)) continue
    notices.push({ tag: `chat:${b.key}`, title: b.name, body: clip(b.lastMessage?.text ?? ''), data: { type: 'chat', key: b.key } })
  }
  for (const g of groups) {
    const at = g.lastMessage?.at
    if (!at) continue
    const before = seen?.groupAt.get(g.id)
    // A group still running is mid-answer: wait for the turn to end, then announce it once.
    if (g.running) {
      if (before) next.groupAt.set(g.id, before)
      else if (!seen) next.groupAt.set(g.id, at)
      continue
    }
    next.groupAt.set(g.id, at)
    // Servers before 2026-11-08 do not say who wrote it: only a marked answer is announced.
    if (!seen || before === at || g.lastMessage?.answered !== true) continue
    const speaker = g.lastMessage.speaker
    notices.push({
      tag: `group:${g.id}`,
      title: g.name,
      body: clip(speaker ? `${speaker}: ${g.lastMessage.text}` : g.lastMessage.text),
      data: { type: 'group', groupId: g.id },
    })
  }
  return { notices, seen: next }
}
