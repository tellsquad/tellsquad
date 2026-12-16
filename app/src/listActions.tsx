import Ionicons from '@expo/vector-icons/Ionicons'
import { localPins } from './listPreferences'
import { t } from './i18n'
import { usePalette } from './theme'
import { Alert } from './notice'
import type { SheetOption } from './ActionSheet'

export function PinMark() {
  const p = usePalette()
  return <Ionicons name="pin" size={13} color={p.secondary} style={{ marginRight: 6 }} accessibilityLabel={t('chats.pinned')} />
}

export function pinAction(pinned: boolean, onPress: () => void): SheetOption {
  return { label: t(pinned ? 'chats.unpin' : 'chats.pin'), icon: pinned ? 'pin-outline' : 'pin', onPress }
}

export function confirmRemoval(title: string, body: string, label: string, onPress: () => void) {
  Alert.alert(title, body, [
    { text: t('common.cancel'), style: 'cancel' },
    { text: label, style: 'destructive', onPress },
  ])
}

// Leave the server order intact within each section, including any existing bot pins.
export function pinsFirst<T>(rows: T[], pinned: (row: T) => boolean): T[] {
  const top: T[] = []
  const rest: T[] = []
  for (const row of rows) (pinned(row) ? top : rest).push(row)
  return top.concat(rest)
}

export function toggleKey(keys: string[], key: string) {
  return keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]
}

export function useLocalPins(list: 'groups' | 'chats') {
  const store = localPins[list]
  const pins = store.useValue()
  const toggle = (id: string) => store.set(toggleKey(store.snapshot(), id))
  return { pins, toggle }
}
