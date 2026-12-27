import * as FileSystem from 'expo-file-system/legacy'
import { Platform } from 'react-native'
import { router } from 'expo-router'
import { ApiError, MAX_SEND_TEXT, type Api, type ApiSession } from './api'
import { mimeFor } from './fileBots'
import { batchFiles } from './pickFile'
import type { SaveParts } from './saveToSaved'
import type { PickedFile } from './types'
import { t } from './i18n'

/**
 * "Send to…" on a message: its text and files go to a friend's chat or one of my groups,
 * like forwarding in WeChat. Files are downloaded with the app's own sign-in (or taken from
 * the phone while still sending) and uploaded again, so the other chat keeps its own copy.
 */

/** Longest line a group or friend chat takes (server MAX_TEXT). */
export { MAX_SEND_TEXT }
/** Most files one upload takes (GROUP_MAX_FILES). */
const MAX_FILES_PER_SEND = 10
/** A caption safe with a full batch of files (GROUP_ATTACHMENT_TEXT_LIMIT less the per-file room). */
const MAX_CAPTION = 2_000

let pending: { parts: SaveParts; from: string } | null = null

/** Open the picker for this message. */
export function startSendTo(parts: SaveParts, from: string): void {
  pending = { parts, from }
  router.push('/send-to')
}

/** What the picker is sending; null once it is done or never started. */
export const pendingSendTo = (): { parts: SaveParts; from: string } | null => pending
export const clearSendTo = (): void => {
  pending = null
}

/** The forwarded text: a line saying where it came from, then the message, cut to what a chat takes. */
export function forwardText(text: string, from: string): string {
  const body = text.trim()
  if (!body) return ''
  const head = from ? `${t('sendTo.forwardedFrom', { name: from })}\n` : ''
  const room = MAX_SEND_TEXT - head.length
  return head + (body.length > room ? `${body.slice(0, room - 1)}…` : body)
}

/** Longest a later batch waits for the bots to finish the one before: a Hermes reply may run an hour (server upstream.ts). */
const TURN_WAIT_MS = 65 * 60_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Sends a batch, waiting while the bots still answer what went before: the server
 * takes one turn at a time and answers 409 turn_in_progress meanwhile. `isBusy` is
 * a cheap check asked first, so a big upload is not sent again and again only to
 * be refused; the 409 still covers a turn that starts in between.
 */
export async function sendWhenFree<T>(
  send: () => Promise<T>,
  isBusy?: () => Promise<boolean>,
  waitMs = TURN_WAIT_MS,
  stepMs = 4_000,
): Promise<T> {
  const until = Date.now() + waitMs
  for (;;) {
    if (isBusy) {
      // Busy: wait and ask again. A check that fails says nothing: wait one step, then try the upload.
      while (Date.now() + stepMs <= until) {
        const busy = await isBusy().catch(() => null)
        if (busy === false) break
        await sleep(stepMs)
        if (busy === null) break
      }
    }
    try {
      return await send()
    } catch (e) {
      // The bots are still answering, or the server is reading too many files at once: both pass.
      const busy =
        e instanceof ApiError && ((e.status === 409 && e.code === 'turn_in_progress') || (e.status === 429 && e.code === 'uploads_busy'))
      if (!busy || Date.now() + stepMs > until) throw e
      await sleep(stepMs)
    }
  }
}

/** A file's size on the phone, or null when it cannot be read (it then counts as 0 when batching). */
async function sizeOf(uri: string): Promise<number | null> {
  try {
    const info = await FileSystem.getInfoAsync(uri)
    return info.exists && typeof info.size === 'number' ? info.size : null
  } catch {
    return null
  }
}

