import { readCache, writeCache } from '../../src/cache'
import { followUpReason, type FollowUps } from '../../src/followUp'
import { rightClick } from '../../src/rightClick'
import { isUnreadChat, setTabBadge, unreadChatCount } from '../../src/tabBadges'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { Alert } from '../../src/notice'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useFocusEffect } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { ActionSheet, type SheetOption } from '../../src/ActionSheet'
import { useApi } from '../../src/auth'
import { botRowStatus, isMuted, isSilentReply, pinnedFirst, statusWord } from '../../src/chatList'
import { useDesktopRail } from '../../src/DesktopShell'
import { openBot } from '../../src/navigation'
import { errorMessage, stamper, useLoad, useNow } from '../../src/hooks'
import { shortTime } from '../../src/format'
import { replyBody } from '../../src/reply'
import { previewText } from '../../src/markdownParse'
import { parentOf } from '../../src/subBots'
import { CHAT_FONT_CAP, TYPE_LABELS, TYPE_ORDER, usePalette } from '../../src/theme'
import { API_BASE_URL } from '../../src/config'
import { tabToRestore } from '../../src/lastTab'
import { baselineChats, markChatSeen, useChatSeen } from '../../src/chatSeen'
import { onAlertsReadConfirmed, useAlertReads, withAlertReads } from '../../src/alertReads'
import { toast } from '../../src/toast'
import { BotAvatar, Badge, Banner, StatusMark, FilterChip as Chip, FilterChipBar, Empty, LargeTitle, ListSearch, SettingsButton, SmallButton, mutedUntilLabel } from '../../src/ui'
import type { BotType, FileBot, InboxBot } from '../../src/types'
import { chatRowKey, isUnreadFriend, withSavedChats, type ChatRow } from '../../src/savedChat'
import { PersonAvatar, useFriends } from '../../src/friendsUi'
import { markGroupSeen, useGroupSeen } from '../../src/groupSeen'
import type { Friend } from '../../src/types'
import { SavedAvatar } from '../../src/SavedAvatar'
import { t, tn } from '../../src/i18n'

type Filter = 'all' | 'unread' | 'follow' | BotType

// The app always starts here. On a fresh start, go to the tab that was open last instead.
export default function ChatsOrLastTab() {
  const [goTo, setGoTo] = useState(tabToRestore)
  // Once: this screen stays mounted behind the others, and a later tap on Chats must land on Chats.
  useEffect(() => {
    if (!goTo) return
    router.replace(`/${goTo}`)
    setGoTo(null)
  }, [goTo])
  // Nothing for that one frame, so Chats does not flash before the other tab.
  return goTo ? null : <Chats />
}

