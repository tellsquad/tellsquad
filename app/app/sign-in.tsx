import { useState } from 'react'
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { Access } from '../src/IndependentInbox'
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

  return (
    <Access
      welcome={(buttons) => (
        <SafeAreaView style={[styles.root, { backgroundColor: p.bg }]}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: 18 }}>
            <View style={styles.center}>
              <View style={[styles.logoWrap, { backgroundColor: p.card, borderColor: p.border }]}>
                <Image
                  source={require('../assets/icon.png')}
                  style={styles.logo}
                  accessibilityIgnoresInvertColors
                />
              </View>
              <Text style={[styles.title, { color: p.text }]}>Tellsquad</Text>
              <Text style={[styles.body, { color: p.secondary }]}>{t('access.tagline')}</Text>
            </View>
            <View style={styles.bottom}>
              <MoveCard />
              {buttons}
              {error ? <Text style={[styles.error, { color: p.danger }]}>{error}</Text> : null}
              <Pressable
                onPress={go}
                disabled={busy}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.button,
                  { backgroundColor: p.groupedBg, opacity: busy || pressed ? 0.85 : 1 },
                ]}
              >
                {busy ? (
                  <ActivityIndicator color={p.primary} />
                ) : (
                  <Text style={[styles.buttonText, { color: p.primary }]}>{t('signIn.button')}</Text>
                )}
              </Pressable>
              <View style={styles.legalRow}>
                <Pressable
                  onPress={() =>
                    void WebBrowser.openBrowserAsync(`${API_BASE_URL}/privacy`).catch(() => undefined)
                  }
                  accessibilityRole="link"
                  hitSlop={8}
                >
                  <Text style={[styles.legalLink, { color: p.secondary }]}>{t('settings.linkPrivacy')}</Text>
                </Pressable>
                <Text style={[styles.legalDot, { color: p.secondary }]}>·</Text>
                <Pressable
                  onPress={() => void WebBrowser.openBrowserAsync(`${API_BASE_URL}/terms`).catch(() => undefined)}
                  accessibilityRole="link"
                  hitSlop={8}
                >
                  <Text style={[styles.legalLink, { color: p.secondary }]}>{t('settings.linkTerms')}</Text>
                </Pressable>
                <Text style={[styles.legalDot, { color: p.secondary }]}>·</Text>
                <Text style={[styles.legalLink, { color: p.secondary }]}>
                  {API_BASE_URL.replace(/^https?:\/\//, '')}
                </Text>
              </View>
            </View>
          </ScrollView>
        </SafeAreaView>
      )}
    />
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 24 },
  center: { flexGrow: 1, paddingVertical: 22, alignItems: 'center', justifyContent: 'center' },
  logoWrap: {
    padding: 8,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 18,
    boxShadow: '0 6px 20px rgba(37, 99, 235, 0.14)',
  },
  logo: { width: 76, height: 76, borderRadius: 18 },
  title: { fontSize: 32, fontWeight: '700', letterSpacing: -0.6, marginBottom: 8 },
  body: { fontSize: 16, textAlign: 'center', lineHeight: 22, maxWidth: 380 },
  bottom: { alignSelf: 'center', width: '100%', maxWidth: 380, paddingBottom: 24 },
  error: { textAlign: 'center', marginBottom: 12, fontSize: 15 },
  button: { minHeight: 52, paddingVertical: 10, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16.5, fontWeight: '600' },
  legalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 14,
  },
  legalLink: { fontSize: 12.5 },
  legalDot: { fontSize: 12.5 },
})
