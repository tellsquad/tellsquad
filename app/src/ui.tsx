import React, { useEffect, useRef, useState } from 'react'
import { Animated, Easing, Image, Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native'
import { router } from 'expo-router'
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import { botRole } from './botRole'
import Ionicons from '@expo/vector-icons/Ionicons'
import { groupAvatar } from './groupAvatar'
import { autoIconLetter, autoIconTint } from '../shared/autoIcon'
import { isGroupTopic } from '../shared/groupTopic'
import { usePalette } from './theme'
import { formatDate, t } from './i18n'
import { formatClock } from './preferences'
import { calendarDaysBetween, wallClock } from './timeZone'

export function Avatar({ letter, color, size = 38 }: { letter: string; color: string; size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.42 }]} maxFontSizeMultiplier={1}>{letter}</Text>
    </View>
  )
}

function LogoImage({ uri, size }: { uri: string; size: number }) {
  return <Image accessible={false} source={{ uri }} resizeMode="contain" style={{ width: size, height: size, borderRadius: size * 0.3 }} />
}

/** An automatically matched icon this build can draw; anything else falls back. */
function drawableIcon(icon: string | null | undefined): string | null {
  const glyphs = (MaterialCommunityIcons as { glyphMap?: Record<string, number> }).glyphMap
  return icon && glyphs && Object.prototype.hasOwnProperty.call(glyphs, icon) ? icon : null
}

/**
 * Order: the owner's uploaded logo, then the server's automatic icon (`icon`: an id, or null
 * for "no clear purpose", which draws the name's first letter), then, from servers that send
 * no `icon`, this app's own role icon. `seed` (the chat key) picks the colour of an
 * automatic icon or letter, so bots with the same icon still differ.
 */
export function BotAvatar({ logo, icon, seed, name, framework, accent, size = 38 }: { logo?: string; icon?: string | null; seed?: string; name: string; framework?: string; accent?: string; size?: number }) {
  const role = botRole(name, framework)
  const auto = icon !== undefined
  const autoGlyph = drawableIcon(icon)
  const [autoInk, autoTile] = autoIconTint(seed ?? name)
  const color = auto ? autoInk : role.color
  const background = auto ? autoTile : role.background
  // External bots can have an owner-selected accent. Keep it recognizable in
  // both themes, with enough contrast even for very light chosen colours.
  const tint = framework === 'inbox_bot' && accent && /^#[0-9a-f]{6}$/i.test(accent)
    ? [1, 3, 5].map(start => parseInt(accent.slice(start, start + 2), 16))
    : null
  const ink = tint ? `rgb(${tint.map(channel => Math.round(channel * 0.45)).join(',')})` : color
  const tile = tint ? `rgb(${tint.map(channel => Math.round(223 + channel * 32 / 255)).join(',')})` : background
  return (
    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.avatar, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: tile }]}>
      {logo ? <LogoImage uri={logo} size={size} />
        : auto && !autoGlyph ? <AutoLetter name={name} color={ink} size={size} />
          : <MaterialCommunityIcons name={(autoGlyph ?? role.glyph) as React.ComponentProps<typeof MaterialCommunityIcons>['name']} size={Math.round(size * 0.62)} color={ink} />}
    </View>
  )
}

function AutoLetter({ name, color, size }: { name: string; color: string; size: number }) {
  return <Text style={[styles.autoLetter, { color, fontSize: Math.round(size * 0.44) }]} maxFontSizeMultiplier={1}>{autoIconLetter(name)}</Text>
}

/**
 * The working / done mark on an avatar in the Chats and Groups lists: a blue outline and a
 * turning badge while a bot answers, a green tick once the answer is in and not yet opened.
 * Top-right, clear of a group's member badge.
 */
