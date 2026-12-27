import { useState } from 'react'
import { Platform, ScrollView, Share, Text, TextInput, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { ApiError } from '../src/api'
import { useApi } from '../src/auth'
import { errorMessage } from '../src/hooks'
import { FriendLookup } from '../src/FriendLookup'
import { PersonAvatar, useFriends } from '../src/friendsUi'
import { FRIEND_ID } from '../src/pendingInvite'
import { QrCode } from '../src/QrCode'
import { usePalette } from '../src/theme'
import { toast } from '../src/toast'
import { Banner, SmallButton } from '../src/ui'
import { t } from '../src/i18n'
import { useLaunchTerms } from '../src/launchModeration'

const cleanId = (raw: string) => raw.trim().replace(/^@/, '').toLowerCase()

/**
 * Add a friend, the WeChat way: show my QR code (their phone camera opens my friend link),
 * send my link in any chat app, or type their Bot Inbox ID.
 */
export default function AddFriend() {
  const api = useApi()
  const terms = useLaunchTerms()
  const p = usePalette()
  const { data, error, reload, unavailable } = useFriends()
  const me = data?.me ?? null
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  const find = () => {
    const id = cleanId(typed)
    if (!FRIEND_ID.test(id)) {
      toast(t('friends.badId'))
      return
    }
    setSearch(id)
  }

  const shareLink = () => {
    if (!me) return
    const message = t('friends.shareText', { name: me.name, link: me.link })
    if (Platform.OS === 'web') void Clipboard.setStringAsync(message).then(() => toast(t('common.copied')))
    else void Share.share({ message }).catch(() => undefined)
  }

  const saveId = async () => {
    if (editing === null) return
    const id = cleanId(editing)
    if (!FRIEND_ID.test(id)) {
      setEditError(t('friends.badId'))
      return
    }
    // My ID is what other people see and look me up by: the community rules first.
    if (!terms.allowed()) return
    setSaving(true)
    setEditError(null)
    try {
      await api.setHandle(id)
      setEditing(null)
      await reload()
    } catch (e) {
      setEditError(e instanceof ApiError && e.code === 'handle_taken' ? t('friends.idTaken') : errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const input = { borderWidth: 1, borderColor: p.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: p.text, fontSize: 16, backgroundColor: p.card }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.groupedBg }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      {error ? <Banner text={error} /> : null}
      <Text style={{ color: p.secondary, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>{t('friends.byId')}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
        <TextInput
          value={typed}
          onChangeText={setTyped}
          placeholder={t('friends.idPlaceholder')}
          placeholderTextColor={p.secondary}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={find}
          style={[input, { flex: 1 }]}
        />
        <SmallButton label={t('friends.find')} primary onPress={find} style={{ marginLeft: 8, marginRight: 0, marginBottom: 0, marginTop: 0, justifyContent: 'center' }} />
      </View>
      {search ? (
        <View style={{ backgroundColor: p.card, borderRadius: 12, marginTop: 12, paddingHorizontal: 16 }}>
          <FriendLookup key={search} handle={search} />
        </View>
      ) : null}

      <Text style={{ color: p.secondary, fontSize: 13, fontWeight: '600', marginTop: 28, marginBottom: 6 }}>{t('friends.myCard')}</Text>
      <View style={{ backgroundColor: p.card, borderRadius: 12, padding: 16, alignItems: 'center' }}>
        {me ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', marginBottom: 16 }}>
              <PersonAvatar userId={me.userId} name={me.name} size={48} />
              <View style={{ marginLeft: 12, flex: 1 }}>
                <Text style={{ color: p.text, fontSize: 18, fontWeight: '700' }} numberOfLines={1}>{me.name}</Text>
                <Text style={{ color: p.secondary, fontSize: 14, marginTop: 2 }}>{t('friends.myId', { id: me.handle })}</Text>
              </View>
            </View>
            <QrCode value={me.link} size={200} />
            <Text style={{ color: p.secondary, fontSize: 13, marginTop: 10, textAlign: 'center' }}>{t('friends.scanNote')}</Text>
            <View style={{ flexDirection: 'row', marginTop: 16, alignSelf: 'stretch' }}>
              <SmallButton label={t('friends.shareLink')} primary onPress={shareLink} style={{ flex: 1, alignItems: 'center', paddingVertical: 11 }} />
              <SmallButton
                label={t('friends.copyId')}
                onPress={() => void Clipboard.setStringAsync(me.handle).then(() => toast(t('common.copied')))}
                style={{ flex: 1, alignItems: 'center', paddingVertical: 11, marginRight: 0 }}
              />
            </View>
            {editing === null ? (
              <SmallButton label={t('friends.changeId')} onPress={() => setEditing(me.handle)} style={{ alignSelf: 'stretch', alignItems: 'center', paddingVertical: 10, marginRight: 0, marginTop: 8 }} />
            ) : (
              <View style={{ alignSelf: 'stretch', marginTop: 12 }}>
                {editError ? <Banner text={editError} /> : null}
                <TextInput value={editing} onChangeText={setEditing} autoCapitalize="none" autoCorrect={false} style={input} />
                <Text style={{ color: p.secondary, fontSize: 12, marginTop: 6 }}>{t('friends.idRules')}</Text>
                <View style={{ flexDirection: 'row', marginTop: 10 }}>
                  <SmallButton label={t('common.cancel')} onPress={() => setEditing(null)} style={{ flex: 1, alignItems: 'center', paddingVertical: 10 }} />
                  <SmallButton label={saving ? t('common.saving') : t('common.save')} primary disabled={saving} onPress={() => void saveId()} style={{ flex: 1, alignItems: 'center', paddingVertical: 10, marginRight: 0 }} />
                </View>
              </View>
            )}
          </>
        ) : (
          <Text style={{ color: p.secondary, fontSize: 15 }}>{unavailable ? t('friends.unavailable') : error ? t('friends.failed') : t('common.loading')}</Text>
        )}
      </View>
      {terms.element}
    </ScrollView>
  )
}
