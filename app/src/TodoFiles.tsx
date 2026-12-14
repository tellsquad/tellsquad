import { Pressable, StyleSheet, Text, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useAuth } from './auth'
import { absoluteUrl } from './api'
import { openAttachment } from './chatUi'
import { API_BASE_URL } from './config'
import { usePalette } from './theme'
import { t } from './i18n'
import type { TodoFile } from './types'

/** The icon for a file, by its name. */
export function todoFileIcon(name: string): 'code-slash-outline' | 'image-outline' | 'document-text-outline' | 'document-outline' {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'html' || ext === 'htm') return 'code-slash-outline'
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic'].includes(ext)) return 'image-outline'
  if (['pdf', 'txt', 'md', 'doc', 'docx'].includes(ext)) return 'document-text-outline'
  return 'document-outline'
}

/**
 * A to-do's files, each tapped to open (an .html page shown sealed off in the app, like a bot's
 * page in chat). With `onRemove`, each also has a remove button.
 */
export function TodoFileChips({ files, onRemove, disabled }: { files: readonly TodoFile[]; onRemove?: (f: TodoFile) => void; disabled?: boolean }) {
  const p = usePalette()
  const { mediaHeaders } = useAuth()
  if (files.length === 0) return null
  return (
    <View style={styles.wrap}>
      {files.map((f) => (
        <View key={f.id} style={[styles.chip, { backgroundColor: p.chip, borderColor: p.border }]}>
          <Pressable
            onPress={() => (f.url ? openAttachment(absoluteUrl(API_BASE_URL, f.url), f.name, mediaHeaders) : undefined)}
            disabled={!f.url}
            accessibilityRole="link"
            accessibilityLabel={t('chat.openFile', { name: f.name })}
            style={styles.open}
            hitSlop={4}
          >
            <Ionicons name={todoFileIcon(f.name)} size={16} color={p.primary} />
            <Text style={{ color: p.text, fontSize: 13.5, flexShrink: 1 }} numberOfLines={1}>
              {f.name}
            </Text>
          </Pressable>
          {onRemove ? (
            <Pressable
              onPress={() => onRemove(f)}
              disabled={disabled}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('check.removeFile', { name: f.name })}
              style={{ marginLeft: 6, opacity: disabled ? 0.4 : 1 }}
            >
              <Ionicons name="close-circle" size={17} color={p.secondary} />
            </Pressable>
          ) : null}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', maxWidth: '100%', borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 },
  open: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 },
})
