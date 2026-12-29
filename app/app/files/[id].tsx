import { rightClick } from '../../src/rightClick'
import { WallpaperBubbles } from '../../src/WallpaperSurface'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Image, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native'
import { Alert } from '../../src/notice'
import { toast } from '../../src/toast'
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { DesktopChatShell } from '../../src/DesktopShell'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as Clipboard from 'expo-clipboard'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useAuth } from '../../src/auth'
import { ApiError } from '../../src/api'
import { API_BASE_URL } from '../../src/config'
import { hasDesktopDocumentOpener, openDesktopDocument } from '../../src/desktopDocument'
import { errorMessage, useLoad, useNow } from '../../src/hooks'
import { ActionSheet, type SheetOption } from '../../src/ActionSheet'
import { TextPrompt } from '../../src/TextPrompt'
import { limitMb, pickDocuments, pickFiles } from '../../src/pickFile'
import { takeDelivery } from '../../src/share'
import { CsvExcerpt, CsvSheet, savedFileLabels, useCsvPreview } from '../../src/SavedCsv'
import { MAX_SAVED_CSV_BYTES } from '../../shared/filePreview'
import { pasteImageFile, usePastedPicture, useClipboardImage, type PasteResult } from '../../src/pasteImage'
import { useWebFileIntake } from '../../src/webFileIntake'
import { downloadBlobUrl } from '../../src/desktopDownload'
import { downloadToPhone, openInOtherApp, saveToPhone } from '../../src/fileActions'
import { FILE_BOT_MAX_BYTES, fileKind, formatBytes } from '../../src/fileBots'
import { MAX_NOTE_CHARS, PICTURE_RETRIES, afterPictureError, filterSaved, isSavedPicture, pictureGaveUp, savedPictureUrl, splitNote, whileStarting, type PictureLoad, type SavedTab } from '../../src/savedChat'
import { cacheMedia, cachedMedia, forgetMedia, knownRatio, rememberRatio, seedMedia } from '../../src/mediaCache'
import { AttachSheet, ChatHeader, ChatIntro, ChatWallpaper, Composer, DaySeparator } from '../../src/chatUi'
import { ImageViewer } from '../../src/ImageViewer'
import { Markdown } from '../../src/Markdown'
import { SavedAvatar } from '../../src/SavedAvatar'
import { currentShareEpoch, startShare } from '../../src/share'
import { clockTime, dayKey, dayLabel } from '../../src/format'
import { usePalette } from '../../src/theme'
import { Banner, FilterChip } from '../../src/ui'
import { formatDate, t, tn } from '../../src/i18n'
import type { FileBotFile, PickedFile } from '../../src/types'
import { useLaunchTerms } from '../../src/launchModeration'

const KIND_COLORS: Record<string, string> = { PDF: '#dc2626', ZIP: '#7c3aed', DOCX: '#2563eb', XLSX: '#15803d', CSV: '#15803d' }

const opensAsDesktopPdf = (item: FileBotFile) => item.kind === 'file' && fileKind(item.name) === 'PDF' && hasDesktopDocumentOpener()

/** The bubble's picture: a ~720 px copy, kept on the phone after the first download. */
const PREVIEW_WIDTH = 720
/** Between two tries of a picture (src/savedChat.ts counts them). */
const PICTURE_RETRY_MS = 5000

/**
 * A Saved chat, like Telegram's Saved Messages: notes, links, photos and files the person
 * sends themselves, newest at the bottom. The files sit in a folder on one of their own bots.
 */
