import { useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from '../../src/auth'
import { errorMessage, useLoad } from '../../src/hooks'
import { checkStatusParts } from '../../src/CheckCard'
import { TaskShareButton } from '../../src/TaskShareButton'
import { dueText, isLate, openByPerson } from '../../src/tasks'
import { usePalette } from '../../src/theme'
import { toast } from '../../src/toast'
import { Banner } from '../../src/ui'
import type { GroupCheck } from '../../src/types'
import { t } from '../../src/i18n'

/** Same limit as the server. */
const MAX_TODO = 200

/**
 * A group's to-dos: each one is done when everyone in the group has ticked it. Bots add them
 * from the chat (a TODO: line); either person adds them here too.
 */
export default function GroupTodos() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const api = useApi()
  const p = usePalette()
  const { data, setData, error, refetch } = useLoad(() => api.groupChecks(id), { cacheKey: `todos:${id}`, pollMs: 8_000 })
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const todos = (data?.checks ?? []).filter((c) => c.kind === 'todo')
  const byPerson = openByPerson(todos)
  const done = todos.filter((c) => c.done)

  const add = async () => {
    const v = text.trim()
    if (!v || adding) return
    setAdding(true)
    try {
      await api.addGroupTodo(id, v)
      setText('')
      await refetch()
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setAdding(false)
    }
  }
  const tick = async (c: GroupCheck) => {
    if (busy) return
    setBusy(c.id)
    try {
      await api.setGroupCheck(id, c.id, !c.mine)
      await refetch()
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const remove = async (c: GroupCheck) => {
    if (busy) return
    setBusy(c.id)
    try {
      await api.removeGroupCheck(id, c.id)
      setData((d) => (d ? { checks: d.checks.filter((x) => x.id !== c.id) } : d))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const row = (c: GroupCheck, i: number) => (
    <View key={c.id} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }]}>
      <Pressable
        onPress={() => void tick(c)}
        // A task is ticked by its person only; the others see where it stands.
        disabled={busy === c.id || c.canTick === false}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: c.mine }}
        accessibilityLabel={c.text}
        hitSlop={8}
      >
        {busy === c.id ? (
          <ActivityIndicator size="small" style={{ width: 26 }} />
        ) : (
          // Ticked by me but still waiting for others: an outline tick, so it does not look finished.
          <Ionicons
            name={c.done ? 'checkmark-circle' : c.mine ? 'checkmark-circle-outline' : 'ellipse-outline'}
            size={26}
            color={c.mine || c.done ? '#16a34a' : p.secondary}
            // Someone else's task: faint, so it does not look like mine to tick.
            style={c.canTick === false && !c.done ? { opacity: 0.3 } : undefined}
          />
        )}
      </Pressable>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={{ color: c.done ? p.secondary : p.text, fontSize: 16, textDecorationLine: c.done ? 'line-through' : 'none' }}>{c.text}</Text>
        <Text style={{ fontSize: 12.5, marginTop: 3, lineHeight: 17 }}>
          {checkStatusParts(c).map((x, j) => (
            <Text key={j} style={{ color: x.ok ? '#16a34a' : p.secondary }}>
              {j ? ' · ' : ''}
              {x.text}
            </Text>
          ))}
        </Text>
        {c.dueAt ? (
          <Text style={{ color: isLate(c) ? p.danger : p.secondary, fontSize: 12.5, marginTop: 1 }}>⏰ {dueText(c.dueAt)}</Text>
        ) : null}
        <Text style={{ color: p.secondary, fontSize: 12.5, marginTop: 1 }}>{c.assignee ? t('task.givenBy', { name: c.by }) : t('check.addedBy', { name: c.by })}</Text>
      </View>
      <TaskShareButton check={c} />
      {c.canRemove ? (
        <Pressable onPress={() => void remove(c)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('check.remove')} style={{ marginLeft: 8 }}>
          <Ionicons name="trash-outline" size={19} color={p.secondary} />
        </Pressable>
      ) : null}
    </View>
  )

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.groupedBg }} behavior="padding">
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        {error ? <Banner text={error} /> : null}
        <View style={[styles.addBox, { backgroundColor: p.card, borderColor: p.border }]}>
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={() => void add()}
            placeholder={t('check.addPlaceholder')}
            placeholderTextColor={p.secondary}
            maxLength={MAX_TODO}
            returnKeyType="done"
            style={{ flex: 1, color: p.text, fontSize: 16, paddingVertical: 10 }}
          />
          <Pressable
            onPress={() => void add()}
            disabled={!text.trim() || adding}
            accessibilityRole="button"
            accessibilityLabel={t('check.add')}
            style={{ opacity: !text.trim() || adding ? 0.4 : 1, marginLeft: 8 }}
          >
            {adding ? <ActivityIndicator size="small" /> : <Ionicons name="add-circle" size={30} color={p.primary} />}
          </Pressable>
        </View>
        <Text style={[styles.explain, { color: p.secondary }]}>{t('check.explain')}</Text>

        {!data && !error ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
        {data && todos.length === 0 ? <Text style={[styles.empty, { color: p.secondary }]}>{t('check.empty')}</Text> : null}

        {byPerson.map((g) => (
          <View key={g.key}>
            <Text style={[styles.section, { color: p.secondary }]}>{g.title}</Text>
            <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }]}>{g.items.map(row)}</View>
          </View>
        ))}
        {done.length ? (
          <>
            <Text style={[styles.section, { color: p.secondary }]}>{t('check.doneSection')}</Text>
            <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }]}>{done.map(row)}</View>
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  addBox: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12 },
  explain: { fontSize: 13, lineHeight: 18, marginTop: 8, marginHorizontal: 4 },
  empty: { fontSize: 15, textAlign: 'center', marginTop: 32 },
  section: { fontSize: 12, fontWeight: '600', letterSpacing: 0.3, textTransform: 'uppercase', marginTop: 24, marginBottom: 8, marginHorizontal: 4 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 12 },
})
