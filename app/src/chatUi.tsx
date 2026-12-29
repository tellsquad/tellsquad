import { FileCover } from './FileCover'
import { previewKind } from '../shared/filePreview'
import { useWallpaper } from './wallpaper'
import { WallpaperBubbles, useWallpaperBubbles, WallpaperSurface } from './WallpaperSurface'
import { VisitorSummary } from './VisitorSummary'
import { visitorReport } from './visitorReport'
import { reportIcon } from './reportIcon'
import { rightClick } from './rightClick'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, BackHandler, Image, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, ToastAndroid, View, useWindowDimensions } from 'react-native'
import { Alert } from './notice'
import { router, useFocusEffect } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { ActionSheet, type SheetOption } from './ActionSheet'
import { ImageViewer } from './ImageViewer'
import { sealedPageAvailable } from './SealedPage'
import { useGalleryPicture } from './gallery'
import { cacheMedia, cachePdf, cachedMedia, forgetMedia, knownRatio, mediaKey, rememberRatio, seedMedia } from './mediaCache'
import { absoluteUrl, isOwnUrl } from './api'
import { useAuth } from './auth'
import { fileExt } from './chatFiles'
import { API_BASE_URL } from './config'
import { openDesktopDocument } from './desktopDocument'
import { openInOtherApp } from './fileActions'
import { isImageAttachment, linkParts } from './format'
import { errorMessage } from './hooks'
import { Markdown, MentionText, type MentionMember } from './Markdown'
import { MiniAppMessage } from './miniApp/MiniAppCard'
import { endsInText, MAX_MARKDOWN_CHARS, parseMarkdown, readingBlocks } from './markdownParse'
import { mentionHandle, mentionMatches } from './mentions'
import { LEVEL_BARS } from './speechPause'
import type { LevelStore } from './useVoiceInput'
import { MESSAGE_FONT_CAP, useEffectiveScheme, usePalette } from './theme'
import { COMPACT_BUBBLE, MAX_BUBBLE_WIDTH, READING_BUBBLE } from './tableLayout'
import { stepWords } from './steps'
import { toast } from './toast'
import { commandComplete, commandHint, commandMatches, commandPick, commandSections, moveHighlight } from './commands'
import type { ChatCommand, ChatMessage, FileBot } from './types'
import { hasSomethingToSave, saveMessage, type SaveParts } from './saveToSaved'
import { COMPOSER_FIELD_ID } from './webFileIntake'
import { startSendTo } from './sendTo'
import { SmallButton } from './ui'
import { Avatar, BotAvatar, TypingDots } from './ui'
import { splitMediaLines, type MediaFile } from './mediaLines'
import { splitReply, type ReplyTarget } from './reply'
import { plainText } from './markdownParse'
import { endTextSelection, getTextSelection, startTextSelection, useTextSelection } from './textSelection'
import { isRtl, t, tn } from './i18n'

export function ChatHeader({
  avatar,
  title,
  subtitle,
  onPressTitle,
  titleHint,
  beforeInfo,
  right,
  hideBack,
}: {
  avatar: React.ReactNode
  title: string
  subtitle?: string | null
  /** Makes the avatar and title one tappable area (the group's info screen). */
  onPressTitle?: () => void
  /** What the tap opens, when it is not a group's info screen; then no info icon is drawn either (the bar has its own buttons). */
  titleHint?: string
  /** Buttons drawn just before the info icon, away from the bar's far corner (a group's New chat). */
  beforeInfo?: React.ReactNode
  /** A button at the end of the bar (a bot's sessions). */
  right?: React.ReactNode
  /** Hides the mobile back chevron when the desktop split shell already keeps the inbox rail visible. */
  hideBack?: boolean
}) {
  const compact = useWindowDimensions().width < 420
  const info = onPressTitle && !titleHint
  const p = usePalette()
  return (
    <View style={[styles.header, { borderBottomColor: p.border, backgroundColor: p.bg, zIndex: 20 }]}>
      {hideBack ? null : (
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          style={{ minWidth: 44, minHeight: 44, justifyContent: 'center' }}
        >
          <Ionicons name={isRtl() ? 'chevron-forward' : 'chevron-back'} size={28} color={p.primary} />
        </Pressable>
      )}
      <Pressable
        onPress={onPressTitle}
        disabled={!onPressTitle}
        accessibilityRole={onPressTitle ? 'button' : undefined}
        accessibilityHint={onPressTitle ? (titleHint ?? t('chat.opensGroupInfo')) : undefined}
        style={{ minHeight: 44, flex: 1, flexDirection: 'row', alignItems: 'center' }}
      >
        {avatar}
        <View style={{ marginLeft: compact ? 6 : 10, flex: 1, minWidth: 0 }}>
          <Text style={[styles.headerTitle, { color: p.text }]} numberOfLines={compact ? 2 : 1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={{ color: p.secondary, fontSize: 12 }} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {info && !beforeInfo ? <Ionicons name="information-circle-outline" size={22} color={p.secondary} style={{ marginLeft: 6 }} /> : null}
      </Pressable>
      {beforeInfo}
      {info && beforeInfo && !compact ? (
        <Pressable onPress={onPressTitle} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('chat.opensGroupInfo')} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="information-circle-outline" size={23} color={p.secondary} />
        </Pressable>
      ) : null}
      {right}
    </View>
  )
}

