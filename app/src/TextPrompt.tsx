import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useAfterDismiss } from './afterDismiss'
import { errorMessage } from './hooks'
import { usePalette } from './theme'
import { SmallButton } from './ui'
import { t } from './i18n'

/** A text editor in a modal card (Android has no Alert.prompt). */
export function TextPrompt({
  visible,
  title,
  hint,
  initial,
  placeholder,
  maxLength = 60,
  saveLabel,
  extra,
  multiline = false,
  onSave,
  onSaveAsync,
  onClose,
}: {
  visible: boolean
  title: string
  hint?: string
  initial: string
  placeholder?: string
  maxLength?: number
  saveLabel?: string
  /** A third choice under the field, such as going back to the automatic name. */
  extra?: { label: string; onPress: () => void }
  multiline?: boolean
  onClose: () => void
} & (
  | { onSave: (value: string) => void; onSaveAsync?: never }
  | { onSave?: never; onSaveAsync: (value: string) => Promise<void> }
)) {
  const p = usePalette()
  const [value, setValue] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (visible) {
      setValue(initial)
      setError(null)
    }
  }, [visible, initial])
  const trimmed = value.trim()
  // iOS shows nothing new (a progress card, an alert, a picker) while this card is still closing.
  const { closeThen, onDismiss } = useAfterDismiss(onClose)
  const close = () => {
    if (!saving) onClose()
  }
  const save = async () => {
    if (!trimmed || saving) return
    if (onSave) {
      closeThen(() => onSave(trimmed))
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSaveAsync(trimmed)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close} onDismiss={onDismiss} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel={t('common.close')}>
          <Pressable style={[styles.card, multiline && styles.editorCard, { backgroundColor: p.card }]}>
            <Text style={{ color: p.text, fontSize: 17, fontWeight: '600' }}>{title}</Text>
            {hint ? <Text style={{ color: p.secondary, fontSize: 14, lineHeight: 19, marginTop: 4 }}>{hint}</Text> : null}
            <TextInput
              value={value}
              onChangeText={setValue}
              autoFocus
              editable={!saving}
              accessibilityLabel={title}
              multiline={multiline}
              selectTextOnFocus={!multiline}
              maxLength={maxLength}
              placeholder={placeholder}
              placeholderTextColor={p.secondary}
              returnKeyType={multiline ? 'default' : 'done'}
              onSubmitEditing={multiline ? undefined : () => void save()}
              style={[styles.input, multiline && styles.editor, { color: p.text, backgroundColor: p.input, borderColor: p.border }]}
            />
            {error ? <Text accessibilityLiveRegion="polite" style={{ color: p.danger, marginTop: 8 }}>{error}</Text> : null}
            <View style={styles.buttons}>
              {extra ? (
                <Pressable
                  onPress={() => closeThen(extra.onPress)}
                  hitSlop={8}
                  style={{ marginRight: 'auto' }}
                >
                  <Text style={{ color: p.primary, fontSize: 14 }}>{extra.label}</Text>
                </Pressable>
              ) : null}
              <SmallButton label={t('common.cancel')} disabled={saving} onPress={close} />
              <SmallButton label={saveLabel ?? t('common.save')} primary disabled={!trimmed || saving} onPress={() => void save()} style={{ marginRight: 0 }} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.4)' },
  card: { borderRadius: 16, padding: 18 },
  input: { marginTop: 14, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  editorCard: { alignSelf: 'center', width: '100%', maxWidth: 520 },
  editor: { height: 144, textAlignVertical: 'top' },
  buttons: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', marginTop: 12 },
})
