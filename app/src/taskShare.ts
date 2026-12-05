import { MAX_SEND_TEXT } from './api'
import type { SaveParts } from './saveToSaved'
import type { GroupCheck } from './types'

export interface TaskShareDraft {
  parts: SaveParts
  from: string
}

export function taskShareText(check: Pick<GroupCheck, 'text'>): string {
  const text = check.text.trim()
  if (!text) return ''
  return text.length > MAX_SEND_TEXT ? `${text.slice(0, MAX_SEND_TEXT - 1)}…` : text
}

export function taskShareDraft(check: Pick<GroupCheck, 'text'>): TaskShareDraft | null {
  const text = taskShareText(check)
  return text ? { parts: { text, files: [] }, from: '' } : null
}

export interface TaskShareIo {
  platform: string
  share: (text: string) => Promise<boolean>
  copy: (text: string) => Promise<void>
  notice: () => void
}

export type TaskShareResult = 'empty' | 'shared' | 'copied'

export async function shareTaskOutside(check: Pick<GroupCheck, 'text'>, io: TaskShareIo): Promise<TaskShareResult> {
  const text = taskShareText(check)
  if (!text) return 'empty'
  if (io.platform !== 'web') {
    const shared = await io.share(text).catch(() => false)
    if (shared) return 'shared'
  }
  await io.copy(text)
  io.notice()
  return 'copied'
}
