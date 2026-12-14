import * as FileSystem from 'expo-file-system/legacy'
import { File } from 'expo-file-system'
import * as Crypto from 'expo-crypto'
import { Platform } from 'react-native'

/**
 * Pictures and PDFs in chats, kept on the phone after the first download. Without it every
 * reload of a chat fetched each photo again, and the bubble sat empty until it
 * came. A photo sent from this phone is stored from its own copy, so it is never
 * downloaded at all. In the cache folder: the phone may clear it when short of
 * space, which only means one more download.
 */

const ROOT = `${FileSystem.cacheDirectory ?? ''}media/`
const PDF_ROOT = `${FileSystem.cacheDirectory ?? ''}chat-pdfs/`
// The Mac app (web build) has no cache folder: a picture is kept in memory as a blob: address
// for as long as the window is open. Without this every picture stayed a spinner there.
const WEB = Platform.OS === 'web'
const files = new Map<string, string>()
/**
 * Web only: the blob: addresses this cache made itself. They are released on sign-out, when no
 * screen of the last account can still be drawing them. Never earlier: a chat bubble keeps its
 * address and hands it to the gallery, copy and save. A picked file's own address (seedMedia)
 * belongs to its picker. Full-size originals do not come here on the web (the viewer keeps its
 * own copy and releases it on close), so what stays is chat-sized pictures.
 */
const owned = new Set<string>()
function release(uri: string): void {
  if (owned.delete(uri)) URL.revokeObjectURL(uri)
}
const pending = new Map<string, Promise<string | null>>()
/** Each picture's shape once seen, so a bubble drawn again has the right size at once. */
const ratios = new Map<string, number>()
/**
 * Bumped on sign-out. Each sign-in saves into its own folder, so a download still
 * running for the last account can neither land in nor delete the next one's pictures.
 */
let generation = 0
let pdfCleanup: Promise<unknown> = Promise.resolve()
const dirOf = (gen: number) => `${ROOT}${gen}/`

/**
 * The same picture under every address the server gives it. Group and alert files come
 * with a signed expiry (`exp`, `sig`) worked out afresh on each load, so the address
 * changes every few seconds while the picture does not.
 */
export function mediaKey(url: string): string {
  const q = url.indexOf('?')
  if (q < 0) return url
  const kept = url
    .slice(q + 1)
    .split('&')
    .filter((part) => part && !/^(exp|sig)=/.test(part))
  return kept.length ? `${url.slice(0, q)}?${kept.join('&')}` : url.slice(0, q)
}

export const cachedMedia = (url: string): string | null => files.get(mediaKey(url)) ?? null
export const knownRatio = (url: string): number | null => ratios.get(mediaKey(url)) ?? null
export const rememberRatio = (url: string, ratio: number): void => {
  ratios.set(mediaKey(url), ratio)
}

async function pathFor(key: string, gen = generation): Promise<string> {
  const name = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key)
  return `${dirOf(gen)}${name}`
}

async function stored(path: string): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(path)
  return info.exists && !info.isDirectory && (info.size ?? 0) > 0
}

function once(key: string, work: () => Promise<string | null>, remember = true): Promise<string | null> {
  const running = pending.get(key)
  if (running) return running
  const started = generation
  const p: Promise<string | null> = work()
    .then(async (uri) => {
      if (started !== generation) {
        // Signed out meanwhile: drop what this saved.
        if (WEB) {
          if (uri) release(uri)
        } else if (uri) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined)
        return null
      }
      if (uri && remember) files.set(key, uri)
      return uri
    })
    .catch(() => null)
    .finally(() => {
      if (pending.get(key) === p) pending.delete(key)
    })
  pending.set(key, p)
  return p
}

/** Copy to a temporary name, then move into place: a cut-off copy is never taken for the picture. */
async function placeFile(path: string, write: (tmp: string) => Promise<boolean>, part = `${path}.${Date.now()}.part`): Promise<string | null> {
  try {
    if (!(await write(part))) return null
    await FileSystem.moveAsync({ from: part, to: path })
    return path
  } finally {
    await FileSystem.deleteAsync(part, { idempotent: true }).catch(() => undefined)
  }
}

