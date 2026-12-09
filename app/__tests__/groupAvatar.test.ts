import { groupAvatar } from '../src/groupAvatar'

it.each([
  ['买菜', 'basket-outline'],
  ['work', 'briefcase-outline'],
  ['life', 'leaf'],
  ['medical', 'hospital-box-outline'],
  ['提醒', 'bell-outline'],
  ['Reminder-important', 'bell-outline'],
  ['宝宝', 'home-outline'],
  ['study', 'book-open-variant'],
  ['general2', 'forum-outline'],
])('shows the topic icon for %s in existing and newly named groups', (name, glyph) => {
  expect(groupAvatar(name).glyph).toBe(glyph)
})

it('prefers a saved icon and infers a topic for old or unsupported values', () => {
  expect(groupAvatar('work', 'book').glyph).toBe('book-open-variant')
  expect(groupAvatar('work', 'chat').glyph).toBe('forum-outline')
  expect(groupAvatar('work', 'obsolete')).toEqual(groupAvatar('work', null))
})
