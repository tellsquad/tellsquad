import { Platform } from 'react-native'
import * as Updates from 'expo-updates'

/*
 * Where this Android build came from. The Google Play build is the EAS profile "play", whose
 * native update channel is "play"; every sideloaded APK is "preview". The channel is baked into
 * the native build, so an over-the-air update can never change the answer.
 *
 * Google Play forbids an app updating itself outside Play (no APK download + installer), and the
 * Play build carries no keep-alive foreground service: phones with Play have Google push.
 */
export function isPlayChannel(os: string, channel: string | null | undefined): boolean {
  return os === 'android' && channel === 'play'
}

function nativeChannel(): string | null {
  try {
    return Updates.channel ?? null
  } catch {
    return null
  }
}

export const IS_PLAY_BUILD = isPlayChannel(Platform.OS, nativeChannel())
