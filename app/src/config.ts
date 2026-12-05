import Constants from 'expo-constants'

type Extra = { apiBaseUrl?: string; eas?: { projectId?: string } }

const extra = (Constants.expoConfig?.extra ?? {}) as Extra

/** Site origin, no trailing slash. EXPO_PUBLIC_API_BASE_URL wins over app config. */
export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_BASE_URL || extra.apiBaseUrl || 'https://openclawlaunch.com').replace(/\/+$/, '')

/** Built for the official server. Sign-ins and hand-offs meant for it never go anywhere else. */
export const IS_OFFICIAL_SERVER = API_BASE_URL === 'https://openclawlaunch.com'

/** A short, fixed-length fingerprint of the server URL (53-bit cyrb53 over every UTF-16 unit, in hex). */
export function serverTag(url: string = API_BASE_URL): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < url.length; i++) {
    const ch = url.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0')
}

/** Needed for Expo push tokens. Absent until `eas init` has run. */
export const EAS_PROJECT_ID: string | null =
  extra.eas?.projectId ?? (Constants as unknown as { easConfig?: { projectId?: string } }).easConfig?.projectId ?? null
