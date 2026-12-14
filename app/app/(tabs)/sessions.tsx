import { rightClick } from '../../src/rightClick'
import { useEffect, useMemo, useState } from 'react'
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { Alert } from '../../src/notice'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { ActionSheet, type SheetOption } from '../../src/ActionSheet'
import { useApi } from '../../src/auth'
import { useDesktopRail } from '../../src/DesktopShell'
import { errorMessage, useLoad, useNow } from '../../src/hooks'
import { shortTime } from '../../src/format'
import { readCache } from '../../src/cache'
import { GROUPS_CHIP, highlightParts, messageCountLabel, sessionBots, sessionRows, shortTitle, talkedGroups, type SessionMatches } from '../../src/sessionList'
import { openSession } from '../../src/navigation'
import { TextPrompt } from '../../src/TextPrompt'
import { toast } from '../../src/toast'
import { usePalette } from '../../src/theme'
import { BotAvatar, Banner, EmptyState, FilterChip as Chip, FilterChipBar, GroupAvatar, LargeTitle, ListSearch, SettingsButton, SmallButton } from '../../src/ui'
import { previewText } from '../../src/markdownParse'
import { replyBody } from '../../src/reply'
import type { BotList, GroupListItem, InboxBot, SessionItem } from '../../src/types'
import { t, tn } from '../../src/i18n'

