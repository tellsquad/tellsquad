import { Platform } from 'react-native'

/*
 * On the desktop app (the web build) a right click opens what a long press opens on a phone.
 * Spread onto the same Pressable that has onLongPress: {...rightClick(openMenu)}.
 * Nothing on phones; with no handler the system's own menu is left alone.
 */
export function rightClick(handler: (() => void) | null | undefined): object {
  if (Platform.OS !== 'web' || !handler) return {}
  return {
    onContextMenu: (e: { preventDefault?: () => void; stopPropagation?: () => void }) => {
      e.preventDefault?.()
      // An inner one (a photo inside a bubble) answers alone.
      e.stopPropagation?.()
      handler()
    },
  }
}
