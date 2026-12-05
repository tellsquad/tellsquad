import { t } from './i18n'
// Replying to a message, as in Telegram. The quote travels inside the text as one
// markdown quote line, `> Name: excerpt`, followed by a blank line and the reply. Every
// bot reads that the same way (OpenClaw, Hermes, Grok Bot, webhook bots), it needs no
// server change, and the app draws it back as a quote block above the reply.

export interface ReplyTarget {
  /** Who wrote the quoted message: the bot's name, or "You". */
  name: string
  /** One line from its start, short enough to recognise it by. */
  excerpt: string
}

const EXCERPT_MAX = 160

/** The quote for a message: its text on one line, or the file it carried. */
export function replyTarget(name: string, text: string, attachmentName?: string | null): ReplyTarget {
  const line = text
    .replace(/```[\s\S]*?```/g, ' ')
    // `@` too: in a group an @name inside the quote would address that bot.
    .replace(/[*_`#>|@]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const excerpt = line
    ? line.length > EXCERPT_MAX
      ? `${line.slice(0, EXCERPT_MAX - 1).trimEnd()}…`
      : line
    : attachmentName
      ? `📎 ${attachmentName.replace(/[@\n\r]+/g, ' ').trim()}`
      : 'a message'
  // A name with a colon or line break would end the quote early when it is read back.
  return { name: name.replace(/[:\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Bot', excerpt }
}

/** The text sent: the quote line, a blank line, then what was typed. */
export function withReply(target: ReplyTarget, text: string): string {
  return `> ${target.name}: ${target.excerpt}\n\n${text}`
}

// The reply text may be empty (a photo sent with only the quote), and trimmed away with it.
const REPLY = /^> ([^:\n]{1,60}): ([^\n]+)(?:\n\n([\s\S]*))?$/

/** A sent reply split back into its quote and its own text; null when it quotes nothing. */
export function splitReply(content: string): { quote: ReplyTarget; body: string } | null {
  const m = REPLY.exec(content)
  if (!m) return null
  return { quote: { name: m[1], excerpt: m[2] }, body: m[3] ?? '' }
}

/** For one-line previews: the reply's own words, not the quote in front of them. */
export function replyBody(content: string): string {
  const r = splitReply(content)
  if (!r) return content
  return r.body || t('reply.repliedTo', { name: r.quote.name.replace(/^@/, '') })
}
