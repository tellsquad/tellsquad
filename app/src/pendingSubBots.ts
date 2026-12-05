import { useSyncExternalStore } from 'react'
import { ApiError, type Api } from './api'
import { errorMessage } from './hooks'
import type { InboxBot } from './types'
import { t } from './i18n'

/*
 * Sub-bots being added. An add takes up to a minute, so it runs here, outside any
 * screen: the person keeps using the app, the Bots list shows a "Setting up…" row
 * under the bot, and a bar says when it is ready. Adds to the same bot wait their
 * turn, because the server takes one at a time per bot.
 *
 * If the app is closed first, the server still finishes and sends a push.
 */

export type PendingSubBot = {
  id: string
  /** The bot it goes in. */
  parentKey: string
  parentSourceId: string
  parentName: string
  name: string
  state: 'waiting' | 'adding' | 'failed'
  message?: string
  /** A coding workspace's sub-bot: the coding agent it runs. */
  harness?: string
}

/** webUrl: where it opens when it has no chat in the app (a coding workspace's sub-bot). */
export type ReadySubBot = { key: string; name: string; parentName: string; webUrl?: string }

let items: PendingSubBot[] = []
let ready: ReadySubBot | null = null
const listeners = new Set<() => void>()
const changedListeners = new Set<() => void>()
const queues = new Map<string, Promise<void>>()
// Sub-bots this app added, so a later lost answer never mistakes one of them for its own.
const addedKeys = new Set<string>()
let seq = 0
// Bumped on sign-out: work from the old session stops touching state, and queued adds never start.
let epoch = 0

function emit() {
  for (const l of listeners) l()
}

/** Sign-out: drop everything, so nothing from one account reaches the next. */
export function resetPendingSubBots(): void {
  epoch++
  items = []
  ready = null
  queues.clear()
  addedKeys.clear()
  emit()
}

function update(id: string, change: Partial<PendingSubBot>) {
  items = items.map((p) => (p.id === id ? { ...p, ...change } : p))
  emit()
}

function remove(id: string) {
  items = items.filter((p) => p.id !== id)
  emit()
}

/** Screens holding the bot list reload when a sub-bot has been added. */
export function onSubBotAdded(fn: () => void): () => void {
  changedListeners.add(fn)
  return () => {
    changedListeners.delete(fn)
  }
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function usePendingSubBots(): PendingSubBot[] {
  return useSyncExternalStore(subscribe, () => items)
}

export function useReadySubBot(): ReadySubBot | null {
  return useSyncExternalStore(subscribe, () => ready)
}

export function dismissReadySubBot(): void {
  ready = null
  emit()
}

/** Forget a failed add. */
export function dismissPendingSubBot(id: string): void {
  remove(id)
}

const sameName = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase()

/** A sub-bot of `parent` named `name` that was not there before the add. */
export function findAdded(bots: readonly InboxBot[], parent: Pick<InboxBot, 'sourceType' | 'sourceId'>, name: string, before: ReadonlySet<string>): InboxBot | undefined {
  return bots.find(
    (b) => b.subBot && b.sourceType === parent.sourceType && b.sourceId === parent.sourceId && !before.has(b.key) && sameName(b.name, name),
  )
}

// After a lost answer: how long to keep looking for the sub-bot before calling it failed.
const LOOK_EVERY_MS = 10_000
const LOOK_FOR_MS = 3 * 60_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Start adding `name` to `parent`. Returns at once; progress shows in the list. */
export function addSubBotInBackground(api: Api, parent: InboxBot, name: string, currentBots: readonly InboxBot[], harness?: string): void {
  const id = `${Date.now()}-${++seq}`
  const queued = queues.has(parent.key)
  items = [...items, { id, parentKey: parent.key, parentSourceId: parent.sourceId, parentName: parent.name, name, state: queued ? 'waiting' : 'adding', ...(harness ? { harness } : {}) }]
  emit()
  const prev = queues.get(parent.key) ?? Promise.resolve()
  const mine = epoch
  const run = prev.then(() => (epoch === mine ? runAdd(api, parent, name, id, currentBots, mine, harness) : undefined))
  queues.set(parent.key, run)
  void run.finally(() => {
    if (queues.get(parent.key) === run) queues.delete(parent.key)
  })
}

async function runAdd(api: Api, parent: InboxBot, name: string, id: string, currentBots: readonly InboxBot[], mine: number, harness?: string): Promise<void> {
  const live = () => epoch === mine
  update(id, { state: 'adding' })
  // Sub-bots there as this add starts (including ones added a moment ago, by this app or
  // elsewhere), so a lost answer is not confused with an older one of the same name.
  let list = currentBots
  try {
    list = (await api.bots()).bots
  } catch {
    // Offline: the list the person saw, plus what this app has added since.
  }
  if (!live()) return
  const before = new Set([...list, ...currentBots].filter((b) => b.subBot && b.sourceId === parent.sourceId).map((b) => b.key))
  for (const k of addedKeys) before.add(k)
  try {
    const added = await api.addSubBot(parent.sourceId, name, harness)
    if (live()) done(id, { key: added.key, name: added.name, parentName: parent.name, ...webOnly(parent) })
  } catch (e) {
    if (!live()) return
    // No answer (timeout, dropped connection) is not a refusal: the server keeps going.
    if (e instanceof ApiError && e.status === 0) {
      const found = await lookFor(api, parent, name, before, live)
      if (!live()) return
      if (found) done(id, { key: found.key, name: found.name, parentName: parent.name, ...webOnly(parent) })
      else update(id, { state: 'failed', message: t('sub.failed', { parent: parent.name, name }) })
      return
    }
    update(id, { state: 'failed', message: errorMessage(e) })
  }
}

/** A bot with no chat in the app (a coding workspace) opens its sub-bots on the web. */
function webOnly(parent: InboxBot): { webUrl?: string } {
  return !parent.chattable && parent.webUrl ? { webUrl: parent.webUrl } : {}
}

async function lookFor(api: Api, parent: InboxBot, name: string, before: ReadonlySet<string>, live: () => boolean): Promise<InboxBot | undefined> {
  const until = Date.now() + LOOK_FOR_MS
  while (Date.now() < until && live()) {
    try {
      const found = findAdded((await api.bots()).bots, parent, name, before)
      if (found) return found
    } catch {
      // Still offline; keep looking.
    }
    await sleep(LOOK_EVERY_MS)
  }
  return undefined
}

function done(id: string, r: ReadySubBot) {
  addedKeys.add(r.key)
  remove(id)
  ready = r
  emit()
  for (const l of changedListeners) l()
}

/** Run a failed add again, in the same place in the list. */
export function retryPendingSubBot(api: Api, p: PendingSubBot, parent: InboxBot | undefined, currentBots: readonly InboxBot[]): void {
  remove(p.id)
  if (parent) addSubBotInBackground(api, parent, p.name, currentBots, p.harness)
}

/** Test seam. */
export function __resetPendingSubBots(): void {
  resetPendingSubBots()
  listeners.clear()
  changedListeners.clear()
}
