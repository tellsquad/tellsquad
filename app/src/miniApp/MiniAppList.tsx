import { useState } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from '../auth'
import { errorMessage, useLoad } from '../hooks'
import { ActionSheet } from '../ActionSheet'
import { Alert } from '../notice'
import { usePalette } from '../theme'
import { toast } from '../toast'
import { t, tn } from '../i18n'
import type { MiniAppSummary } from '../types'
import { openMiniApp } from './MiniAppCard'

/** The person's mini-apps, kept fresh (faster while a bot is building one). */
export function useMiniApps(active = true) {
  const api = useApi()
  const [fast, setFast] = useState(false)
  const load = useLoad(async () => {
    const r = await api.miniApps()
    setFast(r.miniApps.some((m) => m.pending))
    return r
  }, { cacheKey: 'miniApps', pollMs: active ? (fast ? 5_000 : 30_000) : 0 })
  return load
}

/** The line under a mini-app's name: what it is doing, or its live line. */
export function miniAppLine(m: MiniAppSummary): string {
  if (m.pending) return m.pending.kind === 'build' ? t('mini.building') : t('mini.changingShort')
  if (m.state === 'failed') return t('mini.failedShort')
  return m.statusText
}

/**
 * Mini-apps as rows: an icon, the name and a live line. Tap opens one; a long press can move it
 * to the top, hide it or delete it. `onOpen` runs first (the drawer closes itself).
 */
export function MiniAppList({ onOpen, compact = false }: { onOpen?: () => void; compact?: boolean }) {
  const p = usePalette()
  const api = useApi()
  const { data, setData } = useMiniApps()
  const [menu, setMenu] = useState<MiniAppSummary | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const all = data?.miniApps ?? []
  const shown = all.filter((m) => !m.hidden)
  const hidden = all.filter((m) => m.hidden)
  const go = (fn: () => void) => {
    onOpen?.()
    fn()
  }
  const patch = async (m: MiniAppSummary, change: { hidden?: boolean; sort?: number }) => {
    try {
      const r = await api.updateMiniApp(m.id, change)
      setData((d) => (d ? { miniApps: d.miniApps.map((x) => (x.id === m.id ? { ...r.miniApp, statusText: x.statusText } : x)).sort((a, b) => a.sort - b.sort) } : d))
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  const remove = (m: MiniAppSummary) =>
    Alert.alert(t('mini.deleteTitle', { name: m.title || t('mini.title') }), t('mini.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mini.delete'),
        style: 'destructive',
        onPress: () => {
          void api.deleteMiniApp(m.id).then(
            () => setData((d) => (d ? { miniApps: d.miniApps.filter((x) => x.id !== m.id) } : d)),
            (e) => toast(errorMessage(e)),
          )
        },
      },
    ])

  const row = (m: MiniAppSummary) => {
    const line = miniAppLine(m)
    return (
      <Pressable
        key={m.id}
        accessibilityRole="button"
        accessibilityLabel={line ? `${m.title}, ${line}` : m.title}
        onPress={() => go(() => openMiniApp(m.id))}
        onLongPress={() => setMenu(m)}
        style={({ pressed }) => [styles.row, compact && styles.rowCompact, pressed && { backgroundColor: p.chip }]}
      >
        <View style={[styles.icon, compact && styles.iconCompact, { backgroundColor: p.chip }]}>
          <Text style={{ fontSize: compact ? 15 : 18 }}>{m.icon}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.name, compact && { fontSize: 14 }, { color: p.text }]} numberOfLines={1}>{m.title || t('mini.title')}</Text>
          {line ? <Text style={[styles.line, { color: m.state === 'failed' ? p.danger : p.secondary }]} numberOfLines={1}>{line}</Text> : null}
        </View>
        {m.pending ? <ActivityIndicator size="small" color={p.secondary} /> : null}
      </Pressable>
    )
  }

  return (
    <View>
      {shown.map(row)}
      {all.length === 0 && data ? <Text style={[styles.empty, { color: p.secondary }]}>{t('mini.empty')}</Text> : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => go(() => router.push('/new-mini-app'))}
        style={({ pressed }) => [styles.row, compact && styles.rowCompact, pressed && { backgroundColor: p.chip }]}
      >
        <View style={[styles.icon, compact && styles.iconCompact, { borderWidth: 1, borderStyle: 'dashed', borderColor: p.border }]}>
          <Ionicons name="add" size={compact ? 16 : 20} color={p.primary} />
        </View>
        <Text style={[styles.name, compact && { fontSize: 14 }, { color: p.primary }]}>{t('mini.new')}</Text>
      </Pressable>
      {hidden.length > 0 ? (
        <Pressable accessibilityRole="button" onPress={() => setShowHidden((v) => !v)} style={[styles.row, compact && styles.rowCompact]}>
          <Ionicons name={showHidden ? 'chevron-down' : 'chevron-forward'} size={16} color={p.secondary} />
          <Text style={[styles.line, { color: p.secondary }]}>{tn('mini.hiddenN', hidden.length)}</Text>
        </Pressable>
      ) : null}
      {showHidden ? hidden.map(row) : null}
      <ActionSheet
        visible={!!menu}
        title={menu?.title}
        cancel
        onClose={() => setMenu(null)}
        options={menu ? [
          { label: t('mini.moveTop'), icon: 'arrow-up-outline', onPress: () => void patch(menu, { sort: Math.min(0, ...all.map((x) => x.sort)) - 1 }) },
          menu.hidden
            ? { label: t('mini.unhide'), icon: 'eye-outline', onPress: () => void patch(menu, { hidden: false }) }
            : { label: t('mini.hide'), icon: 'eye-off-outline', onPress: () => void patch(menu, { hidden: true }) },
          { label: t('mini.delete'), icon: 'trash-outline', danger: true, onPress: () => remove(menu) },
        ] : []}
      />
    </View>
  )
}