export function StatusMark({ status, size = 38, tile = false, children }: { status: 'working' | 'done' | null; size?: number; tile?: boolean; children: React.ReactNode }) {
  const p = usePalette()
  const turn = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (status !== 'working') return
    turn.setValue(0)
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true }))
    loop.start()
    return () => loop.stop()
  }, [status, turn])
  const badge = Math.max(16, Math.round(size * 0.42))
  const spin = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityLabel={status === 'working' ? t('chats.working') : status === 'done' ? t('chats.answerReady') : undefined}
    >
      {children}
      {status === 'working' ? (
        <View pointerEvents="none" style={[styles.markOutline, { borderColor: p.primary, borderRadius: size * (tile ? 0.3 : 0.5) + 3 }]} />
      ) : null}
      {status ? (
        <View pointerEvents="none" style={[styles.markBadge, { width: badge, height: badge, borderRadius: badge / 2, top: -badge * 0.12, right: -badge * 0.12, backgroundColor: status === 'done' ? STATUS_DONE : p.bg, borderColor: p.bg }]}>
          {status === 'done' ? (
            <Ionicons name="checkmark" size={badge * 0.7} color="#ffffff" />
          ) : (
            <Animated.View style={{ width: badge * 0.62, height: badge * 0.62, borderRadius: badge, borderWidth: 2, borderColor: p.primary, borderTopColor: 'transparent', transform: [{ rotate: spin }] }} />
          )}
        </View>
      ) : null}
    </View>
  )
}

/** Green for "answer ready": a shade that reads on both the light and the dark list. */
const STATUS_DONE = '#16a34a'

/** Group topic tile with a badge showing the number of bots. */
/** `seed` is the group id; colours match the web chat, which seeds with "group:<id>". */
export function GroupAvatar({ logo, topicIcon, icon, seed, name, count, size = 38 }: { logo?: string; topicIcon?: string | null; icon?: string | null; seed?: string; name: string; count: number; size?: number }) {
  const p = usePalette()
  const topic = groupAvatar(name, topicIcon)
  // A topic the owner saved wins over the automatic icon; with none saved, the server's
  // icon (or its letter, for a name with no clear purpose) replaces the keyword topic.
  const auto = icon !== undefined && !isGroupTopic(topicIcon)
  const autoGlyph = drawableIcon(icon)
  const [autoInk, autoTile] = autoIconTint(seed ? `group:${seed}` : name)
  const glyph = auto ? autoGlyph : topic.glyph
  const color = auto ? autoInk : topic.color
  const background = auto ? autoTile : topic.background
  const badge = Math.max(13, Math.round(size * 0.3))
  return (
    <View
      style={{ width: size, height: size }}
      accessible
      accessibilityLabel={`${name}, ${count} ${count === 1 ? 'bot' : 'bots'}`}
    >
      <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={[styles.avatar, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: background }]}>
        {logo ? <LogoImage uri={logo} size={size} /> : glyph ? <MaterialCommunityIcons name={glyph as React.ComponentProps<typeof MaterialCommunityIcons>['name']} size={Math.round(size * 0.6)} color={color}
          style={count > 0 && { marginRight: size * 0.07, marginBottom: size * 0.08 }} /> : <AutoLetter name={name} color={color} size={size} />}
      </View>
      {count > 0 ? (
        // Tucked tightly onto the bottom-right corner so it never crowds row text or dividers.
        <View style={[styles.groupBadgeRing, { backgroundColor: p.bg, right: -4, bottom: -3 }]}>
          <View style={[styles.groupBadge, { backgroundColor: p.chip, height: badge, paddingHorizontal: Math.max(4, badge * 0.28) }]}>
            <Ionicons name="people" size={badge * 0.66} color={p.text} />
            <Text style={{ color: p.text, fontSize: badge * 0.66, fontWeight: '700', marginLeft: 2 }}>{count > 99 ? '99+' : count}</Text>
          </View>
        </View>
      ) : null}
    </View>
  )
}

export function ListSearch({ value, placeholder, onChangeText }: {
  value: string
  placeholder: string
  onChangeText: (value: string) => void
}) {
  const p = usePalette()
  const input = useRef<React.ElementRef<typeof TextInput>>(null)
  return (
    <View style={[styles.search, { backgroundColor: p.input }]}>
      <Ionicons name="search" size={16} color={p.secondary} />
      <TextInput
        ref={input}
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={p.secondary}
        value={value}
        onChangeText={onChangeText}
        autoCorrect={false}
        returnKeyType="search"
        style={[styles.searchInput, { color: p.text }]}
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('sessions.clearSearch')}
          style={styles.clear}
          onPress={() => {
            onChangeText('')
            input.current?.focus()
          }}
        >
          <Ionicons name="close-circle" size={18} color={p.secondary} />
        </Pressable>
      ) : null}
    </View>
  )
}

