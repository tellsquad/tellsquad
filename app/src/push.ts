import { Linking, Platform } from 'react-native'
import * as Notifications from 'expo-notifications'
import * as Device from 'expo-device'
import type { Api } from './api'
import { EAS_PROJECT_ID } from './config'
import { isViewing } from './viewing'
import type { PushData } from './types'
import { readCache, writeCache } from './cache'
import { t } from './i18n'
import type { MessageKey } from './locales/en'

export type PushStatus = 'pending' | 'registered' | 'no_project' | 'denied' | 'not_device' | 'error'

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const quiet = isViewing(n.request.content.data as PushData | undefined)
    return { shouldShowBanner: !quiet, shouldShowList: !quiet, shouldPlaySound: !quiet, shouldSetBadge: false }
  },
})

async function ensureAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return
  const channel = {
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
  }
  await Notifications.setNotificationChannelAsync('alerts', { name: t('push.channelAlerts'), ...channel })
  await Notifications.setNotificationChannelAsync('messages', { name: t('push.channelReplies'), ...channel })
  // The server's push payload names no channelId yet, so Expo delivers to
  // "default" on Android; make that one high importance too.
  await Notifications.setNotificationChannelAsync('default', { name: t('push.channelDefault'), ...channel })
}

const ASKED_KEY = 'push-asked'

/** Ask permission, fetch the Expo push token and hand it to the server. Never throws. */
export async function registerForPush(api: Api, opts: { ask?: boolean } = {}): Promise<PushStatus> {
  try {
    await ensureAndroidChannels()
    if (!Device.isDevice) return 'not_device'
    if (!EAS_PROJECT_ID) return 'no_project'
    let perm = await Notifications.getPermissionsAsync()
    // The system prompt shows up on its own once only; after a "Don't allow" it
    // comes back only when the person asks for it (Bots tab, "Turn on").
    if (!perm.granted && perm.canAskAgain && (opts.ask || !readCache<boolean>(ASKED_KEY))) {
      writeCache(ASKED_KEY, true)
      perm = await Notifications.requestPermissionsAsync()
    }
    if (!perm.granted) return 'denied'
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID })
    await api.setPushToken(data)
    return 'registered'
  } catch {
    return 'error'
  }
}

const PUSH_NOTICE_KEYS: Record<PushStatus, MessageKey | null> = {
  pending: null,
  registered: null,
  no_project: 'push.noProject',
  denied: 'push.denied',
  not_device: 'push.notDevice',
  error: 'push.error',
}

/** The words explaining why push is off, in the app's language (null when nothing to say). */
export function pushNotice(status: PushStatus): string | null {
  const k = PUSH_NOTICE_KEYS[status]
  return k ? t(k) : null
}

/** "Turn on" for notifications: ask again where Android still allows it, else open the app's settings. */
export async function turnOnPush(): Promise<'asked' | 'settings'> {
  const perm = await Notifications.getPermissionsAsync()
  if (perm.canAskAgain) return 'asked'
  await Linking.openSettings()
  return 'settings'
}
