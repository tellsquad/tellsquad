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
import * as Crypto from 'expo-crypto'
import * as Clipboard from 'expo-clipboard'
import Ionicons from '@expo/vector-icons/Ionicons'
import { usePalette } from './theme'
import { t } from './i18n'
import { API_BASE_URL } from './config'
import { request, serverOrigin, type Room, type Account } from './independent'
import type { Api } from './api'
import { setUpdateHold } from './updateHold'
import {
  clients,
  connectionNames,
  setup,
  validateAgentResponse,
  type Client,
  type AgentAction,
  type Agent,
} from './agentSetup'

type Source = { api: Api } | { session: Account; rooms: Room[] }
type Choice = { id: string; title: string; kind: string; send: boolean }

export function AgentConnections({ source, close }: { source: Source; close: () => void }) {
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const [bound] = useState(() => ('api' in source ? source.api.session() : null))
  const [targets, setTargets] = useState<Choice[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [client, setClient] = useState<Client>('Claude Code')
  const [selected, setSelected] = useState<string[]>([])
  const [write, setWrite] = useState(false)
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [confirm, setConfirm] = useState('')
  const [created, setCreated] = useState<{ key: string; expires: number; suffix: string }>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const [ready, setReady] = useState(false)
  const lock = useRef(false)
  const launch = 'api' in source
  const origin = launch ? API_BASE_URL : source.session.origin
  const config = created ? setup(client, origin, launch, created.suffix) : ''
  const variable = created ? connectionNames(created.suffix).variable : ''
  const filtered = targets.filter(
    (c) => selected.includes(c.id) || c.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const canWrite = selected.length > 0 && selected.every((id) => targets.some((c) => c.id === id && c.send))

  async function manage(data: AgentAction) {
    if (bound && !bound.current()) throw Error('Signed out')
    const result = launch
      ? await source.api.agentAccess(data)
      : await request(source.session, data.action, data)
    if (!validateAgentResponse(data.action, result) || (bound && !bound.current()))
      throw Error('Invalid response')
    return result as { agents: Agent[]; key: string; expires: number }
  }
  useEffect(() => {
    let live = true
    setUpdateHold('agent-setup', true)
    async function load() {
      serverOrigin(origin)
      const list = await manage({ action: 'agents' })
      const choices = launch
        ? (await source.api.bots()).bots
            .filter((b) => b.type !== 'coding_workspace')
            .map((b) => ({
              id: b.key,
              title: b.name,
              kind: b.type,
              send: b.chattable,
            }))
        : source.rooms.map((r) => ({ id: r.id, title: r.title, kind: r.kind, send: true }))
      if (live) {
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
  }, [])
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
  const choice = (x: Client) => (
    <Pressable
      key={x}
      accessibilityRole="radio"
      accessibilityState={{ checked: client === x }}
      disabled={busy}
      onPress={() => {
        setClient(x)
        setCopied('')
      }}
      style={[s.tab, { backgroundColor: client === x ? p.chipActive : p.groupedBg }]}
    >
      <Text style={{ fontWeight: '600', color: client === x ? p.primary : p.secondary }}>{x}</Text>
    </Pressable>
  )
  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={() => {
        if (!busy) close()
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
              disabled={busy}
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
            <Text style={note}>{origin}</Text>
            {busy && <ActivityIndicator />}
            {!!error && (
              <Text accessibilityRole="alert" style={{ color: p.danger }}>
                {error}
              </Text>
            )}
            {ready && (
              <>
                <View style={s.row} accessibilityRole="radiogroup">
                  {clients.map(choice)}
                </View>
                {created ? (
                  <>
                    <Text style={section}>{t('mcp.share')}</Text>
                    <Text style={note}>
                      {client === 'Claude Code'
                        ? '.mcp.json'
                        : client === 'Codex'
                          ? 'CLI'
                          : 'Streamable HTTP · Bearer'}
                    </Text>
                    <Text style={note}>{t('mcp.instruction', { variable })}</Text>
                    <Text selectable style={[s.code, { color: p.text, backgroundColor: p.groupedBg }]}>
                      {config}
                    </Text>
                    {button(
                      t(copied === 'setup' ? 'common.copied' : 'mcp.copySetup'),
                      () => void copy('setup', t('mcp.instruction', { variable }) + '\n\n' + config),
                      false,
                      true,
                    )}
                    <Text style={section}>{t('mcp.secret')}</Text>
                    <Text selectable style={note}>
                      {t('mcp.keyHint', { variable })}
                    </Text>
                    <Text style={note}>
                      {t('mcp.until', { date: new Date(created.expires).toLocaleDateString() })}
                    </Text>
                    {button(
                      t(copied === 'key' ? 'common.copied' : 'mcp.copyKey'),
                      () => void copy('key', created.key),
                    )}
                    {button(t('common.done'), close)}
                  </>
                ) : (
                  <>
                    {!!agents.length && <Text style={section}>{t('mcp.connections')}</Text>}
                    {agents.map((a) => (
                      <View key={a.id} style={[s.row, { paddingVertical: 8 }]}>
                        <View style={{ flex: 1, gap: 4 }}>
                          <Text style={{ fontSize: 16, color: p.text, fontWeight: '600' }}>{a.label}</Text>
                          <Text style={note}>
                            {t(a.write ? 'mcp.write' : 'mcp.read')} ·{' '}
                            {t('mcp.until', { date: new Date(a.expires).toLocaleDateString() })}
                          </Text>
                          <Text style={note}>
                            {a.chats.map((id) => targets.find((c) => c.id === id)?.title || '…').join(', ')}
                          </Text>
                        </View>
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
                    ))}
                    <TextInput
                      style={[s.field, { borderColor: p.border, color: p.text }]}
                      maxLength={48}
                      value={name}
                      editable={!busy}
                      placeholder={client}
                      placeholderTextColor={p.secondary}
                      accessibilityLabel={t('bot.nameExternal')}
                      onChangeText={setName}
                    />
                    <Text style={section}>
                      {t('mcp.choose')} · {selected.length}/20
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
                    {filtered.map(({ id, title, kind, send }) => {
                      const checked = selected.includes(id)
                      return (
                        <Pressable
                          key={id}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked }}
                          disabled={busy || (!checked && selected.length >= 20)}
                          style={[s.row, { paddingVertical: 6 }]}
                          onPress={() => {
                            const next = checked ? selected.filter((k) => k !== id) : [...selected, id]
                            setSelected(next)
                            setWrite(false)
                          }}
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
          </ScrollView>
          {ready && !created && (
            <View style={{ gap: 10, paddingBottom: 12 }}>
              <View
                style={[
                  s.row,
                  { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border },
                ]}
              >
                <Text style={[section, { flex: 1 }]}>{t('mcp.write')}</Text>
                <Switch
                  accessibilityLabel={t('mcp.write')}
                  accessibilityState={{ disabled: !canWrite || busy, checked: write }}
                  value={write}
                  onValueChange={setWrite}
                  disabled={!canWrite || busy}
                />
              </View>
              {write && <Text style={[s.note, { color: p.danger }]}>{t('mcp.risk')}</Text>}
              {button(
                t('mcp.create'),
                () =>
                  void run(async () => {
                    const suffix = Array.from(Crypto.getRandomBytes(8), (n) =>
                      n.toString(16).padStart(2, '0'),
                    ).join('')
                    const { key, expires } = await manage({
                      action: 'addAgent',
                      chats: selected,
                      label: name.trim() || client,
                      write: write && canWrite,
                    })
                    Keyboard.dismiss()
                    setCreated({ key, expires, suffix })
                  }),
                !selected.length,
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
  tab: { paddingVertical: 12, paddingHorizontal: 4, flexGrow: 1, alignItems: 'center', borderRadius: 12 },
  btn: { padding: 13, borderRadius: 12 },
  field: { borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 16 },
  section: { fontWeight: '600', fontSize: 17, marginTop: 4 },
  note: { fontSize: 14, lineHeight: 20 },
  code: { fontSize: 13, lineHeight: 19, padding: 12, borderRadius: 12 },
})
