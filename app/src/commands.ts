import type { ChatCommand } from './types'

/**
 * The commands to offer while the person types one: the text is "/" plus the
 * start of a name, with nothing after it yet. Empty once they type a space.
 */
export function commandMatches(text: string, commands: ChatCommand[] | undefined): ChatCommand[] {
  if (!commands?.length) return []
  const m = /^\/([a-z_]*)$/i.exec(text)
  if (!m) return []
  const start = m[1].toLowerCase()
  return commands.filter((c) => c.name.startsWith(start) && c.name !== start)
    .concat(commands.filter((c) => c.name === start))
}

/** What tapping a command does: one that takes arguments is filled in, the rest are sent. */
export function commandTap(c: ChatCommand): { send: string } | { fill: string } {
  return c.args && c.args.startsWith('<') ? { fill: `/${c.name} ` } : { send: `/${c.name}` }
}
