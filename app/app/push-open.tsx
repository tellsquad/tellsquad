import { useEffect } from 'react'
import { Redirect, useLocalSearchParams } from 'expo-router'
import { markPushOpened } from '../src/pushOpened'
import { routeForPush } from '../src/pushRoute'
import type { PushData } from '../src/types'

/**
 * A notification shown by the Android keep-alive service (modules/inbox-keepalive) opens
 * tellsquad://push-open?d=<its data>; this goes on to the chat it is about, as a tapped Expo
 * push does (src/PushProvider.tsx).
 */
export default function PushOpen() {
  const { d } = useLocalSearchParams<{ d?: string }>()
  let data: PushData | null = null
  try {
    data = d ? (JSON.parse(d) as PushData) : null
  } catch {
    data = null
  }
  useEffect(() => markPushOpened(), [])
  return <Redirect href={routeForPush(data) as never} />
}