function Chats() {
  const api = useApi()
  const p = usePalette()
  const now = useNow()
  const desktopRail = useDesktopRail()
  const stamp = useRef(stamper<Awaited<ReturnType<typeof api.bots>>>()).current
  const { data, error, stale, refreshing, reload, refresh, setData } = useLoad(async () => stamp(await api.bots()), { cacheKey: 'bots', pollMs: 8_000 })
  // Alerts just read in a chat count as read here at once, and the list asks again once the server has them.
  const alertReads = useAlertReads()
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useEffect(() => onAlertsReadConfirmed((landed) => void refreshRef.current().then((ok) => ok && landed())), [])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  // Saved chats (file bots) sit among the bots, placed by their newest item.
  const saved = useLoad(() => api.fileBots(), { cacheKey: 'file-bots' })
  const savedQuery = filter === 'all' ? query.trim() : ''
  const [search, setSearch] = useState<{ query: string; matches: Map<string, string>; error?: string } | null>(null)
  const [searchAttempt, setSearchAttempt] = useState(0)
  useFocusEffect(useCallback(() => {
    setSearch(null)
    if (!savedQuery || !saved.data?.fileBots.length) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const result = await api.searchSavedChats(savedQuery)
        if (active) setSearch({ query: savedQuery, matches: new Map((result.matches ?? []).map(hit => [hit.fileBotId, hit.text])) })
      } catch (e) {
        if (active) setSearch({ query: savedQuery, matches: new Map(), error: errorMessage(e) })
      }
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [api, savedQuery, saved.data?.fileBots.length, searchAttempt]))
  const activeSearch = savedQuery && search?.query === savedQuery ? search : null
  const searchingSaved = !!savedQuery && !!saved.data?.fileBots.length && !activeSearch
  // Friends' chats sit among the bots too, once a line was written.
  const friendsLoad = useFriends(8_000)
  const friends = useMemo(() => friendsLoad.data?.friends ?? [], [friendsLoad.data])
  const groupSeen = useGroupSeen()
  const friendsUnread = friends.filter((f) => isUnreadFriend(f, groupSeen)).length

  const [followUps, setFollowUps] = useState<FollowUps>(() => readCache<FollowUps>('chat-follow-ups') ?? {})
  const [processing, setProcessing] = useState<string | null>(null)
  function setFollow(id: string, marked: boolean, at?: string) {
    setFollowUps(prev => {
      const next = { ...prev, [id]: marked ? { marked: true as const } : { dismissedAt: at } }
      writeCache('chat-follow-ups', next)
      return next
    })
  }

  const pins = useMemo(() => data?.pins ?? [], [data])
  const pinSaves = useRef<Promise<void>>(Promise.resolve())
  const [menuFor, setMenuFor] = useState<InboxBot | null>(null)
  const bots = useMemo(() => pinnedFirst(withAlertReads(data?.bots ?? [], alertReads), pins), [data, pins, alertReads])
  const chatSeen = useChatSeen()
  const unread = bots.filter((bot) => isUnreadChat(bot, chatSeen)).length + friendsUnread
  // The tab's number follows this list at once (muted bots left out there).
  // Stamped with when the list was asked for: while this tab
  // is not on screen its copy goes stale, and must not go over the tab bar's newer number.
  useEffect(() => {
    if (data) setTabBadge('chats', unreadChatCount(withAlertReads(data.bots ?? [], alertReads), new Date(), chatSeen) + friendsUnread, data.at ?? 0)
  }, [data, chatSeen, friendsUnread, alertReads])
  // Chats this phone has not opened yet start as read, so nothing lights up on install.
  useEffect(() => {
    if (data?.bots) baselineChats(data.bots.map((b) => ({ id: b.key, lastMessage: b.lastMessage })))
  }, [data])
  // Bots still on their default "Hermes 40069" name (sub-bots have their own names).

  // Type filters only help once there are enough bots to need them.
  const typesPresent = bots.length >= 6 ? TYPE_ORDER.filter((t) => bots.some((b) => b.type === t)) : []

  const shown = useMemo((): ChatRow[] => {
    const q = query.trim().toLowerCase()
    const matching = bots.filter((b) => {
      if (filter === 'unread' && !isUnreadChat(b, chatSeen)) return false
      if (filter === 'follow' && !followUpReason(followUps, b.key, b.lastMessage)) return false
      if (filter !== 'all' && filter !== 'unread' && filter !== 'follow' && b.type !== filter) return false
      if (q && !b.name.toLowerCase().includes(q) && !(b.lastMessage?.text ?? '').toLowerCase().includes(q)) return false
      return true
    })
    const savedShown =
      filter !== 'all' ? [] : (saved.data?.fileBots ?? []).filter((fb) => !q || activeSearch?.matches.has(fb.id) || fb.name.toLowerCase().includes(q) || (fb.last?.text ?? '').toLowerCase().includes(q))
    const friendsShown =
      filter !== 'all' && filter !== 'unread' && filter !== 'follow'
        ? []
        : friends.filter(
            (f) =>
              (filter !== 'follow' || !!followUpReason(followUps, 'friend:' + f.userId, f.lastMessage)) &&
              (filter !== 'unread' || isUnreadFriend(f, groupSeen)) &&
              (!q || f.nickname?.toLowerCase().includes(q) || f.name.toLowerCase().includes(q) || f.handle.includes(q) || (f.lastMessage?.text ?? '').toLowerCase().includes(q)),
          )
    const rows = withSavedChats(matching, pins, savedShown, friendsShown)
    if (filter !== 'follow') return rows
    // Keep the inbox order within each priority. Put explicit requests for me first.
    const priority = (row: ChatRow) => {
      const reason = row.kind === 'bot' ? followUpReason(followUps, row.bot.key, row.bot.lastMessage)
        : row.kind === 'friend' ? followUpReason(followUps, 'friend:' + row.friend.userId, row.friend.lastMessage) : null
      if (reason === 'follow.yours' || reason === 'follow.yourReview' || reason === 'follow.marked') return 0
      return reason === 'follow.customer' ? 2 : 1
    }
    return rows.sort((a, b) => priority(a) - priority(b))
  }, [bots, query, filter, saved.data, activeSearch, pins, chatSeen, friends, groupSeen, followUps])

  const mute = async (bot: InboxBot, minutes: number) => {
    try {
      const { mutedUntil } = await api.setPushRule({ sourceType: bot.sourceType, sourceId: bot.sourceId, muteMinutes: minutes })
      setData((d) => (d ? { ...d, bots: d.bots.map((b) => (b.sourceId === bot.sourceId ? { ...b, mutedUntil } : b)) } : d))
      toast(minutes ? t('chats.muted') : t('chats.unmuted'))
    } catch (e) {
      Alert.alert(minutes ? t('chats.muteFailed') : t('chats.unmuteFailed'), errorMessage(e))
    }
  }

  const togglePin = (bot: InboxBot) => {
    const next = pins.includes(bot.key) ? pins.filter((k) => k !== bot.key) : [...pins, bot.key]
    setData((d) => (d ? { ...d, pins: next } : d))
    // One save at a time, so two quick pins cannot reach the server out of order.
    pinSaves.current = pinSaves.current
      .then(() => api.setPins(next))
      .then(
        () => undefined,
        (e) => {
          // The server's list, not the one before this tap: a newer pin may have landed since.
          void reload()
          Alert.alert(t('chats.pinFailed'), errorMessage(e))
        },
      )
  }

  async function markRead(bot: InboxBot) {
    if (processing) return
    setProcessing(bot.key)
    try {
      if (bot.unread) {
        let remaining = bot.unread
        const snapshot = Date.parse(bot.lastMessage?.at ?? '')
        let before = new Date((Number.isFinite(snapshot) ? Math.min(snapshot, Date.now()) : Date.now()) + 1).toISOString()
        while (remaining > 0) {
          const { alerts } = await api.alerts('unread', before)
          if (!alerts.length) break
          const ids = alerts.filter(a => a.sourceId === bot.sourceId && a.sourceType === bot.sourceType).map(a => a.id)
          if (ids.length) await api.markAlertsRead(ids)
          remaining -= ids.length
          const oldest = alerts[alerts.length - 1].createdAt
          if (oldest >= before) break
          before = oldest
        }
      }
      markChatSeen(bot.key, bot.lastMessage?.at)
      await reload()
    } catch (e) { toast(errorMessage(e)) }
    finally { setProcessing(null) }
  }
  const followCount = bots.filter(b => followUpReason(followUps, b.key, b.lastMessage)).length +
    friends.filter(f => followUpReason(followUps, 'friend:' + f.userId, f.lastMessage)).length

  const menuOptions = (bot: InboxBot): SheetOption[] => {
    const pinned = pins.includes(bot.key)
    const pin: SheetOption = { label: pinned ? t('chats.unpin') : t('chats.pin'), icon: pinned ? 'pin-outline' : 'pin', onPress: () => togglePin(bot) }
    const info: SheetOption = { label: t('chats.botSettings'), icon: 'settings-outline', onPress: () => router.push({ pathname: '/bot/[key]', params: { key: bot.key } }) }
    const reason = followUpReason(followUps, bot.key, bot.lastMessage)
    const flag: SheetOption = { label: t(reason ? 'follow.done' : 'follow.flag'), icon: reason ? 'checkmark' : 'flag-outline', onPress: () => setFollow(bot.key, !reason, bot.lastMessage?.at) }
    if (isMuted(bot, now)) return [flag, pin, { label: t('chats.unmute'), icon: 'notifications-outline', onPress: () => void mute(bot, 0) }, info]
    return [
      flag, pin,
      { label: t('chats.mute1h'), icon: 'time-outline', onPress: () => void mute(bot, 60) },
      { label: t('chats.mute8h'), icon: 'moon-outline', onPress: () => void mute(bot, 480) },
      { label: t('chats.mute1w'), icon: 'calendar-outline', onPress: () => void mute(bot, 10080) },
      info,
    ]
  }

  const totalRows = bots.length + friends.filter((f) => !f.former).length + (saved.data?.fileBots.length ?? 0)
  const headerSubtitle =
    filter === 'follow'
      ? tn('follow.queueSubtitle', followCount)
      : filter === 'unread'
        ? tn('chats.unreadSubtitle', unread)
        : t('chats.scope')

  const searchPlaceholder =
    filter === 'follow'
      ? followCount ? tn('chats.searchFollowUpN', followCount) : t('chats.search')
      : totalRows ? tn('chats.searchN', totalRows) : t('chats.search')

  const header = (
    <View>
      <LargeTitle title={t('chats.title')} subtitle={headerSubtitle} right={desktopRail ? undefined : <SettingsButton />} />
      <ListSearch value={query} onChangeText={setQuery} placeholder={searchPlaceholder} />
      <FilterChipBar>
        <Chip label={t('chats.all')} active={filter === 'all'} onPress={() => setFilter('all')} />
        <Chip label={unread ? t('chats.unreadN', { count: unread }) : t('chats.unread')} active={filter === 'unread'} onPress={() => setFilter('unread')} />
        <Chip label={t('follow.title') + (followCount ? ' ' + followCount : '')} active={filter === 'follow'} onPress={() => setFilter('follow')} />
        {typesPresent.map((ty) => (
          <Chip key={ty} label={TYPE_LABELS[ty]} active={filter === ty} onPress={() => setFilter(ty)} />
        ))}
      </FilterChipBar>
      {activeSearch?.error ? (
        <View>
          <Banner text={activeSearch.error} />
          <SmallButton label={t('common.retry')} onPress={() => setSearchAttempt(attempt => attempt + 1)} />
        </View>
      ) : null}
      {error ? (
        <View>
          <Banner text={error} />
          <SmallButton label={t('common.retry')} onPress={() => void reload()} style={{ alignSelf: 'flex-start', marginLeft: 16 }} />
        </View>
      ) : stale ? (
        <Banner text={t('common.stale')} tone="info" />
      ) : null}
    </View>
  )

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.bg, overflow: 'hidden' }} edges={['top']}>
      <FlatList
        data={shown}
        keyExtractor={chatRowKey}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: 24 }}
        ListEmptyComponent={searchingSaved ? <ActivityIndicator /> : activeSearch?.error ? undefined : data ? query.trim() || bots.length ? <Empty text={t(!query && filter === 'follow' ? 'follow.empty' : !query && filter === 'unread' ? 'follow.readEmpty' : query.trim() ? 'saved.noMatch' : 'chats.noMatch')} /> : <FirstRun /> : undefined}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setSearchAttempt(attempt => attempt + 1)
              void saved.refetch()
              void reload()
            }}
          />
        }
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          if (item.kind === 'saved') return <SavedRow fileBot={item.fileBot} now={now} match={activeSearch?.matches.get(item.fileBot.id)} query={savedQuery} />
          const bot = item.kind === 'bot' ? item.bot : null
          const friend = item.kind === 'friend' ? item.friend : null
          const id = bot?.key ?? 'friend:' + friend!.userId
          const last = bot ? bot.lastMessage : friend!.lastMessage
          const reason = followUpReason(followUps, id, last)
          const queued = filter === 'follow' || filter === 'unread'
          const description = queued && reason ? t(reason) : undefined
          const parentName = bot?.subBot ? parentOf(bots, bot)?.name : undefined
          const row = bot ? <BotRow unread={isUnreadChat(bot, chatSeen)} bot={bot} parentName={parentName} now={now} pinned={pins.includes(bot.key)} seenAt={chatSeen[bot.key]} onOptions={setMenuFor} description={description} compact={queued} /> :
            <FriendRow friend={friend!} now={now} unread={isUnreadFriend(friend!, groupSeen)} onFlag={() => setFollow(id, !reason, last?.at)} description={description} compact={queued} />
          if (!queued) return row
          const action = t(filter === 'follow' ? 'follow.done' : 'follow.read')
          return (
            <View style={[styles.queueRow, { borderBottomColor: p.border }]}>
              <View style={{ flex: 1, minWidth: 0 }}>{row}</View>
              <Pressable accessibilityRole="button" nativeID={'queue-action-' + id} disabled={processing === id}
                accessibilityLabel={action + ', ' + (bot?.name ?? friend?.name)}
                onPress={async () => {
                  const index = shown.findIndex(entry => chatRowKey(entry) === chatRowKey(item))
                  const next = shown[index + 1] ?? shown[index - 1]
                  const nextId = next?.kind === 'bot' ? next.bot.key : next?.kind === 'friend' ? 'friend:' + next.friend.userId : null
                  if (filter === 'follow') setFollow(id, false, last?.at)
                  else if (bot) await markRead(bot)
                  else if (friend?.groupId) markGroupSeen(friend.groupId, last?.at)
                  if (Platform.OS === 'web') requestAnimationFrame(() => {
                    const target = nextId ? document.getElementById('queue-action-' + nextId) : document.querySelector<HTMLElement>('[role="button"][aria-pressed="true"]')
                    target?.focus()
                  })
                }} style={({ pressed }) => [styles.queueAction, { backgroundColor: pressed ? p.chip : p.card, borderColor: p.buttonBorder }]}>
                <Ionicons name={filter === 'follow' ? 'checkmark-circle-outline' : 'checkmark-done'} size={15} color={p.primary} />
                <Text style={{ color: p.primary, fontSize: 11.5, textAlign: 'center', fontWeight: '600' }}>{action}</Text>
              </Pressable>
            </View>
          )
        }}
      />
      <ActionSheet
        visible={menuFor !== null}
        title={menuFor?.name}
        subtitle={menuFor && isMuted(menuFor, now) ? mutedUntilLabel(menuFor.mutedUntil, now) : menuFor?.subBot ? t('chats.muteSubBotNote') : undefined}
        options={menuFor ? menuOptions(menuFor) : []}
        onClose={() => setMenuFor(null)}
      />
    </SafeAreaView>
  )
}

