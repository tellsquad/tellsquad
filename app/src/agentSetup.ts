import { serverOrigin } from './independent'

export type AgentSetup = { id: string; key: string; expires: number; pin?: string; until?: number }
export type Permission = {
  label: string
  chats: string[]
  write: boolean
  files?: true
  withdraw?: true
  sendChats?: string[]
  allBots?: true
}
export type Agent = Permission & { id: string; expires: number }
export type AgentAction =
  | { action: 'agents'; scopeVersion: 2; supportsAllBots: true }
  | { action: 'revokeAgent'; id: string }
  | ({ action: 'addAgent'; pair: true; scopeVersion?: 3 } & Permission)
export function mcpLink(origin: string, launch: boolean) {
  return serverOrigin(origin) + (launch ? '/api/tellsquad/launch/mcp' : '/api/tellsquad/v1/mcp')
}
export function validateAgentResponse(action: string, v: any) {
  const opaque = (value: unknown) => typeof value === 'string' && /^[\w-]{43}$/.test(value)
  if (action === 'revokeAgent') return v?.ok === true
  if (action === 'addAgent')
    return (
      opaque(v?.id) &&
      typeof v.key === 'string' &&
      /^tm1_[\w-]{43}$/.test(v.key) &&
      Number.isSafeInteger(v.expires) &&
      (v.pin === undefined ||
        (typeof v.pin === 'string' &&
          /^[A-F0-9]{12}$/.test(v.pin) &&
          Number.isSafeInteger(v.until) &&
          v.until > 0 &&
          v.until <= v.expires))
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
        a.chats.length <= 100 &&
        (a.allBots === undefined ||
          (a.allBots === true && v.scopeVersion === 3 && !a.chats.length && a.sendChats === undefined)) &&
        (a.sendChats === undefined ||
          (Array.isArray(a.sendChats) &&
            a.sendChats.length <= a.chats.length &&
            a.sendChats.every((id) => a.chats.includes(id)))) &&
        a.chats.every((k) => typeof k === 'string' && k.length <= 160) &&
        typeof a.write === 'boolean' &&
        (a.withdraw === undefined || (a.withdraw === true && !a.allBots && a.write)) &&
        (a.files === undefined || (a.files === true && !a.allBots && a.write)) &&
        Number.isSafeInteger(a.expires),
    )
  )
}
