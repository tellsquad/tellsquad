import { useColorScheme } from 'react-native'
import type { BotType } from './types'
import { t } from './i18n'
import { useThemePreference } from './preferences'

export interface Palette {
  bg: string
  groupedBg: string
  card: string
  text: string
  secondary: string
  border: string
  primary: string
  onPrimary: string
  chip: string
  chipActive: string
  onChipActive: string
  urgentBg: string
  urgentBorder: string
  danger: string
  /** High-contrast red for unread badges and Stop buttons in both light and dark modes. */
  badgeBg: string
  onBadge: string
  /** Semantic status pill colours for tables & states (WCAG AA in both themes). */
  statusOkBg: string
  statusOkText: string
  statusWarnBg: string
  statusWarnText: string
  statusErrBg: string
  statusErrText: string
  chatBg: string
  tableHead: string
  tableStripe: string
  botBubble: string
  /** Subtle outline on incoming bubbles in light mode so white bubbles stand off light backgrounds. */
  botBubbleBorder: string
  /** The person's own messages: a crisp blue tint with dark text, clearly distinct from the background. */
  mineBubble: string
  mineBubbleBorder: string
  onMine: string
  /** Time, "Sending…" and the quoted words inside the person's own bubble. */
  mineMeta: string
  mineQuoteBg: string
  /** Quote names, quote bars and links inside the person's own bubble. */
  mineAccent: string
  input: string
  /** The selected part of a segmented switch: must stand out from `chip`. */
  segmentOn: string
  /** The edge of a secondary (outlined) button. */
  buttonBorder: string
  /** A warning box (push cannot reach this phone, and the like). */
  warnBg: string
  warnBorder: string
  warnText: string
  /** The day pill over the chat wallpaper ("Today"), and its text. */
  pill: string
  onPill: string
  /** An unread count for a muted chat: grey, as Telegram shows it. */
  mutedBadge: string
}

export const lightPalette: Palette = {
  bg: '#ffffff',
  groupedBg: '#f2f5f8',
  card: '#ffffff',
  text: '#142030',
  secondary: '#526375',
  border: '#e2e8f0',
  primary: '#2563eb',
  onPrimary: '#ffffff',
  chip: '#f1f5f9',
  chipActive: '#dbeafe',
  onChipActive: '#1d4ed8',
  urgentBg: '#fef2f2',
  urgentBorder: '#fca5a5',
  danger: '#b91c1c',
  badgeBg: '#dc2626',
  onBadge: '#ffffff',
  statusOkBg: '#dcfce7',
  statusOkText: '#166534',
  statusWarnBg: '#fef3c7',
  statusWarnText: '#92400e',
  statusErrBg: '#fee2e2',
  statusErrText: '#991b1b',
  chatBg: '#e8eef5',
  tableHead: '#edf3f8',
  tableStripe: '#f8fafc',
  botBubble: '#ffffff',
  botBubbleBorder: 'rgba(15, 23, 42, 0.08)',
  mineBubble: '#cbe2ff',
  mineBubbleBorder: '#a3c8f5',
  onMine: '#0f172a',
  mineMeta: '#3b5272',
  mineQuoteBg: 'rgba(37,99,235,0.09)',
  mineAccent: '#1d4ed8',
  input: '#f1f5f9',
  segmentOn: '#ffffff',
  buttonBorder: '#cbd5e1',
  warnBg: '#fffbeb',
  warnBorder: '#fde68a',
  warnText: '#b45309',
  pill: '#4b5f73',
  onPill: '#ffffff',
  mutedBadge: '#64748b',
}

export const darkPalette: Palette = {
  bg: '#151e28',
  groupedBg: '#0d141d',
  card: '#1b2836',
  text: '#f5f7fa',
  secondary: '#b0c3d4',
  border: '#2c3e50',
  primary: '#7aaeff',
  onPrimary: '#0c1b33',
  chip: '#223140',
  chipActive: '#264266',
  onChipActive: '#e6f0ff',
  urgentBg: '#381214',
  urgentBorder: '#8b262a',
  danger: '#f87171',
  badgeBg: '#dc2626',
  onBadge: '#ffffff',
  statusOkBg: 'rgba(34, 197, 94, 0.18)',
  statusOkText: '#86efac',
  statusWarnBg: 'rgba(245, 158, 11, 0.2)',
  statusWarnText: '#fcd34d',
  statusErrBg: 'rgba(239, 68, 68, 0.22)',
  statusErrText: '#fca5a5',
  chatBg: '#0e1621',
  tableHead: '#223548',
  tableStripe: '#192836',
  botBubble: '#1a2836',
  botBubbleBorder: 'rgba(255, 255, 255, 0.07)',
  mineBubble: '#244b73',
  mineBubbleBorder: 'rgba(147, 197, 253, 0.22)',
  onMine: '#f8fafc',
  mineMeta: '#c4daf0',
  mineQuoteBg: 'rgba(255,255,255,0.09)',
  mineAccent: '#93c5fd',
  input: '#223140',
  segmentOn: '#32475c',
  buttonBorder: '#3b5066',
  warnBg: '#2a2006',
  warnBorder: '#713f12',
  warnText: '#fbbf24',
  pill: '#3b4e61',
  onPill: '#ffffff',
  mutedBadge: '#54677a',
}

/**
 * Inbox rows follow the phone's font size up to this much: the name and preview stay one line each
 * (cut off with …) and the row grows taller. Past it, a row would show two or three letters of a name.
 */
export const CHAT_FONT_CAP = 1.6

/**
 * Message text follows the phone's font size further than the inbox rows do: a person who set
 * a large system font for reading gets larger messages (a bubble just grows taller), while a
 * row's name, chip and time stay on one line. Twice the size is the most Android offers and close
 * to the largest iPhone reading sizes; beyond it a bubble holds two or three words a line.
 */
export const MESSAGE_FONT_CAP = 2

export function useEffectiveScheme(): 'light' | 'dark' {
  const system = useColorScheme()
  const pref = useThemePreference()
  if (pref === 'light' || pref === 'dark') return pref
  return system === 'dark' ? 'dark' : 'light'
}

export function usePalette(): Palette {
  return useEffectiveScheme() === 'dark' ? darkPalette : lightPalette
}

/**
 * A bot's colour used as TEXT (a speaker's name, an @mention). The avatar colours are dark,
 * which reads well on white and badly on a black background: there they are lifted toward white.
 */
export function useTextColor(): (color: string) => string {
  const darkMode = useEffectiveScheme() === 'dark'
  return (color) => (darkMode ? mixWithWhite(color, 0.5) : color)
}

function mixWithWhite(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const ch = (shift: number) => {
    const c = (n >> shift) & 255
    return Math.round(c + (255 - c) * amount)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${ch(16)}${ch(8)}${ch(0)}`
}

/** Fallback avatar colours; the server normally sends `color` itself. */
export const TYPE_COLORS: Record<BotType, string> = {
  hermes: '#7c3aed',
  openclaw: '#ea580c',
  coding_workspace: '#2563eb',
  inbox_bot: '#64748b',
}

export const TYPE_LABELS: Record<BotType, string> = {
  get hermes() {
    return 'Hermes'
  },
  get openclaw() {
    return 'OpenClaw'
  },
  get coding_workspace() {
    return t('type.coding')
  },
  get inbox_bot() {
    return t('type.own')
  },
}

export const TYPE_ORDER: BotType[] = ['hermes', 'openclaw', 'coding_workspace', 'inbox_bot']
