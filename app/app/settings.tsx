import { useCallback, useEffect, useRef, useState } from 'react'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AppState, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { toast } from '../src/toast'
import { AgentConnections } from '../src/AgentConnections'
import { ActionSheet } from '../src/ActionSheet'
import { useApi, useAuth } from '../src/auth'
import { DesktopSubShell, useDesktopRail } from '../src/DesktopShell'
import { usePushRetry, usePushStatus } from '../src/PushProvider'
import { pushNotice, turnOnPush } from '../src/push'
import { applyKeepalive, keepaliveAvailable, keepaliveWanted, setKeepaliveChoice } from '../src/keepalive'
import { InboxKeepalive } from '../modules/inbox-keepalive'
import { useAppUpdates } from '../src/UpdatesProvider'
import { errorMessage, useLoad } from '../src/hooks'
import { isHhMm } from '../src/format'
import { setThemePreference, setUse24Hour, use24HourClock, useThemePreference, type ThemePreference } from '../src/preferences'
import { deviceTimeZone, effectiveTimeZone, setAppTimeZone } from '../src/timeZone'
import { usePalette } from '../src/theme'
import { API_BASE_URL } from '../src/config'
import { SmallButton, formatTimeInput } from '../src/ui'
import type { QuietSettings } from '../src/types'
import { LANGUAGES, languageChoice, languageName, phoneLanguage, setLanguage, t, type LanguageChoice } from '../src/i18n'
import type { MessageKey } from '../src/locales/en'

