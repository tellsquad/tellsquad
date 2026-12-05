import { requireOptionalNativeModule, type EventSubscription } from 'expo'

interface InboxKeepaliveNative {
  start(baseUrl: string, token: string, title: string, text: string, channelName: string): boolean
  stop(): void
  ignoringBatteryOptimizations(): boolean
  openBatterySettings(): boolean
  openAutostartSettings(): 'autostart' | 'app' | 'none'
  maker(): string
  addListener(event: 'onPush', fn: (e: { json: string }) => void): EventSubscription
}

/** Android APKs from 0.6.0 only; null elsewhere (iOS, the Mac app, older APKs). */
export const InboxKeepalive = requireOptionalNativeModule<InboxKeepaliveNative>('InboxKeepalive')
