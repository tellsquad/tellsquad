import { useState } from 'react'
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useAuth } from '../src/auth'
import { API_BASE_URL } from '../src/config'
import { usePalette } from '../src/theme'
import { t } from '../src/i18n'
import { MoveCard } from '../src/MoveToTellsquad'

export default function SignIn() {
  const { signIn } = useAuth()
  const p = usePalette()
  const [busy, setBusy] = useState(false)
  // A sign-in finished by the tellsquad://auth deep link (app/auth.tsx) reports its error here.
  const { error: linkError } = useLocalSearchParams<{ error?: string }>()
  const [error, setError] = useState<string | null>(typeof linkError === 'string' ? linkError : null)

  const go = async () => {
    setBusy(true)
    setError(null)
    const err = await signIn()
    setBusy(false)
    if (err) setError(err)
  }

  const highlights: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }[] = [
    { icon: 'chatbubbles-outline', text: t('signIn.featureDirect') },
    { icon: 'people-outline', text: t('signIn.featureGroups') },
    { icon: 'notifications-outline', text: t('signIn.featureAlerts') },
  ]

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: p.bg }]}>
      <View style={styles.center}>
        <View style={[styles.logoWrap, { backgroundColor: p.card, borderColor: p.border }]}>
          <Image source={require('../assets/icon.png')} style={styles.logo} accessibilityIgnoresInvertColors />
        </View>
        <Text style={[styles.title, { color: p.text }]}>Tellsquad</Text>
        <Text style={[styles.body, { color: p.secondary }]}>
          {t('signIn.tagline')}
        </Text>
        <View style={[styles.features, { backgroundColor: p.groupedBg, borderColor: p.border }]}>
          {highlights.map((item, i) => (
            <View key={i} style={[styles.featureRow, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
              <Ionicons name={item.icon} size={18} color={p.primary} />
              <Text style={[styles.featureText, { color: p.text }]}>{item.text}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={styles.bottom}>
        <MoveCard />
        {error ? <Text style={[styles.error, { color: p.danger }]}>{error}</Text> : null}
        <Pressable
          onPress={go}
          disabled={busy}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, { backgroundColor: p.primary, opacity: busy || pressed ? 0.85 : 1 }]}
        >
          {busy ? <ActivityIndicator color={p.onPrimary} /> : <Text style={[styles.buttonText, { color: p.onPrimary }]}>{t('signIn.button')}</Text>}
        </Pressable>
        <View style={styles.legalRow}>
          <Pressable onPress={() => void WebBrowser.openBrowserAsync(`${API_BASE_URL}/privacy`).catch(() => undefined)} accessibilityRole="link" hitSlop={8}>
            <Text style={[styles.legalLink, { color: p.secondary }]}>{t('settings.linkPrivacy')}</Text>
          </Pressable>
          <Text style={[styles.legalDot, { color: p.secondary }]}>·</Text>
          <Pressable onPress={() => void WebBrowser.openBrowserAsync(`${API_BASE_URL}/terms`).catch(() => undefined)} accessibilityRole="link" hitSlop={8}>
            <Text style={[styles.legalLink, { color: p.secondary }]}>{t('settings.linkTerms')}</Text>
          </Pressable>
          <Text style={[styles.legalDot, { color: p.secondary }]}>·</Text>
          <Text style={[styles.legalLink, { color: p.secondary }]}>{API_BASE_URL.replace(/^https?:\/\//, '')}</Text>
        </View>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 24 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  logoWrap: { padding: 8, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, marginBottom: 18, boxShadow: '0 6px 20px rgba(37, 99, 235, 0.14)' },
  logo: { width: 76, height: 76, borderRadius: 18 },
  title: { fontSize: 32, fontWeight: '700', letterSpacing: -0.6, marginBottom: 8 },
  body: { fontSize: 16, textAlign: 'center', lineHeight: 22, maxWidth: 380 },
  features: { width: '100%', maxWidth: 360, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, marginTop: 24, overflow: 'hidden' },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  featureText: { fontSize: 14, fontWeight: '500', flex: 1 },
  bottom: { alignSelf: 'center', width: '100%', maxWidth: 380, paddingBottom: 24 },
  error: { textAlign: 'center', marginBottom: 12, fontSize: 15 },
  button: { minHeight: 52, paddingVertical: 10, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16.5, fontWeight: '600' },
  legalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 6, marginTop: 14 },
  legalLink: { fontSize: 12.5 },
  legalDot: { fontSize: 12.5 },
})
