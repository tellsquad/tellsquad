import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'expo-router'
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { answerDialog, cancelDialogs, setNoticeRoute, defaultButton, dismissButton, hideToast, noticeState, subscribeNotices, type NoticeButton, type NoticeDialog } from './noticeStore'
import { usePalette } from './theme'
import { t } from './i18n'

/**
 * Draws what src/noticeStore.ts holds: the brief line near the bottom of the screen (iPhone
 * and Mac; Android uses its system toast) and, in the Mac app, the dialogs. Mounted once, in
 * the root layout, over every screen.
 */
/**
 * Screens drawn in their own Modal (search) draw the brief line inside it with ToastInModal: on
 * the iPhone a Modal covers the root host, so a failed block or report said there was never seen.
 * While one is mounted the root host leaves the line to it.
 */
const modalHosts = new Set<number>()
const hostListeners = new Set<() => void>()
let hostCount = 0
const subscribeHosts = (l: () => void) => {
  hostListeners.add(l)
  return () => {
    hostListeners.delete(l)
  }
}
const modalHostCount = () => hostCount
function setModalHost(id: number, on: boolean) {
  if (on) modalHosts.add(id)
  else modalHosts.delete(id)
  hostCount = modalHosts.size
  for (const l of hostListeners) l()
}
let nextHost = 1

/** The brief line, drawn inside a Modal (see above). Android keeps its system toast. */
export function ToastInModal() {
  const { toast } = useSyncExternalStore(subscribeNotices, noticeState, noticeState)
  const [id] = useState(() => nextHost++)
  const insets = useSafeAreaInsets()
  useEffect(() => {
    if (Platform.OS === 'android') return
    setModalHost(id, true)
    return () => setModalHost(id, false)
  }, [id])
  if (Platform.OS === 'android' || !toast) return null
  return <ToastLine toast={toast} bottom={insets.bottom + 96} />
}

function ToastLine({ toast, bottom }: { toast: { id: number; message: string }; bottom: number }) {
  const p = usePalette()
  return (
    <View pointerEvents="box-none" style={[styles.toastWrap, { bottom }]}>
      <Pressable
        onPress={() => hideToast(toast.id)}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        accessibilityLabel={toast.message}
        style={[styles.toast, { backgroundColor: p.pill }]}
      >
        <Text style={{ color: p.onPill, fontSize: 14, lineHeight: 19, textAlign: 'center' }} numberOfLines={4}>
          {toast.message}
        </Text>
      </Pressable>
    </View>
  )
}

export function NoticeHost() {
  const { toast, dialog } = useSyncExternalStore(subscribeNotices, noticeState, noticeState)
  const inModal = useSyncExternalStore(subscribeHosts, modalHostCount, modalHostCount) > 0
  const insets = useSafeAreaInsets()
  // A question belongs to the screen that asked it.
  const path = usePathname()
  setNoticeRoute(path)
  const asked = useRef(path)
  useEffect(() => {
    if (asked.current === path) return
    asked.current = path
    cancelDialogs()
  }, [path])
  const toastId = toast?.id
  const toastTime = toast?.ms
  useEffect(() => {
    if (toastId === undefined) return
    const timer = setTimeout(() => hideToast(toastId), toastTime)
    return () => clearTimeout(timer)
  }, [toastId, toastTime])
  return (
    <>
      {toast && !inModal ? <ToastLine toast={toast} bottom={insets.bottom + 96} /> : null}
      {dialog ? <Dialog key={dialog.id} dialog={dialog} /> : null}
    </>
  )
}

function Dialog({ dialog }: { dialog: NoticeDialog }) {
  const p = usePalette()
  const dismiss = dialog.cancelable ? dismissButton(dialog) : null
  const close = () => {
    if (dismiss) answerDialog(dialog.id, dismiss)
  }
  // Enter takes the plain choice, as a Mac dialog does; Escape is the Modal's own request to close.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return
      // A button reached with Tab owns Enter: the browser presses that one, not the default.
      const on = document.activeElement as HTMLElement | null
      if (on && on !== document.body && (on.getAttribute('role') === 'button' || on.tagName === 'BUTTON')) return
      const pick = defaultButton(dialog)
      if (!pick) return
      e.preventDefault()
      answerDialog(dialog.id, pick)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [dialog])
  // Cancel first, the action last, as the system lays them out.
  const ordered = [...dialog.buttons].sort((a, b) => Number(b.style === 'cancel') - Number(a.style === 'cancel'))
  const stacked = ordered.length > 2
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel={dismiss ? t('common.close') : undefined}>
        {/* Taps inside the card stay inside it. */}
        <Pressable accessibilityRole="alert" style={[styles.card, { backgroundColor: p.card }]}>
          <Text style={{ color: p.text, fontSize: 17, fontWeight: '600' }}>{dialog.title}</Text>
          {dialog.message ? <Text style={{ color: p.secondary, fontSize: 14, lineHeight: 20, marginTop: 6 }}>{dialog.message}</Text> : null}
          <View style={[styles.buttons, stacked && styles.buttonsStacked]}>
            {ordered.map((b, i) => (
              <DialogButton key={i} button={b} stacked={stacked} primary={b === defaultButton(dialog)} onPress={() => answerDialog(dialog.id, b)} />
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

function DialogButton({ button, stacked, primary, onPress }: { button: NoticeButton; stacked: boolean; primary: boolean; onPress: () => void }) {
  const p = usePalette()
  const danger = button.style === 'destructive'
  const label = button.text || t('common.ok')
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.button,
        stacked ? { alignSelf: 'stretch' } : { marginLeft: 8 },
        primary
          ? { backgroundColor: p.primary, borderColor: p.primary, opacity: pressed ? 0.85 : 1 }
          : { backgroundColor: pressed ? p.chip : p.card, borderColor: danger ? p.urgentBorder : p.buttonBorder },
      ]}
    >
      <Text style={{ color: primary ? p.onPrimary : danger ? p.danger : p.primary, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  // Over every screen and sheet: a browser keeps `fixed` to the window, a phone has no such
  // position and `absolute` in the root layout is the same thing there.
  toastWrap: { position: Platform.OS === 'web' ? ('fixed' as 'absolute') : 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 10_000, elevation: 12 },
  toast: { maxWidth: 420, marginHorizontal: 24, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20 },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.4)' },
  card: { width: '100%', maxWidth: 400, borderRadius: 16, padding: 20 },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 18 },
  buttonsStacked: { flexDirection: 'column', gap: 8 },
  button: { minHeight: 40, minWidth: 76, paddingHorizontal: 16, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
})
