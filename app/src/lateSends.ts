/**
 * A send that settles after its chat screen closed (failed, or refused and to be
 * queued again). If the same chat is open again by then, the open screen takes
 * it; otherwise the caller writes it to the saved copy, which the next screen
 * reads. Without this, a screen opened in between would never see it and would
 * overwrite the saved copy with its own state.
 */
export type LateSend<T> = { kind: 'failed' | 'queued'; item: T }

const subs = new Map<string, Set<(l: LateSend<unknown>) => void>>()

export function onLateSend<T>(key: string, fn: (l: LateSend<T>) => void): () => void {
  let set = subs.get(key)
  if (!set) subs.set(key, (set = new Set()))
  const f = fn as (l: LateSend<unknown>) => void
  set.add(f)
  return () => {
    set.delete(f)
    if (set.size === 0) subs.delete(key)
  }
}

/** Hand a late send to an open screen for `key`; false when none is open. */
export function deliverLateSend<T>(key: string, late: LateSend<T>): boolean {
  const set = subs.get(key)
  if (!set || set.size === 0) return false
  for (const f of set) f(late)
  return true
}
