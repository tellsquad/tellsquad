import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { Alert } from '../../src/notice'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from '../../src/auth'
import { DesktopChatShell, useDesktopSplit } from '../../src/DesktopShell'
import { errorMessage, useFocusPolling, useLoad, useNow } from '../../src/hooks'
import { readCache, writeCache } from '../../src/cache'
import { isSilentReply, statusWord } from '../../src/chatList'
import { useChatTasks } from '../../src/ChatTasks'
import { ChatSearch } from '../../src/ChatSearch'
import { ConversationActions } from '../../src/ConversationActions'
import { canExportMessage } from '../../src/conversationText'
import { useVoiceInput } from '../../src/useVoiceInput'
import { canReadConversation, isViewing, setViewing, useConversationWindowFocus } from '../../src/viewing'
import { chatReadPoint, markChatSeen } from '../../src/chatSeen'
import { claimChatOpening, noteAlertsRead } from '../../src/alertReads'
import { noteChatShown } from '../../src/chatOpen'
import { AttachSheet, Bubble, ChatHeader, ChatIntro, ChatWallpaper, Composer, DaySeparator, SelectionLayer, StarterChip, groupEdges } from '../../src/chatUi'
import { currentStep } from '../../src/steps'
import { clockTime, dayKey, dayLabel, sendingWord } from '../../src/format'
import { usePalette } from '../../src/theme'
import { use24HourClock } from '../../src/preferences'
import { useDraft } from '../../src/drafts'
import { idsToAsk, journalDrop, journalEnd, journalLetGo, journalPeek, journalStart, reconcileUnsent, recoverReceipt, restoreFailure, retryable, tooOldToRetry, waitForReceipt, withSendIds as withIds, type Checkable } from '../../src/sendJournal'
import { BotAvatar, Banner, SmallButton } from '../../src/ui'
import { WheelFlip } from '../../modules/wheel-flip'
import { ApiError, friendlyMessage, codingAttachmentText, MAX_SEND_TEXT, newSendId, sendOutcomeUncertain } from '../../src/api'
import { ActionSheet, type SheetOption } from '../../src/ActionSheet'
import { toast } from '../../src/toast'
import type { ChatCommand, ChatMessage, ChatTranscript, InboxBot, PickedFile, SessionItem } from '../../src/types'
import { addFiles, CODING_FILE_BYTES, isImageName, limitMb, MAX_FILE_BYTES, MAX_FILES_PER_MESSAGE, pickFailureText, pickFiles, tooLargeMessage } from '../../src/pickFile'
import { pasteImageFile, usePastedPicture, useClipboardImage, type PasteResult } from '../../src/pasteImage'
import { useWebFileIntake } from '../../src/webFileIntake'
import { takeDelivery, takesFiles } from '../../src/share'
import { deliverLateSend, onLateSend } from '../../src/lateSends'
import { addInFlight, inFlight as sendsOnTheWay, markLanded, pruneLanded, removeInFlight, useInFlight, type Flight } from '../../src/inFlight'
import { TYPE_LABELS } from '../../src/theme'
import { setUpdateHold, withUpdateHold } from '../../src/updateHold'
import { directQuoteTarget, directReplyLinks } from '../../src/chatGroups'
import { ReplyContext, showReplyExcerpt, useVisibleReplies } from '../../src/ReplyContext'
import { withReply, type ReplyTarget } from '../../src/reply'
import { t } from '../../src/i18n'
import { GalleryProvider } from '../../src/gallery'
import { codingNewChatCacheKeys, codingNewChatDisabled } from '../../src/codingNewChat'

/** Refusals that mean the message was not stored and can simply be sent again later. */
const REQUEUE = new Set(['turn_in_progress', 'bot_asleep', 'bot_stopped', 'bot_starting'])

const FAST_MS = 2_000
const SLOW_MS = 10_000
/** After this long without a finished reply the header says the bot is still working. */
const SLOW_REPLY_MS = 12_000

/** A line typed (or a file picked) on this phone that the server has not confirmed yet. */
/**
 * `batch`: files shared together; all but the last are sent with `hold` and the
 * last takes them to the bot in one turn.
 */
// `session`: the one it was typed in, which it goes to even if another is shown by then.
type LocalMessage = ChatMessage & { file?: PickedFile; codingFile?: boolean; caption?: string; batch?: string; hold?: boolean; batchIndex?: number; session?: string; sendId?: string }

function shownInTranscript(message: ChatMessage): boolean {
  return message.role === 'user' || !isSilentReply(message.content)
}

/** The server's copy of a line sent from here: same text, and the same file (or none). */
function sameLine(server: ChatMessage, local: LocalMessage): boolean {
  if (server.content !== local.content || (server.attachmentName ?? null) !== (local.file ? local.attachmentName : null)) return false
  if (!local.codingFile) return true
  const path = local.codingAttachmentPath ?? local.file?.codingUpload?.path
  return path !== undefined && server.codingAttachmentPath === path
}
/** A send that failed, with the server message ids that already existed when it was sent. */
type FailedSend = LocalMessage & Checkable & { incompleteBatch?: boolean }

const withSendIds = <T extends { sendId?: string }>(list: T[]) => withIds(list, newSendId)