export function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const p = usePalette()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      aria-pressed={Platform.OS === 'web' ? active : undefined}
      accessibilityState={Platform.OS === 'web' ? undefined : { selected: active }}
      style={[styles.chip, { backgroundColor: active ? p.chipActive : p.chip }]}
    >
      <Text style={{ color: active ? p.onChipActive : p.text, fontSize: 14, fontWeight: active ? '700' : '500' }}>{label}</Text>
    </Pressable>
  )
}

/** The way to Settings, from the title of a tab. */
export function SettingsButton() {
  const p = usePalette()
  return (
    <Pressable onPress={() => router.push('/settings')} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }} accessibilityRole="button" accessibilityLabel={t('common.settings')}>
      <Ionicons name="settings-outline" size={24} color={p.text} />
    </Pressable>
  )
}

export function LargeTitle({ title, subtitle, left, right }: { title: string; subtitle?: string; left?: React.ReactNode; right?: React.ReactNode }) {
  const p = usePalette()
  const heading = <Text accessibilityRole="header" aria-level={1} style={[styles.largeTitle, { color: p.text }]}>{title}</Text>
  return (
    <View>
      <View style={styles.titleRow}>
        {left ? <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1 }}>{left}{heading}</View> : heading}
        {right}
      </View>
      {subtitle ? <Text style={{ paddingHorizontal: 16, paddingBottom: 10, color: p.secondary, fontSize: 14, lineHeight: 19 }}>{subtitle}</Text> : null}
    </View>
  )
}

/** An unread count; grey for a muted chat, as Telegram shows it. */
export function Badge({ count, muted }: { count: number; muted?: boolean }) {
  const p = usePalette()
  if (count <= 0) return null
  return (
    <View style={[styles.badge, { backgroundColor: muted ? p.mutedBadge : p.primary }]}>
      <Text style={[styles.badgeText, { color: muted ? '#ffffff' : p.onPrimary }]}>{count > 99 ? '99+' : count}</Text>
    </View>
  )
}

export function Banner({ text, tone = 'error' }: { text: string; tone?: 'error' | 'info' }) {
  const p = usePalette()
  return (
    <View
      style={[
        styles.banner,
        tone === 'error' ? { backgroundColor: p.urgentBg, borderColor: p.urgentBorder } : { backgroundColor: p.chip, borderColor: p.border },
      ]}
    >
      <Text style={{ color: tone === 'error' ? p.danger : p.secondary, fontSize: 14 }}>{text}</Text>
    </View>
  )
}

/** An empty screen that explains itself: an icon, what will appear here, and how it gets here. */
export function EmptyState({ icon, title, text, children }: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; text: string; children?: React.ReactNode }) {
  const p = usePalette()
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 36, paddingTop: 64 }}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: p.chip, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={34} color={p.secondary} />
      </View>
      <Text style={{ color: p.text, fontSize: 18, fontWeight: '700', marginTop: 14, textAlign: 'center' }}>{title}</Text>
      <Text style={{ color: p.secondary, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 6 }}>{text}</Text>
      {children}
    </View>
  )
}

/** A bot's state as a coloured dot: green when on, amber asleep or starting, red in trouble, grey off. */
export function StatusDot({ status }: { status: string | null | undefined }) {
  const p = usePalette()
  // Trouble is red, not the amber of a bot that is merely asleep or starting.
  const color = status === 'running' ? '#16a34a' : status === 'error' ? p.danger : status === 'sleeping' || status === 'starting' || status === 'creating' ? '#d97706' : p.secondary
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color, marginRight: 6 }} />
}

export function Empty({ text }: { text: string }) {
  const p = usePalette()
  return <Text style={{ color: p.secondary, textAlign: 'center', marginTop: 48, paddingHorizontal: 24 }}>{text}</Text>
}

export function SmallButton({
  label,
  onPress,
  primary,
  danger,
  disabled,
  style,
  icon,
}: {
  label: string
  onPress: () => void
  primary?: boolean
  danger?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  /** Drawn before the label, in the label's colour. */
  icon?: React.ComponentProps<typeof Ionicons>['name']
}) {
  const p = usePalette()
  const color = disabled ? p.secondary : primary ? p.onPrimary : danger ? p.danger : p.primary
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.smallButton,
        icon ? styles.smallButtonIcon : null,
        // One button language: filled for the main action, outlined for the others, red-edged for danger.
        // Disabled is plainly grey: a faded blue read as pale text on pale blue.
        disabled
          ? { backgroundColor: p.chip, borderColor: p.buttonBorder }
          : primary
            ? { backgroundColor: p.primary, borderColor: p.primary }
            : { backgroundColor: pressed ? p.chip : p.card, borderColor: danger ? p.urgentBorder : p.buttonBorder },
        { opacity: pressed && primary && !disabled ? 0.85 : 1 },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={16} color={color} style={{ marginRight: 4 }} /> : null}
      <Text style={{ color, fontWeight: '600', fontSize: 14 }}>{label}</Text>
    </Pressable>
  )
}

