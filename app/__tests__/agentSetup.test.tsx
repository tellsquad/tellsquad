import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import * as Clipboard from 'expo-clipboard'
import { AgentConnections } from '../src/AgentConnections'
import { mcpLink, validateAgentResponse } from '../src/agentSetup'
import type { Api } from '../src/api'

jest.mock('../src/config', () => ({ API_BASE_URL: 'https://openclawlaunch.com' }))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }))
jest.mock('../src/theme', () => ({ usePalette: () => ({}) }))
jest.mock('../src/i18n', () => ({ t: (key: string) => key }))
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }))
const key = 'tm1_' + 'z'.repeat(43)
const id = 'a'.repeat(43)
const expires = Date.now() + 50000
const bots = ['Builds', 'Private'].map((name) => ({ name, key: name, type: 'hermes', chattable: true }))
const open = (agentAccess: jest.Mock) => {
  const api = {
    agentAccess,
    session: () => ({ current: () => true }),
    bots: async () => ({ bots }),
  } as unknown as Api
  return render(<AgentConnections source={{ api }} close={jest.fn()} />)
}

it('copies only a validated server URL and accepts legacy and pairing responses', () => {
  const host = 'https://chat.example.org'
  expect(mcpLink(host, false)).toBe(host + '/api/tellsquad/v1/mcp')
  expect(mcpLink(host, true)).toBe(host + '/api/tellsquad/launch/mcp')
  expect(() => mcpLink(host + '; echo unsafe', false)).toThrow()
  const result = { key, id, expires }
  expect(validateAgentResponse('addAgent', result)).toBe(true)
  const paired = { ...result, pin: '0123ABCDEF89', until: expires }
  expect(validateAgentResponse('addAgent', paired)).toBe(true)
  expect(validateAgentResponse('addAgent', { ...paired, until: expires + 1 })).toBe(false)
  expect(validateAgentResponse('addAgent', { ...paired, pin: 'bad' })).toBe(false)
  expect(validateAgentResponse('addAgent', { key: 'ts1_' + 'z'.repeat(43), id, expires })).toBe(false)
})

it('resets send access on changes and keeps secrets out of the MCP link', async () => {
  const access = jest
    .fn()
    .mockResolvedValueOnce({ agents: [] })
    .mockResolvedValueOnce({ key, id, expires, pin: '0123ABCDEF89', until: expires })
  await open(access)
  await fireEvent.press(await screen.findByText('Builds'))
  const toggle = () => screen.getByLabelText('mcp.write')
  expect(toggle().props.value).toBe(false)
  await fireEvent(toggle(), 'valueChange', true)
  expect(toggle().props.value).toBe(true)
  await fireEvent.press(screen.getByText('Private'))
  expect(toggle().props.value).toBe(false)
  await fireEvent.press(screen.getByText('Private'))
  await fireEvent.press(screen.getByText('mcp.create'))
  await fireEvent.press(await screen.findByText('mcp.copySetup'))
  expect(access).toHaveBeenLastCalledWith({
    action: 'addAgent',
    pair: true,
    chats: ['Builds'],
    label: 'MCP',
    write: false,
  })
  const copy = jest.mocked(Clipboard.setStringAsync)
  expect(copy.mock.calls[0][0]).toBe('https://openclawlaunch.com/api/tellsquad/launch/mcp')
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.getByText('0123 ABCD EF89')).toBeTruthy()
  expect(screen.queryByText('mcp.copyKey')).toBeNull()
  await fireEvent.press(screen.getByText('mcp.manual'))
  expect(screen.queryByText(key)).toBeNull()
  await screen.findByText('common.copied')
  await fireEvent.press(screen.getByText('mcp.copyKey'))
  await waitFor(() => expect(copy).toHaveBeenLastCalledWith(key))
})

it('confirms revocation before removing a connection', async () => {
  const access = jest
    .fn()
    .mockResolvedValueOnce({ agents: [{ id, expires, label: 'My agent', chats: ['Builds'], write: false }] })
    .mockResolvedValueOnce({ ok: true })
  await open(access)
  await fireEvent.press(await screen.findByText('My agent'))
  expect(screen.getAllByText('Builds')).toHaveLength(2)
  await fireEvent.press(screen.getByText('My agent'))
  expect(screen.getAllByText('Builds')).toHaveLength(1)
  await fireEvent.press(await screen.findByText('mcp.revoke'))
  expect(access).toHaveBeenCalledTimes(1)
  await fireEvent.press(screen.getByText('common.remove'))
  await waitFor(() => expect(screen.queryByText('My agent')).toBeNull())
  expect(access).toHaveBeenLastCalledWith({ action: 'revokeAgent', id })
})

