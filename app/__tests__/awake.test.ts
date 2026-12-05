import { appAwake } from '../src/awake'

describe('appAwake', () => {
  it('pauses list polling only for a phone app in the background', () => {
    expect(appAwake('active', 'android')).toBe(true)
    // A system dialog or the app switcher: still on screen.
    expect(appAwake('inactive', 'ios')).toBe(true)
    expect(appAwake('background', 'android')).toBe(false)
    expect(appAwake('background', 'ios')).toBe(false)
    expect(appAwake('background', 'web')).toBe(true)
  })
})
