/**
 * The arithmetic of the image viewer's pinch and pan, kept apart from the
 * gesture code so it can be tested.
 */

export const MIN_ZOOM = 1
export const MAX_ZOOM = 5
/** Where a double tap zooms to. */
export const TAP_ZOOM = 2.5

export type Point = { pageX: number; pageY: number }

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY)
}

/** The zoom while two fingers move: the zoom they started at, times how far apart they now are. */
export function pinchZoom(startZoom: number, startDistance: number, nowDistance: number): number {
  if (startDistance <= 0) return startZoom
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (startZoom * nowDistance) / startDistance))
}

/**
 * An offset kept within what the zoomed picture covers, so it cannot be dragged
 * off the screen. `w` and `h` are the viewer's size; at zoom 1 there is no room.
 */
export function clampOffset(x: number, y: number, zoom: number, w: number, h: number): { x: number; y: number } {
  const maxX = Math.max(0, (w * (zoom - 1)) / 2)
  const maxY = Math.max(0, (h * (zoom - 1)) / 2)
  return { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) }
}
