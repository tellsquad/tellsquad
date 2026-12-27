import { LogoEditor } from '../../src/LogoEditor'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { ActionSheet } from '../../src/ActionSheet'
import { handleLine, useFriends } from '../../src/friendsUi'
import { useApi } from '../../src/auth'
import { DesktopSubShell } from '../../src/DesktopShell'
import { errorMessage, useLoad } from '../../src/hooks'
import { ApiError } from '../../src/api'
import { mentionHandle } from '../../src/mentions'
import { usePalette } from '../../src/theme'
import { toast } from '../../src/toast'
import { Avatar, BotAvatar, Banner, GroupAvatar, SmallButton } from '../../src/ui'
import type { GroupMember, GroupPerson } from '../../src/types'
import { t, tn } from '../../src/i18n'
import { useLaunchModeration, useLaunchTerms } from '../../src/launchModeration'

/** Same limit as the server; the role is repeated in every group prompt. */
const MAX_ROLE_LEN = 160

export default function GroupInfo() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const api = useApi()
  const p = usePalette()
  const { data, setData, error: loadError, refetch } = useLoad(() => api.groups())
  const group = data?.groups.find((g) => g.id === id) ?? null
  const people = useLoad(() => api.groupPeople(id))
  // My friends not in the group yet: the owner can put them straight in, no link needed.
  const friends = useFriends()
  const [pickFriend, setPickFriend] = useState(false)
  const addable = (friends.data?.friends ?? []).filter((f) => !f.former && !(people.data?.people ?? []).some((x) => x.userId === f.userId))
  // Adding someone or handing out an invite brings other people into this chat: the community
  // rules come first (agreed once per account; until then they open instead).
  const terms = useLaunchTerms()
  const addFriend = async (userId: string, name: string) => {
    if (!terms.allowed()) return
    try {
      await api.addFriendToGroup(id, userId)
      await people.refetch()
      toast(t('friends.addedHere', { name }))
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'group_full' ? t('join.full') : errorMessage(e))
    }
  }
  // An invited person talks in the group; only its owner changes it.
  const owner = (group?.role ?? 'owner') === 'owner'
  const ownerName = people.data?.people.find((x) => x.role === 'owner')?.name ?? ''
  const [inviting, setInviting] = useState(false)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashCopied = () => {
    setCopied(true)
    if (copiedTimer.current) clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(false), 2500)
  }
  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current)
  }, [])
  // The link just made, shown so it can be copied again: the Mac has no share sheet.
  const [inviteUrl, setInviteUrl] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<GroupPerson | null>(null)
  // Report or block someone else in the group.
  const [personMenu, setPersonMenu] = useState<GroupPerson | null>(null)
  const moderation = useLaunchModeration(() => void people.refetch())
  const [confirmLeave, setConfirmLeave] = useState(false)
  // An invited person's own switch for this group's notifications (shown at once, saved behind).
  const meRow = people.data?.people.find((x) => x.me)
  const [notifyOverride, setNotifyOverride] = useState<boolean | null>(null)
  const notify = notifyOverride ?? meRow?.notify ?? true
  // "Keep working until done" (owner only; shown at once, saved behind).
  const [keepOverride, setKeepOverride] = useState<boolean | null>(null)
  const keepWorking = keepOverride ?? group?.autoContinue ?? true
  // One save at a time: two in flight could land out of order and leave the other value saved.
  const [keepSaving, setKeepSaving] = useState(false)
  const changeKeepWorking = async (next: boolean) => {
    setKeepOverride(next)
    setKeepSaving(true)
    try {
      await api.setGroupAutoContinue(id, next)
    } catch (e) {
      setKeepOverride(!next)
      toast(errorMessage(e))
    } finally {
      setKeepSaving(false)
    }
  }
  const changeNotify = async (next: boolean) => {
    if (!meRow) return
    setNotifyOverride(next)
    try {
      await api.setGroupNotify(id, meRow.userId, next)
    } catch (e) {
      setNotifyOverride(!next)
      toast(errorMessage(e))
    }
  }

  const invite = async () => {
    if (!terms.allowed()) return
    setInviting(true)
    setError(null)
    try {
      const r = await api.groupInvite(id)
      setInviteUrl(r.url)
      const message = t('groupInfo.inviteMessage', { group: group?.name ?? '', url: r.url })
      // The web build (the Mac app) has no share sheet: copy it instead.
      const shared = Platform.OS === 'web' ? false : await Share.share({ message }).then(() => true, () => false)
      if (!shared) {
        await Clipboard.setStringAsync(message)
        toast(t('groupInfo.inviteCopied'))
        flashCopied()
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setInviting(false)
    }
  }

  const removePerson = async (person: GroupPerson) => {
    setError(null)
    try {
      await api.removeGroupPerson(id, person.userId)
      await people.refetch()
      toast(t('groupInfo.removed', { name: person.name }))
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const leave = async () => {
    const me = people.data?.people.find((x) => x.me)
    if (!me) return
    setBusy(true)
    try {
      await api.removeGroupPerson(id, me.userId)
      router.dismissTo('/groups')
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  // The name the server holds now; updated after each successful rename.
  const [stored, setStored] = useState<string | null>(null)
  // The bot whose role is open for editing, and the text being typed for it.
  const [editing, setEditing] = useState<string | null>(null)
  const [roleText, setRoleText] = useState('')
  const [memberBusy, setMemberBusy] = useState(false)

  const openMember = (m: GroupMember) => {
    if (editing === m.id) return setEditing(null)
    setEditing(m.id)
    setRoleText(m.job ?? '')
    setError(null)
  }

  const changeMember = async (m: GroupMember, change: { job?: string; lead?: true }) => {
    // A bot's role is words everyone in the group reads: the community rules first.
    if (change.job && !terms.allowed()) return
    setMemberBusy(true)
    setError(null)
    try {
      await api.updateGroupMember(id, m.id, change)
      await refetch()
      toast(change.lead ? t('groupInfo.nowLead', { name: m.name }) : t('groupInfo.roleSaved'))
      // A new lead moves to the top, so an editor left open would jump away from the finger.
      setEditing(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setMemberBusy(false)
    }
  }

  useEffect(() => {
    if (group) {
      setName(group.name)
      setStored(group.name)
    }
  }, [group?.name]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const next = name.trim()
    if (!next) return setError(t('groupInfo.nameRequired'))
    // The name is shown to everyone in the group: the community rules first.
    if (!terms.allowed()) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.renameGroup(id, next)
      setStored(r.group.name)
      setName(r.group.name)
      setSaved(true)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = () => setConfirmDelete(true)
  const doRemove = async () => {
    setBusy(true)
    try {
      await api.deleteGroup(id)
      router.dismissTo('/groups')
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  if (!data) {
    return (
      <View style={{ flex: 1, backgroundColor: p.groupedBg }}>
        {loadError ? <Banner text={loadError} /> : <ActivityIndicator style={{ marginTop: 40 }} />}
      </View>
    )
  }
  if (!group) {
    return (
      <View style={{ flex: 1, backgroundColor: p.groupedBg, padding: 16 }}>
        <Text style={{ color: p.secondary }}>{t('groupInfo.gone')}</Text>
      </View>
    )
  }

  const changed = name.trim() !== (stored ?? group.name)
  return (
    <DesktopSubShell active="groups" title={t('nav.groupInfo')} backHref="/groups">
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior="padding">
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 36 }} keyboardShouldPersistTaps="handled">
        {error ? <Banner text={error} /> : null}
        <View style={styles.hero}>
          <GroupAvatar logo={group.logo} icon={group.icon} seed={group.id} topicIcon={group.topicIcon} name={group.name} count={group.members.length} size={46} />
          {owner && <LogoEditor chatKey={`group:${id}`} logo={group.logo} onSaved={logo =>
            setData(d => d && ({ ...d, groups: d.groups.map(g => g.id === id ? { ...g, logo } : g) }))} />}
          <Text style={[styles.heroName, { color: p.text }]} numberOfLines={2}>{group.name}</Text>
          <Text style={{ color: p.secondary, fontSize: 12.5, marginTop: 1 }}>
            {tn('groupInfo.people', people.data?.people.length ?? group.people ?? 1).toLowerCase()} · {tn('groups.botCount', group.members.length)}
          </Text>
        </View>
        <Text style={[styles.label, { color: p.secondary }]}>{t('groupInfo.name')}</Text>
        {!owner ? (
          // Plain text, not a field: only the owner can rename it.
          <Text style={{ color: p.text, fontSize: 17, fontWeight: '600', paddingVertical: 4 }}>{group.name}</Text>
        ) : null}
        {owner ? <TextInput
          value={name}
          onChangeText={(t) => {
            setName(t)
            setSaved(false)
          }}
          maxLength={60}
          style={[styles.input, { backgroundColor: p.card, color: p.text, borderColor: p.border }]}
        /> : null}
        {/* Only there when there is something to save (or it was just saved): a greyed button read as broken. */}
        {changed || saved ? (
          <SmallButton
            label={saved && !changed ? t('common.saved') : busy ? t('common.saving') : t('groupInfo.saveName')}
            primary={changed}
            disabled={busy || !changed}
            onPress={() => void save()}
            style={{ alignSelf: 'flex-start', marginTop: 8 }}
          />
        ) : null}
        <Text style={[styles.label, { color: p.secondary, marginTop: 10 }]}>{tn('groupInfo.people', people.data?.people.length ?? group.people ?? 1)}</Text>
        <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }]}>
          {/* An invited person has no other rows here: show the wait, not an empty card. */}
          {!people.data && !owner ? <ActivityIndicator style={{ paddingVertical: 14 }} /> : null}
          {(people.data?.people ?? []).map((person, i) => (
            <View key={person.userId} style={[styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
              <Avatar letter={person.name.slice(0, 1).toUpperCase()} color={person.role === 'owner' ? '#475569' : '#0d9488'} size={32} />
              <Text style={{ color: p.text, fontSize: 16, marginLeft: 12, flexShrink: 1 }} numberOfLines={1}>
                {person.me ? t('groupInfo.youName', { name: person.name }) : person.name}
              </Text>
              {person.role === 'owner' ? (
                <View style={[styles.badge, { backgroundColor: p.chip }]}>
                  <Text style={{ color: p.text, fontSize: 11, fontWeight: '600' }}>{t('groupInfo.owner')}</Text>
                </View>
              ) : null}
              <View style={{ flex: 1 }} />
              {owner && person.role !== 'owner' ? (
                <Pressable
                  onPress={() => setConfirmRemove(person)}
                  accessibilityRole="button"
                  accessibilityLabel={t('groupInfo.removeTitle', { name: person.name })}
                  hitSlop={8}
                  style={({ pressed }) => [styles.removePill, { borderColor: p.urgentBorder, backgroundColor: pressed ? p.urgentBg : p.card }]}
                >
                  <Text style={{ color: p.danger, fontSize: 13, fontWeight: '600' }}>{t('groupInfo.remove')}</Text>
                </Pressable>
              ) : null}
              {!person.me ? (
                <Pressable
                  onPress={() => setPersonMenu(person)}
                  accessibilityRole="button"
                  accessibilityLabel={t('block.more', { name: person.name })}
                  hitSlop={8}
                  style={({ pressed }) => [styles.morePill, pressed && { backgroundColor: p.chip }]}
                >
                  <Ionicons name="ellipsis-horizontal" size={18} color={p.secondary} />
                </Pressable>
              ) : null}
            </View>
          ))}
          {owner ? (
            <Pressable
              onPress={() => void invite()}
              disabled={inviting}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, (people.data?.people.length ?? 0) > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
            >
              <View style={[styles.addIcon, { backgroundColor: p.chip }]}>
                <Ionicons name="link-outline" size={18} color={p.primary} />
              </View>
              <View style={{ marginLeft: 12, flex: 1 }}>
                <Text style={{ color: p.primary, fontSize: 15.5, fontWeight: '600' }}>{t('groupInfo.invite')}</Text>
                <Text style={{ color: p.secondary, fontSize: 12.5, marginTop: 1 }}>{t('groupInfo.inviteSub')}</Text>
              </View>
              {inviting ? <ActivityIndicator /> : <Ionicons name="share-outline" size={18} color={p.secondary} />}
            </Pressable>
          ) : null}
          {owner && addable.length > 0 ? (
            <Pressable
              onPress={() => setPickFriend(true)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
            >
              <View style={[styles.addIcon, { backgroundColor: p.chip }]}>
                <Ionicons name="people-outline" size={18} color={p.primary} />
              </View>
              <View style={{ marginLeft: 12, flex: 1 }}>
                <Text style={{ color: p.primary, fontSize: 15.5, fontWeight: '600' }}>{t('friends.addFriendHere')}</Text>
                <Text style={{ color: p.secondary, fontSize: 12.5, marginTop: 1 }}>{t('groupInfo.addFriendSub')}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={p.secondary} />
            </Pressable>
          ) : null}
        </View>
        {owner && inviteUrl ? (
          <Pressable
            onPress={() => void Clipboard.setStringAsync(inviteUrl).then(() => {
              toast(t('common.copied'))
              flashCopied()
            })}
            accessibilityRole="button"
            accessibilityLabel={t('common.copy')}
            style={[styles.linkBox, { backgroundColor: p.card, borderColor: p.border }]}
          >
            <Text style={{ color: p.text, fontSize: 13, flex: 1 }} numberOfLines={1} selectable>{inviteUrl}</Text>
            {/* toast() only shows on Android: say it here too, where the Mac and iPhone can see it. */}
            {copied ? <Text style={{ color: p.primary, fontSize: 13, fontWeight: '600', marginLeft: 8 }}>{t('common.copied')}</Text> : null}
            <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color={copied ? p.primary : p.secondary} style={{ marginLeft: 6 }} />
          </Pressable>
        ) : null}
        <Text style={{ color: p.secondary, fontSize: 12, marginTop: 5, lineHeight: 16 }}>
          {owner ? t('groupInfo.inviteNote') : ownerName ? t('groupInfo.memberNote', { owner: ownerName }) : ''}
        </Text>
        {meRow || owner ? (
          <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border, marginTop: 12 }]}>
            {meRow ? (
              <View style={styles.notifyRow}>
                <Text style={{ color: p.text, fontSize: 15, flex: 1 }}>{t('groupInfo.notify')}</Text>
                <Switch
                  value={notify}
                  onValueChange={(v) => void changeNotify(v)}
                  accessibilityLabel={t('groupInfo.notify')}
                  trackColor={{ true: p.primary, false: p.buttonBorder }}
                  thumbColor={notify ? '#ffffff' : p.secondary}
                  ios_backgroundColor={p.buttonBorder}
                  // react-native-web paints an on thumb its own teal unless told otherwise.
                  {...({ activeThumbColor: '#ffffff' } as object)}
                />
              </View>
            ) : null}
            {owner ? (
              <View style={[styles.notifyRow, meRow && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                <Text style={{ color: p.text, fontSize: 15, flex: 1 }}>{t('groupInfo.keepWorking')}</Text>
                <Switch
                  value={keepWorking}
                  disabled={keepSaving}
                  onValueChange={(v) => void changeKeepWorking(v)}
                  accessibilityLabel={t('groupInfo.keepWorking')}
                  trackColor={{ true: p.primary, false: p.buttonBorder }}
                  thumbColor={keepWorking ? '#ffffff' : p.secondary}
                  ios_backgroundColor={p.buttonBorder}
                  {...({ activeThumbColor: '#ffffff' } as object)}
                />
              </View>
            ) : null}
          </View>
        ) : null}
        {owner ? (
          <Text style={{ color: p.secondary, fontSize: 12, marginTop: 5, lineHeight: 16 }}>{t('groupInfo.keepWorkingNote')}</Text>
        ) : null}
        <Text style={[styles.label, { color: p.secondary, marginTop: 10 }]}>{tn('groupInfo.bots', group.members.length)}</Text>
        <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }]}>
          {group.members.map((m, i) => {
            const lead = m.role === 'front_door'
            const open = editing === m.id
            const roleChanged = roleText.replace(/\s+/g, ' ').trim() !== (m.job ?? '')
            return (
              <View key={m.id} style={i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }}>
                <Pressable
                  onPress={() => openMember(m)}
                  disabled={!owner}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityHint={t('groupInfo.roleHint')}
                  style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
                >
                  <BotAvatar logo={m.logo} icon={m.icon} seed={m.key} name={m.name} framework={m.key.split(':')[0]} accent={m.color} size={30} />
                  <View style={{ marginLeft: 10, flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <Text style={{ color: p.text, fontSize: 15, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                        {m.name}
                      </Text>
                      {lead ? (
                        <View style={[styles.badge, { backgroundColor: p.chip }]}>
                          <Text style={{ color: p.text, fontSize: 10.5, fontWeight: '600' }}>{t('groupInfo.lead')}</Text>
                        </View>
                      ) : null}
                    </View>
                    {/* While editing, the text box below shows the role; repeating it here doubled it. */}
                    {open || (!owner && !m.job) ? null : (
                      <Text style={{ color: m.job ? p.text : p.secondary, fontSize: 12.5, lineHeight: 16 }} numberOfLines={1}>
                        {m.job || t('groupInfo.noRole')}
                      </Text>
                    )}
                    <Text style={{ color: p.secondary, fontSize: 11.5, lineHeight: 15 }}>
                      {(() => {
                        const line = lead ? t('groupInfo.leadNote') : t('groupInfo.askWith', { handle: mentionHandle(m.name) })
                        return m.status && m.status !== 'running' ? t('groupInfo.memberLine', { line, status: m.status }) : line
                      })()}
                    </Text>
                  </View>
                </Pressable>
                {open ? (
                  <View style={styles.editor}>
                    <TextInput
                      value={roleText}
                      onChangeText={setRoleText}
                      placeholder={t('groupInfo.rolePlaceholder')}
                      placeholderTextColor={p.secondary}
                      maxLength={MAX_ROLE_LEN}
                      multiline
                      autoFocus
                      style={[styles.input, styles.roleInput, { backgroundColor: p.input, color: p.text, borderColor: p.border }]}
                    />
                    <Text style={{ color: p.secondary, fontSize: 12, marginTop: 6 }}>{t('groupInfo.roleSeen')}</Text>
                    <View style={styles.editorButtons}>
                      <SmallButton
                        label={memberBusy ? t('common.saving') : t('groupInfo.saveRole')}
                        primary={roleChanged}
                        disabled={memberBusy || !roleChanged}
                        onPress={() => void changeMember(m, { job: roleText })}
                      />
                      {!lead ? (
                        <SmallButton label={t('groupInfo.makeLead')} disabled={memberBusy} onPress={() => void changeMember(m, { lead: true })} />
                      ) : null}
                      <View style={{ flex: 1 }} />
                      <SmallButton label={t('common.cancel')} disabled={memberBusy} onPress={() => setEditing(null)} style={{ marginRight: 0 }} />
                    </View>
                  </View>
                ) : null}
              </View>
            )
          })}
          {owner ? <Pressable
            onPress={() => router.push({ pathname: '/new-group', params: { edit: id } })}
            accessibilityRole="button"
            style={({ pressed }) => [styles.row, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
          >
            <View style={[styles.addIcon, { backgroundColor: p.chip }]}>
              <Ionicons name="add" size={20} color={p.primary} />
            </View>
            <Text style={{ color: p.primary, fontSize: 16, fontWeight: '600', marginLeft: 12, flex: 1 }}>{t('groupInfo.addRemove')}</Text>
            <Ionicons name="chevron-forward" size={18} color={p.secondary} />
          </Pressable> : null}
        </View>
        <Text style={{ color: p.secondary, fontSize: 12, marginTop: 6 }}>
          {t('groupInfo.leadHelp')}
        </Text>
        {/* Every New chat started a conversation; none was deleted. */}
        <Pressable
          onPress={() => router.push({ pathname: '/group-conversations/[id]', params: { id } })}
          accessibilityRole="button"
          style={({ pressed }) => [styles.card, styles.row, { backgroundColor: p.card, borderColor: p.border, marginTop: 24 }, pressed && { backgroundColor: p.chip }]}
        >
          <View style={[styles.addIcon, { backgroundColor: p.chip }]}>
            <Ionicons name="time-outline" size={19} color={p.primary} />
          </View>
          <Text style={{ color: p.text, fontSize: 16, marginLeft: 12, flex: 1 }}>{t('conv.title')}</Text>
          <Ionicons name="chevron-forward" size={18} color={p.secondary} />
        </Pressable>
        {owner ? (
          <SmallButton label={t('groupInfo.deleteGroup')} danger disabled={busy} onPress={remove} style={{ marginTop: 32, marginRight: 0, alignItems: 'center', paddingVertical: 12 }} />
        ) : (
          <SmallButton label={t('groupInfo.leave')} danger disabled={busy} onPress={() => setConfirmLeave(true)} style={{ marginTop: 32, marginRight: 0, alignItems: 'center', paddingVertical: 12 }} />
        )}
      </ScrollView>
      <ActionSheet
        visible={confirmDelete}
        title={t('groupInfo.deleteTitle')}
        subtitle={t('groupInfo.deleteSub')}
        options={[
          { label: t('common.delete'), icon: 'trash-outline', danger: true, onPress: () => void doRemove() },
          { label: t('common.cancel'), icon: 'close', onPress: () => undefined },
        ]}
        onClose={() => setConfirmDelete(false)}
      />
      <ActionSheet
        visible={confirmRemove !== null}
        title={t('groupInfo.removeTitle', { name: confirmRemove?.name ?? '' })}
        subtitle={t('groupInfo.removeSub')}
        options={[
          { label: t('groupInfo.remove'), icon: 'remove-circle-outline', danger: true, onPress: () => { if (confirmRemove) void removePerson(confirmRemove) } },
          { label: t('common.cancel'), icon: 'close', onPress: () => undefined },
        ]}
        onClose={() => setConfirmRemove(null)}
      />
      <ActionSheet
        visible={personMenu !== null}
        title={personMenu?.name}
        options={personMenu ? moderation.options(personMenu) : []}
        cancel
        onClose={() => setPersonMenu(null)}
      />
      {moderation.element}
      {terms.element}
      <ActionSheet
        visible={pickFriend}
        title={t('friends.addFriendHere')}
        options={addable.map((f) => {
          const name = f.nickname ?? f.name
          return { label: name, detail: handleLine(name, f.handle) || undefined, icon: 'person-outline' as const, onPress: () => void addFriend(f.userId, name) }
        })}
        cancel
        onClose={() => setPickFriend(false)}
      />
      <ActionSheet
        visible={confirmLeave}
        title={t('groupInfo.leaveTitle')}
        subtitle={t('groupInfo.leaveSub', { owner: ownerName })}
        options={[
          { label: t('groupInfo.leave'), icon: 'exit-outline', danger: true, onPress: () => void leave() },
          { label: t('common.cancel'), icon: 'close', onPress: () => undefined },
        ]}
        onClose={() => setConfirmLeave(false)}
      />
    </KeyboardAvoidingView>
    </DesktopSubShell>
  )
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingTop: 0, paddingBottom: 6 },
  heroName: { fontSize: 18, fontWeight: '700', marginTop: 5, textAlign: 'center' },
  label: { fontSize: 11.5, fontWeight: '600', marginBottom: 4, letterSpacing: 0.4, textTransform: 'uppercase' },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7, fontSize: 15 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6.5 },
  removePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  morePill: { marginLeft: 6, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 8 },
  badge: { marginLeft: 8, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  editor: { paddingHorizontal: 12, paddingBottom: 12, paddingLeft: 56 },
  roleInput: { minHeight: 64, textAlignVertical: 'top', fontSize: 15 },
  editorButtons: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  notifyRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 6.5 },
  linkBox: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginTop: 8 },
  addIcon: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
})
