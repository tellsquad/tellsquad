import type { InboxBot } from './types'
import { t } from './i18n'

/** Pinned chats first, in the order they were pinned; the rest keep their order. */
export function pinnedFirst(bots: InboxBot[], pins: string[]): InboxBot[] {
  const rank = new Map(pins.map((key, i) => [key, i]))
  const pinned = bots.filter((b) => rank.has(b.key)).sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0))
  return [...pinned, ...bots.filter((b) => !rank.has(b.key))]
}

/** A reply a bot sends to say it has nothing to say. It is not meant for people. */
export function isSilentReply(text: string): boolean {
  return /^\s*(NO_REPLY|HEARTBEAT_OK)\s*$/.test(text)
}

/** A bot's state in the words a person uses; anything unknown is shown as it comes. */
export function statusWord(status: string | null | undefined): string {
  switch (status) {
    case 'running':
      return t('status.online')
    case 'sleeping':
      return t('status.asleep')
    case 'starting':
    case 'creating':
      return t('status.starting')
    case 'stopped':
      return t('status.stopped')
    case 'error':
      // A running bot whose log the health check flagged; it can still answer.
      return t('status.trouble')
    default:
      return status ?? ''
  }
}

export function isMuted(bot: Pick<InboxBot, 'mutedUntil'>, now: Date): boolean {
  return Boolean(bot.mutedUntil && new Date(bot.mutedUntil).getTime() > now.getTime())
}

/** What a row in the Chats or Groups list shows on its avatar: working, or an answer not yet opened. */
export type RowStatus = 'working' | 'done' | null

/**
 * A bot still writing its reply, or one that answered after you last had its chat open here
 * (`seenAt`, this phone's read point). Not for alert-only bots, nor for your own last message.
 */
export function botRowStatus(bot: Pick<InboxBot, 'replying' | 'chattable' | 'lastMessage'>, seenAt: number | undefined): RowStatus {
  if (bot.replying) return 'working'
  const at = bot.lastMessage ? Date.parse(bot.lastMessage.at) : NaN
  if (bot.chattable && bot.lastMessage && !bot.lastMessage.mine && seenAt !== undefined && at > seenAt) return 'done'
  return null
}

/** A group where a bot is answering, or whose newest message, unseen here, is a bot's finished answer. */
export function groupRowStatus(group: { running?: boolean; lastMessage: { answered?: boolean } | null }, unread: boolean): RowStatus {
  if (group.running) return 'working'
  // Servers before 2026-11-08 do not say who wrote it: any unseen message then.
  return unread && group.lastMessage?.answered !== false ? 'done' : null
}
