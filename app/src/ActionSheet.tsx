import type React from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useAfterDismiss } from './afterDismiss'
import { usePalette } from './theme'
import { t } from './i18n'

export interface SheetOption {
  label: string
  icon: React.ComponentProps<typeof Ionicons>['name']
  /** A line under the label saying what the choice is for. */
  detail?: string
  danger?: boolean
  onPress: () => void
}

/** The options of a long press. Unlike a system alert it can hold more than three choices. */
export function ActionSheet({
  visible,
  title,
  subtitle,
  subtitleLines = 2,
  options,
  cancel,
  onClose,
}: {
  visible: boolean
  title?: string
  subtitle?: string
  /** Lines of subtitle shown; 0 shows all of it (a warning that must be read in full). */
  subtitleLines?: number
  options: SheetOption[]
  /** Adds a Cancel row under the options. */
  cancel?: boolean
  onClose: () => void
}) {
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  // iOS shows nothing new while this sheet is still closing; see useAfterDismiss.
  const { closeThen, onDismiss } = useAfterDismiss(onClose)
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} onDismiss={onDismiss} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('common.close')}>
        {/* Taps inside the card stay inside it. */}
        <Pressable style={[styles.card, { backgroundColor: p.card, paddingBottom: insets.bottom + 8 }]}>
          {title ? (
            <View style={[styles.head, { borderBottomColor: p.border }]}>
              <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
                {title}
              </Text>
              {subtitle ? (
                <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }} numberOfLines={subtitleLines || undefined}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
          ) : null}
          {/* A long list (the language picker) scrolls instead of running off a small screen. */}
          <ScrollView style={{ maxHeight: Math.round(height * 0.7) }} bounces={false}>
          {options.map((o) => (
            <Pressable
              key={o.label}
              onPress={() => closeThen(o.onPress)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}
            >
              <Ionicons name={o.icon} size={21} color={o.danger ? p.danger : p.secondary} />
              {o.detail ? (
                <View style={{ flex: 1, marginLeft: 14 }}>
                  <Text style={{ color: o.danger ? p.danger : p.text, fontSize: 16, fontWeight: '600' }}>{o.label}</Text>
                  <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }}>{o.detail}</Text>
                </View>
              ) : (
                <Text style={{ color: o.danger ? p.danger : p.text, fontSize: 16, marginLeft: 14 }}>{o.label}</Text>
              )}
            </Pressable>
          ))}
          </ScrollView>
          {cancel ? (
            <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.chip }]}>
              <Ionicons name="close" size={21} color={p.secondary} />
              <Text style={{ color: p.text, fontSize: 16, marginLeft: 14 }}>{t('common.cancel')}</Text>
            </Pressable>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  card: { borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 6 },
  head: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14 },
})
