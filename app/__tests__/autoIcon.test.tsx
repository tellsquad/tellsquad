import { render, screen } from '@testing-library/react-native'
import { BotAvatar, GroupAvatar } from '../src/ui'
import { autoIconLetter, autoIconTint } from '../shared/autoIcon'
import { botRole } from '../src/botRole'

const mockIcon = jest.fn()
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  const Icon = (props: { name: string }) => { mockIcon(props.name); return null }
  Icon.glyphMap = { 'chart-bar': 1, 'robot-outline': 2, 'basket-outline': 3, 'book-open-variant': 4, 'forum-outline': 5 }
  return Icon
})

describe('automatic icons in Tellsquad', () => {
  beforeEach(() => mockIcon.mockClear())

  it('draws the server icon, a letter for null, and the role icon when the server sends none', async () => {
    await render(<BotAvatar name="Daily Report" icon="chart-bar" seed="instance:a" />)
    expect(mockIcon).toHaveBeenLastCalledWith('chart-bar')
    mockIcon.mockClear()
    await render(<BotAvatar name="jarvis" icon={null} seed="instance:b" />)
    expect(screen.getByText('J', { includeHiddenElements: true })).toBeTruthy()
    expect(mockIcon).not.toHaveBeenCalled()
    await render(<BotAvatar name="Jarvis" />)
    expect(mockIcon).toHaveBeenLastCalledWith(botRole('Jarvis').glyph)
  })

  it('falls back to a letter for an icon this build cannot draw', async () => {
    await render(<BotAvatar name="Writer" icon="icon-from-a-newer-server" seed="instance:c" />)
    expect(screen.getByText('W', { includeHiddenElements: true })).toBeTruthy()
  })

  it('keeps a saved group topic over the automatic icon', async () => {
    await render(<GroupAvatar name="Groceries" topicIcon="book" icon="chart-bar" seed="g" count={0} />)
    expect(mockIcon).toHaveBeenLastCalledWith('book-open-variant')
    await render(<GroupAvatar name="Groceries" icon="chart-bar" seed="g" count={0} />)
    expect(mockIcon).toHaveBeenLastCalledWith('chart-bar')
  })

  it('colours by chat key and letters by the first letter or digit', () => {
    expect(autoIconTint('instance:a')).toEqual(autoIconTint('instance:a'))
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(k => autoIconTint(`instance:${k}`)[0])).size).toBeGreaterThan(1)
    expect(autoIconLetter('  ✨daily')).toBe('D')
    expect(autoIconLetter('买菜')).toBe('买')
    expect(autoIconLetter('')).toBe('?')
  })
})
