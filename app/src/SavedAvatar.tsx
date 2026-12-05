import { StyleSheet, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'

/** The Saved chat's picture: a bookmark, shaped like the bots' letter avatars beside it. */
export const SAVED_COLOR = '#0ea5e9'

export function SavedAvatar({ size = 38 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: SAVED_COLOR,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: 'rgba(127,127,127,0.5)',
      }}
    >
      <Ionicons name="bookmark" size={size * 0.5} color="#fff" />
    </View>
  )
}
