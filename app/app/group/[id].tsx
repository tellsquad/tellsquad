import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { Alert } from '../../src/notice'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useApi } from '../../src/auth'
import { ConversationActions } from '../../src/ConversationActions'
import { groupConversationLines } from '../../src/conversationText'
import { ApiError, newSendId, sendOutcomeUncertain } from '../../src/api'
import { DesktopChatShell, useDesktopSplit } from '../../src/DesktopShell'
import { errorMessage, useFocusPolling, useNow } from '../../src/hooks'
import { readCache, writeCache } from '../../src/cache'
import { ChatSearch } from '../../src/ChatSearch'
import { TextPrompt } from '../../src/TextPrompt'
import { MemberMenu } from '../../src/MemberMenu'
import { takeDelivery } from '../../src/share'
import { setViewing, useConversationWindowFocus } from '../../src/viewing'
import { AttachSheet, Bubble, ChatHeader, ChatIntro, ChatWallpaper, Composer, DaySeparator, MentionBar, SelectionLayer, StarterChip, WorkSteps, groupEdges } from '../../src/chatUi'
import { ReplyContext, showReplyExcerpt, useVisibleReplies } from '../../src/ReplyContext'
import { groupQuoteTarget, groupReplyLinks, isMine } from '../../src/chatGroups'
import { stepWords } from '../../src/steps'
import { clockTime, dayKey, dayLabel, sendingWord } from '../../src/format'
import { markGroupSeen, recordGroupRead, retryGroupRead } from '../../src/groupSeen'
import { usePalette, useTextColor } from '../../src/theme'
import { use24HourClock } from '../../src/preferences'
import { useDraft } from '../../src/drafts'
import { beginReceipt, idsToAsk, journalDrop, journalEnd, journalLetGo, journalPeek, journalStart, reconcileUnsent, recoverQueue, recoverReceipt, restoreFailure, retryable, tooOldToRetry, waitForReceipt, withSendIds, type Checkable, type ReceiptCheck, type SendStatuses } from '../../src/sendJournal'
import { Avatar, BotAvatar, Banner, GroupAvatar, SmallButton } from '../../src/ui'
import { ActionSheet, type SheetOption } from '../../src/ActionSheet'
import { handleLine, PersonAvatar } from '../../src/friendsUi'
import { Ionicons } from '@expo/vector-icons'
import { WheelFlip } from '../../modules/wheel-flip'
import type { FriendsList, GroupCheck, GroupMember, GroupMessage, GroupTranscript, PickedFile } from '../../src/types'
import { CheckCard } from '../../src/CheckCard'
import { TaskShareButton } from '../../src/TaskShareButton'
import { conversationRange, setGroupSendsBusy } from '../../src/groupConversations'
import { dueText, isLate, pinnedTasks } from '../../src/tasks'
import { toast } from '../../src/toast'
import { addFiles, batchFiles, fitTotal, isImageName, limitMb, MAX_FILE_BYTES, MAX_FILES_PER_MESSAGE, pickFailureText, pickFiles, tooLargeMessage } from '../../src/pickFile'
import { pasteImageFile, usePastedPicture, useClipboardImage, type PasteResult } from '../../src/pasteImage'
import { useWebFileIntake } from '../../src/webFileIntake'
import { setUpdateHold, withUpdateHold } from '../../src/updateHold'
import { deliverLateSend, onLateSend } from '../../src/lateSends'
import { addInFlight, markLanded, pruneLanded, removeInFlight, useInFlight, type Flight } from '../../src/inFlight'
import { withReply, type ReplyTarget } from '../../src/reply'
import { mentionHandle } from '../../src/mentions'
import { t, tn } from '../../src/i18n'
import { GalleryProvider } from '../../src/gallery'
import { useBlocked, useLaunchModeration, useLaunchTerms } from '../../src/launchModeration'
import { reportableLine } from '../../src/moderation'

/** A line the server holds (local and offline copies carry other ids). */
const isUuidLike = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)

/** A send that failed, with the server message ids that already existed when it was sent. */
type FailedSend = GroupMessage & Checkable
/** Typed while the bots were still answering: sent in order once they finish. */
/** `files`: sent together in one turn (`file`: one, as queued by an older version). */
type QueuedSend = GroupMessage & ReceiptCheck & { file?: PickedFile; files?: PickedFile[]; caption?: string; localUri?: string; failed?: string; conv?: string }

// A failed manual send can come from anywhere in the queue, not just its head.
function putBackQueued(queue: QueuedSend[], item: QueuedSend) {
  const rest = queue.filter((q) => q.id !== item.id)
  const at = rest.findIndex((q) => q.createdAt > item.createdAt)
  rest.splice(at === -1 ? rest.length : at, 0, item)
  return rest
}
const queuedFiles = (q: QueuedSend): PickedFile[] => q.files ?? (q.file ? [q.file] : [])

type Outgoing = GroupMessage & { localUri: string; knownIds: Set<string>; sendId?: string }

const FAST_MS = 2_000
const SLOW_MS = 10_000
// A quick return to the same chat must not start a second edit while the first is in flight.
const pendingNicknames = new Set<string>()

/** One empty list for "no steps": a new one on each draw would rebuild the message list every time. */
const NO_STEPS: { label: string; done: boolean }[] = []