async function cacheNativeMedia(key: string, write: (tmp: string) => Promise<boolean>): Promise<string | null> {
  if (!FileSystem.cacheDirectory) return null
  const gen = generation
  await FileSystem.makeDirectoryAsync(dirOf(gen), { intermediates: true }).catch(() => undefined)
  const path = await pathFor(key, gen)
  if (await stored(path)) return path
  return placeFile(path, write)
}

/** The saved copy would not open (cleared by the phone, or damaged): drop it, so it is fetched again. */
export async function forgetMedia(url: string): Promise<void> {
  const key = mediaKey(url)
  files.delete(key)
  if (!FileSystem.cacheDirectory) return
  await FileSystem.deleteAsync(await pathFor(key), { idempotent: true }).catch(() => undefined)
}

/** The picture as a file on the phone, downloading it the first time; null when that fails. */
export function cacheMedia(url: string, headers?: Record<string, string>): Promise<string | null> {
  const key = mediaKey(url)
  const known = files.get(key)
  if (known) return Promise.resolve(known)
  return once(key, async () => {
    if (WEB) {
      const res = await fetch(url, { headers })
      if (!res.ok) return null
      const uri = URL.createObjectURL(await res.blob())
      owned.add(uri)
      return uri
    }
    return cacheNativeMedia(key, async (tmp) => (await FileSystem.downloadAsync(url, tmp, { headers })).status === 200)
  })
}

/** Check disk on every open so Android can evict the file while the app is still running. */
export function cachePdf(identity: string, name: string, source: () => Promise<{ url: string; headers?: Record<string, string> }>): Promise<string | null> {
  if (!FileSystem.cacheDirectory) return Promise.resolve(null)
  const key = `pdf:${identity}`
  const gen = generation
  return once(key, async () => {
    // The identity includes the session, so the disk location stays valid across app restarts.
    const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key)
    const dir = `${PDF_ROOT}${hash}/`
    const stem = Array.from(name.trim().slice(0, -4).replace(/[/\\\u0000-\u001f\u007f]/g, '_')).slice(0, 55).join('') || 'file'
    const path = `${dir}${encodeURIComponent(stem)}.pdf`
    await pdfCleanup
    if (gen !== generation) return null
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined)
    if (await stored(path)) return path
    return placeFile(path, async (tmp) => {
      // A killed process may have left this attachment's partial file behind.
      await FileSystem.deleteAsync(tmp, { idempotent: true })
      const { url, headers } = await source()
      if (gen !== generation) return false
      // The modern Android API streams to disk and rejects interrupted downloads.
      await File.downloadFileAsync(url, new File(tmp), { headers })
      const info = await FileSystem.getInfoAsync(tmp)
      if (!info.exists || info.isDirectory || info.size < 10) return false
      // Android can read these two ranges without loading the PDF into memory.
      const signature = await FileSystem.readAsStringAsync(tmp, { position: 0, length: 5 })
      if (signature !== '%PDF-') return false
      const length = Math.min(info.size, 1024)
      const tail = await FileSystem.readAsStringAsync(tmp, { position: info.size - length, length })
      return gen === generation && tail.includes('%%EOF')
    }, `${path}.part`)
  }, false)
}

/** A photo sent from this phone: store its own copy under the server's address. */
export function seedMedia(url: string, localUri: string): void {
  const key = mediaKey(url)
  if (files.has(key)) return
  void once(key, async () => {
    // The picked file's own blob: or data: address shows as it is.
    if (WEB) return localUri
    return cacheNativeMedia(key, async (tmp) => {
      await FileSystem.copyAsync({ from: localUri, to: tmp })
      return true
    })
  })
}

/** Sign-out: clear the last account's cached pictures and PDFs. */
export function clearMedia(): void {
  generation++
  const keep = String(generation)
  pending.clear()
  files.clear()
  for (const uri of [...owned]) release(uri)
  ratios.clear()
  if (!FileSystem.cacheDirectory) return
  pdfCleanup = pdfCleanup.then(() => FileSystem.deleteAsync(PDF_ROOT, { idempotent: true })).catch(() => undefined)
  // Every earlier sign-in's folder, including ones left by an earlier run of the app.
  void FileSystem.readDirectoryAsync(ROOT)
    .then((names) => Promise.all(names.filter((n) => n !== keep).map((n) => FileSystem.deleteAsync(`${ROOT}${n}`, { idempotent: true }))))
    .catch(() => undefined)
}
