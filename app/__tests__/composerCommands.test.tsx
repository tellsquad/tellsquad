import { useState } from 'react'
import { Platform } from 'react-native'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { Composer } from '../src/chatUi'
import type { ChatCommand } from '../src/types'

jest.mock('@expo/vector-icons/Ionicons', () => 'Icon')
jest.mock('../src/config', () => ({ API_BASE_URL: 'https://example.test' }))
jest.mock('../src/auth', () => ({ useAuth: () => ({ mediaHeaders: () => ({}) }) }))

const menu: ChatCommand[] = [
  { name: 'status', description: 'Model and usage', group: 'Getting started' },
  { name: 'new', description: 'Start fresh', group: 'Getting started' },
  { name: 'peek', args: '<number|name> [more]', description: 'One session', group: 'Other Codex sessions' },
]

function Harness({ commands, initial = '', sent }: { commands?: ChatCommand[]; initial?: string; sent: string[] }) {
  const [text, setText] = useState(initial)
  return (
    <Composer
      value={text}
      onChange={setText}
      onSend={() => { sent.push(text); setText('') }}
      onCommand={(c) => { sent.push(c); setText('') }}
      onAttach={() => {}}
      placeholder="Message"
      commands={commands}
    />
  )
}
const field = () => screen.getByLabelText('Message')

it('has no command button for a bot without commands', async () => {
  await render(<Harness sent={[]} />)
  expect(screen.queryByLabelText('Commands')).toBeNull()
})

it('opens the grouped menu from the button and closes it again', async () => {
  await render(<Harness commands={menu} sent={[]} />)
  await fireEvent.press(screen.getByLabelText('Commands'))
  expect(screen.getByText('GETTING STARTED')).toBeTruthy()
  expect(screen.getByText('OTHER CODEX SESSIONS')).toBeTruthy()
  expect(screen.getByLabelText('/peek: One session')).toBeTruthy()
  await fireEvent.press(screen.getByLabelText('Commands'))
  expect(screen.queryByText('GETTING STARTED')).toBeNull()
})

it('sends a plain command and keeps the draft typed before opening the menu', async () => {
  const sent: string[] = []
  await render(<Harness commands={menu} initial="half a thought" sent={sent} />)
  await fireEvent.press(screen.getByLabelText('Commands'))
  await fireEvent.press(screen.getByLabelText('/status: Model and usage'))
  expect(sent).toEqual(['/status'])
  expect(field().props.value).toBe('half a thought')
  expect(screen.queryByText('GETTING STARTED')).toBeNull()
})

it('fills a command that needs more and shows its hint', async () => {
  const sent: string[] = []
  await render(<Harness commands={menu} sent={sent} />)
  await fireEvent.press(screen.getByLabelText('Commands'))
  await fireEvent.press(screen.getByLabelText('/peek: One session'))
  expect(sent).toEqual([])
  expect(field().props.value).toBe('/peek ')
  expect(JSON.stringify(screen.toJSON())).toContain('<number|name> [more]')
})

describe('Mac keys', () => {
  const os = Platform.OS
  beforeAll(() => { Platform.OS = 'web' })
  afterAll(() => { Platform.OS = os })
  const key = async (k: string, extra: object = {}) => {
    const e = { nativeEvent: { key: k, ...extra }, preventDefault: jest.fn() }
    await fireEvent(field(), 'keyPress', e)
    return e
  }

  it('Tab completes without sending; Enter sends the text as typed', async () => {
    const sent: string[] = []
    await render(<Harness commands={menu} sent={sent} />)
    await fireEvent.changeText(field(), '/st')
    expect((await key('Tab')).preventDefault).toHaveBeenCalled()
    expect(field().props.value).toBe('/status')
    expect(sent).toEqual([])
    await key('Enter')
    expect(sent).toEqual(['/status'])
  })

  it('↓ then Enter picks the highlighted row; Esc closes', async () => {
    const sent: string[] = []
    await render(<Harness commands={menu} sent={sent} />)
    await fireEvent.changeText(field(), '/')
    await key('ArrowDown')
    await key('ArrowDown')
    expect(screen.getByLabelText('/new: Start fresh').props.accessibilityState).toMatchObject({ selected: true })
    await key('Enter')
    expect(sent).toEqual(['/new'])
    await fireEvent.changeText(field(), '/s')
    expect(screen.getByLabelText('/status: Model and usage')).toBeTruthy()
    await key('Escape')
    expect(screen.queryByLabelText('/status: Model and usage')).toBeNull()
    expect(field().props.value).toBe('/s')
  })

  it('a send clears a highlight, so the next Enter does not pick it', async () => {
    const sent: string[] = []
    await render(<Harness commands={menu} initial="hello" sent={sent} />)
    await fireEvent.press(screen.getByLabelText('Commands'))
    await key('ArrowDown')
    await fireEvent.press(screen.getByLabelText('Send'))
    expect(sent).toEqual(['hello'])
    await fireEvent.changeText(field(), 'next')
    await key('Enter')
    expect(sent).toEqual(['hello', 'next'])
  })
})
