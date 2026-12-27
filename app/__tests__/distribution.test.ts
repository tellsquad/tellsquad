import { isPlayChannel } from '../src/distribution'

describe('Play build detection', () => {
  it('is the Android build on the "play" channel only', () => {
    expect(isPlayChannel('android', 'play')).toBe(true)
    expect(isPlayChannel('android', 'preview')).toBe(false)
    expect(isPlayChannel('android', null)).toBe(false)
    expect(isPlayChannel('ios', 'play')).toBe(false)
    expect(isPlayChannel('web', 'play')).toBe(false)
  })
})
