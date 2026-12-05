export const CODING_NEW_CHAT_COMMAND = '/new'

export function codingNewChatDisabled(args: {
  coding: boolean
  activeRun: boolean
  sending: boolean
  queued: number
  failed: number
  empty: boolean
  starting?: boolean
}): boolean {
  return (
    !args.coding ||
    !!args.starting ||
    args.activeRun ||
    args.sending ||
    args.queued > 0 ||
    args.failed > 0 ||
    args.empty
  )
}

export function codingNewChatCacheKeys(key: string, viewSession?: string): string[] {
  const keys = viewSession ? [`chat:${key}:${viewSession}`, `chat:${key}`] : [`chat:${key}`]
  return [...keys, `failed:${key}`, `queue:${key}`]
}
