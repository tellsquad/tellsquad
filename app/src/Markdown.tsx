import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { type Block, type Inline, inlineText, labelParts, parseMarkdown } from './markdownParse'
import { bubbleRoom, fitWidths, naturalWidths } from './tableLayout'
import { splitMentions } from './mentions'
import { MESSAGE_FONT_CAP, useEffectiveScheme, usePalette, useTextColor, type Palette } from './theme'
import { t } from './i18n'
import { MINI_APP_FENCE } from '../shared/miniApp'
import { MiniAppChatCard } from './miniApp/MiniAppCard'

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' })

/** A group member a message can @mention: drawn by name, in its colour. */
export interface MentionMember {
  name: string
  color: string
}

/** Text with any @mention of a group member drawn as that member, in its colour (or high-contrast pill inside outgoing bubbles). */
export function MentionText({ s, mentions, mine }: { s: string; mentions?: readonly MentionMember[]; mine?: boolean }) {
  const tc = useTextColor()
  const dark = useEffectiveScheme() === 'dark'
  if (!mentions?.length) return <>{s}</>
  return (
    <>
      {splitMentions(s, mentions).map((part, i) =>
        'mention' in part ? (
          <Text
            key={i}
            style={
              mine
                ? {
                    color: dark ? '#e0f2fe' : '#1d4ed8',
                    fontWeight: '700',
                    backgroundColor: dark ? 'rgba(255,255,255,0.16)' : 'rgba(37,99,235,0.13)',
                  }
                : { color: tc(part.mention.color), fontWeight: '600', backgroundColor: `${part.mention.color}1f` }
            }
          >
            @{part.mention.name}
          </Text>
        ) : (
          part.text
        ),
      )}
    </>
  )
}

function Inlines({ nodes, color, link, mentions, dim }: { nodes: Inline[]; color: string; link: string; mentions?: readonly MentionMember[]; dim?: string }) {
  return (
    <>
      {nodes.map((n, k) => {
        switch (n.t) {
          case 'text':
            if (dim) {
              // A line starts at the paragraph's start, or after a node that ended one.
              const prev = nodes[k - 1]
              const atLineStart = k === 0 || (prev?.t === 'text' && prev.s.endsWith('\n'))
              return labelParts(n.s, atLineStart).map((part, j) =>
                part.label ? (
                  <Text key={`${k}:${j}`} style={{ color: dim }}>
                    {part.s}
                  </Text>
                ) : mentions?.length ? (
                  <MentionText key={`${k}:${j}`} s={part.s} mentions={mentions} />
                ) : (
                  part.s
                ),
              )
            }
            return mentions?.length ? <MentionText key={k} s={n.s} mentions={mentions} /> : n.s
          case 'b':
            return (
              <Text key={k} style={{ fontWeight: '700' }}>
                <Inlines nodes={n.c} color={color} link={link} mentions={mentions} />
              </Text>
            )
          case 'i':
            return (
              <Text key={k} style={{ fontStyle: 'italic' }}>
                <Inlines nodes={n.c} color={color} link={link} mentions={mentions} />
              </Text>
            )
          case 's':
            return (
              <Text key={k} style={{ textDecorationLine: 'line-through' }}>
                <Inlines nodes={n.c} color={color} link={link} mentions={mentions} />
              </Text>
            )
          case 'code':
            return (
              <Text key={k} style={[styles.inlineCode, { fontFamily: MONO }]}>
                {n.s}
              </Text>
            )
          case 'link':
            return (
              <Text
                key={k}
                accessibilityRole="link"
                {...(Platform.OS === 'web'
                  ? { href: n.url, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } }
                  : { onPress: () => void WebBrowser.openBrowserAsync(n.url) })}
                style={{ color: link, textDecorationLine: 'underline' }}
              >
                <Inlines nodes={n.c} color={color} link={link} mentions={mentions} />
              </Text>
            )
        }
      })}
    </>
  )
}

/**
 * Renders a bot reply's markdown inside a chat bubble.
 * `bg`: the bubble's colour, for the fade over a table that scrolls (an urgent alert's differs).
 * `trailing`: drawn at the end of the last line (the room the bubble's time sits in).
 * `labels`: an alert's "Label:" at each line start drawn dim.
 */
