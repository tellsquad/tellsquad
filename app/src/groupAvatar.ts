/**
 * A group's own look: a colour and a letter of its own, so a group reads as one
 * thing in the list rather than a strip of its bots. Bots are orange (OpenClaw),
 * purple (Hermes) or near-black, so these colours stay clear of those.
 */
export const GROUP_COLORS = ['#2563eb', '#0d9488', '#db2777', '#15803d', '#0e7490', '#4f46e5', '#be123c', '#a16207'] as const

/** Picked from the id, so it never changes when the group is renamed. */
export function groupColor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return GROUP_COLORS[h % GROUP_COLORS.length]
}

/** The first letter of the name ("research group" -> "R", "研究组" -> "研"); emoji and symbols are skipped. */
export function groupLetter(name: string): string {
  for (const ch of Array.from(name.trim())) {
    if (/[\p{L}\p{N}]/u.test(ch)) return ch.toUpperCase()
  }
  return '#'
}
