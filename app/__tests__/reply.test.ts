import { directQuoteTarget, directReplyLinks, groupQuoteTarget, groupReplyLinks } from '../src/chatGroups'
import type { ChatMessage, GroupMessage } from '../src/types'
import { replyBody, replyTarget, splitReply, withReply } from '../src/reply'

describe('reply', () => {
  it('quotes a message on one short line', () => {
    const t = replyTarget('Hermes-41777', '完成了，周报已生成。\n\n**合计**5页')
    expect(t).toEqual({ name: 'Hermes-41777', excerpt: '完成了，周报已生成。 合计 5页' })
  })

  it('cuts a long message and keeps a file-only message by name', () => {
    expect(replyTarget('Bot', 'x'.repeat(400)).excerpt).toHaveLength(160)
    expect(replyTarget('You', '', 'cover.jpg').excerpt).toBe('📎 cover.jpg')
    expect(replyTarget('@Alice', '', 'notes-@Bob.pdf').excerpt).toBe('📎 notes- Bob.pdf')
  })

  it('drops @ from the quoted words so a group quote addresses only its author', () => {
    expect(replyTarget('@Writer', 'ask @Hermes about it').excerpt).toBe('ask Hermes about it')
    expect(splitReply(withReply(replyTarget('@Writer', 'x'), 'y'))?.quote.name).toBe('@Writer')
  })

  it('reads back what it wrote', () => {
    const t = replyTarget('Open: Claw\n40194', 'the second chapter')
    const sent = withReply(t, 'make this one longer\nplease')
    expect(sent).toBe('> Open Claw 40194: the second chapter\n\nmake this one longer\nplease')
    expect(splitReply(sent)).toEqual({ quote: { name: 'Open Claw 40194', excerpt: 'the second chapter' }, body: 'make this one longer\nplease' })
  })

  it('leaves ordinary text and markdown quotes alone', () => {
    expect(splitReply('hello')).toBeNull()
    expect(splitReply('> a quote\nmore')).toBeNull()
  })

  it('reads a quote sent with a photo and no words', () => {
    expect(splitReply('> You: 📎 cover.jpg')).toEqual({ quote: { name: 'You', excerpt: '📎 cover.jpg' }, body: '' })
  })

  it('previews the reply words, or who was answered when there are none', () => {
    expect(replyBody('> Hermes-41777: done\n\nmake it longer')).toBe('make it longer')
    expect(replyBody('> @Writer: 📎 a.jpg')).toBe('Replied to Writer')
    expect(replyBody('plain')).toBe('plain')
  })
})

describe('links between quoted group messages', () => {
  const report: GroupMessage = {
    id: 'report', speakerKind: 'bot', speakerName: 'Atlas', speakerMemberId: 'atlas', mine: false,
    status: 'complete', content: '## Release review', attachmentUrl: null, attachmentName: null,
    turnId: null, hop: 0, createdAt: '2026-11-28T12:00:00Z',
  }
  const answer = { ...report, id: 'answer', speakerKind: 'user' as const, speakerName: 'Maya',
    speakerMemberId: null, content: withReply(groupQuoteTarget(report), 'I checked the build.') }

  it('links both ways and previews the latest delivered reply', () => {
    const latest = { ...answer, id: 'latest' }
    const links = groupReplyLinks([report, answer, latest, { ...answer, id: 'pending', status: 'queued' }])
    expect([...links.sourceOf]).toEqual([['answer', 'report'], ['latest', 'report']])
    expect(links.latestFor.get('report')).toBe(latest)
    expect(links.quoteTitle.get('answer')).toBe('Release review')
  })

  it('requires a unique earlier excerpt from that author', () => {
    expect(groupReplyLinks([answer, report]).sourceOf.size).toBe(0)
    expect(groupReplyLinks([report, { ...report, id: 'another' }, answer]).sourceOf.size).toBe(0)
    expect(groupReplyLinks([report, answer, { ...report, id: 'later' }]).sourceOf.get('answer')).toBe('report')
    expect(groupReplyLinks([{ ...report, speakerName: 'Other' }, answer]).sourceOf.size).toBe(0)
  })

  it('keeps unrelated decisions, quoted bot output and viewer-relative quotes unlinked', () => {
    for (const other of [{ ...answer, content: 'Approved.' }, { ...answer, speakerKind: 'bot' as const },
      { ...answer, content: withReply(groupQuoteTarget(report, 'You'), 'yes') }]) {
      expect(groupReplyLinks([report, other]).latestFor.size).toBe(0)
    }
  })
})

it('links an explicitly quoted direct answer both ways and ignores ambiguous or unattributed answers', () => {
  const report: ChatMessage = { id: 'report', content: '## Release notes', role: 'assistant', status: 'complete',
    createdAt: '2026-11-28T14:42:00Z', attachmentUrl: null, attachmentName: null }
  const answer: ChatMessage = { ...report, id: 'answer', role: 'user', content: withReply(directQuoteTarget(report, 'Atlas'), 'Not approved yet.') }
  const links = directReplyLinks([report, answer], 'Atlas')
  expect(links.sourceOf.get('answer')).toBe('report')
  expect(links.latestFor.get('report')).toBe(answer)
  expect(links.quoteTitle.get('answer')).toBe('Release notes')
  expect(directReplyLinks([report, { ...report, id: 'copy' }, answer], 'Atlas').sourceOf.size).toBe(0)
  expect(directReplyLinks([report, { ...answer, content: 'Approved.' }], 'Atlas').sourceOf.size).toBe(0)
})
