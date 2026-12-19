import type { ChatCommand } from './types'

/**
 * The commands to offer while the person types one: the text is "/" plus the
 * start of a name, with nothing after it yet. Empty once they type a space.
 */
export function commandMatches(text: string, commands: ChatCommand[] | undefined): ChatCommand[] {
  if (!commands?.length) return []
  const m = /^\/([a-z0-9_-]*)$/i.exec(text)
  if (!m) return []
  const start = m[1].toLowerCase()
  return commands.filter((c) => c.name.startsWith(start) && c.name !== start)
    .concat(commands.filter((c) => c.name === start))
}

/** What tapping a command does: one that takes arguments is filled in, the rest are sent. */
export function commandTap(c: ChatCommand): { send: string } | { fill: string } {
  return c.args && c.args.startsWith('<') ? { fill: `/${c.name} ` } : { send: `/${c.name}` }
}

export interface CommandSection {
  /** The heading, or null for commands the bot gave no group. */
  group: string | null
  commands: ChatCommand[]
}

/** The whole menu under its headings, each group where it first appears, commands in the bot's order. */
export function commandSections(commands: ChatCommand[]): CommandSection[] {
  const out: CommandSection[] = []
  const byGroup = new Map<string, CommandSection>()
  for (const c of commands) {
    const group = c.group?.trim() || null
    let s = byGroup.get(group ?? '')
    if (!s) {
      s = { group, commands: [] }
      byGroup.set(group ?? '', s)
      out.push(s)
    }
    s.commands.push(c)
  }
  return out
}

/**
 * How a draft relates to the menu: empty or the start of one of its names being typed ("/sta"), a line
 * that starts with one of its commands ("/ask why"), or anything else, which is kept whole as text
 * (a path such as "/tmp is full", a command this bot does not list).
 */
function draftShape(draft: string, commands: readonly ChatCommand[]): { kind: 'bare' } | { kind: 'command'; rest: string } | { kind: 'text'; text: string } {
  const d = draft.trim()
  if (!d || d === '/') return { kind: 'bare' }
  const bare = /^\/([a-z0-9_-]+)$/i.exec(d)
  if (bare && commands.some((c) => c.name.startsWith(bare[1].toLowerCase()))) return { kind: 'bare' }
  const line = /^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i.exec(d)
  if (line && commands.some((c) => c.name === line[1].toLowerCase())) return { kind: 'command', rest: (line[2] ?? '').trim() }
  return { kind: 'text', text: d }
}

/**
 * What picking a command from the menu does with what is already in the field; nothing typed is lost.
 * One that is sent goes on its own and the draft stays (only the start of a name being typed is replaced).
 * One that needs more is filled in, keeping the draft as its argument: a typed "what is it stuck on"
 * + /ask = "/ask what is it stuck on", and a typed "/ask why" + /peek swaps the command: "/peek why".
 */
export function commandPick(c: ChatCommand, draft: string, commands: readonly ChatCommand[] = [c]): { send: string; keep: string } | { fill: string } {
  const tap = commandTap(c)
  const shape = draftShape(draft, commands)
  if ('send' in tap) return { send: tap.send, keep: shape.kind === 'bare' ? '' : draft }
  return { fill: tap.fill + (shape.kind === 'command' ? shape.rest : shape.kind === 'text' ? shape.text : '') }
}

/** Tab on the Mac: the command written into the field, never sent, with the draft kept the same way. */
export function commandComplete(c: ChatCommand, draft: string, commands: readonly ChatCommand[] = [c]): string {
  const shape = draftShape(draft, commands)
  const head = commandTap(c)
  const base = 'fill' in head ? head.fill : `/${c.name}`
  const rest = shape.kind === 'command' ? shape.rest : shape.kind === 'text' ? shape.text : ''
  if (!rest) return base
  return base.endsWith(' ') ? base + rest : `${base} ${rest}`
}

/** The command whose arguments are being typed ("/peek 2"), when it says what it takes: shown as a hint. */
export function commandHint(text: string, commands: ChatCommand[] | undefined): ChatCommand | null {
  if (!commands?.length || text.includes('\n')) return null
  const m = /^\/([a-z0-9_-]+) /i.exec(text)
  if (!m) return null
  const c = commands.find((x) => x.name === m[1].toLowerCase())
  return c?.args ? c : null
}

/** The next row for ↑ / ↓ on the Mac: wraps around, and starts at the top (or bottom for ↑). */
export function moveHighlight(current: number | null, count: number, step: 1 | -1): number | null {
  if (count <= 0) return null
  if (current === null || current >= count) return step === 1 ? 0 : count - 1
  return (current + step + count) % count
}
