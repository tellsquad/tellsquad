import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { noteChatOpening } from './alertReads'
import { chatOpenPending, watchChatOpen } from './chatOpen'
import { TYPE_COLORS } from './theme'
import type { InboxBot, SessionItem } from './types'

/** A coding workspace's sub-bots open in the web dashboard; everything else opens the 1:1 chat. */
export function openBot(bot: InboxBot, mode: 'push' | 'replace' = 'push') {
  if (bot.type === 'coding_workspace' && !bot.chattable) {
    if (bot.webUrl) void WebBrowser.openBrowserAsync(bot.webUrl)
    return
  }
  // Its count goes now, not once the chat has loaded (src/alertReads.ts).
  const giveBackCount = bot.unread > 0 ? noteChatOpening(bot.key, bot.lastMessage?.at) : () => {}
  const href = {
    pathname: '/chat/[key]' as const,
    params: {
      key: bot.key,
      name: bot.name,
      color: bot.color || TYPE_COLORS[bot.type],
      letter: bot.avatarLetter,
      status: bot.status ?? '',
      chattable: bot.chattable ? '1' : '0',
      type: bot.type,
    },
  }
  // A second tap on it before the screen has moved: NAVIGATE reuses the chat if the first tap's
  // push lands, instead of stacking a second copy.
  if (chatOpenPending(bot.key)) router.navigate(href)
  else router[mode](href)
  // A push the router drops would otherwise leave the count gone and the list still on screen.
  watchChatOpen(bot.key, () => router.navigate(href), giveBackCount)
}

/** Open a session: the current one is the live chat, an earlier one opens with Continue here. */
export function openSession(s: SessionItem) {
  router.push({
    pathname: '/chat/[key]',
    params: { key: s.key, session: s.current ? '' : s.id, name: s.botName, color: s.color, letter: s.avatarLetter, type: s.framework, chattable: '1' },
  })
}
