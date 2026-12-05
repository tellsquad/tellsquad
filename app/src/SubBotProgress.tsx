import { useEffect } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { Alert } from './notice'
import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from './auth'
import {
  dismissPendingSubBot,
  dismissReadySubBot,
  retryPendingSubBot,
  useReadySubBot,
  type PendingSubBot,
} from './pendingSubBots'
import { usePalette } from './theme'
import { t } from './i18n'
import type { MessageKey } from './locales/en'
import type { InboxBot } from './types'
import { FloatingBar } from './UpdatesProvider'

const STATUS: Record<PendingSubBot['state'], MessageKey> = {
  adding: 'subProgress.adding',
  waiting: 'subProgress.waiting',
  failed: 'subProgress.failed',
}

/** A sub-bot still being added, as a row under its bot. A failed one offers Try again. */
export function PendingSubBotRow({
  pending,
  bots,
  style,
}: {
  pending: PendingSubBot
  /** The current list, to find the bot it goes in for a retry. */
  bots: readonly InboxBot[]
  style?: StyleProp<ViewStyle>
}) {
  const p = usePalette()
  const api = useApi()
  const failed = pending.state === 'failed'
  const details = () =>
    Alert.alert(t('subProgress.failedTitle', { name: pending.name }), pending.message ?? t('subProgress.failedFallback'), [
      { text: t('common.remove'), style: 'destructive', onPress: () => dismissPendingSubBot(pending.id) },
      { text: t('common.tryAgain'), onPress: () => retryPendingSubBot(api, pending, bots.find((b) => b.key === pending.parentKey), bots) },
    ])
  return (
    <Pressable
      onPress={failed ? details : undefined}
      disabled={!failed}
      accessibilityRole={failed ? 'button' : undefined}
      accessibilityLabel={`${pending.name}: ${t(STATUS[pending.state])}`}
      style={({ pressed }) => [styles.row, style, pressed && { backgroundColor: p.chip }]}
    >
      <View style={[styles.icon, { backgroundColor: p.chip }]}>
        {failed ? (
          <Ionicons name="alert-circle-outline" size={18} color={p.danger} />
        ) : pending.state === 'waiting' ? (
          <Ionicons name="time-outline" size={17} color={p.secondary} />
        ) : (
          <ActivityIndicator size="small" color={p.primary} />
        )}
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
          {pending.name}
        </Text>
        <Text style={{ color: failed ? p.danger : p.secondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
          {t(STATUS[pending.state])}
        </Text>
      </View>
    </Pressable>
  )
}

const READY_SHOWN_MS = 10_000

/** "<name> is ready", wherever the person is in the app, with a way into its chat. */
export function SubBotReadyBar() {
  const ready = useReadySubBot()
  useEffect(() => {
    if (!ready) return
    const t = setTimeout(dismissReadySubBot, READY_SHOWN_MS)
    return () => clearTimeout(t)
  }, [ready])
  if (!ready) return null
  return (
    <FloatingBar
      title={t('subProgress.ready', { name: ready.name, parent: ready.parentName })}
      action={t('common.open')}
      onAction={() => {
        dismissReadySubBot()
        if (ready.webUrl) void WebBrowser.openBrowserAsync(ready.webUrl)
        else router.push({ pathname: '/chat/[key]', params: { key: ready.key, name: ready.name } })
      }}
      dismissLabel={t('common.close')}
      onDismiss={dismissReadySubBot}
    />
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingRight: 14 },
  icon: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
})