export default function Sessions() {
  const api = useApi()
  const p = usePalette()
  const now = useNow()
  const desktopRail = useDesktopRail()
  const { data, error, refreshing, reload, setData } = useLoad(() => api.sessions(), { cacheKey: 'sessions', pollMs: 15_000 })
  const sessions = useMemo(() => data?.sessions ?? [], [data])
  // Group chats are conversations too: one row each, from the same list the Groups tab shows.
  const groupsLoad = useLoad(() => api.groups(), { cacheKey: 'groups', pollMs: 15_000 })
  const groups = useMemo(() => talkedGroups(groupsLoad.data?.groups ?? []), [groupsLoad.data])
  const total = sessions.length + groups.length
  const [query, setQuery] = useState('')
  const [botKey, setBotKey] = useState<string | null>(null)
  const [menuFor, setMenuFor] = useState<SessionItem | null>(null)
  const [renaming, setRenaming] = useState<SessionItem | null>(null)
  const [picking, setPicking] = useState(false)
  const [bots, setBots] = useState<InboxBot[]>([])
  const [confirmDelete, setConfirmDelete] = useState<SessionItem | null>(null)
  // Sessions whose messages hold the words searched for (the server searches; titles match here).
  const [matches, setMatches] = useState<{ q: string; found: SessionMatches } | null>(null)
  const trimmed = query.trim()
  useEffect(() => {
    if (trimmed.length < 2) return
    let live = true
    const t = setTimeout(() => {
      api
        .searchSessions(trimmed)
        .then((r) => live && setMatches({ q: trimmed, found: new Map(r.matches.map((m) => [`${m.key} ${m.id}`, m.snippet])) }))
        // Titles still match without it; stop saying the messages are being searched.
        .catch(() => live && setMatches({ q: trimmed, found: new Map() }))
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [api, trimmed])
  const found = matches && matches.q === trimmed ? matches.found : undefined

  const chips = useMemo(() => [...(groups.length ? [{ key: GROUPS_CHIP, name: t('sessions.groupsChip') }] : []), ...sessionBots(sessions)], [groups.length, sessions])
  // A filter for a bot whose sessions are all gone shows everything again.
  const activeBot = botKey && chips.some((c) => c.key === botKey) ? botKey : null
  const rows = useMemo(() => sessionRows(sessions, { botKey: activeBot, query, now, matches: found, groups }), [sessions, activeBot, query, now, found, groups])
  const shownCount = rows.filter((r) => r.kind !== 'section').length
  const reloadAll = () => {
    void groupsLoad.reload()
    return reload()
  }

  const act = async (input: Parameters<typeof api.sessionAction>[0], done: string) => {
    try {
      const r = await api.sessionAction(input)
      toast(done)
      void reload()
      return r
    } catch (e) {
      Alert.alert(t('sessions.didNotWork'), errorMessage(e))
      return null
    }
  }

  type NewTarget = Pick<InboxBot, 'key' | 'name' | 'color' | 'avatarLetter' | 'type'> & { status?: string | null }
  const startNew = async (bot: NewTarget) => {
    const r = await act({ action: 'new', key: bot.key }, t('sessions.newStarted'))
    if (!r) return
    router.push({ pathname: '/chat/[key]', params: { key: bot.key, session: '', name: bot.name, color: bot.color, letter: bot.avatarLetter, type: bot.type, status: bot.status ?? '', chattable: '1' } })
  }

  const openPicker = () => {
    // A bot chosen in the chips above: start with it straight away, no need to ask which.
    const chosen = activeBot && activeBot !== GROUPS_CHIP ? sessions.find((s) => s.key === activeBot) : undefined
    if (chosen) {
      void startNew({ key: chosen.key, name: chosen.botName, color: chosen.color, avatarLetter: chosen.avatarLetter, type: chosen.framework })
      return
    }
    // The Chats list's copy is enough to choose from, and needs no wait.
    const list = (readCache<BotList>('bots')?.bots ?? []).filter((b) => b.sourceType === 'instance' && b.chattable)
    setBots(list)
    setPicking(true)
    api
      .bots()
      .then((r) => setBots(r.bots.filter((b) => b.sourceType === 'instance' && b.chattable)))
      .catch(() => undefined)
  }

  const remove = (s: SessionItem) => {
    // Gone from the list at once; a failure puts it back on the next load.
    setData((d) => (d ? { ...d, sessions: d.sessions.filter((x) => !(x.key === s.key && x.id === s.id)) } : d))
    void act({ action: 'delete', key: s.key, id: s.id }, t('sessions.deleted'))
  }

  const menuOptions = (s: SessionItem): SheetOption[] => [
    { label: t('common.open'), icon: 'chatbubble-outline', onPress: () => openSession(s) },
    ...(s.current
      ? []
      : [{ label: t('sessions.continue'), icon: 'play-circle-outline' as const, onPress: () => void act({ action: 'resume', key: s.key, id: s.id }, t('sessions.backOn', { name: s.botName })) }]),
    { label: t('common.rename'), icon: 'pencil-outline', onPress: () => setRenaming(s) },
    { label: t('common.delete'), icon: 'trash-outline', danger: true, onPress: () => setConfirmDelete(s) },
  ]

  const header = (
    <View>
      <LargeTitle
        title={t('sessions.title')} subtitle={t('sessions.scope')}
        right={desktopRail ? undefined : <SettingsButton />}
      />
      <View style={styles.toolbar}>
        <SmallButton
          label={t('sessions.files')}
          icon="folder-outline"
          onPress={() => router.push({ pathname: '/chat-files', params: { bot: activeBot && activeBot !== GROUPS_CHIP ? activeBot : '' } })}
          style={{ marginTop: 0, marginRight: 0 }}
        />
        <SmallButton label={t('sessions.new')} icon="add" primary onPress={openPicker} style={{ marginTop: 0, marginRight: 0 }} />
      </View>
      {total > 0 ? (
        <ListSearch value={query} onChangeText={setQuery} placeholder={tn('sessions.searchN', total)} />
      ) : null}
      {chips.length > 1 ? (
        <FilterChipBar compactTop>
          <Chip label={t('sessions.allBots')} active={!activeBot} onPress={() => setBotKey(null)} />
          {chips.map((c) => (
            <Chip key={c.key} label={c.name} active={activeBot === c.key} onPress={() => setBotKey(c.key)} />
          ))}
        </FilterChipBar>
      ) : (
        <View style={{ height: 6 }} />
      )}
      {error || groupsLoad.error ? <Banner text={error ?? groupsLoad.error ?? ''} /> : null}
      {trimmed && shownCount > 0 ? (
        <Text style={[styles.count, { color: p.secondary }]}>
          {tn(trimmed.length >= 2 && !found ? 'sessions.withQuerySearching' : 'sessions.withQuery', shownCount, { query: trimmed })}
        </Text>
      ) : null}
    </View>
  )

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.bg, overflow: 'hidden' }} edges={['top']}>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          data && (groupsLoad.data || groupsLoad.error) ? (
            total ? (
              <Text style={{ color: p.secondary, fontSize: 15, textAlign: 'center', marginTop: 32, paddingHorizontal: 24 }}>
                {trimmed.length >= 2 && !found ? t('sessions.searchingMessages') : trimmed ? t('sessions.noMatch', { query: trimmed }) : t('sessions.noneForBot')}
              </Text>
            ) : (
              <EmptyState
                icon="albums-outline"
                title={t('sessions.emptyTitle')}
                text={t('sessions.emptyText')}
              />
            )
          ) : undefined
        }
        refreshControl={<RefreshControl refreshing={refreshing || groupsLoad.refreshing} onRefresh={reloadAll} />}
        renderItem={({ item }) =>
          item.kind === 'section' ? (
            <Text style={[styles.section, { color: p.secondary }]}>{item.label}</Text>
          ) : item.kind === 'group' ? (
            <GroupSessionRow group={item.group} now={now} />
          ) : (
            <SessionRowView session={{ ...item.session, logo: data?.logos?.[item.session.key] ?? item.session.logo }} snippet={item.snippet} query={trimmed} now={now} onOptions={setMenuFor} />
          )
        }
      />
      <ActionSheet
        visible={menuFor !== null}
        title={menuFor?.title}
        subtitle={menuFor ? t(menuFor.current ? 'sessions.menuSubCurrent' : 'sessions.menuSub', { bot: menuFor.botName, messages: messageCountLabel(menuFor.messageCount) }) : undefined}
        options={menuFor ? menuOptions(menuFor) : []}
        onClose={() => setMenuFor(null)}
      />
      <ActionSheet
        visible={picking}
        title={t('sessions.newWith')}
        subtitle={bots.length ? t('sessions.newWithSub') : t('sessions.noBots')}
        options={bots.map((b) => ({ label: b.name, icon: 'add-circle-outline' as const, onPress: () => void startNew(b) }))}
        onClose={() => setPicking(false)}
      />
      <ActionSheet
        visible={confirmDelete !== null}
        title={t('sessions.deleteTitle')}
        subtitle={
          confirmDelete
            ? t(
                confirmDelete.framework === 'openclaw'
                  ? confirmDelete.current ? 'sessions.deleteBodyWebCurrent' : 'sessions.deleteBodyWeb'
                  : confirmDelete.current ? 'sessions.deleteBodyCurrent' : 'sessions.deleteBody',
                { title: shortTitle(confirmDelete.title, 70), bot: confirmDelete.botName },
              )
            : undefined
        }
        subtitleLines={0}
        cancel
        options={confirmDelete ? [{ label: t('sessions.deleteSession'), icon: 'trash-outline', danger: true, onPress: () => remove(confirmDelete) }] : []}
        onClose={() => setConfirmDelete(null)}
      />
      <TextPrompt
        visible={renaming !== null}
        title={t('sessions.renameTitle')}
        initial={renaming?.title ?? ''}
        placeholder={t('sessions.namePlaceholder')}
        extra={renaming?.named ? { label: t('sessions.useFirst'), onPress: () => void act({ action: 'rename', key: renaming.key, id: renaming.id, title: '' }, t('sessions.nameRemoved')) } : undefined}
        onSave={(title) => {
          if (!renaming) return
          const s = renaming
          setData((d) => (d ? { ...d, sessions: d.sessions.map((x) => (x.key === s.key && x.id === s.id ? { ...x, title, named: true } : x)) } : d))
          void act({ action: 'rename', key: s.key, id: s.id, title }, t('sessions.renamed'))
        }}
        onClose={() => setRenaming(null)}
      />
    </SafeAreaView>
  )
}

