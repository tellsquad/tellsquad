import { ActionSheet } from './ActionSheet'
import { pinAction, PinMark, pinsFirst, toggleKey } from './listActions'
import { rightClick } from './rightClick'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
  AppState,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as Crypto from 'expo-crypto'
import { randomString, STATE_CHARSET } from './pkce'
import * as Clipboard from 'expo-clipboard'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useLocalSearchParams } from 'expo-router'
import * as Store from './secureStore'
import { launchAttempt, saveIndependentSession, endIndependentSession } from './sessionBoundary'
import { setIndependentAccount } from './share'
import { t } from './i18n'
import { downloadAttachment } from './independentFile'
import { AgentConnections } from './AgentConnections'
import { usePalette } from './theme'
import { setUpdateHold } from './updateHold'
import {
  account,
  accountKey,
  cloudOrigin,
  endpoint,
  Failure,
  request,
  restore,
  serverOrigin,
  moderationOf,
  type Account,
  type Blocked,
  type Moderation,
  type Room,
  type Listing,
  type Message,
  type Reading,
} from './independent'
import { cloudReportBody, reportOutcome, reviewerLine, TERMS_VERSION, termsState } from './moderation'
import { blockConfirm, personOptions, ReportSheet, reportSheetKey, useTermsGate, type ReportChoice } from './ModerationUi'

/** How to delete a Tellsquad Cloud account (tellsquad.com/privacy). */
const DELETE_ACCOUNT_URL = 'https://tellsquad.com/privacy#delete-account'

function Button({
  label,
  onPress,
  primary,
  disabled,
  icon,
}: {
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
  icon?: React.ComponentProps<typeof Ionicons>['name']
}) {
  const p = usePalette()
  const color = primary ? p.onPrimary : p.primary
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.button,
        { backgroundColor: primary ? p.primary : p.groupedBg, opacity: disabled || pressed ? 0.55 : 1 },
      ]}
    >
      {icon && <Ionicons name={icon} size={19} color={color} />}
      <Text style={{ fontSize: 16, fontWeight: '600', color, textAlign: 'center', flexShrink: 1 }}>{label}</Text>
    </Pressable>
  )
}

function Field({
  value,
  onChangeText,
  placeholder,
  email = false,
  max = 255,
  disabled = false,
}: {
  value: string
  onChangeText: (value: string) => void
  placeholder: string
  email?: boolean
  max?: number
  disabled?: boolean
}) {
  const p = usePalette()
  return (
    <TextInput
      style={[s.input, { color: p.text, borderColor: p.border, backgroundColor: p.card }]}
      placeholderTextColor={p.secondary}
      accessibilityLabel={placeholder}
      placeholder={placeholder}
      value={value}
      onChangeText={onChangeText}
      editable={!disabled}
      maxLength={max}
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType={email ? 'email-address' : 'default'}
    />
  )
}

