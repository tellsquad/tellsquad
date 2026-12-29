import { useEffect, useMemo, useState } from 'react'
import { noteAlertsRead } from './alertReads'
import { router } from 'expo-router'
import { appAwake } from './awake'
import { useApi } from './auth'
import { readCache, writeCache } from './cache'
import { markChatSeen, useChatSeen } from './chatSeen'
import { isMuted } from './chatList'
import { followUpReason } from './followUp'
import { markGroupSeen, recordGroupRead, useGroupSeen } from './groupSeen'
import { errorMessage, type useLoad } from './hooks'
import { t } from './i18n'
import { confirmRemoval, pinAction } from './listActions'
import { Alert } from './notice'
import { followState, localPins, setRemoved } from './listPreferences'
import { chatRowKey, isUnreadFriend, type ChatRow } from './savedChat'
import { isUnreadChat } from './tabBadges'
import { toast } from './toast'
import type { BotList, FileBot, GroupListItem, InboxBot } from './types'
import { mutedUntilLabel } from './ui'
import { ActionSheet, type SheetOption } from './ActionSheet'

type Load<T> = ReturnType<typeof useLoad<T>>

// The desktop sidebar and the phone-style tabs may all be mounted. Serialize
// writes, and keep optimistic edits out of the last-good disk cache.
type PinApi = Pick<ReturnType<typeof useApi>, 'session' | 'changePins'>
type Pending = { key: string; pinned: boolean; session: ReturnType<PinApi['session']> }
const pending = new Set<Pending>()
const pinViews = new Set<(confirmed?: string[]) => void>()
let pinSaves = Promise.resolve()

function legacyKeys(chats: string[], groups: string[]) {
  return [...chats.filter(k => typeof k === 'string' && /^(saved|friend):.+$/.test(k)),
    ...groups.filter(id => typeof id === 'string' && id).map(id => 'group:' + id)]
    .filter(k => k.length <= 200 && !k.includes('\0'))
}

// A single migration covers both screens. Update even unmounted screens
// before removing their device-only pins, and keep a copy for missing lists.
function cacheConfirmed(pins: string[]) {
  writeCache('account-pins', pins)
  for (const key of ['bots', 'groups']) {
    const cached = readCache<{ pins?: string[] }>(key)
    if (cached) writeCache(key, { ...cached, pins })
  }
}

function forgetLegacy(keys: string[]) {
  const imported = new Set(keys)
  for (const [store, prefix] of [[localPins.chats, ''], [localPins.groups, 'group:']] as const) {
    const before = store.snapshot()
    const after = before.filter(id => !imported.has(prefix + id))
    if (after.length !== before.length) store.set(after)
  }
}

export function savePin(api: PinApi, key: string, pinned: boolean, onError: (e: unknown) => void) {
  const session = api.session()
  const edit = { key, pinned, session }
  pending.add(edit)
  pinViews.forEach(update => update())
  pinSaves = pinSaves.then(async () => {
    let confirmed: string[] | undefined
    try {
      if (!session.current()) return
      const result = await api.changePins({ key, pinned })
      if (!session.current()) return
      confirmed = result.pins
      cacheConfirmed(confirmed)
      forgetLegacy([key])
    } catch (e) {
      if (session.current()) onError(e)
    } finally {
      pending.delete(edit)
      if (session.current()) pinViews.forEach(update => update(confirmed))
    }
  })
  return pinSaves
}

