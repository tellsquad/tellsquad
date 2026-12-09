import { Image, type ColorValue } from 'react-native'

const sources = {
  chats: require('../assets/tabs/chats.png'),
  groups: require('../assets/tabs/groups.png'),
  sessions: require('../assets/tabs/sessions.png'),
  contacts: require('../assets/tabs/contacts.png'),
}

export type TabIconName = keyof typeof sources

export function tabIcon(name: TabIconName) {
  return ({ color }: { color: ColorValue }) => (
    <Image accessible={false} source={sources[name]} tintColor={color} style={{ width: 26, height: 26 }} />
  )
}
