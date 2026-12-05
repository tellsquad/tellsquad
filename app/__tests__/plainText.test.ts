import { plainText } from '../src/markdownParse'

describe('plainText', () => {
  it('keeps the shape of a reply without its markup', () => {
    const md = '## Plan\n\nSome **bold** and `code`.\n\n- one\n- two\n\n1. first\n2. second'
    expect(plainText(md)).toBe('Plan\n\nSome bold and code.\n\n• one\n• two\n\n1. first\n2. second')
  })

  it('writes a table as rows', () => {
    const md = '| 出行日期 | 天气 |\n|---|---|\n| 2024-05-01 | 小雨后 3+ |'
    expect(plainText(md)).toBe('出行日期  |  天气\n2024-05-01  |  小雨后 3+')
  })

  it('keeps code as written', () => {
    expect(plainText('```sh\nls -la\n```')).toBe('ls -la')
  })
})
