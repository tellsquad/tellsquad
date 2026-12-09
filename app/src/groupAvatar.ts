import { groupTopic, type GroupTopic } from '../shared/groupTopic'

const icons = {
  basket: { glyph: 'basket-outline', color: '#317854', background: '#e1f1df' },
  briefcase: { glyph: 'briefcase-outline', color: '#86552b', background: '#f5e7d8' },
  bell: { glyph: 'bell-outline', color: '#6d4d98', background: '#ede4f8' },
  medical: { glyph: 'hospital-box-outline', color: '#a24458', background: '#fae4e7' },
  leaf: { glyph: 'leaf', color: '#266f6b', background: '#dbf1ee' },
  book: { glyph: 'book-open-variant', color: '#4c578c', background: '#e7eafa' },
  home: { glyph: 'home-outline', color: '#96502e', background: '#f8e5d9' },
  chat: { glyph: 'forum-outline', color: '#39569e', background: '#e4ebfa' },
} as const satisfies Record<GroupTopic, { glyph: string; color: string; background: string }>

export function groupAvatar(name: string, savedTopic?: string | null) {
  return icons[groupTopic(name, savedTopic)]
}
