import { useEffect, useState } from 'react'
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import * as Crypto from 'expo-crypto'
import * as Device from 'expo-device'
import * as IntentLauncher from 'expo-intent-launcher'
import * as SecureStore from './secureStore'
import { FIRST_TELLSQUAD_VERSION, IS_LEGACY_APP, MOVED_TO_TELLSQUAD_KEY as MOVED_KEY, TELLSQUAD_ACTIVITY, TELLSQUAD_PACKAGE, isOlderVersion } from './appIdentity'
import { useAuth } from './auth'
import { challengeFromVerifier, randomString, VERIFIER_CHARSET } from './pkce'
import { FloatingBar, useAppUpdates } from './UpdatesProvider'
import { usePalette } from './theme'
import { t } from './i18n'

/**
 * Bot Inbox became Tellsquad on 2026-11-22 with a new Android package, so Tellsquad installs
 * beside the old app instead of over it. In the old app (Android) this offers the move:
 * install Tellsquad through the usual new-APK download, then open it already signed in.
 *
 * The sign-in goes over as a one-time code plus its PKCE verifier, sent only to Tellsquad's
 * own activity by its exact name (never a plain tellsquad:// link another app could claim).
 * Tellsquad redeems it, and the server then signs this app out.
 */

/** The old Android app is being offered Tellsquad (0.7.0 or newer), not an ordinary update. */
export function offersTellsquad(offered: string | null): boolean {
  return IS_LEGACY_APP && Platform.OS === 'android' && offered !== null && !isOlderVersion(offered, FIRST_TELLSQUAD_VERSION)
}

const NEW_TASK = 0x10000000 // Intent.FLAG_ACTIVITY_NEW_TASK: Tellsquad opens as its own app.

function sha256Base64(s: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, s, { encoding: Crypto.CryptoEncoding.BASE64 })
}

function launch(data?: string): Promise<boolean> {
  return IntentLauncher.startActivityAsync(data ? 'android.intent.action.VIEW' : 'android.intent.action.MAIN', {
    packageName: TELLSQUAD_PACKAGE,
    className: TELLSQUAD_ACTIVITY,
    flags: NEW_TASK,
    ...(data ? { data } : {}),
  }).then(
    () => true,
    // ActivityNotFoundException: Tellsquad is not installed (or is too old to have the activity).
    () => false,
  )
}

/** Opens Tellsquad signed in as this app's user. 'missing' when Tellsquad is not installed. */
export async function switchToTellsquad(handoff: (challenge: string, device: string | null) => Promise<{ code: string }>): Promise<'opened' | 'missing' | 'failed'> {
  const verifier = randomString(64, VERIFIER_CHARSET, Crypto.getRandomBytes)
  let code: string
  try {
    ;({ code } = await handoff(await challengeFromVerifier(verifier, sha256Base64), Device.deviceName ?? Device.modelName ?? null))
  } catch {
    // Signed out already (the move happened) or offline: still open Tellsquad if it is there.
    return (await launch()) ? 'opened' : 'missing'
  }
  const link = `tellsquad://handoff?code=${encodeURIComponent(code)}&verifier=${encodeURIComponent(verifier)}`
  // Written BEFORE the launch: once Tellsquad is in front, Android freezes this app, and a write
  // after the launch landed only after this app's sign-in screen had already read the flag.
  await SecureStore.setItemAsync(MOVED_KEY, '1').catch(() => undefined)
  if (await launch(link)) return 'opened'
  await SecureStore.deleteItemAsync(MOVED_KEY).catch(() => undefined)
  return 'missing'
}

/** Opens Tellsquad as it is (no sign-in passed). False when it is not installed. */
export const openTellsquad = () => launch()

/** The bar above the tabs in the old app while signed in. */
export function MoveBar({ onDismiss }: { onDismiss: () => void }) {
  const { api } = useAuth()
  const { progress, downloaded, download, message } = useAppUpdates()
  // Only the updater's failure is shown here; its usual "new version" line would hide the move.
  const failed = message === t('updates.downloadFailed') ? message : null
  const [note, setNote] = useState<string | null>(null)
  const busy = progress !== null && progress < 1
  const go = async () => {
    setNote(null)
    const r = await switchToTellsquad((c, d) => api.handoff(c, d))
    if (r === 'missing') download()
  }
  // A failed download or a refused installer says why (the updater's own message), also after a
  // finished download.
  const title = busy
    ? t('updates.downloading', { percent: Math.round((progress ?? 0) * 100) })
    : (note ?? failed ?? (downloaded ? t('move.installThenSwitch') : t('move.title')))
  return (
    <FloatingBar
      title={title}
      // Always try Tellsquad first: once it is installed this opens it, whatever the download did;
      // only when it is missing does this start (or reopen) the install.
      action={busy ? null : downloaded ? t('updates.install') : t('move.switch')}
      onAction={() => void go().catch(() => setNote(t('move.failed')))}
      dismissLabel={busy ? t('updates.background') : t('updates.later')}
      onDismiss={onDismiss}
    />
  )
}

/**
 * The old app's sign-in screen: after the move this app is signed out, so this says where the
 * bots went instead of asking to sign in again here.
 */
export function MoveCard() {
  const p = usePalette()
  const [missing, setMissing] = useState(false)
  // Only after a hand-off does this app know the person is signed in to Tellsquad; a fresh
  // install or an ordinary sign-out gets the plain "now Tellsquad" note instead.
  const [moved, setMoved] = useState(false)
  useEffect(() => {
    if (!IS_LEGACY_APP || Platform.OS !== 'android') return
    void SecureStore.getItemAsync(MOVED_KEY).then((v) => setMoved(v === '1')).catch(() => undefined)
  }, [])
  if (!IS_LEGACY_APP || Platform.OS !== 'android') return null
  return (
    <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }]}>
      <Text style={[styles.title, { color: p.text }]}>{t('move.cardTitle')}</Text>
      <Text style={[styles.body, { color: p.secondary }]}>{missing ? t('move.cardMissing') : moved ? t('move.cardBody') : t('move.cardBodyNew')}</Text>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={() => void openTellsquad().then((ok) => setMissing(!ok))}
          style={[styles.btn, { backgroundColor: p.primary }]}
        >
          <Text style={{ color: p.onPrimary, fontWeight: '600', fontSize: 15 }}>{t('move.open')}</Text>
        </Pressable>
        {moved && (
          <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} style={[styles.btn, { borderColor: p.border, borderWidth: StyleSheet.hairlineWidth }]}>
            <Text style={{ color: p.text, fontSize: 15 }}>{t('move.uninstall')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 16, marginBottom: 20 },
  title: { fontSize: 17, fontWeight: '700', marginBottom: 6 },
  body: { fontSize: 15, lineHeight: 21, marginBottom: 14 },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  btn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
})
