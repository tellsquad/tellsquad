import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { TYPE_COLORS } from './theme'
import type { InboxBot, SessionItem } from './types'

/** A coding workspace's sub-bots open in the web dashboard; everything else opens the 1:1 chat. */
export function openBot(bot: InboxBot) {
  if (bot.type === 'coding_workspace' && !bot.chattable) {
    if (bot.webUrl) void WebBrowser.openBrowserAsync(bot.webUrl)
    return
  }
  router.push({
    pathname: '/chat/[key]',
    params: {
      key: bot.key,
      name: bot.name,
      color: bot.color || TYPE_COLORS[bot.type],
      letter: bot.avatarLetter,
      status: bot.status ?? '',
      chattable: bot.chattable ? '1' : '0',
      type: bot.type,
    },
  })
}

/** Open a session: the current one is the live chat, an earlier one opens with Continue here. */
export function openSession(s: SessionItem) {
  router.push({
    pathname: '/chat/[key]',
    params: { key: s.key, session: s.current ? '' : s.id, name: s.botName, color: s.color, letter: s.avatarLetter, type: s.framework, chattable: '1' },
  })
}
