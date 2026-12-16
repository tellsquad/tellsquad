import { useEffect, useState } from 'react'
import { noteAlertsRead } from './alertReads'
import { router } from 'expo-router'
import { useApi } from './auth'
import { markChatSeen, useChatSeen } from './chatSeen'
import { isMuted } from './chatList'
import { followUpReason } from './followUp'
import { markGroupSeen, recordGroupRead, useGroupSeen } from './groupSeen'
import { errorMessage, type useLoad } from './hooks'
import { t } from './i18n'
import { confirmRemoval, pinAction, useLocalPins } from './listActions'
import { Alert } from './notice'
import { followState, setRemoved } from './listPreferences'
import { chatRowKey, isUnreadFriend, type ChatRow } from './savedChat'
import { isUnreadChat } from './tabBadges'
import { toast } from './toast'
import type { BotList, FileBot, GroupListItem, InboxBot } from './types'
import { mutedUntilLabel } from './ui'
import { ActionSheet, type SheetOption } from './ActionSheet'

type Load<T> = ReturnType<typeof useLoad<T>>

// Both Mac lists can be mounted. Share optimistic changes, then apply each
// intent to fresh server state because the API replaces the entire pin list.
type PinEdit = (keys: string[]) => string[]
const pinViews = new Set<(edit: PinEdit | null) => void>()
let pinSaves = Promise.resolve()
export function saveBotPin(api: Pick<ReturnType<typeof useApi>, 'session' | 'bots' | 'setPins'>, key: string, wanted: boolean, onError: (e: unknown) => void) {
  const session = api.session()
  const edit: PinEdit = keys => wanted ? Array.from(new Set([...keys, key])) : keys.filter(k => k !== key)
  pinViews.forEach(update => update(edit))
  const save = pinSaves.then(async () => {
    if (!session.current()) return
    const { pins = [] } = await api.bots()
    if (!session.current()) return
    const result = await api.setPins(edit(pins))
    if (session.current() && save === pinSaves) pinViews.forEach(update => update(() => result.pins))
  }).catch(e => {
    if (!session.current()) return
    if (save === pinSaves) pinViews.forEach(update => update(null))
    onError(e)
  })
  pinSaves = save
  return save
}

