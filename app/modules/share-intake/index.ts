import { requireOptionalNativeModule, type EventSubscription } from 'expo'

/** One shared file, already copied into the app's cache (uri null when it could not be). */
export interface SharedFileRaw {
  name: string
  type: string
  size: number | null
  uri: string | null
  tooLarge: boolean
}

export interface SharedRaw {
  text: string | null
  subject: string | null
  files: SharedFileRaw[]
  /** Files left out past the limit of ten. */
  skipped: number
}

/** Pictures pasted into a text box, already copied into the app's cache. */
export interface PastedRaw {
  files: SharedFileRaw[]
  skipped: number
}

interface ShareIntakeNative {
  /** The APK's version name, e.g. "0.5.1". */
  appVersion?: string | null
  /** Largest file a share copies (APKs from 0.7.2; older ones copy 10 MB). */
  shareMaxBytes?: number | null
  takeShare(): Promise<SharedRaw | null>
  /** Sends pictures pasted into a text box as 'onPasteImage' (APKs from 0.5.2, Android 12+). */
  watchPaste?(): boolean
  addListener(event: 'onShare', listener: () => void): EventSubscription
  addListener(event: 'onPasteImage', listener: (e: PastedRaw) => void): EventSubscription
}

/**
 * Android only, and only in APKs from 0.5.1: null everywhere else, so the
 * same JavaScript runs on builds without it (over-the-air updates reach both).
 */
export const ShareIntake = requireOptionalNativeModule<ShareIntakeNative>('ShareIntake')

/**
 * The installed APK's version. Builds without this module are 0.5.0 builds,
 * where the runtime version (0.5.0) is the right answer.
 */
export function installedVersion(runtimeVersion: string | null | undefined): string | null {
  return ShareIntake?.appVersion || runtimeVersion || null
}
