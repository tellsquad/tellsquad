import { useSyncExternalStore } from 'react'
import { Directory, File, Paths } from 'expo-file-system'
import { Platform } from 'react-native'

export const presets = ['plain', 'coast', 'dune', 'iris', 'midnight', 'evergreen', 'graphite'] as const
type Preset = typeof presets[number]
export type Wallpaper = { kind: Preset } | { kind: 'photo'; uri: string }
const plain: Wallpaper = { kind: 'plain' }
const key = 'tellsquad.wallpaper.v1'
const folder = () => new Directory(Paths.document, key)
const listeners = new Set<() => void>()
let current: Wallpaper | undefined

function read(): Wallpaper {
  if (current) return current
  try {
    const raw = Platform.OS === 'web' ? localStorage.getItem(key) : new File(folder(), 'choice.json').textSync()
    const value = JSON.parse(raw || 'null')
    if (presets.includes(value?.kind)) return current = { kind: value.kind }
    if (value?.kind === 'photo') {
      if (Platform.OS === 'web' && /^data:image\/(?:jpeg|png);base64,/.test(value.uri)) return current = value
      if (Platform.OS !== 'web' && /^photo-[01]$/.test(value.name)) {
        const file = new File(folder(), value.name)
        if (file.exists) return current = { kind: 'photo', uri: file.uri }
      }
    }
  } catch { /* A fresh install or a removed picture starts with the plain background. */ }
  return current = plain
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function useWallpaper() {
  return useSyncExternalStore(subscribe, read, () => plain)
}

export function saveWallpaper(next: Wallpaper) {
  const previous = read()
  if (next === previous) return
  if (Platform.OS === 'web') {
    localStorage.setItem(key, JSON.stringify(next))
  } else {
    const dir = folder()
    dir.create({ intermediates: true, idempotent: true })
    const config = new File(dir, 'choice.json')
    if (next.kind === 'photo') {
      const name = previous.kind === 'photo' && previous.uri.endsWith('/photo-0') ? 'photo-1' : 'photo-0'
      const dest = new File(dir, name)
      if (dest.exists) dest.delete()
      new File(next.uri).copy(dest)
      config.writeSync(JSON.stringify({ kind: 'photo', name }))
      next = { kind: 'photo', uri: dest.uri }
    } else {
      config.writeSync(JSON.stringify(next))
    }
    if (previous.kind === 'photo') {
      try { new File(previous.uri).delete() } catch { /* Removed with the folder at sign-out. */ }
    }
  }
  current = next
  listeners.forEach(fn => fn())
}

export function clearWallpaper() {
  current = plain
  try {
    if (Platform.OS === 'web') localStorage.removeItem(key)
    else if (folder().exists) folder().delete()
  } catch { /* A missing storage backend must never block sign-out. */ }
  listeners.forEach(fn => fn())
}

// Normalize the orientation and bound the size before storing a local desktop copy.
export async function preparePhoto(uri: string): Promise<string> {
  if (Platform.OS !== 'web') return uri
  const photo = new window.Image()
  photo.src = uri
  await photo.decode()
  const scale = Math.min(1, 1440 / Math.max(photo.naturalWidth, photo.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.drawImage(photo, 0, 0, canvas.width, canvas.height)
  const png = canvas.toDataURL('image/png')
  if (png.length <= 2 * 1024 * 1024) return png
  ctx.globalCompositeOperation = 'destination-over'
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', .9)
}
