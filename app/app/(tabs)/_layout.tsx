import { isRemoved, useRemovedChats, withInstanceMutes } from '../../src/listPreferences'
import { useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet, useWindowDimensions } from 'react-native'
import { Tabs } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useApi } from '../../src/auth'
import { useChatReadPoints } from '../../src/markAllRead'
import { baselineChats } from '../../src/chatSeen'
import { onAlertsReadConfirmed, useAlertReads, withAlertReads } from '../../src/alertReads'
import { DESKTOP_RAIL_WIDTH, DesktopNavRail, type NavSection } from '../../src/DesktopShell'
import { useFriends } from '../../src/friendsUi'
import { baselineGroups, unreadGroups, useGroupSeen } from '../../src/groupSeen'
import { useLoad } from '../../src/hooks'
import { t } from '../../src/i18n'
import { rememberTab } from '../../src/lastTab'
import { isUnreadFriend } from '../../src/savedChat'
import { tabIcon } from '../../src/tabIcon'
import { badgeText, setTabBadge, unreadChatCount, useTabBadge } from '../../src/tabBadges'
import { lightPalette, usePalette } from '../../src/theme'

const ROUTE_TO_SECTION: Record<string, NavSection> = {
  index: 'chats',
  groups: 'groups',
  sessions: 'sessions',
  bots: 'contacts',
}

export default function TabsLayout() {
  const p = usePalette()
  const { bottom } = useSafeAreaInsets()
  const { width, fontScale } = useWindowDimensions()
  const light = p === lightPalette
  const [selectedTab, setSelectedTab] = useState('index')
  const activeTint = light ? '#315bc7' : p.primary
  const inactiveLabel = light ? '#505050' : p.secondary
  const sidebar = Platform.OS === 'web' && width >= DESKTOP_RAIL_WIDTH
  const api = useApi()
  const bots = useLoad(async () => ({ at: Date.now(), ...(await api.bots(true)) }), { pollMs: 20_000 })
  const groups = useLoad(async () => ({ at: Date.now(), ...(await api.groups(true)) }), { pollMs: 20_000 })
  const seen = useGroupSeen()
  const { groupSeen, chatSeen } = useChatReadPoints()
  const removed = useRemovedChats()
  const alertReads = useAlertReads()
  const refreshBots = useRef(bots.refresh)
  refreshBots.current = bots.refresh
  useEffect(() => onAlertsReadConfirmed((landed) => void refreshBots.current().then((ok) => ok && landed())), [])
  const friends = useFriends(30_000)
  const friendsUnread = (friends.data?.friends ?? []).filter((f) => !isRemoved(removed, 'friend:' + f.userId, f.lastMessage?.at) && isUnreadFriend(f, groupSeen)).length
  useEffect(() => {
    if (!bots.data) return
    baselineChats(bots.data.bots.map((bot) => ({ id: bot.key, lastMessage: bot.lastMessage })))
    setTabBadge('chats', unreadChatCount(withAlertReads(withInstanceMutes(bots.data.bots), alertReads).filter(b => !isRemoved(removed, b.key, b.lastMessage?.at)), new Date(), chatSeen) + friendsUnread, bots.data.at)
  }, [bots.data, chatSeen, friendsUnread, alertReads, removed])
  useEffect(() => {
    if (!groups.data) return
    baselineGroups(groups.data.groups ?? [])
    setTabBadge('groups', unreadGroups(groups.data.groups ?? [], seen).size, groups.data.at)
  }, [groups.data, seen])
  const incomingRequests = friends.data?.incoming.length ?? 0
  const contactsBadge = incomingRequests > 0 ? (incomingRequests > 99 ? '99+' : String(incomingRequests)) : undefined
  const chatsBadge = badgeText(useTabBadge('chats'))
  const groupsBadge = badgeText(useTabBadge('groups'))
  const badgeStyle = { backgroundColor: p.badgeBg, color: p.onBadge, fontSize: 10.5, fontWeight: '700' as const, top: 2 }

  return (
    <Tabs
      screenListeners={({ route }) => ({
        focus: () => {
          setSelectedTab(route.name)
          rememberTab(route.name)
        },
      })}
      tabBar={
        sidebar
          ? ({ state }) => {
              const name = state.routes[state.index]?.name ?? 'index'
              return <DesktopNavRail active={ROUTE_TO_SECTION[name] ?? 'chats'} />
            }
          : undefined
      }
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarInactiveTintColor: light ? '#202020' : p.text,
        tabBarLabelPosition: 'below-icon',
        tabBarIconStyle: { width: 31, height: 26 },
        tabBarLabelStyle: {
          color: route.name === selectedTab ? activeTint : inactiveLabel,
          fontWeight: route.name === selectedTab ? '700' : '500',
          fontSize: 12,
          lineHeight: 15,
          marginTop: 2,
          includeFontPadding: false,
        },
        tabBarPosition: sidebar ? 'left' : 'bottom',
        tabBarActiveTintColor: activeTint,
        sceneStyle: { backgroundColor: p.bg, overflow: 'hidden' },
        tabBarStyle: sidebar
          ? { width: 184 }
          : {
              backgroundColor: p.bg,
              borderTopColor: light ? '#dedede' : p.border,
              borderTopWidth: StyleSheet.hairlineWidth,
              height: 52 + (Platform.OS === 'android' ? Math.ceil(15 * Math.max(0, fontScale - 1)) : 0) + bottom,
              paddingBottom: bottom,
              zIndex: 20,
              elevation: 8,
            },
      })}
    >
      <Tabs.Screen name="index" options={{ title: t('tabs.chats'), tabBarIcon: tabIcon('chats'), tabBarBadge: chatsBadge, tabBarBadgeStyle: badgeStyle }} />
      <Tabs.Screen name="groups" options={{ title: t('tabs.groups'), tabBarIcon: tabIcon('groups'), tabBarBadge: groupsBadge, tabBarBadgeStyle: badgeStyle }} />
      <Tabs.Screen name="sessions" options={{ title: t('tabs.sessions'), tabBarIcon: tabIcon('sessions') }} />
      <Tabs.Screen name="bots" options={{ title: t('tabs.contacts'), tabBarIcon: tabIcon('contacts'), tabBarBadge: contactsBadge, tabBarBadgeStyle: badgeStyle }} />
    </Tabs>
  )
}
