import { useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import { usePalette } from './theme'
import { t } from './i18n'
import { previewText } from './markdownParse'
import { splitReply } from './reply'

// Use the native list's viewport on phones and the same list on desktop.
// A small visible sliver of a long reply is insufficient to read its answer.
export function useVisibleReplies() {
  const [visible, setVisible] = useState<ReadonlySet<string>>(new Set())
  const config = useRef({ itemVisiblePercentThreshold: 65 }).current
  const changed = useRef(({ viewableItems }: { viewableItems: { item: { id: string } }[] }) => {
    const ids = new Set(viewableItems.map(v => v.item.id as string))
    setVisible(prev => prev.size === ids.size && [...ids].every(k => prev.has(k)) ? prev : ids)
  }).current
  return { visible, config, changed }
}

// A long report can occupy an entire viewport. Keep its answer in a stable place as the reader scrolls.
export function showReplyExcerpt(source: string, answerVisible: boolean) {
  return !answerVisible || source.length > 400 || source.split('\n', 7).length >= 7
}

export function ReplyContext({ author, time, content, onOpen }: {
  author: string; time: string; content?: string; onOpen: () => void
}) {
  const p = usePalette()
  const body = content && previewText(splitReply(content)?.body ?? '')
  // Emphasize a short decision verbatim. Questions and conditional approvals stay ordinary text.
  const decision = body && /^(approved|not approved(?: yet)?|changes requested|rejected|aprobado|no aprobado|approuvé|non approuvé|genehmigt|nicht genehmigt|aprovado|não aprovado|одобрено|не одобрено|已批准|尚未批准|需要修改|تمت الموافقة|لم تتم الموافقة)([.!。！])(?:\s+|$)/iu.exec(body)
  return (
    <Pressable accessibilityRole="button" onPress={onOpen} accessibilityLabel={[t('reply.from', { name: author }), time, body].filter(Boolean).join(', ')}
      style={({ pressed }) => ({ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 3, maxWidth: '97%',
        paddingHorizontal: 10, paddingVertical: 5, minHeight: 44, borderRadius: 10, backgroundColor: pressed ? p.chipActive : p.botBubble,
        borderStartColor: p.primary, borderStartWidth: body ? 3 : 0 })}>
      <Ionicons name="chatbubble-ellipses-outline" size={15} color={p.primary} />
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text style={{ color: p.primary, fontSize: 13, fontWeight: '600' }}>{t('reply.from', { name: author })} · {time}</Text>
        {body ? <Text numberOfLines={3} style={{ color: p.text, fontSize: 15, lineHeight: 20 }}>
          {decision ? <><Text style={{ fontWeight: '700' }}>{decision[1] + decision[2]}</Text>{body.slice(decision[1].length + decision[2].length)}</> : body}
        </Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={14} color={p.secondary} />
    </Pressable>
  )
}