export function useChatMenu<B extends BotList>(
  bots: Load<B>, saved: Load<{ fileBots: FileBot[] }>, now: Date,
  onRemoved: (id: string) => void, onRestore?: () => void,
) {
  const api = useApi()
  const { setData, reload } = bots
  const pins = bots.data?.pins ?? []
  const local = useLocalPins('chats')
  const chatSeen = useChatSeen()
  const groupSeen = useGroupSeen()
  function restore(row: ChatRow) {
    setRemoved(chatRowKey(row), false)
    onRestore?.()
  }
  const followUps = followState.useValue()
  const [processing, setProcessing] = useState(() => new Set<string>())
  function setFollow(id: string, marked: boolean, at?: string) {
    followState.set({ ...followState.snapshot(), [id]: marked ? { marked: true } : { dismissedAt: at } })
  }

  useEffect(() => {
    const update = (edit: PinEdit | null) => {
      if (!edit) return void reload()
      setData(d => d ? { ...d, pins: edit(d.pins ?? []) } : d)
    }
    pinViews.add(update)
    return () => { pinViews.delete(update) }
  }, [setData, reload])
  const [menuFor, setMenuFor] = useState<ChatRow | null>(null)
  const [muting, setMuting] = useState<InboxBot | null>(null)
  const mute = async (bot: InboxBot, minutes: number) => {
    try {
      const { mutedUntil } = await api.setPushRule({ sourceType: bot.sourceType, sourceId: bot.sourceId, muteMinutes: minutes })
      setData((d) => (d ? { ...d, bots: d.bots.map((b) => (b.sourceType === bot.sourceType && b.sourceId === bot.sourceId ? { ...b, mutedUntil } : b)) } : d))
      toast(minutes ? t('chats.muted') : t('chats.unmuted'))
    } catch (e) {
      Alert.alert(minutes ? t('chats.muteFailed') : t('chats.unmuteFailed'), errorMessage(e))
    }
  }

  const togglePin = (bot: InboxBot) => {
    void saveBotPin(api, bot.key, !pins.includes(bot.key), e => Alert.alert(t('chats.pinFailed'), errorMessage(e)))
  }

  async function markRead(bot: InboxBot) {
    if (processing.has(bot.key)) return
    setProcessing(prev => new Set(prev).add(bot.key))
    const read = bot.unread ? noteAlertsRead(bot.key, bot.lastMessage?.at ?? Date.now()) : undefined
    try {
      if (bot.unread) {
        let remaining = bot.unread
        const snapshot = Date.parse(bot.lastMessage?.at ?? '')
        let before = new Date((Number.isFinite(snapshot) ? snapshot : Date.now()) + 1).toISOString()
        while (remaining > 0) {
          const { alerts } = await api.alerts('unread', before)
          if (!alerts.length) break
          const ids = alerts.filter(a => a.sourceId === bot.sourceId && a.sourceType === bot.sourceType).map(a => a.id)
          if (ids.length) remaining -= (await api.markAlertsRead(ids)).updated
          const oldest = alerts[alerts.length - 1].createdAt
          if (oldest >= before) break
          before = oldest
        }
        if (remaining > 0) {
          read?.failed()
          await reload()
          return
        }
      }
      markChatSeen(bot.key, bot.lastMessage?.at)
      if (read) read.confirmed()
      else await reload()
    } catch (e) {
      read?.failed()
      toast(errorMessage(e))
    } finally {
      setProcessing(prev => {
        const next = new Set(prev)
        next.delete(bot.key)
        return next
      })
    }
  }
  async function deleteSaved(id: string) {
    try {
      await api.deleteFileBot(id)
      saved.setData(prev => prev && ({ ...prev, fileBots: prev.fileBots.filter(b => b.id !== id) }))
      void saved.refetch()
      onRemoved('saved:' + id)
    } catch (e) { toast(errorMessage(e)) }
  }

  const title = (row: ChatRow) => row.kind === 'saved' ? row.fileBot.name : row.kind === 'bot' ? row.bot.name : row.friend.nickname ?? row.friend.name
  function menuOptions(row: ChatRow): SheetOption[] {
    const id = chatRowKey(row)
    if (onRestore) return [{ label: t('list.restore'), icon: 'arrow-undo-outline', onPress: () => restore(row) }]
    const pin = row.kind === 'bot'
      ? pinAction(pins.includes(id), () => togglePin(row.bot))
      : pinAction(local.pins.includes(id), () => local.toggle(id))
    if (row.kind === 'saved') return [pin, {
      label: t('saved.deleteChat'), icon: 'trash-outline', danger: true,
      onPress: () => confirmRemoval(t('saved.deleteChatTitle'), t('saved.deleteChatBody', { name: title(row) }), t('common.delete'), () => void deleteSaved(row.fileBot.id)),
    }]
    const actions = [pin]
    const last = row.kind === 'bot' ? row.bot.lastMessage : row.friend.lastMessage
    const reason = followUpReason(followUps, id, last)
    if (row.kind === 'bot' ? !processing.has(row.bot.key) && isUnreadChat(row.bot, chatSeen) : isUnreadFriend(row.friend, groupSeen)) {
      actions.push({ label: t('follow.read'), icon: 'checkmark-done', onPress: () => {
        if (row.kind === 'bot') void markRead(row.bot)
        else if (row.friend.groupId) markGroupSeen(row.friend.groupId, last?.at)
      } })
    }
    actions.push({ label: t(reason ? 'follow.done' : 'follow.flag'), icon: reason ? 'checkmark' : 'flag-outline', onPress: () => setFollow(id, !reason, last?.at) })
    if (row.kind === 'bot') {
      const bot = row.bot
      actions.push(isMuted(bot, now)
        ? { label: t('chats.unmute'), icon: 'notifications-outline', onPress: () => void mute(bot, 0) }
        : { label: t('list.mute'), icon: 'notifications-off-outline', onPress: () => setMuting(bot) })
      actions.push({ label: t('chats.botSettings'), icon: 'settings-outline', onPress: () => router.push({ pathname: '/bot/[key]', params: { key: id } }) })
    }
    actions.push({
      label: t('list.remove'), icon: 'trash-outline', danger: true,
      onPress: () => confirmRemoval(title(row), t('list.removeBody'), t('list.remove'), () => {
        setRemoved(id, true, last?.at)
        onRemoved(id)
      }),
    })
    return actions
  }

  const menuBot = menuFor?.kind === 'bot' ? menuFor.bot : null
  const sheet = (
    <>
      <ActionSheet
        visible={menuFor !== null}
        cancel
        title={menuFor ? title(menuFor) : undefined}
        subtitle={menuBot && isMuted(menuBot, now) ? mutedUntilLabel(menuBot.mutedUntil, now) : menuBot?.subBot ? t('chats.muteSubBotNote') : undefined}
        options={menuFor ? menuOptions(menuFor) : []}
        onClose={() => setMenuFor(null)}
      />
      <ActionSheet visible={!!muting} title={muting?.name} cancel onClose={() => setMuting(null)} options={muting ? [
        { label: t('chats.mute1h'), icon: 'time-outline', onPress: () => void mute(muting, 60) },
        { label: t('chats.mute8h'), icon: 'moon-outline', onPress: () => void mute(muting, 480) },
        { label: t('chats.mute1w'), icon: 'calendar-outline', onPress: () => void mute(muting, 10080) },
      ] : []} />
    </>
  )
  return { local, sheet, setMenuFor, followUps, processing, setFollow, markRead, restore }
}