export function Markdown({ text, parsed, reading = false, mentions, bg, trailing, labels }: { text: string; parsed?: Block[]; reading?: boolean; mentions?: readonly MentionMember[]; bg?: string; trailing?: ReactNode; labels?: boolean }) {
  const p = usePalette()
  const blocks = useMemo(() => parsed ?? parseMarkdown(text), [text, parsed])
  const base = { color: p.text, fontSize: reading ? 16 : 15, lineHeight: reading ? 26 : 21 }
  const lastBlock = blocks.length - 1
  const para = (c: Inline[], extra?: object, end?: boolean, heading = false) => (
    <Text accessibilityRole={heading ? 'header' : undefined} style={[base, extra]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
      <Inlines nodes={c} color={p.text} link={p.primary} mentions={mentions} dim={labels ? p.secondary : undefined} />
      {end ? trailing : null}
    </Text>
  )
  const render = (b: Block, k: number) => {
    const end = k === lastBlock
    const previous = blocks[k - 1]
    const spacing = !reading ? 10
      : previous?.t === 'h' ? 6
      : b.t === 'h' || b.t === 'hr' ? 18
      : 10
    const gap = k > 0 ? { marginTop: spacing } : null
    switch (b.t) {
      case 'p':
        return <View key={k} style={gap}>{para(b.c, undefined, end)}</View>
      case 'h':
        return (
          <View key={k} style={gap}>
            {para(b.c, reading ? styles.readingHeading : { fontWeight: '700', fontSize: b.level <= 2 ? 19 : 16, lineHeight: b.level <= 2 ? 26 : 23 }, end, true)}
          </View>
        )
      case 'ul':
      case 'ol':
        return (
          <View key={k} style={gap}>
            {b.items.map((item, j) => (
              <View key={j} style={[styles.item, reading && { marginTop: j ? 6 : 0 }]}>
                <Text style={[base, styles.marker, { color: p.secondary }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>{b.t === 'ul' ? '•' : b.circled ? String.fromCharCode(0x2460 + j) : `${b.start + j}.`}</Text>
                {/* flexShrink, not flex: 1. A flex: 1 item reports no width of its own, so a
                    bubble holding only short headings and a list shrank to the headings. */}
                <View style={{ flexShrink: 1 }}>{para(item, undefined, end && j === b.items.length - 1)}</View>
              </View>
            ))}
          </View>
        )
      case 'timeline':
        return <EventTimeline key={k} rows={b.rows} mentions={mentions} style={gap} />
      case 'quote':
        return (
          <View key={k} style={[gap, styles.quote, { borderLeftColor: p.primary, backgroundColor: p.tableHead }]}>
            {para(b.c, { color: p.secondary })}
          </View>
        )
      case 'code':
        // A bot's mini-app: a card that opens it, never the JSON (src/miniApp).
        if (b.lang === MINI_APP_FENCE) return <View key={k} style={gap}><MiniAppChatCard code={b.s} /></View>
        return <CodeBlock key={k} lang={b.lang} code={b.s} style={gap} />
      case 'hr':
        return <View key={k} style={[styles.hr, reading && gap, reading && { marginBottom: 0 }, { backgroundColor: p.border }]} />
      case 'table':
        return <Table key={k} reading={reading} rows={[b.header, ...b.rows]} style={gap} base={base} bg={bg ?? p.botBubble} mentions={mentions} />
    }
  }
  return <View>{blocks.map(render)}</View>
}

function EventTimeline({ rows, mentions, style }: {
  rows: Extract<Block, { t: 'timeline' }>['rows']; mentions?: readonly MentionMember[]; style: object | null
}) {
  const p = usePalette()
  const [expanded, setExpanded] = useState(false)
  const fold = rows.length >= 8
  const event = (row: typeof rows[number], index: number) => (
    <View key={index} style={styles.eventRow}>
      <Text numberOfLines={1} style={[styles.eventTime, { color: p.secondary }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>{row.time}</Text>
      <Text style={[styles.eventBody, { color: p.text }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
        <Inlines nodes={row.c} color={p.text} link={p.primary} mentions={mentions} />
      </Text>
    </View>
  )
  return (
    <View style={[style, styles.events, { borderTopColor: p.border }]}>
      {(fold && !expanded ? rows.slice(0, 2) : rows).map(event)}
      {fold && (
        <Pressable accessibilityRole="button" aria-expanded={expanded} onPress={() => setExpanded(value => !value)}
          style={styles.eventToggle}>
          <Text style={{ color: p.primary, fontSize: 13, fontWeight: '600' }}>
            {expanded ? t('timeline.collapse') : t('timeline.expand', { count: rows.length - 4 })}
          </Text>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={p.primary} />
        </Pressable>
      )}
      {fold && !expanded && rows.slice(-2).map((row, i) => event(row, rows.length - 2 + i))}
    </View>
  )
}

/**
 * A fenced code block: a header with the language and Copy (which says when it worked), the
 * code scrolling sideways under it, and a fade at the right edge while more of it is hidden.
 */
function CodeBlock({ lang, code, style }: { lang: string; code: string; style: object | null }) {
  const p = usePalette()
  const [copied, setCopied] = useState(false)
  const [wrapped, setWrapped] = useState(true)
  const [boxW, setBoxW] = useState(0)
  const [contentW, setContentW] = useState(0)
  const [scrollX, setScrollX] = useState(0)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  const hidden = !wrapped && contentW - boxW - scrollX > 4
  const codeText = (
    <Text
      selectable
      style={[
        styles.codeText,
        { color: p.text, fontFamily: MONO },
        Platform.OS === 'web'
          ? (wrapped
              ? { whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: 'normal' }
              : { whiteSpace: 'pre' }) as object
          : null,
      ]}
      maxFontSizeMultiplier={MESSAGE_FONT_CAP}
    >
      {code}
    </Text>
  )
  return (
    <View style={[style, styles.codeBox, { backgroundColor: p.input, borderColor: p.border }]}>
      <View style={[styles.codeHead, { borderBottomColor: p.border }]}>
        <Text style={{ color: p.secondary, fontSize: 12, fontWeight: '600', flex: 1 }} numberOfLines={1}>
          {lang || t('code.fallback')}
        </Text>
        {(wrapped || contentW - boxW > 4) ? (
          <Pressable accessibilityRole="button" aria-pressed={wrapped} accessibilityState={{ selected: wrapped }}
            onPress={() => { setWrapped(!wrapped); setScrollX(0) }}
            style={[styles.codeCopy, wrapped && { backgroundColor: p.chipActive, borderRadius: 7 }]}>
            <Ionicons name="return-down-back-outline" size={14} color={wrapped ? p.onChipActive : p.secondary} />
            <Text style={{ color: wrapped ? p.onChipActive : p.secondary, fontSize: 12.5, fontWeight: '600', marginLeft: 4 }}>{t('code.wrap')}</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => void Clipboard.setStringAsync(code).then(() => setCopied(true))}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={copied ? t('code.copied') : t('code.copyCode')}
          style={styles.codeCopy}
        >
          <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={15} color={p.primary} />
          <Text style={{ color: p.primary, fontSize: 13, fontWeight: '600', marginLeft: 4 }}>{copied ? t('code.copied') : t('code.copy')}</Text>
        </Pressable>
      </View>
      <View onLayout={(e) => setBoxW(e.nativeEvent.layout.width)}>
        {/* flexGrow 0: on Android a horizontal ScrollView otherwise stretches tall, far past its content. */}
        {wrapped ? codeText : (
          <ScrollView
            horizontal
            style={styles.hScroll}
            contentContainerStyle={styles.hContent}
            onContentSizeChange={(w) => setContentW(w)}
            onScroll={(e) => setScrollX(e.nativeEvent.contentOffset.x)}
            scrollEventThrottle={64}
            showsHorizontalScrollIndicator={false}
          >
            {codeText}
          </ScrollView>
        )}
        {hidden ? (
          <View pointerEvents="none" style={styles.fade}>
            {FADE_STEPS.map((o) => (
              <View key={o} style={{ flex: 1, backgroundColor: p.input, opacity: o }} />
            ))}
          </View>
        ) : null}
      </View>
    </View>
  )
}

function statusTone(raw: string): 'ok' | 'warn' | 'err' | null {
  const s = raw.trim().toLowerCase()
  if (!s || s.length > 24) return null
  if (/^(ready|healthy|online|active|passed|ok|done|approved|clean)$/.test(s)) return 'ok'
  if (/^(needs\s+\w+|pending|warning|asleep|degraded|waiting|in\s+progress|paused)$/.test(s)) return 'warn'
  if (/^(failed|error|down|blocked|offline|rejected|critical|stopped)$/.test(s)) return 'err'
  return null
}

function StatusCell({ nodes, raw, p, base, mentions }: { nodes: Inline[]; raw: string; p: Palette; base: object; mentions?: readonly MentionMember[] }) {
  const tone = statusTone(raw)
  if (!tone) {
    return (
      <Text
        style={[
          base,
          { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
          Platform.OS === 'web' ? ({ wordBreak: 'normal', overflowWrap: 'normal' } as object) : null,
        ]}
        maxFontSizeMultiplier={MESSAGE_FONT_CAP}
      >
        <Inlines nodes={nodes} color={p.text} link={p.primary} mentions={mentions} />
      </Text>
    )
  }
  const bg = tone === 'ok' ? p.statusOkBg : tone === 'warn' ? p.statusWarnBg : p.statusErrBg
  const fg = tone === 'ok' ? p.statusOkText : tone === 'warn' ? p.statusWarnText : p.statusErrText
  return (
    <View style={[styles.statusPill, { backgroundColor: bg }]}>
      <Text
        style={[{ color: fg, fontSize: 12, fontWeight: '600', lineHeight: 16 }, Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as object) : null]}
        maxFontSizeMultiplier={MESSAGE_FONT_CAP}
      >
        {raw.trim()}
      </Text>
    </View>
  )
}

/**
 * A table: columns narrowed to fit the bubble (their text wraps) as far as stays
 * readable; on narrow phones wide multi-column tables default to crisp stacked Cards
 * so no header or value clips mid-word, with a one-tap toggle back to Grid.
 */
function Table({ rows, style, base, bg, mentions, reading }: { reading: boolean; rows: Inline[][][]; style: object | null; base: object; bg: string; mentions?: readonly MentionMember[] }) {
  const p = usePalette()
  const [modeOverride, setModeOverride] = useState<boolean | null>(null)
  const [boxW, setBoxW] = useState(0)
  const [scrollX, setScrollX] = useState(0)
  const { width: screenW } = useWindowDimensions()
  const lastScreenW = useRef(screenW)
  useEffect(() => {
    if (lastScreenW.current === screenW) return
    lastScreenW.current = screenW
    setBoxW(0)
  }, [screenW])
  const plainRows = useMemo(() => rows.map((r) => r.map((c) => inlineText(c))), [rows])
  const natural = useMemo(() => naturalWidths(plainRows), [plainRows])
  const border = 2 * StyleSheet.hairlineWidth
  const room = boxW > 0 ? boxW : bubbleRoom(screenW, reading)
  const widths = useMemo(() => fitWidths(natural, room - border), [natural, room, border])
  const tableW = widths.reduce((a, b) => a + b, 0) + border
  const naturalSum = natural.reduce((a, b) => a + b, 0) + border
  const overflows = room > 0 && (tableW - room > 4 || (rows[0]?.length >= 4 && screenW < 760 && naturalSum > room + 16))
  const byRow = modeOverride ?? (rows.length > 1 && rows[0]?.length >= 4 && overflows)
  const hidden = !byRow && boxW > 0 && tableW - boxW - scrollX > 4
  const canSwitch = rows.length > 1 && (byRow || overflows)
  return (
    <View style={style}>
      {canSwitch && (
        <View style={[styles.tableModes, { backgroundColor: p.chip }]}>
          {[true, false].map((rowMode) => (
            <Pressable
              key={String(rowMode)}
              accessibilityRole="button"
              aria-pressed={byRow === rowMode}
              accessibilityState={{ selected: byRow === rowMode }}
              onPress={() => {
                if (rowMode !== byRow) {
                  setModeOverride(rowMode)
                  setScrollX(0)
                }
              }}
              style={[styles.tableSwitch, byRow === rowMode && { backgroundColor: p.chipActive }]}
            >
              <Ionicons name={rowMode ? 'list-outline' : 'grid-outline'} size={15} color={byRow === rowMode ? p.onChipActive : p.secondary} />
              <Text style={{ color: byRow === rowMode ? p.onChipActive : p.secondary, fontSize: 13, fontWeight: byRow === rowMode ? '700' : '500' }}>
                {t(rowMode ? 'table.readRows' : 'table.showGrid')}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <View onLayout={(e) => { const w = e.nativeEvent.layout.width; setBoxW((old) => (Math.abs(w - old) < 2 ? old : w)) }}>
        {byRow ? (
          <View style={[styles.table, { borderColor: p.border }]}>
            {rows.slice(1).map((row, index) => (
              <View key={index} style={[{ padding: 11, gap: 5, backgroundColor: index % 2 ? bg : p.tableStripe }, index > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={[base, { fontWeight: '700', fontSize: 14.5 }]}>
                    <Inlines nodes={row[0] ?? []} color={p.text} link={p.primary} mentions={mentions} />
                  </Text>
                  {plainRows[index + 1]?.[1] && statusTone(plainRows[index + 1][1]) ? (
                    <StatusCell nodes={row[1] ?? []} raw={plainRows[index + 1][1]} p={p} base={base} mentions={mentions} />
                  ) : null}
                </View>
                {widths.slice(1).map((_, i) => {
                  const rawVal = plainRows[index + 1]?.[i + 1] ?? ''
                  if (i === 0 && statusTone(rawVal)) return null
                  return (
                    <View key={i} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <Text style={{ color: p.secondary, fontSize: 12.5, flexShrink: 0 }}>{plainRows[0]?.[i + 1] || t('table.column', { count: i + 2 })}</Text>
                      <View style={{ flexShrink: 1, alignItems: 'flex-end' }}>
                        <StatusCell nodes={row[i + 1] ?? []} raw={rawVal} p={p} base={base} mentions={mentions} />
                      </View>
                    </View>
                  )
                })}
              </View>
            ))}
          </View>
        ) : (
          <>
            <ScrollView
              horizontal
              style={styles.hScroll}
              contentContainerStyle={styles.hContent}
              onScroll={(e) => setScrollX(e.nativeEvent.contentOffset.x)}
              scrollEventThrottle={64}
              showsHorizontalScrollIndicator={Platform.OS === 'web'}
            >
              <View style={[styles.table, { borderColor: p.border }]}>
                {rows.map((row, r) => (
                  <View key={r} style={[styles.tr, { backgroundColor: r === 0 ? p.tableHead : r % 2 === 0 ? p.tableStripe : bg }, r > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                    {widths.map((w, c) => (
                      <View key={c} style={[styles.td, { width: w }]}>
                        {r === 0 ? (
                          <Text
                            style={[
                              base,
                              { fontSize: 13, lineHeight: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
                              Platform.OS === 'web' ? ({ wordBreak: 'normal', overflowWrap: 'normal' } as object) : null,
                            ]}
                            maxFontSizeMultiplier={MESSAGE_FONT_CAP}
                          >
                            <Inlines nodes={row[c] ?? []} color={p.text} link={p.primary} mentions={mentions} />
                          </Text>
                        ) : (
                          <StatusCell nodes={row[c] ?? []} raw={plainRows[r]?.[c] ?? ''} p={p} base={base} mentions={mentions} />
                        )}
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
            {hidden ? (
              <View pointerEvents="none" style={styles.fade}>
                {FADE_STEPS.map((o) => (
                  <View key={o} style={{ flex: 1, backgroundColor: bg, opacity: o }} />
                ))}
              </View>
            ) : null}
          </>
        )}
      </View>
      {/* Said until it is first swiped: a cut-off column alone does not say there is more. */}
      {!byRow && hidden && scrollX < 8 ? <Text style={{ color: p.secondary, fontSize: 12, marginTop: 4, alignSelf: 'flex-end' }}>{t('table.swipe')}</Text> : null}
    </View>
  )
}

/** A cheap left-to-right fade (no gradient module needed): strips of the block colour, each more opaque. */
const FADE_STEPS = [0.08, 0.2, 0.34, 0.5, 0.64, 0.78, 0.9, 0.97]

const styles = StyleSheet.create({
  codeBox: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  codeHead: { minHeight: 34, flexDirection: 'row', alignItems: 'center', paddingLeft: 10, paddingRight: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  codeText: { fontSize: 12.2, lineHeight: 18, paddingHorizontal: 10, paddingVertical: 8 },
  fade: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 44, flexDirection: 'row' },
  codeCopy: { minHeight: 28, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center' },
  inlineCode: { fontSize: 14, backgroundColor: 'rgba(127,127,127,0.18)' },
  events: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6 },
  eventRow: { flexDirection: 'row', alignItems: 'baseline', paddingVertical: 1, gap: 8 },
  eventTime: { minWidth: 74, flexShrink: 0, fontFamily: MONO, fontVariant: ['tabular-nums'], fontSize: 14, lineHeight: 21 },
  eventBody: { flexShrink: 1, minWidth: 0, fontSize: 15, lineHeight: 21 },
  eventToggle: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4 },
  readingHeading: { fontWeight: '700', fontSize: 18, lineHeight: 26 },
  item: { flexDirection: 'row', marginTop: 4 },
  marker: { minWidth: 18, marginRight: 4 },
  quote: { borderLeftWidth: 3, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 6 },
  hScroll: { flexGrow: 0 },
  hContent: { flexGrow: 0, alignItems: 'flex-start' },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 10 },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, overflow: 'hidden' },
  tableModes: { alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 2, borderRadius: 10, padding: 2, marginBottom: 6 },
  tableSwitch: { paddingHorizontal: 10, borderRadius: 8, minHeight: 34, alignSelf: 'flex-start', alignItems: 'center', flexDirection: 'row', gap: 5 },
  tr: { flexDirection: 'row' },
  td: { paddingHorizontal: 9, paddingVertical: 6, justifyContent: 'center' },
  statusPill: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
})
