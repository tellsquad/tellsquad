// Shared by the dashboard web chat and Tellsquad: how an automatically matched icon, or a
// letter avatar, is coloured. The colour comes from the chat key, not the name, so three
// bots that share a name or an icon ("… Visitors") still look different at a glance.

/** [ink, tile] pairs, the same family as the role colours in botRole. */
const TINTS: readonly (readonly [string, string])[] = [
  ['#7146a0', '#eee6f9'],
  ['#94465a', '#f8e4e8'],
  ['#396587', '#dfecf7'],
  ['#86552b', '#f5e7d8'],
  ['#4c578c', '#e7eafa'],
  ['#266f6b', '#dbf1ee'],
  ['#704a89', '#efe5f5'],
  ['#354153', '#e6ebf1'],
  ['#317854', '#e1f1df'],
  ['#39569e', '#e4ebfa'],
  ['#a24458', '#fae4e7'],
  ['#96502e', '#f8e5d9'],
]

/** Stable [ink, tile] for a chat key (FNV-1a over UTF-16 units). */
export function autoIconTint(seed: string): readonly [string, string] {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return TINTS[(h >>> 0) % TINTS.length]
}

/** The letter a name is drawn with when it has no icon: its first character, upper-cased. */
export function autoIconLetter(name: string): string {
  const first = Array.from(name.trim().replace(/^[^\p{L}\p{N}]+/u, ''))[0]
  return first ? first.toUpperCase() : '?'
}
