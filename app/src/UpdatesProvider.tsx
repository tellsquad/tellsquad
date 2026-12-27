import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Updates from 'expo-updates'
import { API_BASE_URL } from './config'
import { downloadApk, openInstaller } from './installApk'
import { t } from './i18n'
import { installedVersion } from '../modules/share-intake'
import { MoveBar, offersTellsquad } from './MoveToTellsquad'
import { checkAndFetch, newerApk, shouldAutoCheck, versionLabel, type ApkRelease, type CheckOutcome, type UpdatesModule } from './updateLogic'
import { usePalette } from './theme'
import { updateHeld } from './updateHold'
import { pushOpenedSince } from './pushOpened'
import { IS_PLAY_BUILD } from './distribution'

/**
 * When the app last opened or came back from the background; an update found within
 * APPLY_AT_LAUNCH_MS of it is applied at once. Coming back counts as opening: an iPhone
 * keeps the app alive for days, so its first start alone almost never came round again.
 */
let openedAt = Date.now()
const APPLY_AT_LAUNCH_MS = 15_000
/** On coming back with an update downloaded: long enough for a tapped notification to arrive first. */
const RETURN_SWITCH_DELAY_MS = 1_000

export type UpdateStatus = 'idle' | 'checking' | 'ready' | 'up-to-date' | 'new-apk' | 'error' | 'disabled'

interface UpdatesState {
  /** "App version 0.1.0 (a1b2c3d4)" */
  label: string
  status: UpdateStatus
  /** Plain-words result of the last manual check, or a new APK found by any check. */
  message: string | null
  /** How much of a new APK has arrived (0 to 1); null when none is downloading. */
  progress: number | null
  /** The new APK is on the phone, waiting for Install (it finished while the bar was hidden). */
  downloaded: boolean
  /** The newer APK on offer (status 'new-apk'), e.g. "0.7.0"; null otherwise and on the Mac. */
  offered: string | null
  checkNow: () => Promise<void>
  restart: () => Promise<void>
  download: () => void
}

// In Expo Go, a dev client or `expo start`, expo-updates is off (isEnabled false) or the
// calls reject in dev mode; treat both as disabled so nothing ever throws there.
const ENABLED = !__DEV__ && Updates.isEnabled

const updatesModule: UpdatesModule = {
  isEnabled: ENABLED,
  checkForUpdateAsync: () => Updates.checkForUpdateAsync(),
  fetchUpdateAsync: () => Updates.fetchUpdateAsync(),
}

// The APK's own version, not the runtime version (0.5.1 APKs share runtime 0.5.0) or the
// update's config (an update published from 0.5.1 says 0.5.1 on a 0.5.0 phone).
const appVersion = installedVersion(Updates.runtimeVersion)

// Never on the Google Play build: Play forbids updating outside Play (src/distribution.ts).
const findNewerApk = () =>
  Platform.OS === 'android' && !IS_PLAY_BUILD ? newerApk(API_BASE_URL, appVersion) : Promise.resolve(null)

const currentLabel = () =>
  versionLabel({
    appVersion,
    updateId: Updates.updateId,
    updatedAt: Updates.createdAt,
    isEnabled: ENABLED,
    isEmbeddedLaunch: Updates.isEmbeddedLaunch,
  })

const Ctx = createContext<UpdatesState>({
  label: '',
  status: 'disabled',
  message: null,
  progress: null,
  downloaded: false,
  offered: null,
  checkNow: async () => {},
  restart: async () => {},
  download: () => undefined,
})

export function useAppUpdates(): UpdatesState {
  return useContext(Ctx)
}

function PhoneUpdatesProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus>(ENABLED ? 'idle' : 'disabled')
  const [message, setMessage] = useState<string | null>(null)
  const [bannerDismissed, setBannerDismissed] = useState(false)
  const apk = useRef<ApkRelease | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [downloaded, setDownloaded] = useState<{ uri: string; version: string } | null>(null)
  // Hidden with "In background" while downloading: then the finished download waits for Install.
  const hiddenRef = useRef(false)
  hiddenRef.current = bannerDismissed
  const downloadingRef = useRef(false)

  /** A failed check keeps what an earlier one found, so Download never goes dead. */
  const offerApk = useCallback(async (): Promise<'offered' | 'current' | 'failed' | 'superseded'> => {
    const found = await findNewerApk()
    // An update downloaded meanwhile: its Restart comes first.
    if (ready.current) return 'superseded'
    if (found && found !== 'failed') apk.current = found
    if (apk.current) {
      setStatus('new-apk')
      setMessage(t('updates.apkOut', { version: apk.current.version }))
      return 'offered'
    }
    return found === 'failed' ? 'failed' : 'current'
  }, [])
  const lastCheckAt = useRef<number | null>(null)
  const inFlight = useRef<Promise<CheckOutcome> | null>(null)
  // Once an update is downloaded there is nothing more to check until the app restarts.
  const ready = useRef(false)

  /** One check at a time: a manual tap during a silent check waits for that same check. */
  const runCheck = useCallback((): Promise<CheckOutcome> => {
    if (!inFlight.current) {
      lastCheckAt.current = Date.now()
      inFlight.current = checkAndFetch(updatesModule).finally(() => {
        inFlight.current = null
      })
    }
    return inFlight.current
  }, [])

  /**
   * Switch to the downloaded update now that the app has just opened, but not within the
   * first second (a tapped notification arrives just after) and not if one was tapped, the
   * app left again, or work is held: then the "Update ready" bar, and the next return.
   */
  const switchSoon = useCallback(() => {
    const since = openedAt
    setTimeout(() => {
      if (openedAt !== since || pushOpenedSince(since) || updateHeld() || AppState.currentState !== 'active') return setStatus('ready')
      void Updates.reloadAsync().catch(() => setStatus('ready'))
    }, Math.max(0, since + RETURN_SWITCH_DELAY_MS - Date.now()))
  }, [])

  const silentCheck = useCallback(async () => {
    if (!ENABLED || ready.current) return
    if (!shouldAutoCheck(lastCheckAt.current, Date.now())) return
    const outcome = await runCheck()
    if (outcome.kind === 'ready') {
      ready.current = true
      // Found while the app is still opening: switch now, before the person has
      // started anything, instead of asking for a restart on the first screen.
      if (Date.now() - openedAt < APPLY_AT_LAUNCH_MS) {
        switchSoon()
        return
      }
      setStatus('ready')
    } else if (outcome.kind === 'up-to-date') {
      await offerApk()
    }
    // Silent: an offline launch or a failed check shows nothing.
  }, [runCheck, offerApk, switchSoon])

  useEffect(() => {
    void silentCheck()
    // iOS comes back through inactive (background, inactive, active): remember the trip.
    let away = false
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') away = true
      const back = s === 'active' && away
      if (s === 'active') away = false
      if (s === 'active') {
        if (back) {
          openedAt = Date.now()
          // Downloaded earlier and not yet switched to (iOS freezes the app as it leaves, so
          // the switch below rarely gets to run there): switch now, before anything is started.
          // Not when a notification was tapped to come back: its chat opens instead, and the
          // switch waits for the next time (the tap would be lost in the restart).
          if (ready.current) {
            switchSoon()
            return
          }
        }
        void silentCheck()
      }
      // Leaving the app is the moment nobody sees a restart: switch to the downloaded
      // update then. A sign-in in progress survives it (its state is in SecureStore).
      else if (s === 'background' && ready.current && !updateHeld()) void Updates.reloadAsync().catch(() => undefined)
    })
    return () => sub.remove()
  }, [silentCheck, switchSoon])

  const checkNow = useCallback(async () => {
    if (!ENABLED) {
      setMessage(t('updates.off'))
      return
    }
    if (ready.current) {
      setStatus('ready')
      setMessage(t('updates.ready'))
      setBannerDismissed(false)
      return
    }
    setStatus('checking')
    setMessage(null)
    const outcome = await runCheck()
    switch (outcome.kind) {
      case 'ready':
        ready.current = true
        setStatus('ready')
        setMessage(t('updates.ready'))
        setBannerDismissed(false)
        break
      case 'up-to-date':
        switch (await offerApk()) {
          case 'offered':
            // The row has its own Download, and the banner would sit on top of it.
            break
          case 'current':
            setStatus('up-to-date')
            setMessage(t('updates.upToDate'))
            break
          case 'failed':
            setStatus('error')
            setMessage(t('updates.checkFailed'))
            break
        }
        break
      case 'error':
        setStatus('error')
        setMessage(outcome.message)
        break
      case 'disabled':
        setStatus('disabled')
        setMessage(t('updates.off'))
        break
    }
  }, [runCheck, offerApk])

  const restart = useCallback(async () => {
    try {
      await Updates.reloadAsync()
    } catch {
      setMessage(t('updates.restartFailed'))
    }
  }, [])

  const download = useCallback(() => {
    const release = apk.current
    // Only the release still on offer: a newer one found since is downloaded afresh.
    if (downloaded && downloaded.version === release?.version) {
      setBannerDismissed(false)
      void openInstaller(downloaded.uri).catch(() => setMessage(t('updates.downloadFailed')))
      return
    }
    if (!release || downloadingRef.current) return
    setDownloaded(null)
    downloadingRef.current = true
    setMessage(null)
    setProgress(0)
    void downloadApk(release.url, release.version, setProgress)
      .then(async (uri) => {
        if (hiddenRef.current) {
          // Went on in the background: bring the bar back to ask, rather than the installer jumping up.
          setDownloaded({ uri, version: release.version })
          setBannerDismissed(false)
          return
        }
        await openInstaller(uri)
      })
      .catch(() => setMessage(t('updates.downloadFailed')))
      .finally(() => {
        downloadingRef.current = false
        setProgress(null)
      })
  }, [downloaded])

  const value = useMemo<UpdatesState>(
    () => ({
      label: currentLabel(),
      status,
      message,
      progress,
      downloaded: downloaded !== null && downloaded.version === apk.current?.version,
      offered: status === 'new-apk' ? (apk.current?.version ?? null) : null,
      checkNow,
      restart,
      download,
    }),
    [status, message, progress, downloaded, checkNow, restart, download],
  )

  const banner = useMemo(
    () => ({ visible: (status === 'ready' || status === 'new-apk') && !bannerDismissed, dismiss: () => setBannerDismissed(true) }),
    [status, bannerDismissed],
  )

  return (
    <Ctx.Provider value={value}>
      <BannerCtx.Provider value={banner}>{children}</BannerCtx.Provider>
    </Ctx.Provider>
  )
}

