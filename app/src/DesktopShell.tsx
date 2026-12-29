import { PinMark, inPinOrder } from './listActions'
import { useChatMenu, useGroupMenu } from './useListMenus'
import { isRemoved, useRemovedChats, withInstanceMutes } from './listPreferences'
import { rightClick } from './rightClick'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from './auth'
import { botRowStatus, groupRowStatus, isMuted } from './chatList'
import { useChatSeen } from './chatSeen'
import { onAlertsReadConfirmed, useAlertReads, withAlertReads } from './alertReads'
import { shortTime } from './format'
import { PersonAvatar, useFriends } from './friendsUi'
import { unreadGroups, useGroupSeen } from './groupSeen'
import { useLoad, useNow } from './hooks'
import { t, tn } from './i18n'
import { previewText } from './markdownParse'
import { openBot } from './navigation'
import { replyBody } from './reply'
import { SavedAvatar } from './SavedAvatar'
import { chatRowKey, isUnreadFriend, withSavedChats } from './savedChat'
import { badgeText, isUnreadChat, useTabBadge } from './tabBadges'
import { usePalette } from './theme'
import { MiniAppList } from './miniApp/MiniAppList'
import { BotAvatar, Badge, GroupAvatar, StatusMark } from './ui'

export const DESKTOP_RAIL_WIDTH = 900
export const DESKTOP_SPLIT_WIDTH = 960

export type NavSection = 'chats' | 'groups' | 'sessions' | 'contacts' | 'settings'

export function useDesktopRail(): boolean {
  const { width } = useWindowDimensions()
  return Platform.OS === 'web' && width >= DESKTOP_RAIL_WIDTH
}

export function useDesktopSplit(): boolean {
  const { width } = useWindowDimensions()
  return Platform.OS === 'web' && width >= DESKTOP_SPLIT_WIDTH
}