async function localCopy(f: { name: string; url?: string; localUri?: string }, headers: Record<string, string> | undefined): Promise<{ file: PickedFile; temp: string | null }> {
  const type = mimeFor(f.name)
  if (f.localUri) return { file: { uri: f.localUri, name: f.name, type, size: Platform.OS === 'web' ? null : await sizeOf(f.localUri) }, temp: null }
  if (!f.url) throw new Error(`${f.name}: nothing to send`)
  if (Platform.OS === 'web') {
    const res = await fetch(f.url, { headers })
    if (!res.ok) throw new Error(`${f.name}: download failed (${res.status})`)
    const blob = await res.blob()
    return { file: { uri: URL.createObjectURL(blob), name: f.name, type, size: blob.size }, temp: null }
  }
  if (!FileSystem.cacheDirectory) throw new Error(`${f.name}: no space to copy it`)
  const temp = `${FileSystem.cacheDirectory}sendto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const res = await FileSystem.downloadAsync(f.url, temp, { headers })
  if (res.status !== 200) throw new Error(`${f.name}: download failed (${res.status})`)
  return { file: { uri: res.uri, name: f.name, type, size: await sizeOf(res.uri) }, temp }
}

/** The sign-in a forward started under ended (a sign-out, or another account): it stops, saying nothing. */
export class SendToAccountChanged extends Error {
  constructor() {
    super('signed in as someone else')
  }
}

/**
 * Send the message into one chat. Throws when nothing went; `failed` lists files that did not.
 * Everything goes as `asOf`, the sign-in that started it: each send, and each try again, first
 * checks it is still the one, so what one account forwards never goes out as the next one.
 * What went is taken off `parts` as it goes, so trying the SAME chat again after a failure
 * part way through sends only the rest. Give each chat its own copy (see send-to.tsx).
 */
export async function sendToChat(
  api: Api,
  headers: Record<string, string> | undefined,
  groupId: string,
  parts: SaveParts,
  from: string,
  asOf: ApiSession = api.session(),
): Promise<{ failed: string[] }> {
  const still = () => {
    if (!asOf.current()) throw new SendToAccountChanged()
  }
  const text = forwardText(parts.text, from)
  const failed: string[] = []
  const copies: { file: PickedFile; temp: string | null; src: SaveParts['files'][number] }[] = []
  try {
    for (const f of parts.files) {
      try {
        copies.push({ ...(await localCopy(f, headers)), src: f })
      } catch (e) {
        failed.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (copies.length === 0 && !text) throw new Error(failed[0] ?? t('sendTo.nothing'))
    if (copies.length === 0) {
      still()
      await api.sendGroup(groupId, text)
      parts.text = ''
      return { failed }
    }
    // A short text goes with the last batch of files, as when sending from the chat itself;
    // a long one first, on its own (a caption has a smaller limit than a line).
    const caption = text.length <= MAX_CAPTION ? text : ''
    if (text && !caption) {
      still()
      await api.sendGroup(groupId, text)
      parts.text = ''
    }
    // One upload takes up to 10 files and 100 MB in all.
    const batches = batchFiles(copies.map((c) => ({ ...c, size: c.file.size })), MAX_FILES_PER_SEND)
    const isBusy = async () => {
      still()
      return (await api.groupMessages(groupId)).turn?.running === true
    }
    // Each batch waits for the bots to finish with what went before (the text, or the batch before).
    for (const [i, batch] of batches.entries()) {
      const last = i === batches.length - 1
      const files = batch.map((c) => c.file)
      await sendWhenFree(() => {
        still()
        return api.sendGroupFiles(groupId, files, last ? caption : '')
      }, isBusy)
      const sent = new Set(batch.map((c) => c.src))
      parts.files = parts.files.filter((f) => !sent.has(f))
      if (last) parts.text = ''
    }
    return { failed }
  } finally {
    for (const c of copies) {
      if (c.temp) await FileSystem.deleteAsync(c.temp, { idempotent: true }).catch(() => undefined)
      else if (Platform.OS === 'web' && c.file.uri.startsWith('blob:')) URL.revokeObjectURL(c.file.uri)
    }
  }
}
