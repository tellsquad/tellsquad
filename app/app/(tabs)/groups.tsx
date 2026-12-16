import { useGroupMenu } from '../../src/useListMenus'
import { PinMark, pinsFirst } from '../../src/listActions'
import { rightClick } from '../../src/rightClick'
import { setTabBadge } from '../../src/tabBadges'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import { useApi } from '../../src/auth'
import { useDesktopRail } from '../../src/DesktopShell'
import { stamper, useLoad, useNow } from '../../src/hooks'
import { shortTime } from '../../src/format'
import { previewText } from '../../src/markdownParse'
import { usePalette } from '../../src/theme'
import { Badge, Banner, Empty, EmptyState, FilterChip as Chip, FilterChipBar, GroupAvatar, LargeTitle, ListSearch, SettingsButton, SmallButton, StatusMark } from '../../src/ui'
import { baselineGroups, unreadGroups, useGroupSeen } from '../../src/groupSeen'
import { groupRowStatus } from '../../src/chatList'
import type { GroupListItem } from '../../src/types'
import { t, tn } from '../../src/i18n'

export default function Groups() {
  const api = useApi()
  const p = usePalette()
  const now = useNow()
  const desktopRail = useDesktopRail()
  const stamp = useRef(stamper<Awaited<ReturnType<typeof api.groups>>>()).current
  const groupsLoad = useLoad(async () => stamp(await api.groups()), { cacheKey: 'groups', pollMs: 8_000 })
  const { data, error, stale, refreshing, reload } = groupsLoad
  const groups = useMemo(() => data?.groups ?? [], [data])
  const [query, setQuery] = useState('')
  // 'all', 'unread', 'replying', or a bot's key: the groups that bot is in.
  const [picked, setFilter] = useState('all')
  const seen = useGroupSeen()
  useEffect(() => {
    if (data) baselineGroups(data.groups ?? [])
  }, [data])
  const unread = useMemo(() => unreadGroups(groups, seen), [groups, seen])
  const { setMenu, pins, sheet } = useGroupMenu(groupsLoad, unread)
  // The tab's number follows this list at once.
  useEffect(() => {
    if (data) setTabBadge('groups', unread.size, data.at ?? 0)
  }, [data, unread])
  const replying = groups.filter((g) => g.running).length
  // A chip per bot, the bots in most groups first.
  const bots = useMemo(() => {
    const by = new Map<string, { key: string; name: string; count: number }>()
    for (const g of groups) {
      for (const m of g.members) {
        const cur = by.get(m.key)
        if (cur) cur.count++
        else by.set(m.key, { key: m.key, name: m.name, count: 1 })
      }
    }
    return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [groups])
  // A bot that has left every group no longer has a chip: show all again.
  const filter = picked === 'all' || picked === 'unread' || picked === 'replying' || bots.some((b) => b.key === picked) ? picked : 'all'
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return pinsFirst(groups.filter((g) => {
      if (filter === 'unread' && !unread.has(g.id)) return false
      if (filter === 'replying' && !g.running) return false
      if (filter !== 'all' && filter !== 'unread' && filter !== 'replying' && !g.members.some((m) => m.key === filter)) return false
      if (
        q &&
        !g.name.toLowerCase().includes(q) &&
        !g.members.some((m) => m.name.toLowerCase().includes(q)) &&
        !(g.lastMessage?.text ?? '').toLowerCase().includes(q)
      )
        return false
      return true
    }), g => pins.includes(g.id))
  }, [groups, query, filter, unread, pins])

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.bg, overflow: 'hidden' }} edges={['top']}>
      <FlatList
        data={shown}
        keyExtractor={(g) => g.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 24 }}
        ListHeaderComponent={
          <View>
            <LargeTitle
              title={t('groups.title')} subtitle={t('groups.scope')}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <SmallButton label={t('groups.new')} primary onPress={() => router.push('/new-group')} style={{ marginTop: 0, marginRight: desktopRail ? 0 : 10 }} />
                  {desktopRail ? null : <SettingsButton />}
                </View>
              }
            />
            {groups.length ? (
              <>
                <ListSearch value={query} onChangeText={setQuery} placeholder={tn('groups.searchN', groups.length)} />
                <FilterChipBar>
                  <Chip label={t('chats.all')} active={filter === 'all'} onPress={() => setFilter('all')} />
                  <Chip label={unread.size ? t('chats.unreadN', { count: unread.size }) : t('chats.unread')} active={filter === 'unread'} onPress={() => setFilter('unread')} />
                  <Chip label={replying ? t('groups.replyingN', { count: replying }) : t('groups.replying')} active={filter === 'replying'} onPress={() => setFilter('replying')} />
                  {bots.map((b) => (
                    <Chip key={b.key} label={b.name} active={filter === b.key} onPress={() => setFilter(filter === b.key ? 'all' : b.key)} />
                  ))}
                </FilterChipBar>
              </>
            ) : null}
            {error ? <Banner text={error} /> : stale ? <Banner text={t('common.stale')} tone="info" /> : null}
          </View>
        }
        ListEmptyComponent={
          data ? (
            groups.length ? (
              <Empty text={t('groups.noMatch')} />
            ) : (
              <EmptyState icon="people-outline" title={t('groups.emptyTitle')} text={t('groups.emptyText')} />
            )
          ) : undefined
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} />}
        renderItem={({ item }) => <GroupRow group={item} pinned={pins.includes(item.id)} onOptions={() => setMenu(item)} now={now} unread={unread.has(item.id)} />}
      />
      {sheet}
    </SafeAreaView>
  )
}

function GroupRow({ group, now, unread, pinned, onOptions }: { pinned: boolean; onOptions: () => void; group: GroupListItem; now: Date; unread: boolean }) {
  const p = usePalette()
  const line = group.running
    ? t('groups.typing', { name: group.speaking ?? group.frontDoor ?? t('groups.aBot') })
    : group.lastMessage
      ? t('groups.lastLine', { speaker: group.lastMessage.speaker, text: previewText(group.lastMessage.text) })
      : tn('groups.botCount', group.members.length)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={t('chats.longPress')}
      onLongPress={onOptions} {...rightClick(onOptions)}
      onPress={() => router.push({ pathname: '/group/[id]', params: { id: group.id } })}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
    >
      <StatusMark tile status={groupRowStatus(group, unread)}>
        <GroupAvatar logo={group.logo} icon={group.icon} seed={group.id} topicIcon={group.topicIcon} name={group.name} count={group.members.length} />
      </StatusMark>
      <View style={[styles.body, { borderBottomColor: p.border }]}>
        <View style={styles.top}>
          <Text style={[styles.name, { color: p.text }, unread && { fontWeight: '700' }]} numberOfLines={1}>
            {group.name}
          </Text>
          {pinned && <PinMark />}
          <Text style={{ color: unread ? p.primary : p.secondary, fontSize: 13 }}>{shortTime(group.lastMessage?.at, now)}</Text>
        </View>
        <View style={styles.bottom}>
          <Text style={{ color: group.running ? p.primary : unread ? p.text : p.secondary, fontSize: 14, flex: 1, marginRight: 8 }} numberOfLines={1}>
            {line}
          </Text>
          {unread ? <Badge count={1} /> : null}
        </View>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16 },
  body: { flex: 1, marginLeft: 12, paddingVertical: 12, paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { fontSize: 16, fontWeight: '600', flex: 1, marginRight: 8 },
  bottom: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
})
