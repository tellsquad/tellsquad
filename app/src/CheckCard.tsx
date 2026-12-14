import { useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { t } from './i18n'
import { usePalette } from './theme'
import type { GroupCheck } from './types'
import { dueText, isLate, isTask } from './tasks'
import { TodoFileChips } from './TodoFiles'

/** The card's title: who it is for ("you both" when the group is two people). */
export function checkTitle(c: Pick<GroupCheck, 'kind' | 'people' | 'assignee'>): string {
  if (c.kind === 'todo' && c.assignee) return c.assignee.me ? t('task.forYou') : t('task.forName', { name: c.assignee.name })
  if (c.kind === 'todo') return t('check.todoTitle')
  return c.people.length === 2 ? t('check.reminderBoth') : t('check.reminderAll')
}

/** One part per person, me first: "✓ You confirmed", "Ann waiting". */
export function checkStatusParts(c: Pick<GroupCheck, 'people' | 'done'> & Partial<Pick<GroupCheck, 'kind' | 'assignee'>>): { text: string; ok: boolean }[] {
  // A task has one person: say whether they did it.
  if (c.kind === 'todo' && c.assignee) {
    const a = c.assignee
    if (c.done) return [{ text: a.me ? t('task.youDone') : t('task.nameDone', { name: a.name }), ok: true }]
    return [{ text: a.me ? t('task.youWaiting') : t('task.nameWaiting', { name: a.name }), ok: false }]
  }
  if (c.done) return [{ text: c.people.length > 1 ? t('check.allDone') : t('check.doneOne'), ok: true }]
  const people = [...c.people].sort((a, b) => Number(b.me) - Number(a.me))
  return people.map((p) =>
    p.me
      ? { text: p.acked ? t('check.meDone') : t('check.meWaiting'), ok: p.acked }
      : { text: p.acked ? t('check.otherDone', { name: p.name }) : t('check.otherWaiting', { name: p.name }), ok: p.acked },
  )
}

/**
 * A reminder or to-do under its chat line, as in the shared-AI mockup: a tinted card with
 * who has confirmed, and a button for whoever has not.
 */
export function CheckCard({ check, onToggle, inset = 0, share }: { check: GroupCheck; onToggle: (c: GroupCheck, done: boolean) => Promise<void>; inset?: number; share?: ReactNode }) {
  const p = usePalette()
  const [busy, setBusy] = useState(false)
  const toggle = async (done: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      await onToggle(check, done)
    } finally {
      setBusy(false)
    }
  }
  const parts = checkStatusParts(check)
  const ok = p.statusOkText
  return (
    <View style={[styles.card, { marginLeft: inset, backgroundColor: p.card, borderColor: p.border }]}>
      <Text style={{ color: p.primary, fontSize: 12, fontWeight: '700' }}>
        {isTask(check) ? '📌 ' : check.kind === 'todo' ? '📝 ' : '🔔 '}
        {checkTitle(check)}
      </Text>
      <Text style={{ color: p.text, fontSize: 15, fontWeight: '600', marginTop: 4, textDecorationLine: check.done && check.kind === 'todo' ? 'line-through' : 'none' }}>
        {check.text}
      </Text>
      {check.files?.length ? <TodoFileChips files={check.files} /> : null}
      {check.dueAt ? (
        <Text style={{ color: isLate(check) ? p.danger : p.secondary, fontSize: 12.5, marginTop: 3 }}>
          ⏰ {dueText(check.dueAt)} · {t('task.givenBy', { name: check.by })}
        </Text>
      ) : null}
      <View style={styles.row}>
        <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '500' }}>
          {parts.map((x, i) => (
            <Text key={i} style={{ color: x.ok ? ok : p.secondary }}>
              {i ? ' · ' : ''}
              {x.text}
            </Text>
          ))}
        </Text>
        {share}
        {busy ? (
          <ActivityIndicator size="small" style={{ marginLeft: 10 }} />
        ) : check.canTick === false ? null : !check.mine ? (
          <Pressable
            onPress={() => void toggle(true)}
            accessibilityRole="button"
            accessibilityLabel={`${check.kind === 'todo' ? t('check.tick') : t('check.confirm')}: ${check.text}`}
            style={({ pressed }) => [styles.button, { backgroundColor: p.primary, opacity: pressed ? 0.8 : 1 }]}
          >
            <Text style={{ color: p.onPrimary, fontSize: 13, fontWeight: '700' }}>{check.kind === 'todo' ? t('check.tick') : t('check.confirm')}</Text>
          </Pressable>
        ) : !check.done ? (
          <Pressable onPress={() => void toggle(false)} accessibilityRole="button" hitSlop={8} style={{ marginLeft: 10 }}>
            <Text style={{ color: p.secondary, fontSize: 13 }}>{t('check.undo')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { marginTop: 4, marginRight: 40, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, maxWidth: 420 },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  button: { marginLeft: 10, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 5 },
})