export default function ChatScreen() {
  const params = useLocalSearchParams<{ key: string; name?: string; color?: string; letter?: string; status?: string; chattable?: string; type?: string; session?: string; focus?: string }>()
  const key = params.key
  const coding = key.startsWith('coding_workspace:')
  // An earlier session opened from Sessions; empty means the current one.
  const viewSession = params.session || undefined
  const cacheKey = viewSession ? `chat:${key}:${viewSession}` : `chat:${key}`
  const api = useApi()
  const p = usePalette()
  // With any line still on its way from an earlier visit, so leaving and coming back keeps it on screen.
  const [messages, setMessages] = useState<LocalMessage[]>(() => [
    ...(readCache<ChatMessage[]>(cacheKey) ?? []),
    ...(viewSession ? [] : [...sendsOnTheWay<{ local: LocalMessage }>(`chat:${key}`).values()].map((o) => o.local)),
  ])
  const [session, setSession] = useState<ChatTranscript['session'] | null>(null)
  const [busy, setBusy] = useState(false)
  const [awaiting, setAwaiting] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useDraft(key)
  const [sendingHere, setSending] = useState(false)

  // Opened from a notification or a link, the screen has only the key: look the bot up.
  const [found, setFound] = useState<InboxBot | null>(() => readCache<{ bots: InboxBot[] }>('bots')?.bots.find(b => b.key === key) ?? null)
  // Only trust a lookup for the key on screen now.
  const bot = found && found.key === key ? found : null
  useFocusEffect(useCallback(() => {
    let alive = true
    void api
      .bots()
      .then((r) => {
        if (alive) setFound(r.bots.find((b) => b.key === key) ?? null)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [api, key]))
  const name = params.name || bot?.name || t('nav.bot')
  const type = (params.type || bot?.type) as keyof typeof TYPE_LABELS | undefined
  const avatarFramework = type || key.split(':')[0]
  const kind = type && type !== 'inbox_bot' ? TYPE_LABELS[type] : null
  const statusLine = params.status || bot?.status || null
  const chattable = params.chattable ? params.chattable !== '0' : bot ? bot.chattable : true
  const inFlight = busy || awaiting || messages.some((m) => m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming'))

  // Messages that did not reach the server. Kept apart from `messages`, which every
  // poll replaces, so a failed message stays on screen with a retry until resent.
  // Saved per chat like the queue, so a failed photo keeps its retry after leaving the chat.
  // Saved sends from an older app version get their send id now, before they can go out again;
  // ones too old for the server to still know (src/sendJournal.ts) are no longer offered.
  const [failedLocal, setFailedLocal] = useState<FailedSend[]>(() => retryable(readCache<FailedSend[]>(`failed:${key}`) ?? []).map(restoreFailure))
  // Read by a load, which asks the server about these sends before it settles them.
  const failedNow = useRef(failedLocal)
  failedNow.current = failedLocal
  useEffect(() => void writeCache(`failed:${key}`, failedLocal), [key, failedLocal])
  // A picked photo or file shown above the composer until Send.
  const [pending, setPending] = useState<PickedFile[]>([])
  // Typed while the bot was still answering: sent one by one once it is free.
  // Kept on the phone, so leaving the chat (or closing the app) does not lose them.
  const [queue, setQueue] = useState<LocalMessage[]>(() => {
    const saved = withSendIds(readCache<LocalMessage[]>(`queue:${key}`) ?? [])
    // Written at once: a send that goes before the next save must not get a different id after a crash.
    writeCache(`queue:${key}`, saved)
    return saved
  })
  // Back in the queue AND on the phone at once: the send's journal note is let go right after, so
  // the copy must not wait for the effect above (closing the app in between would lose it).
  // False when the write failed: the caller then keeps the journal note. An attempt carries a new
  // local id but its line's send id, so both are matched (never two copies of one send).
  const sameSend = (a: LocalMessage, b: LocalMessage) => a.id === b.id || (!!a.sendId && a.sendId === b.sendId)
  const requeueNow = (line: LocalMessage): boolean => {
    const saved = writeCache(`queue:${key}`, [line, ...(readCache<LocalMessage[]>(`queue:${key}`) ?? []).filter((x) => !sameSend(x, line))])
    setQueue((q) => [line, ...q.filter((x) => !sameSend(x, line))])
    return saved
  }
  useEffect(
    () =>
      onLateSend<LocalMessage | FailedSend>(key, (l) => {
        // Restored on coming back while it was sending: now a retry or queued line instead.
        setMessages((m) => m.filter((x) => x.id !== l.item.id))
        if (l.kind === 'failed') setFailedLocal((f) => [...f, l.item as FailedSend])
        else requeueNow(l.item as LocalMessage)
      }),
    [key],
  )
  // A refused send from the screen this one replaced can be saved after the queue was read here
  // but before the line above subscribed: take it from the saved copy now. Runs before the save
  // below, so this screen's first write cannot overwrite it.
  useEffect(() => {
    const saved = readCache<LocalMessage[]>(`queue:${key}`) ?? []
    setQueue((q) => {
      const missing = saved.filter((c) => !q.some((x) => sameSend(x, c)))
      return missing.length ? [...withSendIds(missing), ...q] : q
    })
  }, [key])
  useEffect(() => void writeCache(`queue:${key}`, queue), [key, queue])
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // The bot's own state from the last poll (running, sleeping, stopped…), and a Wake in progress.
  const [botStatus, setBotStatus] = useState<string | null>(null)
  const [commands, setCommands] = useState<ChatCommand[] | undefined>(undefined)
  // A webhook bot's published menu: offered by "/" and the command button only. Stop and /stop stay
  // with `commands` (agent chats), so a webhook bot still gets "/stop" as a message.
  const [commandMenu, setCommandMenu] = useState<ChatCommand[] | undefined>(undefined)
  const [waking, setWaking] = useState(false)
  const wakingRef = useRef(false)
  const [wakeError, setWakeError] = useState<string | null>(null)
  const liveStatus = botStatus ?? statusLine
  // 'trouble': the health check saw errors in the bot's log. It may still answer, so
  // messages go through, with a Restart for when it does not.
  const power: 'on' | 'trouble' | 'asleep' | 'starting' | 'off' | null =
    !key.startsWith('instance:') || !liveStatus
      ? null
      : liveStatus === 'running'
        ? 'on'
        : liveStatus === 'error'
          ? 'trouble'
          : liveStatus === 'sleeping'
          ? 'asleep'
          : liveStatus === 'starting' || liveStatus === 'creating'
            ? 'starting'
            : 'off'
  const botReady = power === null || power === 'on' || power === 'trouble'

  const markedRead = useRef(new Set<string>())
  // Alert reads sent from here and not answered yet: true once the server has them.
  const alertWrites = useRef(new Set<Promise<boolean>>())
  // This screen itself in front, not just this chat: a closing copy of it must not take a new tap.
  const screenFocused = useRef(false)
  useFocusEffect(useCallback(() => {
    screenFocused.current = true
    return () => {
      screenFocused.current = false
    }
  }, []))
  // Lines still on their way: a poll that lands meanwhile must not wipe them off screen.
  // Each with the server ids that existed when it was sent, so its own server copy is recognised.
  // Kept outside this screen (src/inFlight), so a line sent before leaving the chat is still shown on coming back.
  const outgoing = { current: useInFlight<Flight<{ local: LocalMessage; seen: Set<string> }>>(`chat:${key}`) }
  // A line still going from an earlier visit counts too: the next one waits for it, in order.
  // A landed one (the server has it, the copy not loaded yet) no longer holds anything up.
  const sending = sendingHere || [...outgoing.current.values()].some((o) => !o.landed)
  // A file sent from this phone, by its server id: shown from the phone's copy, not downloaded again.
  const sentFiles = useRef(new Map<string, string>())
  // A poll that started before a send finished would bring back the screen as it was before it.
  const loadSeq = useRef(0)
  const freshFrom = useRef(0)
  // The session on screen now; an answer for another (a load started before a switch) is dropped.
  const shownSession = useRef(viewSession)
  // The list last saved to this phone, so a poll that brought nothing new does not save it again.
  const savedList = useRef<{ key: string | null; list: ChatMessage[] | null }>({ key: null, list: null })
  // The chat and session whose interrupted sends were last looked for.
  const journalChecked = useRef('')
  /** The session the newest load showed: a server check that answers after it changed leaves things alone. */
  const sessionNow = useRef<string | undefined>(undefined)
  const viewSessionRef = useRef(viewSession)
  viewSessionRef.current = viewSession
  const load = useCallback(async () => {
    const asked = viewSession
    try {
      const seq = ++loadSeq.current
      const r = await api.chatMessages(key, asked)
      if (seq < freshFrom.current || shownSession.current !== asked) return
      setSession(r.session ?? null)
      sessionNow.current = r.session?.id
      // Sent lines whose server copy is here now (also ones sent before leaving and coming back) are done.
      // Only an open screen clears it: a closed one's data is never drawn, so the open one would lose the line.
      if (!asked && mounted.current) pruneLanded<{ local: LocalMessage; seen: Set<string> }>(`chat:${key}`, (o) => r.messages.some((m) => m.role === 'user' && sameLine(m, o.local) && !o.seen.has(m.id)))
      // A line the server already has (stored before its answer reached the phone) is shown once.
      const waiting: LocalMessage[] = []
      for (const o of outgoing.current.values()) {
        const copy = r.messages.find((m) => m.role === 'user' && sameLine(m, o.local) && !o.seen.has(m.id))
        if (!copy) waiting.push(o.local)
        else if (o.local.file) sentFiles.current.set(copy.id, o.local.file.uri)
      }
      // An unchanged poll hands back the same list (src/api.ts): set as it is, nothing redraws.
      setMessages(asked || !waiting.length ? r.messages : [...r.messages, ...waiting])
      if (savedList.current.key !== cacheKey || savedList.current.list !== r.messages) {
        writeCache(cacheKey, r.messages.slice(-200))
        savedList.current = { key: cacheKey, list: r.messages }
      }
      // An external bot's alerts read here count as read.
      const freshAlerts = r.messages.filter(m => m.alert && shownInTranscript(m) && !markedRead.current.has(m.id))
      const fresh = freshAlerts.map(m => m.id)
      const reading = !asked && isViewing({ type: 'chat', key }) && canReadConversation()
      // A count hidden when this chat was tapped open (src/navigation.ts), once these lines reach it.
      // Only the screen being read takes it over: a closing one's late poll leaves it for the new one.
      let shownUpTo = -Infinity
      for (const m of r.messages) {
        const ms = Date.parse(m.createdAt)
        if (ms > shownUpTo) shownUpTo = ms
      }
      const settleOpening = reading && screenFocused.current && mounted.current ? claimChatOpening(key, shownUpTo) : null
      if (fresh.length && reading) {
        for (const id of fresh) markedRead.current.add(id)
        // The Chats list drops this chat's count now, not on its next poll (src/alertReads.ts).
        // Up to the newest alert shown, not a later reply: alerts and replies are read separately on
        // the server, so a reply here does not prove every alert before it is here too.
        // Only the alerts this request marks: not a hidden one (a silent reply), nor one an earlier
        // request, perhaps still on its way, already covers.
        const read = noteAlertsRead(key, Math.max(...freshAlerts.map(m => Date.parse(m.createdAt)).filter(Number.isFinite)))
        const write = api.markAlertsRead(fresh, key.startsWith('inbox_bot:') ? key.slice('inbox_bot:'.length) : undefined).then(() => {
          read.confirmed()
          return true
        }, () => {
          for (const id of fresh) markedRead.current.delete(id)
          read.failed()
          return false
        })
        alertWrites.current.add(write)
        void write.then(() => alertWrites.current.delete(write))
      }
      if (settleOpening) {
        // Alerts shown here may still be on their way to the server from an earlier load: only
        // once every read now in flight has landed does the server's count have the last word.
        const writes = [...alertWrites.current]
        if (!writes.length) settleOpening(true)
        else void Promise.all(writes).then((oks) => settleOpening(oks.every(Boolean)))
      }
      setBusy(r.busy)
      if (r.botStatus !== undefined) setBotStatus(r.botStatus)
      if (r.commands) setCommands(r.commands)
      if (!asked) setCommandMenu(r.commandMenu)
      setLoaded(true)
      setError(null)
      // Failed sends, and sends the app was closed on last time (src/sendJournal.ts), against what the server has:
      // one that landed after all loses its Retry (it would send a second copy); one the server never got shows as not sent.
      if (!asked && mounted.current) {
        let back: FailedSend[] = []
        const scope = `${key} ${r.session?.id ?? ''}`
        let noted: string[] = []
        let settled = false
        if (journalChecked.current !== scope) {
          // Looked at, not taken: dropped below once what is made of them is saved.
          const took = journalPeek<FailedSend>(`chat:${key}`, (item) => !item.session || item.session === r.session?.id)
          settled = !took.waiting
          noted = took.left.map((e) => e.id)
          back = took.left.map((e) => recoverReceipt(e.item))
        }
        const mine = r.messages.filter((m) => m.role === 'user')
        // The server's word on sends with an id (src/sendJournal.ts); words on screen only for older ones.
        const queriedAt = Date.now()
        const askIds = idsToAsk([...failedNow.current, ...back], queriedAt)
        const statuses = askIds.length ? await api.sendStatuses({ chat: key }, askIds).catch(() => null) : {}
        // Left, moved to another session, or overtaken by a newer load while asking: the notes stay for next time.
        if (!mounted.current || asked !== viewSessionRef.current || shownSession.current !== asked || seq < freshFrom.current || sessionNow.current !== r.session?.id) return true
        const settle = (f: FailedSend[]) =>
          retryable(reconcileUnsent(back.length ? [...f, ...back.filter((item) => !f.some((x) => x.id === item.id))] : f, askIds, statuses, mine, (item, m) => sameLine(m, item) || sameLine(m, { ...item, content: item.content.trim() }), queriedAt))
        // Saved now, before the notes go (a state update may run later), so a crash in between loses nothing;
        // a save that did not happen keeps the notes.
        const saved = !back.length || writeCache(`failed:${key}`, settle(failedNow.current))
        setFailedLocal(settle)
        if (saved) journalDrop(`chat:${key}`, noted)
        if (settled && saved) journalChecked.current = scope
      }
      const last = r.messages[r.messages.length - 1]
      // Waiting ends once the newest line is a reply that has settled.
      if (last && last.role === 'assistant' && (last.status === 'complete' || last.status === 'error')) setAwaiting(false)
      if (!r.busy && !last?.status.match(/pending|streaming/)) setAwaiting(false)
    } catch (e) {
      // Another session was opened meanwhile: this failure is not that one's to show, nor the poller's to count.
      if (asked !== viewSessionRef.current) return undefined
      if (!(e instanceof ApiError && e.status === 401)) setError(errorMessage(e))
      // Told to the poller, which then asks less often until an answer comes (src/retry.ts).
      return false
    }
    return true
  }, [api, key, viewSession, cacheKey])

  // Switching sessions on this screen: show the other one's lines, not these.
  useEffect(() => {
    if (shownSession.current === viewSession) return
    shownSession.current = viewSession
    freshFrom.current = loadSeq.current + 1
    setMessages(readCache<ChatMessage[]>(cacheKey) ?? [])
    setSession(null)
    setLoaded(false)
    void load()
  }, [viewSession, cacheKey, load])
  // An earlier session is for reading: new messages go to the current one, so it has no composer.
  // Until the one asked for has loaded, it counts as earlier too, so nothing is sent to the wrong one.
  const earlier = viewSession ? !(session && session.id === viewSession && session.current) : !!session && !session.current
  const earlierReady = !!session && (!viewSession || session.id === viewSession)

  // The bot's sessions, for the header button.
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [botSessions, setBotSessions] = useState<SessionItem[] | null>(null)
  const openSessions = () => {
    setSessionsOpen(true)
    api
      .sessions()
      .then((r) => setBotSessions(r.sessions.filter((x) => x.key === key)))
      .catch(() => setBotSessions([]))
  }
  const showSession = (id: string | null) => router.setParams({ session: id ?? '' })
  const sessionAct = async (input: Parameters<typeof api.sessionAction>[0], done: string) => {
    try {
      await api.sessionAction(input)
      toast(done)
      return true
    } catch (e) {
      Alert.alert(t('sessions.didNotWork'), errorMessage(e))
      return false
    }
  }
  // One tap in the header. A second tap while the first is still being asked for does nothing.
  const startingNew = useRef(false)
  const newSession = async () => {
    if (startingNew.current) return
    if (coding) {
      if (codingNewChatDisabled({ coding, activeRun: inFlight, sending, queued: queue.length, failed: failedLocal.length, empty: messages.length === 0 })) return
      startingNew.current = true
      freshFrom.current = ++loadSeq.current
      try {
        await api.startCodingNewChat(key)
        freshFrom.current = loadSeq.current + 1
        for (const cache of codingNewChatCacheKeys(key, viewSession)) writeCache(cache, [])
        if (viewSession) showSession(null)
        setMessages([])
        setSession(null)
        setFailedLocal([])
        setQueue([])
        setLoaded(false)
        setError(null)
        setBusy(false)
        setAwaiting(false)
        setPending([])
        toast(t('sessions.newStarted'))
        if (!viewSession) void load()
      } catch (e) {
        freshFrom.current = loadSeq.current + 1
        void load()
        Alert.alert(t('sessions.didNotWork'), errorMessage(e))
      } finally {
        startingNew.current = false
      }
      return
    }
    startingNew.current = true
    try {
      if (!(await sessionAct({ action: 'new', key }, t('sessions.newStarted')))) return
      if (viewSession) {
        showSession(null)
        return
      }
      freshFrom.current = loadSeq.current + 1
      setMessages([])
      setSession(null)
      void load()
    } finally {
      startingNew.current = false
    }
  }
  const continueHere = async () => {
    if (!session) return
    if (await sessionAct({ action: 'resume', key, id: session.id }, t('chat.continuing'))) showSession(null)
  }
  const sessionOptions: SheetOption[] = [
    ...(botSessions ?? []).slice(0, 5).map((x) => ({
      label: [x.current ? t('chat.sessionCurrent', { title: x.title }) : x.title, x.running ? t('chat.typing') : null].filter(Boolean).join(' · '),
      icon: (session && x.id === session.id ? 'checkmark-circle' : 'chatbubble-outline') as SheetOption['icon'],
      onPress: () => showSession(x.current ? null : x.id),
    })),
    { label: botSessions && botSessions.length > 5 ? t('chat.allSessionsN', { count: botSessions.length }) : t('chat.allSessions'), icon: 'albums-outline', onPress: () => router.navigate('/sessions') },
  ]

  // In the background an idle chat waits for the app to come back; one with a reply or a send under way keeps going.
  useFocusPolling(load, () => (inFlight || sending || waking || power === 'starting' ? FAST_MS : SLOW_MS), () => !inFlight && !sending && !waking && power !== 'starting' && !queue.length)

  /** Wake a sleeping bot or turn a stopped one on; queued messages go once it is up. */
  const wake = async () => {
    if (wakingRef.current) return
    wakingRef.current = true
    setWaking(true)
    setWakeError(null)
    try {
      const r = await api.wakeChat(key)
      setBotStatus(r.status === 'running' ? 'running' : 'starting')
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) setWakeError(errorMessage(e))
    } finally {
      wakingRef.current = false
      setWaking(false)
    }
  }
  const shownId = session?.id
  useFocusEffect(useCallback(() => setViewing({ type: 'chat', key, session: shownId }), [key, shownId]))
  // Tells a tap that asked for this chat that it arrived (src/chatOpen.ts). Not an earlier
  // session: it never takes over the tap's count, so it is not the chat the tap asked for.
  useFocusEffect(useCallback(() => {
    if (!viewSession) noteChatShown(key)
  }, [key, viewSession]))
  // Read while open here and on leaving: the Chats list's "answer ready" tick is per phone. Not
  // past a reply still being written (it keeps the time it started), and not from an older session.
  const windowFocused = useConversationWindowFocus()
  const readUpTo = chatReadPoint(messages)
  // The latest value, also for the cleanup that runs when it changes (a read point never moves back).
  const readRef = useRef(readUpTo)
  readRef.current = readUpTo
  useFocusEffect(
    useCallback(() => {
      if (viewSession || !windowFocused) return
      const mark = () => {
        if (canReadConversation()) markChatSeen(key, readRef.current === null ? Date.now() : readRef.current)
      }
      mark()
      return mark
    }, [key, viewSession, readUpTo, windowFocused]),
  )

  // Held until it settles, even if the screen closes meanwhile (no update restart mid-send).
  const submit = (...args: Parameters<typeof submitNow>) => withUpdateHold(() => submitNow(...args))
  // A line typed while the bot is answering goes to it at once, as on Telegram: the
  // bot takes it into the reply it is writing, or answers it next. Files and
  // commands wait for the reply. Off for this chat once a server refuses it.
  const midTurnRefused = useRef(false)
  const sendsMidReply = (line: { file?: unknown; content: string }) =>
    key.startsWith('instance:') && !line.file && !line.content.trim().startsWith('/') && !midTurnRefused.current
  const submitNow = async (
    local: LocalMessage,
    call: () => Promise<{ replyMessageId: string | null; userMessageId?: string; codingAttachmentPath?: string; replayed?: true }>,
  ) => {
    setSending(true)
    // The account this send goes as (the call below takes the same sign-in, with nothing awaited between).
    const asOf = api.session()
    const seen = new Set(messages.map((m) => m.id))
    // Whether the failed send is saved: until it is, its journal note is all that keeps it.
    let kept = true
    const fail = (msg: string, flags: Pick<FailedSend, 'doubt' | 'incompleteBatch'> = {}) => {
      // Checked here as well as on entry to the catch: the receipt lookup below awaits.
      if (!asOf.current()) return
      const failed: FailedSend = { ...local, status: 'error', seen: [...seen], recheckComplete: !flags.doubt, ...flags }
      // The chat was closed while this was on its way: give the retry to the chat if it
      // is open again, else keep it in the saved copy.
      if (!mounted.current) {
        // Handed to a reopened screen, it is saved there on its next render: the note stays until then
        // (recovery there merges it by id, so it shows once).
        if (deliverLateSend(key, { kind: 'failed', item: failed })) kept = false
        else kept = writeCache(`failed:${key}`, [...(readCache<FailedSend[]>(`failed:${key}`) ?? []).filter((x) => x.id !== failed.id), failed])
        return
      }
      // Saved now, not on the next render: the note of this send ends right after.
      kept = writeCache(`failed:${key}`, [...failedNow.current.filter((x) => x.id !== failed.id), failed])
      setMessages((m) => m.filter((x) => x.id !== local.id))
      setFailedLocal((f) => [...f, failed])
      setError(msg)
    }
    setMessages((m) => [...m, local])
    addInFlight(`chat:${key}`, local.id, { local, seen })
    // Noted on the phone until it ends, so the app being closed on it does not lose it (src/sendJournal.ts).
    // Not a file in the Mac app: its address dies with the window, so there would be nothing to retry.
    // Nor a coding workspace upload: its server copy is told apart by a path only the upload's answer gives.
    // Before this chat's lines are known it is still noted: the server is asked by its send id, so an
    // older line with the same words cannot pass for it.
    if ((loaded || local.sendId) && !local.codingFile && (!local.file || Platform.OS !== 'web')) journalStart<FailedSend>(`chat:${key}`, local.id, { ...local, status: 'error', seen: [...seen] })
    // Taken by the server: it stays listed (as landed) until a load shows its copy, so a chat
    // opened again meanwhile keeps showing it rather than dropping it until the next poll.
    let took = false
    try {
      const r = await call()
      if (r.codingAttachmentPath) local.codingAttachmentPath = r.codingAttachmentPath
      took = true
      if (r.replayed) {
        removeInFlight(`chat:${key}`, local.id)
        setMessages((m) => m.filter((x) => x.id !== local.id))
      } else {
        markLanded(`chat:${key}`, local.id)
      }
      if (local.file && r.userMessageId) sentFiles.current.set(r.userMessageId, local.file.uri)
      freshFrom.current = loadSeq.current + 1
      setAwaiting(!r.replayed && r.replyMessageId !== null)
      setError(null)
      await load()
    } catch (e) {
      // Another account signed in meanwhile: the send belongs to the one that left, so nothing of it
      // is kept for a retry (sign-out already cleared that account's saved copies).
      if (!asOf.current()) return
      // Refused before it was stored: if the chat was closed meanwhile, put it back in the saved queue.
      if (!mounted.current && e instanceof ApiError && e.status === 409 && REQUEUE.has(e.code)) {
        const again: LocalMessage = { ...local, status: 'pending' }
        // Saved here first, whether or not the chat is open again: the note is let go below.
        const saved = writeCache(`queue:${key}`, [again, ...(readCache<LocalMessage[]>(`queue:${key}`) ?? []).filter((x) => !sameSend(x, again))])
        deliverLateSend(key, { kind: 'queued', item: again })
        if (!saved) kept = false
        return
      }
      // Still answering (here or from another device): wait for that reply, then send.
      if (e instanceof ApiError && e.status === 409 && e.code === 'turn_in_progress') {
        midTurnRefused.current = true
        setMessages((m) => m.filter((x) => x.id !== local.id))
        if (!requeueNow({ ...local, status: 'pending' })) kept = false
        setAwaiting(true)
        return
      }
      // The bot is not on: keep the message and send it once it is (waking it if asleep).
      if (e instanceof ApiError && e.status === 409 && (e.code === 'bot_asleep' || e.code === 'bot_stopped' || e.code === 'bot_starting')) {
        setMessages((m) => m.filter((x) => x.id !== local.id))
        if (!requeueNow({ ...local, status: 'pending' })) kept = false
        setBotStatus(e.code === 'bot_asleep' ? 'sleeping' : e.code === 'bot_starting' ? 'starting' : 'stopped')
        if (e.code === 'bot_asleep') void wake()
        return
      }
      if (e instanceof ApiError && e.status === 0) {
        // Only the receipt can distinguish this attempt from an identical message.
        const byId = local.sendId
          ? await api.sendStatuses({ chat: key }, [local.sendId]).catch(() => null)
          : null
        const receipt = local.sendId ? byId?.[local.sendId] : undefined
        if (receipt === 'sent') {
          took = true
          markLanded(`chat:${key}`, local.id)
          setMessages((m) => m.filter((x) => x.id !== local.id))
          setAwaiting(true)
          await load()
          return
        }
        fail(byId === null ? t('chat.noConnectionSend') : errorMessage(e), { doubt: !!local.sendId })
        return
      }
      fail(errorMessage(e), {
        doubt: !!local.sendId && sendOutcomeUncertain(e),
        incompleteBatch: e instanceof ApiError && e.code === 'incomplete_file_batch',
      })
    } finally {
      if (!took) removeInFlight(`chat:${key}`, local.id)
      if (kept) journalEnd(`chat:${key}`, local.id)
      // Not saved: the note stays for the next start, and this screen may look at it again.
      else journalLetGo(local.id)
      setSending(false)
    }
  }

  // Where a line typed now goes: the session on screen (only the current one has a composer).
  const sendTo = !earlier ? shownId : undefined
  const localLine = (content: string, extra: Partial<LocalMessage> = {}): LocalMessage => ({
    session: sendTo,
    // Its id for the server from the moment it exists, queued or not.
    sendId: newSendId(),
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role: 'user',
    content,
    status: 'pending',
    attachmentUrl: null,
    attachmentName: null,
    createdAt: new Date().toISOString(),
    ...extra,
  })

  // `sendId`: a retry or a queued line going out again keeps the id it had, so the server sends it once.
  const sendText = async (t: string, to = sendTo, sendId: string = newSendId()) => {
    if (!t || sending) return
    const local = localLine(t, { session: to, sendId })
    await submit(local, () => api.sendChat(key, t, to, sendId))
  }

  const sendFile = async (file: PickedFile, caption: string, batch?: { id: string; hold: boolean; index?: number }, to = sendTo, sendId: string = newSendId()) => {
    if (sending) return
    const label = file.name.slice(0, 255)
    // The batch rides on the line, so a requeue or a retry keeps it.
    const content = coding ? codingAttachmentText(caption, label) : caption || label
    const local = localLine(content, { attachmentName: label, file, codingFile: coding, caption, session: to, sendId, ...(batch ? { batch: batch.id, hold: batch.hold, batchIndex: batch.index } : {}) })
    await submit(local, () => api.sendChatFile(key, file, caption, batch, to, sendId))
  }

  // Picking only attaches: the file waits above the composer, so a caption can be
  // written first and the choice checked before anything is sent.
  const canAttach = chattable && (coding || takesFiles(key))
  const maxFiles = coding ? 1 : MAX_FILES_PER_MESSAGE
  // A coding chat's file goes to its own route, which takes 10 MB; a bot chat takes 100.
  const maxBytes = coding ? CODING_FILE_BYTES : MAX_FILE_BYTES
  const stageFiles = (files: PickedFile[]) => {
    if (coding && pending.length + files.length > 1) {
      toast(t('chat.maxFiles', { n: 1 }))
      return
    }
    setPending((cur) => addFiles(cur, files).slice(0, maxFiles))
  }
  const pickAttachment = async (kind: 'photo' | 'camera' | 'file') => {
    const room = maxFiles - pending.length
    if (room <= 0) {
      toast(t('chat.maxFiles', { n: maxFiles }))
      return
    }
    const r = await pickFiles(kind, room, maxBytes)
    if (!r.ok) {
      // The camera came back with nothing (closed, or it failed on its own): say so, not silence.
      if (r.reason === 'cancelled' && kind === 'camera') toast(t('chat.noPhoto'))
      else {
        const msg = pickFailureText(kind, r.reason)
        if (msg) setError(msg)
      }
      return
    }
    if (r.tooLarge.length) Alert.alert(t('chat.fileTooLarge'), r.tooLarge.map((f) => tooLargeMessage(f, maxBytes)).join('\n'))
    if (r.files.length) stageFiles(r.files)
  }
  const removePending = (i: number) => setPending((cur) => cur.filter((_, j) => j !== i))

  // Files sent together: each shows as its own message, and the bot gets them in one
  // turn with the text (sent with the last).
  const batchLines = (files: PickedFile[], text: string) => {
    const batch = files.length > 1 ? `s${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` : undefined
    return files.map((file, i) => {
      const label = file.name.slice(0, 255)
      const last = i === files.length - 1
      const caption = last ? text : ''
      return localLine(caption || label, { attachmentName: label, file, caption, ...(batch ? { batch, hold: !last, batchIndex: i } : {}) })
    })
  }

  const clip = useClipboardImage(canAttach && pending.length < maxFiles)
  const takePasted = (r: PasteResult) => {
    if (r.ok) stageFiles([r.file])
    else if (r.reason === 'too_large') Alert.alert(t('chat.imageTooLarge'), t('chat.imageTooLargeBody'))
    else setError(t('chat.pasteFailed'))
  }
  const pasteImage = async () => takePasted(await pasteImageFile())

  // A picture pasted with the phone's own Paste goes in as the attachment, like a picked photo.
  usePastedPicture((r) => {
    if (canAttach && !sending) takePasted(r)
  })
  // The Mac app: Cmd+V of a picture, or files dragged onto the window.
  useWebFileIntake((files) => {
    if (!canAttach || sending) return
    // Alert shows nothing in the Mac app, so a file over the limit is named in the error bar.
    const big = files.filter((f) => (f.size ?? 0) > maxBytes)
    if (big.length) setError(big.map((f) => tooLargeMessage(f, maxBytes)).join('\n'))
    const ok = files.filter((f) => !big.includes(f))
    if (ok.length) stageFiles(ok)
  })
  const [attachOpen, setAttachOpen] = useState(false)
  const attach = async () => {
    if (sending) return
    await clip.recheck()
    setAttachOpen(true)
  }

  // Unsent work here keeps an update restart from discarding it.
  const unsaved = text.trim().length > 0 || pending.length > 0 || sending
  useEffect(() => {
    setUpdateHold(`chat:${key}`, unsaved)
    return () => setUpdateHold(`chat:${key}`, false)
  }, [key, unsaved])

  const [stopping, setStopping] = useState(false)
  const stop = async () => {
    if (stopping) return
    setStopping(true)
    try {
      // Only the session on screen: the bot's other sessions keep answering.
      const r = await api.stopChat(key, shownId)
      if (!r.stopped) toast(t('chat.nothingToStop'))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setStopping(false)
      void load()
    }
  }

  // Replying to a message, as in Telegram: its quote goes in front of what is typed next.
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null)
  const replyFor = (m: ChatMessage) => {
    setReplyTo(directQuoteTarget(m, name))
  }

  /** `command`: a slash command picked from the menu, sent as it is. */
  const send = (command?: string) => {
    const typed = command ?? text.trim()
    const files = command ? [] : pending
    const file = files.length === 1 ? files[0] : null
    // A command must stay first on the line, so it never carries a quote.
    const t = replyTo && !command && (typed || files.length) && !typed.startsWith('/') ? withReply(replyTo, typed) : typed
    // While a reply is being written, /stop means the Stop button, not a message in the queue.
    if (t.toLowerCase() === '/stop' && !file && inFlight && commands) {
      setText('')
      void stop()
      return
    }
    if (!t && !files.length) return
    if (coding && file && t.trim().length > MAX_SEND_TEXT) {
      setError(friendlyMessage(400, 'message_too_long'))
      return
    }
    setText('')
    if (!command) setPending([])
    if (t !== typed) setReplyTo(null)
    // Several files go through the queue as one batch, in order, waking the bot if it sleeps.
    if (files.length > 1) {
      if (power === 'asleep') void wake()
      setQueue((q) => [...q, ...batchLines(files, t)])
      return
    }
    // While the bot is not on (or still answering, for a file or a command), the message waits its turn instead of failing.
    if ((inFlight && !sendsMidReply({ file, content: t })) || sending || queue.length > 0 || !botReady) {
      if (power === 'asleep') void wake()
      if (file) {
        const label = file.name.slice(0, 255)
        setQueue((q) => [...q, localLine(t || label, { attachmentName: label, file, caption: t })])
      } else setQueue((q) => [...q, localLine(t)])
      return
    }
    // Whatever is typed goes with the file as its caption.
    if (file) void sendFile(file, t)
    else void sendText(t)
  }

  // Sent here from the share screen: each file shows as its own message, and the bot gets
  // them in one turn with the text (sent with the last file). The queue sends them in
  // order, after waking the bot if it sleeps.
  const [shared, setShared] = useState(false)
  useEffect(() => {
    const d = takeDelivery(`chat:${key}`)
    if (!d) return
    const lines = d.files.length ? batchLines(d.files, d.text) : [localLine(d.text)]
    setQueue((q) => [...q, ...lines])
    setShared(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(() => {
    if (!shared || power === null) return
    setShared(false)
    if (power === 'asleep') void wake()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared, power])

  const batchInterrupted = (m: FailedSend) => m.incompleteBatch ||
    (m.batchIndex !== undefined && m.hold && !queue.some((item) => item.batch === m.batch && !item.hold))

  const retry = (m: FailedSend) => {
    if (sending || batchInterrupted(m) || waitForReceipt(m)) return
    setFailedLocal((f) => f.filter((x) => x.id !== m.id))
    // Too old for the server to still know it: offered no more (it may be a second copy).
    if (tooOldToRetry(m.sendId)) return
    // Preserve the position of a file in a batch. Older saved sends keep their existing behavior.
    const batch = m.batch ? {
      id: m.batch,
      hold: !!m.hold && (m.batchIndex !== undefined || queue.some((q) => q.batch === m.batch)),
      index: m.batchIndex,
    } : undefined
    if (m.file) void sendFile(m.file, m.caption ?? '', batch, m.session ?? sendTo, m.sendId)
    else void sendText(m.content, m.session ?? sendTo, m.sendId)
  }

  // Failed sends merge in by time, so an old failure does not sit below newer replies.
  // Queued lines stay last, in the order typed, until the bot is free.
  // Unsent and queued lines belong to the current session: an earlier one shows only its own.
  const reversed = useMemo(
    () =>
      earlier
        ? messages.filter(shownInTranscript).reverse()
        : [...[...messages.filter(shownInTranscript), ...failedLocal].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), ...queue].reverse(),
    [messages, failedLocal, queue, earlier],
  )

  // Opened from Files ("Show in chat"): scroll to the message the file is in, and tint it
  // for a moment. Once, after the server's lines arrive (the phone's copy may be older).
  const replyLinks = useMemo(() => directReplyLinks(messages, name), [messages, name])
  const replyViewport = useVisibleReplies()
  function jumpToReply(id: string) {
    const index = reversed.findIndex(m => m.id === id)
    if (index < 0) return
    setHighlight(id)
    if (Platform.OS === 'web') {
      const node = document.getElementById(`chat-message-${key}-${id}`)
      if (node) {
        node.focus({ preventScroll: true })
        const heading = node.querySelector('[role="heading"],h1,h2,h3') ?? node
        heading.scrollIntoView({ block: 'center', inline: 'nearest' })
        return
      }
    }
    focusRetries.current = 0
    listRef.current?.scrollToIndex({ index, viewPosition: .5, animated: false })
  }
  const focusId = params.focus || undefined
  const listRef = useRef<FlatList<(typeof reversed)[number]>>(null)
  const focusDone = useRef(false)
  const focusRetries = useRef(0)
  const [highlight, setHighlight] = useState<string | null>(null)
  useEffect(() => {
    if (!highlight) return
    const timer = setTimeout(() => setHighlight(null), 3000)
    return () => clearTimeout(timer)
  }, [highlight])
  useEffect(() => {
    if (!focusId || focusDone.current || !loaded) return
    focusDone.current = true
    const index = reversed.findIndex((m) => m.id === focusId)
    if (index < 0) {
      toast(t('chatFiles.notInChat'))
      return
    }
    setHighlight(focusId)
    // Not cleared on a refresh: a poll landing in between must not cancel the scroll.
    setTimeout(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }), 350)
  }, [focusId, loaded, reversed])
  // The chat's pictures swipe through in reading order: message ids oldest first.
  const galleryIds = useMemo(() => reversed.map((m) => m.id).reverse(), [reversed])

  // Send the next queued line once the bot is free (a plain line goes while it answers).
  useEffect(() => {
    if (sending || queue.length === 0 || !botReady || earlier || (inFlight && !sendsMidReply(queue[0]))) return
    const [next, ...rest] = queue
    // Keep later files queued while their predecessor can still be retried.
    const index = next.batchIndex
    // A predecessor can still be journaled on reopen, before the receipt lookup
    // restores it to the failed list or confirms the held file reached the server.
    if (index !== undefined && index > 0 && journalChecked.current !== `${key} ${session?.id ?? ''}`) return
    if (index !== undefined && failedLocal.some((item) =>
      item.batch === next.batch && item.batchIndex !== undefined && item.batchIndex < index && !batchInterrupted(item))) return
    setQueue(rest)
    if (tooOldToRetry(next.sendId)) return
    if (next.file) void sendFile(next.file, next.caption ?? '', next.batch ? { id: next.batch, hold: !!next.hold, index: next.batchIndex } : undefined, next.session ?? sendTo, next.sendId)
    else void sendText(next.content, next.session ?? sendTo, next.sendId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inFlight, sending, queue, failedLocal, botReady, earlier, key, session?.id])
  // One typing indicator: a reply already on screen (pending or streaming) draws its own dots.
  const showTyping = !earlier && inFlight && !messages.some((m) => m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming'))

  // How long the current wait has run, so a slow bot reads as working, not stuck.
  const waitStart = useRef<number | null>(null)
  if (inFlight && waitStart.current === null) waitStart.current = Date.now()
  const queuedLabel = botReady
    ? t('chat.queuedAfterReply')
    : power === 'off'
      ? t('chat.queuedOn', { name })
      : t('chat.queuedReady', { name })
  if (!inFlight) waitStart.current = null
  const now = useNow(inFlight ? 2_000 : 60_000)
  const me = useLoad(() => api.me())
  const voiceOn = !!me.data?.chatVoice && key.startsWith('instance:')
  const voice = useVoiceInput(
    useCallback(async (uri: string) => (await api.transcribe(key, uri)).text, [api, key]),
    useCallback((said: string) => setText((t) => (t.trim() ? `${t.trimEnd()} ${said.trim()}` : said.trim())), [setText]),
  )
  // For a coding workspace a reply being written must finish first; the server refuses a
  // new harness session mid-run. Elsewhere that session keeps answering on its own.
  const newSessionOff = coding
    ? codingNewChatDisabled({ coding, activeRun: inFlight, sending, queued: queue.length, failed: failedLocal.length, empty: messages.length === 0, starting: startingNew.current })
    : sending || queue.length > 0 || (!earlier && messages.length === 0)
  const slow = waitStart.current !== null && now.getTime() - waitStart.current > SLOW_REPLY_MS
  const desktopSplit = useDesktopSplit()
  const searchSession = viewSession ?? session?.id
  const searchScope = JSON.stringify([key, searchSession])
  const [openSearchScope, setOpenSearchScope] = useState<string | null>(null)
  const searchOpen = openSearchScope === searchScope
  const exportLines = useMemo(() => (shownSession.current !== viewSession || (earlier && !earlierReady) ? [] : messages)
    .filter((m) => canExportMessage(m) && (m.role === 'user' || !isSilentReply(m.content) || m.attachmentName) && (m.content.trim() || m.attachmentName))
    .map(({ role, content, attachmentName, createdAt }) => ({
      speaker: role === 'user' ? t('chat.you') : name,
      bot: role === 'assistant',
      content: role === 'assistant' && isSilentReply(content) ? '' : content,
      attachmentName,
      createdAt,
    })), [viewSession, earlier, earlierReady, messages, name])

  // The message list, built once per change in what it shows. Typing in the composer redraws
  // this screen on every letter; with the list rebuilt each time, a long chat on a slow phone or
  // an old Mac took over half a second per letter (measured: 300 messages, CPU slowed 4x).
  // The handlers are read through `live` when pressed, so they always act on the screen as it is now.
  const live = useRef({ retry, jumpToReply, replyFor })
  live.current = { retry, jumpToReply, replyFor }
  // Sends on their way are kept outside React state: this changes whenever one starts, lands or ends.
  const flightMark = [...outgoing.current].map(([id, o]) => (o.landed ? `${id}+` : id)).join(' ')
  const clock24 = use24HourClock()
  const schedules = useChatTasks(key, session?.id)
  const messageList = useMemo(
    () => (
    <FlatList
      ref={listRef}
      viewabilityConfig={replyViewport.config}
      onViewableItemsChanged={replyViewport.changed}
      inverted
      onScrollToIndexFailed={(info) => {
        // Rows further up are not measured yet: jump near it, then try again (a few times).
        if (focusRetries.current >= 3) return
        focusRetries.current += 1
        listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false })
        setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: true }), 250)
      }}
      keyboardShouldPersistTaps="handled"
      data={reversed}
      keyExtractor={(m) => m.id}
      contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 14 }}
      ListHeaderComponent={<>{!earlier && schedules.card}{showTyping ? <View style={{ marginTop: 6 }}><Bubble mine={false} text="" typing /></View> : null}</>}
      renderItem={({ item, index }) => {
        const latest = replyLinks.latestFor.get(item.id)
        const excerpt = latest && showReplyExcerpt(item.content, replyViewport.visible.has(latest.id))
        const source = replyLinks.sourceOf.get(item.id)
        const reply = latest && <ReplyContext author={latest.role === 'user' ? t('chat.you') : name}
          time={(dayKey(latest.createdAt) !== dayKey(item.createdAt) ? dayLabel(latest.createdAt, now) + ' · ' : '') + clockTime(latest.createdAt)}
          content={excerpt ? latest.content : undefined} onOpen={() => live.current.jumpToReply(latest.id)} />
        // Inverted list: the next index is the older message.
        const older = reversed[index + 1]
        const newDay = !older || dayKey(older.createdAt) !== dayKey(item.createdAt)
        const edges = groupEdges(older, item, reversed[index - 1], (m) => m.role === 'user')
        const failure = 'seen' in item ? (item as FailedSend) : undefined
        const failureNotice = failure && batchInterrupted(failure)
          ? t('error.incompleteFileBatch')
          : failure && waitForReceipt(failure)
            ? t('error.sendInDoubt')
            : undefined
        return (
          <View style={{ marginTop: edges.first ? 6 : 2 }}>
            {newDay ? <DaySeparator label={dayLabel(item.createdAt, now)} /> : null}
            <View style={newDay ? { marginTop: 6 } : null}>
              {latest && excerpt ? reply : null}
              <Bubble
                focusId={`chat-message-${key}-${item.id}`} highlighted={highlight === item.id}
                quoteTitle={replyLinks.quoteTitle.get(item.id)} onOpenQuote={source ? () => live.current.jumpToReply(source) : undefined}
                galleryId={item.id}
                mine={item.role === 'user'}
                botReply={item.role === 'assistant' && !item.alert}
                text={item.content}
                attachmentUrl={item.attachmentUrl}
                attachmentName={item.attachmentName}
                failed={item.status === 'error'}
                typing={item.role === 'assistant' && (item.status === 'pending' || item.status === 'streaming')}
                time={clockTime(item.role === 'assistant' && item.completedAt ? item.completedAt : item.createdAt)}
                onRetry={failure && !failureNotice ? () => live.current.retry(failure) : undefined}
                failureNotice={failureNotice}
                localUri={item.file?.uri ?? sentFiles.current.get(item.id) ?? null}
                chatKey={key.startsWith('instance:') ? key : undefined}
                miniAppChat={key.startsWith('instance:') || key.startsWith('inbox_bot:') ? key : undefined}
                queued={queue.some((q) => q.id === item.id) ? queuedLabel : null}
                onCancel={() => setQueue((q) => q.filter((x) => x.id !== item.id))}
                alert={item.alert}
                repeatedAlertTitle={!newDay && !!item.alert && older?.alert?.title === item.alert.title}
                onAction={item.alert ? (actionId) => api.alertAction(item.id, actionId) : undefined}
                steps={item.steps}
                sending={outgoing.current.has(item.id) && !outgoing.current.get(item.id)?.landed}
                onReply={chattable && !earlier && !item.id.startsWith('local-') && item.status !== 'pending' && item.status !== 'streaming' ? () => live.current.replyFor(item) : undefined}
                saveFrom={name}
                groupFirst={edges.first}
                groupLast={edges.last}
              />
              {latest && !excerpt ? reply : null}
            </View>
          </View>
        )
      }}
    />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schedules.card, reversed, replyLinks, replyViewport.visible, replyViewport.config, replyViewport.changed, now, highlight, queue, queuedLabel, showTyping, key, name, chattable, earlier, api, flightMark, clock24],
  )
  return (
    <DesktopChatShell kind="chats" activeId={key}>
    <SafeAreaView style={{ flex: 1, backgroundColor: p.chatBg, overflow: 'hidden' }} edges={['top', 'bottom']}>
      <ChatHeader
        hideBack={desktopSplit}
        avatar={<BotAvatar logo={bot?.logo} icon={bot?.icon} seed={key} name={name} framework={avatarFramework} accent={params.color || bot?.color} size={34} />}
        title={name}
        onPressTitle={() => router.push({ pathname: '/bot/[key]', params: { key } })}
        titleHint={t('chats.botSettings')}
        subtitle={
          earlier
            ? earlierReady && session ? t('chat.earlierSession', { title: session.title }) : t('chat.openingSession')
            : inFlight
              ? (currentStep(messages) ?? (slow ? t('chat.stillWorking') : t('chat.typing')))
              : sending
                ? sendingWord([...outgoing.current.values()].filter((o) => !o.landed).map((o) => o.local.file?.name ?? null))
                : [statusWord(liveStatus), session?.title, chattable ? null : t('chats.alertsOnly')].filter(Boolean).join(' · ')
        }
        beforeInfo={
          <Pressable onPress={() => setOpenSearchScope(searchOpen ? null : searchScope)}
            accessibilityRole="button" accessibilityLabel={t('chat.searchHistory')}
            accessibilityState={{ expanded: searchOpen }} style={styles.sessionsButton}>
            <Ionicons name="search-outline" size={23} color={p.primary} />
          </Pressable>
        }
        right={
          <View style={styles.headerButtons}>
            {!earlier && schedules.button}
            {(coding || session || type === 'hermes' || type === 'openclaw') && <>
              {/* Not while a message of yours is on its way or waiting to go. */}
              <Pressable
                onPress={() => void newSession()}
                disabled={newSessionOff}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('sessions.new')}
                accessibilityState={{ disabled: newSessionOff }}
                style={[styles.sessionsButton, newSessionOff && { opacity: 0.45 }]}
              >
                <Ionicons name="create-outline" size={23} color={p.primary} />
              </Pressable>
              {coding ? null : (
                <Pressable onPress={openSessions} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('chat.sessionsTitle')} style={styles.sessionsButton}>
                  <Ionicons name="albums-outline" size={23} color={p.primary} />
                </Pressable>
              )}
            </>}
            <ConversationActions key={searchScope} title={session?.title ? `${name} · ${session.title}` : name} lines={exportLines} />
          </View>
        }
      />
      <KeyboardAvoidingView style={{ flex: 1, overflow: 'hidden' }} behavior="padding">
        {error ? <Banner text={error} /> : null}
        {power && power !== 'on' ? (
          <View style={[styles.power, { backgroundColor: p.chip, borderColor: p.border }]}>
            {/* One box: a failed wake says why in place of the status, not in a second banner. */}
            <Text style={{ color: wakeError && !waking ? p.danger : p.text, flex: 1, fontSize: 14 }}>
              {power === 'starting' || waking
                ? t('chat.starting', { name })
                : wakeError
                  ? wakeError
                  : power === 'asleep'
                    ? t('chat.asleep', { name })
                    : power === 'trouble'
                      ? t('chat.trouble', { name })
                      : t('chat.off', { name })}
            </Text>
            {power === 'starting' || waking ? (
              <ActivityIndicator color={p.secondary} />
            ) : (
              <SmallButton
                primary={power !== 'trouble' || !!wakeError}
                label={wakeError ? t('common.tryAgain') : power === 'asleep' ? t('chat.wake') : power === 'trouble' ? t('chat.restart') : t('chat.turnOn')}
                onPress={() => void wake()}
              />
            )}
          </View>
        ) : wakeError ? (
          <Banner text={wakeError} />
        ) : null}
        {/* Not ListEmptyComponent: Android draws it inside the inverted list upside down. */}
        {!loaded && reversed.length === 0 && !error ? (
          // Nothing saved on this device yet and the server has not answered: say it is loading, not an empty chat.
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <ActivityIndicator color={p.secondary} accessibilityLabel={t('common.loading')} />
          </View>
        ) : null}
        {loaded && reversed.length === 0 && !showTyping ? (
          <ChatIntro
            avatar={<BotAvatar logo={bot?.logo} icon={bot?.icon} seed={key} name={name} framework={avatarFramework} accent={params.color || bot?.color} size={72} />}
            title={name}
            subtitle={kind ? t('chat.kindBot', { kind }) : null}
            hint={!chattable ? t('chat.hintAlerts', { name }) : coding ? t('chat.hintCoding') : t('chat.hintChat')}
          >
            {chattable ? (
              <View style={{ alignSelf: 'stretch', marginTop: 12 }}>
                {starters(coding).map((s) => (
                  <StarterChip key={s} label={s} onPress={() => setText(s)} />
                ))}
              </View>
            ) : null}
          </ChatIntro>
        ) : (
        <GalleryProvider order={galleryIds}>
        <ChatWallpaper alertFeed={!chattable && key.startsWith('inbox_bot:')}>
        <WheelFlip style={{ flex: 1, overflow: 'hidden' }}>
          {messageList}
        </WheelFlip>
        <SelectionLayer />
        </ChatWallpaper>
        </GalleryProvider>
        )}
        {earlier ? (
          <View style={[styles.earlier, { backgroundColor: p.card, borderTopColor: p.border }]}>
            <Text style={{ color: p.secondary, fontSize: 14, lineHeight: 19, flex: 1 }}>
              {earlierReady
                ? t('chat.earlierBody', { name })
                : error
                  ? t('chat.sessionNoOpen')
                  : t('chat.openingSession')}
            </Text>
            {earlierReady ? <SmallButton label={t('chat.continueHere')} primary onPress={() => void continueHere()} style={{ marginTop: 0, marginRight: 0 }} /> : null}
          </View>
        ) : chattable ? (
        <Composer
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          value={text}
          onChange={setText}
          onSend={() => send()}
          onAttach={canAttach ? attach : undefined}
          sending={sending}
          placeholder={pending.length ? t('chat.captionPlaceholder') : t('chat.messagePlaceholder')}
          attachments={pending.map((f) => ({ uri: f.uri, name: f.name, isImage: isImageName(f.name) || f.type.startsWith('image/') }))}
          onRemoveAttachment={removePending}
          voice={voiceOn ? voice : undefined}
          commands={commands ?? commandMenu}
          onCommand={send}
          running={inFlight && !!commands}
          onStop={commands ? () => void stop() : undefined}
          canQueue
        />
        ) : null /* An alerts-only bot: the header says so, and nothing is typed here. */}
        {searchOpen && (
          <ChatSearch key={searchScope} chatKey={key} session={searchSession} name={name}
            onClose={() => setOpenSearchScope(null)}
            showInChat={(id) => {
              if (!reversed.some(m => m.id === id)) return false
              setOpenSearchScope(null)
              jumpToReply(id)
              return true
            }} />
        )}
        <ActionSheet
          visible={sessionsOpen}
          title={t('chat.sessionsWith', { name })}
          subtitle={botSessions === null ? t('common.loading') : session ? t(session.current ? 'chat.showing' : 'chat.showingEarlier', { title: session.title }) : undefined}
          options={sessionOptions}
          onClose={() => setSessionsOpen(false)}
        />
        <AttachSheet
          visible={attachOpen}
          title={t('chat.sendTo', { name })}
          subtitle={t('chat.attachSub', { limit: limitMb(maxBytes) })}
          onPick={(k) => void pickAttachment(k)}
          onPaste={
            clip.available
              ? () => {
                  setAttachOpen(false)
                  void pasteImage()
                }
              : undefined
          }
          onClose={() => setAttachOpen(false)}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
    </DesktopChatShell>
  )
}

/** First messages offered in an empty chat; tapping one fills the field. */
const starters = (coding: boolean) =>
  coding ? [t('chat.codingStarter1'), t('chat.codingStarter2'), t('chat.codingStarter3')] : [t('chat.starter1'), t('chat.starter2'), t('chat.starter3')]

const styles = StyleSheet.create({
  headerButtons: { flexDirection: 'row', alignItems: 'center' },
  sessionsButton: { minWidth: 37, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  earlier: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth },
  power: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 12,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
})