/** The phone's drawer, opened from the Chats header: the app's name, then your mini-apps. */
export function MiniAppDrawer({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.backdropRow}>
        <View style={[styles.panel, { width: Math.min(330, width * 0.86), backgroundColor: p.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
          <View style={styles.panelHead}>
            <Text style={[styles.brand, { color: p.text }]}>Tellsquad</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={24} color={p.secondary} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>
            <Text style={[styles.section, { color: p.secondary }]}>{t('mini.title').toUpperCase()}</Text>
            <MiniAppList onOpen={onClose} />
          </ScrollView>
        </View>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('common.close')} />
      </View>
    </Modal>
  )
}

/** The Chats header's button that opens the drawer (phones; the Mac app lists mini-apps in its rail). */
export function MiniAppDrawerButton() {
  const p = usePalette()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('mini.title')}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({ width: 40, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -8, opacity: pressed ? 0.55 : 1 })}
      >
        <Ionicons name="grid-outline" size={22} color={p.primary} />
      </Pressable>
      <MiniAppDrawer visible={open} onClose={() => setOpen(false)} />
    </>
  )
}

const styles = StyleSheet.create({
  backdropRow: { flex: 1, flexDirection: 'row' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  panel: { height: '100%', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12, elevation: 8 },
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 10 },
  brand: { fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },
  section: { fontSize: 12, fontWeight: '600', letterSpacing: 0.4, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 9, minHeight: 52 },
  rowCompact: { paddingHorizontal: 10, paddingVertical: 6, gap: 10, minHeight: 40, borderRadius: 10 },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  iconCompact: { width: 28, height: 28, borderRadius: 8 },
  name: { fontSize: 16, fontWeight: '600' },
  line: { fontSize: 13, marginTop: 1 },
  empty: { fontSize: 14, lineHeight: 19, paddingHorizontal: 16, paddingVertical: 8 },
})
