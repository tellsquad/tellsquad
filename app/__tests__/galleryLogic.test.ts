import { dragOffset, galleryKey, galleryOrder, swipeStep } from '../src/galleryLogic'

const pic = (messageId: string, sub = 0) => ({ key: galleryKey(messageId, sub), messageId, sub })

describe('galleryOrder', () => {
  it('puts the pictures in chat order, oldest first', () => {
    const order = ['m1', 'm2', 'm3']
    const out = galleryOrder([pic('m3'), pic('m1'), pic('m2')], order)
    expect(out.map((e) => e.messageId)).toEqual(['m1', 'm2', 'm3'])
  })

  it('keeps the pictures of one message in their own order', () => {
    const out = galleryOrder([pic('m1', 2), pic('m2'), pic('m1', 0), pic('m1', 1)], ['m1', 'm2'])
    expect(out.map((e) => e.key)).toEqual(['m1#0', 'm1#1', 'm1#2', 'm2#0'])
  })

  it('puts a picture whose message is not listed yet last', () => {
    const out = galleryOrder([pic('local-1'), pic('m2'), pic('m1')], ['m1', 'm2'])
    expect(out.map((e) => e.messageId)).toEqual(['m1', 'm2', 'local-1'])
  })

  it('does not change the list it is given', () => {
    const entries = [pic('m2'), pic('m1')]
    galleryOrder(entries, ['m1', 'm2'])
    expect(entries.map((e) => e.messageId)).toEqual(['m2', 'm1'])
  })
})

describe('swipeStep', () => {
  const W = 400
  it('goes to the next picture on a drag to the left', () => {
    expect(swipeStep(-120, 10, W, true, true)).toBe(1)
  })

  it('goes to the previous picture on a drag to the right', () => {
    expect(swipeStep(120, -10, W, true, true)).toBe(-1)
  })

  it('stays on a short drag', () => {
    expect(swipeStep(-50, 0, W, true, true)).toBe(0)
    // 18% of a wide screen is more than the 60 px floor.
    expect(swipeStep(-150, 0, 1000, true, true)).toBe(0)
    expect(swipeStep(-190, 0, 1000, true, true)).toBe(1)
  })

  it('stays on a mostly vertical drag', () => {
    expect(swipeStep(-100, 140, W, true, true)).toBe(0)
  })

  it('stays at either end', () => {
    expect(swipeStep(-200, 0, W, true, false)).toBe(0)
    expect(swipeStep(200, 0, W, false, true)).toBe(0)
  })
})

describe('dragOffset', () => {
  it('follows the finger when there is a picture on that side', () => {
    expect(dragOffset(-90, true, true)).toBe(-90)
    expect(dragOffset(90, true, false)).toBe(90)
  })

  it('moves a third as far at either end', () => {
    expect(dragOffset(-90, true, false)).toBe(-30)
    expect(dragOffset(90, false, true)).toBe(30)
  })
})
