import { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Modal,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Clipboard from 'expo-clipboard'
import Ionicons from '@expo/vector-icons/Ionicons'
import { usePalette } from './theme'
import { t } from './i18n'
import { API_BASE_URL } from './config'
import { request, serverOrigin, type Room, type Account } from './independent'
import type { Api } from './api'
import { setUpdateHold } from './updateHold'
import { mcpLink, validateAgentResponse, type AgentSetup, type AgentAction, type Agent } from './agentSetup'

type Source = { api: Api } | { session: Account; rooms: Room[] }
type Choice = { id: string; title: string; kind: string; send: boolean; fileReady?: boolean }

export function AgentConnections({ source, close }: { source: Source; close: () => void }) {
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const [bound] = useState(() => ('api' in source ? source.api.session() : null))
  const [targets, setTargets] = useState<Choice[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [manual, setManual] = useState(false)
  const [bulkScope, setBulkScope] = useState(false)
  const [botScope, setBotScope] = useState(false)
  const [supportsFiles, setSupportsFiles] = useState(false)
  const [supportsWithdraw, setSupportsWithdraw] = useState(false)
  const [allowWithdraw, setAllowWithdraw] = useState(false)
  const [allowFiles, setAllowFiles] = useState(false)
  const [custom, setCustom] = useState(false)
  const allBots = botScope && !custom
  const limit = bulkScope ? 100 : 20
  const [onlySendable, setOnlySendable] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<string[]>([])
  // Management belongs only to All my bots. Never carry it into a chat selection.
  const [manageBots, setManageBots] = useState(true)
  const [sendAsMe, setSendAsMe] = useState(false)
  const write = allBots ? manageBots : sendAsMe
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [expanded, setExpanded] = useState('')
  const [confirm, setConfirm] = useState('')
  const [created, setCreated] = useState<AgentSetup>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const [ready, setReady] = useState(false)
  const lock = useRef(false)
  const launch = 'api' in source
  const origin = launch ? API_BASE_URL : source.session.origin
  const link = created ? mcpLink(origin, launch) : ''
  const search = query.trim().toLowerCase()
  const filtered = targets.filter((c) => (!onlySendable || c.send) && c.title.toLowerCase().includes(search))
  const pending = filtered.filter((c) => !selected.includes(c.id))
  const hidden = selected.length - (filtered.length - pending.length)
  const overLimit = selected.length + pending.length > limit
  const sendChats = targets.filter((c) => c.send && selected.includes(c.id)).map((c) => c.id)
  const direct = targets.filter((c) => c.kind === 'direct' && sendChats.includes(c.id))
  const hasDirect = !allBots && direct.some((c) => launch || c.fileReady)
  const mixed = sendChats.length !== selected.length
  const canWrite = allBots || (sendChats.length > 0 && (!mixed || bulkScope))
  const canWithdraw = supportsWithdraw && write && canWrite && !allBots && direct.length > 0
  const writeLabel = t(allBots ? 'mcp.manage' : 'mcp.write')
  const sendHint = !selected.length
    ? t('mcp.pickFirst')
    : !sendChats.length
      ? t('mcp.alertsOnly')
      : !canWrite
        ? t('mcp.legacy')
        : t('mcp.eligible', { n: sendChats.length, total: selected.length })
  function select(ids: string[]) {
    setSelected(ids)
    setSendAsMe(false)
    setAllowFiles(false)
    setAllowWithdraw(false)
  }

  async function launchChoices(): Promise<Choice[]> {
    if (!('api' in source) || !bound?.current()) throw Error('Signed out')
    const [bots, contacts] = await Promise.all([
      source.api.bots(),
      source.api.friends?.().catch(() => null),
    ])
    if (!bound.current()) throw Error('Signed out')
    return [
      ...bots.bots.filter((b) => b.type !== 'coding_workspace')
        .map((b) => ({ id: b.key, title: b.name, kind: b.type, send: b.chattable })),
      ...(contacts?.friends ?? []).flatMap((f) =>
        !f.former && f.groupId
          ? [{ id: 'direct:' + f.groupId.toLowerCase(), title: (f.nickname || f.name) + ' (@' + f.handle + ')', kind: 'direct', send: true }]
          : [],
      ),
    ]
  }

  async function manage(data: AgentAction) {
    if (bound && !bound.current()) throw Error('Signed out')
    const result = launch
      ? await source.api.agentAccess(data)
      : await request(source.session, data.action, data)
    if (!validateAgentResponse(data.action, result) || (bound && !bound.current()))
      throw Error('Invalid response')
    return result as AgentSetup & { scopeVersion?: number; supportsFiles?: boolean; supportsWithdraw?: boolean; fileChats?: string[]; agents: Agent[] }
  }
  useEffect(() => {
    let live = true
    setUpdateHold('agent-setup', true)
    async function load() {
      serverOrigin(origin)
      const list = await manage({ action: 'agents', scopeVersion: 2, supportsAllBots: true })
      const scoped = list.scopeVersion === 3
      const choices = launch
        ? scoped && list.agents.every((a) => a.allBots) ? [] : await launchChoices()
        : source.rooms.map((r) => ({ id: r.id, title: r.title, kind: r.kind, send: true,
            fileReady: Array.isArray(list.fileChats) && list.fileChats.includes(r.id) }))
      if (live) {
        setSupportsWithdraw(list.supportsWithdraw === true)
        setSupportsFiles(!launch && list.supportsFiles === true)
        setBotScope(scoped)
        setBulkScope(scoped || list.scopeVersion === 2)
        setAgents(list.agents)
        setTargets(choices)
        setReady(true)
      }
    }
    load()
      .catch(() => {
        if (live) setError(t('error.server'))
      })
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
      setUpdateHold('agent-setup', false)
    }
  }, [attempt])
  async function run(work: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setError('')
    setBusy(true)
    try {
      await work()
    } catch {
      setError(t('error.server'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const copy = async (what: string, value: string) => {
    try {
      if (bound && !bound.current()) throw Error('Signed out')
      if (!(await Clipboard.setStringAsync(value))) throw Error()
      setCopied(what)
    } catch {
      setError(t('error.server'))
    }
  }
  const button = (label: string, press: () => void, disabled = false, primary = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || busy}
      onPress={press}
      style={({ pressed }) => [
        s.btn,
        {
          backgroundColor: primary ? p.primary : p.groupedBg,
          opacity: pressed || disabled || busy ? 0.5 : 1,
        },
      ]}
    >
      <Text
        style={{
          color: primary ? p.onPrimary : p.primary,
          fontSize: 15,
          fontWeight: '600',
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
  const section = [s.section, { color: p.text }]
  const note = [s.note, { color: p.secondary }]
  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={() => {
        if (!busy || !ready) close()
      }}
    >
      <View
        style={{ flex: 1, backgroundColor: p.card, paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <View style={s.frame}>
          <View
            style={[
              s.row,
              { paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: p.border },
            ]}
          >
            <Text style={{ flex: 1, color: p.text, fontSize: 21, fontWeight: '700' }}>{t('mcp.title')}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              disabled={busy && ready}
              onPress={close}
              hitSlop={10}
            >
              <Ionicons name="close" size={26} color={p.text} />
            </Pressable>
          </View>
          <ScrollView
            key={created ? 'setup' : 'select'}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingVertical: 18, gap: 12 }}
          >
            {!created && <Text style={note}>{origin}</Text>}
            {busy && <ActivityIndicator />}
            {!!error && (
              <Text accessibilityRole="alert" style={{ color: p.danger }}>
                {error}
              </Text>
            )}
            {!ready &&
              !busy &&
              button(t('common.retry'), () => {
                setBusy(true)
                setError('')
                setAttempt((n) => n + 1)
              })}
            {ready && (
              <>
                {created ? (
                  <>
                    <Text style={section}>
                      {name.trim() || t('mcp.share')} #{created.id.slice(-6)}
                    </Text>
                    <Text style={note}>{t('mcp.instruction')}</Text>
                    <Text selectable style={[s.code, { color: p.text, backgroundColor: p.groupedBg }]}>
                      {link}
                    </Text>
                    {button(
                      t(copied === 'setup' ? 'common.copied' : 'mcp.copySetup'),
                      () => void copy('setup', link),
                      false,
                      true,
                    )}
                    <Text style={note}>
                      {allBots
                        ? t('mcp.allBots') + ' · ' + t(write ? 'mcp.manage' : 'mcp.read')
                        : write && canWrite
                          ? t('mcp.eligible', { n: sendChats.length, total: selected.length })
                          : t('tabs.chats') + ' · ' + selected.length + ' · ' + t('mcp.read')}
                    </Text>
                    {created.pin && created.until && (
                      <>
                        <Text style={section}>{t('mcp.secret')}</Text>
                        <Text
                          selectable
                          style={{ fontSize: 22, color: p.text, fontWeight: '600', letterSpacing: 1 }}
                        >
                          {created.pin.match(/.{4}/g)?.join(' ')}
                        </Text>
                        <Text style={note}>
                          {t('mcp.pairHint', { origin, date: new Date(created.until).toLocaleTimeString() })}
                        </Text>
                      </>
                    )}
                    <Text style={note}>
                      {t('mcp.until', { date: new Date(created.expires).toLocaleDateString() })}
                    </Text>
                    {created.pin && !manual ? (
                      button(t('mcp.manual'), () => setManual(true))
                    ) : (
                      <>
                        <Text style={note}>{t('mcp.keyHint')}</Text>
                        {button(
                          t(copied === 'key' ? 'common.copied' : 'mcp.copyKey'),
                          () => void copy('key', created.key),
                        )}
                      </>
                    )}
                    {button(t('common.done'), close)}
                  </>
                ) : (
                  <>
                    {!!agents.length && <Text style={section}>{t('mcp.connections')}</Text>}
                    {agents.map((a) => (
                      <View key={a.id} style={{ paddingVertical: 6, gap: 6 }}>
                        <View style={s.row}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ expanded: expanded === a.id }}
                            style={{ flex: 1, gap: 4 }}
                            disabled={busy}
                            onPress={() => setExpanded(expanded === a.id ? '' : a.id)}
                          >
                            <Text style={{ fontSize: 16, color: p.text, fontWeight: '600' }}>{a.label}</Text>
                            <Text style={note}>#{a.id.slice(-6)}</Text>
                            <Text style={note}>
                              {t(a.write ? (a.allBots ? 'mcp.manage' : 'mcp.write') : 'mcp.read')} ·{' '}
                              {t('mcp.until', { date: new Date(a.expires).toLocaleDateString() })}
                            </Text>
                            {(a.files || (launch && a.write && (a.sendChats ?? a.chats).some((id) => id.startsWith('direct:')))) &&
                              <Text style={note}>{t('mcp.files')}</Text>}
                            {a.withdraw && <Text style={note}>{t('mcp.withdraw')}</Text>}
                            <Text style={[note, { color: p.primary }]}>
                              {a.allBots ? t('mcp.allBots') : t('tabs.chats') + ' · ' + a.chats.length}{' '}
                              <Ionicons name={expanded === a.id ? 'chevron-up' : 'chevron-down'} size={14} />
                            </Text>
                          </Pressable>
                          {button(t(confirm === a.id ? 'common.remove' : 'mcp.revoke'), () => {
                            if (confirm !== a.id) {
                              setConfirm(a.id)
                              return
                            }
                            void run(async () => {
                              await manage({ action: 'revokeAgent', id: a.id })
                              setAgents(agents.filter((x) => x.id !== a.id))
                              setConfirm('')
                            })
                          })}
                        </View>
                        {expanded === a.id && a.allBots && <Text style={note}>{t('mcp.botAccess')}</Text>}
                        {expanded === a.id &&
                          a.chats.map((id) => (
                            <View key={id} style={s.row}>
                              <Text style={[note, { flex: 1 }]}>
                                {targets.find((c) => c.id === id)?.title || id}
                              </Text>
                              <Text style={[note, { maxWidth: '50%' }]}>
                                {t(
                                  a.write && (!a.sendChats || a.sendChats.includes(id))
                                    ? 'mcp.write'
                                    : 'mcp.read',
                                )}
                              </Text>
                            </View>
                          ))}
                      </View>
                    ))}
                    <TextInput
                      style={[s.field, { borderColor: p.border, color: p.text }]}
                      maxLength={48}
                      value={name}
                      editable={!busy}
                      placeholder={t('mcp.name')}
                      placeholderTextColor={p.secondary}
                      accessibilityLabel={t('mcp.name')}
                      onChangeText={setName}
                    />
                    {botScope &&
                      button(t(allBots ? 'mcp.choose' : 'mcp.allBots'), () => {
                        if (launch && allBots) {
                          void run(async () => {
                            setTargets(await launchChoices())
                            select([])
                            setCustom(true)
                          })
                        } else {
                          select([])
                          setCustom(!custom)
                        }
                      })}
                    {allBots ? (
                      <>
                        <Text style={section}>{t('mcp.allBots')}</Text>
                        <Text style={note}>{t('mcp.botAccess')}</Text>
                      </>
                    ) : (
                      <>
                        <Text style={section}>
                          {t('mcp.choose')} · {selected.length}/{limit}
                        </Text>
                        <Text style={note}>{t('mcp.readHint')}</Text>
                        {!targets.length && <Text style={note}>{t('access.empty')}</Text>}
                        {targets.length > 6 && (
                          <TextInput
                            style={[s.field, { borderColor: p.border, color: p.text }]}
                            value={query}
                            onChangeText={setQuery}
                            placeholder={t('share.search')}
                            accessibilityLabel={t('share.search')}
                            placeholderTextColor={p.secondary}
                            autoCorrect={false}
                          />
                        )}
                        {!!targets.length && (
                          <View style={[s.row, { flexWrap: 'wrap', justifyContent: 'space-between' }]}>
                            <Pressable
                              accessibilityRole="button"
                              disabled={busy || !filtered.length || overLimit}
                              onPress={() =>
                                select(
                                  pending.length
                                    ? [...selected, ...pending.map((c) => c.id)]
                                    : selected.filter((id) => !filtered.some((c) => c.id === id)),
                                )
                              }
                              style={[
                                s.row,
                                { minHeight: 44, opacity: !filtered.length || overLimit ? 0.5 : 1 },
                              ]}
                            >
                              <Ionicons
                                name={pending.length || !filtered.length ? 'square-outline' : 'checkbox'}
                                size={21}
                                color={p.primary}
                              />
                              <Text style={{ color: p.primary, fontSize: 15, fontWeight: '600' }}>
                                {t(!pending.length && filtered.length ? 'mcp.deselect' : 'mcp.select')} (
                                {filtered.length})
                              </Text>
                            </Pressable>
                            {targets.some((c) => !c.send) && targets.some((c) => c.send) && (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ selected: onlySendable }}
                                disabled={busy}
                                onPress={() => setOnlySendable(!onlySendable)}
                                style={[
                                  s.row,
                                  {
                                    paddingHorizontal: 12,
                                    minHeight: 40,
                                    borderRadius: 12,
                                    backgroundColor: onlySendable ? p.chipActive : p.groupedBg,
                                  },
                                ]}
                              >
                                <Ionicons
                                  name={onlySendable ? 'checkmark' : 'filter-outline'}
                                  color={onlySendable ? p.primary : p.secondary}
                                  size={16}
                                />
                                <Text
                                  style={{ color: onlySendable ? p.primary : p.secondary, fontWeight: '600' }}
                                >
                                  {t('mcp.sendable')}
                                </Text>
                              </Pressable>
                            )}
                          </View>
                        )}
                        {hidden > 0 && (
                          <Pressable
                            accessibilityRole="button"
                            disabled={busy}
                            style={{ minHeight: 36, justifyContent: 'center' }}
                            onPress={() => {
                              setQuery('')
                              setOnlySendable(false)
                            }}
                          >
                            <Text style={[note, { color: p.primary }]}>{t('mcp.hidden', { n: hidden })}</Text>
                          </Pressable>
                        )}
                        {overLimit && <Text style={note}>{t('mcp.limit', { n: limit })}</Text>}
                        {!!targets.length && !filtered.length && (
                          <Text style={note}>{t('saved.noMatch')}</Text>
                        )}
                        {filtered.map(({ id, title, kind, send }) => {
                          const checked = selected.includes(id)
                          return (
                            <Pressable
                              key={id}
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked }}
                              disabled={busy || (!checked && selected.length >= limit)}
                              style={[s.row, { paddingVertical: 6 }]}
                              onPress={() =>
                                select(checked ? selected.filter((k) => k !== id) : [...selected, id])
                              }
                            >
                              <Ionicons
                                name={checked ? 'checkbox' : 'square-outline'}
                                color={checked ? p.primary : p.secondary}
                                size={22}
                              />
                              <View style={{ flex: 1 }}>
                                <Text numberOfLines={2} style={{ fontSize: 16, color: p.text }}>
                                  {title}
                                </Text>
                                <Text style={note}>
                                  <Ionicons
                                    name={
                                      kind === 'group'
                                        ? 'people-outline'
                                        : kind === 'direct'
                                          ? 'person-outline'
                                          : 'hardware-chip-outline'
                                    }
                                    size={14}
                                    color={p.secondary}
                                  />{' '}
                                  · {id.slice(-6)}
                                  {!send && ' · ' + t('mcp.read')}
                                </Text>
                              </View>
                            </Pressable>
                          )
                        })}
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </ScrollView>
          {ready && !created && (
            <View style={{ gap: 10, paddingBottom: 12 }}>
              <View
                style={[
                  s.row,
                  { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border },
                ]}
              >
                <Text style={[section, { flex: 1 }]}>{writeLabel}</Text>
                <Switch
                  accessibilityLabel={writeLabel}
                  accessibilityState={{ disabled: !canWrite || busy, checked: write }}
                  value={write}
                  onValueChange={allBots ? setManageBots : (enabled) => {
                    setSendAsMe(enabled)
                    setAllowFiles(false)
                    setAllowWithdraw(false)
                  }}
                  disabled={!canWrite || busy}
                />
              </View>
              <Text accessibilityLiveRegion="polite" style={note}>
                {allBots ? t(launch ? 'mcp.manageLaunch' : 'mcp.manageHint') : sendHint}
              </Text>
              {write && !allBots && supportsFiles && direct.some((c) => !c.fileReady) && (
                <Text style={note}>{t('mcp.filesPending')}</Text>
              )}
              {write && hasDirect && (launch || supportsFiles) && (
                <View style={s.row}>
                  <Text style={[note, { flex: 1 }]}>{t('mcp.files')}</Text>
                  {!launch && <Switch accessibilityLabel={t('mcp.files')} value={allowFiles}
                    onValueChange={setAllowFiles} disabled={busy} />}
                </View>
              )}
              {canWithdraw && (
                <View style={s.row}>
                  <Text style={[note, { flex: 1, color: p.danger }]}>{t('mcp.withdraw')}</Text>
                  <Switch accessibilityLabel={t('mcp.withdraw')} value={allowWithdraw}
                    onValueChange={setAllowWithdraw} disabled={busy} />
                </View>
              )}
              {write && <Text style={[s.note, { color: p.danger }]}>{t('mcp.risk')}</Text>}
              {button(
                t('mcp.create'),
                () =>
                  void run(async () => {
                    const { id, key, expires, pin, until } = await manage({
                      action: 'addAgent',
                      pair: true,
                      chats: selected,
                      ...(allBots ? { allBots: true as const, scopeVersion: 3 as const } : {}),
                      label: name.trim() || 'MCP',
                      write: write && canWrite,
                      ...(canWithdraw && allowWithdraw ? { withdraw: true as const } : {}),
                      ...(supportsFiles && hasDirect && write && canWrite && allowFiles ? { files: true as const } : {}),
                      ...(write && canWrite && mixed ? { sendChats } : {}),
                    })
                    Keyboard.dismiss()
                    setCreated({ id, key, expires, pin, until })
                  }),
                !allBots && !selected.length,
                true,
              )}
            </View>
          )}
        </View>
      </View>
    </Modal>
  )
}
const s = StyleSheet.create({
  frame: { width: '100%', maxWidth: 600, paddingHorizontal: 20, alignSelf: 'center', flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  btn: { padding: 13, borderRadius: 12 },
  field: { borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 16 },
  section: { fontWeight: '600', fontSize: 17, marginTop: 4 },
  note: { fontSize: 14, lineHeight: 20 },
  code: { fontSize: 13, lineHeight: 19, padding: 12, borderRadius: 12 },
})