/** A group chat in the list: unified typography with named sessions (Group name as title, latest message below). */
function GroupSessionRow({ group: g, now }: { group: GroupListItem; now: Date }) {
  const p = usePalette()
  const last = g.lastMessage
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/group/[id]', params: { id: g.id } })}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
    >
      <GroupAvatar logo={g.logo} icon={g.icon} seed={g.id} topicIcon={g.topicIcon} name={g.name} count={g.members.length} />
      <View style={[styles.body, { borderBottomColor: p.border }]}>
        <View style={[styles.top, { alignItems: 'flex-start' }]}>
          <Text style={[styles.title, { color: p.text }]} numberOfLines={1}>
            {g.name}
          </Text>
          <Text style={{ color: p.secondary, fontSize: 12.5 }}>{shortTime(last?.at, now)}</Text>
        </View>
        <Text style={{ color: p.secondary, fontSize: 13.5, marginTop: 2 }} numberOfLines={1}>
          {g.running ? <Text style={{ color: p.primary, fontWeight: '600' }}>{t('sessions.replyingDot')}</Text> : null}
          {last
            ? `${t('sessions.groupBadge', { bots: tn('groups.botCount', g.members.length) })} · ${t('groups.lastLine', { speaker: last.speaker, text: previewText(replyBody(last.text)) })}`
            : t('sessions.groupBadge', { bots: tn('groups.botCount', g.members.length) })}
        </Text>
      </View>
    </Pressable>
  )
}

