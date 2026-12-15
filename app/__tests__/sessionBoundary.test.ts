import { endLaunchSession, saveLaunchSession, saveIndependentSession, endIndependentSession, launchAttempt, TOKEN_KEY, PENDING_KEY } from '../src/sessionBoundary'
import { deliverShare, takeDelivery, currentShareEpoch, checkShare, currentShare, startShare, setIndependentAccount } from '../src/share'
import { accountKey } from '../src/independent'

const mockVault = new Map<string, string>()
const mockTake = jest.fn()
jest.mock('../modules/share-intake', () => ({ ShareIntake: { takeShare: () => mockTake() } }))
jest.mock('../src/secureStore', () => ({
  getItemAsync: async (k: string) => mockVault.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => mockVault.set(k, v),
  deleteItemAsync: async (k: string) => mockVault.delete(k),
}))
const session = { origin: 'https://chat.example.org', token: 'ts1_' + 'x'.repeat(43) }
beforeEach(() => {
  mockVault.clear()
  setIndependentAccount(false)
})

test('independent sign-in cancels pending browser login and excludes handoff', async () => {
  launchAttempt.pending = { verifier: 'v', state: 's' }
  mockVault.set(PENDING_KEY, 'pending')
  const epoch = launchAttempt.epoch
  await saveIndependentSession(session, launchAttempt.epoch)
  expect(launchAttempt.pending).toBeNull()
  expect(mockVault.has(PENDING_KEY)).toBe(false)
  await expect(saveLaunchSession('handoff', launchAttempt.epoch)).rejects.toThrow()
  await endIndependentSession()
  await expect(saveLaunchSession('late redirect', epoch)).rejects.toThrow()
  expect(mockVault.size).toBe(0)
})

test('a concurrent Launch sign-in and independent sign-in can persist only one session', async () => {
  const first = saveLaunchSession('launch', launchAttempt.epoch)
  const second = saveIndependentSession(session, launchAttempt.epoch)
  await first
  await expect(second).rejects.toThrow()
  expect(mockVault.get(TOKEN_KEY)).toBe('launch')
  expect(mockVault.has(accountKey)).toBe(false)
})

test('queued and in-flight Android shares never pass through an independent account', async () => {
  startShare([])
  await saveIndependentSession(session, launchAttempt.epoch)
  expect(currentShare()).toBeNull()
  const raw = { files: [], skipped: 0, text: 'private', subject: null }
  mockTake.mockResolvedValueOnce(raw)
  expect(await checkShare()).toBe(false)
  let resolve!: (v: typeof raw) => void
  mockTake.mockReturnValueOnce(new Promise((r) => { resolve = r }))
  const delayed = checkShare()
  await endIndependentSession()
  resolve(raw)
  expect(await delayed).toBe(false)
  expect(currentShare()).toBeNull()
  mockTake.mockResolvedValueOnce(raw)
  expect(await checkShare()).toBe(true)
  expect(currentShare()?.text).toBe('private')
})

test('a late handoff cannot replace a completed login, even after logout', async () => {
  const handoffEpoch = launchAttempt.epoch
  await saveLaunchSession('first', handoffEpoch)
  await expect(saveLaunchSession('second', launchAttempt.epoch)).rejects.toThrow()
  expect(mockVault.get(TOKEN_KEY)).toBe('first')
  await endLaunchSession()
  await expect(saveLaunchSession('late handoff', handoffEpoch)).rejects.toThrow()
  expect(mockVault.size).toBe(0)
})

test('Launch logout drops pending shares, deliveries and unfinished native reads', async () => {
  await saveLaunchSession('first', launchAttempt.epoch)
  const epoch = currentShareEpoch()
  startShare([])
  deliverShare('target', { files: [], text: 'private' })
  let resolve!: (v: unknown) => void
  mockTake.mockReturnValueOnce(new Promise((r) => { resolve = r }))
  const delayed = checkShare()
  await endLaunchSession()
  await saveLaunchSession('second', launchAttempt.epoch)
  resolve({ files: [], skipped: 0, text: 'private', subject: null })
  expect(await delayed).toBe(false)
  expect(currentShare()).toBeNull()
  expect(takeDelivery('target')).toBeNull()
  expect(startShare([{ uri: 'file:///private', name: 'private', type: 'text/plain', size: 10 }], epoch)).toBe(false)
  expect(currentShare()).toBeNull()
})

test('malformed stored data cannot lock a signed-out user out of either login', async () => {
  mockVault.set(accountKey, '{')
  await saveLaunchSession('valid', launchAttempt.epoch)
  await endLaunchSession()
  await saveIndependentSession(session, launchAttempt.epoch)
  expect(mockVault.get(accountKey)).toBe(JSON.stringify(session))
})
