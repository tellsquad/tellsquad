jest.mock('../modules/share-intake', () => ({ ShareIntake: { shareMaxBytes: 100 * 1024 * 1024 - 256 * 1024, addListener: jest.fn() } }))

import { toIncoming } from '../src/share'

describe('share limit from the APK', () => {
  it('names the 100 MB limit an APK from 0.7.2 copies', () => {
    const s = toIncoming({ text: null, subject: null, skipped: 0, files: [{ name: 'huge.mov', type: 'video/quicktime', size: 200e6, uri: null, tooLarge: true }] })
    expect(s?.limitMb).toBe(100)
    expect(s?.tooLarge).toEqual(['huge.mov'])
  })
})