export default function SavedChatScreen() {
  const { id, name: initialName, q } = useLocalSearchParams<{ id: string; name?: string; q?: string }>()
  const { api, mediaHeaders } = useAuth()
  const p = usePalette()
  const now = useNow()
  // A link anyone can open: the community rules first. Opening or saving a file myself is not a share.
  const terms = useLaunchTerms()
  const bots = useLoad(() => api.fileBots(), { cacheKey: 'file-bots' })
  const bot = bots.data?.fileBots.find((b) => b.id === id)
  const items = useLoad(() => api.fileBotFiles(id), { cacheKey: `file-bot-files:${id}` })
  const [tab, setTab] = useState<SavedTab>('all')
  const [searching, setSearching] = useState(!!q)
  const [query, setQuery] = useState(q ?? '')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [pdfProgress, setPdfProgress] = useState<string | null>(null)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sheet, setSheet] = useState<FileBotFile | null>(null)
  const [linkFor, setLinkFor] = useState<FileBotFile | null>(null)
  const [editingNote, setEditingNote] = useState<FileBotFile | null>(null)
  const [renaming, setRenaming] = useState<FileBotFile | null>(null)
  const [viewing, setViewing] = useState<FileBotFile | null>(null)
  const [csvId, setCsvId] = useState<string | null>(null)
  const [botMenu, setBotMenu] = useState(false)
  const [renamingBot, setRenamingBot] = useState(false)
  const all = useMemo(() => items.data?.files ?? [], [items.data])
  const csvFile = csvId ? all.find(file => file.id === csvId) : undefined
  const labelFor = useMemo(() => savedFileLabels(all.filter(file => file.kind === 'file').map(file => file.name)), [all])
  const [focusId, setFocusId] = useState<string | null>(null)
  const listRef = useRef<FlatList<FileBotFile>>(null)
  const [jumpTo, setJumpTo] = useState<string | null>(null)
  const inChat = focusId !== null
  const list = useMemo(() => inChat ? all : filterSaved(all, tab, query), [all, tab, query, inChat])
  const jumpIndex = jumpTo ? list.findIndex((f) => f.id === jumpTo) : -1
  const visibleIds = useRef(new Set<string>())
  const [visibleCsv, setVisibleCsv] = useState<string[]>([])
  const trackVisible = useCallback(({ viewableItems }: { viewableItems: Array<{ key: string; item: FileBotFile }> }) => {
    visibleIds.current = new Set(viewableItems.map((row) => row.key))
    const ids = viewableItems.filter(({ item }) => item.kind === 'file' && fileKind(item.name) === 'CSV' && item.size <= MAX_SAVED_CSV_BYTES).map(row => row.key)
    setVisibleCsv(previous => previous.length === ids.length && previous.every((key, index) => key === ids[index]) ? previous : ids)
  }, [])
  const showResult = (id: string | null) => {
    Keyboard.dismiss()
    visibleIds.current.clear()
    setJumpTo(id ?? focusId)
    setFocusId(id)
  }

  // The two lists have different row heights. Wait for layout, then refine the
  // estimated offset as the virtualized list measures the destination rows.
  useEffect(() => {
    if (!jumpTo) return
    if (jumpIndex < 0) {
      setJumpTo(null)
      return
    }
    let delay = 100
    let timer: ReturnType<typeof setTimeout>
    const center = () => {
      listRef.current?.scrollToIndex({ index: jumpIndex, viewPosition: 0.5, animated: false })
      if (visibleIds.current.has(jumpTo)) {
        setJumpTo(null)
        return
      }
      timer = setTimeout(center, delay)
      delay = Math.min(delay * 2, 1000)
    }
    timer = setTimeout(center, 50)
    return () => clearTimeout(timer)
  }, [jumpIndex, jumpTo, focusId])
  const title = bot?.name ?? initialName ?? t('saved.defaultName')
  const progress = busy ?? pdfProgress
  const waking = () => setBusy(t('files.wakingHost'))
  const add = useCallback((row: FileBotFile) => items.setData((prev) => (prev ? { files: [row, ...prev.files] } : { files: [row] })), [items])

  const sendNote = async () => {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    try {
      for (const piece of splitNote(text)) add(await api.addFileBotNote(id, piece))
      setDraft('')
      void bots.refetch()
    } catch (e) {
      Alert.alert(t('saved.notSaved'), errorMessage(e))
    } finally {
      setSending(false)
    }
  }

  const upload = async (picked: PickedFile[]) => {
    const big = picked.filter((f) => f.size !== null && f.size > FILE_BOT_MAX_BYTES)
    const ok = picked.filter((f) => !big.includes(f))
    let done = 0
    const failed: string[] = []
    // Every file goes as the account that picked them: the batch stops if another one signs in.
    const asOf = api.session()
    for (const f of ok) {
      if (!asOf.current()) break
      setBusy(ok.length > 1 ? t('files.uploading', { n: done + 1, total: ok.length }) : t('saved.sendingFile'))
      try {
        const row = await whileStarting(() => api.uploadFileBotFile(id, f, undefined, asOf), waking)
        // A photo sent from here is shown from the phone's own copy: never downloaded back.
        if (isSavedPicture(row)) seedMedia(savedPictureUrl(id, row.id, PREVIEW_WIDTH), f.uri)
        add(row)
        done++
      } catch (e) {
        if (!asOf.current()) break
        failed.push(`${f.name}: ${errorMessage(e)}`)
      }
    }
    setBusy(null)
    if (!asOf.current()) return
    const lines = [...big.map((f) => t('files.tooBig', { name: f.name, limit: limitMb(FILE_BOT_MAX_BYTES) })), ...failed]
    if (lines.length) {
      // Alert shows nothing in the Mac app: say it in the notice bar there.
      if (Platform.OS === 'web') setNotice(`${t('files.someNotUploaded')}\n${lines.join('\n')}`)
      else Alert.alert(t('files.someNotUploaded'), lines.join('\n'))
    }
    void bots.refetch()
  }

  // Shared here from another app ("Send to…" → a Saved chat): keep the files, then the text as a note.
  useEffect(() => {
    const d = takeDelivery(`saved:${id}`)
    if (!d) return
    void (async () => {
      if (d.files.length) await upload(d.files)
      const text = d.text.trim()
      if (text) {
        try {
          for (const piece of splitNote(text)) add(await api.addFileBotNote(id, piece))
          void bots.refetch()
        } catch (e) {
          Alert.alert(t('saved.notSaved'), errorMessage(e))
        }
      }
      // The screen's first load can answer after these were added: read the list again
      // (reload, not refetch: a refetch is skipped while that first load is still out).
      items.reload()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const attach = async (kind: 'camera' | 'photo' | 'file') => {
    if (kind === 'file') {
      const picked = await pickDocuments()
      if (picked) await upload(picked)
      return
    }
    // Several photos at once; upload() itself says which were too large.
    const r = await pickFiles(kind, 20)
    if (r.ok) await upload([...r.files, ...r.tooLarge])
    else if (r.reason === 'denied') Alert.alert(t('file.cameraDenied'))
    else if (r.reason === 'unavailable' && kind === 'camera') Alert.alert(t('file.cameraFailed'))
  }

  // A copied picture: the phone's own Paste in the message box, or "Paste copied image" in the
  // + menu. It saves at once, like a picked photo.
  const clip = useClipboardImage(true)
  const takePasted = (r: PasteResult) => {
    if (r.ok) void upload([r.file])
    else if (r.reason === 'too_large') Alert.alert(t('chat.imageTooLarge'), t('chat.imageTooLargeBody'))
    else setNotice(t('chat.pasteFailed'))
  }
  usePastedPicture((r) => {
    if (!busy) takePasted(r)
  })
  // The Mac app: Cmd+V of a picture, or files dragged onto the window.
  useWebFileIntake((files) => {
    if (!busy) void upload(files)
  })

  // A short link opened by the phone itself: save, open elsewhere, or hand to a bot.
  const fetchFile = async (f: FileBotFile) => {
    setBusy(t('files.fetching'))
    try {
      const link = await whileStarting(() => api.fileBotLink(id, f.id), waking)
      setBusy(t('files.fetching'))
      return await downloadToPhone(link.url, f.name, f.size)
    } finally {
      setBusy(null)
    }
  }

  const openDesktopPdf = async (f: FileBotFile) => {
    if (pdfProgress) return
    setPdfError(null)
    setPdfProgress(t('files.fetching'))
    try {
      // Keep the local copy keyed to the saved file. Only mint a short link when it needs downloading.
      const resource = `${API_BASE_URL}/api/mobile/file-bots/${encodeURIComponent(id)}/files/${encodeURIComponent(f.id)}`
      const opened = await openDesktopDocument(resource, f.name, undefined, mediaHeaders(), async () => {
        const link = await whileStarting(() => api.fileBotLink(id, f.id), () => setPdfProgress(t('files.wakingHost')))
        setPdfProgress(t('files.fetching'))
        return link.url
      })
      if (!opened) setPdfError(t('files.downloadFailed'))
    } catch (e) {
      setPdfError(e instanceof ApiError ? errorMessage(e) : t('files.downloadFailed'))
    } finally {
      setPdfProgress(null)
    }
  }

  // A phone has no viewer of its own: a tap hands the file straight to another app
  // ("Open with" on Android, the share sheet on iPhone). Long-press keeps the full menu,
  // and the menu also stands in when no installed app takes this kind of file.
  // A tap waits while any open is in flight (held through the download AND the hand-off,
  // since busy clears before the other app opens). The menu's "Send to another app" always
  // runs: opening the menu already cancelled the earlier tap.
  // Anything else done meanwhile (leaving the chat, opening a viewer, menu, dialog or the
  // attach sheet) cancels the pending open for good, even after coming back, so a slow
  // download never pops another app over what the person moved on to.
  const phoneOpening = useRef(0)
  const moves = useRef(0)
  useFocusEffect(
    useCallback(
      () => () => {
        moves.current += 1
      },
      [],
    ),
  )
  const anyOverlay = !!(sheet || linkFor || editingNote || renaming || viewing || csvFile || botMenu || renamingBot || attaching)
  // Layout effect: counted in the same commit the overlay appears in, not a frame later.
  useLayoutEffect(() => {
    if (anyOverlay) moves.current += 1
  }, [anyOverlay])
  const openOnPhone = async (item: FileBotFile, fromMenu = false) => {
    if (!fromMenu && (phoneOpening.current > 0 || busy)) return
    phoneOpening.current += 1
    const at = moves.current
    const stillWanted = () => moves.current === at
    const failed = (e: unknown) => {
      if (stillWanted()) Alert.alert(t('files.didNotWork'), e instanceof Error && !(e instanceof ApiError) ? e.message : errorMessage(e))
    }
    try {
      const file = await fetchFile(item)
      if (!stillWanted()) return
      await openInOtherApp(file).catch((e: unknown) => {
        if (fromMenu) failed(e)
        else if (stillWanted()) setSheet(item)
      })
    } catch (e) {
      failed(e)
    } finally {
      phoneOpening.current -= 1
    }
  }

  const openSavedItem = (item: FileBotFile) => {
    if (isSavedPicture(item)) setViewing(item)
    else if (opensAsDesktopPdf(item)) void openDesktopPdf(item)
    else if (Platform.OS !== 'web') void openOnPhone(item)
    else setSheet(item)
  }

  const act = (fn: () => Promise<void>) => () => {
    fn().catch((e) => {
      const why = e instanceof Error && !(e instanceof ApiError) ? e.message : errorMessage(e)
      // Alert shows nothing in the Mac app: say it in the notice bar there.
      if (Platform.OS === 'web') setNotice(`${t('files.didNotWork')}\n${why}`)
      else Alert.alert(t('files.didNotWork'), why)
    })
  }

  const copyLink = (f: FileBotFile, days: 1 | 7 | 30) =>
    act(async () => {
      if (!terms.allowed()) return
      setBusy(t('files.makingLink'))
      try {
        const link = await whileStarting(() => api.fileBotLink(id, f.id, days), waking)
        await Clipboard.setStringAsync(link.url)
        setNotice(t('files.linkCopied', { date: formatDate(new Date(link.expiresAt), { day: 'numeric', month: 'short' }) }))
      } finally {
        setBusy(null)
      }
    })()

  const remove = (f: FileBotFile) =>
    Alert.alert(f.kind === 'note' ? t('saved.deleteNoteTitle') : t('files.deleteFileTitle'), f.kind === 'note' ? undefined : t('files.deleteFileBody', { name: f.name }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('files.delete'),
        style: 'destructive',
        onPress: act(async () => {
          await api.deleteFileBotFile(id, f.id)
          items.setData((prev) => (prev ? { files: prev.files.filter((x) => x.id !== f.id) } : prev))
          void bots.refetch()
        }),
      },
    ])

  const removeBot = () =>
    Alert.alert(t('saved.deleteChatTitle'), t('saved.deleteChatBody', { name: title }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('files.delete'),
        style: 'destructive',
        onPress: act(async () => {
          await api.deleteFileBot(id)
          bots.setData((prev) => (prev ? { fileBots: prev.fileBots.filter((b) => b.id !== id) } : prev))
          router.back()
        }),
      },
    ])

  const options: SheetOption[] = !sheet
    ? []
    : sheet.kind === 'note'
      ? [
          { label: t('common.copy'), icon: 'copy-outline', onPress: act(async () => {
            await Clipboard.setStringAsync(sheet.note ?? '')
            toast(t('common.copied'))
          }) },
          { label: t('common.share'), icon: 'share-outline', onPress: () => void Share.share({ message: sheet.note ?? '' }).catch(() => undefined) },
          { label: t('saved.editNote'), icon: 'create-outline', onPress: () => setEditingNote(sheet) },
          { label: t('files.delete'), icon: 'trash-outline', danger: true, onPress: () => remove(sheet) },
        ]
      : [
          ...(Platform.OS === 'web'
            ? [{ label: t('conversation.download'), icon: 'download-outline' as const, onPress: act(async () => {
                const file = await fetchFile(sheet)
                downloadBlobUrl(file.uri, sheet.name)
              }) }]
            : []),
          { label: t('files.copyLink'), icon: 'link-outline', onPress: () => setLinkFor(sheet) },
          { label: t('files.sendToApp'), icon: 'share-outline', onPress: opensAsDesktopPdf(sheet)
            ? () => void openDesktopPdf(sheet)
            : Platform.OS !== 'web'
              ? () => void openOnPhone(sheet, true)
              : act(async () => {
                // The Mac app cannot hand a file to another app itself: the browser downloads it.
                setBusy(t('files.fetching'))
                try {
                  const link = await whileStarting(() => api.fileBotLink(id, sheet.id), waking)
                  await Linking.openURL(link.url)
                } finally {
                  setBusy(null)
                }
              }) },
          {
            label: t('files.giveToBot'),
            icon: 'chatbubble-ellipses-outline',
            onPress: act(async () => {
              // One download at a time: a second tap would replace the share the first is opening.
              if (busy) return
              const epoch = currentShareEpoch()
              const local = await fetchFile(sheet)
              if (!startShare([local], epoch)) return
              router.push('/share')
            }),
          },
          ...(Platform.OS === 'android'
            ? [{ label: t('files.saveToPhone'), icon: 'download-outline' as const, onPress: act(async () => void (await saveToPhone(await fetchFile(sheet)))) }]
            : []),
          { label: t('files.rename'), icon: 'create-outline', onPress: () => setRenaming(sheet) },
          { label: t('files.delete'), icon: 'trash-outline', danger: true, onPress: () => remove(sheet) },
        ]

  const tabs: { key: SavedTab; label: string }[] = [
    { key: 'all', label: t('saved.tabAll') },
    { key: 'media', label: t('saved.tabMedia') },
    { key: 'files', label: t('saved.tabFiles') },
    { key: 'links', label: t('saved.tabLinks') },
  ]

  const content = (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.groupedBg }} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      <ChatHeader
        avatar={<SavedAvatar size={34} />}
        title={title}
        subtitle={bot ? tn('saved.subtitle', bot.itemCount ?? bot.fileCount, { host: bot.hostName }) : null}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable
              onPress={() => {
                setJumpTo(null)
                setFocusId(null)
                setSearching((s) => !s)
                setQuery('')
              }}
              hitSlop={10}
              accessibilityLabel={t('saved.search')}
              style={{ paddingHorizontal: 8 }}
            >
              <Ionicons name="search" size={22} color={p.primary} />
            </Pressable>
            <Pressable onPress={() => setBotMenu(true)} hitSlop={10} accessibilityLabel={t('saved.menu')} style={{ paddingLeft: 8 }}>
              <Ionicons name="ellipsis-horizontal-circle-outline" size={24} color={p.primary} />
            </Pressable>
          </View>
        }
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        {inChat ? (
          <Pressable accessibilityRole="button" onPress={() => showResult(null)} style={[styles.contextAction, { backgroundColor: p.card }]}>
            <Ionicons name="arrow-back" size={18} color={p.primary} />
            <Text style={{ color: p.primary, fontWeight: '600' }}>{t('saved.backToResults')}</Text>
            <Text numberOfLines={1} style={{ color: p.secondary, flexShrink: 1 }}>{query}</Text>
          </Pressable>
        ) : searching ? (
          <View style={[styles.search, { backgroundColor: p.card }]}>
            <Ionicons name="search" size={16} color={p.secondary} />
            <TextInput
              value={query}
              onChangeText={(text) => { setJumpTo(null); setQuery(text) }}
              autoFocus
              placeholder={t('saved.search')}
              placeholderTextColor={p.secondary}
              style={{ flex: 1, color: p.text, fontSize: 15, paddingVertical: 8, marginLeft: 6 }}
              clearButtonMode="while-editing"
            />
          </View>
        ) : null}
        {!inChat && <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs} keyboardShouldPersistTaps="handled">
            {tabs.map((x) => (
              <FilterChip key={x.key} label={x.label} active={tab === x.key} onPress={() => { setJumpTo(null); setTab(x.key) }} />
            ))}
          </ScrollView>
        </View>}
        {items.error && !items.data ? <Banner text={items.error} /> : null}
        {items.data && list.length === 0 ? (
          all.length === 0 ? (
            <ChatIntro avatar={<SavedAvatar size={64} />} title={t('saved.emptyTitle')} hint={t('saved.emptyText')} />
          ) : (
            <ChatWallpaper>
              <Text style={[styles.none, { color: p.secondary, backgroundColor: p.card }]}>{query ? t('saved.noMatch') : t('saved.nothingHere')}</Text>
            </ChatWallpaper>
          )
        ) : !items.data ? (
          <View style={{ flex: 1 }}>{!items.error ? <ActivityIndicator style={{ marginTop: 32 }} color={p.secondary} /> : null}</View>
        ) : (
          <ChatWallpaper>
            <FlatList
              key={inChat ? 'context' : 'results'}
              ref={listRef}
              data={list}
              initialScrollIndex={jumpIndex > 5 ? jumpIndex - 5 : undefined}
              onViewableItemsChanged={trackVisible}
              onScrollBeginDrag={() => { setJumpTo(null) }}
              onScrollToIndexFailed={({ index, averageItemLength }) => {
                listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })
              }}
              inverted
              keyExtractor={(f) => f.id}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8 }}
              renderItem={({ item, index }) => {
                // Inverted list: the next index is the older item.
                const older = list[index + 1]
                const newDay = !older || dayKey(older.createdAt) !== dayKey(item.createdAt)
                return (
                  <View style={{ marginTop: 6 }}>
                    {newDay ? <DaySeparator label={dayLabel(item.createdAt, now)} /> : null}
                    <View style={newDay ? { marginTop: 6 } : null}>
                      <SavedItem fileBotId={id} item={item} label={item.kind === 'file' ? labelFor(item.name) : ''} highlighted={focusId === item.id} loadCsv={visibleCsv.includes(item.id)}
                        onPreview={() => setCsvId(item.id)} onOpen={() => openSavedItem(item)} onMenu={() => setSheet(item)} />
                      {!inChat && (query.trim() || tab !== 'all') ? (
                        <Pressable accessibilityRole="button" onPress={() => showResult(item.id)} style={[styles.contextAction, styles.jump, { backgroundColor: p.card }]}>
                          <Ionicons name="return-down-forward" size={16} color={p.primary} />
                          <Text style={{ color: p.primary, fontWeight: '600' }}>{t('chatFiles.showInChat')}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                )
              }}
            />
          </ChatWallpaper>
        )}
        {progress ? (
          <View style={[styles.busy, { backgroundColor: p.card }]}>
            <ActivityIndicator size="small" color={p.primary} />
            <Text style={{ color: p.text, marginLeft: 8, fontSize: 14, flex: 1 }}>{progress}</Text>
          </View>
        ) : pdfError ? (
          <Pressable onPress={() => setPdfError(null)} accessibilityRole="button" accessibilityLabel={t('common.close')}>
            <Banner text={pdfError} />
          </Pressable>
        ) : notice ? (
          <Pressable onPress={() => setNotice(null)} accessibilityRole="button" accessibilityLabel={t('common.close')}>
            <Banner text={notice} tone="info" />
          </Pressable>
        ) : null}
        <Composer
          value={draft}
          onChange={setDraft}
          onSend={() => void sendNote()}
          onAttach={busy ? undefined : () => void clip.recheck().then(() => setAttaching(true))}
          sending={sending}
          placeholder={t('saved.placeholder')}
        />
      </KeyboardAvoidingView>

      <AttachSheet
        visible={attaching}
        title={t('saved.attachTitle')}
        onPick={(kind) => void attach(kind)}
        onPaste={
          clip.available
            ? () => {
                setAttaching(false)
                void pasteImageFile().then(takePasted)
              }
            : undefined
        }
        onClose={() => setAttaching(false)}
      />
      {viewing ? (
        <SavedPictureViewer fileBotId={id} item={viewing} onClose={() => setViewing(null)} />
      ) : null}
      {csvFile ? <CsvSheet key={csvFile.id} fileBotId={id} file={csvFile} name={labelFor(csvFile.name)} onClose={() => setCsvId(null)} /> : null}
      <ActionSheet
        visible={!!sheet}
        title={sheet?.kind === 'file' ? sheet.name : undefined}
        subtitle={sheet ? [sheet.kind === 'file' ? formatBytes(sheet.size) : null, sheet.source ? t('saved.from', { source: sheet.source }) : null].filter(Boolean).join(' · ') || undefined : undefined}
        options={options}
        cancel
        onClose={() => setSheet(null)}
      />
      <ActionSheet
        visible={!!linkFor}
        title={t('files.linkFor')}
        subtitle={t('files.linkHelp')}
        options={
          linkFor
            ? [
                { label: t('files.link1'), icon: 'time-outline', onPress: () => copyLink(linkFor, 1) },
                { label: t('files.link7'), icon: 'calendar-outline', onPress: () => copyLink(linkFor, 7) },
                { label: t('files.link30'), icon: 'calendar-number-outline', onPress: () => copyLink(linkFor, 30) },
              ]
            : []
        }
        cancel
        onClose={() => setLinkFor(null)}
      />
      <ActionSheet
        visible={botMenu}
        title={title}
        subtitle={bot ? t('files.keptIn', { host: bot.hostName }) : undefined}
        options={[
          { label: t('saved.renameChat'), icon: 'create-outline', onPress: () => setRenamingBot(true) },
          { label: t('saved.deleteChat'), icon: 'trash-outline', danger: true, onPress: removeBot },
        ]}
        cancel
        onClose={() => setBotMenu(false)}
      />
      <TextPrompt
        visible={!!editingNote}
        title={t('saved.editNote')}
        initial={editingNote?.note ?? ''}
        multiline
        maxLength={MAX_NOTE_CHARS}
        onClose={() => setEditingNote(null)}
        onSaveAsync={async (text) => {
          if (!editingNote || text === editingNote.note) return
          const updated = await api.editFileBotNote(id, editingNote.id, text)
          items.setData((prev) => (prev ? { files: prev.files.map((item) => item.id === updated.id ? updated : item) } : prev))
          void items.refetch()
          void bots.refetch()
        }}
      />
      <TextPrompt
        visible={!!renaming}
        title={t('files.renameTitle')}
        initial={renaming?.name ?? ''}
        maxLength={255}
        onClose={() => setRenaming(null)}
        onSave={(v) => {
          const f = renaming
          setRenaming(null)
          if (!f || !v.trim() || v.trim() === f.name) return
          act(async () => {
            const r = await api.renameFileBotFile(id, f.id, v.trim())
            items.setData((prev) => (prev ? { files: prev.files.map((x) => (x.id === f.id ? { ...x, name: r.name } : x)) } : prev))
          })()
        }}
      />
      <TextPrompt
        visible={renamingBot}
        title={t('saved.renameChat')}
        initial={title}
        maxLength={60}
        onClose={() => setRenamingBot(false)}
        onSave={(v) => {
          setRenamingBot(false)
          const clean = v.replace(/\s+/g, ' ').trim()
          if (!clean || clean === title) return
          act(async () => {
            await api.renameFileBot(id, clean)
            bots.setData((prev) => (prev ? { fileBots: prev.fileBots.map((b) => (b.id === id ? { ...b, name: clean } : b)) } : prev))
          })()
        }}
      />
      {terms.element}
    </SafeAreaView>
  )
  return Platform.OS === 'ios' && Platform.isPad
    ? <DesktopChatShell kind="chats" activeId={`saved:${id}`}>{content}</DesktopChatShell>
    : content
}

