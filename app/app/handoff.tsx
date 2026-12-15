import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import { launchAttempt } from '../src/sessionBoundary'
import { useAuth } from '../src/auth'
import { API_BASE_URL, IS_OFFICIAL_SERVER } from '../src/config'
import { usePalette } from '../src/theme'
import { t } from '../src/i18n'

/**
 * tellsquad://handoff?code=..&verifier=.. — the old Bot Inbox app on this phone passing its
 * sign-in over (src/MoveToTellsquad.tsx). Any app or web page could open such a link with a code
 * for ITS OWN account, so the code is only looked at (/api/mobile/handoff/peek) until the person
 * sees which account it is and says yes. Only then is it redeemed, the token saved, and after
 * that Bot Inbox signed out (/api/mobile/handoff/complete); a failure before that point leaves
 * Bot Inbox signed in. "Not my account" leaves the code unused.
 */
export default function Handoff() {
  const params = useLocalSearchParams<{ code?: string; verifier?: string }>()
  const { status, api, adoptToken } = useAuth()
  const p = usePalette()
  const [pending, setPending] = useState<{ code: string; verifier: string; email: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const { code, verifier } = params
    // Already signed in here, or a link without a sign-in: keep what is there.
    // A hand-off carries a code for the official server: a build for another server never sends it on.
    if (!IS_OFFICIAL_SERVER || status === 'signedIn' || typeof code !== 'string' || typeof verifier !== 'string') {
      router.replace('/')
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/mobile/handoff/peek`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code }),
        })
        const who = res.ok ? ((await res.json()) as { account?: string }).account : null
        if (!who) throw new Error('peek')
        if (!cancelled) setPending({ code, verifier, email: who })
      } catch {
        if (!cancelled) router.replace({ pathname: '/sign-in', params: { error: t('error.signInExpired') } })
      }
    })()
    return () => {
      cancelled = true
    }
    // Once, for the link that opened this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const accept = async () => {
    if (!pending) return
    const epoch = launchAttempt.epoch
    setBusy(true)
    try {
      const { token, handoff_session } = await api.exchangeCode(pending.code, pending.verifier)
      await adoptToken(token, epoch)
      if (handoff_session) {
        // Best effort: if this fails the old app simply stays signed in too.
        void fetch(`${API_BASE_URL}/api/mobile/handoff/complete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ session_id: handoff_session }),
        }).catch(() => undefined)
      }
      router.replace('/')
    } catch {
      router.replace({ pathname: '/sign-in', params: { error: t('error.signInExpired') } })
    }
  }

  // Not this person's account: the code is left unused and expires; Bot Inbox stays signed in.
  const decline = () => router.replace('/sign-in')

  if (!pending) {
    return (
      <View style={[styles.center, { backgroundColor: p.bg }]}>
        <ActivityIndicator />
      </View>
    )
  }
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: p.bg }]}>
      <View style={styles.center}>
        <Text style={[styles.title, { color: p.text }]}>{t('handoff.title')}</Text>
        <Text style={[styles.body, { color: p.secondary }]}>{t('handoff.body', { account: pending.email })}</Text>
      </View>
      <View style={styles.bottom}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void accept()} style={[styles.button, { backgroundColor: p.primary, opacity: busy ? 0.7 : 1 }]}>
          <Text style={[styles.buttonText, { color: p.onPrimary }]}>{t('handoff.continue')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={decline} style={styles.secondary}>
          <Text style={{ color: p.secondary, fontSize: 16 }}>{t('handoff.notMe')}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 24 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 12, textAlign: 'center' },
  body: { fontSize: 16, textAlign: 'center', lineHeight: 22 },
  bottom: { paddingBottom: 24 },
  button: { minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  secondary: { alignItems: 'center', paddingVertical: 14 },
})
