import { PICTURE_RETRIES, afterPictureError, chatRowKey, filterSaved, isSavedPicture, isUnreadFriend, pictureGaveUp, savedPictureUrl, savedTabOf, whileStarting, withSavedChats } from '../src/savedChat'
import { ApiError } from '../src/api'
import type { FileBot, FileBotFile, Friend, InboxBot } from '../src/types'

const file = (name: string, extra: Partial<FileBotFile> = {}): FileBotFile => ({ id: name, kind: 'file', name, size: 1, note: null, source: null, createdAt: '2026-11-09T00:00:00Z', ...extra })
const note = (text: string, extra: Partial<FileBotFile> = {}): FileBotFile => ({ id: text, kind: 'note', name: '', size: 0, note: text, source: null, createdAt: '2026-11-09T00:00:00Z', ...extra })
const bot = (key: string, at: string | null): InboxBot => ({ key, lastMessage: at ? { text: 'x', at } : null }) as unknown as InboxBot
const fb = (id: string, at: string | null, createdAt = '2026-01-01T00:00:00Z'): FileBot =>
  ({ id, name: id, createdAt, last: at ? { kind: 'note', text: 'n', at } : null }) as unknown as FileBot

describe('Saved chat', () => {
  it('stops fetching a picture that downloads but never draws', () => {
    let s = afterPictureError({ uri: 'file://copy', failed: false, tries: 0 })
    // The first time: fetched again at once, the phone had cleared its copy.
    expect(s).toEqual({ uri: null, failed: false, tries: 3 })
    let downloads = 1
    while (!pictureGaveUp(s) && downloads < 100) {
      // Each later download draws no picture either.
      s = afterPictureError({ ...s, uri: 'file://copy', failed: false })
      expect(s.failed).toBe(true)
      downloads++
    }
    expect(downloads).toBeLessThanOrEqual(5)
    expect(s.tries).toBeGreaterThanOrEqual(PICTURE_RETRIES)
    // A bot still turning on (failed downloads, one try each) keeps its full minute.
    expect(pictureGaveUp({ uri: null, failed: true, tries: PICTURE_RETRIES - 1 })).toBe(false)
  })
  it('sorts items into the Media, Files and Links tabs', () => {
    expect(savedTabOf(file('chart.PNG'))).toBe('media')
    expect(savedTabOf(file('report.pdf'))).toBe('files')
    expect(savedTabOf(note('see https://example.com/a'))).toBe('links')
    expect(savedTabOf(note('just a thought'))).toBeNull()
    expect(isSavedPicture(note('a.png'))).toBe(false)
  })
  it('filters by tab and by every word typed, including where it was saved from', () => {
    const items = [file('Invoice.pdf'), file('scan.jpg', { source: 'OpenClaw 40816' }), note('packing list notes'), note('docs https://x.dev')]
    expect(filterSaved(items, 'all', '').length).toBe(4)
    expect(filterSaved(items, 'files', '').map((i) => i.id)).toEqual(['Invoice.pdf'])
    expect(filterSaved(items, 'all', 'PACKING').map((i) => i.id)).toEqual(['packing list notes'])
    expect(filterSaved(items, 'all', '40816').map((i) => i.id)).toEqual(['scan.jpg'])
    expect(filterSaved(items, 'links', 'docs').map((i) => i.id)).toEqual(['docs https://x.dev'])
  })
  it('places Saved chats among the bots by their newest item, after pinned bots', () => {
    const bots = [bot('pin', '2026-11-01T00:00:00Z'), bot('a', '2026-11-09T10:00:00Z'), bot('b', '2026-11-08T00:00:00Z'), bot('c', null)]
    const rows = withSavedChats(bots, ['pin'], [fb('old', '2026-11-07T00:00:00Z'), fb('new', '2026-11-09T12:00:00Z')])
    expect(rows.map(chatRowKey)).toEqual(['pin', 'saved:new', 'a', 'b', 'saved:old', 'c'])
  })
  it('places an empty Saved chat by when it was made, and after every bot when none has messages', () => {
    const rows = withSavedChats([bot('a', null)], [], [fb('empty', null, '2026-11-09T00:00:00Z')])
    expect(rows.map((r) => r.kind)).toEqual(['saved', 'bot'])
    expect(withSavedChats([], [], [fb('x', null)]).length).toBe(1)
  })
  it('reads a picture small for the bubble and whole for full screen', () => {
    expect(savedPictureUrl('b1', 'f1', 720)).toMatch(/\/api\/mobile\/file-bots\/b1\/files\/f1\/content\?w=720$/)
    expect(savedPictureUrl('b1', 'f1')).toMatch(/\/content$/)
  })
  it('waits while the host bot turns on, and gives up on any other error', async () => {
    let calls = 0
    const waits: number[] = []
    const value = await whileStarting(
      async () => {
        calls++
        if (calls < 3) throw new ApiError(409, 'host_starting', 'starting')
        return 'ok'
      },
      () => waits.push(calls),
      0,
    )
    expect(value).toBe('ok')
    expect(waits).toEqual([1, 2])
    await expect(whileStarting(async () => { throw new ApiError(404, 'not_found', 'gone') }, () => undefined, 0)).rejects.toThrow('gone')
  })
})

