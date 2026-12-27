import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Clipboard from 'expo-clipboard'
import * as FileSystem from 'expo-file-system/legacy'
import { ActionSheet, type SheetOption } from './ActionSheet'
import { ApiError } from './api'
import { useApi } from './auth'
import { conversationDocument, conversationFilename, conversationNotes, conversationTranscript, type ConversationLine } from './conversationText'
import { saveToPhone } from './fileActions'
import { t } from './i18n'
import { usePalette } from './theme'
import { SmallButton } from './ui'
import { useLaunchTerms } from './launchModeration'

type Action = 'share' | 'export' | 'notes'
type Tab = 'original' | 'notes'
type Format = 'md' | 'txt'
type Review = { action: Action; title: string; lines: ConversationLine[]; text: string }

async function exportFile(name: string, text: string, format: Format) {
  const type = format === 'md' ? 'text/markdown' : 'text/plain'
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
    const link = document.createElement('a')
    link.href = url
    link.download = name
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  }
  if (!FileSystem.cacheDirectory) throw new Error('No cache directory')
  const dir = `${FileSystem.cacheDirectory}conversation-${Date.now()}-${Math.random().toString(36).slice(2)}/`
  const uri = dir + encodeURIComponent(name)
  await FileSystem.makeDirectoryAsync(dir)
  try {
    await FileSystem.writeAsStringAsync(uri, text)
    return await saveToPhone({ uri, name, type, size: null })
  } finally {
    await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => undefined)
  }
}

const actionTitles = {
  share: 'conversation.share',
  export: 'conversation.export',
  notes: 'conversation.organize',
} as const

export function ConversationActions({ title, lines, otherOptions = [] }: {
  title: string
  lines: ConversationLine[]
  otherOptions?: SheetOption[]
}) {
  const p = usePalette()
  const [menu, setMenu] = useState<Omit<Review, 'action'> | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const openReview = (action: Action) => {
    if (menu) setReview({ ...menu, action })
  }
  const options: SheetOption[] = menu?.text ? [
    { label: t(actionTitles.share), detail: t('conversation.shareDetail'), icon: 'link-outline', onPress: () => openReview('share') },
    { label: t(actionTitles.export), detail: t('conversation.exportDetail'), icon: 'download-outline', onPress: () => openReview('export') },
    { label: t(actionTitles.notes), detail: t('conversation.notesDetail'), icon: 'create-outline', onPress: () => openReview('notes') },
    ...otherOptions,
  ] : otherOptions

  if (!lines.length && !otherOptions.length && !review && !menu) return null
  return (
    <>
      <Pressable
        onPress={() => setMenu({ title, lines, text: conversationTranscript(lines, t('chat.attachmentFallback')) })}
        accessibilityRole="button"
        accessibilityLabel={t('conversation.actions')}
        style={styles.iconButton}
      >
        <Ionicons name="ellipsis-horizontal" size={23} color={p.primary} />
      </Pressable>
      <ActionSheet visible={!!menu} title={title} options={options} cancel onClose={() => setMenu(null)} />
      {review && <ConversationReview review={review} onClose={() => setReview(null)} />}
    </>
  )
}

