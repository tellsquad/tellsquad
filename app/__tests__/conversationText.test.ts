import { canExportMessage, conversationDocument, conversationFilename, conversationNotes, conversationTranscript } from '../src/conversationText'

describe('conversation exports', () => {
  it('preserves chronological text and records attachment names without including bot file paths', () => {
    const output = conversationTranscript([
      { bot: true, speaker: 'Bot', content: 'Done\nMEDIA:/private/notes.pdf\nMEDIA:https://example.test/image?sig=abc#image.png', attachmentName: 'notes.pdf', createdAt: '2026-12-02T12:01:00Z' },
      { bot: false, speaker: 'You', content: '保留原文\nMEDIA:/literal', createdAt: '2026-12-02T12:00:00Z' },
    ], 'Attachment', true)
    expect(output).toBe([
      '## You · 2026-12-02T12:00:00Z', '',
      '保留原文', 'MEDIA:/literal', '',
      '## Bot · 2026-12-02T12:01:00Z', '',
      'Done', 'Attachment · notes.pdf', 'Attachment · image.png',
    ].join('\n'))
  })

  it('excludes unsent and unfinished messages', () => {
    expect(canExportMessage({ id: 'local-123', status: 'complete' })).toBe(false)
    for (const status of ['pending', 'streaming', 'queued']) {
      expect(canExportMessage({ id: 'stored', status })).toBe(false)
    }
    expect(canExportMessage({ id: 'stored', status: 'error' })).toBe(true)
  })

  it('writes edited notes and escapes Markdown metadata', () => {
    expect(conversationDocument('Plan #1', '## Next steps\nSend the revised plan', 'md'))
      .toBe('# Plan \\#1\n\n## Next steps\nSend the revised plan\n')
  })

  it('keeps message-supplied Markdown images and HTML inert in generated documents', () => {
    const line = {
      speaker: 'Bot',
      content: '![image](https://example.test/pixel) <img src="https://example.test/pixel">',
      bot: true,
      attachmentName: '![attachment](https://example.test/file)',
      createdAt: '2026-12-02T12:00:00Z',
    }
    expect(conversationTranscript([line], 'Attachment')).toContain(line.content)
    const escaped = '\\!\\[image\\](https://example.test/pixel) \\<img src="https://example.test/pixel"\\>'
    const markdown = conversationTranscript([line], 'Attachment', true)
    expect(markdown).toContain(escaped)
    expect(markdown).toContain('Attachment · \\!\\[attachment\\](https://example.test/file)')
    expect(conversationNotes([line], 'Selected excerpts')).toContain(escaped)
  })

  it('keeps export filenames encodable and within the filesystem byte limit', () => {
    const name = conversationFilename('🧭'.repeat(70), 'md')
    expect(name).toBe('🧭'.repeat(60) + '.md')
    expect(encodeURIComponent(name)).toHaveLength(723)
    expect(conversationFilename(' 中/文 #1\uD800 ', 'txt')).toBe('中_文 #1.txt')
    expect(conversationFilename(' ', 'txt')).toBe('Tellsquad.txt')
  })

  it('builds an editable draft from distinct text excerpts across the conversation', () => {
    const lines = Array.from({ length: 9 }, (_, index) => ({
      speaker: index % 2 === 0 ? 'Ava' : 'Bot',
      bot: index % 2 === 1,
      content: index === 1 ? 'Message 1\nMEDIA:/private/note.pdf' : `Message ${index}`,
      createdAt: `2026-12-02T12:0${index}:00Z`,
    }))
    const notes = conversationNotes([...lines, lines[0]], 'Selected excerpts')
    expect(notes.split('\n\n')).toHaveLength(7)
    expect(notes).toContain('Ava · Message 0')
    expect(notes).toContain('Ava · Message 8')
    expect(notes).not.toContain('/private/')
    expect(conversationNotes([lines[1]], 'Selected excerpts')).toBe('Selected excerpts\n\n- Bot · Message 1')
  })
})
