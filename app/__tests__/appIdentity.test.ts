import { isOlderVersion, legacyApp } from '../src/appIdentity'

describe('which app this is (Bot Inbox renamed Tellsquad at 0.7.0)', () => {
  it('compares versions', () => {
    expect(isOlderVersion('0.6.0', '0.7.0')).toBe(true)
    expect(isOlderVersion('0.5.27', '0.7.0')).toBe(true)
    expect(isOlderVersion('0.7.0', '0.7.0')).toBe(false)
    expect(isOlderVersion('0.10.0', '0.7.0')).toBe(false)
    expect(isOlderVersion('nonsense', '0.7.0')).toBe(false)
  })

  it('old phone builds are the legacy app; Tellsquad, the Mac and dev builds are not', () => {
    expect(legacyApp('0.6.0', 'android')).toBe(true)
    expect(legacyApp('0.6.0', 'ios')).toBe(true)
    expect(legacyApp('0.7.0', 'android')).toBe(false)
    expect(legacyApp('0.6.0', 'web')).toBe(false)
    expect(legacyApp(null, 'android')).toBe(false)
  })
})
