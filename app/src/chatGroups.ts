import { plainText } from './markdownParse'
import type { ChatMessage, GroupMessage } from './types'
import { mentionHandle } from './mentions'
import { splitMediaLines } from './mediaLines'
import { replyTarget, splitReply, type ReplyTarget } from './reply'
import { calendarDaysBetween } from './timeZone'
/** Messages further apart than this start a new run, even from the same side. */
const GROUP_GAP_MS = 5 * 60_000

/**
 * Where a message sits in a run from one side (Telegram groups them: tight gaps, a tail only
 * on the last). `side` names who sent it; `older`/`newer` are its neighbours in time; a new day or a long gap breaks a run.
 */
export function groupEdges<M extends { createdAt: string }>(older: M | undefined, item: M, newer: M | undefined, side: (m: M) => string | boolean): { first: boolean; last: boolean } {
  const joined = (a: M | undefined, b: M | undefined) => {
    if (!a || !b || side(a) !== side(b)) return false
    const ta = new Date(a.createdAt), tb = new Date(b.createdAt)
    return calendarDaysBetween(ta, tb) === 0 && Math.abs(tb.getTime() - ta.getTime()) <= GROUP_GAP_MS
  }
  return { first: !joined(older, item), last: !joined(item, newer) }
}

/**
 * Whether the caller wrote this group line. A group can have more than one person in
 * it, so a user line is not always mine; servers before shared groups send no `mine`,
 * and then every user line was the owner's own. Local (not yet sent) lines are mine.
 */
export function isMine(m: { speakerKind: 'user' | 'bot'; mine?: boolean }): boolean {
  return m.mine ?? m.speakerKind === 'user'
}

/** Use the same excerpt when composing a quote and when locating the original later. */
export function groupQuoteTarget(message: GroupMessage, name?: string) {
  const own = isMine(message)
  const author = name ?? (own ? 'You' : message.speakerKind === 'user' ? message.speakerName : `@${mentionHandle(message.speakerName)}`)
  const raw = own ? (splitReply(message.content)?.body ?? message.content) : splitMediaLines(message.content).rest
  return replyTarget(author, raw === message.attachmentName?.slice(0, 255) ? '' : raw, message.attachmentName)
}

/** Historical quotes store an author and excerpt. Only link an exact, unique earlier match. */
export function groupReplyLinks(messages: readonly GroupMessage[]) {
  return replyLinks(messages,
    m => m.speakerKind === 'user' ? splitReply(m.content)?.quote : undefined,
    m => m.speakerKind === 'bot' ? `@${mentionHandle(m.speakerName)}` : m.speakerName,
    groupQuoteTarget, false)
}

export function directQuoteTarget(m: ChatMessage, name: string) {
  const own = m.role === 'user'
  const raw = own ? (splitReply(m.content)?.body ?? m.content) : splitMediaLines(m.content).rest
  return replyTarget(own ? 'You' : name, raw === m.attachmentName?.slice(0, 255) ? '' : raw, m.attachmentName)
}

export function directReplyLinks(messages: readonly ChatMessage[], name: string) {
  return replyLinks(messages, m => m.role === 'user' ? splitReply(m.content)?.quote : undefined,
    m => m.role === 'user' ? 'You' : name, m => directQuoteTarget(m, name), true)
}

function replyLinks<M extends { id: string; status: string; content: string }>(messages: readonly M[],
  getQuote: (m: M) => ReplyTarget | undefined, author: (m: M) => string,
  getTarget: (m: M, name: string) => ReplyTarget, allowRelativeYou: boolean) {
  const sourceOf = new Map<string, string>()
  const latestFor = new Map<string, M>()
  const sources = new Map<string, M | null>()
  const quoteTitle = new Map<string, string>()
  const quotes = new Map<string, ReplyTarget>()
  const names = new Set<string>()
  for (const message of messages) {
    if (message.status !== 'complete') continue
    const quote = getQuote(message)
    // “You” is relative to whoever composed the reply.
    if (quote && (allowRelativeYou || quote.name !== 'You')) {
      quotes.set(message.id, quote)
      names.add(quote.name)
    }
  }
  for (const message of messages) {
    if (message.status !== 'complete') continue
    const quote = quotes.get(message.id)
    const source = quote && sources.get(`${quote.name}\n${quote.excerpt}`)
    if (source) {
      sourceOf.set(message.id, source.id)
      latestFor.set(source.id, message)
      // Use the heading of the exact source report as its compact reference.
      const heading = /^#{1,6}[ \t]+([^\n]+)/.exec(source.content.trimStart())
      if (heading) {
        const title = plainText(heading[1]).trim()
        if (title && title.length <= 80) quoteTitle.set(message.id, title)
      }
    }
    const name = author(message)
    if (!names.has(name)) continue
    const target = getTarget(message, name)
    const key = `${target.name}\n${target.excerpt}`
    sources.set(key, sources.has(key) ? null : message)
  }
  return { sourceOf, latestFor, quoteTitle }
}
