import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { LogoEditor } from '../src/LogoEditor'
import { BotAvatar, GroupAvatar } from '../src/ui'
import { pickFile } from '../src/pickFile'

const mockSetLogo = jest.fn()
jest.mock('../src/auth', () => ({ useApi: () => ({ setLogo: mockSetLogo }) }))
// The community rules are agreed here; their gate has its own tests (publishRules).
jest.mock('../src/launchModeration', () => ({
  ...jest.requireActual('../src/launchModeration'),
  useLaunchTerms: () => ({ allowed: () => true, agreedNow: () => true, element: null }),
}))
jest.mock('../src/pickFile', () => ({ pickFile: jest.fn(), pickFailureText: () => null }))
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => () => null)

function Profile({ group }: { group: boolean }) {
  const [logo, setLogo] = useState<string>()
  return <>
    {group ? <GroupAvatar name="Team" count={2} logo={logo} /> : <BotAvatar name="Bot" logo={logo} />}
    <LogoEditor chatKey={group ? 'group:g' : 'instance:b'} logo={logo} onSaved={setLogo} />
  </>
}

it.each([false, true])('applies and removes a chosen logo (group = %s)', async group => {
  const file = { uri: 'file:///logo.png', name: 'logo.png', type: 'image/png', size: 100 }
  const logo = 'data:image/png;base64,TEST'
  const key = group ? 'group:g' : 'instance:b'
  jest.mocked(pickFile).mockResolvedValueOnce({ ok: true, file })
  mockSetLogo.mockResolvedValueOnce({ logo }).mockResolvedValueOnce({ logo: null })
  await render(<Profile group={group} />)
  await fireEvent.press(screen.getByLabelText('Choose logo'))
  await waitFor(() => expect(JSON.stringify(screen.toJSON())).toContain(logo))
  expect(mockSetLogo).toHaveBeenCalledWith(key, file)
  await fireEvent.press(screen.getByLabelText('Remove logo'))
  await waitFor(() => expect(JSON.stringify(screen.toJSON())).not.toContain(logo))
  expect(mockSetLogo).toHaveBeenCalledWith(key, null)
})