it('keeps a connection read only if any selected bot cannot receive messages', async () => {
  const api = {
    session: () => ({ current: () => true }),
    agentAccess: async () => ({ agents: [] }),
    bots: async () => ({ bots: [bots[0], { ...bots[1], chattable: false }] }),
  } as unknown as Api
  await render(<AgentConnections source={{ api }} close={jest.fn()} />)
  await fireEvent.press(await screen.findByText('Builds'))
  await fireEvent.press(screen.getByText('Private'))
  expect(screen.getByLabelText('mcp.write')).toBeDisabled()
})

it('limits mixed sending to the selected chats that can receive messages', async () => {
  const access = jest
    .fn()
    .mockResolvedValueOnce({ agents: [], scopeVersion: 2 })
    .mockResolvedValueOnce({ id, key, expires })
  const api = {
    session: () => ({ current: () => true }),
    agentAccess: access,
    bots: async () => ({ bots: [bots[0], { ...bots[1], chattable: false }] }),
  } as unknown as Api
  await render(<AgentConnections source={{ api }} close={jest.fn()} />)
  await screen.findByText('mcp.pickFirst')
  const toggle = () => screen.getByLabelText('mcp.write')
  expect(toggle()).toBeDisabled()
  await fireEvent.press(screen.getByText('Private'))
  expect(toggle()).toBeDisabled()
  expect(screen.getByText('mcp.alertsOnly')).toBeTruthy()
  await fireEvent.press(screen.getByText('mcp.sendable'))
  expect(screen.queryByText('Private')).toBeNull()
  await fireEvent.press(screen.getByText('mcp.hidden'))
  expect(screen.getByText('Private')).toBeTruthy()
  await fireEvent.press(screen.getByText('mcp.sendable'))
  await fireEvent.press(screen.getByText('mcp.select (1)'))
  expect(toggle()).toBeEnabled()
  await fireEvent(toggle(), 'valueChange', true)
  await fireEvent.press(screen.getByText('mcp.create'))
  await screen.findByText('mcp.copySetup')
  expect(screen.getByText('mcp.copyKey')).toBeTruthy()
  expect(access).toHaveBeenLastCalledWith({
    action: 'addAgent',
    pair: true,
    label: 'MCP',
    chats: ['Private', 'Builds'],
    write: true,
    sendChats: ['Builds'],
  })
})

it('selects 56 chats, changes only search matches and resets write consent', async () => {
  const list = Array.from({ length: 56 }, (_, i) => ({ ...bots[0], name: 'Chat ' + i, key: 'c' + i }))
  const access = jest
    .fn()
    .mockResolvedValueOnce({ agents: [], scopeVersion: 2 })
    .mockResolvedValueOnce({ id, key, expires })
  const api = {
    session: () => ({ current: () => true }),
    agentAccess: access,
    bots: async () => ({ bots: list }),
  } as unknown as Api
  await render(<AgentConnections source={{ api }} close={jest.fn()} />)
  await fireEvent.press(await screen.findByText('mcp.select (56)'))
  expect(screen.getByText(/56\/100/)).toBeTruthy()
  await fireEvent(screen.getByLabelText('mcp.write'), 'valueChange', true)
  await fireEvent.changeText(screen.getByPlaceholderText('share.search'), 'Chat 55')
  await fireEvent.press(screen.getByText('mcp.deselect (1)'))
  expect(screen.getByLabelText('mcp.write').props.value).toBe(false)
  expect(screen.getByText(/55\/100/)).toBeTruthy()
  await fireEvent.changeText(screen.getByPlaceholderText('share.search'), 'missing')
  expect(screen.getByText('saved.noMatch')).toBeTruthy()
  await fireEvent.press(screen.getByText('mcp.create'))
  await screen.findByText('mcp.copySetup')
  expect(access).toHaveBeenLastCalledWith({
    action: 'addAgent',
    pair: true,
    label: 'MCP',
    chats: list.slice(0, -1).map((b) => b.key),
    write: false,
  })
})