/** A new account's first screen: one clear way to get a bot. */
function FirstRun() {
  const p = usePalette()
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 32, paddingTop: 72 }}>
      <Ionicons name="chatbubbles-outline" size={52} color={p.secondary} />
      <Text style={{ color: p.text, fontSize: 20, fontWeight: '700', marginTop: 14 }}>{t('chats.firstTitle')}</Text>
      <Text style={{ color: p.secondary, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 8 }}>
        {t('chats.firstBody')}
      </Text>
      <SmallButton
        label={t('chats.createBot')}
        primary
        onPress={() => void WebBrowser.openBrowserAsync(`${API_BASE_URL}/dashboard`)}
        style={{ marginRight: 0, marginTop: 18, paddingHorizontal: 22, paddingVertical: 10 }}
      />
      <SmallButton label={t('chats.connectOwn')} onPress={() => router.push('/new-bot')} style={{ marginRight: 0 }} />
    </View>
  )
}

/** A Saved chat in the list: the bookmark, its name, and its newest note or file. */
function FriendRow({ friend, now, unread, onFlag, description, compact }: { description?: string; compact?: boolean; friend: Friend; now: Date; unread: boolean; onFlag: () => void }) {
  const p = usePalette()
  const name = friend.nickname ?? friend.name
  const last = friend.lastMessage
  const body = !last ? '' : last.attachmentName && !last.text ? t('friends.previewFile', { name: last.attachmentName }) : previewText(replyBody(last.text))
  return (
    <Pressable
      onLongPress={onFlag} {...rightClick(onFlag)}
      onPress={() => friend.groupId && router.push({ pathname: '/group/[id]', params: { id: friend.groupId, fId: friend.userId, fName: friend.name, fHandle: friend.handle } })}
      accessibilityRole="button"
      accessibilityLabel={[t('friends.chatWith', { name }), body, description].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
    >
      <PersonAvatar userId={friend.userId} name={name} size={compact ? 40 : AVATAR} />
      <View style={[styles.rowBody, { borderBottomColor: p.border }, compact && styles.compactBody]}>
        <View style={styles.rowTop}>
          <View style={styles.nameRow}>
            <Text style={[styles.name, { color: p.text }]} maxFontSizeMultiplier={CHAT_FONT_CAP} numberOfLines={1}>
              {name}
            </Text>
          </View>
          <Text style={{ color: unread ? p.primary : p.secondary, fontSize: 13 }} maxFontSizeMultiplier={CHAT_FONT_CAP}>{last ? shortTime(last.at, now) : ''}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={[styles.preview, { color: unread ? p.text : p.secondary, flex: 1 }]} maxFontSizeMultiplier={CHAT_FONT_CAP} numberOfLines={compact ? 2 : 1}>
            {last?.mine ? t('chats.previewMine', { text: body }) : body}
          </Text>
          {unread ? <Badge count={1} /> : null}
        </View>
        {description && <Text style={{ fontSize: 12, color: p.secondary }} numberOfLines={1}>{description}</Text>}
      </View>
    </Pressable>
  )
}

function SavedRow({ fileBot, now, match, query }: { fileBot: FileBot; now: Date; match?: string; query: string }) {
  const p = usePalette()
  const last = fileBot.last
  const preview = !last ? t('saved.previewEmpty') : last.kind === 'file' ? t('saved.previewFile', { name: last.text }) : previewText(last.text)
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/files/[id]', params: { id: fileBot.id, name: fileBot.name, ...(match !== undefined ? { q: query } : {}) } })}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
    >
      <SavedAvatar size={AVATAR} />
      <View style={[styles.rowBody, { borderBottomColor: p.border }]}>
        <View style={styles.rowTop}>
          <View style={styles.nameRow}>
            <Text style={[styles.name, { color: p.text }]} maxFontSizeMultiplier={CHAT_FONT_CAP} numberOfLines={1}>
              {fileBot.name}
            </Text>
            <Text style={[styles.kind, { color: p.secondary, borderColor: p.buttonBorder }]} maxFontSizeMultiplier={CHAT_FONT_CAP}>{t('saved.kind')}</Text>
          </View>
          <Text style={{ color: p.secondary, fontSize: 13 }} maxFontSizeMultiplier={CHAT_FONT_CAP}>{last ? shortTime(last.at, now) : ''}</Text>
        </View>
        <Text style={[styles.preview, { color: p.secondary }]} maxFontSizeMultiplier={CHAT_FONT_CAP} numberOfLines={1}>
          {match ?? preview}
        </Text>
      </View>
    </Pressable>
  )
}

