import { Platform, ToastAndroid } from 'react-native'
import { showToast } from './noticeStore'

/**
 * A brief line: a confirmation ("Copied") or a failure ("Could not send"). Android shows its
 * system toast; the iPhone and the Mac app have none, so there the app draws its own
 * (src/NoticeHost.tsx). It used to show on Android only, which left a failed action silent
 * everywhere else.
 */
export function toast(message: string): void {
  if (Platform.OS === 'android') ToastAndroid.show(message, ToastAndroid.SHORT)
  else showToast(message)
}
