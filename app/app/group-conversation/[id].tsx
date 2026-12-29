import { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { useApi } from '../../src/auth'
import { ConversationActions } from '../../src/ConversationActions'
import { groupConversationLines } from '../../src/conversationText'
import { errorMessage, useLoad } from '../../src/hooks'
import { Bubble, ChatWallpaper, DaySeparator } from '../../src/chatUi'
import { clockTime, dayKey, dayLabel } from '../../src/format'
import { usePalette } from '../../src/theme'
import { toast } from '../../src/toast'
import { Banner } from '../../src/ui'
import { isMine } from '../../src/chatGroups'
import { groupSendsBusy } from '../../src/groupConversations'
import { t } from '../../src/i18n'
import { useLaunchModeration } from '../../src/launchModeration'
import { reportableLine } from '../../src/moderation'

/** An earlier conversation of the group, to read; Continue makes it the group's chat again. */
export default function GroupConversation() {
  const { id, c, owner } = useLocalSearchParams<{ id: string; c: string; owner?: string }>()
  const api = useApi()
  const p = usePalette()
  const { data, error } = useLoad(() => api.groupConversation(id, c), { cacheKey: `conv:${id}:${c}` })
  const list = useLoad(() => api.groupConversations(id), { cacheKey: `convs:${id}` })
  const canContinue = list.data?.canContinue ?? owner === '1'
  const [busy, setBusy] = useState(false)
  // Report and Block, as in the conversation now: only the writer the server stored.
  const moderation = useLaunchModeration()
  const now = new Date()
  const title = t('conv.readTitle')
  const reversed = [...(data?.messages ?? [])].filter((m) => m.content.trim() || m.attachmentUrl).reverse()

  const resume = async () => {
    if (busy) return
    // A line still on its way would land in the conversation brought back.
    if (groupSendsBusy(id)) return toast(t('conv.busy'))
    setBusy(true)
    try {
      await api.continueGroupConversation(id, c)
      toast(t('conv.continued'))
      router.dismissTo(`/group/${id}`)
    } catch (e) {
      toast(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: p.groupedBg }}>
      <Stack.Screen options={{ headerRight: () => (
        <ConversationActions key={c} title={title} lines={groupConversationLines(data?.messages ?? [])} />
      ) }} />
      {error ? <Banner text={error} /> : null}
      {!data && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
      <ChatWallpaper>
        <FlatList
          inverted
          data={reversed}
          extraData={moderation.blockedKey}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 10 }}
          renderItem={({ item, index }) => {
            const older = reversed[index + 1]
            const newDay = !older || dayKey(older.createdAt) !== dayKey(item.createdAt)
            const mine = isMine(item)
            const showName = !mine && (!older || older.speakerName !== item.speakerName || isMine(older))
            return (
              <View style={{ marginTop: showName ? 8 : 2 }}>
                {newDay ? <View style={{ marginBottom: 6 }}><DaySeparator label={dayLabel(item.createdAt, now)} /></View> : null}
                {showName ? <Text style={[styles.name, { color: p.secondary }]}>{item.speakerName}</Text> : null}
                <Bubble
                  mine={mine}
                  botReply={item.speakerKind === 'bot'}
                  text={item.content}
                  attachmentUrl={item.attachmentUrl}
                  attachmentName={item.attachmentName}
                  failed={item.status === 'error'}
                  time={clockTime(item.createdAt)}
                  fileGroup={id}
                  moderationOptions={
                    reportableLine(item, mine) && item.authorUserId
                      ? moderation.options({ userId: item.authorUserId, name: item.speakerName }, { groupId: id, messageId: item.id })
                      : undefined
                  }
                />
              </View>
            )
          }}
        />
      </ChatWallpaper>
      {canContinue ? (
        <View style={[styles.bar, { backgroundColor: p.card, borderTopColor: p.border }]}>
          <Pressable
            onPress={() => void resume()}
            disabled={busy}
            accessibilityRole="button"
            style={({ pressed }) => [styles.button, { backgroundColor: p.primary, opacity: busy || pressed ? 0.7 : 1 }]}
          >
            {busy ? <ActivityIndicator color={p.onPrimary} /> : <Text style={{ color: p.onPrimary, fontSize: 16, fontWeight: '700' }}>↩ {t('conv.continueThis')}</Text>}
          </Pressable>
        </View>
      ) : null}
      {moderation.element}
    </View>
  )
}

const styles = StyleSheet.create({
  name: { fontSize: 12.5, fontWeight: '600', marginLeft: 12, marginBottom: 2 },
  bar: { padding: 12, borderTopWidth: StyleSheet.hairlineWidth },
  button: { borderRadius: 999, paddingVertical: 12, alignItems: 'center' },
})