/** Persistent desktop navigation rail shared by tabs, conversations, and secondary screens. */
export function DesktopNavRail({ active }: { active: NavSection }) {
  const p = usePalette()
  const chatsBadge = badgeText(useTabBadge('chats'))
  const groupsBadge = badgeText(useTabBadge('groups'))
  const friends = useFriends(30_000)
  const incoming = friends.data?.incoming.length ?? 0
  const contactsBadge = incoming > 0 ? (incoming > 99 ? '99+' : String(incoming)) : undefined

  const items: { key: NavSection; label: string; icon: React.ComponentProps<typeof Ionicons>['name']; activeIcon: React.ComponentProps<typeof Ionicons>['name']; href: '/' | '/groups' | '/sessions' | '/bots'; badge?: string }[] = [
    { key: 'chats', label: t('tabs.chats'), icon: 'chatbubbles-outline', activeIcon: 'chatbubbles', href: '/', badge: chatsBadge },
    { key: 'groups', label: t('tabs.groups'), icon: 'people-outline', activeIcon: 'people', href: '/groups', badge: groupsBadge },
    { key: 'sessions', label: t('tabs.sessions'), icon: 'albums-outline', activeIcon: 'albums', href: '/sessions' },
    { key: 'contacts', label: t('tabs.contacts'), icon: 'person-circle-outline', activeIcon: 'person-circle', href: '/bots', badge: contactsBadge },
  ]

  return (
    <View style={[styles.rail, { backgroundColor: p.groupedBg, borderRightColor: p.border }]}>
      <View style={styles.brandRow}>
        <Image source={require('../assets/icon.png')} style={styles.brandIcon} accessibilityIgnoresInvertColors />
        <Text style={[styles.brandName, { color: p.text }]} numberOfLines={1}>Tellsquad</Text>
      </View>
      <View style={styles.navList}>
        {items.map((item) => {
          const on = active === item.key
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              aria-selected={on}
              onPress={() => router.replace(item.href)}
              style={({ pressed }) => [
                styles.navItem,
                on ? { backgroundColor: p.chipActive } : pressed ? { backgroundColor: p.chip } : null,
              ]}
            >
              <Ionicons name={on ? item.activeIcon : item.icon} size={20} color={on ? p.onChipActive : p.secondary} />
              <Text style={[styles.navLabel, { color: on ? p.onChipActive : p.text, fontWeight: on ? '700' : '500' }]} numberOfLines={1}>
                {item.label}
              </Text>
              {item.badge ? (
                <View style={[styles.railBadge, { backgroundColor: p.badgeBg }]}>
                  <Text style={[styles.railBadgeText, { color: p.onBadge }]}>{item.badge}</Text>
                </View>
              ) : null}
            </Pressable>
          )
        })}
      </View>
      {/* Mini-apps: small live apps your bots built (src/miniApp). */}
      <ScrollView style={styles.miniApps} contentContainerStyle={{ paddingBottom: 8 }}>
        <Text style={[styles.railSection, { color: p.secondary }]}>{t('mini.title').toUpperCase()}</Text>
        <MiniAppList compact />
      </ScrollView>
      <View style={[styles.railFooter, { borderTopColor: p.border }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.settings')}
          onPress={() => router.push('/settings')}
          style={({ pressed }) => [
            styles.navItem,
            active === 'settings' ? { backgroundColor: p.chipActive } : pressed ? { backgroundColor: p.chip } : null,
          ]}
        >
          <Ionicons name={active === 'settings' ? 'settings' : 'settings-outline'} size={20} color={active === 'settings' ? p.onChipActive : p.secondary} />
          <Text style={[styles.navLabel, { color: active === 'settings' ? p.onChipActive : p.text, fontWeight: active === 'settings' ? '700' : '500' }]} numberOfLines={1}>
            {t('common.settings')}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

/** Compact persistent conversation list shown next to an open chat on wide windows. */
function DesktopConversationList({ kind, activeId, paneWidth }: { paneWidth: number; kind: 'chats' | 'groups'; activeId: string }) {
  const api = useApi()
  const p = usePalette()
  const now = useNow()
  const [q, setQ] = useState('')
  const botsLoad = useLoad(() => api.bots(), { cacheKey: 'bots', pollMs: 12_000 })
  // The chat open beside this list reads its alerts: its count goes at once, and the list asks again once the server has them.
  const alertReads = useAlertReads()
  const refreshBots = useRef(botsLoad.refresh)
  refreshBots.current = botsLoad.refresh
  useEffect(() => onAlertsReadConfirmed((landed) => void refreshBots.current().then((ok) => ok && landed())), [])
  const savedLoad = useLoad(() => api.fileBots(), { cacheKey: 'file-bots' })
  const friendsLoad = useFriends(12_000)
  const groupsLoad = useLoad(() => api.groups(), { cacheKey: 'groups', pollMs: 12_000 })
  const chatSeen = useChatSeen()
  const groupSeen = useGroupSeen()
  // Switching the detail pane should not add every visited chat to the iPad back stack.
  const tablet = Platform.OS === 'ios' && Platform.isPad
  const mode = tablet ? 'replace' : 'push'
  // The list on screen is old: the last refreshes failed.
  const shown = kind === 'chats' ? botsLoad : groupsLoad
  const stale = shown.data !== null && (shown.stale || shown.error !== null)

  const removed = useRemovedChats()
  const bots = useMemo(() => withAlertReads(withInstanceMutes(botsLoad.data?.bots ?? []), alertReads).filter(b => !isRemoved(removed, b.key, b.lastMessage?.at)), [botsLoad.data, alertReads, removed])
  const savedBots = useMemo(() => savedLoad.data?.fileBots ?? [], [savedLoad.data])
  const friends = useMemo(() => (friendsLoad.data?.friends ?? []).filter((f) => !f.former && !isRemoved(removed, 'friend:' + f.userId, f.lastMessage?.at)), [friendsLoad.data, removed])
  const groups = useMemo(() => groupsLoad.data?.groups ?? [], [groupsLoad.data])
  const unreadGrp = useMemo(() => unreadGroups(groups, groupSeen), [groups, groupSeen])

  const chatMenu = useChatMenu(botsLoad, savedLoad, now, id => {
    if (activeId === id || friends.some(f => f.groupId === activeId && 'friend:' + f.userId === id)) router.dismissTo('/')
  })
  const groupMenu = useGroupMenu(groupsLoad, unreadGrp, id => {
    if (activeId === id) router.dismissTo('/groups')
  })
  const pins = chatMenu.pins
  const groupPins = groupMenu.pins
  const query = q.trim().toLowerCase()
  const chatRows = useMemo(() => {
    const matchingBots = bots.filter((b) => !query || b.name.toLowerCase().includes(query) || (b.lastMessage?.text ?? '').toLowerCase().includes(query))
    const matchingSaved = savedBots.filter((fb) => !query || fb.name.toLowerCase().includes(query) || (fb.last?.text ?? '').toLowerCase().includes(query))
    const matchingFriends = friends.filter((f) => !query || (f.nickname ?? f.name).toLowerCase().includes(query) || f.handle.includes(query) || (f.lastMessage?.text ?? '').toLowerCase().includes(query))
    return inPinOrder(withSavedChats(matchingBots, pins, matchingSaved, matchingFriends), pins, chatRowKey)
  }, [bots, pins, savedBots, friends, query])
  const totalChats = useMemo(
    () => withSavedChats(bots, pins, savedBots, friends).length,
    [bots, pins, savedBots, friends],
  )
  const filteredGroups = useMemo(
    () => inPinOrder(groups.filter((g) => !query || g.name.toLowerCase().includes(query) || (g.lastMessage?.text ?? '').toLowerCase().includes(query)), groupPins, g => g.id),
    [groups, query, groupPins],
  )

  return (
    <View style={[styles.listPane, { width: paneWidth, backgroundColor: p.bg, borderRightColor: p.border }]}>
      <View style={[styles.listHead, { borderBottomColor: p.border }]}>
        <Text style={[styles.listTitle, { color: p.text }]}>{kind === 'chats' ? t('tabs.chats') : t('tabs.groups')}</Text>
        <View style={[styles.miniSearch, { backgroundColor: p.input }]}>
          <Ionicons name="search" size={14} color={p.secondary} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder={kind === 'chats' ? (totalChats > 0 ? tn('chats.searchN', totalChats) : t('chats.search')) : (groups.length > 0 ? tn('groups.searchN', groups.length) : t('groups.title'))}
            placeholderTextColor={p.secondary}
            style={[styles.miniSearchInput, { color: p.text }]}
          />
        </View>
      </View>
      {stale ? <Text style={{ color: p.secondary, fontSize: 11.5, lineHeight: 15, paddingHorizontal: 12, paddingBottom: 6 }} accessibilityLiveRegion="polite">{t('common.stale')}</Text> : null}
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets={tablet} style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 6, paddingHorizontal: 8 }}>
        {kind === 'chats' ? (
          chatRows.map((row) => {
            const onOptions = () => chatMenu.setMenuFor(row)
            const pinned = pins.includes(chatRowKey(row))
            if (row.kind === 'bot') {
              const bot = row.bot
              const selected = bot.key === activeId
              const unread = isUnreadChat(bot, chatSeen)
              const muted = isMuted(bot, now)
              const prev = bot.replying
                ? t('chats.typing')
                : bot.lastMessage?.text
                  ? bot.lastMessage.mine
                    ? t('chats.previewMine', { text: previewText(bot.lastMessage.text) })
                    : previewText(bot.lastMessage.text)
                  : t('chats.tapToStart')
              return (
                <Pressable
                  key={chatRowKey(row)}
                  onLongPress={onOptions} {...rightClick(onOptions)}
                  accessibilityState={{ selected }}
                  onPress={tablet && selected ? undefined : () => openBot(bot, mode)}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.miniRow,
                    selected ? { backgroundColor: p.chipActive } : pressed ? { backgroundColor: p.chip } : null,
                  ]}
                >
                  <StatusMark tile status={botRowStatus(bot, chatSeen[bot.key])} size={38}>
                    <BotAvatar logo={bot.logo} icon={bot.icon} seed={bot.key} name={bot.name} framework={bot.type} accent={bot.color} size={38} />
                  </StatusMark>
                  <View style={styles.miniBody}>
                    <View style={styles.miniTop}>
                      <Text style={[styles.miniName, { color: selected ? p.onChipActive : p.text }]} numberOfLines={1}>{bot.name}</Text>
                      {pinned && <PinMark />}
                      <Text style={{ color: selected ? p.onChipActive : p.secondary, fontSize: 11 }}>{shortTime(bot.lastMessage?.at, now)}</Text>
                    </View>
                    <View style={styles.miniTop}>
                      <Text style={{ color: bot.replying ? p.primary : selected ? p.onChipActive : unread ? p.text : p.secondary, fontSize: 12.5, flex: 1, marginRight: 6 }} numberOfLines={1}>
                        {prev}
                      </Text>
                      {bot.unread > 0 ? <Badge count={bot.unread} muted={muted} /> : null}
                    </View>
                  </View>
                </Pressable>
              )
            }
            if (row.kind === 'saved') {
              const fb = row.fileBot
              const selected = activeId === `saved:${fb.id}`
              const prev = fb.last?.text ? previewText(fb.last.text) : t('saved.previewEmpty')
              return (
                <Pressable
                  key={chatRowKey(row)}
                  onLongPress={onOptions} {...rightClick(onOptions)}
                  accessibilityState={{ selected }}
                  onPress={tablet && selected ? undefined : () => router[mode]({ pathname: '/files/[id]', params: { id: fb.id, name: fb.name } })}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.miniRow,
                    selected ? { backgroundColor: p.chipActive } : pressed ? { backgroundColor: p.chip } : null,
                  ]}
                >
                  <SavedAvatar size={38} />
                  <View style={styles.miniBody}>
                    <View style={styles.miniTop}>
                      <Text style={[styles.miniName, { color: selected ? p.onChipActive : p.text }]} numberOfLines={1}>{fb.name}</Text>
                      {pinned && <PinMark />}
                      <Text style={{ color: selected ? p.onChipActive : p.secondary, fontSize: 11 }}>{shortTime(fb.last?.at ?? fb.createdAt, now)}</Text>
                    </View>
                    <View style={styles.miniTop}>
                      <Text style={{ color: selected ? p.onChipActive : p.secondary, fontSize: 12.5, flex: 1 }} numberOfLines={1}>
                        {prev}
                      </Text>
                    </View>
                  </View>
                </Pressable>
              )
            }
            const f = row.friend
            const name = f.nickname ?? f.name
            const selected = Boolean(f.groupId && f.groupId === activeId)
            const unread = isUnreadFriend(f, groupSeen)
            const prev = f.lastMessage?.text ? previewText(replyBody(f.lastMessage.text)) : ''
            return (
              <Pressable
                key={chatRowKey(row)}
                onLongPress={onOptions} {...rightClick(onOptions)}
                accessibilityState={{ selected }}
                onPress={tablet && selected ? undefined : () => f.groupId && router[mode]({ pathname: '/group/[id]', params: { id: f.groupId, fId: f.userId, fName: f.name, fHandle: f.handle } })}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.miniRow,
                  selected ? { backgroundColor: p.chipActive } : pressed ? { backgroundColor: p.chip } : null,
                ]}
              >
                <PersonAvatar userId={f.userId} name={name} size={38} />
                <View style={styles.miniBody}>
                  <View style={styles.miniTop}>
                    <Text style={[styles.miniName, { color: selected ? p.onChipActive : p.text }]} numberOfLines={1}>{name}</Text>
                    {pinned && <PinMark />}
                    <Text style={{ color: selected ? p.onChipActive : p.secondary, fontSize: 11 }}>{shortTime(f.lastMessage?.at, now)}</Text>
                  </View>
                  <View style={styles.miniTop}>
                    <Text style={{ color: selected ? p.onChipActive : unread ? p.text : p.secondary, fontSize: 12.5, flex: 1, marginRight: 6 }} numberOfLines={1}>
                      {f.lastMessage?.mine ? t('chats.previewMine', { text: prev }) : prev}
                    </Text>
                    {unread ? <Badge count={1} /> : null}
                  </View>
                </View>
              </Pressable>
            )
          })
        ) : (
          filteredGroups.map((g) => {
            const onOptions = () => groupMenu.setMenu(g)
            const pinned = groupPins.includes(g.id)
            const selected = g.id === activeId
            const unread = unreadGrp.has(g.id)
            const prev = g.running
              ? t('groups.typing', { name: g.speaking ?? g.frontDoor ?? t('groups.aBot') })
              : g.lastMessage
                ? `${g.lastMessage.speaker}: ${previewText(g.lastMessage.text)}`
                : ''
            return (
              <Pressable
                key={g.id}
                onLongPress={onOptions} {...rightClick(onOptions)}
                accessibilityState={{ selected }}
                onPress={tablet && selected ? undefined : () => router.replace({ pathname: '/group/[id]', params: { id: g.id } })}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.miniRow,
                  selected ? { backgroundColor: p.chipActive } : pressed ? { backgroundColor: p.chip } : null,
                ]}
              >
                <StatusMark tile status={groupRowStatus(g, unread)} size={38}>
                  <GroupAvatar logo={g.logo} icon={g.icon} seed={g.id} topicIcon={g.topicIcon} name={g.name} count={g.members.length} size={38} />
                </StatusMark>
                <View style={styles.miniBody}>
                  <View style={styles.miniTop}>
                    <Text style={[styles.miniName, { color: selected ? p.onChipActive : p.text }]} numberOfLines={1}>{g.name}</Text>
                    {pinned && <PinMark />}
                    <Text style={{ color: selected ? p.onChipActive : p.secondary, fontSize: 11 }}>{shortTime(g.lastMessage?.at, now)}</Text>
                  </View>
                  <View style={styles.miniTop}>
                    <Text style={{ color: g.running ? p.primary : selected ? p.onChipActive : unread ? p.text : p.secondary, fontSize: 12.5, flex: 1, marginRight: 6 }} numberOfLines={1}>
                      {prev}
                    </Text>
                    {unread ? <Badge count={1} /> : null}
                  </View>
                </View>
              </Pressable>
            )
          })
        )}
      </ScrollView>
      {kind === 'chats' ? chatMenu.sheet : groupMenu.sheet}
    </View>
  )
}