function SessionRowView({
  session: s,
  snippet,
  query,
  now,
  onOptions,
}: {
  session: SessionItem
  snippet?: string
  query: string
  now: Date
  onOptions: (s: SessionItem) => void
}) {
  const p = usePalette()
  return (
    <Pressable
      onPress={() => openSession(s)}
      accessibilityRole="button"
      onLongPress={() => onOptions(s)} {...rightClick(() => onOptions(s))}
      accessibilityHint={t('sessions.rowHint')}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
    >
      <BotAvatar logo={s.logo} icon={s.icon} seed={s.key} name={s.botName} framework={s.framework} />
      <View style={[styles.body, { borderBottomColor: p.border }]}>
        <View style={[styles.top, { alignItems: 'flex-start' }]}>
          <Text style={[styles.title, { color: p.text }]} numberOfLines={1}>
            {s.title}
          </Text>
          <Text style={{ color: p.secondary, fontSize: 12.5 }}>{shortTime(s.lastAt, now)}</Text>
        </View>
        <View style={[styles.top, { marginTop: 2 }]}>
          <Text style={{ color: p.secondary, fontSize: 13.5, flex: 1 }} numberOfLines={1}>
            {s.running ? (
              <Text style={{ color: p.primary, fontWeight: '600' }}>{t('sessions.runningDot')}</Text>
            ) : s.current ? (
              <Text style={{ color: p.primary, fontWeight: '600' }}>{t('sessions.currentDot')}</Text>
            ) : null}
            {t('sessions.menuSub', { bot: s.botName, messages: messageCountLabel(s.messageCount) })}
          </Text>
          <Pressable onPress={() => onOptions(s)} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('sessions.optionsFor', { title: s.title })} style={{ paddingLeft: 8 }}>
            <Ionicons name="ellipsis-horizontal" size={18} color={p.secondary} />
          </Pressable>
        </View>
        {snippet ? (
          <Text style={{ color: p.text, fontSize: 14, marginTop: 3 }} numberOfLines={2}>
            {highlightParts(snippet, query).map((part, i) =>
              part.hit ? (
                <Text key={i} style={{ fontWeight: '700', backgroundColor: p.chip }}>
                  {part.text}
                </Text>
              ) : (
                part.text
              ),
            )}
          </Text>
        ) : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
  count: { fontSize: 13, paddingHorizontal: 16, paddingBottom: 2 },
  section: { fontSize: 12.5, fontWeight: '600', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 3, textTransform: 'uppercase', letterSpacing: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16 },
  body: { flex: 1, marginLeft: 12, paddingVertical: 8, paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 15.5, fontWeight: '600', flex: 1, marginRight: 8 },
})
