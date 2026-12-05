import type { PushData } from './types'

/**
 * Where tapping a notification goes. The server sends `{ type: 'alert', key }`
 * for an alert, `{ type: 'chat', key }` for a 1:1 reply and `{ type: 'group', groupId }`
 * for a group reply (src/lib/botInbox/push.ts). An alert opens the chat of the
 * bot that sent it, where alerts are listed with their buttons.
 */
export function routeForPush(data: PushData | null | undefined): string {
  if (!data || typeof data !== 'object') return '/'
  if (data.type === 'group' && typeof data.groupId === 'string') return `/group/${encodeURIComponent(data.groupId)}`
  // Someone asked to be my friend.
  if (data.type === 'friends') return '/friend-requests'
  // A reply opens the session that answered (several of one bot may be running).
  if (data.type === 'chat' && typeof data.key === 'string' && typeof data.session === 'string' && data.session) {
    return `/chat/${encodeURIComponent(data.key)}?session=${encodeURIComponent(data.session)}`
  }
  if ((data.type === 'chat' || data.type === 'alert') && typeof data.key === 'string') return `/chat/${encodeURIComponent(data.key)}`
  return '/'
}
