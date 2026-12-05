// Group @mentions, kept pure so they are unit-tested against the server's rules
// (mentionHandle / mentionSuggestions in src/lib/chat/groupTurn.ts).

// Unicode property escapes, exactly like the server. Built at runtime so an engine
// without them falls back to an ASCII rule instead of failing to load the bundle.
function unicodeOr(source: string, fallback: RegExp): RegExp {
  try {
    return new RegExp(source, 'gu')
  } catch {
    return fallback
  }
}
const NOT_HANDLE = unicodeOr('[^\\p{L}\\p{N}_-]', /[^A-Za-z0-9_\u00C0-\uFFFF-]/g)
const SLUG_STRIP = unicodeOr('[^\\p{L}\\p{N}]', /[^A-Za-z0-9\u00C0-\uFFFF]/g)
const WORD_SPLIT = unicodeOr('[^\\p{L}\\p{N}_-]+', /[^A-Za-z0-9_\u00C0-\uFFFF-]+/g)

/**
 * The handle a mention must use: only letters, numbers, "_" and "-" survive
 * ("Bot 41777" -> "Bot41777"). An unresolved mention silently goes to the
 * front door instead, so this must match the server exactly.
 */
export function mentionHandle(name: string): string {
  return name.replace(NOT_HANDLE, '')
}

function slug(s: string): string {
  return s.toLowerCase().replace(SLUG_STRIP, '')
}

/**
 * Which members "@<handle>" addresses: resolveMentions on the server. A whole-name
 * match first, then a single name word; anything ambiguous addresses nobody.
 */
export function resolveHandle<T extends { name: string }>(handle: string, members: readonly T[]): T[] {
  const token = slug(handle)
  if (!token) return []
  let matches = members.filter((m) => slug(m.name) === token)
  if (matches.length === 0) matches = members.filter((m) => m.name.split(/\s+/).some((w) => slug(w) === token && slug(w).length > 0))
  return matches.length === 1 ? matches : []
}

/**
 * Members to suggest for a partly typed "@query": the handle contains the query,
 * ignoring case. Handle and word prefixes come first. Only a handle that resolves back to exactly that member is
 * offered (two names like "Ana & Bo" and "Ana-Bo" address nobody), and not one
 * already typed in full.
 */
export function mentionMatches<T extends { name: string }>(query: string, members: readonly T[]): T[] {
  const q = query.toLowerCase()
  const prefixes: T[] = []
  const contains: T[] = []
  for (const member of members) {
    const handle = mentionHandle(member.name).toLowerCase()
    if (!handle || handle === q || !handle.includes(q)) continue
    const hit = resolveHandle(handle, members)
    if (hit.length !== 1 || hit[0] !== member) continue
    const words = member.name.toLowerCase().split(WORD_SPLIT)
    if (handle.startsWith(q) || words.some((word) => word.startsWith(q))) prefixes.push(member)
    else contains.push(member)
  }
  return [...prefixes, ...contains]
}

/**
 * Names for a new group's members that stay addressable: two bots both called "Hermes"
 * would make "@Hermes" ambiguous (the server then addresses nobody), so later ones get
 * " 2", " 3"… Names are compared by slug, the same key the server matches on, and an
 * empty slug (a name of only symbols) falls back to "Bot".
 */
export function uniqueMemberNames(names: readonly string[]): string[] {
  const used = new Set<string>()
  return names.map((raw) => {
    const trimmed = raw.trim().slice(0, 56)
    const base = slug(trimmed) ? trimmed : 'Bot'
    let name = base
    for (let n = 2; used.has(slug(name)); n++) name = `${base} ${n}`
    used.add(slug(name))
    return name
  })
}

const MENTION = unicodeOr('@([\\p{L}\\p{N}_-]+)', /@([A-Za-z0-9_À-￿-]+)/g)

export type MentionPart<T> = { text: string } | { mention: T; raw: string }

/**
 * Splits a message so "@OpenClaw40129" can be drawn as the member it addresses ("@OpenClaw 40129"
 * in that bot's colour). Only a handle that resolves to exactly one member, by the server's rule,
 * becomes a mention; anything else stays text.
 */
export function splitMentions<T extends { name: string }>(s: string, members: readonly T[]): MentionPart<T>[] {
  if (!members.length || !s.includes('@')) return [{ text: s }]
  const out: MentionPart<T>[] = []
  let last = 0
  const re = new RegExp(MENTION.source, MENTION.flags.includes('g') ? MENTION.flags : `${MENTION.flags}g`)
  for (let m = re.exec(s); m; m = re.exec(s)) {
    // "name@example.com" is an address, not a mention.
    if (m.index > 0 && /[\w.]/.test(s[m.index - 1])) continue
    const hit = resolveHandle(m[1], members)
    if (hit.length !== 1) continue
    if (m.index > last) out.push({ text: s.slice(last, m.index) })
    out.push({ mention: hit[0], raw: m[0] })
    last = m.index + m[0].length
  }
  if (last < s.length) out.push({ text: s.slice(last) })
  return out.length ? out : [{ text: s }]
}
