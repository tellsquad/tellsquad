import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Alert } from '../src/notice'
import { router } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useAuth } from '../src/auth'
import { errorMessage, useLoad } from '../src/hooks'
import { handleLine, PersonAvatar, useFriends } from '../src/friendsUi'
import { clearSendTo, pendingSendTo, SendToAccountChanged, sendToChat } from '../src/sendTo'
import type { SaveParts } from '../src/saveToSaved'
import { usePalette } from '../src/theme'
import { toast } from '../src/toast'
import { Banner, GroupAvatar } from '../src/ui'
import { t } from '../src/i18n'
import { useLaunchTerms } from '../src/launchModeration'

type Target = { groupId: string; name: string }

/** "Send to…": pick a friend or one of my groups for the message chosen in a chat. */
export default function SendTo() {
  const { api, mediaHeaders } = useAuth()
  const p = usePalette()
  const [what] = useState(() => pendingSendTo())
  const friends = useFriends()
  const groups = useLoad(() => api.groups(), { cacheKey: 'groups' })
  const [sending, setSending] = useState<string | null>(null)
  // What is still to go, per chat: a retry after a partial send to one chat sends only
  // the rest there, while another chat still gets the whole message.
  const left = useRef(new Map<string, SaveParts>())
  useEffect(() => () => clearSendTo(), [])

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'))
  const terms = useLaunchTerms()

  const send = async (to: Target) => {
    if (!what || sending) return
    // Forwarding reaches other people: the community rules come first (agreed once; until then
    // they open instead, and the chat is tapped again).
    if (!terms.allowed()) return
    // The account that agreed is the one it goes as: a sign-out or switch while it downloads or
    // waits for the bots stops it.
    const asOf = api.session()
    setSending(to.groupId)
    try {
      let parts = left.current.get(to.groupId)
      if (!parts) {
        parts = { text: what.parts.text, files: [...what.parts.files] }
        left.current.set(to.groupId, parts)
      }
      const r = await sendToChat(api, mediaHeaders(), to.groupId, parts, what.from, asOf)
      if (r.failed.length) toast(`${t('sendTo.someFailed')}: ${r.failed.join(', ')}`)
      else toast(t('sendTo.sent', { name: to.name }))
      close()
    } catch (e) {
      if (e instanceof SendToAccountChanged || !asOf.current()) return
      setSending(null)
      toast(`${t('sendTo.failed')}: ${errorMessage(e)}`)
    }
  }
  const confirm = (to: Target) => {
    Alert.alert(t('sendTo.confirm', { name: to.name }), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('sendTo.send'), onPress: () => void send(to) },
    ])
  }

  if (!what) {
    return (
      <View style={{ flex: 1, backgroundColor: p.groupedBg, padding: 16 }}>
        <Text style={{ color: p.secondary, fontSize: 15 }}>{t('sendTo.nothing')}</Text>
      </View>
    )
  }
  const friendRows = (friends.data?.friends ?? []).filter((f) => f.groupId && !f.former)
  const groupRows = groups.data?.groups ?? []
  const loading = (!friends.data && !friends.error) || (!groups.data && !groups.error)
  const row = (key: string, avatar: React.ReactNode, name: string, sub: string, to: Target, i: number) => (
    <Pressable
      key={key}
      onPress={() => confirm(to)}
      disabled={!!sending}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
    >
      {avatar}
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>{name}</Text>
        {sub ? <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>{sub}</Text> : null}
      </View>
      {sending === to.groupId ? <ActivityIndicator /> : <Ionicons name="paper-plane-outline" size={18} color={p.secondary} />}
    </Pressable>
  )
  const preview = what.parts.text.trim() || what.parts.files.map((f) => f.name).join(', ')
  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.groupedBg }}>
      {friends.error ? <Banner text={friends.error} /> : null}
      {groups.error ? <Banner text={groups.error} /> : null}
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border, marginTop: 16, padding: 12 }]}>
        <Text style={{ color: p.secondary, fontSize: 12, marginBottom: 4 }}>{t('sendTo.message')}</Text>
        <Text style={{ color: p.text, fontSize: 14 }} numberOfLines={3}>{preview}</Text>
        {what.parts.files.length ? (
          <Text style={{ color: p.secondary, fontSize: 12, marginTop: 4 }}>{t('sendTo.files', { n: String(what.parts.files.length) })}</Text>
        ) : null}
      </View>
      {loading ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
      {friendRows.length ? (
        <>
          <Text style={[styles.section, { color: p.secondary }]}>{t('friends.section')}</Text>
          <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
            {friendRows.map((f, i) => {
              const name = f.nickname ?? f.name
              return row(f.userId, <PersonAvatar userId={f.userId} name={name} />, name, handleLine(name, f.handle), { groupId: f.groupId as string, name }, i)
            })}
          </View>
        </>
      ) : null}
      {groupRows.length ? (
        <>
          <Text style={[styles.section, { color: p.secondary }]}>{t('tabs.groups')}</Text>
          <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
            {groupRows.map((g, i) =>
              row(g.id, <GroupAvatar logo={g.logo} icon={g.icon} seed={g.id} topicIcon={g.topicIcon} name={g.name} count={g.members.length} />, g.name, g.members.length ? t('sendTo.botsAnswer') : '', { groupId: g.id, name: g.name }, i),
            )}
          </View>
        </>
      ) : null}
      {!loading && !friends.error && !groups.error && !friendRows.length && !groupRows.length ? (
        <View style={{ padding: 32, alignItems: 'center' }}>
          <Text style={{ color: p.secondary, fontSize: 15, textAlign: 'center' }}>{t('sendTo.noTargets')}</Text>
          <Pressable onPress={() => router.replace('/add-friend')} accessibilityRole="button" hitSlop={8} style={{ marginTop: 12 }}>
            <Text style={{ color: p.primary, fontSize: 16, fontWeight: '600' }}>{t('friends.addTitle')}</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={{ height: 32 }} />
      {terms.element}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  section: { fontSize: 13, fontWeight: '600', letterSpacing: 0.3, textTransform: 'uppercase', marginTop: 24, marginBottom: 6, marginHorizontal: 32 },
  group: { marginHorizontal: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10 },
})