// Leave at least 472 points for the conversation, even on an iPad mini in portrait.
export function iPadListWidth(width: number): number {
  return width < 744 ? 0 : Math.round(Math.min(360, Math.max(272, width / 3)))
}

/** Keep the same detail subtree mounted when iPad multitasking hides or restores the list. */
export function DesktopChatShell({
  kind,
  activeId,
  children,
}: {
  kind: 'chats' | 'groups'
  activeId: string
  children: React.ReactNode
}) {
  const { width } = useWindowDimensions()
  const p = usePalette()
  const desktop = Platform.OS === 'web' && width >= DESKTOP_SPLIT_WIDTH
  const tablet = Platform.OS === 'ios' && Platform.isPad
  if (!desktop && !tablet) return <>{children}</>
  const paneWidth = tablet ? iPadListWidth(width) : Math.round(Math.min(360, Math.max(272, width * 0.24)))
  const list = <DesktopConversationList kind={kind} activeId={activeId} paneWidth={paneWidth} />
  return (
    <View style={[styles.shellRoot, { backgroundColor: p.bg }]}>
      {desktop && <DesktopNavRail active={kind} />}
      {desktop ? list : paneWidth > 0 ? <SafeAreaView edges={['top', 'bottom']}>{list}</SafeAreaView> : null}
      <View style={styles.mainPane}>{children}</View>
    </View>
  )
}