export default function Settings() {
  const api = useApi()
  const { signOut } = useAuth()
  const p = usePalette()
  const pushStatus = usePushStatus()
  const retryPush = usePushRetry()
  const me = useLoad(() => api.me())

  const [agents, setAgents] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const confirmSignOut = () => setSigningOut(true)

  const insets = useSafeAreaInsets()
  const desktop = useDesktopRail()
  // The Mac app has no phone push to report on: it shows Mac notifications while it is open.
  const notice = Platform.OS === 'web' ? null : pushStatus === 'error' ? t('settings.pushError') : pushNotice(pushStatus)

  const themePref = useThemePreference()
  const themeOptions: { value: ThemePreference; label: MessageKey }[] = [
    { value: 'system', label: 'settings.themeSystem' },
    { value: 'light', label: 'settings.themeLight' },
    { value: 'dark', label: 'settings.themeDark' },
  ]

  const accountSection = (
    <>
      <Text style={[styles.section, { color: p.secondary, marginTop: 12 }]}>{t('settings.account')}</Text>
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
        <View style={[styles.botRow, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: p.secondary, fontSize: 12.5 }}>{t('settings.signedInAs')}</Text>
            <Text style={{ color: p.text, fontSize: 15.5, fontWeight: '600', marginTop: 1 }} numberOfLines={1}>{me.data?.user.email ?? me.data?.user.name ?? '…'}</Text>
          </View>
          <Pressable
            onPress={confirmSignOut}
            accessibilityRole="button"
            style={({ pressed }) => [styles.signOutPill, { borderColor: p.urgentBorder, backgroundColor: pressed ? p.urgentBg : p.card }]}
          >
            <Ionicons name="log-out-outline" size={15} color={p.danger} />
            <Text style={{ color: p.danger, fontSize: 13.5, fontWeight: '600' }}>{t('settings.signOut')}</Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" onPress={() => setAgents(true)} style={[styles.linkRow, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
          <Ionicons name="git-network-outline" size={19} color={p.primary} />
          <Text style={{ color: p.text, fontSize: 15.5, flex: 1, marginHorizontal: 12 }}>{t('mcp.title')}</Text>
          <Ionicons name="chevron-forward" size={17} color={p.secondary} />
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/blocked')} style={[styles.linkRow, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
          <Ionicons name="ban-outline" size={19} color={p.primary} />
          <Text style={{ color: p.text, fontSize: 15.5, flex: 1, marginHorizontal: 12 }}>{t('block.title')}</Text>
          <Ionicons name="chevron-forward" size={17} color={p.secondary} />
        </Pressable>
        {agents && <AgentConnections source={{ api }} close={() => setAgents(false)} />}
      </View>
    </>
  )

  const appearanceSection = (
    <>
      <Text style={[styles.section, { color: p.secondary }]}>{t('wall.appearance')}</Text>
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
        <View style={styles.botRow}>
          <Text style={{ color: p.text, fontSize: 14.5, fontWeight: '600', marginBottom: 6 }}>{t('settings.themeLabel')}</Text>
          <View style={[styles.segmented, { backgroundColor: p.chip }]} accessibilityRole="radiogroup" accessibilityLabel={t('settings.themeLabel')}>
            {themeOptions.map((opt) => {
              const on = themePref === opt.value
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => setThemePreference(opt.value)}
                  accessibilityRole="radio"
                  aria-checked={on}
                  accessibilityState={Platform.OS === 'web' ? undefined : { checked: on }}
                  style={[styles.segmentBtn, on && { backgroundColor: p.segmentOn, boxShadow: '0 1px 2px rgba(0,0,0,0.08)' }]}
                >
                  <Text style={{ color: on ? p.text : p.secondary, fontSize: 13.5, fontWeight: on ? '700' : '500' }}>{t(opt.label)}</Text>
                </Pressable>
              )
            })}
          </View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('wall.title')} onPress={() => router.push('/chat-background')} style={[styles.linkRow, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
          <Ionicons name="image-outline" size={19} color={p.primary} />
          <Text style={{ color: p.text, fontSize: 15.5, flex: 1, marginHorizontal: 12 }}>{t('wall.title')}</Text>
          <Ionicons name="chevron-forward" size={17} color={p.secondary} />
        </Pressable>
      </View>
    </>
  )

  const aboutSection = (
    <>
      <Text style={[styles.section, { color: p.secondary }]}>{t('settings.about')}</Text>
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
        {ABOUT_LINKS.map((l, i) => (
          <Pressable
            key={l.url}
            onPress={() => void (l.url.startsWith('mailto:') ? Linking.openURL(l.url) : WebBrowser.openBrowserAsync(`${API_BASE_URL}${l.url}`)).catch(() => undefined)}
            accessibilityRole="link"
            style={({ pressed }) => [
              styles.linkRow,
              i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth },
              pressed && { backgroundColor: p.chip },
            ]}
          >
            <Ionicons name={l.icon} size={19} color={p.secondary} />
            <Text style={{ color: p.text, fontSize: 15.5, flex: 1, marginLeft: 12 }}>{t(l.label)}</Text>
            <Ionicons name="open-outline" size={16} color={p.secondary} />
          </Pressable>
        ))}
      </View>
    </>
  )

  return (
    <DesktopSubShell active="settings" title={t('common.settings')} backHref="/">
    {/* Bottom inset: the last button sat under the phone's navigation bar. */}
    <ScrollView
      style={{ flex: 1, backgroundColor: p.groupedBg }}
      contentContainerStyle={{ width: '100%', maxWidth: desktop ? 872 : 760, alignSelf: 'center', paddingBottom: insets.bottom + 24 }}
      keyboardShouldPersistTaps="handled"
    >
        {notice ? (
          <View>
            <Text style={[styles.section, { color: p.secondary }]}>{t('settings.notifications')}</Text>
            <View style={[styles.warn, { backgroundColor: p.warnBg, borderColor: p.warnBorder }]}>
              <Ionicons name="warning-outline" size={18} color={p.warnText} style={{ marginTop: 1 }} />
              <Text style={{ color: p.text, fontSize: 14, lineHeight: 19, flex: 1 }}>{notice}</Text>
            </View>
            {pushStatus === 'denied' ? (
              <SmallButton
                label={t('settings.turnOnNotifications')}
                primary
                onPress={() => void turnOnPush().then((r) => r === 'asked' && retryPush(true))}
                style={{ alignSelf: 'flex-start', marginLeft: 16, marginTop: 8 }}
              />
            ) : null}
          </View>
        ) : null}

        {desktop ? (
          <View style={styles.desktopGrid}>
            <View style={styles.desktopCol}>
              {accountSection}
              {appearanceSection}
              <QuietHours />
            </View>
            <View style={styles.desktopCol}>
              <LanguageRow topMargin={12} />
              {aboutSection}
              <AppVersionRow />
            </View>
          </View>
        ) : (
          <>
            {accountSection}
            {appearanceSection}
            <LanguageRow />
            {keepaliveAvailable ? <StayConnected /> : null}
            <QuietHours />
            {aboutSection}
            <AppVersionRow />
            <View style={{ height: 20 }} />
          </>
        )}
      <ActionSheet
        visible={signingOut}
        title={t('settings.signOutTitle')}
        subtitle={t('settings.signOutSubtitle')}
        options={[
          { label: t('settings.signOut'), icon: 'log-out-outline', danger: true, onPress: () => void signOut() },
          { label: t('common.cancel'), icon: 'close', onPress: () => undefined },
        ]}
        onClose={() => setSigningOut(false)}
      />
    </ScrollView>
    </DesktopSubShell>
  )
}

