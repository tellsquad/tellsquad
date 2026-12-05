/**
 * The arithmetic of stepping through a chat's pictures in the image viewer, kept
 * apart from the gesture and React code so it can be tested.
 */

/** A picture in a chat: which message holds it, and where in that message (0 = its attachment, 1+ = MEDIA: files). */
export type GalleryPlace = { key: string; messageId: string; sub: number }

/** The key a picture is registered under: one per message and place in it. */
export function galleryKey(messageId: string, sub: number): string {
  return `${messageId}#${sub}`
}

/**
 * The pictures oldest first, as the chat reads top to bottom. `order` is the chat's
 * message ids oldest first; a picture whose message is not in it (yet) goes last.
 */
export function galleryOrder<T extends GalleryPlace>(entries: readonly T[], order: readonly string[]): T[] {
  const at = new Map(order.map((id, i) => [id, i]))
  const pos = (e: T) => at.get(e.messageId) ?? Number.MAX_SAFE_INTEGER
  return [...entries].sort((a, b) => pos(a) - pos(b) || a.sub - b.sub || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** A drag at least this far, or this share of the screen width if that is more, turns the page. */
export const SWIPE_MIN = 60
export const SWIPE_SHARE = 0.18

/**
 * Where a finished one-finger drag on an unzoomed picture goes: 1 = the next (newer)
 * picture, -1 = the previous (older) one, 0 = stay. The picture follows the finger,
 * so dragging it left brings in the next one. A mostly vertical drag never turns.
 */
export function swipeStep(dx: number, dy: number, width: number, hasPrev: boolean, hasNext: boolean): -1 | 0 | 1 {
  if (Math.abs(dx) <= Math.abs(dy)) return 0
  if (Math.abs(dx) < Math.max(SWIPE_MIN, width * SWIPE_SHARE)) return 0
  if (dx < 0) return hasNext ? 1 : 0
  return hasPrev ? -1 : 0
}

/**
 * How far the picture moves with the finger during a drag: all the way when there is a
 * picture to bring in on that side, a third of the way (a rubber band) at either end.
 */
export function dragOffset(dx: number, hasPrev: boolean, hasNext: boolean): number {
  if (dx < 0 && !hasNext) return dx / 3
  if (dx > 0 && !hasPrev) return dx / 3
  return dx
}
