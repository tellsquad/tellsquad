import { File, Paths } from 'expo-file-system'
import { DevSettings, I18nManager, Platform } from 'react-native'
import * as Updates from 'expo-updates'
import { en, type MessageKey, type Messages } from './locales/en'
import { ar } from './locales/ar'
import { de } from './locales/de'
import { es } from './locales/es'
import { fr } from './locales/fr'
import { pt } from './locales/pt'
import { ru } from './locales/ru'
import { zhHans } from './locales/zh-Hans'
import { appTimeZone, wallClock } from './timeZone'

/**
 * The app's language: the one picked in Settings, else the phone's, else English.
 * Words come from src/locales; t() looks them up for the language in use.
 * Changing language restarts the app (Arabic also turns the layout right to
 * left, which React Native applies only on a fresh start).
 */

export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'zh-Hans', name: '中文' },
  { code: 'ru', name: 'Русский' },
  { code: 'es', name: 'Español' },
  { code: 'pt', name: 'Português' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'ar', name: 'العربية' },
] as const

export type Language = (typeof LANGUAGES)[number]['code']
export type LanguageChoice = Language | 'system'

const DICTS: Record<Language, Messages> = {
  en,
  'zh-Hans': zhHans,
  ru,
  es,
  pt,
  de,
  fr,
  ar,
}

/** A BCP 47 tag from the phone (e.g. "zh-Hant-TW", "pt_BR", "zh-TW") to one of ours. */
export function languageFor(tag: string | null | undefined): Language {
  const t = (tag ?? '').replace(/_/g, '-').toLowerCase()
  // Traditional Chinese phones (zh-TW, zh-HK) read Simplified rather than English.
  if (t.startsWith('zh')) return 'zh-Hans'
  const base = t.split('-')[0]
  return (['ru', 'es', 'pt', 'de', 'fr', 'ar'] as const).find((l) => l === base) ?? 'en'
}

function phoneTag(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale
  } catch {
    return null
  }
}

// Kept outside the account cache: signing out must not reset the language.
function choiceFile(): File | null {
  try {
    return new File(Paths.document, 'language.json')
  } catch {
    return null
  }
}

const WEB_LANGUAGE_KEY = 'tellsquad-language'

function readChoice(): LanguageChoice {
  try {
    let saved: unknown
    if (Platform.OS === 'web') saved = globalThis.localStorage?.getItem(WEB_LANGUAGE_KEY)
    else {
      const f = choiceFile()
      if (f?.exists) saved = JSON.parse(f.textSync())?.language
    }
    return LANGUAGES.find(({ code }) => code === saved)?.code ?? 'system'
  } catch {
    return 'system'
  }
}

let choice: LanguageChoice = readChoice()
let lang: Language = choice === 'system' ? languageFor(phoneTag()) : choice

export const language = (): Language => lang
/** The language the phone itself is set to, as one of ours. */
export const phoneLanguage = (): Language => languageFor(phoneTag())
export const languageName = (l: Language): string => LANGUAGES.find((x) => x.code === l)?.name ?? l
export const languageChoice = (): LanguageChoice => choice
export const isRtl = (l: Language = lang): boolean => l === 'ar'

/** A tag for Intl and toLocale*String: dates and numbers read as the app does. */
export const localeTag = (): string => (lang === 'zh-Hans' ? 'zh-CN' : lang === 'pt' ? 'pt-BR' : lang)

type DateOpts = { weekday?: 'short' | 'long'; day?: 'numeric'; month?: 'short' | 'long'; year?: 'numeric' }

/**
 * A date as `toLocaleDateString` would write it in the app's language. Chinese is
 * written here: the phone's JS engine has no Chinese date names and fell back to
 * English ("Fri"), while every other language here comes out right from Intl.
 */
export function formatDate(d: Date, opts: DateOpts, l: Language = lang): string {
  // In the account's zone, like every other time the app shows (timeZone.ts).
  const tz = appTimeZone()
  if (l !== 'zh-Hans') return d.toLocaleDateString(localeTag(), tz ? { ...opts, timeZone: tz } : opts)
  const w = wallClock(d)
  if (opts.weekday === 'short') return '周' + '日一二三四五六'[w.weekday]
  if (opts.weekday === 'long') return '星期' + '日一二三四五六'[w.weekday]
  return `${opts.year ? `${w.year}年` : ''}${w.month + 1}月${w.day}日`
}

