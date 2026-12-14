import { useMemo, useState } from 'react'
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { router } from 'expo-router'
import { useApi } from '../src/auth'
import { errorMessage, useLoad } from '../src/hooks'
import { statusWord } from '../src/chatList'
import { usePalette } from '../src/theme'
import { BotAvatar, Banner } from '../src/ui'
import { t } from '../src/i18n'

/** A new file bot: a name, and which of your own bots keeps the files. */
export default function NewFileBot() {
  const api = useApi()
  const p = usePalette()
  const { data, error: loadError } = useLoad(() => api.bots(), { cacheKey: 'bots' })
  // Your own Hermes and OpenClaw bots (not sub-bots: they share their bot's disk).
  const hosts = useMemo(
    () => (data?.bots ?? []).filter((b) => b.sourceType === 'instance' && !b.subBot && (b.type === 'hermes' || b.type === 'openclaw')),
    [data],
  )
  const [name, setName] = useState(() => t('saved.defaultName'))
  const [picked, setPicked] = useState<string | null>(null)
  const host = picked ?? (hosts.length === 1 ? hosts[0].sourceId : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const make = async () => {
    const clean = name.replace(/\s+/g, ' ').trim()
    if (!clean) return setError(t('files.needName'))
    if (!host) return setError(t('files.needHost'))
    setBusy(true)
    setError(null)
    try {
      const r = await api.createFileBot(clean, host)
      router.replace({ pathname: '/files/[id]', params: { id: r.id, name: clean } })
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior="padding">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 32 }}>
        <Text style={[styles.label, { color: p.secondary }]}>{t('files.nameLabel')}</Text>
        <TextInput
          value={name}
          onChangeText={(v) => {
            setName(v)
            setError(null)
          }}
          placeholder={t('files.namePlaceholder')}
          placeholderTextColor={p.secondary}
          maxLength={60}
          style={[styles.input, { backgroundColor: p.card, color: p.text }]}
        />
        <Text style={[styles.label, { color: p.secondary }]}>{t('files.hostLabel')}</Text>
        {loadError ? <Banner text={loadError} /> : null}
        {data && hosts.length === 0 ? <Text style={[styles.help, { color: p.secondary }]}>{t('files.noHosts')}</Text> : null}
        <View style={[styles.group, { backgroundColor: p.card }]}>
          {hosts.map((b, i) => {
            const on = host === b.sourceId
            return (
              <Pressable
                key={b.key}
                onPress={() => {
                  setPicked(b.sourceId)
                  setError(null)
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                style={({ pressed }) => [styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
              >
                <View style={[styles.radio, { borderColor: on ? p.primary : p.secondary, borderWidth: on ? 6 : 2 }]} />
                <BotAvatar logo={b.logo} icon={b.icon} seed={b.key} name={b.name} framework={b.type} accent={b.color} size={32} />
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={{ color: p.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{b.name}</Text>
                  <Text style={{ color: p.secondary, fontSize: 12, marginTop: 1 }}>{statusWord(b.status)}</Text>
                </View>
              </Pressable>
            )
          })}
        </View>
        <Text style={[styles.help, { color: p.secondary }]}>{t('files.hostHelp')}</Text>
        {error ? <Banner text={error} /> : null}
        <Pressable
          onPress={make}
          disabled={busy}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, { backgroundColor: p.primary, opacity: busy ? 0.6 : pressed ? 0.85 : 1 }]}
        >
          <Text style={{ color: p.onPrimary, fontSize: 16, fontWeight: '600' }}>{busy ? t('files.making') : t('files.make')}</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  label: { fontSize: 12, fontWeight: '600', letterSpacing: 0.4, textTransform: 'uppercase', marginTop: 20, marginBottom: 6, marginHorizontal: 32 },
  input: { marginHorizontal: 16, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  group: { marginHorizontal: 16, borderRadius: 12, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  radio: { width: 20, height: 20, borderRadius: 10, marginRight: 12 },
  help: { fontSize: 13, lineHeight: 18, marginHorizontal: 32, marginTop: 8 },
  button: { marginHorizontal: 16, marginTop: 20, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
})
