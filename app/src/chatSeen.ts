import { makeSeenStore } from './seenStore'

/**
 * When each bot's chat was last read on this phone, for the Chats list's "answer ready"
 * tick. The server's unread count is for alerts only, so chat replies need their own.
 * Keyed by the bot's key.
 */
const store = makeSeenStore('chats:seen')

export const markChatSeen = store.mark
export const baselineChats = store.baseline
export const useChatSeen = store.use
export const resetChatSeen = store.reset

/**
 * How far a chat open on screen counts as read: everything (null: up to now), or, while a
 * reply is still being written, only up to just before it started, so its tick still shows
 * in the list when it finishes after you leave.
 */
export function chatReadPoint(messages: { role: string; status: string; createdAt: string }[]): number | null {
  let open = Infinity
  for (const m of messages) {
    if (m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')) {
      const at = Date.parse(m.createdAt)
      if (Number.isFinite(at)) open = Math.min(open, at - 1)
    }
  }
  return open === Infinity ? null : open
}