function ConversationReview({ review, onClose }: { review: Review; onClose: () => void }) {
  const p = usePalette()
  const api = useApi()
  const [tab, setTab] = useState<Tab>(review.action === 'notes' ? 'notes' : 'original')
  const [format, setFormat] = useState<Format>('md')
  const [notes, setNotes] = useState(() => conversationNotes(review.lines, t('conversation.excerpts')))
  const [sharePreview, setSharePreview] = useState(review.action === 'share')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const mounted = useRef(true)
  const running = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const content = tab === 'notes' ? notes.trim() : review.text
  const documentTitle = tab === 'notes' ? `${review.title} · ${t('conversation.notes')}` : review.title
  const startShare = () => {
    setSharePreview(true)
    setLink('')
    setStatus(null)
  }
  const close = () => {
    if (sharePreview && running.current && !link) return
    if (busy || !sharePreview || review.action === 'share') {
      onClose()
      return
    }
    setSharePreview(false)
    setStatus(null)
  }
  const chooseTab = (next: Tab) => {
    setTab(next)
    setStatus(null)
  }

  async function run(action: () => Promise<void>, errorKey: 'conversation.shareError' | 'conversation.exportError') {
    if (running.current) return
    running.current = true
    setBusy(true)
    setStatus(null)
    try {
      await action()
    } catch (error) {
      if (mounted.current) setStatus({
        error: true,
        text: t(error instanceof ApiError && error.code === 'conversation_too_long' ? 'conversation.tooLong' : errorKey),
      })
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  // A link anyone can open: the community rules first (agreed once; until then they open instead).
  const terms = useLaunchTerms()
  const copyLink = () => !link && !terms.allowed() ? undefined : run(async () => {
    const url = link || await api.shareConversation(documentTitle, content)
    if (!mounted.current) return
    setLink(url)
    let copied = false
    try {
      copied = await Clipboard.setStringAsync(url)
    } catch {
      // The selectable URL remains available when the desktop clipboard permission is denied.
    }
    if (mounted.current) setStatus({ text: t(copied ? 'conversation.linkCopied' : 'conversation.linkReady') })
  }, 'conversation.shareError')

  const download = () => run(async () => {
    const text = tab === 'original' && format === 'md'
      ? conversationTranscript(review.lines, t('chat.attachmentFallback'), true)
      : content
    const saved = await exportFile(conversationFilename(documentTitle, format), conversationDocument(documentTitle, text, format), format)
    if (saved && mounted.current && Platform.OS !== 'ios') setStatus({ text: t('common.saved') })
  }, 'conversation.exportError')

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: p.bg }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={[styles.header, { borderBottomColor: p.border }]}>
            <View style={{ flex: 1 }}>
              <Text accessibilityRole="header" style={{ color: p.text, fontSize: 19, fontWeight: '700' }}>{t(sharePreview ? (tab === 'notes' ? 'conversation.shareNotes' : actionTitles.share) : actionTitles[review.action])}</Text>
              <Text style={{ color: p.secondary, marginTop: 3 }} numberOfLines={1}>{review.title}</Text>
            </View>
            <Pressable onPress={close} disabled={sharePreview && busy && !link} accessibilityRole="button" accessibilityLabel={t(sharePreview && review.action !== 'share' ? 'common.back' : 'common.close')} style={styles.iconButton}>
              <Ionicons name={sharePreview && review.action !== 'share' ? 'arrow-back' : 'close'} size={24} color={p.primary} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            {!sharePreview && (
              <View style={styles.row}>
                <SmallButton label={t('conversation.original')} primary={tab === 'original'} disabled={busy} onPress={() => chooseTab('original')} />
                <SmallButton label={t('conversation.notes')} primary={tab === 'notes'} disabled={busy} onPress={() => chooseTab('notes')} />
              </View>
            )}
            {tab === 'original' && <Text style={{ color: p.secondary }}>{t('conversation.scope')}</Text>}
            {sharePreview && <Text style={{ color: p.text }}>{t('conversation.linkAccess')}</Text>}
            {(tab === 'original' || sharePreview) ? (
              <Text selectable style={[styles.preview, { color: p.text, backgroundColor: p.card, borderColor: p.border }]}>{content}</Text>
            ) : (
              <View style={{ gap: 8 }}>
                <Text style={{ color: p.secondary }}>{t('conversation.editNotes')}</Text>
                <TextInput
                  accessibilityLabel={t('conversation.editNotes')}
                  value={notes}
                  onChangeText={setNotes}
                  editable={!busy}
                  multiline
                  style={[styles.preview, { color: p.text, backgroundColor: p.card, borderColor: p.border, minHeight: 220, textAlignVertical: 'top' }]}
                />
              </View>
            )}
          </ScrollView>
          <View style={[styles.footer, { borderTopColor: p.border }]}>
            {status && <Text accessibilityLiveRegion="polite" style={{ color: status.error ? p.danger : p.secondary }}>{status.text}</Text>}
            {sharePreview && link ? <Text selectable style={{ color: p.primary }}>{link}</Text> : null}
            <View style={[styles.row, { justifyContent: 'center' }]}>
              {busy && <ActivityIndicator color={p.primary} />}
              {sharePreview ? (
                <SmallButton label={t('conversation.copyLink')} primary disabled={busy} onPress={() => void copyLink()} />
              ) : (
                <>
                  <SmallButton label="Markdown" primary={format === 'md'} disabled={busy} onPress={() => setFormat('md')} />
                  <SmallButton label="TXT" primary={format === 'txt'} disabled={busy} onPress={() => setFormat('txt')} />
                  <SmallButton label={t('conversation.download')} icon="download-outline" disabled={busy || !content} onPress={() => void download()} />
                  <SmallButton label={t(tab === 'notes' ? 'conversation.shareNotes' : 'conversation.share')} icon="link-outline" disabled={busy || !content} onPress={startShare} />
                </>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      {terms.element}
    </Modal>
  )
}

const styles = StyleSheet.create({
  iconButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  header: { borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: 14, padding: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  preview: { fontSize: 15, lineHeight: 22, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, alignItems: 'center', gap: 4, padding: 8 },
})
