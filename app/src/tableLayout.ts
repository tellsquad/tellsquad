/**
 * Column widths for a table in a chat bubble. Rows are laid out independently, so
 * every cell in a column gets the same width, estimated from its longest text.
 */

// Chinese, Japanese and Korean characters (and other full-width ones) take about twice
// the room of a Latin letter; counting them as one made Chinese tables far too narrow.
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꥠ-꥿가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u

/** How wide a text is, in Latin-letter units. */
export function textUnits(s: string): number {
  let n = 0
  for (const ch of s) n += WIDE.test(ch) ? 2 : 1
  return n
}

/** Generous px per unit for 13px proportional fonts (avoids mid-word splits like "Nurember / g"), plus cell padding. */
const UNIT = 8.4
const PAD = 18
/** Narrowest a column is squeezed to (about 6 Chinese characters a line). */
export const MIN_COL = 112

/** The header row is bold, which runs wider: "Revenue" wrapped to "Revenu / e" at the plain estimate. */
const BOLD = 1.15

/** Each column's width when nothing has to fit: as wide as its longest text, within bounds. */
export function naturalWidths(rows: readonly (readonly string[])[]): number[] {
  const cols = Math.max(0, ...rows.map((r) => r.length))
  return Array.from({ length: cols }, (_, c) =>
    Math.round(Math.min(320, Math.max(56, PAD + UNIT * Math.max(0, ...rows.map((r, i) => textUnits(r[c] ?? '') * (i === 0 ? BOLD : 1)))))),
  )
}

/**
 * Narrow the widest columns until the table fits `avail` (their text wraps), keeping
 * every column at least MIN_COL (or its own width when that is less). A narrowed table
 * fills `avail` exactly: the bubble around it is only as wide as its content, so a table
 * even a pixel narrower would shrink the bubble and be measured narrower again.
 * When even MIN_COL columns do not fit, the result is wider and the table scrolls sideways.
 */
export function fitWidths(natural: readonly number[], avail: number): number[] {
  const total = natural.reduce((a, b) => a + b, 0)
  if (!(avail > 0) || total <= avail) return [...natural]
  const at = (cap: number) => natural.map((w) => Math.min(w, Math.max(cap, Math.min(w, MIN_COL))))
  const sum = (ws: number[]) => ws.reduce((a, b) => a + b, 0)
  if (sum(at(MIN_COL)) >= avail) return at(MIN_COL)
  // The largest cap that still fits: columns under it keep their width, the rest share what is left.
  let lo = MIN_COL
  let hi = Math.max(...natural)
  while (hi - lo > 0.5) {
    const mid = (lo + hi) / 2
    if (sum(at(mid)) <= avail) lo = mid
    else hi = mid
  }
  const ws = at(Math.floor(lo))
  // Rounding left a little over: the widest column takes it.
  const widest = ws.indexOf(Math.max(...ws))
  ws[widest] += avail - sum(ws)
  return ws
}

export const MAX_BUBBLE_WIDTH = 680

export const COMPACT_BUBBLE = { width: 88, padding: 10 }
export const READING_BUBBLE = { width: 95, padding: 16 }

/** Before measurement, allow for 8px list margins and up to 1px of border on each side. */
export function bubbleRoom(screenW: number, reading = false): number {
  const { width, padding } = reading ? READING_BUBBLE : COMPACT_BUBBLE
  return Math.max(0, Math.floor(Math.min((screenW - 16) * width / 100, MAX_BUBBLE_WIDTH) - 2 * (padding + 1)))
}