function Page({
  children,
  title,
  subtitle,
  back,
  busy,
  error,
  root,
}: {
  children: ReactNode
  title: string
  subtitle: string
  back: () => void
  busy: boolean
  error: string
  root?: boolean
}) {
  const p = usePalette()
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View
          style={{
            flex: 1,
            width: '100%',
            maxWidth: 700,
            alignSelf: 'center',
            paddingHorizontal: 18,
            paddingBottom: 10,
            gap: 10,
          }}
        >
          {!root && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={back}
              style={{ alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center' }}
            >
              <Text style={{ color: p.primary, fontSize: 16 }}>‹ {t('common.back')}</Text>
            </Pressable>
          )}
          <Text numberOfLines={1} style={{ fontWeight: '700', fontSize: 29, color: p.text }}>
            {title}
          </Text>
          <Text selectable style={{ color: p.secondary, fontSize: 14 }}>
            {subtitle}
          </Text>
          {busy && <ActivityIndicator color={p.primary} />}
          {!!error && (
            <Text accessibilityRole="alert" style={{ color: p.danger }}>
              {error}
            </Text>
          )}
          {children}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

type Choice = 'start' | 'host' | 'email' | 'verify' | 'provider'
export function Access({ welcome }: { welcome: (buttons: ReactNode) => ReactNode }) {
  const { server } = useLocalSearchParams<{ server?: string }>()
  const preset = typeof server === 'string' ? server.slice(0, 255) : ''
  const [session, setSession] = useState<Account | null | undefined>()
  const [view, setView] = useState<Choice>(preset ? 'host' : 'start')
  const [input, setInput] = useState(preset)
  const [origin, setOrigin] = useState('')
  const [methods, setMethods] = useState<string[]>([])
  const [challenge, setChallenge] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const p = usePalette()
  useEffect(() => {
    let live = true
    Store.getItemAsync(accountKey)
      .then((raw) => {
        if (!live) return
        const saved = restore(raw)
        if (saved) {
          setIndependentAccount(true)
          setView('start')
          setInput('')
        }
        setSession(saved)
      })
      .catch(() => {
        if (live) {
          setSession(null)
          setError(t('error.server'))
        }
      })
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    if (preset && view === 'start' && session === null && !busy) {
      setInput(preset)
      setView('host')
    }
  }, [preset])
  useEffect(() => {
    setUpdateHold('independent', view !== 'start' || busy)
    return () => setUpdateHold('independent', false)
  }, [view, busy])
  const go = (next: Choice) => {
    setInput('')
    setError('')
    setView(next)
  }
  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(
        e instanceof Failure && e.status === 429
          ? t('access.limit')
          : view === 'verify' || view === 'provider'
            ? t('error.signInExpired')
            : t('access.failed'),
      )
    } finally {
      setBusy(false)
    }
  }
  const connect = (url: string) =>
    run(async () => {
      const host = serverOrigin(url)
      const info = await request(host, 'info')
      setOrigin(host)
      setMethods(info.providers)
      go('email')
    })
  const verify = () =>
    run(async () => {
      const [id, code] = view === 'provider' ? input.trim().split('.') : [challenge, input.trim()]
      if (view === 'verify' && !/^\d{8}$/.test(input.trim())) throw new Failure(400)
      if (!id || !code) throw new Failure(400)
      if (view === 'provider' && !/^[\w-]{43}\.[\w-]{43}$/.test(input.trim())) throw new Failure(400)
      const epoch = launchAttempt.epoch
      const result = await request(origin, 'verify', {
        id,
        code,
        ...(view === 'provider' ? { verifier: challenge } : {}),
      })
      const next = account(origin, result.token)
      try {
        await saveIndependentSession(next, epoch)
      } catch (e) {
        void request(next, 'logout').catch(() => {})
        throw e
      }
      setSession(next)
      go('start')
    })
  if (session === undefined) return <ActivityIndicator style={{ flex: 1 }} color={p.primary} />
  if (session)
    return (
      <Inbox
        session={session}
        exit={async () => {
          await endIndependentSession()
          setSession(null)
        }}
      />
    )
  if (view === 'start')
    return (
      <>
        {welcome(
          <View style={{ gap: 10, marginBottom: 10 }}>
            {!!error && <Text style={{ color: p.danger }}>{error}</Text>}
            <Button
              label="Tellsquad Cloud"
              primary
              icon="cloud-outline"
              disabled={busy}
              onPress={() => connect(cloudOrigin)}
            />
            <Button label={t('access.host')} icon="server-outline" disabled={busy} onPress={() => go('host')} />
            {busy && <ActivityIndicator color={p.primary} />}
          </View>,
        )}
      </>
    )
  return (
    <Page
      title={view === 'host' ? t('access.host') : origin === cloudOrigin ? 'Tellsquad Cloud' : 'Tellsquad'}
      subtitle={view === 'host' ? t('access.trust') : origin}
      error={error}
      busy={busy}
      back={() => go(view === 'verify' || view === 'provider' ? 'email' : 'start')}
    >
      <ScrollView contentContainerStyle={{ gap: 14, paddingTop: 14 }} keyboardShouldPersistTaps="handled">
        {view === 'host' && (
          <>
            <Field value={input} onChangeText={setInput} placeholder="https://chat.example.org" disabled={busy} />
            <Text selectable style={{ color: p.text }}>
              {input}
            </Text>
            <Button
              label={t('access.connect')}
              onPress={() => connect(input)}
              primary
              disabled={busy || !input.trim()}
            />
          </>
        )}
        {view === 'email' && (
          <>
            <Text style={{ color: p.text, fontSize: 16 }}>{t('access.emailHint')}</Text>
            <Field value={input} onChangeText={setInput} placeholder="you@example.org" email disabled={busy} />
            <Button
              label={t('access.send')}
              primary
              disabled={busy || !input.includes('@')}
              onPress={() =>
                run(async () => {
                  const { id } = await request(origin, 'email', { email: input.trim() })
                  setChallenge(id)
                  go('verify')
                })
              }
            />
            {(['google', 'github'] as const)
              .filter((x) => methods.includes(x))
              .map((provider) => (
                <Button
                  key={provider}
                  label={provider === 'google' ? 'Google' : 'GitHub'}
                  disabled={busy}
                  icon={provider === 'google' ? 'logo-google' : 'logo-github'}
                  onPress={() =>
                    run(async () => {
                      const verifier = randomString(43, STATE_CHARSET, Crypto.getRandomBytes)
                      const proof = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier)
                      setChallenge(verifier)
                      await Linking.openURL(origin + endpoint + '?provider=' + provider + '&challenge=' + proof)
                      go('provider')
                    })
                  }
                />
              ))}
          </>
        )}
        {(view === 'verify' || view === 'provider') && (
          <>
            <Text style={{ color: p.text, fontSize: 16 }}>
              {t(view === 'verify' ? 'access.check' : 'access.paste')}
            </Text>
            <Field value={input} onChangeText={setInput} placeholder={t('access.code')} disabled={busy} />
            <Button label={t('access.connect')} primary disabled={busy || !input.trim()} onPress={verify} />
          </>
        )}
      </ScrollView>
    </Page>
  )
}

