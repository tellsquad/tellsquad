import type { ColorValue } from 'react-native'
import type { TabIconName } from './tabIcon'

const outlines = {
  chats: <path d="M20.5 11.6a7.9 7.9 0 0 1-8.2 7.7 9.1 9.1 0 0 1-3.4-.6L4 20l1.1-4a7.3 7.3 0 0 1-1.6-4.5 8 8 0 0 1 8.5-7.7c4.8 0 8.5 3.4 8.5 7.8Z" />,
  groups: <>
    <circle cx="9" cy="8.5" r="3" />
    <path d="M2.8 19c.4-3.4 2.6-5 6.2-5s5.9 1.6 6.3 5M15.7 5.8a2.8 2.8 0 0 1 0 5.5M16.8 14.4c2.7.3 4.2 1.8 4.5 4.6" />
  </>,
  sessions: <>
    <rect x="3.5" y="8.5" width="17" height="12" rx="2.3" />
    <path d="M6 5.6h12M8.5 2.8h7" />
  </>,
  contacts: <>
    <rect x="5" y="3" width="15" height="18" rx="2.4" />
    <circle cx="12.5" cy="9" r="2.1" />
    <path d="M8.8 16.5c.5-3.3 6.9-3.3 7.4 0M3 7h3M3 12h3M3 17h3" />
  </>,
} satisfies Record<TabIconName, React.ReactNode>

export function tabIcon(name: TabIconName) {
  return ({ color }: { color: ColorValue }) => (
    <svg aria-hidden="true" focusable="false" width="26" height="26" viewBox="0 0 24 24"
      fill="none" stroke={typeof color === 'string' ? color : 'currentColor'}
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {outlines[name]}
    </svg>
  )
}
