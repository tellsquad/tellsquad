import { File, Paths } from 'expo-file-system'
import { Platform } from 'react-native'

/**
 * A group invite opened while signed out (tellsquad://join?code=..). The join screen
 * keeps the code here and sends the person to sign in; once they are in, the root
 * stack opens the join screen again with it.
 *
 * Kept on disk, not only in memory: the Mac app finishes sign-in by loading a new
 * page, and a phone can drop the app while the browser sign-in is open; either way
 * a memory-only code would be gone. Not in the chat cache, which is off while signed
 * out. A day old is stale: the invite itself lasts a week, the sign-in minutes.
 */

export const INVITE_CODE = /^[A-Za-z0-9_-]{22}$/
const KEY = 'bot-inbox:pending-invite'
const MAX_AGE_MS = 24 * 60 * 60 * 1000

function read(): string | null {
  try {
    if (Platform.OS === 'web') return globalThis.localStorage?.getItem(KEY) ?? null
    const f = new File(Paths.document, 'pending-invite.json')
    return f.exists ? f.textSync() : null
  } catch {
    return null
  }
}

function write(text: string | null): void {
  try {
    if (Platform.OS === 'web') {
      if (text === null) globalThis.localStorage?.removeItem(KEY)
      else globalThis.localStorage?.setItem(KEY, text)
      return
    }
    const f = new File(Paths.document, 'pending-invite.json')
    if (text === null) {
      if (f.exists) f.delete()
    } else f.writeSync(text)
  } catch {
    // Best effort: the person can open the link again.
  }
}

export function holdInvite(code: string): void {
  if (INVITE_CODE.test(code)) write(JSON.stringify({ code, at: Date.now() }))
}

/** The waiting code, once; null when there is none or it is stale. */
export function takeInvite(): string | null {
  const raw = read()
  if (raw === null) return null
  try {
    const held = JSON.parse(raw) as { code?: unknown; friend?: unknown }
    // A friend link waiting: takeFriend's to open.
    if (typeof held.friend === 'string' && held.code === undefined) return null
  } catch {
    // Unreadable: dropped below.
  }
  write(null)
  try {
    const { code, at } = JSON.parse(raw) as { code?: unknown; at?: unknown }
    if (typeof code !== 'string' || !INVITE_CODE.test(code)) return null
    if (typeof at !== 'number' || Date.now() - at > MAX_AGE_MS) return null
    return code
  } catch {
    return null
  }
}

/** A Bot Inbox ID: 4 to 20 of a-z 0-9 _ . (src/lib/botInbox/friends.ts HANDLE_RE). */
export const FRIEND_ID = /^[a-z0-9][a-z0-9_.]{3,19}$/

/** A friend link (tellsquad://friend?id=..) opened while signed out, kept the same way as an invite. */
export function holdFriend(handle: string): void {
  if (FRIEND_ID.test(handle)) write(JSON.stringify({ friend: handle, at: Date.now() }))
}

/** The waiting friend ID, once; leaves an invite in place. */
export function takeFriend(): string | null {
  const raw = read()
  if (raw === null) return null
  try {
    const { friend, at } = JSON.parse(raw) as { friend?: unknown; at?: unknown }
    if (typeof friend !== 'string') return null
    write(null)
    if (!FRIEND_ID.test(friend) || typeof at !== 'number' || Date.now() - at > MAX_AGE_MS) return null
    return friend
  } catch {
    return null
  }
}
