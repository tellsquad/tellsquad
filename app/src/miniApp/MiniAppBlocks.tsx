import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Haptics from 'expo-haptics'
import { statValue, type MiniAppAction, type MiniAppBlock, type MiniAppButton, type MiniAppSpec, type StatItem, type Tone } from '../../shared/miniApp'
import { usePalette, type Palette } from '../theme'
import { TextPrompt } from '../TextPrompt'
import { Alert } from '../notice'
import { t, tn } from '../i18n'

/** Redraw once a minute, so "time since" stats stay true while the screen is open. */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(id)
  }, [])
  return now
}

function toneColors(p: Palette, tone: Tone | undefined): { bg: string; fg: string } | null {
  if (tone === 'good') return { bg: p.statusOkBg, fg: p.statusOkText }
  if (tone === 'warn') return { bg: p.statusWarnBg, fg: p.statusWarnText }
  if (tone === 'bad') return { bg: p.statusErrBg, fg: p.statusErrText }
  return null
}

function Title({ text }: { text?: string }) {
  const p = usePalette()
  if (!text) return null
  return <Text style={[styles.title, { color: p.secondary }]} accessibilityRole="header">{text.toUpperCase()}</Text>
}

function Stats({ items, spec, now }: { items: StatItem[]; spec: MiniAppSpec; now: Date }) {
  const p = usePalette()
  return (
    <View style={styles.statRow}>
      {items.map((s, i) => {
        const tone = toneColors(p, s.tone)
        const value = statValue(s, spec, now) ?? '–'
        return (
          <View key={i} style={[styles.stat, { backgroundColor: tone?.bg ?? p.card, borderColor: p.border }]} accessible accessibilityLabel={`${s.label}: ${value}${s.sub ? `, ${s.sub}` : ''}`}>
            <Text style={[styles.statValue, { color: tone?.fg ?? p.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{value}</Text>
            <Text style={[styles.statLabel, { color: tone?.fg ?? p.secondary }]} numberOfLines={1}>{s.label}</Text>
            {s.sub ? <Text style={[styles.statSub, { color: p.secondary }]} numberOfLines={1}>{s.sub}</Text> : null}
          </View>
        )
      })}
    </View>
  )
}

function Buttons({ block, act }: { block: Extract<MiniAppBlock, { type: 'buttons' }>; act?: (a: MiniAppAction) => Promise<boolean> }) {
  const p = usePalette()
  const [asking, setAsking] = useState<MiniAppButton | null>(null)
  const tap = (b: MiniAppButton, value?: string) => {
    if (!act) return
    void Haptics.selectionAsync().catch(() => undefined)
    return act({ type: 'tap', block: block.id, button: b.id, ...(value !== undefined ? { value } : {}) })
  }
  return (
    <View style={styles.buttonRow}>
      {block.buttons.map((b) => (
        <Pressable
          key={b.id}
          accessibilityRole="button"
          accessibilityLabel={b.label}
          disabled={!act}
          onPress={() => (b.input ? setAsking(b) : void tap(b))}
          style={({ pressed }) => [styles.button, { backgroundColor: pressed ? p.chipActive : p.card, borderColor: p.border, opacity: act ? 1 : 0.6 }]}
        >
          {b.emoji ? <Text style={styles.buttonEmoji}>{b.emoji}</Text> : null}
          <Text style={[styles.buttonLabel, { color: p.text }]} numberOfLines={1}>{b.label}</Text>
        </Pressable>
      ))}
      {asking ? (
        <TextPrompt
          visible
          title={asking.input?.label ?? asking.label}
          hint={asking.input?.unit ? `${asking.label} · ${asking.input.unit}` : asking.label}
          initial=""
          maxLength={24}
          saveLabel={t('mini.log')}
          onSaveAsync={async (v) => {
            const ok = v.trim() ? await tap(asking, v.trim()) : false
            if (ok) setAsking(null)
          }}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </View>
  )
}

function Checklist({ block, act }: { block: Extract<MiniAppBlock, { type: 'checklist' }>; act?: (a: MiniAppAction) => Promise<boolean> }) {
  const p = usePalette()
  return (
    <View style={[styles.box, { backgroundColor: p.card, borderColor: p.border }]}>
      {block.items.map((item, i) => (
        <Pressable
          key={item.id}
          accessibilityRole="checkbox"
          aria-checked={item.done}
          accessibilityLabel={item.text}
          disabled={!act}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined)
            void act?.({ type: 'check', block: block.id, item: item.id, done: !item.done })
          }}
          style={({ pressed }) => [styles.checkRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }, pressed && { backgroundColor: p.chip }]}
        >
          <Ionicons name={item.done ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={item.done ? p.primary : p.secondary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.rowText, { color: item.done ? p.secondary : p.text, textDecorationLine: item.done ? 'line-through' : 'none' }]}>{item.text}</Text>
            {item.sub ? <Text style={[styles.rowSub, { color: p.secondary }]}>{item.sub}</Text> : null}
          </View>
        </Pressable>
      ))}
      {block.items.length === 0 ? <Text style={[styles.empty, { color: p.secondary }]}>{t('mini.nothingYet')}</Text> : null}
    </View>
  )
}

function entryTime(iso: string, now: Date): string {
  const d = new Date(iso)
  const sameDay = d.toDateString() === now.toDateString()
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return sameDay ? hm : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${hm}`
}

function Log({ block, now, act }: { block: Extract<MiniAppBlock, { type: 'log' }>; now: Date; act?: (a: MiniAppAction) => Promise<boolean> }) {
  const p = usePalette()
  const [all, setAll] = useState(false)
  const show = block.show ?? 10
  const rows = all ? block.entries : block.entries.slice(0, show)
  const remove = (id: string, text: string) =>
    Alert.alert(t('mini.removeEntry'), text, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('mini.remove'), style: 'destructive', onPress: () => void act?.({ type: 'unlog', block: block.id, entry: id }) },
    ])
  return (
    <View style={[styles.box, { backgroundColor: p.card, borderColor: p.border }]}>
      {rows.map((e, i) => (
        <Pressable
          key={e.id}
          // A line still on its way to the server (a `~` id, which no saved line can have) is removable once saved.
          onLongPress={act && !e.id.startsWith('~') ? () => remove(e.id, e.text) : undefined}
          accessibilityHint={act && !e.id.startsWith('~') ? t('mini.removeHint') : undefined}
          style={[styles.logRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }]}
        >
          <Text style={styles.logEmoji}>{e.emoji ?? '•'}</Text>
          <Text style={[styles.rowText, { color: p.text, flex: 1 }]} numberOfLines={2}>{e.text}</Text>
          <Text style={[styles.rowSub, { color: p.secondary }]}>{entryTime(e.at, now)}</Text>
        </Pressable>
      ))}
      {block.entries.length === 0 ? <Text style={[styles.empty, { color: p.secondary }]}>{t('mini.nothingYet')}</Text> : null}
      {!all && block.entries.length > show ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(true)} style={[styles.more, { borderTopColor: p.border }]}>
          <Text style={{ color: p.primary, fontSize: 14, fontWeight: '600' }}>{tn('mini.showAll', block.entries.length)}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

function Table({ block }: { block: Extract<MiniAppBlock, { type: 'table' }> }) {
  const p = usePalette()
  const hi = new Set(block.highlight ?? [])
  return (
    <View style={[styles.box, { backgroundColor: p.card, borderColor: p.border }]}>
      <View style={[styles.tr, { backgroundColor: p.tableHead }]}>
        {block.columns.map((c, i) => <Text key={i} style={[styles.td, styles.th, { color: p.secondary }]} numberOfLines={1}>{c}</Text>)}
      </View>
      {block.rows.map((r, i) => (
        <View key={i} style={[styles.tr, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }, hi.has(i) && { backgroundColor: p.statusWarnBg }]}>
          {r.map((c, j) => <Text key={j} style={[styles.td, { color: hi.has(i) ? p.statusWarnText : p.text, fontWeight: j === 0 ? '600' : '400' }]} numberOfLines={2}>{c}</Text>)}
        </View>
      ))}
    </View>
  )
}

const CHART_HEIGHT = 110

function Chart({ block }: { block: Extract<MiniAppBlock, { type: 'chart' }> }) {
  const p = usePalette()
  const max = Math.max(...block.bars.map((b) => b.value), 0)
  return (
    <View style={[styles.box, styles.chart, { backgroundColor: p.card, borderColor: p.border }]} accessible accessibilityLabel={block.bars.map((b) => `${b.label} ${b.value}`).join(', ')}>
      <View style={[styles.bars, { height: CHART_HEIGHT + 18 }]}>
        {block.bars.map((b, i) => (
          <View key={i} style={styles.barCol}>
            <Text style={[styles.barValue, { color: p.secondary }]} numberOfLines={1}>{b.value}</Text>
            {/* Pixel heights: a percentage height inside a flex column does not resolve on every platform. */}
            <View style={[styles.bar, { height: max > 0 ? Math.max(2, Math.round((Math.max(0, b.value) / max) * CHART_HEIGHT)) : 2, backgroundColor: p.primary }]} />
          </View>
        ))}
      </View>
      <View style={styles.barLabels}>
        {block.bars.map((b, i) => <Text key={i} style={[styles.barLabel, { color: p.secondary }]} numberOfLines={1}>{b.label}</Text>)}
      </View>
      {block.unit ? <Text style={[styles.rowSub, { color: p.secondary, marginTop: 4 }]}>{block.unit}</Text> : null}
    </View>
  )
}

/**
 * A mini-app's blocks, drawn natively top to bottom. `act` sends a tap and resolves true when
 * it was saved; without it the blocks are shown read-only (a preview in the chat).
 */
export function MiniAppBlocks({ spec, now, act, limit }: { spec: MiniAppSpec; now: Date; act?: (a: MiniAppAction) => Promise<boolean>; limit?: number }) {
  const p = usePalette()
  const blocks = limit ? spec.blocks.slice(0, limit) : spec.blocks
  return (
    <View style={{ gap: 14 }}>
      {blocks.map((b) => (
        <View key={b.id}>
          {'title' in b ? <Title text={b.title} /> : null}
          {b.type === 'stats' ? <Stats items={b.items} spec={spec} now={now} />
            : b.type === 'buttons' ? <Buttons block={b} act={act} />
            : b.type === 'checklist' ? <Checklist block={b} act={act} />
            : b.type === 'log' ? <Log block={b} now={now} act={act} />
            : b.type === 'table' ? <Table block={b} />
            : b.type === 'chart' ? <Chart block={b} />
            : <Text style={[styles.text, { color: p.text }]} selectable>{b.text}</Text>}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  title: { fontSize: 12, fontWeight: '600', letterSpacing: 0.4, marginBottom: 6, marginLeft: 4 },
  statRow: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, minWidth: 0, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 10, paddingHorizontal: 10 },
  statValue: { fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },
  statLabel: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  statSub: { fontSize: 11, marginTop: 1 },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { flexGrow: 1, flexBasis: '30%', minHeight: 64, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 6 },
  buttonEmoji: { fontSize: 22 },
  buttonLabel: { fontSize: 13, fontWeight: '600', marginTop: 2 },
  box: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, paddingHorizontal: 12 },
  rowText: { fontSize: 15, lineHeight: 20 },
  rowSub: { fontSize: 12, marginTop: 1 },
  empty: { fontSize: 14, padding: 12 },
  logRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12 },
  logEmoji: { fontSize: 16, width: 22, textAlign: 'center' },
  more: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 10, alignItems: 'center' },
  tr: { flexDirection: 'row' },
  td: { flex: 1, minWidth: 0, fontSize: 13, paddingVertical: 8, paddingHorizontal: 8 },
  th: { fontSize: 12, fontWeight: '600' },
  chart: { padding: 12 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  barCol: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'flex-end' },
  barValue: { fontSize: 10, marginBottom: 2 },
  bar: { width: '70%', maxWidth: 28, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  barLabels: { flexDirection: 'row', gap: 4, marginTop: 4 },
  barLabel: { flex: 1, minWidth: 0, fontSize: 10, textAlign: 'center' },
  text: { fontSize: 15, lineHeight: 21 },
})
