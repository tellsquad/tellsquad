import { AppState, Platform } from 'react-native'

/**
 * False while the phone app is in the background. Android keeps timers running there (for as
 * long as the keep-connected service runs, all day), so a screen left open would go on asking
 * the server every few seconds with nobody looking: battery and mobile data for nothing.
 * New messages still arrive by push. The Mac app and the browser are always "awake" here:
 * a window behind another one is still on screen.
 */
export function appAwake(state: string | null = AppState.currentState ?? 'active', os: string = Platform.OS): boolean {
  return os === 'web' || state !== 'background'
}

/** Calls `fn` each time the app comes back to the front, so a paused screen catches up at once. */
export function onAwake(fn: () => void): () => void {
  if (Platform.OS === 'web') return () => {}
  let was = appAwake()
  const sub = AppState.addEventListener('change', (s) => {
    const is = appAwake(s)
    if (is && !was) fn()
    was = is
  })
  return () => sub.remove()
}
