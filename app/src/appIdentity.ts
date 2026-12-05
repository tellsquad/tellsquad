import { Platform } from 'react-native'
import * as Updates from 'expo-updates'
import { installedVersion } from '../modules/share-intake'

/**
 * Which app this JavaScript is running in. Bot Inbox was renamed Tellsquad on 2026-11-22 with
 * new ids (Android package / iPhone bundle com.tellsquad.app, link scheme tellsquad://), so
 * Tellsquad installs as a separate app. Over-the-air updates still reach the old Bot Inbox
 * builds (runtime 0.6.0 and before), which keep their own scheme, botinbox://, until replaced.
 *
 * The native version decides it, never the app config: an update's config is the one it was
 * published from, so on an old phone it would already say tellsquad.
 */
export const FIRST_TELLSQUAD_VERSION = '0.7.0'

export function isOlderVersion(v: string, than: string): boolean {
  const a = /^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null
  const b = than.split('.').map(Number)
  if (!a) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]
  return false
}

/** True in the old Bot Inbox phone app (Android or iPhone), false in Tellsquad and the Mac app. */
export function legacyApp(native: string | null = installedVersion(Updates.runtimeVersion), os: string = Platform.OS): boolean {
  if (os === 'web' || !native) return false
  return isOlderVersion(native, FIRST_TELLSQUAD_VERSION)
}

export const IS_LEGACY_APP = legacyApp()

/**
 * This app's own link scheme, without "://". On the Mac the window says which build it is in
 * (the last Bot Inbox build, 0.5.28, still owns botinbox://; mobile/bot-inbox-desktop/preload.js).
 */
function desktopScheme(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null
  const s = (window as { botInboxDesktop?: { scheme?: unknown } }).botInboxDesktop?.scheme
  return s === 'botinbox' || s === 'tellsquad' ? s : null
}
export const APP_SCHEME = desktopScheme() ?? (IS_LEGACY_APP ? 'botinbox' : 'tellsquad')

/**
 * Set in the old app when it handed its sign-in to Tellsquad (src/MoveToTellsquad.tsx). Being
 * signed out by the server afterwards keeps it, which is how a finished move looks; a sign-out
 * the person does by hand clears it (src/auth.tsx), so a declined hand-off does not claim a move.
 */
export const MOVED_TO_TELLSQUAD_KEY = 'botinbox.movedToTellsquad'

/** Tellsquad's Android package and launch activity, which the old app hands the sign-in to. */
export const TELLSQUAD_PACKAGE = 'com.tellsquad.app'
export const TELLSQUAD_ACTIVITY = 'com.tellsquad.app.MainActivity'
