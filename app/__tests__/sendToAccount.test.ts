jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  getInfoAsync: jest.fn(async () => ({ exists: true, size: 10 })),
  downloadAsync: jest.fn(),
  deleteAsync: jest.fn(),
}))

import { ApiError, type Api } from '../src/api'
import { SendToAccountChanged, sendToChat } from '../src/sendTo'
import type { SaveParts } from '../src/saveToSaved'

/** An api whose sign-in can end part way (alice signs out, bob signs in). */
function makeApi(over: Partial<Record<keyof Api, jest.Mock>>) {
  const state = { signedIn: true }
  const api = {
    session: () => ({ current: () => state.signedIn }),
    sendGroup: jest.fn(async () => ({})),
    sendGroupFiles: jest.fn(async () => ({ turnId: 't' })),
    groupMessages: jest.fn(async () => ({ turn: null })),
    ...over,
  } as unknown as Api & Record<'sendGroup' | 'sendGroupFiles' | 'groupMessages', jest.Mock>
  return { api, state }
}
const photo = (): SaveParts => ({ text: '', files: [{ name: 'a.jpg', localUri: 'file:///a.jpg' }] } as SaveParts)

afterEach(() => jest.useRealTimers())

describe('a forward goes only as the account that started it', () => {
  it('nothing goes when the sign-in changed before the send', async () => {
    const { api, state } = makeApi({})
    const asOf = api.session()
    state.signedIn = false
    await expect(sendToChat(api, undefined, 'g1', { text: 'Hello', files: [] } as SaveParts, 'alice', asOf)).rejects.toBeInstanceOf(SendToAccountChanged)
    expect(api.sendGroup).not.toHaveBeenCalled()
  })

  it('a sign-out while it waits for the bots stops the upload', async () => {
    jest.useFakeTimers()
    let switchAccount = () => undefined as void
    const { api, state } = makeApi({
      groupMessages: jest.fn(async () => {
        switchAccount()
        return { turn: { running: true } }
      }),
    })
    switchAccount = () => {
      state.signedIn = false
    }
    const done = sendToChat(api, undefined, 'g1', photo(), 'alice').catch((e) => e)
    await jest.advanceTimersByTimeAsync(10_000)
    expect(await done).toBeInstanceOf(SendToAccountChanged)
    expect(api.sendGroupFiles).not.toHaveBeenCalled()
  })

  it('a sign-out before a try again stops the retry', async () => {
    jest.useFakeTimers()
    const { api, state } = makeApi({})
    api.sendGroupFiles.mockImplementationOnce(async () => {
      state.signedIn = false
      throw new ApiError(409, 'turn_in_progress', 'busy')
    })
    const done = sendToChat(api, undefined, 'g1', photo(), 'alice').catch((e) => e)
    await jest.advanceTimersByTimeAsync(10_000)
    expect(await done).toBeInstanceOf(SendToAccountChanged)
    expect(api.sendGroupFiles).toHaveBeenCalledTimes(1)
  })

  it('still sends when the same account stays signed in', async () => {
    const { api } = makeApi({})
    await expect(sendToChat(api, undefined, 'g1', photo(), 'alice')).resolves.toEqual({ failed: [] })
    expect(api.sendGroupFiles).toHaveBeenCalledTimes(1)
  })
})