/** 2-pane desktop wrapper for Settings, Bot detail, Group info, Files, etc. */
export function DesktopSubShell({
  active,
  title,
  backHref = '/',
  hideBack = active === 'settings',
  children,
}: {
  active: NavSection
  title: string
  backHref?: '/' | '/settings' | '/groups' | '/sessions' | '/bots'
  hideBack?: boolean
  children: React.ReactNode
}) {
  const rail = useDesktopRail()
  const p = usePalette()
  if (!rail) return <>{children}</>
  return (
    <View style={[styles.shellRoot, { backgroundColor: p.groupedBg }]}>
      <DesktopNavRail active={active} />
      <View style={styles.mainPane}>
        <View style={[styles.subTopBar, { backgroundColor: p.bg, borderBottomColor: p.border }]}>
          <View style={styles.subTopBarInner}>
            {hideBack ? null : (
              <Pressable
                onPress={() => (router.canGoBack() ? router.back() : router.replace(backHref))}
                accessibilityRole="button"
                accessibilityLabel={t('common.back')}
                hitSlop={8}
                style={styles.subBackBtn}
              >
                <Ionicons name="chevron-back" size={22} color={p.primary} />
                <Text style={{ color: p.primary, fontSize: 15, fontWeight: '600' }}>{t('common.back')}</Text>
              </Pressable>
            )}
            <Text style={[styles.subTitle, { color: p.text }]} numberOfLines={1}>{title}</Text>
          </View>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  shellRoot: { flex: 1, flexDirection: 'row', width: '100%', height: '100%' },
  mainPane: { flex: 1, minWidth: 0, overflow: 'hidden' },
  rail: { width: 184, minWidth: 184, borderRightWidth: StyleSheet.hairlineWidth, paddingTop: 14, paddingBottom: 12, paddingHorizontal: 8 },
  brandRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 14, gap: 9 },
  brandIcon: { width: 26, height: 26, borderRadius: 7 },
  brandName: { fontSize: 16, fontWeight: '700', letterSpacing: -0.3 },
  navList: { gap: 3 },
  miniApps: { flex: 1, marginTop: 14 },
  railSection: { fontSize: 11, fontWeight: '600', letterSpacing: 0.4, paddingHorizontal: 10, paddingBottom: 4 },
  navItem: { flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingHorizontal: 10, borderRadius: 10, gap: 10 },
  navLabel: { fontSize: 14.5, flex: 1 },
  railBadge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  railBadgeText: { fontSize: 11, fontWeight: '700' },
  railFooter: { paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  listPane: { height: '100%', borderRightWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  listHead: { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  listTitle: { fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  miniSearch: { flexDirection: 'row', alignItems: 'center', borderRadius: 9, paddingHorizontal: 10, height: 34, gap: 6 },
  miniSearchInput: { flex: 1, fontSize: 13.5, minWidth: 0, paddingVertical: 0 },
  miniRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8, borderRadius: 10, marginBottom: 2 },
  miniBody: { flex: 1, marginLeft: 10, minWidth: 0 },
  miniTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  miniName: { fontSize: 14, fontWeight: '600', flex: 1, marginRight: 6 },
  subTopBar: { height: 48, borderBottomWidth: StyleSheet.hairlineWidth, justifyContent: 'center', paddingHorizontal: 16, zIndex: 10 },
  subTopBarInner: { width: '100%', maxWidth: 840, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 10 },
  subBackBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, paddingRight: 8, gap: 2 },
  subTitle: { fontSize: 18, fontWeight: '700', letterSpacing: -0.2, flex: 1 },
})
