import { pollBackoffMs, retryDelayMs } from '../src/retry'

describe('retrying a failed load', () => {
  it('keeps trying every 8 seconds while there is no connection', () => {
    expect([1, 2, 9, 500].map((n) => retryDelayMs(0, n))).toEqual([8000, 8000, 8000, 8000])
  })
  it('backs off when the server answers with an error, up to a minute', () => {
    expect([1, 2, 3, 4, 5, 50].map((n) => retryDelayMs(500, n))).toEqual([8000, 16000, 32000, 60000, 60000, 60000])
    expect(retryDelayMs(429, 2)).toBe(16000)
  })
  it('stops for an answer that asking again will not change', () => {
    expect([403, 404, 410].map((s) => retryDelayMs(s, 1))).toEqual([null, null, null])
  })
})

describe('pollBackoffMs', () => {
  it('leaves a working poll alone and slows a failing one, up to half a minute', () => {
    expect(pollBackoffMs(0)).toBe(0)
    expect([1, 2, 3, 4].map(pollBackoffMs)).toEqual([2000, 4000, 8000, 16000])
    expect(pollBackoffMs(5)).toBe(30000)
    expect(pollBackoffMs(500)).toBe(30000)
  })
})
