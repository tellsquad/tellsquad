import { requireNativeView } from 'expo'
import type { ComponentType } from 'react'
import { Platform, View, type ViewProps } from 'react-native'

/**
 * Wrap an inverted list in this so a mouse wheel scrolls it the normal way.
 * Android only: nothing else has the problem, or this module.
 */
export const WheelFlip: ComponentType<ViewProps> = Platform.OS === 'android' ? requireNativeView('WheelFlip') : View
