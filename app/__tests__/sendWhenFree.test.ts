jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', getInfoAsync: jest.fn(), downloadAsync: jest.fn(), deleteAsync: jest.fn() }))

import { ApiError } from '../src/api'
import { sendWhenFree } from '../src/sendTo'

describe('sendWhenFree', () => {
  it('waits while the bots answer the batch before, then sends', async () => {
    const send = jest
      .fn()
      .mockRejectedValueOnce(new ApiError(409, 'turn_in_progress', 'busy'))
      .mockRejectedValueOnce(new ApiError(409, 'turn_in_progress', 'busy'))
      .mockResolvedValueOnce({ turnId: 't' })
    await expect(sendWhenFree(send, undefined, 1_000, 1)).resolves.toEqual({ turnId: 't' })
    expect(send).toHaveBeenCalledTimes(3)
  })
  it('does not retry any other failure', async () => {
    const send = jest.fn().mockRejectedValue(new ApiError(413, 'file_too_large', 'big'))
    await expect(sendWhenFree(send, undefined, 1_000, 1)).rejects.toMatchObject({ code: 'file_too_large' })
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('gives up after the wait', async () => {
    const send = jest.fn().mockRejectedValue(new ApiError(409, 'turn_in_progress', 'busy'))
    await expect(sendWhenFree(send, undefined, 0, 1)).rejects.toMatchObject({ code: 'turn_in_progress' })
  })
  it('asks the cheap check first instead of uploading into a busy turn', async () => {
    const busy = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false)
    const send = jest.fn().mockResolvedValue({ turnId: 't' })
    await expect(sendWhenFree(send, busy, 1_000, 1)).resolves.toEqual({ turnId: 't' })
    expect(busy).toHaveBeenCalledTimes(3)
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('waits one step and tries the upload when the check itself fails', async () => {
    const busy = jest.fn().mockRejectedValue(new Error('offline'))
    const send = jest.fn().mockResolvedValue({ turnId: 't' })
    await expect(sendWhenFree(send, busy, 1_000, 1)).resolves.toEqual({ turnId: 't' })
    expect(busy).toHaveBeenCalledTimes(1)
  })
  it('also waits out a server that is reading too many files at once', async () => {
    const send = jest.fn().mockRejectedValueOnce(new ApiError(429, 'uploads_busy', 'busy')).mockResolvedValueOnce({ turnId: 't' })
    await expect(sendWhenFree(send, undefined, 1_000, 1)).resolves.toEqual({ turnId: 't' })
  })
})