function useAccountPins<T extends { pins?: string[] }>({ data, setData, refetch }: Load<T>) {
  const api = useApi()
  const chats = localPins.chats.useValue()
  const groups = localPins.groups.useValue()
  const legacy = useMemo(() => legacyKeys(chats, groups), [chats, groups])
  // Saved chats and friends can load even if the bots request fails.
  const [fallback, setFallback] = useState<string[]>(() => {
    const cached = readCache<string[]>('account-pins')
    return Array.isArray(cached) ? cached : []
  })
  const accountPins = data?.pins ?? fallback
  const [edits, setEdits] = useState(() => [...pending])
  useEffect(() => {
    const update = (confirmed?: string[]) => {
      setEdits([...pending])
      if (!confirmed) return
      setFallback(confirmed)
      setData(d => d ? { ...d, pins: confirmed } : d)
      // Supersede any list poll that started before the server committed.
      void refetch()
    }
    pinViews.add(update)
    return () => { pinViews.delete(update) }
  }, [setData, refetch])

  // Always reconcile with the server, even when full. It can discard late
  // imports of unpinned chats. Retry deferred keys on a slot change and
  // periodically in case a deletion or unpin leaves the same count.
  const pinCount = accountPins.length
  useEffect(() => {
    if (!legacy.length) return
    const session = api.session()
    const migrate = () => {
      if (!appAwake() || !session.current()) return
      pinSaves = pinSaves.then(async () => {
        if (!session.current()) return
        // Re-read inside the queue so a second mounted view won't import twice.
        const all = legacyKeys(localPins.chats.snapshot(), localPins.groups.snapshot())
        // Even at capacity, later batches may contain old unpins to discard.
        for (let i = 0; i < all.length; i += 200) {
          const keys = all.slice(i, i + 200)
          const { pins, deferred = [] } = await api.changePins({ import: keys })
          if (!session.current()) return
          cacheConfirmed(pins)
          pinViews.forEach(update => update(pins))
          forgetLegacy(keys.filter(k => !deferred.includes(k)))
        }
      }).catch(() => { /* Offline or older server. Keep local pins until acknowledged. */ })
    }
    migrate()
    const timer = setInterval(migrate, 60_000)
    return () => clearInterval(timer)
  }, [api, legacy, pinCount])

  const pins = useMemo(() => {
    const keys = new Set([...accountPins, ...legacy])
    for (const edit of edits) {
      if (!edit.session.current()) continue
      if (edit.pinned) keys.add(edit.key)
      else keys.delete(edit.key)
    }
    return [...keys]
  }, [accountPins, legacy, edits])
  function toggle(key: string) {
    void savePin(api, key, !pins.includes(key), e => Alert.alert(t('chats.pinFailed'), errorMessage(e)))
  }
  return { pins, toggle }
}

export function useChatMenu<B extends BotList>(
  bots: Load<B>, saved: Load<{ fileBots: FileBot[] }>, now: Date,
  onRemoved: (id: string) => void, onRestore?: () => void,
) {
  const api = useApi()
  const { setData, reload } = bots
  const { pins, toggle } = useAccountPins(bots)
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
      const session = api.session()
      await api.deleteFileBot(id)
      if (!session.current()) return
      if (pins.includes('saved:' + id)) toggle('saved:' + id)
      saved.setData(prev => prev && ({ ...prev, fileBots: prev.fileBots.filter(b => b.id !== id) }))
      void saved.refetch()
      onRemoved('saved:' + id)
    } catch (e) { toast(errorMessage(e)) }
  }

  const title = (row: ChatRow) => row.kind === 'saved' ? row.fileBot.name : row.kind === 'bot' ? row.bot.name : row.friend.nickname ?? row.friend.name
  function menuOptions(row: ChatRow): SheetOption[] {
    const id = chatRowKey(row)
    if (onRestore) return [{ label: t('list.restore'), icon: 'arrow-undo-outline', onPress: () => restore(row) }]
    const pin = pinAction(pins.includes(id), () => toggle(id))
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
  return { pins, sheet, setMenuFor, followUps, processing, setFollow, markRead, restore }
}

export function useGroupMenu<G extends { groups: GroupListItem[]; pins?: string[] }>(
  groups: Load<G>, unread: ReadonlySet<string>, onRemoved?: (id: string) => void,
) {
  const api = useApi()
  const { setData, reload } = groups
  const [menu, setMenu] = useState<GroupListItem | null>(null)
  const account = useAccountPins(groups)
  const pins = useMemo(() => account.pins.filter(k => k.startsWith('group:')).map(k => k.slice(6)), [account.pins])
  async function remove(group: GroupListItem) {
    try {
      const session = api.session()
      if (group.role === 'owner') {
        await api.deleteGroup(group.id)
      } else if (group.role === 'member') {
        const { role, people } = await api.groupPeople(group.id)
        const me = people.find(person => person.me && person.role === 'member')
        if (role !== 'member' || !me) {
          void reload()
          return toast(t('access.unavailable'))
        }
        if (!session.current()) return
        await api.removeGroupPerson(group.id, me.userId)
      } else return
      if (!session.current()) return
      if (pins.includes(group.id)) account.toggle('group:' + group.id)
      setData(prev => prev && ({ ...prev, groups: prev.groups.filter(g => g.id !== group.id) }))
      void reload()
      onRemoved?.(group.id)
    } catch (e) { toast(errorMessage(e)) }
  }

  function options(group: GroupListItem): SheetOption[] {
    const { id, lastMessage } = group
    const actions = [pinAction(pins.includes(id), () => account.toggle('group:' + id))]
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