export function useGroupMenu<G extends { groups: GroupListItem[] }>(
  groups: Load<G>, unread: ReadonlySet<string>, onRemoved?: (id: string) => void,
) {
  const api = useApi()
  const { setData, reload } = groups
  const [menu, setMenu] = useState<GroupListItem | null>(null)
  const { pins, toggle } = useLocalPins('groups')
  async function remove(group: GroupListItem) {
    try {
      if (group.role === 'owner') {
        await api.deleteGroup(group.id)
      } else if (group.role === 'member') {
        const { role, people } = await api.groupPeople(group.id)
        const me = people.find(person => person.me && person.role === 'member')
        if (role !== 'member' || !me) {
          void reload()
          return toast(t('access.unavailable'))
        }
        await api.removeGroupPerson(group.id, me.userId)
      } else return
      setData(prev => prev && ({ ...prev, groups: prev.groups.filter(g => g.id !== group.id) }))
      void reload()
      onRemoved?.(group.id)
    } catch (e) { toast(errorMessage(e)) }
  }

  function options(group: GroupListItem): SheetOption[] {
    const { id, lastMessage } = group
    const actions = [pinAction(pins.includes(id), () => toggle(id))]
    if (unread.has(id) && lastMessage) actions.push({
      label: t('follow.read'), icon: 'checkmark-done', onPress: () => recordGroupRead(id, lastMessage.at, api.setGroupRead),
    })
    actions.push({ label: t('nav.groupInfo'), icon: 'information-circle-outline', onPress: () => router.push({ pathname: '/group-info/[id]', params: { id } }) })
    if (group.role === 'owner' || group.role === 'member') {
      const owner = group.role === 'owner'
      const label = t(owner ? 'groupInfo.deleteGroup' : 'list.leave')
      actions.push({
        label, icon: owner ? 'trash-outline' : 'exit-outline', danger: true,
        onPress: () => confirmRemoval(label, group.name + '\n\n' + t(owner ? 'list.deleteGroupBody' : 'list.leaveBody'), label, () => void remove(group)),
      })
    }
    return actions
  }

  const sheet = <ActionSheet visible={!!menu} title={menu?.name} options={menu ? options(menu) : []} cancel onClose={() => setMenu(null)} />
  return { setMenu, pins, sheet }
}
