import { Directory, File, Paths } from 'expo-file-system'
import { Platform } from 'react-native'

/**
 * Last good copy of each screen's data, so the app opens with content when
 * the network is slow or gone. One JSON file per key in the app's private
 * documents folder. Every call is best effort: a missing native module (an
 * older APK running this code over the air), a full disk or a corrupt file
 * just means no cache, never a crash.
 */

// 2: drops copies saved before src/api.ts refused non-JSON answers (one held a list with no bots).
const VERSION = 2
const MAX_BYTES = 2_000_000
// The Mac app (web build) has no app folder to write files into; it keeps the same copies in the
// window's own storage instead, which survives restarts. Without this it opened on an empty list
// and waited for the network every time.
const WEB = Platform.OS === 'web'
const WEB_PREFIX = 'inbox-cache:'
/** Unsent messages and their notes: never evicted to make room (the rest can be loaded again). */
const UNSENT = /^inbox-cache:(journal|queue|failed|gqueue|gfailed|draft)_/

function webStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Storage is small (about 10 MB): when a write does not fit, drop the oldest copies and try again. */
function webWrite(store: Storage, name: string, body: string): boolean {
  // Ends: each failed round removes at least one other copy, and stops when none is left.
  for (;;) {
    try {
      store.setItem(name, body)
      return true
    } catch {
      const entries: { name: string; at: number }[] = []
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i)
        if (!k?.startsWith(WEB_PREFIX) || k === name || UNSENT.test(k)) continue
        let at = 0
        try {
          at = (JSON.parse(store.getItem(k) ?? '{}') as { savedAt?: number }).savedAt ?? 0
        } catch {
          // Unreadable: oldest.
        }
        entries.push({ name: k, at })
      }
      if (!entries.length) return false
      entries.sort((a, b) => a.at - b.at)
      for (const e of entries.slice(0, Math.max(1, Math.ceil(entries.length / 4)))) store.removeItem(e.name)
    }
  }
}
// Off from sign-out until the next sign-in, so a late write cannot recreate the folder.
let enabled = true

export function enableCache(): void {
  enabled = true
}

function dir(): Directory | null {
  try {
    return new Directory(Paths.document, 'inbox-cache')
  } catch {
    return null
  }
}

/** Keys come from chat keys and group ids; keep them to a safe file name. */
export function cacheFileName(key: string): string {
  return `${key.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120)}.json`
}

export function readCache<T>(key: string): T | null {
  if (!enabled) return null
  try {
    let text: string | null
    if (WEB) {
      text = webStore()?.getItem(WEB_PREFIX + cacheFileName(key)) ?? null
    } else {
      const d = dir()
      if (!d) return null
      const f = new File(d, cacheFileName(key))
      text = f.exists ? f.textSync() : null
    }
    if (!text) return null
    const parsed = JSON.parse(text) as { v?: number; key?: string; data?: T }
    // The key is stored too, so two keys that sanitise to the same name never read each other.
    if (parsed?.v !== VERSION || parsed.key !== key) return null
    return parsed.data ?? null
  } catch {
    return null
  }
}

/** Saves `data` under `key`. True when it was written, so a caller can keep an older copy until then. */
export function writeCache(key: string, data: unknown): boolean {
  if (!enabled) return false
  try {
    const body = JSON.stringify({ v: VERSION, key, savedAt: Date.now(), data })
    if (body.length > MAX_BYTES) return false
    if (WEB) {
      const store = webStore()
      if (!store) return false
      return webWrite(store, WEB_PREFIX + cacheFileName(key), body)
    }
    const d = dir()
    if (!d) return false
    if (!d.exists) d.create({ intermediates: true, idempotent: true })
    new File(d, cacheFileName(key)).writeSync(body)
    return true
  } catch {
    // Best effort.
    return false
  }
}

/** Sign-out: nothing of the last account may stay on the phone. */
export function clearCache(): void {
  enabled = false
  if (WEB) {
    try {
      const store = webStore()
      if (!store) return
      const names: string[] = []
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i)
        if (k?.startsWith(WEB_PREFIX)) names.push(k)
      }
      for (const k of names) store.removeItem(k)
    } catch {
      // Best effort.
    }
    return
  }
  try {
    const d = dir()
    if (d?.exists) d.delete()
  } catch {
    // Best effort.
  }
}
