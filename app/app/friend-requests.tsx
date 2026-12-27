import { useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from '../src/auth'
import { errorMessage } from '../src/hooks'
import { handleLine, PersonAvatar, useFriends } from '../src/friendsUi'
import { usePalette } from '../src/theme'
import { toast } from '../src/toast'
import { Banner, SmallButton } from '../src/ui'
import type { FriendRequest } from '../src/types'
import { t } from '../src/i18n'
import { ActionSheet } from '../src/ActionSheet'
import { useLaunchModeration, useLaunchTerms } from '../src/launchModeration'

/** "New friends": requests waiting on me (accept / decline) and the ones I sent (take back). */
export default function FriendRequests() {
  const api = useApi()
  const p = usePalette()
  const { data, error, refreshing, reload } = useFriends(10_000)
  const [busy, setBusy] = useState<string | null>(null)
  // Report or block whoever sent a request; a block also drops the request.
  const [menu, setMenu] = useState<FriendRequest | null>(null)
  const moderation = useLaunchModeration(() => void reload())
  const terms = useLaunchTerms()

  const answer = async (r: FriendRequest, action: 'accept' | 'decline' | 'cancel') => {
    // Accepting opens a chat with them: the community rules first. Declining or cancelling does not.
    if (action === 'accept' && !terms.allowed()) return
    setBusy(r.id)
    try {
      const res = await api.answerFriendRequest(r.id, action)
      await reload()
      if (action === 'accept' && res.groupId) router.push({ pathname: '/group/[id]', params: { id: res.groupId } })
    } catch (e) {
      toast(`${t('friends.failed')}: ${errorMessage(e)}`)
    } finally {
      setBusy(null)
    }
  }

  const row = (r: FriendRequest, i: number, mine: boolean) => (
    <View key={r.id} style={[styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
      <PersonAvatar userId={r.userId} name={r.name} />
      {/* The name keeps room of its own: on a narrow screen (or in a long language) the buttons
          go to a second line instead of squeezing it away. */}
      <View style={{ flex: 1, minWidth: 140, marginLeft: 12 }}>
        <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>{r.name}</Text>
        {handleLine(r.name, r.handle) ? <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>{handleLine(r.name, r.handle)}</Text> : null}
      </View>
      <View style={styles.actions}>
      {mine ? (
        <SmallButton label={t('friends.takeBack')} disabled={busy === r.id} onPress={() => void answer(r, 'cancel')} style={{ marginRight: 0 }} />
      ) : (
        <>
          <Pressable
            onPress={() => setMenu(r)}
            accessibilityRole="button"
            accessibilityLabel={t('block.more', { name: r.name })}
            hitSlop={8}
            style={({ pressed }) => [styles.more, pressed && { backgroundColor: p.chip }]}
          >
            <Ionicons name="ellipsis-horizontal" size={18} color={p.secondary} />
          </Pressable>
          <SmallButton label={t('friends.decline')} disabled={busy === r.id} onPress={() => void answer(r, 'decline')} />
          <SmallButton label={t('friends.accept')} primary disabled={busy === r.id} onPress={() => void answer(r, 'accept')} style={{ marginRight: 0 }} />
        </>
      )}
      </View>
    </View>
  )

  const incoming = data?.incoming ?? []
  const outgoing = data?.outgoing ?? []
  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.groupedBg }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} />}>
      {error ? <Banner text={error} /> : null}
      <Pressable
        onPress={() => router.push('/add-friend')}
        accessibilityRole="button"
        style={({ pressed }) => [styles.group, styles.row, { backgroundColor: pressed ? p.chip : p.card, borderColor: p.border, marginTop: 16 }]}
      >
        <Ionicons name="person-add-outline" size={22} color={p.primary} />
        <Text style={{ flex: 1, marginLeft: 12, color: p.primary, fontSize: 16, fontWeight: '600' }}>{t('friends.addTitle')}</Text>
        <Ionicons name="chevron-forward" size={18} color={p.secondary} />
      </Pressable>

      <Text style={[styles.section, { color: p.secondary }]}>{t('friends.incoming')}</Text>
      {incoming.length ? (
        <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>{incoming.map((r, i) => row(r, i, false))}</View>
      ) : data ? (
        <Text style={[styles.empty, { color: p.secondary }]}>{t('friends.noIncoming')}</Text>
      ) : error ? null : (
        <ActivityIndicator style={{ marginVertical: 16 }} />
      )}
      {outgoing.length ? (
        <>
          <Text style={[styles.section, { color: p.secondary }]}>{t('friends.outgoing')}</Text>
          <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>{outgoing.map((r, i) => row(r, i, true))}</View>
        </>
      ) : null}
      <View style={{ height: 32 }} />
      <ActionSheet visible={menu !== null} title={menu?.name} options={menu ? moderation.options(menu) : []} cancel onClose={() => setMenu(null)} />
      {moderation.element}
      {terms.element}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  section: { fontSize: 13, fontWeight: '600', letterSpacing: 0.3, marginTop: 24, marginBottom: 6, marginHorizontal: 32 },
  group: { marginHorizontal: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, rowGap: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto' },
  empty: { fontSize: 14, marginHorizontal: 32 },
  more: { paddingHorizontal: 6, paddingVertical: 4, marginRight: 6, borderRadius: 8 },
})