/** One saved item as the person's own bubble: a note, a picture, or a file row. */
function SavedItem({ fileBotId, item, label, highlighted, loadCsv, onPreview, onOpen, onMenu }: {
  label: string
  highlighted: boolean; fileBotId: string; item: FileBotFile; loadCsv: boolean
  onPreview: () => void; onOpen: () => void; onMenu: () => void
}) {
  const outline = useContext(WallpaperBubbles)?.outline
  const p = usePalette()
  const picture = isSavedPicture(item)
  const csv = item.kind === 'file' && !picture && fileKind(item.name) === 'CSV'
  const preview = useCsvPreview(fileBotId, item, csv && loadCsv, false)
  const meta = (
    <Text style={[styles.meta, { color: p.mineMeta }]} numberOfLines={1}>
      {item.source ? `${t('saved.from', { source: item.source })} · ` : ''}
      {clockTime(item.createdAt)}
    </Text>
  )
  return (
    <Pressable
      onPress={item.kind === 'note' ? undefined : csv && preview ? onPreview : onOpen}
      onLongPress={onMenu} {...rightClick(onMenu)}
      delayLongPress={350}
      accessibilityHint={t('saved.longPress')}
      style={[styles.bubble, outline, { backgroundColor: p.mineBubble }, picture && { padding: 4 }, highlighted && { borderColor: p.primary, borderWidth: 3 }]}
    >
      {item.kind === 'note' ? (
        <Markdown text={item.note ?? ''} bg={p.mineBubble} />
      ) : picture ? (
        <SavedPicture fileBotId={fileBotId} item={item} />
      ) : (
        <View style={styles.fileRow}>
          <View style={[styles.kind, { backgroundColor: KIND_COLORS[fileKind(item.name)] ?? '#64748b' }]}>
            <Text style={styles.kindText} numberOfLines={1}>{fileKind(item.name).slice(0, 4)}</Text>
          </View>
          <View style={{ flexShrink: 1, marginLeft: 10 }}>
            <Text style={{ color: p.text, fontSize: 15, fontWeight: '600' }} numberOfLines={2} ellipsizeMode="middle">{label}</Text>
            <Text style={{ color: p.mineMeta, fontSize: 12, marginTop: 2 }}>
              {formatBytes(item.size)}{csv && preview ? ' · ' + t('saved.csvSize', { rows: preview.rowCount, columns: preview.columns }) : ''}
            </Text>
          </View>
        </View>
      )}
      {csv && preview ? <CsvExcerpt data={preview} meta={meta} /> :
        <View style={picture ? { paddingHorizontal: 6, paddingBottom: 2 } : null}>{meta}</View>}
    </Pressable>
  )
}