function Inbox({ session, exit }: { session: Account; exit: () => Promise<void> }) {
  const p = usePalette()
  const [agents, setAgents] = useState(false)
  const [listing, setListing] = useState<Listing>()
  const [menu, setMenu] = useState<Room>()
  const [confirmLeave, setConfirmLeave] = useState<Room>()
  const [pins, setPins] = useState<{ key: string; ids: string[] }>()
  const user = listing?.user
  useEffect(() => {
    if (!user) return
    let live = true
    async function load() {
      const key = 'roomPins.' + await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, JSON.stringify([session.origin, user]))
      const ids = JSON.parse(await Store.getItemAsync(key) ?? '[]')
      if (live) setPins({ key, ids: Array.isArray(ids) ? ids : [] })
    }
    void load().catch(() => { if (live) setError(t('chats.pinFailed')) })
    return () => { live = false }
  }, [session.origin, user])
  const [room, setRoom] = useState<Room>()
  const [mode, setMode] = useState<Room['kind'] | 'join' | 'blocked'>()
  const [draft, setDraft] = useState('')
  const [inviteOpen, setInviteOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [secret, setSecret] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, reload] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const [rotate, setRotate] = useState(false)
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null)
  // Blocking, reporting and the community rules: only on a server whose info offers them.
  // What this server's info said: still loading, failed (asked again before anything it would
  // gate), legacy (a confirmed info without moderation: no rules, no Report/Block) or the links.
  const [capability, setCapabilityState] = useState<Moderation | 'legacy' | 'loading' | 'failed'>('loading')
  const capabilityNow = useRef(capability)
  const setCapability = (next: typeof capability) => {
    capabilityNow.current = next
    setCapabilityState(next)
  }
  const [infoRev, setInfoRev] = useState(0)
  // A failed info is asked again after a poll that worked, waiting longer after each failure.
  // One at a time: nothing cancels one on its way, and the next wait starts when it has answered.
  const infoRetry = useRef({ at: 0, wait: 0, asking: false })
  const askInfoAgain = (now: boolean) => {
    const r = infoRetry.current
    if (capabilityNow.current !== 'failed' || r.asking || (!now && Date.now() - r.at < r.wait)) return
    r.asking = true
    setInfoRev((n) => n + 1)
  }
  const retryInfo = () => askInfoAgain(false)
  const moderation = typeof capability === 'object' ? capability : null
  const [members, setMembers] = useState<string[]>([])
  const [canSend, setCanSend] = useState(true)
  const [blocked, setBlocked] = useState<Blocked[] | null>(null)
  const [blockedFailed, setBlockedFailed] = useState(false)
  const [blockedRev, setBlockedRev] = useState(0)
  const [lineMenu, setLineMenu] = useState<{ room: string; message: Message }>()
  const [peopleMenu, setPeopleMenu] = useState(false)
  const [personMenu, setPersonMenu] = useState<{ room: string; person: string }>()
  const [reporting, setReporting] = useState<{ room: string; person: string; seq?: number }>()
  const [confirmBlock, setConfirmBlock] = useState<string>()
  // Answers that arrive after a sign-out or a switch belong to the old account: dropped.
  const alive = useRef({ session, room, mounted: true })
  alive.current.room = room
  alive.current.session = session
  useEffect(() => {
    alive.current.mounted = true
    return () => {
      alive.current.mounted = false
    }
  }, [])
  const isCurrent = (asked: Account) => alive.current.mounted && alive.current.session === asked
  // Asked for each sign-in, and again (askInfoAgain) only when none is on its way, so the only
  // answer ever dropped is one for a sign-in that has ended.
  const infoSession = useRef<Account | null>(null)
  useEffect(() => {
    let on = true
    if (infoSession.current !== session) {
      infoSession.current = session
      infoRetry.current = { at: 0, wait: 0, asking: false }
    }
    infoRetry.current.asking = true
    if (capabilityNow.current !== 'failed') setCapability('loading')
    request(session, 'info')
      .then((info) => {
        if (!on) return
        infoRetry.current = { at: 0, wait: 0, asking: false }
        setCapability(moderationOf(info) ?? 'legacy')
      })
      .catch(() => {
        if (!on) return
        infoRetry.current = { at: Date.now(), wait: Math.min(Math.max(infoRetry.current.wait * 2, 4000), 120000), asking: false }
        setCapability('failed')
      })
    return () => {
      on = false
    }
  }, [session, infoRev])
  useEffect(() => {
    if (!moderation) return
    let on = true
    setBlockedFailed(false)
    request(session, 'blocks')
      .then((r) => {
        if (on) setBlocked(r.blocked)
      })
      .catch(() => on && setBlockedFailed(true))
    return () => {
      on = false
    }
  }, [moderation, session, blockedRev])
  const isBlocked = (person: string) => !!blocked?.some((b) => b.person === person)
  /** After a block or unblock the server confirmed: a refresh that then fails cannot undo it. */
  const markBlocked = (person: string, on: boolean) =>
    setBlocked((list) => {
      const rest = (list ?? []).filter((b) => b.person !== person)
      return on ? [...rest, { person, at: Date.now() }] : rest
    })
  const rules = useTermsGate(moderation ?? {})
  /**
   * The community rules before anything reaches other people, answered at once: a server without
   * them (legacy) never asks, and an account the list says agreed goes on. Otherwise the rules
   * open and the action does nothing; having agreed, the person taps again. While the server's
   * answer is not in yet it asks (agreeing again is harmless), and its info is asked for again.
   */
  const rulesOk = () => {
    const asked = session
    const known = capabilityNow.current
    if (known === 'legacy') return true
    if (known === 'failed') askInfoAgain(true)
    const user = listing?.user ?? ''
    return rules.allowed({
      key: 'cloud:' + asked.origin + ':' + user,
      current: () => isCurrent(asked),
      known: () => {
        const state = termsState(listing?.termsVersion)
        return !!user && 'accepted' in state && state.accepted === TERMS_VERSION
      },
      accept: async () => {
        try {
          await request(asked, 'terms', { version: TERMS_VERSION })
        } catch (e) {
          throw new Error(e instanceof Failure && e.status === 429 ? t('access.limit') : t('error.server'))
        }
      },
    })
  }
  useEffect(() => {
    setUpdateHold('independent-inbox', !!draft || !!secret || busy)
    return () => setUpdateHold('independent-inbox', false)
  }, [draft, secret, busy])
  const reset = () => {
    setMode(undefined)
    setRoom(undefined)
    setDraft('')
    setSecret('')
    setError('')
    setRotate(false)
    setLeaving(false)
    setMessages([])
    setMembers([])
    setCanSend(true)
    // Report and Block belong to the room they were opened in: nothing carries to the next one.
    setLineMenu(undefined)
    setPeopleMenu(false)
    setPersonMenu(undefined)
    setReporting(undefined)
    setConfirmBlock(undefined)
  }
  const fail = (e: unknown) => {
    if (e instanceof Failure && e.status === 401) {
      void exit().catch(() => setError(t('error.server')))
      return
    }
    if (room && e instanceof Failure && e.status === 404) {
      reset()
      setListing(undefined)
    }
    setError(
      e instanceof Failure && e.status === 429
        ? t('access.limit')
        : e instanceof Failure && [404, 409].includes(e.status)
          ? t('access.unavailable')
          : t('error.server'),
    )
  }
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function sync() {
      try {
        if (AppState.currentState === 'background') return
        if (room) {
          const res: Reading = await request(session, 'read', { room: room.id })
          if (live) {
            retryInfo()
            setMessages(res.messages)
            setInviteOpen(res.inviteOpen)
            setMembers(res.members ?? [])
            setCanSend(res.canSend !== false)
            if (room.kind !== 'bot' && (!res.inviteOpen || !res.inviteActive)) setSecret('')
          }
        } else {
          const res = await request(session, 'list')
          if (live) setListing(res)
          // The info ask failed earlier: try it again now the server answers (with backoff).
          if (live) retryInfo()
        }
      } catch (e) {
        if (live) fail(e)
      } finally {
        if (live) timer = setTimeout(sync, room ? 4000 : 12000)
      }
    }
    if (!mode && !busy) void sync()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [room, mode, refresh, session, busy])
  // A ref as well as the state: two taps before the next render (a Send while the rules check
  // is out) must not both run.
  const running = useRef(false)
  const run = async (fn: () => Promise<void>) => {
    if (busy || running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
      reload((x) => x + 1)
    } catch (e) {
      fail(e)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const signOut = () =>
    run(async () => {
      void request(session, 'logout').catch(() => {})
      await exit()
    })
  const open = (r: Room) => {
    reset()
    setRoom(r)
    setInviteOpen(r.inviteOpen === 1)
  }
  const options = {
    direct: t('access.direct'),
    group: t('nav.newGroup'),
    bot: t('nav.connectBot'),
    join: t('access.join'),
  }
  const block = (person: string) =>
    run(async () => {
      const asked = session
      await request(asked, 'block', { person })
      if (!isCurrent(asked)) return
      // Shown at once from the block's own answer; the list is then asked for again.
      markBlocked(person, true)
      setBlockedRev((n) => n + 1)
    })
  const unblock = (person: string) =>
    run(async () => {
      const asked = session
      await request(asked, 'unblock', { person })
      if (!isCurrent(asked)) return
      markBlocked(person, false)
      setBlockedRev((n) => n + 1)
    })
  const sendReport = async (choice: ReportChoice) => {
    if (!reporting) return
    const asked = session
    const target = reporting
    let answer: { blocked?: boolean }
    try {
      answer = await request(asked, 'report', cloudReportBody(target, choice))
    } catch (e) {
      throw new Error(e instanceof Failure && e.status === 429 ? t('report.tooMany') : t('friends.failed'))
    }
    const outcome = reportOutcome(choice.alsoBlock, answer)
    // Shown as blocked only when the server says the block was made.
    if (outcome === 'blocked' && isCurrent(asked)) {
      markBlocked(target.person, true)
      setBlockedRev((n) => n + 1)
    }
    return outcome
  }
  /** Report and Block (or Unblock) for one person, and for one of their lines. */
  const personRows = (room: string, person: string, seq?: number) =>
    personOptions(person, {
      ...(seq === undefined
        ? { report: () => setReporting({ room, person }) }
        : { reportMessage: () => setReporting({ room, person, seq }) }),
      ...(isBlocked(person) ? { unblock: () => void unblock(person) } : { block: () => setConfirmBlock(person) }),
    })
  const review = reviewerLine(session.origin === cloudOrigin, session.origin)
  const others = members.filter((x) => x !== listing?.user)
  // A direct chat the server made read-only: say so, and offer Unblock when it was my block.
  const blockedHere = room?.kind === 'direct' && !canSend ? others.find(isBlocked) : undefined
  const confirmSheet = confirmBlock ? blockConfirm(confirmBlock, () => void block(confirmBlock)) : null
  const reveal = (value: string) => {
    setCopied(false)
    setSecret(value)
  }
  const create = () =>
    run(async () => {
      // Joining, or making a room for people (it comes with an invite), brings in other people:
      // the community rules come first. A room for my own bot does not.
      if (mode !== 'bot' && !rulesOk()) return
      const result =
        mode === 'join'
          ? await request(session, 'join', { invite: draft.trim() })
          : await request(session, 'create', { title: draft.trim(), kind: mode! })
      reset()
      const next: Listing = await request(session, 'list')
      setListing(next)
      const selected = next.rooms.find((x) => x.id === result.room)
      if (selected) {
        open(selected)
        if (mode === 'bot' && selected.kind === 'bot') reveal(result.key)
        else if (mode !== 'join') reveal((await request(session, 'invite', { room: selected.id })).invite)
      }
    })
  const leave = (id: string) => run(async () => {
    await request(session, 'leave', { room: id })
    reset()
    setListing(undefined)
  })
  const togglePin = (id: string) => run(async () => {
    if (!pins || !listing) return setError(t('chats.pinFailed'))
    const current = new Set(listing.rooms.map(r => r.id))
    const ids = toggleKey(pins.ids, id).filter(key => current.has(key))
    try {
      await Store.setItemAsync(pins.key, JSON.stringify(ids))
      setPins({ ...pins, ids })
    } catch { setError(t('chats.pinFailed')) }
  })
  const back = room || mode ? reset : signOut
  return (
    <Page
      title={room?.title || (mode === 'blocked' ? t('block.title') : mode ? options[mode] : t('chats.title'))}
      subtitle={session.origin}
      busy={busy}
      error={error}
      back={back}
      root={!room && !mode}
    >
      {!room && !mode && (
        <>
          <ScrollView contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Button label={t('mcp.title')} icon="git-network-outline" disabled={busy || !listing} onPress={() => setAgents(true)} />
              {(Object.keys(options) as Array<keyof typeof options>).map((key) => (
                <Button
                  key={key}
                  label={options[key]}
                  primary={key === 'direct'}
                  disabled={busy || !listing}
                  onPress={() => {
                    reset()
                    setMode(key)
                  }}
                />
              ))}
            </View>
            {!listing && !error && <ActivityIndicator />}
            {listing?.rooms.length === 0 && (
              <Text style={{ color: p.secondary, marginTop: 18 }}>{t('access.empty')}</Text>
            )}
            {pinsFirst(listing?.rooms ?? [], r => !!pins?.ids.includes(r.id)).map((r) => (
              <Pressable
                key={r.id}
                accessibilityRole="button"
                disabled={busy}
                accessibilityHint={t('chats.longPress')}
                onLongPress={() => setMenu(r)} {...rightClick(() => setMenu(r))}
                onPress={() => open(r)}
                style={[s.row, { borderColor: p.border }]}
              >
                <View style={[s.avatar, { backgroundColor: p.chipActive }]}>
                  <Ionicons
                    name={
                      r.kind === 'bot'
                        ? 'hardware-chip-outline'
                        : r.kind === 'group'
                          ? 'people-outline'
                          : 'person-outline'
                    }
                    color={p.primary}
                    size={23}
                  />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text numberOfLines={1} style={{ color: p.text, fontSize: 17, fontWeight: '600' }}>
                    {r.title}
                  </Text>
                  <Text numberOfLines={1} style={{ color: p.secondary }}>
                    {r.preview || options[r.kind]}
                  </Text>
                </View>
                {pins?.ids.includes(r.id) && <PinMark />}
              </Pressable>
            ))}
          </ScrollView>
          <ActionSheet visible={!!menu} title={menu?.title} cancel onClose={() => setMenu(undefined)}
            options={menu ? [
              pinAction(!!pins?.ids.includes(menu.id), () => void togglePin(menu.id)),
              { label: t('list.leave'), icon: 'trash-outline', danger: true, onPress: () => setConfirmLeave(menu) },
            ] : []}
          />
          <ActionSheet visible={!!confirmLeave} title={confirmLeave?.title} subtitle={t('access.leaveHint')} subtitleLines={0}
            cancel onClose={() => setConfirmLeave(undefined)}
            options={confirmLeave ? [
              { label: t('list.leave'), icon: 'exit-outline', danger: true, onPress: () => void leave(confirmLeave.id) },
            ] : []}
          />
          {agents && listing && <AgentConnections source={{ session, rooms: listing.rooms }} close={() => setAgents(false)} />}
          {moderation ? (
            <Button label={t('block.title')} icon="ban-outline" disabled={busy || !listing} onPress={() => {
                reset()
                setMode('blocked')
                // Asked afresh on every open: a block made on another device shows up here.
                setBlockedRev((n) => n + 1)
              }} />
          ) : null}
          <Button label={t('settings.signOut')} onPress={signOut} disabled={busy} />
          {/* Google Play and the App Store require a way in from the app to delete an account made in it. */}
          {session.origin === cloudOrigin ? (
            <Button
              label={t('settings.linkDeleteAccount')}
              icon="trash-outline"
              onPress={() => void Linking.openURL(DELETE_ACCOUNT_URL).catch(() => {})}
            />
          ) : null}
        </>
      )}
      {mode === 'blocked' && (
        <ScrollView contentContainerStyle={{ gap: 10 }}>
          <Text style={{ color: p.secondary }}>{t('block.hint')}</Text>
          {blockedFailed ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: p.danger }}>{t('error.server')}</Text>
              <Button label={t('common.tryAgain')} disabled={busy} onPress={() => setBlockedRev((n) => n + 1)} />
            </View>
          ) : (
            blocked === null && <ActivityIndicator />
          )}
          {blocked?.length === 0 && <Text style={{ color: p.secondary }}>{t('block.empty')}</Text>}
          {blocked?.map((b) => (
            <View key={b.person} style={[s.row, { borderColor: p.border }]}>
              <Text selectable numberOfLines={1} style={{ flex: 1, color: p.text, fontSize: 16 }}>
                {b.person}
              </Text>
              <Button label={t('block.unblock')} disabled={busy} onPress={() => void unblock(b.person)} />
            </View>
          ))}
        </ScrollView>
      )}
      {mode && mode !== 'blocked' && (
        <ScrollView contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
          <Field
            value={draft}
            onChangeText={setDraft}
            disabled={busy}
            placeholder={mode === 'join' ? t('access.invite') : t('access.title')}
            max={64}
          />
          <Button label={options[mode]} primary onPress={create} disabled={busy || !draft.trim()} />
        </ScrollView>
      )}
      {room && (
        <>
          {leaving ? (
            <View style={{ gap: 6 }}>
              <Text style={{ color: p.danger }}>{t('access.leaveHint')}</Text>
              <Button
                label={t('access.leave')}
                disabled={busy}
                onPress={() => void leave(room.id)}
              />
              <Button label={t('common.cancel')} onPress={() => setLeaving(false)} />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 18 }}>
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => setLeaving(true)}>
                <Text style={{ color: p.danger, paddingVertical: 6 }}>{t('access.leave')}</Text>
              </Pressable>
              {moderation && room.kind !== 'bot' && others.length > 0 ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => setPeopleMenu(true)}>
                  <Text style={{ color: p.primary, paddingVertical: 6 }}>{t('moderation.people')}</Text>
                </Pressable>
              ) : null}
            </View>
          )}
          {!!secret ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: p.secondary }}>
                {room.kind === 'bot' ? t('access.key') : t('access.share')}
              </Text>
              <Text selectable style={{ color: p.text }}>
                {secret}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button
                  label={t(copied ? 'common.copied' : 'common.copy')}
                  onPress={() => void Clipboard.setStringAsync(secret).then(setCopied).catch(fail)}
                />
                <Button label={t('common.done')} onPress={() => setSecret('')} />
              </View>
            </View>
          ) : (
            room.owner === listing?.user &&
            (room.kind === 'bot' || inviteOpen) &&
            (room.kind === 'bot' ? (
              <Button
                label={t(rotate ? 'access.confirm' : 'access.replace')}
                disabled={busy}
                onPress={() => {
                  if (!rotate) {
                    setRotate(true)
                    return
                  }
                  void run(async () => {
                    reveal((await request(session, 'rotate', { room: room.id })).key)
                    setRotate(false)
                  })
                }}
              />
            ) : (
              <Button
                label={t('access.newInvite')}
                disabled={busy}
                onPress={() =>
                  run(async () => {
                    // An invite lets other people in: the community rules come first.
                    if (room.kind !== 'bot' && !rulesOk()) return
                    reveal((await request(session, 'invite', { room: room.id })).invite)
                  })
                }
              />
            ))
          )}
          <ScrollView
            ref={scroll}
            contentContainerStyle={{ gap: 9, paddingVertical: 10 }}
            onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
          >
            {messages.map((m) => {
              const mine = m.sender === listing?.user
              // Someone else's line (not a bot's): long press to report it or block them.
              const menu = moderation && !mine && m.sender !== 'bot' ? () => setLineMenu({ room: room.id, message: m }) : undefined
              return (
                <Pressable
                  key={m.seq}
                  disabled={!menu && !m.file}
                  onLongPress={menu}
                  {...(menu ? rightClick(menu) : {})}
                  delayLongPress={350}
                  style={{
                    alignSelf: mine ? 'flex-end' : 'flex-start',
                    backgroundColor: mine ? p.mineBubble : p.groupedBg,
                    borderRadius: 16,
                    maxWidth: '88%',
                    padding: 12,
                  }}
                >
                  <Text style={{ color: mine ? p.mineMeta : p.secondary, fontSize: 12 }}>
                    {m.sender} · {new Date(m.at).toLocaleTimeString()}
                  </Text>
                  <Text selectable style={{ fontSize: 16, color: mine ? p.onMine : p.text }}>
                    {m.body}
                  </Text>
                  {m.file && room.kind === 'direct' && (
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void run(() =>
                        downloadAttachment(session, room.id, m, () => isCurrent(session) && alive.current.room === room),
                      )}
                    >
                      <Text style={{ color: mine ? p.onMine : p.primary, paddingVertical: 10 }}>
                        {t('conversation.download')} · {m.file.name} ({Math.ceil(m.file.size / 1024)} KB)
                      </Text>
                    </Pressable>
                  )}
                </Pressable>
              )
            })}
          </ScrollView>
          {room.kind !== 'bot' && !canSend ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: p.secondary }}>
                {blockedHere ? t('block.banner', { name: blockedHere }) : t('block.readOnly')}
              </Text>
              {blockedHere ? <Button label={t('block.unblock')} disabled={busy} onPress={() => void unblock(blockedHere)} /> : null}
            </View>
          ) : (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Field
                value={draft}
                max={3000}
                disabled={busy}
                onChangeText={setDraft}
                placeholder={t('chat.messagePlaceholder')}
              />
            </View>
            <Button
              label={t('chat.send')}
              primary
              disabled={busy || !draft.trim()}
              onPress={() =>
                run(async () => {
                  // A message to other people: the community rules come first (asked once).
                  if (room.kind !== 'bot' && !rulesOk()) return
                  await request(session, 'send', { room: room.id, body: draft.trim() })
                  setDraft('')
                })
              }
            />
          </View>
          )}
          <ActionSheet
            visible={!!lineMenu}
            title={lineMenu?.message.sender}
            cancel
            onClose={() => setLineMenu(undefined)}
            options={lineMenu ? personRows(lineMenu.room, lineMenu.message.sender, lineMenu.message.seq) : []}
          />
          <ActionSheet
            visible={peopleMenu}
            title={t('moderation.people')}
            cancel
            onClose={() => setPeopleMenu(false)}
            options={others.map((person) => ({ label: person, icon: 'person-outline' as const, onPress: () => setPersonMenu({ room: room.id, person }) }))}
          />
          <ActionSheet
            visible={!!personMenu}
            title={personMenu?.person}
            cancel
            onClose={() => setPersonMenu(undefined)}
            options={personMenu ? personRows(personMenu.room, personMenu.person) : []}
          />
        </>
      )}
      <ReportSheet
        key={reportSheetKey(session.origin, listing?.user, reporting?.room, reporting?.person, reporting?.seq)}
        target={reporting ? { name: reporting.person, message: reporting.seq !== undefined, canBlock: !isBlocked(reporting.person) } : null}
        reviewer={t(review.key, review.vars)}
        onSend={sendReport}
        onClose={() => setReporting(undefined)}
      />
      <ActionSheet
        visible={!!confirmSheet}
        title={confirmSheet?.title}
        subtitle={confirmSheet?.subtitle}
        subtitleLines={0}
        options={confirmSheet?.options ?? []}
        cancel
        onClose={() => setConfirmBlock(undefined)}
      />
      {rules.element}
    </Page>
  )
}

const s = StyleSheet.create({
  input: {
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    minHeight: 48,
  },
  button: {
    minHeight: 46,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 13,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  avatar: { height: 46, width: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 15 },
})
