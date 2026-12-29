import { MIN_COL, bubbleRoom, fitWidths, naturalWidths, textUnits } from '../src/tableLayout'

const sum = (ws: number[]) => ws.reduce((a, b) => a + b, 0)

describe('table layout', () => {
  it('counts Chinese characters as twice a Latin letter', () => {
    expect(textUnits('abc')).toBe(3)
    expect(textUnits('博物馆')).toBe(6)
    expect(textUnits('小雨后 3+')).toBe(9)
  })

  it('gives a Chinese column room for its text', () => {
    const [date, finding] = naturalWidths([
      ['出行日期', '行程安排'],
      ['2024-05-01', '下午去博物馆'],
    ])
    expect(finding).toBeGreaterThan(date)
    expect(finding).toBeGreaterThanOrEqual(16 + 7.6 * 12 - 1)
  })

  it('leaves a table that fits alone', () => {
    expect(fitWidths([80, 100], 300)).toEqual([80, 100])
    expect(fitWidths([80, 100], 0)).toEqual([80, 100])
  })

  it('narrows the widest columns to fit, never below the minimum', () => {
    const ws = fitWidths([120, 200, 320], 400)
    // Exactly the room it has, so the bubble around it keeps its width.
    expect(sum(ws)).toBeCloseTo(400, 6)
    expect(ws[0]).toBe(120)
    expect(Math.min(...ws)).toBeGreaterThanOrEqual(MIN_COL)
  })

  it('keeps every column readable and scrolls when it cannot fit', () => {
    const ws = fitWidths([200, 200, 200, 200, 200, 200], 300)
    expect(ws.every((w) => w === MIN_COL)).toBe(true)
    expect(sum(ws)).toBeGreaterThan(300)
  })

  it('fills a fractional width exactly', () => {
    expect(sum(fitWidths([200, 200], 250.67))).toBeCloseTo(250.67, 6)
  })

  it('never widens a column that is already narrow', () => {
    expect(fitWidths([50, 400], 200)[0]).toBe(50)
  })
})

describe('bubbleRoom', () => {
  it('accounts for the wider reply and its inset on phones and desktops', () => {
    expect(bubbleRoom(393, true)).toBe(324)
    expect(bubbleRoom(1000, true)).toBe(646)
  })

  it('keeps report columns readable and scrollable on a phone before measurement', () => {
    const room = bubbleRoom(393)
    expect(room).toBe(309)
    // A wide report table: unfitted it was ~520 px wide and its last column was cut off.
    const natural = naturalWidths([
      ['Last week', 'Plan A · Monthly billing', 'Plan B · Annual billing'],
      ['Clicked upgrade', '0', '0'],
    ])
    expect(natural.reduce((a, b) => a + b, 0)).toBeGreaterThan(room)
    expect(fitWidths(natural, room).reduce((a, b) => a + b, 0)).toBeGreaterThan(room)
    expect(bubbleRoom(0)).toBe(0)
  })
})
