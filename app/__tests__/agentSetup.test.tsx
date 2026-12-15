import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import * as Clipboard from 'expo-clipboard'
import { AgentConnections } from '../src/AgentConnections'
import { setup, validateAgentResponse } from '../src/agentSetup'
import type { Api } from '../src/api'

jest.mock('../src/config', () => ({ API_BASE_URL: 'https://openclawlaunch.com' }))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }))
jest.mock('../src/theme', () => ({ usePalette: () => ({}) }))
jest.mock('../src/i18n', () => ({ t: (key: string) => key }))
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('expo-crypto', () => ({ getRandomBytes: () => new Uint8Array(8).fill(170) }))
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

it('generates safe client settings for the selected server', () => {
  const suffix = 'f000000000000001'
  const host = 'https://chat.example.org'
  const url = host + '/api/tellsquad/v1/mcp'
  expect(JSON.parse(setup('Claude Code', host, false, suffix)).mcpServers.tellsquad_f000000000000001).toEqual(
    {
      type: 'http',
      url,
      headers: { Authorization: 'Bearer ${TELLSQUAD_MCP_TOKEN_F000000000000001}' },
    },
  )
  expect(setup('Codex', host, false, suffix)).toBe(
    'codex mcp add tellsquad_f000000000000001 --url ' +
      url +
      ' --bearer-token-env-var TELLSQUAD_MCP_TOKEN_F000000000000001',
  )
  expect(setup('MCP', host, false, suffix)).toBe(url)
  expect(() => setup('Codex', host + '; echo unsafe', false, suffix)).toThrow()
  expect(() => setup('Codex', host, true, '; rm')).toThrow()
  expect(setup('Codex', host, true, '0000000000000002')).not.toContain('TELLSQUAD_MCP_TOKEN_F000000000000001')
  expect(validateAgentResponse('addAgent', { key: 'ts1_' + 'z'.repeat(43), id, expires })).toBe(false)
})

it('resets send access on changes and keeps the token out of the prompt', async () => {
  const access = jest.fn().mockResolvedValueOnce({ agents: [] }).mockResolvedValueOnce({ key, id, expires })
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
    chats: ['Builds'],
    label: 'Claude Code',
    write: false,
  })
  const copy = jest.mocked(Clipboard.setStringAsync)
  expect(copy.mock.calls[0][0]).toContain('mcp.instruction')
  expect(copy.mock.calls[0][0]).toContain('/api/tellsquad/launch/mcp')
  expect(copy.mock.calls[0][0]).toContain('TELLSQUAD_MCP_TOKEN_AAAAAAAAAAAAAAAA')
  expect(copy.mock.calls[0][0]).not.toContain(key)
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