export default function GroupScreen() {
  // fId/fName/fHandle: opened from a friend, so the header is right before the chat loads.
  const { id, fId, fName, fHandle } = useLocalSearchParams<{ id: string; fId?: string; fName?: string; fHandle?: string }>()
  const api = useApi()
  const p = usePalette()
  const [data, setData] = useState<GroupTranscript | null>(() => readCache<GroupTranscript>(`group:${id}`))
  const [searchScope, setSearchScope] = useState<string | null>(null)
  const [waking, setWaking] = useState(false)
  const [wakeError, setWakeError] = useState<string | null>(null)
  // Members that are asleep or turned off cannot answer: say so, with a Wake button.
  const offline = (data?.group.members ?? []).filter((m) => m.key.startsWith('instance:') && m.status !== 'running' && m.status !== 'error')
  const offlineStarting = offline.length > 0 && offline.every((m) => m.status === 'starting' || m.status === 'creating')
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useDraft(id ? `group:${id}` : '')
  const [sending, setSending] = useState(false)
  const flightKey = `group:${id}`
  const [starting, setStarting] = useState(false)
  // A "New chat" is on its way to the server: a message typed meanwhile waits, so it lands in the new chat.
  const [resetting, setResetting] = useState(() => pendingResets.has(id))
  // Continue of an earlier conversation on its way: sends wait for it, like for New chat.
  const [continuing, setContinuing] = useState(false)

  const conversationId = data?.group.id === id ? data.conversationId : null
  useEffect(() => setSearchScope(null), [id, conversationId])
  const canSearch = !!conversationId && !continuing && !resetting
  const searchOpen = canSearch && searchScope === conversationId
  const running = Boolean(data?.turn?.running) || starting

  // Always the full transcript (the server returns the newest 200): a bot line
  // that is still streaming keeps its createdAt, so an `after` cursor would
  // miss its later text.
  // Messages that did not reach the server, kept apart from the polled transcript
  // so they stay on screen with a retry until resent.
  // Kept on the phone too, so leaving the chat or an update restart does not lose them.
  const [failedLocal, setFailedLocal] = useState<FailedSend[]>(() => retryable(readCache<FailedSend[]>(`gfailed:${id}`) ?? []).map(restoreFailure))
  const failedNow = useRef(failedLocal)
  failedNow.current = failedLocal
  useEffect(() => void writeCache(`gfailed:${id}`, failedLocal), [id, failedLocal])
  // Kept on the phone like failed sends, so leaving the chat does not lose them.
  // Saved entries from an older app version get their send id now, written at once, so one that goes
  // out before the next save cannot get a different id after a crash; ones too old to retry go.
  const [queue, setQueue] = useState<QueuedSend[]>(() => {
    const cached = readCache<QueuedSend[]>(`gqueue:${id}`) ?? []
    const saved = withSendIds(cached.map((item) => item.failed ? restoreFailure(item) : item), newSendId)
    writeCache(`gqueue:${id}`, saved)
    return saved
  })
  // Read by a load, which settles sends the app was closed on against these.
  /** Files put back in the composer after an upload got no answer, with that upload's send id: sent again as they are, they keep it. */
  const putBack = useRef<{ uris: string; caption: string; sendId: string } | null>(null)
  const queueNow = useRef(queue)
  queueNow.current = queue
  /** The conversation the newest load showed: a server check that answers after New chat leaves it alone. */
  const convNow = useRef<string | null | undefined>(undefined)
  useEffect(() => void writeCache(`gqueue:${id}`, queue), [id, queue])
  // A send from an earlier visit that fails while this one is open lands here.
  useEffect(
    () =>
      onLateSend<FailedSend | QueuedSend>(`group:${id}`, (l) => {
        if (l.kind === 'failed') setFailedLocal((f) => [...f, l.item as FailedSend])
        else setQueue((q) => putBackQueued(q, l.item as QueuedSend))
      }),
    [id],
  )
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // "Starting" lasts 8 seconds from the newest send: one timer, so an earlier send's timer
  // cannot end a later one's fast polling early.
  const startingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closed = useRef(false)
  const armStarting = useCallback(() => {
    // A send that settles after the screen closed starts no timer.
    if (closed.current) return
    setStarting(true)
    if (startingTimer.current) clearTimeout(startingTimer.current)
    startingTimer.current = setTimeout(() => setStarting(false), 8_000)
  }, [])
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
      if (startingTimer.current) clearTimeout(startingTimer.current)
    }
  }, [])
  // A poll that started before a send finished would bring back the screen as it was before it.
  const loadSeq = useRef(0)
  const freshFrom = useRef(0)
  // The saved copy of a chat never says whether the bots are still answering, so queued
  // messages wait for one real answer from the server before they go.
  const [polled, setPolled] = useState(false)
  const savedBody = useRef<GroupTranscript | null>(null)
  // The group and conversation whose interrupted sends were last looked for.
  const journalChecked = useRef('')
  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    try {
      const r = await api.groupMessages(id)
      if (seq < freshFrom.current) return
      freshFrom.current = seq
      setData(r)
      // An unchanged poll hands back the same object (src/api.ts): already saved.
      if (savedBody.current !== r) {
        writeCache(`group:${id}`, { ...r, turn: null, messages: r.messages.slice(-200) })
        savedBody.current = r
      }
      // A line sent before leaving and coming back: off the "sending" list once its server copy is here.
      // Only an open screen clears it: a closed one's data is never drawn, so the open one would lose the line.
      if (mounted.current) pruneLanded<Outgoing>(flightKey, (o) => r.messages.some((m) => isMine(m) && (o.attachmentName ? m.attachmentName === o.attachmentName : m.content === o.content) && !o.knownIds.has(m.id)))
      // Failed sends, and sends the app was closed on last time (src/sendJournal.ts), against what the server has:
      // one that landed after all loses its Retry (it would send a second copy); one the server never got shows as not sent.
      if (mounted.current) {
        let back: FailedSend[] = []
        let interrupted: QueuedSend[] = []
        const scope = `${id} ${r.conversationId ?? ''}`
        let noted: string[] = []
        let notedFiles: string[] = []
        let settled = false
        convNow.current = r.conversationId
        if (journalChecked.current !== scope) {
          // Looked at, not taken: dropped below once what is made of them is saved.
          const took = journalPeek<FailedSend & { conv?: string; queueId?: string | null }>(`group:${id}`, (item) => !item.conv || item.conv === r.conversationId)
          // Photos and files the app was closed on while they uploaded (phones only).
          const tookFiles = journalPeek<QueuedSend>(`gfiles:${id}`, (item) => !item.conv || item.conv === r.conversationId)
          settled = !took.waiting && !tookFiles.waiting
          noted = took.left.map((e) => e.id)
          // One waiting in this composer keeps its note: it is not saved anywhere else.
          notedFiles = tookFiles.left.filter((e) => !e.item.sendId || e.item.sendId !== putBack.current?.sendId).map((e) => e.id)
          const queued = readCache<QueuedSend[]>(`gqueue:${id}`) ?? []
          for (const { item } of took.left) {
            const queuedCopy = queued.find((q) => item.sendId && q.sendId === item.sendId)
            // Before queueId was recorded, an interrupted text with later work
            // waiting must be settled first as well.
            const olderQueueHead = item.queueId === undefined && item.sendId && queued.length > 0 &&
              !failedNow.current.some((f) => f.id === item.id)
            if (queuedCopy || item.queueId || olderQueueHead) {
              const { seen: _seen, ...line } = item
              interrupted.push(queuedCopy ?? { ...line, id: item.queueId ?? item.id, status: 'pending' })
            } else back.push(recoverReceipt(item))
          }
          interrupted.push(...tookFiles.left.filter((e) => notedFiles.includes(e.id)).map((e) => e.item))
        }
        // The server's word on sends with an id (src/sendJournal.ts); words on screen only for older ones.
        const queriedAt = Date.now()
        const asked = idsToAsk([...failedNow.current, ...back], queriedAt)
        const checkingQueue = queueNow.current.filter((item) => item.failed)
        const queueIds = new Set(idsToAsk(checkingQueue, queriedAt))
        const interruptedIds = interrupted.flatMap((item) => (item.sendId ? [item.sendId] : []))
        const toAsk = [...new Set([...asked, ...queueIds, ...interruptedIds])]
        const statuses: SendStatuses | null = toAsk.length ? await api.sendStatuses({ group: id }, toAsk).catch(() => null) : {}
        // Left, a New chat begun, or overtaken by a newer load while asking: the notes stay for next time.
        if (!mounted.current || convNow.current !== r.conversationId || seq < freshFrom.current) return true
        // A text line's server copy has the same words and no file (a file's caption is not it).
        const mine = r.messages.filter((m) => isMine(m) && !m.attachmentName)
        const reservations = [...new Map([...checkingQueue, ...interrupted].map((item) => [item.sendId ?? item.id, item])).values()]
          .filter((item) => item.sendId && !queuedFiles(item).length)
          .map((item) => ({ ...item, seen: [] }))
        const settle = (f: FailedSend[]) => {
          const restored = back.filter((item) => !f.some((x) => x.id === item.id))
          return retryable(reconcileUnsent([...f, ...restored], toAsk, statuses, mine,
            (item, message) => message.content.trim() === item.content.trim(), queriedAt, reservations))
        }
        // Saved now, before the notes go (a state update may run later), so a crash in between loses nothing.
        let savedAll = !back.length || writeCache(`gfailed:${id}`, settle(failedNow.current))
        setFailedLocal(settle)
        // Recover the interrupted queue head and recheck ambiguous sends before offering Retry.
        if (interrupted.length || (queueIds.size && statuses)) {
          const closed = t('group.closedMidSend')
          const settleQueue = (q: QueuedSend[]) => recoverQueue(q, interrupted, queueIds, statuses, closed, queriedAt)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          // Saved now, before the notes go.
          if (!writeCache(`gqueue:${id}`, settleQueue(queueNow.current))) savedAll = false
          setQueue(settleQueue)
        }
        // A save that did not happen keeps the notes, to be looked at again.
        if (savedAll) {
          journalDrop(`group:${id}`, noted)
          journalDrop(`gfiles:${id}`, notedFiles)
          if (settled) journalChecked.current = scope
        }
      }
      setError(null)
      setPolled(journalChecked.current === `${id} ${r.conversationId ?? ''}`)
      if (r.turn?.running) setStarting(false)
    } catch (e) {
      // A newer load already answered: this failure is old news, and says nothing to the poller.
      if (seq < freshFrom.current) return undefined
      if (!(e instanceof ApiError && e.status === 401)) setError(errorMessage(e))
      // Told to the poller, which then asks less often until an answer comes (src/retry.ts).
      return false
    }
    return true
  }, [api, id])

  // In the background an idle group waits for the app to come back; one at work keeps going.
  useFocusPolling(load, () => (running || waking || offlineStarting ? FAST_MS : SLOW_MS), () => !running && !waking && !offlineStarting && !sending && !queue.length)

  const wakeAll = async () => {
    if (waking) return
    setWaking(true)
    setWakeError(null)
    // Sub-bots share their bot's container: wake each bot once.
    const keys = [...new Map(offline.map((m) => [m.key.split(':').slice(0, 2).join(':'), m.key])).values()]
    const results = await Promise.allSettled(keys.map((k) => api.wakeChat(k)))
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failed && !(failed.reason instanceof ApiError && failed.reason.status === 401)) {
      const msg = errorMessage(failed.reason)
      setWakeError(keys.length > 1 ? msg.replace('this bot', 'these bots') : msg)
    }
    setWaking(false)
    void load()
  }
  useFocusEffect(useCallback(() => setViewing({ type: 'group', groupId: id }), [id]))
  // Only a visible transcript can advance the account's read position.
  const windowFocused = useConversationWindowFocus()
  const newestAt = (data?.messages ?? []).reduce<string | null>((max, m) => (!max || Date.parse(m.createdAt) > Date.parse(max) ? m.createdAt : max), null)
  useFocusEffect(
    useCallback(() => {
      if (!windowFocused || data?.group.id !== id) return
      if (data.group.kind === 'group') {
        if (newestAt) recordGroupRead(id, newestAt, api.setGroupRead)
        else retryGroupRead(id, api.setGroupRead)
      } else if (newestAt) markGroupSeen(id, newestAt)
    }, [id, newestAt, windowFocused, data, api]),
  )

  // Held until it settles, even if the screen closes meanwhile (no update restart mid-send).
  const sendText = (...args: Parameters<typeof sendTextNow>) => withUpdateHold(() => sendTextNow(...args))
  /** A queued message that did not go: back to the front, either to wait (bots busy) or to retry. */
  const requeue = (item: QueuedSend, e: unknown, text?: string) => {
    // In doubt is not busy: it waits for the person, never for an automatic retry.
    const busy = e instanceof ApiError && e.status === 409 && e.code !== 'send_in_doubt'
    if (e instanceof ApiError && e.code === 'parallel_limit') toast(errorMessage(e))
    if (busy) {
      // Someone else's turn is running: wait for it, polling fast, instead of trying again at once.
      armStarting()
    }
    // No answer, or the server cannot say: it may have arrived, so it is asked about on later loads.
    const unsure = sendOutcomeUncertain(e)
    const back = { ...item, failed: busy ? undefined : (text ?? errorMessage(e)), doubt: unsure && !!item.sendId, recheckComplete: !unsure }
    if (mounted.current) {
      // Saved now, not on the next render: the note of its upload ends right after this.
      const saved = writeCache(`gqueue:${id}`, putBackQueued(readCache<QueuedSend[]>(`gqueue:${id}`) ?? [], back))
      setQueue((q) => putBackQueued(q, back))
      return saved
    }
    return lateQueue(back)
  }
  /** Back into the queue after this screen closed: the chat if it is open again, else its saved copy. */
  const lateQueue = (item: QueuedSend) => {
    item = { ...item, doubt: !!item.sendId && (item.doubt || false) }
    // Handed to a reopened screen it is saved on its next render, so it counts as not saved yet.
    if (deliverLateSend(`group:${id}`, { kind: 'queued', item })) return false
    return writeCache(`gqueue:${id}`, putBackQueued(readCache<QueuedSend[]>(`gqueue:${id}`) ?? [], item))
  }

  // Translated here: inside sendTextNow `t` is the text being sent.
  const unconfirmedText = t('group.unconfirmed')
  // `sendId`: a retry or a queued line going out again keeps the id it had, so the server sends it once.
  const sendTextNow = async (t: string, queued?: QueuedSend, sendId: string = queued?.sendId ?? newSendId(), immediate = false) => {
    if (!t || sending) return
    setSending(true)
    const seen = new Set((data?.messages ?? []).map((m) => m.id))
    // On screen at once, as in a 1:1 chat: the server's answer and the reload after it take a couple of seconds.
    // Kept outside this screen, so leaving and coming back while it goes still shows it.
    const line: Outgoing = { id: `local-${Date.now()}`, speakerKind: 'user', speakerMemberId: null, speakerName: 'You', content: t, status: 'pending', turnId: null, hop: 0, attachmentUrl: null, attachmentName: null, createdAt: new Date().toISOString(), localUri: '', knownIds: seen, sendId }
    addInFlight(flightKey, line.id, line)
    const { localUri: _uri, knownIds: _known, ...savedLine } = line
    const failed: FailedSend = { ...savedLine, status: 'error', seen: [...seen] }
    journalStart(`group:${id}`, line.id, { ...failed, createdAt: queued?.createdAt ?? failed.createdAt, conv: conversationId ?? undefined, queueId: queued?.id ?? null })
    let saved = true
    // Taken by the server: kept on the list (no longer holding the queue) until a load shows its copy.
    let took = false
    const landedHere = () => {
      took = true
      markLanded(flightKey, line.id)
    }
    const started = async (noBots = false) => {
      // A line only to people: saved, and no bot answers, so no "replying" meanwhile.
      if (!noBots) {
        // The turn may finish before the next poll sees it running.
        armStarting()
      }
      setError(null)
      await load()
    }
    const fail = (msg: string, doubt = false) => {
      const failedSend = { ...failed, doubt, recheckComplete: !doubt }
      if (!mounted.current) {
        saved = !deliverLateSend(`group:${id}`, { kind: 'failed', item: failedSend }) &&
          writeCache(`gfailed:${id}`, [...(readCache<FailedSend[]>(`gfailed:${id}`) ?? []), failedSend])
        return
      }
      saved = writeCache(`gfailed:${id}`, [...failedNow.current, failedSend])
      setFailedLocal((f) => [...f, failedSend])
      setError(msg)
    }
    try {
      const r = await api.sendGroup(id, t, sendId, immediate)
      if (r.replayed) {
        // Sent before (its answer was lost): the line is already in the group, so no second bubble for it.
        took = true
        removeInFlight(flightKey, line.id)
        await load()
        return
      }
      landedHere()
      // Waiting on the server (the bots are busy): no new "replying" from this line yet.
      await started(r.noBots === true || r.queued === true)
    } catch (e) {
      if (queued && !(e instanceof ApiError && e.status === 0)) {
        saved = requeue({ ...queued, sendId }, e)
        return
      }
      // Busy after all (a server without the waiting line, or a New chat being set up): it waits
      // here and goes when the bots finish, as before.
      if (!queued && e instanceof ApiError && e.status === 409 && e.code !== 'send_in_doubt' && mounted.current) {
        saved = requeue({ ...queuedItem(`local-q-${Date.now()}`, t, []), sendId }, e)
        return
      }
      // No answer at all may still mean the turn started; look before offering a resend.
      if (e instanceof ApiError && e.status === 0) {
        const statuses = await api.sendStatuses({ group: id }, [sendId]).catch(() => null)
        if (statuses?.[sendId] === 'sent') {
          landedHere()
          await started()
          return
        }
        const msg = statuses === null ? unconfirmedText : errorMessage(e)
        // A queued message keeps its place (and holds back the ones after it) until retried or cancelled.
        if (queued) saved = requeue({ ...queued, sendId }, e, msg)
        else fail(msg, true)
        return
      }
      fail(errorMessage(e), sendOutcomeUncertain(e))
    } finally {
      if (!took) removeInFlight(flightKey, line.id)
      if (saved) journalEnd(`group:${id}`, line.id)
      else journalLetGo(line.id)
      setSending(false)
    }
  }

  // Photos or files wait above the composer until Send, like the 1:1 chat.
  const [pending, setPending] = useState<PickedFile[]>([])
  // The files being uploaded, shown at once; and files sent from here, by turn and name, drawn from the phone's copy.
  const flights = useInFlight<Flight<Outgoing>>(flightKey)
  // The same array until a send starts, lands or ends: a new one on every draw rebuilt the
  // whole message list on each letter typed.
  const flightsMark = [...flights].map(([k, o]) => `${k}${o.landed ? '+' : ''}`).join(' ')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const outgoing = useMemo(() => [...flights.values()], [flights, flightsMark])
  // Still on their way (landed ones are only waiting to be shown from the server).
  const goingOut = outgoing.filter((o) => !o.landed).length
  const sentTurnFiles = useRef(new Map<string, string>())
  const turnFileKey = (turnId: string, name: string) => `${turnId}\n${name}`
  // One send is one upload, capped as a whole (100 MB): files past that wait for the next send.
  // Read and written here at once, so files picked while a paste lands are measured against both.
  const pendingNow = useRef<PickedFile[]>([])
  useEffect(() => {
    pendingNow.current = pending
  }, [pending])
  // Files left out of a send, on the Mac: kept apart from `error`, which every poll clears.
  const [notice, setNotice] = useState<string | null>(null)
  const stage = (files: PickedFile[]) => {
    setNotice(null)
    const { fits, left } = fitTotal(pendingNow.current, files)
    const next = addFiles(pendingNow.current, fits)
    pendingNow.current = next
    setPending(next)
    if (!left.length) return
    // Named, so the person knows which to send next. An Alert shows nothing in the Mac app.
    const title = t('chat.sendLimit', { limit: limitMb(MAX_FILE_BYTES) })
    const names = left.map((f) => f.name).join('\n')
    if (Platform.OS === 'web') setNotice(`${title}\n${names}`)
    else Alert.alert(title, names)
  }
  const pickAttachment = async (kind: 'photo' | 'camera' | 'file') => {
    const room = MAX_FILES_PER_MESSAGE - pending.length
    if (room <= 0) {
      toast(t('chat.maxFiles', { n: MAX_FILES_PER_MESSAGE }))
      return
    }
    const r = await pickFiles(kind, room)
    if (!r.ok) {
      // The camera came back with nothing (closed, or it failed on its own): say so, not silence.
      if (r.reason === 'cancelled' && kind === 'camera') toast(t('chat.noPhoto'))
      else {
        const msg = pickFailureText(kind, r.reason)
        if (msg) setError(msg)
      }
      return
    }
    if (r.tooLarge.length) Alert.alert(t('chat.fileTooLarge'), r.tooLarge.map((f) => tooLargeMessage(f)).join('\n'))
    if (r.files.length) stage(r.files)
  }
  const [attachOpen, setAttachOpen] = useState(false)
  const attach = async () => {
    await clip.recheck()
    setAttachOpen(true)
  }

  // Held until it settles, even if the screen closes meanwhile (no update restart mid-send).
  const sendFile = (...args: Parameters<typeof sendFileNow>) => withUpdateHold(() => sendFileNow(...args))
  const sendFileNow = async (files: PickedFile[], caption: string, queued?: QueuedSend, sendId: string = queued?.sendId ?? newSendId(), immediate = false) => {
    // The notice is about the draft: a queued send from earlier leaves it.
    if (!queued) setNotice(null)
    setSending(true)
    // A queued file leaves whatever is being typed now alone.
    if (!queued) {
      setPending([])
      setText('')
    }
    // On screen at once, from the phone's copy, while they upload: one line each, the text on the last.
    const now = Date.now()
    const knownIds = new Set((data?.messages ?? []).map((m) => m.id))
    const lines: Outgoing[] = files.map((file, i) => ({
        id: `local-${now}-${i}`,
        speakerKind: 'user',
        speakerMemberId: null,
        speakerName: 'You',
        content: (i === files.length - 1 && caption) || file.name.slice(0, 255),
        status: 'pending',
        turnId: null,
        hop: 0,
        attachmentUrl: null,
        attachmentName: file.name.slice(0, 255),
        createdAt: new Date(now + i).toISOString(),
        localUri: file.uri,
        knownIds,
      }))
    for (const l of lines) addInFlight(flightKey, l.id, l)
    // Noted on the phone until it settles, so closing the app mid-upload cannot lose it: the next
    // load asks the server by its send id and puts it back in the queue if it never arrived. Not
    // in the Mac app, where a picked file is a page-only address gone with the window.
    const noted = Platform.OS !== 'web'
    if (noted) journalStart<QueuedSend>(`gfiles:${id}`, sendId, { ...(queued ?? queuedItem(`local-q-${now}`, caption, files)), sendId, failed: undefined, doubt: undefined, conv: data?.conversationId ?? undefined })
    let took = false
    let keptNote = false
    // The account these files go as (the call below takes the same sign-in, with nothing awaited between).
    const asOf = api.session()
    try {
      const r = await api.sendGroupFiles(id, files, caption, sendId, immediate)
      took = true
      if (r.replayed) {
        // Sent before (its answer was lost): already in the group, so no second copy on screen.
        for (const l of lines) removeInFlight(flightKey, l.id)
        setError(null)
        await load()
        return
      }
      for (const l of lines) markLanded(flightKey, l.id)
      if (r.turnId) for (const file of files) sentTurnFiles.current.set(turnFileKey(r.turnId, file.name.slice(0, 255)), file.uri)
      freshFrom.current = loadSeq.current + 1
      armStarting()
      setError(null)
      await load()
    } catch (e) {
      // Another account signed in meanwhile: nothing of this send is kept for a retry or put back.
      if (!asOf.current()) return
      if (queued) {
        // Not saved (or handed to a reopened screen): the upload's note stays until it is.
        if (!requeue({ ...queued, sendId }, e)) keptNote = true
        return
      }
      // No answer: the server says whether it took the upload (by its send id) before anything is put back.
      if (e instanceof ApiError && e.status === 0) {
        const st = await api.sendStatuses({ group: id }, [sendId]).then((x) => x[sendId]).catch(() => undefined)
        if (!asOf.current()) return
        if (st === 'sent') {
          took = true
          for (const l of lines) markLanded(flightKey, l.id)
          setError(null)
          await load()
          return
        }
      }
      const msg = e instanceof ApiError && e.status === 0 ? t('group.noConnectionFile') : errorMessage(e)
      // The chat was closed meanwhile, so there is no composer to put them back in: they
      // wait in the chat's queue with a retry instead of being lost.
      if (!mounted.current) {
        if (!lateQueue({ ...queuedItem(`local-q-${Date.now()}`, caption, files), sendId, failed: msg, doubt: sendOutcomeUncertain(e), recheckComplete: !sendOutcomeUncertain(e) })) keptNote = true
        return
      }
      // Nothing is lost: the files and the message go back into the composer, keeping this send id
      // (it may have arrived after all), unless the server refused it outright.
      // The same files and words sent again keep this id whatever the answer was: after a refusal the
      // server has let it go, so it is simply new again, and after a busy or rate-limit answer to a retry
      // it may still be the first attempt's id, which must not be sent twice.
      putBack.current = { uris: files.map((f) => f.uri).join('\n'), caption, sendId }
      // Its note stays while the files wait in the composer (unless the server refused them outright):
      // closed now, the next start, or this group opened again, puts them in the queue.
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.code !== 'send_in_doubt' && e.status !== 429 && e.status !== 409
      if (!refused) keptNote = true
      setPending(files)
      setText((cur) => cur || caption)
      if (!(e instanceof ApiError && e.status === 401)) setError(msg)
    } finally {
      if (noted && !keptNote) journalEnd(`gfiles:${id}`, sendId)
      else if (keptNote) journalLetGo(sendId)
      if (!took) for (const l of lines) removeInFlight(flightKey, l.id)
      setSending(false)
    }
  }

  const clip = useClipboardImage(pending.length < MAX_FILES_PER_MESSAGE)
  const takePasted = (r: PasteResult) => {
    if (r.ok) stage([r.file])
    else if (r.reason === 'too_large') Alert.alert(t('chat.imageTooLarge'), t('chat.imageTooLargeBody'))
    else setError(t('chat.pasteFailed'))
  }
  const pasteImage = async () => takePasted(await pasteImageFile())
  // A picture pasted with the phone's own Paste goes in as the attachment, like a picked photo.
  usePastedPicture(takePasted)
  // The Mac app: Cmd+V of a picture, or files dragged onto the window.
  useWebFileIntake((files) => {
    // Alert shows nothing in the Mac app, so a file over the limit is named in the error bar.
    const big = files.filter((f) => (f.size ?? 0) > MAX_FILE_BYTES)
    if (big.length) setError(big.map((f) => tooLargeMessage(f)).join('\n'))
    const ok = files.filter((f) => !big.includes(f))
    if (ok.length) stage(ok)
  })

  // Unsent work here keeps an update restart from discarding it.
  const unsaved = text.trim().length > 0 || pending.length > 0 || sending || queue.length > 0
  useEffect(() => {
    setUpdateHold(`group:${id}`, unsaved)
    return () => setUpdateHold(`group:${id}`, false)
  }, [id, unsaved])

  // Replying to a message, as in Telegram. A bot's message is quoted under its @handle, so
  // the reply goes to that bot unless another one is named.
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null)
  const replyFor = (message: GroupMessage) => setReplyTo(groupQuoteTarget(message))

  // A message waiting its turn. Several files show as one line (the first picture, the text or a count).
  // A send id from the moment it is queued: the saved queue and any note of its upload share it.
  const queuedItem = (itemId: string, caption: string, files: PickedFile[], at = Date.now()): QueuedSend => ({
    sendId: newSendId(),
    id: itemId,
    speakerKind: 'user',
    speakerMemberId: null,
    speakerName: 'You',
    content: caption || (files.length > 1 ? tn('chat.nFiles', files.length) : files[0]?.name.slice(0, 255) || ''),
    status: 'pending',
    turnId: null,
    hop: 0,
    attachmentUrl: null,
    attachmentName: files.length ? files[0].name.slice(0, 255) : null,
    createdAt: new Date(at).toISOString(),
    ...(files.length ? { files, caption, localUri: files[0].uri } : {}),
  })

  /**
   * The send id for files sent from the composer: the one they had if they are the very files (and
   * words) that were put back after an upload got no answer, so the server takes them once. Anything
   * else is a new message, and the put-back note is let go.
   */
  const putBackId = (files: PickedFile[], caption: string): { again?: string; old?: string } => {
    const kept = putBack.current
    putBack.current = null
    if (!kept) return {}
    if (kept.uris === files.map((f) => f.uri).join('\n') && kept.caption.trim() === caption.trim() && !tooOldToRetry(kept.sendId)) return { again: kept.sendId, old: kept.sendId }
    // A new message now: the old upload's note ends once these files are held by the new send or queue.
    return { old: kept.sendId }
  }
  // Put-back files taken out of the composer (or replaced): that upload is given up, and so is its note.
  useEffect(() => {
    const kept = putBack.current
    if (kept && kept.uris !== pending.map((f) => f.uri).join('\n')) {
      putBack.current = null
      journalEnd(`gfiles:${id}`, kept.sendId)
    }
  }, [pending, id])

  const send = () => {
    const typed = text.trim()
    const quoted = (body: string) => (replyTo ? withReply(replyTo, body) : body)
    if (!pending.length && !typed) return
    if (!pending.length && !replyTo && runGroupCommand(typed)) return
    // Nothing reaches the group before the community rules are agreed: they open instead, and the
    // message stays as it is until Send is tapped again.
    if (!terms.allowed()) return
    // The group takes one message at a time: while the bots answer (or one is sending),
    // the message waits its turn instead of the Send button turning into Stop.
    // A line still going from an earlier visit to this chat counts as sending too.
    // Only the bots are busy and it is text: the server keeps it and starts it when they finish,
    // so it goes even if the phone is locked or the app closed meanwhile.
    if (running && !pending.length && !sending && goingOut === 0 && !resetting && !continuing && queue.length === 0) {
      setText('')
      setReplyTo(null)
      void sendText(quoted(typed))
      return
    }
    if (sending || goingOut > 0 || running || resetting || continuing || queue.length > 0) {
      const { again, old } = putBackId(pending, quoted(typed))
      const item = { ...queuedItem(`local-q-${Date.now()}`, quoted(typed), pending), ...(again ? { sendId: again } : {}) }
      // The queue holds it now (saved at once), so its upload note can go.
      const saved = writeCache(`gqueue:${id}`, [...(readCache<QueuedSend[]>(`gqueue:${id}`) ?? []), item])
      // Not saved: the note stays, and recovery skips it while the same id waits in the queue.
      if (old && saved) journalEnd(`gfiles:${id}`, old)
      setQueue((q) => [...q, item])
      setPending([])
      setText('')
      setReplyTo(null)
      return
    }
    if (pending.length) {
      // The same files that were put back go with the id they had, so the server takes them once.
      const { again, old } = putBackId(pending, quoted(typed))
      // The new send notes its files at once (sendFileNow), so the old note can go after it starts.
      void sendFile(pending, quoted(typed), undefined, again)
      if (old && old !== again) journalEnd(`gfiles:${id}`, old)
      setReplyTo(null)
      return
    }
    setText('')
    setReplyTo(null)
    void sendText(quoted(typed))
  }

  // Sent here from the share screen: each file is its own message, the text goes with the
  // last (or alone), so the bots read the request having seen every file.
  useEffect(() => {
    const d = takeDelivery(`group:${id}`)
    if (!d) return
    const now = Date.now()
    // Up to 10 files and 100 MB go in one turn; more are split, the text going with the last batch.
    const batches = batchFiles(d.files, MAX_FILES_PER_MESSAGE)
    const items = batches.length
      ? batches.map((files, i) => queuedItem(`local-q-${now}-${i}`, i === batches.length - 1 ? d.text : '', files, now + i))
      : [queuedItem(`local-q-${now}-0`, d.text, [], now)]
    setQueue((q) => [...q, ...items])
  }, [id])

  const dispatching = useRef(false)
  const dispatchQueued = (next: QueuedSend, immediate = false) => {
    if (dispatching.current || !queueNow.current.includes(next)) return
    // Not agreed to the community rules (a line queued before they were asked): never sent, so
    // nothing to reconcile. It stays first, with its Retry, which asks for them.
    if (!terms.agreedNow()) {
      setQueue((items) =>
        items.map((q) => (q === next ? { ...q, failed: t('terms.needed'), doubt: false, checked: undefined, checkAfter: undefined, recheckComplete: true } : q)),
      )
      return
    }
    queueNow.current = queueNow.current.filter((q) => q !== next)
    setQueue((items) => items.filter((q) => q !== next))
    if (tooOldToRetry(next.sendId)) return
    const files = queuedFiles(next)
    dispatching.current = true
    const sent = files.length
      ? sendFile(files, next.caption ?? (next.content === next.attachmentName ? '' : next.content), next, next.sendId, immediate)
      : sendText(next.content, next, next.sendId, immediate)
    void sent.finally(() => { dispatching.current = false })
  }
  const promoting = useRef(false)
  const sendNow = async (item: GroupMessage) => {
    if (promoting.current || !polled || sending || goingOut || resetting || continuing) return
    if (item.status !== 'queued') {
      const next = queueNow.current.find((q) => q.id === item.id)
      if (next && !next.failed && !waitForReceipt(next) && terms.allowed()) dispatchQueued(next, true)
      return
    }
    promoting.current = true
    setSending(true)
    try {
      await api.sendQueuedGroupNow(id, item.id)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      promoting.current = false
      setSending(false)
      void load()
    }
  }
  const canSendNow = polled && !sending && !goingOut && !resetting && !continuing

  // The next queued message goes once the bots are done.
  // A message that failed stays first, with a retry, and holds the rest back so the order stays.
  useEffect(() => {
    if (!polled || sending || goingOut > 0 || running || resetting || continuing || queue.length === 0 || queue[0].failed) return
    dispatchQueued(queue[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polled, sending, goingOut, running, resetting, continuing, queue])

  /** Take back a line waiting on the server; it may have just started (then it stays). */
  const cancelServerQueued = async (messageId: string) => {
    try {
      await api.cancelQueuedGroupLine(id, messageId)
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) toast(errorMessage(e))
    }
    await load()
  }

  /** Withdraw (撤回) my own message, after a confirm: it leaves the chat for everyone. */
  const withdraw = (messageId: string) =>
    Alert.alert(t('chat.withdrawTitle'), t('chat.withdrawBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('chat.withdraw'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            try {
              await api.withdrawGroupLine(id, messageId)
              // A poll that started before this would bring the line back: only newer ones count.
              freshFrom.current = loadSeq.current + 1
              // Off the saved copy too (read straight from it, so this holds even if the screen
              // has closed), so it cannot come back when the chat opens offline.
              const saved = readCache<GroupTranscript>(`group:${id}`)
              if (saved) writeCache(`group:${id}`, { ...saved, messages: saved.messages.filter((m) => m.id !== messageId) })
              setData((d) => (d ? { ...d, messages: d.messages.filter((m) => m.id !== messageId) } : d))
              toast(t('chat.withdrawn'))
            } catch (e) {
              toast(errorMessage(e))
            }
            await load()
          })(),
      },
    ])

  const retry = (m: FailedSend) => {
    if (waitForReceipt(m)) return
    // Said, not ignored: a tap that does nothing reads as a broken button.
    if (sending || goingOut > 0 || running) return toast(t('group.retryBusy'))
    if (!terms.allowed()) return
    setFailedLocal((f) => f.filter((x) => x.id !== m.id))
    // Too old for the server to still know it: offered no more (it may be a second copy).
    if (tooOldToRetry(m.sendId)) return
    void sendText(m.content, undefined, m.sendId)
  }

  const stop = async () => {
    try {
      await api.stopGroup(id)
      setStarting(false)
      await load()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  // "New chat" in the header: the bots start afresh and the screen clears. Earlier lines stay stored.
  // Opened while a "New chat" from an earlier visit is still out: hold loads and sends until it settles.
  useEffect(() => {
    const pending = pendingResets.get(id)
    if (!pending) return
    freshFrom.current = Number.MAX_SAFE_INTEGER
    let gone = false
    void pending.then(() => {
      if (gone) return
      // If it failed, the earlier screen put the conversation back in the saved copies: take them.
      const saved = readCache<GroupTranscript>(`group:${id}`)
      if (saved) setData(saved)
      setFailedLocal(retryable(readCache<FailedSend[]>(`gfailed:${id}`) ?? []).map(restoreFailure))
      freshFrom.current = loadSeq.current + 1
      setResetting(false)
      void load()
    })
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  const newSession = async () => {
    if (resetting || !data) return
    const before = { data, failedLocal }
    // The previous card belongs to the old conversation until the next transcript arrives.
    const cleared = { ...data, conversationId: null, messages: [], previous: null, turn: null }
    // Clear at once and ask the server behind it: the round trip takes seconds on a slow line.
    // No load may land meanwhile (it would bring the old lines back for a moment).
    setSearchScope(null)
    setResetting(true)
    freshFrom.current = Number.MAX_SAFE_INTEGER
    setData(cleared)
    setFailedLocal([])
    setReplyTo(null)
    // The saved copy too, now: reopening the group while the request is out must not show the old lines.
    writeCache(`group:${id}`, cleared)
    const asked = api.newGroupSession(id).then(() => undefined)
    // Known beyond this screen: leaving and coming back before the answer still waits for it.
    pendingResets.set(id, asked.catch(() => undefined))
    try {
      await asked
      toast(t('sessions.newStarted'))
    } catch (e) {
      // It did not happen: put the conversation back, on the phone's saved copy as well
      // (the screen may be closed by now, and its own saving no longer runs).
      writeCache(`group:${id}`, { ...before.data, turn: null, messages: before.data.messages.slice(-200) })
      writeCache(`gfailed:${id}`, before.failedLocal)
      setData(before.data)
      setFailedLocal(before.failedLocal)
      setError(errorMessage(e))
    } finally {
      pendingResets.delete(id)
      freshFrom.current = loadSeq.current + 1
      setResetting(false)
      void load()
    }
  }
  /** Continue an earlier conversation here: its lines come back and the bots carry on from it. */
  const continueConversation = async (conversationId: string) => {
    // Not while a line is on its way or waiting: it would land in the conversation being left.
    if (continuing || resetting || running || sending || queue.length > 0 || goingOut > 0) {
      if (!continuing && !resetting) toast(t('conv.busy'))
      return
    }
    setSearchScope(null)
    setContinuing(true)
    try {
      await api.continueGroupConversation(id, conversationId)
      // A load that started before this must not land after it with the other conversation.
      freshFrom.current = loadSeq.current + 1
      await load()
      toast(t('conv.continued'))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setContinuing(false)
    }
  }
  // Not while the bots are answering or a message is on its way or waiting: it would land in the wrong chat.
  // Invited into someone else's group: talk and mention, nothing that changes the owner's bots or group.
  const guest = data?.group.role === 'member'
  // A friends' one-to-one chat: no bots, no group controls; read-only once no longer friends.
  const friendHint = !data && fId && fName ? { userId: fId, name: fName, handle: fHandle ?? '', canWrite: true } : null
  const direct = data ? data.group.kind === 'direct' : !!friendHint
  // Opened by id alone (a push, a link) and not loaded yet: it may be a friend chat, so no
  // group name or group buttons until we know.
  const unknownKind = !data && !friendHint
  const profile = data?.group.friend
  const friend = profile ? { ...profile, name: profile.nickname ?? profile.name } : friendHint
  const [friendMenu, setFriendMenu] = useState<'main' | 'groups' | 'remove' | 'rename' | null>(null)
  // Report and Block; a block ends the friendship, so the chat reloads as read-only.
  const moderation = useLaunchModeration(() => void load())
  const terms = useLaunchTerms()
  const [ownGroups, setOwnGroups] = useState<{ id: string; name: string }[]>([])
  const [savingNickname, setSavingNickname] = useState(false)
  const saveNickname = async (nickname: string | null) => {
    if (!profile || pendingNicknames.has(id)) return
    pendingNicknames.add(id)
    setSavingNickname(true)
    try {
      const saved = await api.setFriendNickname(profile.userId, nickname)
      freshFrom.current = loadSeq.current + 1
      const updateTranscript = (prev: GroupTranscript | null) =>
        prev?.group.friend?.userId === profile.userId && prev.group.friend.canWrite
          ? { ...prev, group: { ...prev.group, friend: { ...prev.group.friend, nickname: saved.nickname } } }
          : prev
      // Persist the acknowledgement even if the user left the screen or the next poll is offline.
      const cached = readCache<GroupTranscript>(`group:${id}`)
      if (cached) writeCache(`group:${id}`, updateTranscript(cached))
      const list = readCache<FriendsList>('friends')
      if (list) {
        const friends = list.friends.map((f) => f.userId === profile.userId && f.groupId === id && !f.former
          ? { ...f, nickname: saved.nickname }
          : f)
        friends.sort((a, b) => (a.nickname ?? a.name).localeCompare(b.nickname ?? b.name))
        writeCache('friends', { ...list, friends })
      }
      if (mounted.current) setData(updateTranscript)
    } catch (e) {
      if (mounted.current) toast(errorMessage(e))
    } finally {
      pendingNicknames.delete(id)
      if (mounted.current) setSavingNickname(false)
    }
  }
  const openFriendMenu = () => setFriendMenu('main')
  const pickGroupFor = async () => {
    try {
      const r = await api.groups()
      const mine = (r.groups ?? []).filter((g) => g.role !== 'member')
      if (!mine.length) {
        toast(t('friends.noOwnGroups'))
        return
      }
      setOwnGroups(mine.map((g) => ({ id: g.id, name: g.name })))
      setFriendMenu('groups')
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  const addToGroup = async (g: { id: string; name: string }) => {
    if (!friend) return
    // The group then holds another person: the community rules come first.
    if (!terms.allowed()) return
    try {
      const r = await api.addFriendToGroup(g.id, friend.userId)
      toast(r.alreadyIn ? t('friends.alreadyInGroup', { name: friend.name, group: g.name }) : t('friends.addedToGroup', { name: friend.name, group: g.name }))
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'group_full' ? t('join.full') : errorMessage(e))
    }
  }
  // Confirmed in a sheet rather than Alert.alert, whose buttons do nothing on the web build (Mac app).
  const removeFriend = () => setFriendMenu('remove')
  const removeOptions: SheetOption[] = friend
    ? [
        {
          label: t('friends.remove'),
          icon: 'person-remove-outline',
          danger: true,
          onPress: () =>
            void api
              .removeFriend(friend.userId)
              .then(() => load())
              .catch((e) => toast(errorMessage(e))),
        },
      ]
    : []
  // Report and Block name only the person the server says this chat is with: never the
  // name and id a link or push opened it with (friendHint), which anyone could have written.
  const verified = profile ? { userId: profile.userId, name: profile.nickname ?? profile.name } : null
  // A read-only direct chat: ask the server whether that is because I blocked them.
  const iBlocked = useBlocked(verified?.userId, !!profile && !profile.canWrite)
  const friendOptions: SheetOption[] = friend
    ? friend.canWrite
      ? [
          ...(profile?.nickname !== undefined && !savingNickname && !pendingNicknames.has(id) ? [{ label: t('friends.rename'), icon: 'pencil-outline' as const, onPress: () => setFriendMenu('rename') }] : []),
          { label: t('friends.addToGroup'), icon: 'people-outline', onPress: () => void pickGroupFor() },
          ...(verified ? moderation.options(verified) : []),
          { label: t('friends.remove'), icon: 'person-remove-outline', danger: true, onPress: removeFriend },
        ]
      : [
          ...(iBlocked ? [] : [{ label: t('friends.addAgain'), icon: 'person-add-outline' as const, onPress: () => router.push({ pathname: '/friend', params: { id: friend.handle } }) }]),
          ...(verified ? moderation.options(verified) : []),
        ]
    : []
  const previous = data?.previous ?? null
  const openConversations = () => router.push({ pathname: '/group-conversations/[id]', params: { id } })
  // Lines of mine not yet saved. A running turn is not one: the server refuses Continue then (409),
  // and this screen stops polling when covered, so its own view of that would go stale.
  const sendsBusy = sending || queue.length > 0 || goingOut > 0
  useEffect(() => {
    setGroupSendsBusy(id, sendsBusy)
  }, [id, sendsBusy])
  // Lines still waiting when the screen closes are kept and sent later: still busy then.
  useEffect(() => () => setGroupSendsBusy(id, (readCache<unknown[]>(`gqueue:${id}`) ?? []).length > 0), [id])
  const newSessionOff = resetting || continuing || running || sendsBusy || !data || data.messages.length === 0
  const openInfo = () => router.push({ pathname: '/group-info/[id]', params: { id } })
  const openTodos = () => router.push({ pathname: '/group-todos/[id]', params: { id } })
  const openSearch = () => setSearchScope(conversationId ?? null)
  // Group shortcuts run here, before the send queue. A typed command can become
  // unavailable while composing (e.g. a reply finishes before /stop is sent).
  const shortcuts = direct || replyTo ? [] : [
    { name: 'new', description: t('sessions.new'), available: !guest && !newSessionOff, run: newSession },
    { name: 'stop', description: t('chat.stop'), available: running, run: stop },
    { name: 'status', description: t('nav.groupInfo'), available: true, run: openInfo },
    { name: 'history', description: t('conv.title'), available: true, run: openConversations },
    { name: 'search', description: t('chat.searchHistory'), available: canSearch, run: openSearch },
    { name: 'todos', description: t('check.todos'), available: true, run: openTodos },
  ]
  function runGroupCommand(line: string) {
    if (!line.startsWith('/')) return false
    const command = line.slice(1).toLowerCase()
    const action = shortcuts.find(c => c.name === command)
    if (!action) return false
    if (unknownKind) {
      toast(error || t('newGroup.loading'))
      return true
    }
    setText('')
    if (action.available) void action.run()
    else if (action.name === 'stop') toast(t('chat.nothingToStop'))
    else if (action.name === 'new' && guest) openInfo()
    else if (running) toast(t('group.retryBusy'))
    else if (sendsBusy || resetting || continuing) toast(t('conv.busy'))
    else toast(t('sessions.noMessages'))
    return true
  }

  const members = data?.group.members ?? []
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])
  // Reminders to confirm and to-dos, under the line that made them.
  const checksByMessage = useMemo(() => {
    const out = new Map<string, GroupCheck[]>()
    for (const c of data?.checks ?? []) {
      if (!c.messageId) continue
      out.set(c.messageId, [...(out.get(c.messageId) ?? []), c])
    }
    return out
  }, [data?.checks])
  // A bot asked another that had already answered twice this round: say so under the last line,
  // or the request in the chat looks ignored.
  const dropped = useMemo(() => {
    const last = data?.lastTurn
    const names = last?.droppedHandoffs ?? []
    const newest = data?.messages?.filter((m) => m.status !== 'queued').at(-1) ?? null
    if (!newest || newest.turnId !== last?.turnId) return null
    // The 2-hour limit: the bot answering then finished, and no new hand-off started.
    if (last?.timedOut) return t('group.timedOut')
    if (!names.length) return null
    return t('group.droppedHandoff', { names: names.join(', ') })
  }, [data?.lastTurn, data?.messages])
  // Open tasks, pinned under the header so they do not scroll away with the chat.
  const pinned = useMemo(() => pinnedTasks(data?.checks ?? []), [data?.checks])
  const toggleCheck = useCallback(
    async (c: GroupCheck, done: boolean) => {
      // Done is told to the group, with my name: the community rules first. Undoing it is not.
      if (done && !terms.allowed()) return
      try {
        await api.setGroupCheck(id, c.id, done)
        await load()
      } catch (e) {
        toast(errorMessage(e))
      }
    },
    [api, id, load, terms.allowed],
  )
  // The bot tapped above one of its messages: its menu is open.
  const [menuMember, setMenuMember] = useState<GroupMember | null>(null)
  // A bot that stayed silent, or was stopped before it wrote anything, is stored
  // as a 'silent' line with no text. Drawing it gave an empty bubble (real phone, 2026-10-31).
  const reversed = useMemo(
    () =>
      [
        ...(data?.messages ?? []),
        ...failedLocal,
        // Until the server's copy shows up (it can land before the upload's answer does).
        ...outgoing.filter((o) => !(data?.messages ?? []).some((m) => isMine(m) && (o.attachmentName ? m.attachmentName === o.attachmentName : m.content === o.content) && !o.knownIds.has(m.id))),
      ]
        // Lines waiting on the server for the bots go last, under the answers still coming.
        .sort((a, b) => Number(a.status === 'queued') - Number(b.status === 'queued') || a.createdAt.localeCompare(b.createdAt))
        .filter((m) => !(m.status === 'silent' && !m.content.trim() && !m.attachmentUrl))
        .concat(queue)
        .reverse(),
    [data, failedLocal, outgoing, queue],
  )
  const replyViewport = useVisibleReplies()
  const replyLinks = useMemo(() => groupReplyLinks(data?.messages ?? []), [data?.messages])
  const list = useRef<FlatList<GroupMessage>>(null)
  const [destination, setDestination] = useState<string | null>(null)
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const retryJump = useRef<(() => void) | null>(null)
  useEffect(() => () => {
    clearTimeout(jumpTimer.current)
    clearTimeout(highlightTimer.current)
    retryJump.current = null
  }, [id])
  const jumpTo = (messageId: string) => {
    clearTimeout(jumpTimer.current)
    clearTimeout(highlightTimer.current)
    const index = reversed.findIndex(message => message.id === messageId)
    if (index < 0) return
    setDestination(messageId)
    highlightTimer.current = setTimeout(() => setDestination(null), 1800)
    const reveal = (attempt: number) => {
      retryJump.current = null
      if (Platform.OS === 'web') {
        const node = document.getElementById(`group-message-${id}-${messageId}`)
        if (node) {
          node.focus({ preventScroll: true })
          const anchor = node.querySelector('[role="heading"], h1, h2, h3') ?? document.getElementById(`group-anchor-${id}-${messageId}`) ?? node
          anchor.scrollIntoView({ block: 'center', inline: 'nearest' })
          return
        }
      }
      if (attempt < 3) retryJump.current = () => reveal(attempt + 1)
      list.current?.scrollToIndex({ index, animated: false, viewPosition: 1 })
      if (Platform.OS === 'web' && retryJump.current) jumpTimer.current = setTimeout(retryJump.current, 140)
    }
    reveal(0)
  }
  // The chat's pictures swipe through in reading order: message ids oldest first.
  const galleryIds = useMemo(() => reversed.map((m) => m.id).reverse(), [reversed])
  const frontDoor = data?.group.frontDoor
  const speaking = data?.turn?.speaking ?? frontDoor ?? t('groups.aBot')
  const now = useNow(running ? 1_000 : 60_000)
  // How long the bots have been at it, so a slow answer reads as work, not a hang.
  const turnStart = useRef<number | null>(null)
  const serverStart = data?.turn?.startedAt ? Date.parse(data.turn.startedAt) : NaN
  if (running && Number.isFinite(serverStart)) turnStart.current = serverStart
  else if (running && turnStart.current === null) turnStart.current = Date.now()
  if (!running) turnStart.current = null
  const elapsed = turnStart.current === null ? 0 : Math.max(0, Math.floor((now.getTime() - turnStart.current) / 1000))
  const progress =
    elapsed >= 15
      ? t('group.replyingTime', { name: speaking, time: `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}` })
      : t('group.replying', { name: speaking })
  // What the bot being asked is doing right now (searching, reading a page…), as in a 1:1 chat.
  const steps = (running && data?.turn?.steps) || NO_STEPS
  const nowDoing = steps.filter((s) => !s.done).at(-1)
  // The other people in a shared group can be @mentioned too: that line goes to them (and is
  // pushed to them), and no bot answers it unless a bot is mentioned as well.
  const people = data?.group.people
  const mentionNames = useMemo(
    () => [
      ...members.map((m) => ({
        name: m.name,
        logo: m.logo,
        icon: m.icon,
        key: m.key,
        botType: m.key.split(':')[0],
        letter: m.avatarLetter,
        color: m.color,
        note: m.role === 'front_door' && members.length > 1 ? t('groupInfo.lead') : m.job ? (m.job.length > 28 ? `${m.job.slice(0, 27)}…` : m.job) : null,
      })),
      ...(people ?? [])
        .filter((x) => !x.me && !members.some((m) => m.name === x.name))
        .map((x) => ({ name: x.name, letter: x.name.slice(0, 1).toUpperCase(), color: '#db2777', note: t('group.mentionPerson') })),
    ],
    [members, people],
  )
  const textColor = useTextColor()
  const lead = members.find((m) => m.role === 'front_door') ?? null
  const desktopSplit = useDesktopSplit()
  const exportTitle = friend?.name ?? data?.group.name ?? t('group.fallbackName')
  const exportLines = useMemo(
    () => groupConversationLines(data?.group.id === id ? data.messages : []),
    [data, id],
  )

  // The message list, built once per change in what it shows, not on every letter typed in the
  // composer (see the same in app/chat/[key].tsx). Handlers are read through `live` when pressed.
  // Only the author the server stored (authorUserId), never senderUserId, which stands in the
  // owner for a line without one. A line whose author is unknown offers neither.
  const lineOptions = (m: GroupMessage) =>
    m.authorUserId && data?.group.id === id
      ? moderation.options({ userId: m.authorUserId, name: m.speakerName }, { groupId: id, messageId: m.id })
      : []
  const rulesAllowed = terms.allowed
  const live = useRef({ jumpTo, retry, replyFor, sendNow, cancelServerQueued, withdraw, toggleCheck, openConversations, lineOptions, rulesAllowed })
  live.current = { jumpTo, retry, replyFor, sendNow, cancelServerQueued, withdraw, toggleCheck, openConversations, lineOptions, rulesAllowed }
  const clock24 = use24HourClock()
  const groupName = data?.group.name
  const messageList = useMemo(
    () => (
    <FlatList
      ref={list}
      onScrollToIndexFailed={({ index, averageItemLength }) => {
        list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false })
        if (Platform.OS !== 'web' && retryJump.current) jumpTimer.current = setTimeout(retryJump.current, 140)
      }}
      keyboardShouldPersistTaps="handled"
      inverted
      viewabilityConfig={replyViewport.config}
      onViewableItemsChanged={replyViewport.changed}
      data={reversed}
      keyExtractor={(m) => m.id}
      contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 14 }}
      // Inverted: the footer sits above the oldest line, where the earlier conversation was.
      ListFooterComponent={
        previous ? (
          <Pressable onPress={() => live.current.openConversations()} accessibilityRole="button" style={[styles.prevLink, { backgroundColor: p.card, borderColor: p.border }]}>
            <Text style={{ color: p.primary, fontSize: 13 }}>{tn('conv.earlier', previous.count)} ›</Text>
          </Pressable>
        ) : undefined
      }
      ListHeaderComponent={
        !running && dropped ? (
          <Text style={{ color: p.secondary, fontSize: 12.5, marginTop: 8, marginHorizontal: 12, textAlign: 'center' }}>{dropped}</Text>
        ) : running ? (
          <View style={{ marginTop: 8, marginLeft: 4 }}>
            <Text style={{ color: p.secondary, fontSize: 13 }}>{progress}</Text>
            {steps.length ? (
              <View style={[styles.steps, { backgroundColor: p.botBubble, borderColor: p.border }]}>
                <WorkSteps steps={steps} spaced={false} />
              </View>
            ) : null}
            {elapsed >= 60 && members.length > 1 ? (
              <Text style={{ color: p.secondary, fontSize: 12, marginTop: steps.length ? 8 : 2 }}>{t('group.together')}</Text>
            ) : null}
          </View>
        ) : undefined
      }
      renderItem={({ item, index }) => {
        // With two people in a group, a person's line is only "mine" when I wrote it.
        const mine = isMine(item)
        const source = replyLinks.sourceOf.get(item.id)
        const latest = replyLinks.latestFor.get(item.id)
        const excerpt = latest && showReplyExcerpt(item.content, replyViewport.visible.has(latest.id))
        const m = item.speakerMemberId ? memberById.get(item.speakerMemberId) : undefined
        // Inverted list: the next index is the older message.
        const older = reversed[index + 1]
        const newDay = !older || dayKey(older.createdAt) !== dayKey(item.createdAt)
        // A run is one speaker: the person, or one member bot.
        const edges = groupEdges(older, item, reversed[index - 1], (x) => (isMine(x) ? 'user' : x.speakerKind === 'user' ? `u:${x.senderUserId ?? x.speakerName}` : `m:${x.speakerMemberId ?? x.speakerName}`))
        return (
          <View style={{ marginTop: edges.first ? 5 : 2 }}>
            {newDay ? <View style={{ marginBottom: 6 }}><DaySeparator label={dayLabel(item.createdAt, now)} /></View> : null}
            {latest && excerpt && (
              <ReplyContext author={latest.speakerName} time={(dayKey(latest.createdAt) !== dayKey(item.createdAt) ? dayLabel(latest.createdAt, now) + ' · ' : '') + clockTime(latest.createdAt)} content={latest.content} onOpen={() => live.current.jumpTo(latest.id)} />
            )}
            <View nativeID={`group-anchor-${id}-${item.id}`} />
            {!mine && edges.first && !direct ? (
              <Pressable
                style={[styles.speaker, { alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: p.botBubble, borderRadius: 12, paddingEnd: 6 }]}
                disabled={!m}
                onPress={() => m && setMenuMember(m)}
                accessibilityRole="button"
                accessibilityLabel={t('member.optionsFor', { name: item.speakerName })}
                hitSlop={{ top: 6, bottom: 4 }}
              >
                {item.speakerKind === 'bot'
                  ? <BotAvatar logo={m?.logo} icon={m?.icon} seed={m?.key} name={m?.name ?? item.speakerName} framework={m?.key.split(':')[0]} accent={m?.color} size={20} />
                  : <Avatar letter={item.speakerName.slice(0, 1).toUpperCase()} color="#64748b" size={20} />}
                <Text style={{ color: textColor(m?.color ?? p.secondary), fontSize: 13, marginLeft: 6, fontWeight: '700' }} numberOfLines={1}>
                  {item.speakerName}
                </Text>
                {m?.role === 'front_door' && members.length > 1 ? <LeadTag /> : null}
              </Pressable>
            ) : null}
            <Bubble
              quoteTitle={replyLinks.quoteTitle.get(item.id)}
              onOpenQuote={source ? () => live.current.jumpTo(source) : undefined}
              focusId={`group-message-${id}-${item.id}`} highlighted={destination === item.id}
              humanReply={item.speakerKind === 'user'}
              galleryId={item.id}
              mine={mine}
              botReply={item.speakerKind === 'bot'}
              text={item.content}
              attachmentUrl={item.attachmentUrl}
              attachmentName={item.attachmentName}
              failed={item.status === 'error'}
              typing={!mine && (item.status === 'pending' || item.status === 'streaming')}
              time={clockTime(item.createdAt)}
              onRetry={'seen' in item && !waitForReceipt(item as FailedSend) ? () => live.current.retry(item as FailedSend) : undefined}
              failureNotice={'seen' in item && waitForReceipt(item as FailedSend) ? t('error.sendInDoubt') : undefined}
              chatKey={!mine && m?.key.startsWith('instance:') ? m.key : undefined}
              fileGroup={id}
              localUri={
                'localUri' in item
                  ? (item.localUri as string)
                  : mine && item.attachmentName && item.turnId && sentTurnFiles.current.has(turnFileKey(item.turnId, item.attachmentName))
                    ? (sentTurnFiles.current.get(turnFileKey(item.turnId, item.attachmentName)) ?? null)
                    : (mine && item.attachmentName && outgoing.find((o) => item.attachmentName === o.attachmentName && !o.knownIds.has(item.id))?.localUri) || null
              }
              sending={outgoing.some((o) => o.id === item.id && !o.landed)}
              onReply={!item.id.startsWith('local-') && item.status !== 'pending' && item.status !== 'streaming' ? () => live.current.replyFor(item) : undefined}
              queued={
                mine && item.status === 'queued'
                  ? t('group.queuedFinish')
                  : mine && queue.some((q) => q.id === item.id)
                    ? waitForReceipt(item as QueuedSend)
                      ? t('error.sendInDoubt')
                      : (item as QueuedSend).failed
                      ? t('group.notSent', { reason: (item as QueuedSend).failed ?? '' })
                      : t('group.queuedFinish')
                    : null
              }
              onSendNow={mine && canSendNow && (item.status === 'queued' || queue.some((q) => q.id === item.id && !q.failed && !waitForReceipt(q))) ? () => void live.current.sendNow(item) : undefined}
              onCancel={() => (item.status === 'queued' ? void live.current.cancelServerQueued(item.id) : setQueue((q) => q.filter((x) => x.id !== item.id)))}
              onWithdraw={mine && isUuidLike(item.id) && item.status !== 'queued' && item.status !== 'pending' && item.status !== 'streaming' ? () => live.current.withdraw(item.id) : undefined}
              moderationOptions={reportableLine(item, mine) ? live.current.lineOptions(item) : undefined}
              // Retry is a send: the community rules first (it stays as it is until they are agreed).
              onRetryQueued={(item as QueuedSend).failed && !waitForReceipt(item as QueuedSend) ? () => { if (live.current.rulesAllowed()) setQueue((q) => q.map((x) => (x.id === item.id ? { ...beginReceipt(x), failed: undefined } : x))) } : undefined}
              mentions={mentionNames}
              groupFirst={edges.first}
              groupLast={edges.last}
              saveFrom={profile ? (mine ? t('friends.chatWith', { name: profile.name }) : profile.name) : mine || !item.speakerName ? (data?.group.name ?? t('group.fallbackName')) : `${item.speakerName} · ${data?.group.name ?? t('group.fallbackName')}`}
            />
            {latest && !excerpt ? (
              <ReplyContext author={latest.speakerName} time={(dayKey(latest.createdAt) !== dayKey(item.createdAt) ? dayLabel(latest.createdAt, now) + ' · ' : '') + clockTime(latest.createdAt)} onOpen={() => live.current.jumpTo(latest.id)} />
            ) : null}
            {checksByMessage.get(item.id)?.map((c) => <CheckCard key={c.id} check={c} onToggle={(c, done) => live.current.toggleCheck(c, done)} share={<TaskShareButton check={c} />} />)}
          </View>
        )
      }}
    />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canSendNow, reversed, replyLinks, replyViewport.visible, replyViewport.config, replyViewport.changed, now, p, previous, running, dropped, progress, steps, elapsed, members, memberById, direct, destination, id, outgoing, queue, mentionNames, profile, groupName, checksByMessage, clock24, moderation.blockedKey],
  )
  return (
    <DesktopChatShell kind={direct ? 'chats' : 'groups'} activeId={id}>
    <SafeAreaView style={{ flex: 1, backgroundColor: p.chatBg, overflow: 'hidden' }} edges={['top', 'bottom']}>
      <ChatHeader
        hideBack={desktopSplit}
        avatar={
          friend ? <PersonAvatar userId={friend.userId} name={friend.name} size={34} /> : unknownKind ? null : <GroupAvatar logo={data?.group.logo} icon={data?.group.icon} seed={data?.group.id} topicIcon={data?.group.topicIcon} name={data?.group.name ?? t('group.fallbackName')} count={members.length} size={34} />
        }
        title={friend ? friend.name : unknownKind ? '' : (data?.group.name ?? t('group.fallbackName'))}
        // The bots' names, unless the group's name already says them (all, or one of them).
        subtitle={
          goingOut
            ? sendingWord(outgoing.filter((o) => !o.landed).map((o) => o.attachmentName))
            : friend
            ? handleLine(friend.name, friend.handle) || undefined
            : running && data
            ? nowDoing
              ? `${speaking}: ${stepWords(nowDoing.label)}`
              : t('group.replying', { name: speaking })
            : data
            ? data.group.name === members.map((m) => m.name).join(', ') || members.some((m) => m.name === data.group.name)
              ? tn('groups.botCount', members.length)
              : members.map((m) => m.name).join(', ')
            : null
        }
        onPressTitle={unknownKind ? undefined : direct ? openFriendMenu : openInfo}
        // New chat sits left of the info icon, not in the bar's far corner, where it was easy to hit by mistake.
        beforeInfo={
          guest || direct || unknownKind ? null : <Pressable
            onPress={() => void newSession()}
            disabled={newSessionOff}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('sessions.new')}
            accessibilityState={{ disabled: newSessionOff }}
            style={[styles.newButton, newSessionOff && { opacity: 0.45 }]}
          >
            <Ionicons name="create-outline" size={23} color={p.primary} />
          </Pressable>
        }
        right={
          unknownKind ? null : direct ? (
            <ConversationActions key={conversationId ?? id} title={exportTitle} lines={exportLines} otherOptions={friendOptions} />
          ) : <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable onPress={openSearch} disabled={!canSearch} accessibilityRole="button"
            accessibilityLabel={t('chat.searchHistory')} accessibilityState={{ expanded: searchOpen, disabled: !canSearch }} style={[styles.newButton, !canSearch && { opacity: 0.45 }]}>
            <Ionicons name="search-outline" size={23} color={p.primary} />
          </Pressable>
          <Pressable
            onPress={openTodos}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('check.todos')}
            style={[styles.tasksButton, { backgroundColor: pinned.length ? p.chipActive : 'transparent' }]}
          >
            <Ionicons name="checkbox-outline" size={20} color={pinned.length ? p.onChipActive : p.primary} />
            {pinned.length > 0 ? (
              <Text style={{ color: p.onChipActive, fontSize: 12.5, fontWeight: '700', marginLeft: 4 }}>{pinned.length}</Text>
            ) : null}
          </Pressable>
          <ConversationActions key={conversationId ?? id} title={exportTitle} lines={exportLines} />
          </View>
        }
      />
      {searchOpen && data?.group.id === id && !direct && (
        <ChatSearch key={conversationId} conversationId={conversationId} groupId={id} members={members} name={data.group.name}
          onClose={() => setSearchScope(null)}
          showInChat={messageId => {
            if (!reversed.some(m => m.id === messageId)) return false
            setSearchScope(null)
            jumpTo(messageId)
            return true
          }} />
      )}
      <KeyboardAvoidingView style={{ flex: 1, overflow: 'hidden' }} behavior="padding">
        {error ? <Banner text={error} /> : null}
        {notice ? <Banner text={notice} /> : null}
        {offline.length > 0 ? (
          <View style={[styles.power, { backgroundColor: p.chip, borderColor: p.border }]}>
            {/* One box: a failed wake says why in place of the status, not in a second banner. */}
            <Text style={{ color: wakeError && !waking ? p.danger : p.text, flex: 1, fontSize: 14 }}>
              {wakeError && !waking ? wakeError : offlineText(offline, waking)}
            </Text>
            {guest ? null : waking || offlineStarting ? (
              <ActivityIndicator color={p.secondary} />
            ) : (
              <SmallButton
                primary
                label={wakeError ? t('common.tryAgain') : offline.every((m) => m.status === 'sleeping' || m.status === 'starting' || m.status === 'creating') ? t('chat.wake') : t('chat.turnOn')}
                onPress={() => void wakeAll()}
              />
            )}
          </View>
        ) : wakeError ? (
          <Banner text={wakeError} />
        ) : null}
        {pinned.length ? (
          <Pressable
            onPress={openTodos}
            accessibilityRole="button"
            accessibilityLabel={t('task.barLabel', { n: pinned.length })}
            style={({ pressed }) => [styles.taskBar, { backgroundColor: p.card, borderBottomColor: p.border, zIndex: 15 }, pressed && { opacity: 0.8 }]}
          >
            <Text style={{ fontSize: 13 }}>📌</Text>
            <Text style={{ flex: 1, color: p.text, fontSize: 13.5, marginLeft: 6 }} numberOfLines={1}>
              {pinned.slice(0, 3).map((c, i) => (
                <Text key={c.id}>
                  {i ? <Text style={{ color: p.secondary }}>{'  |  '}</Text> : null}
                  <Text style={{ fontWeight: '700' }}>{c.assignee?.me ? t('chat.you') : c.assignee?.name}</Text>
                  {`${t('task.sep')}${c.text}`}
                  {c.dueAt ? <Text style={{ color: isLate(c, now) ? p.danger : p.secondary }}>{` · ${dueText(c.dueAt, now)}`}</Text> : null}
                </Text>
              ))}
            </Text>
            <Text style={{ color: p.secondary, fontSize: 13, marginLeft: 6 }}>{pinned.length} ›</Text>
          </Pressable>
        ) : null}
        {/* Not ListEmptyComponent: Android draws it inside the inverted list upside down. */}
        {!data && !error ? (
          // Nothing saved on this device yet and the server has not answered: say it is loading, not an empty chat.
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <ActivityIndicator color={p.secondary} accessibilityLabel={t('common.loading')} />
          </View>
        ) : null}
        {data && reversed.length === 0 && !running && friend ? (
          <ChatIntro
            avatar={<PersonAvatar userId={friend.userId} name={friend.name} size={64} />}
            title={friend.name}
            subtitle={handleLine(friend.name, friend.handle) || undefined}
            hint={t('friends.introHint')}
          />
        ) : data && reversed.length === 0 && !running ? (
          <ChatIntro
            avatar={<GroupAvatar logo={data.group.logo} icon={data.group.icon} seed={data.group.id} topicIcon={data.group.topicIcon} name={data.group.name} count={members.length} size={64} />}
            title={data.group.name}
            subtitle={tn('groups.botCount', members.length)}
            hint={
              lead && members.length > 1
                ? t('group.introLead', { name: lead.name })
                : t('group.introNoLead')
            }
          >
            {previous ? (
              <View style={[styles.prevCard, { backgroundColor: p.card, borderColor: p.border }]}>
                <Text style={{ color: p.secondary, fontSize: 12.5 }}>
                  {t('conv.previous')} · {conversationRange(previous, now)} · {tn('conv.messages', previous.count)}
                </Text>
                {previous.preview ? (
                  <Text style={{ color: p.text, fontSize: 14.5, marginTop: 4 }} numberOfLines={2}>
                    “{previous.preview}”
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', marginTop: 10 }}>
                  {!guest ? (
                    <Pressable
                      onPress={() => void continueConversation(previous.id)}
                      disabled={continuing}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.prevMain, { backgroundColor: p.primary, opacity: continuing || pressed ? 0.75 : 1 }]}
                    >
                      {continuing ? <ActivityIndicator color={p.onPrimary} size="small" /> : <Text style={{ color: p.onPrimary, fontWeight: '700', fontSize: 14 }}>↩ {t('conv.continueLast')}</Text>}
                    </Pressable>
                  ) : null}
                  <Pressable onPress={openConversations} accessibilityRole="button" style={[styles.prevSide, { backgroundColor: p.chip }]}>
                    <Text style={{ color: p.text, fontSize: 14 }}>{t('conv.all')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
            <View style={{ alignSelf: 'stretch', marginTop: 12 }}>
              {members.map((mb) => (
                <StarterChip
                  key={mb.id}
                  left={<BotAvatar logo={mb.logo} icon={mb.icon} seed={mb.key} name={mb.name} framework={mb.key.split(':')[0]} accent={mb.color} size={30} />}
                  label={mb.job ? t('group.memberWithJob', { name: mb.name, job: mb.job }) : mb.name}
                  // The same tag its replies carry in the chat, so the list says which bot answers first.
                  after={mb.role === 'front_door' && members.length > 1 ? <LeadTag /> : undefined}
                  accessibilityLabel={mb.role === 'front_door' && members.length > 1 ? `${mb.name}, ${t('groupInfo.lead')}` : undefined}
                  onPress={() => setText(`@${mentionHandle(mb.name)} `)}
                />
              ))}
            </View>
          </ChatIntro>
        ) : (
        <GalleryProvider order={galleryIds}>
        <ChatWallpaper>
        <WheelFlip style={{ flex: 1, overflow: 'hidden' }}>
          {messageList}
        </WheelFlip>
        <SelectionLayer />
        </ChatWallpaper>
        </GalleryProvider>
        )}
        <MentionBar value={text} names={mentionNames} onPick={setText} />
        <MemberMenu
          groupId={id}
          member={menuMember}
          members={members}
          guest={guest}
          onMention={(handle) => setText((cur) => `${cur}${cur && !/\s$/.test(cur) ? ' ' : ''}@${handle} `)}
          onChanged={() => void load()}
          onClose={() => setMenuMember(null)}
          mayPublish={terms.allowed}
        />
        {verified && profile && !profile.canWrite && iBlocked ? (
          <View style={[styles.readOnly, { backgroundColor: p.card, borderTopColor: p.border }]}>
            <Text style={{ color: p.secondary, fontSize: 14 }}>{t('block.banner', { name: verified.name })}</Text>
            <SmallButton
              label={t('block.unblock')}
              onPress={() => void moderation.unblock(verified.userId, verified.name)}
              style={{ marginRight: 0, marginTop: 10, alignItems: 'center', paddingVertical: 10 }}
            />
          </View>
        ) : friend && !friend.canWrite ? (
          <View style={[styles.readOnly, { backgroundColor: p.card, borderTopColor: p.border }]}>
            <Text style={{ color: p.secondary, fontSize: 14 }}>{t('friends.readOnly', { name: friend.name })}</Text>
            <SmallButton
              label={t('friends.addAgain')}
              primary
              onPress={() => router.push({ pathname: '/friend', params: { id: friend.handle } })}
              style={{ marginRight: 0, marginTop: 10, alignItems: 'center', paddingVertical: 10 }}
            />
          </View>
        ) : (
        <Composer
          value={text}
          onChange={setText}
          onSend={send}
          commands={unknownKind ? undefined : shortcuts.filter(c => c.available)}
          localCommands
          onCommand={runGroupCommand}
          onStop={stop}
          running={running}
          sending={sending}
          placeholder={
            direct
              ? t('friends.messagePlaceholder')
              : (data?.group.people?.length ?? 0) > 1
              ? pending.length ? t('group.addMessagePlaceholderPeople') : t('group.messagePlaceholderPeople')
              : pending.length ? t('group.addMessagePlaceholder') : t('group.messagePlaceholder')
          }
          onAttach={attach}
          attachments={pending.map((f) => ({ uri: f.uri, name: f.name, isImage: isImageName(f.name) || f.type.startsWith('image/') }))}
          onRemoveAttachment={(i) => setPending((cur) => cur.filter((_, j) => j !== i))}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          canQueue
        />
        )}
        <AttachSheet
          visible={attachOpen}
          title={friend ? t('friends.sendTo', { name: friend.name }) : t('group.sendToGroup')}
          subtitle={t('group.attachSub')}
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
      <TextPrompt
        visible={friendMenu === 'rename'}
        title={t('friends.rename')}
        hint={t('friends.nicknameHint')}
        initial={profile?.nickname ?? ''}
        placeholder={profile?.name}
        maxLength={40}
        extra={profile?.nickname ? { label: t('friends.clearNickname'), onPress: () => void saveNickname(null) } : undefined}
        onSave={(name) => void saveNickname(name)}
        onClose={() => setFriendMenu(null)}
      />
      <ActionSheet visible={friendMenu === 'main'} title={friend?.name} options={friendOptions} cancel onClose={() => setFriendMenu((m) => (m === 'main' ? null : m))} />
      {moderation.element}
      {terms.element}
      <ActionSheet
        visible={friendMenu === 'remove'}
        title={friend ? t('friends.removeConfirm', { name: friend.name }) : undefined}
        subtitle={t('friends.removeNote')}
        subtitleLines={0}
        options={removeOptions}
        cancel
        onClose={() => setFriendMenu((m) => (m === 'remove' ? null : m))}
      />
      <ActionSheet
        visible={friendMenu === 'groups'}
        title={t('friends.addToGroup')}
        options={ownGroups.map((g) => ({ label: g.name, icon: 'people-outline' as const, onPress: () => void addToGroup(g) }))}
        cancel
        onClose={() => setFriendMenu((m) => (m === 'groups' ? null : m))}
      />
    </SafeAreaView>
    </DesktopChatShell>
  )
}

/** Marks the bot that answers messages that @mention nobody. */
/** Groups whose "New chat" request has not been answered yet; settles either way. */
const pendingResets = new Map<string, Promise<void>>()

function LeadTag() {
  const p = usePalette()
  return (
    <View style={[styles.lead, { borderColor: p.buttonBorder }]}>
      <Text style={{ color: p.secondary, fontSize: 11, fontWeight: '700' }}>{t('groupInfo.lead')}</Text>
    </View>
  )
}

function offlineText(offline: { name: string; status: string }[], waking: boolean): string {
  const starting = (st: string) => st === 'starting' || st === 'creating'
  if (waking || offline.every((m) => starting(m.status))) {
    return t(offline.length === 1 ? 'group.startingOne' : 'group.startingMany', { names: offline.map((m) => m.name).join(', ') })
  }
  if (offline.length === 1) {
    const m = offline[0]
    return t(m.status === 'sleeping' ? 'group.asleepOne' : 'group.offOne', { name: m.name })
  }
  return tn('group.notOn', offline.length, { names: offline.map((m) => m.name).join(', ') })
}

const styles = StyleSheet.create({
  readOnly: { paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth },
  replyLink: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, marginHorizontal: 6, marginTop: 2, borderRadius: 14 },
  newButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  tasksButton: { minWidth: 40, minHeight: 34, paddingHorizontal: 9, borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginLeft: 2 },
  prevCard: { alignSelf: 'stretch', marginTop: 14, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 12 },
  prevMain: { flex: 1, borderRadius: 999, paddingVertical: 8, alignItems: 'center', marginRight: 8 },
  prevSide: { borderRadius: 999, paddingVertical: 8, paddingHorizontal: 16, alignItems: 'center' },
  prevLink: { alignSelf: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, marginBottom: 10 },
  taskBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  speaker: { flexDirection: 'row', alignItems: 'center', marginBottom: 4, marginLeft: 2, maxWidth: '84%' },
  // Lined up with the reply bubbles: the header around it is inset 4 more than the list.
  steps: { marginTop: 8, marginLeft: -4, alignSelf: 'flex-start', maxWidth: '84%', borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, paddingHorizontal: 13, paddingVertical: 9 },
  lead: { marginLeft: 6, borderWidth: 1, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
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
