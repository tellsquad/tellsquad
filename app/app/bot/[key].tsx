import { LogoEditor } from '../../src/LogoEditor'
import { rightClick } from '../../src/rightClick'
import { useEffect, useRef, useState } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { Alert } from '../../src/notice'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { ActionSheet } from '../../src/ActionSheet'
import { AddSubBot } from '../../src/AddSubBot'
import { onSubBotAdded, usePendingSubBots } from '../../src/pendingSubBots'
import { PendingSubBotRow } from '../../src/SubBotProgress'
import { useApi } from '../../src/auth'
import { isMuted, statusWord } from '../../src/chatList'
import { DesktopSubShell } from '../../src/DesktopShell'
import { errorMessage, useLoad, useNow } from '../../src/hooks'
import { API_BASE_URL } from '../../src/config'
import { openBot } from '../../src/navigation'
import { parentOf, subBotsOf } from '../../src/subBots'
import { TYPE_LABELS, usePalette } from '../../src/theme'
import { toast } from '../../src/toast'
import { BotAvatar, Banner, SmallButton, mutedUntilLabel } from '../../src/ui'
import type { InboxBot, PushRule } from '../../src/types'
import { t } from '../../src/i18n'
import type { MessageKey } from '../../src/locales/en'

const RULES: { value: PushRule; label: MessageKey; explain: MessageKey }[] = [
  { value: 'always', label: 'bot.ruleAlways', explain: 'bot.ruleAlwaysExplain' },
  { value: 'urgent_only', label: 'bots.ruleUrgent', explain: 'bot.ruleUrgentExplain' },
  { value: 'never', label: 'bot.ruleNever', explain: 'bot.ruleNeverExplain' },
]

