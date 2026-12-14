import { rightClick } from '../../src/rightClick'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { ActionSheet } from '../../src/ActionSheet'
import { AddSubBot } from '../../src/AddSubBot'
import { formatBytes } from '../../src/fileBots'
import { SavedAvatar } from '../../src/SavedAvatar'
import { useApi } from '../../src/auth'
import { isMuted, statusWord } from '../../src/chatList'
import { useDesktopRail } from '../../src/DesktopShell'
import { useLoad, useNow } from '../../src/hooks'
import { openBot } from '../../src/navigation'
import { onSubBotAdded, usePendingSubBots } from '../../src/pendingSubBots'
import { PendingSubBotRow } from '../../src/SubBotProgress'
import { subBotParents, withPendingRows, withSubBotsUnderParents } from '../../src/subBots'
import { TYPE_LABELS, TYPE_ORDER, usePalette } from '../../src/theme'
import { BotAvatar, Badge, Banner, LargeTitle, ListSearch, SettingsButton, StatusDot } from '../../src/ui'
import { handleLine, PersonAvatar, useFriends } from '../../src/friendsUi'
import type { InboxBot } from '../../src/types'
import { t, tn } from '../../src/i18n'


const RULE_LABEL = { urgent_only: 'bots.ruleUrgent', never: 'bots.ruleNever' } as const

function statusLine(bot: InboxBot, now: Date): string {
  const parts = [bot.subBot ? t('bots.subBot') : '', bot.type === 'inbox_bot' ? (bot.webhookUrl ? t('bots.connected') : t('bots.notConnected')) : statusWord(bot.status)]
  if (isMuted(bot, now)) parts.push(t('chats.muted'))
  else if (bot.pushRule !== 'always') parts.push(t(RULE_LABEL[bot.pushRule]))
  return parts.filter(Boolean).join(' · ')
}