export function Bubble({
  mine,
  humanReply = false,
  botReply = false,
  onOpenQuote,
  highlighted,
  focusId,
  quoteTitle,
  text,
  attachmentUrl,
  attachmentName,
  failed,
  typing,
  time,
  onRetry,
  failureNotice,
  localUri,
  chatKey,
  fileGroup,
  queued,
  onCancel,
  onWithdraw,
  moderationOptions,
  alert,
  onAction,
  steps,
  sending,
  onReply,
  mentions,
  onSendNow,
  onRetryQueued,
  galleryId,
  miniAppChat,
  saveFrom,
  repeatedAlertTitle = false,
  groupFirst = true,
  groupLast = true,
}: {
  onOpenQuote?: () => void
  quoteTitle?: string
  highlighted?: boolean
  focusId?: string
  humanReply?: boolean
  botReply?: boolean
  mine: boolean
  text: string
  attachmentUrl?: string | null
  attachmentName?: string | null
  /** A reply that errored. With text it was cut off part way (Stop, timeout); without, nothing arrived. */
  failed?: boolean
  typing?: boolean
  /** Short local time shown under the text, e.g. "14:05". */
  time?: string | null
  /** For the user's own message that failed to send: tapping the note sends it again. */
  onRetry?: () => void
  failureNotice?: string
  /** A photo still on its way: shown from the phone until the server copy replaces it. */
  localUri?: string | null
  /** The 1:1 chat this bubble is in: lets a bot's MEDIA: files be shown and opened. */
  chatKey?: string
  /** Shown in this group: a bot's files are read through it, which lets someone the owner invited open them. */
  fileGroup?: string
  /** Not sent yet, and why: e.g. waiting for the bot to finish its reply or to wake up. */
  queued?: string | null
  /** Drop a queued message before it is sent. */
  onCancel?: () => void
  /** Withdraw (撤回) my own sent message: offered in the long-press menu. */
  onWithdraw?: () => void
  /** Report the line and block its writer: someone else's line, never mine or a bot's. */
  moderationOptions?: SheetOption[]
  /** An external bot's alert: marked urgent when it is, with its buttons. */
  alert?: ChatMessage['alert']
  /** Press one of the alert's buttons; resolves with whether the bot was told. */
  onAction?: (actionId: string) => Promise<{ delivered: boolean }>
  /** A reply still being written: what the bot has been doing, shown as Telegram shows it. */
  steps?: ChatMessage['steps']
  /** The person's own message is still on its way to the server (a photo uploading). */
  sending?: boolean
  /** Reply to this message: the long-press menu offers it, as in Telegram. */
  onReply?: () => void
  /** A group's members: "@Handle" in the text is drawn as that member, in its colour. */
  mentions?: readonly MentionMember[]
  /** A queued message that failed: try it again (offered beside Cancel). */
  onSendNow?: () => void
  onRetryQueued?: () => void
  /** The message's id: its pictures join the chat's viewer (a GalleryProvider) to swipe through. */
  galleryId?: string
  /** The 1:1 bot chat this is in: a mini-app the bot sent here can be opened (with `galleryId` as the message). */
  miniAppChat?: string
  /** The chat's name: the long-press menu offers "Save to Saved", labelled as saved from it. */
  saveFrom?: string
  /** First / last of a run of messages from the same side, as Telegram groups them: only the last has a tail. */
  repeatedAlertTitle?: boolean
  groupFirst?: boolean
  groupLast?: boolean
}) {
  const p = usePalette()
  const { api, mediaHeaders } = useAuth()
  const wallpaperBubbles = React.useContext(WallpaperBubbles)
  const incomingColor = wallpaperBubbles?.incomingColor ?? p.botBubble
  const [savePick, setSavePick] = useState<FileBot[] | null>(null)
  const [viewing, setViewing] = useState(false)
  const [menu, setMenu] = useState(false)
  const bubbleRef = useRef<React.ComponentRef<typeof View>>(null)
  const url = attachmentUrl ? absoluteUrl(API_BASE_URL, attachmentUrl) : null
  // The photo's own shape (width / height), once loaded (or seen before); square until then.
  const [ratio, setRatio] = useState(() => (url ? knownRatio(url) : null) ?? 1)
  const onImageLoad = (e: { nativeEvent: { source?: { width: number; height: number } } }) => {
    const src = e.nativeEvent.source
    if (src && src.width > 0 && src.height > 0) {
      setRatio(src.width / src.height)
      if (url) rememberRatio(url, src.width / src.height)
    }
  }
  // Wide photos keep the full width; tall ones keep their shape by narrowing. Past the
  // size limits (panoramas, very long screenshots) the photo is shown whole, letterboxed.
  const imageStyle = imageBoxStyle(ratio)
  const imageWidth = imageBoxWidth(ratio)
  // Our own media needs the bearer (the browser has no session for it), so it is shown in-app.
  const own = url ? isOwnUrl(API_BASE_URL, url) : false
  const imageSource = url ? (own ? { uri: url, headers: mediaHeaders() } : { uri: url }) : null
  // A photo sent from this phone is drawn from its copy here, before and after the server has it:
  // no blank square while the upload runs, and no second download once it lands.
  const localImage = !!localUri && isImageAttachment(attachmentName ?? '', attachmentName ?? null)
  // Our own pictures are drawn from a copy kept on the phone: downloaded once, not on every
  // reload of the chat (which left the bubble empty until the photo came again).
  const ownImage = !!url && own && !localImage && isImageAttachment(url, attachmentName ?? null)
  const mediaId = url ? mediaKey(url) : null
  // Per picture: a list row reused for another message must not keep the last one's state.
  const [saved, setSaved] = useState<{ id: string | null; uri: string | null; failed: boolean; retried: boolean }>(() => ({
    id: mediaId,
    uri: url && own ? cachedMedia(url) : null,
    failed: false,
    retried: false,
  }))
  const current = saved.id === mediaId ? saved : { id: mediaId, uri: url && own ? cachedMedia(url) : null, failed: false, retried: false }
  const cachedUri = current.uri
  const cacheFailed = current.failed
  useEffect(() => {
    setRatio((url ? knownRatio(url) : null) ?? 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId])
  useEffect(() => {
    if (!ownImage || !url || cachedUri || cacheFailed) return
    let alive = true
    void cacheMedia(url, mediaHeaders()).then((u) => {
      if (alive) setSaved({ ...current, uri: u, failed: !u })
    })
    return () => {
      alive = false
    }
    // mediaHeaders is read once per picture; a new token does not change the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownImage, mediaId, cachedUri, cacheFailed])
  // The saved copy would not open (the phone cleared it): fetch it once more, then fall back to the network.
  const [imageDead, setImageDead] = useState(false)
  // A new address for the picture (a refreshed link) is a new chance.
  useEffect(() => setImageDead(false), [url])
  // Tap to try again: the download starts over (not only the last address, which just failed).
  const retryImage = () => {
    setImageDead(false)
    if (ownImage) setSaved({ ...current, uri: null, failed: false, retried: false })
  }
  const onSavedError = () => {
    if (!url || !cachedUri) return
    const was = current
    // Only after the bad copy is gone, or the retry would find it again.
    void forgetMedia(url).then(() => setSaved(was.retried ? { ...was, uri: null, failed: true } : { ...was, uri: null, retried: true }))
  }
  // A photo sent from here, once the server has it: keep this phone's copy as the saved one.
  useEffect(() => {
    if (localImage && localUri && url && own) seedMedia(url, localUri)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localImage, localUri, mediaId, own])
  // null while our own picture is still on its way (a spinner shows); the network if saving failed.
  const remoteSource = ownImage ? (cachedUri ? { uri: cachedUri } : cacheFailed ? imageSource : null) : imageSource
  // Shown full screen in the app: the copy on this phone, or our own media (it needs the bearer).
  const viewerSource = localImage ? { uri: localUri as string } : cachedUri ? { uri: cachedUri } : url && imageSource && own ? imageSource : localUri && !url ? { uri: localUri } : null
  // In a chat, the picture opens in the chat's viewer, which swipes on to its other pictures.
  // Only a picture joins it: a document of ours has a viewer source too, but is not one.
  const isPicture = localImage || (!!url && own && isImageAttachment(url, attachmentName ?? null))
  const openInGallery = useGalleryPicture(galleryId, 0, isPicture ? viewerSource : null, attachmentName || t('chat.imageAlt'))
  const view = () => (openInGallery ? openInGallery() : setViewing(true))
  // A file sent without a caption is stored with its name as the text: show the name once.
  // An alert's text starts with its title: the title is drawn bold above the body instead.
  const alertTitle = alert?.title && text.startsWith(`${alert.title}\n`) ? alert.title : null
  // Some bots also begin the body with the title: drawn once, not twice.
  const afterTitle = alertTitle ? text.slice(alertTitle.length + 1) : ''
  const rawBody = alertTitle
    ? afterTitle.split('\n', 1)[0].trim() === alertTitle.trim() ? afterTitle.slice(afterTitle.indexOf('\n') + 1 || afterTitle.length) : afterTitle
    : attachmentName && text === attachmentName.slice(0, 255) ? '' : text
  // A bot's `MEDIA:/path` line delivers a file on the dashboard; here it is shown by name
  // instead of as a raw server path.
  // A reply sent from here carries its quote as the first line: drawn as a quote block.
  const QuoteContainer = onOpenQuote ? Pressable : View
  const replied = mine || humanReply ? splitReply(rawBody) : null
  const content = replied?.body ?? rawBody
  const { files: mediaFiles, rest: body } = mine ? { files: [] as MediaFile[], rest: content } : splitMediaLines(content)
  const report = alertTitle && !mine && !localUri && !mediaFiles.length && attachmentName && isHtmlName(attachmentName)
    ? visitorReport(alertTitle, body) : null
  const fileRow = (name: string) => {
    const kind = mine ? null : reportIcon(name)
    return (
      <View style={[styles.fileRow, { marginBottom: body ? 6 : 0, backgroundColor: mine ? p.mineQuoteBg : p.chip }]}>
        {kind ? (
          <View style={[styles.reportTile, { backgroundColor: kind.color }]} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Ionicons name={kind.icon} size={21} color="#fff" style={kind.mirror ? { transform: [{ scaleX: -1 }] } : null} />
          </View>
        ) : <Ionicons name="document-text-outline" size={26} color={p.primary} />}
        <Text style={{ color: mine ? p.onMine : p.text, fontSize: 15, flexShrink: 1 }} numberOfLines={2}>
          {name}
        </Text>
      </View>
    )
  }
  // Lifted onto the chat's selection layer, drawn where the bubble is (see textSelection).
  const selectText = () =>
    bubbleRef.current?.measureInWindow((x, y, width) =>
      startTextSelection({
        text: mine ? (body ?? '') : plainText(body ?? ''),
        x,
        y,
        width,
        bg: mine ? p.mineBubble : alert?.priority === 'urgent' ? p.urgentBg : incomingColor,
        border: !mine && alert?.priority === 'urgent' ? p.urgentBorder : wallpaperBubbles?.outline.borderColor ?? null,
        color: mine ? p.onMine : p.text,
      }),
    )
  // What "Save to Saved" keeps: the text (with any outside links), and our own files as copies.
  const remoteMedia = mediaFiles.filter((f) => /^https:\/\//i.test(f.value))
  const saveParts: SaveParts = {
    text: [body ?? '', ...(url && !own ? [url] : []), ...remoteMedia.map((f) => f.value)].filter(Boolean).join('\n'),
    files: [
      ...(url && own ? [{ name: attachmentName || t('chat.fileFallback'), url }] : localUri && !url ? [{ name: attachmentName || t('chat.fileFallback'), localUri }] : []),
      ...(chatKey
        ? mediaFiles
            .filter((f) => !remoteMedia.includes(f))
            .map((f) => ({ name: f.name, url: `${API_BASE_URL}/api/mobile/chats/${encodeURIComponent(chatKey)}/bot-file?path=${encodeURIComponent(f.value)}${fileGroup ? `&group=${encodeURIComponent(fileGroup)}` : ''}` }))
        : []),
    ],
  }
  const saveTo = async (fb: FileBot) => {
    toast(t('chat.savingTo', { name: fb.name }))
    const r = await saveMessage(api, mediaHeaders(), fb.id, saveParts, saveFrom ?? '', () => toast(t('chat.savingWaking')))
    if (r.failed.length === 0) {
      if (Platform.OS === 'android') toast(t('chat.savedTo', { name: fb.name }))
      else Alert.alert(t('chat.savedTo', { name: fb.name }), undefined, [{ text: t('common.close') }, { text: t('common.open'), onPress: () => router.push({ pathname: '/files/[id]', params: { id: fb.id, name: fb.name } }) }])
    }
    else Alert.alert(r.saved ? t('chat.savedSome') : t('chat.saveFailed'), r.failed.join('\n'))
  }
  const startSave = async () => {
    try {
      const { fileBots } = await api.fileBots()
      if (fileBots.length === 0) {
        Alert.alert(t('chat.noSavedTitle'), t('chat.noSavedBody'), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('chat.makeSaved'), onPress: () => router.push('/new-file-bot') },
        ])
      } else if (fileBots.length === 1) await saveTo(fileBots[0])
      else setSavePick(fileBots)
    } catch (e) {
      Alert.alert(t('chat.saveFailed'), errorMessage(e))
    }
  }
  const options: SheetOption[] = [
    ...(onReply ? [{ label: t('chat.reply'), icon: 'arrow-undo-outline', onPress: onReply } as SheetOption] : []),
    ...(body
      ? ([
          { label: t('common.copy'), icon: 'copy-outline', onPress: () => void Clipboard.setStringAsync(body).then(() => toast(t('common.copied'))) },
          { label: t('chat.selectText'), icon: 'text-outline', onPress: () => selectText() },
          { label: t('common.share'), icon: 'share-outline', onPress: () => void Share.share({ message: body }).catch(() => undefined) },
        ] as SheetOption[])
      : []),
    ...(saveFrom && !typing && hasSomethingToSave(saveParts)
      ? [
          { label: t('chat.saveToSaved'), icon: 'bookmark-outline', onPress: () => void startSave() } as SheetOption,
          // To a friend or one of my groups, like forwarding in WeChat.
          { label: t('sendTo.action'), icon: 'paper-plane-outline', onPress: () => startSendTo(saveParts, saveFrom) } as SheetOption,
        ]
      : []),
    ...(onWithdraw && mine && !typing && !sending ? [{ label: t('chat.withdraw'), icon: 'arrow-undo-circle-outline', danger: true, onPress: onWithdraw } as SheetOption] : []),
    ...(moderationOptions && !mine && !typing ? moderationOptions : []),
  ]
  const openMenu =
    options.length > 0 && !typing
      ? () => {
          void Haptics.selectionAsync().catch(() => undefined)
          setMenu(true)
        }
      : undefined
  // A bubble holding a photo is as wide as the photo, with any caption wrapped under it,
  // instead of a strip of bubble colour beside a narrow picture.
  const showsImage = localImage || (!!url && !!imageSource && isImageAttachment(url, attachmentName ?? null))
  const urgent = !mine && alert?.priority === 'urgent'
  const timeColor = mine ? p.mineMeta : urgent ? p.secondary : wallpaperBubbles?.incomingTime ?? p.secondary
  const bubbleColor = mine ? p.mineBubble : urgent ? p.urgentBg : incomingColor
  // Only long, standalone bot replies. History, search and streaming share the same display path.
  const reading = botReply && !mine && !alert && !attachmentUrl && !attachmentName && !localUri && !mediaFiles.length && body.length >= 120
  const layout = reading ? READING_BUBBLE : COMPACT_BUBBLE
  const blocks = useMemo(() => {
    if (mine || !body) return undefined
    const parsed = parseMarkdown(body)
    return reading && body.length <= MAX_MARKDOWN_CHARS ? readingBlocks(parsed) : parsed
  }, [body, mine, reading])
  // Compact messages can reserve space at the end of the last line for the time.
  const inlineTime =
    !reading && !report && !!time && !typing && !sending && !!body && mediaFiles.length === 0 && !(alert && alert.actions.length > 0 && onAction) && (mine || (blocks && endsInText(blocks)))
  const timeRoom = inlineTime ? (
    // Painted in the bubble's own colour: Android draws a nested 'transparent' Text in full colour,
    // which showed the time twice there. Not selectable, or a selection's highlight shows it on the Mac.
    <Text style={[styles.timeRoom, { color: bubbleColor, userSelect: 'none' }]} aria-hidden accessibilityElementsHidden accessible={false} importantForAccessibility="no" maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
      {'\u00a0\u00a0\u00a0'}
      {time}
    </Text>
  ) : null
  // The corners on the tail's side: tight inside a run, the tail on its last bubble.
  const near = { top: groupFirst ? 16 : 6, bottom: groupLast ? 4 : 6 }
  const corners = mine
    ? { borderTopRightRadius: near.top, borderBottomRightRadius: near.bottom }
    : { borderTopLeftRadius: near.top, borderBottomLeftRadius: near.bottom }
  return (
    <View style={{ width: report ? '100%' : mine ? '80%' : `${layout.width}%`, maxWidth: mine ? Math.min(MAX_BUBBLE_WIDTH, 520) : MAX_BUBBLE_WIDTH, alignSelf: mine ? 'flex-end' : 'flex-start', alignItems: mine ? 'flex-end' : 'flex-start' }}>
      <Pressable
        ref={bubbleRef}
        nativeID={focusId}
        tabIndex={focusId ? -1 : undefined}
        onLongPress={openMenu} {...rightClick(openMenu)}
        delayLongPress={350}
        style={[
          styles.bubble,
          reading && styles.readingBubble,
          showsImage ? { width: imageWidth + 2 * BUBBLE_PAD_IMAGE, paddingHorizontal: BUBBLE_PAD_IMAGE, paddingTop: BUBBLE_PAD_IMAGE } : null,
          { backgroundColor: bubbleColor },
          wallpaperBubbles?.outline ?? (!urgent ? { borderWidth: StyleSheet.hairlineWidth, borderColor: mine ? p.mineBubbleBorder : p.botBubbleBorder } : null),
          urgent ? { borderColor: p.urgentBorder, borderWidth: 1 } : null,
          highlighted && { borderWidth: 1, borderColor: p.primary },
          corners,
          mine ? styles.bubbleMine : styles.bubbleBot,
          report && styles.reportCard,
        ]}
      >
        {groupLast && !urgent && !report ? (
          <View pointerEvents="none" style={[mine ? styles.tailMine : styles.tailBot, { borderBottomColor: bubbleColor }]} />
        ) : null}
        {replied ? (
          <QuoteContainer onPress={onOpenQuote}
            accessibilityLabel={onOpenQuote ? t('reply.showOriginal', { name: replied.quote.name.replace(/^@/, '') }) + ', ' + (quoteTitle ?? replied.quote.excerpt) : undefined}
            accessibilityRole={onOpenQuote ? 'button' : undefined} style={[styles.bubbleQuote, { borderLeftColor: mine ? p.mineAccent : p.primary, backgroundColor: mine ? p.mineQuoteBg : p.tableHead }]}>
            <Text style={{ color: mine ? p.mineAccent : p.primary, fontSize: 13, fontWeight: '700' }} numberOfLines={1}>
              {onOpenQuote ? '↩  ' : ''}{replied.quote.name.replace(/^@/, '')}
            </Text>
            <Text style={{ color: mine ? p.mineMeta : p.secondary, fontSize: 13, lineHeight: 18 }} numberOfLines={2}>
              {quoteTitle ?? replied.quote.excerpt}
            </Text>
          </QuoteContainer>
        ) : null}
        {alert?.priority === 'urgent' ? <Text style={{ color: p.danger, fontSize: 12, fontWeight: '700', marginBottom: 2 }}>{t('chat.urgent')}</Text> : null}
        {alert?.priority === 'low' ? <Text style={{ color: p.secondary, fontSize: 12, marginBottom: 2 }}>{t('chat.lowPriority')}</Text> : null}
        {alertTitle && !(report && repeatedAlertTitle) ? (
          <Text accessibilityRole="header" style={{ color: p.text, fontSize: report ? 13 : 17, lineHeight: report ? 18 : 23, fontWeight: '700', marginBottom: report ? 8 : 4 }} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
            {alertTitle}
          </Text>
        ) : null}
        {localImage ? (
          // A photo still sending (or queued) opens full screen too, from the copy on this phone.
          <Pressable onPress={view} accessibilityRole="imagebutton" accessibilityLabel={t('chat.viewPhoto')} onLongPress={openMenu} {...rightClick(openMenu)} delayLongPress={350}>
            <Image source={{ uri: localUri }} style={imageStyle} onLoad={onImageLoad} resizeMode="contain" accessibilityLabel={attachmentName ?? t('chat.photoAlt')} />
          </Pressable>
        ) : localUri && !url ? (
          fileRow(attachmentName || t('chat.fileFallback'))
        ) : null}
        {localImage ? null : url && imageSource && isImageAttachment(url, attachmentName ?? null) ? (
          <Pressable onPress={() => (own ? view() : openFile(url, attachmentName || t('chat.imageFallback')))} onLongPress={openMenu} {...rightClick(openMenu)} delayLongPress={350}>
            {imageDead ? (
              <Pressable onPress={retryImage} accessibilityRole="button" accessibilityLabel={t('common.pictureFailed')} style={[imageStyle, { alignItems: 'center', justifyContent: 'center', padding: 12 }]}>
                <Ionicons name="refresh" size={22} color={mine ? p.mineMeta : p.secondary} />
                <Text style={{ color: mine ? p.mineMeta : p.secondary, fontSize: 13, marginTop: 6, textAlign: 'center' }}>{t('common.pictureFailed')}</Text>
              </Pressable>
            ) : remoteSource ? (
              <Image
                source={remoteSource}
                style={imageStyle}
                onLoad={onImageLoad}
                // The last source failing too is said (below), not left as an empty frame.
                onError={remoteSource === imageSource ? () => setImageDead(true) : onSavedError}
                resizeMode="contain"
                accessibilityLabel={attachmentName ?? t('chat.imageAlt')}
              />
            ) : (
              <View style={[imageStyle, { alignItems: 'center', justifyContent: 'center' }]} accessibilityLabel={t('chat.imageAlt')}>
                <ActivityIndicator color={mine ? p.mineAccent : p.secondary} />
              </View>
            )}
          </Pressable>
        ) : report ? null : url ? (
          <Pressable onPress={() => void openChatDocument(url, attachmentName || t('chat.attachmentFallback'), galleryId, mediaHeaders, () => openFile(url, attachmentName || t('chat.attachmentFallback')))} accessibilityRole="link" accessibilityLabel={t('chat.openFile', { name: attachmentName || t('chat.attachmentLower') })}>
            {own && attachmentName && previewKind(attachmentName) ? <FileCover name={attachmentName} url={url} /> : null}
            {fileRow(attachmentName || t('chat.attachmentFallback'))}
          </Pressable>
        ) : !localUri && attachmentName ? (
          // Kept for the bot only (a credential file): named, but nothing to open.
          fileRow(attachmentName)
        ) : null}
        {viewerSource && !openInGallery ? <ImageViewer source={viewerSource} name={attachmentName || t('chat.imageAlt')} visible={viewing} onClose={() => setViewing(false)} /> : null}
        {typing && steps?.length ? <WorkSteps steps={steps} spaced={!!text} /> : typing && !text ? <TypingDots /> : null}
        {report ? <VisitorSummary report={report} /> : body && !mine ? (
          <MiniAppMessage.Provider value={miniAppChat && galleryId ? { chatKey: miniAppChat, messageId: galleryId, typing: !!typing } : null}>
            <Markdown text={body} parsed={blocks} reading={reading} mentions={mentions} bg={bubbleColor} labels={!!alert} trailing={timeRoom} />
          </MiniAppMessage.Provider>
        ) : null}
        {mediaFiles.length > 0 && <View style={mediaFiles.length > 1 ? { flexDirection: 'row', flexWrap: 'wrap', width: 252, maxWidth: '100%', gap: 6 } : undefined}>
        {mediaFiles.map((f, i) => (
          <View key={`${i}:${f.value}`} style={{ marginTop: body ? 6 : 0, width: mediaFiles.length > 1 ? '48%' : undefined }}>
            {chatKey ? (
              <BotFile compact={mediaFiles.length > 1} chatKey={chatKey} fileGroup={fileGroup} file={f} galleryId={galleryId} sub={i + 1} />
            ) : (
              <>
                {fileRow(f.name)}
                <Text style={{ color: p.secondary, fontSize: 12 }}>{t('chat.openOnWeb')}</Text>
              </>
            )}
          </View>
        ))}
        </View>}
        {body && mine ? (
          <Text style={{ color: p.onMine, fontSize: 15, lineHeight: 22, paddingHorizontal: showsImage ? CAPTION_INSET : 0 }} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
            {linkParts(body).map((part, i) =>
              part.url ? (
                <Text
                  key={i}
                  accessibilityRole="link"
                  onPress={() => void WebBrowser.openBrowserAsync(part.url as string).catch(() => undefined)}
                  style={{ color: p.mineAccent, textDecorationLine: 'underline' }}
                >
                  {part.text}
                </Text>
              ) : (
                <MentionText key={i} s={part.text} mentions={mentions} mine />
              ),
            )}
            {timeRoom}
          </Text>
        ) : null}
        {report ? (
          <View style={[styles.reportFooter, { borderTopColor: p.border }]}>
            {url && attachmentName ? (
              <Pressable accessibilityRole="link" accessibilityLabel={t('chat.openFile', { name: attachmentName })}
                style={styles.reportLink} onPress={() => void openChatDocument(url, attachmentName, galleryId, mediaHeaders, () => openFile(url, attachmentName))}>
                <Ionicons name="document-text-outline" size={16} color={p.primary} />
                <Text style={{ color: p.primary, fontSize: 13, fontWeight: '600', flexShrink: 1 }}>{t('chat.openReport')}</Text>
              </Pressable>
            ) : <Text style={{ color: p.secondary, flexShrink: 1, fontSize: 13 }}>{attachmentName}</Text>}
            {time ? <Text style={{ color: p.secondary, fontSize: 12 }}>{time}</Text> : null}
          </View>
        ) : null}
        {alert && alert.actions.length > 0 && onAction ? <AlertButtons alert={alert} onAction={onAction} /> : null}
        {sending && mine ? (
          <View style={styles.sendingRow} accessibilityLabel={t('chat.sending')}>
            <ActivityIndicator size="small" color={p.primary} style={{ transform: [{ scale: 0.8 }] }} />
            <Text style={[styles.time, { color: p.mineMeta, marginTop: 0 }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>{t('chat.sendingEllipsis')}</Text>
          </View>
        ) : inlineTime ? (
          <Text
            style={[styles.timeInline, { color: timeColor, right: showsImage ? (mine ? CAPTION_INSET + BUBBLE_PAD_IMAGE : BUBBLE_PAD_IMAGE) : COMPACT_BUBBLE.padding }]}
            maxFontSizeMultiplier={MESSAGE_FONT_CAP}
          >
            {time}
          </Text>
        ) : time && !typing && !report ? (
          <Text style={[styles.time, { color: timeColor, marginRight: showsImage ? CAPTION_INSET : 0 }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
            {time}
          </Text>
        ) : null}
      </Pressable>
      <ActionSheet visible={menu} options={options} onClose={() => setMenu(false)} />
      <ActionSheet
        visible={!!savePick}
        title={t('chat.saveToWhich')}
        options={(savePick ?? []).map((fb) => ({
          label: fb.name,
          detail: t('files.keptIn', { host: fb.hostName }),
          icon: 'bookmark-outline' as const,
          onPress: () => void saveTo(fb).catch((e) => Alert.alert(t('chat.saveFailed'), errorMessage(e))),
        }))}
        cancel
        onClose={() => setSavePick(null)}
      />
      {queued && mine ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2, marginHorizontal: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Text style={{ color: onRetryQueued ? p.danger : p.secondary, fontSize: 12 }}>{queued}</Text>
          {onSendNow ? (
            <Pressable onPress={onSendNow} accessibilityRole="button" hitSlop={{ top: 6, bottom: 6 }} style={{ paddingHorizontal: 8, paddingVertical: 5 }}>
              <Text style={{ color: p.primary, fontSize: 13, fontWeight: '600' }}>{t('group.sendNow')}</Text>
            </Pressable>
          ) : null}
          {onRetryQueued ? (
            <Pressable onPress={onRetryQueued} accessibilityRole="button" hitSlop={8}>
              <Text style={{ color: p.primary, fontSize: 12 }}> · {t('chat.retry')}</Text>
            </Pressable>
          ) : null}
          {onCancel ? (
            <Pressable onPress={onCancel} accessibilityRole="button" hitSlop={8}>
              <Text style={{ color: p.primary, fontSize: 12 }}> · {t('common.cancel')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {failed && mine && failureNotice ? (
        <Text style={{ color: p.danger, fontSize: 12, marginTop: 2, marginHorizontal: 4 }}>{failureNotice}</Text>
      ) : failed && mine ? (
        <Pressable onPress={onRetry} disabled={!onRetry} accessibilityRole="button" hitSlop={8}>
          <Text style={{ color: p.danger, fontSize: 12, marginTop: 2, marginHorizontal: 4 }}>{onRetry ? t('chat.notSentRetry') : t('chat.notSent')}</Text>
        </Pressable>
      ) : failed ? (
        text.trim() ? (
          <Text style={{ color: p.secondary, fontSize: 12, marginTop: 2, marginHorizontal: 4 }}>{t('chat.replyFailed')}</Text>
        ) : (
          <Text style={{ color: p.danger, fontSize: 12, marginTop: 2, marginHorizontal: 4 }}>{t('chat.notDelivered')}</Text>
        )
      ) : null}
    </View>
  )
}

const SHOWN_STEPS = 4

/** The bot's latest tool steps while it works: done ones ticked, the current one spinning. */
export function WorkSteps({ steps, spaced }: { steps: NonNullable<ChatMessage['steps']>; spaced: boolean }) {
  const p = usePalette()
  const shown = steps.slice(-SHOWN_STEPS)
  const earlier = steps.length - shown.length
  return (
    <View style={{ marginBottom: spaced ? 8 : 0, gap: 4 }} accessibilityLabel={t('chat.botDoing')}>
      {earlier > 0 ? (
        <Text style={{ color: p.secondary, fontSize: 12 }}>
          {tn('chat.earlierSteps', earlier)}
        </Text>
      ) : null}
      {shown.map((s, i) => (
        <View key={`${steps.length - shown.length + i}`} style={styles.stepRow}>
          {s.done ? (
            <Ionicons name="checkmark" size={15} color={p.secondary} style={styles.stepIcon} />
          ) : (
            <ActivityIndicator size="small" color={p.primary} style={[styles.stepIcon, { transform: [{ scale: 0.7 }] }]} />
          )}
          <Text style={{ color: s.done ? p.secondary : p.text, fontSize: 14, lineHeight: 19, flexShrink: 1 }} numberOfLines={2}>
            {stepWords(s.label)}
          </Text>
        </View>
      ))}
    </View>
  )
}

/**
 * Over the chat while a message's text is being selected: the message at the same place
 * on screen, on a plain (not flipped) layer where Android's selection handles and scrolling
 * behave, with how-to and Done above it. Back also ends it.
 */
export function SelectionLayer() {
  const sel = useTextSelection()
  const p = usePalette()
  const ref = useRef<React.ComponentRef<typeof View>>(null)
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null)
  const scrolled = useRef(false)
  const { height: screenH } = useWindowDimensions()
  useEffect(() => {
    scrolled.current = false
  }, [sel])
  // Back ends it, only while this chat is on screen; leaving the chat (another
  // screen on top, or back) ends it too, so it never shows up in another chat.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!getTextSelection()) return false
        endTextSelection()
        return true
      })
      return () => {
        sub.remove()
        endTextSelection()
      }
    }, []),
  )
  if (!sel) return null
  const offset = origin ? sel.y - origin.y : 0
  // A bubble whose top is under the bar (or above the chat) starts scrolled by that much,
  // so its text still sits exactly where it was.
  const pad = Math.max(offset, SELECT_BAR_H + 8)
  const shift = pad - offset
  return (
    <View
      ref={ref}
      style={[StyleSheet.absoluteFill, { backgroundColor: p.chatBg }]}
      onLayout={() => ref.current?.measureInWindow((x, y) => setOrigin({ x, y }))}
    >
      {origin ? (
        <ScrollView
          ref={scroller}
          // Room below for the starting scroll, which a short page would cut short.
          contentContainerStyle={{ paddingTop: pad, paddingBottom: screenH }}
          onContentSizeChange={() => {
            if (scrolled.current || shift <= 0) return
            scrolled.current = true
            scroller.current?.scrollTo({ y: shift, animated: false })
          }}
        >
          <View
            style={[
              styles.bubble,
              { maxWidth: undefined, width: sel.width, marginLeft: sel.x - origin.x, backgroundColor: sel.bg },
              sel.border ? { borderColor: sel.border, borderWidth: 1 } : null,
            ]}
          >
            <Text selectable style={{ color: sel.color, fontSize: 15, lineHeight: 22 }}>
              {sel.text}
            </Text>
          </View>
        </ScrollView>
      ) : null}
      <View style={[styles.selectBar, { backgroundColor: p.card, borderBottomColor: p.border }]}>
        <Ionicons name="text-outline" size={18} color={p.secondary} />
        <Text style={{ color: p.secondary, fontSize: 13, flex: 1, marginLeft: 8 }} numberOfLines={2}>
          {t('chat.selectHint')}
        </Text>
        <Pressable onPress={endTextSelection} hitSlop={10} accessibilityRole="button">
          <Text style={{ color: p.primary, fontSize: 15, fontWeight: '600', marginLeft: 12 }}>{t('common.done')}</Text>
        </Pressable>
      </View>
    </View>
  )
}

const SELECT_BAR_H = 44

/** Single-line idle height and 5-line auto-grow cap for the chat composer input. */
export const COMPOSER_MIN_HEIGHT = 40
export const COMPOSER_MAX_HEIGHT = 120

/** Clamp measured textarea content height into [COMPOSER_MIN_HEIGHT, COMPOSER_MAX_HEIGHT]. */
export function clampComposerHeight(scrollHeight: number, borderY = 0): { height: number; scrollable: boolean } {
  const needed = Math.ceil(scrollHeight + borderY)
  const height = Math.min(COMPOSER_MAX_HEIGHT, Math.max(COMPOSER_MIN_HEIGHT, needed))
  return { height, scrollable: needed > COMPOSER_MAX_HEIGHT }
}

/** Minimal DOM textarea shape needed for web/Electron auto-grow sizing. */
export interface WebTextareaLike {
  style?: { height: string; overflowY: string }
  scrollHeight?: number
  clientWidth?: number
  scrollTop?: number
}

/** Measure and apply single-line-to-5-line auto-grow height to a web/Electron textarea. */
export function syncWebTextareaHeight(el: WebTextareaLike | null): { height: number; scrollable: boolean } | null {
  if (!el?.style || typeof el.scrollHeight !== 'number') return null
  if (el.clientWidth === 0 && el.scrollHeight === 0) return null
  const prevScrollTop = el.scrollTop ?? 0
  // Clear any existing vertical scrollbar before measuring so Windows/classic scrollbars
  // don't narrow the text width and falsely keep a 5-line draft wrapped at 6 lines.
  el.style.overflowY = 'hidden'
  el.style.height = '0px'
  const computed =
    typeof window !== 'undefined' && typeof Element !== 'undefined' && el instanceof Element
      ? window.getComputedStyle(el)
      : null
  const borderY = computed
    ? (parseFloat(computed.borderTopWidth) || 0) + (parseFloat(computed.borderBottomWidth) || 0)
    : 2
  const result = clampComposerHeight(el.scrollHeight, borderY)
  el.style.height = `${result.height}px`
  el.style.overflowY = result.scrollable ? 'auto' : 'hidden'
  if (result.scrollable && prevScrollTop > 0) el.scrollTop = prevScrollTop
  return result
}

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  onAttach,
  running,
  disabled,
  sending,
  placeholder,
  attachments = [],
  onRemoveAttachment,
  voice,
  commands,
  localCommands,
  onCommand,
  canQueue,
  replyTo,
  onCancelReply,
}: {
  value: string
  onChange: (s: string) => void
  onSend: () => void
  onStop?: () => void
  /** Shows a "+" that sends a photo or file. */
  onAttach?: () => void
  running?: boolean
  /** The chat cannot take messages at all (the field is locked). */
  disabled?: boolean
  /** A message is on its way: only the send button waits, so typing the next one keeps the keyboard. */
  sending?: boolean
  placeholder: string
  /** Picked photos or files waiting to be sent, the text going with them as their caption. */
  attachments?: { uri: string; name: string; isImage: boolean }[]
  onRemoveAttachment?: (index: number) => void
  /** The microphone, on accounts and chats that have it. */
  voice?: { state: 'idle' | 'recording' | 'working'; seconds: number; levels: LevelStore; start: () => void; stop: () => void; cancel: () => void }
  /** The bot's slash commands: typing "/" or tapping the "/" button lists them, as in Telegram. */
  commands?: ChatCommand[]
  /** Local actions take no arguments. Never combine one with a draft on Tab. */
  localCommands?: boolean
  /** Send a command straight away (tapping one that needs nothing more). */
  onCommand?: (text: string) => void
  /** Messages typed during a reply wait their turn: Send shows instead of Stop while there is a draft. */
  canQueue?: boolean
  /** The message being replied to: shown above the field until sent or cancelled. */
  replyTo?: ReplyTarget | null
  onCancelReply?: () => void
}) {
  const p = usePalette()
  const scheme = useEffectiveScheme()
  const { width: windowWidth } = useWindowDimensions()
  // Choosing Reply brings the keyboard up, ready to type the answer.
  const input = useRef<React.ElementRef<typeof TextInput>>(null)
  const [focused, setFocused] = useState(false)
  const [webHeight, setWebHeight] = useState(COMPOSER_MIN_HEIGHT)
  const [webScrollable, setWebScrollable] = useState(false)
  const showingVoice = !!voice && voice.state !== 'idle'
  const syncWebHeight = useCallback(() => {
    if (Platform.OS !== 'web') return
    const result = syncWebTextareaHeight(input.current as unknown as WebTextareaLike | null)
    if (!result) return
    setWebHeight((prev) => (prev === result.height ? prev : result.height))
    setWebScrollable((prev) => (prev === result.scrollable ? prev : result.scrollable))
  }, [])
  useLayoutEffect(() => {
    if (showingVoice) {
      setFocused(false)
      return
    }
    syncWebHeight()
  }, [value, showingVoice, windowWidth, syncWebHeight])
  useEffect(() => {
    if (replyTo) input.current?.focus()
  }, [replyTo])
  const attachment = attachments.length > 0
  // The "/" button opens the whole menu over whatever is typed; typing "/" opens it as well, filtering as it goes.
  const [menuOpen, setMenuOpen] = useState(false)
  // The text the list was closed on (Esc, the button): it stays closed until the text changes.
  const [dismissed, setDismissed] = useState<string | null>(null)
  // The Mac's ↑ ↓ row, by name, so a menu the bot republishes meanwhile cannot shift it onto another command.
  const [highlightName, setHighlightName] = useState<string | null>(null)
  const offered = attachment || disabled ? [] : commands ?? []
  const browsing = menuOpen && offered.length > 0
  const matches = browsing ? offered : dismissed === value ? [] : attachment || disabled ? [] : commandMatches(value, commands)
  // Under their headings for the whole menu; a filtered list stays flat, best match last as before.
  const sections = browsing || value === '/' ? commandSections(matches) : [{ group: null, commands: matches }]
  const shown = sections.flatMap((x) => x.commands)
  const listOpen = shown.length > 0
  const highlightAt = highlightName === null ? -1 : shown.findIndex((c) => c.name === highlightName)
  const highlight = highlightAt >= 0 ? highlightAt : null
  const hint = listOpen ? null : commandHint(value, offered)
  const change = (s: string) => {
    if (menuOpen) setMenuOpen(false)
    setDismissed(null)
    setHighlightName(null)
    onChange(s)
  }
  const closeMenu = () => {
    setMenuOpen(false)
    setHighlightName(null)
    if (value === '/') onChange('')
    else setDismissed(value)
  }
  const pick = (c: ChatCommand) => {
    const r = commandPick(c, value, offered)
    setMenuOpen(false)
    setHighlightName(null)
    if ('fill' in r || !onCommand) {
      const next = 'fill' in r ? r.fill : r.send
      setDismissed(next)
      onChange(next)
      input.current?.focus()
    } else {
      onCommand(r.send)
      // A draft typed before opening the menu stays for later (sending a command clears the field).
      if (r.keep) {
        setDismissed(r.keep)
        onChange(r.keep)
      }
    }
  }
  // Keeps the Mac's highlighted row in view inside the scrolling list: when it moves, and when its row
  // is laid out again (a republished menu can move it). Measurements start over each time the list opens.
  const listRef = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const rowsAt = useRef(new Map<string, { y: number; h: number }>())
  const listView = useRef({ offset: 0, height: 0 })
  const revealRow = (name: string | null) => {
    const row = name ? rowsAt.current.get(name) : undefined
    const v = listView.current
    if (!row || !v.height) return
    if (row.y < v.offset) listRef.current?.scrollTo({ y: Math.max(0, row.y - 22), animated: false })
    else if (row.y + row.h > v.offset + v.height) listRef.current?.scrollTo({ y: row.y + row.h - v.height, animated: false })
  }
  useEffect(() => {
    revealRow(highlightName)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revealRow reads refs only
  }, [highlightName])
  useEffect(() => {
    if (listOpen) return
    rowsAt.current.clear()
    listView.current = { offset: 0, height: 0 }
  }, [listOpen])
  // An ordinary send closes the menu, so a row highlighted before it cannot be picked by the next Enter.
  const sendNow = () => {
    setMenuOpen(false)
    setHighlightName(null)
    setDismissed(null)
    onSend()
  }
  const showMic = !!voice && voice.state === 'idle' && !running && !disabled && !value.trim() && !attachment
  const canSend = !disabled && !sending && (value.trim().length > 0 || attachment)
  return (
    <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border, backgroundColor: p.bg }}>
      {replyTo ? (
        <View style={styles.pending}>
          <Ionicons name="arrow-undo" size={20} color={p.primary} />
          <View style={[styles.replyBar, { borderLeftColor: p.primary }]}>
            <Text style={{ color: p.primary, fontSize: 13, fontWeight: '700' }} numberOfLines={1}>
              {t('chat.replyTo', { name: replyTo.name.replace(/^@/, '') })}
            </Text>
            <Text style={{ color: p.secondary, fontSize: 13 }} numberOfLines={1}>
              {replyTo.excerpt}
            </Text>
          </View>
          <Pressable onPress={onCancelReply} accessibilityLabel={t('chat.cancelReply')} hitSlop={10}>
            <Ionicons name="close" size={20} color={p.secondary} />
          </Pressable>
        </View>
      ) : null}
      {attachments.length === 1 ? (
        <View style={styles.pending}>
          {attachments[0].isImage ? (
            <Image source={{ uri: attachments[0].uri }} style={styles.pendingThumb} />
          ) : (
            <View style={[styles.pendingThumb, { backgroundColor: p.chip, alignItems: 'center', justifyContent: 'center' }]}>
              <Ionicons name="document-outline" size={22} color={p.secondary} />
            </View>
          )}
          <Text style={{ color: p.text, flex: 1, fontSize: 14 }} numberOfLines={1}>
            {/* A picked photo has a camera-roll number for a name (1000000020.jpg): say "Photo". */}
            {attachments[0].isImage ? t('chat.photo') : attachments[0].name}
          </Text>
          <Pressable onPress={() => onRemoveAttachment?.(0)} accessibilityLabel={t('chat.removeAttachment')} hitSlop={10}>
            <Ionicons name="close-circle" size={22} color={p.secondary} />
          </Pressable>
        </View>
      ) : attachments.length > 1 ? (
        // Several: a row of thumbnails, each with its own remove button, as in Telegram.
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={styles.pendingRow}>
          {attachments.map((a, i) => (
            <View key={`${a.uri}-${i}`} style={styles.pendingTile}>
              {a.isImage ? (
                <Image source={{ uri: a.uri }} style={styles.pendingTileImage} accessibilityLabel={t('chat.photo')} />
              ) : (
                <View style={[styles.pendingTileImage, { backgroundColor: p.chip, alignItems: 'center', justifyContent: 'center', padding: 4 }]}>
                  <Ionicons name="document-outline" size={22} color={p.secondary} />
                  <Text style={{ color: p.secondary, fontSize: 10 }} numberOfLines={1}>{a.name}</Text>
                </View>
              )}
              <Pressable onPress={() => onRemoveAttachment?.(i)} accessibilityLabel={t('chat.removeAttachment')} hitSlop={8} style={styles.pendingTileRemove}>
                <Ionicons name="close-circle" size={22} color="#fff" />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {listOpen ? (
        <ScrollView
          ref={listRef}
          style={[styles.commandList, browsing && styles.commandMenu, { borderBottomColor: p.border }]}
          keyboardShouldPersistTaps="always"
          scrollEventThrottle={32}
          onScroll={(e) => { listView.current.offset = e.nativeEvent.contentOffset.y }}
          onLayout={(e) => {
            listView.current.height = e.nativeEvent.layout.height
            revealRow(highlightName)
          }}
        >
          {sections.flatMap((sec, si) => [
            sec.group ? (
              <Text key={`group:${si}`} style={[styles.commandGroup, { color: p.secondary, backgroundColor: p.chip }]} numberOfLines={1} accessibilityRole="header">
                {sec.group.toUpperCase()}
              </Text>
            ) : null,
            ...sec.commands.map((c, i) => {
              const selected = shown.indexOf(c) === highlight
              return (
                <Pressable
                  key={`cmd:${c.name}`}
                  accessibilityRole="button"
                  accessibilityLabel={`/${c.name}: ${c.description}`}
                  accessibilityState={{ selected }}
                  onPress={() => pick(c)}
                  onLayout={(e) => {
                    rowsAt.current.set(c.name, { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height })
                    if (c.name === highlightName) revealRow(c.name)
                  }}
                  style={({ pressed }) => [
                    styles.commandRow,
                    i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth },
                    (pressed || selected) && { backgroundColor: p.chip },
                  ]}
                >
                  <Text style={{ color: p.primary, fontSize: 15, fontWeight: '600' }}>
                    /{c.name}
                    {c.args ? <Text style={{ color: p.secondary, fontWeight: '400' }}> {c.args}</Text> : null}
                  </Text>
                  <Text style={{ color: p.secondary, fontSize: 13 }} numberOfLines={1}>{c.description}</Text>
                </Pressable>
              )
            }),
          ])}
        </ScrollView>
      ) : hint ? (
        // What the command just picked still needs, while it is typed.
        <View style={[styles.commandHint, { borderBottomColor: p.border }]}>
          <Text style={{ color: p.secondary, fontSize: 13 }} numberOfLines={1}>
            <Text style={{ color: p.primary, fontWeight: '600' }}>/{hint.name}</Text> {hint.args}
            {hint.description ? ` · ${hint.description}` : ''}
          </Text>
        </View>
      ) : null}
      <View style={styles.composer}>
        {offered.length ? (
          // The twin of ⊕ beside it, the same size and weight: tap for every command, tap again to close.
          <Pressable
            onPress={() => {
              if (listOpen) closeMenu()
              else {
                setHighlightName(null)
                setDismissed(null)
                setMenuOpen(true)
              }
            }}
            accessibilityRole="button"
            accessibilityLabel={t('chat.commands')}
            accessibilityState={{ expanded: listOpen }}
            hitSlop={6}
            style={[styles.attach, styles.commandButton, listOpen && { backgroundColor: p.chip }]}
          >
            {/* ⊕'s own ring (remove-circle-outline shares add-circle-outline's circle) with its bar turned
                into a slash: the same size, weight and position as the attach button beside it. */}
            <Ionicons name="remove-circle-outline" size={26} color={p.primary} style={{ transform: [{ rotate: '-66deg' }] }} />
          </Pressable>
        ) : null}
        {onAttach ? (
          <Pressable
            onPress={onAttach}
            disabled={disabled || sending}
            accessibilityLabel={t('chat.attach')}
            hitSlop={6}
            style={[styles.attach, { opacity: disabled || sending ? 0.4 : 1 }]}
          >
            <Ionicons name="add-circle-outline" size={26} color={p.primary} />
          </Pressable>
        ) : null}
        {showingVoice ? (
          <View style={[styles.input, styles.voiceRow, { backgroundColor: p.input, borderColor: p.border }]}>
            {voice.state === 'recording' ? (
              <>
                <Pressable
                  onPress={voice.cancel}
                  accessibilityRole="button"
                  accessibilityLabel={t('chat.cancelRecording')}
                  hitSlop={6}
                  style={[styles.voiceDiscard, { backgroundColor: p.chip }]}
                >
                  <Ionicons name="close" size={18} color={p.secondary} />
                </Pressable>
                <View style={[styles.voiceDot, { backgroundColor: p.danger }]} />
                <VoiceLevels store={voice.levels} color={p.danger} />
                <Text style={{ color: p.text, fontSize: 15, flex: 1, fontVariant: ['tabular-nums'] }} numberOfLines={1}>
                  {Math.floor(voice.seconds / 60)}:{String(Math.floor(voice.seconds % 60)).padStart(2, '0')}
                  <Text style={{ color: p.secondary, fontSize: 13 }}>{t('chat.stopsOnPause')}</Text>
                </Text>
              </>
            ) : (
              <Text style={{ color: p.secondary, fontSize: 16 }}>{t('chat.readingVoice')}</Text>
            )}
          </View>
        ) : (
          <TextInput
            ref={input}
            // The one field a pasted or dropped file belongs to (see webFileIntake).
            nativeID={COMPOSER_FIELD_ID}
            value={value}
            onChangeText={change}
            placeholder={placeholder}
            // Named for a screen reader even once text hides the placeholder.
            accessibilityLabel={placeholder || t('chat.composerLabel')}
            placeholderTextColor={p.secondary}
            editable={!disabled}
            multiline
            // On web/Electron, HTML <textarea> defaults to rows=2 when unset; pin to 1 and auto-grow via scrollHeight.
            numberOfLines={Platform.OS === 'web' ? 1 : undefined}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onLayout={Platform.OS === 'web' ? syncWebHeight : undefined}
            // The Mac app has a real keyboard: Return sends, Shift+Return starts a new line.
            // Not while an input method is still composing (Chinese, Japanese), where Return picks a word.
            onKeyPress={
              Platform.OS === 'web'
                ? (e) => {
                    const k = e.nativeEvent as { key: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number }
                    if (k.isComposing || k.keyCode === 229) return
                    // Polling can remove the highlighted action (e.g. /stop).
                    // Enter must never send a draft in place of that action.
                    if (localCommands && k.key === 'Enter' && !k.shiftKey && highlight === null && (browsing || highlightName !== null)) {
                      e.preventDefault()
                      closeMenu()
                      return
                    }
                    // The command list: ↑ ↓ move, Tab writes the highlighted (else first) command into the field
                    // without sending it, Enter on a row moved to with ↑ ↓ picks it, Esc closes.
                    if (listOpen) {
                      if (k.key === 'ArrowDown' || k.key === 'ArrowUp') {
                        e.preventDefault()
                        const at = moveHighlight(highlight, shown.length, k.key === 'ArrowDown' ? 1 : -1)
                        setHighlightName(at === null ? null : shown[at].name)
                        return
                      }
                      if (k.key === 'Tab' && !k.shiftKey) {
                        e.preventDefault()
                        const c = shown[highlight ?? 0] ?? shown[0]
                        if (localCommands && browsing) {
                          const result = commandPick(c, value, offered)
                          if ('keep' in result && result.keep) {
                            // Enter will run the highlighted action and restore the draft.
                            setHighlightName(c.name)
                            return
                          }
                        }
                        const next = commandComplete(c, value, offered)
                        setMenuOpen(false)
                        setHighlightName(null)
                        setDismissed(next)
                        onChange(next)
                        return
                      }
                      if (k.key === 'Enter' && !k.shiftKey && highlight !== null && shown[highlight]) {
                        e.preventDefault()
                        pick(shown[highlight])
                        return
                      }
                      if (k.key === 'Escape') {
                        e.preventDefault()
                        closeMenu()
                        return
                      }
                    }
                    if (k.key !== 'Enter' || k.shiftKey) return
                    e.preventDefault()
                    if (canSend) sendNow()
                  }
                : undefined
            }
            style={[
              styles.input,
              {
                backgroundColor: p.input,
                color: p.text,
                borderColor: focused && !disabled ? p.primary : p.border,
              },
              Platform.OS === 'web'
                ? ({
                    height: webHeight,
                    overflowY: webScrollable ? 'auto' : 'hidden',
                    outlineStyle: 'none',
                    boxShadow:
                      focused && !disabled
                        ? scheme === 'dark'
                          ? '0 0 0 2px rgba(122, 174, 255, 0.22)'
                          : '0 0 0 2px rgba(37, 99, 235, 0.16)'
                        : 'none',
                  } as object)
                : null,
            ]}
          />
        )}
        {voice?.state === 'recording' ? (
          <Pressable onPress={voice.stop} accessibilityRole="button" accessibilityLabel={t('chat.finishRecording')} hitSlop={6} style={[styles.send, { backgroundColor: KEEP_GREEN }]}>
            <Ionicons name="checkmark" size={19} color="#ffffff" />
          </Pressable>
        ) : showMic ? (
          <Pressable onPress={voice.start} accessibilityRole="button" accessibilityLabel={t('chat.speak')} hitSlop={6} style={[styles.send, { backgroundColor: p.primary }]}>
            <Ionicons name="mic" size={18} color={p.onPrimary} />
          </Pressable>
        ) : running && onStop && !(canQueue && (value.trim() || attachment)) ? (
          <Pressable onPress={onStop} accessibilityRole="button" accessibilityLabel={t('chat.stop')} style={[styles.stopPill, { backgroundColor: p.badgeBg }]}>
            <Ionicons name="stop" size={14} color={p.onBadge} />
            <Text style={{ color: p.onBadge, fontSize: 13.5, fontWeight: '700' }}>{t('chat.stop')}</Text>
          </Pressable>
        ) : disabled ? null : (
          <Pressable
            onPress={sendNow}
            accessibilityRole="button"
            disabled={!canSend}
            accessibilityLabel={t('chat.send')}
            hitSlop={6}
            // Grey while there is nothing to send, like every other disabled button.
            style={[styles.send, { backgroundColor: canSend ? p.primary : p.chip }]}
          >
            <Ionicons name="arrow-up" size={18} color={canSend ? p.onPrimary : p.secondary} />
          </Pressable>
        )}
      </View>
    </View>
  )
}

const IMAGE_WIDTH = 240
/** An alert's buttons inside a chat bubble. */
function AlertButtons({ alert, onAction }: { alert: NonNullable<ChatMessage['alert']>; onAction: (id: string) => Promise<{ delivered: boolean }> }) {
  const p = usePalette()
  // The server's value follows the next poll (a choice made on another
  // phone, or a claim cleared because delivery failed); a choice made here that the
  // server confirmed stays, even if an older poll has not caught up with it yet.
  const [chosen, setChosen] = useState<string | null>(null)
  const taken = chosen ?? alert.actionTaken
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const label = (id: string) => alert.actions.find((x) => x.id === id)?.label ?? id
  const press = async (id: string) => {
    setBusy(id)
    setNote(null)
    try {
      const r = await onAction(id)
      setChosen(id)
      if (r.delivered === false) setNote(t('chat.alertNoWebhook'))
    } catch (e) {
      setNote(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <View style={{ marginTop: 10, marginBottom: 4 }}>
      {taken ? (
        <Text style={{ color: p.secondary, fontSize: 13 }}>{t('chat.alertDone', { label: label(taken) })}</Text>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {alert.actions.map((a, idx) => {
            const destructive = /\b(hold|cancel|reject|decline|deny|stop|block|delete|remove|abort)\b/i.test(a.label)
            const isPrimary = idx === 0 && !destructive
            return (
              <SmallButton
                key={a.id}
                label={busy === a.id ? '…' : a.label}
                primary={isPrimary}
                danger={!isPrimary && destructive}
                disabled={busy !== null}
                onPress={() => void press(a.id)}
                style={{ marginTop: 0, marginRight: 0 }}
              />
            )
          })}
        </View>
      )}
      {note ? <Text style={{ color: p.secondary, fontSize: 13, marginTop: 4 }}>{note}</Text> : null}
    </View>
  )
}

/**
 * A file the bot sent with a `MEDIA:` line. A picture is shown in the bubble (read with
 * the app's own sign-in) and opens full screen. Documents use the device's opener
 * when available, with a short-lived link for browser downloads.
 */
function BotFile({ chatKey, fileGroup, file, galleryId, sub, compact }: { compact: boolean; chatKey: string; fileGroup?: string; file: MediaFile; galleryId?: string; sub: number }) {
  const groupQuery = fileGroup ? `&group=${encodeURIComponent(fileGroup)}` : ''
  const p = usePalette()
  const { api, mediaHeaders } = useAuth()
  const [failed, setFailed] = useState(false)
  // A picture that fails to load (a slow phone network, the bot's file reader starting up)
  // is tried again a few times before it falls back to a file row to tap.
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [viewing, setViewing] = useState(false)
  const [opening, setOpening] = useState(false)
  const [ratio, setRatio] = useState(1)
  const remote = /^https:\/\//i.test(file.value)
  // Kept stable across the chat's refreshes, so a re-render never starts a new download.
  const source = useMemo(
    () =>
      remote
        ? { uri: file.value }
        : {
            // With the message: a bot writing a new picture under an old name is a new picture
            // (the viewer keeps the full one on the device under this address).
            uri: `${API_BASE_URL}/api/mobile/chats/${encodeURIComponent(chatKey)}/bot-file?path=${encodeURIComponent(file.value)}${groupQuery}${galleryId ? `&m=${encodeURIComponent(galleryId)}` : ''}${attempt ? `&try=${attempt}` : ''}`,
            headers: mediaHeaders(),
          },
    [remote, file.value, chatKey, groupQuery, galleryId, attempt, mediaHeaders],
  )
  // The bubble shows a smaller copy (the server makes a ~1080 px WebP), kept on the phone
  // after the first download, so a chat opened again shows its pictures at once. Keyed by
  // message too: a bot that writes a new picture under the same name is a new picture.
  // Full screen still loads the original, for zooming in.
  const previewUrl = remote || !isImageAttachment(file.name, file.name)
    ? null
    : `${API_BASE_URL}/api/mobile/chats/${encodeURIComponent(chatKey)}/bot-file?path=${encodeURIComponent(file.value)}&w=${PREVIEW_WIDTH}${groupQuery}${galleryId ? `&m=${encodeURIComponent(galleryId)}` : ''}`
  const [preview, setPreview] = useState<{ key: string | null; uri: string | null }>(() => ({ key: previewUrl, uri: previewUrl ? cachedMedia(previewUrl) : null }))
  const previewUri = preview.key === previewUrl ? preview.uri : previewUrl ? cachedMedia(previewUrl) : null
  useEffect(() => {
    if (!previewUrl || previewUri || failed) return
    let alive = true
    void cacheMedia(previewUrl, mediaHeaders()).then((u) => {
      if (!alive) return
      if (u) setPreview({ key: previewUrl, uri: u })
      else setFailed(true)
    })
    return () => {
      alive = false
    }
    // mediaHeaders is read once per picture; a new token does not change the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewUrl, previewUri, failed, attempt])
  const bubbleSource = remote ? source : previewUri ? { uri: previewUri } : null
  // Drawn at its own shape at once when seen before, not square until it loads.
  const shape = loaded ? ratio : (previewUrl ? knownRatio(previewUrl) : null) ?? ratio
  useEffect(() => {
    if (!failed || attempt >= IMAGE_RETRY_MS.length) return
    const t = setTimeout(() => {
      setFailed(false)
      setAttempt((a) => a + 1)
    }, IMAGE_RETRY_MS[attempt])
    return () => clearTimeout(t)
  }, [failed, attempt])
  const open = async () => {
    if (opening) return
    setOpening(true)
    try {
      const downloadUrl = async () => remote ? file.value : (await api.botFileLink(chatKey, file.value, fileGroup)).url
      await openChatDocument(source.uri, file.name, galleryId, mediaHeaders,
        async () => openFile(await downloadUrl(), file.name), remote ? undefined : downloadUrl)
    } catch {
      Alert.alert(t('chat.fileOpenFailedTitle'), t('chat.fileOpenFailedMoved', { name: file.name }))
    } finally {
      setOpening(false)
    }
  }
  const picture = isImageAttachment(file.name, file.name) && (!failed || attempt < IMAGE_RETRY_MS.length)
  // Full screen shows the small copy at once and the full picture when it has come.
  const viewerSource = useMemo(() => (previewUri ? { ...source, preview: previewUri } : source), [source, previewUri])
  const openInGallery = useGalleryPicture(galleryId, sub, picture ? viewerSource : null, file.name)
  if (picture) {
    return (
      <>
        <Pressable onPress={() => (openInGallery ? openInGallery() : setViewing(true))} accessibilityRole="imagebutton" accessibilityLabel={t('chat.view', { name: file.name })}>
          {bubbleSource ? (
            <Image
              key={attempt}
              source={bubbleSource}
              style={[compact ? { width: '100%', height: 100, borderRadius: 10 } : imageBoxStyle(shape), loaded ? null : { backgroundColor: p.chip }]}
              resizeMode="contain"
              onError={() => {
                // The saved copy would not open: drop it, so the next try downloads it again.
                if (previewUrl) void forgetMedia(previewUrl).then(() => setPreview({ key: previewUrl, uri: null }))
                setFailed(true)
              }}
              onLoad={(e) => {
                setLoaded(true)
                const src = e.nativeEvent.source
                if (src && src.width > 0 && src.height > 0) {
                  setRatio(src.width / src.height)
                  if (previewUrl) rememberRatio(previewUrl, src.width / src.height)
                }
              }}
              accessibilityLabel={file.name}
            />
          ) : (
            <View style={[compact ? { width: '100%', height: 100, borderRadius: 10 } : imageBoxStyle(shape), { backgroundColor: p.chip, alignItems: 'center', justifyContent: 'center' }]}>
              <ActivityIndicator color={p.secondary} />
            </View>
          )}
        </Pressable>
        {openInGallery ? null : <ImageViewer source={viewerSource} name={file.name} visible={viewing} onClose={() => setViewing(false)} />}
      </>
    )
  }
  return (
    <Pressable onPress={() => void open()} accessibilityRole="link" accessibilityLabel={t('chat.openFile', { name: file.name })}>
      {!remote && previewKind(file.name) ? <FileCover name={file.name} url={source.uri} compact={compact} /> : null}
      <View style={styles.fileRow}>
        <Ionicons name="document-text-outline" size={compact ? 18 : 26} color={p.primary} />
        <Text style={{ color: p.text, fontSize: 15, flexShrink: 1 }} numberOfLines={2}>
          {file.name}
        </Text>
      </View>
      <Text style={{ color: p.primary, fontSize: 12 }}>{opening ? t('chat.opening') : t('chat.tapToOpen')}</Text>
    </Pressable>
  )
}

/** The width imageBoxStyle gives a photo. */
function imageBoxWidth(ratio: number) {
  return IMAGE_WIDTH / ratio > IMAGE_MAX_HEIGHT ? Math.round(Math.max(120, IMAGE_MAX_HEIGHT * ratio)) : IMAGE_WIDTH
}

/** A photo sits close to the bubble's edge; its caption and time keep the usual text inset. */
const BUBBLE_PAD_IMAGE = 4
const CAPTION_INSET = 13 - BUBBLE_PAD_IMAGE

/** A photo's box in a bubble: wide ones keep the full width, tall ones narrow to keep their shape. */
function imageBoxStyle(ratio: number) {
  const tall = IMAGE_WIDTH / ratio > IMAGE_MAX_HEIGHT
  return [
    styles.image,
    tall
      ? { height: IMAGE_MAX_HEIGHT, width: Math.round(Math.max(120, IMAGE_MAX_HEIGHT * ratio)) }
      : { height: Math.round(Math.max(120, IMAGE_WIDTH / ratio)) },
  ]
}

/** An HTML page a bot made: shown in the app, sealed off (html-view), not downloaded. */
const isHtmlName = (name: string) => /\.html?$/i.test(name.trim())

const openingAndroidPdfs = new Set<string>()

async function openChatDocument(url: string, name: string, message: string | undefined, mediaHeaders: () => Record<string, string> | undefined, fallback: () => void | Promise<void>, downloadUrl?: () => Promise<string>) {
  const headers = mediaHeaders()
  if (Platform.OS === 'android' && fileExt(name) === 'pdf') {
    const session = headers?.Authorization
    if (!session) return
    const currentSession = () => mediaHeaders()?.Authorization === session
    const own = isOwnUrl(API_BASE_URL, url)
    const identity = JSON.stringify([session, message ?? '', name, own ? mediaKey(url) : url])
    if (openingAndroidPdfs.has(identity)) return
    openingAndroidPdfs.add(identity)
    try {
      ToastAndroid.show(t('chat.openingName', { name }), ToastAndroid.SHORT)
      const uri = await cachePdf(identity, name, async () => downloadUrl
        ? { url: await downloadUrl() }
        : { url, headers: own ? headers : undefined })
      if (!currentSession()) return
      if (!uri) throw new Error('Could not cache PDF')
      await openInOtherApp({ uri, name, type: 'application/pdf', size: null })
    } catch {
      if (!currentSession()) return
      const title = t('chat.fileOpenFailedTitle')
      const detail = t('chat.fileOpenFailedPhone', { name })
      Alert.alert(title, detail, [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('conversation.download'),
          onPress: () => {
            if (currentSession()) void Promise.resolve().then(fallback).catch(() => Alert.alert(title, detail))
          },
        },
      ])
    } finally {
      openingAndroidPdfs.delete(identity)
    }
    return
  }
  try {
    const opening = openDesktopDocument(url, name, message, headers, downloadUrl)
    if (!opening || !await opening) await fallback()
  } catch {
    Alert.alert(t('chat.fileOpenFailedTitle'), t('chat.fileOpenFailedMoved', { name }))
  }
}

/**
 * Open a file the server keeps (a signed link): an .html page sealed off in the app, a PDF in
 * the phone's viewer, anything else in the browser or, on the Mac, its own app.
 */
export function openAttachment(url: string, name: string, mediaHeaders: () => Record<string, string> | undefined): void {
  void openChatDocument(url, name, undefined, mediaHeaders, () => openFile(url, name))
}

/** Open a file in the in-app browser, saying so first: a download gives no other sign it started. */
function openFile(url: string, name: string) {
  if (isHtmlName(name) && sealedPageAvailable) {
    router.push({ pathname: '/html-view', params: { url, name } })
    return
  }
  if (Platform.OS === 'android') ToastAndroid.show(t('chat.openingName', { name }), ToastAndroid.SHORT)
  WebBrowser.openBrowserAsync(url).catch(() => Alert.alert(t('chat.fileOpenFailedTitle'), t('chat.fileOpenFailedPhone', { name })))
}

/** The keep tick while recording: green, so it never reads as Send. */
const KEEP_GREEN = '#16a34a'

/** The live sound level while recording, newest bar on the right. With no level from
 *  this phone the bars sit still at their lowest, and the timer alone shows it is on. */
function VoiceLevels({ store, color }: { store: LevelStore; color: string }) {
  const levels = useSyncExternalStore(store.subscribe, store.get)
  const bars = [...Array<number>(Math.max(0, LEVEL_BARS - (levels?.length ?? 0))).fill(0), ...(levels ?? [])]
  return (
    <View style={styles.voiceLevels} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {bars.map((h, i) => (
        <View key={i} style={[styles.voiceBar, { height: 4 + Math.round(h * 14), backgroundColor: color, opacity: levels ? 1 : 0.5 }]} />
      ))}
    </View>
  )
}

const IMAGE_MAX_HEIGHT = 300
/** Waits before each new try of a bot's picture that failed to load. */
const IMAGE_RETRY_MS = [2_000, 6_000, 20_000]
/** Width of the copy a bot's picture is shown at in the bubble (the full one opens full screen). */
export const PREVIEW_WIDTH = 1080

const styles = StyleSheet.create({
  intro: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 24 },
  starter: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch', borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, marginTop: 8 },
  sendingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2, marginTop: 4 },
  commandList: { maxHeight: 232, borderBottomWidth: StyleSheet.hairlineWidth },
  // The whole menu gets more room than a filtered list.
  commandMenu: { maxHeight: 340 },
  commandRow: { paddingHorizontal: 16, paddingVertical: 9 },
  commandGroup: { fontSize: 11, fontWeight: '700', letterSpacing: 0.4, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 3 },
  commandHint: { paddingHorizontal: 16, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth },
  commandButton: { borderRadius: 999, marginRight: 2 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start' },
  stepIcon: { width: 18, height: 19, marginRight: 6 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  headerTitle: { fontSize: 16, fontWeight: '600' },
  voiceRow: { flexDirection: 'row', alignItems: 'center', minHeight: COMPOSER_MIN_HEIGHT, paddingTop: 4, paddingBottom: 4 },
  voiceDot: { width: 8, height: 8, borderRadius: 4, marginLeft: 10, marginRight: 8 },
  voiceDiscard: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  voiceLevels: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 20, marginRight: 8 },
  voiceBar: { width: 3, borderRadius: 2 },
  selectBar: { position: 'absolute', top: 0, left: 0, right: 0, height: SELECT_BAR_H, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  bubble: { maxWidth: '100%', paddingHorizontal: COMPACT_BUBBLE.padding, paddingTop: 7, paddingBottom: 6, borderRadius: 16, boxShadow: '0 1px 1px rgba(16, 35, 48, 0.12)' },
  readingBubble: { paddingHorizontal: READING_BUBBLE.padding, paddingTop: 16, paddingBottom: 12 },
  // Room for the tail, so bubbles in a run line up whether or not they have one.
  reportCard: { alignSelf: 'stretch', marginHorizontal: 4, marginVertical: 3, paddingHorizontal: 15, paddingTop: 12, paddingBottom: 0, borderRadius: 12, borderTopLeftRadius: 12, borderBottomLeftRadius: 12, boxShadow: 'none' },
  reportFooter: { marginTop: 9, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 40 },
  reportLink: { minHeight: 44, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  bubbleBot: { marginLeft: 6 },
  bubbleMine: { marginRight: 6 },
  // A small corner triangle in the bubble's colour (borders, so it needs no SVG).
  tailBot: { position: 'absolute', left: -6, bottom: 0, width: 0, height: 0, borderLeftWidth: 7, borderLeftColor: 'transparent', borderBottomWidth: 11 },
  tailMine: { position: 'absolute', right: -6, bottom: 0, width: 0, height: 0, borderRightWidth: 7, borderRightColor: 'transparent', borderBottomWidth: 11 },
  timeInline: { position: 'absolute', bottom: 4, fontSize: 12, fontVariant: ['tabular-nums'] },
  timeRoom: { fontSize: 12, fontVariant: ['tabular-nums'] },
  time: { fontSize: 12, fontVariant: ['tabular-nums'], marginTop: 2, alignSelf: 'flex-end' },
  daySep: { alignSelf: 'center', fontSize: 13, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, overflow: 'hidden', marginTop: 10 },
  mentionBar: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 10, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  mention: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16, marginRight: 8, marginBottom: 6, borderWidth: StyleSheet.hairlineWidth, maxWidth: '100%' },
  image: { width: IMAGE_WIDTH, height: IMAGE_WIDTH, borderRadius: 14, marginBottom: 4 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 9 },
  reportTile: { width: 36, height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  composer: { alignSelf: 'center', width: '100%', maxWidth: 960, flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 10, paddingVertical: 8 },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingTop: 8 },
  replyBar: { flex: 1, borderLeftWidth: 3, paddingLeft: 8 },
  bubbleQuote: { borderLeftWidth: 3, borderRadius: 6, paddingVertical: 5, paddingHorizontal: 9, marginBottom: 5 },
  pendingThumb: { width: 44, height: 44, borderRadius: 8 },
  pendingRow: { gap: 8, paddingHorizontal: 12, paddingTop: 8 },
  pendingTile: { width: 64, height: 64 },
  pendingTileImage: { width: 64, height: 64, borderRadius: 8 },
  pendingTileRemove: { position: 'absolute', top: 2, right: 2, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.45)' },
  input: { flex: 1, minHeight: COMPOSER_MIN_HEIGHT, maxHeight: COMPOSER_MAX_HEIGHT, borderRadius: 20, borderWidth: 1, paddingHorizontal: 15, paddingTop: 9, paddingBottom: 9, fontSize: 15, lineHeight: 20 },
  attach: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginRight: 6, marginBottom: 2 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginLeft: 8, marginBottom: 2 },
  stopPill: { minHeight: 36, borderRadius: 18, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginLeft: 8, marginBottom: 2 },
})

/** "Today" / "Yesterday" / a date, shown between messages from different days. */
export function DaySeparator({ label }: { label: string }) {
  const p = usePalette()
  return (
    <Text style={[styles.daySep, { color: p.onPill, backgroundColor: p.pill }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
      {label}
    </Text>
  )
}

export { groupEdges } from './chatGroups'

const TOP_FADE = [0.92, 0.65, 0.35, 0.12, 0]

/** A quiet surface shared by direct and group conversations. */
export function ChatWallpaper({ children, alertFeed = false }: { children: React.ReactNode; alertFeed?: boolean }) {
  const wallpaper = useWallpaper()
  const plainAlertFeed = alertFeed && wallpaper.kind === 'plain'
  const bubbles = useWallpaperBubbles(wallpaper)
  const p = usePalette()
  return (
    <View style={{ flex: 1, backgroundColor: plainAlertFeed ? p.groupedBg : p.chatBg, overflow: 'hidden' }}>
      {!plainAlertFeed && <WallpaperSurface value={wallpaper} />}
      <WallpaperBubbles.Provider value={bubbles}>
        <View style={{ flex: 1, width: '100%', maxWidth: 820, alignSelf: 'center', overflow: 'hidden' }}>
          {children}
          {!alertFeed && wallpaper.kind === 'plain' ? (
            <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 10, zIndex: 5 }}>
              {TOP_FADE.map((o, i) => (
                <View key={i} style={{ flex: 1, backgroundColor: p.chatBg, opacity: o }} />
              ))}
            </View>
          ) : null}
        </View>
      </WallpaperBubbles.Provider>
    </View>
  )
}

/** Suggestions while the user types "@…" in a group: tapping one completes the mention. */
export function MentionBar({
  value,
  names,
  onPick,
}: {
  value: string
  /** `note`: "Lead" or the bot's role, so the right bot is easy to pick. */
  names: { name: string; logo?: string; icon?: string | null; key?: string; botType?: string; letter: string; color: string; note?: string | null }[]
  onPick: (next: string) => void
}) {
  const p = usePalette()
  const m = /(^|\s)@([^\s@]*)$/.exec(value)
  if (!m) return null
  const hits = mentionMatches(m[2], names)
  if (!hits.length) return null
  const head = value.slice(0, value.length - m[2].length - 1)
  return (
    <View style={[styles.mentionBar, { borderTopColor: p.border, backgroundColor: p.bg }]}>
      {hits.map((n) => (
        <Pressable
          key={n.name}
          onPress={() => onPick(`${head}@${mentionHandle(n.name)} `)}
          accessibilityLabel={t('chat.mention', { name: n.name })}
          style={[styles.mention, { backgroundColor: p.card, borderColor: p.border }]}
        >
          {n.botType ? <BotAvatar logo={n.logo} icon={n.icon} seed={n.key} name={n.name} framework={n.botType} accent={n.color} size={18} /> : <Avatar letter={n.letter} color={n.color} size={18} />}
          <Text style={{ color: p.text, marginLeft: 6, fontSize: 14, flexShrink: 1 }} numberOfLines={1}>
            {n.name}
            {n.note ? <Text style={{ color: p.secondary, fontSize: 12 }}>{`  ${n.note}`}</Text> : null}
          </Text>
        </Pressable>
      ))}
    </View>
  )
}

/** "+" in a chat: take a photo, pick one, or pick a file, as an in-app sheet with icons. */
export function AttachSheet({
  visible,
  title,
  subtitle,
  onPick,
  onPaste,
  onClose,
}: {
  visible: boolean
  title: string
  subtitle?: string
  onPick: (kind: 'camera' | 'photo' | 'file') => void
  /** Set while a picture is copied: offered first. */
  onPaste?: () => void
  onClose: () => void
}) {
  return (
    <ActionSheet
      visible={visible}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      options={[
        ...(onPaste ? [{ label: t('chat.pasteImage'), icon: 'clipboard-outline' as const, onPress: onPaste }] : []),
        { label: t('chat.takePhoto'), icon: 'camera-outline', onPress: () => onPick('camera') },
        { label: t('chat.photoLibrary'), icon: 'image-outline', onPress: () => onPick('photo') },
        { label: t('chat.fileFallback'), icon: 'document-outline', onPress: () => onPick('file') },
      ]}
    />
  )
}

/**
 * A chat with no messages yet: who is here and how to start, centred, with ready-made first
 * messages to tap. Drawn instead of the (inverted) message list, which would flip it.
 */
export function ChatIntro({
  avatar,
  title,
  subtitle,
  hint,
  children,
}: {
  avatar: React.ReactNode
  title: string
  subtitle?: string | null
  hint?: string | null
  children?: React.ReactNode
}) {
  const p = usePalette()
  return (
    <ChatWallpaper>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.intro} keyboardShouldPersistTaps="handled">
        <View style={{ width: '100%', maxWidth: 400, alignItems: 'center', borderRadius: 18, padding: 20, backgroundColor: p.card }}>
          {avatar}
          <Text style={{ color: p.text, fontSize: 20, fontWeight: '700', marginTop: 12, textAlign: 'center' }} numberOfLines={2}>
            {title}
          </Text>
          {subtitle ? <Text style={{ color: p.secondary, fontSize: 14, marginTop: 2, textAlign: 'center' }}>{subtitle}</Text> : null}
          {hint ? <Text style={{ color: p.secondary, fontSize: 14, lineHeight: 20, marginTop: 12, textAlign: 'center', maxWidth: 300 }}>{hint}</Text> : null}
          {children}
        </View>
      </ScrollView>
    </ChatWallpaper>
  )
}

/** A first message to tap in an empty chat: it fills the field, ready to send or change. */
export function StarterChip({ label, onPress, left, after, accessibilityLabel }: { label: string; onPress: () => void; left?: React.ReactNode; /** Shown right after the label, e.g. a role tag. */ after?: React.ReactNode; accessibilityLabel?: string }) {
  const p = usePalette()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.starter, { backgroundColor: pressed ? p.chip : p.card, borderColor: p.buttonBorder }]}
    >
      {left}
      <Text style={{ color: p.text, fontSize: 15, flexShrink: 1 }} numberOfLines={2}>
        {label}
      </Text>
      {after}
    </Pressable>
  )
}
