import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import { SafeAreaView } from 'react-native-safe-area-context'
import { repeats, TaskManager, type Task } from '../shared/chatTasks'
import { useApi } from './auth'
import { t } from './i18n'
import { usePalette } from './theme'
import { effectiveTimeZone } from './timeZone'
import { SmallButton } from './ui'
import { useFocusPolling } from './hooks'
import { Alert } from './notice'

export function useChatTasks(key: string, session?: string) {
  const api = useApi()
  const enabled = key.startsWith('instance:')
  const manager = useMemo(() => new TaskManager(action => api.chatTasks(key, action),
    effectiveTimeZone() || 'UTC', session), [api, key, session])
  useEffect(() => {
    if (enabled) void manager.refresh()
  }, [enabled, manager])
  useFocusPolling(async () => {
    const { screen, loaded } = manager.snapshot()
    if (enabled && loaded && screen !== 'edit') await manager.refresh()
  }, () => 60000, () => true)
  const { tasks } = useSyncExternalStore(manager.subscribe, manager.snapshot)
  const latest = tasks.find(task => !session || task.session === session)
  return useMemo(() => ({
    button: enabled ? <TaskButton manager={manager} /> : null,
    card: enabled && latest ? <TaskCard manager={manager} task={latest} inline /> : null,
  }), [enabled, latest, manager])
}

function Calendar() {
  const p = usePalette()
  return <View style={[styles.icon, { backgroundColor: p.primary + '14' }]}>
    <Ionicons name="calendar-outline" size={20} color={p.primary} />
    <Ionicons name="time-outline" size={14} color={p.primary} style={[styles.clock, { backgroundColor: p.card }]} />
  </View>
}

function TaskCard({ manager, task, inline }: { manager: TaskManager; task: Task; inline?: boolean }) {
  const p = usePalette()
  const action = task.status === 'active' ? 'pause' : 'resume'
  return <View style={[styles.card, { borderColor: p.border, backgroundColor: p.card }]}>
    <View style={[styles.row, { padding: 12 }]}>
      <Calendar />
      <View style={{ flex: 1 }}>
        <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={2}>{task.title}</Text>
        <Text style={{ color: p.secondary, fontSize: 13, marginTop: 4 }}>
          {task.date || t(`schedule.${task.repeat}`)} · {task.time} · {task.tz}
        </Text>
      </View>
      <Text style={{ fontSize: 12, maxWidth: '26%', color: task.status === 'active' ? p.primary : p.secondary }}>{t(`schedule.${task.status}`)}</Text>
    </View>
    {!inline && <Text style={{ color: p.text, paddingHorizontal: 14, paddingBottom: 12 }}>{task.prompt}</Text>}
    <View style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border }]}>
      {(['edit', action, 'history'] as const).map(a => task.status === 'done' && a === action ? null :
        <Pressable accessibilityRole="button" key={a} style={styles.action}
          onPress={() => a === 'edit' ? manager.edit(task) : a === 'history' ? manager.history(task) : manager.change(a, task)}>
          <Text style={{ color: p.primary, textAlign: 'center', fontWeight: '500' }}>{t(`schedule.${a}`)}</Text>
        </Pressable>)}
    </View>
  </View>
}

