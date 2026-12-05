import { rightClick } from '../src/rightClick'
import { useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, ToastAndroid, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi, useAuth } from '../src/auth'
import { absoluteUrl, isOwnUrl } from '../src/api'
import { API_BASE_URL } from '../src/config'
import { openDesktopDocument } from '../src/desktopDocument'
import { DesktopSubShell } from '../src/DesktopShell'
import { useLoad, useNow } from '../src/hooks'
import { ActionSheet } from '../src/ActionSheet'
import { ImageViewer } from '../src/ImageViewer'
import { PREVIEW_WIDTH } from '../src/chatUi'
import { FILE_KINDS, fileBots, fileExt, fileKindOf, fileRows, fileTileColor, filterFiles, kindCounts, type FileKind } from '../src/chatFiles'
import { shortTime } from '../src/format'
import { usePalette } from '../src/theme'
import { Banner, EmptyState, FilterChip as Chip, FilterChipBar, ListSearch } from '../src/ui'
import { t, tn } from '../src/i18n'
import type { ChatFile } from '../src/types'

/**
 * Files: every file in the person's chats with their own bots, across all sessions, newest
 * first. Each row names its bot and session; tap opens the file, long press (right click on
 * a Mac) also offers to show it in the chat it came from. Opened from the Sessions tab.
 */
export default function ChatFilesScreen() {
  const params = useLocalSearchParams<{ bot?: string }>()
  const api = useApi()
  const { mediaHeaders } = useAuth()
  const p = usePalette()
  const now = useNow()
  const { data, error, refreshing, reload } = useLoad(() => api.chatFiles(), { cacheKey: 'chat-files' })
  const files = useMemo(() => data?.files ?? [], [data])
  const [query, setQuery] = useState('')
  const [botKey, setBotKey] = useState<string | null>(params.bot || null)
  const [kind, setKind] = useState<FileKind | null>(null)
  const [menuFor, setMenuFor] = useState<ChatFile | null>(null)
  const [viewing, setViewing] = useState<{ uri: string; headers?: Record<string, string>; preview?: string; name: string } | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const bots = useMemo(() => fileBots(files), [files])
  // A bot with no files left shows everything again.
  const activeBot = botKey && bots.some((b) => b.key === botKey) ? botKey : null
  const counts = useMemo(() => kindCounts(files, { bot: activeBot, query }), [files, activeBot, query])
  const shown = useMemo(() => filterFiles(files, { bot: activeBot, kind, query }), [files, activeBot, kind, query])
  const rows = useMemo(() => fileRows(shown, now), [shown, now])

  const open = async (f: ChatFile) => {
    setNotice(null)
    const picture = fileKindOf(f.name) === 'image'
    const localBot = f.source === 'bot' && !/^https:\/\//i.test(f.value)
    const url = localBot
      ? `${API_BASE_URL}/api/mobile/chats/${encodeURIComponent(f.key)}/bot-file?path=${encodeURIComponent(f.value)}&m=${encodeURIComponent(f.messageId)}`
      : absoluteUrl(API_BASE_URL, f.value)
    if (picture) {
      if (!isOwnUrl(API_BASE_URL, url)) return openUrl(url, f.name)
      return setViewing({ uri: url, headers: mediaHeaders(), preview: localBot ? url.replace('&m=', `&w=${PREVIEW_WIDTH}&m=`) : undefined, name: f.name })
    }
    if (opening) return
    setOpening(f.id)
    try {
      const downloadUrl = async () => localBot ? (await api.botFileLink(f.key, f.value)).url : url
      if (!await openDesktopDocument(url, f.name, f.messageId, mediaHeaders(), localBot ? downloadUrl : undefined)) {
        openUrl(await downloadUrl(), f.name)
      }
    } catch {
      setNotice(t('chat.fileOpenFailedMoved', { name: f.name }))
    } finally {
      setOpening(null)
    }
  }

  const openUrl = (url: string, name: string) => {
    if (Platform.OS === 'android') ToastAndroid.show(t('chat.openingName', { name }), ToastAndroid.SHORT)
    WebBrowser.openBrowserAsync(url).catch(() => setNotice(t('chat.fileOpenFailedPhone', { name })))
  }

  // The session it is in, scrolled to the message (the current session opens as the live chat).
  const showInChat = (f: ChatFile) =>
    router.push({
      pathname: '/chat/[key]',
      params: { key: f.key, session: f.sessionCurrent ? '' : f.sessionId, focus: f.messageId, name: f.botName, color: f.color, letter: f.avatarLetter, type: f.framework, chattable: '1' },
    })

  const header = (
    <View style={{ paddingTop: 10 }}>
      {files.length > 0 ? (
        <ListSearch value={query} placeholder={tn('chatFiles.searchN', files.length)} onChangeText={setQuery} />
      ) : null}
      {bots.length > 1 ? (
        <FilterChipBar>
          <Chip label={t('sessions.allBots')} active={!activeBot} onPress={() => setBotKey(null)} />
          {bots.map((b) => (
            <Chip key={b.key} label={b.name} active={activeBot === b.key} onPress={() => setBotKey(b.key)} />
          ))}
        </FilterChipBar>
      ) : null}
      {files.length > 0 ? (
        <FilterChipBar compactTop={bots.length > 1}>
          <Chip label={t('chatFiles.kindCount', { kind: t('chatFiles.all'), count: counts.all })} active={!kind} onPress={() => setKind(null)} />
          {FILE_KINDS.filter((k) => counts[k] > 0 || kind === k).map((k) => (
            <Chip key={k} label={t('chatFiles.kindCount', { kind: t(`chatFiles.kind.${k}`), count: counts[k] })} active={kind === k} onPress={() => setKind(k)} />
          ))}
        </FilterChipBar>
      ) : null}
      {error ? <Banner text={error} /> : null}
      {notice ? <Banner text={notice} /> : null}
    </View>
  )

  return (
    <DesktopSubShell active="sessions" title={t('chatFiles.title')} backHref="/sessions">
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          data ? (
            files.length > 0 ? (
              <Text style={{ color: p.secondary, fontSize: 15, textAlign: 'center', marginTop: 32, paddingHorizontal: 24 }}>{t('chatFiles.noMatch')}</Text>
            ) : (
              <EmptyState icon="folder-open-outline" title={t('chatFiles.emptyTitle')} text={t('chatFiles.emptyText')} />
            )
          ) : error ? undefined : (
            <ActivityIndicator style={{ marginTop: 40 }} color={p.secondary} />
          )
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} />}
        renderItem={({ item }) =>
          item.kind === 'section' ? (
            <Text style={[styles.section, { color: p.secondary }]}>{item.label}</Text>
          ) : (
            <FileRowView file={item.file} now={now} opening={opening === item.file.id} onOpen={open} onOptions={setMenuFor} />
          )
        }
      />
      <ActionSheet
        visible={!!menuFor}
        title={menuFor?.name}
        subtitle={menuFor ? fileSub(menuFor) : undefined}
        options={
          menuFor
            ? [
                { label: t('common.open'), icon: 'open-outline', onPress: () => void open(menuFor) },
                { label: t('chatFiles.showInChat'), icon: 'chatbubble-ellipses-outline', onPress: () => showInChat(menuFor) },
              ]
            : []
        }
        cancel
        onClose={() => setMenuFor(null)}
      />
      {viewing ? <ImageViewer source={{ uri: viewing.uri, headers: viewing.headers, preview: viewing.preview }} name={viewing.name} visible onClose={() => setViewing(null)} /> : null}
    </View>
    </DesktopSubShell>
  )
}

