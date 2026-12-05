import { clampOffset, MAX_ZOOM, pinchZoom } from '../src/zoom'

describe('pinchZoom', () => {
  it('follows how far apart the fingers move, within limits', () => {
    expect(pinchZoom(1, 100, 200)).toBe(2)
    expect(pinchZoom(2, 100, 150)).toBe(3)
    expect(pinchZoom(1, 100, 50)).toBe(1)
    expect(pinchZoom(2, 10, 1000)).toBe(MAX_ZOOM)
    expect(pinchZoom(2, 0, 50)).toBe(2)
  })
})

describe('clampOffset', () => {
  it('keeps a zoomed picture covering the screen, and centred at full view', () => {
    expect(clampOffset(500, -500, 2, 400, 800)).toEqual({ x: 200, y: -400 })
    expect(clampOffset(50, 30, 2, 400, 800)).toEqual({ x: 50, y: 30 })
    expect(clampOffset(50, 30, 1, 400, 800)).toEqual({ x: 0, y: 0 })
  })
})
