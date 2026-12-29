import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import { applyMiniAppAction, type MiniAppAction } from '../../shared/miniApp'
import { useApi } from '../../src/auth'
import { errorMessage, useLoad } from '../../src/hooks'
import { MiniAppBlocks, useMinuteClock } from '../../src/miniApp/MiniAppBlocks'
import { ActionSheet } from '../../src/ActionSheet'
import { Alert } from '../../src/notice'
import { openBot } from '../../src/navigation'
import { usePalette } from '../../src/theme'
import { toast } from '../../src/toast'
import { Banner, SmallButton } from '../../src/ui'
import { t } from '../../src/i18n'
import type { MiniAppDetail } from '../../src/types'

const MAX_ASK = 1000

/** Why a build or change did not land, in the person's words. */
function failureText(code: string | null, bot: string): string {
  if (code === 'timeout') return t('mini.failTimeout', { bot })
  if (code === 'bot_error') return t('mini.failBotError', { bot })
  return t('mini.failNoApp', { bot })
}

/**
 * One mini-app, full screen: its blocks to tap, and a bar to ask the bot that owns it for a
 * change. While the bot builds or changes it, it says so and checks back every few seconds.
 */
export default function MiniAppScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const api = useApi()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const now = useMinuteClock()
  const [waiting, setWaiting] = useState(false)
  /** What is on screen: a poll or a reply that started earlier never turns it back to an older version. */
  const shown = useRef<MiniAppDetail | null>(null)
  const newer = (r: { miniApp: MiniAppDetail }) => {
    const cur = shown.current
    return cur && cur.id === r.miniApp.id && cur.version > r.miniApp.version ? { miniApp: cur } : r
  }
  const { data, setData, error } = useLoad(async () => newer(await api.miniApp(id)), { cacheKey: `miniApp:${id}`, pollMs: waiting ? 3_000 : 20_000 })
  shown.current = data?.miniApp ?? null
  const bots = useLoad(() => api.bots(), { cacheKey: 'bots' })
  /**
   * Taps not answered yet, in order. The screen shows the server's last answer with these
   * replayed on top, so a reply to an earlier tap (or a poll) never hides a later one.
   */
  const [unsent, setUnsent] = useState<{ seq: number; action: MiniAppAction; at: Date }[]>([])
  const confirmed = data?.miniApp ?? null
  const m = useMemo(() => {
    if (!confirmed?.spec || !unsent.length) return confirmed
    let spec = confirmed.spec
    for (const u of unsent) {
      const r = applyMiniAppAction(spec, u.action, u.at, () => `~local-${u.seq}`)
      if (r.ok) spec = r.value
    }
    return { ...confirmed, spec }
  }, [confirmed, unsent])
  const bot = bots.data?.bots.find((b) => b.key === m?.chatKey) ?? null
  const botName = bot?.name ?? t('mini.yourBot')
  const [ask, setAsk] = useState('')
  const [sending, setSending] = useState(false)
  const [menu, setMenu] = useState(false)
  /** The bot just changed it while this screen was open: offer Undo. */
  const [justChanged, setJustChanged] = useState(false)
  const wasChanging = useRef(false)

  useEffect(() => {
    setWaiting(!!m?.pending)
    const changing = m?.pending?.kind === 'change'
    if (wasChanging.current && !m?.pending && !m?.error && m?.canUndo) setJustChanged(true)
    wasChanging.current = changing
  }, [m?.pending, m?.error, m?.canUndo])

  const put = (miniApp: MiniAppDetail) => setData((prev) => newer({ miniApp }) ?? prev)

  /** Taps go to the server one at a time, in the order they were made. */
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const nextSeq = useRef(0)
  /** A tap: shown at once, sent in turn, and dropped from the replay once the server answers. */
  const act = (a: MiniAppAction): Promise<boolean> => {
    if (!m?.spec) return Promise.resolve(false)
    const target = m.id
    const seq = ++nextSeq.current
    setUnsent((u) => [...u, { seq, action: a, at: new Date() }])
    const run = queue.current.then(async () => {
      try {
        put((await api.miniAppAction(target, a)).miniApp)
        return true
      } catch (e) {
        toast(errorMessage(e))
        return false
      } finally {
        setUnsent((u) => u.filter((x) => x.seq !== seq))
      }
    })
    queue.current = run.catch(() => undefined)
    return run
  }

  const send = async () => {
    const text = ask.trim()
    if (!text || !m || sending) return
    setSending(true)
    try {
      put((await api.askMiniApp(m.id, text)).miniApp)
      setAsk('')
      setJustChanged(false)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setSending(false)
    }
  }

  const undo = async () => {
    if (!m) return
    try {
      put((await api.undoMiniApp(m.id)).miniApp)
      setJustChanged(false)
    } catch (e) {
      toast(errorMessage(e))
    }
  }

  const retry = async () => {
    if (!m) return
    try {
      const r = await api.buildMiniApp({ chatKey: m.chatKey, description: m.request || m.title })
      await api.deleteMiniApp(m.id).catch(() => undefined)
      router.replace({ pathname: '/mini-app/[id]', params: { id: r.miniApp.id } })
    } catch (e) {
      toast(errorMessage(e))
    }
  }

  const remove = () =>
    Alert.alert(t('mini.deleteTitle', { name: m?.title || t('mini.title') }), t('mini.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mini.delete'),
        style: 'destructive',
        onPress: () => {
          if (!m) return
          void api.deleteMiniApp(m.id).then(() => router.back(), (e) => toast(errorMessage(e)))
        },
      },
    ])

  const header = (
    <Stack.Screen
      options={{
        title: m?.title || t('mini.title'),
        // The name is the large heading just below: the bar keeps only Back and the menu.
        headerTitle: () => null,
        headerRight: m
          ? () => (
              <Pressable accessibilityRole="button" accessibilityLabel={t('mini.more')} onPress={() => setMenu(true)} hitSlop={10} style={{ paddingHorizontal: 4 }}>
                <Ionicons name="ellipsis-horizontal-circle" size={24} color={p.primary} />
              </Pressable>
            )
          : undefined,
      }}
    />
  )

  if (!m) {
    return (
      <View style={[styles.center, { backgroundColor: p.groupedBg }]}>
        {header}
        {error ? <Banner text={error} /> : <ActivityIndicator color={p.secondary} />}
      </View>
    )
  }

  const building = m.pending?.kind === 'build'
  const changing = m.pending?.kind === 'change'
  const canAsk = m.state === 'ready' && !m.pending && !!m.spec

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}>
      {header}
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.titleRow}>
          <View style={[styles.bigIcon, { backgroundColor: p.chip }]}><Text style={{ fontSize: 28 }}>{m.icon}</Text></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.title, { color: p.text }]} numberOfLines={2}>{m.title || t('mini.title')}</Text>
            <Pressable onPress={bot ? () => openBot(bot) : undefined} disabled={!bot} accessibilityRole="link">
              <Text style={[styles.by, { color: p.secondary }]} numberOfLines={1}>{t('mini.by', { bot: botName })}</Text>
            </Pressable>
          </View>
        </View>

        {error ? <Banner text={error} /> : null}

        {building ? (
          <View style={[styles.progress, { backgroundColor: p.card, borderColor: p.border }]}>
            <ActivityIndicator color={p.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.progressTitle, { color: p.text }]}>{t('mini.buildingBy', { bot: botName })}</Text>
              {m.pending?.note ? <Text style={[styles.progressNote, { color: p.secondary }]} numberOfLines={3}>“{m.pending.note}”</Text> : null}
              <Text style={[styles.progressNote, { color: p.secondary }]}>{t('mini.buildingHint')}</Text>
            </View>
          </View>
        ) : null}

        {m.state === 'failed' ? (
          <View style={[styles.progress, { backgroundColor: p.card, borderColor: p.border }]}>
            <Ionicons name="alert-circle" size={22} color={p.danger} />
            <View style={{ flex: 1, gap: 8 }}>
              <Text style={[styles.progressTitle, { color: p.text }]}>{t('mini.failedTitle')}</Text>
              <Text style={[styles.progressNote, { color: p.secondary }]}>{failureText(m.error, botName)}</Text>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <SmallButton label={t('mini.tryAgain')} primary onPress={() => void retry()} />
                {bot ? <SmallButton label={t('mini.openChat')} onPress={() => openBot(bot)} /> : null}
              </View>
            </View>
          </View>
        ) : null}

        {changing ? (
          <View style={[styles.notice, { backgroundColor: p.chip }]}>
            <ActivityIndicator size="small" color={p.primary} />
            <Text style={[styles.noticeText, { color: p.text }]} numberOfLines={2}>{t('mini.changing', { bot: botName })}{m.pending?.note ? ` “${m.pending.note}”` : ''}</Text>
          </View>
        ) : m.state === 'ready' && m.error ? (
          <View style={[styles.notice, { backgroundColor: p.statusWarnBg }]}>
            <Ionicons name="alert-circle-outline" size={18} color={p.statusWarnText} />
            <Text style={[styles.noticeText, { color: p.statusWarnText }]}>{failureText(m.error, botName)}</Text>
          </View>
        ) : justChanged && m.canUndo ? (
          <View style={[styles.notice, { backgroundColor: p.chip }]}>
            <Ionicons name="sparkles-outline" size={18} color={p.primary} />
            <Text style={[styles.noticeText, { color: p.text }]}>{t('mini.changed', { bot: botName })}</Text>
            <Pressable accessibilityRole="button" onPress={() => void undo()} hitSlop={8}>
              <Text style={{ color: p.primary, fontWeight: '700', fontSize: 14 }}>{t('mini.undo')}</Text>
            </Pressable>
          </View>
        ) : null}

        {m.spec ? (
          <View style={{ opacity: changing ? 0.6 : 1 }}>
            <MiniAppBlocks spec={m.spec} now={now} act={changing ? undefined : act} />
          </View>
        ) : null}
      </ScrollView>

      {m.state === 'ready' ? (
        <View style={[styles.askBar, { backgroundColor: p.bg, borderTopColor: p.border, paddingBottom: Math.max(insets.bottom, 8) }]}>
          <TextInput
            value={ask}
            onChangeText={setAsk}
            editable={canAsk && !sending}
            placeholder={changing ? t('mini.changingShort') : t('mini.ask', { bot: botName })}
            placeholderTextColor={p.secondary}
            maxLength={MAX_ASK}
            multiline
            onSubmitEditing={() => void send()}
            style={[styles.askInput, { backgroundColor: p.input, color: p.text }]}
            accessibilityLabel={t('mini.ask', { bot: botName })}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('mini.askSend')}
            disabled={!canAsk || !ask.trim() || sending}
            onPress={() => void send()}
            style={[styles.askSend, { backgroundColor: canAsk && ask.trim() ? p.primary : p.chip }]}
          >
            {sending ? <ActivityIndicator size="small" color={p.onPrimary} /> : <Ionicons name="arrow-up" size={20} color={canAsk && ask.trim() ? p.onPrimary : p.secondary} />}
          </Pressable>
        </View>
      ) : null}

      <ActionSheet
        visible={menu}
        title={m.title}
        cancel
        onClose={() => setMenu(false)}
        options={[
          ...(m.canUndo && !m.pending ? [{ label: t('mini.undoLast'), icon: 'arrow-undo-outline' as const, onPress: () => void undo() }] : []),
          ...(bot ? [{ label: t('mini.openChat'), icon: 'chatbubble-outline' as const, onPress: () => openBot(bot) }] : []),
          m.hidden
            ? { label: t('mini.unhide'), icon: 'eye-outline' as const, onPress: () => void api.updateMiniApp(m.id, { hidden: false }).then((r) => put(r.miniApp), (e) => toast(errorMessage(e))) }
            : { label: t('mini.hide'), icon: 'eye-off-outline' as const, onPress: () => void api.updateMiniApp(m.id, { hidden: true }).then((r) => put(r.miniApp), (e) => toast(errorMessage(e))) },
          { label: t('mini.delete'), icon: 'trash-outline' as const, danger: true, onPress: remove },
        ]}
      />
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  body: { padding: 16, gap: 14, paddingBottom: 32 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bigIcon: { width: 54, height: 54, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: '700', letterSpacing: -0.5 },
  by: { fontSize: 13, marginTop: 2 },
  progress: { flexDirection: 'row', gap: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14, alignItems: 'flex-start' },
  progressTitle: { fontSize: 16, fontWeight: '600' },
  progressNote: { fontSize: 14, lineHeight: 19, marginTop: 4 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  noticeText: { flex: 1, fontSize: 14, lineHeight: 19 },
  askBar: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  askInput: { flex: 1, minHeight: 40, maxHeight: 120, borderRadius: 20, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: 16 },
  askSend: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
})