function fill(s: string, params?: Record<string, string | number>): string {
  if (!params) return s
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m))
}

/** The words for `key` in the app's language, with `{name}` slots filled. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  return fill(DICTS[lang][key] ?? en[key] ?? key, params)
}

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'

/** CLDR plural category of n (whole numbers). Hermes has no Intl.PluralRules, so it is here. */
export function pluralCategory(l: Language, n: number): PluralCategory {
  const i = Math.abs(Math.trunc(n))
  switch (l) {
    case 'zh-Hans':
      return 'other'
    case 'fr':
    case 'pt':
      return i === 0 || i === 1 ? 'one' : 'other'
    case 'ru': {
      const m10 = i % 10
      const m100 = i % 100
      if (m10 === 1 && m100 !== 11) return 'one'
      if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'few'
      return 'many'
    }
    case 'ar': {
      const m100 = i % 100
      if (i === 0) return 'zero'
      if (i === 1) return 'one'
      if (i === 2) return 'two'
      if (m100 >= 3 && m100 <= 10) return 'few'
      if (m100 >= 11) return 'many'
      return 'other'
    }
    default:
      return i === 1 ? 'one' : 'other'
  }
}

type CountKey<K> = K extends `${infer B}#other` ? B : never
export type CountBase = CountKey<MessageKey>

/** A count: the `base#<category>` words for n, `{count}` filled (falls back to `#other`). */
export function tn(base: CountBase, n: number, params?: Record<string, string | number>): string {
  const d = DICTS[lang] as Record<string, string>
  const s = d[`${base}#${pluralCategory(lang, n)}`] ?? d[`${base}#other`] ?? (en as Record<string, string>)[`${base}#other`] ?? base
  return fill(s, { count: n, ...params })
}

/**
 * At start: lay out right to left for Arabic. The native flag only takes effect
 * on the next start, so when it is wrong the app restarts once to apply it.
 */
export function applyDirection(): void {
  if (Platform.OS === 'web') {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = localeTag()
      document.documentElement.dir = isRtl() ? 'rtl' : 'ltr'
    }
    return
  }
  try {
    // allowRTL(true) would let an Arabic phone keep English right to left: allow it only for Arabic.
    I18nManager.allowRTL(isRtl())
    I18nManager.swapLeftAndRightInRTL(true)
    if (I18nManager.isRTL !== isRtl()) {
      I18nManager.forceRTL(isRtl())
      // At most one restart a minute: if the flag does not take, carry on rather than loop.
      const f = new File(Paths.document, 'direction-restart.json')
      const last = f.exists ? Number(JSON.parse(f.textSync())?.at) || 0 : 0
      if (Date.now() - last > 60_000) {
        f.writeSync(JSON.stringify({ at: Date.now() }))
        restart()
      }
    }
  } catch {
    // Old binary or no native module: left to right, still readable.
  }
}

function restart(): void {
  if (Updates.isEnabled) void Updates.reloadAsync().catch(() => DevSettings.reload())
  else DevSettings.reload()
}

/** Settings: keep the choice and restart into it. */
export function setLanguage(next: LanguageChoice): boolean {
  try {
    if (Platform.OS === 'web') globalThis.localStorage.setItem(WEB_LANGUAGE_KEY, next)
    else {
      const f = choiceFile()
      if (!f) return false
      f.writeSync(JSON.stringify({ language: next }))
    }
  } catch {
    return false
  }
  choice = next
  lang = next === 'system' ? languageFor(phoneTag()) : next
  if (Platform.OS === 'web') {
    applyDirection()
    if (typeof window !== 'undefined') window.location.reload()
    return true
  }
  try {
    I18nManager.allowRTL(isRtl())
    I18nManager.forceRTL(isRtl())
  } catch {
    // Left to right.
  }
  restart()
  return true
}
