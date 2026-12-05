import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AppState, Platform } from 'react-native'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { useAuth } from './auth'
import { registerForPush, type PushStatus } from './push'
import { applyKeepalive, keepaliveAvailable, keepaliveWanted } from './keepalive'
import { InboxKeepalive } from '../modules/inbox-keepalive'
import { routeForPush } from './pushRoute'
import { markPushOpened } from './pushOpened'
import type { PushData } from './types'

const PushContext = createContext<PushStatus>('pending')
const RetryContext = createContext<(ask: boolean) => void>(() => undefined)

/** Registers this phone for push once signed in, and routes notification taps. */
export function PushProvider({ children }: { children: React.ReactNode }) {
  const { status, api, getToken } = useAuth()
  const [pushStatus, setPushStatus] = useState<PushStatus>('pending')
  const handledColdStart = useRef(false)

  const [attempt, setAttempt] = useState<{ n: number; ask: boolean }>({ n: 0, ask: false })
  const retry = useCallback((ask: boolean) => setAttempt((a) => ({ n: a.n + 1, ask })), [])
  useEffect(() => {
    if (status !== 'signedIn') {
      setPushStatus('pending')
      return
    }
    let alive = true
    void registerForPush(api, { ask: attempt.ask }).then((s) => {
      if (alive) setPushStatus(s)
    })
    return () => {
      alive = false
    }
  }, [status, api, attempt])

  // Back from system settings: notice notifications that were switched on there.
  const statusRef = useRef(pushStatus)
  statusRef.current = pushStatus
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && statusRef.current === 'denied') retry(false)
    })
    return () => sub.remove()
  }, [retry])

  // Android without Google push: the keep-alive service (src/keepalive.ts). Started again each
  // time the app comes back, in case the phone stopped it meanwhile; stopped on sign-out.
  const pushFailed = pushStatus === 'error'
  useEffect(() => {
    if (!keepaliveAvailable) return
    if (status !== 'signedIn') {
      if (status === 'signedOut') applyKeepalive(null, false)
      return
    }
    const apply = () => applyKeepalive(getToken(), keepaliveWanted(pushFailed))
    apply()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') apply()
    })
    return () => sub.remove()
  }, [status, getToken, pushFailed])

  // While the app is open the service hands its notifications here, so they show like an Expo
  // push: banner, sound, and quiet for the chat being read (setNotificationHandler in push.ts).
  useEffect(() => {
    if (!keepaliveAvailable || !InboxKeepalive || status !== 'signedIn') return
    const sub = InboxKeepalive.addListener('onPush', ({ json }) => {
      let ev: { title?: string | null; body?: string; channelId?: string | null; data?: Record<string, unknown> | null }
      try {
        ev = JSON.parse(json)
      } catch {
        return
      }
      if (!ev.body) return
      void Notifications.scheduleNotificationAsync({
        content: { title: ev.title ?? undefined, body: ev.body, data: ev.data ?? {}, sound: 'default' },
        trigger: Platform.OS === 'android' ? { channelId: ev.channelId || 'default' } : null,
      }).catch(() => undefined)
    })
    return () => sub.remove()
  }, [status])

  useEffect(() => {
    if (status !== 'signedIn') return
    const open = (r: Notifications.NotificationResponse | null) => {
      if (!r) return
      markPushOpened()
      const data = r.notification.request.content.data as PushData | undefined
      // Next tick, so a cold start has mounted the navigator first.
      setTimeout(() => router.push(routeForPush(data)), 0)
    }
    if (!handledColdStart.current) {
      handledColdStart.current = true
      void Notifications.getLastNotificationResponseAsync().then(open).catch(() => undefined)
    }
    const sub = Notifications.addNotificationResponseReceivedListener(open)
    return () => sub.remove()
  }, [status])

  return (
    <PushContext.Provider value={pushStatus}>
      <RetryContext.Provider value={retry}>{children}</RetryContext.Provider>
    </PushContext.Provider>
  )
}

export function usePushStatus(): PushStatus {
  return useContext(PushContext)
}

/** Register again; `ask` shows the system prompt when Android still allows it. */
export function usePushRetry(): (ask: boolean) => void {
  return useContext(RetryContext)
}
