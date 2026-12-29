import { createContext, useContext, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { parseMiniAppSpec, statusLine } from '../../shared/miniApp'
import { useApi } from '../auth'
import { errorMessage } from '../hooks'
import { usePalette } from '../theme'
import { toast } from '../toast'
import { t } from '../i18n'

/** The bot reply a mini-app block is drawn in: which chat, which message, and whether it is still being written. */
export const MiniAppMessage = createContext<{ chatKey: string; messageId: string; typing: boolean } | null>(null)

export function openMiniApp(id: string) {
  router.push({ pathname: '/mini-app/[id]', params: { id } })
}

/**
 * A ```tellsquad-miniapp block in a bot's reply: a card with the mini-app's name and live line,
 * which opens it (saving it first, when the bot sent it in plain chat). Never the raw JSON.
 */
export function MiniAppChatCard({ code }: { code: string }) {
  const p = usePalette()
  const api = useApi()
  const msg = useContext(MiniAppMessage)
  const [opening, setOpening] = useState(false)
  const spec = useMemo(() => {
    try {
      const r = parseMiniAppSpec(JSON.parse(code))
      return r.ok ? r.value : null
    } catch {
      return null
    }
  }, [code])
  const box = [styles.card, { backgroundColor: p.card, borderColor: p.border }]

  if (!spec) {
    const building = !!msg?.typing
    return (
      <View style={box}>
        <View style={[styles.icon, { backgroundColor: p.chip }]}>
          {building ? <ActivityIndicator color={p.primary} /> : <Ionicons name="alert-circle-outline" size={20} color={p.secondary} />}
        </View>
        <Text style={[styles.sub, { color: p.secondary, flex: 1 }]}>{building ? t('mini.cardBuilding') : t('mini.cardBroken')}</Text>
      </View>
    )
  }
  const line = statusLine(spec, new Date())
  const open = async () => {
    if (!msg || opening) return
    setOpening(true)
    try {
      const r = await api.miniAppFromMessage(msg.chatKey, msg.messageId)
      openMiniApp(r.miniApp.id)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setOpening(false)
    }
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('mini.openNamed', { name: spec.title })}
      disabled={!msg || msg.typing}
      onPress={() => void open()}
      style={({ pressed }) => [box, pressed && { opacity: 0.7 }]}
    >
      <View style={[styles.icon, { backgroundColor: p.chip }]}><Text style={{ fontSize: 22 }}>{spec.icon}</Text></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.kicker, { color: p.primary }]}>{t('mini.card')}</Text>
        <Text style={[styles.name, { color: p.text }]} numberOfLines={1}>{spec.title}</Text>
        {line ? <Text style={[styles.sub, { color: p.secondary }]} numberOfLines={1}>{line}</Text> : null}
      </View>
      {msg && !msg.typing ? (
        <View style={[styles.openPill, { backgroundColor: p.primary }]}>
          {opening ? <ActivityIndicator size="small" color={p.onPrimary} /> : <Text style={{ color: p.onPrimary, fontWeight: '700', fontSize: 13 }}>{t('mini.cardOpen')}</Text>}
        </View>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 10, minWidth: 220 },
  icon: { width: 42, height: 42, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  kicker: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  name: { fontSize: 16, fontWeight: '700' },
  sub: { fontSize: 13, marginTop: 1 },
  openPill: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, minWidth: 60, alignItems: 'center' },
})