describe('splitNote', () => {
  const { splitNote } = require('../src/savedChat') as typeof import('../src/savedChat')
  it('keeps a short note whole', () => {
    expect(splitNote('  hello  ')).toEqual(['hello'])
    expect(splitNote('   ')).toEqual([])
  })
  it('splits a long message into pieces under the limit, nothing lost', () => {
    const text = Array.from({ length: 30 }, (_, i) => `line ${i} ${'x'.repeat(40)}`).join('\n')
    const pieces = splitNote(text, 200)
    expect(pieces.every((p) => p.length <= 200)).toBe(true)
    expect(pieces.join('\n')).toBe(text)
  })
  it('cuts a message with no breaks at the limit', () => {
    const pieces = splitNote('a'.repeat(450), 200)
    expect(pieces.map((p) => p.length)).toEqual([200, 200, 50])
  })
  it('lets the stored picture flag decide over the name', () => {
    const { isSavedPicture } = require('../src/savedChat') as typeof import('../src/savedChat')
    const base = { id: 'x', kind: 'file' as const, size: 1, note: null, source: null, createdAt: '' }
    expect(isSavedPicture({ ...base, name: 'report.jpg', picture: false })).toBe(false)
    expect(isSavedPicture({ ...base, name: 'scan', picture: true })).toBe(true)
  })

  const friend = (userId: string, at: string | null, mine = false): Friend => ({
    userId,
    name: userId,
    handle: `${userId}1234`,
    groupId: `g-${userId}`,
    lastMessage: at ? { text: 'hi', at, mine, attachmentName: null } : null,
  })
  it('places friends\' chats among the bots by their newest line, and leaves out a friend never written to', () => {
    const bots = [bot('a', '2026-11-09T10:00:00Z'), bot('b', '2026-11-08T00:00:00Z')]
    const rows = withSavedChats(bots, [], [], [friend('ann', '2026-11-09T11:00:00Z'), friend('bo', '2026-11-08T05:00:00Z'), friend('cy', null)])
    expect(rows.map(chatRowKey)).toEqual(['friend:ann', 'a', 'friend:bo', 'b'])
  })
  it('counts a friend\'s chat unread only for their newer line', () => {
    const f = friend('ann', '2026-11-09T11:00:00Z')
    expect(isUnreadFriend(f, {})).toBe(true)
    expect(isUnreadFriend(f, { 'g-ann': Date.parse('2026-11-09T11:00:00Z') })).toBe(false)
    expect(isUnreadFriend(f, { 'g-ann': Date.parse('2026-11-09T10:00:00Z') })).toBe(true)
    expect(isUnreadFriend(friend('me', '2026-11-09T11:00:00Z', true), {})).toBe(false)
    expect(isUnreadFriend(friend('none', null), {})).toBe(false)
  })
})
