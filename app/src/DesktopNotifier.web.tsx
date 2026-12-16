import { isRemoved, useRemovedChats, withInstanceMutes } from './listPreferences'
import { useEffect, useState } from 'react'
import { router } from 'expo-router'
import { useAuth } from './auth'
import { desktopNotices, type DesktopSeen } from './desktopNotify'
import { baselineGroups, unreadGroups, useGroupSeen } from './groupSeen'
import { baselineChats, useChatSeen } from './chatSeen'
import { onAlertsReadConfirmed, useAlertReads, withAlertReads } from './alertReads'
import type { Friend, InboxBot, GroupListItem } from './types'
import { routeForPush } from './pushRoute'
import { isUnreadFriend } from './savedChat'
import { setTabBadge, unreadChatCount, useTabBadge } from './tabBadges'
import { isViewing } from './viewing'

const POLL_MS = 20_000

interface DesktopShell {
  setBadge?(count: number): void
  focus?(): void
}

const shell = (): DesktopShell | null => (globalThis as { botInboxDesktop?: DesktopShell }).botInboxDesktop ?? null

/** Bot Inbox for Mac: Mac notifications and the Dock number, while the app is open. */
export function DesktopNotifier(): null {
  const { status, api } = useAuth()
  const removed = useRemovedChats()
  const chatSeen = useChatSeen()
  const groupSeen = useGroupSeen()
  const alertReads = useAlertReads()
  const [snapshot, setSnapshot] = useState<{ api: typeof api; at: number; bots: InboxBot[]; groups: GroupListItem[]; friends: Friend[] } | null>(null)
  // The Dock shows what the Chats and Groups tabs show, so the two never disagree.
  const waiting = useTabBadge('chats') + useTabBadge('groups')
  useEffect(() => {
    shell()?.setBadge?.(status === 'signedIn' ? waiting : 0)
  }, [status, waiting])
  useEffect(() => {
    if (status !== 'signedIn' || !snapshot || snapshot.api !== api) return
    const friendsUnread = snapshot.friends.filter((f) => !isRemoved(removed, 'friend:' + f.userId, f.lastMessage?.at) && isUnreadFriend(f, groupSeen)).length
    setTabBadge('chats', unreadChatCount(withAlertReads(snapshot.bots, alertReads).filter(b => !isRemoved(removed, b.key, b.lastMessage?.at)), new Date(), chatSeen) + friendsUnread, snapshot.at)
    setTabBadge('groups', unreadGroups(snapshot.groups, groupSeen).size, snapshot.at)
  }, [status, api, snapshot, chatSeen, groupSeen, alertReads, removed])
  useEffect(() => {
    if (status !== 'signedIn') {
      setSnapshot(null)
      return undefined
    }
    let seen: DesktopSeen | null = null
    let alive = true
    let busy = false
    // Asked for while a look was on its way (a read just confirmed): look again once it is done,
    // since that one may have started before the read reached the server; then tell the asker.
    const waiting: (() => void)[] = []
    // True: the Dock and tab numbers now follow this look's lists.
    const lookOnce = async (): Promise<boolean> => {
      try {
        const startedAt = Date.now()
        const [b, g, f] = await Promise.all([
          api.bots(),
          api.groups(),
          api.friends().catch(() => ({ friends: [] as Friend[], incoming: [], outgoing: [] })),
        ])
        if (!alive) return false
        const now = new Date()
        const bots = withInstanceMutes(b.bots)
        const r = desktopNotices(seen, bots, g.groups, now)
        seen = r.seen
        // The tab bar refreshes its own numbers only while a tab is on screen; keep them fresh inside a chat too.
        baselineChats(b.bots.map((bot) => ({ id: bot.key, lastMessage: bot.lastMessage })))
        // Same rule as the tab bar: groups not opened here yet start as read.
        baselineGroups(g.groups)
        setSnapshot({ api, at: startedAt, bots, groups: g.groups, friends: f.friends })
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return true
        for (const n of r.notices) {
          // Already reading that conversation in a focused window: nothing to announce.
          if (document.hasFocus() && isViewing(n.data)) continue
          const shown = new Notification(n.title, { body: n.body, tag: n.tag })
          shown.onclick = () => {
            shell()?.focus?.()
            router.push(routeForPush(n.data))
          }
        }
        return true
      } catch {
        // Offline or signed out mid-look: the next look tries again.
        return false
      }
    }
    const look = async (landed?: () => void): Promise<void> => {
      if (busy) {
        if (landed) waiting.push(landed)
        return
      }
      busy = true
      let ok = false
      try {
        ok = await lookOnce()
      } finally {
        busy = false
      }
      if (ok) landed?.()
      if (waiting.length && alive) {
        const asked = waiting.splice(0)
        void look(() => {
          for (const l of asked) l()
        })
      }
    }
    void look()
    const timer = setInterval(() => void look(), POLL_MS)
    // Alerts read in a chat: the Dock number follows the server's new count without waiting for the next look.
    const offRead = onAlertsReadConfirmed((landed) => void look(landed))
    return () => {
      alive = false
      clearInterval(timer)
      offRead()
    }
  }, [status, api])
  return null
}
