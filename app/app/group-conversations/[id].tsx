import { useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from '../../src/auth'
import { errorMessage, useLoad } from '../../src/hooks'
import { conversationMeta, conversationTitle, groupSendsBusy } from '../../src/groupConversations'
import { usePalette } from '../../src/theme'
import { toast } from '../../src/toast'
import { Banner } from '../../src/ui'
import type { GroupConversation } from '../../src/types'
import { t } from '../../src/i18n'

/**
 * A group's conversations: every "New chat" started one, and none was deleted. Tap one to read
 * it; Continue brings it back as the group's chat, and the bots carry on from it.
 */
export default function GroupConversations() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const api = useApi()
  const p = usePalette()
  const { data, error } = useLoad(() => api.groupConversations(id), { cacheKey: `convs:${id}` })
  const [busy, setBusy] = useState<string | null>(null)

  const resume = async (c: GroupConversation) => {
    if (busy) return
    // A line still on its way would land in the conversation brought back.
    if (groupSendsBusy(id)) return toast(t('conv.busy'))
    setBusy(c.id)
    try {
      await api.continueGroupConversation(id, c.id)
      toast(t('conv.continued'))
      router.dismissTo(`/group/${id}`)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const list = data?.conversations ?? []
  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.groupedBg }} contentContainerStyle={{ padding: 16 }}>
      {error ? <Banner text={error} /> : null}
      {!data && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
      {data ? (
        <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }]}>
          {list.map((c, i) => (
            <Pressable
              key={c.id}
              onPress={() => (c.current ? router.dismissTo(`/group/${id}`) : router.push({ pathname: '/group-conversation/[id]', params: { id, c: c.id } }))}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }, pressed && { opacity: 0.7 }]}
            >
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={{ color: p.text, fontSize: 15, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                    {conversationTitle(c)}
                  </Text>
                  {c.current ? <Text style={{ color: '#16a34a', fontSize: 12, marginLeft: 8 }}>{t('conv.now')}</Text> : null}
                </View>
                <Text style={{ color: p.secondary, fontSize: 12.5, marginTop: 2 }}>{conversationMeta(c)}</Text>
                {c.preview ? (
                  <Text style={{ color: p.text, fontSize: 14, marginTop: 4 }} numberOfLines={1}>
                    {c.preview}
                  </Text>
                ) : null}
              </View>
              {!c.current && data.canContinue ? (
                busy === c.id ? (
                  <ActivityIndicator size="small" style={{ marginLeft: 10 }} />
                ) : (
                  <Pressable
                    onPress={() => void resume(c)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`${t('conv.continue')}: ${conversationTitle(c)}`}
                    style={[styles.pill, { borderColor: p.primary }]}
                  >
                    <Text style={{ color: p.primary, fontSize: 13, fontWeight: '700' }}>{t('conv.continue')}</Text>
                  </Pressable>
                )
              ) : (
                <Ionicons name="chevron-forward" size={18} color={p.secondary} style={{ marginLeft: 8 }} />
              )}
            </Pressable>
          ))}
        </View>
      ) : null}
      {data ? <Text style={[styles.note, { color: p.secondary }]}>{data.canContinue ? t('conv.explain') : t('conv.explainGuest')}</Text> : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12 },
  pill: { marginLeft: 10, borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  note: { fontSize: 13, lineHeight: 18, marginTop: 10, marginHorizontal: 4 },
})
