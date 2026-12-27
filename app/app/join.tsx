import { useEffect, useState } from 'react'
import { ActivityIndicator, ScrollView, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { ApiError } from '../src/api'
import { useApi, useAuth } from '../src/auth'
import { errorMessage } from '../src/hooks'
import { holdInvite, INVITE_CODE } from '../src/pendingInvite'
import { usePalette } from '../src/theme'
import { Banner, SmallButton } from '../src/ui'
import type { InvitePreview } from '../src/types'
import { t, tn } from '../src/i18n'
import { useLaunchTerms } from '../src/launchModeration'

/**
 * Joining a group someone invited me into (tellsquad://join?code=.., or the
 * openclawlaunch.com/mobile/join page). Reachable signed out: then it keeps the
 * code and asks to sign in first, and comes back here afterwards.
 */
export default function JoinScreen() {
  const { code: raw } = useLocalSearchParams<{ code?: string }>()
  const code = typeof raw === 'string' && INVITE_CODE.test(raw) ? raw : null
  const { status } = useAuth()
  const api = useApi()
  const p = usePalette()
  const [invite, setInvite] = useState<InvitePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const terms = useLaunchTerms()
  // A failed look-up that asking again may fix (no connection): Try again asks again.
  const [canRetry, setCanRetry] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!code || status !== 'signedIn') return
    let live = true
    api
      .invitePreview(code)
      .then((r) => live && setInvite(r))
      .catch((e) => {
        if (!live) return
        const gone = e instanceof ApiError && e.status === 404
        setError(gone ? t('join.invalid') : errorMessage(e))
        setCanRetry(!gone)
      })
    return () => {
      live = false
    }
  }, [code, status, api, attempt])
  const retry = () => {
    setError(null)
    setCanRetry(false)
    setAttempt((n) => n + 1)
  }

  const join = async () => {
    if (!code) return
    // Joining puts me in a room with other people: the community rules come first (agreed once;
    // until then they open instead, and Join is tapped again).
    if (!terms.allowed()) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.joinInvite(code)
      router.replace({ pathname: '/group/[id]', params: { id: r.groupId } })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'own_group' && invite) {
        router.replace({ pathname: '/group/[id]', params: { id: invite.groupId } })
        return
      }
      setError(
        e instanceof ApiError && e.code === 'group_full'
          ? t('join.full')
          : e instanceof ApiError && e.status === 404
            ? t('join.invalid')
            : errorMessage(e),
      )
      setBusy(false)
    }
  }

  const box = { flex: 1, backgroundColor: p.groupedBg }
  // Opened from a link, this screen can be the only one in the stack: always leave a way out.
  const leave = (
    <SmallButton
      label={t('common.back')}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      style={{ alignItems: 'center', paddingVertical: 12, marginRight: 0, marginTop: 16 }}
    />
  )
  if (!code) {
    return (
      <View style={[box, { padding: 16 }]}>
        <Text style={{ color: p.secondary, fontSize: 15 }}>{t('join.invalid')}</Text>
        {leave}
      </View>
    )
  }
  if (status !== 'signedIn') {
    return (
      <View style={[box, { padding: 16 }]}>
        <Text style={{ color: p.text, fontSize: 17, fontWeight: '600', marginBottom: 8 }}>{t('join.signInTitle')}</Text>
        <Text style={{ color: p.secondary, fontSize: 15, marginBottom: 16 }}>{t('join.signInNote')}</Text>
        <SmallButton
          label={t('join.signIn')}
          primary
          onPress={() => {
            holdInvite(code)
            router.replace('/sign-in')
          }}
          style={{ alignItems: 'center', paddingVertical: 12, marginRight: 0 }}
        />
      </View>
    )
  }
  if (!invite) {
    return (
      <View style={box}>
        {error ? (
          <View style={{ padding: 16 }}>
            <Banner text={error} />
            {canRetry ? <SmallButton label={t('common.tryAgain')} primary onPress={retry} style={{ alignItems: 'center', paddingVertical: 12, marginRight: 0, marginBottom: 10 }} /> : null}
            {leave}
          </View>
        ) : (
          <ActivityIndicator style={{ marginTop: 40 }} />
        )}
      </View>
    )
  }
  return (
    <ScrollView style={box} contentContainerStyle={{ padding: 16 }}>
      {error ? <Banner text={error} /> : null}
      <Text style={{ color: p.text, fontSize: 22, fontWeight: '700', marginBottom: 8 }}>{invite.groupName}</Text>
      <Text style={{ color: p.text, fontSize: 15, marginBottom: 12 }}>{t('join.invitedBy', { owner: invite.ownerName })}</Text>
      {invite.bots.length ? (
        <Text style={{ color: p.text, fontSize: 15, marginBottom: 6 }}>{t('join.bots', { bots: invite.bots.join(', ') })}</Text>
      ) : null}
      <Text style={{ color: p.secondary, fontSize: 14, marginBottom: 16 }}>{tn('join.people', invite.people)}</Text>
      <SmallButton
        label={busy ? t('join.joining') : t('join.button')}
        primary
        disabled={busy}
        onPress={() => void join()}
        style={{ alignItems: 'center', paddingVertical: 12, marginRight: 0 }}
      />
      <Text style={{ color: p.secondary, fontSize: 13, marginTop: 12 }}>{t('join.free', { owner: invite.ownerName })}</Text>
      {terms.element}
    </ScrollView>
  )
}