/** Account, help and legal pages live on the website; these open them in the in-app browser. */
const ABOUT_LINKS: { label: MessageKey; url: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { label: 'settings.linkAccount', url: '/dashboard', icon: 'person-circle-outline' },
  { label: 'settings.linkHelp', url: '/faq', icon: 'help-circle-outline' },
  { label: 'settings.linkEmail', url: 'mailto:support@openclawlaunch.com', icon: 'mail-outline' },
  { label: 'settings.linkPrivacy', url: '/privacy', icon: 'shield-checkmark-outline' },
  { label: 'settings.linkTerms', url: '/terms', icon: 'document-text-outline' },
  // The website's Settings page holds Delete account (Google Play requires a way in from the app).
  { label: 'settings.linkDeleteAccount', url: '/settings', icon: 'trash-outline' },
]

function AppVersionRow() {
  const p = usePalette()
  const { label, status, message, progress, downloaded, checkNow, restart, download } = useAppUpdates()
  const checking = status === 'checking'
  return (
    <View style={styles.versionRow}>
      <Text style={{ color: p.secondary, fontSize: 13, textAlign: 'center' }}>{label}</Text>
      {status === 'ready' ? null : (
        <SmallButton
          label={checking ? t('settings.checking') : t('settings.checkUpdates')}
          disabled={checking}
          onPress={() => void checkNow()}
          style={{ alignSelf: 'center', marginRight: 0, marginTop: 8 }}
        />
      )}
      {message ? (
        <Text style={{ color: status === 'error' ? p.danger : p.secondary, fontSize: 13, marginTop: 6, textAlign: 'center' }}>{message}</Text>
      ) : null}
      {status === 'ready' ? <SmallButton label={t('settings.restartNow')} primary onPress={() => void restart()} style={{ alignSelf: 'center', marginRight: 0 }} /> : null}
      {status === 'new-apk' ? (
        <SmallButton
          label={downloaded ? t('updates.install') : progress === null ? t('updates.update') : progress >= 1 ? t('updates.opening') : t('updates.downloading', { percent: Math.round(progress * 100) })}
          primary
          disabled={progress !== null}
          onPress={download}
          style={{ alignSelf: 'center', marginRight: 0, marginTop: 8 }}
        />
      ) : null}
    </View>
  )
}

/** A time in 24-hour HH:MM. Android opens its clock; other platforms type it. */
function TimeField({ value, onChange, label }: { value: string; onChange: (t: string) => void; label: string }) {
  const p = usePalette()
  if (Platform.OS !== 'android') {
    return <TextInput value={value} onChangeText={(t) => onChange(formatTimeInput(t))} accessibilityLabel={label} style={[styles.time, { color: p.text, backgroundColor: p.input }]} keyboardType="number-pad" maxLength={5} />
  }
  const open = () => {
    const [h, m] = value.split(':').map(Number)
    const at = new Date()
    at.setHours(h || 0, m || 0, 0, 0)
    DateTimePickerAndroid.open({
      value: at,
      mode: 'time',
      is24Hour: true,
      onValueChange: (_e, picked) => onChange(`${String(picked.getHours()).padStart(2, '0')}:${String(picked.getMinutes()).padStart(2, '0')}`),
    })
  }
  return (
    <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`${label}, ${value}`} style={{ borderRadius: 8, backgroundColor: p.input }}>
      <Text style={[styles.time, { color: p.text }]}>{value}</Text>
    </Pressable>
  )
}

/** Offered besides the account's and the device's zone; a short list beats a 400-row picker. */
const COMMON_ZONES = [
  'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Asia/Singapore', 'Asia/Kolkata', 'Asia/Dubai',
  'Europe/London', 'Europe/Berlin', 'Europe/Moscow', 'America/New_York', 'America/Chicago',
  'America/Los_Angeles', 'America/Sao_Paulo', 'Australia/Sydney',
]

// Phone makers that stop background apps unless the app is on their own "autostart" list.
const AUTOSTART_MAKERS = /xiaomi|redmi|poco|huawei|honor|oppo|realme|oneplus|vivo|iqoo|meizu/

/**
 * Android: keep one connection open so notifications arrive with the app closed, as Telegram
 * does where Google push is blocked (src/keepalive.ts). Chinese phones also need the app let
 * out of battery saving and onto the maker's autostart list, so both are one tap away.
 */
