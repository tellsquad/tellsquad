import { useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from '../src/auth'
import { errorMessage, useLoad } from '../src/hooks'
import { usePalette } from '../src/theme'
import { toast } from '../src/toast'
import { Banner, BotAvatar, Chip } from '../src/ui'
import { t } from '../src/i18n'
import type { MessageKey } from '../src/locales/en'

const MAX_DESCRIPTION = 1000
const STARTERS: { id: string; icon: string; label: MessageKey }[] = [
  { id: 'tracker', icon: '📈', label: 'mini.starterTracker' },
  { id: 'checklist', icon: '✅', label: 'mini.starterChecklist' },
  { id: 'dashboard', icon: '📊', label: 'mini.starterDashboard' },
  { id: 'planner', icon: '🗓️', label: 'mini.starterPlanner' },
  { id: 'log', icon: '📝', label: 'mini.starterLog' },
  { id: 'countdown', icon: '⏳', label: 'mini.starterCountdown' },
]

/**
 * Ask one of your bots for a new mini-app: say what it should do (or pick a kind to start
 * from), pick the bot, and it builds it in its chat. The new mini-app opens at once, showing
 * that the bot is building it.
 */
export default function NewMiniApp() {
  const { chatKey: preset } = useLocalSearchParams<{ chatKey?: string }>()
  const api = useApi()
  const p = usePalette()
  const { data, error } = useLoad(() => api.bots(), { cacheKey: 'bots' })
  // Your own OpenClaw and Hermes bots build mini-apps (an external bot has no way to be asked).
  const builders = (data?.bots ?? []).filter((b) => (b.type === 'openclaw' || b.type === 'hermes') && b.chattable)
  const [description, setDescription] = useState('')
  const [starter, setStarter] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(preset ?? null)
  const [busy, setBusy] = useState(false)
  const chatKey = picked && builders.some((b) => b.key === picked) ? picked : builders[0]?.key ?? null
  const bot = builders.find((b) => b.key === chatKey)
  const ready = !!chatKey && (!!description.trim() || !!starter) && !busy

  const build = async () => {
    if (!ready || !chatKey) return
    setBusy(true)
    try {
      const r = await api.buildMiniApp({ chatKey, description: description.trim(), starter })
      router.replace({ pathname: '/mini-app/[id]', params: { id: r.miniApp.id } })
    } catch (e) {
      toast(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={[styles.label, { color: p.secondary }]}>{t('mini.describe')}</Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          placeholder={t('mini.describePlaceholder')}
          placeholderTextColor={p.secondary}
          multiline
          maxLength={MAX_DESCRIPTION}
          autoFocus={Platform.OS !== 'web'}
          style={[styles.input, { backgroundColor: p.card, color: p.text, borderColor: p.border }]}
          accessibilityLabel={t('mini.describe')}
        />

        <Text style={[styles.label, { color: p.secondary }]}>{t('mini.startFrom')}</Text>
        <View style={styles.chips}>
          {STARTERS.map((s) => (
            <Chip key={s.id} label={`${s.icon} ${t(s.label)}`} active={starter === s.id} onPress={() => setStarter((v) => (v === s.id ? null : s.id))} />
          ))}
        </View>

        <Text style={[styles.label, { color: p.secondary }]}>{t('mini.whichBot')}</Text>
        {error && !data ? <Banner text={error} /> : null}
        {!data && !error ? <ActivityIndicator color={p.secondary} /> : null}
        {data && builders.length === 0 ? <Text style={[styles.hint, { color: p.secondary }]}>{t('mini.noBots')}</Text> : null}
        <View style={[styles.box, builders.length ? { backgroundColor: p.card, borderColor: p.border } : null]}>
          {builders.map((b, i) => {
            const on = b.key === chatKey
            return (
              <Pressable
                key={b.key}
                accessibilityRole="radio"
                aria-checked={on}
                onPress={() => setPicked(b.key)}
                style={({ pressed }) => [styles.botRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }, pressed && { backgroundColor: p.chip }]}
              >
                <BotAvatar logo={b.logo} icon={b.icon} seed={b.key} name={b.name} framework={b.type} accent={b.color} size={32} />
                <Text style={[styles.botName, { color: p.text }]} numberOfLines={1}>{b.name}</Text>
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? p.primary : p.secondary} />
              </Pressable>
            )
          })}
        </View>
        {bot ? <Text style={[styles.hint, { color: p.secondary }]}>{t('mini.buildHint', { bot: bot.name })}</Text> : null}

        <Pressable
          accessibilityRole="button"
          disabled={!ready}
          onPress={() => void build()}
          style={({ pressed }) => [styles.build, { backgroundColor: ready ? p.primary : p.chip, opacity: pressed ? 0.8 : 1 }]}
        >
          {busy ? <ActivityIndicator color={p.onPrimary} /> : <Text style={{ color: ready ? p.onPrimary : p.secondary, fontSize: 16, fontWeight: '700' }}>{t('mini.build')}</Text>}
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 10, paddingBottom: 40 },
  label: { fontSize: 13, fontWeight: '600', marginTop: 6 },
  input: { minHeight: 96, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 12, fontSize: 16, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  box: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: 'transparent', overflow: 'hidden' },
  botRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  botName: { flex: 1, fontSize: 16 },
  hint: { fontSize: 13, lineHeight: 18 },
  build: { marginTop: 14, height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
})
