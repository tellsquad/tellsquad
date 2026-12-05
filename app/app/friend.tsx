import { ScrollView, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useAuth } from '../src/auth'
import { FriendLookup } from '../src/FriendLookup'
import { FRIEND_ID, holdFriend } from '../src/pendingInvite'
import { usePalette } from '../src/theme'
import { SmallButton } from '../src/ui'
import { t } from '../src/i18n'

/**
 * A friend link (tellsquad://friend?id=.., from the openclawlaunch.com/mobile/friend page a
 * QR code or shared link opens). Reachable signed out: then it keeps the ID, asks to sign
 * in first, and comes back here afterwards.
 */
export default function FriendLink() {
  const { id: raw } = useLocalSearchParams<{ id?: string }>()
  const id = typeof raw === 'string' && FRIEND_ID.test(raw.toLowerCase()) ? raw.toLowerCase() : null
  const { status } = useAuth()
  const p = usePalette()
  const box = { flex: 1, backgroundColor: p.groupedBg }
  const leave = (
    <SmallButton
      label={t('common.back')}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      style={{ alignItems: 'center', paddingVertical: 12, marginRight: 0, marginTop: 16 }}
    />
  )
  if (!id) {
    return (
      <View style={[box, { padding: 16 }]}>
        <Text style={{ color: p.secondary, fontSize: 15 }}>{t('friends.badLink')}</Text>
        {leave}
      </View>
    )
  }
  if (status !== 'signedIn') {
    return (
      <View style={[box, { padding: 16 }]}>
        <Text style={{ color: p.text, fontSize: 17, fontWeight: '600', marginBottom: 8 }}>{t('join.signInTitle')}</Text>
        <Text style={{ color: p.secondary, fontSize: 15, marginBottom: 16 }}>{t('friends.signInNote')}</Text>
        <SmallButton
          label={t('join.signIn')}
          primary
          onPress={() => {
            holdFriend(id)
            router.replace('/sign-in')
          }}
          style={{ alignItems: 'center', paddingVertical: 12, marginRight: 0 }}
        />
      </View>
    )
  }
  return (
    <ScrollView style={box} contentContainerStyle={{ padding: 16 }}>
      <View style={{ backgroundColor: p.card, borderRadius: 12, paddingHorizontal: 16 }}>
        <FriendLookup handle={id} />
      </View>
      {leave}
    </ScrollView>
  )
}