const BannerCtx = createContext<{ visible: boolean; dismiss: () => void }>({ visible: false, dismiss: () => undefined })

/** The Mac app's own updater (bot-inbox-desktop/updater.js); absent on phones and in a browser tab. */
interface DesktopUpdates {
  version(): Promise<string | null>
  check(): Promise<{ status: 'ready' | 'none' | 'error'; version?: string }>
  restart(): Promise<boolean>
  onReady(fn: (version: string) => void): () => void
}

const desktopUpdates: DesktopUpdates | null =
  Platform.OS === 'web' ? ((globalThis as { botInboxDesktop?: { updates?: DesktopUpdates } }).botInboxDesktop?.updates ?? null) : null

/**
 * Bot Inbox for Mac: its screens are built into the app, so the phone's over-the-air updates
 * never reach it. The Mac app downloads a whole new version by itself and swaps it in on
 * Restart (or when quit); this shows that through the same Settings row and Restart bar.
 */
function DesktopUpdatesProvider({ updates, children }: { updates: DesktopUpdates; children: React.ReactNode }) {
  const [version, setVersion] = useState<string | null>(null)
  const [status, setStatus] = useState<UpdateStatus>('idle')
  const [message, setMessage] = useState<string | null>(null)
  const [bannerDismissed, setBannerDismissed] = useState(false)

  useEffect(() => {
    void updates.version().then(setVersion).catch(() => undefined)
    return updates.onReady(() => {
      setStatus('ready')
      setMessage(t('updates.ready'))
      setBannerDismissed(false)
    })
  }, [updates])

  const checkNow = useCallback(async () => {
    setStatus('checking')
    setMessage(null)
    const r = await updates.check().catch(() => ({ status: 'error' as const }))
    if (r.status === 'ready') {
      setStatus('ready')
      setMessage(t('updates.ready'))
      setBannerDismissed(false)
    } else if (r.status === 'none') {
      setStatus('up-to-date')
      setMessage(t('updates.upToDate'))
    } else {
      setStatus('error')
      setMessage(t('updates.checkFailed'))
    }
  }, [updates])

  const restart = useCallback(async () => {
    const ok = await updates.restart().catch(() => false)
    if (!ok) setMessage(t('updates.restartFailed'))
  }, [updates])

  const value = useMemo<UpdatesState>(
    () => ({
      label: t('update.versionDesktop', { version: version ?? '?' }),
      status,
      message,
      progress: null,
      downloaded: false,
      offered: null,
      checkNow,
      restart,
      download: () => undefined,
    }),
    [version, status, message, checkNow, restart],
  )
  const banner = useMemo(() => ({ visible: status === 'ready' && !bannerDismissed, dismiss: () => setBannerDismissed(true) }), [status, bannerDismissed])
  return (
    <Ctx.Provider value={value}>
      <BannerCtx.Provider value={banner}>{children}</BannerCtx.Provider>
    </Ctx.Provider>
  )
}

