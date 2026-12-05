import { readCache } from './cache'
import { makeSeenStore, unreadIds } from './seenStore'
import type { GroupListItem, GroupTranscript } from './types'

const store = makeSeenStore('groups:seen')
// Only message timestamps belong here. The old first-list baseline used the device clock.
const messages = makeSeenStore('groups:read-messages')
const migrated = new Set<string>()
let verifying = new Set<string>()
let confirmed = new Map<string, number>()
let pending = new Set<string>()

type Write = (id: string, at: string, allowEarlier?: boolean) => Promise<unknown>
type Group = Pick<GroupListItem, 'id' | 'readAt'> & { lastMessage: { at: string } | null }

function remember(id: string, ms: number): void {
  messages.mark(id, ms)
  store.set(id, messages.get(id)!)
}

export function retryGroupRead(id: string, write: Write): void {
  const at = messages.get(id)
  if (!at || at <= (confirmed.get(id) ?? 0) || pending.has(id)) return
  const session = pending
  session.add(id)
  void write(id, new Date(at).toISOString(), true).then(() => {
    if (pending !== session) return
    confirmed.set(id, Math.max(confirmed.get(id) ?? 0, at))
    session.delete(id)
    retryGroupRead(id, write)
  }, () => {
    // A later group list retries, including after relaunch or loss of connectivity.
    session.delete(id)
  })
}

export function recordGroupRead(id: string, at: string, write: Write): void {
  const ms = Date.parse(at)
  if (!Number.isFinite(ms)) return
  remember(id, ms)
  retryGroupRead(id, write)
}

// An old high-water mark can refer to a line outside the cached conversation.
// Only the server can distinguish that timestamp from a synthetic list baseline.
function verifyLegacy(id: string, old: number, write: Write): void {
  const session = verifying
  if (session.has(id)) return
  session.add(id)
  void write(id, new Date(old).toISOString()).then(() => {
    if (verifying !== session) return
    migrated.add(id)
    confirmed.set(id, Math.max(confirmed.get(id) ?? 0, old))
    remember(id, confirmed.get(id)!)
  }, (error: unknown) => {
    if (verifying !== session || (error as { status?: number } | null)?.status !== 404) return
    migrated.add(id)
    const remote = confirmed.get(id)
    if (remote) remember(id, remote)
  }).finally(() => session.delete(id))
}

export function mergeGroupReads(groups: Group[], write: Write): void {
  for (const group of groups) {
    if (group.readAt === undefined) continue
    const id = group.id
    const server = group.readAt ? Date.parse(group.readAt) : 0
    if (server) confirmed.set(id, Math.max(server, confirmed.get(id) ?? 0))
    if (!migrated.has(id)) {
      const old = store.get(id)
      if (old && old > (confirmed.get(id) ?? 0) && !messages.get(id)) {
        const cached = readCache<GroupTranscript>(`group:${id}`)
        if (!cached?.messages.some(m => Date.parse(m.createdAt) === old)) {
          if (cached || server) verifyLegacy(id, old, write)
          continue
        }
        remember(id, old)
      }
      migrated.add(id)
    }
    if (server) remember(id, server)
    retryGroupRead(id, write)
  }
}

export const markGroupSeen = store.mark
export const unreadGroups = unreadIds
export const baselineGroups = store.baseline
export const groupSeenNow = store.now
export const useGroupSeen = store.use
export function resetGroupSeen(): void {
  migrated.clear()
  verifying = new Set()
  confirmed = new Map()
  pending = new Set()
  messages.reset()
  store.reset()
}
