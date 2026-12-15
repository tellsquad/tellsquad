import { Platform } from 'react-native'
import { IS_OFFICIAL_SERVER, serverTag } from './config'
import { accountKey, restore, type Account } from './independent'
import * as store from './secureStore'
import { setIndependentAccount } from './share'

// A sign-in belongs to the server that issued it: a phone build for another server keeps its
// stored and pending sign-in under keys of its own. The official server keeps the old names, so
// nobody is signed out. The Mac app needs no suffix: its data folder is already per server.
const perServer = (key: string): string => (IS_OFFICIAL_SERVER || Platform.OS === 'web' ? key : `${key}.${serverTag()}`)
export const TOKEN_KEY = perServer('bot_inbox_token')

export const PENDING_KEY = perServer('botinbox.pendingSignIn')
export const launchAttempt = { pending: null as { verifier: string; state: string } | null, epoch: 0 }

// Browser callbacks, handoffs and email verification can overlap. Commit only one account.
let writes = Promise.resolve()
function exclusive(write: () => Promise<void>) {
  const result = writes.then(write)
  writes = result.catch(() => {})
  return result
}

export function savePending(p: typeof launchAttempt.pending) {
  const epoch = launchAttempt.epoch
  return exclusive(async () => {
    if (epoch !== launchAttempt.epoch) return
    if (p) await store.setItemAsync(PENDING_KEY, JSON.stringify({ ...p, at: Date.now() }))
    else await store.deleteItemAsync(PENDING_KEY)
  }).catch(() => {}) // Memory still holds it. Disk is a fallback if Android kills the app.
}

async function invalidateAttempts() {
  launchAttempt.pending = null
  launchAttempt.epoch++
  await store.deleteItemAsync(PENDING_KEY)
}

async function prepareLogin(epoch: number) {
  if (epoch !== launchAttempt.epoch || restore(await store.getItemAsync(accountKey)) || (await store.getItemAsync(TOKEN_KEY)))
    throw Error('Account changed')
  await invalidateAttempts()
}

export function saveLaunchSession(token: string, epoch: number) {
  return exclusive(async () => {
    await prepareLogin(epoch)
    await store.setItemAsync(TOKEN_KEY, token)
  })
}

export function saveIndependentSession(next: Account, epoch: number) {
  return exclusive(async () => {
    await prepareLogin(epoch)
    await store.setItemAsync(accountKey, JSON.stringify(next))
    setIndependentAccount(true)
  })
}

export function endLaunchSession() {
  return exclusive(async () => {
    setIndependentAccount(false)
    await invalidateAttempts().catch(() => {})
    await store.deleteItemAsync(TOKEN_KEY)
  })
}

export function endIndependentSession() {
  return exclusive(async () => {
    await store.deleteItemAsync(accountKey)
    await invalidateAttempts().catch(() => {})
    setIndependentAccount(false)
  })
}
