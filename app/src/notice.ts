import { Alert as SystemAlert, Platform } from 'react-native'
import { showDialog, type NoticeButton } from './noticeStore'

/**
 * `Alert.alert` as the phone has it. In the Mac app (a browser) the system call draws nothing,
 * so there the same call opens the app's own dialog (src/NoticeHost.tsx). Screens import Alert
 * from here, never from react-native.
 */
export const Alert = {
  alert(title: string, message?: string, buttons?: NoticeButton[], options?: { cancelable?: boolean }): void {
    if (Platform.OS === 'web') showDialog(title, message, buttons, options)
    else SystemAlert.alert(title, message, buttons, options)
  },
}
