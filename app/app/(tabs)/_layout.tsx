import type React from 'react'
import { useEffect } from 'react'
import { Platform, StyleSheet, useWindowDimensions, type ColorValue } from 'react-native'
import { Tabs } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from '../../src/auth'
import { baselineChats, useChatSeen } from '../../src/chatSeen'
import { DESKTOP_RAIL_WIDTH, DesktopNavRail, type NavSection } from '../../src/DesktopShell'
import { useFriends } from '../../src/friendsUi'
import { baselineGroups, unreadGroups, useGroupSeen } from '../../src/groupSeen'
import { useLoad } from '../../src/hooks'
import { t } from '../../src/i18n'
import { rememberTab } from '../../src/lastTab'
import { isUnreadFriend } from '../../src/savedChat'
import { badgeText, setTabBadge, unreadChatCount, useTabBadge } from '../../src/tabBadges'
import { usePalette } from '../../src/theme'

type IconName = React.ComponentProps<typeof Ionicons>['name']

function icon(active: IconName, inactive: IconName) {
  return ({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) => (
    <Ionicons name={focused ? active : inactive} color={color as string} size={size} />
  )
}

const ROUTE_TO_SECTION: Record<string, NavSection> = {
  index: 'chats',
  groups: 'groups',
  sessions: 'sessions',
  bots: 'contacts',
}

export default function TabsLayout() {
  const p = usePalette()
  const { bottom } = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const sidebar = Platform.OS === 'web' && width >= DESKTOP_RAIL_WIDTH
  const api = useApi()
  const bots = useLoad(async () => ({ at: Date.now(), ...(await api.bots(true)) }), { pollMs: 20_000 })
  const groups = useLoad(async () => ({ at: Date.now(), ...(await api.groups(true)) }), { pollMs: 20_000 })
  const seen = useGroupSeen()
  const chatSeen = useChatSeen()
  const friends = useFriends(30_000)
  const friendsUnread = (friends.data?.friends ?? []).filter((f) => isUnreadFriend(f, seen)).length
  useEffect(() => {
    if (!bots.data) return
    baselineChats(bots.data.bots.map((bot) => ({ id: bot.key, lastMessage: bot.lastMessage })))
    setTabBadge('chats', unreadChatCount(bots.data.bots, new Date(), chatSeen) + friendsUnread, bots.data.at)
  }, [bots.data, chatSeen, friendsUnread])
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
      screenListeners={({ route }) => ({ focus: () => rememberTab(route.name) })}
      tabBar={
        sidebar
          ? ({ state }) => {
              const name = state.routes[state.index]?.name ?? 'index'
              return <DesktopNavRail active={ROUTE_TO_SECTION[name] ?? 'chats'} />
            }
          : undefined
      }
      screenOptions={{
        headerShown: false,
        tabBarInactiveTintColor: p.secondary,
        tabBarPosition: sidebar ? 'left' : 'bottom',
        tabBarActiveTintColor: p.primary,
        sceneStyle: { backgroundColor: p.bg, overflow: 'hidden' },
        tabBarStyle: sidebar
          ? { width: 184 }
          : {
              backgroundColor: p.bg,
              borderTopColor: p.border,
              borderTopWidth: StyleSheet.hairlineWidth,
              // A browser draws the label in a taller line than a phone: at 58 its lower edge was cut off.
              height: (Platform.OS === 'web' ? 64 : 58) + bottom,
              paddingTop: 5,
              paddingBottom: 5 + bottom,
              zIndex: 20,
              elevation: 8,
            },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('tabs.chats'), tabBarIcon: icon('chatbubbles', 'chatbubbles-outline'), tabBarBadge: chatsBadge, tabBarBadgeStyle: badgeStyle }} />
      <Tabs.Screen name="groups" options={{ title: t('tabs.groups'), tabBarIcon: icon('people', 'people-outline'), tabBarBadge: groupsBadge, tabBarBadgeStyle: badgeStyle }} />
      <Tabs.Screen name="sessions" options={{ title: t('tabs.sessions'), tabBarIcon: icon('albums', 'albums-outline') }} />
      <Tabs.Screen name="bots" options={{ title: t('tabs.contacts'), tabBarIcon: icon('person-circle', 'person-circle-outline'), tabBarBadge: contactsBadge, tabBarBadgeStyle: badgeStyle }} />
    </Tabs>
  )
}
