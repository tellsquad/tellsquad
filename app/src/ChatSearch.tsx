import { useEffect, useState } from 'react'
import { FlatList, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from './auth'
import { isMine } from './chatGroups'
import { isSilentReply } from './chatList'
import { Bubble } from './chatUi'
import { clockTime, dayLabel } from './format'
import { errorMessage } from './hooks'
import { t } from './i18n'
import { splitMediaLines } from './mediaLines'
import { highlightParts } from './sessionList'
import { usePalette } from './theme'
import type { ChatMessage, GroupMember, GroupMessage } from './types'
import { SmallButton } from './ui'
import { useLaunchModeration } from './launchModeration'
import { ToastInModal } from './NoticeHost'
import { reportableLine } from './moderation'

type SearchMessage = ChatMessage | GroupMessage
type SearchResult = { query: string; messages: SearchMessage[]; error?: string }

/** Keep the matching words visible even if they occur near the end of a long report. */
function excerpt(message: SearchMessage, query: string) {
  const needle = query.toLowerCase()
  const deliveredFile = ('speakerKind' in message ? message.speakerKind === 'bot' : message.role === 'assistant')
    ? splitMediaLines(message.content).files.find(file => file.name.toLowerCase().includes(needle))
    : undefined
  const source = message.attachmentName?.toLowerCase().includes(needle)
    ? message.attachmentName : deliveredFile?.name ?? message.content
  const at = Math.max(0, source.toLowerCase().indexOf(needle))
  const start = Math.max(0, at - 24)
  const end = at + query.length + 72
  return (start ? '…' : '') + source.slice(start, end) + (end < source.length ? '…' : '')
}

type SearchScope =
  | { chatKey: string; session?: string; groupId?: never; conversationId?: never; members?: never }
  | { groupId: string; conversationId: string; members: GroupMember[]; chatKey?: never; session?: never }

export function ChatSearch({ chatKey, session, groupId, conversationId, members, name, onClose, showInChat }: SearchScope & {
  name: string
  onClose: () => void
  showInChat: (id: string) => boolean
}) {
  const api = useApi()
  const p = usePalette()
  const [text, setText] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<SearchResult | null>(null)
  const [opened, setOpened] = useState<SearchMessage | null>(null)
  const query = text.trim()
  const current = result?.query === query ? result : null
  // Report and Block on a found line of someone else's, as in the chat (its own sheets, inside
  // this one): only the writer the server stored, and the block names the line.
  const moderation = useLaunchModeration()
  const lineOptions = (m: SearchMessage) =>
    groupId !== undefined && 'speakerKind' in m && reportableLine(m, isMine(m)) && m.authorUserId
      ? moderation.options({ userId: m.authorUserId, name: m.speakerName }, { groupId, messageId: m.id })
      : undefined
  const back = () => opened ? setOpened(null) : onClose()

  const mine = (m: SearchMessage) => 'speakerKind' in m ? isMine(m) : m.role === 'user'
  const author = (m: SearchMessage) => mine(m) ? t('chat.you') : 'speakerName' in m ? m.speakerName : name
  const time = (m: SearchMessage) => clockTime(('completedAt' in m && m.completedAt) || m.createdAt)
  const openedKey = opened && 'speakerMemberId' in opened
    ? members?.find(m => m.id === opened.speakerMemberId)?.key : chatKey

  useEffect(() => {
    if (!query) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const response = groupId !== undefined
          ? await api.searchGroupMessages(groupId, query, conversationId)
          : await api.searchChatMessages(chatKey, query, session)
        if (!active) return
        // Older servers ignore q and return the ordinary timeline.
        if (!response.search) throw new Error(t('error.server'))
        const messages = response.messages.filter(m => 'speakerKind' in m || m.role === 'user' || !isSilentReply(m.content)).reverse()
        setResult({ query, messages })
      } catch (e) {
        if (active) setResult({ query, messages: [], error: errorMessage(e) })
      }
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [api, chatKey, session, groupId, conversationId, query, attempt])

  return (
    <Modal transparent animationType="none" onRequestClose={back}>
      <SafeAreaView style={styles.backdrop}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.frame}>
          <View style={[styles.panel, { backgroundColor: p.bg, borderColor: p.border }]}>
            <View style={[styles.bar, { borderBottomColor: p.border }]}>
              {opened ? <>
                <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={back} style={styles.button}>
                  <Ionicons name="chevron-back" size={23} color={p.primary}/>
                </Pressable>
                <Text style={[styles.field, { color: p.text }]}>{author(opened)}</Text>
              </> : <>
                <Ionicons name="search-outline" size={21} color={p.secondary} />
                <TextInput autoFocus accessibilityLabel={t('chat.searchHistory')} placeholder={t('chat.searchHistory')}
                  placeholderTextColor={p.secondary} value={text} onChangeText={setText} maxLength={100}
                  autoCorrect={false} autoCapitalize="none" returnKeyType="search" style={[styles.field, { color: p.text }]} />
              </>}
              <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} style={styles.button}>
                <Ionicons name="close" size={23} color={p.secondary}/>
              </Pressable>
            </View>
            {opened ? (
              <ScrollView style={{ backgroundColor: p.chatBg }} contentContainerStyle={styles.detail}>
                <Text style={[styles.date, { color: p.secondary }]}>{dayLabel(opened.createdAt)}</Text>
                <Bubble galleryId={opened.id} mine={mine(opened)} humanReply={'speakerKind' in opened && opened.speakerKind === 'user'} text={opened.content} attachmentName={opened.attachmentName}
                  botReply={'speakerKind' in opened ? opened.speakerKind === 'bot' : opened.role === 'assistant' && !opened.alert}
                  attachmentUrl={opened.attachmentUrl} fileGroup={groupId} chatKey={openedKey?.startsWith('instance:') ? openedKey : undefined}
                  time={time(opened)} saveFrom={name} moderationOptions={lineOptions(opened)} />
              </ScrollView>
            ) : query ? (
              <FlatList keyboardShouldPersistTaps="handled" data={current?.messages ?? []} keyExtractor={m => m.id}
                ListEmptyComponent={<View style={styles.notice}>
                  <Text accessibilityLiveRegion="polite" style={{ color: p.secondary }}>
                    {current ? current.error ?? t('chat.noSearchResults') : t('sessions.searchingMessages')}
                  </Text>
                  {current?.error ? <SmallButton label={t('common.tryAgain')} onPress={() => { setResult(null); setAttempt(n => n + 1) }} /> : null}
                </View>}
                ListFooterComponent={current?.messages.length === 100 ? <Text style={[styles.notice, { color: p.secondary }]}>{t('chat.searchLimit')}</Text> : undefined}
                renderItem={({ item }) => (
                  <Pressable accessibilityRole="button" onPress={() => {
                    Keyboard.dismiss()
                    if (!showInChat(item.id)) setOpened(item)
                  }} style={({ pressed }) => [styles.row, { borderColor: p.border, backgroundColor: pressed ? p.chip : p.bg }]}>
                    <View style={styles.byline}>
                      <Text numberOfLines={1} style={{ flex: 1, color: p.text, fontWeight: '600' }}>{author(item)}</Text>
                      <Text style={{ color: p.secondary, fontSize: 13 }}>{dayLabel(item.createdAt)} · {time(item)}</Text>
                    </View>
                    <Text numberOfLines={3} style={{ color: p.text }}>
                      {highlightParts(excerpt(item, query), query).map((part, i) => part.hit
                        ? <Text key={i} style={{ color: p.primary, fontWeight: '700' }}>{part.text}</Text> : part.text)}
                    </Text>
                  </Pressable>
                )} />
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      {moderation.element}
      {/* A failed block or report, or "reported but not blocked", is said here, not behind this sheet. */}
      <ToastInModal />
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)' },
  frame: { flex: 1, alignItems: 'center', paddingHorizontal: 8, paddingVertical: 12 },
  panel: { width: '100%', maxWidth: 620, maxHeight: '100%', flexShrink: 1, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, overflow: 'hidden' },
  bar: { flexDirection: 'row', alignItems: 'center', paddingLeft: 14, paddingRight: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  field: { flex: 1, minWidth: 0, paddingHorizontal: 8, paddingVertical: 12, fontSize: 16 },
  button: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  byline: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 },
  row: { paddingVertical: 11, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  notice: { padding: 16, gap: 8, alignItems: 'flex-start' },
  detail: { padding: 12 },
  date: { alignSelf: 'center', marginBottom: 10 },
})
