import { filesFromList } from '../src/webFileIntake'

describe('filesFromList', () => {
  const realCreate = URL.createObjectURL
  beforeAll(() => {
    let n = 0
    URL.createObjectURL = () => `blob:test/${++n}`
  })
  afterAll(() => {
    URL.createObjectURL = realCreate
  })
  const file = (name: string, type: string, size: number) => ({ name, type, size }) as unknown as File

  it('keeps real file names and sizes', () => {
    const out = filesFromList([file('report.pdf', 'application/pdf', 1234)], 1)
    expect(out).toEqual([{ uri: 'blob:test/1', name: 'report.pdf', type: 'application/pdf', size: 1234 }])
  })

  it('names a pasted screenshot by date, one per file', () => {
    const out = filesFromList([file('image.png', 'image/png', 10), file('', 'image/jpeg', 20)], 99)
    expect(out.map((f) => f.name)).toEqual(['pasted-99-1.png', 'pasted-99-2.jpg'])
  })

  it('returns nothing for a text paste', () => {
    expect(filesFromList(null)).toEqual([])
    expect(filesFromList([])).toEqual([])
  })

  it('gives an unknown type a safe default', () => {
    expect(filesFromList([file('notes', '', 5)], 1)[0].type).toBe('application/octet-stream')
  })
})
