import { createContext } from 'react'
import { Image, StyleSheet, View, useColorScheme, type ImageSourcePropType } from 'react-native'
import { darkPalette, lightPalette, useEffectiveScheme, usePalette } from './theme'
import type { Wallpaper } from './wallpaper'

type ImagePreset = Exclude<Wallpaper['kind'], 'plain' | 'photo'>
const images: Record<ImagePreset, { source: ImageSourcePropType; darkBase?: string }> = {
  coast: { source: require('../assets/wall-coast.jpg') },
  dune: { source: require('../assets/wall-dune.jpg') },
  iris: { source: require('../assets/wall-iris.jpg') },
  midnight: { source: require('../assets/wall-midnight.jpg'), darkBase: '#101a2e' },
  evergreen: { source: require('../assets/wall-evergreen.jpg'), darkBase: '#0e2423' },
  graphite: { source: require('../assets/wall-graphite.jpg'), darkBase: '#1b1c20' },
}

export function isDarkWallpaper(value: Wallpaper): boolean {
  return value.kind !== 'plain' && value.kind !== 'photo' && Boolean(images[value.kind].darkBase)
}

type BubbleAppearance = { outline: { borderWidth: number; borderColor: string }; incomingColor?: string; incomingTime?: string }
const darkBubbles: BubbleAppearance = {
  outline: { borderWidth: 1, borderColor: '#a2b6c6' },
  incomingColor: '#2e4050',
  incomingTime: '#c0d0dc',
}
const lightBubbles: BubbleAppearance = { outline: { borderWidth: 1, borderColor: '#a2b0bc' } }
export const WallpaperBubbles = createContext<BubbleAppearance | undefined>(undefined)

export function useWallpaperBubbles(value: Wallpaper, schemeOverride?: 'light' | 'dark') {
  const systemScheme = useColorScheme()
  const effective = typeof useEffectiveScheme === 'function' ? useEffectiveScheme() : (systemScheme === 'dark' ? 'dark' : 'light')
  const dark = (schemeOverride ?? effective) === 'dark'
  if (value.kind === 'photo') return dark ? darkBubbles : lightBubbles
  if (dark && value.kind !== 'plain' && images[value.kind].darkBase) return darkBubbles
  return undefined
}

export function WallpaperSurface({ value, schemeOverride }: { value: Wallpaper; schemeOverride?: 'light' | 'dark' }) {
  const systemScheme = useColorScheme()
  const effective = typeof useEffectiveScheme === 'function' ? useEffectiveScheme() : (systemScheme === 'dark' ? 'dark' : 'light')
  const palette = usePalette()
  const scheme = schemeOverride ?? effective
  const p = schemeOverride ? (schemeOverride === 'dark' ? darkPalette : lightPalette) : palette
  const dark = scheme === 'dark'
  const preset = value.kind === 'plain' || value.kind === 'photo' ? undefined : images[value.kind]
  const source = value.kind === 'photo' ? { uri: value.uri } : preset?.source
  // Keep the selected photograph at its own exposure when the app changes appearance.
  const opacity = value.kind === 'photo' || preset?.darkBase ? 1 : dark ? 0.31 : 0.86
  return (
    <View pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { backgroundColor: preset?.darkBase ?? p.chatBg }]}>
      {source && <Image accessible={false} source={source} resizeMode="cover" style={{ width: '100%', height: '100%', opacity }} />}
    </View>
  )
}
