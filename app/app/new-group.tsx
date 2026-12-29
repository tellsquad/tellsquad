import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useApi } from '../src/auth'
import { errorMessage, useLoad } from '../src/hooks'
import { statusWord } from '../src/chatList'
import { uniqueMemberNames } from '../src/mentions'
import { usePalette } from '../src/theme'
import { setUpdateHold } from '../src/updateHold'
import { BotAvatar, Banner, SmallButton } from '../src/ui'
import type { InboxBot } from '../src/types'
import { t, tn } from '../src/i18n'
import { useLaunchTerms } from '../src/launchModeration'

export default function NewGroup() {
  const insets = useSafeAreaInsets()
  // No update restart while a group is being put together.
  useEffect(() => {
    setUpdateHold('new-group', true)
    return () => setUpdateHold('new-group', false)
  }, [])
  const api = useApi()
  const terms = useLaunchTerms()
  const p = usePalette()
  // ?edit=<group id>: change the members of an existing group instead of making one.
  const { edit } = useLocalSearchParams<{ edit?: string }>()
  const editing = typeof edit === 'string' && edit.length > 0
  // A new group starts from the phone's last copy of the bots, refreshed from the network.
  // Editing waits for fresh members and bots: a stale copy would seed (and save) the wrong group.
  const { data, error: loadError } = useLoad(() => api.bots(), { cacheKey: editing ? undefined : 'bots' })
  const { data: groupsData } = useLoad(() => (editing ? api.groups() : Promise.resolve(null)))
  const existing = editing ? groupsData?.groups.find((g) => g.id === edit) ?? null : null
  const groupKeys = useMemo(() => (existing ? existing.members.map((m) => m.key) : []), [existing])
  const candidates = useMemo(() => {
    // Your own Hermes / OpenClaw bots and coding workspaces (and their sub-bots), and external bots that answer in chat.
    const all = (data?.bots ?? []).filter((b) => {
      if (b.sourceType === 'coding_workspace') {
        // Keep existing entries editable after an invite, but don't offer new ones in shared groups.
        return b.chattable && (!editing || existing?.people === 1 || groupKeys.includes(b.key))
      }
      return (b.sourceType === 'instance' && b.chattable) || b.answersInChat
    })
    // Editing: the group's bots first, in the group's order, then the rest.
    const rank = (k: string) => {
      const i = groupKeys.indexOf(k)
      return i < 0 ? Number.MAX_SAFE_INTEGER : i
    }
    return groupKeys.length ? [...all].sort((a, b) => rank(a.key) - rank(b.key)) : all
  }, [data, editing, existing?.people, groupKeys])
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  // Once the group has loaded, start from its members (in order) and its name.
  const [seeded, setSeeded] = useState(false)
  useEffect(() => {
    if (!existing || !data || seeded) return
    setSeeded(true)
    // A member whose bot is gone (deleted) cannot be kept, and is left out.
    setPicked(existing.members.map((m) => m.key).filter((k) => candidates.some((b) => b.key === k)))
    setName(existing.name)
  }, [existing, data, candidates, seeded])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggle = (key: string) => {
    setError(null)
    setPicked((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]))
  }

  const create = async () => {
    if (picked.length < 1) return setError(t('newGroup.pickOne'))
    const bots = picked.map((k) => candidates.find((b) => b.key === k)).filter((b): b is InboxBot => Boolean(b))
    // A bot already in the group keeps its name, so @mentions people know still work.
    const kept = new Map((existing?.members ?? []).map((m) => [m.key, m.name]))
    const names = uniqueMemberNames(bots.map((b) => kept.get(b.key) ?? b.name))
    const groupName = name.trim() || names.slice(0, 3).join(', ').slice(0, 60)
    // Editing never falls through to making a new group.
    if (editing && !existing) return setError(groupsData ? t('newGroup.gone') : t('newGroup.loading'))
    // In a group others may share, a new name or a newly added bot's name is seen by them: the
    // community rules first. Only taking bots out publishes nothing. (A new group has only me in it
    // until an invite, which asks for them.)
    if (editing && existing && (groupName !== existing.name || bots.some((b) => !kept.has(b.key))) && !terms.allowed()) return
    setBusy(true)
    setError(null)
    if (editing && existing) {
      try {
        await api.setGroupMembers(
          existing.id,
          bots.map((b, i) => ({ key: b.key, displayName: names[i] })),
        )
        if (groupName !== existing.name) await api.renameGroup(existing.id, groupName)
        router.back()
      } catch (e) {
        setError(errorMessage(e))
        setBusy(false)
      }
      return
    }
    try {
      const r = await api.createGroup(
        groupName,
        bots.map((b, i) => ({ key: b.key, displayName: names[i] })),
      )
      router.replace({ pathname: '/group/[id]', params: { id: r.group.id } })
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  const header = (
    <View style={{ padding: 16, paddingBottom: 4 }}>
      <Text style={[styles.label, { color: p.secondary }]}>{t('newGroup.name')}</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder={t('newGroup.namePlaceholder')}
        placeholderTextColor={p.secondary}
        maxLength={60}
        style={[styles.input, { backgroundColor: p.card, color: p.text, borderColor: p.border }]}
      />
      <Text style={[styles.label, { color: p.secondary, marginTop: 20 }]}>
        {picked.length === 0 ? t('newGroup.headNone') : tn('newGroup.headPicked', picked.length)}
      </Text>
      <Text style={{ color: p.secondary, fontSize: 13, lineHeight: 18, marginBottom: 8 }}>
        {t(editing ? 'newGroup.helpEdit' : 'newGroup.help')}
      </Text>
      {loadError ? <Banner text={loadError} /> : null}
      {error ? <Banner text={error} /> : null}
    </View>
  )

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior="padding">
      {editing ? <Stack.Screen options={{ title: t('newGroup.membersTitle') }} /> : null}
      <FlatList
        data={candidates}
        keyExtractor={(b) => b.key}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        ListEmptyComponent={
          data ? (
            <Text style={{ color: p.secondary, padding: 16, lineHeight: 20 }}>
              {t('newGroup.needOne')}
            </Text>
          ) : (
            <ActivityIndicator style={{ marginTop: 24 }} />
          )
        }
        renderItem={({ item }) => {
          const i = picked.indexOf(item.key)
          return (
            <Pressable
              onPress={() => toggle(item.key)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: i >= 0 }}
              style={({ pressed }) => [styles.row, { backgroundColor: pressed ? p.chip : p.card, borderBottomColor: p.border }]}
            >
              <BotAvatar logo={item.logo} icon={item.icon} seed={item.key} name={item.name} framework={item.type} accent={item.color} size={34} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ color: p.text, fontSize: 16 }} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={{ color: p.secondary, fontSize: 12 }}>
                  {i === 0 ? t('newGroup.answersFirst') : item.status && item.status !== 'running' ? statusWord(item.status) : item.sourceType === 'inbox_bot' ? t('newGroup.yourOwn') : item.type === 'coding_workspace' ? t('type.coding') : item.type === 'hermes' ? 'Hermes' : 'OpenClaw'}
                </Text>
              </View>
              {i >= 0 ? (
                // The pick order is the answer order: number them, 1 answers first.
                <View style={[styles.num, { backgroundColor: p.primary }]} accessibilityLabel={i === 0 ? t('newGroup.pickedFirst') : t('newGroup.pickedNth', { n: i + 1 })}>
                  <Text style={{ color: p.onPrimary, fontSize: 13, fontWeight: '700' }}>{i + 1}</Text>
                </View>
              ) : (
                <View style={[styles.num, { borderWidth: 2, borderColor: p.buttonBorder }]} />
              )}
            </Pressable>
          )
        }}
      />
      {/* Pinned under the list, so it never scrolls out of reach. */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + 12, backgroundColor: p.groupedBg, borderTopColor: p.border }]}>
          <SmallButton
            label={
              busy
                ? editing
                  ? t('newGroup.saving')
                  : t('newGroup.creating')
                : picked.length < 1
                  ? t('newGroup.pickBtn')
                  : editing
                    ? tn('newGroup.saveN', picked.length)
                    : tn('newGroup.createN', picked.length)
            }
            primary
            disabled={busy || picked.length < 1 || (editing && !existing)}
            onPress={() => void create()}
            style={{ marginRight: 0, alignItems: 'center', paddingVertical: 12 }}
          />
      </View>
      {terms.element}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  label: { fontSize: 12, fontWeight: '600', marginBottom: 6, letterSpacing: 0.3 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  num: { width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
})
