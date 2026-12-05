import { API_BASE_URL } from './config'
import { ApiError } from './api'
import { linkParts } from './format'
import type { Friend } from './types'
import type { FileBot, FileBotFile, InboxBot } from './types'

/**
 * A file bot shown as a Saved chat, like Telegram's Saved Messages: notes, links, photos
 * and files you send yourself, newest at the bottom, filtered by kind at the top.
 */

export type SavedTab = 'all' | 'media' | 'files' | 'links'

const PICTURE = /\.(png|jpe?g|gif|webp)$/i

/** Shown in the chat as a picture (the server reads these for the app); other files are rows. */
export const isSavedPicture = (item: FileBotFile): boolean => item.kind === 'file' && (item.picture ?? PICTURE.test(item.name))

/** While the bot that holds the pictures turns on: about a minute of tries. */
export const PICTURE_RETRIES = 12

/** A saved picture's download: the copy on this device, whether the last try failed, and tries so far. */
export interface PictureLoad {
  uri: string | null
  failed: boolean
  tries: number
}

/**
 * The downloaded copy would not draw. The first time it is fetched again at once (the phone
 * had cleared its copy); after that each try waits like any failed one and counts three, so a
 * file that downloads but is no picture this device can show stops after a few tries. It used
 * to be fetched again at once, every time, without end.
 */
export const afterPictureError = (s: PictureLoad): PictureLoad => ({ uri: null, failed: s.tries > 0, tries: s.tries + 3 })

/** No more tries: the bubble shows the file's name instead. */
export const pictureGaveUp = (s: PictureLoad): boolean => s.failed && s.tries >= PICTURE_RETRIES

/** Longest note the server keeps. */
export const MAX_NOTE_CHARS = 4000

/**
 * A long message as notes the server takes, nothing left out: cut at a line break, else a
 * space, in the second half of each piece when there is one.
 */
export function splitNote(text: string, max = MAX_NOTE_CHARS): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const head = rest.slice(0, max)
    let cut = head.lastIndexOf('\n')
    if (cut < max / 2) cut = head.lastIndexOf(' ')
    if (cut < max / 2) cut = max
    out.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest) out.push(rest)
  return out
}

export const hasLink = (text: string): boolean => linkParts(text).some((part) => !!part.url)

export function savedTabOf(item: FileBotFile): Exclude<SavedTab, 'all'> | null {
  if (item.kind === 'file') return isSavedPicture(item) ? 'media' : 'files'
  return hasLink(item.note ?? '') ? 'links' : null
}

/** The items under a tab that hold every word typed (a file's name, a note's text, where it came from). */
export function filterSaved(items: FileBotFile[], tab: SavedTab, query: string): FileBotFile[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    if (tab !== 'all' && savedTabOf(item) !== tab) return false
    if (words.length === 0) return true
    const hay = `${item.kind === 'file' ? item.name : (item.note ?? '')} ${item.source ?? ''}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/** A saved picture as the app reads it: a smaller copy for the bubble (`w`), the original without. */
export function savedPictureUrl(fileBotId: string, fileId: string, width?: number): string {
  return `${API_BASE_URL}/api/mobile/file-bots/${encodeURIComponent(fileBotId)}/files/${encodeURIComponent(fileId)}/content${width ? `?w=${width}` : ''}`
}

export type ChatRow = { kind: 'bot'; bot: InboxBot } | { kind: 'saved'; fileBot: FileBot } | { kind: 'friend'; friend: Friend }

const lastAt = (fb: FileBot): string => fb.last?.at ?? fb.createdAt

/**
 * The Chats list with each Saved chat placed among the bots by its newest item, as any chat
 * is. Pinned bots stay first, in the order they come; the bots keep the server's order.
 */
export function withSavedChats(bots: InboxBot[], pins: readonly string[], fileBots: FileBot[], friends: Friend[] = []): ChatRow[] {
  // Saved chats and friends' chats (once a line was written) are placed among the bots by time.
  const others: { at: string; row: ChatRow }[] = [
    ...fileBots.map((fb) => ({ at: lastAt(fb), row: { kind: 'saved' as const, fileBot: fb } })),
    ...friends.flatMap((f) => (f.groupId && f.lastMessage ? [{ at: f.lastMessage.at, row: { kind: 'friend' as const, friend: f } }] : [])),
  ].sort((a, b) => b.at.localeCompare(a.at))
  const rows: ChatRow[] = []
  let next = 0
  for (const bot of bots) {
    const at = bot.lastMessage?.at
    if (!pins.includes(bot.key)) {
      while (next < others.length && (!at || others[next].at.localeCompare(at) >= 0)) rows.push(others[next++].row)
    }
    rows.push({ kind: 'bot', bot })
  }
  while (next < others.length) rows.push(others[next++].row)
  return rows
}

/** A row's list key. */
export const chatRowKey = (r: ChatRow): string => (r.kind === 'bot' ? r.bot.key : r.kind === 'saved' ? `saved:${r.fileBot.id}` : `friend:${r.friend.userId}`)

/**
 * A friend's chat is unread when their newest line is newer than my last visit on this
 * phone, or I never opened it (a new friend's first message). My own lines never are.
 */
export function isUnreadFriend(f: Friend, seen: Record<string, number>): boolean {
  if (!f.groupId || !f.lastMessage || f.lastMessage.mine) return false
  const at = Date.parse(f.lastMessage.at)
  const s = seen[f.groupId]
  return Number.isFinite(at) && (s === undefined || at > s)
}

/** How long to wait between tries while the bot that holds the files turns on. */
const STARTING_RETRY_MS = 5000
const STARTING_TRIES = 12

/** Runs `fn`, waiting while the host bot turns on (409 host_starting) instead of failing. */
export async function whileStarting<T>(fn: () => Promise<T>, onWait: () => void, retryMs = STARTING_RETRY_MS): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'host_starting') || i >= STARTING_TRIES) throw e
      onWait()
      await new Promise((r) => setTimeout(r, retryMs))
    }
  }
}