/** Three pulsing dots. */
export function TypingDots() {
  const p = usePalette()
  const v = useRef(new Animated.Value(0)).current
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(v, { toValue: 3, duration: 1200, useNativeDriver: true }))
    loop.start()
    return () => loop.stop()
  }, [v])
  return (
    <View style={{ flexDirection: 'row', gap: 4, paddingVertical: 4 }}>
      {[0, 1, 2].map((i) => (
        <Animated.View
          key={i}
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: p.secondary,
            opacity: v.interpolate({ inputRange: [0, i, i + 0.5, i + 1, 3], outputRange: [0.3, 0.3, 1, 0.3, 0.3], extrapolate: 'clamp' }),
          }}
        />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, borderRadius: 13, paddingLeft: 12, minHeight: 44 },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 8, fontSize: 16, paddingVertical: 0 },
  clear: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  markOutline: { position: 'absolute', top: -3, left: -3, right: -3, bottom: -3, borderWidth: 2 },
  markBadge: { position: 'absolute', borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#ffffff', fontWeight: '700' },
  autoLetter: { fontWeight: '700' },
  groupBadgeRing: { position: 'absolute', borderRadius: 999, padding: 2 },
  groupBadge: { flexDirection: 'row', alignItems: 'center', borderRadius: 999 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, minHeight: 44, justifyContent: 'center', borderRadius: 14, marginRight: 8 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  largeTitle: { fontSize: 30, fontWeight: '700', letterSpacing: -0.7, flexShrink: 1 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 13, fontWeight: '600' },
  banner: { marginHorizontal: 16, marginVertical: 8, padding: 12, borderRadius: 10, borderWidth: 1 },
  smallButton: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 9, marginRight: 8, marginTop: 8, borderWidth: 1 },
  smallButtonIcon: { flexDirection: 'row', alignItems: 'center', paddingLeft: 10 },
})

/** Filter chip with a visible edge when unselected (the plain chip grey blends into the page in light mode). */
export function FilterChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const p = usePalette()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      aria-pressed={Platform.OS === 'web' ? active : undefined}
      accessibilityState={Platform.OS === 'web' ? undefined : { selected: active }}
      style={[
        filterStyles.chip,
        active
          ? { backgroundColor: p.chipActive, borderColor: p.chipActive }
          : { backgroundColor: p.card, borderColor: p.border },
      ]}
    >
      <Text style={{ color: active ? p.onChipActive : p.text, fontSize: 13.5, fontWeight: active ? '700' : '500' }} numberOfLines={1}>{label}</Text>
    </Pressable>
  )
}

function flattenChips(nodes: React.ReactNode): React.ReactElement<{ label?: string }>[] {
  const out: React.ReactElement<{ label?: string }>[] = []
  React.Children.forEach(nodes, (child) => {
    if (!React.isValidElement(child)) return
    if (child.type === React.Fragment) {
      out.push(...flattenChips((child.props as { children?: React.ReactNode }).children))
    } else {
      out.push(child as React.ReactElement<{ label?: string }>)
    }
  })
  return out
}

function estimateChipWidth(el: React.ReactElement<{ label?: string }>): number {
  const label = typeof el.props?.label === 'string' ? el.props.label : ''
  // Proportional sans-serif width estimate (paddingHorizontal 24 + border 2 + marginRight 6 + ~6.8px/char); refined by exact onLayout.
  return Math.ceil(label.length * 6.8 + 31)
}

/**
 * Whole-chip filter strip: renders only complete chips that fit cleanly in the available width
 * and places standalone < / > page buttons beside them (never overlapping or mid-word clipping).
 */
