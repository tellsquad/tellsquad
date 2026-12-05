/**
 * What the app has to tell the person outside a screen's own layout: a brief line ("Copied",
 * "Could not send") and, in the Mac app, the dialogs a phone shows as system alerts.
 *
 * Before this, a brief line showed on Android only (its system toast), and a browser draws no
 * system alert at all: in the Mac app a failed action said nothing and "Delete?" never asked,
 * so nothing could be deleted there. Kept apart from the component (src/NoticeHost.tsx) so the
 * rules can be tested without drawing anything.
 */

export interface NoticeButton {
  text?: string
  onPress?: () => void
  style?: 'default' | 'cancel' | 'destructive'
}

export interface NoticeDialog {
  id: number
  title: string
  message?: string
  buttons: NoticeButton[]
  /** A tap outside (or Escape) closes it; it then counts as the cancel button. */
  cancelable: boolean
  /** The screen that was showing when it was asked. */
  route?: string
}

export interface NoticeToast {
  id: number
  message: string
  /** How long it stays up. */
  ms: number
}

export interface NoticeState {
  toast: NoticeToast | null
  /** The dialog on screen; others wait their turn behind it. */
  dialog: NoticeDialog | null
}

let nextId = 1
let toast: NoticeToast | null = null
const dialogs: NoticeDialog[] = []
let state: NoticeState = { toast: null, dialog: null }
const listeners = new Set<() => void>()

function publish() {
  state = { toast, dialog: dialogs[0] ?? null }
  for (const l of listeners) l()
}

export function subscribeNotices(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const noticeState = (): NoticeState => state

/** Long enough to read: a short word stays two seconds, a sentence up to six. */
export function toastMs(message: string): number {
  return Math.min(6_000, Math.max(2_000, 1_200 + message.trim().length * 45))
}

/** A brief line. A newer one takes the place of the one showing. */
export function showToast(message: string): void {
  const text = message.trim()
  if (!text) return
  toast = { id: nextId++, message: text, ms: toastMs(text) }
  publish()
}

/** The line's time is up (or it was tapped away); a newer line is left alone. */
export function hideToast(id: number): void {
  if (!toast || toast.id !== id) return
  toast = null
  publish()
}

/** A dialog with the same call as a system alert. With no buttons it has one, to close it. */
export function showDialog(title: string, message?: string, buttons?: NoticeButton[], options?: { cancelable?: boolean }): void {
  const list = buttons && buttons.length ? buttons : [{}]
  dialogs.push({ id: nextId++, title, message: message || undefined, buttons: list, cancelable: options?.cancelable ?? true, route })
  publish()
}

/**
 * The button a dismissal (tap outside, Escape) stands for: the cancel one, or the only one.
 * Null when the dialog asks a real question with no way to say no: it stays up until answered.
 */
export function dismissButton(d: NoticeDialog): NoticeButton | null {
  const cancel = d.buttons.find((b) => b.style === 'cancel')
  if (cancel) return cancel
  return d.buttons.length === 1 ? d.buttons[0] : null
}

/** The button Enter presses: the one that is neither cancel nor destructive, when there is exactly one. */
export function defaultButton(d: NoticeDialog): NoticeButton | null {
  const plain = d.buttons.filter((b) => b.style !== 'cancel' && b.style !== 'destructive')
  return plain.length === 1 ? plain[0] : null
}

/** Close the dialog on screen, then run the chosen button: the next one waiting shows after it. */
export function answerDialog(id: number, button: NoticeButton | null): void {
  const at = dialogs.findIndex((d) => d.id === id)
  if (at < 0) return
  dialogs.splice(at, 1)
  publish()
  button?.onPress?.()
}

/** Sign-out and tests: nothing of the last screen's stays up. */
export function resetNotices(): void {
  toast = null
  dialogs.length = 0
  publish()
}

/**
 * The screen changed (Back, a link, sign-out): a question asked by the screen left behind is
 * answered "cancel", so its Delete or Send cannot be pressed from another screen later.
 * One with no cancel choice is taken down unanswered.
 */
export function cancelDialogs(): void {
  // Kept: one the screen now showing asked as it opened.
  const left = dialogs.filter((d) => d.route !== route)
  if (!left.length) return
  for (const d of left) {
    dialogs.splice(dialogs.indexOf(d), 1)
    try {
      dismissButton(d)?.onPress?.()
    } catch {
      // One screen's handler failing must not keep the rest up.
    }
  }
  publish()
}

/** The screen now showing (the host says so as it draws, before any screen's own effects run). */
let route = ''
export function setNoticeRoute(path: string): void {
  route = path
}