/** A saved picture in its bubble, from the phone's copy once seen; its own shape, not square, when known. */
function SavedPicture({ fileBotId, item }: { fileBotId: string; item: FileBotFile }) {
  const p = usePalette()
  const { mediaHeaders } = useAuth()
  const url = savedPictureUrl(fileBotId, item.id, PREVIEW_WIDTH)
  const [state, setState] = useState<PictureLoad>(() => ({ uri: cachedMedia(url), failed: false, tries: 0 }))
  const [ratio, setRatio] = useState(() => knownRatio(url) ?? 1)
  useEffect(() => {
    if (state.uri) return
    // A sleeping bot is turned on by the first try (409 meanwhile): try again while it starts.
    if (state.failed) {
      if (state.tries >= PICTURE_RETRIES) return
      const timer = setTimeout(() => setState((s) => ({ ...s, failed: false })), PICTURE_RETRY_MS)
      return () => clearTimeout(timer)
    }
    let alive = true
    void cacheMedia(url, mediaHeaders()).then((u) => {
      if (alive) setState((s) => ({ uri: u, failed: !u, tries: s.tries + (u ? 0 : 1) }))
    })
    return () => {
      alive = false
    }
    // mediaHeaders is read once per picture; a new token does not change the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, state.uri, state.failed])
  const width = ratio >= 1 ? 240 : Math.max(140, 240 * ratio)
  const height = Math.min(320, width / ratio)
  if (pictureGaveUp(state)) {
    return (
      // Said, with a way back: a tap starts the download over (it stopped after several tries).
      <Pressable onPress={() => setState({ uri: null, failed: false, tries: 0 })} accessibilityRole="button" accessibilityLabel={`${item.name}. ${t('common.pictureFailed')}`} style={[styles.fileRow, { padding: 8 }]}>
        <Ionicons name="refresh" size={22} color={p.mineMeta} />
        <View style={{ marginLeft: 8, flexShrink: 1 }}>
          <Text style={{ color: p.text }} numberOfLines={1}>{item.name}</Text>
          <Text style={{ color: p.mineMeta, fontSize: 12, marginTop: 1 }} numberOfLines={2}>{t('common.pictureFailed')}</Text>
        </View>
      </Pressable>
    )
  }
  return (
    <View style={{ width, height, borderRadius: 14, overflow: 'hidden', backgroundColor: p.chip, alignItems: 'center', justifyContent: 'center' }}>
      {state.uri ? (
        <Image
          source={{ uri: state.uri }}
          style={{ width, height }}
          resizeMode="cover"
          accessibilityLabel={item.name}
          onLoad={(e) => {
            const s = e.nativeEvent.source
            if (s && s.width > 0 && s.height > 0) {
              setRatio(s.width / s.height)
              rememberRatio(url, s.width / s.height)
            }
          }}
          // The phone cleared the saved copy (or it is damaged): drop it and download again.
          onError={() => void forgetMedia(url).then(() => setState(afterPictureError))}
        />
      ) : (
        <ActivityIndicator color={p.secondary} />
      )}
    </View>
  )
}

/**
 * Full screen: the bubble's smaller copy at once (already on this device), and the original,
 * for zooming in, swapped in when it has downloaded. Without the smaller copy the viewer sat
 * on a spinner until a several-MB original came all the way from the bot.
 */
function SavedPictureViewer({ fileBotId, item, onClose }: { fileBotId: string; item: FileBotFile; onClose: () => void }) {
  const { mediaHeaders } = useAuth()
  const source = useMemo(
    () => ({ uri: savedPictureUrl(fileBotId, item.id), headers: mediaHeaders(), preview: savedPictureUrl(fileBotId, item.id, PREVIEW_WIDTH) }),
    [fileBotId, item.id, mediaHeaders],
  )
  return <ImageViewer source={source} name={item.name} visible onClose={onClose} pictureKey={savedPictureUrl(fileBotId, item.id)} />
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 12, marginTop: 8, borderRadius: 10, paddingHorizontal: 10 },
  tabs: { paddingHorizontal: 12, paddingVertical: 8 },
  none: { alignSelf: 'center', fontSize: 14, margin: 24, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, overflow: 'hidden', textAlign: 'center' },
  busy: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 12, marginBottom: 6, borderRadius: 10, padding: 10 },
  contextAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12 },
  jump: { alignSelf: 'flex-end', borderRadius: 16, marginTop: 3 },
  bubble: { alignSelf: 'flex-end', maxWidth: '84%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, borderBottomRightRadius: 4 },
  meta: { fontSize: 11, marginTop: 3, alignSelf: 'flex-end' },
  fileRow: { flexDirection: 'row', alignItems: 'center' },
  kind: { width: 40, height: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  kindText: { color: '#fff', fontSize: 10, fontWeight: '800' },
})