export function FilterChipBar({ children, compactTop }: { children: React.ReactNode; compactTop?: boolean }) {
  const p = usePalette()
  const [barW, setBarW] = useState(0)
  const [pageStart, setPageStart] = useState(0)
  const [measured, setMeasured] = useState<Record<string, number>>({})
  const items = flattenChips(children)
  const safeStart = pageStart >= items.length ? 0 : pageStart

  const widthOf = (el: React.ReactElement<{ label?: string }>, i: number) => {
    const k = String(el.key ?? el.props?.label ?? i)
    return measured[k] ?? estimateChipWidth(el)
  }

  const innerW = Math.max(0, barW - 32)
  const allW = items.reduce((sum, el, i) => sum + widthOf(el, i), 0)
  const overflows = innerW > 0 && allW > innerW

  let endIdx = items.length
  if (overflows) {
    const leftReserve = safeStart > 0 ? 34 : 0
    const rightReserve = 34
    let used = 0
    endIdx = safeStart
    for (let i = safeStart; i < items.length; i++) {
      const w = widthOf(items[i], i)
      const remainingAfter = i < items.length - 1
      const budget = innerW - leftReserve - (remainingAfter ? rightReserve : 0)
      if (i > safeStart && used + w > budget) break
      used += w
      endIdx = i + 1
    }
  }

  const visible = overflows ? items.slice(safeStart, endIdx) : items
  const canPrev = overflows && safeStart > 0
  const canNext = overflows && endIdx < items.length

  const goPrev = () => {
    if (safeStart <= 0) return
    const budget = Math.max(80, innerW - 72)
    let used = 0
    let prev = safeStart - 1
    while (prev > 0) {
      const w = widthOf(items[prev], prev)
      if (used + w > budget && prev < safeStart - 1) break
      used += w
      prev--
    }
    setPageStart(Math.max(0, prev))
  }

  return (
    <View
      style={[filterStyles.barWrap, compactTop && { paddingTop: 2 }]}
      onLayout={(e) => {
        const w = Math.floor(e.nativeEvent.layout.width)
        if (Math.abs(w - barW) > 1) setBarW(w)
      }}
    >
      <View style={filterStyles.barRow}>
        {canPrev ? (
          <Pressable
            onPress={goPrev}
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
            style={({ pressed }) => [filterStyles.scrollBtn, { backgroundColor: pressed ? p.chip : p.card, borderColor: p.border, marginRight: 8 }]}
          >
            <Ionicons name="chevron-back" size={16} color={p.text} />
          </Pressable>
        ) : null}
        <View style={filterStyles.chipRow}>
          {visible.map((el, idx) => {
            const absIdx = (overflows ? safeStart : 0) + idx
            const k = String(el.key ?? el.props?.label ?? absIdx)
            return (
              <View
                key={k}
                onLayout={(e) => {
                  const w = Math.ceil(e.nativeEvent.layout.width)
                  if (w > 0 && Math.abs((measured[k] ?? 0) - w) > 1) {
                    setMeasured((cur) => ({ ...cur, [k]: w }))
                  }
                }}
              >
                {el}
              </View>
            )
          })}
        </View>
        {canNext ? (
          <Pressable
            onPress={() => setPageStart(endIdx)}
            accessibilityRole="button"
            accessibilityLabel={t('ui.moreFilters')}
            style={({ pressed }) => [filterStyles.scrollBtn, { backgroundColor: pressed ? p.chip : p.card, borderColor: p.border, marginLeft: 4 }]}
          >
            <Ionicons name="chevron-forward" size={16} color={p.text} />
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

const filterStyles = StyleSheet.create({
  chip: { paddingHorizontal: 12, paddingVertical: 7, minHeight: 36, justifyContent: 'center', borderRadius: 12, marginRight: 6, borderWidth: StyleSheet.hairlineWidth },
  barWrap: { justifyContent: 'center', paddingVertical: 7, paddingHorizontal: 16 },
  barRow: { flexDirection: 'row', alignItems: 'center' },
  chipRow: { flex: 1, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  scrollBtn: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 1px 2px rgba(0,0,0,0.08)' },
})

/** "Muted until 06:50" (local time); adds the day when it is not today. Empty string when not a valid future time. */
export function mutedUntilLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const w = wallClock(d)
  const day = calendarDaysBetween(d, now) === 0 ? '' : `${formatDate(d, { day: 'numeric', month: 'short' })} `
  return t('ui.mutedUntil', { when: `${day}${formatClock(w.hours, w.minutes)}` })
}

/** Keeps only digits (max 4) and inserts the colon after the hour: 2230 -> 22:30. */
export function formatTimeInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4)
  return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits
}
