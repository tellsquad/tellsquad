import { safeLink } from './moderation'
// These accounts have their own server, token namespace and storage. Never use the
// Launch request helper, which handles the signed-in customer's device session.
export const cloudOrigin = 'https://openclawlaunch.com'
export const endpoint = '/api/tellsquad/v1'
export const accountKey = 'tellsquad_independent_v1'
export type Account = { origin: string; token: string }
export type Room = {
  id: string
  title: string
  owner: string
  kind: 'direct' | 'group' | 'bot'
  preview?: string
  inviteOpen: 0 | 1
}
export type Message = { seq: number; sender: string; body: string; at: number; file?: { name: string; size: number } }
export type Listing = { user: string; rooms: Room[]; termsVersion?: string | null }
/** `members` and `canSend`: servers with moderation (info.moderation). */
export type Reading = { messages: Message[]; inviteOpen: boolean; inviteActive?: boolean; members?: string[]; canSend?: boolean }
export type Blocked = { person: string; at: number }
/** What a server's `info` says about blocking and reporting; null when it has none. */
export type Moderation = { terms?: string; privacy?: string }
export class Failure extends Error {
  status: number
  constructor(status: number) {
    super('Tellsquad request failed')
    this.status = status
  }
}

export function serverOrigin(raw: string) {
  const value = raw.trim().replace(/\/$/, '')
  if (value.length > 255 || !/^https:\/\/[a-z0-9.-]+(:[0-9]{1,5})?$/i.test(value)) throw new Failure(400)
  const url = new URL(value)
  if (
    url.origin !== value.toLowerCase() ||
    !url.hostname.split('.').every((x) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(x))
  )
    throw new Failure(400)
  return url.origin
}

/** Blocking, reporting and community rules are offered only by a server that says it has them. */
export function moderationOf(info: unknown): Moderation | null {
  const v = info as { moderation?: unknown; terms?: unknown; privacy?: unknown } | null
  if (!v || v.moderation !== 1) return null
  return { terms: safeLink(v.terms), privacy: safeLink(v.privacy) }
}

const opaque = (value: unknown) => typeof value === 'string' && /^[\w-]{43}$/.test(value)
const human = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{16}$/.test(value)
export function account(origin: string, token: unknown): Account {
  if (typeof token !== 'string' || !/^ts1_[\w-]{43}$/.test(token)) throw new Failure(400)
  return { origin: serverOrigin(origin), token }
}
export function restore(raw: string | null) {
  if (!raw) return null
  try {
    const saved = JSON.parse(raw)
    return account(saved.origin, saved.token)
  } catch {
    return null
  }
}

export async function request(
  server: string | Account,
  action: string,
  data: Record<string, string | number | boolean | string[]> = {},
) {
  const target =
    typeof server === 'string' ? { origin: serverOrigin(server), token: '' } : account(server.origin, server.token)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  try {
    const res = await fetch(target.origin + endpoint, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(target.token ? { Authorization: 'Bearer ' + target.token } : {}),
      },
      body: JSON.stringify({ ...data, action }),
    })
    if (!res.ok) throw new Failure(res.status)
    const maxResponse = action === 'download' ? 14 * 1024 * 1024 : 1100000
    if (
      res.redirected ||
      (res.url && res.url !== target.origin + endpoint) ||
      Number(res.headers.get('content-length')) > maxResponse
    )
      throw new Failure(502)
    const text = await res.text()
    if (text.length > maxResponse) throw new Failure(502)
    const v = JSON.parse(text)
    if (['agents', 'revokeAgent', 'addAgent'].includes(action)) return v // Validated in AgentConnections for both account types.
    const valid =
      v &&
      (
        {
          info: () => v.protocol === 'tellsquad-1' && Array.isArray(v.providers),
          email: () => opaque(v.id),
          verify: () => account(target.origin, v.token),
          list: () =>
            human(v.user) &&
            (v.termsVersion == null || (typeof v.termsVersion === 'string' && v.termsVersion.length <= 32)) &&
            Array.isArray(v.rooms) &&
            v.rooms.length <= 100 &&
            v.rooms.every(
              (r: Room) =>
                r &&
                opaque(r.id) &&
                human(r.owner) &&
                (r.inviteOpen === 0 || r.inviteOpen === 1) &&
                ['direct', 'group', 'bot'].includes(r.kind) &&
                typeof r.title === 'string' &&
                r.title.length <= 64 &&
                (r.preview == null || typeof r.preview === 'string'),
            ),
          read: () =>
            typeof v.inviteOpen === 'boolean' &&
            (v.canSend === undefined || typeof v.canSend === 'boolean') &&
            (v.members === undefined || (Array.isArray(v.members) && v.members.length <= 100 && v.members.every(human))) &&
            Array.isArray(v.messages) &&
            v.messages.length <= 50 &&
            v.messages.every(
              (m: Message) =>
                m &&
                Number.isSafeInteger(m.seq) &&
                (human(m.sender) || m.sender === 'bot') &&
                typeof m.body === 'string' &&
                m.body.length <= 3000 &&
                (m.file === undefined || (m.file && typeof m.file.name === 'string' &&
                  m.file.name.length > 0 && m.file.name.length <= 256 &&
                  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(m.file.name) &&
                  Number.isSafeInteger(m.file.size) && m.file.size > 0 && m.file.size <= 10 * 1024 * 1024)) &&
                Number.isSafeInteger(m.at),
            ),
          download: () => typeof v.contentBase64 === 'string' && v.contentBase64.length <= 13981016 &&
            v.contentBase64.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(v.contentBase64),
          invite: () => opaque(v.invite),
          create: () => opaque(v.room) && (data.kind === 'bot' ? validKey(v.key) : v.key === undefined),
          rotate: () => validKey(v.key),
          join: () => opaque(v.room) && v.key === undefined,
          send: () => v.ok === true,
          blocks: () =>
            Array.isArray(v.blocked) &&
            v.blocked.length <= 1000 &&
            v.blocked.every((b: Blocked) => b && human(b.person) && Number.isSafeInteger(b.at)),
          block: () => v.ok === true,
          unblock: () => v.ok === true,
          // With block, the answer says whether the block was made: anything but a boolean is no answer.
          report: () => v.ok === true && (v.blocked === undefined ? data.block !== true : typeof v.blocked === 'boolean'),
          terms: () => v.ok === true,
          leave: () => v.ok === true,
          logout: () => v.ok === true,
        } as Record<string, () => unknown>
      )[action]?.()
    if (!valid) throw new Failure(502)
    return v
  } finally {
    clearTimeout(timer)
  }
}

function validKey(value: unknown) {
  return typeof value === 'string' && /^tb1_[\w-]{43}$/.test(value)
}
