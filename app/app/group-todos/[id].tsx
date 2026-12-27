import { useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useApi } from '../../src/auth'
import { AttachSheet } from '../../src/chatUi'
import { addFiles, pickFailureText, pickFiles, tooLargeMessage } from '../../src/pickFile'
import { TodoFileChips } from '../../src/TodoFiles'
import { withUpdateHold } from '../../src/updateHold'
import { ApiError, type ApiSession } from '../../src/api'
import { errorMessage, useLoad } from '../../src/hooks'
import { checkStatusParts } from '../../src/CheckCard'
import { TaskShareButton } from '../../src/TaskShareButton'
import { dueText, isLate, openByPerson } from '../../src/tasks'
import { usePalette } from '../../src/theme'
import { toast } from '../../src/toast'
import { Banner } from '../../src/ui'
import type { GroupCheck, PickedFile, TodoFile } from '../../src/types'
import { t } from '../../src/i18n'
import { useLaunchTerms } from '../../src/launchModeration'

/** Same limits as the server. */
const MAX_TODO = 200
const MAX_TODO_FILES = 10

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
  /**
   * The to-do being edited: its text so far, the text it started from (so a change someone else
   * made meanwhile is never overwritten), and the row as it was (it stays in that section while
   * edited, so a poll never swaps the field out mid-typing).
   */
  const [editing, setEditing] = useState<{ id: string; text: string; from: string; row: GroupCheck } | null>(null)
  // Return and the save button can both land before busy re-renders: one save at a time.
  const saving = useRef(false)
  /** Files picked for the to-do not added yet. */
  const [pending, setPending] = useState<PickedFile[]>([])
  // Shared to-dos (and their files) reach everyone in the group: the community rules come first
  // (agreed once; until then they open instead, and the person taps again).
  const terms = useLaunchTerms()
  /** Where the attach sheet's files go: the new to-do, or one being edited. */
  const [attachTo, setAttachTo] = useState<'new' | string | null>(null)
  /** The to-do whose files are uploading. */
  const [uploading, setUploading] = useState<string | null>(null)
  const listed = (data?.checks ?? []).filter((c) => c.kind === 'todo')
  // The row being edited stays put, in its section, even if a poll moves it or drops it from
  // the list, so Save and Cancel never vanish mid-edit (saving a removed one then says so).
  // What decides its section (done, and who it is for) is frozen until Save or Cancel.
  const todos =
    editing && !listed.some((c) => c.id === editing.id)
      ? [...listed, editing.row]
      : listed.map((c) => (editing?.id === c.id ? { ...c, done: editing.row.done, assignee: editing.row.assignee } : c))
  const byPerson = openByPerson(todos)
  const done = todos.filter((c) => c.done)

  /** Uploads files onto a to-do one at a time; says which failed, and stops at a sign-out or account switch. */
  const upload = async (checkId: string, files: readonly PickedFile[], asOf: ApiSession) => {
    try {
      await api.addTodoFiles(id, checkId, files, (f, e) => toast(`${t('check.fileFailed', { name: f.name })} ${errorMessage(e)}`), asOf)
    } catch (e) {
      if (asOf.current()) toast(errorMessage(e))
    }
  }
  const add = async () => {
    // A to-do of only files is named after its first one.
    const v = text.trim() || pending[0]?.name.trim() || ''
    if (!v || adding) return
    if (!terms.allowed()) return
    const asOf = api.session()
    setAdding(true)
    try {
      await withUpdateHold(async () => {
        const { id: checkId } = await api.addGroupTodo(id, v.slice(0, MAX_TODO))
        setText('')
        const files = pending
        setPending([])
        if (files.length) await upload(checkId, files, asOf)
      })
      await refetch()
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setAdding(false)
    }
  }
  const pick = async (kind: 'photo' | 'camera' | 'file') => {
    const target = attachTo
    setAttachTo(null)
    if (!target) return
    const have = target === 'new' ? pending.length : (todos.find((c) => c.id === target)?.files?.length ?? 0)
    const room = MAX_TODO_FILES - have
    if (room <= 0) {
      toast(t('check.maxFiles', { n: MAX_TODO_FILES }))
      return
    }
    // Files go as the account that picked them, even if another one signs in while the picker is open.
    const asOf = api.session()
    const r = await pickFiles(kind, room)
    // Another account signed in while the picker was open: these files are not for it.
    if (!asOf.current()) return
    if (!r.ok) {
      const msg = r.reason === 'cancelled' ? null : pickFailureText(kind, r.reason)
      if (msg) toast(msg)
      return
    }
    if (r.tooLarge.length) toast(r.tooLarge.map((f) => tooLargeMessage(f)).join('\n'))
    if (!r.files.length) return
    if (target === 'new') {
      setPending((cur) => addFiles(cur, r.files).slice(0, MAX_TODO_FILES))
      return
    }
    setUploading(target)
    try {
      await withUpdateHold(() => upload(target, r.files.slice(0, room), asOf))
      await refetch()
    } finally {
      setUploading(null)
    }
  }
  const removeFile = async (c: GroupCheck, f: TodoFile) => {
    if (uploading) return
    setUploading(c.id)
    try {
      await api.removeTodoFile(id, c.id, f.id)
      setData((d) => (d ? { checks: d.checks.map((x) => (x.id === c.id ? { ...x, files: (x.files ?? []).filter((y) => y.id !== f.id) } : x)) } : d))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setUploading(null)
    }
  }
  const tick = async (c: GroupCheck) => {
    if (busy) return
    // Done is told to the group, with my name: the community rules first. Undoing it is not.
    if (!c.mine && !terms.allowed()) return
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

  const saveEdit = async () => {
    if (!editing || busy || saving.current) return
    const { id: checkId, from } = editing
    const v = editing.text.replace(/\s+/g, ' ').trim()
    if (!v) return
    // Untouched (or only spaces changed): nothing to save.
    if (v === from.replace(/\s+/g, ' ').trim()) {
      setEditing(null)
      return
    }
    if (!terms.allowed()) return
    saving.current = true
    setBusy(checkId)
    try {
      await api.editGroupCheck(id, checkId, v, from)
      setData((d) => (d ? { checks: d.checks.map((x) => (x.id === checkId ? { ...x, text: v } : x)) } : d))
      setEditing((e) => (e?.id === checkId ? null : e))
      void refetch()
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Someone else changed it: keep my draft open; saving again replaces theirs on purpose.
        toast(t('check.editConflict'))
        const fresh = await api.groupChecks(id).catch(() => null)
        if (fresh) setData(fresh)
        const theirs = fresh?.checks.find((x) => x.id === checkId)?.text
        if (theirs !== undefined) setEditing((d) => (d?.id === checkId ? { ...d, from: theirs } : d))
      } else toast(errorMessage(e))
    } finally {
      saving.current = false
      setBusy(null)
    }
  }

  const editRow = (c: GroupCheck) => (
    <View style={{ flex: 1, marginLeft: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <TextInput
          value={editing?.text ?? ''}
          onChangeText={(v) => setEditing((d) => (d?.id === c.id ? { ...d, text: v } : d))}
          editable={busy !== c.id}
          onSubmitEditing={() => void saveEdit()}
          autoFocus
          multiline
          submitBehavior="blurAndSubmit"
          // The Mac app: Return saves and Escape cancels, but not while an input method is still
          // composing (Chinese, Japanese), where Return picks a word.
          onKeyPress={
            Platform.OS === 'web'
              ? (e) => {
                  const k = e.nativeEvent as { key: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number }
                  if (k.isComposing || k.keyCode === 229) return
                  if (k.key === 'Escape') {
                    if (busy !== c.id) setEditing(null)
                  }
                  else if (k.key === 'Enter' && !k.shiftKey) {
                    e.preventDefault()
                    void saveEdit()
                  }
                }
              : undefined
          }
          maxLength={MAX_TODO}
          returnKeyType="done"
          accessibilityLabel={t('check.edit')}
          style={[styles.editInput, { color: p.text, borderColor: p.border, backgroundColor: p.groupedBg }]}
        />
        <Pressable
          onPress={() => void saveEdit()}
          disabled={!editing?.text.trim() || busy === c.id}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('check.save')}
          style={{ marginLeft: 8, opacity: !editing?.text.trim() ? 0.4 : 1 }}
        >
          {busy === c.id ? <ActivityIndicator size="small" /> : <Ionicons name="checkmark" size={22} color={p.primary} />}
        </Pressable>
        <Pressable
          onPress={() => setEditing(null)}
          disabled={busy === c.id}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('check.cancelEdit')}
          style={{ marginLeft: 8 }}
        >
          <Ionicons name="close" size={22} color={p.secondary} />
        </Pressable>
      </View>
      {/* Files change at once (each is its own upload); the text changes on Save. */}
      <TodoFileChips files={c.files ?? []} onRemove={(f) => void removeFile(c, f)} disabled={uploading !== null} />
      <Pressable
        // Files go straight onto the to-do once picked: the rules are agreed before the picker opens.
        onPress={() => terms.allowed() && setAttachTo(c.id)}
        disabled={uploading !== null || (c.files?.length ?? 0) >= MAX_TODO_FILES}
        accessibilityRole="button"
        accessibilityLabel={t('check.attach')}
        style={[styles.attachRow, { opacity: uploading !== null || (c.files?.length ?? 0) >= MAX_TODO_FILES ? 0.4 : 1 }]}
        hitSlop={6}
      >
        {uploading === c.id ? <ActivityIndicator size="small" /> : <Ionicons name="attach" size={18} color={p.primary} />}
        <Text style={{ color: p.primary, fontSize: 14 }}>{t('check.attach')}</Text>
      </Pressable>
    </View>
  )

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
      {editing?.id === c.id ? (
        editRow(c)
      ) : (
        <>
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
            <TodoFileChips files={c.files ?? []} />
          </View>
          <TaskShareButton check={c} />
          {c.canEdit ? (
            <Pressable
              onPress={() => setEditing({ id: c.id, text: c.text, from: c.text, row: c })}
              // One edit at a time (a second would drop the first's draft), and none while saving.
              disabled={busy !== null || editing !== null}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('check.edit')}
              style={{ marginLeft: 8, opacity: editing !== null ? 0.35 : 1 }}
            >
              <Ionicons name="create-outline" size={20} color={p.secondary} />
            </Pressable>
          ) : null}
          {c.canRemove ? (
            <Pressable onPress={() => void remove(c)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('check.remove')} style={{ marginLeft: 8 }}>
              <Ionicons name="trash-outline" size={19} color={p.secondary} />
            </Pressable>
          ) : null}
        </>
      )}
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
            onPress={() => setAttachTo('new')}
            disabled={adding || pending.length >= MAX_TODO_FILES}
            accessibilityRole="button"
            accessibilityLabel={t('check.attach')}
            hitSlop={6}
            style={{ opacity: adding || pending.length >= MAX_TODO_FILES ? 0.4 : 1, marginLeft: 8 }}
          >
            <Ionicons name="attach" size={24} color={p.secondary} />
          </Pressable>
          <Pressable
            onPress={() => void add()}
            disabled={(!text.trim() && !pending.length) || adding}
            accessibilityRole="button"
            accessibilityLabel={t('check.add')}
            style={{ opacity: (!text.trim() && !pending.length) || adding ? 0.4 : 1, marginLeft: 8 }}
          >
            {adding ? <ActivityIndicator size="small" /> : <Ionicons name="add-circle" size={30} color={p.primary} />}
          </Pressable>
        </View>
        {pending.length ? (
          <TodoFileChips
            files={pending.map((f, i) => ({ id: `pending-${i}`, name: f.name, size: f.size ?? 0, url: null }))}
            onRemove={(f) => setPending((cur) => cur.filter((_, i) => `pending-${i}` !== f.id))}
            disabled={adding}
          />
        ) : null}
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
      <AttachSheet visible={attachTo !== null} title={t('check.attachTitle')} onPick={(k) => void pick(k)} onClose={() => setAttachTo(null)} />
      {terms.element}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  addBox: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12 },
  explain: { fontSize: 13, lineHeight: 18, marginTop: 8, marginHorizontal: 4 },
  empty: { fontSize: 15, textAlign: 'center', marginTop: 32 },
  section: { fontSize: 12, fontWeight: '600', letterSpacing: 0.3, textTransform: 'uppercase', marginTop: 24, marginBottom: 8, marginHorizontal: 4 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  editInput: { flex: 1, fontSize: 16, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 12 },
  attachRow: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 8 },
})
