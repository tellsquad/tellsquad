import { splitMediaLines } from '../src/mediaLines'

describe('splitMediaLines', () => {
  it('names MEDIA files and drops their lines', () => {
    expect(splitMediaLines('Here you go:\n  MEDIA:/opt/data/cache/portrait.png\n')).toEqual({ files: [{ value: '/opt/data/cache/portrait.png', name: 'portrait.png' }], rest: 'Here you go:' })
  })
  it('leaves MEDIA lines inside a code block alone', () => {
    const t = 'Use it like:\n```\nMEDIA:/workspace/example.pdf\n```'
    expect(splitMediaLines(t)).toEqual({ files: [], rest: t })
    const tilde = 'Use it like:\n~~~\nMEDIA:/workspace/example.pdf\n~~~'
    expect(splitMediaLines(tilde)).toEqual({ files: [], rest: tilde })
    const nested = 'Example:\n````\n'+'```'+'\nMEDIA:/a.pdf\n'+'```'+'\nMEDIA:/b.pdf\n````\nMEDIA:/real/c.pdf'
    expect(splitMediaLines(nested).files.map((f) => f.name)).toEqual(['c.pdf'])
  })
  it('names an https file without its query string', () => {
    expect(splitMediaLines('MEDIA:https://cdn.example.com/a%20b.png?sig=1').files).toEqual([{ value: 'https://cdn.example.com/a%20b.png?sig=1', name: 'a b.png' }])
  })
  it('leaves plain text alone', () => {
    expect(splitMediaLines('no files here')).toEqual({ files: [], rest: 'no files here' })
  })

  it('names a gateway picture from its fragment', () => {
    const v = '/api/chat/media/outgoing/agent%3Amain%3Awebchat-1/ecbd7f68/full#image-1.png'
    expect(splitMediaLines(`Here's your red square.\nMEDIA:${v}`)).toEqual({ files: [{ value: v, name: 'image-1.png' }], rest: "Here's your red square." })
  })
})
