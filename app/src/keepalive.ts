import { Platform } from 'react-native'
import { InboxKeepalive } from '../modules/inbox-keepalive'
import { readCache, writeCache } from './cache'
import { API_BASE_URL } from './config'
import { t } from './i18n'
import { effectiveTimeZone } from './timeZone'
import { IS_PLAY_BUILD } from './distribution'

/*
 * "Stay connected for notifications" (Android). Where Google push does not reach (mainland
 * China blocks it, and Chinese phones stop apps in the background), the app keeps one connection
 * open from a foreground service, as Telegram does, and shows notifications itself
 * (modules/inbox-keepalive). The server then stops sending this phone Expo push.
 */

const CHOICE_KEY = 'keepalive-on'
const CHINA_ZONES = /^(Asia\/(Shanghai|Chongqing|Chungking|Harbin|Urumqi|Kashgar)|PRC)$/

/** The APK has the service (Android 0.6.0 and later). The Google Play build has none (src/distribution.ts). */
export const keepaliveAvailable = Platform.OS === 'android' && !!InboxKeepalive && !IS_PLAY_BUILD

/** On unless chosen otherwise, where Google push cannot be counted on. */
export function keepaliveDefault(pushFailed: boolean, zone: string | null = effectiveTimeZone()): boolean {
  return pushFailed || CHINA_ZONES.test(zone ?? '')
}

export function keepaliveWanted(pushFailed: boolean): boolean {
  return readCache<boolean>(CHOICE_KEY) ?? keepaliveDefault(pushFailed)
}

export function setKeepaliveChoice(on: boolean): void {
  writeCache(CHOICE_KEY, on)
}

/** Start or stop the service to match. Signed out (no token): always stopped. */
export function applyKeepalive(token: string | null, on: boolean): boolean {
  if (!keepaliveAvailable || !InboxKeepalive) return false
  try {
    if (!token || !on) {
      InboxKeepalive.stop()
      return false
    }
    return InboxKeepalive.start(API_BASE_URL, token, t('keepalive.ongoingTitle'), t('keepalive.ongoingText'), t('keepalive.channel'))
  } catch {
    return false
  }
}