it('offers retry after a network error and can close while a request is pending', async () => {
  const access = jest
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ agents: [], scopeVersion: 2 })
  await open(access)
  await fireEvent.press(await screen.findByText('common.retry'))
  await screen.findByText('Builds')
  await screen.unmount()
  const close = jest.fn()
  const api = {
    session: () => ({ current: () => true }),
    agentAccess: () => new Promise(() => {}),
  } as unknown as Api
  await render(<AgentConnections source={{ api }} close={close} />)
  await fireEvent.press(screen.getByLabelText('common.close'))
  expect(close).toHaveBeenCalledTimes(1)
})

it('validates bulk scope and rejects invalid write targets from an untrusted server', () => {
  const grant = {
    id,
    expires,
    label: 'Agent',
    chats: Array.from({ length: 100 }, (_, i) => String(i)),
    write: true,
    sendChats: ['7'],
  }
  const valid = (g: typeof grant) => validateAgentResponse('agents', { agents: [g] })
  expect(valid(grant)).toBe(true)
  expect(valid({ ...grant, chats: [...grant.chats, 'extra'] })).toBe(false)
  expect(valid({ ...grant, sendChats: ['other'] })).toBe(false)
})

it.each([false, true])('defaults all bots to management and respects a read-only choice (write=%s)', async (write) => {
  const agentAccess = jest
    .fn()
    .mockResolvedValueOnce({ agents: [], scopeVersion: 3 })
    .mockResolvedValueOnce({ key, id, expires })
  const api = { agentAccess, session: () => ({ current: () => true }), bots: jest.fn() } as unknown as Api
  await render(<AgentConnections source={{ api }} close={jest.fn()} />)
  await screen.findByText('mcp.allBots')
  expect(api.bots).not.toHaveBeenCalled()
  expect(screen.queryByRole('checkbox')).toBeNull()
  const toggle = screen.getByLabelText('mcp.manage')
  expect(toggle.props.value).toBe(true)
  if (!write) await fireEvent(toggle, 'valueChange', false)
  await fireEvent.press(screen.getByText('mcp.create'))
  await screen.findByText('mcp.copySetup')
  expect(agentAccess).toHaveBeenLastCalledWith({
    action: 'addAgent',
    pair: true,
    chats: [],
    allBots: true,
    scopeVersion: 3,
    write,
    label: 'MCP',
  })
})

it('shows and revokes dynamic access without naming individual bots', async () => {
  const grant = { id, expires, label: 'Agent', chats: [], allBots: true, write: true }
  const agentAccess = jest
    .fn()
    .mockResolvedValueOnce({ agents: [grant], scopeVersion: 3 })
    .mockResolvedValueOnce({ ok: true })
  await open(agentAccess)
  await screen.findByText('Agent')
  expect(screen.queryByText('Builds')).toBeNull()
  await fireEvent.press(screen.getByText('mcp.revoke'))
  await fireEvent.press(screen.getByText('common.remove'))
  await waitFor(() => expect(screen.queryByText('Agent')).toBeNull())
  expect(agentAccess).toHaveBeenLastCalledWith({ action: 'revokeAgent', id })
  expect(
    validateAgentResponse('agents', { agents: [{ ...grant, chats: ['Builds'] }], scopeVersion: 3 }),
  ).toBe(false)
})

it('keeps Cloud management and custom chat consent separate', async () => {
  const session = { origin: 'https://chat.example.org', token: 'ts1_' + 'x'.repeat(43) }
  const rooms = [{ id, title: 'Friend', kind: 'direct' as const, owner: 'me', inviteOpen: 0 as const }]
  const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    headers: { get: () => null },
    text: async () => JSON.stringify({ agents: [], scopeVersion: 3 }),
  } as unknown as Response)
  try {
    await render(<AgentConnections source={{ session, rooms }} close={jest.fn()} />)
    const manage = await screen.findByLabelText('mcp.manage')
    expect(manage.props.value).toBe(true)
    await fireEvent(manage, 'valueChange', false)
    expect(screen.queryByText('Friend')).toBeNull()
    await fireEvent.press(screen.getByText('mcp.choose'))
    await fireEvent.press(screen.getByText('Friend'))
    expect(screen.getByLabelText('mcp.write').props.value).toBe(false)
    await fireEvent(screen.getByLabelText('mcp.write'), 'valueChange', true)
    await fireEvent.press(screen.getByText('mcp.allBots'))
    expect(screen.getByLabelText('mcp.manage').props.value).toBe(false)
    await fireEvent.press(screen.getByText('mcp.choose'))
    expect(screen.getByLabelText('mcp.write')).toBeDisabled()
  } finally {
    fetchSpy.mockRestore()
  }
})