/** "Bot · session" under a file's name. */
function fileSub(f: ChatFile): string {
  return t('chatFiles.sub', { bot: f.botName, session: f.sessionTitle ?? t('chatFiles.earlierSession') })
}

function FileRowView({ file: f, now, opening, onOpen, onOptions }: { file: ChatFile; now: Date; opening: boolean; onOpen: (f: ChatFile) => void; onOptions: (f: ChatFile) => void }) {
  const p = usePalette()
  const ext = fileExt(f.name)
  const picture = fileKindOf(f.name) === 'image'
  return (
    <Pressable
      onPress={() => onOpen(f)}
      onLongPress={() => onOptions(f)}
      {...rightClick(() => onOptions(f))}
      accessibilityRole="button"
      accessibilityLabel={t('chat.openFile', { name: f.name })}
      accessibilityHint={t('chatFiles.rowHint')}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
    >
      <View style={[styles.tile, { backgroundColor: fileTileColor(f.name) }]}>
        {picture ? (
          <Ionicons name="image-outline" size={20} color="#ffffff" />
        ) : (
          <Text style={styles.tileText} numberOfLines={1}>
            {(ext || '?').slice(0, 4).toUpperCase()}
          </Text>
        )}
      </View>
      <View style={[styles.body, { borderBottomColor: p.border }]}>
        <View style={styles.top}>
          <Text style={[styles.name, { color: p.text }]} numberOfLines={1}>
            {f.name}
          </Text>
          {opening ? <ActivityIndicator size="small" color={p.secondary} /> : <Text style={{ color: p.secondary, fontSize: 13 }}>{shortTime(f.at, now)}</Text>}
        </View>
        <View style={[styles.top, { marginTop: 2 }]}>
          <Text style={{ color: p.secondary, fontSize: 14, flex: 1 }} numberOfLines={1}>
            {f.source === 'upload' ? <Text style={{ color: p.secondary }}>{t('chatFiles.sentByYouDot')}</Text> : null}
            {fileSub(f)}
          </Text>
          <Pressable onPress={() => onOptions(f)} hitSlop={10} accessibilityLabel={t('chatFiles.optionsFor', { name: f.name })} style={{ paddingLeft: 8 }}>
            <Ionicons name="ellipsis-horizontal" size={18} color={p.secondary} />
          </Pressable>
        </View>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  chips: { paddingHorizontal: 16, paddingVertical: 10 },
  section: { fontSize: 13, fontWeight: '600', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, textTransform: 'uppercase', letterSpacing: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16 },
  tile: { width: 38, height: 38, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  tileText: { color: '#ffffff', fontSize: 10, fontWeight: '700' },
  body: { flex: 1, marginLeft: 12, paddingVertical: 11, paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  name: { fontSize: 16, fontWeight: '600', flex: 1, marginRight: 8 },
})
