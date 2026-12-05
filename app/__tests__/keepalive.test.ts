jest.mock('../modules/inbox-keepalive', () => ({ InboxKeepalive: null }))
import { keepaliveDefault } from '../src/keepalive'

describe('keep-alive default', () => {
  it('is on in mainland China time zones and when Google push failed', () => {
    expect(keepaliveDefault(false, 'Asia/Shanghai')).toBe(true)
    expect(keepaliveDefault(false, 'PRC')).toBe(true)
    expect(keepaliveDefault(true, 'Europe/London')).toBe(true)
  })
  it('is off elsewhere when Google push works', () => {
    expect(keepaliveDefault(false, 'Europe/London')).toBe(false)
    expect(keepaliveDefault(false, 'Asia/Hong_Kong')).toBe(false)
    expect(keepaliveDefault(false, null)).toBe(false)
  })
})
