import { MAX_SEND_TEXT } from '../src/api'
import { shareTaskOutside, taskShareDraft, taskShareText, type TaskShareIo } from '../src/taskShare'
import type { GroupCheck } from '../src/types'

const task = (over: Partial<GroupCheck> = {}): GroupCheck => ({
  id: 'check-secret-id',
  code: 'secret-code',
  kind: 'todo',
  text: '  Buy salmon  ',
  messageId: 'message-secret-id',
  by: 'Sam',
  createdAt: '2026-11-20T09:00:00.000Z',
  done: false,
  doneAt: null,
  people: [{ userId: 'u1', name: 'Sam', me: true, acked: true }, { userId: 'u2', name: 'Ana', me: false, acked: false }],
  mine: true,
  canRemove: true,
  assignee: { userId: 'u2', name: 'Ana', me: false },
  dueAt: '2026-11-21T08:00:00.000Z',
  ...over,
})

const io = (over: Partial<TaskShareIo> = {}): TaskShareIo => ({
  platform: 'android',
  share: jest.fn(async () => true),
  copy: jest.fn(async () => undefined),
  notice: jest.fn(),
  ...over,
})

describe('task sharing payload', () => {
  it('carries only the task text, with no source identity, ids, members or progress', () => {
    const check = task()
    expect(taskShareText(check)).toBe('Buy salmon')
    expect(taskShareDraft(check)).toEqual({ parts: { text: 'Buy salmon', files: [] }, from: '' })
    expect(JSON.stringify(taskShareDraft(check))).not.toContain('secret')
    expect(JSON.stringify(taskShareDraft(check))).not.toContain('Ana')
    expect(JSON.stringify(taskShareDraft(check))).not.toContain('Sam')
  })
  it('has no draft for blank text, so nothing can be sent by accident', () => {
    expect(taskShareText(task({ text: '   ' }))).toBe('')
    expect(taskShareDraft(task({ text: '' }))).toBeNull()
  })
  it('fits the chat text limit without losing the end', () => {
    const long = task({ text: 'x'.repeat(MAX_SEND_TEXT + 20) })
    const draft = taskShareDraft(long)
    expect(draft?.parts.text).toHaveLength(MAX_SEND_TEXT)
    expect(draft?.parts.text.endsWith('…')).toBe(true)
  })
})

describe('sharing a task outside Bot Inbox', () => {
  it('uses the native share sheet after the person picks it', async () => {
    const deps = io()
    expect(await shareTaskOutside(task(), deps)).toBe('shared')
    expect(deps.share).toHaveBeenCalledWith('Buy salmon')
    expect(deps.copy).not.toHaveBeenCalled()
    expect(deps.notice).not.toHaveBeenCalled()
  })
  it('copies the text when the native share sheet fails or is unavailable', async () => {
    const deps = io({ share: jest.fn(async () => false) })
    expect(await shareTaskOutside(task(), deps)).toBe('copied')
    expect(deps.copy).toHaveBeenCalledWith('Buy salmon')
    expect(deps.notice).toHaveBeenCalledTimes(1)
  })
  it('copies on web and desktop instead of calling a share sheet', async () => {
    const deps = io({ platform: 'web' })
    expect(await shareTaskOutside(task(), deps)).toBe('copied')
    expect(deps.share).not.toHaveBeenCalled()
    expect(deps.copy).toHaveBeenCalledWith('Buy salmon')
    expect(deps.notice).toHaveBeenCalledTimes(1)
  })
  it('does nothing for an empty task', async () => {
    const deps = io()
    expect(await shareTaskOutside(task({ text: ' ' }), deps)).toBe('empty')
    expect(deps.share).not.toHaveBeenCalled()
    expect(deps.copy).not.toHaveBeenCalled()
    expect(deps.notice).not.toHaveBeenCalled()
  })
})