function StayConnected() {
  const p = usePalette()
  const { getToken, api } = useAuth()
  const pushStatus = usePushStatus()
  const [on, setOn] = useState(() => keepaliveWanted(pushStatus === 'error'))
  const [unrestricted, setUnrestricted] = useState(true)
  const maker = useRef(InboxKeepalive?.maker() ?? '').current
  const refresh = useCallback(() => {
    try {
      setUnrestricted(InboxKeepalive?.ignoringBatteryOptimizations() ?? true)
    } catch {
      setUnrestricted(true)
    }
  }, [])
  useEffect(() => {
    refresh()
    // Back from the phone's settings page: show what was changed there.
    const sub = AppState.addEventListener('change', (st) => st === 'active' && refresh())
    return () => sub.remove()
  }, [refresh])
  const change = (v: boolean) => {
    setOn(v)
    setKeepaliveChoice(v)
    applyKeepalive(getToken(), v)
    if (!v) void api.stopKeepalive().catch(() => undefined)
  }
  const row = { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }
  return (
    <>
      <Text style={[styles.section, { color: p.secondary }]}>{t('keepalive.section')}</Text>
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
        <View style={[styles.botRow, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
          <Text style={{ color: p.text, fontSize: 16, flex: 1, marginRight: 12 }}>{t('keepalive.toggle')}</Text>
          <Switch value={on} onValueChange={change} trackColor={{ true: p.primary, false: p.buttonBorder }} thumbColor={on ? '#ffffff' : p.secondary} ios_backgroundColor={p.buttonBorder} />
        </View>
        {on && !unrestricted ? (
          <Pressable onPress={() => InboxKeepalive?.openBatterySettings()} accessibilityRole="button" style={({ pressed }) => [styles.linkRow, row, pressed && { backgroundColor: p.chip }]}>
            <Ionicons name="battery-charging-outline" size={20} color={p.primary} style={{ marginRight: 10 }} />
            <Text style={{ color: p.primary, fontSize: 16, flex: 1 }}>{t('keepalive.battery')}</Text>
            <Ionicons name="chevron-forward" size={18} color={p.secondary} />
          </Pressable>
        ) : null}
        {on && AUTOSTART_MAKERS.test(maker) ? (
          <Pressable onPress={() => InboxKeepalive?.openAutostartSettings()} accessibilityRole="button" style={({ pressed }) => [styles.linkRow, row, pressed && { backgroundColor: p.chip }]}>
            <Ionicons name="rocket-outline" size={20} color={p.primary} style={{ marginRight: 10 }} />
            <Text style={{ color: p.primary, fontSize: 16, flex: 1 }}>{t('keepalive.autostart')}</Text>
            <Ionicons name="chevron-forward" size={18} color={p.secondary} />
          </Pressable>
        ) : null}
      </View>
      <Text style={[styles.explain, { color: p.secondary }]}>{t(on ? 'keepalive.explainOn' : 'keepalive.explainOff')}</Text>
    </>
  )
}

function QuietHours() {
  const api = useApi()
  const p = usePalette()
  const { data, error: loadError } = useLoad(() => api.settings())
  const [enabled, setEnabled] = useState(false)
  const [start, setStart] = useState('22:00')
  const [end, setEnd] = useState('07:00')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  // The account's zone (times in the app, quiet hours, group reminders), not this device's:
  // a Mac set to another zone used to save its own here.
  const [tz, setTz] = useState<string | null>(() => effectiveTimeZone())
  const [tzOpen, setTzOpen] = useState(false)
  const device = deviceTimeZone()
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (savedTimer.current) clearTimeout(savedTimer.current) }, [])

  // The server's values fill the fields once; after that the fields are the truth and saves follow them.
  const filled = useRef(false)
  useEffect(() => {
    if (!data || filled.current) return
    filled.current = true
    setEnabled(Boolean(data.quietStart && data.quietEnd))
    if (data.quietStart) setStart(data.quietStart)
    if (data.quietEnd) setEnd(data.quietEnd)
    if (data.timezone) setTz(data.timezone)
  }, [data])

  // Every change saves at once, like a phone's own settings: no Save button to forget. One save
  // runs at a time; changes made meanwhile are saved together right after it, newest last.
  const wanted = useRef<{ enabled: boolean; start: string; end: string; tz: string | null } | null>(null)
  const inFlight = useRef(false)
  const save = async (next: { enabled: boolean; start: string; end: string; tz: string | null }) => {
    if (next.enabled && (!isHhMm(next.start) || !isHhMm(next.end))) {
      setMsg({ text: t('settings.quietFormat'), error: true })
      return
    }
    wanted.current = next
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true)
    // Only the newest attempt decides what is shown: an older save that failed is replaced by the newer one.
    let lastError: unknown = null
    while (wanted.current) {
      const cur = wanted.current
      wanted.current = null
      const body: QuietSettings = cur.enabled ? { quietStart: cur.start, quietEnd: cur.end, timezone: cur.tz } : { quietStart: null, quietEnd: null, timezone: cur.tz }
      try {
        const saved = await api.putSettings(body)
        setAppTimeZone(saved.timezone)
        lastError = null
      } catch (e) {
        lastError = e
      }
    }
    inFlight.current = false
    setSaving(false)
    if (lastError) {
      setMsg({ text: errorMessage(lastError), error: true })
      return
    }
    setMsg({ text: t('common.saved'), error: false })
    if (savedTimer.current) clearTimeout(savedTimer.current)
    savedTimer.current = setTimeout(() => setMsg((m) => (m && !m.error ? null : m)), 2000)
  }
  const change = (next: { enabled?: boolean; start?: string; end?: string; tz?: string }) => {
    const all = { enabled: next.enabled ?? enabled, start: next.start ?? start, end: next.end ?? end, tz: next.tz ?? tz }
    setEnabled(all.enabled)
    setStart(all.start)
    setEnd(all.end)
    setTz(all.tz)
    // A time still being typed (iOS) saves once it is a whole HH:MM.
    if (!all.enabled || (isHhMm(all.start) && isHhMm(all.end))) void save(all)
  }

  const is24h = use24HourClock()
  const zones = [...new Set([tz, device, ...COMMON_ZONES].filter((z): z is string => Boolean(z)))]
  return (
    <View>
      <Text style={[styles.section, { color: p.secondary }]}>{t('settings.timeZone')}</Text>
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
        <Pressable
          onPress={() => setTzOpen(true)}
          disabled={!data}
          accessibilityRole="button"
          accessibilityLabel={`${t('settings.timeZone')}, ${tz ?? t('settings.unknown')}`}
          style={({ pressed }) => [styles.linkRow, pressed && { backgroundColor: p.chip }]}
        >
          <Ionicons name="globe-outline" size={20} color={p.secondary} />
          <Text style={{ color: p.text, fontSize: 16, flex: 1, marginLeft: 12 }}>{tz ?? t('settings.unknown')}</Text>
          <Ionicons name="chevron-forward" size={16} color={p.secondary} />
        </Pressable>
        <View style={[styles.botRow, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
          <Text style={{ color: p.text, fontSize: 16 }}>{t('settings.use24Hour')}</Text>
          <Switch value={is24h} onValueChange={setUse24Hour} accessibilityLabel={t('settings.use24Hour')} trackColor={{ true: p.primary, false: p.buttonBorder }} thumbColor={is24h ? '#ffffff' : p.secondary} ios_backgroundColor={p.buttonBorder} {...({ activeThumbColor: '#ffffff' } as object)} />
        </View>
      </View>
      <Text style={[styles.explain, { color: p.secondary }]}>
        {device && tz && device !== tz ? `${t('settings.timeZoneNote')} ${t('settings.timeZoneDevice', { tz: device })}` : t('settings.timeZoneNote')}
      </Text>
      <ActionSheet
        visible={tzOpen}
        title={t('settings.timeZone')}
        subtitle={t('settings.timeZoneNote')}
        options={zones.map((z) => ({
          // Marked in the label, not as a detail line, which the sheet draws in bold.
          label: z === device ? `${z} · ${t('settings.timeZoneThisDevice')}` : z,
          icon: z === tz ? 'checkmark-circle' : 'ellipse-outline',
          onPress: () => {
            if (z !== tz) change({ tz: z })
          },
        }))}
        cancel
        onClose={() => setTzOpen(false)}
      />
      <Text style={[styles.section, { color: p.secondary }]}>{t('settings.quietTitle')}</Text>
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
        <View style={[styles.botRow, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
          <Text style={{ color: p.text, fontSize: 16 }}>{t('settings.quietHours')}</Text>
          <Switch value={enabled} onValueChange={(v) => change({ enabled: v })} disabled={!data} accessibilityLabel={t('settings.quietHours')} trackColor={{ true: p.primary, false: p.buttonBorder }} thumbColor={enabled ? '#ffffff' : p.secondary} ios_backgroundColor={p.buttonBorder} {...({ activeThumbColor: '#ffffff' } as object)} />
        </View>
        {enabled ? (
          <View style={[styles.botRow, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }]}>
            <Text style={{ color: p.secondary, fontSize: 14 }}>{t('settings.quietFrom')}</Text>
            <TimeField value={start} onChange={(t) => change({ start: t })} label={t('settings.quietStart')} />
            <Text style={{ color: p.secondary, fontSize: 14 }}>{t('settings.quietTo')}</Text>
            <TimeField value={end} onChange={(t) => change({ end: t })} label={t('settings.quietEnd')} />
            <Text style={{ color: p.secondary, fontSize: 12, marginLeft: 'auto' }}>{tz ?? t('settings.unknown')}</Text>
          </View>
        ) : null}
        {msg || saving ? (
          <Text style={[styles.botRow, { color: msg?.error ? p.danger : p.secondary, fontSize: 13, paddingTop: 0 }]}>{saving ? t('settings.saving') : msg?.text}</Text>
        ) : !data && loadError ? (
          // The saved hours have not come: the switch stays off limits (a tap would save a guess over them).
          <Text accessibilityLiveRegion="polite" style={[styles.botRow, { color: p.danger, fontSize: 13, paddingTop: 0 }]}>{loadError}</Text>
        ) : null}
      </View>
      <Text style={[styles.explain, { color: p.secondary }]}>
        {t('settings.quietExplain')}
      </Text>
    </View>
  )
}

/** Language: the phone's, or one picked here. Picking restarts the app in it. */
function LanguageRow({ topMargin }: { topMargin?: number }) {
  const p = usePalette()
  const [open, setOpen] = useState(false)
  const current = languageChoice()
  const phone = `${t('settings.languageSystem')} · ${languageName(phoneLanguage())}`
  const choices: { code: LanguageChoice; label: string }[] = [
    { code: 'system', label: phone },
    ...LANGUAGES.map((l) => ({ code: l.code as LanguageChoice, label: l.name })),
  ]
  return (
    <>
      <Text style={[styles.section, { color: p.secondary, textTransform: 'uppercase' }, topMargin !== undefined && { marginTop: topMargin }]}>{t('settings.language')}</Text>
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
        <Pressable
          onPress={() => setOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t('settings.language')}
          style={({ pressed }) => [styles.linkRow, pressed && { backgroundColor: p.chip }]}
        >
          <Ionicons name="language-outline" size={20} color={p.secondary} />
          <Text style={{ color: p.text, fontSize: 16, flex: 1, marginLeft: 12 }}>
            {current === 'system' ? phone : languageName(current)}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={p.secondary} />
        </Pressable>
      </View>
      <ActionSheet
        visible={open}
        title={t('settings.language')}
        subtitle={t('settings.languageNote')}
        options={choices.map((c) => ({
          label: c.label,
          icon: c.code === current ? 'checkmark-circle' : 'ellipse-outline',
          onPress: () => {
            if (c.code !== current && !setLanguage(c.code)) toast(t('bot.saveFailed'))
          },
        }))}
        cancel
        onClose={() => setOpen(false)}
      />
    </>
  )
}

const styles = StyleSheet.create({
  desktopGrid: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 8, paddingTop: 4 },
  desktopCol: { flex: 1, minWidth: 0 },
  section: { fontSize: 12, fontWeight: '600', letterSpacing: 0.4, textTransform: 'uppercase', marginTop: 10, marginBottom: 3, marginHorizontal: 28 },
  group: { marginHorizontal: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  signOutPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 9, borderWidth: 1, flexShrink: 0 },
  segmented: { flexDirection: 'row', borderRadius: 9, padding: 2.5, gap: 3 },
  segmentBtn: { flex: 1, minHeight: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  botRow: { paddingHorizontal: 14, paddingVertical: 7 },
  time: { width: 66, textAlign: 'center', borderRadius: 8, paddingVertical: 4, fontSize: 15 },
  versionRow: { marginHorizontal: 32, marginTop: 16, alignItems: 'center' },
  explain: { fontSize: 12.5, marginHorizontal: 28, marginTop: 3, lineHeight: 16 },
  warn: { flexDirection: 'row', gap: 10, marginHorizontal: 16, padding: 12, borderRadius: 12, borderWidth: 1 },
  linkRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8 },
})