it('requires fresh consent for withdrawal in selected Launch friend chats', async () => {
  const agentAccess = jest.fn().mockResolvedValueOnce({ agents: [], scopeVersion: 3, supportsWithdraw: true }).mockResolvedValueOnce({ key, id, expires })
  const api = {
    agentAccess, session: () => ({ current: () => true }), bots: async () => ({ bots }),
    friends: async () => ({ friends: [
      { name: 'Teammate', handle: 'member', groupId: 'ABCD' },
      { name: 'Former', handle: 'former', groupId: '1234', former: true },
      { name: 'Pending', handle: 'pending', groupId: null },
    ] }),
  } as unknown as Api
  await render(<AgentConnections source={{ api }} close={jest.fn()} />)
  await fireEvent.press(await screen.findByText('mcp.choose'))
  expect(screen.queryByText(/Former|Pending/)).toBeNull()
  await fireEvent.press(await screen.findByText('Teammate (@member)'))
  expect(screen.getByLabelText('mcp.write').props.value).toBe(false)
  await fireEvent(screen.getByLabelText('mcp.write'), 'valueChange', true)
  expect(screen.getByText('mcp.files')).toBeTruthy()
  expect(screen.getByLabelText('mcp.withdraw').props.value).toBe(false)
  await fireEvent(screen.getByLabelText('mcp.withdraw'), 'valueChange', true)
  await fireEvent(screen.getByLabelText('mcp.write'), 'valueChange', false)
  expect(screen.queryByLabelText('mcp.withdraw')).toBeNull()
  await fireEvent(screen.getByLabelText('mcp.write'), 'valueChange', true)
  expect(screen.getByLabelText('mcp.withdraw').props.value).toBe(false)
  await fireEvent(screen.getByLabelText('mcp.withdraw'), 'valueChange', true)
  await fireEvent.press(screen.getByText('mcp.create'))
  await screen.findByText('mcp.copySetup')
  expect(agentAccess).toHaveBeenLastCalledWith({
    action: 'addAgent', pair: true, label: 'MCP', write: true, withdraw: true, chats: ['direct:abcd'],
  })
})

it('requires separate file consent on supporting independent servers and resets it on selection changes', async () => {
  const session = { origin: 'https://chat.example.org', token: 'ts1_' + 'x'.repeat(43) }
  const rooms = [
    { id, title: 'Friend', kind: 'direct' as const, owner: 'me', inviteOpen: 0 as const },
    { id: 'other', title: 'Pending', kind: 'direct' as const, owner: 'me', inviteOpen: 1 as const },
  ]
  const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => ({
    ok: true, headers: { get: () => null },
    text: async () => JSON.stringify(JSON.parse(String(options?.body)).action === 'agents'
      ? { agents: [], scopeVersion: 3, supportsFiles: true, fileChats: [id] } : { key, id, expires }),
  } as unknown as Response))
  try {
    await render(<AgentConnections source={{ session, rooms }} close={jest.fn()} />)
    await fireEvent.press(await screen.findByText('mcp.choose'))
    await fireEvent.press(screen.getByText('Pending'))
    await fireEvent(screen.getByLabelText('mcp.write'), 'valueChange', true)
    expect(screen.queryByLabelText('mcp.files')).toBeNull()
    expect(screen.getByText('mcp.filesPending')).toBeTruthy()
    await fireEvent.press(screen.getByText('Pending'))
    for (let i = 0; i < 2; i++) {
      await fireEvent.press(screen.getByText('Friend'))
      await fireEvent(screen.getByLabelText('mcp.write'), 'valueChange', true)
      expect(screen.getByLabelText('mcp.files').props.value).toBe(false)
      await fireEvent(screen.getByLabelText('mcp.files'), 'valueChange', true)
      if (i === 0) await fireEvent.press(screen.getByText('Friend'))
    }
    await fireEvent.press(screen.getByText('mcp.create'))
    await screen.findByText('mcp.copySetup')
    expect(JSON.parse(String(fetchSpy.mock.calls[1][1]?.body))).toMatchObject({ write: true, files: true, chats: [id] })
  } finally {
    fetchSpy.mockRestore()
  }
})
