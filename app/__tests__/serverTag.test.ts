import { serverTag } from '../src/config'

describe('serverTag', () => {
  it('is short, fixed-length, key-safe and differs between servers', () => {
    const urls = ['https://a.example', 'https://a.example:8443', 'http://a.example', 'https://a.example/x', 'https://bücher.example', 'https://𝔞.example', 'https://𝔟.example']
    const tags = urls.map((u) => serverTag(u))
    for (const t of tags) expect(t).toMatch(/^[0-9a-f]{14}$/)
    expect(new Set(tags).size).toBe(urls.length)
    expect(serverTag('https://a.example')).toBe(serverTag('https://a.example'))
  })
})
