jest.mock('../modules/share-intake', () => ({ ShareIntake: null }))
import { checkShare, clearShare, currentShare, deliverShare, dropShare, startShare, shareFileName, shareTargets, shareText, takeDelivery, toIncoming } from '../src/share'
import type { FileBot, GroupListItem, InboxBot } from '../src/types'

const bot = (key: string, type: InboxBot['type'], at: string | null, extra: Partial<InboxBot> = {}): InboxBot =>
  ({ key, type, name: key, chattable: true, sourceType: 'instance', avatarLetter: 'B', color: '', lastMessage: at ? { text: '', at } : null, ...extra }) as InboxBot
const group = (id: string, at: string): GroupListItem => ({ id, name: id, members: [], frontDoor: null, lastMessage: { text: '', speaker: '', at }, running: false })

describe('shareText', () => {
  it('keeps a page title with a shared link', () => {
    expect(shareText('https://example.com/a', 'Example page')).toBe('Example page\nhttps://example.com/a')
  })
  it('uses the text alone when it is not just a link', () => {
    expect(shareText('Look at this https://x.com', 'Title')).toBe('Look at this https://x.com')
    expect(shareText(null, 'Only a subject')).toBe('Only a subject')
    expect(shareText('  ', null)).toBe('')
  })
})

describe('toIncoming', () => {
  it('splits sendable files from ones left out', () => {
    const s = toIncoming({
      text: null,
      subject: null,
      skipped: 2,
      files: [
        { name: 'a.pdf', type: 'application/pdf', size: 10, uri: 'file:///c/a.pdf', tooLarge: false },
        { name: 'big.mp4', type: 'video/mp4', size: 99e6, uri: null, tooLarge: true },
        { name: 'gone.txt', type: 'text/plain', size: null, uri: null, tooLarge: false },
      ],
    })
    expect(s).toEqual({ files: [{ uri: 'file:///c/a.pdf', name: 'a.pdf', type: 'application/pdf', size: 10 }], text: '', tooLarge: ['big.mp4'], limitMb: 10, failed: ['gone.txt'], skipped: 2 })
  })
  it('is null for an empty share', () => {
    expect(toIncoming({ text: '', subject: null, files: [], skipped: 0 })).toBeNull()
  })
})

describe('shareTargets', () => {
  const bots = [
    bot('instance:h', 'hermes', '2026-11-07T10:00:00Z'),
    bot('inbox:w', 'inbox_bot', '2026-11-07T12:00:00Z', { sourceType: 'inbox_bot' }),
    bot('inbox_bot:x', 'inbox_bot', '2026-11-07T09:00:00Z', { sourceType: 'inbox_bot' }),
    bot('inbox_bot:nohook', 'inbox_bot', '2026-11-07T14:00:00Z', { sourceType: 'inbox_bot', chattable: false }),
    bot('coding_workspace:c', 'coding_workspace', '2026-11-07T13:00:00Z'),
    bot('instance:off', 'openclaw', null, { chattable: false }),
  ]
  const groups = [group('g1', '2026-11-07T11:00:00Z')]
  it('offers every chat for text, newest first, never coding workspaces', () => {
    expect(shareTargets(bots, groups, 0).map((x) => x.key)).toEqual(['inbox:w', 'g1', 'instance:h', 'inbox_bot:x'])
  })
  it('offers only bots with a file route and groups for files', () => {
    expect(shareTargets(bots, groups, 1).map((x) => x.key)).toEqual(['coding_workspace:c', 'g1', 'instance:h', 'inbox_bot:x'])
    expect(shareTargets(bots, groups, 2).map((x) => x.key)).toEqual(['g1', 'instance:h', 'inbox_bot:x'])
  })
  it('offers an external bot for files only when it has a webhook', () => {
    expect(shareTargets(bots, groups, 3).map((x) => x.key)).not.toContain('inbox_bot:nohook')
  })
  it('puts the Saved chats first, for files and text alike', () => {
    const saved = [
      { id: 's-old', name: 'Old', createdAt: '2026-11-01T00:00:00Z', last: null },
      { id: 's-new', name: 'Saved', createdAt: '2026-11-01T00:00:00Z', last: { kind: 'file', text: 'a.csv', at: '2026-11-07T09:00:00Z' } },
    ] as unknown as FileBot[]
    expect(shareTargets(bots, groups, 2, saved).map((x) => `${x.kind}:${x.key}`)).toEqual(['saved:s-new', 'saved:s-old', 'group:g1', 'chat:instance:h', 'chat:inbox_bot:x'])
    expect(shareTargets(bots, groups, 0, saved)[0].kind).toBe('saved')
  })
})

describe('delivery', () => {
  it('is taken once by the chat it was sent to', () => {
    deliverShare('chat:instance:h', { files: [], text: 'hi' })
    expect(takeDelivery('group:instance:h')).toBeNull()
    expect(takeDelivery('chat:instance:h')).toEqual({ files: [], text: 'hi' })
    expect(takeDelivery('chat:instance:h')).toBeNull()
  })
  it('finds no share on a build without the module', async () => {
    await expect(checkShare()).resolves.toBe(false)
  })
})

describe('shareFileName', () => {
  it('decodes a name taken from a URL', () => {
    expect(shareFileName('Monthly%20Statement_1700000000000.csv')).toBe('Monthly Statement_1700000000000.csv')
  })
  it('keeps names it cannot or should not decode', () => {
    expect(shareFileName('report 100%.pdf')).toBe('report 100%.pdf')
    expect(shareFileName('a%2Fb.txt')).toBe('a%2Fb.txt')
    expect(shareFileName('plain.txt')).toBe('plain.txt')
  })
})

describe('dropShare', () => {
  const realRevoke = URL.revokeObjectURL
  let revoked: string[] = []
  beforeEach(() => {
    revoked = []
    URL.revokeObjectURL = (u: string) => void revoked.push(u)
  })
  afterAll(() => {
    URL.revokeObjectURL = realRevoke
  })

  it('frees the Mac app\'s in-memory copies when "Send to…" is backed out of', () => {
    startShare([
      { uri: 'blob:app/1', name: 'a.pdf', type: 'application/pdf', size: 10 },
      { uri: 'file:///cache/b.pdf', name: 'b.pdf', type: 'application/pdf', size: 10 },
    ])
    dropShare(currentShare())
    expect(revoked).toEqual(['blob:app/1'])
    expect(currentShare()).toBeNull()
  })

  it('frees only the share that screen held, and leaves a newer one waiting', () => {
    startShare([{ uri: 'blob:app/old', name: 'a.pdf', type: 'application/pdf', size: 10 }])
    const first = currentShare()
    startShare([{ uri: 'blob:app/new', name: 'b.pdf', type: 'application/pdf', size: 10 }])
    dropShare(first)
    expect(revoked).toEqual(['blob:app/old'])
    expect(currentShare()?.files[0].uri).toBe('blob:app/new')
    clearShare()
  })
})
