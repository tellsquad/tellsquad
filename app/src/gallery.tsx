import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { galleryKey, galleryOrder, type GalleryPlace } from './galleryLogic'
import { type ImageSrc } from './imageActions'
import { ImageViewer } from './ImageViewer'

/** A picture a bubble can open. The source is read when shown, so its sign-in headers are current. */
type Entry = GalleryPlace & { source: () => ImageSrc | null; name: string }

type Gallery = {
  set: (e: Entry) => void
  remove: (key: string) => void
  open: (key: string) => void
}

/** Show another of the chat's pictures; false when it has left the chat in the meantime. */
type GoTo = () => boolean

const GalleryContext = createContext<Gallery | null>(null)

/**
 * One image viewer for a whole chat: the bubbles register their pictures here, and the
 * viewer steps through them in chat order (swipe, or the arrows at the sides).
 * `order` is the chat's message ids, oldest first. Only bubbles the list has drawn
 * are known, which covers a good stretch either side of the one opened.
 */
export function GalleryProvider({ order, children }: { order: readonly string[]; children: ReactNode }) {
  const entries = useRef(new Map<string, Entry>()).current
  const [openKey, setOpenKey] = useState<string | null>(null)
  const openNow = useRef<string | null>(null)
  openNow.current = openKey
  // Bumped when the pictures change while the viewer is open, so it redraws with them.
  const [, setVersion] = useState(0)
  // The picture last shown: kept so the viewer can fade out, and in case its bubble
  // leaves the list while it is open.
  const shown = useRef<{ key: string; source: ImageSrc; name: string } | null>(null)
  const gallery = useMemo<Gallery>(
    () => ({
      set: (e) => {
        entries.set(e.key, e)
        if (openNow.current) setVersion((v) => v + 1)
      },
      remove: (key) => {
        entries.delete(key)
        if (openNow.current) setVersion((v) => v + 1)
      },
      open: (key) => {
        if (entries.has(key)) setOpenKey(key)
      },
    }),
    [entries],
  )
  const close = useCallback(() => setOpenKey(null), [])
  // Checked when the slide toward it ends, not when it starts: a poll can drop it in between.
  const goTo = (key: string): GoTo => () => {
    if (!openNow.current || !entries.has(key)) return false
    setOpenKey(key)
    return true
  }

  const list = openKey ? galleryOrder([...entries.values()], order) : []
  const index = openKey ? list.findIndex((e) => e.key === openKey) : -1
  const entry = index >= 0 ? list[index] : null
  const source = entry?.source() ?? null
  if (entry && source) shown.current = { key: entry.key, source, name: entry.name }
  const view = shown.current
  const prevKey = index > 0 ? list[index - 1].key : null
  const nextKey = index >= 0 && index < list.length - 1 ? list[index + 1].key : null

  return (
    <GalleryContext.Provider value={gallery}>
      {children}
      {view ? (
        <ImageViewer
          source={view.source}
          name={view.name}
          visible={openKey !== null}
          onClose={close}
          onPrev={prevKey ? goTo(prevKey) : undefined}
          onNext={nextKey ? goTo(nextKey) : undefined}
          position={index >= 0 && list.length > 1 ? { n: index + 1, total: list.length } : undefined}
          pictureKey={view.key}
        />
      ) : null}
    </GalleryContext.Provider>
  )
}

/**
 * Register a bubble's picture with the chat's viewer. Returns how to open it there, or
 * null when the bubble is not inside a GalleryProvider (it then shows its own viewer).
 * `sub` tells pictures in one message apart: 0 for its attachment, 1+ for MEDIA: files.
 */
export function useGalleryPicture(messageId: string | undefined, sub: number, source: ImageSrc | null, name: string): (() => void) | null {
  const gallery = useContext(GalleryContext)
  const latest = useRef(source)
  latest.current = source
  const key = messageId ? galleryKey(messageId, sub) : null
  const uri = source?.uri ?? null
  useEffect(() => {
    if (!gallery || !key || !messageId || !uri) return
    gallery.set({ key, messageId, sub, source: () => latest.current, name })
    return () => gallery.remove(key)
  }, [gallery, key, messageId, sub, uri, name])
  return useMemo(() => (gallery && key && uri ? () => gallery.open(key) : null), [gallery, key, uri])
}
