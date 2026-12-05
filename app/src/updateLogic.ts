import { formatDate, t } from './i18n'
import { wallClock } from './timeZone'
/**
 * Pure over-the-air update logic (no React, no native imports) so it can be unit tested.
 * The React side lives in UpdatesProvider.tsx and passes the real expo-updates module in.
 *
 * An over-the-air update only reaches APKs of its own version, so "nothing new" from
 * expo-updates does not mean the app is current: newerApk asks the server about that.
 */

/** Silent background checks run at most this often (launch + returning to foreground). */
export const AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000

/** True when a silent background check is due. A check never ran yet -> due. */
export function shouldAutoCheck(lastCheckAt: number | null, now: number, intervalMs: number = AUTO_CHECK_INTERVAL_MS): boolean {
  if (lastCheckAt === null) return true
  // A clock that jumped backwards would otherwise block checks until it caught up.
  if (now < lastCheckAt) return true
  return now - lastCheckAt >= intervalMs
}

/** First 8 chars of the update UUID, enough to tell two updates apart on screen. */
export function shortUpdateId(updateId: string | null | undefined): string | null {
  if (!updateId) return null
  return updateId.replace(/-/g, '').slice(0, 8)
}

export interface VersionInfo {
  appVersion: string | null | undefined
  /**
   * When the running update was published. The version number only changes with a new
   * app install (on the iPhone it stays the base version), so the date is what shows
   * the newest update is in.
   */
  updatedAt?: Date | null
  updateId: string | null | undefined
  isEnabled: boolean
  isEmbeddedLaunch: boolean
}

/**
 * "App version 0.1.0 (a1b2c3d4)" when running a downloaded update,
 * "App version 0.1.0 (built-in)" when running the code shipped inside the APK,
 * "App version 0.1.0 (dev)" when updates are off (Expo Go, dev client, local builds).
 */
export function versionLabel(v: VersionInfo): string {
  const version = v.appVersion || '?'
  if (!v.isEnabled) return t('update.versionDev', { version })
  const short = shortUpdateId(v.updateId)
  if (v.isEmbeddedLaunch || !short) return t('update.versionBuiltIn', { version })
  const label = t('update.version', { version, id: short })
  const at = v.updatedAt
  if (!at || Number.isNaN(at.getTime())) return label
  const w = wallClock(at)
  const hm = `${String(w.hours).padStart(2, '0')}:${String(w.minutes).padStart(2, '0')}`
  return `${label} · ${formatDate(at, { day: 'numeric', month: 'short' })} ${hm}`
}

/** The slice of expo-updates this logic needs; the tests pass a fake. */
export interface UpdatesModule {
  isEnabled: boolean
  checkForUpdateAsync(): Promise<{ isAvailable: boolean; isRollBackToEmbedded?: boolean }>
  fetchUpdateAsync(): Promise<{ isNew: boolean; isRollBackToEmbedded?: boolean }>
}

export type CheckOutcome =
  | { kind: 'disabled' }
  | { kind: 'up-to-date' }
  /** Downloaded; Updates.reloadAsync() switches to it. */
  | { kind: 'ready' }
  | { kind: 'error'; message: string }

/**
 * Ask the server for a newer update and download it if there is one.
 * Never throws: every failure becomes an `error` outcome with plain words.
 */
export async function checkAndFetch(updates: UpdatesModule): Promise<CheckOutcome> {
  if (!updates.isEnabled) return { kind: 'disabled' }
  try {
    const check = await updates.checkForUpdateAsync()
    // A rollback directive (republished embedded code) is applied the same way as an update.
    if (!check.isAvailable && !check.isRollBackToEmbedded) return { kind: 'up-to-date' }
    const fetched = await updates.fetchUpdateAsync()
    if (fetched.isNew || fetched.isRollBackToEmbedded) return { kind: 'ready' }
    return { kind: 'up-to-date' }
  } catch (e) {
    return { kind: 'error', message: describeUpdateError(e) }
  }
}

export interface ApkRelease {
  version: string
  url: string
}

/** True when `latest` is a higher a.b.c version than `current`. Unreadable versions are not newer. */
export function isNewerVersion(latest: string, current: string): boolean {
  const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null)
  const a = parse(latest)
  const b = parse(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

/** The newer APK this phone should install, null when it has the newest, 'failed' when that is unknown. Never throws. */
export async function newerApk(baseUrl: string, current: string | null | undefined, doFetch: typeof fetch = fetch): Promise<ApkRelease | null | 'failed'> {
  if (!current) return null
  try {
    const res = await doFetch(`${baseUrl}/api/mobile/app-release`)
    if (!res.ok) return 'failed'
    const { android } = (await res.json()) as { android?: { version?: unknown; url?: unknown } | null }
    if (!android) return null
    if (typeof android.version !== 'string' || typeof android.url !== 'string') return 'failed'
    if (!isNewerVersion(android.version, current)) return null
    return { version: android.version, url: `${baseUrl}${android.url}` }
  } catch {
    return 'failed'
  }
}

/** Plain-words message for the Bots tab; never a stack trace. */
export function describeUpdateError(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  if (/network|timed? ?out|timeout|offline|unable to resolve|failed to connect|connection/i.test(raw)) {
    return t('update.errorNetwork')
  }
  return t('update.errorGeneric')
}
