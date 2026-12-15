import { serverOrigin } from './independent'

export const clients = ['Claude Code', 'Codex', 'MCP'] as const
export type Client = (typeof clients)[number]
export type Permission = { label: string; chats: string[]; write: boolean }
export type Agent = Permission & { id: string; expires: number }
export type AgentAction =
  { action: 'agents' } | { action: 'revokeAgent'; id: string } | ({ action: 'addAgent' } & Permission)
// A server may be self-hosted. Never let it choose which local secret its client reads.
export function connectionNames(suffix: string) {
  if (!/^[0-9a-f]{16}$/.test(suffix)) throw Error('Invalid connection')
  return { name: 'tellsquad_' + suffix, variable: 'TELLSQUAD_MCP_TOKEN_' + suffix.toUpperCase() }
}
export function setup(client: Client, origin: string, launch: boolean, suffix: string) {
  const { name, variable } = connectionNames(suffix)
  const url = serverOrigin(origin) + (launch ? '/api/tellsquad/launch/mcp' : '/api/tellsquad/v1/mcp')
  if (client === 'Codex')
    return 'codex mcp add ' + name + ' --url ' + url + ' --bearer-token-env-var ' + variable
  if (client === 'Claude Code')
    return JSON.stringify(
      {
        mcpServers: {
          [name]: { type: 'http', url, headers: { Authorization: 'Bearer ${' + variable + '}' } },
        },
      },
      null,
      2,
    )
  return url
}
export function validateAgentResponse(action: string, v: any) {
  const opaque = (value: unknown) => typeof value === 'string' && /^[\w-]{43}$/.test(value)
  if (action === 'revokeAgent') return v?.ok === true
  if (action === 'addAgent')
    return (
      opaque(v?.id) &&
      typeof v.key === 'string' &&
      /^tm1_[\w-]{43}$/.test(v.key) &&
      Number.isSafeInteger(v.expires)
    )
  return (
    action === 'agents' &&
    Array.isArray(v?.agents) &&
    v.agents.length <= 25 &&
    v.agents.every(
      (a: Agent) =>
        a &&
        opaque(a.id) &&
        typeof a.label === 'string' &&
        a.label.length <= 48 &&
        Array.isArray(a.chats) &&
        a.chats.length <= 20 &&
        a.chats.every((k) => typeof k === 'string' && k.length <= 160) &&
        typeof a.write === 'boolean' &&
        Number.isSafeInteger(a.expires),
    )
  )
}
