import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { MAX_SEND_TEXT } from '../src/api'
import { useApi } from '../src/auth'
import { useLoad } from '../src/hooks'
import { CODING_FILE_BYTES, isImageName, tooLargeMessage } from '../src/pickFile'
import { clearShare, currentShare, currentShareEpoch, deliverShare, dropShare, shareTargets, type ShareTarget } from '../src/share'
import { TYPE_COLORS, usePalette } from '../src/theme'
import { setUpdateHold } from '../src/updateHold'
import { BotAvatar, Banner, GroupAvatar, SmallButton } from '../src/ui'
import { SavedAvatar } from '../src/SavedAvatar'
import { t, tn } from '../src/i18n'
import { useLaunchTerms } from '../src/launchModeration'

/**
 * "Send to…": what another app shared to Bot Inbox, and the chat it goes to.
 * Picking a chat and tapping Send opens that chat, which sends the files one
 * by one through its own queue (so a sleeping bot is woken, and a failed file
 * keeps its retry).
 */
export default function ShareScreen() {
  const insets = useSafeAreaInsets()
  const api = useApi()
  const p = usePalette()
  const [share] = useState(currentShare)
  const [epoch] = useState(currentShareEpoch)
  const sent = useRef(false)
  const [picked, setPicked] = useState<ShareTarget | null>(null)
  const [query, setQuery] = useState('')
  // Shared text (a link, a note) goes as the message, editable before sending.
  const [message, setMessage] = useState(share?.text ?? '')
  // No update restart while choosing: it would drop the share.
  useEffect(() => {
    setUpdateHold('share', true)
    return () => {
      setUpdateHold('share', false)
      // Backed out without sending: drop it, so it does not open again later.
      if (!sent.current) dropShare(share)
    }
  }, [])
  const bots = useLoad(() => api.bots(), { cacheKey: 'bots' })
  const groups = useLoad(() => api.groups(), { cacheKey: 'groups' })
  const saved = useLoad(() => api.fileBots(), { cacheKey: 'file-bots' })
  const fileCount = share?.files.length ?? 0
  const withFiles = fileCount > 0
  const targets = useMemo(() => {
    const all = shareTargets(bots.data?.bots ?? [], groups.data?.groups ?? [], fileCount, saved.data?.fileBots ?? [])
    const q = query.trim().toLowerCase()
    return q ? all.filter((x) => x.name.toLowerCase().includes(q)) : all
  }, [bots.data, groups.data, saved.data, fileCount, query])

  if (!share) {
    return (
      <View style={{ flex: 1, backgroundColor: p.groupedBg, padding: 24 }}>
        <Text style={{ color: p.secondary, fontSize: 15 }}>{t('share.nothing')}</Text>
      </View>
    )
  }
  const files = share.files
  const left = [...share.tooLarge.map((n) => t('share.tooLarge', { name: n, limit: share.limitMb })), ...share.failed.map((n) => t('share.unreadable', { name: n }))]

  const captionTooLong = picked?.kind === 'chat' && picked.bot.type === 'coding_workspace' && message.trim().length > MAX_SEND_TEXT
  // A coding chat takes files up to 10 MB; a file from inside the app can be up to 100.
  const codingTooBig = picked?.kind === 'chat' && picked.bot.type === 'coding_workspace' ? files.filter((f) => (f.size ?? 0) > CODING_FILE_BYTES) : []
  const terms = useLaunchTerms()
  const send = () => {
    if (epoch !== currentShareEpoch() || !picked || captionTooLong || codingTooBig.length) return
    const text = message.trim()
    if (!files.length && !text) return
    // To a group or a friend's chat: the community rules come first (agreed once; until then they
    // open instead, and Send is tapped again). A bot's own chat reaches no other person.
    if (picked.kind === 'group' && !terms.allowed()) return
    deliverShare(`${picked.kind}:${picked.key}`, { files, text })
    sent.current = true
    // Only this screen's share: another one may have arrived meanwhile.
    if (currentShare() === share) clearShare()
    if (picked.kind === 'group') router.replace({ pathname: '/group/[id]', params: { id: picked.key } })
    else if (picked.kind === 'saved') router.replace({ pathname: '/files/[id]', params: { id: picked.key, name: picked.name } })
    else {
      const b = picked.bot
      router.replace({
        pathname: '/chat/[key]',
        params: { key: b.key, name: b.name, color: b.color || TYPE_COLORS[b.type], letter: b.avatarLetter, status: b.status ?? '', chattable: '1', type: b.type },
      })
    }
  }

  const header = (
    <View style={{ padding: 16, paddingBottom: 8 }}>
      <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }]}>
        {files.slice(0, 3).map((f) => (
          <View key={f.uri} style={styles.fileRow}>
            <Ionicons name={isImageName(f.name) || f.type.startsWith('image/') ? 'image-outline' : 'document-outline'} size={20} color={p.secondary} />
            <Text style={{ color: p.text, fontSize: 15, marginLeft: 10, flex: 1 }} numberOfLines={1}>
              {f.name}
            </Text>
          </View>
        ))}
        {files.length > 3 ? <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }}>{t('share.more', { count: files.length - 3 })}</Text> : null}
        {!files.length && share.text ? (
          <Text style={{ color: p.text, fontSize: 15 }} numberOfLines={4}>
            {share.text}
          </Text>
        ) : null}
        {files.length ? <Text style={{ color: p.secondary, fontSize: 12, marginTop: 6 }}>{tn('share.files', files.length)}</Text> : null}
      </View>
      {left.length || share.skipped ? (
        <Text style={{ color: p.secondary, fontSize: 13, lineHeight: 18, marginTop: 8 }}>
          {[...left, ...(share.skipped ? [tn('share.skipped', share.skipped)] : [])].join('\n')}
        </Text>
      ) : null}
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={t('share.search')}
        placeholderTextColor={p.secondary}
        style={[styles.input, { backgroundColor: p.card, color: p.text, borderColor: p.border, marginTop: 14 }]}
      />
      {bots.error ? <Banner text={bots.error} /> : null}
    </View>
  )

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior="padding">
      <FlatList
        data={targets}
        keyExtractor={(x) => `${x.kind}:${x.key}`}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        ListEmptyComponent={
          bots.data ? (
            <Text style={{ color: p.secondary, padding: 16, lineHeight: 20 }}>{t(withFiles ? 'share.noFileChats' : 'share.noChats')}</Text>
          ) : (
            <ActivityIndicator style={{ marginTop: 24 }} />
          )
        }
        renderItem={({ item }) => {
          const on = picked?.kind === item.kind && picked.key === item.key
          return (
            <Pressable
              onPress={() => setPicked(on ? null : item)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              style={({ pressed }) => [styles.row, { backgroundColor: pressed ? p.chip : p.card, borderBottomColor: p.border }]}
            >
              {item.kind === 'group' ? (
                <GroupAvatar logo={item.group.logo} icon={item.group.icon} seed={item.group.id} topicIcon={item.group.topicIcon} name={item.group.name} count={item.group.members.length} size={34} />
              ) : item.kind === 'saved' ? (
                <SavedAvatar size={34} />
              ) : (
                <BotAvatar logo={item.bot.logo} icon={item.bot.icon} seed={item.bot.key} name={item.bot.name} framework={item.bot.type} accent={item.bot.color} size={34} />
              )}
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ color: p.text, fontSize: 16 }} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={{ color: p.secondary, fontSize: 12 }}>
                  {item.kind === 'group' ? tn('share.groupMembers', item.group.members.length) : item.kind === 'saved' ? t('saved.kind') : item.bot.type === 'hermes' ? 'Hermes' : item.bot.type === 'openclaw' ? 'OpenClaw' : t('share.yourBot')}
                </Text>
              </View>
              <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? p.primary : p.buttonBorder} />
            </Pressable>
          )
        }}
      />
      {/* Pinned under the list, so it never scrolls out of reach. */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + 12, backgroundColor: p.groupedBg, borderTopColor: p.border }]}>
        <TextInput
          value={message}
          onChangeText={setMessage}
          placeholder={files.length ? t('share.addMessage') : t('share.message')}
          placeholderTextColor={p.secondary}
          multiline
          style={[styles.input, { backgroundColor: p.card, color: p.text, borderColor: p.border, maxHeight: 110, marginBottom: 10 }]}
        />
        {captionTooLong ? <Banner text={t('error.messageTooLong')} /> : null}
        {codingTooBig.length ? <Banner text={codingTooBig.map((f) => tooLargeMessage(f, CODING_FILE_BYTES)).join('\n')} /> : null}
        <SmallButton
          label={picked ? t('share.sendTo', { name: picked.name }) : t('share.pick')}
          primary
          disabled={!picked || captionTooLong || codingTooBig.length > 0 || (!files.length && !message.trim())}
          onPress={send}
          style={{ marginRight: 0, alignItems: 'center', paddingVertical: 12 }}
        />
      </View>
      {terms.element}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 12 },
  fileRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  footer: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
})
