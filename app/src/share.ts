import { ShareIntake, type SharedRaw } from '../modules/share-intake'
import type { FileBot, GroupListItem, InboxBot, PickedFile } from './types'
import { setUpdateHold } from './updateHold'
import { limitMb, MAX_FILE_BYTES } from './pickFile'

/**
 * Something shared to Bot Inbox from another app (Android's share menu):
 * files and/or text, held here while the person picks the chat it goes to.
 */
export interface IncomingShare {
  files: PickedFile[]
  text: string
  /** Names of files left out for being over `limitMb`. */
  tooLarge: string[]
  /** The size limit those were over, in MB: 10 from another app, 100 from inside this one. */
  limitMb: number
  failed: string[]
  /** Files past the first ten. */
  skipped: number
}

/** A browser shares the page title as the subject and the address as the text: keep both. */
export function shareText(text: string | null, subject: string | null): string {
  const body = (text ?? '').trim()
  const title = (subject ?? '').trim()
  if (title && /^https?:\/\/\S+$/i.test(body) && !body.includes(title)) return `${title}\n${body}`
  return body || title
}

/** Some apps share a file named from its URL ("Monthly%20Statement.csv"): show it as written. */
export function shareFileName(name: string): string {
  if (!/%[0-9a-f]{2}/i.test(name)) return name
  try {
    const decoded = decodeURIComponent(name)
    return decoded && !/[\\/\u0000-\u001f]/.test(decoded) ? decoded : name
  } catch {
    return name
  }
}

/**
 * What APKs before 0.7.2 copy per shared file. Newer ones say their own limit
 * (ShareIntake.shareMaxBytes, 100 MB), so the message names the real one.
 */
export const SHARE_INTAKE_BYTES = 10 * 1024 * 1024
const shareIntakeBytes = (): number => ShareIntake?.shareMaxBytes || SHARE_INTAKE_BYTES

export function toIncoming(raw: SharedRaw): IncomingShare | null {
  const files = raw.files.filter((f) => f.uri && !f.tooLarge).map((f) => ({ uri: f.uri as string, name: shareFileName(f.name), type: f.type, size: f.size }))
  const tooLarge = raw.files.filter((f) => f.tooLarge).map((f) => shareFileName(f.name))
  const failed = raw.files.filter((f) => !f.uri && !f.tooLarge).map((f) => shareFileName(f.name))
  const text = shareText(raw.text, raw.subject)
  if (!files.length && !text && !tooLarge.length && !failed.length) return null
  return { files, text, tooLarge, limitMb: limitMb(shareIntakeBytes()), failed, skipped: raw.skipped }
}

export type ShareTarget =
  | { kind: 'chat'; key: string; name: string; bot: InboxBot; at: string }
  | { kind: 'group'; key: string; name: string; group: GroupListItem; at: string }
  | { kind: 'saved'; key: string; name: string; fileBot: FileBot; at: string }

/** Bot chats whose route takes files: Hermes/OpenClaw (into the workspace) and external bots (as a link to their webhook). */
export function takesFiles(key: string): boolean {
  return key.startsWith('instance:') || key.startsWith('inbox_bot:')
}

/**
 * Where a share can go, most recent first. Coding chats accept one file per message.
 */
export function shareTargets(bots: InboxBot[], groups: GroupListItem[], fileCount: number, saved: FileBot[] = []): ShareTarget[] {
  const chats: ShareTarget[] = bots
    .filter((b) => b.chattable && (b.type === 'coding_workspace'
      ? fileCount === 1 && b.key.startsWith('coding_workspace:')
      : fileCount === 0 || takesFiles(b.key)))
    .map((b) => ({ kind: 'chat', key: b.key, name: b.name, bot: b, at: b.lastMessage?.at ?? '' }))
  const rooms: ShareTarget[] = groups.map((g) => ({ kind: 'group', key: g.id, name: g.name, group: g, at: g.lastMessage?.at ?? '' }))
  // Saved chats come first: keeping a file for yourself is the commonest share.
  const keep: ShareTarget[] = saved.map((f) => ({ kind: 'saved', key: f.id, name: f.name, fileBot: f, at: f.last?.at ?? f.createdAt }))
  return [...keep.sort((a, b) => b.at.localeCompare(a.at)), ...[...chats, ...rooms].sort((a, b) => b.at.localeCompare(a.at))]
}

let incoming: IncomingShare | null = null
let independent = false
let shareEpoch = 0
export const currentShareEpoch = () => shareEpoch
export function setIndependentAccount(active: boolean) {
  independent = active
  shareEpoch++
  dropShare(incoming)
  deliveries.clear()
}
export const currentShare = (): IncomingShare | null => incoming
export const clearShare = () => {
  incoming = null
  setUpdateHold('share-waiting', false)
}

/**
 * Backed out of "Send to…" without sending: free the in-memory copies the Mac app made for the
 * share that screen held (blob: addresses), and drop it if it is still the waiting one. A sent
 * share is never passed here: its files stay for the chat that uploads them.
 */
export function dropShare(held: IncomingShare | null): void {
  for (const f of held?.files ?? []) {
    if (f.uri.startsWith('blob:')) URL.revokeObjectURL(f.uri)
  }
  if (incoming === held) clearShare()
}

/** Files from inside the app (a file bot's file) go through the same "Send to…" screen. */
export function startShare(files: PickedFile[], epoch = shareEpoch): boolean {
  if (independent || epoch !== shareEpoch) {
    for (const f of files) if (f.uri.startsWith('blob:')) URL.revokeObjectURL(f.uri)
    return false
  }
  incoming = {
    files: files.filter((f) => f.size === null || f.size <= MAX_FILE_BYTES),
    text: '',
    tooLarge: files.filter((f) => f.size !== null && f.size > MAX_FILE_BYTES).map((f) => f.name),
    limitMb: limitMb(MAX_FILE_BYTES),
    failed: [],
    skipped: 0,
  }
  setUpdateHold('share-waiting', true)
  return true
}

/** Reads a share waiting in the native module; true when there is one to show. */
export async function checkShare(): Promise<boolean> {
  if (!ShareIntake) return false
  // Held from before the native side takes the share (it copies the files first) until it
  // is sent or dropped: it lives only in memory, and signing in first can take a while.
  setUpdateHold('share-waiting', true)
  const epoch = shareEpoch
  const raw = await ShareIntake.takeShare().catch(() => null)
  if (independent || epoch !== shareEpoch) {
    if (!incoming) setUpdateHold('share-waiting', false)
    return false
  }
  const s = raw ? toIncoming(raw) : null
  if (s) incoming = s
  else if (!incoming) setUpdateHold('share-waiting', false)
  return s !== null
}

/** Called when another app shares while Bot Inbox is open. */
export function onShareArrived(cb: () => void): () => void {
  const sub = ShareIntake?.addListener('onShare', cb)
  return () => sub?.remove()
}

// What was sent from the share screen, picked up by the chat or group it opens.
export interface Delivery {
  files: PickedFile[]
  text: string
}
const deliveries = new Map<string, Delivery>()
export const deliverShare = (target: string, d: Delivery) => {
  deliveries.set(target, d)
}
export function takeDelivery(target: string): Delivery | null {
  const d = deliveries.get(target) ?? null
  deliveries.delete(target)
  return d
}