export function UpdatesProvider({ children }: { children: React.ReactNode }) {
  return desktopUpdates ? <DesktopUpdatesProvider updates={desktopUpdates}>{children}</DesktopUpdatesProvider> : <PhoneUpdatesProvider>{children}</PhoneUpdatesProvider>
}

/**
 * The "Update ready" bar. Rendered by the root layout only once signed in: on the
 * sign-in screen it covered the Sign in button, the first thing a new user needs.
 */
export function UpdateBannerHost() {
  const { visible, dismiss } = useContext(BannerCtx)
  const { status, progress, downloaded, offered, restart, download } = useAppUpdates()
  if (!visible) return null
  // The old Bot Inbox app, offered Tellsquad (a separate app): moving over, not an update.
  if (status === 'new-apk' && offersTellsquad(offered)) return <MoveBar onDismiss={dismiss} />
  const busy = progress !== null && progress < 1
  return status === 'new-apk' ? (
    <UpdateBanner
      title={
        downloaded
          ? t('updates.downloaded')
          : progress === null
            ? t('updates.newVersion')
            : progress >= 1
              ? t('updates.opening')
              : t('updates.downloading', { percent: Math.round(progress * 100) })
      }
      action={downloaded ? t('updates.install') : progress === null ? t('updates.update') : null}
      onAction={download}
      // While downloading, hiding the bar lets it carry on in the background.
      dismissLabel={busy ? t('updates.background') : undefined}
      onDismiss={dismiss}
    />
  ) : (
    <UpdateBanner title={t('updates.readyTitle')} action={t('updates.restart')} onAction={() => void restart()} onDismiss={dismiss} />
  )
}

function UpdateBanner({ title, action, onAction, dismissLabel, onDismiss }: { title: string; action: string | null; onAction: () => void; dismissLabel?: string; onDismiss: () => void }) {
  return <FloatingBar title={title} action={action} onAction={onAction} dismissLabel={dismissLabel ?? t('updates.later')} onDismiss={onDismiss} />
}

/**
 * Small, non-blocking bar floating ABOVE the tab bar / chat composer, inside
 * {@link FloatingBars}. Not at the top: there it covered the chat header's Back
 * button (Codex review). Here it only overlaps the bottom of a list.
 */
export function FloatingBar({
  title,
  action,
  onAction,
  dismissLabel,
  onDismiss,
}: {
  title: string
  action: string | null
  onAction: () => void
  dismissLabel: string
  onDismiss: () => void
}) {
  const p = usePalette()
  return (
    <View style={[styles.bar, { backgroundColor: p.card, borderColor: p.border }]}>
      <Text style={{ color: p.text, fontSize: 14, flex: 1 }} numberOfLines={2}>{title}</Text>
      {action ? (
        <Pressable onPress={onAction} accessibilityRole="button" style={[styles.restart, { backgroundColor: p.primary }]}>
          <Text style={{ color: p.onPrimary, fontWeight: '600', fontSize: 14 }}>{action}</Text>
        </Pressable>
      ) : null}
      <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel={dismissLabel} hitSlop={10} style={{ marginLeft: 10 }}>
        <Text style={{ color: p.secondary, fontSize: 14 }}>{dismissLabel}</Text>
      </Pressable>
    </View>
  )
}

/** Where the floating bars stack, one above another, so two never cover each other. */
export function FloatingBars({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: insets.bottom + BANNER_BOTTOM_OFFSET }]}>
      {children}
    </View>
  )
}

// Clears the tab bar (~50) and the chat composer (~56) on every screen.
const BANNER_BOTTOM_OFFSET = 72

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: 8 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    paddingLeft: 14,
    paddingRight: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  restart: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
})