export default function BotPage() {
  const { key, rename } = useLocalSearchParams<{ key: string; rename?: string }>()
  const api = useApi()
  const p = usePalette()
  const now = useNow()
  const insets = useSafeAreaInsets()
  const { data, setData, error, reload } = useLoad(() => api.bots(), { cacheKey: 'bots' })
  const pendingAll = usePendingSubBots()
  useEffect(() => onSubBotAdded(() => void reload()), [reload])
  const bot = data?.bots.find((b) => b.key === key)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [addingSub, setAddingSub] = useState(false)
  // Opened from "Name your bots": straight into the name field, once.
  const askedName = useRef(false)
  useEffect(() => {
    if (rename === '1' && bot && !bot.subBot && !askedName.current) {
      askedName.current = true
      setRenaming(bot.name)
    }
  }, [rename, bot])

  const patch = (change: Partial<InboxBot>) =>
    setData((d) => (d ? { ...d, bots: d.bots.map((b) => (b.key === key ? { ...b, ...change } : b)) } : d))

  if (!bot) {
    return (
      <View style={{ flex: 1, backgroundColor: p.groupedBg }}>
        {error ? <Banner text={error} /> : data ? <Banner text={t('bot.gone')} /> : null}
      </View>
    )
  }

  const setRule = async (rule: PushRule) => {
    const prev = bot.pushRule
    patch({ pushRule: rule })
    try {
      await api.setPushRule({ sourceType: bot.sourceType, sourceId: bot.sourceId, rule })
    } catch (e) {
      patch({ pushRule: prev })
      Alert.alert(t('bot.saveFailed'), errorMessage(e))
    }
  }

  const mute = async (minutes: number) => {
    try {
      const { mutedUntil } = await api.setPushRule({ sourceType: bot.sourceType, sourceId: bot.sourceId, muteMinutes: minutes })
      patch({ mutedUntil })
      toast(minutes ? t('chats.muted') : t('chats.unmuted'))
    } catch (e) {
      Alert.alert(minutes ? t('chats.muteFailed') : t('chats.unmuteFailed'), errorMessage(e))
    }
  }

  const saveName = async () => {
    const name = renaming?.trim() ?? ''
    setRenaming(null)
    if (name === bot.name) return
    try {
      await api.renameBot(bot.key, name)
      // An emptied label goes back to the server's default name.
      setData(await api.bots())
      toast(t('bot.renamed'))
    } catch (e) {
      Alert.alert(t('bot.renameFailed'), errorMessage(e))
    }
  }

  const remove = async () => {
    try {
      await api.deleteInboxBot(bot.sourceId)
      setData((d) => (d ? { ...d, bots: d.bots.filter((b) => b.key !== bot.key) } : d))
      router.back()
    } catch (e) {
      Alert.alert(t('bot.deleteFailed'), errorMessage(e))
    }
  }

  const external = bot.type === 'inbox_bot'
  const hostsSubBots = (bot.type === 'hermes' || bot.type === 'openclaw') && !bot.subBot
  const subs = hostsSubBots ? subBotsOf(data?.bots ?? [], bot) : []
  const pending = hostsSubBots ? pendingAll.filter((x) => x.parentKey === bot.key) : []
  const parent = bot.subBot ? parentOf(data?.bots ?? [], bot) : undefined
  const muted = isMuted(bot, now)
  const canRename = !bot.subBot
  return (
    <DesktopSubShell active="contacts" title={bot.name} backHref="/bots">
    <ScrollView style={{ flex: 1, backgroundColor: p.groupedBg }} contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
      <View style={styles.head}>
        <BotAvatar logo={bot.logo} icon={bot.icon} seed={bot.key} name={bot.name} framework={bot.type} accent={bot.color} size={56} />
        <LogoEditor chatKey={bot.key} logo={bot.logo} onSaved={logo => patch({ logo })} />
        <Pressable
          onPress={canRename ? () => setRenaming(bot.name) : undefined}
          disabled={!canRename}
          accessibilityRole="button"
          accessibilityLabel={t('bot.rename', { name: bot.name })}
          style={styles.nameRow}
        >
          <Text style={[styles.name, { color: p.text }]} numberOfLines={2}>
            {bot.name}
          </Text>
          {canRename ? <Ionicons name="pencil" size={15} color={p.secondary} style={{ marginLeft: 6 }} /> : null}
        </Pressable>
        <Text style={{ color: p.secondary, fontSize: 13.5, marginTop: 1 }}>
          {external ? t(bot.webhookUrl ? 'bot.ownConnected' : 'bot.ownNotConnected') : bot.status ? t('bot.typeStatus', { type: TYPE_LABELS[bot.type], status: statusWord(bot.status) }) : TYPE_LABELS[bot.type]}
        </Text>
        {parent ? (
          <Pressable onPress={() => router.push({ pathname: '/bot/[key]', params: { key: parent.key } })} accessibilityRole="link" hitSlop={6}>
            <Text style={{ color: p.primary, fontSize: 13.5, marginTop: 2 }} numberOfLines={1}>
              {t('bot.subBotIn', { name: parent.name })}
            </Text>
          </Pressable>
        ) : null}
        <SmallButton
          label={bot.type === 'coding_workspace' && !bot.chattable ? t('bot.openWorkspace') : t('bot.openChat')}
          primary
          onPress={() => openBot(bot)}
          style={{ marginRight: 0, marginTop: 10, paddingHorizontal: 20, paddingVertical: 8 }}
        />
      </View>

      {hostsSubBots ? (
        <>
          <Text style={[styles.section, { color: p.secondary }]}>{t('bot.subBots')}</Text>
          <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
            {subs.map((sb, i) => (
              <Pressable
                key={sb.key}
                onPress={() => openBot(sb)}
                onLongPress={() => router.push({ pathname: '/bot/[key]', params: { key: sb.key } })} {...rightClick(() => router.push({ pathname: '/bot/[key]', params: { key: sb.key } }))}
                accessibilityRole="button"
                accessibilityLabel={t('bot.chatWith', { name: sb.name })}
                style={({ pressed }) => [styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
              >
                <BotAvatar logo={sb.logo} icon={sb.icon} seed={sb.key} name={sb.name} framework={sb.type} accent={sb.color} size={30} />
                <Text style={{ color: p.text, fontSize: 16, flex: 1, marginLeft: 12 }} numberOfLines={1}>
                  {sb.name}
                </Text>
                <Ionicons name="chatbubble-outline" size={17} color={p.primary} />
              </Pressable>
            ))}
            {pending.map((x, i) => (
              <PendingSubBotRow
                key={x.id}
                pending={x}
                bots={data?.bots ?? []}
                style={[{ paddingLeft: 14 }, (subs.length > 0 || i > 0) && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}
              />
            ))}
            <Pressable
              onPress={() => setAddingSub(true)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, subs.length + pending.length > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }, pressed && { backgroundColor: p.chip }]}
            >
              <Ionicons name="add-circle-outline" size={24} color={p.primary} style={{ width: 30, textAlign: 'center' }} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ color: p.primary, fontSize: 16 }}>{t('bots.addSubTitle')}</Text>
                {subs.length === 0 ? (
                  <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2, lineHeight: 18 }}>
                    {t('bot.addSubInner')}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          </View>
        </>
      ) : null}

      <Text style={[styles.section, { color: p.secondary }]}>{t('settings.notifications')}</Text>
      <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
        {RULES.map((r, i) => {
          const on = bot.pushRule === r.value
          return (
            <Pressable
              key={r.value}
              onPress={() => !on && void setRule(r.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: p.text, fontSize: 16 }}>{t(r.label)}</Text>
                <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2, lineHeight: 18 }}>{t(r.explain)}</Text>
              </View>
              {on ? <Ionicons name="checkmark" size={22} color={p.primary} style={{ marginLeft: 10 }} /> : null}
            </Pressable>
          )
        })}
        <View style={[styles.row, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth, flexWrap: 'wrap', gap: 8 }]}>
          {muted ? (
            <>
              <Text style={{ color: p.text, fontSize: 16, flex: 1 }}>{mutedUntilLabel(bot.mutedUntil, now)}</Text>
              <SmallButton label={t('chats.unmute')} onPress={() => void mute(0)} style={{ marginTop: 0, marginRight: 0 }} />
            </>
          ) : (
            <>
              <Text style={{ color: p.text, fontSize: 16, marginRight: 'auto' }}>{t('bot.muteFor')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <SmallButton label={t('bot.1h')} onPress={() => void mute(60)} style={{ marginTop: 0, marginRight: 0 }} />
                <SmallButton label={t('bot.8h')} onPress={() => void mute(480)} style={{ marginTop: 0, marginRight: 0 }} />
                <SmallButton label={t('bot.1w')} onPress={() => void mute(10080)} style={{ marginTop: 0, marginRight: 0 }} />
              </View>
            </>
          )}
        </View>
      </View>

      {external ? null : (
        <>
          <Text style={[styles.section, { color: p.secondary }]}>{t('bot.more')}</Text>
          <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
            <Pressable
              onPress={() => void WebBrowser.openBrowserAsync(`${API_BASE_URL}/dashboard`)}
              accessibilityRole="link"
              style={styles.row}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: p.primary, fontSize: 16 }}>{t('bot.manage')}</Text>
                <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }}>{t('bot.manageSub')}</Text>
              </View>
              <Ionicons name="open-outline" size={18} color={p.secondary} />
            </Pressable>
          </View>
        </>
      )}

      {external ? (
        <>
          <Text style={[styles.section, { color: p.secondary }]}>{t('bot.connection')}</Text>
          <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
            <View style={styles.row}>
              <Text style={{ color: p.secondary, fontSize: 15, flex: 1 }}>{t('bot.apiKey')}</Text>
              <Text style={{ color: p.text, fontSize: 15 }}>{bot.keyPrefix ?? 'ibk_'}…</Text>
            </View>
            {bot.webhookUrl ? null : (
              <Pressable
                onPress={() => router.push({ pathname: '/new-bot', params: { connect: bot.sourceId, name: bot.name } })}
                accessibilityRole="button"
                style={[styles.row, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}
              >
                <Text style={{ color: p.primary, fontSize: 16 }}>{t('bot.connectGrok')}</Text>
              </Pressable>
            )}
            <Pressable onPress={() => setConfirmDelete(true)} accessibilityRole="button" style={[styles.row, { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
              <Text style={{ color: p.danger, fontSize: 16 }}>{t('bot.delete')}</Text>
            </Pressable>
          </View>
        </>
      ) : null}
      {/* Clear of the system navigation bar, so the last row is never under it. */}
      <View style={{ height: 32 + insets.bottom }} />
      {hostsSubBots ? <AddSubBot visible={addingSub} parents={[bot]} bots={data?.bots ?? []} onClose={() => setAddingSub(false)} /> : null}
      <ActionSheet
        visible={confirmDelete}
        title={t('bot.deleteTitle', { name: bot.name })}
        subtitle={t('bot.deleteSub')}
        options={[
          { label: t('common.delete'), icon: 'trash-outline', danger: true, onPress: () => void remove() },
          { label: t('common.cancel'), icon: 'close', onPress: () => undefined },
        ]}
        onClose={() => setConfirmDelete(false)}
      />
      <Modal visible={renaming !== null} transparent animationType="fade" onRequestClose={() => setRenaming(null)}>
        <View style={styles.dim}>
          <View style={[styles.dialog, { backgroundColor: p.card }]}>
            <Text style={{ color: p.text, fontSize: 17, fontWeight: '600' }}>{t('bot.renameTitle')}</Text>
            <TextInput
              value={renaming ?? ''}
              onChangeText={setRenaming}
              autoFocus
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={() => void saveName()}
              placeholder={external ? t('bot.nameExternal') : t('bot.nameDefault')}
              placeholderTextColor={p.secondary}
              style={[styles.input, { color: p.text, backgroundColor: p.input }]}
            />
            <View style={styles.dialogButtons}>
              <SmallButton label={t('common.cancel')} onPress={() => setRenaming(null)} style={{ marginTop: 0 }} />
              <SmallButton
                label={t('common.save')}
                primary
                disabled={external && !renaming?.trim()}
                onPress={() => void saveName()}
                style={{ marginTop: 0, marginRight: 0 }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
    </DesktopSubShell>
  )
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', paddingTop: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8, paddingHorizontal: 32 },
  name: { fontSize: 20, fontWeight: '700', flexShrink: 1 },
  dim: { flex: 1, justifyContent: 'center', padding: 28, backgroundColor: 'rgba(0,0,0,0.4)' },
  dialog: { borderRadius: 16, padding: 18 },
  input: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, marginTop: 12 },
  dialogButtons: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 14 },
  section: { fontSize: 12, fontWeight: '600', letterSpacing: 0.4, textTransform: 'uppercase', marginTop: 14, marginBottom: 5, marginHorizontal: 28 },
  group: { marginHorizontal: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 9 },
})
