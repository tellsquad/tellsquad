import { fileKind, filterFiles, formatBytes, mimeFor } from '../src/fileBots'

const f = (name: string) => ({ id: name, kind: 'file' as const, name, size: 1, note: null, source: null, createdAt: '2026-11-09T00:00:00Z' })

describe('file bot helpers', () => {
  it('writes sizes the way the mockup shows them', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(88 * 1024)).toBe('88 KB')
    expect(formatBytes(2.1 * 1024 * 1024)).toBe('2.1 MB')
    expect(formatBytes(48 * 1024 * 1024)).toBe('48 MB')
    expect(formatBytes(1024 * 1024)).toBe('1 MB')
    expect(formatBytes(-1)).toBe('0 B')
  })
  it('finds files by every word typed, in any order', () => {
    const files = [f('Sales report 2024.pdf'), f('Invoices Oct.xlsx'), f('report draft.docx')]
    expect(filterFiles(files, 'report').map((x) => x.name)).toEqual(['Sales report 2024.pdf', 'report draft.docx'])
    expect(filterFiles(files, '2024 SALES').map((x) => x.name)).toEqual(['Sales report 2024.pdf'])
    expect(filterFiles(files, '  ')).toHaveLength(3)
  })
  it('labels the kind and type from the extension', () => {
    expect(fileKind('site-backup.zip')).toBe('ZIP')
    expect(fileKind('README')).toBe('FILE')
    expect(mimeFor('a.PDF')).toBe('application/pdf')
    expect(mimeFor('a.unknown')).toBe('application/octet-stream')
  })
})
