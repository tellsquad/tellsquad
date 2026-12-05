jest.mock('../src/cache', () => ({ readCache: () => null, writeCache: () => undefined }))

import { chatReadPoint } from '../src/chatSeen'

describe('chatReadPoint', () => {
  it('reads everything when no reply is being written', () => {
    expect(chatReadPoint([{ role: 'assistant', status: 'complete', createdAt: '2026-11-08T09:00:00Z' }])).toBeNull()
    expect(chatReadPoint([])).toBeNull()
  })
  it('stops just before a reply still being written', () => {
    const at = '2026-11-08T09:05:00Z'
    expect(
      chatReadPoint([
        { role: 'user', status: 'complete', createdAt: '2026-11-08T09:04:59Z' },
        { role: 'assistant', status: 'streaming', createdAt: at },
      ]),
    ).toBe(Date.parse(at) - 1)
  })
})