function TaskButton({ manager }: { manager: TaskManager }) {
  const p = usePalette()
  const { screen, tasks, draft, selected, saving, error, loaded } = useSyncExternalStore(manager.subscribe, manager.snapshot)
  const runs = tasks.find(task => task.id === selected?.id)?.runs ?? []
  const title = screen === 'edit' ? selected ? t('schedule.edit') : t('schedule.new')
    : screen === 'history' ? t('schedule.history') : t('schedule.title')
  const field = (key: 'title' | 'prompt' | 'time' | 'date' | 'tz', max: number, placeholder?: string) => {
    const label = t(key === 'title' ? 'schedule.name' : `schedule.${key}`)
    return <View style={{ gap: 6 }}>
      <Text style={{ color: p.secondary }}>{label}</Text>
      <TextInput style={[styles.input, { color: p.text, borderColor: p.border, backgroundColor: p.card },
        key === 'prompt' && { minHeight: 96, textAlignVertical: 'top' }]}
        accessibilityLabel={label} multiline={key === 'prompt'} maxLength={max} editable={!saving}
        placeholder={placeholder} placeholderTextColor={p.secondary} autoCapitalize="none"
        value={draft[key] ?? ''} onChangeText={value => manager.update({ [key]: value })} />
    </View>
  }
  return <>
    <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel={t('schedule.title')} onPress={manager.list}>
      <Calendar />
    </Pressable>
    {screen !== 'closed' && <Modal visible animationType="slide" onRequestClose={manager.close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: p.bg }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={[styles.row, { paddingHorizontal: 14 }]}>
            {screen !== 'list' && <Pressable onPress={manager.list} accessibilityRole="button" accessibilityLabel={t('common.back')} style={styles.button}>
              <Ionicons name="arrow-back" size={22} color={p.primary} /></Pressable>}
            <Text style={{ flex: 1, fontWeight: '700', fontSize: 19, color: p.text }}>{title}</Text>
            <Pressable onPress={manager.close} accessibilityRole="button" accessibilityLabel={t('common.close')} style={styles.button}>
              <Ionicons name="close" size={24} color={p.primary} /></Pressable>
          </View>
          <ScrollView key={screen} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            {screen === 'list' && <>
              <SmallButton primary icon="add" label={t('schedule.new')} onPress={() => manager.edit()} />
              {!tasks.length && !error && <Text style={{ color: p.secondary }}>{t(loaded ? 'schedule.empty' : 'common.loading')}</Text>}
              {tasks.map(task => <TaskCard key={task.id} task={task} manager={manager} />)}
            </>}
            {screen === 'history' && <>
              <Text style={{ fontSize: 17, fontWeight: '600', color: p.text }}>{selected?.title}</Text>
              {!runs.length && <Text style={{ color: p.secondary }}>{t('schedule.noRuns')}</Text>}
              {runs.map(run => <View key={run.at} style={{ padding: 14, borderRadius: 12, backgroundColor: p.card, gap: 6 }}>
                <Text style={{ color: p.secondary }}>{t(`schedule.${run.state}`)} · {new Date(run.at).toLocaleString()}</Text>
                {run.result ? <Text selectable style={{ color: p.text }}>{run.result}</Text> : null}
              </View>)}
              <SmallButton icon="refresh" label={t('schedule.history')} onPress={() => void manager.refresh()} />
            </>}
            {screen === 'edit' && <>
              {field('title', 80)}{field('prompt', 2000)}
              <View>
                <Text style={{ color: p.secondary }}>{t('schedule.repeat')}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  {repeats.map(repeat => <SmallButton key={repeat} primary={draft.repeat === repeat}
                    label={t(`schedule.${repeat}`)} onPress={() => manager.update({ repeat, date: null })} />)}
                </View>
              </View>
              {draft.repeat === 'once' && field('date', 10, 'YYYY-MM-DD')}
              {field('time', 5, 'HH:MM')}{field('tz', 64)}
              <Text style={{ color: p.secondary }}>{t('schedule.cost')}</Text>
              <View style={styles.row}>
                <SmallButton primary disabled={saving} label={t('common.save')} onPress={manager.save} />
                {selected && <SmallButton danger disabled={saving} label={t('common.delete')} onPress={() =>
                  Alert.alert(t('schedule.confirm'), selected.title, [
                    { text: t('common.cancel'), style: 'cancel' },
                    { text: t('common.delete'), style: 'destructive', onPress: () => manager.change('delete', selected) },
                  ])} />}
              </View>
            </>}
            {error && <View><Text style={{ color: p.danger }}>{t(`schedule.${error}`)}</Text>
              <SmallButton label={t('common.retry')} onPress={manager.list} /></View>}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>}
  </>
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderWidth: 1, borderRadius: 14, marginVertical: 6, maxWidth: 440, width: '100%' },
  content: { gap: 14, padding: 18, width: '100%', maxWidth: 480, alignSelf: 'center' },
  input: { borderWidth: 1, padding: 12, fontSize: 16, borderRadius: 12 },
  action: { minHeight: 44, justifyContent: 'center', flex: 1 },
  icon: { height: 32, width: 32, borderRadius: 9, justifyContent: 'center', alignItems: 'center' },
  clock: { position: 'absolute', right: 3, bottom: 3, borderRadius: 8, overflow: 'hidden' },
  button: { minWidth: 38, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
})