export default function Bots() {
  const api = useApi()
  const p = usePalette()
  const desktopRail = useDesktopRail()
  const [query, setQuery] = useState('')
  const { data, error, refreshing, reload } = useLoad(() => api.bots(), { cacheKey: 'bots' })
  const bots = useMemo(() => data?.bots ?? [], [data])
  const parents = useMemo(() => subBotParents(bots), [bots])
  const [addingSub, setAddingSub] = useState(false)
  const [picking, setPicking] = useState(false)
  const files = useLoad(() => api.fileBots(), { cacheKey: 'file-bots' })
  const fileBots = files.data?.fileBots ?? []
  const reloadAll = () => {
    void files.refetch()
    void friendsLoad.refetch()
    return reload()
  }
  const now = useNow()
  // Friends sit above the bots, as in WeChat's Contacts.
  const friendsLoad = useFriends(15_000)
  const friendList = friendsLoad.data ? { ...friendsLoad.data, friends: friendsLoad.data.friends.filter((f) => !f.former) } : null
  const incoming = friendList?.incoming.length ?? 0
  const q = query.trim().toLowerCase()
  const visibleFriends = useMemo(
    () => (friendList?.friends ?? []).filter((f) => !q || (f.nickname ?? f.name).toLowerCase().includes(q) || f.name.toLowerCase().includes(q) || f.handle.toLowerCase().includes(q)),
    [friendList, q],
  )
  const visibleBots = useMemo(
    () => bots.filter((b) => !q || b.name.toLowerCase().includes(q) || TYPE_LABELS[b.type].toLowerCase().includes(q)),
    [bots, q],
  )
  const visibleFileBots = useMemo(
    () => fileBots.filter((fb) => !q || fb.name.toLowerCase().includes(q) || fb.hostName.toLowerCase().includes(q)),
    [fileBots, q],
  )
  const totalContacts = (friendList?.friends.length ?? 0) + bots.length + fileBots.length

  const pending = usePendingSubBots()
  // A sub-bot finished in the background: show it in place of its "Setting up…" row.
  useEffect(() => onSubBotAdded(() => void reload()), [reload])

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.groupedBg, overflow: 'hidden' }} edges={['top']}>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reloadAll} />} contentContainerStyle={{ paddingBottom: 28 }}>
        <LargeTitle
          title={t('contacts.title')} subtitle={t('contacts.scope')}
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Pressable onPress={() => router.push('/add-friend')} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('friends.addTitle')} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="person-add-outline" size={22} color={p.primary} />
              </Pressable>
              {desktopRail ? null : <SettingsButton />}
            </View>
          }
        />
        {totalContacts > 0 ? (
          <View style={{ marginBottom: 4 }}>
            <ListSearch value={query} onChangeText={setQuery} placeholder={t('contacts.search')} />
          </View>
        ) : null}
        {error ? <Banner text={error} /> : null}

        {!q ? (
          <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border, marginTop: 8 }]}>
            <Pressable
              onPress={() => router.push('/friend-requests')}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
            >
              <View style={[styles.addIcon, { backgroundColor: '#f59e0b' }]}>
                <Ionicons name="person-add" size={20} color="#fff" />
              </View>
              <Text style={{ flex: 1, marginLeft: 12, color: p.text, fontSize: 16, fontWeight: '600' }}>{t('friends.newFriends')}</Text>
              {incoming > 0 ? <Badge count={incoming} /> : null}
              <Ionicons name="chevron-forward" size={18} color={p.secondary} style={{ marginLeft: 6 }} />
            </Pressable>
            {friendList && friendList.friends.length === 0 ? (
              <Pressable
                onPress={() => router.push('/add-friend')}
                accessibilityRole="button"
                style={({ pressed }) => [styles.row, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
              >
                <View style={[styles.addIcon, { backgroundColor: p.primary }]}>
                  <Ionicons name="qr-code-outline" size={20} color={p.onPrimary} />
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={{ color: p.primary, fontSize: 16, fontWeight: '600' }}>{t('friends.addTitle')}</Text>
                  <Text style={{ color: p.secondary, fontSize: 13, marginTop: 1 }}>{t('friends.addSub')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={p.secondary} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {visibleFriends.length > 0 ? (
          <View>
            <Text style={[styles.section, { color: p.secondary }]}>{t('friends.section')}</Text>
            <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
              {visibleFriends.map((f, i) => {
                const name = f.nickname ?? f.name
                return (
                  <Pressable
                    key={f.userId}
                    onPress={() => (f.groupId ? router.push({ pathname: '/group/[id]', params: { id: f.groupId, fId: f.userId, fName: f.name, fHandle: f.handle } }) : undefined)}
                    accessibilityRole="button"
                    accessibilityLabel={t('friends.chatWith', { name })}
                    style={({ pressed }) => [styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
                  >
                    <PersonAvatar userId={f.userId} name={name} />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>{name}</Text>
                      {handleLine(name, f.handle) ? <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>{handleLine(name, f.handle)}</Text> : null}
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={p.secondary} />
                  </Pressable>
                )
              })}
            </View>
          </View>
        ) : null}

        {!q ? (
          <>
            <Text style={[styles.section, { color: p.secondary }]}>{t('contacts.myBots')}</Text>

            <Pressable
              onPress={() => setPicking(true)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.newBot, { backgroundColor: pressed ? p.chip : p.card, borderColor: p.border }]}
            >
              <View style={[styles.addIcon, { backgroundColor: p.primary }]}>
                <Ionicons name="add" size={22} color={p.onPrimary} />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ color: p.primary, fontSize: 16, fontWeight: '600' }}>{t('bots.newTitle')}</Text>
                <Text style={{ color: p.secondary, fontSize: 13, marginTop: 1 }}>{t('bots.newSub')}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={p.secondary} />
            </Pressable>
          </>
        ) : null}

        {data && bots.length === 0 ? (
          <Text style={[styles.empty, { color: p.secondary }]}>
            {t('bots.empty')}
          </Text>
        ) : null}

        {TYPE_ORDER.filter((ty) => visibleBots.some((b) => b.type === ty)).map((ty) => (
          <View key={ty}>
            <Text style={[styles.section, { color: p.secondary }]}>{TYPE_LABELS[ty].toUpperCase()}</Text>
            <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
              {withPendingRows(withSubBotsUnderParents(visibleBots.filter((b) => b.type === ty)), q ? [] : pending).map((row, i) => {
                const divider = i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }
                if (row.kind === 'pending') {
                  return <PendingSubBotRow key={row.pending.id} pending={row.pending} bots={bots} style={[{ paddingLeft: 34 }, divider]} />
                }
                const b = row.bot
                return (
                  <Pressable
                    key={b.key}
                    // A tap opens the chat, as on Chats; the gear (or a long press) opens its settings.
                    onPress={() => openBot(b)}
                    onLongPress={() => router.push({ pathname: '/bot/[key]', params: { key: b.key } })} {...rightClick(() => router.push({ pathname: '/bot/[key]', params: { key: b.key } }))}
                    accessibilityRole="button"
                    accessibilityLabel={t('bot.chatWith', { name: b.name })}
                    style={({ pressed }) => [
                      styles.row,
                      divider,
                      pressed && { backgroundColor: p.chip },
                      // A sub-bot sits indented under the bot it lives in, with a subtle vertical connector.
                      b.subBot ? { paddingLeft: 34 } : null,
                    ]}
                  >
                    {b.subBot ? <View style={[styles.subConnector, { backgroundColor: p.border }]} /> : null}
                    <BotAvatar logo={b.logo} icon={b.icon} seed={b.key} name={b.name} framework={b.type} accent={b.color} size={b.subBot ? 30 : 36} />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
                        {b.name}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                        {b.type === 'hermes' || b.type === 'openclaw' ? <StatusDot status={b.status} /> : null}
                        <Text style={{ color: p.secondary, fontSize: 13, flexShrink: 1 }} numberOfLines={1}>
                          {statusLine(b, now)}
                        </Text>
                      </View>
                    </View>
                    <Pressable
                      onPress={() => router.push({ pathname: '/bot/[key]', params: { key: b.key } })}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={t('bots.settingsLabel', { name: b.name })}
                      style={{ paddingLeft: 12, paddingVertical: 6 }}
                    >
                      <Ionicons name="settings-outline" size={20} color={p.secondary} />
                    </Pressable>
                  </Pressable>
                )
              })}
            </View>
          </View>
        ))}
        {visibleFileBots.length > 0 ? (
          <View>
            <Text style={[styles.section, { color: p.secondary }]}>{t('bots.filesSection')}</Text>
            <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
              {visibleFileBots.map((fb, i) => (
                <Pressable
                  key={fb.id}
                  onPress={() => router.push({ pathname: '/files/[id]', params: { id: fb.id, name: fb.name } })}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
                >
                  <SavedAvatar size={32} />
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>{fb.name}</Text>
                    <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
                      {tn('saved.subtitle', fb.itemCount ?? fb.fileCount, { host: fb.hostName })} · {formatBytes(fb.totalBytes)}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={p.secondary} />
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
        {q && visibleFriends.length === 0 && visibleBots.length === 0 && visibleFileBots.length === 0 ? (
          <Text style={[styles.empty, { color: p.secondary, textAlign: 'center', marginTop: 32 }]}>{t('chats.noMatch')}</Text>
        ) : null}
        <View style={{ height: 16 }} />
      </ScrollView>
      <AddSubBot visible={addingSub} parents={parents} bots={bots} onClose={() => setAddingSub(false)} />
      <ActionSheet
        visible={picking}
        title={t('bots.newTitle')}
        options={[
          ...(parents.length > 0
            ? [{
                label: t('bots.addSubTitle'),
                detail: parents.length === 1 ? t('bots.addSubInside', { name: parents[0].name }) : t('bots.addSubInsideMany'),
                icon: 'people-outline' as const,
                onPress: () => setAddingSub(true),
              }]
            : []),
          { label: t('bots.connectTitle'), detail: t('bots.connectSub'), icon: 'code-slash-outline', onPress: () => router.push('/new-bot') },
          { label: t('bots.kindFiles'), detail: t('bots.kindFilesSub'), icon: 'folder-outline', onPress: () => router.push('/new-file-bot') },
        ]}
        cancel
        onClose={() => setPicking(false)}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  newBot: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginTop: 0, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  addIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  empty: { fontSize: 14, lineHeight: 20, marginHorizontal: 32, marginTop: 14 },
  section: { fontSize: 12.5, fontWeight: '600', letterSpacing: 0.3, marginTop: 12, marginBottom: 4, marginHorizontal: 32 },
  group: { marginHorizontal: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8 },
  subConnector: { position: 'absolute', left: 22, top: 8, bottom: 8, width: 2, borderRadius: 1 },
})
