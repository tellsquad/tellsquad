import type { InboxBot } from './types'

/** Bots a sub-bot can be added to: your own Hermes and OpenClaw bots, not their sub-bots. */
export function subBotParents(bots: readonly InboxBot[]): InboxBot[] {
  return bots
    .filter((b) => (b.type === 'hermes' || b.type === 'openclaw' || b.type === 'coding_workspace') && !b.subBot)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** One bot's sub-bots, by name. */
export function subBotsOf(bots: readonly InboxBot[], parent: InboxBot): InboxBot[] {
  return bots
    .filter((b) => b.sourceType === parent.sourceType && b.sourceId === parent.sourceId && !!b.subBot)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** The bot a sub-bot lives in. */
export function parentOf(bots: readonly InboxBot[], sub: InboxBot): InboxBot | undefined {
  if (!sub.subBot) return undefined
  return bots.find((b) => b.sourceType === sub.sourceType && b.sourceId === sub.sourceId && !b.subBot)
}

/**
 * A section of the Bots list in reading order: each bot, then its own sub-bots
 * by name. Sub-bots whose bot is not in the section (another type, or gone) go last.
 */
export function withSubBotsUnderParents(section: readonly InboxBot[]): InboxBot[] {
  const parentKey = (b: InboxBot) => `${b.sourceType}:${b.sourceId}`
  const mains = section.filter((b) => !b.subBot)
  const hasParent = new Set(mains.map(parentKey))
  const byName = (a: InboxBot, b: InboxBot) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  const out: InboxBot[] = []
  for (const m of mains) {
    out.push(m)
    out.push(...section.filter((b) => b.subBot && parentKey(b) === parentKey(m)).sort(byName))
  }
  out.push(...section.filter((b) => b.subBot && !hasParent.has(parentKey(b))).sort(byName))
  return out
}

/** A list row: a bot, or a sub-bot still being added. */
export type BotRow<P> = { kind: 'bot'; bot: InboxBot } | { kind: 'pending'; pending: P }

/**
 * Rows of a section with each sub-bot still being added placed after its bot's own
 * sub-bots. One whose bot is not in this section is left out.
 */
export function withPendingRows<P extends { parentKey: string }>(ordered: readonly InboxBot[], pending: readonly P[]): BotRow<P>[] {
  const rows: BotRow<P>[] = []
  for (let i = 0; i < ordered.length; i++) {
    const b = ordered[i]
    rows.push({ kind: 'bot', bot: b })
    if (b.subBot) continue
    // The bot's block ends where the next row is not one of its sub-bots.
    let end = i
    while (end + 1 < ordered.length && ordered[end + 1].subBot && ordered[end + 1].sourceId === b.sourceId && ordered[end + 1].sourceType === b.sourceType) end++
    for (let j = i + 1; j <= end; j++) rows.push({ kind: 'bot', bot: ordered[j] })
    i = end
    for (const p of pending) if (p.parentKey === b.key) rows.push({ kind: 'pending', pending: p })
  }
  return rows
}