function BotRow({ bot, parentName, now, pinned, seenAt, onOptions, unread, description, compact }: { description?: string; compact?: boolean; unread: boolean; bot: InboxBot; parentName?: string; now: Date; pinned: boolean; seenAt: number | undefined; onOptions: (bot: InboxBot) => void }) {
  const p = usePalette()
  const preview =
    bot.lastMessage?.text
      ? isSilentReply(bot.lastMessage.text)
        ? t('chats.noReplyNeeded')
        : bot.lastMessage.mine ? t('chats.previewMine', { text: previewText(bot.lastMessage.text) }) : previewText(bot.lastMessage.text)
      : bot.type === 'coding_workspace'
        ? bot.status ?? t('chats.workspace')
        : bot.chattable ? t('chats.tapToStart') : t('chats.alertsOnly')
  const tagLabel = parentName
    ? `${t('bots.subBot')} · ${parentName}`
    : `${TYPE_LABELS[bot.type]}${bot.status && bot.status !== 'running' && statusWord(bot.status) ? ` · ${statusWord(bot.status)}` : ''}`
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[bot.name, bot.replying ? t('chats.typing') : preview, description, unread ? t('chats.unread') : null, shortTime(bot.lastMessage?.at, now)].filter(Boolean).join(', ')}
      onPress={() => openBot(bot)}
      onLongPress={() => onOptions(bot)} {...rightClick(() => onOptions(bot))}
      accessibilityHint={t('chats.longPress')}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
    >
      <StatusMark tile status={botRowStatus(bot, seenAt)} size={compact ? 36 : AVATAR}>
        <BotAvatar logo={bot.logo} icon={bot.icon} seed={bot.key} name={bot.name} framework={bot.type} accent={bot.color} size={compact ? 36 : AVATAR} />
      </StatusMark>
      <View style={[styles.rowBody, { borderBottomColor: p.border }, compact && styles.compactBody]}>
        <View style={styles.rowTop}>
          {/* The framework or parent bot beside the name: a renamed or sub-bot stays clear in the inbox. */}
          <View style={styles.nameRow}>
            <Text style={[styles.name, { color: p.text }, unread && { fontWeight: '700' }]} maxFontSizeMultiplier={CHAT_FONT_CAP} numberOfLines={1}>
              {bot.name}
            </Text>
            {!compact && bot.type !== 'inbox_bot' ? (
              <Text style={[styles.kind, { color: p.secondary, borderColor: p.buttonBorder }]} maxFontSizeMultiplier={CHAT_FONT_CAP} numberOfLines={1}>
                {tagLabel}
              </Text>
            ) : null}
          </View>
          {pinned ? <Ionicons name="pin" size={13} color={p.secondary} style={{ marginRight: 6 }} accessibilityLabel={t('chats.pinned')} /> : null}
          <Text style={{ color: p.secondary, fontSize: 13 }} maxFontSizeMultiplier={CHAT_FONT_CAP}>{shortTime(bot.lastMessage?.at, now)}</Text>
        </View>
        <View style={styles.rowTop}>
          <Text style={[styles.preview, { color: bot.replying ? p.primary : unread ? p.text : p.secondary }]} maxFontSizeMultiplier={CHAT_FONT_CAP} numberOfLines={compact ? 2 : 1}>
            {bot.replying ? t('chats.typing') : preview}
          </Text>
          {isMuted(bot, now) ? <Ionicons name="notifications-off" size={14} color={p.secondary} style={{ marginRight: 6 }} accessibilityLabel={t('chats.muted')} /> : null}
          <Badge count={bot.unread} muted={isMuted(bot, now)} />
        </View>
        {description && <Text style={{ fontSize: 12, color: p.secondary, marginTop: 2 }} numberOfLines={1}>{description}</Text>}
      </View>
    </Pressable>
  )
}

/** Chat-list avatars: Telegram's size. */
const AVATAR = 52

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 12 },
  queueRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, paddingEnd: 8, gap: 4 },
  queueAction: { minWidth: 48, maxWidth: 76, minHeight: 38, paddingHorizontal: 7, paddingVertical: 4, justifyContent: 'center', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 9 },
  compactBody: { minHeight: 72, paddingVertical: 8, paddingRight: 4, borderBottomWidth: 0, marginLeft: 9 },
  rowBody: { flex: 1, marginLeft: 12, paddingVertical: 10, paddingRight: 14, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 72, justifyContent: 'center' },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  nameRow: { flex: 1, flexDirection: 'row', alignItems: 'center', marginRight: 8, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  kind: { fontSize: 11, lineHeight: 15, fontWeight: '600', marginLeft: 7, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', flexShrink: 0, maxWidth: '50%' },
  preview: { fontSize: 15, flex: 1, marginRight: 8, marginTop: 3 },
})
