import { useEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, Stack, useLocalSearchParams, usePreventRemove } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import { ActionSheet } from '../src/ActionSheet'
import { useApi } from '../src/auth'
import { API_BASE_URL } from '../src/config'
import { errorMessage } from '../src/hooks'
import { curlExample, grokRoutinePrompt } from '../src/format'
import { usePalette } from '../src/theme'
import { setUpdateHold } from '../src/updateHold'
import { Banner, SmallButton } from '../src/ui'
import type { CreatedInboxBot } from '../src/types'
import { t } from '../src/i18n'
import type { MessageKey } from '../src/locales/en'

type Kind = 'webhook' | 'grok'
type ScrollHandle = ComponentRef<typeof ScrollView>

const KINDS: { value: Kind; label: MessageKey }[] = [
  { value: 'webhook', label: 'newBot.kindWebhook' },
  { value: 'grok', label: 'newBot.kindGrok' },
]

export default function NewBot() {
  // From the Bots tab: an existing bot still waiting for its Grok Bot routine.
  const params = useLocalSearchParams<{ connect?: string; name?: string }>()
  // A new bot's key and secret are shown only once, and copying them means leaving
  // the app: no update restart while this screen is open.
  useEffect(() => {
    setUpdateHold('new-bot', true)
    return () => setUpdateHold('new-bot', false)
  }, [])
  const api = useApi()
  const p = usePalette()
  const [kind, setKind] = useState<Kind>('webhook')
  const [name, setName] = useState('')
  const [webhookUrl, setWebhookUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<CreatedInboxBot | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const scroll = useRef<ScrollHandle>(null)

  // Step 1's message is the only copy of the bot's key: leaving before Connect loses it.
  const [connected, setConnected] = useState(false)
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  const allowLeaving = usePreventRemove(created !== null && kind === 'grok' && !connected, ({ repeat }) => {
    setLeaving(() => repeat)
  })

  const create = async () => {
    if (!name.trim()) {
      setError(t('newBot.nameRequired'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      setCreated(await api.createInboxBot({ name: name.trim(), webhookUrl: kind === 'webhook' ? webhookUrl.trim() || null : null }))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const copy = async (label: string, value: string) => {
    await Clipboard.setStringAsync(value)
    setCopied(label)
  }

  if (params.connect) {
    return (
      <FormPage scroll={scroll}>
        <Stack.Screen options={{ title: t('newBot.connectGrokTitle') }} />
        <Text style={[styles.h, { color: p.text }]}>{t('newBot.connectName', { name: params.name ?? t('newBot.thisBot') })}</Text>
        <GrokConnect botId={params.connect} scroll={scroll} />
      </FormPage>
    )
  }

  if (created && kind === 'grok') {
    const prompt = grokRoutinePrompt(API_BASE_URL, created.apiKey)
    return (
      <FormPage scroll={scroll}>
        <Stack.Screen options={{ title: t('newBot.connectGrokTitle'), gestureEnabled: false }} />
        <Text style={[styles.h, { color: p.text }]}>{t('newBot.connectName', { name: created.bot.name })}</Text>
        <Banner tone="error" text={t('newBot.keyOnceBanner')} />
        <Text style={[styles.label, { color: p.secondary }]}>{t('newBot.step1')}</Text>
        <Text style={[styles.help, { color: p.secondary }]}>{t('newBot.step1Help')}</Text>
        <Text selectable style={[styles.mono, { color: p.text, backgroundColor: p.card, borderColor: p.border, fontSize: 12 }]}>
          {prompt}
        </Text>
        <SmallButton label={copied === 'prompt' ? t('common.copied') : t('newBot.copyMessage')} primary onPress={() => void copy('prompt', prompt)} style={{ alignSelf: 'flex-start' }} />
        <GrokConnect botId={created.bot.id} step2 scroll={scroll} onConnected={() => {
            setConnected(true)
            allowLeaving()
          }} />
        <ActionSheet
          visible={leaving !== null}
          title={t('newBot.leaveTitle')}
          subtitle={t('newBot.leaveSub')}
          options={[
            {
              label: t('newBot.leave'),
              icon: 'exit-outline',
              danger: true,
              onPress: () => {
                setConnected(true)
                leaving?.()
              },
            },
            { label: t('newBot.stay'), icon: 'close', onPress: () => undefined },
          ]}
          onClose={() => setLeaving(null)}
        />
      </FormPage>
    )
  }

  if (created) {
    const curl = curlExample(API_BASE_URL, created.apiKey)
    return (
      <ScrollView style={{ backgroundColor: p.groupedBg }} contentContainerStyle={{ padding: 16 }}>
        <Text style={[styles.h, { color: p.text }]}>{t('newBot.ready', { name: created.bot.name })}</Text>
        <Banner tone="error" text={t('newBot.apiKeyBanner')} />
        <Text style={[styles.label, { color: p.secondary }]}>{t('newBot.apiKey')}</Text>
        <Text selectable style={[styles.mono, { color: p.text, backgroundColor: p.card, borderColor: p.border }]}>
          {created.apiKey}
        </Text>
        <SmallButton label={copied === 'key' ? t('common.copied') : t('newBot.copyKey')} primary onPress={() => void copy('key', created.apiKey)} style={{ alignSelf: 'flex-start' }} />
        {created.bot.webhookUrl ? (
          <>
            <Text style={[styles.label, { color: p.secondary }]}>{t('newBot.webhookSecret')}</Text>
            <Text selectable style={[styles.mono, { color: p.text, backgroundColor: p.card, borderColor: p.border }]}>
              {created.webhookSecret}
            </Text>
            <SmallButton label={copied === 'secret' ? t('common.copied') : t('newBot.copySecret')} onPress={() => void copy('secret', created.webhookSecret)} style={{ alignSelf: 'flex-start' }} />
          </>
        ) : null}
        <Text style={[styles.label, { color: p.secondary }]}>{t('newBot.sendAlert')}</Text>
        <Text selectable style={[styles.mono, { color: p.text, backgroundColor: p.card, borderColor: p.border, fontSize: 12 }]}>
          {curl}
        </Text>
        <SmallButton label={copied === 'curl' ? t('common.copied') : t('newBot.copyExample')} onPress={() => void copy('curl', curl)} style={{ alignSelf: 'flex-start' }} />
        <Text style={{ color: p.secondary, fontSize: 13, marginTop: 12, lineHeight: 18 }}>
          {t('newBot.priorityHelp')}
        </Text>
        <SmallButton label={t('common.done')} primary onPress={() => router.back()} style={{ alignSelf: 'stretch', alignItems: 'center', marginTop: 24, paddingVertical: 12 }} />
      </ScrollView>
    )
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior="padding">
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        <Text style={{ color: p.secondary, fontSize: 14, lineHeight: 20, marginBottom: 8 }}>
          {kind === 'grok'
            ? t('newBot.introGrok')
            : t('newBot.introWebhook')}
        </Text>
        <View style={[styles.segment, { backgroundColor: p.chip }]}>
          {KINDS.map((k) => {
            const on = kind === k.value
            return (
              <Pressable
                key={k.value}
                onPress={() => setKind(k.value)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.segItem, on && { backgroundColor: p.segmentOn }]}
              >
                <Text style={{ color: on ? p.text : p.secondary, fontSize: 14, fontWeight: on ? '600' : '400' }}>{t(k.label)}</Text>
              </Pressable>
            )
          })}
        </View>
        <Text style={[styles.label, { color: p.secondary }]}>{t('newBot.name')}</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={kind === 'grok' ? t('newBot.nameGrokPlaceholder') : t('newBot.nameWebhookPlaceholder')}
          placeholderTextColor={p.secondary}
          maxLength={60}
          style={[styles.input, { color: p.text, backgroundColor: p.card, borderColor: p.border }]}
        />
        {kind === 'webhook' ? (
          <>
            <Text style={[styles.label, { color: p.secondary }]}>{t('newBot.webhookUrl')}</Text>
            <TextInput
              value={webhookUrl}
              onChangeText={setWebhookUrl}
              placeholder="https://example.com/tellsquad"
              placeholderTextColor={p.secondary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[styles.input, { color: p.text, backgroundColor: p.card, borderColor: p.border }]}
            />
          </>
        ) : null}
        {error ? <Banner text={error} /> : null}
        <View style={{ marginTop: 12 }}>
          <SmallButton
            label={busy ? t('newBot.creating') : t('newBot.create')}
            primary
            onPress={create}
            disabled={busy}
            style={{ alignSelf: 'stretch', alignItems: 'center', paddingVertical: 12 }}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

/** A form page whose fields stay above the keyboard and clear of the navigation bar. */
function FormPage({ scroll, children }: { scroll: RefObject<ScrollHandle | null>; children: ReactNode }) {
  const p = usePalette()
  const insets = useSafeAreaInsets()
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior="padding" keyboardVerticalOffset={insets.top + 56}>
      <ScrollView ref={scroll} contentContainerStyle={{ padding: 16, paddingBottom: 32 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

/** Paste a routine's webhook address and key: messages typed in the chat then reach it. */
function GrokConnect({
  botId,
  step2,
  scroll,
  onConnected,
}: {
  botId: string
  step2?: boolean
  scroll: RefObject<ScrollHandle | null>
  onConnected?: () => void
}) {
  const api = useApi()
  const p = usePalette()
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async () => {
    if (!url.trim() || !key.trim()) {
      setError(t('newBot.pasteBoth'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.connectInboxBot(botId, { webhookUrl: url.trim(), webhookKey: key.trim() })
      onConnected?.()
      router.back()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  // Once the keyboard is up, bring the fields and the button above it.
  const showFields = () => setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 300)

  return (
    <>
      <Text style={[styles.label, { color: p.secondary }]}>{step2 ? t('newBot.step2') : t('newBot.pasteDetails')}</Text>
      <Text style={[styles.help, { color: p.secondary }]}>
        {t('newBot.routineHelp')}
      </Text>
      <Text style={[styles.label, { color: p.secondary }]}>{t('newBot.postTo')}</Text>
      <TextInput
        value={url}
        onChangeText={(v) => {
          setUrl(v)
          setError(null)
        }}
        onFocus={showFields}
        placeholder="https://api2.cursor.sh/automations/webhook/..."
        placeholderTextColor={p.secondary}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={[styles.input, { color: p.text, backgroundColor: p.card, borderColor: p.border }]}
      />
      <Text style={[styles.label, { color: p.secondary }]}>{t('newBot.key')}</Text>
      <TextInput
        value={key}
        onChangeText={(v) => {
          setKey(v)
          setError(null)
        }}
        onFocus={showFields}
        placeholder="crsr_..."
        placeholderTextColor={p.secondary}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        style={[styles.input, { color: p.text, backgroundColor: p.card, borderColor: p.border }]}
      />
      {error ? <Banner text={error} /> : null}
      <SmallButton
        label={busy ? t('newBot.connecting') : t('newBot.connect')}
        primary
        onPress={connect}
        disabled={busy}
        style={{ alignSelf: 'stretch', alignItems: 'center', marginTop: 16, paddingVertical: 12 }}
      />
    </>
  )
}

const styles = StyleSheet.create({
  segment: { flexDirection: 'row', borderRadius: 9, padding: 2, marginTop: 8 },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 7 },
  h: { fontSize: 22, fontWeight: '700', marginBottom: 8 },
  help: { fontSize: 14, lineHeight: 20, marginBottom: 8 },
  label: { fontSize: 13, marginTop: 18, marginBottom: 6 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  mono: { fontFamily: Platform.select({ ios: 'Courier', default: 'monospace' }), borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 12, fontSize: 14 },
})
