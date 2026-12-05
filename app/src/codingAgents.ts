/**
 * The coding agents a coding workspace's sub-bot can run, as the server lists them
 * (src/lib/codingWorkspace/agents.ts). Product names, so not translated.
 */
export const CODING_AGENTS = [
  { id: 'opencode', label: 'OpenCode' },
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'dsh', label: 'DeepSeek Harness' },
  { id: 'openclaude', label: 'OpenClaude' },
  { id: 'zero', label: 'Zero' },
  { id: 'aider', label: 'Aider' },
  { id: 'pi', label: 'Pi' },
] as const

export type CodingAgentId = (typeof CODING_AGENTS)[number]['id']
