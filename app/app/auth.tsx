import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { redirectUri, useAuth } from '../src/auth'
import { usePalette } from '../src/theme'
import { t } from '../src/i18n'

/**
 * tellsquad://auth lands here when the redirect reaches the app as a deep link
 * instead of inside the auth session (some Android browsers). If the session
 * already finished the sign-in, `completeFromUrl` is a no-op.
 */
export default function AuthRedirect() {
  const params = useLocalSearchParams<{ code?: string; state?: string; error?: string }>()
  const { completeFromUrl } = useAuth()
  const p = usePalette()

  useEffect(() => {
    // Opened without a sign-in result: the signed-out guard sends '/' here (expo-router
    // falls back to the first open route). Go to sign-in, or '/' and this screen loop forever.
    if (typeof params.code !== 'string' && typeof params.error !== 'string') {
      router.replace('/sign-in')
      return
    }
    const qs = (['code', 'state', 'error'] as const)
      .filter((k) => typeof params[k] === 'string')
      .map((k) => `${k}=${encodeURIComponent(params[k] as string)}`)
      .join('&')
    void completeFromUrl(`${redirectUri()}?${qs}`)
      .catch(() => t('auth.failed'))
      .then((err) => (err ? router.replace({ pathname: '/sign-in', params: { error: err } }) : router.replace('/')))
    // Run once for the link that opened this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.bg }}>
      <ActivityIndicator />
    </View>
  )
}
